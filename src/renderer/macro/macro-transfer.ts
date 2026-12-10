// The macro actions that move a table or query to and from a file (macros-01): ImportExportText (Access's TransferText), ImportExportSpreadsheet
// (TransferSpreadsheet) and RunSavedImportExport. A path a macro names is never trusted here: the main process refuses it unless the content is
// enabled and it is an absolute path of the right kind of file (exportTextTo, exportExcelTo, importText.allowPath); the import then reads it with
// the readers of the import dialogs. A saved import or export runs as its dialog runs it (the file is asked again, as the first time).
import { defaultExportSpec, EXCEL_SPEC } from '../../shared/exchange';
import { sameName } from '../../shared/field-types';
import type { ImportPlan, ImportSpec, ImportResult } from '../../shared/import-text';
import type { ExportSource } from '../../shared/exchange';
import { localeInfo } from '../../shared/locale-format';
import { api } from '../bridge';
import { exportObject } from '../exchange/export';
import { runSavedImportNamed } from '../exchange/saved-import';
import type { MacroShellDeps } from './macro-shell';

const refused = (code: string, name = '') => new Error(name ? `bc:${code}||${name}` : `bc:${code}`);
/** The main process allows the path, or says the file is not there (bc:fileNotFound, which carries no name): named here. */
const allow = (file: string): Promise<string> => api.importText.allowPath(file).catch((e: unknown) => { throw /bc:fileNotFound/.test(e instanceof Error ? e.message : '') ? refused('fileNotFound', file) : e; });

async function source(name: string): Promise<ExportSource> {
  if (!name.trim()) throw refused('missingArgument');
  if ((await api.tables.list()).some((t) => sameName(t.name, name))) return { ref: { kind: 'table', name: (await api.tables.list()).find((t) => sameName(t.name, name))!.name } };
  const q = (await api.objects.list('query')).find((x) => sameName(x.name, name));
  if (!q) throw refused('notFound', name);
  const info = await api.sources.describe({ kind: 'query', name: q.name });   // an action query: bc:notSelectQuery
  if (info.parameters.length) throw refused('commandUnavailable');   // a parameter query has no one to ask in a macro that writes a file
  return { ref: { kind: 'query', name: q.name } };
}

/** The plan that imports the file into `table`: a new table when there is none, else rows appended (the file's columns going to the table's fields by name, or by position
 *  when the file has no header). */
async function planFor(spec: ImportSpec, table: string): Promise<ImportPlan> {
  const existing = (await api.tables.list()).find((t) => sameName(t.name, table));
  if (!existing) return { spec, target: { kind: 'new', table, primaryKey: { kind: 'auto' } } };
  const fields = (await api.tables.design(existing.name)).fields.map((f) => f.name);
  const mapping = spec.fields.map((f, i) => (f.skip ? null : spec.hasHeader ? fields.find((n) => sameName(n, f.name)) ?? null : fields[i] ?? null));
  return { spec, target: { kind: 'append', table: existing.name, mapping } };
}
function importFailed(r: Extract<ImportResult, { ok: false }>): Error {
  return refused(r.reason === 'nameExists' ? 'opRefused' : 'actionNotRun', r.reason === 'nameExists' ? 'nameExists' : '');
}

export async function transferText(d: MacroShellDeps, a: Record<string, string | undefined>): Promise<void> {
  const file = (a.FileName ?? '').trim();
  if (!file) throw refused('missingArgument');
  const header = a.HasFieldNames === 'yes';
  if (a.TransferType === 'export') {
    if ((a.SpecificationName ?? '').trim()) throw refused('commandUnavailable');   // BaseCraft keeps import specifications only
    const region = localeInfo((await api.app.getSettings()).region);
    const r = await api.exchange.exportTextTo(await source(a.TableName ?? ''), { ...defaultExportSpec(region), hasHeader: header }, file);
    if (!r.ok) throw r.reason === 'tooManyRows' ? refused('tooManyRows', String(r.limit)) : new Error('bc:actionCancelled');
    return;
  }
  const table = (a.TableName ?? '').trim();
  if (!table) throw refused('missingArgument');
  const path = await allow(file);
  let spec: ImportSpec | null = null;
  const name = (a.SpecificationName ?? '').trim();
  if (name) { spec = (await api.importText.specs())[name] ?? null; if (!spec) throw refused('notFound', name); }
  let preview = await api.importText.preview(path, spec);
  if (!spec && preview.spec.hasHeader !== header) preview = await api.importText.preview(path, { ...preview.spec, hasHeader: header });   // Has Field Names says whether the first line is names
  const r = await api.importText.run(path, await planFor(preview.spec, table));
  if (!r.ok) throw importFailed(r);
  await d.dispatch({ type: 'tableSaved', name: r.table });
}

export async function transferSpreadsheet(d: MacroShellDeps, a: Record<string, string | undefined>): Promise<void> {
  const file = (a.FileName ?? '').trim();
  if (!file) throw refused('missingArgument');
  if (a.TransferType === 'export') {
    const r = await api.exchange.exportExcelTo(await source(a.TableName ?? ''), file);
    if (!r.ok) throw r.reason === 'tooManyRows' ? refused('tooManyRows', String(r.limit)) : new Error('bc:actionCancelled');
    return;
  }
  const table = (a.TableName ?? '').trim();
  if (!table) throw refused('missingArgument');
  const path = await allow(file);
  const header = a.HasFieldNames === 'yes';
  const preview = await api.importExcel.preview(path, null, header);
  const plan = await planFor({ ...EXCEL_SPEC, hasHeader: header, fields: preview.fields }, table);
  const r = await api.importExcel.run(path, preview.sheet, header, plan);
  if (!r.ok) throw importFailed(r);
  await d.dispatch({ type: 'tableSaved', name: r.table });
}
/** A saved export or import by name, run as its dialog runs it. */
export async function runSavedTransfer(d: MacroShellDeps, name: string): Promise<void> {
  const n = name.trim();
  if (!n) throw refused('missingArgument');
  const exports = await api.exchange.savedList(), at = Object.keys(exports).find((k) => sameName(k, n));
  if (at) {
    const e = exports[at]!, region = localeInfo((await api.app.getSettings()).region);
    await exportObject({ modal: d.modal, region }, e.format, { ref: { kind: e.kind, name: e.name } }, e.name, { spec: e.spec });
    return;
  }
  const imports = await api.exchange.savedImportList(), ai = Object.keys(imports).find((k) => sameName(k, n));
  if (!ai) throw refused('notFound', n);
  if (await runSavedImportNamed(d.modal, ai)) { await d.dispatch({ type: 'listsChanged' }); await d.dispatch({ type: 'tablesChanged' }); }
}
