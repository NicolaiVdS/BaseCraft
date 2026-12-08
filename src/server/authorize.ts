// The authorization layer in front of every served call (G2): who may read what, from the published whitelist (src/shared/web-app.ts).
// Deny by default; a name the account may not use answers `bc:notFound`, exactly as a name that does not exist (no probing). `guard` runs before the
// Session is reached and returns the filter of the answer for the calls that list things. With no whitelist (`--dev true` only) everything served stays open.
import { MAX_CRITERIA_CHARS, MAX_FILTERS, MAX_WHERE_CHARS, type ObjectKind, type ObjectSummary, type Relation, type TableSummary } from '../shared/api';
import type { NavOptions } from '../shared/nav-view';
import type { StartupOptions } from '../shared/startup';
import { find, holds, type ExportFormat, type Roles, type WebApp } from '../shared/web-app';
import { foldName } from '../shared/field-types';
import type { ENTRY, SERVED } from './channels';
import type { Link } from './served';
import { isSqlSource } from '../shared/query/definition';
import type { LookupProps } from '../shared/field-types';

export interface Principal { user: string; roles: string[] }
export type Served = (typeof SERVED)[number];
export type Entered = (typeof ENTRY)[number];
/** The published forms bound to a record source, by `table:name` or `query:name` (names folded, boundKey): their rights bound the writes of that source (G3). */
export type Bound = ReadonlyMap<string, readonly string[]>;
export const boundKey = (kind: 'table' | 'query', name: string): string => `${kind}:${foldName(name)}`;
/** Under this key (no table or query is named like it): the published forms bound to a query whose tables the start could not resolve (a Query Design 2.x query, a missing
 *  one). They can only restrict: see `formsAllow`. */
export const UNRESOLVED = '?';
/** The published reports by record source (`table:name`, `query:name`): a report's export formats let the rows of its source out (G4). */
export type Exports = ReadonlyMap<string, readonly { report: string; formats: readonly ExportFormat[]; /** the names the report reads from the source (report-columns.ts); absent: no limit (tests, --dev) */ columns?: readonly string[] }[]>;
const RIGHT = { insert: 'add', update: 'edit', delete: 'delete' } as const;
export type Write = keyof typeof RIGHT;
/** What the browser sees of the answer. */
export type Post = (v: unknown) => unknown;

export class Refused extends Error {
  constructor(readonly what: string, code = 'bc:notFound') { super(code); this.name = 'Refused'; }
}
const notFound = (what: string): never => { throw new Refused(what); };
const invalid = (what: string): never => { throw new Refused(what, 'bc:invalidArgument'); };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export class Access {
  /** `resources`: the pictures published objects name (null: all, `--dev`). `who` is read at each call: an administrator's change of roles reaches a login at once. */
  constructor(private readonly app: WebApp, private readonly who: Principal, private readonly resources: ReadonlySet<string> | null = null, private readonly bound: Bound | null = null) {}
  resource(n: string): boolean { return this.resources === null || this.resources.has(foldName(n)); }
  /** A field's lookup shows rows of its Row Source: a value list is the field's own; a table or query (never SQL text) must be one the account may read. */
  lookup(l: LookupProps | undefined): boolean {
    if (!l || l.kind === 'values') return true;
    if (l.kind === 'fieldList') return this.table(l.table);
    const t = String(l.table ?? '').trim();
    return !isSqlSource(t) && (this.table(t) || this.query(t));
  }
  private ok = (r: Roles) => holds(r, this.who.roles);
  table(n: string): boolean { const t = find(this.app.tables, n); return t !== undefined && this.ok(t.read); }
  query(n: string): boolean { const q = find(this.app.queries, n); return q !== undefined && this.ok(q.roles); }
  form(n: string): boolean { const f = find(this.app.forms, n); return f !== undefined && this.ok(f.roles); }
  report(n: string): boolean { const r = find(this.app.reports, n); return r !== undefined && this.ok(r.roles); }
  macro(n: string): boolean { const m = find(this.app.macros, n); return m !== undefined && this.ok(m.roles); }
  module(n: string): boolean { const m = find(this.app.modules, n); return m !== undefined && this.ok(m.roles); }
  object(kind: ObjectKind, n: string): boolean { return this[kind](n); }
  /** With no form bound to a source the table roles decide; else one the account may open must allow the write (its Add, Edit or Delete right). */
  private formsAllow(key: string, w: Write): boolean {
    const open = (n: string) => { const f = find(this.app.forms, n); return f !== undefined && this.ok(f.roles) ? f : undefined; };
    const names = this.bound?.get(key) ?? [];
    if (names.length > 0) return names.some((n) => open(n)?.rights[RIGHT[w]] === true);
    // no form bound to this table that the start could resolve: a form on a query it could not resolve may govern it, so fail closed: a restricting one the account may open refuses
    return !(this.bound?.get(UNRESOLVED) ?? []).some((n) => { const f = open(n); return f !== undefined && !f.rights[RIGHT[w]]; });
  }
  /** Rows of a table (G3): an account that may not read it gets notFound (no probing), one that may read but not write gets a plain refusal, from the table's role list
   *  and, with `forms`, the rights of the forms bound to the table. */
  mayWrite(table: string, w: Write, forms = true): void {
    const t = find(this.app.tables, table);
    if (t === undefined || !this.ok(t.read)) return notFound(`table ${table}`);
    if (!this.ok(t[w]) || (forms && !this.formsAllow(boundKey('table', t.name), w))) throw new Refused(`${w} ${t.name}`, `bc:webRefused|rights|${t.name}`);
  }
  /** A record saved through a published query: its roles, then the rights of the forms bound to it. */
  mayWriteQuery(name: string, w: Write): void {
    const q = find(this.app.queries, name);
    if (q === undefined || !this.ok(q.roles)) return notFound(`query ${name}`);
    if (!this.formsAllow(boundKey('query', q.name), w)) throw new Refused(`${w} ${q.name}`, `bc:webRefused|rights|${q.name}`);
  }
  /** An action query to run: published, of kind action, its roles hold. It runs as its designer wrote it (the closure check lists what it needs). */
  action(name: string): void {
    const q = find(this.app.queries, name);
    if (q === undefined || q.kind !== 'action' || !this.ok(q.roles)) notFound(`action query ${name}`);
  }
  /** A record or row source the browser names: a table or a saved query of the whitelist. Free SQL never (served.ts). */
  source(r: unknown): boolean {
    if (!isObj(r)) return false;
    return r.kind === 'table' ? this.table(str(r.name)) : r.kind === 'query' ? this.query(str(r.name)) : false;
  }
  /** `kind:Name` as the navigation pane keys its objects. */
  key(k: string): boolean {
    const i = k.indexOf(':'), kind = k.slice(0, i), n = k.slice(i + 1);
    return kind === 'table' ? this.table(n) : kind === 'query' || kind === 'form' || kind === 'report' || kind === 'macro' || kind === 'module' ? this.object(kind, n) : false;
  }
}

/** What a download may be (G4): a PDF named after a published report, or the rows of a published source. */
export type Output = { kind: 'pdf'; report: string } | { kind: 'export'; format: ExportFormat; source: unknown; where?: unknown; filter?: unknown };

/** Throws Refused unless the account may take this download. A report the account may not open, or a source it may not read, is notFound (no probing); a format the report
 *  does not list is a plain refusal. With no whitelist (`--dev` only) everything is open. */
/** For an export: the columns it may hold (the union over the reports that let it out), undefined for no limit. */
export function guardOutput(app: WebApp | null, who: Principal, o: Output, exports: Exports | null = null): string[] | undefined {
  if (app === null) return undefined;
  const x = new Access(app, who);
  if (o.kind === 'pdf') {
    if (!x.report(o.report)) notFound(`report ${o.report}`);
    if (!find(app.reports, o.report)!.export.includes('pdf')) throw new Refused(`pdf ${o.report}`, 'bc:webRefused|format|pdf');
    return undefined;
  }
  if (!x.source(o.source)) notFound(`source ${isObj(o.source) ? `${str(o.source.kind)} ${str(o.source.name)}` : '?'}`);
  screenText(str(o.where)); screenFilters(o.filter);
  const r = o.source as Record<string, unknown>;
  const lists = exports?.get(boundKey(r.kind as 'table' | 'query', str(r.name))) ?? [];
  const allowed = lists.filter((e) => x.report(e.report) && e.formats.includes(o.format));
  if (!allowed.length) throw new Refused(`${o.format} ${str(r.name)}`, `bc:webRefused|format|${o.format}`);
  // only what a report that lets this format out reads from the source (M6): the record source holds more than the report shows
  return allowed.some((e) => e.columns === undefined) ? undefined : [...new Set(allowed.flatMap((e) => e.columns!))];
}

/** The text without its quoted texts, #dates# and [names] (each becomes a space), read once from left to right: the time follows the length. An opener with no closer stays as it is. */
function bareText(t: string): string {
  let out = '', from = 0, i = 0, noHash = false, noBracket = false;
  while (i < t.length) {
    const c = t[i]!;
    let end = -1;
    if (c === '"' || c === "'") {
      // doubled quotes belong to the text; unclosed, the text ends at the first quote of the last doubled pair
      let j = i + 1, pair = -1;
      for (let k = t.indexOf(c, j); k >= 0; k = t.indexOf(c, j)) {
        if (t[k + 1] === c) { pair = k; j = k + 2; continue; }
        end = k + 1; break;
      }
      if (end < 0 && pair >= 0) end = pair + 1;
    } else if (c === '#' && !noHash) { const k = t.indexOf('#', i + 1); if (k < 0) noHash = true; else end = k + 1; }
    else if (c === '[' && !noBracket) { const k = t.indexOf(']', i + 1); if (k < 0) noBracket = true; else end = k + 1; }
    if (end < 0) { i++; continue; }
    out += `${t.slice(from, i)} `; from = i = end;
  }
  return out + t.slice(from);
}
/** Text a browser typed as a where condition or a filter criterion. The compiler reads only the source's own columns (no subquery, no domain
 *  function); this refuses them before it is reached, so a later compiler option cannot widen what a browser reads. Quoted text and [names] are ignored.
 *  The length limit of the validators comes first: nothing reads a longer text. */
const DOMAIN = /\bd(lookup|count|sum|avg|min|max|first|last|stdev|stdevp|var|varp)\s*\(/i;
export function screenText(t: string, max = MAX_WHERE_CHARS): void {
  if (t.length > max) invalid('condition too long');
  const bare = bareText(t);
  if (/\b(select|insert|update|delete|union|attach|pragma)\b/i.test(bare) || DOMAIN.test(bare)) invalid('subquery or domain function in a condition');
}
const screenFilters = (f: unknown): void => {
  if (!Array.isArray(f)) return;
  if (f.length > MAX_FILTERS) invalid('too many filters');
  for (const x of f) if (isObj(x)) screenText(str(x.criteria), MAX_CRITERIA_CHARS);
};

/** Throws Refused when the call is not allowed; else the filter of its answer, if any. */
export function guard(app: WebApp | null, who: Principal, ch: Served | Entered, a: unknown[], resources: ReadonlySet<string> | null = null, bound: Bound | null = null): Post | undefined {
  if (app === null) return undefined; // --dev only
  const x = new Access(app, who, resources, bound);
  const table = (v: unknown) => { if (!x.table(str(v))) notFound(`table ${str(v)}`); };
  const source = (v: unknown) => { if (!x.source(v)) notFound(`source ${isObj(v) ? `${str(v.kind)} ${str(v.name)}` : '?'}`); };
  switch (ch) {
    case 'tablesDesign': table(a[0]); return (v) => { // a lookup whose Row Source the account may not read is not shown
      const d = v as { fields?: { props?: { lookup?: LookupProps } }[] };
      return !Array.isArray(d.fields) ? v : { ...d, fields: d.fields.map((f) => (x.lookup(f.props?.lookup) ? f : { ...f, props: { ...f.props, lookup: undefined } })) };
    };
    case 'tablesList': return (v) => (v as TableSummary[]).filter((t) => x.table(t.name));
    case 'tablesTestRules': case 'rowsLookup': case 'attList': case 'attPreview': case 'attFaces': case 'relationsCascadeChildren': case 'rowsCount': case 'rowsPage': {
      table(a[0]);
      if (ch === 'rowsCount') screenFilters(a[1]);
      if (ch === 'rowsPage' && isObj(a[1])) screenFilters(a[1].filter);
      if (ch === 'relationsCascadeChildren') return (v) => (v as { table?: string }[]).filter((c) => x.table(str(c.table)));
      return undefined;
    }
    case 'relationsList': return (v) => (v as Relation[]).filter((r) => x.table(r.parentTable) && x.table(r.childTable));
    case 'relationsLayout': return () => ({ tables: {} });
    case 'objectsList': return (v) => (v as ObjectSummary[]).filter((o) => x.object(o.kind, o.name));
    case 'objectsGet': {
      const kind = a[0];
      if (kind !== 'query' && kind !== 'form' && kind !== 'report' && kind !== 'macro' && kind !== 'module') return notFound('object kind');
      if (!x.object(kind, str(a[1]))) notFound(`${kind} ${str(a[1])}`);
      return undefined;
    }
    case 'sourcesDescribe': source(a[0]); return (v) => { // the tables of a query the account may not read keep their columns but not their names
      const info = v as { fields?: { origin?: { table: string; field: string } }[]; keyTable?: string; tables?: { table: string }[] };
      const alias = new Map<string, string>();
      const hide = (t: string) => (x.table(t) ? t : alias.get(foldName(t)) ?? (alias.set(foldName(t), `t${alias.size + 1}`), alias.get(foldName(t))!));
      return { ...info, ...(info.keyTable ? { keyTable: hide(info.keyTable) } : {}),
        ...(info.fields ? { fields: info.fields.map((f) => (f.origin ? { ...f, origin: { ...f.origin, table: hide(f.origin.table) } } : f)) } : {}),
        ...(info.tables ? { tables: info.tables.map((t) => ({ ...t, table: hide(t.table) })) } : {}) };
    };
    case 'sourcesAutoLookup': source(a[0]); return undefined;
    case 'sourcesPage': {
      source(a[0]);
      if (isObj(a[1])) { screenText(str(a[1].where)); screenFilters(a[1].filter); }
      return undefined;
    }
    case 'chartsData': {
      const r = a[0];
      if (!isObj(r)) return notFound('chart');
      source(r.source);
      if (isObj(r.spec) && r.spec.source !== null && r.spec.source !== undefined) source(r.spec.source);
      return undefined;
    }
    case 'baseStartup': return (v) => {
      const s = v as StartupOptions;
      const form = app.startForm ?? s.startupForm; // none chosen for the web: the base's own, as on the desktop
      return { ...s, appTitle: app.title || s.appTitle, startupForm: form && x.form(form) ? form : '' };
    };
    case 'baseNavOptions': return (v) => {
      const n = v as NavOptions;
      const known = (k: string) => x.key(k);
      return { ...n, categories: n.categories.map((c) => ({ ...c, groups: c.groups.map((g) => ({ ...g, items: g.items.filter(known) })) })), hidden: n.hidden.filter(known),
        hiddenIn: n.hiddenIn.filter((k) => known(k.split('|').slice(2).join('|'))) };
    };
    case 'resourcesList': return (v) => (v as { name: string }[]).filter((r) => x.resource(r.name));
    case 'resourcesGet': if (Array.isArray(a[0]) && a[0].some((n) => !x.resource(str(n)))) notFound('resource'); return undefined;
    case 'rowsInsert': x.mayWrite(str(a[0]), 'insert'); return undefined;
    case 'rowsUpdate': x.mayWrite(str(a[0]), 'update'); return undefined;
    case 'rowsDelete': x.mayWrite(str(a[0]), 'delete'); return undefined;
    case 'attRemove': x.mayWrite(str(a[0]), 'update'); return undefined;
    case 'sourcesSave': { // the plan's tables are checked by guardSave, which asks the data process
      const r = a[0];
      if (isObj(r) && r.kind === 'sql') throw new Refused('sql text', 'bc:webRefused|sql'); // a macro's RunSQL says so
      if (!isObj(r) || r.kind !== 'query') return notFound('source');
      x.mayWriteQuery(str(r.name), isObj(a[1]) && a[1].rowid === null ? 'insert' : 'update');
      return undefined;
    }
    case 'queriesActionCount': case 'queriesRunAction': {
      const r = a[0];
      if (isObj(r) && r.kind === 'sql') throw new Refused('sql text', 'bc:webRefused|sql');
      if (!isObj(r) || r.kind !== 'query') return notFound('action query');
      x.action(str(r.name));
      return undefined;
    }
    case 'queriesCancel': case 'baseSortOrder': case 'baseTheme': return undefined;
    default: return ch satisfies never;
  }
}


/** The checks that need the data process: a field's lookup must read a table or query the account may read, else the list is not served (notFound). */
export async function guardLookup(app: WebApp | null, who: Principal, link: Link, a: unknown[]): Promise<void> {
  if (app === null) return;
  const d = (await link.call('tableDesign', [a[0]])) as { fields?: { name: string; props?: { lookup?: LookupProps } }[] };
  const f = d.fields?.find((x) => foldName(x.name) === foldName(str(a[1])));
  if (f && !new Access(app, who).lookup(f.props?.lookup)) notFound(`lookup ${str(a[0])}.${str(a[1])}`);
}

/** A record saved through a published query writes the tables of its plan: the account needs the table right on each (insert for a new record, update otherwise). */
export async function guardSave(app: WebApp | null, who: Principal, link: Link, a: unknown[], bound: Bound | null = null): Promise<void> {
  if (app === null) return;
  const r = a[0];
  if (!isObj(r) || r.kind !== 'query') return notFound('source');
  const info = (await link.call('describeSource', [{ kind: 'query', name: str(r.name) }])) as { tables?: { table: string }[]; keyTable?: string; fields?: { name: string; origin?: { table: string; field: string } }[] };
  const tables = info.tables?.map((t) => t.table) ?? (info.keyTable ? [info.keyTable] : []);
  if (!tables.length) throw new Refused(`not updatable ${str(r.name)}`, `bc:webRefused|rights|${str(r.name)}`);
  const x = new Access(app, who, null, bound);
  // a key column is not changed from the web, whatever name the query gives it (as rowsUpdate: a reference to a row follows its key)
  if (isObj(a[1]) && isObj(a[1].values) && a[1].rowid !== null) {
    const keys = new Map<string, string[]>();
    for (const col of Object.keys(a[1].values)) {
      const o = info.fields?.find((f) => foldName(f.name) === foldName(col))?.origin;
      if (!o) continue;
      let ks = keys.get(foldName(o.table));
      if (!ks) {
        const d = (await link.call('tableDesign', [o.table])) as { fields?: { name: string; props?: { primaryKey?: boolean } }[] };
        ks = (d.fields ?? []).filter((f) => f.props?.primaryKey === true).map((f) => foldName(f.name));
        keys.set(foldName(o.table), ks);
      }
      if (ks.includes(foldName(o.field))) throw new Refused(`key ${o.table}.${o.field}`, `bc:webRefused|rights|${o.table}.${o.field}`);
    }
  }
  for (const t of tables) x.mayWrite(t, isObj(a[1]) && a[1].rowid === null ? 'insert' : 'update'); // the forms bound to each table too (their rights are a boundary)
}
