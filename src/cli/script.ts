import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { LocaleInfo } from '../shared/locale-format';
import { BaseFileError, checkBaseFile, CURRENT_FORMAT, registerFunctions } from '../main/db/file-format';
import { activeContent } from '../main/db/active-content';
import { acquireLock } from '../main/db/lock';
import { COMMANDS } from './commands';
import { CliUsageError, fail, refuse, type OpOutcome } from './errors';
import { nearest, unknownKey } from './keys';
import { t } from './messages';
import { OP_HANDLERS, type OpContext } from './ops';

export type ScriptOp = { op: string; [k: string]: unknown };
export type ScriptResult = { ok: true; applied: number; activeContent: boolean; /** what went through but the user should know (a property without effect, leftovers of a stopped script removed) */ warnings?: string[] } | { ok: false; index: number; op: string; message: string; code: string; details?: Record<string, string | number> };

/** The text of a script file as the tools that write it leave it: UTF-8 with or without a byte order mark, UTF-16 LE or BE with one
 *  (PowerShell 5's `>` and Out-File), or UTF-16 without one (recognised by its zero bytes). Anything else is refused, not guessed. */
export function decodeScript(buf: Uint8Array): string {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2)).swap16().toString('utf16le');
  let even = 0, odd = 0; // JSON text has no zero byte in UTF-8; in UTF-16 the zero bytes of ASCII sit all at odd (LE) or all at even (BE) places
  for (let i = 0; i < Math.min(b.length, 64); i++) if (b[i] === 0) { if (i % 2) odd++; else even++; }
  if (odd > 0 && even === 0) return b.toString('utf16le');
  if (even > 0 && odd === 0) return Buffer.from(b).swap16().toString('utf16le');
  const start = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(start)); } catch { throw new CliUsageError(t('scriptEncoding'), 'scriptEncoding'); }
}

export function parseScript(text: string): ScriptOp[] {
  let json: unknown;
  try { json = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw new CliUsageError(t('invalidJson', { reason: (e as Error).message }), 'invalidJson'); }
  if (!Array.isArray(json)) throw new CliUsageError(t('scriptNotArray'), 'scriptNotArray');
  for (const [i, o] of json.entries()) {
    if (typeof o !== 'object' || o === null || Array.isArray(o) || typeof (o as { op?: unknown }).op !== 'string') throw new CliUsageError(t('opNeedsOp', { index: i }), 'opNeedsOp');
  }
  return json as ScriptOp[];
}

/** The refusal for an operation that does not exist, or whose keys are not the ones of its description (an unknown one, a missing one). */
export function checkOperation(op: string, args: Record<string, unknown>): OpOutcome | null {
  if (!Object.hasOwn(OP_HANDLERS, op)) {
    const s = nearest(op, Object.keys(OP_HANDLERS));
    return fail(s === undefined ? 'unknownOp' : 'unknownOpNear', { op, ...(s === undefined ? {} : { suggestion: s }) });
  }
  const spec = COMMANDS.find((c) => c.id === op);
  if (!spec) return null;
  const where = 'operation';
  const bad = unknownKey(args, spec.args.map((a) => a.name), where);
  if (bad) return bad;
  const missing = spec.args.find((a) => a.required && !Object.hasOwn(args, a.name));
  return missing ? fail('missingKey', { where, key: missing.name }) : null;
}

/** The target must be a BaseCraft base at exactly the current format; the CLI never migrates. Throws BaseFileError. */
export function checkTarget(basePath: string): void {
  try { checkBaseFile(basePath); } catch (e) {
    if (e instanceof BaseFileError) throw new BaseFileError(e.code, `${e.code === 'cannotOpen' ? 'cannot open' : 'not a BaseCraft base'}: ${basePath}`);
    throw e;
  }
  let major: number, minor: number;
  try {
    const db = new DatabaseSync(basePath, { readOnly: true });
    try {
      const get = (k: string) => Number((db.prepare('SELECT value FROM bc_meta WHERE key = ?').get(k) as { value: string } | undefined)?.value);
      major = get('format_major'); minor = get('format_minor');
    } finally { db.close(); }
  } catch { throw new BaseFileError('notBasecraft', `not a BaseCraft base: ${basePath}`); }
  if (!Number.isInteger(major) || !Number.isInteger(minor)) throw new BaseFileError('notBasecraft', `not a BaseCraft base: ${basePath}`);
  const { major: cm, minor: cn } = CURRENT_FORMAT;
  if (major === cm && minor === cn) return;
  const older = major < cm || (major === cm && minor < cn);
  throw new BaseFileError('notBasecraft', older
    ? `${basePath} uses format ${major}.${minor}; open it in BaseCraft to upgrade it first`
    : `${basePath} uses format ${major}.${minor}, newer than this basecraft-cli supports (${cm}.${cn})`);
}

export interface ApplyOptions {
  /** seconds to wait for a base another program holds (default: none) */ wait?: number; progress?: (message: string) => void
  /** at most one progress line per this many ms (default 2000); seconds to try again when the base cannot be replaced (default 5) */
  progressEveryMs?: number; replaceRetry?: number
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const failure = (index: number, op: string, o: Extract<OpOutcome, { ok: false }>): ScriptResult => ({ ok: false, index, op, message: o.message, code: o.code, ...(o.details ? { details: o.details } : {}) });

/** All-or-nothing: ops run on a temp copy that replaces the base only if every op succeeded. The base is locked for the whole run (its
 *  heartbeat kept up), so BaseCraft opens it read-only meanwhile; a program that takes the lock anyway stops the run at once. */
export async function applyScript(basePath: string, ops: ScriptOp[], info: LocaleInfo, options: ApplyOptions = {}): Promise<ScriptResult> {
  // Everything that can be refused without touching the file is refused first: a wrong script never waits for a lock.
  for (const [index, { op, ...args }] of ops.entries()) {
    const bad = checkOperation(op, args);
    if (bad && !bad.ok) return failure(index, op, bad);
  }
  if (ops.length === 0) {
    try {
      const db = new DatabaseSync(basePath, { readOnly: true });
      try { return { ok: true, applied: 0, activeContent: activeContent(db).present }; } finally { db.close(); }
    } catch (e) {
      return { ok: false, index: -1, op: 'file', message: e instanceof Error ? e.message : String(e), code: 'file' };
    }
  }
  try { fs.accessSync(basePath, fs.constants.W_OK); } catch { return { ok: false, index: -1, op: 'file', code: 'baseReadOnly', message: t('baseReadOnly', { file: basePath }), details: { file: basePath } }; }
  const sessionId = `cli-${crypto.randomUUID()}`; // the "cli-" tells another run, and BaseCraft, that a script holds the base
  const deadline = Date.now() + (options.wait ?? 0) * 1000;
  let got = acquireLock(basePath, sessionId);
  while (got.status === 'heldByOther' && !got.stale && Date.now() < deadline) { await sleep(500); got = acquireLock(basePath, sessionId); }
  if (got.status === 'cannotLock') return { ok: false, index: -1, op: 'lock', code: 'cannotLock', message: t('cannotLock', { file: basePath, reason: got.reason }), details: { file: basePath } };
  if (got.status === 'heldByOther') {
    const p = { file: basePath, user: got.info.user, host: got.info.host, seconds: options.wait ?? 0 };
    const code = got.stale ? 'baseInUseStale' : (options.wait ?? 0) > 0 ? 'baseWaited' : got.info.sessionId.startsWith('cli-') ? 'baseInUseScript' : 'baseInUse';
    return { ok: false, index: -1, op: 'lock', code, message: t(code, p), details: p };
  }
  const lock = got.lock;
  const tmp = `${basePath}.cli-tmp`;
  /** One call from the operations: the progress line, and the lock's heartbeat; false when another program has taken the lock. */
  const warnings: string[] = [];
  let current = '';
  const ctx: OpContext = { progress: (m) => options.progress?.(m), warn: (m) => warnings.push(`${current}${m}`), alive: () => lock.heartbeat() === 'ok', everyMs: options.progressEveryMs ?? 2000 };
  const started = Date.now();
  let lastProgress = started;
  try {
    // a writer stopped in the middle left its journal beside the base: SQLite recovers the base at its first read, before it is copied without that journal
    const base = new DatabaseSync(basePath);
    try { base.prepare('SELECT count(*) FROM sqlite_master').get(); } finally { base.close(); }
    // what a script stopped in the middle left: its journal would be played into the new copy
    const left = ['', '-journal', '-wal', '-shm'].map((suffix) => tmp + suffix).filter((f) => fs.existsSync(f));
    for (const f of left) fs.rmSync(f, { force: true });
    if (left.length) warnings.push(t('leftoversRemoved', { files: left.join(', ') }));
    fs.copyFileSync(basePath, tmp);
    let result: ScriptResult = { ok: true, applied: ops.length, activeContent: false };
    const db = new DatabaseSync(tmp);
    try {
      registerFunctions(db);
      db.exec('PRAGMA synchronous = OFF'); // the copy is thrown away on a refusal: no fsync at each operation's commit (40 ms each on Windows); it is flushed once, below, before it replaces the base
      for (const [index, { op, ...args }] of ops.entries()) {
        if (!ctx.alive()) { result = failure(index, op, fail('baseChangedDuringRun', { file: basePath }) as Extract<OpOutcome, { ok: false }>); break; }
        current = `op #${index} ${op}: `;
        if (Date.now() - lastProgress >= ctx.everyMs && index > 0) { lastProgress = Date.now(); ctx.progress(t('progressOps', { done: index, total: ops.length })); }
        const handler = OP_HANDLERS[op]!;
        let out: OpOutcome;
        try { out = await handler(db, args, info, ctx); } catch (e) { out = refuse(e instanceof Error ? e.message : String(e), 'internal'); }
        if (!out.ok) { result = failure(index, op, out); break; }
      }
      if (result.ok) result.activeContent = activeContent(db).present; // read only: the CLI never approves
      // a long run, or one that found the leftovers of a stopped script, replaces the base only with a result that SQLite itself calls sound
      if (result.ok && (left.length > 0 || Date.now() - started > 10_000)) {
        const rows = db.prepare('PRAGMA quick_check').all() as { quick_check: string }[];
        if (rows.length !== 1 || rows[0]!.quick_check !== 'ok') result = { ok: false, index: -1, op: 'file', code: 'integrityFailed', message: t('integrityFailed', { file: basePath, reason: rows.map((r) => r.quick_check).slice(0, 3).join('; ') }), details: { file: basePath } };
      }
    } finally { db.close(); }
    if (result.ok) { const fd = fs.openSync(tmp, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
    if (result.ok && !ctx.alive()) result = failure(ops.length - 1, ops[ops.length - 1]!.op, fail('baseChangedDuringRun', { file: basePath }) as Extract<OpOutcome, { ok: false }>);
    if (result.ok) {
      const replaced = await replaceBase(tmp, basePath, options.replaceRetry ?? 5);
      if (replaced) result = { ok: false, index: -1, op: 'file', code: 'baseReplaceFailed', message: t('baseReplaceFailed', { file: basePath, result: replaced }), details: { file: basePath, result: replaced } };
    }
    if (result.ok && warnings.length) result.warnings = warnings;
    return result;
  } catch (e) {
    return { ok: false, index: -1, op: 'file', message: e instanceof Error ? e.message : String(e), code: 'file' };
  } finally {
    for (const suffix of ['', '-journal', '-wal', '-shm']) fs.rmSync(tmp + suffix, { force: true });
    lock.release();
  }
}

/** Replaces the base by the finished copy. A program that holds the file open (Windows) refuses the rename: it is tried again for a few
 *  seconds, then the result is kept beside the base and its path returned, so that nothing is lost. null: replaced. */
async function replaceBase(tmp: string, basePath: string, retrySeconds: number): Promise<string | null> {
  const until = Date.now() + retrySeconds * 1000;
  for (;;) {
    try { fs.renameSync(tmp, basePath); return null; } catch (e) {
      if (!BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      if (Date.now() >= until) break;
      await sleep(250);
    }
  }
  const kept = basePath.replace(/\.basecraft$/i, '') + '.script-result.basecraft';
  fs.copyFileSync(tmp, kept);
  return kept;
}
