import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { version } from '../../package.json';
import { BaseFileError, FILE_EXTENSION } from '../main/db/file-format';
import { repairBase } from '../main/db/repair';
import { recoveryEntries, type RecoveryEntry } from '../shared/repair';
import { COMMANDS } from './commands';
import { CliUsageError } from './errors';
import { describeCommand, helpOf, programHelp } from './help';
import { LANGUAGES, appText, bcCode, bcSentence, setLanguage, t } from './messages';
import { assertBaseExtension, newBase } from './new-base';
import { applyScript, checkTarget, decodeScript, parseScript } from './script';
import { DatabaseSync } from 'node:sqlite';
import { listResources } from '../main/db/resources';
import { registerFunctions } from '../main/db/file-format';
import { listCharts } from './ops-design';
import { attachmentsRead } from './ops-data';
import { CANON } from '../shared/coerce';

export interface CliIo { out(s: string): void; err(s: string): void; /** the bytes of standard input (script "-"); default: the process's */ stdin?(): Uint8Array }

interface Options { json: boolean; quiet: boolean; wait: number | undefined; help: boolean; out: string | undefined }

/** Takes the options out of the arguments (they may stand anywhere), sets the language: --lang, else BASECRAFT_LANG, else English. */
function readOptions(argv: string[]): { rest: string[]; opts: Options } {
  const opts: Options = { json: false, quiet: false, wait: undefined, help: false, out: undefined };
  const rest: string[] = [];
  let lang: string | undefined = process.env.BASECRAFT_LANG || undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (): string => { const v = argv[++i]; if (v === undefined) throw new CliUsageError(t('noOptionValue', { option: a }), 'usage'); return v; };
    if (a === '--json') opts.json = true;
    else if (a === '--quiet' || a === '-q') opts.quiet = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--out') opts.out = value();
    else if (a.startsWith('--out=')) opts.out = a.slice(6);
    else if (a === '--lang') lang = value();
    else if (a.startsWith('--lang=')) lang = a.slice(7);
    else if (a === '--wait') { const n = Number(value()); if (!Number.isFinite(n) || n < 0) throw new CliUsageError(t('usageWait'), 'usage'); opts.wait = n; }
    else rest.push(a);
  }
  if (lang !== undefined && !setLanguage(lang)) throw new CliUsageError(t('badLanguage', { code: lang, list: LANGUAGES.join(', ') }), 'badLanguage');
  return { rest, opts };
}

const USAGE = 'usage: basecraft-cli --version | new FILE | script SPEC.json|- FILE | repair FILE [--out NEW] | resources FILE | charts FILE | attachments FILE TABLE FIELD [ROWID [--extract DIR]] | commands | describe ID | help [COMMAND]  (options: --json --lang CODE --wait SECONDS --quiet --out FILE)';

/** Exit codes: 0 success, 1 operation refused, 2 usage error. With --json the result, success or refusal, is one JSON object on standard output. */
export async function run(argv: string[], io: CliIo): Promise<number> {
  let json = argv.includes('--json');
  try {
    setLanguage('en');
    const { rest, opts } = readOptions(argv);
    json = opts.json;
    const out = (v: unknown): void => io.out(`${JSON.stringify(v, null, 2)}\n`);
    const needFile = (file: string): void => {
      assertBaseExtension(file);
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new CliUsageError(t('fileNotFound', { file }), 'fileNotFound');
    };
    const [cmd] = rest;
    if (cmd === '--version') { if (json) out({ ok: true, version }); else io.out(`basecraft-cli ${version}\n`); return 0; }
    if (cmd === 'help' || (opts.help && cmd === undefined)) {
      const text = rest[1] === undefined ? programHelp() : helpOf(rest[1]);
      if (text === null) throw new CliUsageError(t('unknownCommand', { name: rest[1]! }), 'unknownCommand');
      io.out(text);
      return 0;
    }
    if (opts.help) { const text = cmd === undefined ? null : helpOf(cmd); if (text === null) throw new CliUsageError(t('unknownCommand', { name: cmd ?? '' }), 'unknownCommand'); io.out(text); return 0; }
    if (cmd === 'new') {
      if (rest.length !== 2) throw new CliUsageError('usage: basecraft-cli new FILE');
      newBase(rest[1]!, version);
      if (json) out({ ok: true });
      return 0;
    }
    if (cmd === 'script') {
      if (rest.length !== 3) throw new CliUsageError('usage: basecraft-cli script SPEC.json|- FILE.basecraft');
      const [, spec, file] = rest as [string, string, string];
      needFile(file);
      let bytes: Uint8Array;
      try { bytes = spec === '-' ? (io.stdin ?? (() => fs.readFileSync(0)))() : fs.readFileSync(spec); } catch (e) { throw new CliUsageError(t('cannotReadScript', { file: spec === '-' ? 'stdin' : spec, reason: (e as Error).message }), 'cannotReadScript'); }
      let ops: ReturnType<typeof parseScript>;
      try { ops = parseScript(decodeScript(bytes)); } catch (e) {
        if (e instanceof CliUsageError) throw new CliUsageError(`${spec === '-' ? 'stdin' : spec}: ${e.message}`, e.reason);
        throw e;
      }
      checkTarget(file);
      const r = await applyScript(file, ops, CANON, { ...(opts.wait === undefined ? {} : { wait: opts.wait }), ...(opts.quiet ? {} : { progress: (m: string) => io.err(`${m}\n`) }) });
      if (json) { out(r.ok ? { ok: true, applied: r.applied, activeContent: r.activeContent, ...(r.warnings ? { warnings: r.warnings } : {}) } : { ok: false, code: r.code, index: r.index, op: r.op, message: r.message, ...(r.details ? { details: r.details } : {}) }); return r.ok ? 0 : 1; }
      if (r.ok) { for (const w of r.warnings ?? []) io.err(`warning: ${w}
`); if (r.activeContent) io.out('This file contains active content; BaseCraft will ask to enable it when opened.\n'); return 0; }
      io.err(`${r.index >= 0 ? `op #${r.index} ${r.op}: ` : ''}${r.message}\n`);
      return 1;
    }
    if (cmd === 'repair') {
      // A damaged base: what can be read goes to a NEW file (beside it, or --out); the damaged file is only read. Exit 3: saved, but something is lost.
      if (rest.length !== 2) throw new CliUsageError('usage: basecraft-cli repair FILE.basecraft [--out NEW.basecraft]');
      const file = rest[1]!;
      if (!/\.basecraftr?$/i.test(file)) throw new CliUsageError(t('badExtension', { ext: FILE_EXTENSION, file }), 'badExtension');
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new CliUsageError(t('fileNotFound', { file }), 'fileNotFound');
      if (opts.out !== undefined && !/\.basecraftr?$/i.test(opts.out)) throw new CliUsageError(t('badExtension', { ext: FILE_EXTENSION, file: opts.out }), 'badExtension');
      const line = (e: RecoveryEntry): string => {
        const k = appText(`repair.kind.${e.kind}`);
        return appText(`repair.entry.${e.code}`, { name: e.name, kind: k.startsWith('repair.kind.') ? e.kind : k, ...e.params });
      };
      const r = await repairBase(file, { ...(opts.out !== undefined ? { target: opts.out } : {}), appVersion: version, errorsTable: appText('repair.errorsTable'), describe: line });
      const problems = recoveryEntries(r.report).map(line);
      if (json) out({ ok: true, complete: r.report.complete, target: r.target, report: r.report, problems });
      else {
        io.out(`${appText(r.report.complete ? 'repair.doneComplete' : r.report.dataLost ? 'repair.doneLost' : 'repair.doneRebuilt', { target: r.target })}\n${appText('repair.objects', { objects: r.report.objectsSaved, pictures: r.report.picturesSaved })}\n`);
        for (const x of r.report.tables) io.out(`  ${x.name}: ${x.saved}${x.lostRanges.length || x.lostRows.length || x.unreadable ? ` (${appText('repair.colLost')}: ${x.lostCount ?? '?'})` : ''}\n`);
        for (const x of problems) io.err(`${x}\n`);
      }
      return r.report.dataLost ? 3 : 0;
    }
    if (cmd === 'resources' || cmd === 'charts') {
      if (rest.length !== 2) throw new CliUsageError(`usage: basecraft-cli ${cmd} FILE.basecraft`);
      needFile(rest[1]!);
      checkTarget(rest[1]!);
      const db = new DatabaseSync(rest[1]!, { readOnly: true });
      try { registerFunctions(db); out(cmd === 'resources' ? listResources(db) : listCharts(db)); } finally { db.close(); }
      return 0;
    }
    if (cmd === 'attachments') {
      const usage = 'usage: basecraft-cli attachments FILE.basecraft TABLE FIELD [ROWID [--extract DIR]]';
      const tail = rest.slice(1), at = tail.indexOf('--extract');
      const extractTo = at < 0 ? undefined : tail[at + 1];
      const pos = at < 0 ? tail : tail.slice(0, at);
      if (pos.length < 3 || pos.length > 4 || (at >= 0 && (extractTo === undefined || tail.length !== at + 2)) || (pos[3] !== undefined && !/^\d+$/.test(pos[3]))) throw new CliUsageError(usage);
      needFile(pos[0]!);
      checkTarget(pos[0]!);
      const db = new DatabaseSync(pos[0]!, { readOnly: true });
      try { registerFunctions(db); out(attachmentsRead(db, { table: pos[1]!, field: pos[2]!, ...(pos[3] !== undefined ? { rowid: Number(pos[3]) } : {}), ...(extractTo !== undefined ? { extractTo } : {}) })); } finally { db.close(); }
      return 0;
    }
    if (cmd === 'commands' && rest.length === 1) { out(COMMANDS); return 0; }
    if (cmd === 'describe' && rest.length === 2) {
      const c = COMMANDS.find((x) => x.id === rest[1]);
      if (!c) throw new CliUsageError(t('unknownCommand', { name: rest[1]! }), 'unknownCommand');
      out(describeCommand(c));
      return 0;
    }
    throw new CliUsageError(USAGE);
  } catch (e) {
    const [message, code, status] = e instanceof CliUsageError ? [e.message, e.reason, e.code]
      : e instanceof BaseFileError ? [e.code === 'exists' ? t('baseExists', { file: argv.find((a) => !a.startsWith('-') && a !== 'new') ?? '' }) : e.message, `file.${e.code}`, 1]
      : e instanceof Error && e.message.startsWith('bc:') ? [bcSentence(e.message), bcCode(e.message), 1]
      : [e instanceof Error ? e.message : String(e), 'internal', 1];
    if (json) io.out(`${JSON.stringify({ ok: false, code, message }, null, 2)}\n`); else io.err(`${message}\n`);
    return status as number;
  }
}

// Only when this module is the process entry (the tests import `run` and never reach this).
// realpath so an npm bin shim, a symlink or a renamed copy still counts.
const entry = process.argv[1];
const isEntry = (): boolean => {
  try { return !!entry && import.meta.url === pathToFileURL(fs.realpathSync(entry)).href; } catch { return false; }
};
if (isEntry()) {
  process.exitCode = await run(process.argv.slice(2), { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) });
}
