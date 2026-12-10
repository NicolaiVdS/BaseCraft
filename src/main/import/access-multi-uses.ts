// Access import: which multivalued fields a saved query names. The query's own names decide: the field qualified by its table (or the table's alias in
// FROM), or not qualified when no other table of the query has a field of that name; `*` and `Table.*` over a table whose field became a table.
import type { Expr } from '../../shared/expr/ast';
import { foldName } from '../../shared/field-types';
import type { FromItem, Query, SelectQuery } from '../../shared/query/ast';
import { parseSql } from '../../shared/query/sql-parser';

/** A multivalued field of the table `remote` (its name in Access) and the table that holds its values now. */
export interface MultiSource { remote: string; field: string; table: string }
interface Source { name: string; alias?: string; derived?: true }

const escaped = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const boundary = '(?<![\\p{L}\\p{N}_])', after = '(?![\\p{L}\\p{N}_])';
const same = (a: string, b: string) => foldName(a) === foldName(b);

function sourcesOf(f: FromItem, out: Source[]): Source[] {
  if (f.k === 'source') out.push({ name: f.name, ...(f.alias !== undefined ? { alias: f.alias } : {}) });
  else if (f.k === 'derived') out.push({ name: '', alias: f.alias, derived: true });
  else { sourcesOf(f.l, out); sourcesOf(f.r, out); }
  return out;
}
/** The expressions of a FROM item (join conditions, and the queries of derived tables, which are scopes of their own). */
function fromParts(f: FromItem, exprs: Expr[], selects: SelectQuery[]): void {
  if (f.k === 'derived') selects.push(f.q);
  else if (f.k === 'join') { exprs.push(f.on); fromParts(f.l, exprs, selects); fromParts(f.r, exprs, selects); }
}
function exprParts(e: Expr, ids: Extract<Expr, { k: 'id' }>[], selects: SelectQuery[]): void {
  switch (e.k) {
    case 'id': ids.push(e); break;
    case 'un': exprParts(e.e, ids, selects); break;
    case 'bin': exprParts(e.l, ids, selects); exprParts(e.r, ids, selects); break;
    case 'like': exprParts(e.e, ids, selects); exprParts(e.pattern, ids, selects); break;
    case 'between': exprParts(e.e, ids, selects); exprParts(e.lo, ids, selects); exprParts(e.hi, ids, selects); break;
    case 'in': exprParts(e.e, ids, selects); e.list.forEach((x) => exprParts(x, ids, selects)); break;
    case 'isnull': exprParts(e.e, ids, selects); break;
    case 'call': e.args.forEach((x) => exprParts(x, ids, selects)); break;
    case 'sub': selects.push(e.q); break;
    case 'inSub': exprParts(e.e, ids, selects); selects.push(e.q); break;
    default: break;
  }
}

/** The multivalued fields of `multi` that `sql` names, as `{ remote, field, table }`. `fieldsOf(name)`: the fields of the table `name` (as the query
 *  names it) that are still in it, undefined for a name that is not a table of this import (a saved query, a linked table): it is taken to have none. */
export function multiUses(sql: string, multi: readonly MultiSource[], fieldsOf: (name: string) => readonly string[] | undefined): MultiSource[] {
  const hit = new Map<string, MultiSource>();
  const add = (m: MultiSource) => hit.set(`${foldName(m.remote)}.${foldName(m.field)}`, m);
  const ofTable = (name: string) => multi.filter((m) => same(m.remote, name));
  // `Field.Value` names the field: the value is the field's (stripped before reading, as the reader has no such member)
  let text = sql;
  for (const m of multi) text = text.replace(new RegExp(`${boundary}(\\[?${escaped(m.field)}\\]?)\\s*\\.\\s*\\[?Value\\]?${after}`, 'giu'), '$1');
  let query: Query | undefined;
  try { query = parseSql(text); } catch { /* not read: only a field named with its table is taken */ }
  if (!query) {
    for (const m of multi) if (new RegExp(`${boundary}\\[?${escaped(m.remote)}\\]?\\s*\\.\\s*\\[?${escaped(m.field)}\\]?${after}`, 'iu').test(sql)) add(m);
    return [...hit.values()];
  }
  const visit = (sel: SelectQuery, outer: Source[][], extra: Expr[] = []): void => {
    const here = sel.from.flatMap((f) => sourcesOf(f, []));
    const scopes = [here, ...outer];
    const exprs: Expr[] = [...extra, ...sel.groupBy, ...sel.orderBy.map((o) => o.e)];
    if (sel.where) exprs.push(sel.where);
    if (sel.having) exprs.push(sel.having);
    const inner: SelectQuery[] = [];
    for (const f of sel.from) fromParts(f, exprs, inner);
    for (const it of sel.items) {
      if ('all' in it) {
        for (const s of here) if (it.table === undefined || same(it.table, s.alias ?? s.name)) ofTable(s.name).forEach(add);
      } else exprs.push(it.e);
    }
    const ids: Extract<Expr, { k: 'id' }>[] = [];
    for (const e of exprs) exprParts(e, ids, inner);
    for (const id of ids) {
      if (id.table !== undefined) {
        for (const scope of scopes) {
          const s = scope.find((x) => same(x.alias ?? x.name, id.table!));
          if (s) { ofTable(s.name).filter((m) => same(m.field, id.name)).forEach(add); break; }
        }
        continue;
      }
      for (const scope of scopes) {
        const has = scope.filter((s) => !s.derived && (ofTable(s.name).some((m) => same(m.field, id.name)) || fieldsOf(s.name)?.some((f) => same(f, id.name))));
        if (!has.length) continue;
        if (has.length === 1) ofTable(has[0]!.name).filter((m) => same(m.field, id.name)).forEach(add);
        break;
      }
    }
    for (const q of inner) visit(q, scopes);
  };
  const b = query.body;
  if (b.k === 'select') visit(b, []);
  else if (b.k === 'union') b.parts.forEach((p) => visit(p, []));
  else if (b.k === 'crosstab') visit(b.select, [], [b.value, b.pivot, ...(b.headings ?? [])]);
  else if (b.k === 'insert') { if ('k' in b.source) visit(b.source, []); }
  else {
    const from = sourcesOf(b.from, []);
    const exprs: Expr[] = b.where ? [b.where] : [];
    if (b.k === 'update') for (const s of b.set) exprs.push(s.target, s.value);
    const ids: Extract<Expr, { k: 'id' }>[] = [], inner: SelectQuery[] = [];
    for (const e of exprs) exprParts(e, ids, inner);
    for (const id of ids) {
      const s = id.table !== undefined ? from.find((x) => same(x.alias ?? x.name, id.table!)) : from.length === 1 ? from[0] : undefined;
      if (s) ofTable(s.name).filter((m) => same(m.field, id.name)).forEach(add);
    }
    for (const q of inner) visit(q, [from]);
  }
  return [...hit.values()];
}
