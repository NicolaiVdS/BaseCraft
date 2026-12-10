// Web readiness report (G6): every construct of the base's code and objects that the web refuses, with object, place and a fix hint. Pure module.
// Python is scanned token by token (src/shared/web-ready/py-scan.ts), macros and designs by their stored structure. The structural checks
// of the whitelist (what a published object needs) stay in web-publish.ts `readiness`.
import { sameName } from '../../shared/field-types';
import { isActionDefinition, isSqlSource, passThroughOf } from '../../shared/query/definition';
import { reportColumns } from '../../shared/web-ready/report-columns';
import { foldName } from '../../shared/field-types';
import { scanPython, type PyArg } from '../../shared/web-ready/py-scan';
import type { WebApp } from '../../shared/web-app';
import type { SourceInfo } from '../../shared/record-source';
import { tablesOfQuery, type WebWorld } from './web-publish';

export type ReadyCode = 'sqlText' | 'sqlDynamic' | 'sqlSource' | 'files' | 'shell' | 'network' | 'mail' | 'export' | 'odbc' | 'menu' | 'dataMacro' | 'localWrite' | 'attachUpload' | 'notPublished' | 'exportColumns';
export type ReadyKind = 'module' | 'macro' | 'form' | 'report' | 'table' | 'query';
/** Where a conversion applies: a call in a module (offsets of the whole call), an action of a macro (or an embedded one), a record or row source of a design. */
export type ReadyFix =
  | { k: 'pyCall'; module: string; start: number; end: number; callee: string; sql: string; select: boolean }
  | { k: 'macroSql'; object: { kind: 'macro' | 'form' | 'report'; name: string }; path: (string | number)[]; sql: string }
  | { k: 'source'; object: { kind: 'form' | 'report'; name: string }; path: (string | number)[]; sql: string };
export interface ReadyItem { code: ReadyCode; object: { kind: ReadyKind; name: string }; line?: number; where?: string; snippet: string; fix?: ReadyFix }
/** The world of the report: WebWorld plus what only the table designs and links tell. */
export interface ReadyWorld extends WebWorld { /** names of the tables linked to a server (the others are local) */ serverTables?: string[]; /** tables linked through ODBC (read through the desktop's PowerShell, not available to the web server) */ odbcTables?: string[]; attachments?: { table: string; field: string }[];
  /** the columns of each table by name (a query's are not known here) */ columns?: Record<string, string[]>;
  /** what the application says of each query a form is bound to (`describe`), by lower-case name: whether it writes through it, which tables, which table owns each column (web-rights.ts) */
  sources?: Record<string, Pick<SourceInfo, 'updatable' | 'keyTable' | 'tables'> & { fields: { name: string; origin?: { table: string; field: string } }[] }> }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SQL_HEAD = /^\s*(insert|update|delete|select|transform|parameters)\b/i;
const clip = (s: string) => (s.length > 90 ? `${s.slice(0, 87)}...` : s).replace(/\s+/g, ' ');

const MODULE_CODE: Record<string, ReadyCode> = {
  os: 'files', shutil: 'files', pathlib: 'files', glob: 'files', tempfile: 'files', zipfile: 'files', tarfile: 'files', fileinput: 'files',
  subprocess: 'shell', pty: 'shell', multiprocessing: 'shell',
  socket: 'network', ssl: 'network', urllib: 'network', http: 'network', requests: 'network', ftplib: 'network', telnetlib: 'network', webbrowser: 'network', aiohttp: 'network', httpx: 'network',
  smtplib: 'mail', imaplib: 'mail', poplib: 'mail',
  pyodbc: 'odbc', sqlite3: 'odbc', psycopg2: 'odbc', pymssql: 'odbc',
};
const FILE_METHODS = new Set(['read_text', 'write_text', 'read_bytes', 'write_bytes', 'unlink', 'mkdir', 'rmdir', 'rename', 'save_to']);
const DOCMD_CODE: Record<string, ReadyCode> = {
  send_object: 'mail', email_database_object: 'mail', output_to: 'export', export_with_formatting: 'export', save_as: 'export',
  transfer_text: 'files', transfer_spreadsheet: 'files', transfer_database: 'odbc', run_menu_command: 'menu', save_object: 'menu',
  // batch 16: the design operations and the spreadsheet export are refused by the server (objects*, exchangeExportExcelTo)
  copy_object: 'menu', delete_object: 'menu', rename_object: 'menu', open_module: 'menu', navigate_to: 'menu', set_displayed_categories: 'menu', import_export_spreadsheet: 'files', import_export_text: 'files', run_saved_import_export: 'files',
};
const MACRO_CODE: Record<string, ReadyCode> = {
  EMailDatabaseObject: 'mail', SendObject: 'mail', ExportWithFormatting: 'export', OutputTo: 'export', SaveAs: 'export',
  TransferText: 'files', TransferSpreadsheet: 'files', TransferDatabase: 'odbc', RunMenuCommand: 'menu', SaveObject: 'menu',
  RunDataMacro: 'dataMacro', CopyObject: 'menu', DeleteObject: 'menu', RenameObject: 'menu', OpenModule: 'menu', NavigateTo: 'menu', SetDisplayedCategories: 'menu', ImportExportSpreadsheet: 'files', ImportExportText: 'files', RunSavedImportExport: 'files',
};
const OPENERS: Record<string, 'form' | 'report' | 'macro' | 'query'> = { open_form: 'form', open_report: 'report', run_macro: 'macro', open_query: 'query' };

const firstArg = (c: { args: PyArg[]; kwargs: Record<string, PyArg> }): PyArg | undefined => c.args[0] ?? Object.values(c.kwargs)[0];

function pythonItems(world: ReadyWorld, app: WebApp | undefined, out: ReadyItem[]): void {
  const queryNames = world.objects.filter((o) => o.kind === 'query').map((o) => o.name);
  const published = (list: { name: string }[], name: string) => list.some((e) => sameName(e.name, name));
  for (const m of world.modules) {
    const object = { kind: 'module' as const, name: m.name };
    const s = scanPython(m.source);
    const add = (code: ReadyCode, line: number, snippet: string, fix?: ReadyFix) => out.push({ code, object, line, snippet: clip(snippet), ...(fix ? { fix } : {}) });
    const seen = new Set<string>();
    for (const i of s.imports) {
      const code = MODULE_CODE[i.module.split('.')[0]!];
      if (code && !seen.has(`${code}:${i.line}`)) { seen.add(`${code}:${i.line}`); add(code, i.line, `import ${i.module}`); }
    }
    for (const c of s.calls) {
      const last = c.callee.split('.').pop()!;
      const head = c.callee.split('.')[0]!;
      const text = m.source.slice(c.start, c.end);
      if (c.callee === 'open') { add('files', c.line, text); continue; }
      if (head === 'os' && /^(system|popen|startfile|exec\w*|spawn\w*)$/.test(last)) { add('shell', c.line, text); continue; }
      if (FILE_METHODS.has(last) && c.callee.includes('.')) { add('files', c.line, text); continue; }
      const isDocmd = head === 'docmd' && c.callee.split('.').length === 2;
      if (isDocmd && DOCMD_CODE[last]) { add(DOCMD_CODE[last]!, c.line, text); continue; }
      const runsSql = (c.callee === 'db.execute' || c.callee === '.execute' || (isDocmd && last === 'run_sql'));
      const readsSql = c.callee === 'db.open_recordset';
      if (runsSql || readsSql) {
        const a = firstArg(c);
        if (!a) continue;
        if (a.str !== null) {
          if (SQL_HEAD.test(a.str)) {
            const select = /^\s*(select|transform|parameters)\b/i.test(a.str);
            // a SELECT run by db.execute is an error at run time already: reported, not converted
            add(readsSql ? 'sqlSource' : 'sqlText', c.line, text, c.callee === '.execute' || (runsSql && select) || (readsSql && !select) ? undefined : { k: 'pyCall', module: m.name, start: c.start, end: c.end, callee: c.callee, sql: a.str, select });
          } else if (queryNames.some((q) => sameName(q, a.str!))) {
            // a saved query run by its name: the accounts that run the module need it published
            if (app && published(app.modules, m.name) && !published(app.queries, a.str)) add('notPublished', c.line, text);
          } else if (runsSql) add('sqlDynamic', c.line, text);
        } else if (/["'][\s(]*(insert|update|delete|select|transform|parameters)\b/i.test(a.text) || runsSql) add('sqlDynamic', c.line, text);
        continue;
      }
      const opens = isDocmd ? OPENERS[last] : undefined;
      if (opens && app) {
        const a = firstArg(c);
        const list = opens === 'form' ? app.forms : opens === 'report' ? app.reports : opens === 'macro' ? app.macros : app.queries;
        if (a?.str && !published(list, a.str)) add('notPublished', c.line, text);
      }
    }
  }
}

/** Every macro action of a definition with the JSON path of its node (`items` of a macro, nested blocks included). */
function macroNodes(items: unknown, path: (string | number)[], out: { path: (string | number)[]; action: string; args: Record<string, unknown> }[]): void {
  if (!Array.isArray(items)) return;
  items.forEach((i, n) => {
    if (!isObj(i)) return;
    const p = [...path, n];
    if (i.k === 'action') out.push({ path: p, action: String(i.action), args: isObj(i.args) ? i.args : {} });
    else {
      macroNodes(i.items, [...p, 'items'], out);
      macroNodes(i.else, [...p, 'else'], out);
      (Array.isArray(i.branches) ? i.branches : []).forEach((b, bn) => macroNodes(isObj(b) ? b.items : null, [...p, 'branches', bn, 'items'], out));
    }
  });
}
/** Macros stored in an event property: `{ embedded: { items } }` anywhere in a design. */
function embeddedMacros(def: unknown, path: (string | number)[], out: { path: (string | number)[]; items: unknown }[]): void {
  if (Array.isArray(def)) def.forEach((x, i) => embeddedMacros(x, [...path, i], out));
  else if (isObj(def)) for (const [k, v] of Object.entries(def)) {
    if (k === 'embedded' && isObj(v) && Array.isArray(v.items)) out.push({ path: [...path, k, 'items'], items: v.items });
    else embeddedMacros(v, [...path, k], out);
  }
}

function macroItems(world: ReadyWorld, out: ReadyItem[]): void {
  for (const o of world.objects) {
    if (o.kind !== 'macro' && o.kind !== 'form' && o.kind !== 'report') continue;
    const groups: { path: (string | number)[]; items: unknown }[] = [];
    if (o.kind === 'macro') groups.push({ path: ['items'], items: isObj(o.definition) ? o.definition.items : null });
    else embeddedMacros(o.definition, [], groups);
    for (const g of groups) {
      const nodes: Parameters<typeof macroNodes>[2] = [];
      macroNodes(g.items, g.path, nodes);
      for (const a of nodes) {
        const where = o.kind === 'macro' ? `#${nodes.indexOf(a) + 1} ${a.action}` : `${String(g.path[g.path.length - 3] ?? '')} #${nodes.indexOf(a) + 1} ${a.action}`.trim();
        const object = { kind: o.kind, name: o.name };
        if (a.action === 'RunSQL') {
          const sql = typeof a.args.SQLStatement === 'string' ? a.args.SQLStatement : '';
          const constant = sql !== '' && !sql.startsWith('=');
          out.push({ code: constant || sql === '' ? 'sqlText' : 'sqlDynamic', object, where, snippet: clip(sql),
            ...(constant && !/^\s*select\b/i.test(sql) ? { fix: { k: 'macroSql' as const, object: object as { kind: 'macro' | 'form' | 'report'; name: string }, path: a.path, sql } } : {}) });
        } else if (MACRO_CODE[a.action]) out.push({ code: MACRO_CODE[a.action]!, object, where, snippet: a.action });
      }
    }
  }
}

/** Record and row sources typed as SQL in a form or report. */
function sourceItems(world: ReadyWorld, out: ReadyItem[]): void {
  for (const o of world.objects) {
    if (o.kind !== 'form' && o.kind !== 'report') continue;
    const def = o.definition;
    if (!isObj(def)) continue;
    const object = { kind: o.kind, name: o.name };
    const rs = def.recordSource;
    if (isObj(rs) && rs.kind === 'sql' && typeof rs.sql === 'string') out.push({ code: 'sqlSource', object, where: 'Record Source', snippet: clip(rs.sql), fix: { k: 'source', object, path: ['recordSource'], sql: rs.sql } });
    (Array.isArray(def.sections) ? def.sections : []).forEach((s, si) => {
      const walk = (list: unknown, path: (string | number)[]): void => {
        (Array.isArray(list) ? list : []).forEach((c, ci) => {
          if (!isObj(c)) return;
          const p = [...path, ci];
          const props = isObj(c.props) ? c.props : {};
          if (props.RowSourceType !== 'valueList' && typeof props.RowSource === 'string' && isSqlSource(props.RowSource))
            out.push({ code: 'sqlSource', object, where: `${String(c.name ?? '')} Row Source`.trim(), snippet: clip(props.RowSource), fix: { k: 'source', object, path: [...p, 'props', 'RowSource'], sql: props.RowSource } });
          walk(c.controls, [...p, 'controls']);
        });
      };
      walk(isObj(s) ? s.controls : null, ['sections', si, 'controls']);
    });
  }
}

function tableItems(world: ReadyWorld, app: WebApp | undefined, out: ReadyItem[], serve: boolean): void {
  if (!app) return;
  const server = world.serverTables;
  // the separate server opens the published file read-only; the desktop's Serve writes the local tables of the open base as the window does (docs/web.md)
  const local = (t: string) => !serve && server !== undefined && !server.some((s) => sameName(s, t)) && !world.dataFileTables?.some((d) => sameName(d, t));
  for (const t of app.tables) {
    const write = [...t.insert, ...t.update, ...t.delete];
    if (local(t.name) && write.length) out.push({ code: 'localWrite', object: { kind: 'table', name: t.name }, snippet: t.name });
    if (world.attachments?.some((a) => sameName(a.table, t.name))) out.push({ code: 'attachUpload', object: { kind: 'table', name: t.name }, snippet: world.attachments.filter((a) => sameName(a.table, t.name)).map((a) => a.field).join(', ') });
  }
  // a report that lets an export out, on a table with columns it never reads: the server exports only what the report reads (informational)
  for (const r of app.reports) {
    if (!r.export.some((x) => x !== 'pdf')) continue;
    const def = world.objects.find((o) => o.kind === 'report' && sameName(o.name, r.name))?.definition;
    const rs = isObj(def) && isObj(def.recordSource) ? def.recordSource : null;
    const cols = rs?.kind === 'table' && typeof rs.name === 'string' ? Object.entries(world.columns ?? {}).find(([k]) => sameName(k, rs.name as string))?.[1] : undefined;
    if (!cols) continue;
    const used = new Set(reportColumns(def).map(foldName));
    const extra = cols.filter((c) => !used.has(foldName(c)));
    if (extra.length) out.push({ code: 'exportColumns', object: { kind: 'report', name: r.name }, snippet: clip(extra.join(', ')) });
  }
  for (const q of app.queries) {
    if (q.kind !== 'action') continue;
    const o = world.objects.find((x) => x.kind === 'query' && sameName(x.name, q.name));
    if (!o || passThroughOf(o.definition) !== null || !isActionDefinition(o.definition)) continue;
    const hit = tablesOfQuery(world, o).find((t) => local(t));
    if (hit) out.push({ code: 'localWrite', object: { kind: 'query', name: q.name }, snippet: hit });
  }
}

/** The findings, in a stable order: Python, macros, designs' SQL sources, tables. `app` (optional) adds what depends on the whitelist. `serve`: the desktop's Serve on the network, which writes local tables. */
export function webReport(world: ReadyWorld, app?: WebApp, serve = false): ReadyItem[] {
  const out: ReadyItem[] = [];
  pythonItems(world, app, out);
  macroItems(world, out);
  sourceItems(world, out);
  tableItems(world, app, out, serve);
  return out;
}

/** What each code says and what to do, in English, for the server's console (`ready`): the dialog's own words (webready.short / webready.hint of the catalogue; web-ready.test.ts holds the two together). */
export const READY_TEXT: Record<ReadyCode, { short: string; hint: string }> = {
  sqlText: { short: 'Runs SQL text', hint: 'Convert it to a saved query that the code runs by name.' },
  sqlDynamic: { short: 'Builds SQL text at run time', hint: 'Save a query with parameters and run it by name, passing the values.' },
  sqlSource: { short: 'SQL text as a record source', hint: 'Save the SQL as a query and name it as the source.' },
  files: { short: 'Uses files on the server', hint: 'Keep data in tables; the user downloads reports and exports from the browser.' },
  shell: { short: 'Launches programs', hint: 'Move it out of the web application.' },
  network: { short: 'Opens network connections', hint: 'Move it out of the web application, or do it on the database server.' },
  mail: { short: 'Sends mail', hint: 'Do it outside the web application.' },
  export: { short: 'Writes an export file', hint: 'Publish the report with the export format instead.' },
  odbc: { short: 'Talks directly to another database', hint: 'Link the table through a server link instead.' },
  menu: { short: 'Uses a menu command', hint: 'Remove it from the code the web runs.' },
  dataMacro: { short: 'Runs a data macro of a table', hint: 'Remove it: a data macro runs only in the desktop data engine.' },
  localWrite: { short: 'Local table is read-only on the separate web server', hint: 'Link the table to PostgreSQL or SQL Server to write it, put it in a Split Database data file beside the base, publish it read-only, or use Serve on the network.' },
  attachUpload: { short: 'Attachment columns: no upload', hint: 'Add the files in the desktop application.' },
  notPublished: { short: 'Uses an unpublished object', hint: 'Publish that object, or remove the call.' },
  exportColumns: { short: 'Export omits columns', hint: 'Informational: add the columns to the report if the export needs them.' },
};

/** The one-line text of an item (English, for the server's console and the CLI; the dialog uses the catalogue). */
export function itemText(i: ReadyItem): string {
  const at = i.line !== undefined ? ` line ${i.line}` : i.where ? ` ${i.where}` : '';
  return `${i.object.kind} ${i.object.name}${at}: ${i.code} (${i.snippet})`;
}

/** The findings of one object. `shared` is the code when the group has several findings that all share it (its advice is then said once). */
export interface ReadyGroup { object: ReadyItem['object']; items: ReadyItem[]; shared: ReadyCode | null }
const NAV_KINDS: ReadyKind[] = ['table', 'query', 'form', 'report', 'macro', 'module'];

/** The report by object, objects in the order of the Navigation Pane (kind, then name); the findings of an object keep their order. */
export function groupReport(items: ReadyItem[]): ReadyGroup[] {
  const map = new Map<string, ReadyGroup>();
  for (const i of items) {
    const key = `${i.object.kind}:${foldName(i.object.name)}`;
    const g = map.get(key) ?? { object: i.object, items: [], shared: null };
    g.items.push(i);
    map.set(key, g);
  }
  const groups = [...map.values()];
  for (const g of groups) g.shared = g.items.length > 1 && g.items.every((i) => i.code === g.items[0]!.code) ? g.items[0]!.code : null;
  const rank = (g: ReadyGroup) => NAV_KINDS.indexOf(g.object.kind);
  return groups.sort((a, b) => rank(a) - rank(b) || foldName(a.object.name).localeCompare(foldName(b.object.name)));
}

/** The groups open at first: all of them up to `limit` findings in all, else the first ones that fit (at least the first). */
export function openGroups(groups: ReadyGroup[], limit = 8): Set<number> {
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const open = new Set<number>();
  let run = 0;
  groups.forEach((g, n) => { run += g.items.length; if (total <= limit || run <= limit || n === 0) open.add(n); });
  return open;
}
