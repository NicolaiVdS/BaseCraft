// Export to .accdb, P1: the export folder and its run. The folder (plan.json, data\, attachments\, Build-Accdb.ps1) is what any
// platform can write; with Microsoft Access on Windows BaseCraft runs the script itself, hidden, and keeps only the .accdb.
import fs from 'node:fs';
import os from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AccessExportReport, ExportReportLine } from '../../shared/access-write/model';
import { hasAccess, runAccessExport } from '../import/access-export';
import { buildExportPlan, type PlanOptions } from './access-plan';
import { exportTargetProblem, tempBeside } from '../exchange/atomic-file';

export const BUILD_SCRIPT_NAME = 'Build-Accdb.ps1';
const README = `This folder is a BaseCraft export of a database, to finish into a Microsoft Access .accdb file.

On a Windows PC with Microsoft Access installed, run in PowerShell (the Access window never shows):

  powershell -ExecutionPolicy Bypass -File .\${BUILD_SCRIPT_NAME} -Folder . -Out "<where to put it>.accdb"

plan.json    the tables, fields, indexes, relationships, links and queries (Access SQL) to create
data\        the rows of each table (CSV, UTF-8, ';' separated) and schema.ini
attachments\ the files of the Attachment fields
access\      the forms, reports, macros and VBA modules, as text files for Application.LoadFromText (UTF-16, as Access writes them)
The script asks the password of each server link (it is never stored in the file). It writes build-report.json beside plan.json.
`;

/** The plan, the data files and the script into `folder` (created); the secrets (server passwords) are returned, never written. */
export function writeExportFolder(db: DatabaseSync, folder: string, source: string, script: string, opts: PlanOptions = {}): { report: ExportReportLine[]; secrets: Record<string, string> } {
  fs.mkdirSync(folder, { recursive: true });
  const { plan, report, secrets } = buildExportPlan(db, folder, source, opts);
  fs.writeFileSync(join(folder, 'plan.json'), JSON.stringify(plan, null, 1), 'utf8');
  fs.copyFileSync(script, join(folder, BUILD_SCRIPT_NAME));
  fs.writeFileSync(join(folder, 'README.txt'), README, 'utf8');
  return { report, secrets };
}

const OBJECT_OF: Partial<Record<string, string[]>> = {
  tableNotExported: ['tableExported'], relationNotExported: ['relationExported'], queryNotExported: ['queryExported', 'queryPassThrough'],
  linkNotExported: ['linkExported', 'linkNoPassword', 'linkApproximated'],
  dataMacrosNotExported: ['dataMacrosExported'], formNotExported: ['formExported'], reportNotExported: ['reportExported'], macroNotExported: ['macroExported'], moduleNotExported: ['moduleExported'],
};
/** The plan's lines, with those the build's lines contradict (a table or query Access refused) replaced by the build's own. */
export function mergeReports(plan: ExportReportLine[], build: ExportReportLine[]): ExportReportLine[] {
  const drop = new Set(build.flatMap((l) => (l.object === undefined ? [] : (OBJECT_OF[l.code] ?? []).map((c) => `${c}|${l.object}`))));
  const kept = plan.filter((l) => !(l.object !== undefined && drop.has(`${l.code}|${l.object}`)));
  return [...kept, ...build.filter((l) => !kept.some((k) => k.code === l.code && k.object === l.object && k.part === l.part))];
}

export type ExportOutcome =
  | { ok: true; kind: 'accdb' | 'folder'; path: string; report: AccessExportReport }
  | { ok: false; reason: 'noAccess' | 'timeout' | 'failed' };

/** The folder next to `target` that holds the export when Access is not there: `<name> (export)`. */
export const exportFolderFor = (target: string): string => join(dirname(target), `${basename(target, extname(target))} (export)`);

/** Exports `db` (a checked copy of the base, open read-only) to `target` (.accdb). With Access on Windows: the file; else the folder beside it. */
export async function exportToAccdb(d: {
  db: DatabaseSync; source: string; target: string; script: string; opts?: PlanOptions
  tick?: (done: number, total: number) => void; signal?: AbortSignal; timeoutMs?: number
  /** Tests: never run Access (write the folder only) / run the build with this instead of PowerShell. */
  folderOnly?: boolean; command?: { file: string; args: string[] }
}): Promise<ExportOutcome> {
  const problem = exportTargetProblem(d.target);
  if (problem) throw new Error(problem);
  const access = d.command !== undefined || (!d.folderOnly && hasAccess());
  const base = (kind: 'accdb' | 'folder', path: string, lines: ExportReportLine[]): ExportOutcome => ({ ok: true, kind, path, report: { source: d.source, target: basename(path), lines } });
  if (!access) {
    const folder = exportFolderFor(d.target);
    // our own earlier export is emptied before the new one; any other folder of that name is left alone
    if (fs.existsSync(folder)) {
      if (!fs.existsSync(join(folder, 'plan.json')) && fs.readdirSync(folder).length > 0) return { ok: false, reason: 'failed' };
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
    const { report } = writeExportFolder(d.db, folder, d.source, d.script, d.opts);
    return base('folder', folder, report);
  }
  const work = fs.mkdtempSync(join(os.tmpdir(), 'bcexport-'));
  try {
    const folder = join(work, 'export');
    const { report, secrets } = writeExportFolder(d.db, folder, d.source, d.script, d.opts);
    fs.mkdirSync(dirname(d.target), { recursive: true });
    const built = join(work, 'out.accdb');   // built apart: the target changes only once the build has succeeded
    const rows = report.filter((l) => l.code === 'tableExported').reduce((n, l) => n + (l.n ?? 0), 0);
    const r = await runAccessExport({
      script: join(folder, BUILD_SCRIPT_NAME), source: folder, out: join(work, 'x'), password: JSON.stringify(secrets), tick: d.tick, signal: d.signal, timeoutMs: d.timeoutMs ?? 120_000 + rows * 2,
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(folder, BUILD_SCRIPT_NAME), '-Folder', folder, '-Out', built, '-Stdin'],
      ...(d.command ? { command: d.command } : {}),
    });
    if (!r.ok) return { ok: false, reason: r.reason === 'noAccess' ? 'noAccess' : r.reason === 'timeout' ? 'timeout' : 'failed' };
    let lines: ExportReportLine[] = [];
    try { lines = JSON.parse(fs.readFileSync(join(folder, 'build-report.json'), 'utf8')) as ExportReportLine[]; } catch { /* no report: the script ended before writing it */ }
    const staged = tempBeside(d.target); // a name no file of the user's can have
    try { fs.copyFileSync(built, staged); fs.renameSync(staged, d.target); } catch { fs.rmSync(staged, { force: true }); return { ok: false, reason: 'failed' }; }
    return base('accdb', d.target, mergeReports(report, lines));
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
}
