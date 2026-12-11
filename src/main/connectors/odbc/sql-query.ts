// ODBC generator of whole reads, on sqlserver/sql-query.ts's shape. Pure: no import of the helper. A bound SELECT or UNION and a
// page request become two statements over one derived table `q`: its columns c0…cn, the query's own ORDER BY keys o0… (a derived
// table loses its order) and the key columns k0…; the outer select filters, counts and orders it. ODBC has no LIMIT/OFFSET: the
// driver pages on one cursor, skipping rows to an offset (helper `fetch` with `skip`). Values are `?` parameters, but a select list
// (and the GROUP BY that must repeat it) writes literals: Pervasive takes no parameter there. Text groups, DISTINCTs and UNIONs as
// the server compares it (Pervasive: with case), as on PostgreSQL.
import type { Expr } from '../../../shared/expr/ast';
import { sameName } from '../../../shared/field-types';
import type { FromItem, SelectQuery } from '../../../shared/query/ast';
import { exprType, type BoundQuery, type BoundSelect, type BoundSource, type ResolvedRef } from '../../../shared/query/bind';
import type { ReadRequest } from '../connector';
import type { OdbcProfile } from './dialects';
import { odbcCheck, odbcCondition, odbcIdent, odbcOrderKeys, odbcSortKeys, odbcValue, paramTypeOf, type OdbcExprCtx, type OdbcFrag, type OdbcParam, type OdbcSortKey } from './sql-expr';

/** The statements of a read: `rows` (no paging: the driver skips to an offset) and `count`, both taking `params`. Output: c0…cn,
 *  then with `refs` k0…km; `keys`: the key table's key column names (none without `refs`). No row version: a write compares the
 *  values it read (conflict 'values').
 *  bc:serverNotSupported|crosstab|topPercent|actionQuery|other|odbc, bc:serverFunction|…|odbc, bc:missingParameter||<name>. */
export interface OdbcPlan { rows: string; count: string; params: OdbcParam[]; columns: number; keys: string[] }

const refuse = (feature: string): never => { throw new Error(`bc:serverNotSupported|${feature}|odbc`); };
const invalid = (): never => { throw new Error('bc:invalidArgument'); };
type F = OdbcFrag;
function cat(...xs: (string | F)[]): F {
  const params: OdbcParam[] = [];
  let sql = '';
  for (const x of xs) {
    if (typeof x === 'string') sql += x;
    else { sql += x.sql; params.push(...x.params); }
  }
  return { sql, params };
}
const list = (xs: F[], sep = ', '): F => cat(...xs.flatMap((x, i) => (i ? [sep, x] : [x])));
/** Every key of an ORDER BY first, the exact texts after. */
const orderKeys = (order: { keys: OdbcSortKey[]; exact?: OdbcSortKey }[]) => [...order.flatMap((k) => k.keys), ...order.flatMap((k) => (k.exact ? [k.exact] : []))];

/** The SELECT being written, with the alias of each of its sources. */
interface Level { b: BoundQuery; sel: BoundSelect; alias: Map<BoundSource, string> }
/** `raw`: a field selected as stored, not as a value (a Yes/No stays as the server keeps it); `order`: the directions of the hidden
 *  keys o0… (the top level only); `keys`: k0…, through the key source; `inline`: inside a select list, every value a literal. */
interface Mode { raw: boolean; order?: string[]; keys: boolean; inline: boolean }

export function odbcPlan(r: ReadRequest, profile: OdbcProfile): OdbcPlan {
  const b = r.query, top = b.query.body;
  if (b.crosstab && !b.crosstab.expanded) refuse('crosstab');
  if (top.k !== 'union' && (top.k !== 'select' || top.into !== undefined)) refuse('actionQuery');
  const id = (name: string) => odbcIdent(name, profile);
  let next = 0; // source aliases, unique in the statement: a correlated subquery names the enclosing ones
  let outerJoin = false; // somewhere in the statement: a key may then be Null on many rows

  const param = (qb: BoundQuery, name: string) => {
    const key = Object.keys(r.values).find((k) => sameName(k, name));
    if (key === undefined) throw new Error(`bc:missingParameter||${name}`);
    const p = qb.params.find((x) => sameName(x.name, name)), type = paramTypeOf(p?.type, p?.props);
    const v = r.values[key]!;
    const value = type === 'timestamp' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v} 00:00:00` : v;
    return { sql: '?', type: p?.type ?? null, params: [{ value, type }], param: true as const };
  };
  const tableSql = (s: BoundSource): string => {
    const t = r.tables(s.name);
    return `${t.schema !== undefined ? `${id(t.schema)}.` : ''}${id(t.remote)}`;
  };
  const column = (stack: Level[], c: Extract<ResolvedRef, { kind: 'column' }>): string => {
    const l = stack[stack.length - 1 - c.depth]!;
    const s = l.sel.sources.find((x) => x.alias === c.alias)!;
    const a = l.alias.get(s)!;
    return `${a}.${s.kind === 'table' ? id(c.field) : id(`c${s.inner!.columns.findIndex((x) => x.name === c.field)}`)}`;
  };
  /** The key fields of `qb`'s key source (a table's, or through a saved or derived query), [] when it has none. */
  const keysOf = (qb: BoundQuery): string[] => {
    const s = qb.keyAlias === undefined ? undefined : qb.sources.find((x) => x.alias === qb.keyAlias);
    return !s ? [] : s.kind === 'table' ? r.tables(s.name).key : keysOf(s.inner!);
  };

  const ctx = (stack: Level[], inline: boolean): OdbcExprCtx => {
    const lvl = stack[stack.length - 1]!;
    const c: OdbcExprCtx = {
      resolve: (e) => {
        const ref = lvl.b.refs.get(e);
        if (ref?.kind === 'param') return param(lvl.b, ref.name);
        if (ref?.kind === 'column') return { sql: column(stack, ref), type: ref.type, props: ref.props };
        if (ref?.kind !== 'output') return invalid();
        const col = lvl.sel.columns[ref.index]!, v = odbcValue(col.expr, c); // an alias of the same SELECT: its expression
        return { sql: `(${v.sql})`, type: col.type, params: v.params };
      },
      typeOf: (e) => exprType(e, lvl.b),
      subquery: (q) => select(q, lvl.b, stack, { raw: false, keys: false, inline }),
      now: r.now, profile, inline,
    };
    return c;
  };

  function select(q: SelectQuery, qb: BoundQuery, outer: Level[], m: Mode): F {
    if (q.top?.percent) refuse('topPercent');
    const sel = qb.selects.get(q)!;
    const lvl: Level = { b: qb, sel, alias: new Map(sel.sources.map((s) => [s, `a${next++}`])) };
    const stack = [...outer, lvl], c = ctx(stack, m.inline), lit = ctx(stack, true);
    const keyed = m.keys ? sel.sources.find((x) => x.alias === qb.keyAlias) : undefined;
    let i = 0; // sources in binding order: joins flattened left to right
    const fromItem = (x: FromItem): F => {
      if (x.k === 'join') {
        if (x.kind !== 'inner') outerJoin = true;
        const l = fromItem(x.l);
        const rr = x.r.k === 'join' ? cat('(', fromItem(x.r), ')') : fromItem(x.r);
        return cat(l, ` ${x.kind.toUpperCase()} JOIN `, rr, ' ON ', odbcCondition(x.on, c));
      }
      const s = sel.sources[i++]!, as = ` AS ${lvl.alias.get(s)}`;
      if (s.kind === 'table') return cat(tableSql(s), as);
      return cat('(', body(s.inner!, { raw: true, keys: s === keyed, inline: m.inline }), ')', as);
    };
    /** A field as stored, else the value, a literal. */
    const item = (e: Expr, raw: boolean): F => {
      const ref = e.k === 'id' ? qb.refs.get(e) : undefined;
      return raw && ref?.kind === 'column' ? { sql: column(stack, ref), params: [] } : odbcValue(e, lit);
    };
    const from = q.from.length ? cat(' FROM ', list(q.from.map(fromItem))) : '';
    const cols = sel.columns.map((col, k) => cat(item(col.expr, m.raw), ` AS ${id(`c${k}`)}`));
    if (q.top && q.orderBy.length) refuse('other'); // Access's TOP keeps the ties of its last row; a server's TOP n does not
    if (m.order) {
      orderKeys(q.orderBy.map((o) => odbcSortKeys(odbcValue(o.e, lit), exprType(o.e, qb), o.dir, profile)))
        .forEach((key, j) => { cols.push(cat(key.x, ` AS ${id(`o${j}`)}`)); m.order!.push(key.d); });
    }
    if (keyed) {
      const a = lvl.alias.get(keyed)!;
      keysOf(qb).forEach((k, j) => cols.push({ sql: `${a}.${id(keyed.kind === 'table' ? k : `k${j}`)} AS ${id(`k${j}`)}`, params: [] }));
    }
    let topSql = '';
    if (q.top) {
      if (!Number.isSafeInteger(q.top.n) || q.top.n < 0) invalid();
      if (!profile.top) refuse('other');
      topSql = `TOP ${q.top.n} `;
    }
    return cat(
      `SELECT ${q.distinct ? 'DISTINCT ' : ''}${topSql}`, list(cols), from,
      q.where ? cat(' WHERE ', odbcCondition(q.where, c)) : '',
      q.groupBy.length ? cat(' GROUP BY ', list(q.groupBy.map((e) => item(e, true)))) : '', // as the select list writes it
      q.having ? cat(' HAVING ', odbcCondition(q.having, c)) : '',
    );
  }

  /** The SELECT or UNION of `qb` (the query, a saved source or a derived table: never correlated, so a fresh stack). */
  function body(qb: BoundQuery, m: Mode): F {
    const q = qb.query.body;
    if (q.k === 'select') return select(q, qb, [], m);
    if (q.k !== 'union') return refuse('other');
    const parts = q.parts.map((p, k) => cat(k ? (q.all[k - 1] ? ' UNION ALL ' : ' UNION ') : '', select(p, qb, [], { raw: false, keys: false, inline: m.inline })));
    if (!m.order || !q.orderBy.length) return cat(...parts);
    const lit: OdbcExprCtx = { // ORDER BY names output columns
      resolve: (e) => {
        const ref = qb.refs.get(e);
        if (ref?.kind === 'param') return param(qb, ref.name);
        return ref?.kind === 'output' ? { sql: `u.${id(`c${ref.index}`)}`, type: qb.columns[ref.index]!.type, props: qb.columns[ref.index]!.props } : invalid();
      },
      typeOf: (e) => exprType(e, qb), now: r.now, profile, inline: true,
    };
    const keys = orderKeys(q.orderBy.map((o) => odbcSortKeys(odbcValue(o.e, lit), exprType(o.e, qb), o.dir, profile)));
    keys.forEach((k) => m.order!.push(k.d));
    return cat('SELECT u.*, ', list(keys.map((k, j) => cat(k.x, ` AS ${id(`o${j}`)}`))), ' FROM (', ...parts, ') AS u');
  }

  const keys = keysOf(b);
  const m: Mode = { raw: true, order: [], keys: keys.length > 0, inline: false };
  const inner = body(b, m);

  // page criteria and `where` name output columns, read from q
  const outCol = new Map<Expr, number>(), outRefs = new Map<Expr, ResolvedRef>();
  const out = (k: number): Expr => {
    const e: Expr = { k: 'id', name: b.columns[k]!.name };
    outCol.set(e, k);
    outRefs.set(e, { kind: 'column', alias: 'q', field: b.columns[k]!.name, type: b.columns[k]!.type, props: b.columns[k]!.props, depth: 0,
      src: { alias: 'q', name: 'q', kind: 'derived' } });
    return e;
  };
  const named = (x: unknown, subject?: number): unknown => {
    if (Array.isArray(x)) return x.map((y) => named(y, subject));
    if (!x || typeof x !== 'object') return x;
    const e = x as Expr;
    if (e.k === 'subject' && subject !== undefined) return out(subject);
    if (e.k === 'member') invalid();
    if (e.k === 'id') {
      const k = b.columns.findIndex((col) => sameName(col.name, e.table === undefined ? e.name : `${e.table}.${e.name}`));
      return k < 0 ? invalid() : out(k);
    }
    return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, named(v, subject)]));
  };
  const stub = { ...b, refs: outRefs } as BoundQuery;
  const qcol = (k: number) => `q.${id(`c${k}`)}`;
  const qctx: OdbcExprCtx = {
    resolve: (e) => { const k = outCol.get(e)!; return { sql: qcol(k), type: b.columns[k]!.type, props: b.columns[k]!.props }; },
    typeOf: (e) => exprType(e, stub), now: r.now, profile,
  };
  const conds = [...r.filter.map((f) => named(f.criteria, f.column)), ...(r.where ? [named(r.where)] : [])]
    .map((e) => cat('(', odbcCondition(e as Expr, qctx), ')'));
  const n = odbcCheck(cat(' FROM (', inner, ') AS q', conds.length ? cat(' WHERE ', list(conds, ' AND ')) : ''));

  const orderBy = [
    ...r.sort.map((s) => odbcOrderKeys({ sql: qcol(s.column), params: [] }, b.columns[s.column]!.type, s.dir, profile).sql),
    ...m.order!.map((d, j) => `q.${id(`o${j}`)} ${d}`),
    // pages the same each time the statement runs: the keys (an index serves them), then every output column when an outer join
    // leaves keys Null. ponytail: without keys, the server's own order (a sort of every column would sort a whole table, SSCC's
    // 3.2M rows, for each page); paging on one cursor keeps it, a statement run again relies on the server repeating it.
    ...keys.map((_, j) => `q.${id(`k${j}`)}`), ...(keys.length && outerJoin ? b.columns.map((_, k) => qcol(k)) : []),
  ];
  const outCols = [...b.columns.map((_, k) => qcol(k)), ...(r.refs ? keys.map((_, j) => `q.${id(`k${j}`)}`) : [])];
  return {
    rows: `SELECT ${outCols.join(', ')}${n.sql}${orderBy.length ? ` ORDER BY ${orderBy.join(', ')}` : ''}`,
    count: `SELECT COUNT(*)${n.sql}`,
    params: n.params, columns: b.columns.length, keys: r.refs ? keys : [],
  };
}
