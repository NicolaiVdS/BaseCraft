// Export to .accdb, P1: the plan and the data files. Reads a BaseCraft base (a checked copy, read-only) and writes into the export
// folder `plan.json`'s content (returned), `data/<n>.csv` (typed text for Access's text driver), `attachments/<n>/<file>`.
// No Access here: the same folder is what a Linux or macOS BaseCraft hands to a PC with Access (resources/access-build.ps1).
import fs from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  columnWidthsText, isCalculated, isValidObjectName, lookupOf, serverComputed, type FieldDef, type LookupProps, type TableDesign,
} from '../../shared/field-types';
import type {
  AccType, BuildPlan, ExportReportLine, PlanAttachment, PlanConnection, PlanField, PlanIndex, PlanLink, PlanLookup, PlanQuery, PlanRelation, PlanTable,
} from '../../shared/access-write/model';
import { attachmentName, diskName } from '../../shared/attachments';
import { printAccessSql } from '../../shared/query/print';
import { parseSql } from '../../shared/query/sql-parser';
import { listRelations, listTables, tableDesign } from '../db/schema';
import { parseObject } from '../db/props';
import { serverOf } from '../links/network';
import { startupOptions } from '../db/startup';
import { baseTheme } from '../db/theme';
import { writeDocuments } from './access-objects';
import { accessFormat } from '../../shared/access-write/format';

/** Stand-ins for an empty string in a CSV (the text driver reads '' as Null): the first one no value of the column equals; the script
 *  turns it back into '' after the load. One character, so it fits any Text size. */
const EMPTY_MARKS = ['\u00A7', '\u00B6', '\u2022', '\u00A4', '~', '^', '\u0001', '\u0002'];
const q = (n: string): string => `"${n.replace(/"/g, '""')}"`;
/** How a text column carries its empty strings: none to carry, a mark, or null (kept as Null: no free mark, or the field refuses ''). */
function emptyMark(db: DatabaseSync, table: string, f: FieldDef): { mark?: string; lost?: true } {
  const has = (v: string): boolean => db.prepare(`SELECT 1 FROM ${q(table)} WHERE ${q(f.name)} = ? LIMIT 1`).get(v) !== undefined;
  if (!has('')) return {};
  if (f.props.allowZeroLength === false) return { lost: true };
  const mark = EMPTY_MARKS.find((m) => !has(m));
  return mark === undefined ? { lost: true } : { mark };
}
/** Access refuses names over 64 characters and these characters. */
const accessName = (n: string): boolean => isValidObjectName(n) && [...n].length <= 64 && !/[.!`[\]]/.test(n) && !/^\s/.test(n) && !/^(MSys|USys)/i.test(n);

export interface Credential { user: string; password: string }
export interface PlanOptions {
  /** The stored credential of a server source (kind, params as stored); null: none. Never written to a file. */
  credentialFor?: (kind: string, params: Record<string, unknown>) => Credential | null;
  /** Where the base lives and whether its content is enabled: a file link to another computer (Access opens it while it builds) is carried only
   *  when it is; without this, none is (as BaseCraft itself does not open such a file before Enable Content). */
  files?: { own: string; platform: NodeJS.Platform; allowForeign: boolean };
}
export interface PlanResult { plan: BuildPlan; report: ExportReportLine[]; /** credential key -> password, for the script's stdin only */ secrets: Record<string, string> }

function accType(f: FieldDef): AccType {
  const p = f.props;
  switch (p.type) {
    case 'autoNumber': return 'counter';
    case 'shortText': return 'text';
    case 'longText': case 'hyperlink': return 'memo';
    case 'currency': return 'currency';
    case 'dateTime': return 'date';
    case 'yesNo': return 'yesNo';
    case 'attachment': return 'attachment';
    case 'number': {
      const s = p.numberSize ?? 'longInteger';
      return s === 'longInteger' ? 'long' : s;
    }
  }
}

const quote = (s: string): string => `"${s.replace(/"/g, '""')}"`;
/** Twips -> Access's width text in cm, decimal point. */
const widths = (w: number[] | undefined): string => (w && w.length ? columnWidthsText(w, '.') : '');
function lookupPlan(l: LookupProps): PlanLookup {
  const base = {
    control: l.displayControl === 'listBox' ? 'list' as const : 'combo' as const,
    boundColumn: l.boundColumn ?? 1, columnCount: l.columnCount ?? 1, columnHeads: l.columnHeads ?? false,
    columnWidths: widths(l.columnWidths), listRows: l.listRows ?? 16, listWidth: l.listWidth === undefined ? 'Auto' : columnWidthsText([l.listWidth], '.'),
    limitToList: l.limitToList, allowValueListEdits: l.allowValueListEdits ?? true,
  };
  if (l.kind === 'values') return { ...base, sourceType: 'Value List', source: l.values.map(quote).join(';') };
  if (l.kind === 'fieldList') return { ...base, sourceType: 'Field List', source: l.table };
  return { ...base, sourceType: 'Table/Query', source: l.table };
}

function fieldPlan(f: FieldDef, csv: number | undefined): PlanField {
  const p = f.props;
  const type = accType(f);
  const out: PlanField = {
    name: f.name, type, required: p.required && !isCalculated(p) && p.type !== 'yesNo',
    allowZeroLength: p.allowZeroLength !== false,
  };
  if (csv !== undefined) out.csv = csv;
  if (type === 'text') out.size = Math.max(1, Math.min(255, Number.isInteger(p.size) ? p.size! : 255));
  if (type === 'decimal') { out.precision = Math.min(28, p.precision ?? 18); out.scale = Math.min(out.precision, p.scale ?? 0); }
  if (p.type === 'hyperlink' || (p.type === 'longText' && p.accessHyperlink === true)) out.hyperlink = true; // a marked Long Text already holds Access's string (text#address#...): written as it is
  if (p.type === 'longText' && p.textFormat === 'rich') out.richText = true;
  if (p.defaultValue) out.defaultValue = p.defaultValue;
  if (p.validationRule) out.validationRule = p.validationRule;
  if (p.validationText) out.validationText = p.validationText;
  if (p.caption) out.caption = p.caption;
  if (p.description) out.description = p.description;
  if (p.format) out.format = accessFormat(p.format);
  if (p.inputMask) out.inputMask = p.inputMask;
  if (typeof p.decimalPlaces === 'number') out.decimalPlaces = p.decimalPlaces;
  if (isCalculated(p)) out.calculated = p.calculated;
  if (typeof p.columnWidth === 'number') out.columnWidth = p.columnWidth;
  const l = lookupOf(f);
  if (l) out.lookup = lookupPlan(l);
  return out;
}

/** A file name Windows keeps as written: no path characters, never '.', '..' or empty. */
const safeName = (n: string): string => { const x = n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, ''); return x === '' ? 'file' : x; };
const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
/** The stored date ('YYYY-MM-DD' or 'YYYY-MM-DD HH:MM:SS') as the CSV's `yyyy-mm-dd hh:nn:ss`; null: Access cannot hold it (before year 100). */
function csvDate(v: string): string | null {
  const tm = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v);
  if (tm) return `1899-12-30 ${tm[1]}:${tm[2]}:${tm[3] ?? '00'}`;   // a time of day: Access's date 0
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  if (!m || Number(m[1]) < 100) return null;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}`;
}

interface Written { rows: number; lost: Map<string, number>; emptyLost: string[]; attachments: PlanAttachment[] }

/** One table's rows as CSV (every text field quoted, `;`, UTF-8 without a mark, CRLF) and its attachment files. */
function writeRows(db: DatabaseSync, d: TableDesign, fields: PlanField[], key: string | undefined, dir: string, file: string, attDir: string, nextFile: { n: number }, marks: Map<string, string>, emptyLost: Set<string>): Written {
  const cols = d.fields.map((f) => `"${f.name.replace(/"/g, '""')}"`).join(', ');
  const order = d.fields.map((f) => ({ f, pf: fields.find((x) => x.name === f.name)! }));
  const fd = fs.openSync(join(dir, file), 'w');
  const lost = new Map<string, number>();
  const attachments: PlanAttachment[] = [];
  const setFiles = db.prepare('SELECT id, name, data FROM bc_attachments WHERE set_id = ? ORDER BY id');
  let rows = 0;
  let buf: string[] = [];
  const flush = (): void => { if (buf.length) { fs.writeSync(fd, buf.join('')); buf = []; } };
  try {
    const stmt = db.prepare(`SELECT ${cols} FROM "${d.name.replace(/"/g, '""')}"`);
    for (const r of stmt.iterate() as Iterable<Record<string, unknown>>) {
      const line: string[] = [];
      for (const { f, pf } of order) {
        const v = r[f.name];
        if (f.props.type === 'attachment') {
          if (typeof v === 'number' && key !== undefined) {
            const files = (setFiles.all(v) as { id: number; name: string; data: Uint8Array }[]).map((a) => {
              const rel = join(attDir, String(nextFile.n++));
              fs.mkdirSync(join(dir, '..', rel), { recursive: true });
              const name = diskName(attachmentName(a.name) ?? 'attachment'); // a plain file name, whatever the base holds
              fs.writeFileSync(join(dir, '..', rel, name), a.data);
              return { name, file: `${rel.replace(/\\/g, '/')}/${name}` };
            });
            const k = r[key];
            if (files.length && (typeof k === 'string' || typeof k === 'number')) attachments.push({ field: f.name, key: k, files });
          } else if (typeof v === 'number') lost.set(f.name, (lost.get(f.name) ?? 0) + 1);
          continue;
        }
        if (v === null || v === undefined) { line[pf.csv!] = ''; continue; }
        switch (f.props.type) {
          case 'shortText': case 'longText': case 'hyperlink': {
            let s = String(v);
            if (f.props.type === 'hyperlink' && s !== '') s = `${s}#${s}#`;
            if (s === '') { const m = marks.get(f.name); if (m === undefined) { line[pf.csv!] = ''; break; } s = m; }
            line[pf.csv!] = quote(s);
            break;
          }
          case 'dateTime': {
            const s = csvDate(String(v));
            if (s === null) lost.set(f.name, (lost.get(f.name) ?? 0) + 1);
            line[pf.csv!] = s ?? '';
            break;
          }
          case 'yesNo': line[pf.csv!] = v ? '-1' : '0'; break;
          case 'currency': line[pf.csv!] = Number(v).toFixed(4); break;
          case 'number': line[pf.csv!] = typeof v === 'number' ? String(v) : String(v); break;
          default: line[pf.csv!] = String(v);
        }
      }
      buf.push(`${line.join(';')}\r\n`);
      rows++;
      if (buf.length >= 2000) flush();
    }
    flush();
  } finally { fs.closeSync(fd); }
  return { rows, lost, emptyLost: [...emptyLost], attachments };
}

function indexesOf(d: TableDesign, report: ExportReportLine[]): PlanIndex[] {
  const names = new Set(d.fields.map((f) => f.name.toLowerCase()));
  const out: PlanIndex[] = [];
  for (const f of d.fields) {
    const p = f.props;
    if (p.primaryKey || p.indexed === 'no' || p.type === 'attachment' || p.type === 'longText' || p.type === 'hyperlink') continue;
    out.push({ name: f.name, fields: [{ name: f.name, desc: false }], unique: p.indexed === 'yesNoDuplicates' });
  }
  for (const ix of d.indexes ?? []) {
    if (!ix.fields.every((x) => names.has(x.name.toLowerCase())) || out.some((o) => o.name.toLowerCase() === ix.name.toLowerCase())) { report.push({ code: 'indexNotCarried', object: d.name, part: ix.name }); continue; }
    out.push({ name: ix.name, fields: ix.fields.map((x) => ({ name: x.name, desc: x.desc })), unique: ix.unique });
  }
  return out;
}

// ---------- links and queries ----------

const PG_DRIVERS = ['PostgreSQL Unicode(x64)', 'PostgreSQL Unicode', 'PostgreSQL ANSI(x64)', 'PostgreSQL ANSI'];
const MS_DRIVERS = ['ODBC Driver 18 for SQL Server', 'ODBC Driver 17 for SQL Server', 'SQL Server'];
interface SourceRow { id: string; kind: string; props: Record<string, unknown> }

function connectionOf(s: SourceRow, opts: PlanOptions, secrets: Record<string, string>): PlanConnection | null {
  const p = s.props;
  const str = (k: string): string | undefined => (typeof p[k] === 'string' ? (p[k] as string) : undefined);
  let c: PlanConnection;
  if (s.kind === 'postgresql') c = { kind: 'postgresql', drivers: PG_DRIVERS, server: str('host'), port: typeof p.port === 'number' ? p.port : 5432, database: str('database'), user: str('user'), tls: p.tls as PlanConnection['tls'] };
  else if (s.kind === 'sqlserver') c = { kind: 'sqlserver', drivers: MS_DRIVERS, server: `${str('host') ?? ''}${str('instance') ? `\\${str('instance')}` : ''}`, ...(str('instance') ? {} : { port: typeof p.port === 'number' ? p.port : 1433 }), database: str('database'), user: str('user'), tls: p.tls as PlanConnection['tls'] };
  else if (s.kind === 'odbc') c = { kind: 'odbc', drivers: [], connection: str('connection'), user: str('user') };
  else return null;
  const cred = opts.credentialFor?.(s.kind, p) ?? null;
  if (cred) { c.credential = s.id; c.user = cred.user || c.user; secrets[s.id] = cred.password; }
  return c;
}

function sourceOfQuery(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) { for (const x of node) sourceOfQuery(x, out); return; }
  if (node === null || typeof node !== 'object') return;
  const o = node as Record<string, unknown>;
  if (o.k === 'source' && typeof o.name === 'string') out.add(o.name.toLowerCase());
  for (const v of Object.values(o)) sourceOfQuery(v, out);
}

/** The queries in an order where each comes after the queries it reads (a cycle keeps its stored order). */
function dependencyOrder(qs: { name: string; deps: Set<string> }[]): string[] {
  const names = new Set(qs.map((q) => q.name.toLowerCase()));
  const done: string[] = [];
  const seen = new Set<string>();
  const visit = (q: { name: string; deps: Set<string> }, stack: Set<string>): void => {
    const k = q.name.toLowerCase();
    if (seen.has(k) || stack.has(k)) return;
    stack.add(k);
    for (const d of q.deps) if (d !== k && names.has(d)) visit(qs.find((x) => x.name.toLowerCase() === d)!, stack);
    stack.delete(k); seen.add(k); done.push(q.name);
  };
  for (const q of qs) visit(q, new Set());
  return done;
}

/** The plan of the open base `db`, and the data files in `dir`. `dir` exists and is empty (or holds a previous export). */
export function buildExportPlan(db: DatabaseSync, dir: string, source: string, opts: PlanOptions = {}): PlanResult {
  const report: ExportReportLine[] = [];
  const secrets: Record<string, string> = {};
  const dataDir = join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const nextFile = { n: 1 };
  const tables: PlanTable[] = [];
  const exported = new Set<string>();

  listTables(db).forEach((t, i) => {
    if (!accessName(t.name)) { report.push({ code: 'tableNotExported', object: t.name, reason: 'name' }); return; }
    const d = tableDesign(db, t.name);
    let csv = 0;
    const fields = d.fields.map((f) => fieldPlan(f, f.props.type === 'attachment' ? undefined : csv++));
    const pk = d.fields.filter((f) => f.props.primaryKey).map((f) => f.name);
    const keyField = pk.length === 1 ? pk[0] : undefined;
    const file = `t${i + 1}.csv`;
    const marks = new Map<string, string>();
    const emptyLost = new Set<string>();
    for (const f of d.fields) {
      if (!['shortText', 'longText', 'hyperlink'].includes(f.props.type)) continue;
      const m = emptyMark(db, d.name, f);
      if (m.mark !== undefined) marks.set(f.name, m.mark);
      if (m.lost) { emptyLost.add(f.name); report.push({ code: 'valuesLost', object: d.name, part: f.name, reason: 'emptyString' }); }
    }
    const w = writeRows(db, d, fields, keyField, dataDir, file, 'attachments', nextFile, marks, emptyLost);
    for (const f of d.fields) {
      const p = f.props;
      if (p.type === 'number' && p.numberSize === 'decimal' && (p.precision ?? 18) > 28) report.push({ code: 'fieldApproximated', object: d.name, part: f.name, reason: 'decimalDouble' });
      if (serverComputed(p) && !isCalculated(p)) report.push({ code: 'fieldApproximated', object: d.name, part: f.name, reason: 'format' });
    }
    for (const [field, n] of w.lost) report.push({ code: 'valuesLost', object: d.name, part: field, n, reason: d.fields.find((x) => x.name === field)?.props.type === 'attachment' ? 'attachmentKey' : 'dateRange' });
    const ixs = indexesOf(d, report);
    tables.push({
      name: d.name, ...(d.description ? { description: d.description } : {}), ...(d.validationRule ? { validationRule: d.validationRule } : {}),
      ...(d.validationText ? { validationText: d.validationText } : {}),
      fields, primaryKey: pk, indexes: ixs, rows: w.rows, dataFile: file, emptyMarks: [...marks].map(([field, mark]) => ({ field, mark })), ...(keyField ? { keyField } : {}), attachments: w.attachments,
    });
    exported.add(d.name.toLowerCase());
    report.push({ code: 'tableExported', object: d.name, n: w.rows });
  });

  const relations: PlanRelation[] = [];
  for (const r of listRelations(db)) {
    if (!exported.has(r.parentTable.toLowerCase()) || !exported.has(r.childTable.toLowerCase())) { report.push({ code: 'relationNotExported', object: r.name, reason: 'refused' }); continue; }
    relations.push({ name: r.name, parent: r.parentTable, child: r.childTable, parentFields: r.parentFields, childFields: r.childFields,
      enforce: r.enforce, cascadeUpdate: r.cascadeUpdate, cascadeDelete: r.cascadeDelete, joinType: r.joinType });
  }

  // sources and links
  const sources = new Map<string, SourceRow>();
  for (const r of db.prepare('SELECT id, kind, props FROM bc_sources').all() as { id: string; kind: string; props: string }[]) sources.set(r.id, { id: r.id, kind: r.kind, props: parseObject(r.props) });
  const links: PlanLink[] = [];
  const linkNames = new Set<string>();
  for (const l of db.prepare('SELECT name, source_id, remote_name, props FROM bc_links').all() as { name: string; source_id: string; remote_name: string; props: string }[]) {
    const s = sources.get(l.source_id);
    const lp = parseObject(l.props);
    if (!s || !accessName(l.name)) { report.push({ code: 'linkNotExported', object: l.name, reason: 'unreadable' }); continue; }
    const path = typeof s.props.path === 'string' ? s.props.path : '';
    if (['excel', 'text', 'access'].includes(s.kind)) {
      const platform = opts.files?.platform ?? process.platform, server = serverOf(path, platform);
      if (server !== null && !opts.files?.allowForeign && server !== (opts.files ? serverOf(opts.files.own, platform) : null)) { report.push({ code: 'linkNotExported', object: l.name, reason: 'contentDisabled' }); continue; }
    }
    if (s.kind === 'postgresql' || s.kind === 'sqlserver' || s.kind === 'odbc') {
      const c = connectionOf(s, opts, secrets);
      if (!c) { report.push({ code: 'linkNotExported', object: l.name, reason: 'unreadable' }); continue; }
      const odbc = lp.odbc as { table?: string; schema?: string } | undefined;
      const remote = s.kind === 'odbc' ? odbc?.table ?? l.remote_name : l.remote_name;
      const schema = s.kind === 'odbc' ? odbc?.schema : typeof lp.schema === 'string' ? lp.schema : undefined;
      links.push({ name: l.name, kind: 'server', connection: c, remote, ...(schema ? { schema } : {}) });
      report.push(c.credential === undefined ? { code: 'linkNotExported', object: l.name, reason: 'noCredentials' } : { code: 'linkNoPassword', object: l.name });
    } else if (s.kind === 'excel') {
      links.push({ name: l.name, kind: 'excel', path, sheet: l.remote_name, hasHeader: lp.hasHeader !== false });
      report.push({ code: 'linkExported', object: l.name });
    } else if (s.kind === 'text') {
      links.push({ name: l.name, kind: 'text', path, hasHeader: (lp.spec as { hasHeader?: boolean } | undefined)?.hasHeader !== false });
      report.push({ code: 'linkApproximated', object: l.name, reason: 'textSpec' });
    } else if (s.kind === 'access') {
      links.push({ name: l.name, kind: 'access', path, remote: l.remote_name });
      report.push({ code: 'linkExported', object: l.name });
    } else { report.push({ code: 'linkNotExported', object: l.name, reason: s.kind === 'sqlite' ? 'sqlite' : 'basecraft' }); continue; }
    linkNames.add(l.name.toLowerCase());
  }
  // a link that cannot be created without credentials is dropped from the plan (its line stays): the script would wait on a login window
  const credless = new Set(links.filter((l) => l.kind === 'server' && l.connection.credential === undefined).map((l) => l.name));
  const planLinks = links.filter((l) => !credless.has(l.name));

  // queries
  const qrows = db.prepare(`SELECT name, definition FROM bc_objects WHERE kind = 'query' ORDER BY rowid`).all() as { name: string; definition: string }[];
  const parsed: { name: string; deps: Set<string>; q: PlanQuery }[] = [];
  for (const r of qrows) {
    if (!accessName(r.name)) { report.push({ code: 'queryNotExported', object: r.name, reason: 'unreadable' }); continue; }
    const def = parseObject(r.definition);
    const sql = typeof def.sql === 'string' ? def.sql : '';
    const pt = def.passThrough as { kind?: string; params?: Record<string, unknown>; returnsRecords?: boolean } | undefined;
    if (pt && typeof pt === 'object') {
      const c = connectionOf({ id: `pt:${r.name}`, kind: pt.kind ?? '', props: pt.params ?? {} }, {}, secrets);
      if (!c) { report.push({ code: 'queryNotExported', object: r.name, reason: 'unreadable' }); continue; }
      parsed.push({ name: r.name, deps: new Set(), q: { name: r.name, sql, passThrough: { link: c, returnsRecords: pt.returnsRecords !== false } } });
      report.push({ code: 'queryPassThrough', object: r.name });
      continue;
    }
    try {
      const q = parseSql(sql);
      const deps = new Set<string>();
      sourceOfQuery(q, deps);
      parsed.push({ name: r.name, deps, q: { name: r.name, sql: printAccessSql(q) } });
      report.push({ code: 'queryExported', object: r.name });
    } catch { report.push({ code: 'queryNotExported', object: r.name, reason: 'unreadable' }); }
  }
  const order = dependencyOrder(parsed);
  const queries = order.map((n) => parsed.find((p) => p.name === n)!.q);

  // forms, reports, macros, modules (P2, P3)
  const docs = writeDocuments(db, dir, baseTheme(db), accessName, report);

  // startup options
  const startup = startupOptions(db);
  const properties: BuildPlan['properties'] = [];
  if (startup.appTitle) properties.push({ name: 'AppTitle', type: 'text', value: startup.appTitle });
  if (!startup.showNavPane) properties.push({ name: 'StartupShowDBWindow', type: 'bool', value: false });
  if (!startup.statusBar) properties.push({ name: 'StartupShowStatusBar', type: 'bool', value: false });
  if (!startup.fullMenus) properties.push({ name: 'AllowFullMenus', type: 'bool', value: false });
  if (!startup.shortcutMenus) properties.push({ name: 'AllowShortcutMenus', type: 'bool', value: false });
  if (!startup.specialKeys) properties.push({ name: 'AllowSpecialKeys', type: 'bool', value: false });
  if (startup.startupForm && docs.forms.some((f) => f.name.toLowerCase() === startup.startupForm.toLowerCase())) properties.push({ name: 'StartupForm', type: 'text', value: docs.forms.find((f) => f.name.toLowerCase() === startup.startupForm.toLowerCase())!.name });
  else if (startup.startupForm) report.push({ code: 'startupNotCarried', part: 'startupForm' });
  if (properties.length) report.push({ code: 'startupExported' });
  if (startup.appIcon) report.push({ code: 'startupNotCarried', part: 'appIcon' });

  const plan: BuildPlan = { formatVersion: 1, source, tables, relations, links: planLinks, queries, properties, ...docs };
  return { plan, report, secrets };
}
