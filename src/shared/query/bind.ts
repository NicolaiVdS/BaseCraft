// Binding of a query tree (A3): sources, column provenance, types, parameters, grouping and updatability. Pure module.
// Resolution follows Access: a name that is no field becomes a parameter (a typo in a field name makes the question appear).
import type { Expr } from '../expr/ast';
import { aggregateArgType } from '../expr/aggregate';
import { AGGREGATES, FUNCTIONS, type FnInfo } from '../expr/catalog';
import { RANGES } from '../coerce';
import { CANONICAL_DIALECT, serializeWith } from '../expr/parser';
import { defaultProps, isReservedName, isValidObjectName, sameName, type FieldProps, type FieldType, type TableDesign } from '../field-types';
import type { SourceInfo } from '../record-source';
import type { MultiValues } from '../multi-values';
import { isSelectBody, type CrosstabQuery, type FromItem, type Query, type SelectQuery } from './ast';
import { literalOf } from '../expr/members';
import { crosstabSelect, inValues, MAX_COLUMNS, MAX_PIVOT_COLUMNS, type Heading } from './crosstab';
import { printSelect } from './print';
import { parseSql } from './sql-parser';
import { writePlan, type WriteTable } from './write-plan';

/** The source of the front-end's own tables (R10). */
export const LOCAL_SOURCE = 'local';
/** A multivalued field of a table (an imported Access field): not a stored column, its values live in a table of their own. A query names it as Access does:
 *  `Field` is one column that shows the values (`b; d`), `Field.Value` one value (a row per value). */
export interface MultiField { field: string; after: string | null; values: MultiValues; /** the props of the value field: `Field.Value` is a column of them */ props: FieldProps }
export interface QueryCatalog {
  table(name: string): TableDesign | null; query(name: string): string | null /* canonical SQL */;
  /** The multivalued fields a local table draws (absent: none); never a linked table's. */
  multi?(table: string): MultiField[];
  /** The data source a table comes from (C1 R10, a link's source id); default LOCAL_SOURCE. */
  sourceOf?(table: string): string;
}
export type ResolvedRef =
  | { kind: 'column'; alias: string; field: string; type: FieldType; props: FieldProps; depth: number /* 0 = same level, n = enclosing query */;
      src: BoundSource /* the source it reads (O4: a rename rewrites what refers to it) */;
      /** a multivalued field of `src`: the field itself (`value` false) or one of its values (`field.Value`; type and props are the value field's) */ multi?: { field: MultiField; value: boolean; /** First / Last of the field itself: its cell text (« b; d ») */ cell?: true } }
  | { kind: 'param'; name: string /* as written: look it up in `params` with sameName */ }
  | { kind: 'output'; index: number /* alias of the same SELECT: its column index */ };
export interface BoundSource { alias: string; name: string; kind: 'table' | 'query' | 'derived'; design?: TableDesign; inner?: BoundQuery; source?: string /* a table's */;
  /** the multivalued fields of a local table that no real field hides */ multi?: MultiField[] }
/** A column that shows a multivalued field: its values are read apart, by the parent's key, which `keys` locate among the columns of the same query (hidden ones after the others). */
export interface BoundMulti { field: MultiField; keys: number[] }
/** The records a row of saved query (or derived table) `s` is made of: the tables of its SELECT, in order (those of a query it reads, in turn); null when it is not a plain SELECT of tables of this base
 *  (a totals, DISTINCT or UNION query is no updatable record). */
export function recordsOf(s: BoundSource): BoundSource[] | null {
  const ib = s.inner, ibody = ib?.query.body;
  if (s.kind === 'table' || !ib || ibody?.k !== 'select' || ibody.distinct || ibody.groupBy.length || ibody.into !== undefined) return null;
  const isel = ib.selects.get(ibody);
  if (!isel || isel.grouped) return null;
  const all: BoundSource[] = [];
  for (const x of isel.sources) {
    const r = x.kind === 'table' ? [x] : recordsOf(x);   // of any source: the run decides where (one source: there; several: the rows of the others copied)
    if (!r) return null;
    all.push(...r);
  }
  return all;
}

const hasSubquery = (e: unknown): boolean => !!e && typeof e === 'object' && ((e as { k?: string }).k === 'sub' || (e as { k?: string }).k === 'inSub' || Object.values(e).some(hasSubquery));
/** DELETE FROM and INSERT INTO a saved query (DAO, 2026-12-09): refused when a column of its list holds a subquery (also through a nested saved query that lists that column) or when no column is a table field
 *  (a constant or a function of nothing); a subquery in WHERE, a function or a constant beside a field are fine. UPDATE of the plain columns is not concerned. */
/** Does column `name` of saved query `q` hold a subquery (itself, or through a nested saved query)? */
export function columnHasSubquery(q: BoundSource, name: string): boolean {
  const ib = q.inner?.query.body, col = ib?.k === 'select' ? q.inner!.selects.get(ib)?.columns.find((c) => sameName(c.name, name)) : undefined;
  if (!col) return false;
  if (hasSubquery(col.expr)) return true;
  const r = col.expr.k === 'id' ? q.inner!.refs.get(col.expr) : undefined;
  return r?.kind === 'column' && r.src.kind !== 'table' ? columnHasSubquery(r.src, r.field) : false;
}
export function listRefused(s: BoundSource): boolean {
  const names = s.inner!.columns.filter((c) => !c.hidden).map((c) => c.name);
  return names.some((n) => columnHasSubquery(s, n)) || !names.some((n) => writeTarget(s, n));
}

/** The table field a column of saved query `s` is (the record it is written to): the table source of the SELECT behind it, through the queries it reads; null for a computed column. */
export function writeTarget(s: BoundSource, field: string): { src: BoundSource; field: string } | null {
  const ib = s.inner, ibody = ib?.query.body;
  const col = ibody?.k === 'select' ? ib!.selects.get(ibody)?.columns.find((c) => sameName(c.name, field)) : undefined;
  const r = col?.expr.k === 'id' ? ib!.refs.get(col.expr) : undefined;
  if (r?.kind !== 'column' || r.depth !== 0 || r.multi) return null;
  return r.src.kind === 'table' ? { src: r.src, field: r.field } : writeTarget(r.src, r.field);
}

export interface BoundColumn { name: string; type: FieldType; props: FieldProps; origin?: { table: string; field: string }; expr: Expr; multi?: BoundMulti; /** only here to carry a key: never shown */ hidden?: true }
export interface BoundParam { name: string; type: FieldType | null; props?: FieldProps }   // = SourceInfo['parameters'][number]
/** One SELECT of the tree: the body, a UNION part, a subquery or INSERT's source (a derived table or a saved query has
 *  its own BoundQuery, `BoundSource.inner`). `grouped`: an aggregate, a GROUP BY or a HAVING (a group context). */
export interface BoundSelect { sources: BoundSource[]; columns: BoundColumn[]; grouped: boolean;
  /** The `Field.Value` of a source that this SELECT joins to the table of values (one row per value, Null without any): one join each, shared by every mention. The others, named
   *  only in WHERE, ask each comparison « has this record such a value » (compile.ts). */
  joins?: { src: BoundSource; field: MultiField }[];
  /** The `Field.Value` met only inside aggregates (`Count(F.Value)`, `Max(F.Value)`): each aggregate runs per record over its values, then over the records, so no other aggregate counts a record
   *  once a value (compile.ts). */
  perRecord?: { src: BoundSource; field: MultiField }[];
  /** A `Field.Value` of an enclosing query's table in this SELECT's WHERE (a correlated subquery): a comparison asks « has the outer record such a value ». */
  outer?: true;
  /** A `Field.Value` in a join condition (the engine then keeps the query read only). */
  onValue?: true;
  /** any `Field.Value` of this table level in the SELECT (the engine keeps a query that shows no field of any table read only) */ valueMention?: true }
/** The temp tables a run reads server tables from: by the bound source, and (a crosstab binds its query again, with new sources) by source and table name. */
export class Materialized extends Map<BoundSource, string> {
  readonly names = new Map<string, string>();
  static key = (s: BoundSource): string => `${s.source}|${s.design?.name.toLowerCase()}`;
  override get(s: BoundSource): string | undefined { return super.get(s) ?? this.names.get(Materialized.key(s)); }
  override has(s: BoundSource): boolean { return this.get(s) !== undefined; }
}
export interface BoundQuery {
  query: Query; columns: BoundColumn[]; params: BoundParam[]; sources: BoundSource[];
  /** The one source of every table read or written, subqueries and saved queries included (R10); LOCAL_SOURCE without any. */
  source: string;
  /** Server tables of a query over several sources, read into temp tables of the front-end before it runs (main/query/materialize.ts); set for the length of the run. */
  materialized?: Materialized;
  /** An action query: the source it writes (an Append's target, an Update or Delete's table, a Make-Table's local table); `source` is where its rows are read. */
  targetSource?: string;
  /** Every `id` of the tree, subqueries included, plus the `id`s `*` expands to (`columns[i].expr`) and the SET targets. */
  refs: Map<Expr, ResolvedRef>;
  aggregate: boolean; updatable: boolean;
  /** Updatable SELECT: the table written and its source's alias. UPDATE / DELETE / INSERT: the target table (and alias). */
  keyTable?: string; keyAlias?: string;
  /** An INSERT into a saved query: the field of the table behind each column written, in the order of the column list (or of the SELECT's columns). */
  insertFields?: string[];
  /** INSERT INTO a saved query over a join that needs the parent: the parents the typed link must find (table, child field -> parent field) */
  insertParents?: { table: string; pairs: { child: string; field: string }[] }[];
  /** …when the columns are fields of several tables of an outer join: each table's record (a parent first), the columns it takes, and the parent each child is linked to. */
  insertParts?: { table: string; cols: number[]; fields: string[]; links?: { parent: number; pairs: { child: string; field: string }[] }[] }[];
  /** `keyTable`'s name in the file it lives in, when a link carries another name (0.9.1): what an action query writes by. */
  keySql?: string;
  /** Updatable SELECT (B4 R1): the tables written, and the bound query whose FROM holds them (itself or an inner saved query). */
  writePlan?: WriteTable[]; writeLevel?: BoundQuery;
  /** Binding of each SELECT node of this query (not those of `inner` queries). */
  selects: Map<SelectQuery, BoundSelect>;
  /** A crosstab (B4 R9): `query` is its rewritten SELECT (crosstabSelect), `source` the TRANSFORM query. 'data': headings
   *  from the data, `columns` the row columns only until expandCrosstab binds it with them. */
  crosstab?: { headings: 'fixed' | 'data'; source: Query; expanded?: true /* C7 R15: bound with its headings for a server connector (remoteExpandCrosstab) */ };
}
export type QueryBindErrorCode = 'unknownSource' | 'ambiguousField' | 'circular' | 'tooDeep' | 'notGrouped' | 'aggregateInWhere'
  | 'nestedAggregate' | 'unionArity' | 'updateTarget' | 'unknownTarget' | 'duplicateOutput'
  | 'insertArity' // INSERT: values (or the SELECT columns of a field list) and target columns differ in number
  | 'subqueryArity' // a scalar or In subquery that does not return exactly one column
  | 'memberNotAllowed' // [LocalVars]! or [MacroError]! in a query (only Forms, Reports and TempVars become parameters)
  | 'notUpdatableQuery' // an UPDATE over a saved query or derived table that is a totals, DISTINCT or UNION query (measured: the engine refuses it, error 3073); detail: its name
  | 'joinExpression' // an UPDATE over joins nested as (A LEFT JOIN B) INNER|RIGHT JOIN C, or (A INNER JOIN B) RIGHT JOIN C (measured: Access refuses them, error 3296)
  | 'deleteTable' // DELETE over several tables without T.* (the engine: specify the table containing the records you want to delete)
  | 'orderPosition' // ORDER BY a number that is no column of the result; detail: the number (the engine: not a valid field name or expression)
  | 'crosstabRowHeading' // a crosstab without GROUP BY (no row heading)
  | 'crosstabValue' // a crosstab value (TRANSFORM) without an aggregate
  | 'pivotAggregate' // an aggregate in PIVOT
  | 'tooManyColumns' // a crosstab past 254 headings or 255 columns (R10); detail: its number of columns
  | 'passThroughAsSource' // a saved pass-through used as a source (C6 R9); detail: its name
  | 'crosstabAsSource' // a saved crosstab used as a source (R12); detail: its name
  | 'tooManySources' // a query over more data sources than SQLite attaches at once; detail: the limit
  | 'serverTooLarge' // a server table a query over several sources would read whole, past the limit; detail: `<table> (<rows>)`
  | 'mixedSources' // tables from two data sources in one query (C1 R10); detail: the first table whose source differs
  // a multivalued field where the engine refuses it; detail: the field (multiAction: `"field" (table of its values)`)
  | 'multiWhere' | 'multiOrder' | 'multiGroup' | 'multiDistinct' | 'multiUnion' | 'multiInto' | 'multiExpression' | 'multiAction' | 'multiStar';

export class QueryBindError extends Error {
  constructor(public code: QueryBindErrorCode, public detail: string) {
    super(`bc:queryBind|${code}|${detail}`);
    this.name = 'QueryBindError';
  }
}

/** Saved queries nested in one another (Q1 uses Q2 uses Q3…), at most. */
const MAX_SAVED_DEPTH = 16;
const CMP = new Set(['=', '<>', '<', '<=', '>', '>=']);
const RET = new Map<string, FnInfo['ret']>(FUNCTIONS.map((x) => [x.name, x.ret]));
const fail = (code: QueryBindErrorCode, detail = ''): never => { throw new QueryBindError(code, detail); };
/** Canonical text of an expression (error details). */
const show = (e: Expr): string => serializeWith(e, { ...CANONICAL_DIALECT, sub: printSelect });
/** Output reference (`{ kind: 'output' }`) -> the expression of the column it names. Keyed by node, so exprType sees it. */
const outputTargets = new WeakMap<Expr, Expr>();

type Id = Extract<Expr, { k: 'id' }>;
type Col = { name: string; type: FieldType; props: FieldProps; origin?: { table: string; field: string }; multi?: BoundMulti };
interface Level { sources: BoundSource[]; parent?: Level; outputs: { name: string; index: number; expr: Expr }[]; /** the select item being walked: it never sees its own alias */ current?: Expr }
interface Ctx {
  /** a multivalued field or one of its values met since the last reset: the SELECT being bound then checks how it uses them */ multi?: boolean;
  /** an UPDATE or DELETE is being bound: it may not name such a field (it is written in its table of values) */ action?: boolean;
  /** Saved queries being bound (outermost first); saved queries already bound, with the chain length they fit under. */
  catalog: QueryCatalog; chain: string[]; saved: [string, BoundQuery, number][];
  params: BoundParam[]; refs: Map<Expr, ResolvedRef>; selects: Map<SelectQuery, BoundSelect>;
  /** The source of the tables met so far in this query's tree (R10); undefined before the first. */
  source?: string;
}

/** Tables of several sources in one query (batch 20): the sources, sorted, after this prefix. Such a query runs on the front-end's
 *  connection with the other sources attached (main/query/attach.ts) and is read only. */
export const MIXED = 'mixed:';
/** The sources a query's `source` stands for: itself, or those a mixed one lists. */
export const sourcesOf = (source: string): string[] => (source.startsWith(MIXED) ? source.slice(MIXED.length).split(',') : [source]);
export const isMixed = (source: string): boolean => source.startsWith(MIXED);
const merged = (a: string, b: string): string => {
  const all = [...new Set([...sourcesOf(a), ...sourcesOf(b)])];
  return all.length === 1 ? all[0]! : MIXED + all.sort().join(',');
};

/** `source` joins the query's (R10): a table from another source makes the query a mixed one. */
function joinSource(ctx: Ctx, source: string): void {
  ctx.source = ctx.source === undefined ? source : merged(ctx.source, source);
}
const sourceOf = (catalog: QueryCatalog, table: string): string => catalog.sourceOf?.(table) ?? LOCAL_SOURCE;

/** The columns of a source, by name: a table's fields, each multivalued field after the one it follows in Access (the end when that one is gone), a query's visible columns. */
function cols(s: BoundSource): Col[] {
  if (!s.design) return s.inner!.columns.filter((c) => !c.hidden);
  const out: Col[] = s.design.fields.map((x) => ({ name: x.name, type: x.props.type, props: x.props }));
  for (const m of s.multi ?? []) {
    const at = m.after === null ? -1 : out.findIndex((c) => sameName(c.name, m.after!));
    out.splice(at < 0 ? out.length : at + 1, 0, { name: m.field, type: 'shortText', props: defaultProps('shortText'), multi: { field: m, keys: [] } });
  }
  return out;
}
/** By alias only (an unaliased source's alias is its name), as in Access: an aliased table's own name is no longer a
 *  qualifier, so `Clients AS Dupe` in a subquery never captures the enclosing query's `Clients.Ville`. */
const findSource = (lvl: Level, name: string): BoundSource | undefined => lvl.sources.find((s) => sameName(s.alias, name));

/** Sub-expressions, without entering subqueries. */
export function children(e: Expr): Expr[] {
  switch (e.k) {
    case 'un': case 'isnull': case 'inSub': return [e.e];
    case 'bin': return [e.l, e.r];
    case 'like': return [e.e, e.pattern];
    case 'between': return [e.e, e.lo, e.hi];
    case 'in': return [e.e, ...e.list];
    case 'call': return e.args;
    default: return [];
  }
}

/** First aggregate call of `e`, through output aliases, not inside subqueries (theirs belong to them). */
function aggOf(e: Expr): Expr | null {
  if (e.k === 'call' && AGGREGATES.has(e.name)) return e;
  const target = e.k === 'id' ? outputTargets.get(e) : undefined;
  if (target) return aggOf(target);
  for (const c of children(e)) { const a = aggOf(c); if (a) return a; }
  return null;
}
const noAggregate = (e: Expr): void => { const a = aggOf(e); if (a) fail('aggregateInWhere', show(a)); };

/** Expressions of a SELECT (items, ON, WHERE, GROUP BY, HAVING, ORDER BY), for a check that enters subqueries. */
function selectExprs(q: SelectQuery): Expr[] {
  const ons: Expr[] = [];
  const from = (f: FromItem): void => { if (f.k === 'join') { from(f.l); from(f.r); ons.push(f.on); } };
  q.from.forEach(from);
  return [...q.items.flatMap((i) => ('e' in i ? [i.e] : [])), ...ons, ...(q.where ? [q.where] : []), ...q.groupBy,
    ...(q.having ? [q.having] : []), ...q.orderBy.map((o) => o.e)];
}

// ---- Parameters ----

/** Parameter type and props from the column it is compared with: AutoNumber is a Long Integer, Hyperlink a Short Text,
 *  so `coerce` never answers readOnly; only the number size, precision and scale of the field are kept (C3). */
function paramFrom(type: FieldType, props: FieldProps): { type: FieldType; props: FieldProps } {
  const t: FieldType = type === 'autoNumber' ? 'number' : type === 'hyperlink' ? 'shortText' : type;
  const num = t !== 'number' ? {} : type === 'autoNumber' ? { numberSize: 'longInteger' as const }
    : Object.fromEntries((['numberSize', 'precision', 'scale'] as const).filter((k) => props[k] !== undefined).map((k) => [k, props[k]]));
  return { type: t, props: { ...defaultProps(t), ...num, required: false } };
}

function addParam(ctx: Ctx, name: string): void {
  if (!ctx.params.some((p) => sameName(p.name, name))) ctx.params.push({ name, type: null });
}

/** Parameters of a source query or of a deferred clause, merged by name: a typed one types an untyped one. */
function merge(ctx: Ctx, list: BoundParam[]): void {
  for (const p of list) {
    const same = ctx.params.find((x) => sameName(x.name, p.name));
    if (!same) ctx.params.push({ ...p });
    else if (same.type === null && p.type !== null) Object.assign(same, { type: p.type, props: p.props });
  }
}

/** What an action query is told about a multivalued field: its values are rows of another table. */
const multiAction = (m: MultiField): string => `"${m.field}" (${m.values.table})`;

/** `a` compared directly with `b`: an untyped parameter takes the column's type. */
function infer(ctx: Ctx, a: Expr, b: Expr): void {
  for (const [p, c] of [[a, b], [b, a]]) {
    const [rp, rc] = [ctx.refs.get(p), ctx.refs.get(c)];
    if (rp?.kind !== 'param' || rc?.kind !== 'column') continue;
    const param = ctx.params.find((x) => sameName(x.name, rp.name));
    if (param && param.type === null) Object.assign(param, paramFrom(rc.type, rc.props));
  }
}

// ---- Resolution ----

/** An identifier, in Access's order: qualified source (this level, then the enclosing ones); a field of exactly one source
 *  of the level, else of an enclosing level; an output alias of the same SELECT (`outputs`); otherwise a parameter. */
function resolve(e: Id, lvl: Level, outputs: boolean): ResolvedRef {
  /** `value`: `Field.Value`, one value of a multivalued field of a table (a query's column never has one), a column of the value field's type */
  const column = (s: BoundSource, c: Col, depth: number, value = false): ResolvedRef | null => {
    if (value && !(c.multi && s.design)) return null;
    const v = value ? c.multi!.field.props : undefined;
    return { kind: 'column', alias: s.alias, field: c.name, type: v ? v.type : c.type, props: v ?? c.props, depth, src: s,
      ...(c.multi ? { multi: { field: c.multi.field, value } } : {}) };
  };
  let depth = 0;
  if (e.table !== undefined) {
    for (let l: Level | undefined = lvl; l; l = l.parent, depth++) {
      const s = findSource(l, e.table);
      if (!s) continue;
      const c = cols(s).find((x) => sameName(x.name, e.name));
      const r = c && column(s, c, depth, e.value === true);
      if (r) return r;
      break; // the source exists, not the field: the parameter A.F
    }
    // `Field.Value`, the table left out (Access writes it so): the one multivalued field of that name among the sources in reach; the node is then `[Field].[Value]` written in full
    if (e.value !== true && sameName(e.name, 'Value')) {
      depth = 0;
      for (let l: Level | undefined = lvl; l; l = l.parent, depth++) {
        const hits = l.sources.flatMap((s) => cols(s).filter((x) => x.multi && s.design && sameName(x.name, e.table!)).map((c) => ({ s, c })));
        if (hits.length > 1) fail('ambiguousField', e.table);
        if (hits.length === 1) {
          const [{ s, c }] = hits;
          Object.assign(e, { name: c!.name, value: true });
          delete e.table;
          return column(s!, c!, depth, true)!;
        }
      }
    }
    return { kind: 'param', name: `${e.table}.${e.name}` };
  }
  for (let l: Level | undefined = lvl; l; l = l.parent, depth++) {
    const hits = l.sources.flatMap((s) => cols(s).filter((x) => sameName(x.name, e.name)).flatMap((c) => column(s, c, depth, e.value === true) ?? []));
    if (hits.length > 1) fail('ambiguousField', e.name);
    if (hits.length === 1) return hits[0];
  }
  const o = outputs ? lvl.outputs.find((x) => x.expr !== lvl.current && sameName(x.name, e.name)) : undefined;
  if (o) {
    outputTargets.set(e, o.expr);
    return { kind: 'output', index: o.index };
  }
  return { kind: 'param', name: e.name };
}

const CONSTANT_WORDS: Record<string, boolean> = { yes: true, on: true, no: false, off: false };
/** Resolves every identifier of `e` (subqueries bound one level deeper) and infers parameter types from comparisons. */
function walk(e: Expr, lvl: Level, ctx: Ctx, outputs: boolean): void {
  if (e.k === 'member') {
    // R11: [Forms]![F]![C], [Reports]![R]![C], [TempVars]![x] are parameters named by their canonical text, filled by the
    // renderer from the open object (asked when it is not); the value reaches SQLite bound, never as text
    const name = show(e);
    if (!['Forms', 'Reports', 'TempVars'].includes(e.path[0]!)) fail('memberNotAllowed', name);
    ctx.refs.set(e, { kind: 'param', name });
    addParam(ctx, name);
    return;
  }
  if (e.k === 'id') {
    const r = resolve(e, lvl, outputs);
    // Yes, No, On, Off that name no field, output or declared parameter: the constants True and False, as an expression reads them (evaluate.ts NAMES)
    const word = e.table === undefined ? CONSTANT_WORDS[e.name.toLowerCase()] : undefined;
    if (word !== undefined && r.kind === 'param' && !ctx.params.some((p) => sameName(p.name, e.name))) {
      Object.assign(e as Expr, { k: 'bool', v: word });
      delete (e as { name?: string }).name;
      return;
    }
    ctx.refs.set(e, r);
    if (r.kind === 'param') addParam(ctx, r.name);
    else if (r.kind === 'column' && r.multi) { ctx.multi = true; if (ctx.action) fail('multiAction', multiAction(r.multi.field)); }
    return;
  }
  for (const c of children(e)) walk(c, lvl, ctx, outputs);
  if (e.k === 'bin' && CMP.has(e.op)) infer(ctx, e.l, e.r);
  else if (e.k === 'between') { infer(ctx, e.e, e.lo); infer(ctx, e.e, e.hi); }
  else if (e.k === 'in') e.list.forEach((x) => infer(ctx, e.e, x));
  else if (e.k === 'sub' || e.k === 'inSub') {
    const s = bindSelect(e.q, lvl, ctx);
    if ((e.k === 'inSub' || e.mode === 'scalar') && s.columns.length !== 1) fail('subqueryArity', show(e));
  }
}

// ---- Sources ----

function savedQuery(name: string, ctx: Ctx): BoundQuery {
  const seen = ctx.chain.findIndex((n) => sameName(n, name));
  if (seen >= 0) fail('circular', [...ctx.chain.slice(seen), name].join(' → '));
  // a binding is reused at its depth or shallower: deeper, its own saved sources might exceed MAX_SAVED_DEPTH
  const cached = ctx.saved.find(([n, , depth]) => sameName(n, name) && ctx.chain.length <= depth);
  if (cached) return cached[1];
  const sql = ctx.catalog.query(name);
  if (sql === null) return fail('unknownSource', name);
  if (ctx.chain.length >= MAX_SAVED_DEPTH) fail('tooDeep', name);
  const q = parseSql(sql);
  if (q.body.k === 'crosstab') fail('crosstabAsSource', name); // R12
  if (isSelectBody(q)) {
    const b = bindIn(q, ctx.catalog, [...ctx.chain, name], ctx.saved);
    ctx.saved.push([name, b, ctx.chain.length]);
    return b;
  }
  throw new Error('bc:notSelectQuery');
}

function bindSource(f: Exclude<FromItem, { k: 'join' }>, ctx: Ctx): BoundSource {
  if (f.k === 'derived') {
    const inner = bindIn({ params: [], body: f.q }, ctx.catalog, ctx.chain, ctx.saved);
    joinSource(ctx, inner.source); // a saved or derived query's tables join the enclosing query's
    merge(ctx, inner.params);
    return { alias: f.alias, name: f.alias, kind: 'derived', inner };
  }
  const design = ctx.catalog.table(f.name);
  if (design) {
    // asked by the name the query gives: a link's design carries its source table's name (a link renamed here is still asked by its own)
    const source = sourceOf(ctx.catalog, f.name);
    joinSource(ctx, source);
    // `name`: the catalogue's (a link's own, as the front-end knows it); `design.name` stays the table's name in its file, the SQL's
    const name = sameName(design.name, f.name) ? design.name : f.name;
    const multi = ctx.catalog.multi?.(f.name).filter((m) => !design.fields.some((x) => sameName(x.name, m.field)));   // a field of that name added since is the table's
    return { alias: f.alias ?? name, name, kind: 'table', design, source, ...(multi?.length ? { multi } : {}) };
  }
  const inner = savedQuery(f.name, ctx);
  joinSource(ctx, inner.source);
  merge(ctx, inner.params);
  return { alias: f.alias ?? f.name, name: f.name, kind: 'query', inner };
}

/** FROM: its sources (joins flattened, left to right), then the ON conditions, resolved against the whole level. */
function bindFrom(from: FromItem[], parent: Level | undefined, ctx: Ctx): Level {
  const sources: BoundSource[] = [], ons: Expr[] = [];
  const add = (f: FromItem): void => {
    if (f.k !== 'join') { sources.push(bindSource(f, ctx)); return; }
    add(f.l); add(f.r); ons.push(f.on);
  };
  from.forEach(add);
  sources.forEach((s, i) => { if (sources.slice(0, i).some((o) => sameName(o.alias, s.alias))) fail('ambiguousField', s.alias); });
  const lvl: Level = { sources, parent, outputs: [] };
  for (const on of ons) { walk(on, lvl, ctx, false); noAggregate(on); }
  return lvl;
}

// ---- SELECT ----

/** What a select item is made of: its expression, the alias, the column it shows as it is, and the facts of a multivalued one. */
interface PlanItem { e: Expr; alias?: string; direct?: { s: BoundSource; c: Col }; hidden?: true; multi?: BoundMulti }

function bindSelect(q: SelectQuery, parent: Level | undefined, ctx: Ctx): BoundSelect {
  // FROM first (its parameters are listed after the select list's: order of appearance in the text)
  const seenMulti = ctx.multi;
  ctx.multi = false;
  const outer = ctx.params;
  ctx.params = [];
  const lvl = bindFrom(q.from, parent, ctx);
  const fromParams = ctx.params;
  ctx.params = outer;

  const plan: PlanItem[] = [];
  const direct = (e: Expr): { s: BoundSource; c: Col } | undefined => {
    const r = ctx.refs.get(e);
    if (r?.kind !== 'column' || r.depth !== 0 || r.multi?.value) return undefined;   // `Field.Value` is a computed column: no origin
    const s = lvl.sources.find((x) => x.alias === r.alias)!;
    return { s, c: cols(s).find((x) => sameName(x.name, r.field))! };
  };
  // every alias of the select list is known before the items are walked: Access resolves the later ones too (Northwind's Inventory
  // reads [Current Level] before the column that defines it)
  let at = 0;
  for (const item of q.items) {
    if ('all' in item) at += (item.table === undefined ? lvl.sources : [findSource(lvl, item.table) ?? fail('unknownSource', item.table)]).reduce((n, s) => n + cols(s).length, 0);
    else { if (item.alias !== undefined) lvl.outputs.push({ name: item.alias, index: at, expr: item.e }); at++; }
  }
  for (const item of q.items) {
    if ('all' in item) {
      const list = item.table === undefined ? lvl.sources : [findSource(lvl, item.table) ?? fail('unknownSource', item.table)];
      for (const s of list) {
        for (const c of cols(s)) {
          const e: Expr = { k: 'id', name: c.name, table: s.alias };
          ctx.refs.set(e, { kind: 'column', alias: s.alias, field: c.name, type: c.type, props: c.props, depth: 0, src: s, ...(c.multi ? { multi: { field: c.multi.field, value: false } } : {}) });
          if (c.multi) ctx.multi = true;
          plan.push({ e, direct: { s, c } });
        }
      }
      continue;
    }
    lvl.current = item.e;
    walk(item.e, lvl, ctx, true);
    plan.push({ e: item.e, alias: item.alias, direct: direct(item.e) }); // `Nom AS Client` keeps its origin
  }
  lvl.current = undefined;
  // aliases that read each other in a ring have no value
  const done = new Set<Expr>();   // targets already followed to the end: a diamond of aliases is walked once
  const ring = (e: Expr, path: Expr[]): void => {
    if (e.k === 'id') {
      const t = outputTargets.get(e);
      if (t && ctx.refs.get(e)?.kind === 'output' && !done.has(t)) {
        if (path.includes(t)) fail('circular', show(e));
        ring(t, [...path, t]);
        done.add(t);
      }
      return;
    }
    for (const c of children(e)) ring(c, path);
  };
  for (const o of lvl.outputs) { ring(o.expr, [o.expr]); done.add(o.expr); }
  // ORDER BY 2: the number of an output column, `*` expanded (the parser has already read the plain items); out of range as the engine refuses it
  for (const o of q.orderBy) {
    if (o.e.k !== 'num' || !/^\d+$/.test(o.e.v)) continue;
    const n = Number(o.e.v);
    if (n < 1 || n > plan.length) fail('orderPosition', o.e.v);
    if (plan[n - 1]!.e.k !== 'num') o.e = plan[n - 1]!.e;   // the column's own expression (walked above); a constant column sorts nothing: the position stays, a tree bound twice reads it again
  }
  merge(ctx, fromParams);
  if (q.where) walk(q.where, lvl, ctx, true);
  for (const g of q.groupBy) walk(g, lvl, ctx, false); // GROUP BY never names an output alias, as in Access
  if (q.having) walk(q.having, lvl, ctx, true);
  for (const o of q.orderBy) walk(o.e, lvl, ctx, true);

  // Output names: the alias, else the field (T.F when another source gives the same name, or for the later ones of a field
  // given twice by the same source: `SELECT *, [T].[F]`, as in Access), else Expr1000, Expr1001…
  const names = plan.map((p, i) => {
    if (p.alias !== undefined) return p.alias;
    // `Field.Value` is named as written, as Access does (`Couleurs.Value`, `C.Couleurs.Value`)
    if (p.e.k === 'id' && p.e.value) return `${p.e.table === undefined ? '' : `${p.e.table}.`}${p.e.name}.Value`;
    if (!p.direct) return undefined;
    const { s, c } = p.direct;
    const clash = plan.some((o, j) => j !== i && o.alias === undefined && o.direct && (o.direct.s !== s || j < i) && sameName(o.direct.c.name, c.name));
    return clash ? `${s.alias}.${c.name}` : c.name;
  });
  let n = 1000;
  const named = names.map((x) => {
    if (x !== undefined) return x;
    while (names.some((y) => y !== undefined && sameName(y, `Expr${n}`))) n++;
    return `Expr${n++}`;
  });
  named.forEach((x, i) => { if (named.slice(0, i).some((y) => sameName(x, y))) fail('duplicateOutput', x); });

  // the multivalued fields first: the engine says what is wrong with the field, not that a column is not grouped
  const mv = ctx.multi ? checkMulti(q, plan, ctx, q.groupBy.length > 0 || q.having !== undefined || [...plan.map((p) => p.e), ...q.orderBy.map((o) => o.e)].some((e) => aggOf(e) !== null)) : undefined;
  const grouped = checkGrouping(q, plan.filter((p) => !p.hidden).map((p) => p.e), ctx);
  while (named.length < plan.length) named.push(`\u0001k${named.length}`);   // the keys a multivalued column needs: no name can reach them
  const bs: BoundSelect = {
    sources: lvl.sources, grouped, ...(mv?.joins.length ? { joins: mv.joins } : {}), ...(mv?.perRecord ? { perRecord: mv.perRecord } : {}), ...(mv?.outer ? { outer: true as const } : {}), ...(mv?.onValue ? { onValue: true as const } : {}), ...(mv?.valueMention ? { valueMention: true as const } : {}),
    columns: plan.map((p, i) => {
      const origin = !p.hidden && p.direct && (p.direct.s.design ? { table: p.direct.s.name, field: p.direct.c.name } : p.direct.c.origin);
      // type and props are filled once the parameters are typed (bindIn)
      return { name: named[i], type: 'shortText', props: defaultProps('shortText'), ...(origin && { origin }), expr: p.e, ...(p.multi && { multi: p.multi }), ...(p.hidden && { hidden: true as const }) };
    }),
  };
  ctx.selects.set(q, bs);
  ctx.multi = seenMulti || ctx.multi;
  return bs;
}

// ---- Multivalued fields ----

/** The code of the refusal for a field named where the engine refuses it. */
const REFUSED = { item: 'multiExpression', where: 'multiWhere', having: 'multiWhere', group: 'multiGroup', order: 'multiOrder', on: 'multiExpression', agg: 'multiExpression' } as const;
type Place = keyof typeof REFUSED | 'agg';
/** Aggregates that read the field's values: `Count(Couleurs)` is `Count(Couleurs.Value)` (measured: 6, as Max gives `e`). */
/** The aggregates run per record over a value (compile.ts). */
const PER_RECORD = new Set(['Count', 'Sum', 'Min', 'Max', 'Avg', 'First', 'Last']);
const OVER_VALUES = new Set(['Count', 'Min', 'Max', 'Sum', 'Avg', 'StDev', 'StDevP', 'Var', 'VarP']);

/**
 * How a SELECT uses the multivalued fields it names, as the Access engine does (measured with DAO):
 * - the field itself is one column of the select list, nothing else: WHERE, HAVING, GROUP BY, ORDER BY, DISTINCT, an expression, a group are refused, each naming the field;
 * - `Field.Value` is one value: joined to the table of values (a row per value, Null for a record without) when the select list, GROUP BY, HAVING or a join names it, or
 *   when the SELECT is grouped; named only in WHERE it asks each comparison « has this record such a value » (compile.ts); in ORDER BY it must be in the select list too.
 * Returns the joined ones. The keys of each multivalued column are found among the columns, or added as hidden ones after them.
 */
function checkMulti(q: SelectQuery, plan: PlanItem[], ctx: Ctx, grouped: boolean): Pick<BoundSelect, 'joins' | 'perRecord' | 'outer' | 'onValue' | 'valueMention'> & { joins: { src: BoundSource; field: MultiField }[] } {
  type Mention = { src: BoundSource; field: MultiField; at: Place };
  const mentions: Mention[] = [];
  const refOf = (e: Expr): Extract<ResolvedRef, { kind: 'column' }> | undefined => {
    const r = e.k === 'id' ? ctx.refs.get(e) : undefined;
    return r?.kind === 'column' && r.multi ? r : undefined;
  };
  let outer = false;
  const scan = (e: Expr, at0: Place, top: boolean, inAgg = false): void => {
    const target = e.k === 'id' ? outputTargets.get(e) : undefined;
    if (target) { scan(target, at0, top, inAgg); return; }   // an alias is the expression it names
    const at: Place = inAgg ? (q.crosstab ? 'item' : 'agg') : at0;   // a crosstab reads its pivot's values as rows
    const r = refOf(e);
    if (r) {
      const field = r.multi!.field;
      if (r.multi!.value) {
        if (r.depth > 0) {   // a value of an enclosing query's table: a comparison in this WHERE asks the outer record's values (compile.ts)
          if (at !== 'where') fail('multiExpression', field.field);
          outer = true;
          return;
        }
        mentions.push({ src: r.src, field, at });
        return;
      }
      if (top && at === 'item' && r.depth === 0 && !grouped) return;
      fail(grouped && at === 'item' ? 'multiGroup' : REFUSED[at], field.field);
    }
    if (e.k === 'call' && AGGREGATES.has(e.name)) {
      const a = e.args[0], ra = a && refOf(a);
      if (ra && !ra.multi!.value) {
        const cell = (e.name === 'First' || e.name === 'Last') && ra.depth === 0 && !!ra.src.design;   // First, Last: the engine gives the cell itself (« b; d »)
        if (!cell && (!OVER_VALUES.has(e.name) || ra.depth !== 0 || !ra.src.design)) fail('multiExpression', ra.multi!.field.field);
        ctx.refs.set(a, cell ? { ...ra, type: 'shortText', props: { ...ra.multi!.field.props, type: 'shortText' }, multi: { field: ra.multi!.field, value: true, cell: true } }
          : { ...ra, type: ra.multi!.field.props.type, props: ra.multi!.field.props, multi: { field: ra.multi!.field, value: true } });
        mentions.push({ src: ra.src, field: ra.multi!.field, at: 'agg' });
        return;
      }
      children(e).forEach((c) => scan(c, at0, false, PER_RECORD.has(e.name)));   // the others (First, Last, StDev…) stay on the rows the select joins
      return;
    }
    children(e).forEach((c) => scan(c, at0, false, inAgg));
  };
  const ons: Expr[] = [];
  const from = (f: FromItem): void => { if (f.k === 'join') { from(f.l); from(f.r); ons.push(f.on); } };
  q.from.forEach(from);
  plan.forEach((p) => scan(p.e, 'item', true));
  ons.forEach((e) => scan(e, 'on', false));
  if (q.where) scan(q.where, 'where', false);
  q.groupBy.forEach((e) => scan(e, 'group', false));
  if (q.having) scan(q.having, 'having', false);
  q.orderBy.forEach((o) => scan(o.e, 'order', false));
  const fields = plan.flatMap((p) => { const r = refOf(p.e); return r && !r.multi!.value ? [r] : []; });
  if (q.distinct && fields.length) fail('multiDistinct', fields[0]!.multi!.field.field);

  const joins: { src: BoundSource; field: MultiField }[] = [];
  const same = (a: Mention, b: { src: BoundSource; field: MultiField }): boolean => a.src === b.src && a.field === b.field;
  // the select list, GROUP BY and HAVING join the table of values (a row a value); a comparison in WHERE or ON asks each time (compile.ts); an aggregate over `.Value` alone runs per record
  for (const m of mentions) if ((m.at === 'item' || m.at === 'group' || m.at === 'having') && !joins.some((j) => same(m, j))) joins.push({ src: m.src, field: m.field });
  const perRecord: { src: BoundSource; field: MultiField }[] = [];
  for (const m of mentions) if (m.at === 'agg' && !joins.some((j) => same(m, j)) && !perRecord.some((j) => same(m, j))) perRecord.push({ src: m.src, field: m.field });
  for (const m of mentions) if (m.at === 'order' && !joins.some((j) => same(m, j))) fail('multiOrder', m.field.field);   // not in the select list: the engine says so

  // the columns of the multivalued fields shown: where the parent's key is, in this select or added hidden
  const hidden = (e: Expr, s: BoundSource, c: Col): number => {
    plan.push({ e, hidden: true, direct: { s, c } });
    ctx.refs.set(e, { kind: 'column', alias: s.alias, field: c.name, type: c.type, props: c.props, depth: 0, src: s });
    return plan.length - 1;
  };
  for (const p of [...plan]) {
    const r = p.hidden ? undefined : refOf(p.e);
    if (!r || r.multi!.value) continue;
    const s = r.src, m = r.multi!.field;
    const at = (find: Col): number => {
      const k = plan.findIndex((x) => x.direct?.s === s && (s.design ? sameName(x.direct.c.name, find.name) : x.direct.c === find));
      return k >= 0 ? k : hidden({ k: 'id', name: find.name, table: s.alias }, s, find);
    };
    if (s.design) {
      p.multi = { field: m, keys: m.values.keys.map((key) => {
        const f = s.design!.fields.find((x) => sameName(x.name, key.parent))!;
        const col = plan.find((x) => x.direct?.s === s && sameName(x.direct.c.name, f.name))?.direct?.c ?? { name: f.name, type: f.props.type, props: f.props };
        return at(col);
      }) };
    } else {
      const c = cols(s).find((x) => sameName(x.name, r.field))!;
      p.multi = { field: m, keys: c.multi!.keys.map((i) => at(s.inner!.columns[i]!)) };
    }
  }
  return { joins, ...(perRecord.length ? { perRecord } : {}), ...(outer ? { outer: true as const } : {}), ...(mentions.some((m) => m.at === 'on') ? { onValue: true as const } : {}), ...(mentions.length ? { valueMention: true as const } : {}) };
}

/** Aggregates and grouping of one SELECT (`items`: its column expressions, `*` expanded). Returns whether it is grouped. */
function checkGrouping(q: SelectQuery, items: Expr[], ctx: Ctx): boolean {
  if (q.where) noAggregate(q.where);
  q.groupBy.forEach(noAggregate);
  const exprs = [...items, ...(q.having ? [q.having] : []), ...q.orderBy.map((o) => o.e)];
  const grouped = q.groupBy.length > 0 || q.having !== undefined || exprs.some((e) => aggOf(e) !== null);
  if (!grouped) return false;
  const keys = q.groupBy;
  /** A column `n` subqueries below this SELECT that belongs to it: a bare GROUP BY column. */
  const isKey = (r: Extract<ResolvedRef, { kind: 'column' }>, n: number): boolean => keys.some((k) => {
    const kr = ctx.refs.get(k);
    return kr?.kind === 'column' && kr.depth === r.depth - n && sameName(kr.alias, r.alias) && sameName(kr.field, r.field) && !!kr.multi?.value === !!r.multi?.value;
  });
  const check = (e: Expr, n: number): void => {
    if (n === 0 && keys.some((k) => sameBound(k, e, ctx.refs))) return;
    if (n === 0 && e.k === 'call' && AGGREGATES.has(e.name)) {
      if (e.args.some((a) => aggOf(a))) fail('nestedAggregate', show(e));
      return;
    }
    if (e.k === 'id') {
      const r = ctx.refs.get(e);
      if (r?.kind === 'column' && r.depth === n && !isKey(r, n)) fail('notGrouped', show(e));
      return;
    }
    children(e).forEach((c) => check(c, n));
    if (e.k === 'sub' || e.k === 'inSub') selectExprs(e.q).forEach((c) => check(c, n + 1));
  };
  exprs.forEach((e) => check(e, 0));
  return true;
}

/** Same expression, identifiers compared by what they resolve to (`Nom` and `[Clients].[Nom]` are the same column). */
function sameBound(a: unknown, b: unknown, refs: Map<Expr, ResolvedRef>): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [ra, rb] = [refs.get(a as Expr), refs.get(b as Expr)];
  if (ra || rb) {
    if (ra?.kind === 'column' && rb?.kind === 'column') return ra.depth === rb.depth && sameName(ra.alias, rb.alias) && sameName(ra.field, rb.field) && !!ra.multi?.value === !!rb.multi?.value;
    if (ra?.kind === 'param' && rb?.kind === 'param') return sameName(ra.name, rb.name);
    return ra?.kind === 'output' && rb?.kind === 'output' && ra.index === rb.index;
  }
  const [ka, kb] = [Object.keys(a), Object.keys(b)];
  return ka.length === kb.length && ka.every((k) => sameBound((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], refs));
}

/** The WHERE of an UPDATE or DELETE: `Field.Value` asks each comparison (the engine runs them: « has this record such a value »), the field itself is refused as in a SELECT. */
function actionWhere(e: Expr, ctx: Ctx): void {
  const r = e.k === 'id' ? ctx.refs.get(e) : undefined;
  if (r?.kind === 'column' && r.multi && !r.multi.value) fail('multiWhere', r.multi.field.field);
  children(e).forEach((c) => actionWhere(c, ctx));
}

// ---- Query ----

/** A crosstab bound as its rewritten SELECT (B4 R9): with `headings` (expandCrosstab: named in the region), else its IN
 *  list, else (headings from the data) one placeholder Null heading, so the value's and the pivot's parameters and grouping
 *  are bound too; its column is dropped. Heading columns are bound under aliases no identifier can name (`\u0001<i>`), so
 *  a heading named like a parameter never captures it; the names, and R9's duplicateOutput check, come after. */
function bindCrosstab(q: Query, x: CrosstabQuery, catalog: QueryCatalog, chain: string[], saved: Ctx['saved'], headings?: Heading[]): BoundQuery {
  if (!x.select.groupBy.length) fail('crosstabRowHeading');
  if (!aggOf(x.value)) fail('crosstabValue', show(x.value));
  const a = aggOf(x.pivot);
  if (a) fail('pivotAggregate', show(a));
  const fixed = !!x.headings?.length;
  const values = headings?.map((h) => h.value) ?? (fixed ? inValues(x).map(literalOf) : [{ k: 'null' } as Expr]);
  const n = x.select.items.length + values.length;
  if (values.length > MAX_PIVOT_COLUMNS || n > MAX_COLUMNS) fail('tooManyColumns', String(n));
  // no field name holds a control character
  const out = bindIn({ params: q.params, body: crosstabSelect(x, values.map((value, i) => ({ name: `\u0001${i}`, value })), localTables(x.select.from, catalog, true)) }, catalog, chain, saved);
  const rows = out.columns.length - values.length;
  if (headings) {
    headings.forEach((h, i) => { out.columns[rows + i].name = h.name; });
    out.columns.forEach((c, i) => { if (out.columns.slice(0, i).some((o) => sameName(o.name, c.name))) fail('duplicateOutput', c.name); });
  } else if (!fixed) out.columns = out.columns.slice(0, rows);
  out.crosstab = { headings: fixed ? 'fixed' : 'data', source: q };
  return out;
}

/** 0: the FROM has a source that is not a table of this base (a query, a derived table, a link, a server): the crosstab keeps its plain form (crosstab.ts). 1: local tables, the fast form;
 *  2: and none holds a multivalued field, the pair form too. */
function localTables(from: FromItem[], catalog: QueryCatalog, _x?: true): 0 | 1 | 2 {
  const names: string[] = [];
  const ok = (f: FromItem): boolean => (f.k === 'source' ? (names.push(f.name), catalog.table(f.name) !== null && sourceOf(catalog, f.name) === LOCAL_SOURCE) : f.k === 'join' ? ok(f.l) && ok(f.r) : false);
  if (!from.every(ok)) return 0;
  return names.some((n) => catalog.multi?.(n).length) ? 1 : 2;
}

function bindIn(q: Query, catalog: QueryCatalog, chain: string[], saved: Ctx['saved'], headings?: Heading[]): BoundQuery {
  if (q.body.k === 'crosstab') return bindCrosstab(q, q.body, catalog, chain, saved, headings);
  const ctx: Ctx = {
    catalog, chain, saved, refs: new Map(), selects: new Map(),
    params: q.params.map((p) => ({ name: p.name, type: p.type, props: { ...defaultProps(p.type), ...(p.numberSize && { numberSize: p.numberSize }), required: false } })),
  };
  const out: BoundQuery = { query: q, columns: [], params: [], sources: [], source: LOCAL_SOURCE, refs: ctx.refs, aggregate: false, updatable: false, selects: ctx.selects };
  const body = q.body;
  let union: BoundSelect | undefined;
  switch (body.k) {
    case 'select': {
      const s = bindSelect(body, undefined, ctx);
      if (body.into !== undefined && (!isValidObjectName(body.into) || isReservedName(body.into))) fail('unknownTarget', body.into);
      if (body.into !== undefined) s.columns.forEach((c) => { if (c.multi) fail('multiInto', c.multi.field.field); });
      if (body.into !== undefined) out.targetSource = LOCAL_SOURCE; // PF4: a Make-Table writes a front-end table
      Object.assign(out, { columns: s.columns, sources: s.sources, aggregate: s.grouped });
      // a single saved query carries its own plan (A3); otherwise the plan of this FROM (B4 R1)
      const saved = body.from.length === 1 && body.from[0].k === 'source' && s.sources[0].kind === 'query' ? s.sources[0] : undefined;
      const plan = saved ? (saved.inner!.updatable ? saved.inner!.writePlan! : null) : writePlan(s.sources, body.from, ctx.refs);
      // two multivalued fields joined at once make rows of every pair of values: the engine keeps such a query read-only
      // the engine keeps a query read only when two multivalued fields are joined at once, when a value is joined to another table, or when a value is in a join condition
      // the engine, measured: a value in a join condition or joined to a select list of several tables, or a query that shows no field of any table, is read only
      const idsIn = (e: Expr): Expr[] => (e.k === 'id' ? [e] : children(e).flatMap(idsIn));
      const shown = new Set(s.columns.filter((c) => !c.hidden && !c.multi).flatMap((c) => idsIn(c.expr)).map((e) => ctx.refs.get(e)).flatMap((r) => (r?.kind === 'column' && r.depth === 0 && !r.multi?.value ? [r.src] : [])));
      const valued = !!(s.joins?.length || s.onValue || s.perRecord?.length || s.valueMention);
      if (plan && !s.grouped && !body.distinct && body.into === undefined && (s.joins?.length ?? 0) < 2 && !((s.onValue || s.joins?.length) && shown.size > 1) && !(valued && shown.size === 0 && !s.joins?.length)) {
        Object.assign(out, { updatable: true, keyTable: plan[0].table, keyAlias: saved?.alias ?? plan[0].alias, writePlan: plan,
          writeLevel: saved ? saved.inner!.writeLevel : out });
      }
      break;
    }
    case 'union': {
      const parts = body.parts.map((p) => bindSelect(p, undefined, ctx));
      for (const p of parts) p.columns.forEach((c) => { if (c.multi) fail('multiUnion', c.multi.field.field); });
      if (parts.some((p) => p.columns.length !== parts[0].columns.length)) fail('unionArity');
      union = parts[0];
      const lvl: Level = { sources: [], outputs: union.columns.map((c, index) => ({ name: c.name, index, expr: c.expr })) };
      for (const o of body.orderBy) {
        if (o.e.k === 'num' && /^\d+$/.test(o.e.v)) {   // ORDER BY 2 over the first part's columns (`*` expanded)
          const n = Number(o.e.v);
          if (n < 1 || n > union.columns.length) fail('orderPosition', o.e.v);
          o.e = { k: 'id', name: union.columns[n - 1]!.name };
        }
        walk(o.e, lvl, ctx, true);
      }
      Object.assign(out, { sources: parts.flatMap((p) => p.sources), aggregate: parts.some((p) => p.grouped) });
      break;
    }
    case 'insert': {
      if (isReservedName(body.target)) fail('unknownTarget', body.target); // a system table is read only: second line behind the parser
      // a saved query as the target (DAO, 2026-12-09): its columns are the fields of ONE table behind it; over a join only a table that needs no partner takes records
      // (the "one" side, or the many side of an outer join that keeps it whole); DISTINCT, totals, UNION, crosstab and computed columns are refused
      let design = catalog.table(body.target);
      let viaQuery: BoundSource | undefined;
      /** The table behind the query's columns `names`, and the fields they are (`insertFields`). */
      const mapQuery = (names: string[]): void => {
        const wt = names.map((n) => (viaQuery!.inner!.columns.some((c) => sameName(c.name, n)) ? writeTarget(viaQuery!, n) : null) ?? fail('unknownTarget', n));
        for (const x of wt) if (isReservedName(x.src.design!.name)) fail('unknownTarget', x.src.design!.name);   // a saved query over a system table: refused as a direct target is
        const leaf = wt[0]?.src;
        if (!leaf) fail('updateTarget', body.target);
        const recs = recordsOf(viaQuery!);
        const planOf = (q: BoundSource): WriteTable[] | undefined => {
          const ib = q.inner!;
          if (ib.writeLevel === ib) return ib.writePlan;
          const sel = ib.query.body.k === 'select' ? ib.selects.get(ib.query.body) : undefined;
          return sel && sel.sources.length === 1 && sel.sources[0]!.kind === 'query' ? planOf(sel.sources[0]!) : undefined;
        };
        const plan = planOf(viaQuery!);
        const w = plan?.find((x) => x.alias === leaf!.alias);
        if (recs!.length > 1 && !w) fail('updateTarget', body.target);
        // a table whose join needs its parent's record takes records that name it (DAO, 2026-12-09: INSERT INTO B INNER JOIN A (aid, v) with aid an existing parent; none found: refused); fields of several such tables, none
        const needs = (plan ?? []).filter((y) => y.parent && y.parent.required !== false && wt.some((x) => x.src.alias === y.parent!.via));
        if (needs.length) {
          const fields = wt.map((x) => x.field);
          if (wt.some((x) => x.src !== leaf) || needs.some((y) => y.parent!.via !== leaf!.alias || y.parent!.pairs.some((p) => !fields.some((n) => sameName(n, p.child))))) fail('updateTarget', body.target);
          const kids = (plan ?? []).filter((y) => y.parent && y.parent.via === leaf!.alias && y.parent.required !== false);
          if (kids.some((y) => recs!.find((r) => r.alias === y.alias)?.source !== leaf!.source)) fail('updateTarget', body.target);
          out.insertParents = kids.map((y) => ({ table: y.table, pairs: y.parent!.pairs }));
        }
        if (wt.some((x) => x.src.source !== leaf!.source)) fail('updateTarget', body.target);   // the records of one source
        if (wt.some((x) => x.src !== leaf)) {
          // fields of several tables of an outer join that keeps the child whole: each table gets its record, a parent first, the child linked to it (DAO: INSERT INTO A RIGHT JOIN B (id, bid))
          if (!plan || plan.some((x) => x.parent && x.parent.required !== false) || wt.some((x) => !plan.some((y) => y.alias === x.src.alias))) fail('updateTarget', body.target);
          const order = [...plan!].reverse().filter((x) => wt.some((y) => y.src.alias === x.alias));
          out.insertParts = order.map((x, i) => {
            const cols = wt.flatMap((y, k) => (y.src.alias === x.alias ? [k] : []));
            const src = wt[cols[0]!]!.src;
            const links = plan!.filter((y) => y.parent?.via === x.alias).flatMap((y) => { const at = order.findIndex((z) => z.alias === y.alias); return at >= 0 && at < i ? [{ parent: at, pairs: y.parent!.pairs }] : []; });
            return { table: src.design!.name, cols, fields: cols.map((k) => wt[k]!.field), ...(links.length && { links }) };
          });
          if (out.insertParts.some((x) => x.fields.some((c, k, all) => all.slice(0, k).some((o) => sameName(o, c))))) fail('duplicateOutput', body.target);
        }
        out.insertFields = wt.map((x) => x.field);
        out.targetSource = leaf.source;
        design = leaf.design!;
        out.keyTable = leaf.name;
      };
      if (!design && catalog.query(body.target) !== null) {
        viaQuery = bindSource({ k: 'source', name: body.target }, ctx);
        const ib = viaQuery.inner!.query.body;
        if (ib.k !== 'select' || ib.distinct || viaQuery.inner!.selects.get(ib)?.grouped) fail('notUpdatableQuery', body.target);
        if (!recordsOf(viaQuery) || listRefused(viaQuery)) fail('updateTarget', body.target);
        if (body.columns.length) mapQuery(body.columns);
        else if ('values' in body.source) mapQuery(viaQuery.inner!.columns.filter((c) => !c.hidden).map((c) => c.name));
      }
      if (!design && !viaQuery) fail('unknownTarget', body.target);
      if (!viaQuery) out.targetSource = sourceOf(catalog, body.target);
      const check = (list: string[]): void => list.forEach((c, i) => {
        if (!design!.fields.some((x) => sameName(x.name, c))) fail('unknownTarget', c);
        if (list.slice(0, i).some((x) => sameName(x, c))) fail('duplicateOutput', c);
      });
      if (!viaQuery) check(body.columns); else if (out.insertFields && !out.insertParts) check(out.insertFields);
      let count: number | null; // null: mapped by name
      if ('values' in body.source) {
        const lvl: Level = { sources: [], outputs: [] };
        for (const v of body.source.values) { walk(v, lvl, ctx, false); noAggregate(v); }
        count = body.source.values.length;
      } else {
        const source = body.source, s = bindSelect(source, undefined, ctx);
        // the engine: `SELECT *` into an INSERT whose source holds such a field is refused as such, a field named by it as any other column that does not fit
        s.columns.forEach((c) => { if (c.multi) fail(source.items.some((i) => 'all' in i) ? 'multiStar' : 'multiInto', c.multi.field.field); });
        Object.assign(out, { sources: s.sources, aggregate: s.grouped });
        count = s.columns.length;
        // without a field list, each output column goes to the target field of its name, as in Access
        if (!body.columns.length) {
          if (viaQuery) { mapQuery(s.columns.map((c) => c.name)); if (!out.insertParts) check(out.insertFields!); }
          else for (const c of s.columns) if (!design!.fields.some((x) => sameName(x.name, c.name))) fail('unknownTarget', c.name);
          count = null;
        }
      }
      const width = body.columns.length || (viaQuery ? out.insertFields!.length : design!.fields.length);
      if (count !== null && count !== width) fail('insertArity');
      out.keyTable = sameName(design!.name, body.target) ? design!.name : viaQuery ? out.keyTable : body.target;
      out.keySql = design!.name;
      break;
    }
    case 'update': {
      ctx.action = true;
      const unsupported = (f: FromItem): boolean => f.k === 'join' && (unsupported(f.l) || unsupported(f.r) || (f.l.k === 'join' && (f.l.kind === 'left' ? f.kind !== 'left' : f.l.kind === 'inner' && f.kind === 'right')));
      if (unsupported(body.from)) fail('joinExpression', '');
      const lvl = bindFrom([body.from], undefined, ctx);
      for (const x of lvl.sources) {
        const ib = x.inner?.query.body;
        if (x.kind !== 'table' && ib && (ib.k !== 'select' || ib.distinct || x.inner!.selects.get(ib)?.grouped)) fail('notUpdatableQuery', x.alias);
      }
      let target: BoundSource | undefined;
      for (const { target: t, value } of body.set) {
        const r = t.k === 'id' ? resolve(t, lvl, false) : undefined;
        if (r?.kind === 'column' && r.multi) fail('multiAction', multiAction(r.multi.field));
        const s = r?.kind === 'column' ? lvl.sources.find((x) => x.alias === r.alias) : undefined;
        // a column of a saved query is the field of the table behind it (DAO, 2026-12-09); a computed column, or a query that is no plain SELECT of tables of this base, is not
        const w = s && s.kind !== 'table' && recordsOf(s) ? writeTarget(s, r?.kind === 'column' ? r.field : '') : null;
        if (!s || (s.kind !== 'table' && !w)) fail('updateTarget', show(t));   // several tables may be set (UPDATE A, B SET A.x…, B.y…): action.ts writes each in turn
        target ??= w ? w.src : s;
        const written = w ? w.src : s!;
        if (isReservedName(written.design!.name)) fail('unknownTarget', written.design!.name);   // every table set, not only the first, as a direct target is
        ctx.refs.set(t, r!);
        walk(value, lvl, ctx, false);
        noAggregate(value);
        // a SET that reads a column of a saved query that holds a subquery is refused (DAO, 2026-12-09); a subquery written in SET is left as it is for tables and queries
        const reads = (e: unknown): boolean => !!e && typeof e === 'object' && (((e as { k?: string }).k === 'id' && (() => { const q = ctx.refs.get(e as Expr); const qs = q?.kind === 'column' ? lvl.sources.find((x) => x.alias === q.alias) : undefined; return !!qs && qs.kind !== 'table' && columnHasSubquery(qs, (q as { field: string }).field); })()) || Object.values(e).some(reads));
        if (reads(value)) fail('updateTarget', show(t));
      }
      ctx.action = false;
      if (body.where) { walk(body.where, lvl, ctx, false); noAggregate(body.where); actionWhere(body.where, ctx); }
      if (isReservedName(target!.design!.name)) fail('unknownTarget', target!.design!.name);
      Object.assign(out, { sources: lvl.sources, keyTable: target!.name, keySql: target!.design!.name, keyAlias: lvl.sources.find((x) => x === target || (x.kind !== 'table' && recordsOf(x)?.includes(target!)))!.alias, targetSource: target!.source });
      break;
    }
    case 'delete': {
      ctx.action = true;
      const lvl = bindFrom([body.from], undefined, ctx);
      const s = body.target !== undefined ? findSource(lvl, body.target) ?? fail('unknownTarget', body.target)
        : lvl.sources.length === 1 ? lvl.sources[0] : fail('deleteTable');
      // a saved query over ONE table deletes that table's records (DAO, 2026-12-09); over a join, a DISTINCT or a totals query, the engine refuses
      let leaf = s;
      if (s.kind !== 'table') {
        const ib = s.inner?.query.body, recs = recordsOf(s);
        if (ib && (ib.k !== 'select' || ib.distinct || s.inner!.selects.get(ib)?.grouped)) fail('notUpdatableQuery', s.alias);
        if (!recs || listRefused(s)) fail('updateTarget', s.alias);
        if (recs!.length !== 1) fail('deleteTable');
        leaf = recs![0]!;
      }
      ctx.action = false;
      if (body.where) { walk(body.where, lvl, ctx, false); noAggregate(body.where); actionWhere(body.where, ctx); }
      if (isReservedName(leaf.design!.name)) fail('unknownTarget', leaf.design!.name);
      Object.assign(out, { sources: lvl.sources, keyTable: leaf.name, keySql: leaf.design!.name, keyAlias: s.alias, targetSource: leaf.source });
      break;
    }
  }
  out.params = ctx.params.map((p) => (p.type === null ? { name: p.name, type: null } : p));
  out.source = ctx.source ?? out.targetSource ?? LOCAL_SOURCE; // a Values append reads nothing: it runs where it writes; a tree without a table is local
  for (const s of ctx.selects.values()) {
    for (const c of s.columns) Object.assign(c, { type: exprType(c.expr, out), props: columnProps(c.expr, out) });
  }
  if (union) out.columns = union.columns.map(({ origin: _, ...c }) => c); // names and types of the first part
  return out;
}

/** Binds a parsed query against the catalog. Throws QueryBindError, Error('bc:notSelectQuery') for an action query used
 *  as a source, or the ExprSyntaxError of a saved query that does not parse. `name`: the saved query `q` is (opened or
 *  being saved), first in the chain, so a cycle through it reads `QA → QB → QA`. */
export function bindQuery(q: Query, catalog: QueryCatalog, name?: string, headings?: Heading[] /* a crosstab's: expandCrosstab */): BoundQuery {
  return bindIn(q, catalog, name === undefined ? [] : [name], [], headings);
}

export function toSourceInfo(b: BoundQuery): SourceInfo {
  return {
    // a multivalued column says where its values are and where, in a row, the parent's key is (hidden columns follow the shown ones)
    fields: b.columns.filter((c) => !c.hidden).map(({ name, type, props, origin, multi }) =>
      ({ name, type, props, ...(origin && { origin }), ...(multi && { multi: { values: multi.field.values, keyAt: multi.keys } }) })),
    updatable: b.updatable, ...(b.updatable && { keyTable: b.keyTable }), parameters: b.params,
    ...(b.crosstab && { crosstab: { headings: b.crosstab.headings } }),
    ...(b.updatable && b.writePlan && { tables: b.writePlan.map((w) => ({ table: w.table, role: w.role, readOnly: w.readOnly, lookupBy: lookupBy(b, w) })) }),
  };
}

/** Output columns whose change looks `w` up: those showing a child field of a join on the way from the key table to `w` (R4). */
function lookupBy(b: BoundQuery, w: WriteTable): string[] {
  const plan = b.writePlan!, links: { table: string; field: string }[] = [];
  for (let x: WriteTable | undefined = w; x?.parent; ) {
    const via = plan.find((y) => y.alias === x!.parent!.via)!;
    links.push(...x.parent.pairs.map((p) => ({ table: via.table, field: p.child })));
    x = via;
  }
  return b.columns.filter((c) => c.origin && links.some((l) => sameName(l.table, c.origin!.table) && sameName(l.field, c.origin!.field))).map((c) => c.name);
}

// ---- Types ----

/** Type of an expression of the bound query (Access's rules; Sum/Avg as the shared accumulator returns them, C12). */
export function exprType(e: Expr, b: BoundQuery): FieldType {
  switch (e.k) {
    case 'id': case 'member': {
      const r = b.refs.get(e);
      if (r?.kind === 'column') return r.type;
      if (r?.kind === 'param') return b.params.find((p) => sameName(p.name, r.name))?.type ?? 'shortText';
      const target = outputTargets.get(e);
      return target ? exprType(target, b) : 'shortText';
    }
    case 'num': case 'star': return 'number';
    case 'date': return 'dateTime';
    case 'bool': case 'like': case 'between': case 'in': case 'inSub': case 'isnull': return 'yesNo';
    case 'sub': {
      const first = b.selects.get(e.q)?.columns[0];
      return e.mode === 'exists' ? 'yesNo' : first ? exprType(first.expr, b) : 'shortText';
    }
    case 'un': {
      const t = exprType(e.e, b);
      return e.op === 'Not' ? 'yesNo' : t === 'currency' || t === 'dateTime' ? t : 'number';
    }
    case 'bin': {
      if (!['&', '+', '-', '*', '/', '\\', 'Mod', '^'].includes(e.op)) return 'yesNo';
      const [l, r] = [exprType(e.l, b), exprType(e.r, b)];
      // as the evaluator (`binary`): + of two texts concatenates; a date + anything, or one date in a -, is a date
      if (e.op === '&' || (e.op === '+' && TEXT.has(l) && TEXT.has(r))) return textOf([l, r]);
      // a Decimal literal beside a date makes a number (the evaluator's `binary`: D + 0.5)
      const dec = (x: Expr): boolean => decimalLiteral(x) || (x.k === 'id' && (() => { const f = b.refs.get(x); return f?.kind === 'column' && f.type === 'number' && f.props.numberSize === 'decimal'; })());
      const dates = Number(l === 'dateTime' && !dec(e.r)) + Number(r === 'dateTime' && !dec(e.l));
      if ((e.op === '+' && dates) || (e.op === '-' && dates === 1)) return 'dateTime';
      if (e.op === '+' || e.op === '-') return l === 'currency' && r === 'currency' ? 'currency' : 'number';
      const num = (x: FieldType): boolean => x === 'number' || x === 'autoNumber';
      if (e.op === '*' || e.op === '/') return (l === 'currency' && num(r)) || (num(l) && r === 'currency') ? 'currency' : 'number';
      return 'number';
    }
    case 'call': {
      if (e.name === 'Sum' || e.name === 'Avg') return sumAvg(e, b).type;
      const ret = RET.get(e.name)!;
      if ((e.name === 'Int' || e.name === 'Fix') && e.args[0] && exprType(e.args[0], b) === 'dateTime') return 'dateTime'; // the whole day of a date is a date
      const t = ret === 'arg0' || ret === 'arg1' ? branchesType(e, b) : ret;
      return t === 'autoNumber' ? 'number' : t; // a computed value is never numbered automatically
    }
    default: return 'shortText'; // str, null
  }
}

const TEXT: ReadonlySet<FieldType> = new Set(['shortText', 'longText', 'hyperlink']);
/** Text made from these types: Long Text when one may be unbounded (Long Text, Hyperlink: no 255 limit in schema or coerce),
 *  so a Make-Table column holds notes over 255 characters. */
const textOf = (ts: FieldType[]): FieldType => (ts.some((t) => t === 'longText' || t === 'hyperlink') ? 'longText' : 'shortText');
const NUMERIC: ReadonlySet<FieldType> = new Set(['number', 'currency', 'autoNumber']);
type Call = Extract<Expr, { k: 'call' }>;
const intLiteral = (x: Expr): x is Extract<Expr, { k: 'num' }> => x.k === 'num' && /^-?\d+$/.test(x.v);
/** A literal Access reads as a Decimal: with a point, or a whole number beyond Long. */
const decimalLiteral = (x: Expr): boolean => (x.k === 'un' && x.op === '-' ? decimalLiteral(x.e) : x.k === 'num' && (/^-?\d+$/.test(x.v) ? Math.abs(Number(x.v)) > 2147483647 : /^-?(\d+\.\d*|\.\d+)$/.test(x.v)));

/** The values a function returning its argument may give (IIf: either branch; Nz: the value or its replacement; Min…: the
 *  argument), Null literals left out; an integer literal takes the others' type (`Nz([Prix], 0)` stays Currency). */
function branches(e: Call): { typed: Expr[]; literals: Extract<Expr, { k: 'num' }>[] } {
  const xs = (e.name === 'Switch' ? e.args.filter((_, i) => i % 2 === 1) : RET.get(e.name) === 'arg1' ? e.args.slice(1) : e.args).filter((x) => x.k !== 'null');
  const typed = xs.filter((x) => !intLiteral(x));
  return typed.length ? { typed, literals: xs.filter(intLiteral) } : { typed: xs, literals: [] };
}

/** IIf, Switch and Choose (not Nz, whose value Access leaves a Variant) with branches of several types, none a text (measured with DAO): a date
 *  when one is a date, else a number (a Yes/No is -1 or 0). Undefined: one type only, or a text. */
export function mergedType(e: Call, b: BoundQuery): 'dateTime' | 'number' | undefined {
  if (RET.get(e.name) !== 'arg1') return undefined;
  const { typed, literals } = branches(e);
  const ts = new Set([...typed, ...literals].map((x) => exprType(x, b)));
  if (![...ts].every((t) => NUMERIC.has(t) || t === 'dateTime' || t === 'yesNo')) return undefined;
  const inner = typed.some((x) => x.k === 'call' && mergedType(x, b) !== undefined);   // a branch that is itself such a mixture
  if (ts.has('dateTime')) return ts.size > 1 || inner ? 'dateTime' : undefined;
  return ts.has('yesNo') && ts.size > 1 || inner ? 'number' : undefined;
}

/** One type when every branch has it; numbers of different types are a Double; anything else mixed is a Variant (text,
 *  Long Text when a branch is: `Nz([Notes], "")` keeps its notes). */
function branchesType(e: Call, b: BoundQuery): FieldType {
  const merged = mergedType(e, b);
  if (merged) return merged;
  const ts = [...new Set(branches(e).typed.map((x) => exprType(x, b)))];
  return ts.length === 1 ? ts[0]! : ts.length && ts.every((t) => NUMERIC.has(t)) ? 'number' : textOf(ts);
}

/** Number size of IIf/Nz/Min…: only when every branch has the same one and each integer literal fits it, so a parameter
 *  compared with `IIf(c, [Octet], [Réel])` is no Byte that would round 2.75 to 3. */
function branchesNumInfo(e: Call, b: BoundQuery): NumInfo | undefined {
  const { typed, literals } = branches(e);
  const infos = typed.map((x) => numInfo(x, b));
  const n = infos[0];
  const same = (i: NumInfo | undefined): boolean => i?.numberSize === n?.numberSize
    && (n?.numberSize !== 'decimal' || (i?.precision === n?.precision && i?.scale === n?.scale));
  const fits = (x: Extract<Expr, { k: 'num' }>): boolean => {
    const range = n?.numberSize && RANGES[n.numberSize];
    if (range) return Number(x.v) >= range[0] && Number(x.v) <= range[1];
    return n?.numberSize !== 'decimal' || x.v.replace(/^-?0*/, '').length <= (n.precision ?? 18) - (n.scale ?? 0);
  };
  return n && infos.every(same) && literals.every(fits) ? n : undefined;
}
type NumInfo = Pick<FieldProps, 'numberSize' | 'precision' | 'scale'>;
const sizeOf = (type: FieldType | null, props?: FieldProps): NumInfo | undefined => (type === 'autoNumber' ? { numberSize: 'longInteger' }
  : type === 'number' ? { numberSize: props?.numberSize, precision: props?.precision, scale: props?.scale } : undefined);

/**
 * Type the accumulator of an aggregate uses for its argument `arg` (`createAccumulator`): the foundation's aggregateArgType
 * (C5), with each identifier resolved through the binding (`b.refs`, output aliases followed), so `[Clients].[N°]` and
 * `[Commandes].[N°]` stay distinct; a parameter is undefined. The bc_agg_* UDFs (Task 4) and the Sum/Avg column types
 * (C12) both use it, so a column's declared type is the one its total is computed in.
 */
export function boundArgType(arg: Expr, b: BoundQuery): { type: FieldType | null; props?: FieldProps } {
  const fields: ({ type: FieldType; props: FieldProps } | undefined)[] = [];
  /** `arg` with each identifier renamed to its index in `fields` (only the nodes aggregateArgType looks into). */
  const keyed = (x: Expr): Expr => {
    switch (x.k) {
      case 'id': {
        const target = outputTargets.get(x);
        if (target) return keyed(target);
        const r = b.refs.get(x);
        fields.push(r?.kind === 'column' ? { type: r.type, props: r.props } : undefined);
        return { k: 'id', name: String(fields.length - 1) };
      }
      case 'un': return { ...x, e: keyed(x.e) };
      case 'bin': return { ...x, l: keyed(x.l), r: keyed(x.r) };
      case 'call': return { ...x, args: x.args.map(keyed) };
      default: return x;
    }
  };
  return aggregateArgType(keyed(arg), (key) => fields[Number(key)]);
}

/** Sum/Avg result (C12), as the accumulator returns it for its argument type: Currency stays Currency, Decimal stays Decimal
 *  (precision 28; a Sum at the argument's scale, an Avg wider: the accumulator divides at the scale + 19, and an average has
 *  no more integer digits than its argument); anything else is a Double, integers included: their exact total is unbounded
 *  (a Sum of Bytes passes 255, of Long Integers 2^31) and may grow decimals, so no integer size holds it. */
function sumAvg(e: Call, b: BoundQuery): { type: FieldType; num?: NumInfo } {
  const a = boundArgType(e.args[0]!, b);
  if (a.type === 'currency') return { type: 'currency' };
  if (sizeOf(a.type, a.props)?.numberSize !== 'decimal') return { type: 'number', num: { numberSize: 'double' } };
  const scale = a.props?.scale ?? 0;
  // ponytail: an expression's Decimal (aggregateArgType) declares precision 28, so all its digits may be integer ones and
  // its Avg keeps the argument's scale; widen it too once aggregateArgType reports an expression's integer digits.
  const avgScale = Math.min(scale + 19, 28 - ((a.props?.precision ?? 18) - scale));
  return { type: 'number', num: { numberSize: 'decimal', precision: 28, scale: e.name === 'Avg' ? avgScale : scale } };
}

/** Number size of a `number` expression when known (field, parameter, Sum/Avg, a function returning its argument). */
function numInfo(e: Expr, b: BoundQuery): NumInfo | undefined {
  if (e.k === 'id' || e.k === 'member') {
    const target = outputTargets.get(e);
    if (target) return numInfo(target, b);
    const r = b.refs.get(e);
    if (r?.kind === 'column') return sizeOf(r.type, r.props);
    const p = r?.kind === 'param' ? b.params.find((x) => sameName(x.name, r.name)) : undefined;
    return p && sizeOf(p.type, p.props);
  }
  if (e.k !== 'call') return undefined;
  if (e.name === 'Sum' || e.name === 'Avg') return sumAvg(e, b).num;
  const ret = RET.get(e.name);
  return ret === 'arg0' || ret === 'arg1' ? branchesNumInfo(e, b) : undefined;
}

/** Props of an output column: those of the field it shows (caption, format, lookup…), else the defaults of its type. */
export function columnProps(e: Expr, b: BoundQuery): FieldProps {
  const target = e.k === 'id' ? outputTargets.get(e) : undefined;
  if (target) return columnProps(target, b);
  const r = e.k === 'id' ? b.refs.get(e) : undefined;
  if (r?.kind === 'column') return r.props;
  const type = exprType(e, b);
  // a computed number of unknown size is a Double: a Long Integer would round 2.5 (Make-Table, parameter inference)
  const num = type === 'number' ? numInfo(e, b) ?? { numberSize: 'double' } : undefined;
  return { ...defaultProps(type), ...(num && Object.fromEntries(Object.entries(num).filter(([, v]) => v !== undefined))) };
}
