// Compilation of a bound query into parameterised SQLite (A3). The user's SQL never reaches SQLite: each expression node
// becomes the bc_* calls of compileValue (the evaluator's semantics), each literal and parameter a bound `?`.
//
// Shape of a compiled SELECT: sources `"Table" AS "a<i>"` or `(<compiled query>) AS "a<i>"`; columns `AS "c<i>"`, in stored
// form (a field raw, a computed value through bc_out), after `"bcx_rowid"` when the query is updatable. A saved query or a
// derived table is read back through `bc_val(<type>, "a<i>"."c<k>")`, like a table field.
import type { Expr } from '../../shared/expr/ast';
import { hasAggregate } from '../../shared/expr/parser';
import { compileSql, compileValue, outSql, type SqlCompileCtx, type SqlFragment, type SqlParam, type SqlRef } from '../../shared/expr/sql';
import type { SqlValue } from '../../shared/coerce';
import { quoteIdent, rowidName, sameName, type FieldType, type NumberSize, type TableDesign } from '../../shared/field-types';
import type { FromItem, SelectQuery } from '../../shared/query/ast';
import type { MultiField } from '../../shared/query/bind';
import { actionSelect } from '../../shared/query/action-select';
import { boundArgType, exprType, isMixed, LOCAL_SOURCE, mergedType, recordsOf, writeTarget, type BoundQuery, type BoundSelect, type BoundSource, type ResolvedRef } from '../../shared/query/bind';
import { AGGREGATES, FUNCTIONS } from '../../shared/expr/catalog';
import { exactScale } from '../../shared/expr/aggregate';
import { textKeyTable } from './text-keys';
import { schemaOf } from './attach';
import { headRanges, PREFIX_CHARS, rangeHead } from '../../shared/text-prefix-ranges';

export interface CompiledSelect { sql: string; params: SqlParam[]; hasRowid: boolean /* 1st column = rowid of keyAlias */ }
export interface CompileOptions { locale: string; tick?: boolean /* the statement of a record write: its WHERE starts with bc_tick(...), which ends it when the write's time is spent (deadline.ts) */; fastPath?: boolean /* Task 12, default true */; fusedAggregate?: boolean /* false: the aggregate of a fused tree as bc_agg_ of bc_fx (a test reference), default true */; answerIgnoresOrder?: boolean /* only the count of the rows asks it: the outer statement reads a covering index (no guard, see uncoveredColumn), default false */;
  /** `probe(select, limit)`: how many rows (at most `limit`) the one-table SELECT `select` returns, undefined if unknown (see `cond`). Only the speed of a query depends on it, never its rows or their order. */
  probe?: (select: SqlFragment, limit: number) => number | undefined }
/** Deliberate ceiling of the probe (cond): a one-table query (sorted or not) whose native criterion matches at most `rows` rows is read through its index. SQLite builds the whole
 *  list of rowids before the first row: measured at 1,000,000 rows (first page, count) 0.6 ms and 0.5 ms at 400 rows, 2.3 ms and 14 ms at 5,000, 4 ms and 45 ms at 10,000, 7 ms and 67-111 ms
 *  at 20,000 (and 61 / 102 ms at 101,664, 1.6 s / 2 s at 516,112); the plus form's first page costs 25 ms at 400 rows and 0.6 ms at 5,000, its count 100 ms, 44 ms. Above 5,000 the
 *  keyed form's first page costs more than a few ms and the plus form's first page is already fast. The probe itself costs about 0.5 ms when it answers « more than ». An object, so that a test can lower it. */
export const PROBE = { rows: 5000 };

type F = SqlFragment;
const INT_SIZES = new Set(['byte', 'integer', 'longInteger']);
const COMPARISONS = new Set(['=', '<>', '<', '<=', '>', '>=']);
/** The aggregates emitted as SQLite's own over a native integer column (nativeAgg): see the proof at `native` in ctx. */
const NATIVE_AGGREGATES = new Set(['Count', 'Min', 'Max']);
/** What a native column holds: integers or Null (AutoNumber too), the same within a Number's CHECK range ('bounded'), or the REAL, text or BLOB a Currency or Double column can hold. */
type ColumnKind = 'int' | 'bounded' | 'currency' | 'double';
/** The largest finite double: in SQLite's order a value above it is +Infinity, a text or a BLOB (every text and BLOB sorts after every number), and one below its negative is -Infinity. */
const MAX_REAL = '1.7976931348623157e308';
/** The most byte ranges of a text pre-filter (textPrefilter): an OR of ranges is a MULTI-INDEX OR, one probe of the index each, and SQLite's expression depth is 1,000. A longer one looks at fewer characters. */
const MAX_TEXT_RANGES = 100;
type NativeInt = { ref: SqlRef; exact: boolean };
/** Functions that return a text (or Null), whatever their arguments. */
const TEXT_FUNCTIONS = new Set(FUNCTIONS.filter((x) => x.ret === 'shortText' || x.ret === 'longText').map((x) => x.name));
/** Concatenation in text order: a string is SQL, a fragment brings its parameters. */
const MIXED: ReadonlySet<string> = new Set(['IIf', 'Choose', 'Switch', 'Nz']); // functions that give one of their arguments: a text column may hold a date or a number
function cat(...xs: (string | F)[]): F {
  const params: SqlParam[] = [];
  let sql = '';
  for (const x of xs) {
    if (typeof x === 'string') sql += x;
    else { sql += x.sql; for (const p of x.params) params.push(p); }
  }
  return { sql, params };
}
const list = (xs: F[]): F => cat(...xs.flatMap((x, i) => (i ? [', ', x] : [x])));

const dirOf = (dir: 'asc' | 'desc'): string => (dir === 'desc' ? 'DESC' : 'ASC');
const nulls = (dir: 'asc' | 'desc'): string => (dir === 'desc' ? 'NULLS LAST' : 'NULLS FIRST');
/** ORDER BY keys of an encoded value `x`, as the table sort: text folded, a date by its serial, Null first ascending;
 *  ties broken by the grouping key (bc_gkey), so values tie exactly when compareText finds them equal: "zoe" before "Zoé",
 *  and TOP keeps "Lyon" and "LYON" together, as Access. */
const sortKeys = (x: F, dir: 'asc' | 'desc'): F => cat('bc_skey(', x, `) ${dirOf(dir)} ${nulls(dir)}, bc_gkey(`, x, `) ${dirOf(dir)}`);

/** ORDER BY keys of a stored column of type `type` (a query page sorted by one of its columns). The type name, from the
 *  closed FieldType set, is the only text written in the SQL. */
export function orderKeys(columnSql: string, type: FieldType, dir: 'asc' | 'desc'): string {
  if (!/^[A-Za-z]+$/.test(type)) throw new Error(`bad field type: ${type}`);
  return sortKeys({ sql: `bc_val('${type}', ${columnSql})`, params: [] }, dir).sql;
}

/** A SELECT being compiled, with the SQL alias of each of its sources. */
interface Level { b: BoundQuery; sel: BoundSelect; alias: Map<BoundSource, string>; /** the join to a table of values of each `Field.Value` this SELECT joins, by `valuesKey` */ vals: Map<string, string>;
  /** the joins a WHERE or ON of an aggregate query makes, one per comparison (the engine's rows semantics, see `valuesWhere`) */ extra: { src: string; field: MultiField; alias: string }[]; /** a join condition that can give a pair of records twice (a value against a value, a comparison other than =) */ dupes?: boolean }
/** A `Field.Value` of a source, by the source's SQL alias (unique in the statement). */
const valuesKey = (sourceAlias: string, field: MultiField): string => `${sourceAlias}|${field.field}`;
/** A comparison of a `Field.Value` that no select list names: `has this record such a value` (see `existsOf`). */
interface ValuesTest { pred: Expr; /** NOT EXISTS: `<>`, Not In, Not Like, Not Between (the engine's: no value is equal) */ negate: boolean; /** Is Null: no value at all; Is Not Null: some */ any?: boolean;
}
const existsOf = new WeakMap<SelectQuery, ValuesTest>();
/** An aggregate of a `Field.Value` run on the values of one record (`Count(F.Value)` is the sum of the records' counts): the aggregate, its argument. */
interface ValuesAgg { call: string; arg: Expr }
const aggOfToken = new WeakMap<SelectQuery, ValuesAgg>();
/** The argument an outer aggregate over such a token is typed by. */
const tokenArg = new WeakMap<Expr, Expr>();
const ONE: Expr = { k: 'num', v: '1' };

/** An expression with `f` applied to each direct operand. */
function mapOperands(e: Expr, f: (x: Expr) => Expr): Expr {
  switch (e.k) {
    case 'un': return { ...e, e: f(e.e) };
    case 'isnull': return { ...e, e: f(e.e) };
    case 'bin': return { ...e, l: f(e.l), r: f(e.r) };
    case 'like': return { ...e, e: f(e.e), pattern: f(e.pattern) };
    case 'between': return { ...e, e: f(e.e), lo: f(e.lo), hi: f(e.hi) };
    case 'in': return { ...e, e: f(e.e), list: e.list.map(f) };
    case 'call': return { ...e, args: e.args.map(f) };
    default: return e;
  }
}

/** The records a row of saved query (or derived table) `s` is made of: the tables of its SELECT, in order; null when it is not a plain SELECT of tables of this base (a totals, DISTINCT or UNION query is no updatable record: see updatableQuery). */
export { recordsOf };

/** The identifiers of an expression, subqueries left to their own SELECT. */
export function idsOf(e: Expr, out: Expr[] = []): Expr[] {
  switch (e.k) {
    case 'id': out.push(e); break;
    case 'un': case 'isnull': case 'inSub': idsOf(e.e, out); break;
    case 'bin': idsOf(e.l, out); idsOf(e.r, out); break;
    case 'like': idsOf(e.e, out); idsOf(e.pattern, out); break;
    case 'between': idsOf(e.e, out); idsOf(e.lo, out); idsOf(e.hi, out); break;
    case 'in': idsOf(e.e, out); e.list.forEach((x) => idsOf(x, out)); break;
    case 'call': e.args.forEach((x) => idsOf(x, out)); break;
    default: break;
  }
  return out;
}

/** `rowid`: `"bcx_rowid"` first (an updatable query, and its saved source). `encoded`: columns left bc-encoded (a scalar or
 *  In subquery, read by bc_one / bc_list; an action query's values), instead of the stored form. `key`: an action query's
 *  target alias, whose rowid comes first (this level only, never its sources). `locate`: compileLocator's aliases. */
interface Mode { rowid: boolean; encoded: boolean; key?: string; locate?: string[]; by?: string; rows?: string[]; pin?: string[] }

/**
 * SELECT or UNION of a bound query -> one parameterised SQLite statement. `values`: the converted parameter values, by
 * name (sameName). Throws Error('bc:notSelectQuery') for an action query, Error('bc:missingParameter') for a parameter
 * without a value, and compileValue's errors (ExprSyntaxError 'tooComplex'…).
 * - WHERE, HAVING, ON: bc_truth, onError 'null' (an error excludes the row), as the A2 filters; integer equalities of the
 *   top-level And natively unless `opts.fastPath` is false (Task 12, `cond`).
 * - GROUP BY, DISTINCT, UNION: grouped on bc_gkey (texts compareText finds equal share a key).
 * - TOP n [PERCENT]: ties kept, as Access, through rank() over the ORDER BY keys (equal for compareText).
 */
export function compileSelect(b: BoundQuery, values: Record<string, SqlValue>, opts: CompileOptions): CompiledSelect {
  const top = b.query.body;
  if (top.k !== 'select' && top.k !== 'union') throw new Error('bc:notSelectQuery');
  const hasRowid = top.k === 'select' && b.updatable && b.keyAlias !== undefined;
  return { ...compiler(b, values, opts).body(b, { rowid: hasRowid, encoded: false }), hasRowid };
}

/**
 * B4 R3: `SELECT "<alias>".rowid…` (one per table of `level.writePlan`, in plan order) `FROM <the level's FROM, ON as
 * compileSelect> WHERE "<key alias>".rowid = ?` — the rows of the query's own join for one key row, without its WHERE. The
 * fragment's params are the ON's (bc_truth's locale…); the caller appends the key rowid.
 */
export function compileLocator(level: BoundQuery, opts: CompileOptions, by = 0): SqlFragment {
  const q = level.query.body;
  if (q.k !== 'select' || !level.writePlan) throw new Error('bc:invalidArgument');
  return compiler(level, {}, opts).select(q, level, [], { rowid: false, encoded: true, locate: level.writePlan.map((w) => w.alias), by: level.writePlan[by]!.alias });
}

/** `r`, a column of `sel`, holds integers or Null (see nativeInt): an AutoNumber or an integer Number of a table BaseCraft
 *  created, or such a field passed through a saved query or derived table (origin). */
function storedInt(sel: BoundSelect, r: ResolvedRef & { kind: 'column' }, read?: Map<BoundSource, string>, kind: ColumnKind = 'int'): boolean {
  const s = sel.sources.find((x) => x.alias === r.alias);
  // a server's rows read into a temp table of this run (materialize.ts): whole numbers of a column of that size, as in a table BaseCraft made
  if (r.props.external === true && !(s !== undefined && read?.has(s))) return false;
  // a saved query's or derived table's column: only a table's field passed through (origin), raw in the source's output
  if (s?.kind !== 'table' && !s?.inner?.columns.find((c) => sameName(c.name, r.field))?.origin) return false;
  if (kind === 'currency') return r.type === 'currency';
  if (kind === 'double') return r.type === 'number' && r.props.numberSize === 'double';
  return (r.type === 'autoNumber' && kind !== 'bounded') || (r.type === 'number' && INT_SIZES.has(r.props.numberSize ?? 'longInteger'));
}

/** `r`, a column of `sel`, is a storedInt, or a column of a saved query or derived table that is a UNION every part of which gives one
 *  (a part's value goes through the UNION as stored: `SELECT * FROM (<part>)`, then at most a GROUP BY that keeps a row as it is). */
function unionInt(sel: BoundSelect, r: ResolvedRef & { kind: 'column' }, read?: Map<BoundSource, string>, kind: ColumnKind = 'int'): boolean {
  if (storedInt(sel, r, read, kind)) return true;
  const inner = sel.sources.find((x) => x.alias === r.alias)?.inner;
  const q = inner?.query.body;
  const k = inner?.columns.findIndex((c) => sameName(c.name, r.field)) ?? -1;
  return q?.k === 'union' && k >= 0 && q.parts.every((p) => {
    const ps = inner!.selects.get(p)!, pr = inner!.refs.get(ps.columns[k]?.expr);
    return pr?.kind === 'column' && pr.depth === 0 && !pr.multi && unionInt(ps, pr, read, kind);
  });
}

const WHOLE_VALUES: ReadonlySet<FieldType> = new Set(['number', 'currency', 'autoNumber', 'yesNo']);
/**
 * Whether no part of the answer of `q` depends on the order its rows are read (the rule of `plus`, see select): a subquery that is no TOP n (a set of
 * rows, or one value) or a totals query / GROUP BY / DISTINCT whose every output, key and aggregate is determined by the VALUES of the rows: numbers
 * (equal numbers have one value: a text, a date has several spellings, 'abc' / 'ABC', '2025-3-5'), Count, an exact Sum or Avg (whole numbers, Currency,
 * Decimal: a BigInt sum), Min and Max of numbers. Not: First, Last, a floating Sum, Avg, StDev, Var (the last digit follows the order), a sort (its ties),
 * TOP n, the rows of a plain SELECT (the top level shows them).
 */
function orderFree(q: SelectQuery, qb: BoundQuery, sel: BoundSelect, subquery: boolean): boolean {
  if (q.top || q.orderBy.length || sel.perRecord?.length) return false;
  if (!(sel.grouped || q.groupBy.length || q.distinct)) return subquery;
  const numeric = (e: Expr): boolean => WHOLE_VALUES.has(exprType(e, qb));
  const sensitive = (e: Expr): boolean => {
    switch (e.k) {
      case 'call': {
        if (!AGGREGATES.has(e.name)) return e.args.some(sensitive);
        const a = e.args[0];
        if (e.name === 'Count') return false;
        if (!a || a.k === 'star') return true;
        if (e.name === 'Sum' || e.name === 'Avg') { const t = boundArgType(a, qb); return exactScale(t.type, t.props) === null; }
        return !((e.name === 'Min' || e.name === 'Max') && numeric(a));
      }
      case 'un': case 'isnull': return sensitive(e.e);
      case 'bin': return sensitive(e.l) || sensitive(e.r);
      case 'like': return sensitive(e.e) || sensitive(e.pattern);
      case 'between': return sensitive(e.e) || sensitive(e.lo) || sensitive(e.hi);
      case 'in': return sensitive(e.e) || e.list.some(sensitive);
      case 'inSub': return sensitive(e.e);
      default: return false;
    }
  };
  return q.groupBy.every(numeric) && sel.columns.every((c) => !c.multi && numeric(c.expr) && !sensitive(c.expr)) && (q.having === undefined || !sensitive(q.having));
}

/** `field` has an index of its own (the Indexed property, a single primary key, a one-field index): its entries of one value are in rowid order. Without one SQLite may still build an automatic index for a column equality once the file has been through ANALYZE. */
export function hasOwnIndex(design: TableDesign, field: string): boolean {
  const fd = design.fields.find((x) => sameName(x.name, field));
  return (fd !== undefined && fd.props.indexed !== 'no') || design.fields.filter((x) => x.props.primaryKey).map((x) => x.name).join() === fd?.name || design.indexes?.some((y) => y.fields.length === 1 && sameName(y.fields[0].name, field)) === true;
}
/**
 * Whether `field` of a table, compared `=` a constant or Is Null, reads the rows of one value in rowid order (the table's order) whichever index SQLite takes: no multi-field index (a composite
 * primary key too) holds it; or it has its own single-field index and no multi-field index starts with it or covers `read`, the columns the query reads from the table. Else SQLite may take a
 * multi-field index, whose entries of one value come in the order of the next field, and skip-scan (g, b) for `b = ?` (g after g) once the file has been through ANALYZE: BaseCraft never runs
 * it, an adopted or linked file may. Measured (SQLite, 900 random tables, fresh and stale statistics): with its own index SQLite takes it every time, unless a multi-field index covers the query
 * (then the skip-scan or the covering scan wins in 4 of 10).
 */
/**
 * The field that IS the table's rowid, read from the design: an AutoNumber, or the ONLY primary-key field when it is stored as INTEGER (a Long Integer, Integer or Byte number, a Yes/No:
 * db/schema.ts columnDef), which SQLite makes an alias of the rowid (schema.ts rowidAlias reads the same from the file). The rowid is in every index, so that field never keeps an index
 * from holding all a statement reads. A key of another tool's table may not be an alias (declared INT, or DESC): taking it for one only adds a guard or a plus that was not needed;
 * missing one is the hole (a Long Integer key: rows, TOP n, First came in the order of the index of another field).
 */
export function rowidField(design: TableDesign): string | undefined {
  const auto = design.fields.find((fd) => fd.props.type === 'autoNumber');
  if (auto) return auto.name;
  const pk = design.fields.filter((fd) => fd.props.primaryKey);
  const p = pk.length === 1 ? pk[0]!.props : undefined;
  return p && (p.type === 'yesNo' || (p.type === 'number' && INT_SIZES.has(p.numberSize ?? 'longInteger'))) ? pk[0]!.name : undefined;
}
export function keepsRowidOrder(design: TableDesign, field: string, read: ReadonlySet<string>): boolean {
  const pk = design.fields.filter((fd) => fd.props.primaryKey).map((fd) => fd.name);
  const lists = [...(design.indexes ?? []).map((y) => y.fields.map((x) => x.name)), pk].filter((l) => l.length > 1);
  const holds = (l: string[], n: string): boolean => l.some((x) => sameName(x, n));
  const mine = lists.filter((l) => holds(l, field));
  if (mine.length === 0) return true;
  const rowid = rowidField(design);   // the rowid is in every index
  const needed = [...read].filter((n) => !(rowid !== undefined && sameName(rowid, n)));
  return hasOwnIndex(design, field) && !mine.some((l) => sameName(l[0], field)) && !lists.some((l) => needed.every((n) => holds(l, n)));
}

/**
 * What a statement that shows the table's order must read so that no index answers it alone (one place: the second half of `plus`'s rule in select). The plus on a criterion stops an index SEARCH,
 * not an index SCAN: when one index holds every column the statement reads from the table (the rowid is in every index), SQLite scans that narrower index, in ITS order, for the rows, TOP n, First / Last,
 * the tied rows of a sort, the text a DISTINCT or a GROUP BY shows. Measured (SQLite, T(id, b indexed), 0.9.2 did the same): `SELECT TOP 8 id ... WHERE b In (2, 6, 14)` answers the rows of b = 2 first.
 * undefined: no index covers `read`, nothing to do (the SQL stays as it was); a column name: a column no covering index holds, which the statement is made to read (`typeof(col) IS NOT NULL`, always
 * true, never folded away: SQLite then fetches the table row, so scans the table, in rowid order, and keeps every index free to search); null: every column is in a covering index, the table is read NOT INDEXED.
 */
export function uncoveredColumn(design: TableDesign, read: ReadonlySet<string>): string | null | undefined {
  const lists = [...(design.indexes ?? []).map((y) => y.fields.map((x) => x.name)), ...design.fields.filter((fd) => fd.props.indexed !== 'no').map((fd) => [fd.name]), design.fields.filter((fd) => fd.props.primaryKey).map((fd) => fd.name)].filter((l) => l.length > 0);
  const holds = (l: string[], n: string): boolean => l.some((x) => sameName(x, n));
  const key = rowidField(design);
  const rowid = (n: string): boolean => key !== undefined && sameName(key, n);
  const covering = lists.filter((l) => [...read].every((n) => rowid(n) || holds(l, n)));
  if (!covering.length) return undefined;
  return design.fields.find((fd) => !rowid(fd.name) && !covering.some((l) => holds(l, fd.name)))?.name ?? null;
}

/** The SELECT compiler of a bound query: `select` (one SELECT node of `b`) and `body` (a whole query). */
function compiler(b: BoundQuery, values: Record<string, SqlValue>, opts: CompileOptions) {
  /** A query over several sources runs on the front-end with the other sources attached: their tables are named by their schema. */
  const mixedRun = isMixed(b.source);
  const outside = (s: BoundSource): boolean => (mixedRun && s.kind === 'table' && s.source !== undefined && s.source !== LOCAL_SOURCE) || b.materialized?.has(s) === true;
  let next = 0; // source aliases, unique in the statement: a correlated subquery names the enclosing ones
  let keptIndex = 0; // the native conjuncts that kept their index under a plus (see `uncoveredColumn` in select)
  const active = new Map<string, string>(); // the `Field.Value`s of the comparison being compiled inside an EXISTS: their alias there

  /** Bound parameter: `bc_val(<type>, ?)`, or the value as is when untyped (a text or a number, as entered). */
  const param = (name: string): SqlRef => {
    const key = Object.keys(values).find((k) => sameName(k, name));
    if (key === undefined) throw new Error('bc:missingParameter');
    return { sql: '?', params: [values[key]], type: b.params.find((p) => sameName(p.name, name))?.type ?? null };
  };
  /** A member the binding made a parameter ([Forms]![F]![C]…, B2 R11): its value bound, never its text. */
  const paramOf = (qb: BoundQuery, node: Expr): SqlRef | null => { const r = qb.refs.get(node); return r?.kind === 'param' ? param(r.name) : null; };
  /** The instance of a table of values a comparison joined for the `Field.Value` identifier `node` (valuesWhere). */
  const idAlias = new WeakMap<Expr, string>();
  /** The name of a table source's rowid: `rowid`, else the one its fields leave (a server table's temp copy keeps the server's names: a Pervasive RowID). */
  const rid = (s: BoundSource): string => (s.design && rowidName(s.design.fields)) ?? 'rowid';
  /** The FROM item of a table source: a server table's temp copy, an attached source's schema, else the table. */
  const tableOf = (s: BoundSource): string => {
    const read = b.materialized?.get(s);   // a server table: its rows in a temp table of the front-end
    return read !== undefined ? `temp."${read}"` : (outside(s) ? `"${schemaOf(s.source!)}".` : '') + quoteIdent(s.design!.name);
  };
  /** The base columns (table, column) the value of `r`, a column of `sel`, is read from, through saved queries, derived tables and UNION parts (as unionInt walks them), or null if one is not a plain column. */
  const baseColumns = (sel: BoundSelect, r: ResolvedRef & { kind: 'column' }): string[][] | null => {
    const s = sel.sources.find((x) => x.alias === r.alias);
    if (s?.kind === 'table') return [[tableOf(s), quoteIdent(r.field)]];
    const inner = s?.inner, q = inner?.query.body, k = inner?.columns.findIndex((c) => sameName(c.name, r.field)) ?? -1;
    if (!inner || !q || k < 0 || (q.k !== 'select' && q.k !== 'union')) return null;
    const out: string[][] = [];
    for (const p of q.k === 'union' ? q.parts : [q]) {
      const ps = inner.selects.get(p), pr = ps && inner.refs.get(ps.columns[k]?.expr);
      const sub = pr?.kind === 'column' && pr.depth === 0 && !pr.multi ? baseColumns(ps!, pr) : null;
      if (!sub) return null;
      out.push(...sub);
    }
    return out;
  };
  const size = (r: Extract<ResolvedRef, { kind: 'column' }>): { size?: NumberSize } => (r.type === 'number' && r.props.numberSize ? { size: r.props.numberSize } : {});
  const column = (stack: Level[], r: Extract<ResolvedRef, { kind: 'column' }>, node?: Expr): SqlRef => {
    const l = stack[stack.length - 1 - r.depth];
    const s = l.sel.sources.find((x) => x.alias === r.alias)!;
    if (r.multi?.value) {   // a value of a multivalued field: its row of the table of values (the join, or the EXISTS being compiled)
      const key = valuesKey(l.alias.get(s)!, r.multi.field);
      return { sql: `"${(node && idAlias.get(node)) ?? active.get(key) ?? l.vals.get(key)!}".${quoteIdent(r.multi.field.values.value)}`, params: [], type: r.type, ...size(r) };
    }
    const name = s.kind === 'table' ? quoteIdent(r.field) : `"c${s.inner!.columns.findIndex((x) => x.name === r.field)}"`;
    return { sql: `"${l.alias.get(s)}".${name}`, params: [], type: r.type, ...size(r) };
  };
  /**
   * Task 12: an operand of a native integer equality, or null. `exact`: its value is a double SQLite and the bc_* path
   * (which reads an integer through Number) both hold exactly: a safe-integer literal or parameter, a bounded Number
   * column. An AutoNumber (a rowid, any 64-bit integer) is native but not exact: `AutoNumber = AutoNumber` stays bc_*, where
   * 2^53 and 2^53 + 1 are equal. A column counts only in a table BaseCraft created: its INTEGER affinity and CHECK range
   * (schema.ts) hold numbers within ±2^31 or NULL, never text (an external tool's REAL, 7.5, passes the CHECK: both paths
   * compare it numerically); an AutoNumber, integers. A saved query's or derived table's column counts when it is such a
   * field passed through (BoundColumn.origin: its stored value, raw, in the source's output; a UNION's columns have none).
   * ponytail: an external tool that turns on ignore_check_constraints, or rewrites the table without its CHECK, can store a
   * text there, which `=` compares case-sensitively and bc_* case-insensitively; isExternal(db) at compile time if it matters.
   */
  const nativeInt = (stack: Level[], e: Expr): NativeInt | null => {
    if (e.k === 'num') return Number.isSafeInteger(Number(e.v)) ? { ref: { sql: '?', params: [Number(e.v)], type: null }, exact: true } : null;
    if (e.k === 'un' && e.op === '-' && e.e.k === 'num') { const n = nativeInt(stack, e.e); return n && { ref: { ...n.ref, params: [-(n.ref.params[0] as number)] }, exact: true }; } // -5
    if (e.k !== 'id' && e.k !== 'member') return null; // a member is a parameter ([Forms]![F]![N°], B2 R11)
    const r = stack[stack.length - 1].b.refs.get(e);
    if (r?.kind === 'param') {
      const p = param(r.name); // bc_val('number', n) and an untyped n both read num(n)
      return (p.type === null || p.type === 'number') && Number.isSafeInteger(p.params[0]) ? { ref: p, exact: true } : null;
    }
    if (r?.kind !== 'column' || !storedInt(stack[stack.length - 1 - r.depth].sel, r, b.materialized)) return null;
    return { ref: column(stack, r, e), exact: r.type !== 'autoNumber' };
  };
  /**
   * The native SQL of a conjunct over native integers (nativeInt), or null. Values of such a column (a table BaseCraft made): a
   * 64-bit integer (AutoNumber), or an INTEGER or REAL within ±2^31, or NULL: its CHECK keeps out any text or BLOB, so
   * the bc_* path never raises an error on it, and SQLite compares an INTEGER with a REAL exactly, as the evaluator's doubles
   * do below 2^53. Every pair of operands compared below has an `exact` member: a double below 2^53 in magnitude, so the
   * bc_* path's rounding of an AutoNumber beyond 2^53 (monotone) never changes the order, nor makes a tie. Null: every form
   * below gives NULL (not False) where the evaluator gives Null, and a conjunct kept only when True makes that moot except under Not.
   * - comparison: `x op y` (Null if either is Null, as compare); `<>` is SQLite's.
   * - Between, bounds constants (a literal or parameter: never Null; a column bound would need min() and max(), which the
   *   authorizer refuses): the evaluator swaps reversed bounds, so they are sorted here; x Null gives Null. Not Between is
   *   `x < min OR x > max` (NULL, not True, when x is NULL, and an index can serve it).
   * - In: every item a constant (a literal or parameter, never Null: an item must be a nativeInt), at least one (`NULL IN ()` is
   *   False in SQLite, Null in the evaluator), at most the 900 the bc_* path takes (above: tooComplex). x Null gives NULL
   *   on both, a match True, no match False (a Null item, which would turn False into Null, stays bc_*).
   * - Is [Not] Null: a column only; the stored class is never a BLOB (the evaluator's typeMismatch).
   * The ORDER of the rows: without ORDER BY SQLite returns them in the order of the plan it chose, which an index changes (an
   * Or over different terms is answered term after term). `plus` (cond) puts a unary plus before each column operand compared
   * with a constant, which keeps the comparison native but stops SQLite from using an index for it, so the plan is the one the
   * bc_* form had: the table's order. Three things keep their index, each for its reason: a comparison of two columns (a join key: without it a join is a nested scan); a `=` constant in a
   * join (0.9.2 emitted it native: SCAN of the table it filters, SEARCH of the others; with the plus no table is filtered, the planner starts from the other one and looks this one up row by row:
   * 20 ms became 1 s on 200,000 rows); a `=` constant on a unique key (at most one row of its table: no order to protect; `unique`).
   * `+x` has no affinity, so `+x op ?` compares the
   * stored number with the number bound, as INTEGER affinity did (a REAL 7.5 stays 7.5, NULL stays NULL; In, Between, Is Null and
   * two columns likewise: no text can be in the column, no conversion happened before either).
   * Not native: a Date/Time column (no CHECK: any text or BLOB; and below 1899-12-30 the serial of a date with a time runs
   * backwards, so text order is not date order), Currency, Single, Double (REAL without CHECK: text possible), Decimal (TEXT).
   */
  const nativeConjunct = (stack: Level[], x: Expr, plus: number, depth = 0): F | null => {
    // Or, And (inside an Or: a top-level And is split by cond) whose every branch is native: `(l OR r)`, `(l AND r)`. A conjunct is
    // kept only when True; Or is True exactly when a branch is, And when all are, in SQLite's three-valued logic as in the
    // evaluator's; each native leaf is True for exactly the rows where the evaluator's is, and never raises, so the tree is True for
    // exactly the rows where the evaluator's Or / And is (an error in a branch, which the evaluator's Or treats specially, cannot
    // happen). A leaf's NULL against False is thus moot: nothing is ever negated, as no NOT wraps what this returns (cond only
    // joins it by AND) and `Not (a Or b)` is a unary Not, returned null below. One branch not native: the whole Or stays bc_*
    // (a mix would need the evaluator's rule for an error on one side). Depth: past the bc_* path's MAX_DEPTH (450) the bc_*
    // path throws tooComplex, and so does it here (null), where SQLite alone would fail only at 1000.
    if (x.k === 'bin' && (x.op === 'Or' || x.op === 'And')) {
      if (depth >= 450) return null;
      const l = nativeConjunct(stack, x.l, plus, depth + 1), r = l && nativeConjunct(stack, x.r, plus, depth + 1);
      return l && r ? cat('(', l, x.op === 'Or' ? ' OR ' : ' AND ', r, ')') : null;
    }
    const noIndex = plus >= 1;
    /** The columns of the source `alias` that this query reads (lower case). */
    const readBy = (alias: string): Set<string> => { const out = new Set<string>(); for (const r of stack[stack.length - 1].b.refs.values()) if (r.kind === 'column' && r.depth === 0 && r.alias === alias) out.add(r.field.toLowerCase()); return out; };
    /** A column with at most one row of its table for a value: the AutoNumber, a single primary key, a field or an index that is unique (a Null never equals a constant). */
    const unique = (e: Expr): boolean => {
      const r = e.k === 'id' ? stack[stack.length - 1].b.refs.get(e) : undefined;
      if (r?.kind !== 'column' || r.depth !== 0 || r.multi) return false;
      const d = stack[stack.length - 1].sel.sources.find((z) => z.alias === r.alias)?.design, fd = d?.fields.find((z) => sameName(z.name, r.field));
      return d !== undefined && fd !== undefined && (fd.props.type === 'autoNumber' || fd.props.indexed === 'yesNoDuplicates' || (fd.props.primaryKey === true && d.fields.filter((z) => z.props.primaryKey).length === 1)
        || d.indexes?.some((y) => y.unique && y.fields.length === 1 && sameName(y.fields[0].name, r.field)) === true);
    };
    const inJoin = stack[stack.length - 1].sel.sources.length > 1;
    /** A lone conjunct on a table alone whose index gives the table's order: AutoNumber (the rowid: a range, a list sorted by SQLite), or
     *  `=` / Is Null on a column no multi-field index starts with (the entries of one value are in rowid order). It keeps its index. */
    const ordering = (e: Expr, point: boolean): boolean => {
      const l = stack[stack.length - 1], r = e.k === 'id' ? l.b.refs.get(e) : undefined, src = l.sel.sources[0];
      if (depth > 0 || l.sel.sources.length !== 1 || l.sel.joins?.length || src.kind !== 'table' || r?.kind !== 'column' || r.depth !== 0 || r.multi) return false;
      return r.type === 'autoNumber' || (point && keepsRowidOrder(src.design!, r.field, readBy(r.alias)));
    };
    /** A column the rows of one value come in rowid order through (a table's single-field index, or its AutoNumber), or an enclosing level's (a constant here). */
    const inRowidOrder = (e: Expr): boolean => {
      const r = e.k === 'id' ? stack[stack.length - 1].b.refs.get(e) : undefined;
      if (r?.kind !== 'column' || r.multi) return false;
      if (r.depth > 0) return true;
      const src = stack[stack.length - 1].sel.sources.find((s) => s.alias === r.alias);
      return src?.kind === 'table' && (r.type === 'autoNumber' || (hasOwnIndex(src.design!, r.field) && keepsRowidOrder(src.design!, r.field, readBy(r.alias))));
    };
    /** A column of an enclosing level (the value the correlated subquery compares its own column with). */
    const enclosing = (e: Expr): boolean => { const r = e.k === 'id' ? stack[stack.length - 1].b.refs.get(e) : undefined; return r?.kind === 'column' && r.depth > 0; };
    const refs = (o: NativeInt[], keep = false): SqlRef[] => o.map((y) => (noIndex && !keep && y.ref.sql !== '?' ? { ...y.ref, sql: `+${y.ref.sql}` } : (noIndex && keep && y.ref.sql !== '?' && keptIndex++, y.ref)));
    const ints = (...es: Expr[]): NativeInt[] | null => { const r = es.map((e) => nativeInt(stack, e)); return r.every((y) => y !== null) ? (r as NativeInt[]) : null; };
    if (x.k === 'bin' && COMPARISONS.has(x.op)) {
      const o = ints(x.l, x.r);
      if (!o || !(o[0].exact || o[1].exact)) return null;
      const keys = o[0].ref.sql !== '?' && o[1].ref.sql !== '?';
      const [a, c] = keys ? (plus >= 2 && (enclosing(x.l) || enclosing(x.r)) && !(x.op === '=' && inRowidOrder(x.l) && inRowidOrder(x.r)) ? refs(o) : [o[0].ref, o[1].ref]) : refs(o, ordering(x.l, x.op === '=') || ordering(x.r, x.op === '=') || (x.op === '=' && depth === 0 && (inJoin || unique(o[0].ref.sql === '?' ? x.r : x.l))));
      return cat(a, ` ${x.op} `, c);
    }
    if (x.k === 'between') {
      const o = ints(x.e, x.lo, x.hi);
      if (!o || o[1].ref.sql !== '?' || o[2].ref.sql !== '?') return null;
      const [, lo, hi] = o.map((y) => y.ref), [v] = refs([o[0]], !x.not && ordering(x.e, false));
      const [mn, mx] = (lo.params[0] as number) > (hi.params[0] as number) ? [hi, lo] : [lo, hi];
      return x.not ? cat('(', v, ' < ', mn, ' OR ', v, ' > ', mx, ')') : cat(v, ' BETWEEN ', mn, ' AND ', mx);
    }
    if (x.k === 'in' && x.list.length > 0 && x.list.length <= 900) {
      const o = ints(x.e, ...x.list);
      return o && o.slice(1).every((y) => y.ref.sql === '?') ? cat(refs([o[0]], !x.not && ordering(x.e, false))[0], x.not ? ' NOT IN (' : ' IN (', list(o.slice(1).map((y) => y.ref)), ')') : null;
    }
    /* - In (SELECT c ...): `x` and the one column `c` native integers (storedInt), the subquery a plain SELECT (no GROUP BY or aggregate,
     *   no Field.Value), correlated or not. SQLite's own `x IN (SELECT "c0" FROM (<inner, raw column>))`:
     *   - the inner rows are the bc_* path's (same compiled inner, only its column is raw instead of encoded);
     *   - equality of two numbers is the order of their doubles; `exact` (one side bounded, see nativeInt) makes SQLite's exact
     *     comparison give the same answer as the doubles, as for `=`; two AutoNumbers (2^53 and 2^53 + 1) stay bc_*;
     *   - Access's rule for a subquery list (measured on the Access engine with DAO) is SQL's own, so SQLite's IN is used as it is: Null
     *     items, a Null x and an empty list answer as in sql.ts inSub (a WHERE keeps only True);
     *   - an item of a native column is never an error item, compare never raises on two numbers: no error appears or goes. An
     *     inner that holds a scalar subquery (bc_one) can fail the statement, which SQLite may skip: it stays bc_*. */
    // Only as a conjunct (depth 0), never as a branch of a native Or: the conditions below (no bc_one inside, the inner query's own
    // errors and order) were proved for a conjunct, so an Or that holds a subquery In stays bc_* as before.
    if (x.k === 'inSub' && depth === 0 && !existsOf.has(x.q) && !aggOfToken.has(x.q)) {
      const o = nativeInt(stack, x.e), bq = stack[stack.length - 1].b, is = bq.selects.get(x.q);
      const r = is?.columns.length === 1 && !is.columns[0].multi ? bq.refs.get(is.columns[0].expr) : undefined;
      if (!o || !is || r?.kind !== 'column' || r.depth !== 0 || r.multi || is.grouped || x.q.groupBy.length || is.joins?.length || is.perRecord?.length || is.outer || is.onValue || is.valueMention
        || !storedInt(is, r, b.materialized) || !(o.exact || r.type !== 'autoNumber')) return null;
      const inner = select(x.q, bq, stack, { rowid: false, encoded: false });
      if (inner.sql.includes('bc_one(')) return null;
      return cat(refs([o])[0], x.not ? ' NOT IN ' : ' IN ', '(SELECT "c0" FROM (', inner, '))'); // refs: the table's order under TOP n without a sort, as every lone conjunct
    }
    if (x.k === 'isnull') {
      const v = nativeInt(stack, x.e);
      return v && v.ref.params.length === 0 ? cat(refs([v], !x.not && ordering(x.e, true))[0], x.not ? ' IS NOT NULL' : ' IS NULL') : null;
    }
    return null;
  };
  /**
   * A pre-filter (see cond) for a conjunct over a Currency or Double column of a table with an index on it, or null: a native
   * condition P on the bare column such that every row the bc_* condition J accepts also satisfies P. J stays in the WHERE (`P AND J`)
   * and decides; P only lets SQLite's index skip the rows no J can accept. P is NEVER narrower than J, so it is a superset:
   * - a stored value of such a column (REAL affinity, no CHECK) is NULL, a REAL, or what another tool wrote: a text or a BLOB (an
   *   INTEGER written there becomes a REAL). J is True only for a REAL (the evaluator compares doubles: a Currency is not rounded;
   *   fromStored reads an infinity as the text "Infinity", which textToNumber refuses: an error, never True), or a text
   *   fromStored reads as a number ('0x10' is 16, '1e3'), or NULL never (a Null compares to Null). A BLOB and any other text raise.
   * - In SQLite's order every text and every BLOB is greater than every number: `x > MAX` holds for all of them (and +Infinity),
   *   and a lower bound `x >= lo` holds for them too. So `>`, `>=` give `x >= lo`, and the others `(x BETWEEN lo AND hi OR x > MAX)` (a
   *   text, whatever it reads as, is in the second range). A REAL is compared as the same double by both, so [lo, hi] only has to hold
   *   the constant: `x > k` is in `x >= k`, `x < k` in `x <= k`, `x = k` in [k, k], Between in [min, max] (J swaps reversed bounds),
   *   In in [least item, greatest]. -Infinity needs no part: J never accepts it, so the low end is open (`x <= hi`).
   * - A decimal literal (not a Long integer, which is a plain double) is a Decimal for the evaluator, which then compares the column's
   *   double rounded to 15 significant digits with the exact decimal: x may differ from its rounding by 5e-15 of itself, so each bound
   *   is moved out by 1e-12 of its size (the double of a literal is within 1.2e-16 of the decimal). A Long integer literal and a
   *   parameter (a double either way) are not moved. A bound that is not a finite number (a text, Null, a column) gives no pre-filter.
   * Not given: `<>`, Not Between, Not In (nearly every row), a Single column (compared after Math.fround on both sides: not proved
   * here), a column without an index (it would only add work), a column of a saved query or derived table, an ON or WHERE in a
   * grouped select's HAVING (a bare column of a group is any row's).
   */
  const prefilter = (stack: Level[], x: Expr): F | null => {
    const bq = stack[stack.length - 1].b;
    const col = (e: Expr): Extract<ResolvedRef, { kind: 'column' }> | null => {
      const r = e.k === 'id' ? bq.refs.get(e) : undefined;
      return r?.kind === 'column' && r.depth === 0 && !r.multi ? r : null;
    };
    /** A constant bound: its value, and whether it needs the margin (a literal other than a Long integer is a Decimal). */
    const num = (e: Expr): { v: number; pad: boolean } | null => {
      if (e.k === 'num') { const v = Number(e.v); return Number.isFinite(v) ? { v, pad: !(/^\d+$/.test(e.v) && v <= 2147483647) } : null; }
      if (e.k === 'un' && e.op === '-' && e.e.k === 'num') { const n = num(e.e); return n && { v: -n.v, pad: n.pad }; }
      if ((e.k === 'id' || e.k === 'member') && bq.refs.get(e)?.kind === 'param') {
        const p = param((bq.refs.get(e) as { name: string }).name);
        return (p.type === null || p.type === 'number' || p.type === 'currency') && typeof p.params[0] === 'number' && Number.isFinite(p.params[0]) ? { v: p.params[0], pad: false } : null;
      }
      return null;
    };
    const ref = (e: Expr, other: Expr[]): { r: Extract<ResolvedRef, { kind: 'column' }>; k: { v: number; pad: boolean }[] } | null => {
      const r = col(e), k = other.map(num);
      return r && k.every((y) => y !== null) ? { r, k: k as { v: number; pad: boolean }[] } : null;
    };
    const range = (r: Extract<ResolvedRef, { kind: 'column' }>, k: { v: number; pad: boolean }[], lo: boolean, hi: boolean): F | null => {
      const s = stack[stack.length - 1 - r.depth].sel.sources.find((y) => y.alias === r.alias);
      const field = s?.design?.fields.find((y) => sameName(y.name, r.field));
      if (!s || s.kind !== 'table' || outside(s) || !field) return null;
      const kind: ColumnKind = r.type === 'currency' ? 'currency' : 'double';
      if (!storedInt(stack[stack.length - 1 - r.depth].sel, r, b.materialized, kind)) return null;
      // an index of the column: its own, or a multi-field index it starts
      if (field.props.indexed === 'no' && !s.design!.indexes?.some((y) => sameName(y.fields[0]?.name ?? '', r.field))) return null;
      const pad = (y: { v: number; pad: boolean }, up: boolean): number => y.v + (y.pad ? (up ? 1 : -1) * Math.abs(y.v) * 1e-12 : 0);
      const l = Math.min(...k.map((y) => pad(y, false))), h = Math.max(...k.map((y) => pad(y, true)));
      const v = column(stack, r);
      const end = (n: number): F => ({ sql: '?', params: [n] });
      if (!hi) return cat(v, ' >= ', end(l));
      return cat('(', v, lo ? ' BETWEEN ' : ' <= ', ...(lo ? [end(l), ' AND ', end(h)] : [end(h)]), ` OR ${v.sql} > ${MAX_REAL})`);
    };
    if (x.k === 'bin' && COMPARISONS.has(x.op) && x.op !== '<>') {
      const a = ref(x.l, [x.r]), c = a ? null : ref(x.r, [x.l]);
      const m = a ?? c;
      if (!m) return null;
      const op = a ? x.op : ({ '<': '>', '<=': '>=', '>': '<', '>=': '<=', '=': '=' } as Record<string, string>)[x.op]; // the column on the left
      return range(m.r, m.k, op !== '<' && op !== '<=', op !== '>' && op !== '>=');
    }
    if (x.k === 'between' && !x.not) { const m = ref(x.e, [x.lo, x.hi]); return m && range(m.r, m.k, true, true); }
    if (x.k === 'in' && !x.not && x.list.length > 0 && x.list.length <= 900) { const m = ref(x.e, x.list); return m && range(m.r, m.k, true, true); }
    return null;
  };
  /**
   * A pre-filter (see cond, `prefilter`) for a text criterion on a Short Text column that an index starts, or null: `x = L`, `x In (L1, ...)`, `x Like "abc*..."`, and an Or of these (`bc_oreq`'s
   * `x = "a" Or x = "b"`), L a text literal or parameter. P is an OR of the byte ranges of text-prefix-ranges.ts, which hold every stored text the engine (compareText, likeMatch) can accept for
   * the first characters of L (the proof is in that file, and tested there over every sort order); J, unchanged, decides. So the sort order of the base does not matter here.
   * - The column holds a text, NULL or (an external tool's) a BLOB: an INTEGER or a REAL is made a text by the column's affinity. A BLOB sorts after every text, so the range from U+0080 on at
   *   position 0 (no upper end) holds it, as J's error for it would do nothing (it excludes the row).
   * - Not given: an empty or non-plain literal (ranges null), <>, Not In, Not Like, > < Between (the engine's order is not byte order), a Long Text or Hyperlink (no such index), an adopted column
   *   (external: its declared type may keep a number as a number), a column of a saved query or a derived table, a branch of an Or that is not such a criterion.
   * - Past MAX_TEXT_RANGES ranges the literals are looked at one character less (m), down to one.
   */
  const textPrefilter = (stack: Level[], x: Expr): F | null => {
    const bq = stack[stack.length - 1].b;
    const col = (e: Expr): { r: Extract<ResolvedRef, { kind: 'column' }>; v: SqlRef } | null => {
      const r = e.k === 'id' ? bq.refs.get(e) : undefined;
      if (r?.kind !== 'column' || r.depth !== 0 || r.multi || r.type !== 'shortText' || r.props.external === true) return null;
      const s = stack[stack.length - 1].sel.sources.find((y) => y.alias === r.alias);
      const field = s?.design?.fields.find((y) => sameName(y.name, r.field));
      if (!s || s.kind !== 'table' || outside(s) || !field) return null;
      // an index of the column: its own, or a multi-field index it starts
      if (field.props.indexed === 'no' && !s.design!.indexes?.some((y) => sameName(y.fields[0]?.name ?? '', r.field))) return null;
      return { r, v: column(stack, r) };
    };
    const text = (e: Expr): string | null => {
      if (e.k === 'str') return e.v;
      if ((e.k === 'id' || e.k === 'member') && bq.refs.get(e)?.kind === 'param') {
        const p = param((bq.refs.get(e) as { name: string }).name);
        return (p.type === null || p.type === 'shortText' || p.type === 'longText') && typeof p.params[0] === 'string' ? p.params[0] : null;
      }
      return null;
    };
    const leaves: { v: SqlRef; texts: string[]; like: boolean }[] = [];
    const leaf = (e: Expr, depth: number): boolean => {
      if (e.k === 'bin' && e.op === 'Or') return depth < 450 && leaf(e.l, depth + 1) && leaf(e.r, depth + 1);
      let c: Expr, items: Expr[], like = false;
      if (e.k === 'bin' && e.op === '=') [c, items] = col(e.l) ? [e.l, [e.r]] : [e.r, [e.l]];
      else if (e.k === 'in' && !e.not && e.list.length > 0 && e.list.length <= 900) [c, items] = [e.e, e.list];
      else if (e.k === 'like' && !e.not) [c, items, like] = [e.e, [e.pattern], true];
      else return false;
      const m = col(c), texts = items.map(text);
      if (!m || texts.some((t) => t === null)) return false;
      leaves.push({ v: m.v, texts: texts as string[], like });
      return true;
    };
    if (!leaf(x, 0)) return null;
    for (let m = PREFIX_CHARS; m >= 1; m--) {
      // The distinct ranges first, as keys only, and no further than the budget: a criterion can hold thousands of literals (an In list of 900 items in each branch of an Or:
      // a query text of a megabyte), and an attempt that cannot fit must cost no more than the hundred ranges that show it (it built every range and its SQL, three times over:
      // 2.2 s to compile such a query against 70 ms). The attempt that fits has read every literal, so one that gets no pre-filter (ranges null) is always seen before any is emitted.
      // And each head once (the ranges depend only on the first m plain characters of a literal): 54,000 literals of 60 beginnings build 60 sets of ranges.
      const seen = new Map<string, { v: SqlRef; lo: string; hi: string | null }>(), heads = new Set<string>();
      scan: for (const { v, texts, like } of leaves) for (const t of texts) {
        const head = rangeHead(t, like, m);
        if (!head) return null;
        const h = `${v.sql}|${like}|${head}`;
        if (heads.has(h)) continue;
        heads.add(h);
        for (const [lo, hi] of headRanges(head, like)) { const key = `${v.sql}|${lo}|${hi}`; if (!seen.has(key)) seen.set(key, { v, lo, hi }); }
        if (seen.size > MAX_TEXT_RANGES) break scan;
      }
      if (seen.size <= MAX_TEXT_RANGES) {
        const terms = [...seen.values()].map(({ v, lo, hi }) => cat('(', v, ' >= ', { sql: '?', params: [lo] }, ...(hi === null ? [] : [' AND ', v, ' < ', { sql: '?', params: [hi] }]), ')'));
        return cat('(', ...terms.flatMap((y, i) => (i ? [' OR ', y] : [y])), ')');
      }
    }
    return null;
  };
  /**
   * The one table a probe may read (cond), or null: the SELECT reads one table of the open file, no join, no multivalued field. Wherever `plus` is not 0 (a plain SELECT, a sort, TOP n,
   * DISTINCT, GROUP BY, totals, a derived table or UNION part: each is a SELECT of its own, with its own stack) the keyed form is allowed: it hands the rows to the rest of the statement in rowid order, the
   * table's, which is the order the plus form reads them in; a sort (its ties), TOP n, the variant a group or a DISTINCT shows, First, Last, a floating sum only follow the order read
   * (a group key goes through bc_gkey: no index can serve it). Proved value by value against the no-probe form and fastPath false on every index set, ANALYZEd or not (probe-order.test.ts).
   * A covered SELECT (every column it reads in one index, the rowid in every index) is allowed too: the covering guard in select() makes its plus form read the table in rowid order as well.
   */
  const keyable = (stack: Level[]): { from: string; alias: string } | null => {
    const l = stack[0], s = l.sel.sources[0], d = s?.design;
    if (stack.length !== 1 || l.sel.sources.length !== 1 || s?.kind !== 'table' || !d || outside(s) || l.sel.joins?.length || l.sel.perRecord?.length || l.sel.outer || l.sel.onValue || l.sel.valueMention) return null;
    const refs = [...l.b.refs.values()].filter((r): r is Extract<ResolvedRef, { kind: 'column' }> => r.kind === 'column' && r.src === s);
    if (refs.some((r) => r.multi)) return null;
    return { from: `${tableOf(s)} AS "${l.alias.get(s)}"`, alias: `"${l.alias.get(s)}"` };
  };
  /** WHERE, HAVING, ON: one bc condition (compileSql) per conjunct of the top-level And, except those nativeConjunct emits
   *  (Task 12), natively so an index serves them. A row is kept iff every conjunct is True; for such conjuncts both forms
   *  give Null or False for the same rows, and an error in the rest gives NULL (onError 'null'): both
   *  forms exclude the same rows. The one error that fails the statement instead, a scalar subquery with several rows
   *  (bc_one), keeps the whole condition in bc_*: a native conjunct would let SQLite skip it, and the query succeed.
   *  Aggregates throw only on a bug, and are all computed before HAVING anyway. */
  const cond = (e: Expr, stack: Level[], c: SqlCompileCtx, plus = 0, pre = true): F => {
    if (opts.fastPath === false) return compileSql(e, c);
    const parts: Expr[] = [];
    const split = (x: Expr): void => { if (x.k === 'bin' && x.op === 'And') { split(x.l); split(x.r); } else parts.push(x); };
    split(e);
    const key = opts.probe && plus ? keyable(stack) : null;
    const native: { n: F; z?: F }[] = []; // z: the form with its index, of a conjunct the plus form keeps off it (the probe's)
    const rest = parts.filter((x) => {
      const n = nativeConjunct(stack, x, plus), z = n && key && x.k !== 'inSub' ? nativeConjunct(stack, x, 0) : null;
      if (n) native.push(z && z.sql !== n.sql ? { n, z } : { n });
      return !n;
    });
    // each other conjunct its own condition (bc_cmp for a simple comparison: one call a row), joined by SQLite's AND: a row
    // is kept iff each is True either way (Null And False is False, an error excludes the row on both forms)
    // a conjunct over an indexed amount or text gets `(P) AND J` (prefilter, textPrefilter): the index serves P, J decides. Only where plus is 0 (no part of the answer
    // depends on the order read): elsewhere an index walk reorders the tied rows of a sort, the variant a group shows, so P is put in the keyed form below only, which reads the
    // rows in the table's order; a HAVING never (`pre` false)
    const pre0 = rest.map((x) => (pre && (!plus || key) ? prefilter(stack, x) ?? textPrefilter(stack, x) : null));
    const pres = plus ? rest.map(() => null) : pre0;
    const each = rest.map((x, i) => (pres[i] ? cat('(', pres[i]!, ') AND ', compileSql(x, c)) : compileSql(x, c)));
    const bare = key ? [...native.flatMap((y) => (y.z ? [y.z] : [])), ...pre0.flatMap((y) => (y ? [y] : []))] : [];
    if (!native.length && each.length < 2 && !pres[0] && !bare.length) return compileSql(e, c);
    // a scalar subquery (bc_one, at any depth) can fail the statement: SQLite may skip it after a false conjunct
    if (each.some((x) => x.sql.includes('bc_one('))) return compileSql(e, c);
    let lead = native.map((y) => y.n);
    if (key && bare.length) {
      // The probe (ceiling PROBE.rows): where the order shows, the plus form reads a selective criterion by a scan (20 ms the first rows, 71 ms the count, at 1,000,000 rows and
      // 0.04 % of them). When few rows match, `rowid IN (SELECT rowid ...)` uses the index and still returns the table's order (rowids ascending, in every plan: tested).
      // The probe only CHOOSES between two forms that return the same rows in the same order, so nothing in an answer depends on what it read, only the speed: unknown (no
      // hook, an error, a busy file) or too many rows gives the plus form; a stale choice is only slow. The choice is made at each compile and kept nowhere.
      const where = cat(...bare.flatMap((x, i) => (i ? [' AND ', x] : [x])));
      let n: number | undefined;
      try { n = opts.probe!(cat('SELECT 1 FROM ', key.from, ' WHERE ', where), PROBE.rows + 1); } catch { n = undefined; }
      if (n !== undefined && Number.isInteger(n) && n >= 0 && n <= PROBE.rows) lead = [...native.filter((y) => !y.z).map((y) => y.n), cat(`${key.alias}.rowid IN (SELECT rowid FROM ${key.from} WHERE `, where, ')')];
    }
    return cat(...[...lead, ...each].flatMap((x, i) => (i ? [' AND ', x] : [x])));
  };
  /** Expressions of the innermost SELECT of `stack`; `aggregate`: its items, HAVING and ORDER BY when it is grouped. */
  const ctx = (stack: Level[], aggregate: boolean): SqlCompileCtx => {
    const lvl = stack[stack.length - 1];
    const c: SqlCompileCtx = {
      fields: [], locale: opts.locale, aggregate, fusedAggregate: opts.fusedAggregate,
      argType: (arg) => boundArgType(tokenArg.get(arg) ?? arg, lvl.b),
      sub: (q, mode) => sub(q, stack, mode),
      ref: (node) => {
        const r = lvl.b.refs.get(node as Expr);
        if (r?.kind === 'param') return param(r.name);
        if (r?.kind === 'output') return { ...compileValue(lvl.sel.columns[r.index].expr, c), type: null }; // the aliased expression
        return r?.kind === 'column' ? column(stack, r, node as Expr) : null;
      },
      member: (node) => paramOf(lvl.b, node),
      /**
       * Count, Min and Max of a native integer column (storedInt; also through a UNION of such columns) are SQLite's own, cast to REAL.
       * The column holds an INTEGER (any 64-bit one for an AutoNumber; within the CHECK range otherwise), a REAL within the CHECK range
       * (7.5: an external tool's), or NULL: never a text or a BLOB, so bc_val never raises on it, and the bc_agg_ path reads
       * each value as the double Number() gives.
       * - Count: bc_agg_Count adds 1 for each non-Null value, SQLite's count(x) counts the non-NULL ones; none: 0 on both. Both
       *   give a number, bc_agg's a double (every function result is a REAL): the cast gives the same class.
       * - Min, Max: the evaluator's compare of two numbers is the order of their doubles; SQLite's min(x) is the order of the
       *   exact values, and rounding to a double is monotone (a < b gives round(a) <= round(b)), so round(min x) is the
       *   least of the rounded values, and the same for max. An equal pair is the same double either way. The cast is that
       *   rounding (correct, to nearest), and is exact below 2^53: every value of a Number column, an AutoNumber's up to there.
       *   No value, or only NULL: NULL on both.
       * Sum, Avg (a bounded Number column only, not an AutoNumber: its values can pass 2^53): the group's rows are split in two by
       * SQLite's FILTER, which calls no aggregate step for a row it rejects (tested), and merged by one bc_agg_fin call a group.
       * - The normal rows: those holding an INTEGER within +-(2^53 - 1) (typeof(x) = 'integer' AND x BETWEEN -9007199254740991 AND 9007199254740991, a test on
       *   the row, none on the data at compile time), the integers the accumulator adds exactly (a value is read as a double first, `fromStored`; for a safe
       *   integer the double is the integer, and addExact adds BigInt(x), the fast path of Number.isSafeInteger). A larger integer is read as a rounded double and added
       *   from its decimal text: it is not a normal row, today's accumulator takes it through the other FILTER. SQLite's count(x) counts them. Their sum is the quotient
       *   and the remainder by 2^32, sum(x / 4294967296) and sum(x % 4294967296) (SQLite's / truncates and % has the dividend's sign, so x = q * 2^32 + r exactly, for
       *   every x including the least 64-bit integer), neither of which can raise: |q| < 2^21 and |r| < 2^32, so a group needs more than 2^31 (2.1 billion) rows
       *   to overflow one. The column's CHECK keeps a Number within its size, but the proof does not rely on it: whatever 64-bit integers an external tool wrote,
       *   the statement does not fail where today's path gives a number. bc_agg_fin rebuilds q * 2^32 + r as a BigInt (exact).
       * - The other non-NULL rows (a REAL such as 0.1 or 7.5 an external tool wrote; anything else too): today's accumulator, as it is, in
       *   bc_agg_part, which gives its state (exact sum, scale, count) or the error it met. NULL is ignored by both, as by bc_agg_.
       * - bc_agg_fin builds today's accumulator (same type, same locale), merges both exact sums and returns its own result(). The
       *   accumulator of these types keeps a BigInt `exact` at a `scale` that only grows, so adding the values in any order, or
       *   a part of them first, gives the same exact and scale: an integer v is v * 10^scale at the final scale whenever it was added
       *   (merge: exact += S * 10^scale), and a REAL is rounded to the scale only when it exceeds 40 decimals, where the scale is
       *   already 40 whatever the order. n adds up. An error in a REAL's row is the group's result, whatever the integers (they
       *   never fail), and the first of them, as today. So the result is today's by construction; no data is read at compile time.
       * With no REAL row and no integer beyond 2^53 (any ordinary base) bc_agg_part is never stepped. Min, Max, Count above do not need this: no sum.
       * Known limit, a column without its CHECK (a file edited by another tool; the value differs from today's, accepted): Max of a text in an integer column gives 0 instead
       * of Null, Min 3 instead of Null, Count of a BLOB 3 instead of Null (SQLite's own aggregates read a text or a BLOB as the number it is not, where bc_val gives an error).
       *
       * Sum, Avg of a Currency column (REAL affinity, no CHECK: it can hold any REAL, text or BLOB), same split, other row test. The accumulator
       * is exact at scale 4 and adds, for a stored double x, the integer k = (the shortest decimal text of x, rounded to 4 decimals, banker's) * 10^4.
       * - Normal row: typeof(x) = 'real' AND abs(x) < 1e11 AND CAST(round(x * 10000.0) AS INTEGER) / 10000.0 = x. Let K be that cast: an integer
       *   with |K| < 1e15 + 1 < 2^53 (round of a double below 1e15 is exact), and K / 10000.0 is the double nearest K * 10^-4 (IEEE division).
       *   If it is x, then x is the nearest double to the decimal D = K * 10^-4, which has at most 15 significant digits. A decimal of at most
       *   15 digits is the only one of at most 15 digits that rounds to x (DBL_DIG = 15), so x's shortest round-trip text (JS String(x)) is D
       *   (trailing zeros dropped), D has at most 4 decimals, rounding it to 4 changes nothing: k = K. (-0.0 gives K = 0 = k; the sign of zero
       *   is not kept by the accumulator: String(-0) is "0".) Tested against the accumulator's own k on millions of random doubles.
       * - Native partials: S = sum(K / 1000000) and R = sum(K % 1000000) (SQLite's integer division truncates, % has the dividend's sign: K = q * 10^6 + r
       *   exactly), over the normal rows; neither can raise (|q| < 1e9, |r| < 1e6: more than 9e9 rows in a group), where sum(K) would after 9,000 rows.
       *   bc_agg_fin adds S * 10^6 + R at scale 4 as BigInt (merge), so a total beyond the Currency range is the accumulator's own overflow error value.
       * - Every other non-NULL row (off the grid such as 0.30000000000000004, a half such as 0.00005, 1e11 or more, Infinity, text, BLOB) goes to
       *   today's accumulator, which adds the k of each (exact, so the order never matters) or meets its error, the group's result as today.
       * Count of a Currency or Double column: a BLOB is the only value that makes bc_agg_Count fail (fromStored: typeMismatch; a text is read as
       * a text, counted), whatever the other rows hold, so a group with one gives bc_agg_Count over its BLOBs alone (the same error value),
       * and the others count(x).
       *
       * Min, Max of a Currency or Double column, Sum, Avg of a Double column: GUARDED by one test of the base column, read in the statement itself.
       * A column BaseCraft made holds only REALs and NULL unless another tool wrote a text or a BLOB (no CHECK on a REAL column), and a REAL can be an
       * infinity. Such a value does not decide the group by itself (a text such as '0x10' is the number 16 for fromStored and comparable, so
       * Sum of 1.5, '0x10', 0.1 is 17.6), and a floating sum cannot be split in two as the exact ones are, so the aggregate is chosen for the whole statement:
       *   CASE WHEN guard THEN bc_agg_X(...) FILTER (WHERE guard) ELSE <SQLite's own form> END
       * - guard = EXISTS (SELECT 1 FROM <base table> WHERE col > DBL_MAX OR col < -DBL_MAX), one a base column (a UNION of tables: one each, OR-ed; a saved
       *   query or derived table: walked down to its tables, none found: not native). In SQLite's order every text and BLOB sorts after every number, so
       *   col > DBL_MAX is true exactly for +Infinity, a text or a BLOB, and col < -DBL_MAX for -Infinity; NULL gives NULL (false); the REAL affinity changes
       *   no text to a number but a numeric one ('7', ' 7', '1e5' are stored as REALs, so they are normal values), and an integer written there is a REAL.
       *   It is the set of typeof(col) NOT IN ('real', 'null') plus the infinities (tested on every storage class), and in that form an index of the column serves it
       *   (MULTI-INDEX OR of two SEARCHes, tested), else it is a scan of the one column that stops at the first hit (EXISTS).
       * - It is uncorrelated: SQLite runs each mention once per statement (tested: a counting function in place of the comparison runs once a value of the column,
       *   not once a row of the query), in the statement's own read snapshot: nothing is read at compile time, nothing kept. It is about the BASE table, which
       *   is a superset of the rows the query reads: a text anywhere in the column (a row a WHERE leaves out too) sends the whole statement to today's
       *   path, which is exact, only slower.
       * - Guard false: every value read is a REAL or NULL, the FILTER rejects every row (the accumulator is stepped 0 times, tested) and SQLite's own form answers.
       *   Guard true: every row goes to today's aggregate, as without the guard, and SQLite's own result is ignored (never evaluated).
       * - Sum, Avg: SQLite's sum() of REALs is today's Neumaier sum + carry bit for bit, in the same row order (tested on random doubles, SQLite 3.54.1; the test
       *   fails, naming the version, if a SQLite changes it). Today's result is finite(sum + carry), and Avg finite((sum + carry) / n), an error value beyond the
       *   range. bc_dfin(sum(x), count(x), avg) applies that finite() once a group: Null for no value (or only Null), else its error when the result is not finite.
       *   SQLite's sum is then Infinity or NULL (a NaN), never a finite number, so count(x) tells "no value" from "not a number".
       * - Min, Max: today's accumulator keeps the first of equal values and compares numbers as doubles, so its result is the least (greatest) double of the group:
       *   SQLite's min(x), max(x) over REALs. A -0.0 stored in a REAL column is read back as 0.0 (SQLite stores a whole REAL as an integer; tested), so no two zeros
       *   of different signs exist. A value read by fromStored of a Currency column is a Currency value, which the accumulator keeps as such (its result is encoded
       *   with its kind): bc_cur() makes the same value of SQLite's. Min and Max of Null only: Null on both. An infinity is in the guard, since today's result is
       *   an error value for it.
       * - Single is not guarded: fromStored rounds it through Math.fround, and nothing here proves SQLite's min or sum of the stored doubles gives that; it stays
       *   on today's path.
       */
      native: (name, arg) => {
        const sum = name === 'Sum' || name === 'Avg';
        if (opts.fastPath === false || !(sum || NATIVE_AGGREGATES.has(name)) || arg.k !== 'id') return null;
        const r = lvl.b.refs.get(arg);
        if (!(r?.kind === 'column' && r.depth === 0 && !r.multi)) return null;
        const kinds: ColumnKind[] = sum ? ['bounded', 'currency', 'double'] : ['int', 'currency', 'double'];
        const as = kinds.find((k) => unionInt(lvl.sel, r, b.materialized, k));
        if (!as) return null;
        // Sum, Avg: the accumulator must be an exact one (the types a bounded integer or Currency column has)
        const at = sum ? boundArgType(tokenArg.get(arg) ?? arg, lvl.b) : null;
        if (at && (exactScale(at.type, at.props) === null) !== (as === 'double')) return null;
        const col = { ...column(stack, r, arg), as: as === 'bounded' ? 'int' as const : as };
        if (as === 'int' || as === 'bounded' || name === 'Count' || (sum && as === 'currency')) return col;
        // the guard (proof above): one EXISTS a base column
        const bases = baseColumns(lvl.sel, r);
        if (!bases) return null;
        return { ...col, guard: `(${[...new Set(bases.map(([t, c]) => `EXISTS (SELECT 1 FROM ${t} WHERE ${c} > ${MAX_REAL} OR ${c} < -${MAX_REAL})`))].join(' OR ')})` };
      },
    };
    return c;
  };

  /** Exists: native EXISTS. Scalar: bc_one of the single column (Null, the value, or a query error). In: bc_list. */
  function sub(q: SelectQuery, stack: Level[], mode: 'scalar' | 'exists' | 'in'): F {
    const test = existsOf.get(q);
    if (test) return valuesExists(test, stack);
    const agg = aggOfToken.get(q);
    if (agg) return valuesAgg(agg, stack);
    const level = stack[stack.length - 1].b;
    const inner = select(q, level, stack, { rowid: false, encoded: true });
    if (mode === 'exists') return cat('EXISTS (', inner, ')');
    if (mode === 'scalar') return cat('(SELECT bc_one("c0") FROM (', inner, '))');
    // In: a list that names an enclosing level (an alias of it, `"a3".`) is made for each outer row: its BLOB goes straight to the lookup
    // (bc_listb), as one kept list a row would pile up until the statement ends. Any other is built once a statement (SQLite runs an
    // uncorrelated subquery once, a non-deterministic one too) and kept by bc_list in the listScope of the statement that runs it (sql.ts):
    // a row passes the token, not the list. Run outside a scope, bc_list gives the BLOB too.
    const outer = stack.flatMap((l) => [...l.alias.values(), ...l.vals.values(), ...l.extra.map((x) => x.alias)]);
    return cat(`(SELECT ${outer.some((a) => inner.sql.includes(`"${a}".`)) ? 'bc_listb' : 'bc_list'}("c0") FROM (`, inner, '))');
  }

  /** A `Field.Value` of an expression: its table of values' key (the source's SQL alias and the field), the level that owns the source, and whether this SELECT joins it (one instance for every mention). */
  const mentionOf = (stack: Level[], x: Expr): { key: string; sa: string; field: MultiField; joined: boolean } | null => {
    const r = stack[stack.length - 1]!.b.refs.get(x);
    if (r?.kind !== 'column' || !r.multi?.value) return null;
    const L = stack[stack.length - 1 - r.depth];
    const s = L?.sel.sources.find((y) => y.alias === r.alias);
    if (!L || !s) return null;
    const sa = L.alias.get(s)!, key = valuesKey(sa, r.multi.field);
    return { key, sa, field: r.multi.field, joined: L.vals.has(key) };
  };

  /**
   * A WHERE or ON in which the comparisons of a `Field.Value` that the select list does not join are replaced, as the Access engine answers them (measured with DAO):
   * - a negation (`<>`, Not In, Not Like, Not Between, Not) and Is Null / Is Not Null ask « has this record such a value »: an EXISTS over the table of values, whatever the query;
   * - any other comparison asks the same in a query that shows records (each record once, `= 'a' AND = 'c'` the records that hold both), and in an aggregate query (GROUP BY or an
   *   aggregate, no HAVING, no aggregate of a value) joins the table of values: a record counts once a value that meets it, each AND-ed comparison on its own instance of the
   *   table, the OR-ed ones on one.
   */
  function valuesWhere(e: Expr, stack: Level[], rows: boolean, join = false): Expr {
    const lvl = stack[stack.length - 1]!;
    const own = (x: Expr): boolean => { const m = mentionOf(stack, x); return m !== null && !m.joined; };
    const go = (x: Expr, shared: Map<string, string> | undefined, exists: boolean): Expr => {
      if (x.k === 'bin' && x.op === 'And') return { ...x, l: go(x.l, shared, exists), r: go(x.r, shared, exists) };
      if (x.k === 'bin' && x.op === 'Or') { const sh = shared ?? new Map<string, string>(); return { ...x, l: go(x.l, sh, exists), r: go(x.r, sh, exists) }; }
      if (x.k === 'un' && x.op === 'Not') return { ...x, e: go(x.e, shared, !join) };
      const mine = idsOf(x).filter(own);
      if (!mine.length) return x;
      let test: ValuesTest;
      if (join) {
        const isId = (y: Expr): boolean => y.k === 'id';
        if (!(x.k === 'bin' && x.op === '=' && isId(x.l) && isId(x.r) && mine.length === 1)) lvl.dupes = true;
        test = { pred: x, negate: false };
      }   // a join condition of an inner join: the rows of the join, `<>` included
      else if (x.k === 'isnull' && own(x.e) && !rows) test = { pred: x, negate: false, any: x.not };   // (an aggregate query joins: a record without a value is the row of Null)
      else if (x.k === 'bin' && x.op === '<>') test = { pred: { ...x, op: '=' }, negate: true };
      else if ((x.k === 'in' || x.k === 'like' || x.k === 'between') && x.not) test = { pred: { ...x, not: false }, negate: true };
      else test = { pred: x, negate: false };
      if (rows && !exists && !test.negate && test.any === undefined && mine.every((id) => (stack[stack.length - 1]!.b.refs.get(id) as { depth: number }).depth === 0)) {
        // the comparison stays as written, on its own instance of the table of values (joined in the FROM): the identifiers read it by `idAlias`
        const al = new Map<string, string>();
        for (const id of mine) {
          const m = mentionOf(stack, id)!;
          let a = al.get(m.key) ?? shared?.get(m.key);
          if (!a) { a = `a${next++}`; lvl.extra.push({ src: m.sa, field: m.field, alias: a }); shared?.set(m.key, a); }
          al.set(m.key, a);
          idAlias.set(id, a);
        }
        return x;
      }
      const q = {} as SelectQuery;   // the token `compiler.sub` knows this comparison by
      existsOf.set(q, test);
      return { k: 'sub', mode: 'exists', q };
    };
    return go(e, undefined, false);
  }

  /** `EXISTS (SELECT 1 FROM <the table of values> WHERE <its key is this record's> AND <the comparison, on the value of that row>)`: what the engine asks of a comparison of a
   *  `Field.Value` that no select list names; or, in an aggregate query, the comparison on the instance of the table that `valuesWhere` joined. */
  function valuesExists(t: ValuesTest, stack: Level[]): F {
    const ms: { key: string; src: string; field: MultiField; as: string }[] = [];
    for (const x of idsOf(t.pred)) {
      const m = mentionOf(stack, x);
      if (m && !m.joined && !ms.some((y) => y.key === m.key)) ms.push({ key: m.key, src: m.sa, field: m.field, as: `a${next++}` });
    }
    const link = ms.flatMap((m) => m.field.values.keys.map((k) => `"${m.as}".${quoteIdent(k.child)} = "${m.src}".${quoteIdent(k.parent)}`)).join(' AND ');
    const from = ms.map((m) => `${quoteIdent(m.field.values.table)} AS "${m.as}"`).join(', ');
    if (t.any !== undefined) return cat(`${t.any ? '' : 'NOT '}EXISTS (SELECT 1 FROM ${from} WHERE ${link})`);
    ms.forEach((m) => active.set(m.key, m.as));
    try {
      return cat(`${t.negate ? 'NOT ' : ''}EXISTS (SELECT 1 FROM ${from} WHERE ${link} AND `, compileSql(t.pred, ctx(stack, false)), ')');
    } finally { ms.forEach((m) => active.delete(m.key)); }
  }

  /** The aggregates of an expression that read only the values of a record (`Count(F.Value)`, `Max(F.Value)`: `sel.perRecord`) run on the values of each record, then on the
   *  records, as the engine does: no other aggregate of the query counts a record once a value. Count adds the records' counts, Sum their sums, Min and Max take the least and
   *  the greatest, Avg divides the sum of the sums by the sum of the counts. (StDev, Var and the others stay on the rows.) */
  function perRecord(e: Expr, stack: Level[]): Expr {
    const lvl = stack[stack.length - 1]!;
    const pr = lvl.sel.perRecord;
    if (!pr?.length) return e;
    const mine = (a: Expr): boolean => idsOf(a).some((x) => { const m = mentionOf(stack, x); return !!m && !m.joined && pr.some((p) => lvl.alias.get(p.src) === m.sa && p.field === m.field); });
    const tok = (call: string, arg: Expr, typedBy: Expr): Expr => {
      const q = {} as SelectQuery;
      aggOfToken.set(q, { call, arg });
      const node: Expr = { k: 'sub', mode: 'scalar', q };
      tokenArg.set(node, typedBy);
      return node;
    };
    const walkE = (x: Expr): Expr => {
      if (x.k !== 'call' || !AGGREGATES.has(x.name)) return mapOperands(x, walkE);
      const arg = x.args[0];
      if (x.args.length !== 1 || !arg || !mine(arg)) return x;
      const sum = (a: Expr): Expr => ({ k: 'call', name: 'Sum', args: [a] });
      switch (x.name) {
        case 'Count': return sum(tok('Count', arg, ONE));
        case 'Sum': return sum(tok('Sum', arg, arg));
        case 'Min': case 'Max': case 'First': case 'Last': return { k: 'call', name: x.name, args: [tok(x.name, arg, arg)] };
        case 'Avg': return { k: 'bin', op: '/', l: sum(tok('Sum', arg, arg)), r: sum(tok('Count', arg, ONE)) };
        default: return x;
      }
    };
    return walkE(e);
  }

  /** One record's aggregate over its values: `(SELECT <Agg>(<arg on the value row>) FROM <the table of values> WHERE <its key is this record's>)`. */
  function valuesAgg(a: ValuesAgg, stack: Level[]): F {
    const ms: { key: string; src: string; field: MultiField; as: string }[] = [];
    for (const x of idsOf(a.arg)) {
      const m = mentionOf(stack, x);
      if (m && !m.joined && !ms.some((y) => y.key === m.key)) ms.push({ key: m.key, src: m.sa, field: m.field, as: `a${next++}` });
    }
    // a record without a value is one row of Null (the engine: its crosstab puts it under the Null heading): LEFT JOIN from a single row
    const from = `(SELECT 1) AS "d${next++}"` + ms.map((m) => ` LEFT JOIN ${quoteIdent(m.field.values.table)} AS "${m.as}" ON ${m.field.values.keys.map((k) => `"${m.as}".${quoteIdent(k.child)} = "${m.src}".${quoteIdent(k.parent)}`).join(' AND ')}`).join('');
    ms.forEach((m) => active.set(m.key, m.as));
    try {
      // First / Last: the engine takes the values in the order they were entered (the rowid of the table of values), the first / last that is not Null
      const cellRef = a.arg.k === 'id' ? stack[stack.length - 1]!.b.refs.get(a.arg) : undefined;
      if ((a.call === 'First' || a.call === 'Last') && cellRef?.kind === 'column' && cellRef.multi?.cell) {   // the cell itself: its values as text, in the order of entry
        const m = mentionOf(stack, a.arg)!, col = `"${ms[0]!.as}".${quoteIdent(m.field.values.value)}`, text = m.field.props.type === 'shortText' || m.field.props.type === 'longText';
        return cat(`(SELECT bc_cell(v) FROM (SELECT ${col} AS v FROM ${from} WHERE ${col} IS NOT NULL ORDER BY ${text ? `bc_okey(${col})` : col}, ${col}))`);
      }
      if (a.call === 'First' || a.call === 'Last') {
        const v = compileValue(a.arg, ctx(stack, true));
        return cat(`(SELECT `, v, ` FROM ${from} WHERE `, v, ` IS NOT NULL ORDER BY "${ms[0]!.as}".rowid${a.call === 'Last' ? ' DESC' : ''} LIMIT 1)`);
      }
      return cat(`(SELECT `, compileValue({ k: 'call', name: a.call, args: [a.arg] }, ctx(stack, true)), ` FROM ${from})`);
    } finally { ms.forEach((m) => active.delete(m.key)); }
  }

  function select(q: SelectQuery, qb: BoundQuery, outer: Level[], mode: Mode): F {
    const sel = qb.selects.get(q)!;
    const lvl: Level = { b: qb, sel, alias: new Map(sel.sources.map((s) => [s, `a${next++}`])), vals: new Map(), extra: [] };
    for (const j of sel.joins ?? []) lvl.vals.set(valuesKey(lvl.alias.get(j.src)!, j.field), `a${next++}`);
    const stack = [...outer, lvl];
    // WHERE and ON: a comparison of a `Field.Value` that the select list does not join asks the table of values (valuesWhere)
    const asks = sel.sources.some((s) => s.multi) || sel.outer === true;
    // The engine's rows: an aggregate query (no HAVING, no aggregate of a value) counts a record once a value that meets a comparison; a query that shows no field of any source
    // gives a row for each value too; a query that shows records asks each time (EXISTS), but for a join condition, which joins the table of values (the planner then searches
    // the other table's index) and keeps one row a record of the tables the select list names (DISTINCTROW, as Access does).
    const outIds = sel.columns.filter((c) => !c.hidden).flatMap((c) => idsOf(c.expr)).map((x) => qb.refs.get(x)).filter((r) => r?.kind === 'column' && r.depth === 0 && !r.multi?.value) as Extract<ResolvedRef, { kind: 'column' }>[];
    const aggRows = sel.grouped && !(q.having !== undefined && hasAggregate(q.having)) && !sel.perRecord?.length;
    const whereRows = aggRows || (!sel.grouped && outIds.length === 0);
    const where = q.where && asks ? valuesWhere(q.where, stack, whereRows) : q.where;
    const onMap = new Map<Expr, Expr>();
    const onOf = (on: Expr, inner = false): Expr => { let v = onMap.get(on); if (!v) { v = asks ? valuesWhere(on, stack, whereRows || (inner && !sel.grouped && outIds.length > 0), inner && !sel.grouped && outIds.length > 0 && !whereRows) : on; onMap.set(on, v); } return v; };
    const px = (e: Expr): Expr => perRecord(e, stack);
    const plain = ctx(stack, false);
    const grouped = ctx(stack, sel.grouped);
    // The order of an unsorted SELECT shows (1): a native conjunct against a constant gets no index (see nativeConjunct) and a pre-filter
    // is not emitted, so the rows come in the table's order, as with fastPath false (0.9.2); TOP n without a sort too. Where it
    // does not show (0: see the rule below; a HAVING: cond's default) the index serves.
    // Why not keep the index AND the order with `"a0".rowid IN (SELECT rowid FROM "T" WHERE N)`? Measured (1,000,000 rows, index on the
    // field, first 100 rows / count): rows always in rowid order on one table, but SQLite builds the whole list before the first row.
    // A criterion on 50 % of the rows: 1.6 s (unary plus: 0.2 ms, count 51 ms); 90 %: 9.6 s, count 7.7 s (plus 0.2 ms, 64 ms); the
    // pre-filter that way, 90 %: 18 s against 0.5 ms with none; and in an outer join the keyed form walked the join in another order
    // than the plus form. The plus form costs only on a selective criterion (0.01 %: 20 ms and a count of 71 ms, a scan, against 0.3 ms).
    // Kept with its index: a lone conjunct on one table that already gives the table's order (the AutoNumber key, `=`, Is Null: see `ordering`); a join key; a `=` constant in a join or on a unique key (see nativeConjunct).
    // THE RULE (one place): an index may serve a native conjunct only where NO part of the answer depends on the order the rows are read. Anywhere else
    // 0.9.2's order is the answer's, and 0.9.2 read the table's: First / Last, a floating sum or deviation, the text Min or Max keeps among equal texts or
    // dates, the text a group or a DISTINCT shows among equal ones (abc / ABC, 2025-3-5 / 2025-03-05), the tied rows of a sort (measured: they come in the
    // order read), a TOP n, the rows themselves. Free: a subquery (a set, or one value) and a totals query of whole numbers (Count, exact sums, Min and Max
    // of numbers, numeric keys): see orderFree. (perf/index-probe plugs a probe that keeps the index and the order at this one value.)
    // The plus stops an index SEARCH, not an index SCAN: where the order shows and one index holds every column the statement reads, the statement is made to read
    // the table too (see `uncoveredColumn` and `cover` below), else the rows come in that index's order.
    // 2: the VALUES depend on it (a group, a DISTINCT, a subquery: First over a correlated `x.g = T.g` read through an index (g, b) is another row): a comparison of two columns
    // loses its index too, but for a `=` the index of which lists the rows of one value in rowid order (a JOIN KEY between two tables of this level always keeps its index: 0.9.2 emitted it native, SCAN of the big table + SEARCH of the other, measured; a plus there is a nested scan); 1: only the rows' order shows (a join's order is not promised).
    const plus = orderFree(q, qb, sel, outer.length > 0) ? 0 : sel.grouped || q.groupBy.length || q.distinct || outer.length > 0 ? 2 : 1;

    // A join ON `text = text`: SQLite cannot index bc_* comparisons, so it would scan one side once per row of the other. The
    // ON compares keys instead (bc_gkey: texts compareText finds equal share it), and a side that is a column of a source
    // brings its key as a column `bcx_k<i>` SQLite finds through an index:
    // - a table BaseCraft made: joined to the field's temp key table (text-keys.ts: the key of each rowid, indexed, kept
    //   until the next write) in a subquery SQLite flattens, so both that index and the table's own serve;
    // - a saved query or derived table: computed in a subquery SQLite will not flatten (LIMIT), which it indexes itself;
    //   another tool's table (its rowid may be missing) the same way, when it is the later of two tables (its rowid kept).
    // The other side may be a text expression (Left([Word], 5)): its key is computed for the row. A Null key never equals:
    // Access's Null = x is Null, the row is out either way.
    // ponytail: a keyed table that is the Null-extended side of an outer join is not flattened: SQLite copies it for the
    // statement (no bc_* call, 130 ms for 170,000 rows); `rowid IN (SELECT rid FROM <key table> WHERE k = …)` if that shows.
    type Col = ResolvedRef & { kind: 'column' };
    /** A side of a keyed equality: a text column (`col`), else a text expression (`key`: its compiled key). */
    type Side = { col: Col; key?: undefined } | { col?: undefined; key: F };
    const keyed = new Map<BoundSource, Set<number>>();
    const srcOf = (c: Col) => sel.sources.find((x) => x.alias === c.alias)!;
    const colIndex = (s: BoundSource, field: string) => (s.kind === 'table' ? s.design!.fields.map((d) => d.name) : s.inner!.columns.map((d) => d.name)).findIndex((n) => sameName(n, field));
    const keyFor = (c: Col) => keyed.set(srcOf(c), (keyed.get(srcOf(c)) ?? new Set()).add(colIndex(srcOf(c), c.field)));
    /** A table BaseCraft made: a real rowid, never shadowed by a field (the designer refuses those names). */
    const own = (s: BoundSource): boolean => s.kind === 'table' && b.materialized?.has(s) !== true && !s.design!.fields.some((d) => d.props.external === true);   // a server's rows read for this run have no key table
    /** `x`'s source brings a key column: always, but another tool's table (copied with its rowid, as before) only facing an
     *  enclosing level's column or an earlier table: never an expression, which it would make it copy, rowid or not. */
    const brings = (x: Side, other: Side): boolean => {
      if (!x.col || x.col.depth > 0) return false; // an expression, an enclosing level's column: computed for the row
      const s = srcOf(x.col), o = other.col?.depth === 0 ? srcOf(other.col) : undefined;
      if (s.kind !== 'table' || own(s)) return true;
      return other.col !== undefined && (!o || (o.kind === 'table' && sel.sources.indexOf(s) > sel.sources.indexOf(o)));
    };
    /** The first `text = text` of a top-level And (the rest, through `cond`), or null: no fast path, none, or the rest holds
     *  a scalar subquery (bc_one) a false native conjunct would let SQLite skip. An ON compares a column of this level with
     *  another column, else with a text expression over columns; a WHERE (`correlated`), a column of this level with one of
     *  an enclosing level, inner side first. */
    const textKey = (e: Expr, correlated: boolean): { pair: [Side, Side]; rest: F | null } | null => {
      if (opts.fastPath === false) return null;
      const parts: Expr[] = [];
      const split = (x: Expr): void => { if (x.k === 'bin' && x.op === 'And') { split(x.l); split(x.r); } else parts.push(x); };
      split(e);
      const text = (x?: ResolvedRef): x is Col => x?.kind === 'column' && !x.multi && (x.type === 'shortText' || x.type === 'longText');
      const colOf = (x: Expr): Col | null => { const r = x.k === 'id' ? qb.refs.get(x) : undefined; return text(r) ? r : null; };
      /** A text or Null whatever the row (a concatenation, a function that returns a text), read from a column: a key to
       *  look up, where a constant is a criterion. Not a scalar subquery (bc_one), which may fail the statement. */
      const exprOf = (x: Expr): F | null => {
        // (a text `Field.Value` is one too: its key is looked up in the other side's index, the table of values has none on its value)
        const r = x.k === 'id' ? qb.refs.get(x) : undefined;
        const value = r?.kind === 'column' && r.multi?.value === true && r.depth === 0 && (r.type === 'shortText' || r.type === 'longText');
        if (!value && !(x.k === 'bin' && x.op === '&') && !(x.k === 'call' && TEXT_FUNCTIONS.has(x.name))) return null;
        const v = compileValue(x, plain);
        return /"a\d+"\./.test(v.sql) && !v.sql.includes('bc_one(') ? cat('bc_gkey(', v, ')') : null;
      };
      let pair: [Side, Side] | null = null;
      const find = (sideOf: (x: Expr) => Side | null): number => parts.findIndex((x) => {
        if (x.k !== 'bin' || x.op !== '=') return false;
        const l = sideOf(x.l), r = sideOf(x.r);
        if (!l || !r) return false;
        const [dl, dr] = [l.col?.depth, r.col?.depth];
        if (correlated) pair = dl === 0 && dr! > 0 ? [l, r] : dr === 0 && dl! > 0 ? [r, l] : null;
        else pair = dl === 0 || dr === 0 ? [l, r] : null;
        return pair !== null && (brings(pair[0], pair[1]) || brings(pair[1], pair[0]));
      });
      const colSide = (x: Expr): Side | null => { const col = colOf(x); return col && { col }; };
      let at = find(colSide);
      // no two columns: a column and an expression (never both expressions: neither side would have an index)
      if (at < 0 && !correlated) at = find((x) => colSide(x) ?? ((key) => key && { key })(exprOf(x)));
      if (at < 0) return null;
      const others = parts.filter((_, k) => k !== at);
      const rest = others.length ? cond(others.reduce((l, r): Expr => ({ k: 'bin', op: 'And', l, r })), stack, plain, plus) : null;
      if (rest?.sql.includes('bc_one(')) return null;
      const [l, r] = pair!;
      if (brings(l, r)) keyFor(l.col!);
      if (brings(r, l)) keyFor(r.col!);
      return { pair: pair!, rest };
    };
    const joins = new Map<Expr, ReturnType<typeof textKey>>(); // by ON: textKey compiles the rest, once
    const keyOf = (x: Side): F => {
      if (x.key) return x.key;
      const s = x.col.depth === 0 ? srcOf(x.col) : undefined; // an enclosing level's column: computed for the row
      if (!s || !keyed.get(s)?.has(colIndex(s, x.col.field))) return cat('bc_gkey(', column(stack, x.col), ')');
      return { sql: `"${lvl.alias.get(s)}"."bcx_k${colIndex(s, x.col.field)}"`, params: [] };
    };
    const scanJoins = (x: FromItem): void => {
      if (x.k !== 'join') return;
      scanJoins(x.l); scanJoins(x.r);
      joins.set(x.on, textKey(onOf(x.on, x.kind === 'inner'), false));
    };
    q.from.forEach(scanJoins);
    // a correlated subquery's WHERE `inner text = outer text` (Exists, a scalar or In subquery): the inner side keyed the same
    // way, each outer row looks its key up
    const whereKey = where && outer.length ? textKey(where, true) : null;
    // THE COVERED READ (the other half of the rule of `plus`; see uncoveredColumn): where the order shows, over one table alone, a statement that an index could answer alone reads one column that none holds,
    // or (every column in an index) the table NOT INDEXED, unless a conjunct kept its index (its search gives the table's order). Not covered: the statement is the one without this.
    const only = sel.sources[0];
    let cover: string | null | undefined, notIndexed = false;
    if (plus >= 1 && !(opts.answerIgnoresOrder && qb === b && outer.length === 0 && !sel.grouped && !q.groupBy.length) && !mode.pin && !asks && sel.sources.length === 1 && !sel.joins?.length && !sel.perRecord?.length && q.from.length === 1 && q.from[0].k !== 'join' && only.kind === 'table' && !keyed.has(only) && b.materialized?.has(only) !== true) {
      const read = new Set<string>();
      for (const r of qb.refs.values()) if (r.kind === 'column' && r.src === only && !r.multi) read.add(r.field);
      cover = uncoveredColumn(only.design!, read);
    }
    const whereOf = (): F | null => mode.pin ? cat(mode.pin.flatMap(recordCols).map((c) => `${c} IS ?`).join(' AND ')) : where ? (whereKey ? cat(keyOf(whereKey.pair[0]), ' = ', keyOf(whereKey.pair[1]), ...(whereKey.rest ? [' AND ', whereKey.rest] : [])) : cond(where, stack, plain, plus)) : null;
    const kept0 = keptIndex;
    const early = cover !== undefined ? whereOf() : undefined;   // a table alone: its FROM numbers no alias, so the WHERE may be compiled first (the SQL of a statement not covered stays as it was)
    if (cover === null && keptIndex === kept0) notIndexed = true;
    const guard = typeof cover === 'string' ? `typeof("${lvl.alias.get(only)}".${quoteIdent(cover)}) IS NOT NULL` : '';
    const tick = opts.tick && sel.sources.length ? `bc_tick(${sel.sources.map((s) => (s.kind === 'table' ? `"${lvl.alias.get(s)}".${keyed.has(s) ? '"bcx_rowid"' : rid(s)}` : `"${lvl.alias.get(s)}"."c0"`)).join(', ')})` : '';   // first, and one column of every source: the innermost loop evaluates it for each row it scans
    const whereSql = (): F | '' => { const c = early !== undefined ? early : whereOf(); if (tick) return cat(' WHERE ', tick, c ? cat(' AND (', c, ')') : '', guard ? ' AND ' + guard : ''); return guard ? cat(' WHERE ', c ? cat('(', c, ') AND ') : '', guard) : c ? cat(' WHERE ', c) : ''; };

    let i = 0; // sources in binding order: joins flattened left to right
    const fromItem = (x: FromItem): F => {
      if (x.k === 'join') {
        const l = fromItem(x.l); // before the right side: `i` follows the binding order
        const r = x.r.k === 'join' ? cat('(', fromItem(x.r), ')') : fromItem(x.r);
        const tj = joins.get(x.on);
        const on = tj ? cat(keyOf(tj.pair[0]), ' = ', keyOf(tj.pair[1]), ...(tj.rest ? [' AND ', tj.rest] : [])) : cond(onOf(x.on, x.kind === 'inner'), stack, plain, plus);
        return cat(l, ` ${x.kind.toUpperCase()} JOIN `, r, ' ON ', on);
      }
      const s = sel.sources[i++];
      return withValues(s, source(s));
    };
    /** The table of values of each `Field.Value` of `s` that this SELECT joins, left-joined on the parent's key (a record without values keeps its row, Null). */
    const withValues = (s: BoundSource, f: F): F => {
      const sa = lvl.alias.get(s)!;
      const js = [...(sel.joins ?? []).filter((j) => j.src === s).map((j) => ({ field: j.field, alias: lvl.vals.get(valuesKey(sa, j.field))! })), ...lvl.extra.filter((x) => x.src === sa)];
      if (!js.length) return f;
      return cat('(', f, ...js.map((j) => ` LEFT JOIN ${quoteIdent(j.field.values.table)} AS "${j.alias}" ON ${
        j.field.values.keys.map((k) => `"${j.alias}".${quoteIdent(k.child)} = "${sa}".${quoteIdent(k.parent)}`).join(' AND ')}`), ')');
    };
    // DISTINCTROW over a saved query or a derived table that is a plain SELECT of tables: its records are those of the tables behind the columns the select list names
    // (measured: a saved query of A joined to B, naming A's field, counts the records of A), so it hands them out as `bcx_r…` columns
    const behind = (s: BoundSource): BoundSource[] | null => {
      if (mode.rows || mode.pin) return recordsOf(s);   // an UPDATE's rows: every record the saved query's row is made of
      const ib = s.inner, ibody = ib?.query.body;
      if (!q.distinctRow || sel.grouped || s.kind === 'table' || !ib || ibody?.k !== 'select' || ibody.distinct || ibody.top !== undefined || ibody.groupBy.length || ibody.into !== undefined) return null;
      const isel = ib.selects.get(ibody);
      if (!isel || isel.grouped || isel.sources.some((x) => x.kind !== 'table' || x.source !== LOCAL_SOURCE)) return null;
      const names = outIds.filter((r) => r.src === s).map((r) => r.field.toLowerCase());
      const tabs = new Set<BoundSource>();
      for (const c of isel.columns) if (names.includes(c.name.toLowerCase())) for (const id of idsOf(c.expr)) { const r = ib.refs.get(id); if (r?.kind === 'column' && r.depth === 0) tabs.add(r.src); }
      return tabs.size ? [...tabs] : null;
    };
    const numbered = (s: BoundSource): boolean => q.distinctRow === true && !sel.grouped && s.kind !== 'table' && !mode.rows && !mode.pin && behind(s) === null;
    const source = (s: BoundSource): F => {
      const as = ` AS "${lvl.alias.get(s)}"`;
      const keys = [...(keyed.get(s) ?? [])];
      const keyCols = keys.map((k) => `bc_gkey("${s.kind === 'table' ? s.design!.fields[k].name.replace(/"/g, '""') : `c${k}`}") AS "bcx_k${k}"`).join(', ');
      if (s.kind === 'table') {
        const table = tableOf(s);
        if (!keys.length) return cat(table, as, notIndexed ? ' NOT INDEXED' : '');
        if (!own(s)) return cat(`(SELECT rowid AS "bcx_rowid", *, ${keyCols} FROM ${table} LIMIT -1)`, as);
        const key = (k: number) => `temp.${quoteIdent(textKeyTable(s.design!.name, s.design!.fields[k].name, mixedRun && s.source !== LOCAL_SOURCE ? schemaOf(s.source!) : undefined))} AS k${k} ON k${k}.rid = t.rowid`;
        return cat(`(SELECT t.rowid AS "bcx_rowid", t.*, ${keys.map((k) => `k${k}.k AS "bcx_k${k}"`).join(', ')} FROM ${table} AS t${keys.map((k) => ` JOIN ${key(k)}`).join('')})`, as);
      }
      const bh = behind(s);
      // an UPDATE's rows: the sources of the saved query's own SELECT (a query it reads hands out its records in turn)
      const direct = bh && (mode.rows || mode.pin) ? s.inner!.selects.get(s.inner!.query.body as SelectQuery)!.sources : bh;
      const inner = body(s.inner!, { rowid: mode.rowid, encoded: false, ...(bh && { key: s.inner!.updatable ? s.inner!.keyAlias : direct![0]!.alias, rows: direct!.map((x) => x.alias) }) });
      // DISTINCTROW over a saved query that is no plain SELECT of tables (totals, DISTINCT, UNION…): a record is a row of its result (measured), numbered here
      const rows = numbered(s) ? cat('SELECT row_number() OVER () AS "bcx_n", * FROM (', inner, ')') : inner;
      return keys.length ? cat(`(SELECT *, ${keyCols} FROM (`, rows, ') LIMIT -1)', as) : cat('(', rows, ')', as);
    };
    if (mode.locate) { // a locator: the rowid of each of these sources, on the row whose first one has rowid ?
      const at = (a: string) => { const s = sel.sources.find((x) => x.alias === a)!; return `"${lvl.alias.get(s)}".${keyed.has(s) ? '"bcx_rowid"' : rid(s)}`; };
      const from = list(q.from.map(fromItem));
      return cat('SELECT ', mode.locate.map((a, k) => `${at(a)} AS "bcx_r${k}"`).join(', '), ' FROM ', from, ` WHERE ${at(mode.by ?? mode.locate[0])} = ?`);
    }
    const cols = sel.columns.map((col, k): F => {
      if (col.multi) return { sql: `NULL AS "c${k}"`, params: [] };   // a multivalued column holds no value here: the page reads them by the keys that follow
      const r = col.expr.k === 'id' ? qb.refs.get(col.expr) : undefined;
      const v = mode.encoded ? compileValue(px(col.expr), grouped)
        : r?.kind === 'column' ? column(stack, r) // a field: its stored value, raw
          : outSql(compileValue(px(col.expr), grouped), (qb.columns[k]?.type === 'shortText' || qb.columns[k]?.type === 'longText') && col.expr.k === 'call' && MIXED.has(col.expr.name) ? grouped.locale : undefined,
            col.expr.k === 'call' ? mergedType(col.expr, qb) : undefined);
      return cat(v, ` AS "c${k}"`);
    });
    if (mode.rowid || mode.key !== undefined) {
      // the key (many-most) table's rowid, at every level (B4 R3: a join is written through it)
      const key = mode.key ?? qb.keyAlias;
      const s = sel.sources.find((x) => x.alias === key) ?? sel.sources[0];
      const ownId = `"${lvl.alias.get(s)}".${s.kind === 'table' && !keyed.has(s) ? rid(s) : '"bcx_rowid"'}`;
      // a row of an outer join with no record of the key table is told by the first record it has: "~<plan table>:<rowid>" (a datasheet edit of it writes that record, or makes the key record)
      const plan = qb.writeLevel === qb && qb.writePlan && qb.writePlan.length > 1 && s.alias === qb.writePlan[0]!.alias ? qb.writePlan : undefined;
      const idOf = (a: string): string => { const x = sel.sources.find((y) => y.alias === a)!; return `"${lvl.alias.get(x)}".${keyed.has(x) ? '"bcx_rowid"' : rid(x)}`; };
      const hasId = (a: string): boolean => { const x = sel.sources.find((y) => y.alias === a)!; return keyed.has(x) || own(x); };   // another tool's table may have no rowid to name
      const ref = plan ? `CASE WHEN ${ownId} IS NOT NULL THEN ${ownId}${plan.slice(1).filter((w) => hasId(w.alias)).map((w) => ` WHEN ${idOf(w.alias)} IS NOT NULL THEN '~${plan.indexOf(w)}:' || ${idOf(w.alias)}`).join('')} END` : ownId;
      cols.unshift({ sql: `${ref} AS "bcx_rowid"`, params: [] });
    }
    // an UPDATE over a join (updateRows): the rowid of each source on the row, to find the row again; `pin`: only the row with these rowids, a Null one for a record the row has none of (the values read live)
    const rowOf = (a: string): string => { const s = sel.sources.find((x) => x.alias === a)!; return `"${lvl.alias.get(s)}".${keyed.has(s) ? '"bcx_rowid"' : rid(s)}`; };
    /** The columns that hold the records of source `a`: its rowid, or those of the records a saved query's row is made of. */
    const recordCols = (a: string): string[] => { const s = sel.sources.find((x) => x.alias === a)!; return s.kind === 'table' ? [rowOf(a)] : behind(s)!.map((_, j) => `"${lvl.alias.get(s)}"."bcx_r${j}"`); };
    if (mode.rows) mode.rows.flatMap(recordCols).forEach((c, k) => cols.splice(1 + k, 0, { sql: `${c} AS "bcx_r${k}"`, params: [] }));
    const gkeys = (es: Expr[]): F[] => es.map((e) => cat('bc_gkey(', compileValue(e, plain), ')'));
    // one row a record of the tables the select list names, once the table of values is joined by a comparison (see above)
    const named = new Set(outIds.map((r) => r.src));
    const dedupe: F[] = !sel.grouped && !q.distinct && lvl.extra.length > 0 && outIds.length > 0 && (lvl.dupes === true || sel.sources.some((x) => x.kind === 'table' && !named.has(x)))
      ? [...new Set(outIds.map((r) => r.src))].filter((x) => x.kind === 'table').map((x) => ({ sql: `"${lvl.alias.get(x)}".${keyed.has(x) ? '"bcx_rowid"' : rid(x)}`, params: [] })).concat([...lvl.vals.values()].map((a) => ({ sql: `"${a}".rowid`, params: [] }))) : [];
    // DISTINCTROW (Access, measured with DAO): one row for each combination of records of the sources the select list names. No effect when it names
    // every source, one source only, none (constants), or on a totals query. A null-extended record is one combination; a record is its rowid, a
    // derived or saved query's row its values (a totals or DISTINCT source has no record behind it).
    const rowKeys = (x: BoundSource): F[] => x.kind === 'table'
      ? [{ sql: `"${lvl.alias.get(x)}".${keyed.has(x) ? '"bcx_rowid"' : rid(x)}`, params: [] }]
      : behind(x)?.map((_, k) => ({ sql: `"${lvl.alias.get(x)}"."bcx_r${k}"`, params: [] }))
        ?? [{ sql: `"${lvl.alias.get(x)}"."bcx_n"`, params: [] }];
    // a select list of constants over tables separated by commas (measured): the tables WHERE and ORDER BY use, else the last table; over an explicit JOIN every combination stays
    const drNamed = (): Set<BoundSource> => {
      if (named.size > 0 || q.from.length < 2 || q.from.some((x) => x.k === 'join')) return named;
      const used = new Set([q.where, ...q.orderBy.map((o) => o.e)].flatMap((e) => (e ? idsOf(e) : [])).map((x) => qb.refs.get(x)).flatMap((r) => (r?.kind === 'column' && r.depth === 0 ? [r.src] : [])));
      return used.size ? used : new Set([sel.sources[sel.sources.length - 1]!]);
    };
    const dn = q.distinctRow && !sel.grouped ? drNamed() : named;
    // A source with no record behind it because its rows are made (a totals, DISTINCT or UNION query): a record is a row of its result while the others only multiply it
    // (a cross join, `FROM Q, B`); once a condition joins it (ON, WHERE), or a second such source is there, every row of the join stays (DAO, 2026-12-09)
    const recordless = (x: BoundSource): boolean => {
      const ib = x.inner, ibody = ib?.query.body;
      return x.kind !== 'table' && !!ib && (ibody?.k !== 'select' || ibody.distinct || ib.selects.get(ibody)?.grouped === true);
    };
    const made = sel.sources.filter(recordless).length;
    const keepAll = made > 1 || (made > 0 && (q.where !== undefined || q.from.some((x) => x.k === 'join')));
    const drKeys: F[] = q.distinctRow && !sel.grouped && !keepAll && dn.size > 0 && dn.size < sel.sources.length ? sel.sources.filter((x) => dn.has(x)).flatMap(rowKeys) : [];
    const groupBy = q.groupBy.length ? gkeys(q.groupBy) : q.distinct && !sel.grouped ? gkeys(sel.columns.map((c) => c.expr)) : [...drKeys, ...dedupe];
    const order = q.orderBy.map((o) => ({ x: compileValue(px(o.e), grouped), dir: o.dir }));
    const dedup = q.distinct && sel.grouped; // DISTINCT after the groups: on the output columns
    const ranked = q.top !== undefined && (order.length > 0 || q.top.percent);
    const wrapped = dedup || ranked;
    // a wrapped SELECT orders by hidden key columns, the only ones its outer level sees
    const hidden = wrapped ? order.flatMap((o, k) => [cat('bc_skey(', o.x, `) AS "bcx_s${k}"`), cat('bc_gkey(', o.x, `) AS "bcx_o${k}"`)]) : [];
    const core = cat(
      'SELECT ', list([...cols, ...hidden]),
      q.from.length ? cat(' FROM ', list(q.from.map(fromItem))) : '',
      whereSql(),
      groupBy.length ? cat(' GROUP BY ', list(groupBy)) : '',
      q.having ? cat(' HAVING ', cond(px(q.having), stack, grouped, 0, false)) : '',
    );
    const limit = (sql: string): F => ({ sql, params: [q.top!.n] });
    if (!wrapped) {
      return cat(core, order.length ? cat(' ORDER BY ', list(order.map((o) => sortKeys(o.x, o.dir)))) : '', q.top ? cat(' LIMIT ', limit('?')) : '');
    }
    const keys = order.map((o, k) => `"bcx_s${k}" ${dirOf(o.dir)} ${nulls(o.dir)}, "bcx_o${k}" ${dirOf(o.dir)}`).join(', ');
    const out = [...(mode.rowid || mode.key !== undefined ? ['"bcx_rowid"'] : []), ...(mode.rows ?? []).flatMap(recordCols).map((_, k) => `"bcx_r${k}"`), ...sel.columns.map((_, k) => `"c${k}"`)].join(', ');
    const distinct = dedup ? ` GROUP BY ${sel.columns.map((_, k) => `bc_gkey("c${k}")`).join(', ')}` : '';
    if (!ranked) return cat(`SELECT ${out} FROM (`, core, `)${distinct}`, keys ? ` ORDER BY ${keys}` : '', q.top ? cat(' LIMIT ', limit('?')) : '');
    // window functions run after GROUP BY: rank and count the distinct rows
    const rank = keys ? `rank() OVER (ORDER BY ${keys})` : 'row_number() OVER ()';
    return cat(`SELECT ${out} FROM (SELECT *, ${rank} AS "bcx_rank", count(*) OVER () AS "bcx_n" FROM (`, core, `)${distinct}) WHERE "bcx_rank" <= `,
      limit(q.top!.percent ? '("bcx_n" * ? + 99) / 100' : '?'), ' ORDER BY "bcx_rank"');
  }

  /** The SELECT or UNION of `qb` (the query, a saved source or a derived table: never correlated, so a fresh stack). */
  function body(qb: BoundQuery, mode: Mode): F {
    const q = qb.query.body;
    if (q.k === 'select') return select(q, qb, [], mode);
    if (q.k !== 'union') throw new Error('bc:notSelectQuery');
    // each part in its own SELECT (a compound member takes no ORDER BY or LIMIT); UNION is a deduplicated UNION ALL. Left
    // to right, a UNION dedups every part before it: one GROUP BY up to the last UNION, the UNION ALL parts after it appended.
    const part = (p: SelectQuery): F => cat('SELECT * FROM (', select(p, qb, [], { rowid: false, encoded: mode.encoded }), ')');
    const all = (ps: SelectQuery[]): F => cat(...ps.flatMap((p, k) => (k ? [' UNION ALL ', part(p)] : [part(p)])));
    const last = q.all.lastIndexOf(false) + 1; // the last part a UNION reaches; 0: none
    // a column every deduped part gives as a raw stored integer groups natively (bc_gkey would return it unchanged)
    const int = (p: SelectQuery, k: number): boolean => {
      const sel = qb.selects.get(p)!, r = qb.refs.get(sel.columns[k].expr);
      return r?.kind === 'column' && r.depth === 0 && storedInt(sel, r, b.materialized);
    };
    const head = q.parts.slice(0, last + 1), tail = q.parts.slice(last + 1);
    const dedup = qb.columns.map((_, k) => (!mode.encoded && head.every((p) => int(p, k)) ? `"c${k}"` : `bc_gkey("c${k}")`)).join(', ');
    let rel = last ? cat('SELECT * FROM (', all(head), `) GROUP BY ${dedup}`) : all(head);
    if (tail.length) rel = cat(rel, ' UNION ALL ', all(tail));
    if (!q.orderBy.length) return rel;
    // ORDER BY names output columns
    const c: SqlCompileCtx = {
      fields: [], locale: opts.locale,
      ref: (node) => {
        const r = qb.refs.get(node as Expr);
        if (r?.kind === 'param') return param(r.name);
        return r?.kind === 'output' ? { sql: `"c${r.index}"`, params: [], type: mode.encoded ? null : qb.columns[r.index].type } : null;
      },
      member: (node) => paramOf(qb, node),
    };
    return cat('SELECT * FROM (', rel, ') ORDER BY ', list(q.orderBy.map((o) => sortKeys(compileValue(o.e, c), o.dir))));
  }

  return { select, body };
}

/**
 * The rows an action query writes, as one authorised SELECT of encoded values (decoded by the caller, each converted as its
 * target field stores it); `target`: the table written. Same errors as compileSelect; Error('bc:invalidArgument') for a
 * SELECT or UNION.
 * - DELETE: `"bcx_rowid"` of the target, one row per joined row (the caller keeps each rowid once);
 * - UPDATE: `"bcx_rowid"`, then the SET values in their order (the first row of a rowid wins);
 * - INSERT … SELECT, SELECT … INTO: the SELECT's columns; INSERT … VALUES: one row of the values.
 */
export function compileAction(b: BoundQuery, values: Record<string, SqlValue>, opts: CompileOptions): { select: CompiledSelect; target: string } {
  const { q, target, mode } = actionSelect(b);
  const keyed = mode === 'update' || mode === 'delete';
  const viaQuery = keyed && b.sources.some((x) => x.alias === b.keyAlias && x.kind !== 'table');   // the target is a column of a saved query: its rowid is read through the query's records
  const select = compiler(b, values, opts).select(q, b, [], { rowid: false, encoded: true, ...(keyed && { key: b.keyAlias }), ...(viaQuery && { rows: [b.keyAlias!] }) });
  return { select: { ...select, hasRowid: keyed }, target };
}

/**
 * An UPDATE over a join, run as Access does (measured with DAO): the join's rows are read once (`snap`: the target's rowid, then the rowid of each
 * source in `aliases`, then the SET values), and each row is then applied in turn, its SET values read again from the records as they now are
 * (`pinned`, given the rowids of the row after its own): a total that adds up its children (SET P.Total = P.Total + C.Qty) reads the total the
 * row before left. null when a source is not a table of this base (a saved query has no record to find again).
 */
/** The records whose passes an UPDATE over outer joins runs from the last record to the first (DAO, measured 2026-12-09): each null-extended side whose link field has no index reverses the order (A LEFT JOIN B SET A.x = B.v
 *  ends on the first child's value); a link with an index (an index, a key, an enforced relationship whose FIRST field is a link field) keeps it first to last, as an inner join does, and so does a join whose WHERE reads
 *  the source (the UPDATE's or a saved query's own). A saved query that is a join reverses once more as a whole (its rows have no index): the passes of a record under two reversals run first to last again.
 *  `relation(source, field)`: the field is the first of an index of the table (the key, a unique or other index, as the file holds them) or of an enforced relationship. */
function nullExtended(b: BoundQuery, body: { from: FromItem; where?: Expr }, relation: (src: BoundSource, field: string) => boolean): Set<BoundSource> {
  const hit = new Set<BoundSource>(), links = new Map<BoundSource, Set<string>>(), flips = new Map<BoundSource, number>();
  const leaf = (r: ResolvedRef | undefined): { src: BoundSource; field: string } | null => r?.kind !== 'column' || r.depth !== 0 ? null : r.src.kind === 'table' ? { src: r.src, field: r.field } : writeTarget(r.src, r.field);
  const read = (e: Expr | undefined, refs: Map<Expr, ResolvedRef>, into: (t: { src: BoundSource; field: string }) => void): void => { if (e) for (const x of idsOf(e)) { const t = leaf(refs.get(x)); if (t) into(t); } };
  const scan = (from: FromItem, where: Expr | undefined, sources: BoundSource[], refs: Map<Expr, ResolvedRef>): void => {
    read(where, refs, (t) => hit.add(t.src));
    const go = (f: FromItem): void => {
      if (f.k === 'join') { read(f.on, refs, (t) => (links.get(t.src) ?? links.set(t.src, new Set()).get(t.src)!).add(t.field.toLowerCase())); go(f.l); go(f.r); return; }
      if (f.k !== 'source') return;
      const ib = sources.find((x) => sameName(x.alias, f.alias ?? f.name))?.inner, ibody = ib?.query.body;
      if (ib && ibody?.k === 'select') { const sel = ib.selects.get(ibody); if (sel) ibody.from.forEach((g) => scan(g, ibody.where, sel.sources, ib.refs)); }
    };
    go(from);
  };
  scan(body.from, body.where, b.sources, b.refs);
  const indexed = (x: BoundSource): boolean => [...(links.get(x) ?? [])].some((f) => x.design !== undefined && relation(x, f));
  const walk = (f: FromItem, sources: BoundSource[], e: boolean, n: number): void => {
    if (f.k === 'join') { walk(f.l, sources, e || f.kind === 'right', n); walk(f.r, sources, e || f.kind === 'left', n); return; }
    if (f.k !== 'source') return;
    const s = sources.find((x) => sameName(x.alias, f.alias ?? f.name));
    if (!s) return;
    const recs = s.kind === 'table' ? [s] : recordsOf(s) ?? [];
    const ee = e && !recs.some((x) => hit.has(x));
    if (s.kind === 'table') { flips.set(s, n + (ee && !indexed(s) ? 1 : 0)); return; }
    const ibody = s.inner?.query.body, sel = ibody?.k === 'select' ? s.inner!.selects.get(ibody) : undefined;
    const joined = recs.length > 1 && ee;   // a join's rows have no index: one more reversal for the whole of them
    if (ibody?.k === 'select' && sel) ibody.from.forEach((g) => walk(g, sel.sources, joined ? false : ee, n + (joined ? 1 : 0)));
  };
  walk(body.from, b.sources, false, 0);
  return new Set([...flips].filter(([, n]) => n % 2 === 1).map(([x]) => x));
}

export function compileUpdateRows(b: BoundQuery, values: Record<string, SqlValue>, opts: CompileOptions, relation: (src: BoundSource, field: string) => boolean = () => false): { snap: CompiledSelect; pinned: CompiledSelect; aliases: string[]; parts: { alias: number; table: string; src: BoundSource; desc: boolean }[] } | null {
  if (b.query.body.k !== 'update') return null;
  const parts: { alias: number; table: string; src: BoundSource; desc: boolean }[] = [];
  const ext = nullExtended(b, b.query.body, relation);
  for (const [i, s] of b.sources.entries()) {
    const r = s.kind === 'table' ? [s] : recordsOf(s);   // read where the caller put them: the front-end, one linked file, or temp copies
    if (!r) return null;
    for (const x of r) parts.push({ alias: i, table: x.design!.name.toLowerCase(), src: x, desc: ext.has(x) });
  }
  const aliases = b.sources.map((s) => s.alias);
  const a = actionSelect(b);
  const snap = compiler(b, values, opts).select(a.q, b, [], { rowid: false, encoded: true, key: b.keyAlias, rows: aliases });
  const p = actionSelect(b, { noWhere: true });
  const pinned = compiler(b, values, opts).select(p.q, b, [], { rowid: false, encoded: true, pin: aliases });
  return { snap: { ...snap, hasRowid: true }, pinned: { ...pinned, hasRowid: false }, aliases, parts };
}
