// A record written through an updatable query (B4 R2, R3) and AutoLookup (R4). A save writes the key table, then each "one"
// table on the row the query's own join locates from the key row (FROM … ON, Access comparison, no WHERE), all in one
// transaction through the write layer; a lookup only reads.
import type { DatabaseSync } from 'node:sqlite';
import { coerce, type CellInput, type SqlValue } from '../../shared/coerce';
import type { Expr } from '../../shared/expr/ast';
import { compileSql, type SqlRef } from '../../shared/expr/sql';
import { quoteIdent, sameName, type FieldDef, type TableDesign } from '../../shared/field-types';
import type { LocaleInfo } from '../../shared/locale-format';
import { toSourceInfo, type BoundQuery } from '../../shared/query/bind';
import type { WriteTable } from '../../shared/query/write-plan';
import type { Renumbered } from '../../shared/api';
import { writableColumn, type SourceSaveRequest, type SourceSaveResult } from '../../shared/record-source';
import { inTransactionAsync } from '../db/tx';
import { expectedConflict, insertRow, updateRow, type RowWriteResult } from '../db/write-layer';
import { compileLocator } from './compile';
import { run } from './source';

type FieldError = Extract<RowWriteResult, { errors: unknown }>['errors'][number];

/** A refusal inside the save's transaction: rolls every table back and carries its errors out. */
class Refused extends Error { constructor(readonly errors: FieldError[]) { super('refused'); } }
/** A write conflict of one table (R8): rolls every table back too. */
class Conflict extends Error { constructor(readonly conflict: 'changed' | 'deleted') { super('conflict'); } }

const designOf = (level: BoundQuery, w: WriteTable): TableDesign => level.sources.find((s) => s.alias === w.alias)!.design!;
const fieldOf = (d: TableDesign, name: string): FieldDef => d.fields.find((x) => sameName(x.name, name))!;
const sameOrigin = (o: { table: string; field: string } | undefined, table: string, field?: string): boolean =>
  !!o && sameName(o.table, table) && (field === undefined || sameName(o.field, field));

/** The rowid of each table of `level.writePlan` (plan order) on the join's row of key row `keyRowid`; null for a table the
 *  row has none of (an outer join, or no parent at all); 'ambiguous' when the join finds several rows (R3: never a guess). */
export function locateRow(db: DatabaseSync, level: BoundQuery, keyRowid: number, info: LocaleInfo): (number | null)[] | 'ambiguous' {
  const c = compileLocator(level, { locale: info.locale });
  const rows = run(db, c.sql, [...c.params, keyRowid]);
  if (rows.length > 1) return 'ambiguous';
  return rows.length ? rows[0].map((x) => (x === null ? null : Number(x))) : level.writePlan!.map(() => null);
}

/**
 * A save request of updatable `b` split by its plan's tables (R2, R8; the server save's too, C5 R16): `refused`, the request's
 * columns that are not writable (readOnly, nothing written); `valuesOf(i)` and `expectedOf(i)`, plan table i's values and
 * expected values by its field (expected: none for a new record, an insert is never checked); `first(i)`, table i's first
 * output column in the request; `mapped(i, errors)`, a write layer error under the output column of its field (the request's
 * first, else the query's, else the field), `table` set for a "one" table.
 */
export function planRequest(b: BoundQuery, req: { rowid: unknown; values: Record<string, CellInput>; expected?: Record<string, SqlValue> }) {
  const plan = b.writePlan!, src = toSourceInfo(b);
  const names = Object.keys(req.values);
  const refused = names.filter((n) => !writableColumn(src, n));
  // the request's columns in output order, with the plan table and field each writes
  const cols = b.columns.flatMap((c) => {
    const n = names.find((x) => sameName(x, c.name));
    return n === undefined || !c.origin ? [] : [{ name: n, at: plan.findIndex((w) => sameOrigin(c.origin, w.table)), field: c.origin.field }]; // no origin: refused
  }).filter((c, i, all) => all.findIndex((x) => x.name === c.name) === i);
  const valuesOf = (i: number): Record<string, CellInput> =>
    Object.fromEntries(cols.filter((c) => c.at === i).map((c) => [c.field, req.values[c.name]])); // fromEntries: a field named __proto__ stays a key
  const mapped = (i: number, errors: FieldError[]): FieldError[] => errors.map((e) => {
    const field = cols.find((c) => c.at === i && sameName(c.field, e.field))?.name
      ?? b.columns.find((c) => sameOrigin(c.origin, plan[i].table, e.field))?.name ?? e.field;
    return { ...e, field, ...(plan[i].role === 'one' && e.table === undefined && { table: plan[i].table }) };
  });
  const expectedOf = (i: number): Record<string, SqlValue> | undefined => req.rowid === null || !req.expected ? undefined : Object.fromEntries(b.columns.flatMap((c) => {
    const k = Object.keys(req.expected!).find((x) => sameName(x, c.name));
    return k === undefined || plan.findIndex((w) => sameOrigin(c.origin, w.table)) !== i ? [] : [[c.origin!.field, req.expected![k]]];
  }));
  const first = (i: number): string => cols.find((c) => c.at === i)!.name;
  return { refused, valuesOf, mapped, expectedOf, first };
}

/**
 * Saves one record of an updatable query (R2, R3): every value's output column must be writable (writableColumn), else
 * readOnly on it and nothing written; a source that is not updatable: readOnly on its first column. Then, in one
 * transaction: the key table (insert when `req.rowid` is null, update when it has values), then each "one" table with
 * values on the parent located after the writes before it (no parent: noParent; found twice: readOnly; `table` set). Any
 * refusal rolls every table back; errors name output columns. `req.expected` (R8, by output column): the key row is
 * compared first, even when only "one" tables are written; then each table's update on its own fields. The first conflict
 * rolls everything back, `current` read back after it.
 */
export async function saveSourceRow(db: DatabaseSync, b: BoundQuery, req: Omit<SourceSaveRequest, 'rowid'> & { rowid: number | null }, info: LocaleInfo): Promise<SourceSaveResult> {
  if (!b.updatable || !b.writePlan || !b.writeLevel) return { ok: false, errors: [{ field: b.columns[0]?.name ?? '', code: 'readOnly' }] };
  const plan = b.writePlan, level = b.writeLevel;
  const { refused, valuesOf, mapped, expectedOf, first } = planRequest(b, req);
  if (refused.length) return { ok: false, errors: refused.map((field) => ({ field, code: 'readOnly' as const })) };
  const cascaded: Renumbered[] = [];   // children a key change renumbered (their key is their foreign key)
  const update = async (i: number, d: TableDesign, id: number, values: Record<string, CellInput>) => {
    const r = await updateRow(db, d, id, values, info, undefined, { enforceMask: true /* datasheet and form entry */, expected: expectedOf(i) });
    if ('conflict' in r) throw new Conflict(r.conflict);
    if (!r.ok) throw new Refused(mapped(i, r.errors));
    if (r.renumbered) cascaded.push(...r.renumbered);
    return r;
  };
  /** Each plan table's row of key row `rowid`, for its output columns. */
  const readValues = (rowid: number): Record<string, SqlValue> => {
    const at = locateRow(db, level, rowid, info);
    const out: [string, SqlValue][] = [];
    for (const c of b.columns) {
      const i = plan.findIndex((w) => sameOrigin(c.origin, w.table));
      const id = i === 0 ? rowid : i < 0 || at === 'ambiguous' ? undefined : at[i];
      if (id === undefined) continue;
      const s = db.prepare(`SELECT ${quoteIdent(c.origin!.field)} FROM ${quoteIdent(designOf(level, plan[i]).name)} WHERE rowid = ?`);
      s.setReturnArrays(true);
      out.push([c.name, id === null ? null : ((s.get(id) as unknown as SqlValue[] | undefined)?.[0] ?? null)]);
    }
    return Object.fromEntries(out);
  };

  try {
    return await inTransactionAsync(db, async () => {
      let rowid = req.rowid;
      // the key row first, written or not: gone or re-linked, a "one" table must not be written through it (R8)
      const keyExpected = expectedOf(0);
      if (rowid !== null && keyExpected && Object.keys(keyExpected).length) {
        const c = expectedConflict(db, designOf(level, plan[0]), rowid, keyExpected);
        if (c) throw new Conflict(c.conflict);
      }
      const keyValues = valuesOf(0);
      if (rowid === null || Object.keys(keyValues).length) {
        const kd = designOf(level, plan[0]);
        if (rowid === null) {
          const r = await insertRow(db, kd, keyValues, info, undefined, { enforceMask: true });
          if (!r.ok) throw new Refused(mapped(0, r.errors));
          rowid = r.rowid;
        } else rowid = (await update(0, kd, rowid, keyValues)).rowid;   // a key that is the rowid: the row's new number
      }
      for (let i = 1; i < plan.length; i++) {
        const values = valuesOf(i);
        if (!Object.keys(values).length) continue;
        const at = locateRow(db, level, rowid, info); // again for each table: a chain's link may have just changed
        if (at === 'ambiguous') throw new Refused([{ field: first(i), code: 'readOnly', table: plan[i].table }]);
        if (at[i] === null) throw new Refused([{ field: first(i), code: 'noParent', table: plan[i].table }]);
        await update(i, designOf(level, plan[i]), at[i]!, values);
      }
      return { ok: true as const, rowid, table: designOf(level, plan[0]).name, values: readValues(rowid), ...(cascaded.length && { renumbered: cascaded }) };
    });
  } catch (e) {
    if (e instanceof Refused) return { ok: false, errors: e.errors };
    if (e instanceof Conflict) return e.conflict === 'deleted' ? { ok: false, conflict: 'deleted' } : { ok: false, conflict: 'changed', current: readValues(req.rowid!) };
    throw e;
  }
}

/** R4: the child values of "one" table `w`'s link, in pair order: the field of the table looked up before it (`found`, by alias:
 *  a chain's new parent wins over the request's stale value), else a value of `values` (by output column, converted as the
 *  child field stores it); undefined when one is not there (not looked up). Shared with the server's AutoLookup (C5 R16). */
export function linkValues(b: BoundQuery, w: WriteTable, values: Record<string, CellInput>, info: LocaleInfo, found: Map<string, Record<string, SqlValue> | null>): SqlValue[] | undefined {
  const via = b.writePlan!.find((x) => x.alias === w.parent!.via)!;
  const vd = designOf(b.writeLevel!, via);
  const child = w.parent!.pairs.map((p): SqlValue | undefined => {
    // a parent just looked up wins: the request's value of its field is the old parent's (R4 drops it)
    if (found.has(via.alias)) return found.get(via.alias)?.[fieldOf(vd, p.child).name] ?? null;
    const col = b.columns.find((c) => sameOrigin(c.origin, via.table, p.child) && Object.keys(values).some((k) => sameName(k, c.name)));
    if (col) {
      const input = values[Object.keys(values).find((k) => sameName(k, col.name))!];
      const fd = fieldOf(vd, p.child);
      const r = coerce(fd.props.type === 'autoNumber' ? { name: fd.name, props: { ...fd.props, type: 'number', numberSize: 'longInteger' } } : fd, input, info);
      return r.ok ? r.value : null;
    }
    return undefined;
  });
  return child.some((v) => v === undefined) ? undefined : (child as SqlValue[]);
}

/**
 * AutoLookup (R4): each "one" table, in plan order, looked up from its link's child values: the field of the table looked
 * up before it (a chain: the new parent wins over the request's stale value), else a value of `values` (by output column,
 * converted as the child field stores it). A table whose
 * link values are not all there is not looked up. The lookup compares as the join (bc_* `=`); no parent, or several, gives
 * Nulls. Returns every output column of each looked-up table. Reads only.
 */
export function autoLookup(db: DatabaseSync, b: BoundQuery, values: Record<string, CellInput>, info: LocaleInfo): Record<string, SqlValue> {
  if (!b.updatable || !b.writePlan || !b.writeLevel) return {};
  const plan = b.writePlan, level = b.writeLevel;
  const found = new Map<string, Record<string, SqlValue> | null>(); // by alias: the parent's fields, null when none
  const out: [string, SqlValue][] = [];
  for (const w of plan.slice(1)) {
    const via = plan.find((x) => x.alias === w.parent!.via)!;
    const vd = designOf(level, via), od = designOf(level, w);
    const child = linkValues(b, w, values, info, found);
    if (!child) continue;
    // the ON's equalities, the child side bound
    const refs = new Map<object, SqlRef>();
    const eq = w.parent!.pairs.map((p, k): Expr => {
      const l: Expr = { k: 'id', name: p.field }, r: Expr = { k: 'id', name: p.child };
      refs.set(l, { sql: quoteIdent(fieldOf(od, p.field).name), params: [], type: fieldOf(od, p.field).props.type });
      refs.set(r, { sql: '?', params: [child[k]!], type: fieldOf(vd, p.child).props.type });
      return { k: 'bin', op: '=', l, r };
    });
    const cond = compileSql(eq.reduce((l, r): Expr => ({ k: 'bin', op: 'And', l, r })), { fields: [], locale: info.locale, ref: (n) => refs.get(n) ?? null });
    const rows = run(db, `SELECT ${od.fields.map((x) => quoteIdent(x.name)).join(', ')} FROM ${quoteIdent(od.name)} WHERE ${cond.sql} LIMIT 2`, cond.params);
    const row = rows.length === 1 ? Object.fromEntries(od.fields.map((x, i) => [x.name, rows[0][i]])) : null;
    found.set(w.alias, row);
    for (const c of b.columns) if (sameOrigin(c.origin, w.table)) out.push([c.name, row?.[c.origin!.field] ?? null]);
  }
  return Object.fromEntries(out);
}
