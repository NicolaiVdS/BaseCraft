// Crosstab (B4 R9): the TRANSFORM query rewritten as a grouped SELECT, one column per heading. Pure module.
import type { Expr, Value } from '../expr/ast';
import { AGGREGATES } from '../expr/catalog';
import { toSerial, toText } from '../expr/library';
import { literalOf } from '../expr/members';
import type { LocaleInfo } from '../locale-format';
import type { CrosstabQuery, FromItem, SelectItem, SelectQuery } from './ast';
import { sameTree } from '../expr/parser';

/** Access's limits (R10): column headings, and output columns in all. */
export const MAX_PIVOT_COLUMNS = 254, MAX_COLUMNS = 255;
export interface Heading { name: string; value: Expr /* a literal, or { k: 'null' } */ }

/** SELECT <pivot> FROM … WHERE … GROUP BY <pivot> ORDER BY <pivot>: the distinct headings, in Access order (HAVING and ORDER BY of the crosstab dropped). */
export function pivotValuesQuery(q: CrosstabQuery): SelectQuery {
  const { from, where } = q.select;
  return { k: 'select', distinct: false, items: [{ e: q.pivot }], from, ...(where && { where }), groupBy: [q.pivot], orderBy: [{ e: q.pivot, dir: 'asc' }] };
}

/** Each aggregate call of `e` (not inside subqueries) replaced by `f` of it. */
function mapAggregates(e: Expr, f: (call: Extract<Expr, { k: 'call' }>) => Expr): Expr {
  const m = (x: Expr): Expr => mapAggregates(x, f);
  switch (e.k) {
    case 'call': return AGGREGATES.has(e.name) ? f(e) : { ...e, args: e.args.map(m) };
    case 'un': case 'isnull': case 'inSub': return { ...e, e: m(e.e) };
    case 'bin': return { ...e, l: m(e.l), r: m(e.r) };
    case 'like': return { ...e, e: m(e.e), pattern: m(e.pattern) };
    case 'between': return { ...e, e: m(e.e), lo: m(e.lo), hi: m(e.hi) };
    case 'in': return { ...e, e: m(e.e), list: e.list.map(m) };
    default: return e;
  }
}

const NULL: Expr = { k: 'null' };
const iif = (c: Expr, a: Expr, b: Expr): Expr => ({ k: 'call', name: 'IIf', args: [c, a, b] });

/** The crosstab as a grouped SELECT: its items, then per heading `<value with each aggregate A(x) -> A(IIf(<pivot> = <h>, x, Null))>` AS <name>
 *  (`<pivot> Is Null` for the Null heading); Count(x) and Count(*) -> IIf(Count(IIf(<match>, 1, Null)) = 0, Null, Count(IIf(<match>, x|1, Null))) (R9);
 *  ORDER BY the row headings ascending when the crosstab has none. */
/** `fast`: 0 the plain form; 1 the rows' work done once (fastSelect); 2 also the pair form when the shape allows (pairSelect). */
export function crosstabSelect(q: CrosstabQuery, headings: Heading[], fast: 0 | 1 | 2 = 0): SelectQuery {
  if (fast && crosstabFast.on) { const f = (fast === 2 ? pairSelect(q, headings) : null) ?? fastSelect(q, headings); if (f) return f; }
  const columns = headings.map((h) => {
    // fresh nodes per column: the binding keys its references by node
    const pivot = structuredClone(q.pivot);
    const match: Expr = h.value.k === 'null' ? { k: 'isnull', e: pivot, not: false } : { k: 'bin', op: '=', l: pivot, r: h.value };
    const e = mapAggregates(structuredClone(q.value), (a) => {
      const arg = a.args[0]!;
      if (a.name !== 'Count') return { ...a, args: [iif(match, arg, NULL), ...a.args.slice(1)] };
      const count = (x: Expr): Expr => ({ k: 'call', name: 'Count', args: [iif(match, x, NULL)] });
      const one: Expr = { k: 'num', v: '1' };
      return iif({ k: 'bin', op: '=', l: count(one), r: { k: 'num', v: '0' } }, NULL, count(arg.k === 'star' ? one : arg));
    });
    return { e, alias: h.name };
  });
  const s = q.select;
  return { ...s, crosstab: true, items: [...s.items, ...columns], orderBy: s.orderBy.length ? s.orderBy : s.groupBy.map((e) => ({ e, dir: 'asc' as const })) };
}

/** Test hook: false keeps the plain form everywhere (the comparison of the two forms). */
export const crosstabFast = { on: true };

/**
 * The crosstab as two steps: an inner SELECT groups the rows by (row headings, pivot) and computes each aggregate of the value once per pair; the outer SELECT picks, for each
 * heading, the pair's figures (there is one pair per row heading and heading, so the pick re-adds nothing: no change in how a sum or a mean is rounded). The pivot is compared
 * with the headings over a few hundred pairs, not over every row: 84 headings over 100,000 rows no longer exhaust the memory.
 * Only when nothing is aggregated over a whole row heading (no HAVING, no row total) and the row headings are plain fields; else null.
 */
function pairSelect(q: CrosstabQuery, headings: Heading[]): SelectQuery | null {
  const s = q.select;
  if (!s.groupBy.length || s.top || s.into !== undefined || s.distinct || s.having || s.groupBy.some((g) => g.k !== 'id')) return null;
  const id = (name: string): Expr => ({ k: 'id', name });
  const aggs: Expr[] = [];
  const cleanOrder = s.orderBy.every((o) => o.e.k === 'id' && !o.e.table ? true : s.groupBy.some((g) => sameTree(g, o.e)));
  if (!cleanOrder) return null;
  const aliasOf = (it: SelectItem): string | undefined => ('all' in it ? undefined : it.alias ?? (it.e.k === 'id' ? it.e.name : undefined));
  if (s.items.some((it) => 'all' in it || aliasOf(it) === undefined || !s.groupBy.some((g) => sameTree(g, (it as { e: Expr }).e)))) return null;   // a row total or an unnamed item: the other forms
  const names = new Set(s.items.map((it) => aliasOf(it)!.toLowerCase()));
  const pick = (e: Expr): Expr => {   // the value with each aggregate replaced by its inner column
    switch (e.k) {
      case 'call': {
        if (AGGREGATES.has(e.name)) {
          let k = aggs.findIndex((x) => sameTree(x, e));
          if (k < 0) k = aggs.push(structuredClone(e)) - 1;
          return id(`bcA${k}`);
        }
        return { ...e, args: e.args.map(pick) };
      }
      case 'un': case 'isnull': return { ...e, e: pick(e.e) };
      case 'bin': return { ...e, l: pick(e.l), r: pick(e.r) };
      case 'like': return { ...e, e: pick(e.e), pattern: pick(e.pattern) };
      case 'between': return { ...e, e: pick(e.e), lo: pick(e.lo), hi: pick(e.hi) };
      case 'in': return { ...e, e: pick(e.e), list: e.list.map(pick) };
      case 'num': case 'str': case 'date': case 'bool': case 'null': case 'member': return e;
      default: throw new Unfit();   // a field outside an aggregate, a subquery…
    }
  };
  try {
    const value = pick(structuredClone(q.value));
    if (!aggs.length || aggs.some((a) => a.k === 'call' && a.args.some((x) => x.k !== 'star' && JSON.stringify(x).includes('"k":"sub"')))) return null;
    const orderBy = (s.orderBy.length ? s.orderBy : s.groupBy.map((e) => ({ e, dir: 'asc' as const }))).map((o) => {
      const gi = s.groupBy.findIndex((g) => sameTree(g, o.e));
      if (gi >= 0) return { ...o, e: id(`bcG${gi}`) };
      if (o.e.k === 'id' && !o.e.table && names.has(o.e.name.toLowerCase())) return { ...o, e: structuredClone(o.e) };
      throw new Unfit();
    });
    const pickOne = (e: Expr, match: Expr): Expr => {   // Max of the one figure of the matching pair (Max keeps its type, a single value is returned as it is)
      const walk = (x: Expr): Expr => {
        if (x.k === 'id' && /^bcA\d+$/.test(x.name)) return { k: 'call', name: 'Max', args: [{ k: 'call', name: 'IIf', args: [structuredClone(match), x, NULL] }] };
        switch (x.k) {
          case 'call': return { ...x, args: x.args.map(walk) };
          case 'un': case 'isnull': return { ...x, e: walk(x.e) };
          case 'bin': return { ...x, l: walk(x.l), r: walk(x.r) };
          case 'like': return { ...x, e: walk(x.e), pattern: walk(x.pattern) };
          case 'between': return { ...x, e: walk(x.e), lo: walk(x.lo), hi: walk(x.hi) };
          case 'in': return { ...x, e: walk(x.e), list: x.list.map(walk) };
          default: return x;
        }
      };
      return walk(structuredClone(e));
    };
    const columns = headings.map((h) => {
      const pivot = id('bcP');
      const match: Expr = h.value.k === 'null' ? { k: 'isnull', e: pivot, not: false } : { k: 'bin', op: '=', l: pivot, r: h.value };
      return { e: pickOne(value, match), alias: h.name };
    });
    const inner: SelectQuery = {
      k: 'select', distinct: false,
      items: [...s.groupBy.map((e, i) => ({ e: structuredClone(e), alias: `bcG${i}` })), { e: structuredClone(q.pivot), alias: 'bcP' }, ...aggs.map((e, i) => ({ e, alias: `bcA${i}` }))],
      from: structuredClone(s.from), ...(s.where && { where: structuredClone(s.where) }), groupBy: [...s.groupBy.map((e) => structuredClone(e)), structuredClone(q.pivot)], orderBy: [],
    };
    return {
      k: 'select', distinct: false, crosstab: true,
      items: [...s.items.map((it) => ({ e: id(`bcG${s.groupBy.findIndex((g) => sameTree(g, (it as { e: Expr }).e))}`), alias: aliasOf(it)! })), ...columns],
      from: [{ k: 'derived', q: inner, alias: 'bcX' } as FromItem], groupBy: s.groupBy.map((_, i) => id(`bcG${i}`)), orderBy,
    };
  } catch (e) {
    if (e instanceof Unfit) return null;
    throw e;
  }
}

const MAX_TOP = Number.MAX_SAFE_INTEGER;
class Unfit extends Error {}

/**
 * The same crosstab with the row's work done once: an inner SELECT (a derived table, TOP keeps SQLite from folding it back) computes each group key, the pivot and the
 * argument of each aggregate once per row; the outer SELECT groups those columns and, for each heading, aggregates IIf(pivot = heading, argument, Null) over them. Without it
 * the pivot and the argument were computed again for every heading and every row (7 headings over 100,000 rows: 16 s; 84 headings: out of memory).
 * Null when the query has another shape (an item that is not a group key or an aggregate with its name, a subquery, a name that is not a group key): the plain form runs.
 */
function fastSelect(q: CrosstabQuery, headings: Heading[]): SelectQuery | null {
  const s = q.select;
  if (!s.groupBy.length || s.top || s.into !== undefined || s.distinct || s.groupBy.some((g) => g.k !== 'id')) return null;   // group keys that are plain fields keep their type exactly
  const id = (name: string): Expr => ({ k: 'id', name });
  const args: Expr[] = [];
  const aliases = new Set(s.items.flatMap((x) => ('alias' in x && x.alias ? [x.alias.toLowerCase()] : [])));
  /** The names an aggregate argument reads become columns of the inner SELECT (read once per row): the argument itself is computed as before, from the same typed columns. */
  const columnsOf = (e: Expr): Expr => {
    switch (e.k) {
      case 'id': {
        let k = args.findIndex((x) => sameTree(x, e));
        if (k < 0) k = args.push(structuredClone(e)) - 1;
        return id(`bcV${k}`);
      }
      case 'call': return { ...e, args: e.args.map(columnsOf) };
      case 'un': case 'isnull': return { ...e, e: columnsOf(e.e) };
      case 'bin': return { ...e, l: columnsOf(e.l), r: columnsOf(e.r) };
      case 'like': return { ...e, e: columnsOf(e.e), pattern: columnsOf(e.pattern) };
      case 'between': return { ...e, e: columnsOf(e.e), lo: columnsOf(e.lo), hi: columnsOf(e.hi) };
      case 'in': return { ...e, e: columnsOf(e.e), list: e.list.map(columnsOf) };
      case 'num': case 'str': case 'date': case 'bool': case 'null': case 'member': case 'star': return e;
      default: throw new Unfit();
    }
  };
  const hoist = (e: Expr, order = false): Expr => {
    if (order && e.k === 'id' && !e.table && aliases.has(e.name.toLowerCase())) return e;   // ORDER BY an item's name
    const g = s.groupBy.findIndex((x) => sameTree(x, e));
    if (g >= 0) return id(`bcG${g}`);
    switch (e.k) {
      case 'call': {
        if (AGGREGATES.has(e.name)) {
          const [a, ...rest] = e.args;
          if (!a || rest.some((r) => r.k !== 'num' && r.k !== 'str')) throw new Unfit();
          if (a.k === 'star') return e;
          return { ...e, args: [columnsOf(structuredClone(a)), ...rest] };
        }
        return { ...e, args: e.args.map((x) => hoist(x)) };
      }
      case 'un': case 'isnull': return { ...e, e: hoist(e.e) };
      case 'bin': return { ...e, l: hoist(e.l), r: hoist(e.r) };
      case 'like': return { ...e, e: hoist(e.e), pattern: hoist(e.pattern) };
      case 'between': return { ...e, e: hoist(e.e), lo: hoist(e.lo), hi: hoist(e.hi) };
      case 'in': return { ...e, e: hoist(e.e), list: e.list.map((x) => hoist(x)) };
      case 'num': case 'str': case 'date': case 'bool': case 'null': case 'member': case 'star': return e;
      default: throw new Unfit();   // a name that is no group key, a subquery…
    }
  };
  try {
    const items: SelectItem[] = s.items.map((it) => {
      if ('all' in it) throw new Unfit();
      const name = it.alias ?? (it.e.k === 'id' ? it.e.name : undefined);
      if (name === undefined) throw new Unfit();   // the binder would name it from its place: the plain form keeps that
      return { e: hoist(structuredClone(it.e)), alias: name };
    });
    const value = hoist(structuredClone(q.value));
    const having = s.having ? hoist(structuredClone(s.having)) : undefined;
    const orderBy = (s.orderBy.length ? s.orderBy : s.groupBy.map((e) => ({ e, dir: 'asc' as const }))).map((o) => ({ ...o, e: hoist(structuredClone(o.e), true) }));
    const columns = headings.map((h) => {
      const pivot = id('bcP');
      const match: Expr = h.value.k === 'null' ? { k: 'isnull', e: pivot, not: false } : { k: 'bin', op: '=', l: pivot, r: h.value };
      return { e: matchValue(structuredClone(value), match, h.value.k === 'num' && /^\d+$/.test(h.value.v)), alias: h.name };
    });
    const inner: SelectQuery = {
      k: 'select', distinct: false, top: { n: MAX_TOP, percent: false },
      items: [...s.groupBy.map((e, i) => ({ e: structuredClone(e), alias: `bcG${i}` })), { e: structuredClone(q.pivot), alias: 'bcP' }, ...args.map((e, i) => ({ e, alias: `bcV${i}` }))],
      from: structuredClone(s.from), ...(s.where && { where: structuredClone(s.where) }), groupBy: [], orderBy: [],
    };
    return {
      k: 'select', distinct: false, crosstab: true, items: [...items, ...columns], from: [{ k: 'derived', q: inner, alias: 'bcX' } as FromItem],
      groupBy: s.groupBy.map((_, i) => id(`bcG${i}`)), ...(having && { having }), orderBy,
    };
  } catch (e) {
    if (e instanceof Unfit) return null;
    throw e;
  }
}

/** The value with each aggregate A(x) -> A(IIf(match, x, Null)); Count as in crosstabSelect. */
function matchValue(value: Expr, match: Expr, native = false): Expr {
  // `native`: the pivot is a whole-number column compared with a whole number: sql.ts writes the test as SQLite's own `=` (no function call per heading and row)
  const iif = (c: Expr, a: Expr, b: Expr): Expr => ({ k: 'call', name: 'IIf', args: [c, a, b], ...(native && { native: true }) } as Expr);
  return mapAggregates(value, (a) => {
    const arg = a.args[0]!;
    if (a.name !== 'Count') return { ...a, args: [iif(match, arg, NULL), ...a.args.slice(1)] };
    const count = (x: Expr): Expr => ({ k: 'call', name: 'Count', args: [iif(structuredClone(match), x, NULL)] });
    const one: Expr = { k: 'num', v: '1' };
    return iif({ k: 'bin', op: '=', l: count(one), r: { k: 'num', v: '0' } }, NULL, count(arg.k === 'star' ? one : arg));
  });
}

/** R9: the value's text in the region (`toText`, as the datasheet shows it unformatted); Null `<>`; a zero-length text `""`. */
export function headingName(v: Value, info: LocaleInfo): string {
  if (v === null) return '<>';
  if (v.t === 'str' && v.v === '') return '""';
  return toText(v, info);
}

/** A heading literal of IN (B4 Task 5: num, str, date, bool, Null, or `-` on a number) as a value; -0 is 0. */
function literalValue(e: Expr): Value {
  switch (e.k) {
    case 'num': return { t: 'num', v: Number(e.v) };
    case 'un': return { t: 'num', v: -Number((e.e as Extract<Expr, { k: 'num' }>).v) || 0 };
    case 'str': return { t: 'str', v: e.v };
    case 'date': return { t: 'date', v: toSerial(e.v) };
    case 'bool': return { t: 'bool', v: e.v };
    default: return null;
  }
}

/** The headings a value list gives (the IN list, or the pivot values read back), named in the region. */
export const headingsOf = (values: Value[], info: LocaleInfo): Heading[] => values.map((v) => ({ name: headingName(v, info), value: literalOf(v) }));
/** The values of the crosstab's IN list, in its order. */
export const inValues = (q: CrosstabQuery): Value[] => (q.headings ?? []).map(literalValue);
/** The headings of the crosstab's IN list, in its order, named in the region. */
export const inHeadings = (q: CrosstabQuery, info: LocaleInfo): Heading[] => headingsOf(inValues(q), info);
