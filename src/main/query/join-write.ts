// A record written through an updatable query (B4 R2, R3) and AutoLookup (R4). A save writes the key table, then each "one"
// table on the row the query's own join locates from the key row (FROM … ON, Access comparison, no WHERE), all in one
// transaction through the write layer; a lookup only reads.
import type { DatabaseSync } from 'node:sqlite';
import { coerce, type CellInput, type SqlValue } from '../../shared/coerce';
import type { Expr } from '../../shared/expr/ast';
import { compileSql, type SqlParam, type SqlRef } from '../../shared/expr/sql';
import { quoteIdent, sameName, type FieldDef, type TableDesign } from '../../shared/field-types';
import type { LocaleInfo } from '../../shared/locale-format';
import { LOCAL_SOURCE, isMixed, toSourceInfo, type BoundQuery } from '../../shared/query/bind';
import { detachAll, schemaOf } from './attach';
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
  // a multivalued column is no field of the table: its values are written through their own table (the datasheet does, by the key its row carries), never by this save
  const refused = names.filter((n) => !writableColumn(src, n) || b.columns.some((c) => c.multi && sameName(c.name, n)));
  // the request's columns in output order, with the plan table and field each writes
  const cols = b.columns.flatMap((c) => {
    const n = names.find((x) => sameName(x, c.name));
    return n === undefined || !c.origin || c.multi ? [] : [{ name: n, at: plan.findIndex((w) => sameOrigin(c.origin, w.table)), field: c.origin.field }]; // no origin: refused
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
    return k === undefined || c.multi || plan.findIndex((w) => sameOrigin(c.origin, w.table)) !== i ? [] : [[c.origin!.field, req.expected![k]]];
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
export async function saveSourceRow(db: DatabaseSync, b: BoundQuery, req: Omit<SourceSaveRequest, 'rowid'> & { rowid: number | null; keyless?: { at: number; rowid: number; ref: string } }, info: LocaleInfo, several?: { of: (source: string) => DatabaseSync; attach: () => void }): Promise<SourceSaveResult> {
  if (!b.updatable || !b.writePlan || !b.writeLevel) return { ok: false, errors: [{ field: b.columns[0]?.name ?? '', code: 'readOnly' }] };
  const plan = b.writePlan, level = b.writeLevel;
  const kl = req.keyless;   // a row of an outer join with no record of the key table (see keylessRow): its records are those it has, the key record is made when a field of it is typed
  if (kl && (kl.at < 1 || kl.at >= plan.length)) return { ok: false, errors: [{ field: b.columns[0]?.name ?? '', code: 'readOnly' }] };
  const { refused, valuesOf, mapped, expectedOf, first } = planRequest(b, kl ? { ...req, rowid: 0 } : req);
  if (refused.length) return { ok: false, errors: refused.map((field) => ({ field, code: 'readOnly' as const })) };
  // over several sources (batch 20): each table is written on the connection of its own source (`db` reads, and is the key table's: a table of this base)
  const wdb = (i: number): DatabaseSync => {
    const source = level.sources.find((s) => s.alias === plan[i].alias)?.source;
    return several && source !== undefined && source !== LOCAL_SOURCE ? several.of(source) : db;
  };
  const dbs = [...new Set(plan.map((_, i) => wdb(i)))];
  const cascaded: Renumbered[] = [];   // children a key change renumbered (their key is their foreign key)
  const update = async (i: number, d: TableDesign, id: number, values: Record<string, CellInput>) => {
    const r = await updateRow(wdb(i), d, id, values, info, undefined, { enforceMask: true /* datasheet and form entry */, typed: true, expected: expectedOf(i) });
    if ('conflict' in r) throw new Conflict(r.conflict);
    if (!r.ok) throw new Refused(mapped(i, r.errors));
    if (r.renumbered) cascaded.push(...r.renumbered);
    return r;
  };
  /** Each plan table's row of key row `rowid`, for its output columns. */
  const readValues = (rowid: number | null, known?: (number | null | 'ambiguous')[]): Record<string, SqlValue> => {
    const at = known ?? locateRow(db, level, rowid!, info);
    const out: [string, SqlValue][] = [];
    for (const c of b.columns) {
      if (c.multi) continue;   // read apart, by its own table
      const i = plan.findIndex((w) => sameOrigin(c.origin, w.table));
      const id = i === 0 ? rowid : i < 0 || at === 'ambiguous' ? undefined : at[i];
      if (id === undefined) continue;
      const s = wdb(i).prepare(`SELECT ${quoteIdent(c.origin!.field)} FROM ${quoteIdent(designOf(level, plan[i]).name)} WHERE rowid = ?`);
      s.setReturnArrays(true);
      out.push([c.name, id === null ? null : ((s.get(id) as unknown as SqlValue[] | undefined)?.[0] ?? null)]);
    }
    return Object.fromEntries(out);
  };

  /** The records of a key-less row, plan order, null for those it has none of: the row's own first (null key) record is the one its reference names. */
  let fixed: (number | null | 'ambiguous')[] | undefined;
  const locateKeyless = (): 'gone' | (number | null | 'ambiguous')[] => {
    const c = compileLocator(level, { locale: info.locale }, kl!.at);
    const all = run(db, c.sql, [...c.params, kl!.rowid]);
    // another user made a key record for it since the page: the record it names is still there, a field typed makes one more record (Access, DAO measured 2026-12-09: both stay; a unique link: the duplicate error)
    const rows = all.filter((r) => r[0] === null).length ? all.filter((r) => r[0] === null) : all.slice(0, 1).map((r) => [null, ...r.slice(1)]);
    if (!rows.length) return 'gone';   // the record it was told by is gone
    return rows.length > 1 ? plan.map(() => 'ambiguous' as const) : rows[0]!.map((x) => (x === null ? null : Number(x)));
  };

  try {
    if (kl && several !== undefined) return { ok: false, errors: [{ field: b.columns[0]?.name ?? '', code: 'readOnly' }] };   // over several sources: not written through a row without its key record
    // one transaction on each connection written, nested: a refusal anywhere rolls every table back (a commit that fails after another succeeded is the one case it cannot)
    const within = <T,>(list: DatabaseSync[], fn: () => Promise<T>): Promise<T> => (list.length ? inTransactionAsync(list[0]!, () => within(list.slice(1), fn)) : fn());
    // Over several sources the other sources are read before the transactions open, never inside: a read of an attached file inside a transaction of this
    // connection holds that file's lock until it ends, and its own connection could not commit. The parents are those the record has when the save starts.
    const crossing = several !== undefined;   // a query over several sources, even when one connection is written: this one's transaction would start on every attached file
    if (crossing) several!.attach();   // opening a connection for writing let the attachments go
    const withOnes = plan.some((_, i) => i > 0 && Object.keys(valuesOf(i)).length);
    // the link of the record is typed in this save (a new record, or a changed link): the parents are those its values name; else those the record has when the save starts
    const links = plan.slice(1).some((w) => w.parent!.pairs.some((p) => b.columns.some((c) => sameOrigin(c.origin, plan.find((x) => x.alias === w.parent!.via)!.table, p.child) && Object.keys(req.values).some((n) => sameName(n, c.name)))));
    let parents: (number | null | 'ambiguous')[] | undefined;
    if (crossing && withOnes) {
      if (req.rowid === null || links) parents = lookParents(b, req.values, info, (i) => wdb(i));
      else { const at = locateRow(db, level, req.rowid, info); parents = at === 'ambiguous' ? plan.map(() => 'ambiguous' as const) : at; }
    }
    if (crossing) detachAll(db);
    const done = await within(dbs, async () => {
      let rowid = req.rowid;
      if (kl) { const got = locateKeyless(); if (got === 'gone') throw new Conflict('deleted'); fixed = got; }
      // the key row first, written or not: gone or re-linked, a "one" table must not be written through it (R8)
      const keyExpected = expectedOf(0);
      if (rowid !== null && keyExpected && Object.keys(keyExpected).length) {
        const c = expectedConflict(wdb(0), designOf(level, plan[0]), rowid, keyExpected);
        if (c) throw new Conflict(c.conflict);
      }
      // a link typed on an existing record whose join keeps no child without a parent must find that parent (DAO: "cannot find the record in the table on the 1 side"; a Null finds none)
      if (rowid !== null || kl) {
        // a link of several fields typed in part: the others are the record's own (an existing record), or the parent's the row shows (a row without its key record)
        const full: Record<string, CellInput> = { ...req.values };
        for (let j = 1; j < plan.length; j++) {
          const w = plan[j]!;
          if (w.parent!.via !== plan[0]!.alias) continue;
          for (const p of w.parent!.pairs) {
            const c = b.columns.find((x) => sameOrigin(x.origin, plan[0]!.table, p.child));
            if (!c || Object.keys(full).some((n) => sameName(n, c.name))) continue;
            let sel: ReturnType<DatabaseSync['prepare']>, id: number | null | 'ambiguous' | undefined;
            if (kl) { const od = designOf(level, w); sel = wdb(j).prepare(`SELECT ${quoteIdent(fieldOf(od, p.field).name)} FROM ${quoteIdent(od.name)} WHERE rowid = ?`); id = fixed?.[j]; }
            else { const kd = designOf(level, plan[0]!); sel = wdb(0).prepare(`SELECT ${quoteIdent(fieldOf(kd, p.child).name)} FROM ${quoteIdent(kd.name)} WHERE rowid = ?`); id = rowid; }
            if (typeof id !== 'number') continue;
            sel.setReturnArrays(true);
            full[c.name] = ((sel.get(id) as unknown as SqlValue[] | undefined)?.[0] ?? null) as CellInput;
          }
        }
        const hit: boolean[] = plan.map(() => false);   // the edges the typed links reach: the link itself, and the parents below it
        const typedAt = new Set<string>();
        for (let j = 1; j < plan.length; j++) {
          const w = plan[j]!, via = plan.findIndex((x) => x.alias === w.parent!.via), vt = plan[via]!;
          const typed = w.parent!.pairs.find((p) => b.columns.some((c) => sameOrigin(c.origin, vt.table, p.child) && Object.keys(req.values).some((n) => sameName(n, c.name))));
          if (typed) typedAt.add(w.alias);
          hit[j] = !!typed || hit[via]!;
        }
        const found = lookParents(b, full, info, (i) => wdb(i), typedAt);   // chains: the parent found is the child of the next
        for (let j = 1; j < plan.length; j++) {
          const w = plan[j]!, via = plan.findIndex((x) => x.alias === w.parent!.via);
          const typed = typedAt.has(w.alias) ? w.parent!.pairs.find((p) => b.columns.some((c) => sameOrigin(c.origin, plan[via]!.table, p.child) && Object.keys(req.values).some((n) => sameName(n, c.name)))) : undefined;
          if (hit[j] && w.parent!.required && found[j] === null) throw new Refused(mapped(via, [{ field: (typed ?? w.parent!.pairs[0]!).child, code: 'noParent', table: w.table }]));
        }
      }
      const keyValues = valuesOf(0);
      if (kl) {
        // the key record this row has none of is made when a field of it is typed, linked to the records the row has (a typed link wins; the parents it lacks: noParent)
        if (Object.keys(keyValues).length) {
          const kd = designOf(level, plan[0]);
          const link: Record<string, CellInput> = {};
          for (let i = 1; i < plan.length; i++) {
            const w = plan[i]!;
            if (w.parent!.via !== plan[0]!.alias) continue;
            if (fixed![i] === 'ambiguous') throw new Refused([{ field: first(0), code: 'readOnly', table: w.table }]);
            if (fixed![i] === null) throw new Refused([{ field: first(0), code: 'noParent', table: w.table }]);
            const od = designOf(level, w);
            for (const p of w.parent!.pairs) {
              const s = wdb(i).prepare(`SELECT ${quoteIdent(fieldOf(od, p.field).name)} FROM ${quoteIdent(od.name)} WHERE rowid = ?`); s.setReturnArrays(true);
              const name = fieldOf(kd, p.child).name;
              link[name] = ((s.get(fixed![i] as number) as unknown as SqlValue[] | undefined)?.[0] ?? null) as CellInput;
              // the link typed must be the parent's (Access: "the current field must match the join key of the table on the 1 side")
              if (Object.hasOwn(keyValues, name) && String(keyValues[name] ?? '') !== String(link[name] ?? '')) throw new Refused(mapped(0, [{ field: name, code: 'noParent', table: w.table }]));
            }
          }
          const r = await insertRow(wdb(0), kd, { ...link, ...keyValues }, info, undefined, { enforceMask: true, typed: true });
          if (!r.ok) throw new Refused(mapped(0, r.errors));
          rowid = r.rowid;
        }
      } else if (rowid === null || Object.keys(keyValues).length) {
        const kd = designOf(level, plan[0]);
        if (rowid === null) {
          const r = await insertRow(wdb(0), kd, keyValues, info, undefined, { enforceMask: true, typed: true });
          if (!r.ok) throw new Refused(mapped(0, r.errors));
          rowid = r.rowid;
        } else rowid = (await update(0, kd, rowid, keyValues)).rowid;   // a key that is the rowid: the row's new number
      }
      for (let i = 1; i < plan.length; i++) {
        const values = valuesOf(i);
        if (!Object.keys(values).length) continue;
        const at = crossing ? parents ?? plan.map(() => 'ambiguous' as const) : rowid === null ? fixed! : locateRow(db, level, rowid, info); // again for each table: a chain's link may have just changed
        if (at === 'ambiguous' || at[i] === 'ambiguous') throw new Refused([{ field: first(i), code: 'readOnly', table: plan[i].table }]);
        if (at[i] === null) throw new Refused([{ field: first(i), code: 'noParent', table: plan[i].table }]);
        await update(i, designOf(level, plan[i]), at[i] as number, values);
      }
      return { ok: true as const, rowid: rowid ?? kl!.ref, table: designOf(level, plan[0]).name, values: crossing ? {} : rowid === null ? readValues(null, fixed) : readValues(rowid), ...(cascaded.length && { renumbered: cascaded }) };
    });
    if (crossing) several!.attach();
    return crossing ? { ...done, values: readValues(done.rowid as number) } : done;
  } catch (e) {
    if (e instanceof Refused) return { ok: false, errors: e.errors };
    if (e instanceof Conflict) several?.attach();   // the transactions let the attached files go: the values of the record as it is now are read through them again
    if (e instanceof Conflict) return e.conflict === 'deleted' ? { ok: false, conflict: 'deleted' } : { ok: false, conflict: 'changed', current: kl ? readValues(null, fixed ?? plan.map(() => null)) : readValues(req.rowid!) };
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


/** The ON equalities of "one" table `w`, the child side bound to `child`: SQL over `od`'s own columns. */
function parentCond(w: WriteTable, od: TableDesign, vd: TableDesign, child: SqlValue[], info: LocaleInfo): { sql: string; params: SqlParam[] } {
  const refs = new Map<object, SqlRef>();
  const eq = w.parent!.pairs.map((p, k): Expr => {
    const l: Expr = { k: 'id', name: p.field }, r: Expr = { k: 'id', name: p.child };
    refs.set(l, { sql: quoteIdent(fieldOf(od, p.field).name), params: [], type: fieldOf(od, p.field).props.type });
    refs.set(r, { sql: '?', params: [child[k]!], type: fieldOf(vd, p.child).props.type });
    return { k: 'bin', op: '=', l, r };
  });
  return compileSql(eq.reduce((l, r): Expr => ({ k: 'bin', op: 'And', l, r })), { fields: [], locale: info.locale, ref: (n) => refs.get(n) ?? null });
}

/** The rowid of each "one" table of the plan for a record whose link values are in `values` (a new record, or a changed link), each found on its own table's connection
 *  (`dbOf(i)`): nothing is read across attached files while transactions are open. null: no parent; 'ambiguous': several. Chains: the parent found before is the child of the next. */
function lookParents(b: BoundQuery, values: Record<string, CellInput>, info: LocaleInfo, dbOf: (i: number) => DatabaseSync, typed?: Set<string>): (number | null | 'ambiguous')[] {
  const plan = b.writePlan!, level = b.writeLevel!;
  const found = new Map<string, Record<string, SqlValue> | null>();
  return plan.map((w, i) => {
    if (i === 0) return null;
    const child = linkValues(b, w, values, info, typed?.has(w.alias) ? new Map() : found);   // a link typed on the child counts, not the child's stored one
    if (!child) return null;
    const via = plan.find((x) => x.alias === w.parent!.via)!;
    const od = designOf(level, w), c = parentCond(w, od, designOf(level, via), child, info);
    const rows = run(dbOf(i), `SELECT rowid, ${od.fields.map((x) => quoteIdent(x.name)).join(', ')} FROM ${quoteIdent(od.name)} WHERE ${c.sql} LIMIT 2`, c.params);
    found.set(w.alias, rows.length === 1 ? Object.fromEntries(od.fields.map((x, k) => [x.name, rows[0]![k + 1]!])) : null);
    return rows.length === 0 ? null : rows.length > 1 ? 'ambiguous' : Number(rows[0]![0]);
  });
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
    const cond = parentCond(w, od, vd, child, info);
    const at = level.sources.find((s) => s.alias === w.alias)?.source;   // a table of another source is attached to this connection under its schema
    const from = (isMixed(b.source) && at !== undefined && at !== LOCAL_SOURCE ? `"${schemaOf(at)}".` : '') + quoteIdent(od.name);
    const rows = run(db, `SELECT ${od.fields.map((x) => quoteIdent(x.name)).join(', ')} FROM ${from} WHERE ${cond.sql} LIMIT 2`, cond.params);
    const row = rows.length === 1 ? Object.fromEntries(od.fields.map((x, i) => [x.name, rows[0][i]])) : null;
    found.set(w.alias, row);
    for (const c of b.columns) if (!c.multi && sameOrigin(c.origin, w.table)) out.push([c.name, row?.[c.origin!.field] ?? null]);
  }
  return Object.fromEntries(out);
}
