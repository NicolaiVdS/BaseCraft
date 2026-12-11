// The authorization layer in front of every served call (G2): who may read what, from the published whitelist (src/shared/web-app.ts).
// Deny by default; a name the account may not use answers `bc:notFound`, exactly as a name that does not exist (no probing). `guard` runs before the
// Session is reached and returns the filter of the answer for the calls that list things. With no whitelist (`--dev true` only) everything served stays open.
import { MAX_CRITERIA_CHARS, MAX_FILTERS, MAX_WHERE_CHARS, type ObjectKind, type ObjectSummary, type Relation, type RowRef, type TableSummary } from '../shared/api';
import type { NavOptions } from '../shared/nav-view';
import type { StartupOptions } from '../shared/startup';
import { columnWritable, find, holds, type ExportFormat, type Roles, type WebApp } from '../shared/web-app';
import { foldName } from '../shared/field-types';
import type { ENTRY, SERVED } from './channels';
import type { Link } from './served';
import { isSqlSource } from '../shared/query/definition';
import { keylessRow } from '../shared/record-source';
import { isMultiValues } from '../shared/multi-values';
import { domainName, DOMAIN_PARSE } from '../shared/expr/domain';
import { DOMAIN_FUNCTIONS } from '../shared/expr/catalog';
import { parseCanonical } from '../shared/expr/parser';
import { children } from '../shared/query/bind';
import type { Expr } from '../shared/expr/ast';
import type { LookupProps } from '../shared/field-types';

export interface Principal { user: string; roles: string[] }
export type Served = (typeof SERVED)[number];
export type Entered = (typeof ENTRY)[number];
/** The published forms bound to a record source, by `table:name` or `query:name` (names folded, boundKey): their rights bound the writes of that source (G3). */
export type Bound = ReadonlyMap<string, readonly string[]>;
export const boundKey = (kind: 'table' | 'query', name: string): string => `${kind}:${foldName(name)}`;
/** The published forms whose multivalued control keeps its values in this table: a record's values are part of the record (see `formsAllow`). */
export const valuesKey = (table: string): string => `values:${foldName(table)}`;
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

/** The object of a form with its multivalued controls (props.MultiValues) locked, the stored design untouched. */
function lockMultiValues(v: unknown): unknown {
  if (!isObj(v) || !isObj(v.definition) || !Array.isArray(v.definition.sections)) return v;
  const lock = (c: unknown): unknown => {
    if (!isObj(c)) return c;
    const props = isObj(c.props) && isMultiValues(c.props.MultiValues) ? { ...c.props, Locked: true } : c.props;
    return { ...c, ...(props !== undefined ? { props } : {}), ...(Array.isArray(c.children) ? { children: c.children.map(lock) } : {}) };
  };
  return { ...v, definition: { ...v.definition, sections: v.definition.sections.map((s) => (isObj(s) && Array.isArray(s.controls) ? { ...s, controls: s.controls.map(lock) } : s)) } };
}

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
  /** With no form bound to a source the table roles decide; else one the account may open must allow the write (its Add, Edit or Delete right).
   *  The values table of a multivalued control (`values`): its form's Edit or Add right inserts values, its Edit right deletes them; nothing else is widened. */
  private formsAllow(key: string, w: Write, values?: string): boolean {
    const open = (n: string) => { const f = find(this.app.forms, n); return f !== undefined && this.ok(f.roles) ? f : undefined; };
    const names = this.bound?.get(key) ?? [], held = values ? this.bound?.get(values) ?? [] : [];
    if (names.length > 0 || held.length > 0) {
      return names.some((n) => open(n)?.rights[RIGHT[w]] === true)
        || held.some((n) => { const r = open(n)?.rights; return r !== undefined && (w === 'insert' ? r.edit || r.add : w === 'delete' && r.edit); });
    }
    // no form bound to this table that the start could resolve: a form on a query it could not resolve may govern it, so fail closed: a restricting one the account may open refuses
    return !(this.bound?.get(UNRESOLVED) ?? []).some((n) => { const f = open(n); return f !== undefined && !f.rights[RIGHT[w]]; });
  }
  /** Rows of a table (G3): an account that may not read it gets notFound (no probing), one that may read but not write gets a plain refusal, from the table's role list
   *  and, with `forms`, the rights of the forms bound to the table. */
  mayWrite(table: string, w: Write, forms = true, columns: readonly string[] = []): void {
    const t = find(this.app.tables, table);
    if (t === undefined || !this.ok(t.read)) return notFound(`table ${table}`);
    if (!this.ok(t[w]) || (forms && !this.formsAllow(boundKey('table', t.name), w, valuesKey(t.name)))) throw new Refused(`${w} ${t.name}`, `bc:webRefused|rights|${t.name}`);
    // the columns the whitelist lets a browser write (absent list: any): a column outside it is refused whatever the page sends (M25)
    const bad = columns.find((c) => !columnWritable(t, c, w === 'delete' ? undefined : w));
    if (bad !== undefined) throw new Refused(`column ${t.name}.${bad}`, `bc:webRefused|rights|${t.name}.${bad}`);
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

/** Text a browser typed as a where condition, a filter criterion or one of the texts of a domain function (`domainRun`), refused unless it is a plain expression: no subquery and no
 *  domain function (DLookup, DCount…), which would read any table of the base. The decision is made on the tree the product's own parser makes of the text, with the options the engine
 *  reads it with, so that this screen and the engine can never read a text two ways (a regular expression over the text once did: a function name spelled with the Kelvin sign, a `]]`
 *  inside a bracketed name). A text that does not parse is refused too: the engine would refuse it. The length limit of the validators comes first: nothing reads a longer text. */
export type TextKind = 'where' | 'criteria' | 'domain';
const READ = { where: {}, criteria: { criteria: true }, domain: DOMAIN_PARSE } as const;
const nested = (e: Expr): boolean => e.k === 'sub' || e.k === 'inSub' || (e.k === 'call' && DOMAIN_FUNCTIONS.has(e.name)) || children(e).some(nested);
export function screenText(t: string, max = MAX_WHERE_CHARS, kind: TextKind = 'where'): void {
  if (t.length > max) invalid('condition too long');
  if (t.trim() === '') return;
  let e: Expr;
  try { e = parseCanonical(t, READ[kind]); } catch { return invalid('condition does not parse'); }
  if (nested(e)) invalid('subquery or domain function in a condition');
}
const screenFilters = (f: unknown): void => {
  if (!Array.isArray(f)) return;
  if (f.length > MAX_FILTERS) invalid('too many filters');
  for (const x of f) if (isObj(x)) screenText(str(x.criteria), MAX_CRITERIA_CHARS, 'criteria');
};

/** Throws Refused when the call is not allowed; else the filter of its answer, if any. */
export function guard(app: WebApp | null, who: Principal, ch: Served | Entered, a: unknown[], resources: ReadonlySet<string> | null = null, bound: Bound | null = null): Post | undefined {
  if (app === null) return undefined; // --dev only
  const x = new Access(app, who, resources, bound);
  const table = (v: unknown) => { if (!x.table(str(v))) notFound(`table ${str(v)}`); };
  const source = (v: unknown) => { if (!x.source(v)) notFound(`source ${isObj(v) ? `${str(v.kind)} ${str(v.name)}` : '?'}`); };
  switch (ch) {
    case 'tablesDesign': table(a[0]); return (v) => { // a lookup whose Row Source the account may not read is not shown
      const d = v as { fields?: { props?: { lookup?: LookupProps } }[]; extra?: { multiColumns?: { values?: { table?: unknown } }[] } };
      if (!Array.isArray(d.fields)) return v;
      // a multivalued column drawn from a table of values this account may not read is not shown (nor is the name of that table)
      const mc = d.extra?.multiColumns;
      const extra = Array.isArray(mc) ? { ...d.extra, multiColumns: mc.filter((c) => x.table(str(c?.values?.table))) } : d.extra;
      return { ...d, fields: d.fields.map((f) => (x.lookup(f.props?.lookup) ? f : { ...f, props: { ...f.props, lookup: undefined } })), ...(extra ? { extra } : {}) };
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
      const form = kind === 'form' ? find(app.forms, str(a[1])) : undefined;
      // a form that may neither edit nor add: the list of its multivalued control opens, its boxes disabled (the server would refuse the values anyway)
      return form && !form.rights.edit && !form.rights.add ? (v) => lockMultiValues(v) : undefined;
    }
    case 'sourcesDescribe': source(a[0]); return (v) => { // the tables of a query the account may not read keep their columns but not their names
      const info = v as { fields?: { props?: { lookup?: LookupProps }; origin?: { table: string; field: string }; multi?: { values: { table: string } } }[]; keyTable?: string; tables?: { table: string }[] };
      const alias = new Map<string, string>();
      const hide = (t: string) => (x.table(t) ? t : alias.get(foldName(t)) ?? (alias.set(foldName(t), `t${alias.size + 1}`), alias.get(foldName(t))!));
      return { ...info, ...(info.keyTable ? { keyTable: hide(info.keyTable) } : {}),
        // a multivalued column of a query keeps its values (the query's own power, as for any column of a table the account may not read), not the name of their table, nor the keys it is read by (columns the query may not show)
        ...(info.fields ? { fields: info.fields.map((f0) => { const f = f0.props?.lookup && !x.lookup(f0.props.lookup) ? { ...f0, props: { ...f0.props, lookup: undefined } } : f0; const o = f.origin ? { ...f, origin: { ...f.origin, table: hide(f.origin.table) } } : f; return o.multi ? { ...o, multi: { values: { ...o.multi.values, table: hide(o.multi.values.table), keys: [], ...(x.table(o.multi.values.table) ? {} : { value: '' }) }, keyAt: [] } } : o; }) } : {}),
        ...(info.tables ? { tables: info.tables.map((t) => ({ ...t, table: hide(t.table) })) } : {}) };
    };
    case 'sourcesAutoLookup': source(a[0]); return undefined;
    case 'sourcesPage': {
      source(a[0]);
      if (isObj(a[1])) { screenText(str(a[1].where)); screenFilters(a[1].filter); }
      return undefined;
    }
    case 'domainRun': { // DLookup, DCount…: the domain must be a table or saved query the account may read (else the answer of a name that does not exist); the texts only name its columns
      const r = a[0];
      if (!isObj(r)) return notFound('domain');
      const name = domainName(str(r.domain));
      if (!x.table(name) && !x.query(name)) notFound(`domain ${name}`);
      if (str(r.expr).trim() !== '*') screenText(str(r.expr), MAX_WHERE_CHARS, 'domain');   // DCount("*", …) counts every record
      screenText(str(r.criteria), MAX_WHERE_CHARS, 'domain');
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
    case 'rowsInsert': x.mayWrite(str(a[0]), 'insert', true, isObj(a[1]) ? Object.keys(a[1]) : []); return undefined;
    case 'rowsUpdate': x.mayWrite(str(a[0]), 'update', true, isObj(a[2]) ? Object.keys(a[2]) : []); return undefined;
    case 'rowsUpdateMany': { // every column of every record, as rowsUpdate asks for each one
      const names = new Set<string>();
      for (const it of Array.isArray(a[1]) ? a[1] : []) if (isObj(it) && isObj(it.changes)) for (const k of Object.keys(it.changes)) names.add(k);
      x.mayWrite(str(a[0]), 'update', true, [...names]);
      return undefined;
    }
    case 'rowsDelete': x.mayWrite(str(a[0]), 'delete'); return undefined;
    case 'attRemove': x.mayWrite(str(a[0]), 'update', true, [str(a[1])]); return undefined;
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
    case 'queriesCancel': case 'baseDataSequence': case 'baseSortOrder': case 'baseTheme': return undefined;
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
  const info = (await link.call('describeSource', [{ kind: 'query', name: str(r.name) }])) as { tables?: { table: string; role?: string }[]; keyTable?: string; fields?: { name: string; origin?: { table: string; field: string } }[] };
  const tables = info.tables?.map((t) => t.table) ?? (info.keyTable ? [info.keyTable] : []);
  if (!tables.length) throw new Refused(`not updatable ${str(r.name)}`, `bc:webRefused|rights|${str(r.name)}`);
  const x = new Access(app, who, null, bound);
  const rowid = isObj(a[1]) ? a[1].rowid : undefined;
  // a new record is made for a null rowid, and by the key table for a row of an outer join that has no record of it (`~1:2`) when a field of that table is typed: the data process decides
  // so from the same two facts (join-write.ts); the rights of an insert are asked then, never those of a change
  const isNew = rowid === null || keylessRow(rowid as RowRef) !== null;
  const roleOf = (t: string) => info.tables?.find((y) => foldName(y.table) === foldName(t))?.role;
  // the columns the record sets, by the table that holds each (a column of the query with no origin is a calculation: refused where a table limits its columns)
  const cols = new Map<string, string[]>();
  let anon = false;
  if (isObj(a[1]) && isObj(a[1].values)) for (const col of Object.keys(a[1].values)) {
    const o = info.fields?.find((f) => foldName(f.name) === foldName(col))?.origin;
    if (!o) { anon = true; continue; }
    cols.set(foldName(o.table), [...(cols.get(foldName(o.table)) ?? []), o.field]);
  }
  // the tables that get a new record: only the key table, and for a row without it only when one of its fields is typed
  const inserted = (t: string): boolean => isNew && roleOf(t) !== 'one' && (rowid === null || (cols.get(foldName(t))?.length ?? 0) > 0);
  // a key column is not changed from the web, whatever name the query gives it (as rowsUpdate: a reference to a row follows its key), in every table but the one that gets a new record
  for (const [t, fields] of cols) {
    if (inserted(t)) continue;
    const tn = tables.find((y) => foldName(y) === t) ?? t;
    const d = (await link.call('tableDesign', [tn])) as { fields?: { name: string; props?: { primaryKey?: boolean } }[] };
    const ks = (d.fields ?? []).filter((f) => f.props?.primaryKey === true).map((f) => foldName(f.name));
    const hit = fields.find((f) => ks.includes(foldName(f)));
    if (hit !== undefined) throw new Refused(`key ${tn}.${hit}`, `bc:webRefused|rights|${tn}.${hit}`);
  }
  if (rowid !== null && isNew && tables.some(inserted)) x.mayWriteQuery(str(r.name), 'insert');   // a form's "no additions" holds for the record a row of an outer join makes
  for (const t of tables) {
    const limited = find(app.tables, t)?.writeColumns !== undefined || find(app.tables, t)?.insertColumns !== undefined || find(app.tables, t)?.updateColumns !== undefined;
    const names = cols.get(foldName(t)) ?? [];
    // a "one" table is never given a row by a new record: the query changes the row its join locates, so it needs the right to change, and only if the record sets a column there
    const one = roleOf(t) === 'one';
    if (one && rowid === null && !names.length && !(limited && anon)) continue;
    x.mayWrite(t, inserted(t) ? 'insert' : 'update', true, [...names, ...(limited && anon ? ['(calculated)'] : [])]); // the forms bound to each table too (their rights are a boundary)
  }
}

const tableOf = (r: unknown): string | undefined => (isObj(r) && r.kind === 'table' ? str(r.name) : undefined);

/** Every name (and table qualifier) a domain function's text reads; a text that does not parse names none (the screen has refused it already). */
function readNames(text: string): string[] {
  let e: Expr;
  try { e = parseCanonical(text, DOMAIN_PARSE); } catch { return []; }
  const out: string[] = [], walk = (x: Expr): void => { if (x.k === 'id') out.push(x.name, ...(x.table === undefined ? [] : [x.table])); children(x).forEach(walk); };
  walk(e);
  return out;
}
/** The table and the field names a request names (a criterion, a sort, a total, a chart's field), for the channels that read rows of a table; undefined for the others. A source
 *  that is a query names none: a query's columns are its own. A multivalued field or a `.Value` in a published query reads the table of values with the query's designer's power, as the
 *  query reads any table (docs/web.md); the browser can only name the columns the query has (any other is an unknown field, the data process says so), and the check list writes
 *  through the table of values by the ordinary data calls, which `table()` decides. */
export function touched(ch: string, a: unknown[]): { table: string; fields: string[] } | undefined {
  const names = (v: unknown, key = 'field'): string[] => (Array.isArray(v) ? v : []).flatMap((x) => (isObj(x) && typeof x[key] === 'string' ? [x[key] as string] : []));
  const strs = (v: unknown): string[] => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string');
  const one = (table: string | undefined, fields: string[]) => (table === undefined ? undefined : { table, fields });
  const page = (o: unknown): string[] => (isObj(o) ? [...names(o.filter), ...(isObj(o.sort) ? names([o.sort]) : names(o.sort)), ...names(o.aggregates)] : []);
  switch (ch) {
    case 'rowsCount': return one(str(a[0]), names(a[1]));
    case 'rowsPage': return one(str(a[0]), page(a[1]));
    case 'sourcesPage': return one(tableOf(a[0]), page(a[1]));
    case 'domainRun': { // the names the expression and the criteria read (a column, or a table-qualified one): a drawn multivalued column among them reads its table of values
      const r = a[0];
      return isObj(r) ? one(domainName(str(r.domain)), [...readNames(str(r.expr)), ...readNames(str(r.criteria))]) : undefined;
    }
    case 'export': return isObj(a[0]) ? one(tableOf(a[0].ref), page(a[0])) : undefined;
    case 'chartsData': {
      const r = a[0];
      if (!isObj(r) || !isObj(r.spec)) return undefined;
      const s = r.spec, fields = [...strs(s.axis), ...(typeof s.legend === 'string' ? [s.legend] : []), ...names(s.values), ...(isObj(r.link) ? strs(r.link.fields) : [])];
      return one(tableOf(r.source), fields);   // a spec.source of its own reads the same fields by name: see guardColumns
    }
    default: return undefined;
  }
}

/** A multivalued column the datasheet draws is no field of its table: a criterion on it reads the table of its values (an indexed lookup per row). An account that may not read
 *  that table gets the answer of a field that does not exist, whatever the path (count, page, source page, export, chart): one yes or no per criterion would leak the values. The
 *  data process names the drawn columns in the design (`extra.multiColumns`); a real field of the same name wins, as in the datasheet. */
export async function guardColumns(app: WebApp | null, who: Principal, link: Link, ch: string, a: unknown[]): Promise<void> {
  if (app === null) return;
  const t = touched(ch, a);
  if (ch === 'domainRun' && t && find(app.tables, t.table) === undefined) return;   // a saved query's columns are its own
  const spec = ch === 'chartsData' && isObj(a[0]) && isObj(a[0].spec) ? tableOf(a[0].spec.source) : undefined;
  for (const x of [t, spec && t ? { table: spec, fields: t.fields } : undefined]) {
    if (!x || !x.fields.length) continue;
    const d = (await link.call('tableDesign', [x.table])) as { fields?: { name: string }[]; extra?: { multiColumns?: { field?: unknown; values?: { table?: unknown } }[] } };
    const drawn = d.extra?.multiColumns;
    if (!Array.isArray(drawn)) continue;
    const acc = new Access(app, who);
    for (const name of x.fields) {
      if (d.fields?.some((f) => foldName(f.name) === foldName(name))) continue;
      if (drawn.some((c) => foldName(str(c?.field)) === foldName(name) && !acc.table(str(c?.values?.table)))) notFound(`column ${x.table}.${name}`);
    }
  }
}
