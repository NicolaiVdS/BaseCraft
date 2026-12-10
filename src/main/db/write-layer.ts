// Couche d'écriture unique : toute écriture de données passe ici (conversion, validation, transaction).
import { claimNewRowKeys, dropRowKeys, hasTextKeys, parentTexts, recordTextKeys, refreshRowKeys, syncTextKeys, TextKeyClash, textKeyClash, textKeysInPlay } from './text-keys';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { coerce, listItemValue, type CellInput, type FieldErrorCode, type SqlValue } from '../../shared/coerce';
import { isCalculated, lookupOf, MASK_TYPES, sameName, valueListRows, type FieldDef, type LookupProps, type TableDesign } from '../../shared/field-types';
import { checkMasked, parseMask } from '../../shared/expr/input-mask';
import type { LocaleInfo } from '../../shared/locale-format';
import { foreignKeys, listTables, parentOf, pickName, quoteIdent, refColumns, rowidAlias, sqliteSameName, tableDesign } from './schema';
import { copySets, purgeOrphanSets, attachmentCountSql } from './attachments';
import { calculatedFields, calculatedValues } from './calculated';
import { applyDefaults, checkRecordRule, checkRules, DefaultValueError } from './rules';
import { degraded, lookupSource, queryRowSource } from './rows';
import { sourceHasValue } from '../query/source';
import { inTransaction, inTransactionAsync } from './tx';
import { endDeadline, startDeadline } from './deadline';
import { dataMacrosOf, runEvent, type Row } from './data-macro-run';
import { MacroRunaway, type DataMacros } from '../../shared/macro/data-macro';

import type { DeleteResult, Renumbered, RowWriteResult, WriteConflict } from '../../shared/api';
export type { DeleteResult, RowWriteResult };
/** What the local write layer returns: the row's reference is its rowid (a number). */
export type LocalWriteResult = (Omit<Extract<RowWriteResult, { ok: true }>, 'rowid'> & { rowid: number }) | Exclude<RowWriteResult, { ok: true }>;
type FieldError = { field: string; code: FieldErrorCode; message?: string; table?: string; number?: number /* a data macro's RaiseError number */ };

const CHUNK = 500;

/** The statements of a run of many rows (an import, an append query) are prepared once per connection, not once per row (SQLite recompiles one itself after a schema change). */
const prepared = new WeakMap<DatabaseSync, Map<string, StatementSync>>();
function prep(db: DatabaseSync, sql: string): StatementSync {
  let m = prepared.get(db);
  if (!m) prepared.set(db, (m = new Map()));
  let st = m.get(sql);
  if (!st) { if (m.size >= 64) m.clear(); m.set(sql, (st = db.prepare(sql))); }
  return st;
}
/** A bulk run's data macros, read once for the design object it holds for the whole run. */
const bulkMacros = new WeakMap<TableDesign, DataMacros>();
/** A bulk run's table that no text key and no After Insert macro touches: its rows are written by the one INSERT, without a savepoint (the statement is atomic itself). */
const bulkPlain = new WeakMap<TableDesign, boolean>();

/** Codes of a value the field cannot store (type conversion failure, Access's term). */
const CONVERSION: ReadonlySet<FieldErrorCode> = new Set(['invalidNumber', 'outOfRange', 'invalidDate', 'tooLong']);
/** Required, or part of a primary key BaseCraft created (NOT NULL: a Null is refused as Required, never as a raw SQLite
 *  error). A table made elsewhere keeps its own key rules (a DEFAULT, a NULL SQLite allows): its NOT NULL is `required`. */
export const needsValue = (fd: FieldDef): boolean => fd.props.type !== 'autoNumber' && (fd.props.required || (!!fd.props.primaryKey && !fd.props.external));

const AFTER_BEFORE_CHANGE: ReadonlySet<FieldErrorCode> = new Set(['required', 'zeroLength', 'tooLong']);

/** Convertit les champs présents ; `requiredAbsent` vérifie aussi les champs obligatoires absents (insertion).
 *  `allowAutoNumber` : un NuméroAuto donné est converti comme un Entier long (Null : numéroté par SQLite).
 *  `nullOnConversion` : une valeur que le champ ne peut pas stocker devient Null (`nulled`), sauf champ obligatoire ; un texte trop long est coupé (`nulled` aussi). */
function convert(design: TableDesign, values: Record<string, CellInput>, info: LocaleInfo, requiredAbsent: boolean, opts: WriteOptions = {}, given?: ReadonlySet<string>) {
  const keys = Object.keys(values);
  for (const k of keys) if (!design.fields.some((fd) => fd.name === k)) throw new Error(`unknown field: ${k}`);
  const errors: FieldError[] = [];
  const nulled: { field: string; code: FieldErrorCode }[] = [];
  const cols: { fd: FieldDef; value: SqlValue }[] = [];
  // what Access checks after Before Change (measured: Required, Allow Zero Length, field size): kept aside, with the value as typed, when a Before Change macro will run
  const deferred: FieldError[] = [], raw: Record<string, CellInput> = {};
  const refuse = (field: string, code: FieldErrorCode, typed: CellInput): void => { if (opts.defer && AFTER_BEFORE_CHANGE.has(code)) { deferred.push({ field, code }); raw[field] = typed; } else errors.push({ field, code }); };
  for (const fd of design.fields) {
    if (isCalculated(fd.props)) continue; // stored by the write layer from its expression, never typed
    if (keys.includes(fd.name)) {
      const auto = opts.allowAutoNumber && fd.props.type === 'autoNumber';
      if (auto && (values[fd.name] === null || values[fd.name] === '')) continue;
      // What a user types keeps its leading spaces and loses the trailing ones, as Access; every other write (a default value, an
      // update query, Python, the command line) stores the text exactly; an import says its own rule per field (keepLeading).
      const keep = opts.keepLeading ? opts.keepLeading.get(fd.name) : opts.keepSpaces ?? (opts.typed && (given === undefined || given.has(fd.name)) ? 'leading' : 'all');
      const read = (f: FieldDef) => coerce(f, opts.keepLeading && values[fd.name] === '' ? null : values[fd.name], info, keep === 'trim' ? undefined : keep); // an import's empty cell is Null, never an empty text
      const r = read(auto ? { name: fd.name, props: { ...fd.props, type: 'number', numberSize: 'longInteger' } } : fd);
      // an action query run anyway: a text too long keeps its beginning, as in Access (it is announced first, with the values that become Null)
      const whole = !r.ok && r.error === 'tooLong' && opts.nullOnConversion ? read({ ...fd, props: { ...fd.props, size: Number.MAX_SAFE_INTEGER } }) : undefined;
      const value = r.ok ? r.value : whole?.ok ? [...String(whole.value)].slice(0, fd.props.size ?? 255).join('') : opts.nullOnConversion && CONVERSION.has(r.error) ? null : undefined;
      if (value === undefined) refuse(fd.name, (r as { error: FieldErrorCode }).error, values[fd.name] ?? null);
      else if (value === null && needsValue(fd)) refuse(fd.name, 'required', null);
      else {
        cols.push({ fd, value });
        if (!r.ok) nulled.push({ field: fd.name, code: r.error });
      }
    } else if (requiredAbsent && needsValue(fd)) refuse(fd.name, 'required', null);
  }
  return { errors, cols, nulled, deferred, raw };
}

export function readRow(db: DatabaseSync, design: TableDesign, rowid: number): SqlValue[] | undefined {
  const stmt = prep(db, `SELECT ${design.fields.map((fd) => (fd.props.type === 'attachment' ? attachmentCountSql(db, fd) : quoteIdent(fd.name))).join(', ')} FROM ${quoteIdent(design.name)} WHERE rowid = ?`);
  stmt.setReturnArrays(true);
  return stmt.get(rowid) as unknown as SqlValue[] | undefined;
}
function readBack(db: DatabaseSync, design: TableDesign, rowid: number): SqlValue[] {
  const row = readRow(db, design, rowid);
  if (!row) throw new Error('row not found');
  return row;
}

/** R8: the row still holds the values read when editing began (`IS`: Null is not '', numbers compare exactly)? Undefined
 *  when the row is gone. Only the fields of `expected` the design has are compared; none: true. */
function unchanged(db: DatabaseSync, design: TableDesign, rowid: number, expected: Record<string, SqlValue>): boolean | undefined {
  const pairs = Object.entries(expected).flatMap(([k, v]) => {
    const fd = design.fields.find((x) => sameName(x.name, k));
    return fd && fd.props.type !== 'attachment' ? [{ fd, v }] : []; // an Attachment cell is changed by its own operations, and read as a count
  });
  if (pairs.length === 0) return true;
  const row = db.prepare(`SELECT ${pairs.map((p) => `(${quoteIdent(p.fd.name)} IS ?)`).join(' AND ')} AS same FROM ${quoteIdent(design.name)} WHERE rowid = ?`)
    .get(...pairs.map((p) => p.v), rowid) as { same: number } | undefined;
  return row ? !!row.same : undefined;
}

/** R8: the conflict of row `rowid` against `expected` (by field name; unknown names ignored, none: no conflict), else
 *  undefined. Run inside the write transaction (or before a rule that reads the stored row). */
export function expectedConflict(db: DatabaseSync, design: TableDesign, rowid: number, expected: Record<string, SqlValue>): WriteConflict<SqlValue[]> | undefined {
  const same = unchanged(db, design, rowid, expected);
  if (same === undefined) return { ok: false, conflict: 'deleted' };
  return same ? undefined : { ok: false, conflict: 'changed', current: readBack(db, design, rowid) };
}

/** Traduit `UNIQUE constraint failed: T.a[, T.b]` en erreur de champ ; sinon relance.
 *  Comparaison avec la conception (les noms peuvent contenir ", ") ; clé composée : on signale la première colonne. */
function duplicateOrThrow(design: TableDesign, e: unknown): Extract<RowWriteResult, { errors: unknown }> {
  if (e instanceof TextKeyClash) return { ok: false, errors: [{ field: e.field, code: 'duplicate' }] };
  const m = e instanceof Error ? /^UNIQUE constraint failed: ([\s\S]+)$/.exec(e.message) : null;
  const p = design.name + '.';
  if (m && m[1].startsWith(p)) {
    const rest = m[1].slice(p.length);
    const fd = design.fields
      .filter((x) => rest === x.name || rest.startsWith(x.name + ', ' + p))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (fd) return { ok: false, errors: [{ field: fd.name, code: 'duplicate' }] };
  }
  throw e;
}

// SQLite says `FOREIGN KEY constraint failed` without naming the constraint (immediate constraints: the statement fails and
// its savepoint is rolled back). The key is found again from the data, after the rollback, among the real keys (A2-R14):
// a relation's, or another tool's.
const isForeignKeyError = (e: unknown): boolean => e instanceof Error && /FOREIGN KEY constraint failed/.test(e.message);

/** The design field a key column names (SQLite ignores ASCII case in column names). */
const fieldOf = (design: TableDesign, column: string): string | undefined =>
  design.fields.find((fd) => fd.name === column)?.name ?? design.fields.find((fd) => sqliteSameName(fd.name, column))?.name;

/**
 * noParent on the first column of the real key of `design` whose parent row is missing for `row` (child values), parent named.
 * `changed`: the columns an update sets; SQLite checks only the keys that use one of them (an insert checks every key).
 */
function missingParent(db: DatabaseSync, design: TableDesign, row: Record<string, SqlValue>, changed?: string[]): FieldError | undefined {
  const live = listTables(db).map((x) => x.name);
  const keys = foreignKeys(db).filter((x) => x.child === design.name && (!changed || x.from.some((c) => changed.some((n) => sqliteSameName(n, c)))));
  for (const k of keys) {
    const fields = k.from.map((c) => fieldOf(design, c));
    if (fields.some((x) => x === undefined)) continue;
    const key = fields.map((x) => row[x!] ?? null);
    if (key.some((v) => v === null)) continue; // a Null part references nothing
    const parent = parentOf(live, k);
    const where = parent && refColumns(db, k, parent).map((c) => `${quoteIdent(c)} = ?`).join(' AND ');
    if (!parent || !where || !db.prepare(`SELECT 1 FROM ${quoteIdent(parent)} WHERE ${where} LIMIT 1`).get(...key)) {
      // On an update, the key's column the user changed carries the error (the cursor goes there).
      const field = (changed && fields.find((x) => changed.some((n) => sqliteSameName(n, x!)))) ?? fields[0]!;
      return { field, code: 'noParent', table: parent ?? k.parent };
    }
  }
  return undefined;
}

/**
 * The table whose real key refuses a delete (`changed` null) or a change of the referenced fields in `changed` of these rows
 * of `table`: a NO ACTION or RESTRICT key with referencing rows, found down the CASCADE chain; else a SET DEFAULT key with
 * referencing rows (its default may have no parent). Only tables holding related rows are named; undefined when the chain
 * cannot be found (the caller then names no table). `field`: the first changed field of `table` that the key references.
 */
function blockingKey(db: DatabaseSync, table: string, rowids: number[], changed: string[] | null, path = new Set<string>()): { child: string; field?: string } | undefined {
  if (path.has(table)) return undefined; // a cycle of cascades
  const keys = foreignKeys(db).filter((k) => sqliteSameName(k.parent, table)).map((k) => {
    const to = refColumns(db, k, table);
    return { k, to, field: changed?.find((x) => to.some((c) => sqliteSameName(c, x))) };
  }).filter((x) => changed === null || x.field !== undefined);
  let setDefault: { child: string; field?: string } | undefined;
  for (const { k, to, field } of keys) {
    const action = changed === null ? k.onDelete : k.onUpdate;
    if (action === 'SET NULL') continue; // a NOT NULL it breaks is another error (nulledChild)
    const c = k.from.map(quoteIdent).join(', ');
    const p = to.map(quoteIdent).join(', ');
    const children: number[] = [];
    for (let i = 0; i < rowids.length; i += CHUNK) {
      const ids = rowids.slice(i, i + CHUNK);
      const sql = `SELECT rowid AS r FROM ${quoteIdent(k.child)} WHERE (${c}) IN (SELECT ${p} FROM ${quoteIdent(table)} WHERE rowid IN (${ids.map(() => '?').join(', ')}))`;
      for (const row of db.prepare(sql).all(...ids) as { r: number }[]) children.push(row.r);
    }
    if (children.length === 0) continue;
    if (action === 'SET DEFAULT') setDefault ??= { child: k.child, field };
    else if (action !== 'CASCADE') return { child: k.child, field };
    else {
      const deeper = blockingKey(db, k.child, children, changed === null ? null : k.from, new Set(path).add(table));
      if (deeper) return { child: deeper.child, field };
    }
  }
  return setDefault;
}

/** The rows of the tables a CASCADE reaches from rows `rowids` of `table`, at any depth: by child table. `kind`: the action followed;
 *  `changed`: the referenced fields an update changes (null: a delete). Their text keys follow the cascade (a delete before it runs, an update after). */
function cascadeReach(db: DatabaseSync, table: string, rowids: number[], kind: 'onDelete' | 'onUpdate', changed: string[] | null, out = new Map<string, number[]>()): Map<string, number[]> {
  if (!rowids.length) return out;
  for (const k of foreignKeys(db).filter((x) => sqliteSameName(x.parent, table))) {
    if (k[kind] !== 'CASCADE') continue;
    const to = refColumns(db, k, table);
    if (changed && !to.some((c) => changed.some((n) => sqliteSameName(n, c)))) continue;
    const c = k.from.map(quoteIdent).join(', ');
    const p = to.map(quoteIdent).join(', ');
    // the rows not reached yet: a table related to itself, a cycle of keys or a record that is its own parent ends here
    const reached = new Set(out.get(k.child) ?? []);
    const kids: number[] = [];
    for (let i = 0; i < rowids.length; i += CHUNK) {
      const ids = rowids.slice(i, i + CHUNK);
      for (const row of db.prepare(`SELECT rowid AS r FROM ${quoteIdent(k.child)} WHERE (${c}) IN (SELECT ${p} FROM ${quoteIdent(table)} WHERE rowid IN (${ids.map(() => '?').join(', ')}))`).all(...ids) as { r: number }[]) {
        if (!reached.has(row.r)) { reached.add(row.r); kids.push(row.r); }
      }
    }
    if (!kids.length) continue;
    out.set(k.child, [...(out.get(k.child) ?? []), ...kids]);
    cascadeReach(db, k.child, kids, kind, kind === 'onUpdate' ? k.from : null, out);
  }
  return out;
}

/** Options of a write. `enforceMask`: datasheet/form entry, where the input mask (A2-R10) and a lookup's Limit To List apply;
 *  imports and other programmatic writes ignore both, as in Access. `allowAutoNumber` (A3 Append queries, insert only): an
 *  integer value for the AutoNumber is accepted, as Access appends it. `nullOnConversion` (A3 action queries run anyway): a
 *  value its field cannot store is written as Null and reported in `nulled`, as Access does; the field's rule then runs on
 *  the Null, and a Required or primary-key field refuses it. */
export interface WriteOptions { /** Before Change will run: Required, Allow Zero Length and the field size wait for it (prepareWrite's `deferred`) */ defer?: boolean; /** What a user typed in a datasheet or a form: spaces after a text are cut, `""` is the empty text (coerce 'leading'); else the text is stored exactly */ typed?: boolean; keepSpaces?: 'leading' | 'all' | 'trim'; /** A run of many rows with one design object (an import, an append query): its data macros read once, the stored row not read back (`values` is []) unless an After Insert macro needs it */ bulk?: boolean; macroDepth?: number /* data macros: the nesting of this write (T2) */; macroRoot?: string /* the macro that began the chain (the application log names it for the nesting limit) */; macroMax?: number /* how many data macros the chain this write belongs to may nest (MAX_DATA_MACRO_DEPTH of the write that began it) */; enforceMask?: boolean; allowAutoNumber?: boolean; nullOnConversion?: boolean; /** Fields whose text keeps its spaces (imports, as Access): the leading ones, or all */ keepLeading?: ReadonlyMap<string, 'leading' | 'all'>
  /** By field name: the record as read when editing began (R8). An update then compares it inside its transaction; a change
   *  since is a conflict and nothing is written. Unknown names are ignored. Inserts never check it. */
  expected?: Record<string, SqlValue> }

/** Typed text checked against its field's input mask (empty passes: Required handles it). A text field stores the masked
 *  text (with or without literals); a number or date keeps its full text for the normal conversion. */
function applyMasks(design: TableDesign, values: Record<string, CellInput>): { values: Record<string, CellInput>; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const out = { ...values };
  for (const fd of design.fields) {
    const v = values[fd.name];
    if (!Object.hasOwn(values, fd.name) || typeof v !== 'string' || v === '' || !fd.props.inputMask || !MASK_TYPES.includes(fd.props.type)) continue;
    let mask;
    try { mask = parseMask(fd.props.inputMask); } catch { continue; } // unreadable (written by another tool): no mask, as validateDesign refuses it
    const r = checkMasked(fd.props.type === 'shortText' ? mask : { ...mask, storeLiterals: true }, v);
    if (r.ok) out[fd.name] = r.stored;
    else errors.push({ field: fd.name, code: 'mask' });
  }
  return { values: out, errors };
}

const storedOf = (cols: { fd: FieldDef; value: SqlValue }[]): Record<string, SqlValue> => Object.fromEntries(cols.map((c) => [c.fd.name, c.value]));

/** The refusal a data macro's RaiseError (or failure) is: shown as the datasheet shows a table rule's (no field, its message). */
const macroRefusal = (design: TableDesign, message: string, number?: number): { ok: false; errors: FieldError[] } =>
  ({ ok: false, errors: [{ field: '', code: 'validation', message, table: design.name, ...(number !== undefined && { number }) }] });

/** Before Change (T2): the macro runs on the row as it will be stored, `next` (`old`: the row before, absent for an insert); its
 *  SetField values are converted like any input and replace the columns. Returns the columns to write, or the refusal. */
async function beforeChange(db: DatabaseSync, dm: DataMacros, design: TableDesign, cols: { fd: FieldDef; value: SqlValue }[], next: Row, old: Row | undefined, info: LocaleInfo, now: () => Date, depth: number, max: number, root?: string, later: { deferred: FieldError[]; raw: Record<string, CellInput> } = { deferred: [], raw: {} }):
  Promise<{ cols: { fd: FieldDef; value: SqlValue }[] } | { ok: false; errors: FieldError[] }> {
  if (!dm.events?.beforeChange) return later.deferred.length > 0 ? { ok: false, errors: later.deferred } : { cols };
  // the macro reads what was typed, also where Required, Allow Zero Length or the size will refuse it afterwards
  const r = await runEvent(db, dm, 'beforeChange', design, { old, next: { ...next, ...(later.raw as Row) }, isInsert: old === undefined }, info, now, depth, max, root);
  if (!r.ok) return macroRefusal(design, r.message, r.number || undefined);
  const c = Object.keys(r.sets).length === 0 ? { errors: [], cols: [] } : convert(design, r.sets, info, false);
  const unfixed = later.deferred.filter((e) => !c.cols.some((x) => x.fd.name === e.field) && !(e.field in r.sets));   // a field the macro wrote is judged on what it wrote
  if (c.errors.length + unfixed.length > 0) return { ok: false, errors: [...c.errors, ...unfixed] };
  return { cols: [...cols.filter((x) => !c.cols.some((y) => y.fd.name === x.fd.name)), ...c.cols] };
}

/** Text compares without case (Access's Limit To List); anything else as stored. */
const sameText = (a: SqlValue, b: SqlValue): boolean => typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Limit To List of a value list (its bound items converted as the field stores them) or a Field List (`names`: the names of
 *  its table's fields, undefined when it is gone: checks nothing); undefined for a table, SQL or query Row Source, which the
 *  caller reads (C7 R12: the server write path too). */
export function inList(fd: FieldDef, l: LookupProps, value: SqlValue, names: (table: string) => string[] | undefined): boolean | undefined {
  if (l.kind === 'values') {
    const b = (l.boundColumn ?? 1) - 1;
    return valueListRows(l).rows.some((r) => r[b] !== undefined && sameText(listItemValue(fd, r[b]!), value));
  }
  if (l.kind !== 'fieldList') return undefined;
  const n = names(l.table);
  return n === undefined || n.some((x) => sameText(x, value));
}

/**
 * Limit To List: a value of a lookup field must be in its list, compared as stored: a value list or a Field List (inList),
 * else a row of the source table (`SELECT 1 … WHERE bound = ?`), or of the SQL or saved query's bound column (A2-R18). Empty
 * passes (Required decides); a source table or field that is gone, or a query that does not run, checks nothing.
 */
function notInList(db: DatabaseSync, cols: { fd: FieldDef; value: SqlValue }[], info: LocaleInfo): FieldError[] {
  const errors: FieldError[] = [];
  const names = (t: string) => {
    const table = pickName(listTables(db).map((x) => x.name), t);
    return table === undefined ? undefined : tableDesign(db, table).fields.map((x) => x.name);
  };
  for (const { fd, value } of cols) {
    const l = lookupOf(fd);
    if (!l?.limitToList || value === null) continue;
    let found = inList(fd, l, value, names);
    if (found === undefined && l.kind === 'table') {
      const query = queryRowSource(db, l);
      const src = query ? undefined : lookupSource(db, l);
      found = query ? degraded(() => sourceHasValue(db, query, (l.boundColumn ?? 1) - 1, value, info), true)
        : !src || !!db.prepare(`SELECT 1 FROM ${quoteIdent(src.design.name)} WHERE ${quoteIdent(src.bound.name)} = ? COLLATE NOCASE LIMIT 1`).get(value);
    }
    if (!found) errors.push({ field: fd.name, code: 'notInList' });
  }
  return errors;
}

export type PreparedWrite = { ok: true; values: Record<string, SqlValue> /* converted, by field name */; cols: { fd: FieldDef; value: SqlValue }[]; nulled: { field: string; code: FieldErrorCode }[]; deferred: FieldError[] /* refusals that wait for Before Change (WriteOptions.defer) */; raw: Record<string, CellInput> /* their values as typed */ }
  | { ok: false; errors: FieldError[] };
/** The checks every write runs before its first read of storage: masks (enforceMask), defaults (insert), conversion. Pure.
 *  insertRow / updateRow then run notInList, the Yes/No filler (insert), checkRules and the record rule in today's order (R7). */
export async function prepareWrite(kind: 'insert' | 'update', design: TableDesign, input: Record<string, CellInput>, info: LocaleInfo, now: () => Date, opts: WriteOptions): Promise<PreparedWrite> {
  let values = input;
  if (opts.enforceMask) {
    const m = applyMasks(design, values);
    if (m.errors.length > 0) return { ok: false, errors: m.errors };
    values = m.values;
  }
  if (kind === 'insert') {
    try {
      values = await applyDefaults(design, values, info, now);
    } catch (e) {
      if (e instanceof DefaultValueError) return { ok: false, errors: [{ field: e.field, code: 'expressionError' }] };
      throw e;
    }
  }
  const { errors, cols, nulled, deferred, raw } = convert(design, values, info, kind === 'insert', opts, new Set(Object.keys(input)));
  return errors.length > 0 ? { ok: false, errors: [...errors, ...deferred] } : { ok: true, values: storedOf(cols), cols, nulled, deferred, raw };
}

/** Absent fields get their default value (converted like an input); every field's rule is then checked. Never a conflict
 *  (R8: inserts are not checked). */
export const insertRow = (db: DatabaseSync, design: TableDesign, values: Record<string, CellInput>, info: LocaleInfo, now: () => Date = () => new Date(), opts: WriteOptions = {}): Promise<Exclude<LocalWriteResult, { conflict: unknown }>> =>
  guarded(db, opts.macroDepth, design, () => insertRowIn(db, design, values, info, now, opts));
/** A macro that ran out of its time (MacroRunaway) refuses the write that began the chain: it has been undone with everything its macros did. Nested writes let it through. */
async function guarded<T>(db: DatabaseSync, nested: number | undefined, design: TableDesign, run: () => Promise<T>): Promise<T | { ok: false; errors: FieldError[] }> {
  if (nested !== undefined && nested > 1) return run();
  const owns = startDeadline(db);   // one clock for the write and everything that runs in it (rules, defaults, lookups, macros)
  try { return await run(); } catch (e) { if (e instanceof MacroRunaway) return { ok: false, errors: [{ field: '', code: 'macroRunaway', table: design.name }] }; throw e; } finally { if (owns) endDeadline(db); }
}
async function insertRowIn(db: DatabaseSync, design: TableDesign, values: Record<string, CellInput>, info: LocaleInfo, now: () => Date, opts: WriteOptions): Promise<Exclude<LocalWriteResult, { conflict: unknown }>> {
  let dm = opts.bulk ? bulkMacros.get(design) : undefined;
  if (!dm) {
    dm = dataMacrosOf(db, design);
    if (opts.bulk) { bulkMacros.set(design, dm); bulkPlain.set(design, !dm.events?.afterInsert && !textKeysInPlay(db, design)); }
  }
  const plain = opts.bulk === true && bulkPlain.get(design) === true && db.isTransaction;
  const p = await prepareWrite('insert', design, values, info, now, dm.events?.beforeChange ? { ...opts, defer: true } : opts);
  if (!p.ok) return p;
  const { nulled } = p;
  let { cols, values: stored } = p;
  const unlisted = opts.enforceMask ? notInList(db, cols.filter((c) => Object.hasOwn(values, c.fd.name)), info) : [];
  if (unlisted.length > 0) return { ok: false, errors: unlisted };
  for (const fd of design.fields) if (fd.props.type === 'yesNo' && !Object.hasOwn(stored, fd.name)) stored[fd.name] = 0; // DEFAULT 0
  const macro = await beforeChange(db, dm, design, cols, { ...Object.fromEntries(design.fields.map((fd) => [fd.name, null])), ...stored }, undefined, info, now, opts.macroDepth ?? 1, opts.macroMax ?? 5, opts.macroRoot, p);
  if ('errors' in macro) return macro;
  cols = macro.cols; stored = { ...stored, ...storedOf(cols) };
  const calc = await calculatedValues(design, stored, info, now);
  cols = [...cols, ...calc]; stored = { ...stored, ...storedOf(calc) };
  const broken = await checkRules(design, stored, design.fields.map((fd) => fd.name), now, info);
  if (broken.length > 0) return { ok: false, errors: broken };
  const record = await checkRecordRule(design, stored, now, info);
  if (record) return { ok: false, errors: [record] };
  const table = quoteIdent(design.name);
  const sql = cols.length === 0 ? `INSERT OR ABORT INTO ${table} DEFAULT VALUES`
    : `INSERT OR ABORT INTO ${table} (${cols.map((c) => quoteIdent(c.fd.name)).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  try {
    const write = () => {
      const keyed = plain ? {} : Object.fromEntries(cols.map((c) => [c.fd.name, c.value]));
      if (!plain) {
        syncTextKeys(db, design); // a text key as Access: case, accents of the engine, trailing spaces, ß/ss (checked as the row's keys are claimed)
        for (const [name, text] of Object.entries(parentTexts(db, design, keyed, null))) { const c = cols.find((x) => x.fd.name === name); if (c) { c.value = text as SqlValue; keyed[name] = text as SqlValue; } } // the parent's exact text
      }
      const r = prep(db, sql).run(...cols.map((c) => c.value));
      if (Number(r.changes) !== 1) throw new Error('insert changed an unexpected number of rows');
      const rowid = Number(r.lastInsertRowid);
      if (!plain) claimNewRowKeys(db, design, rowid, keyed);
      return { ok: true as const, rowid, values: opts.bulk && !dm!.events?.afterInsert ? [] : readBack(db, design, rowid), ...(nulled.length && { nulled }) };
    };
    if (plain) return write();
    if (!dm.events?.afterInsert) return inTransaction(db, write);
    return await inTransactionAsync(db, async () => {   // After Insert (T2): same transaction; a failure of the macro is not the write's
      const w = write();
      const r = await runEvent(db, dm, 'afterInsert', design, { next: Object.fromEntries(design.fields.map((fd, i) => [fd.name, w.values[i] ?? null])), isInsert: true, rowid: w.rowid }, info, now, opts.macroDepth ?? 1, opts.macroMax ?? 5, opts.macroRoot);
      const lim = !r.ok && r.limit ? { macroLimit: r.limit } : {};   // too many nested macros: the record stays, the writing macro fails
      // The macro may have deleted the record it follows (Access: the insert succeeds, the record is gone) or changed it: what is answered is what is there now.
      const left = readRow(db, design, w.rowid);
      return left ? { ...w, values: left, ...lim } : { ...w, gone: true as const, ...lim };
    });
  } catch (e) {
    if (isForeignKeyError(e)) {
      // A generated AutoNumber is part of the key too: the one SQLite was about to give (the failed insert was rolled back).
      const auto = design.fields.find((fd) => fd.props.type === 'autoNumber' && !Object.hasOwn(stored, fd.name));
      const p = missingParent(db, design, auto ? { ...stored, [auto.name]: nextAutoNumber(db, design.name) } : stored);
      if (p) return { ok: false, errors: [p] };
    }
    return duplicateOrThrow(design, e);
  }
}

/** The AutoNumber SQLite gives the next row of `table`: past its largest rowid and, with AUTOINCREMENT, past its sequence. */
export function nextAutoNumber(db: DatabaseSync, table: string): number {
  const max = (db.prepare(`SELECT coalesce(max(rowid), 0) AS n FROM ${quoteIdent(table)}`).get() as { n: number }).n;
  const sequence = db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'`).get()
    ? (db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table) as { seq: number } | undefined)?.seq ?? 0 : 0;
  return Math.max(Number(max), Number(sequence)) + 1;
}

/** The first of the `changed` fields of `table` that a real key references: where a parent-side refusal goes. */
function referencedField(db: DatabaseSync, table: string, changed: string[]): string {
  const keys = foreignKeys(db).filter((k) => sqliteSameName(k.parent, table));
  return changed.find((n) => keys.some((k) => refColumns(db, k, table).some((c) => sqliteSameName(c, n)))) ?? changed[0]!;
}

/** The row's number after writing `cols`: the new key when the key column is the rowid (rowidAlias), else unchanged. */
function movedTo(db: DatabaseSync, design: TableDesign, rowid: number, cols: { fd: FieldDef; value: SqlValue }[]): number {
  const alias = rowidAlias(db, design);
  const c = alias === undefined ? undefined : cols.find((x) => sqliteSameName(x.fd.name, alias));
  return c ? Number(c.value) : rowid;
}

const fkCache = new WeakMap<DatabaseSync, { version: number; keys: ReturnType<typeof foreignKeys> }>();
const deleteKeyCache = new WeakMap<DatabaseSync, { version: number; keys: ReturnType<typeof foreignKeys> }>();
/** The ON DELETE CASCADE keys of the base, kept until the schema changes (a delete asks for them each time). */
function cascadingDeleteKeys(db: DatabaseSync): ReturnType<typeof foreignKeys> {
  const version = Number((db.prepare('PRAGMA schema_version').get() as { schema_version: number | bigint }).schema_version);
  let c = deleteKeyCache.get(db);
  if (c?.version !== version) deleteKeyCache.set(db, (c = { version, keys: foreignKeys(db).filter((k) => k.onDelete === 'CASCADE') }));
  return c.keys;
}
/** foreignKeys, kept until the schema changes (an update asks for it each time). */
function cascadingKeys(db: DatabaseSync) {
  const version = Number((db.prepare('PRAGMA schema_version').get() as { schema_version: number | bigint }).schema_version);
  let c = fkCache.get(db);
  if (c?.version !== version) fkCache.set(db, (c = { version, keys: foreignKeys(db).filter((k) => k.onUpdate === 'CASCADE' && k.from.length === 1) }));
  return c.keys;
}
/** The children a cascade renumbers: those whose own key (their rowid) is the foreign key of a parent column that `cols` change, and
 *  so on down; their old and new numbers ARE the parent's old and new values. Read before the write (the row's old values). */
function cascadeRenumbers(db: DatabaseSync, design: TableDesign, rowid: number, cols: { fd: FieldDef; value: SqlValue }[]): Renumbered[] {
  const keys = cascadingKeys(db);
  if (!keys.some((k) => sqliteSameName(k.parent, design.name))) return [];
  const old = readRow(db, design, rowid);
  if (!old) return [];
  const out: Renumbered[] = [];
  const walk = (parent: string, col: string, o: number, to: number, depth: number): void => {
    for (const k of keys) {
      if (!sqliteSameName(k.parent, parent) || depth > 8) continue;
      const refs = refColumns(db, k, parent);
      if (refs.length !== 1 || !sqliteSameName(refs[0]!, col)) continue;
      const child = tableDesign(db, k.child);
      const alias = rowidAlias(db, child);
      if (alias === undefined || !sqliteSameName(alias, k.from[0]!)) continue;
      out.push({ table: child.name, old: o, to });
      walk(child.name, alias, o, to, depth + 1);
    }
  };
  for (const c of cols) {
    const o = old[design.fields.indexOf(c.fd)], to = c.value;
    if (typeof o === 'number' && typeof to === 'number' && o !== to) walk(design.name, c.fd.name, o, to, 0);
  }
  return out;
}

/** The rows of children tables that a change of `cols` of this row moves along (ON UPDATE CASCADE) and whose table has an After Update macro:
 *  read before the write (their rowid and old values). One level: a grandchild's macro does not run (ponytail). */
function cascadedUpdates(db: DatabaseSync, design: TableDesign, rowid: number, cols: { fd: FieldDef; value: SqlValue }[]): { design: TableDesign; dm: DataMacros; rowid: number; old: Row }[] {
  // only a key whose parent column is among the changed ones, and only when a base has a data macro at all, costs a read
  const keys = cascadingKeys(db).filter((k) => sqliteSameName(k.parent, design.name) && cols.some((c) => sqliteSameName(c.fd.name, (k.to ?? refColumns(db, k, design.name))[0]!)));
  if (keys.length === 0) return [];
  const cur = readRow(db, design, rowid);
  if (!cur) return [];
  const live = listTables(db).map((x) => x.name);
  const out: { design: TableDesign; dm: DataMacros; rowid: number; old: Row }[] = [];
  for (const k of keys) {
    const child = pickName(live, k.child);
    if (child === undefined) continue;
    const cd = tableDesign(db, child), dm = dataMacrosOf(db, cd);
    if (!dm.events?.afterUpdate) continue;
    const ref = (k.to ?? refColumns(db, k, design.name))[0]!;
    const c = cols.find((x) => sqliteSameName(x.fd.name, ref));
    const was = cur[design.fields.findIndex((x) => sqliteSameName(x.name, ref))];
    if (!c || was === null || was === undefined || was === c.value) continue;
    for (const hit of db.prepare(`SELECT rowid AS bc_rowid FROM ${quoteIdent(cd.name)} WHERE ${quoteIdent(k.from[0]!)} = ?`).all(was) as { bc_rowid: number }[]) {
      const row = readRow(db, cd, Number(hit.bc_rowid));
      if (row) out.push({ design: cd, dm, rowid: Number(hit.bc_rowid), old: Object.fromEntries(cd.fields.map((fd, i) => [fd.name, row[i] ?? null])) });
    }
  }
  return out;
}

/** Only the changed fields' rules are checked (a row that broke a later rule stays editable). With `opts.expected` (R8): the
 *  row changed since editing began → `{ conflict: 'changed', current }` (as `values` would be), gone → `'deleted'`. */
export const updateRow = (db: DatabaseSync, design: TableDesign, rowid: number, changes: Record<string, CellInput>, info: LocaleInfo, now: () => Date = () => new Date(), opts: WriteOptions = {}): Promise<LocalWriteResult> =>
  guarded(db, opts.macroDepth, design, () => updateRowIn(db, design, rowid, changes, info, now, opts));
async function updateRowIn(db: DatabaseSync, design: TableDesign, rowid: number, changes: Record<string, CellInput>, info: LocaleInfo, now: () => Date, opts: WriteOptions): Promise<LocalWriteResult> {
  const dm = dataMacrosOf(db, design);
  const p = await prepareWrite('update', design, changes, info, now, dm.events?.beforeChange ? { ...opts, defer: true } : opts);
  if (!p.ok) return p;
  const { nulled } = p;
  let { cols } = p;
  const unlisted = opts.enforceMask ? notInList(db, cols, info) : [];
  if (unlisted.length > 0) return { ok: false, errors: unlisted };
  let old: Row | undefined;   // the row before (T2: [Old] of Before Change, After Update); undefined when no macro needs it or the row is gone
  if (dm.events?.beforeChange || dm.events?.afterUpdate) {
    const cur = readRow(db, design, rowid);
    if (cur) old = Object.fromEntries(design.fields.map((fd, i) => [fd.name, cur[i] ?? null]));
  }
  if (old && dm.events?.beforeChange) {
    if (opts.expected) { const c = expectedConflict(db, design, rowid, opts.expected); if (c) return c; }   // a conflict first: [Old] would be another workstation's
    const macro = await beforeChange(db, dm, design, cols, { ...old, ...storedOf(cols) }, old, info, now, opts.macroDepth ?? 1, opts.macroMax ?? 6, opts.macroRoot, p);
    if ('errors' in macro) return macro;
    cols = macro.cols;
  } else if (p.deferred.length > 0) return { ok: false, errors: p.deferred };   // no macro ran: the refusals stand
  if (cols.length > 0 && calculatedFields(design).length > 0) { // the row as it will be stored, its calculated fields again
    const cur = readRow(db, design, rowid);
    if (cur) cols = [...cols, ...await calculatedValues(design, { ...Object.fromEntries(design.fields.map((fd, i) => [fd.name, cur[i] ?? null])), ...storedOf(cols) }, info, now)];
  }
  const broken = await checkRules(design, storedOf(cols), [...Object.keys(changes), ...cols.map((c) => c.fd.name)], now, info);
  if (broken.length > 0) return { ok: false, errors: broken };
  if (design.validationRule && opts.expected) { // a conflict first: the rule would read another workstation's values
    const c = expectedConflict(db, design, rowid, opts.expected);
    if (c) return c;
  }
  const current = design.validationRule ? readRow(db, design, rowid) : undefined;
  if (current) { // the whole record: stored values with the changes (a row gone is reported in the transaction)
    const row = { ...Object.fromEntries(design.fields.map((fd, i) => [fd.name, current[i] ?? null])), ...storedOf(cols) };
    const record = await checkRecordRule(design, row, now, info);
    if (record) return { ok: false, errors: [record] };
  }
  try {
    const write = (): LocalWriteResult => {
      const c = opts.expected && expectedConflict(db, design, rowid, opts.expected);
      if (c) return c;
      const renumbered = cols.length > 0 ? cascadeRenumbers(db, design, rowid, cols) : [];
      const keyed = Object.fromEntries(cols.map((c) => [c.fd.name, c.value]));
      const clash = textKeyClash(db, design, keyed, rowid);
      if (clash !== undefined) throw new TextKeyClash(clash);
      for (const [name, text] of Object.entries(parentTexts(db, design, keyed, rowid))) { const c = cols.find((x) => x.fd.name === name); if (c) { c.value = text as SqlValue; keyed[name] = text as SqlValue; } }
      if (cols.length > 0) {
        const n = db.prepare(`UPDATE OR ABORT ${quoteIdent(design.name)} SET ${cols.map((c) => `${quoteIdent(c.fd.name)} = ?`).join(', ')} WHERE rowid = ?`)
          .run(...cols.map((c) => c.value), rowid).changes;
        if (Number(n) === 0) return { ok: false as const, conflict: 'deleted' as const };   // the row is gone (a macro deleted it, another user): the same answer with or without `expected`, on a local table and a linked one
        if (Number(n) !== 1) throw new Error('update changed an unexpected number of rows');
      }
      const now = movedTo(db, design, rowid, cols);   // a key that is the rowid: the row now has the new key's number
      if (cols.length > 0 && hasTextKeys(db)) for (const [child, ids] of cascadeReach(db, design.name, [now], 'onUpdate', cols.map((c) => c.fd.name))) refreshRowKeys(db, tableDesign(db, child), ids); // Cascade Update rewrote the children
      recordTextKeys(db, design, now, keyed);
      return { ok: true as const, rowid: now, values: readBack(db, design, now), ...(nulled.length && { nulled }), ...(renumbered.length && { renumbered }) };
    };
    const kids = cols.length > 0 ? cascadedUpdates(db, design, rowid, cols) : [];   // children whose key follows (ON UPDATE CASCADE) and that have an After Update macro
    if ((!dm.events?.afterUpdate || !old) && kids.length === 0) return inTransaction(db, write);
    return await inTransactionAsync(db, async () => {   // After Update (T2): same transaction; a failure of the macro is not the write's
      const w = write();
      if (!w.ok) return w;
      let limit: 'origin' | 'chain' | false = false;
      for (const k of kids) {   // the children's events first, then the parent's (measured)
        const after = readRow(db, k.design, k.rowid);
        if (!after) continue;
        const r = await runEvent(db, k.dm, 'afterUpdate', k.design, { old: k.old, next: Object.fromEntries(k.design.fields.map((fd, i) => [fd.name, after[i] ?? null])) }, info, now, (opts.macroDepth ?? 1) + 1, opts.macroMax ?? 6, opts.macroRoot);   // a cascade is one level deeper than the write that follows it (measured p8: e3)
        if (!r.ok && r.limit) limit = r.limit;
      }
      if (!old || !dm.events?.afterUpdate) return limit ? { ...w, macroLimit: limit } : w;
      const r = await runEvent(db, dm, 'afterUpdate', design, { old, next: Object.fromEntries(design.fields.map((fd, i) => [fd.name, w.values[i] ?? null])), rowid }, info, now, opts.macroDepth ?? 1, opts.macroMax ?? 6, opts.macroRoot);
      const lim = !r.ok && r.limit ? r.limit : limit;
      return lim ? { ...w, macroLimit: lim } : w;
    });
  } catch (e) {
    const changed = cols.map((c) => c.fd.name);
    if (isForeignKeyError(e)) {
      // As a child: the new values must have a parent. As a parent: the changed key must not leave children behind.
      const current = readBack(db, design, rowid);
      const row = { ...Object.fromEntries(design.fields.map((fd, i) => [fd.name, current[i] ?? null])), ...storedOf(cols) };
      const p = missingParent(db, design, row, changed);
      if (p) return { ok: false, errors: [p] };
      const b = blockingKey(db, design.name, [rowid], changed);
      return { ok: false, errors: [b ? { field: b.field!, code: 'related', table: b.child } : { field: referencedField(db, design.name, changed), code: 'related' }] };
    }
    const nulled = nulledChild(db, e, 'onUpdate');
    if (nulled) return { ok: false, errors: [{ field: referencedField(db, design.name, changed), code: 'related', table: nulled }] };
    return duplicateOrThrow(design, e);
  }
}

/**
 * The child table whose NOT NULL column a SET NULL or SET DEFAULT (`action` of a real key, maybe reached through a cascade)
 * broke: SQLite names the column exactly.
 */
function nulledChild(db: DatabaseSync, e: unknown, action: 'onDelete' | 'onUpdate'): string | undefined {
  const m = e instanceof Error ? /^NOT NULL constraint failed: ([\s\S]+)$/.exec(e.message) : null;
  return m ? foreignKeys(db).find((k) => ['SET NULL', 'SET DEFAULT'].includes(k[action])
    && k.from.some((c) => sqliteSameName(m[1]!, `${k.child}.${c}`)))?.child : undefined;
}

/**
 * All or nothing: a row with related records (relation with integrity, without cascade) refuses the whole delete, as does
 * a SET NULL that a NOT NULL column of the child refuses. `table` is left out when the refusing table cannot be found.
 */
export function deleteRows(db: DatabaseSync, table: string, rowids: number[]): DeleteResult {
  try {
    const count = inTransaction(db, () => {
      let n = 0;
      const reached = hasTextKeys(db) ? cascadeReach(db, table, rowids, 'onDelete', null) : new Map<string, number[]>(); // its children go with it: their keys too
      dropRowKeys(db, table, rowids);
      for (const [child, ids] of reached) dropRowKeys(db, child, ids);
      for (let i = 0; i < rowids.length; i += CHUNK) {
        const ids = rowids.slice(i, i + CHUNK);
        n += Number(db.prepare(`DELETE FROM ${quoteIdent(table)} WHERE rowid IN (${ids.map(() => '?').join(', ')})`).run(...ids).changes);
      }
      purgeOrphanSets(db); // the files of the rows, and of the rows a CASCADE removed
      return n;
    });
    return { ok: true, count };
  } catch (e) {
    if (isForeignKeyError(e)) {
      const child = blockingKey(db, table, rowids, null)?.child;
      return child === undefined ? { ok: false, reason: 'related' } : { ok: false, reason: 'related', table: child };
    }
    const child = nulledChild(db, e, 'onDelete');
    if (!child) throw e;
    return { ok: false, reason: 'related', table: child };
  }
}

/** The rows a delete of `rows` of `design` removes through ON DELETE CASCADE keys, in the order Access runs their events: the deepest first.
 *  Only the tables that have a Before / After Delete macro are listed; every table is walked (a grandchild may have one). */
function cascadedRows(db: DatabaseSync, design: TableDesign, rows: Row[], depth = 0, seen = new Set<string>()): { design: TableDesign; dm: DataMacros; rows: Row[]; ids: number[] }[] {
  if (depth > 8 || rows.length === 0) return [];
  const out: { design: TableDesign; dm: DataMacros; rows: Row[]; ids: number[] }[] = [];
  const live = listTables(db).map((x) => x.name);
  for (const k of cascadingDeleteKeys(db)) {
    if (!sqliteSameName(k.parent, design.name)) continue;
    const child = pickName(live, k.child);
    if (child === undefined) continue;
    const cd = tableDesign(db, child), refs = refColumns(db, k, design.name);
    const found = new Map<number, Row>();
    for (const r of rows) {
      const where = k.from.map((c) => `${quoteIdent(c)} = ?`).join(' AND ');
      const values = refs.map((c) => r[design.fields.find((f) => sqliteSameName(f.name, c))?.name ?? c] ?? null);
      if (values.some((v) => v === null)) continue;
      for (const hit of db.prepare(`SELECT rowid AS bc_rowid FROM ${quoteIdent(cd.name)} WHERE ${where}`).all(...values) as { bc_rowid: number }[]) {
        const at = `${cd.name}\0${hit.bc_rowid}`;
        if (seen.has(at)) continue;   // a table related to itself: the record that is its own parent, or a cycle, is reached once
        seen.add(at);
        const row = readRow(db, cd, Number(hit.bc_rowid));
        if (row) found.set(Number(hit.bc_rowid), Object.fromEntries(cd.fields.map((fd, i) => [fd.name, row[i] ?? null])));
      }
    }
    const kids = [...found.values()];
    out.push(...cascadedRows(db, cd, kids, depth + 1, seen));
    const dm = dataMacrosOf(db, cd);
    if (kids.length > 0 && (dm.events?.beforeDelete || dm.events?.afterDelete)) out.push({ design: cd, dm, rows: kids, ids: [...found.keys()] });
  }
  return out;
}

/** The rows being deleted whose children are being deleted: a macro of a child sees them, and cannot delete them (Access: -1601, measured q1b). */
const parentsInDelete = new Set<string>();

/**
 * deleteRows with the table's data macros (T2): Before Delete runs on each row first (RaiseError refuses the whole delete,
 * nothing is deleted), After Delete on each after the delete, all in one transaction. The rows an ON DELETE CASCADE key removes
 * run their own table's macros too (measured: the children's After Delete before the parent's). Without any macro it is deleteRows.
 */
export async function deleteRowsWithMacros(db: DatabaseSync, design: TableDesign, rowids: number[], info: LocaleInfo, now: () => Date = () => new Date(), depth = 1, max = 4, root?: string): Promise<DeleteResult> {
  if (depth > 1) return deleteRowsIn(db, design, rowids, info, now, depth, max, root);
  const owns = startDeadline(db);
  try { return await deleteRowsIn(db, design, rowids, info, now, depth, max, root); } catch (e) { if (e instanceof MacroRunaway) return { ok: false, reason: 'macroRunaway', table: design.name }; throw e; } finally { if (owns) endDeadline(db); }
}
async function deleteRowsIn(db: DatabaseSync, design: TableDesign, rowids: number[], info: LocaleInfo, now: () => Date, depth: number, max: number, root?: string): Promise<DeleteResult> {
  const dm = dataMacrosOf(db, design);
  const own = !!(dm.events?.beforeDelete || dm.events?.afterDelete);
  if (!own && !hasCascadingMacros(db, design)) return deleteRows(db, design.name, rowids);
  // row by row, as Access: a row is deleted and its After Delete has run before the next row's Before Delete (measured w1, w2: a macro of the first row sees the second still there
  // and may edit it); a refusal anywhere undoes the whole statement (Access keeps the rows before it deleted: written in docs/data-macros.md)
  const undo = Symbol('undo');
  try {
    return await inTransactionAsync(db, async (): Promise<DeleteResult> => {
      let limit: 'origin' | 'chain' | undefined, count = 0;
      for (const id of rowids) {
        if (parentsInDelete.has(`${design.name}#${id}`)) return { ok: false, reason: 'dataMacro', message: 'The search key was not found in any record.', number: -1601 };   // a child's macro deleting the parent being deleted
        const r0 = readRow(db, design, id);
        if (!r0) continue;   // gone: an earlier row's macro deleted it   // gone: an earlier row's macro deleted it
        const old: Row = Object.fromEntries(design.fields.map((fd, i) => [fd.name, r0[i] ?? null]));
        const kids = cascadedRows(db, design, [old], 0, new Set([design.name + String.fromCharCode(0) + id]));
        const refuse: (res: DeleteResult) => never = (res) => { throw Object.assign(new Error('delete refused'), { [undo]: res }); };
        const b = await runEvent(db, dm, 'beforeDelete', design, { old }, info, now, depth, max, root);
        if (!b.ok) refuse({ ok: false, reason: 'dataMacro', message: b.message, ...(b.number && { number: b.number }) });
        for (const k of [...kids].reverse()) for (const o of k.rows) {   // outermost first, as the delete reaches them
          const r = await runEvent(db, k.dm, 'beforeDelete', k.design, { old: o }, info, now, depth, max, root);
          if (!r.ok) refuse({ ok: false, reason: 'dataMacro', message: r.message, ...(r.number && { number: r.number }) });
        }
        // the children go one by one, each row's After Delete before the next row is deleted, with the parent still there (measured q1b, r2216_13); then the parent
        const pk = `${design.name}#${id}`;
        parentsInDelete.add(pk);
        try {
          for (const k of kids) for (let j = 0; j < k.rows.length; j++) {
            const dr = deleteRows(db, k.design.name, [k.ids[j]!]);
            if (!dr.ok) refuse(dr);
            const r = await runEvent(db, k.dm, 'afterDelete', k.design, { old: k.rows[j]! }, info, now, depth + 1, max, root);   // one level deeper than the rows deleted, at any depth of cascade (measured p8: d3, e1)
            if (!r.ok && r.limit) limit = r.limit;
          }
        } finally { parentsInDelete.delete(pk); }
        const res = deleteRows(db, design.name, [id]);
        if (!res.ok) refuse(res);
        count += res.count;
        const a = await runEvent(db, dm, 'afterDelete', design, { old }, info, now, depth, max, root);
        if (!a.ok && a.limit) limit = a.limit;
      }
      return { ok: true, count, ...(limit && { macroLimit: limit }) };
    });
  } catch (e) {
    const r = (e as { [k: symbol]: unknown })?.[undo] as DeleteResult | undefined;
    if (r) return r;
    throw e;
  }
}
/** Whether a table that a delete of `design`'s rows cascades to has a delete macro (the usual answer is no: one pass over the keys, only when a macro exists in the base). */
function hasCascadingMacros(db: DatabaseSync, design: TableDesign, depth = 0): boolean {
  if (depth > 8) return false;
  const keys = cascadingDeleteKeys(db).filter((k) => sqliteSameName(k.parent, design.name));
  if (keys.length === 0) return false;   // the usual answer: no key cascades from this table
  const live = listTables(db).map((x) => x.name);
  return keys.some((k) => {
    const child = pickName(live, k.child);
    if (child === undefined) return false;
    const cd = tableDesign(db, child), dm = dataMacrosOf(db, cd);
    return !!(dm.events?.beforeDelete || dm.events?.afterDelete) || hasCascadingMacros(db, cd, depth + 1);
  });
}

/** A table copy: every row of `from` into `to`, a new empty table with the same design (createTable). The rows already meet
 *  the same rules, so they are copied as they are, in rowid order (primary-key order for a WITHOUT ROWID table), AutoNumber
 *  values included; the CHECK constraints of `to` still apply. */
export function copyRows(db: DatabaseSync, from: TableDesign, to: string): number {
  const cols = from.fields.map((x) => quoteIdent(x.name)).join(', ');
  const noRowid = db.prepare(`SELECT 1 FROM pragma_table_list WHERE schema = 'main' AND name = ? AND wr = 1`).get(from.name);
  const order = noRowid ? '' : ' ORDER BY rowid';
  const n = Number(db.prepare(`INSERT INTO ${quoteIdent(to)} (${cols}) SELECT ${cols} FROM ${quoteIdent(from.name)}${order}`).run().changes);
  copySets(db, from, to);
  return n;
}
