// Comptage et lecture paginée, triée et filtrée (utilisée par la feuille de données) ; listes des champs Liste de choix.
import { bracket } from '../../shared/expr/lexer';
import type { DatabaseSync } from 'node:sqlite';
import { RowCap, readAll } from './read-cap';
import { listItemText, listItemValue, type SqlValue } from '../../shared/coerce';
import { fromStored } from '../../shared/expr/evaluate';
import { toText } from '../../shared/expr/library';
import type { LookupData } from '../../shared/api';
import {
  accessColumns, DEFAULT_COLUMN_WIDTH, lookupOf, sameName, shownColumns, valueListRows, type FieldDef, type FieldProps, type LookupProps, type TableDesign, type TableLookup,
} from '../../shared/field-types';
import type { LocaleInfo } from '../../shared/locale-format';
import { attachmentCountSql } from './attachments';
import { aggregateRun, type AggregateSpec } from './aggregate';
import { compileFilter } from './filter';
import { ensureTextKeys } from '../query/text-keys';
import { multiFilter } from './multi-columns';
import { pickName, quoteIdent, tableDesign, tableNames } from './schema';
import { rowSourceRef, sourceLookupRows } from '../query/source';

import type { FieldFilter, LookupRow, PageRequest, RowPage } from '../../shared/api';
import type { SortSpec } from '../../shared/record-source';
export type { LookupRow, PageRequest, RowPage };

/** A table at least this big finds a text equality through a key table (built once, kept until something is written): a scan of bc_cmp costs more than building it. */
const KEYED_ROWS = 5000;
/** The highest rowid, as a size (O(1)); 0 for a table with no rowid. */
const rowCount = (db: DatabaseSync, table: string): number => {
  try { return Number((db.prepare(`SELECT max(rowid) AS n FROM ${quoteIdent(table)}`).get() as { n: number | bigint | null }).n ?? 0); } catch { return 0; }
};

/** ` WHERE …` for a filter and a Where Condition (see compileFilter), '' without either. A criterion on a field the table lacks is the one of a multivalued
 *  column the datasheet draws (multi-columns.ts). */
function where(db: DatabaseSync, design: TableDesign, filter: FieldFilter[] | undefined, locale: string, cond?: string) {
  const all = filter ?? [];
  const own = all.filter((x) => design.fields.some((f) => sameName(f.name, x.field)));
  const f = compileFilter(design, own.length === all.length ? all : own, locale, cond, { textKeys: all.length > 0 && rowCount(db, design.name) > KEYED_ROWS });
  if (f.sql.includes('bcx_key_')) ensureTextKeys(db, f.sql, (n) => sameName(n, design.name)); // the key tables a text equality reads (text-keys.ts), made before the statement is
  const extra = own.length === all.length ? [] : all.filter((x) => !own.includes(x)).map((x) => multiFilter(db, design, x, locale));
  const sql = [...(f.sql ? [f.sql] : []), ...extra.map((x) => `(${x.sql})`)].join(' AND ');
  return { sql: sql ? ` WHERE ${sql}` : '', params: [...f.params, ...extra.flatMap((x) => x.params)] };
}

/** The rows `filter` and `cond` (a Where Condition) keep; `locale`: the data region (see compileFilter). */
export function countRows(db: DatabaseSync, table: string, filter: FieldFilter[] = [], locale = 'en-US', cond?: string): number {
  const w = filter.length || cond !== undefined ? where(db, tableDesign(db, table), filter, locale, cond) : { sql: '', params: [] };
  return Number((db.prepare(`SELECT count(*) AS n FROM ${quoteIdent(table)}${w.sql}`).get(...w.params) as { n: number | bigint }).n);
}

/** The totals of the fields `aggs` name (SQL: see aggregate.ts) over the rows `filter` and `cond` keep; an unknown field: bc:notFound. */
export function aggregateRows(db: DatabaseSync, design: TableDesign, aggs: readonly { field: string; fn: AggregateSpec['fn'] }[], filter: FieldFilter[] = [], locale = 'en-US', cond?: string): (number | string | null)[] {
  const specs = aggs.map((a) => {
    const fd = design.fields.find((x) => sameName(x.name, a.field));
    if (!fd) throw new Error('bc:notFound');
    return { col: quoteIdent(fd.name), fn: a.fn, numeric: fd.props.type !== 'dateTime' };
  });
  const w = where(db, design, filter, locale, cond);
  return specs.length ? aggregateRun(db, specs, `${quoteIdent(design.name)}${w.sql}`, w.params) : [];
}

/** Sort keys in order; `tie` breaks ties, in the direction of the last key: rowid, or another unique column for a table
 *  without one (a lookup's source). */
function orderBy(design: TableDesign, sorts: readonly SortSpec[], tie = 'rowid'): string {
  if (sorts.length === 0) return `${tie} ASC`;
  const keys = sorts.map((sort) => {
    const fd = design.fields.find((x) => sameName(x.name, sort.field));
    if (!fd) throw new Error('bc:invalidArgument'); // an unknown sort field is an invalid sort (contract 1.2)
    const dir = sort.dir === 'desc' ? 'DESC' : 'ASC';
    const nulls = dir === 'ASC' ? 'NULLS FIRST' : 'NULLS LAST';
    const c = quoteIdent(fd.name);
    const p = fd.props;
    return p.type === 'shortText' || p.type === 'longText' || p.type === 'hyperlink'
      ? `bc_okey(${c}) ${dir} ${nulls}, bc_gkey(${c}) ${dir}` // ties as Access compares: "zoe" before "Zoé"
      // ponytail: CAST AS REAL perd la précision au-delà de ~15-17 chiffres significatifs ; ces valeurs sont à égalité et retombent sur l'ordre rowid.
      : p.type === 'number' && p.numberSize === 'decimal' ? `CAST(${c} AS REAL) ${dir} ${nulls}`
      : p.type === 'yesNo' ? `-abs(${c}) ${dir} ${nulls}` // stored 1/0 (another tool: -1), sorted as Access's -1/0: Yes first ascending
      : `${c} ${dir} ${nulls}`;
  });
  return `${keys.join(', ')}, ${tie} ${sorts.at(-1)!.dir === 'desc' ? 'DESC' : 'ASC'}`;
}

/** Whether a sort goes through a snapshot of the sorted rowids: any sort, but one a single index (or the key) serves as it is written (a plain column, one key:
 *  the first page is then read straight from the index, in a few ms whatever the size of the table). */
const VOLATILE = /(?<![[\w])(Date|Now|Time|Timer|Rnd)(?![\w\]])/i;
function snapshotSort(db: DatabaseSync, design: TableDesign, sorts: readonly SortSpec[], req: { filter?: PageRequest['filter']; where?: string }): boolean {
  if (sorts.length === 0) return false;
  // a criterion that reads the clock or draws a number does not give the same rows a moment later: never kept (a snapshot lives until something is written)
  if (VOLATILE.test(req.where ?? '') || (req.filter ?? []).some((x) => VOLATILE.test(x.criteria))) return false;
  if (sorts.length > 1) return true;
  const fd = design.fields.find((x) => sameName(x.name, sorts[0]!.field));
  const p = fd?.props;
  if (!fd || !p || p.type === 'shortText' || p.type === 'longText' || p.type === 'hyperlink' || p.type === 'yesNo' || (p.type === 'number' && p.numberSize === 'decimal')) return !!fd;
  const served = db.prepare(`SELECT 1 FROM pragma_index_list(?) l, pragma_index_info(l.name) i WHERE i.seqno = 0 AND i.name = ? COLLATE NOCASE
    UNION ALL SELECT 1 FROM pragma_table_info(?) WHERE pk = 1 AND type = 'INTEGER' AND name = ? COLLATE NOCASE AND (SELECT count(*) FROM pragma_table_info(?) WHERE pk > 0) = 1 LIMIT 1`).get(design.name, fd.name, design.name, fd.name, design.name);
  return served === undefined;
}

/** Sorted-order snapshots by database: the ordered rowids of (table, sorts, filter, region), valid for one write sequence.
 *  ponytail: 8 B per row and at most SNAPSHOTS keys (100k rows: 0.8 MB each); key-based paging if bases reach tens of millions. */
const snapshots = new WeakMap<DatabaseSync, { seq: number; byKey: Map<string, Float64Array> }>();
const SNAPSHOTS = 4;

// Errors (contract 1.2): an invalid sort (unknown field) rejects bc:invalidArgument; the caller (Session) rejects bc:notFound
// for a missing table. ponytail: pagination par OFFSET, qui suffit jusqu'à environ 1 million de lignes ; au-delà, passer à une pagination par clé.
function snapshotIds(db: DatabaseSync, design: TableDesign, req: { filter?: PageRequest['filter']; where?: string }, locale: string, sorts: readonly SortSpec[], seq: number,
  w: { sql: string; params: SqlValue[] }, from: string): Float64Array {
  let cache = snapshots.get(db);
  if (cache?.seq !== seq) snapshots.set(db, (cache = { seq, byKey: new Map() }));
  const key = JSON.stringify([design.name, sorts, req.filter ?? [], req.where ?? null, locale]);
  let ids = cache.byKey.get(key);
  if (ids) cache.byKey.delete(key); // re-set below: most recent last
  else {
    const stmt = db.prepare(`SELECT rowid ${from}${w.sql} ORDER BY ${orderBy(design, sorts)}`);
    stmt.setReturnArrays(true);
    ids = Float64Array.from(stmt.all(...w.params) as unknown as [number | bigint][], ([id]) => Number(id));
    if (cache.byKey.size >= SNAPSHOTS) cache.byKey.delete(cache.byKey.keys().next().value!);
  }
  cache.byKey.set(key, ids);
  return ids;
}

/** The rowids alone of a page, in the order and under the filter of `readRows`, with no value read (a recordset's list of records). */
export function readRowIds(db: DatabaseSync, design: TableDesign, req: PageRequest & { where?: string }, locale = 'en-US', sorts: readonly SortSpec[] = req.sort ? [req.sort] : [], seq?: number): number[] {
  const w = where(db, design, req.filter, locale, req.where);
  const from = `FROM ${quoteIdent(design.name)}`;
  if (seq !== undefined && snapshotSort(db, design, sorts, req)) return Array.from(snapshotIds(db, design, req, locale, sorts, seq, w, from).subarray(req.offset, req.offset + req.limit));
  const stmt = db.prepare(`SELECT rowid ${from}${w.sql} ORDER BY ${orderBy(design, sorts)} LIMIT ? OFFSET ?`);
  stmt.setReturnArrays(true);
  return (stmt.all(...w.params, req.limit, req.offset) as unknown as [number | bigint][]).map(([id]) => Number(id));
}

/** With `seq` (the session's write sequence) and a sort no single index serves (text keys use UDFs, a number or date with no index): the rows come from a snapshot of the sorted rowids, built
 *  once per (table, sorts, filter, region) with the same ORDER BY (one sort of the whole
 *  table, not one per page), then sliced; the last SNAPSHOTS keys are kept until `seq` moves.
 *  `after`: only the records that follow this rowid, in the table's own order (no sort, offset 0, else bc:invalidArgument). A reader
 *  that goes through the table page after page (an export) reads each record once: an offset walks the table from its start again
 *  for every page, and a record deleted between two pages would shift the next one past a record never read. */
export function readRows(
  db: DatabaseSync, design: TableDesign, req: PageRequest & { where?: string; after?: number }, locale = 'en-US', sorts: readonly SortSpec[] = req.sort ? [req.sort] : [], seq?: number,
): RowPage {
  if (req.after !== undefined && (sorts.length > 0 || req.offset !== 0)) throw new Error('bc:invalidArgument');
  const names = design.fields.map((fd) => (fd.props.type === 'attachment' ? attachmentCountSql(db, fd) : quoteIdent(fd.name))); // an Attachment cell shows its file count
  const w = where(db, design, req.filter, locale, req.where);
  const from = `FROM ${quoteIdent(design.name)}`;
  if (seq === undefined || !snapshotSort(db, design, sorts, req)) {
    const cond = req.after === undefined ? w.sql : w.sql ? ` WHERE (${w.sql.slice(' WHERE '.length)}) AND rowid > ?` : ' WHERE rowid > ?';
    const stmt = db.prepare(`SELECT rowid, ${names.join(', ')} ${from}${cond} ORDER BY ${orderBy(design, sorts)} LIMIT ? OFFSET ?`);
    stmt.setReturnArrays(true); // positionnel : un champ peut porter n'importe quel nom
    const rows = readAll(stmt, [...w.params, ...(req.after === undefined ? [] : [req.after]), req.limit, req.offset], req.maxBytes === undefined ? undefined : new RowCap(req.maxBytes)) as unknown as SqlValue[][];
    return { rows: rows.map(([rowid, ...values]) => ({ rowid: Number(rowid), values })) };
  }
  const ids = snapshotIds(db, design, req, locale, sorts, seq, w, from);
  const page = ids.subarray(req.offset, req.offset + req.limit);
  const byId = new Map<number, SqlValue[]>();
  const cap = req.maxBytes === undefined ? undefined : new RowCap(req.maxBytes);
  for (let i = 0; i < page.length; i += 500) { // within SQLite's bound-parameter limit
    const chunk = Array.from(page.subarray(i, i + 500));
    const stmt = db.prepare(`SELECT rowid, ${names.join(', ')} ${from} WHERE rowid IN (${chunk.map(() => '?').join(', ')})`);
    stmt.setReturnArrays(true);
    for (const [rowid, ...values] of readAll(stmt, chunk, cap) as unknown as SqlValue[][]) byId.set(Number(rowid), values);
  }
  return { rows: Array.from(page, (rowid) => ({ rowid, values: byId.get(rowid)! })) };
}

const columnList = (db: DatabaseSync, design: TableDesign): string => design.fields.map((fd) => (fd.props.type === 'attachment' ? attachmentCountSql(db, fd) : quoteIdent(fd.name))).join(', ');

/** The statement of a read by key: `n` keys over `fields` (a key of one field: IN; of several: the pairs, searched through the index of the key's columns). */
export function keyedSql(db: DatabaseSync, design: TableDesign, fields: readonly string[], n = 1): string {
  const cols = fields.map(quoteIdent);
  const where = cols.length === 1 ? `${cols[0]} IN (${Array.from({ length: n }, () => '?').join(', ')})`
    : `(${cols.join(', ')}) IN (VALUES ${Array.from({ length: n }, () => `(${cols.map(() => '?').join(', ')})`).join(', ')})`;
  return `SELECT rowid, ${columnList(db, design)} FROM ${quoteIdent(design.name)} WHERE ${where} ORDER BY rowid LIMIT ? OFFSET ?`;
}

/** Whether a FOREIGN KEY of `table` is made of exactly these columns: a child key then holds the bytes of its parent's (SQLite compares them as stored), so a read by these
 *  bytes is exact whatever the type of the key (text with its case and accents, decimal, date, GUID). */
function foreignKeyOf(db: DatabaseSync, table: string, cols: readonly string[]): boolean {
  const byKey = new Map<number, string[]>();
  for (const r of db.prepare('SELECT id, "from" AS col FROM pragma_foreign_key_list(?)').all(table) as { id: number; col: string }[]) byKey.set(r.id, [...(byKey.get(r.id) ?? []), r.col]);
  return [...byKey.values()].some((c) => c.length === cols.length && c.every((x) => cols.some((y) => sameName(x, y))));
}

/** The rows of a table whose `fields` hold one of `by.keys` (the values of a multivalued field, by their parent's key), in rowid order, through the index. undefined: these
 *  fields are not joined to a parent by a foreign key (a relationship not enforced), the bytes then prove nothing and the caller reads by criteria. A field the table lacks: bc:notFound. */
export function readRowsByKey(db: DatabaseSync, design: TableDesign, by: { fields: readonly string[]; keys: readonly (readonly SqlValue[])[] }, offset: number, limit: number, maxBytes?: number): RowPage | undefined {
  const cols = by.fields.map((n) => design.fields.find((x) => sameName(x.name, n))?.name ?? (() => { throw new Error('bc:notFound'); })());
  if (!cols.length || !foreignKeyOf(db, design.name, cols)) return undefined;
  if (!by.keys.length) return { rows: [] };
  const stmt = db.prepare(keyedSql(db, design, cols, by.keys.length));
  stmt.setReturnArrays(true);
  const rows = readAll(stmt, [...by.keys.flatMap((k) => cols.map((_, i) => k[i] ?? null)), limit, offset], maxBytes === undefined ? undefined : new RowCap(maxBytes)) as unknown as SqlValue[][];
  return { rows: rows.map(([rowid, ...values]) => ({ rowid: Number(rowid), values })) };
}

/** The rows with these rowids, in no set order (a record gone is absent): a Data Entry form reads again only the records it added. */
export function readRowsByRowid(db: DatabaseSync, design: TableDesign, rowids: readonly number[], maxBytes?: number): RowPage {
  const cap = maxBytes === undefined ? undefined : new RowCap(maxBytes);
  const names = design.fields.map((fd) => (fd.props.type === 'attachment' ? attachmentCountSql(db, fd) : quoteIdent(fd.name)));
  const rows: RowPage['rows'] = [];
  for (let i = 0; i < rowids.length; i += 500) { // within SQLite's bound-parameter limit
    const chunk = rowids.slice(i, i + 500);
    const stmt = db.prepare(`SELECT rowid, ${names.join(', ')} FROM ${quoteIdent(design.name)} WHERE rowid IN (${chunk.map(() => '?').join(', ')})`);
    stmt.setReturnArrays(true);
    for (const [rowid, ...values] of readAll(stmt, chunk, cap) as unknown as SqlValue[][]) rows.push({ rowid: Number(rowid), values });
  }
  return { rows };
}

export const LOOKUP_MAX = 5000;

/** The source of a table lookup as it is now: its live table (resolved as table names are), its bound field and the list's
 *  columns (the first Column Count fields), the lookup as Access columns (accessColumns). undefined when the Row Source names
 *  no table (SQL or a query name: queryRowSource) or a field is gone: the list then degrades (raw values shown, nothing checked). */
export function lookupSource(db: DatabaseSync, l: TableLookup): { design: TableDesign; bound: FieldDef; columns: FieldDef[]; lookup: TableLookup } | undefined {
  const table = pickName(tableNames(db), l.table);
  if (table === undefined) return undefined;
  const design = tableDesign(db, table);
  const lookup = accessColumns(l, design.fields.map((x) => x.name));
  const bound = lookup && design.fields[(lookup.boundColumn ?? 1) - 1];
  return bound ? { design, bound, columns: design.fields.slice(0, lookup.columnCount ?? 1), lookup } : undefined;
}

/** A Row Source that is SQL text or a saved query's name (A2-R18), served by A3's query engine; undefined otherwise. Its list
 *  is the source's output columns: the legacy `boundField` / `displayFields` of a table lookup saved before the Access
 *  properties are ignored (Bound Column and Column Count apply), and the Query Builder drops them when it writes the SQL. */
export function queryRowSource(db: DatabaseSync, l: TableLookup) {
  const ref = rowSourceRef(db, l.table);
  if (ref?.kind === 'table' && !tableNames(db).some((t) => sameName(t, ref.name))) return { kind: 'sql' as const, sql: `SELECT * FROM ${bracket(ref.name)}`, linked: true };   // a linked table: read as a query, through the session's catalog
  return ref && ref.kind !== 'table' ? ref : undefined;
}
/** A query source that does not run (missing table, parameters, broken SQL…) degrades as a missing table does. */
export function degraded<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof Error && /^bc:\w/.test(e.message)) return fallback;
    throw e;
  }
}

/** A stored value as text, in the region (as CStr does); one another tool stored as a BLOB: as is. */
function textOf(fd: FieldDef, v: SqlValue, info: LocaleInfo): string {
  try {
    const x = fromStored(fd, v);
    return x === null ? '' : toText(x, info);
  } catch {
    return String(v);
  }
}

export const NO_LIST: LookupData = { rows: [], widths: [] };
const widthsOf = (l: LookupProps, shown: number[]) => shown.map((i) => l.columnWidths?.[i] ?? DEFAULT_COLUMN_WIDTH);

/** A Field List's list: the names of its table's fields (`names` undefined: the table is gone, no list). */
export const fieldListRows = (l: LookupProps, names: string[] | undefined): LookupData =>
  names === undefined ? NO_LIST : { rows: names.map((n) => ({ value: n, display: [n] })), widths: widthsOf(l, [0]) };

/** A query or SQL Row Source's list (A2-R18) from its output columns `fields` and its `rows`: Access columns over them (C7
 *  R12: a server link's lookup too). */
export function sourceListRows(l: TableLookup, fields: { name: string; props: FieldProps }[], rows: SqlValue[][], info: LocaleInfo): LookupData {
  const b = (l.boundColumn ?? 1) - 1;
  const columns = fields.slice(0, l.columnCount ?? 1);
  if (!fields[b] || !columns.length) return NO_LIST;
  const shown = shownColumns(l.columnWidths, columns.length);
  return {
    rows: rows.map((r) => ({ value: r[b] ?? null, display: shown.map((i) => textOf(columns[i]!, r[i] ?? null, info)) })),
    widths: widthsOf(l, shown), ...(l.columnHeads ? { heads: shown.map((i) => columns[i]!.props.caption || columns[i]!.name) } : {}),
  };
}

/**
 * The list of `field`'s lookup, its visible columns only (a width of 0 hides one; the first visible one is the text shown).
 * A value list keeps its order, read in rows of Column Count; its bound items converted as the field stores them (as typed when
 * they do not convert). A table source gives at most LOOKUP_MAX rows, sorted on the first visible column; a Field List, the
 * source's field names. SQL text or a saved query (A2-R18): its first LOOKUP_MAX rows in the query's order, Access columns
 * over its output columns. Heads with Column Heads: a table's or query's captions (else names), a value list's first row. No
 * rows without a usable lookup (no lookup, a type without one, an unknown field, a source gone or a query that does not run).
 */
export function lookupRows(db: DatabaseSync, design: TableDesign, field: string, info: LocaleInfo): LookupData {
  const fd = design.fields.find((x) => x.name === field);
  const l = fd && lookupOf(fd);
  if (!fd || !l) return NO_LIST;
  if (l.kind === 'values') {
    const { heads, rows } = valueListRows(l);
    const shown = shownColumns(l.columnWidths, l.columnCount ?? 1);
    const b = (l.boundColumn ?? 1) - 1;
    return {
      rows: rows.map((r) => ({
        value: r[b] === undefined ? null : listItemValue(fd, r[b]!),
        display: shown.map((i) => (i === b ? listItemText(fd.props.type, r[i] ?? '', info) : r[i] ?? '')),
      })),
      widths: widthsOf(l, shown), ...(heads ? { heads: shown.map((i) => heads[i] ?? '') } : {}),
    };
  }
  if (l.kind === 'fieldList') {
    const table = pickName(tableNames(db), l.table);
    return fieldListRows(l, table === undefined ? undefined : tableDesign(db, table).fields.map((x) => x.name));
  }
  const query = queryRowSource(db, l);
  if (query) {
    return degraded(() => {
      let q: typeof query = query;
      if ('linked' in query) {   // a linked table (queryRowSource): sorted as a local one is, on its first shown column then its bound one
        const names = sourceLookupRows(db, query, 0, info).fields.map((x) => x.name);
        const lk = accessColumns(l, names);
        const first = lk && names[shownColumns(lk.columnWidths, Math.min(lk.columnCount ?? 1, names.length))[0]!], bound = lk && names[(lk.boundColumn ?? 1) - 1];
        if (first && bound) q = { kind: 'sql', sql: `${query.sql} ORDER BY ${bracket(first)}, ${bracket(bound)}` };
      }
      const { fields, rows } = sourceLookupRows(db, q, LOOKUP_MAX, info);
      return sourceListRows(l, fields, rows, info);
    }, NO_LIST);
  }
  const src = lookupSource(db, l);
  if (!src || !src.columns.length) return NO_LIST;
  const shown = shownColumns(src.lookup.columnWidths, src.columns.length);
  const cols = [src.bound, ...shown.map((i) => src.columns[i]!)];
  const stmt = db.prepare(`SELECT ${cols.map((x) => quoteIdent(x.name)).join(', ')} FROM ${quoteIdent(src.design.name)}
    ORDER BY ${orderBy(src.design, [{ field: cols[1]!.name, dir: 'asc' }], quoteIdent(src.bound.name))} LIMIT ${LOOKUP_MAX}`);
  stmt.setReturnArrays(true);
  return {
    rows: (stmt.all() as unknown as SqlValue[][]).map(([value, ...texts]) => ({ value: value ?? null, display: texts.map((v, i) => textOf(cols[i + 1]!, v ?? null, info)) })),
    widths: widthsOf(src.lookup, shown),
    ...(src.lookup.columnHeads ? { heads: shown.map((i) => src.columns[i]!.props.caption || src.columns[i]!.name) } : {}),
  };
}
