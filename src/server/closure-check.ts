// At start the server runs the desktop's own closure and readiness check over the published whitelist and the base's stored objects: a published form that needs
// something unpublished (or a published name that does not exist) stops the start; what the web only warns about is printed. Also: the pictures published objects name.
import { DatabaseSync } from 'node:sqlite';
import { checkBaseFile, registerFunctions } from '../main/db/file-format';
import { getObject, listObjects } from '../main/db/objects';
import { listResources } from '../main/db/resources';
import { listTables, tableDesign } from '../main/db/schema';
import { linkRows, ODBC, sourceRows } from '../main/links/store';
import { isServerKind } from '../main/connectors/connector';
import { webDataFile } from '../main/db/web-data-file';
import { refsOf } from '../renderer/database-tools/dependencies';
import { readiness, type WebWorld } from '../renderer/database-tools/web-publish';
import { rightsIssues } from '../renderer/database-tools/web-rights';
import { itemText, webReport, type ReadyItem, type ReadyWorld } from '../renderer/database-tools/web-ready';
import type { DepObject } from '../renderer/database-tools/dependencies';
import { reportColumns } from '../shared/web-ready/report-columns';
import { isMultiValues } from '../shared/multi-values';
import { foldName } from '../shared/field-types';
import type { ExportFormat, WebApp } from '../shared/web-app';
import { boundKey, valuesKey, UNRESOLVED, type Bound, type Exports } from './authorize';

const ADVICE: Record<string, string> = { fileLink: 'the web server reads no linked file: convert the table to a local table (Convert to Local Table) or serve from the desktop with Serve on the network',
  dataFileOutside: 'put the data file beside the base (in its folder or below it): the web server reads no other BaseCraft file' };
export interface WhitelistReport { errors: string[]; warnings: string[]; items: ReadyItem[]; resources: Set<string>; bound: Bound; exports: Exports }

/** The published forms by record source (a table or a saved query; SQL text is refused by the readiness check): their rights bound the writes (authorize.ts). */
export function boundForms(world: { tables: string[]; objects: DepObject[] }, app: WebApp): Bound {
  const { objects } = world;
  const out = new Map<string, string[]>();
  const add = (k: string, form: string) => { const l = out.get(k) ?? []; if (!l.includes(form)) out.set(k, [...l, form]); };
  /** The tables a saved query reads or writes (queries it names are followed): a form on the query governs writes to them too (its rights are a boundary, M1). */
  const tablesOf = (name: string, seen = new Set<string>()): string[] => {
    const q = objects.find((o) => o.kind === 'query' && foldName(o.name) === foldName(name));
    if (!q || seen.has(foldName(q.name))) return [];
    seen.add(foldName(q.name));
    return refsOf(q, world).flatMap((r) => (r.kind === 'table' ? [r.name] : r.kind === 'query' ? tablesOf(r.name, seen) : []));
  };
  for (const f of app.forms) {
    const rs = (objects.find((o) => o.kind === 'form' && foldName(o.name) === foldName(f.name))?.definition as { recordSource?: { kind?: string; name?: unknown } } | null | undefined)?.recordSource;
    const def = objects.find((o) => o.kind === 'form' && foldName(o.name) === foldName(f.name))?.definition as { sections?: { controls?: unknown[] }[] } | null | undefined;
    const multi = (cs: unknown[] | undefined): void => { for (const c of cs ?? []) { const k = c as { props?: { MultiValues?: unknown }; children?: unknown[] }; if (isMultiValues(k?.props?.MultiValues)) add(valuesKey(k.props!.MultiValues.table), f.name); multi(k?.children); } };   // the table of the values of a multivalued field: the form's rights bound its writes
    for (const sec of def?.sections ?? []) multi(sec?.controls);
    if ((rs?.kind === 'table' || rs?.kind === 'query') && typeof rs.name === 'string') { add(boundKey(rs.kind, rs.name), f.name); if (rs.kind === 'query') { const ts = tablesOf(rs.name); for (const t of ts) add(boundKey('table', t), f.name); if (!ts.length) add(UNRESOLVED, f.name); } }
  }
  return out;
}

/** The published reports by record source (a table or a saved query; SQL text is not exportable): the formats each lets out (authorize.ts guardOutput). */
export function reportExports(objects: DepObject[], app: WebApp): Exports {
  const out = new Map<string, { report: string; formats: ExportFormat[]; columns: string[] }[]>();
  for (const r of app.reports) {
    const rs = (objects.find((o) => o.kind === 'report' && foldName(o.name) === foldName(r.name))?.definition as { recordSource?: { kind?: string; name?: unknown } } | null | undefined)?.recordSource;
    if ((rs?.kind !== 'table' && rs?.kind !== 'query') || typeof rs.name !== 'string') continue;
    const k = boundKey(rs.kind, rs.name);
    out.set(k, [...(out.get(k) ?? []), { report: r.name, formats: r.export.filter((f) => f !== 'pdf'), columns: reportColumns(objects.find((o) => o.kind === 'report' && foldName(o.name) === foldName(r.name))?.definition) }]);
  }
  return out;
}

/** The base's objects, modules, tables and what only its table designs and links tell (server tables, attachment columns), read from the file. */
export function readWorld(db: DatabaseSync, basePath?: string): ReadyWorld {
  const objects: DepObject[] = [];
  const modules: WebWorld['modules'] = [];
  for (const o of listObjects(db)) {
    const def = getObject(db, o.kind, o.name)?.definition ?? null;
    if (o.kind === 'module') modules.push({ name: o.name, source: typeof (def as { source?: unknown } | null)?.source === 'string' ? (def as { source: string }).source : '' });
    else objects.push({ kind: o.kind, name: o.name, definition: def });
  }
  const links = linkRows(db);
  const kinds = new Map(sourceRows(db).map((s) => [s.id, s.kind]));
  const isFile = (sourceId: string) => { const k = kinds.get(sourceId); return k !== undefined && k !== ODBC && !isServerKind(k) && k !== 'basecraft'; };
  const rows = new Map(sourceRows(db).map((s) => [s.id, s]));
  const isData = (sourceId: string) => kinds.get(sourceId) === 'basecraft';
  const outside = (sourceId: string) => basePath !== undefined && !webDataFile(rows.get(sourceId)!, basePath);
  const local = listTables(db).map((t) => t.name);
  const attachments: NonNullable<ReadyWorld['attachments']> = [];
  const columns: Record<string, string[]> = {};
  for (const l of links) if (l.server) columns[l.name] = l.server.fields.map((x) => x.name);
  for (const t of local) {
    try { const fs = tableDesign(db, t).fields; columns[t] = fs.map((x) => x.name); for (const f of fs) if (f.props.type === 'attachment') attachments.push({ table: t, field: f.name }); } catch { /* a table that cannot be read has none to report */ }
  }
  return { tables: [...new Set([...local, ...links.map((l) => l.name)])], objects, modules, serverTables: links.filter((l) => l.server).map((l) => l.name), fileTables: links.filter((l) => isFile(l.sourceId)).map((l) => l.name), dataFileTables: links.filter((l) => isData(l.sourceId)).map((l) => l.name), ...(basePath !== undefined ? { outsideDataTables: links.filter((l) => isData(l.sourceId) && outside(l.sourceId)).map((l) => l.name) } : {}), odbcTables: links.filter((l) => l.odbc).map((l) => l.name), attachments, columns };
}

/** The web-readiness report of a base file (no whitelist needed): what the web refuses in its code and objects. */
/** The names of the tables of a base file that are linked to a server (PostgreSQL, SQL Server) or through ODBC; file links and local tables are not. */
export function serverLinkedNames(path: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true });
  registerFunctions(db);
  try { return linkRows(db).filter((l) => l.server || l.odbc).map((l) => l.name); } finally { db.close(); }
}

export function readyOfFile(path: string, app?: WebApp, serve = false): { items: ReadyItem[]; text: string[] } {
  checkBaseFile(path);
  const db = new DatabaseSync(path, { readOnly: true });
  registerFunctions(db);
  try { const items = webReport(readWorld(db), app, serve); return { items, text: items.map(itemText) }; } finally { db.close(); }
}

/** `serve`: for the desktop's Serve on the network, where linked files are read as on the desktop; the separate server refuses them (web-publish.ts readiness). */
export function checkWhitelist(path: string, app: WebApp, serve = false): WhitelistReport {
  checkBaseFile(path);
  const db = new DatabaseSync(path, { readOnly: true });
  registerFunctions(db);
  try {
    const world = readWorld(db, path);
    const { objects } = world;
    const issues = [...readiness(world, app, serve), ...rightsIssues(world, app)];
    const items = webReport(world, app, serve);
    const bound = boundForms(world, app), unresolved = [...(bound.get(UNRESOLVED) ?? [])].map((f) => `form ${f}: its record source query names no table the server can resolve (Query Design 2.x?): writes to tables no other form governs are refused for accounts it restricts`);
    const text = (i: (typeof issues)[number]) => `${i.object.kind} ${i.object.name}: ${i.code}${i.detail ? ` (${i.detail})` : ''}${ADVICE[i.code] ? ` - ${ADVICE[i.code]}` : ''}`;
    // pictures: the resources a published form or report names in any text of its definition
    const published = new Set([...app.forms.map((f) => `form:${foldName(f.name)}`), ...app.reports.map((r) => `report:${foldName(r.name)}`)]);
    const words: string[] = [];
    const walk = (v: unknown): void => { if (typeof v === 'string') words.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    for (const o of objects) if (published.has(`${o.kind}:${foldName(o.name)}`)) walk(o.definition);
    const resources = new Set(listResources(db).map((r) => r.name).filter((n) => words.some((w) => w.includes(n))).map(foldName));
    return { errors: issues.filter((i) => i.level === 'error').map(text), warnings: [...issues.filter((i) => i.level === 'warning').map(text), ...items.map(itemText), ...unresolved], items, resources, bound, exports: reportExports(objects, app) };
  } finally { db.close(); }
}
