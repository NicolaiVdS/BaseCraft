import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { purgeOrphanSets } from './attachments';
import { inTransaction, setAfterRollback } from './tx';
import { parseObject } from './props';
import { readOptions, updateOptions } from './file-format';
import { navForget, navRename } from './navigation';
import { isLinkName } from '../links/store';
import { parseDataMacros, type DataMacros } from '../../shared/macro/data-macro';
import type { SheetLayout } from '../../shared/sheet-layout';
import type { CascadeChild, OpResult, ReconcileReport, Relation, TableSummary } from '../../shared/api';
export type { ReconcileReport, TableSummary };
import {
  defaultProps,
  isReadableSystemTable,
  isReservedName,
  MAX_TWIPS,
  quoteIdent,
  sameName,
  isCalculated,
  validateDesign,
  type DesignError,
  type FieldDef,
  type FieldProps,
  type FieldType,
  readableIndex,
  type IndexDef,
  type LookupProps,
  type NumberSize,
  type TableDesign,
} from '../../shared/field-types';

export { quoteIdent } from '../../shared/field-types';

export class DesignValidationError extends Error {
  constructor(public errors: DesignError[]) {
    super('invalid design: ' + errors.map((e) => e.code + (e.field ? `(${e.field})` : '')).join(', '));
    this.name = 'DesignValidationError';
  }
}
export class NameExistsError extends Error {
  constructor(name: string) {
    super(`a table named "${name}" already exists`);
    this.name = 'NameExistsError';
  }
}
/** A FOREIGN KEY of `table` references this name, whose table another tool dropped: a new table under it would become its parent. */
export class DanglingKeyError extends Error {
  constructor(public table: string) {
    super(`table "${table}" has a foreign key to a dropped table of that name`);
    this.name = 'DanglingKeyError';
  }
}
/** SQLite refused a rename because a view or trigger of the base no longer parses (`view`: its name). */
export class ViewBrokenError extends Error {
  constructor(public view: string) {
    super(`view or trigger "${view}" is broken`);
    this.name = 'ViewBrokenError';
  }
}
/** The view or trigger named by SQLite's `error in view|trigger <name>: …`, if that is the error. */
export function brokenObject(e: unknown): string | undefined {
  return e instanceof Error ? /^error in (?:view|trigger) (.+?): /.exec(e.message)?.[1] : undefined;
}

const FIELD_TYPES: readonly string[] = ['autoNumber', 'shortText', 'longText', 'number', 'currency', 'dateTime', 'yesNo', 'hyperlink', 'attachment'];
const NUMBER_SIZES: readonly string[] = ['byte', 'integer', 'longInteger', 'single', 'double', 'decimal'];
const INDEXED: readonly string[] = ['no', 'yesDuplicates', 'yesNoDuplicates'];
const INT_RANGE: Record<string, [number, number]> = {
  byte: [0, 255],
  integer: [-32768, 32767],
  longInteger: [-2147483648, 2147483647],
};

// ---------- DDL ----------

export const indexName = (table: string, field: string): string => `bcx_${table}.${field}`;
/** A multi-field index of the Indexes dialog: its own prefix, apart from the one-field bcx_ indexes. */
export const multiIndexName = (table: string, index: string): string => `bcxi_${table}.${index}`;

/** CREATE [UNIQUE] INDEX of an IndexDef, its fields resolved to the table's (`fields`: the design's field names). */
function multiIndexStatement(table: string, ix: IndexDef, fields: string[]): string {
  const cols = ix.fields.map((x) => `${quoteIdent(fields.find((n) => sameName(n, x.name)) ?? x.name)} ${x.desc ? 'DESC' : 'ASC'}`);
  return `CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${quoteIdent(multiIndexName(table, ix.name))} ON ${quoteIdent(table)} (${cols.join(', ')})`;
}

function columnDef(fd: FieldDef): string {
  const p = fd.props;
  const c = quoteIdent(fd.name);
  if (p.type === 'autoNumber') return `${c} INTEGER PRIMARY KEY AUTOINCREMENT`;
  const parts = [c];
  const checks: string[] = [];
  let notNull = (p.required || p.primaryKey) && !isCalculated(p);
  switch (p.type) {
    case 'shortText':
      parts.push('TEXT');
      checks.push(`length(${c}) <= ${Number.isInteger(p.size) ? p.size : 255}`);
      break;
    case 'longText':
    case 'hyperlink':
    case 'dateTime':
      parts.push('TEXT');
      break;
    case 'attachment': // the id of the cell's set of files (bc_attachments), Null without any; never required (Null is a valid state)
      parts.push('INTEGER');
      notNull = false;
      break;
    case 'number': {
      const size = p.numberSize ?? 'longInteger';
      const range = Object.hasOwn(INT_RANGE, size) ? INT_RANGE[size] : undefined;
      if (range) {
        parts.push('INTEGER');
        checks.push(`${c} BETWEEN ${range[0]} AND ${range[1]}`);
      } else parts.push(size === 'decimal' ? 'TEXT' : 'REAL');
      break;
    }
    case 'currency':
      parts.push('REAL');
      break;
    case 'yesNo':
      parts.push('INTEGER');
      notNull = true;
      checks.push(`${c} IN (0, 1)`);
      break;
  }
  if (notNull) parts.push('NOT NULL');
  if (p.type === 'yesNo') parts.push('DEFAULT 0');
  if ((p.type === 'shortText' || p.type === 'longText' || p.type === 'hyperlink') && p.allowZeroLength === false) checks.push(`${c} <> ''`);
  for (const k of checks) parts.push(`CHECK (${k})`);
  return parts.join(' ');
}

/** `fks`: the table's FOREIGN KEY clauses (foreignKeyClauses), part of the CREATE TABLE. */
export function createTableStatements(design: TableDesign, fks: string[] = []): string[] {
  const defs = design.fields.map(columnDef);
  const pk = design.fields.filter((x) => x.props.primaryKey && x.props.type !== 'autoNumber');
  if (pk.length > 0) defs.push(`PRIMARY KEY (${pk.map((x) => quoteIdent(x.name)).join(', ')})`);
  defs.push(...fks);
  const out = [`CREATE TABLE ${quoteIdent(design.name)} (${defs.join(', ')})`];
  const singlePk = design.fields.filter((x) => x.props.primaryKey).length === 1;
  for (const fd of design.fields) {
    const { indexed, type, primaryKey } = fd.props;
    if (indexed === 'no' || type === 'autoNumber' || (primaryKey && singlePk)) continue;
    out.push(
      `CREATE ${indexed === 'yesNoDuplicates' ? 'UNIQUE ' : ''}INDEX ${quoteIdent(indexName(design.name, fd.name))} ON ${quoteIdent(design.name)} (${quoteIdent(fd.name)})`,
    );
  }
  for (const ix of design.indexes ?? []) out.push(multiIndexStatement(design.name, ix, design.fields.map((x) => x.name)));
  return out;
}

// ---------- helpers ----------

interface Column { cid: number; name: string; type: string; notnull: number; pk: number }

/** What this module remembers of a connection: its prepared statements, and what only the schema decides (the table names, the columns, whether a table has a real rowid),
 *  valid for one value of PRAGMA schema_version. Any DDL moves that value, this connection's (inside a transaction too) or another process's; a rolled back DDL
 *  takes the value back to an older one that a later DDL may reach again, so every rollback forgets (setAfterRollback). What the bc_fields and bc_tables rows hold is NOT
 *  remembered here: tableDesign reads it each time. */
interface Kept { stmts: Map<string, StatementSync>; version: StatementSync; stamp: number | null; designStamp: string | null; designs: Map<string, TableDesign>; epochFailedAt: number | null; epoch: number; marks: StatementSync | null; live: readonly string[] | null; cols: Map<string, readonly Column[]>; noRowid: Map<string, boolean>; alias: Map<string, string | undefined> }
const kept = new WeakMap<DatabaseSync, Kept>();
const MAX_STMTS = 500;
const MAX_MEMO = 2000;   // names kept per memo: a base of thousands of tables, or names that are not tables, never grow it without end
/** What a connection keeps, counted (the tests of its bounds). */
export const keptSizes = (db: DatabaseSync): { stmts: number; designs: number; cols: number; noRowid: number; alias: number } => { const k = keptOf(db); return { stmts: k.stmts.size, designs: k.designs.size, cols: k.cols.size, noRowid: k.noRowid.size, alias: k.alias.size }; };
function keptOf(db: DatabaseSync): Kept {
  let k = kept.get(db);
  if (!k) { k = { stmts: new Map(), version: db.prepare('PRAGMA schema_version'), stamp: null, designStamp: null, designs: new Map(), epochFailedAt: null, epoch: 0, marks: null, live: null, cols: new Map(), noRowid: new Map(), alias: new Map() }; kept.set(db, k); }
  const v = Number((k.version.get() as { schema_version: number | bigint }).schema_version);
  if (v !== k.stamp) { k.stamp = v; k.live = null; k.cols.clear(); k.noRowid.clear(); k.alias.clear(); }
  return k;
}
setAfterRollback((db) => { const k = kept.get(db); if (k) { k.stamp = null; k.designStamp = null; k.designs.clear(); } });

/** The designs kept (tableDesign) are valid while nothing wrote bc_fields or bc_tables, nothing changed the schema and no other connection committed: a counter (in JS) that a TEMP trigger on each of the two tables moves at every insert, update or delete (whoever writes them, this module or another, a
 *  transaction or not), PRAGMA data_version (another connection or process committed) and PRAGMA schema_version. A rolled back write leaves the counter where it was:
 *  every rollback forgets (setAfterRollback above). The temp objects themselves go with a rollback of the transaction that made them: they are counted at each look. */
const EPOCH_TABLES = ['bc_fields', 'bc_tables'] as const;
const EPOCH_TRIGGERS = EPOCH_TABLES.length * 3;
const MARKS_SQL = `SELECT (SELECT count(*) FROM temp.sqlite_master WHERE type = 'trigger' AND name LIKE 'bc_epoch_%') AS t, (SELECT data_version FROM pragma_data_version) AS d, (SELECT schema_version FROM pragma_schema_version) AS s`;
function ensureEpoch(db: DatabaseSync, k: Kept): boolean {
  try {
    db.function('bc_epoch_bump', () => { k.epoch++; return 0; });   // a counter in JS: no temp table, and a rollback cannot take it back
    for (const t of EPOCH_TABLES) for (const op of ['INSERT', 'UPDATE', 'DELETE']) db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS bc_epoch_${t}_${op.toLowerCase()} AFTER ${op} ON main.${t} BEGIN SELECT bc_epoch_bump(); END`);
    return true;
  } catch { return false; }   // no bc_fields (a file of another tool), a read-only or busy temp store: designs are read each time
}
function designMarks(db: DatabaseSync, k: Kept): string | null {
  for (let i = 0; i < 2; i++) {
    if (k.epochFailedAt === k.stamp) return null;
    try {
      k.marks ??= db.prepare(MARKS_SQL);
      const r = k.marks.get() as { t: number | bigint; d: number | bigint; s: number | bigint };
      if (Number(r.t) === EPOCH_TRIGGERS) return `${k.epoch}/${r.d}/${r.s}`;
    } catch { k.marks = null; }   // the counter's table is gone (a rollback)
    if (i === 0 && !ensureEpoch(db, k)) { k.epochFailedAt = k.stamp; return null; }
  }
  return null;
}
/** A statement of this connection, prepared once (a schema change makes SQLite prepare it again by itself). */
export function stmt(db: DatabaseSync, sql: string): StatementSync {
  const k = kept.get(db) ?? keptOf(db);
  let st = k.stmts.get(sql);
  if (!st) { if (k.stmts.size >= MAX_STMTS) k.stmts.clear(); st = db.prepare(sql); k.stmts.set(sql, st); }
  return st;
}
function columns(db: DatabaseSync, table: string): readonly Column[] {
  const k = keptOf(db);
  let c = k.cols.get(table);
  if (!c) { if (k.cols.size >= MAX_MEMO) k.cols.clear(); c = Object.freeze(stmt(db, `PRAGMA table_info(${quoteIdent(table)})`).all() as unknown as Column[]); k.cols.set(table, c); }
  return c;
}

function liveTableNames(db: DatabaseSync): readonly string[] {
  const k = keptOf(db);
  if (!k.live) {
    const rows = stmt(db, `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY bc_fold(name), name`).all() as { name: string }[];
    k.live = Object.freeze(rows.map((r) => r.name).filter((n) => !isReservedName(n)));
  }
  return k.live;
}

/**
 * The exact name first, then the same name ignoring case (A2-R14). SQLite keeps tables whose names differ only in
 * non-ASCII case apart ("Été", "été"): another tool can make such twins, and each must be found as itself.
 */
export function pickName(names: readonly string[], name: string): string | undefined {
  return names.find((n) => n === name) ?? names.find((n) => sameName(n, name));
}

const asciiLower = (x: string) => x.replace(/[A-Z]+/g, (c) => c.toLowerCase());
/** SQLite's own comparison of names (ASCII letters only ignore case): for what SQLite resolves, a key's parent table. */
export const sqliteSameName = (a: string, b: string): boolean => asciiLower(a) === asciiLower(b);

function findTable(db: DatabaseSync, name: string): string | undefined {
  return pickName(liveTableNames(db), name);
}

/** The metadata name of live table `table`: its exact name, else a case variant that is not itself a live table (a twin). */
function metaName(metas: readonly string[], live: readonly string[], table: string): string | undefined {
  return metas.includes(table) ? table : metas.find((n) => sameName(n, table) && !live.includes(n));
}

/** `table`'s metadata names, for a live table (exact first, see metaName). */
/** The names of the live tables (listTables without their descriptions: no row of bc_tables is read), as the connection's schema has them. */
export const tableNames = (db: DatabaseSync): readonly string[] => liveTableNames(db);
export const metadataNames = (db: DatabaseSync, table: string) => metaOf(db, liveTableNames(db), table);

/** The names under which bc_tables and bc_fields hold `table`'s metadata (exact first, see metaName). */
function metaOf(db: DatabaseSync, live: readonly string[], table: string): { table?: string; fields?: string } {
  const tables = (stmt(db, 'SELECT name FROM bc_tables').all() as { name: string }[]).map((x) => x.name);
  const fields = (stmt(db, 'SELECT DISTINCT table_name FROM bc_fields').all() as { table_name: string }[]).map((x) => x.table_name);
  return { table: metaName(tables, live, table), fields: metaName(fields, live, table) };
}

/** A live table answers to `name` (sameName). */
export const isTableName = (db: DatabaseSync, name: string): boolean => findTable(db, name) !== undefined;

/** Tables, queries and links share one namespace, as in Access (a link: isLinkName, links/store.ts). */
export function isQueryName(db: DatabaseSync, name: string): boolean {
  // typeof: a BLOB name written by an external tool is skipped, as objects.ts does
  return (stmt(db, "SELECT name FROM bc_objects WHERE kind = 'query' AND typeof(name) = 'text'").all() as { name: string }[]).some((r) => sameName(r.name, name));
}

function inferProps(col: Column, pkCount: number): FieldProps {
  const decl = col.type.toUpperCase();
  let type: FieldType = 'longText';
  let numberSize: NumberSize | undefined;
  if (decl === 'INTEGER' && col.pk > 0 && pkCount === 1) type = 'autoNumber';
  else if (decl.includes('INT')) [type, numberSize] = ['number', 'longInteger'];
  else if (/REAL|FLOA|DOUB/.test(decl)) [type, numberSize] = ['number', 'double'];
  const props: FieldProps = { ...defaultProps(type), required: col.notnull === 1, primaryKey: col.pk > 0, external: true };
  if (numberSize) props.numberSize = numberSize;
  return props;
}

const STRING_KEYS = ['defaultValue', 'validationRule', 'validationText', 'format', 'inputMask', 'calculated'] as const;
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** Absent, or an integer in [min, max]. */
const intIn = (v: unknown, min: number, max: number): boolean => v === undefined || (Number.isInteger(v) && (v as number) >= min && (v as number) <= max);
const boolOrAbsent = (v: unknown): boolean => v === undefined || typeof v === 'boolean';

// Access's limits: 255 columns and list rows, 22 in (31680 twips) for a width. Unknown keys are kept.
function validLookup(v: unknown): boolean {
  if (v === null || typeof v !== 'object') return false;
  const l = v as Record<string, unknown>;
  if (typeof l.limitToList !== 'boolean' || ![undefined, 'listBox', 'comboBox'].includes(l.displayControl as string)) return false;
  if (!intIn(l.boundColumn, 1, 255) || !intIn(l.columnCount, 1, 255) || !intIn(l.listRows, 1, 255) || !intIn(l.listWidth, 0, MAX_TWIPS)) return false;
  if (!boolOrAbsent(l.columnHeads) || !boolOrAbsent(l.allowValueListEdits)) return false;
  if (l.columnWidths !== undefined && !(Array.isArray(l.columnWidths) && l.columnWidths.every((x) => intIn(x, 0, MAX_TWIPS) && x !== undefined))) return false;
  if (l.kind === 'values') return isStrings(l.values);
  if (l.kind === 'fieldList') return typeof l.table === 'string';
  if (l.kind !== 'table' || typeof l.table !== 'string') return false;
  // Saved before the Access properties: a table, a bound field and at least one displayed field.
  return l.boundField === undefined || (nonEmpty(l.table) && nonEmpty(l.boundField) && isStrings(l.displayFields) && l.displayFields.length > 0);
}

const badOptional = (p: Record<string, unknown>, k: string): boolean =>
  p[k] !== undefined && (k === 'lookup' ? !validLookup(p[k]) : typeof p[k] !== 'string');
const OPTIONAL_KEYS = [...STRING_KEYS, 'lookup'];

// Pure validator for props coming IN (createTable, alterTable): an invalid optional key makes the whole props unusable, so the write throws.
export function usableProps(p: Record<string, unknown>): p is FieldProps {
  return (
    !OPTIONAL_KEYS.some((k) => badOptional(p, k)) &&
    FIELD_TYPES.includes(p.type as string) &&
    INDEXED.includes(p.indexed as string) &&
    (p.numberSize === undefined || NUMBER_SIZES.includes(p.numberSize as string)) &&
    typeof p.required === 'boolean' &&
    typeof p.primaryKey === 'boolean'
  );
}

// Stored metadata is untrusted: returns a copy without the invalid optional keys (the rest is kept).
export function sanitizeStoredProps(p: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(p).filter(([k]) => !OPTIONAL_KEYS.includes(k) || !badOptional(p, k)));
}

// Every key written from FieldProps must be listed: an unlisted key is treated as "unknown" and resurrected from the stored value once cleared.
const KNOWN_KEYS = [
  'type', 'size', 'numberSize', 'precision', 'scale', 'decimalPlaces', 'caption', 'description', 'required', 'allowZeroLength', 'indexed', 'primaryKey', 'external',
  'defaultValue', 'validationRule', 'validationText', 'format', 'inputMask', 'lookup', 'calculated',
];

function putField(db: DatabaseSync, table: string, name: string, position: number, props: Record<string, unknown>): void {
  const old = db.prepare('SELECT props FROM bc_fields WHERE table_name = ? AND field_name = ?').get(table, name) as { props: string } | undefined;
  // Only unknown stored keys survive; known keys come from the incoming props.
  const kept = Object.fromEntries(Object.entries(old ? parseObject(old.props) : {}).filter(([k]) => !KNOWN_KEYS.includes(k)));
  const merged: Record<string, unknown> = { ...kept, ...props };
  if (merged.type !== 'longText') delete merged.accessHyperlink; // the mark of an imported Hyperlink goes with the field's type
  db.prepare(
    `INSERT INTO bc_fields (table_name, field_name, position, props) VALUES (?, ?, ?, ?)
     ON CONFLICT (table_name, field_name) DO UPDATE SET table_name = excluded.table_name, field_name = excluded.field_name,
       position = excluded.position, props = excluded.props`,
  ).run(table, name, position, JSON.stringify(merged));
}

/** Table properties stored as their own keys of bc_tables.props (the rest round-trips through `extra`). */
const TABLE_KEYS = ['description', 'validationRule', 'validationText', 'indexes'] as const;

export function writeTableMetadata(db: DatabaseSync, design: TableDesign): void {
  inTransaction(db, () => {
    const old = db.prepare('SELECT props FROM bc_tables WHERE name = ?').get(design.name) as { props: string } | undefined;
    const { sheetLayout: _layout, multiColumns: _mc, created: _c, modified: _m, ...extra } = design.extra ?? {}; // multiColumns: derived by the Session, never stored; the datasheet's layout is saved by setSheetLayout alone: a stale copy in the design never overwrites it
    const incoming: Record<string, unknown> = { ...extra };
    for (const k of TABLE_KEYS) if (design[k] !== undefined) incoming[k] = design[k];
    const { description: _gone, validationRule: _rule, validationText: _text, indexes: oldIndexes, ...kept } = old ? parseObject(old.props) : {};
    // Stored entries this version cannot read (a newer one's) are kept as they are, after the design's.
    const unreadable = Array.isArray(oldIndexes) ? oldIndexes.filter((x) => !readableIndex(x)) : [];
    if (unreadable.length) incoming.indexes = [...(design.indexes ?? []), ...unreadable];
    const now = new Date().toISOString();
    const oldCreated = kept.created; // the dates are the base's own: a design's stale copy never overwrites them
    const props = { ...kept, ...incoming, created: typeof oldCreated === 'string' ? oldCreated : now, modified: now };
    db.prepare(
      `INSERT INTO bc_tables (name, props) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET name = excluded.name, props = excluded.props`,
    ).run(design.name, JSON.stringify(props));
    design.fields.forEach((fd, i) => putField(db, design.name, fd.name, i, fd.props));
    const rows = db.prepare('SELECT field_name FROM bc_fields WHERE table_name = ?').all(design.name) as { field_name: string }[];
    const del = db.prepare('DELETE FROM bc_fields WHERE table_name = ? AND field_name = ?');
    for (const r of rows) if (!design.fields.some((x) => x.name === r.field_name)) del.run(design.name, r.field_name);
  });
}

/** Table Properties: the description alone, in the table's bc_tables row (found as tableDesign finds it; other keys kept).
 *  '' or null removes it. False for an unknown table. Never rebuilds the table, so an external table takes one too. */
export function setTableDescription(db: DatabaseSync, name: string, description: string | null): boolean {
  const live = liveTableNames(db);
  const cur = pickName(live, name);
  if (!cur) return false;
  const tm = db.prepare('SELECT name, props FROM bc_tables').all() as { name: string; props: string }[];
  const row = tm.find((r) => r.name === metaName(tm.map((x) => x.name), live, cur));
  const { description: _old, ...kept } = row ? parseObject(row.props) : {};
  const props = JSON.stringify(description ? { ...kept, description } : kept);
  if (row) db.prepare('UPDATE bc_tables SET props = ? WHERE name = ?').run(props, row.name);
  else db.prepare('INSERT INTO bc_tables (name, props) VALUES (?, ?)').run(cur, props);
  return true;
}

/** The table's data macros (T2), as stored in its bc_tables row; none for an unknown table or a row without. */
export function getDataMacros(db: DatabaseSync, name: string): DataMacros {
  const row = db.prepare('SELECT props FROM bc_tables WHERE name = ?').get(name) as { props: string } | undefined;
  return row ? parseDataMacros(parseObject(row.props).dataMacros) : {};
}

/** Saves the table's data macros next to its other metadata (other keys kept; an empty set removes the key). False for an
 *  unknown table. The caller has checked them (dataMacrosIssue). Never rebuilds the table. */
export function setDataMacros(db: DatabaseSync, name: string, dm: DataMacros): boolean {
  const live = liveTableNames(db);
  const cur = pickName(live, name);
  if (!cur) return false;
  const tm = db.prepare('SELECT name, props FROM bc_tables').all() as { name: string; props: string }[];
  const row = tm.find((r) => r.name === metaName(tm.map((x) => x.name), live, cur));
  const { dataMacros: _old, ...kept } = row ? parseObject(row.props) : {};
  const empty = !Object.keys(dm.events ?? {}).length && !Object.keys(dm.named ?? {}).length;
  const props = JSON.stringify(empty ? kept : { ...kept, dataMacros: dm });
  if (row) db.prepare('UPDATE bc_tables SET props = ? WHERE name = ?').run(props, row.name);
  else db.prepare('INSERT INTO bc_tables (name, props) VALUES (?, ?)').run(cur, props);
  return true;
}

/** The datasheet layout (row height, frozen fields, totals, font, colours, alignment) in the table's bc_tables row, under
 *  `sheetLayout` (other keys kept; an empty layout removes the key). It is read as `design.extra.sheetLayout` and is never
 *  rewritten by a table save (writeTableMetadata). False for an unknown table. */
export function setSheetLayout(db: DatabaseSync, name: string, layout: SheetLayout): boolean {
  const live = liveTableNames(db);
  const cur = pickName(live, name);
  if (!cur) return false;
  const tm = db.prepare('SELECT name, props FROM bc_tables').all() as { name: string; props: string }[];
  const row = tm.find((r) => r.name === metaName(tm.map((x) => x.name), live, cur));
  const { sheetLayout: _old, ...kept } = row ? parseObject(row.props) : {};
  const props = JSON.stringify(Object.keys(layout).length ? { ...kept, sheetLayout: layout } : kept);
  if (row) db.prepare('UPDATE bc_tables SET props = ? WHERE name = ?').run(props, row.name);
  else db.prepare('INSERT INTO bc_tables (name, props) VALUES (?, ?)').run(cur, props);
  return true;
}

/** Name AutoCorrect (O4 R4): a field's Lookup in its bc_fields row (found as tableDesign finds it); its other keys are kept. */
export function setFieldLookup(db: DatabaseSync, table: string, field: string, lookup: LookupProps): void {
  const live = liveTableNames(db);
  const cur = pickName(live, table);
  const meta = cur === undefined ? undefined : metaOf(db, live, cur).fields;
  const rows = meta === undefined ? [] : db.prepare('SELECT field_name, props FROM bc_fields WHERE table_name = ?').all(meta) as { field_name: string; props: string }[];
  const row = rows.find((r) => sameName(r.field_name, field));
  if (!row) throw new Error(`unknown field: ${table}.${field}`);
  db.prepare('UPDATE bc_fields SET props = ? WHERE table_name = ? AND field_name = ?').run(JSON.stringify({ ...parseObject(row.props), lookup }), meta!, row.field_name);
}

/** Datasheet column widths (twips) saved in each field's bc_fields row, found as tableDesign finds it. Unknown names are ignored;
 *  `columnWidth` is not in KNOWN_KEYS, so a table save keeps it. */
export function setColumnWidths(db: DatabaseSync, table: string, widths: Record<string, number>): void {
  const live = liveTableNames(db);
  const cur = pickName(live, table);
  const meta = cur === undefined ? undefined : metaOf(db, live, cur).fields;
  if (meta === undefined) return;
  const rows = db.prepare('SELECT field_name, props FROM bc_fields WHERE table_name = ?').all(meta) as { field_name: string; props: string }[];
  const upd = db.prepare('UPDATE bc_fields SET props = ? WHERE table_name = ? AND field_name = ?');
  inTransaction(db, () => {
    for (const [name, w] of Object.entries(widths)) {
      const row = rows.find((r) => sameName(r.field_name, name));
      if (row) upd.run(JSON.stringify({ ...parseObject(row.props), columnWidth: w }), meta, row.field_name);
    }
  });
}

// ---------- relations (bc_relations: name, props JSON) ----------
// Read here, beside the other system tables; saved and checked by relations.ts.

const isStr = (v: unknown): v is string => typeof v === 'string';
const isFields = (v: unknown): v is string[] => isStrings(v) && v.length >= 1 && v.length <= 10;

/** Stored relations, by name; a malformed row (written by another tool or a future version) is skipped. */
export function listRelations(db: DatabaseSync): Relation[] {
  const out: Relation[] = [];
  for (const r of db.prepare('SELECT name, props FROM bc_relations ORDER BY bc_fold(name), name').all() as { name: string; props: string }[]) {
    const p = parseObject(r.props);
    if (!isStr(p.parentTable) || !isStr(p.childTable) || !isFields(p.parentFields) || !isFields(p.childFields)
      || p.parentFields.length !== p.childFields.length || typeof p.enforce !== 'boolean') continue;
    const joinType = p.joinType === 2 || p.joinType === 3 ? p.joinType : 1;
    out.push({
      name: r.name, parentTable: p.parentTable, parentFields: p.parentFields, childTable: p.childTable, childFields: p.childFields,
      enforce: p.enforce, cascadeUpdate: p.cascadeUpdate === true, cascadeDelete: p.cascadeDelete === true, joinType,
    });
  }
  return out;
}

/** Relations where `table` is the parent or the child (table names resolved exactly first). */
export function relationsOf(db: DatabaseSync, table: string): Relation[] {
  const live = liveTableNames(db);
  const t = pickName(live, table) ?? table;
  return listRelations(db).filter((r) => pickName(live, r.parentTable) === t || pickName(live, r.childTable) === t);
}

/** FOREIGN KEY clauses of `childTable`: one per relation with integrity where it is the child. */
export function foreignKeyClauses(db: DatabaseSync, childTable: string): string[] {
  const live = liveTableNames(db);
  const t = pickName(live, childTable) ?? childTable;
  const cols = (xs: string[]) => xs.map(quoteIdent).join(', ');
  return listRelations(db).filter((r) => r.enforce && (pickName(live, r.childTable) ?? r.childTable) === t).map((r) =>
    `FOREIGN KEY (${cols(r.childFields)}) REFERENCES ${quoteIdent(r.parentTable)} (${cols(r.parentFields)})`
    + (r.cascadeUpdate ? ' ON UPDATE CASCADE' : '') + (r.cascadeDelete ? ' ON DELETE CASCADE' : ''));
}

/** Rewrites the table names stored in bc_relations (unknown keys kept); `live`: the names before the rename. */
function renameInRelations(db: DatabaseSync, live: readonly string[], from: string, to: string): void {
  const upd = db.prepare('UPDATE bc_relations SET props = ? WHERE name = ?');
  for (const r of db.prepare('SELECT name, props FROM bc_relations').all() as { name: string; props: string }[]) {
    const p = parseObject(r.props);
    let changed = false;
    for (const k of ['parentTable', 'childTable']) if (isStr(p[k]) && pickName(live, p[k]) === from) [p[k], changed] = [to, true];
    if (changed) upd.run(JSON.stringify(p), r.name);
  }
}

/** Table and field-list lookups whose Row Source resolves to table `from` now name `to` (Access's Name AutoCorrect). */
function renameInLookups(db: DatabaseSync, live: readonly string[], from: string, to: string): void {
  const upd = db.prepare('UPDATE bc_fields SET props = ? WHERE table_name = ? AND field_name = ?');
  for (const r of db.prepare(`SELECT table_name, field_name, props FROM bc_fields WHERE props LIKE '%"lookup"%'`).all() as { table_name: string; field_name: string; props: string }[]) {
    const p = parseObject(r.props);
    const l = p.lookup as Record<string, unknown> | null;
    if (l === null || typeof l !== 'object' || (l.kind !== 'table' && l.kind !== 'fieldList') || !isStr(l.table) || pickName(live, l.table) !== from) continue;
    l.table = to;
    upd.run(JSON.stringify(p), r.table_name, r.field_name);
  }
}

/** The tables of values that say which table's datasheet draws their column (`accessMultivalue.table`) follow a renamed table. */
function renameInMultivalues(db: DatabaseSync, live: readonly string[], from: string, to: string): void {
  const upd = db.prepare('UPDATE bc_tables SET props = ? WHERE name = ?');
  for (const r of db.prepare(`SELECT name, props FROM bc_tables WHERE props LIKE '%accessMultivalue%'`).all() as { name: string; props: string }[]) {
    const p = parseObject(r.props);
    const m = p.accessMultivalue as Record<string, unknown> | null;
    if (m === null || typeof m !== 'object' || !isStr(m.table) || pickName(live, m.table) !== from) continue;
    m.table = to;
    upd.run(JSON.stringify(p), r.name);
  }
}

/** A real FOREIGN KEY: `to` null when it names no parent columns (the parent's primary key then). Actions as SQLite gives them. */
export interface ForeignKey { child: string; parent: string; from: string[]; to: string[] | null; onUpdate: string; onDelete: string }

/** Every real FOREIGN KEY of the base, BaseCraft's relations and other tools' alike (A2-R14: they decide). */
export function foreignKeys(db: DatabaseSync): ForeignKey[] {
  const rows = db.prepare(`SELECT m.name AS child, f.id, f."table" AS parent, f."from" AS col, f."to" AS ref, f.on_update AS onUpdate, f.on_delete AS onDelete
    FROM sqlite_master AS m, pragma_foreign_key_list(m.name) AS f WHERE m.type = 'table' ORDER BY m.name, f.id, f.seq`)
    .all() as { child: string; id: number; parent: string; col: string; ref: string | null; onUpdate: string; onDelete: string }[];
  const out: ForeignKey[] = [];
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    if (!prev || prev.child !== r.child || prev.id !== r.id) {
      out.push({ child: r.child, parent: r.parent, from: [], to: [], onUpdate: r.onUpdate, onDelete: r.onDelete });
    }
    const k = out[out.length - 1]!;
    k.from.push(r.col);
    if (r.ref === null) k.to = null;
    else k.to?.push(r.ref);
  });
  return out;
}

/** The live table a key's parent name designates, as SQLite resolves it. */
export function parentOf(live: readonly string[], k: ForeignKey): string | undefined {
  return live.find((n) => n === k.parent) ?? live.find((n) => sqliteSameName(n, k.parent));
}

/** The parent columns of a key: its own, else the primary key of `parent`. */
export function refColumns(db: DatabaseSync, k: ForeignKey, parent: string): string[] {
  return k.to ?? columns(db, parent).filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
}

/**
 * Tables with a key on `table` that a delete of its rows changes: ON DELETE CASCADE deletes their rows, SET NULL and SET
 * DEFAULT modify them (the datasheet warns). A table with both kinds of key counts as deleted.
 */
export function cascadeChildren(db: DatabaseSync, table: string): CascadeChild[] {
  const live = liveTableNames(db);
  const t = pickName(live, table);
  const out = new Map<string, CascadeChild['effect']>();
  for (const k of foreignKeys(db)) {
    if (t === undefined || parentOf(live, k) !== t) continue;
    if (k.onDelete === 'CASCADE') out.set(k.child, 'deleted');
    else if ((k.onDelete === 'SET NULL' || k.onDelete === 'SET DEFAULT') && !out.has(k.child)) out.set(k.child, 'modified');
  }
  return [...out].map(([child, effect]) => ({ table: child, effect }));
}

/** Keys whose parent was dropped by another tool, by the name they reference. */
function danglingKeys(db: DatabaseSync, live: readonly string[]): ForeignKey[] {
  return foreignKeys(db).filter((k) => parentOf(live, k) === undefined);
}

/** The names that dangling keys reference: a table created under one would become their parent. */
export const danglingNames = (db: DatabaseSync): string[] => danglingKeys(db, liveTableNames(db)).map((k) => k.parent);

/** Column lists as SQLite matches them (ASCII case ignored), in order. */
export const sameColumns = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => sqliteSameName(x, b[i]!));

const action = (cascade: boolean) => (cascade ? 'CASCADE' : 'NO ACTION');

/**
 * bc_relations follows the real keys (A2-R13, A2-R14, A2-R15), one key per relation:
 * 1. An enforced relation whose stored names all resolve takes the unclaimed key that matches it exactly (child table and
 *    columns, parent table and referenced columns), its own actions first; it copies that key's ON DELETE / ON UPDATE.
 * 2. Only when a stored table or field no longer resolves does it follow a rename by another tool: among the unclaimed keys
 *    that fit the side still there (and, for a table gone, lead to a table new to BaseCraft), the single one still using the
 *    stored field names, else the single one with the relation's actions; never a key whose actions differ.
 * 3. Otherwise it is kept without integrity while its tables and fields remain, and dropped when they are gone.
 * A stored table name resolves to the live table of that exact name, else to the one owning that metadata name (a case-only
 * rename): never to a twin another tool made. Every change is reported, with or without integrity.
 */
function reconcileRelations(db: DatabaseSync, live: readonly string[], owner: Map<string, string | undefined>, report: ReconcileReport): void {
  const keys = foreignKeys(db);
  const claimed = new Set<ForeignKey>();
  const tableOf = (n: string) => (live.includes(n) ? n : live.find((t) => owner.get(t) === n));
  const fieldsIn = (t: string | undefined, fields: string[]) => {
    if (t === undefined) return undefined;
    const cols = columns(db, t).map((c) => c.name);
    const out = fields.map((x) => pickName(cols, x));
    return out.every((x) => x !== undefined) ? (out as string[]) : undefined;
  };
  const rels = listRelations(db).map((r) => {
    const childT = tableOf(r.childTable);
    const parentT = tableOf(r.parentTable);
    return { r, childT, parentT, childFields: fieldsIn(childT, r.childFields), parentFields: fieldsIn(parentT, r.parentFields), key: undefined as ForeignKey | undefined };
  });
  const sameActions = (k: ForeignKey, r: Relation) => k.onUpdate === action(r.cascadeUpdate) && k.onDelete === action(r.cascadeDelete);
  const claim = (x: (typeof rels)[number], k: ForeignKey | undefined) => {
    if (!k) return;
    x.key = k;
    claimed.add(k);
  };
  for (const x of rels) {
    if (!x.r.enforce || !x.childFields || !x.parentFields) continue;
    const exact = keys.filter((k) => !claimed.has(k) && k.child === x.childT && parentOf(live, k) === x.parentT
      && sameColumns(k.from, x.childFields!) && sameColumns(refColumns(db, k, x.parentT!), x.parentFields!));
    claim(x, exact.find((k) => sameActions(k, x.r)) ?? exact[0]);
  }
  for (const x of rels) {
    if (!x.r.enforce || (x.childFields && x.parentFields)) continue;
    // A table renamed by another tool shows as gone, and as a live table new to BaseCraft (no metadata yet).
    const renamedTo = (stored: string | undefined, t: string) => (stored === undefined ? owner.get(t) === undefined : t === stored);
    const fits = keys.filter((k) => {
      const parent = parentOf(live, k);
      if (claimed.has(k) || parent === undefined || k.from.length !== x.r.childFields.length) return false;
      if (x.childFields) return k.child === x.childT && sameColumns(k.from, x.childFields) && renamedTo(x.parentT, parent);
      if (x.parentFields) return parent === x.parentT && sameColumns(refColumns(db, k, parent), x.parentFields) && renamedTo(x.childT, k.child);
      return false;
    });
    // A renamed table keeps its column names: the key still using the stored field names first, else the only one with the
    // relation's actions (a renamed column). Actions decide nothing more: a named key with other actions is not taken.
    const named = fits.filter((k) => sameColumns(k.from, x.r.childFields) && sameColumns(refColumns(db, k, parentOf(live, k)!), x.r.parentFields));
    const same = fits.filter((k) => sameActions(k, x.r));
    if (named.length === 1) { if (sameActions(named[0]!, x.r)) claim(x, named[0]); }
    else if (named.length === 0 && same.length === 1) claim(x, same[0]);
  }
  for (const { r, childT, parentT, childFields, parentFields, key: k } of rels) {
    let next: Relation | undefined;
    const parent = k && parentOf(live, k);
    if (k && parent) {
      const pf = fieldsIn(parent, refColumns(db, k, parent));
      const cf = fieldsIn(k.child, k.from);
      if (pf && cf) next = { ...r, parentTable: parent, childTable: k.child, parentFields: pf, childFields: cf, cascadeUpdate: k.onUpdate === 'CASCADE', cascadeDelete: k.onDelete === 'CASCADE' };
    }
    if (!next) {
      if (!parentFields || !childFields) {
        db.prepare('DELETE FROM bc_relations WHERE name = ?').run(r.name);
        report.removedRelations.push(r.name);
        continue;
      }
      next = { ...r, parentTable: parentT!, childTable: childT!, parentFields, childFields, enforce: false };
      if (r.enforce) report.downgradedRelations.push(r.name);
    }
    if (JSON.stringify(next) === JSON.stringify(r)) continue;
    if (next.enforce || !r.enforce) report.updatedRelations.push(r.name);
    const row = db.prepare('SELECT props FROM bc_relations WHERE name = ?').get(r.name) as { props: string };
    const { name: _name, ...props } = next;
    db.prepare('UPDATE bc_relations SET props = ? WHERE name = ?').run(JSON.stringify({ ...parseObject(row.props), ...props }), r.name);
  }
}

/**
 * Tokens of an SQL text, comparable whatever the spacing, comments, identifier quoting ("x", [x], `x`, bare) and ASCII case
 * (SQLite's own rule for names and keywords). String literals are kept as written.
 */
export function sqlTokens(sql: string): string[] {
  const re = /\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|('(?:[^']|'')*')|"((?:[^"]|"")*)"|\[([^\]]*)\]|`((?:[^`]|``)*)`|([\w$\u0080-\uffff]+)|([\s\S])/g;
  const out: string[] = [];
  for (const m of sql.matchAll(re)) {
    if (m[1] !== undefined) out.push(m[1]);
    else if (m[2] !== undefined) out.push(`n:${asciiLower(m[2].replace(/""/g, '"'))}`);
    else if (m[3] !== undefined) out.push(`n:${asciiLower(m[3])}`);
    else if (m[4] !== undefined) out.push(`n:${asciiLower(m[4].replace(/``/g, '`'))}`);
    else if (m[5] !== undefined) out.push(`n:${asciiLower(m[5])}`);
    else if (m[6] !== undefined) out.push(m[6]);
  }
  return out;
}
const sameSql = (a: string, b: string): boolean => sqlTokens(a).join(' ') === sqlTokens(b).join(' ');

/**
 * A table BaseCraft does not manage (A2-R13: worked out from the schema, never stored), so never rebuilds: a rebuild would
 * lose what it does not know. Managed = no field adopted from outside (A1), no trigger, and the CREATE TABLE and the CREATE
 * INDEX statements are exactly what BaseCraft generates for the design and its relations with integrity. Views are not the
 * table's own objects: they are not looked at.
 */
export function isExternal(db: DatabaseSync, design: TableDesign): boolean {
  if (design.fields.some((x) => x.props.external === true)) return true;
  const objects = db.prepare(`SELECT type, sql FROM sqlite_master WHERE tbl_name = ? COLLATE NOCASE AND type IN ('table', 'index', 'trigger')`)
    .all(design.name) as { type: string; sql: string | null }[];
  const table = objects.find((x) => x.type === 'table');
  if (!table?.sql || objects.some((x) => x.type === 'trigger')) return true;
  const [create, ...indexes] = createTableStatements(design, foreignKeyClauses(db, design.name));
  // Indexes without sql are the ones a PRIMARY KEY or UNIQUE of the CREATE TABLE makes: compared with it.
  const live = objects.filter((x) => x.type === 'index' && x.sql !== null).map((x) => sqlTokens(x.sql!).join(' ')).sort();
  const expected = indexes.map((x) => sqlTokens(x).join(' ')).sort();
  return !sameSql(table.sql, create!) || live.join('\n') !== expected.join('\n');
}

// ---------- operations ----------

// Stale metadata of an externally dropped table must not leak into a table taking its name. A case variant that is a live
// table itself (a twin made by another tool) keeps its own.
export function purgeMetadata(db: DatabaseSync, name: string): void {
  const live = liveTableNames(db);
  for (const r of db.prepare('SELECT name FROM bc_tables').all() as { name: string }[]) {
    if (r.name !== name && (!sameName(r.name, name) || live.includes(r.name))) continue;
    db.prepare('DELETE FROM bc_fields WHERE table_name = ?').run(r.name);
    db.prepare('DELETE FROM bc_tables WHERE name = ?').run(r.name);
  }
}

export function createTable(db: DatabaseSync, design: TableDesign): void {
  design = { ...design, name: design.name.normalize('NFC') }; // names are stored in NFC
  const errors = validateDesign(design);
  if (errors.length > 0) throw new DesignValidationError(errors);
  inTransaction(db, () => {
    if (findTable(db, design.name) || isQueryName(db, design.name) || isLinkName(db, design.name)) throw new NameExistsError(design.name);
    refuseDangling(db, design.name);
    for (const fd of design.fields) if (!usableProps(fd.props)) throw new Error(`invalid field properties: ${fd.name}`);
    purgeMetadata(db, design.name);
    moveInLayout(db, undefined, design.name);
    for (const s of createTableStatements(design)) db.exec(s);
    writeTableMetadata(db, design);
  });
}

/** A key another tool left on a dropped table of that name would make a new table under it its parent. */
function refuseDangling(db: DatabaseSync, name: string): void {
  const k = danglingKeys(db, liveTableNames(db)).find((x) => sqliteSameName(x.parent, name));
  if (k) throw new DanglingKeyError(k.child);
}

/** ALTER TABLE … RENAME (SQLite rewrites every reference); a broken view or trigger of the base makes it a ViewBrokenError. */
function alterRename(db: DatabaseSync, from: string, to: string): void {
  try {
    db.exec(`ALTER TABLE ${quoteIdent(from)} RENAME TO ${quoteIdent(to)}`);
  } catch (e) {
    const view = brokenObject(e);
    if (view !== undefined) throw new ViewBrokenError(view);
    throw e;
  }
}

/**
 * Renames a table; SQLite rewrites the references to it (legacy_alter_table OFF) and bc_relations follows. A managed table's
 * bcx_ indexes take the new name (an external table's are left as they are: SQLite already rewrote their ON); the bcxi_ indexes of
 * the IndexDefs take it in both cases.
 */
export function renameTable(db: DatabaseSync, oldName: string, newName: string): void {
  newName = newName.normalize('NFC');
  const errors = validateDesign({ name: newName, fields: [{ name: 'x', props: defaultProps('longText') }] });
  if (errors.length > 0) throw new DesignValidationError(errors);
  inTransaction(db, () => {
    const cur = findTable(db, oldName);
    if (!cur) throw new Error(`unknown table: ${oldName}`);
    if (cur === newName) return;
    const clash = findTable(db, newName);
    if ((clash && clash !== cur) || (!sameName(cur, newName) && (isQueryName(db, newName) || isLinkName(db, newName)))) throw new NameExistsError(newName);
    if (!sqliteSameName(cur, newName)) refuseDangling(db, newName);
    const live = liveTableNames(db);
    const prefix = `bcx_${cur}.`;
    const before = tableDesign(db, cur);
    const external = isExternal(db, before);
    const liveIdxRows = db.prepare(`PRAGMA index_list(${quoteIdent(cur)})`).all() as { name: string; unique: number }[];
    const liveIdx = liveIdxRows.map((i) => i.name);
    const idx = liveIdxRows
      .filter((i) => !external && i.name.startsWith(prefix))
      .map((i) => ({
        name: i.name,
        unique: i.unique,
        field: (db.prepare(`PRAGMA index_info(${quoteIdent(i.name)})`).get() as { name: string }).name,
      }));
    // SQLite compares ASCII names case-insensitively: a case-only rename goes through a temporary name.
    if (sameName(cur, newName)) {
      const tmp = `bcx_tmp_${Math.random().toString(36).slice(2)}`;
      alterRename(db, cur, tmp);
      alterRename(db, tmp, newName);
    } else alterRename(db, cur, newName);
    for (const i of idx) {
      db.exec(`DROP INDEX ${quoteIdent(i.name)}`);
      db.exec(
        `CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${quoteIdent(indexName(newName, i.field))} ON ${quoteIdent(newName)} (${quoteIdent(i.field)})`,
      );
    }
    // Every IndexDef whose SQLite index exists follows, external table or not: left as is, it would clash with (case-only
    // rename) or duplicate the one reconcile makes under the new name. One that is missing is reconcile's to make.
    for (const ix of before.indexes ?? []) {
      if (!liveIdx.some((n) => sqliteSameName(n, multiIndexName(cur, ix.name)))) continue;
      db.exec(`DROP INDEX IF EXISTS ${quoteIdent(multiIndexName(cur, ix.name))}`);
      db.exec(multiIndexStatement(newName, ix, before.fields.map((x) => x.name)));
    }
    const meta = metaOf(db, live, cur);
    if (!sameName(cur, newName)) purgeMetadata(db, newName);
    if (meta.table !== undefined) db.prepare('UPDATE bc_tables SET name = ? WHERE name = ?').run(newName, meta.table);
    if (meta.fields !== undefined) db.prepare('UPDATE bc_fields SET table_name = ? WHERE table_name = ?').run(newName, meta.fields);
    renameInLookups(db, live, cur, newName);
    renameInMultivalues(db, live, cur, newName);
    renameInRelations(db, live, cur, newName); // the REFERENCES clauses were rewritten by SQLite (legacy_alter_table OFF)
    moveInLayout(db, cur, newName);
    navRename(db, 'table', cur, newName);
  });
}

/**
 * The Relations window's box of table `from` (its layout is keyed by exact table names) moves to `to` in place, or goes
 * (`to` undefined: a dropped table). A box already under `to` goes too: left by a table another tool dropped, it is not the
 * new table's. Entries are rebuilt, never assigned: a table may be named "__proto__".
 */
function moveInLayout(db: DatabaseSync, from: string | undefined, to: string | undefined): void {
  const layout = readOptions(db).relationsLayout as { tables?: unknown; copies?: unknown } | undefined;
  const tables = layout?.tables;
  if (tables === null || typeof tables !== 'object' || Array.isArray(tables)) return;
  const entries = Object.entries(tables);
  // the copies of a renamed table follow it; those of a dropped one go with their boxes
  const cp = layout?.copies !== null && typeof layout?.copies === 'object' && !Array.isArray(layout?.copies) ? Object.entries(layout.copies as Record<string, unknown>) : [];
  const gone = new Set(to === undefined ? cp.filter(([, t]) => t === from).map(([k]) => k) : []);
  const next = entries.filter(([k]) => (k === from || k !== to) && !gone.has(k)).flatMap(([k, v]) => (k !== from ? [[k, v]] : to === undefined ? [] : [[to, v]]));
  const keep = new Set(next.map(([k]) => k));
  const copies = cp.flatMap(([k, t]) => (!keep.has(k) ? [] : t === from && to !== undefined ? [[k, to]] : [[k, t]]));
  const sameCopies = copies.length === cp.length && copies.every(([k, t], i) => k === cp[i]![0] && t === cp[i]![1]);
  if (next.length === entries.length && next.every(([k], i) => k === entries[i]![0]) && sameCopies) return;
  updateOptions(db, (o) => {
    const { copies: _old, ...rest } = layout ?? {};
    o.relationsLayout = { ...rest, tables: Object.fromEntries(next), ...(copies.length ? { copies: Object.fromEntries(copies) } : {}) };
  });
}

/**
 * A table in a relation is refused (hasRelations): as in Access, its relations are deleted first. A table that another
 * table's real FOREIGN KEY references (another tool's) is refused too (referenced, naming that table): DROP TABLE would
 * otherwise run its ON DELETE CASCADE or SET NULL on that table's rows. A key of the table on itself does not count.
 */
export function dropTable(db: DatabaseSync, name: string): OpResult {
  return inTransaction(db, (): OpResult => {
    const live = liveTableNames(db);
    const cur = pickName(live, name);
    if (!cur) throw new Error(`unknown table: ${name}`);
    if (relationsOf(db, cur).length > 0) return { ok: false, reason: 'hasRelations' };
    const k = foreignKeys(db).find((x) => x.child !== cur && parentOf(live, x) === cur);
    if (k) return { ok: false, reason: 'referenced', table: k.child };
    removeTable(db, cur);
    navForget(db, 'table', cur);
    return { ok: true };
  });
}

/** DROP TABLE, with its bc_fields and bc_tables rows and its Relations-window box; no checks (dropTable's, or the split's). */
export function removeTable(db: DatabaseSync, name: string): void {
  inTransaction(db, () => {
    const live = liveTableNames(db);
    const cur = pickName(live, name);
    if (!cur) throw new Error(`unknown table: ${name}`);
    const meta = metaOf(db, live, cur);
    db.exec(`DROP TABLE ${quoteIdent(cur)}`);
    if (meta.fields !== undefined) db.prepare('DELETE FROM bc_fields WHERE table_name = ?').run(meta.fields);
    if (meta.table !== undefined) db.prepare('DELETE FROM bc_tables WHERE name = ?').run(meta.table);
    moveInLayout(db, cur, undefined);
    purgeOrphanSets(db);
  });
}

export function listTables(db: DatabaseSync): TableSummary[] {
  const meta = db.prepare('SELECT name, props FROM bc_tables').all() as { name: string; props: string }[];
  const live = liveTableNames(db);
  return live.map((name) => {
    const mn = metaName(meta.map((r) => r.name), live, name);
    const m = meta.find((r) => r.name === mn);
    const p = m ? parseObject(m.props) : {};
    return {
      name,
      ...(typeof p.description === 'string' ? { description: p.description } : {}),
      ...(typeof p.created === 'string' ? { created: p.created } : {}),
      ...(typeof p.modified === 'string' ? { modified: p.modified } : {}),
    };
  });
}

/** The design of a readable system table (bc_objects…) as the columns declare it, for a SELECT only; null: no such table here. */
export function systemTableDesign(db: DatabaseSync, name: string): TableDesign | null {
  if (!isReadableSystemTable(name)) return null;
  const cur = name.toLowerCase();
  const cols = columns(db, cur);
  if (cols.length === 0) return null;
  const pkCount = cols.filter((c) => c.pk > 0).length;
  return { name: cur, fields: cols.map((c) => ({ name: c.name, props: inferProps(c, pkCount) })) };
}

export function tableDesign(db: DatabaseSync, name: string): TableDesign {
  const k = keptOf(db);
  const marks = designMarks(db, k);
  if (marks === null) return readTableDesign(db, name);
  if (marks !== k.designStamp) { k.designStamp = marks; k.designs.clear(); }
  const hit = k.designs.get(name);
  if (hit) return structuredClone(hit);
  const d = readTableDesign(db, name);   // a table that is not there throws: nothing kept
  if (k.designs.size >= MAX_STMTS) k.designs.clear();
  k.designs.set(name, structuredClone(d));
  return d;
}
export function readTableDesign(db: DatabaseSync, name: string): TableDesign {
  const live = liveTableNames(db);
  const cur = pickName(live, name);
  if (!cur) throw new Error(`unknown table: ${name}`);
  const cols = columns(db, cur);
  const pkCount = cols.filter((c) => c.pk > 0).length;
  // This table's rows only (not the 15 fields of each of 200 tables): the names through the keys' indexes, then its own rows; the columns are COLLATE NOCASE, SQLite's own comparison of names
  const fieldsMeta = metaName((stmt(db, 'SELECT DISTINCT table_name FROM bc_fields').all() as { table_name: string }[]).map((r) => r.table_name), live, cur);
  const metaRows = fieldsMeta === undefined ? [] : (stmt(db, 'SELECT table_name, field_name, position, props FROM bc_fields WHERE table_name = ? ORDER BY position').all(fieldsMeta) as {
    table_name: string; field_name: string; position: number; props: string
  }[]).filter((r) => sqliteSameName(r.table_name, fieldsMeta));
  const known: { pos: number; fd: FieldDef }[] = [];
  const unknown: FieldDef[] = [];
  for (const col of cols) {
    const m = metaRows.find((r) => sameName(r.field_name, col.name));
    const stored = m ? sanitizeStoredProps(parseObject(m.props)) : undefined;
    if (m && stored && usableProps(stored)) known.push({ pos: m.position, fd: { name: col.name, props: stored } });
    else unknown.push({ name: col.name, props: inferProps(col, pkCount) });
  }
  known.sort((a, b) => a.pos - b.pos);
  const design: TableDesign = { name: cur, fields: [...known.map((k) => k.fd), ...unknown] };
  const tableMeta = metaName((stmt(db, 'SELECT name FROM bc_tables').all() as { name: string }[]).map((r) => r.name), live, cur);
  const row = tableMeta === undefined ? undefined : (stmt(db, 'SELECT name, props FROM bc_tables WHERE name = ?').all(tableMeta) as { name: string; props: string }[]).find((r) => r.name === tableMeta);
  if (row) {
    // dataMacros (T2) is not part of the design: tableDesign / writeTableMetadata leave it to getDataMacros / setDataMacros
    const { description, validationRule, validationText, indexes, dataMacros: _dm, created: _c, modified: _m, textKeys: _tk, textKeysDirty: _td, ...extra } = parseObject(row.props); // the text-key rule is the data process's own (text-keys.ts)
    if (typeof description === 'string') design.description = description;
    const ixs = storedIndexes(indexes);
    if (ixs.length) design.indexes = ixs;
    if (typeof validationRule === 'string') design.validationRule = validationRule;
    if (typeof validationText === 'string') design.validationText = validationText;
    if (Object.keys(extra).length > 0) design.extra = extra;
  }
  return design;
}

/** The stored IndexDefs this version can read, unknown keys included (writeTableMetadata keeps the others in place). */
function storedIndexes(v: unknown): IndexDef[] {
  return Array.isArray(v) ? v.filter(readableIndex).map((ix) => ({ ...ix, fields: ix.fields.map((x) => ({ ...x })) })) : [];
}

const ROWID_NAMES = ['rowid', 'oid', '_rowid_'];
/** Rowid-based access needs a real, unshadowed rowid: not a WITHOUT ROWID table, no field named rowid, oid or _rowid_. */
export function hasRealRowid(db: DatabaseSync, d: TableDesign): boolean {
  const k = keptOf(db);
  let noRowid = k.noRowid.get(d.name);
  if (noRowid === undefined) { if (k.noRowid.size >= MAX_MEMO) k.noRowid.clear(); noRowid = !!stmt(db, `SELECT 1 FROM pragma_table_list WHERE schema = 'main' AND name = ? AND wr = 1`).get(d.name); k.noRowid.set(d.name, noRowid); }
  return !noRowid && !d.fields.some((x) => ROWID_NAMES.includes(x.name.toLowerCase()));
}
/**
 * The column that IS the table's rowid, else undefined: SQLite makes the only primary-key column of a table with rowids an
 * alias of the rowid when its declared type is exactly INTEGER (Long Integer, Integer, Byte keys and AutoNumber, not Double
 * or Decimal). Changing that column changes the row's rowid. The one place that knows it.
 */
export function rowidAlias(db: DatabaseSync, d: TableDesign): string | undefined {
  if (!hasRealRowid(db, d)) return undefined;
  const k = keptOf(db);
  if (k.alias.has(d.name)) return k.alias.get(d.name);
  const pk = (stmt(db, `SELECT name, type FROM pragma_table_info(?) WHERE pk > 0`).all(d.name) as { name: string; type: string }[]);
  // `INTEGER PRIMARY KEY DESC` is not an alias: SQLite then keeps a separate index for the key (origin 'pk')
  const indexed = stmt(db, `SELECT 1 FROM pragma_index_list(?) WHERE origin = 'pk'`).get(d.name);
  const alias = pk.length === 1 && pk[0]!.type.toUpperCase() === 'INTEGER' && !indexed ? pk[0]!.name : undefined;
  if (k.alias.size >= MAX_MEMO) k.alias.clear();
  k.alias.set(d.name, alias);
  return alias;
}
/** The design of a table read and written by rowid (datasheet, action queries); bc:unsupportedTable without a real rowid. */
export function dataDesign(db: DatabaseSync, table: string): TableDesign {
  const d = tableDesign(db, table);
  if (!hasRealRowid(db, d)) throw new Error('bc:unsupportedTable');
  return d;
}

/**
 * The table's IndexDefs against the live table: one naming a field that is gone (another tool's change) is dropped, with its
 * SQLite index; a missing SQLite index is made again (one that the rows now refuse, e.g. unique over duplicates, is left out).
 */
function reconcileIndexes(db: DatabaseSync, table: string, meta: string): void {
  const d = tableDesign(db, table);
  if (!d.indexes) return;
  const names = d.fields.map((x) => x.name);
  const usable = (ix: IndexDef) => ix.fields.every((x) => names.some((n) => sameName(n, x.name)));
  const kept = d.indexes.filter(usable);
  if (kept.length !== d.indexes.length) {
    for (const ix of d.indexes.filter((x) => !usable(x))) db.exec(`DROP INDEX IF EXISTS ${quoteIdent(multiIndexName(table, ix.name))}`);
    const stored = parseObject((db.prepare('SELECT props FROM bc_tables WHERE name = ?').get(meta) as { props: string }).props);
    // The stored entries as they are (unknown keys, unreadable ones), less the unusable ones.
    const left = (stored.indexes as unknown[]).filter((x) => !readableIndex(x) || usable(x));
    db.prepare('UPDATE bc_tables SET props = ? WHERE name = ?').run(JSON.stringify({ ...stored, indexes: left }), meta);
  }
  const live = (db.prepare(`PRAGMA index_list(${quoteIdent(table)})`).all() as { name: string }[]).map((x) => x.name);
  for (const ix of kept) {
    // SQLite index names are case-insensitive (ASCII): another tool's case-only rename of the table keeps the old index.
    if (live.some((n) => sqliteSameName(n, multiIndexName(table, ix.name)))) continue;
    try {
      db.exec(multiIndexStatement(table, ix, names));
    } catch (e) {
      // Refused by the rows (external until fixed), or the name is taken by another object: never fatal to the open.
      if (!(e instanceof Error && /constraint failed|already exists/.test(e.message))) throw e;
    }
  }
}

export function reconcile(db: DatabaseSync): ReconcileReport {
  return inTransaction(db, () => {
    const report: ReconcileReport = {
      addedTables: [], removedTables: [], addedFields: [], removedFields: [], removedRelations: [], downgradedRelations: [], updatedRelations: [],
    };
    const live = liveTableNames(db);
    const metaTables = (db.prepare('SELECT name FROM bc_tables').all() as { name: string }[]).map((r) => r.name);
    // Each live table's metadata, exact name first: a twin another tool made never takes the managed table's (A2-R14).
    const owner = new Map(live.map((t) => [t, metaName(metaTables, live, t)]));
    const owned = new Set(owner.values());
    for (const m of metaTables) {
      if (owned.has(m)) continue;
      report.removedTables.push(m);
      db.prepare('DELETE FROM bc_fields WHERE table_name = ?').run(m);
      db.prepare('DELETE FROM bc_tables WHERE name = ?').run(m);
    }
    const allFields = db.prepare('SELECT table_name, field_name FROM bc_fields').all() as { table_name: string; field_name: string }[];
    for (const table of live) {
      const m = owner.get(table);
      const rows = m === undefined ? [] : allFields.filter((r) => sqliteSameName(r.table_name, m));
      // No field metadata: a table another tool made, even when Properties gave it a description (its bc_tables row alone).
      if (m === undefined || rows.length === 0) {
        report.addedTables.push(table);
        // The stale row (no fields) may differ from the live name by non-ASCII case, which NOCASE does not fold: rename it first.
        if (m !== undefined && m !== table) db.prepare('UPDATE bc_tables SET name = ? WHERE name = ?').run(table, m);
        writeTableMetadata(db, tableDesign(db, table)); // keeps that description
        continue;
      }
      const cols = columns(db, table);
      const pkCount = cols.filter((c) => c.pk > 0).length;
      for (const col of cols) {
        if (rows.some((r) => sameName(r.field_name, col.name))) continue;
        report.addedFields.push({ table, field: col.name });
        putField(db, m, col.name, col.cid, inferProps(col, pkCount));
      }
      for (const r of rows) {
        if (cols.some((c) => sameName(c.name, r.field_name))) continue;
        report.removedFields.push({ table, field: r.field_name });
        db.prepare('DELETE FROM bc_fields WHERE table_name = ? AND field_name = ?').run(r.table_name, r.field_name);
      }
      reconcileIndexes(db, table, m);
    }
    reconcileRelations(db, live, owner, report);
    return report;
  });
}
