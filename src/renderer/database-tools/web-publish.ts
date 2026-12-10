// "Publish for web" (G2): what a published object needs, the default whitelist and the issues that block or warn. Pure module.
import { emptyWebApp, type WebApp, type WebQuery } from '../../shared/web-app';
import { isReadableSystemTable, sameName } from '../../shared/field-types';
import { isActionDefinition, isSqlSource, passThroughOf } from '../../shared/query/definition';
import { refsOf, sqlSources, type DepKind, type DepObject, type DepRef, type DepWorld } from './dependencies';

/** The base's non-module objects and tables, plus its Python modules (their source text, for the warnings). */
export interface WebWorld extends DepWorld { modules: { name: string; source: string }[];
  /** names of the tables linked to a file other than a BaseCraft data file (text, Excel, Access, SQLite): the separate web server does not read them */ fileTables?: string[];
  /** names of the tables linked to a BaseCraft data file (Split Database): the separate server reads them when the file is in the folder of the served base or below it */ dataFileTables?: string[];
  /** those of them whose file is not (known at the server's start only; the dialog cannot know where the base will be put) */ outsideDataTables?: string[] }
export interface WebIssue { level: 'error' | 'warning'; code: string; object: DepRef | { kind: 'module'; name: string }; detail: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const find = (world: WebWorld, r: DepRef): DepObject | undefined => world.objects.find((o) => o.kind === r.kind && sameName(o.name, r.name));
const same = (a: DepRef, b: DepRef) => a.kind === b.kind && sameName(a.name, b.name);

/** Every object `picked` needs published: the picked ones and what they name (subforms, row and record sources, macros and what they open).
 *  A query is not followed: a published query runs as written, its tables stay unpublished. */
export function closure(world: WebWorld, picked: DepRef[]): DepRef[] {
  const out: DepRef[] = [];
  const todo = [...picked];
  for (let r = todo.shift(); r; r = todo.shift()) {
    const known = r.kind === 'table' ? world.tables.find((t) => sameName(t, r!.name)) : find(world, r)?.name;
    if (known === undefined || out.some((x) => same(x, r!))) continue;
    out.push({ kind: r.kind, name: known });
    const o = find(world, r);
    if (o && o.kind !== 'query') todo.push(...refsOf(o, world));
  }
  return out;
}

const queryKind = (world: WebWorld, name: string): WebQuery['kind'] => (isActionDefinition(find(world, { kind: 'query', name })?.definition) ? 'action' : 'select');

/** Everything published to any signed-in account, read-only: each form, report, macro and module, and what they need. Read-only holds for the queries too:
 *  one that changes data is never proposed to every account, the check names it (`needsAction`) and the user publishes it, to whom they choose. */
export function defaultApp(world: WebWorld): WebApp {
  const need = closure(world, world.objects.filter((o) => o.kind === 'form' || o.kind === 'report' || o.kind === 'macro'));
  const of = (k: DepKind) => need.filter((r) => r.kind === k).map((r) => r.name);
  return {
    ...emptyWebApp(),
    forms: of('form').map((name) => ({ name, roles: ['*'], rights: { edit: false, add: false, delete: false } })),
    reports: of('report').map((name) => ({ name, roles: ['*'], export: ['pdf'] })),
    macros: of('macro').map((name) => ({ name, roles: ['*'] })),
    modules: world.modules.map((m) => ({ name: m.name, roles: ['*'] })),
    tables: of('table').map((name) => ({ name, read: ['*'], insert: [], update: [], delete: [] })),
    queries: of('query').filter((name) => queryKind(world, name) === 'select').map((name) => ({ name, roles: ['*'], kind: 'select' as const })),
  };
}

const listOf = (app: WebApp, k: DepKind | 'module'): { name: string }[] =>
  ({ form: app.forms, report: app.reports, macro: app.macros, module: app.modules, table: app.tables, query: app.queries })[k];
const published = (app: WebApp, r: DepRef) => listOf(app, r.kind).some((e) => sameName(e.name, r.name));

/** The readable system tables (bc_objects, bc_sources, bc_meta...) a saved query reads, queries it names followed: they hold unpublished designs and the server parameters. */
export function systemTablesOfQuery(world: WebWorld, q: DepObject, seen = new Set<string>()): string[] {
  if (seen.has(q.name.toLowerCase())) return [];
  seen.add(q.name.toLowerCase());
  const d = q.definition;
  const own = isObj(d) && typeof d.sql === 'string' && !/^2\./.test(String(d.formatVersion ?? '')) ? sqlSources(d.sql).filter(isReadableSystemTable) : [];
  const inner = refsOf(q, world).flatMap((r) => (r.kind === 'query' && find(world, r) ? systemTablesOfQuery(world, find(world, r)!, seen) : []));
  return [...own, ...inner];
}

/** The tables a saved query names (queries it names are followed). */
export function tablesOfQuery(world: WebWorld, q: DepObject, seen = new Set<string>()): string[] {
  if (seen.has(q.name.toLowerCase())) return [];
  seen.add(q.name.toLowerCase());
  return refsOf(q, world).flatMap((r) => (r.kind === 'table' ? [r.name] : r.kind === 'query' ? (find(world, r) ? tablesOfQuery(world, find(world, r)!, seen) : []) : []));
}
/** A role of the query that holds no write right on the table (M2): the query is a way to write the table that its own roles open. */
const widerThan = (queryRoles: string[], write: string[]): boolean => !write.includes('*') && queryRoles.some((r) => !write.some((w) => sameName(w, r)));

/** The linked-file tables a published object reads: its own table, those of a query (queries it names followed), those of a form, report or macro and of what they open. */
function fileTablesOf(world: WebWorld, kind: DepKind, name: string, list: string[]): string[] {
  const isFile = (t: string) => list.some((f) => sameName(f, t));
  const names = closure(world, [{ kind, name }]).flatMap((r) => (r.kind === 'table' ? [r.name] : r.kind === 'query' ? tablesOfQuery(world, find(world, r)!) : [])).filter(isFile);
  return [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];
}

/** `serve`: Serve on the network (the desktop's own server) reads linked files as the desktop does: they are the owner's. The separate server reads none (error `fileLink`). */
export function readiness(world: WebWorld, app: WebApp, serve = false): WebIssue[] {
  const out: WebIssue[] = [];
  const add = (level: WebIssue['level'], code: string, object: WebIssue['object'], detail = '') => out.push({ level, code, object, detail });
  if (app.startForm !== null && !app.forms.some((f) => sameName(f.name, app.startForm!))) add('error', 'startForm', { kind: 'form', name: app.startForm });
  const kinds: (DepKind | 'module')[] = ['form', 'report', 'macro', 'module', 'table', 'query'];
  for (const k of kinds) {
    for (const e of listOf(app, k)) {
      const exists = k === 'table' ? world.tables.some((t) => sameName(t, e.name)) : k === 'module' ? world.modules.some((m) => sameName(m.name, e.name)) : !!find(world, { kind: k, name: e.name });
      if (!exists) { add('error', 'missing', { kind: k, name: e.name }); continue; }
      const o = k === 'module' || k === 'table' ? undefined : find(world, { kind: k, name: e.name });
      if (!serve && k !== 'module') {
        const files = world.fileTables?.length ? fileTablesOf(world, k, e.name, world.fileTables) : [];
        if (files.length) add('error', 'fileLink', { kind: k, name: e.name }, files.join(', '));
        const data = world.dataFileTables?.length ? fileTablesOf(world, k, e.name, world.dataFileTables) : [];
        const outside = data.filter((t) => world.outsideDataTables?.some((x) => sameName(x, t)));
        if (outside.length) add('error', 'dataFileOutside', { kind: k, name: e.name }, outside.join(', '));
        else if (data.length && world.outsideDataTables === undefined) add('warning', 'dataFile', { kind: k, name: e.name }, data.join(', '));
      }
      if (o && o.kind !== 'query') {
        for (const r of refsOf(o, world)) {
          if (published(app, r)) continue;
          // a macro opening an unpublished report still runs, it fails at that action only: a warning (as the other actions the web cannot do)
          if (o.kind === 'macro' && r.kind === 'report') add('warning', 'macroReport', o, r.name);
          else if (r.kind === 'query' && queryKind(world, r.name) === 'action') add('error', 'needsAction', o, r.name);
          else add('error', 'needs', o, `${r.kind}:${r.name}`);
        }
      }
      if (k === 'query') { // a published query never reads the system tables: bc_objects holds every design, bc_sources the server parameters
        const q = find(world, { kind: 'query', name: e.name });
        const sys = q ? systemTablesOfQuery(world, q) : [];
        if (q && sys.length) add('error', 'systemTable', q, [...new Set(sys.map((n) => n.toLowerCase()))].join(', '));
      }
      if (k === 'query' && (e as WebQuery).kind === 'action') { // an action query keeps its designer's power (as in Access): its roles are the privilege to change what it targets
        const q = find(world, { kind: 'query', name: e.name });
        if (q && passThroughOf(q.definition) !== null) add('warning', 'actionPassThrough', q);
        else if (q) {
          // the right the query uses is the one that counts (a delete query needs Delete); the table's column lists never limit it
          const verb = /^\s*(insert|update|delete)\b/i.exec(str(isObj(q.definition) ? q.definition.sql : ''))?.[1]?.toLowerCase() as 'insert' | 'update' | 'delete' | undefined;
          let wider = false;
          for (const t of tablesOfQuery(world, q)) {
            const te = app.tables.find((x) => sameName(x.name, t));
            if (!wider && widerThan((e as WebQuery).roles, te ? (verb ? te[verb] : [...te.insert, ...te.update, ...te.delete]) : [])) { add('warning', 'actionRoles', q, t); wider = true; }
            if (te && (te.writeColumns || te.insertColumns || te.updateColumns)) add('warning', 'actionColumns', q, t);
          }
        }
      }
    }
  }
  return out;
}
