// Requêtes action (A3) : Création de table, Ajout, Mise à jour et Suppression. Les lignes visées sont lues par un SELECT
// compilé et autorisé (compileAction), puis écrites une à une par la couche d'écriture (règles, Null interdit, relations et
// cascades, comme une saisie en feuille de données ; jamais les masques), dans une seule transaction.
import type { DatabaseSync } from 'node:sqlite';
import type { ActionResult, Renumbered, RowWriteResult, RunActionOptions } from '../../shared/api';
import type { CellInput, SqlValue } from '../../shared/coerce';
import { ExprRuntimeError, type Expr } from '../../shared/expr/ast';
import { toStored } from '../../shared/expr/evaluate';
import { decodeValue, type SqlOut } from '../../shared/expr/sql';
import { defaultProps, quoteIdent, sameName, type FieldDef, type FieldProps, type TableDesign } from '../../shared/field-types';
import type { LocaleInfo } from '../../shared/locale-format';
import { isMixed, LOCAL_SOURCE, Materialized, type BoundColumn, type BoundQuery, type BoundSource } from '../../shared/query/bind';
import { invalidQueryError } from '../../shared/query/definition';
import { printSql } from '../../shared/query/print';
import { relationsOf, createTable, dataDesign, DesignValidationError, dropTable, isQueryName, listTables, NameExistsError, tableDesign } from '../db/schema';
import { inTransactionAsync } from '../db/tx';
import { isLinkName } from '../links/store';
import { macroWrites } from '../db/data-macro-run';
import { deleteRowsWithMacros, insertRow, updateRow } from '../db/write-layer';
import { compileAction, compileUpdateRows, idsOf, recordsOf } from './compile';
import { writeTarget } from '../../shared/query/bind';
import { detachAll } from './attach';
import { copyOthers } from './materialize';
import { paramValues, queryConn, resolve, run, type QueryCtx, type QueryDb, type QueryRef } from './source';

/** The most renumberings one action query reports per table; past it the table's held numbers are refused (`unknown`). */
const MAX_RENUMBERED = 100_000;
type FieldError = Extract<RowWriteResult, { errors: unknown }>['errors'][number];
type ByCause = Extract<ActionResult, { reason: 'rowErrors' }>['byCause'];
/** Access's causes of a refused row: a key (duplicate, missing parent, related records), else a rule (Validation Rule,
 *  Required, an AutoNumber changed…). `conversion` counts only the FIELDS set to Null (a value the field cannot store, an
 *  error value), as Access counts them. BaseCraft takes no record locks. */
export const causeOf = (code: FieldError['code']): 'key' | 'validation' => (['duplicate', 'noParent', 'related'].includes(code) ? 'key' : 'validation');
/** A refusal that rolls the whole run back. */
export class Refused extends Error {
  constructor(readonly result: ActionResult) { super('refused'); }
}

/** `UPDATE A, B SET A.x = …, B.y = …` (the engine runs it, one write to each table): the same query once per table, each with its own assignments (Update only; null otherwise).
 *  ponytail: each table is written in turn, so the second reads the first as it now is; the engine's order of evaluation is not measured. */
export function perTable(x: QueryDb, ref: QueryRef): QueryRef[] | null {
  let b: BoundQuery;
  try { b = resolve(x, ref, true); } catch { return null; }   // the usual error comes from prepare
  const body = b.query.body;
  // over tables, every table is written pass by pass (runAction): those of this base, of a linked file, of several sources (the others' rows are copied beside the written ones). One written source only.
  if (body.k !== 'update') return null;
  const written = new Set(body.set.map((s) => { const r = b.refs.get(s.target); const o = r?.kind === 'column' ? b.sources.find((x) => x.alias === r.alias) : undefined; return o?.kind === 'table' ? o.source : o && writeTarget(o, (r as { field: string }).field)?.src.source; }));
  if ((b.sources.length > 1 || b.sources[0]!.kind !== 'table') && b.sources.every((s) => s.kind === 'table' || recordsOf(s) !== null)) {
    if (written.size === 1) return null;
    // one pass writes tables of two sources (two files, two transactions): each table's values are read before either is written, which only one connection can do; refused, never written table by table
    if (body.set.length > 1) throw new Error('bc:serverNotSupported|updateTwoFiles|files');
  }
  const groups = new Map<string, typeof body.set>();
  for (const s of body.set) {
    const r = b.refs.get(s.target);
    if (r?.kind !== 'column') return null;
    groups.set(r.alias, [...(groups.get(r.alias) ?? []), s]);
  }
  if (groups.size < 2) return null;
  return [...groups.values()].map((set) => ({ kind: 'sql' as const, sql: printSql({ ...b.query, body: { ...body, set } }) }));
}

/** The bound action query of `ref` and its compiled rows (bc:invalidArgument for a select query; source.ts's errors). */
function prepare(x: QueryDb, ref: QueryRef, params: Record<string, CellInput>, info: LocaleInfo, b = resolve(x, ref, true)) {
  try {
    return { b, ...compileAction(b, paramValues(b, params, info), { locale: info.locale }) };
  } catch (e) {
    throw invalidQueryError(e, false) ?? e; // tooComplex
  }
}

/** The rows the query would write (distinct target rows for Delete and UPDATE DISTINCTROW, the join's rows for Update, as Access counts them; else the rows read) and the table it writes
 *  (Make-Table: the existing table it would replace, as spelled now, else its INTO name). */
export function actionCount(x: QueryDb, ref: QueryRef, params: Record<string, CellInput>, ctx: QueryCtx, resolved?: BoundQuery): { count: number; table: string } {
  const parts = perTable(x, ref);
  if (parts) {
    const counts = parts.map((part) => actionCount(x, part, params, ctx));
    return { count: Math.max(...counts.map((c) => c.count)), table: counts[0]!.table };   // the engine counts the rows of the join once
  }
  const { b, select, target } = prepare(x, ref, params, ctx.info, resolved);
  const toServer = b.targetSource !== undefined && queryConn(x).remote?.(b.targetSource) !== undefined;   // an Append into a server table: the rows are read here
  const readDb = queryConn(x).dbOf(b.source, false);
  const db = toServer ? readDb : b.targetSource === undefined || b.targetSource === b.source ? readDb : queryConn(x).dbOf(b.targetSource, false);   // where it writes (its tables' names)
  const count = Number(run(readDb, `SELECT count(${select.hasRowid && !(b.query.body.k === 'update' && !b.query.body.distinctRow) ? 'DISTINCT "bcx_rowid"' : '*'}) FROM (${select.sql})`, select.params)[0][0]);
  const table = b.query.body.k === 'select' ? listTables(db).find((x) => sameName(x.name, target))?.name ?? target : b.keyTable ?? target; // a link's own name
  return { count, table };
}

/** Each encoded value converted as its field stores it; a value that is an error becomes Null (`nulled`: expressionError),
 *  as Access writes a type conversion failure. */
function inputs(fields: FieldDef[], cells: SqlOut[], info: LocaleInfo): { values: Record<string, CellInput>; nulled: FieldError[] } {
  const values: Record<string, CellInput> = {};
  const nulled: FieldError[] = [];
  for (const [i, fd] of fields.entries()) {
    try {
      values[fd.name] = toStored(fd, decodeValue(cells[i]!), info);
    } catch (e) {
      if (!(e instanceof ExprRuntimeError)) throw e;
      values[fd.name] = null;
      nulled.push({ field: fd.name, code: 'expressionError' });
    }
  }
  return { values, nulled };
}

/** A Make-Table field: the column's type and size only, as Access (no key, no rule, not required); AutoNumber -> Long Integer. */
function madeField(c: BoundColumn): FieldDef {
  if (c.type === 'autoNumber') return { name: c.name, props: { ...defaultProps('number'), numberSize: 'longInteger' } };
  const props: FieldProps = defaultProps(c.type);
  for (const k of ['numberSize', 'precision', 'scale', 'size'] as const) if (c.props[k] !== undefined) Object.assign(props, { [k]: c.props[k] });
  return { name: c.name, props };
}

/**
 * Runs the action query `ref` (Access's protocol): every row through the write layer, in one transaction. A row refused
 * (rules, Required, noParent, duplicate…) or a field set to Null (a value it cannot store: nullOnConversion) rolls everything
 * back (`rowErrors`, counted by cause) unless `skipFailures`: the valid rows are then written, with those Nulls. A delete that related records refuse deletes the rows they do not hold the same way
 * (key violations), or is refused as a whole (`related`) when they hold every row. Make-Table never replaces a query (`nameExists`), replaces an existing table only with `replaceTable`
 * (`tableExists`), after dropTable (`hasRelations`, `related`); a column name no field can take: `badColumnName`.
 */
export async function runAction(x: QueryDb, ref: QueryRef, params: Record<string, CellInput>, opts: RunActionOptions, ctx: QueryCtx & { now: () => Date; tick?: (done: number, total: number) => Promise<void> }, resolved?: BoundQuery): Promise<ActionResult> {
  const own: { end?: () => void } = {};
  try { return await runOne(x, ref, params, opts, ctx, resolved, own); } finally { own.end?.(); }
}

async function runOne(x: QueryDb, ref: QueryRef, params: Record<string, CellInput>, opts: RunActionOptions, ctx: QueryCtx & { now: () => Date; tick?: (done: number, total: number) => Promise<void> }, resolved: BoundQuery | undefined, own: { end?: () => void }): Promise<ActionResult> {
  const parts = perTable(x, ref);
  if (parts) {
    const front = queryConn(x).dbOf('local', true);
    try {
      return await inTransactionAsync(front, async (): Promise<ActionResult> => {
        let count = 0;
        for (const part of parts) {
          const r = await runAction(x, part, params, opts, ctx);
          if (!r.ok) throw new Refused(r);   // one table refused: nothing is written
          count = Math.max(count, r.count);
        }
        return { ok: true, count };
      });
    } catch (x2) {
      if (x2 instanceof Refused) return x2.result;
      throw x2;
    }
  }
  const { b, select, target } = prepare(x, ref, params, ctx.info, resolved);
  const db = queryConn(x).dbOf(b.targetSource ?? b.source, true); // a Make-Table's is the front-end (PF4); an Append's the source of its target
  const body = b.query.body;
  // read first (a query may read its own target), where its tables are: over several sources, on the front-end with the others attached
  // an UPDATE through a join of several sources: the passes run where it writes, the rows of the other sources copied there first (they are not written)
  const several = body.k === 'update' && isMixed(b.source) && b.targetSource !== undefined && !isMixed(b.targetSource) && (b.sources.length > 1 || b.sources[0]!.kind !== 'table') && b.sources.every((s) => s.kind === 'table' || recordsOf(s) !== null);
  const pb: BoundQuery = several ? { ...b, source: b.targetSource!, materialized: Object.assign(new Materialized(b.materialized), { names: new Map(b.materialized?.names) }) } : b;
  if (several) own.end = copyOthers(pb, b.targetSource!, db, (id) => queryConn(x).dbOf(id, false));
  const readDb = several || b.targetSource === undefined || b.targetSource === b.source ? db : queryConn(x).dbOf(b.source, false);
  // an UPDATE over several tables of this base: its rows are the join's rows (one pass each), read once, in the order they are applied
  const upd = body.k === 'update' && !isMixed(pb.source) && (b.sources.length > 1 || b.sources[0]!.kind !== 'table') ? compileUpdateRows(pb, paramValues(b, params, ctx.info), { locale: ctx.info.locale }, (src, f) => firstOfIndex(sourceDb(x, src), src.design!.name, f)) : null;
  // a saved query of its own ORDER BY, alone in the FROM, hands its rows out in that order (DAO: UPDATE q_top SET id = id + 1 over id DESC); any other join, by the records' numbers
  const queryOrder = b.sources.length === 1 && b.sources[0]!.kind === 'query' && (b.sources[0]!.inner?.query.body as { orderBy?: unknown[] } | undefined)?.orderBy?.length;
  const rows = upd
    ? (run(readDb, upd.snap.sql, upd.snap.params) as unknown as SqlOut[][]).sort((p, q) => { if (queryOrder) return 0; for (let i = upd.parts.some((y) => y.desc) ? 1 : 0; i <= upd.parts.length; i++) { const d = Number(p[i]) - Number(q[i]); if (d) return upd.parts[i - 1]?.desc ? -d : d; } return 0; })
    : run(readDb, select.sql, select.params) as unknown as SqlOut[][];
  const existing = body.k === 'select' ? listTables(db).find((x) => sameName(x.name, target))?.name : undefined; // Make-Table's
  if (body.k === 'select') {
    if (isQueryName(db, target) || isLinkName(db, target)) return { ok: false, reason: 'nameExists', table: target };
    if (existing && !opts.replaceTable) return { ok: false, reason: 'tableExists', table: existing };
  }
  const info = ctx.info;
  let written = 0;
  let failed = 0;
  let nulledFields = 0;
  let counted: number | undefined;   // an UPDATE over a join: the passes that wrote, not the records written
  const errors: FieldError[] = [];
  const byCause: ByCause = { conversion: 0, key: 0, lock: 0, validation: 0 };
  const renumbered = new Map<string, Renumbered[]>();   // by table, in order; past MAX_RENUMBERED a table is only said to be unknown
  const unknown = new Set<string>();
  const renumber = (e: Renumbered) => {
    if (unknown.has(e.table)) return;
    const l = renumbered.get(e.table) ?? [];
    if (l.length >= MAX_RENUMBERED) { unknown.add(e.table); renumbered.delete(e.table); return; }
    l.push(e);
    renumbered.set(e.table, l);
  };
  /** A row: its values converted, then written by `write`. */
  const row = async (v: ReturnType<typeof inputs>, write: (values: Record<string, CellInput>) => Promise<RowWriteResult>) => {
    const r = await write(v.values);
    if (ctx.tick && (written + failed) % 500 === 499) await ctx.tick(written + failed + 1, rows.length); // the status bar's numbers: the rows of the read are the total
    if (r.ok) {
      written++;
      const nulled = [...v.nulled, ...(r.nulled ?? [])];
      nulledFields += nulled.length;
      byCause.conversion += nulled.length;
      for (const e of nulled) if (errors.length < 5) errors.push(e);
      return;
    }
    if (!('errors' in r)) throw new Error('unexpected write conflict'); // an action query sends no expected values (R8)
    failed++;
    byCause[causeOf(r.errors[0]!.code)]++;
    if (errors.length < 5) errors.push(r.errors[0]!);
  };

  detachAll(db);   // read: the other sources it read are let go, a write transaction would start on them too
  try {
    return await inTransactionAsync(db, async (): Promise<ActionResult> => {
      let total = rows.length;
      if (body.k === 'delete') {
        const design = dataDesign(db, target);
        const ids = [...new Set(rows.map((r) => Number(r[0])))];
        const all = await deleteRowsWithMacros(db, design, ids, info, ctx.now);
        if (all.ok) return { ok: true, count: all.count };
        // refused: row by row, the rows related records hold are key violations (Access)
        for (const id of ids) {
          await row({ values: {}, nulled: [] }, async () => {
            const one = all.reason === 'macroRunaway' ? all : await deleteRowsWithMacros(db, design, [id], info, ctx.now);   // a macro out of time: the rows are not tried one by one
            return one.ok ? { ok: true, rowid: id, values: [] }
              : { ok: false, errors: [one.reason === 'macroRunaway' ? { field: '', code: 'macroRunaway', table: one.table } : one.reason === 'dataMacro' ? { field: '', code: 'validation', message: one.message } : { field: '', code: 'related', ...(one.table !== undefined && { table: one.table }) }] };
          });
        }
        if (!written) throw new Refused({ ok: false, reason: 'related', table: all.table ?? '' }); // nothing to run anyway
        total = ids.length;
      } else if (body.k === 'update') {
        // Access refuses an UPDATE that sets an AutoNumber before it reads a row: also when no row matches (measured, error 3113)
        const setOf = body.set.map((s) => {
          const r = b.refs.get(s.target);
          const outer = b.sources.find((x) => r?.kind === 'column' && x.alias === r.alias)!;
          // a column of a saved query is a field of the table behind it, written on the record of that table the row is made of
          const w = outer.kind === 'table' ? { src: outer, field: (r as { field: string }).field } : writeTarget(outer, (r as { field: string }).field)!;
          const d = dataDesign(db, w.src.design!.name);
          return { alias: outer.alias, leaf: w.src, design: d, field: d.fields.find((x) => sameName(x.name, w.field))! };
        });
        const auto = setOf.find((x) => x.field.props.type === 'autoNumber');
        if (auto && !rows.length) throw new Refused({ ok: false, reason: 'rowErrors', failed: 0, total: 0, errors: [{ field: auto.field.name, code: 'readOnly' }], byCause: { conversion: 0, key: 0, lock: 0, validation: 1 } });
        if (upd) {
          // A join over several tables, run as Access does (measured with DAO): each ROW of the join is a pass, whatever is Null in it, and the passes are applied in
          // turn, in the order of the rowids of the row's tables. The rows, and the WHERE, are those read first; each pass reads the SET values of the records as the
          // passes before left them (SET P.Total = P.Total + C.Qty adds up the children) and then writes every table the SET names, all from those values.
          // UPDATE DISTINCTROW applies one pass for each combination of records of the tables its SET names.
          const k = upd.parts.length;   // the records of a row: one for a table, those a saved query's row is made of for a query
          const groups: { at: number; design: TableDesign; fields: FieldDef[]; cells: number[] }[] = [];
          for (const [i, x] of setOf.entries()) {
            const at = upd.parts.findIndex((y) => y.src === x.leaf);
            let g = groups.find((y) => y.at === at);
            if (!g) groups.push(g = { at, design: x.design, fields: [], cells: [] });
            g.fields.push(x.field);
            g.cells.push(i);
          }
          const named = new Set<number>();
          const refOf = (e: Expr) => { const r = b.refs.get(e); if (r?.kind === 'column') named.add(upd.aliases.indexOf(r.src.alias)); };
          for (const sx of body.set) { refOf(sx.target); idsOf(sx.value).forEach(refOf); }
          const told = new Set<string>();
          const now = new Map<string, number>();   // a record whose key changed: its rowid now
          const done = new Set<string>();          // a record already written: its values are no longer those of the first read
          let everything = false;                  // a key changed (the cascade wrote other records), or a data macro wrote: every later pass reads live
          let passes = 0;
          let good = 0;
          let stamp = macroWrites();   // a data macro wrote since the last pass: this pass reads live (measured r2148_5)
          for (const r of rows) {
            const ids = r.slice(1, 1 + k).map((x) => (x === null ? null : Number(x)));
            const keys = ids.map((id, i) => (id === null ? null : `${upd.parts[i]!.table}:${id}`));
            if (body.distinctRow) { const key = ids.filter((_, i) => named.has(upd.parts[i]!.alias)).join(','); if (told.has(key)) continue; told.add(key); }
            let cells = r.slice(1 + k);
            if (everything || macroWrites() !== stamp || keys.some((x) => x !== null && done.has(x))) {
              const live = run(db, upd.pinned.sql, [...upd.pinned.params, ...ids.map((id, i) => (id === null ? null : now.get(keys[i]!) ?? id))]) as unknown as SqlOut[][];
              if (!live.length) continue;   // the record is gone
              cells = live[0]!;
            }
            passes++;
            stamp = macroWrites();
            const before = failed + nulledFields;
            for (const g of groups) {
              const id = ids[g.at];
              if (id === null) {   // the row has no record of this table (the other side of an outer join): Access appends one, with these values only (measured)
                await row(inputs(g.fields, g.cells.map((i) => cells[i]!), info), (v) => insertRow(db, g.design, v, info, ctx.now, { enforceMask: false, allowAutoNumber: true, nullOnConversion: true }));
                continue;
              }
              const key = keys[g.at]!;
              const at = now.get(key) ?? id;
              await row(inputs(g.fields, g.cells.map((i) => cells[i]!), info), async (v) => {
                const w = await updateRow(db, g.design, at, v, info, ctx.now, { enforceMask: false, nullOnConversion: true });
                if (w.ok) {
                  if (w.rowid !== at) { renumber({ table: g.design.name, old: at, to: w.rowid }); now.set(key, w.rowid); everything = true; }
                  if (w.renumbered?.length) everything = true;
                  w.renumbered?.forEach(renumber);
                }
                return w;
              });
              done.add(key);
            }
            if (failed + nulledFields === before) good++;
          }
          total = passes;
          counted = good;
        } else {
          const design = setOf[0]!.design, fields = setOf.map((x) => x.field);
          const seen = new Set<number>();
          let stamp = macroWrites();
          for (const r0 of rows) {
            const rowid = Number(r0[0]);
            if (seen.has(rowid)) continue; // a join gives a row more than once: its first values win
            seen.add(rowid);
            let r = r0;
            // row by row, as Access: a macro that wrote since the last row may have changed what this row's values are made of (measured r2148_5)
            if (macroWrites() !== stamp && select.hasRowid) {
              const again = run(readDb, `SELECT * FROM (${select.sql}) WHERE "bcx_rowid" = ?`, [...select.params, rowid]) as unknown as SqlOut[][];
              if (again[0]) r = again[0];
            }
            stamp = macroWrites();
            await row(inputs(fields, r.slice(1), info), async (v) => {
              const w = await updateRow(db, design, rowid, v, info, ctx.now, { enforceMask: false, nullOnConversion: true });
              if (w.ok) { if (w.rowid !== rowid) renumber({ table: design.name, old: rowid, to: w.rowid }); w.renumbered?.forEach(renumber); }
              return w;
            });
          }
          total = seen.size;
        }
      } else {
        let design: TableDesign;
        if (body.k === 'select') { // Make-Table
          if (existing) {
            const d = dropTable(db, existing);
            if (!d.ok) throw new Refused(d.reason === 'referenced' ? { ok: false, reason: 'related', table: d.table } : { ok: false, reason: 'hasRelations' });
          }
          try {
            createTable(db, { name: target, fields: b.columns.map(madeField) });
          } catch (e) { // a column name no field can take (T.F, the name of two sources' fields): the old table stays
            if (e instanceof DesignValidationError) throw new Refused({ ok: false, reason: 'badColumnName', column: e.errors.find((x) => x.field)?.field ?? '' });
            if (e instanceof NameExistsError) throw new Refused({ ok: false, reason: 'nameExists', table: target });
            throw e;
          }
          design = tableDesign(db, target);
        } else design = dataDesign(db, target);
        // a field list, else (Append from a SELECT) each output column's field of the same name, else every field in order
        const names = body.k !== 'insert' ? null : b.insertFields ?? (body.columns.length ? body.columns
          : 'values' in body.source ? null : b.selects.get(body.source)!.columns.map((c) => c.name));
        const fields = names ? names.map((n) => design.fields.find((x) => sameName(x.name, n))!) : design.fields;
        const parts = body.k === 'insert' ? b.insertParts : undefined;
        if (parts) {
          // an outer join's tables: a record each, the parents first, each child linked to the parents made (the join fields read back from them)
          const opts = { enforceMask: false, allowAutoNumber: true, nullOnConversion: true, bulk: true };
          for (const r of rows) {
            const nulled: FieldError[] = [];
            await row({ values: {}, nulled }, async () => {
              const made: Record<string, SqlValue>[] = [];
              let last: RowWriteResult = { ok: true, rowid: 0, values: [] };
              for (const p of parts) {
                const pd = dataDesign(db, p.table);
                const inp = inputs(p.fields.map((n) => pd.fields.find((x) => sameName(x.name, n))!), p.cols.map((k) => r[k]!), info);
                nulled.push(...inp.nulled);
                for (const l of p.links ?? []) for (const pr of l.pairs) inp.values[pr.child] = (made[l.parent]?.[pr.field] ?? null) as CellInput;
                last = await insertRow(db, pd, inp.values, info, ctx.now, opts);
                if (!last.ok) return last;
                const got = db.prepare(`SELECT * FROM ${quoteIdent(pd.name)} WHERE rowid = ?`).get(last.rowid) as Record<string, SqlValue> | undefined;
                made.push(got ?? {});
              }
              return last;
            });
          }
        } else for (const r of rows) {
          await row(inputs(fields, r, info), async (v) => {
            // a join that needs the parent's record: the typed link must find it (DAO: "cannot find the record in the table on the 1 side")
            for (const par of b.insertParents ?? []) {
              const pd = dataDesign(db, par.table);
              const vals = par.pairs.map((p) => v[fields.find((x) => sameName(x.name, p.child))?.name ?? p.child] ?? null);
              const ok = !vals.some((x) => x === null || x === '') && run(db, `SELECT 1 FROM ${quoteIdent(pd.name)} WHERE ${par.pairs.map((p) => `${quoteIdent(p.field)} = ?`).join(' AND ')} LIMIT 1`, vals as SqlValue[]).length > 0;
              if (!ok) return { ok: false, errors: [{ field: par.pairs[0]!.child, code: 'noParent', table: par.table }] } as RowWriteResult;
            }
            return insertRow(db, design, v, info, ctx.now, { enforceMask: false, allowAutoNumber: true, nullOnConversion: true, bulk: true });
          });
        }
      }
      if ((failed || nulledFields) && !opts.skipFailures) throw new Refused({ ok: false, reason: 'rowErrors', failed, total, errors, byCause });
      return { ok: true, count: counted ?? written, ...(renumbered.size && { renumbered: [...renumbered.values()].flat() }), ...(unknown.size && { unknown: [...unknown] }) };
    });
  } catch (e) {
    if (e instanceof Refused) return e.result;
    throw e;
  }
}

/** DAO runs the passes over a null-extended table first to last when its link field starts an index: what the file holds (the key by its first field, whatever its length, unique and other indexes, one made by raw SQL)
 *  or an enforced relationship (an unenforced one makes none). */
function firstOfIndex(db: DatabaseSync, table: string, field: string): boolean {
  try { return firstOfIndexOf(db, table, field); } catch { return false; }   // a copy of a text or Excel file holds no relationship tables
}
function firstOfIndexOf(db: DatabaseSync, table: string, field: string): boolean {
  const q = quoteIdent(table), name = (r: unknown) => String((r as { name: unknown }).name ?? '');
  if ((db.prepare(`PRAGMA table_info(${q})`).all() as { name: string; pk: number }[]).some((c) => c.pk === 1 && sameName(c.name, field))) return true;
  if ((db.prepare(`PRAGMA index_list(${q})`).all() as unknown[]).some((i) => (db.prepare(`PRAGMA index_info(${quoteIdent(name(i))})`).all() as { seqno: number; name: string | null }[]).some((c) => c.seqno === 0 && c.name !== null && sameName(c.name, field)))) return true;
  return relationsOf(db, table).some((r) => r.enforce && sameName(r.childTable, table) && sameName(r.childFields[0]!, field));
}

/** The connection a table's source is read on (its indexes are read there); the front-end when it cannot be told. */
function sourceDb(x: QueryDb, s: BoundSource): DatabaseSync {
  try { return queryConn(x).dbOf(s.source ?? LOCAL_SOURCE, false); } catch { return queryConn(x).dbOf(LOCAL_SOURCE, false); }
}
