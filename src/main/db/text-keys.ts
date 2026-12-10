// Unique text keys as Access (M4): « abc » and « ABC » (and « é » and « É », « ß » and « ss », « abc » and « abc␣ ») are one key.
// SQLite's own indexes keep comparing bytes, so the rule is BaseCraft's, kept in the file as plain data any tool can read: the table
// `bc_keys` holds, for each key field of a table under the rule, the engine's key of each value (text-equality.ts) with its rowid, unique
// per (table, field, key). The write layer checks and updates it inside the write's own transaction (SQLite has one writer at a
// time: two writers at the same moment are serialized, the second one sees the first one's key). Another tool's write is not
// seen: a key it left missing protects nothing, a key left stale is checked against the row itself and dropped. Nothing is
// applied when a file opens; a table comes under the rule when its design is saved or at Compact and Repair, and only if no
// two of its values collide (applyTextKeys tells which).
import fs from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { inTransaction, setAfterOpen, setAfterRollback, setBeforeCommit } from './tx';
import { isTextType } from '../../shared/convert-value';
import { quoteIdent, sameName, type FieldDef, type TableDesign } from '../../shared/field-types';
import { engineKey } from '../../shared/text-equality';
import type { SortOrderId } from '../../shared/sort-orders';
import { readSortOrder } from './sort-order';
import { listRelations, tableDesign } from './schema';

/**
 * What the key code remembers of a connection: its prepared statements, the rule of each table, the tables to build again, and the
 * commit counter it expects. Forgotten when another connection or process commits (PRAGMA data_version moves), when this
 * connection changes a rule, and at a rollback.
 */
interface Ctx { foreign: boolean; dv: number | null; rules: Map<string, string[]>; dirty: Map<string, boolean>; stmts: Map<string, StatementSync>; checked: boolean; next: number | null; order: SortOrderId | null }
const ctxs = new WeakMap<DatabaseSync, Ctx>();
function ctx(db: DatabaseSync): Ctx {
  let c = ctxs.get(db);
  if (!c) { c = { foreign: false, dv: null, rules: new Map(), dirty: new Map(), stmts: new Map(), checked: false, next: null, order: null }; ctxs.set(db, c); }
  const dv = Number((prep(c, db, 'PRAGMA data_version').get() as { data_version: number }).data_version);
  if (c.dv !== dv) { if (c.dv !== null) c.foreign = true; c.dv = dv; c.rules.clear(); c.dirty.clear(); c.checked = false; c.next = null; c.order = null; } // another connection committed: not BaseCraft's alone
  return c;
}
function prep(c: Ctx, db: DatabaseSync, sql: string): StatementSync {
  let st = c.stmts.get(sql);
  if (!st) { st = db.prepare(sql); c.stmts.set(sql, st); }
  return st;
}
const forget = (db: DatabaseSync): void => { const c = ctxs.get(db); if (c) { c.rules.clear(); c.dirty.clear(); c.next = null; c.order = null; c.checked = false; } }; // checked too: a rolled back write took the dirty marks with it
const forgetRules = (db: DatabaseSync): void => { const c = ctxs.get(db); if (c) { c.rules.clear(); c.dirty.clear(); c.order = null; } };
setAfterRollback(forget);
/** A statement of this connection, prepared once. */
const q = (db: DatabaseSync, sql: string): StatementSync => prep(ctx(db), db, sql);

const orderOf = (db: DatabaseSync): SortOrderId => { const c = ctx(db); if (!c.order) { const o = readSortOrder(db).applied; c.order = o === 'legacy' ? 'general' : o; } return c.order; };

const TABLE = 'bc_keys';
const ensure = (db: DatabaseSync): void => {
  db.exec(`CREATE TABLE IF NOT EXISTS bc_keys_state (id INTEGER PRIMARY KEY CHECK (id = 1), counter INTEGER NOT NULL)`);
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (tbl TEXT NOT NULL, fld TEXT NOT NULL, k TEXT NOT NULL, rid INTEGER NOT NULL, PRIMARY KEY (tbl, fld, k)) WITHOUT ROWID`);
  db.exec(`CREATE INDEX IF NOT EXISTS bc_keys_rid ON ${TABLE} (tbl, rid)`);
};
const hasTable = (db: DatabaseSync): boolean => !!q(db, `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(TABLE);

/** A key of the table: its id (the field's name alone, else `ix:` + the index's name or `pk`) and its fields. */
export interface KeySpec { id: string; fields: string[] }
/**
 * The keys of `design` that hold a text: a field alone (primary key of one field, index without duplicates) or several fields together
 * (a primary key or a unique index of more fields, one at least a text). A Null part makes no key: Null never duplicates, as in Access
 * (measured: the same as SQLite), so « Ignore Nulls » changes nothing.
 */
export function keySpecs(design: TableDesign): KeySpec[] {
  const out: KeySpec[] = [];
  const text = (n: string) => design.fields.some((f) => sameName(f.name, n) && isTextType(f.props));
  const pk = design.fields.filter((f) => f.props.primaryKey).map((f) => f.name);
  if (pk.length === 1 && text(pk[0]!)) out.push({ id: pk[0]!, fields: pk });
  else if (pk.length > 1 && pk.some(text)) out.push({ id: 'pk', fields: pk });
  for (const f of design.fields) if (f.props.indexed === 'yesNoDuplicates' && !f.props.primaryKey && text(f.name)) out.push({ id: f.name, fields: [f.name] });
  for (const ix of design.indexes ?? []) if (ix.unique && ix.fields.length > 0 && ix.fields.some((x) => text(x.name))) out.push({ id: ix.fields.length === 1 ? ix.fields[0]!.name : `ix:${ix.name}`, fields: ix.fields.map((x) => x.name) });
  return out.filter((k, i) => out.findIndex((o) => o.id === k.id) === i);
}

/** The key of a row for `spec`: its parts joined, text by the engine's rule; null when a part is Null (no key). */
export const keyOfValues = (spec: KeySpec, get: (field: string) => unknown, order: SortOrderId): string | null => keyOf(spec, get, order);
export const engineOrder = (db: DatabaseSync): SortOrderId => orderOf(db);
function keyOf(spec: KeySpec, get: (field: string) => unknown, order: SortOrderId): string | null {
  const parts: string[] = [];
  for (const f of spec.fields) {
    const v = get(f);
    if (v === null || v === undefined) return null;
    parts.push(typeof v === 'string' ? engineKey(v, order) : String(v));
  }
  return parts.join('\u0001');
}
const readRow = (db: DatabaseSync, table: string, rowid: number, fields: string[]): Record<string, unknown> =>
  (q(db, `SELECT ${fields.map(quoteIdent).join(', ')} FROM ${quoteIdent(table)} WHERE rowid = ?`).get(rowid) ?? {}) as Record<string, unknown>;
/** A getter of the values the row will hold: those written, else those it holds (an update of some fields). */
const valuesOf = (db: DatabaseSync, design: TableDesign, spec: KeySpec, values: Record<string, unknown>, rowid: number | null) => {
  const own = (f: string) => Object.entries(values).find(([k]) => sameName(k, f));
  const missing = spec.fields.filter((f) => !own(f));
  const held = rowid !== null && missing.length ? readRow(db, design.name, rowid, missing) : {};
  return (f: string): unknown => { const w = own(f); return w ? w[1] : held[f] ?? null; };
};

/** The fields of a table under the rule (bc_tables.props.textKeys); [] for a table that is not. */
export function ruleFields(db: DatabaseSync, table: string): string[] {
  const c = ctx(db);
  const hit = c.rules.get(table);
  if (hit) return hit;
  const row = q(db, 'SELECT props FROM bc_tables WHERE name = ? LIMIT 1').get(table) as { props: string } | undefined;
  let out: string[] = [];
  if (row) { try { const v = (JSON.parse(row.props) as { textKeys?: unknown }).textKeys; out = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { out = []; } }
  c.rules.set(table, out);
  return out;
}
const setRule = (db: DatabaseSync, table: string, fields: string[]): void => {
  const row = db.prepare('SELECT props FROM bc_tables WHERE name = ?').get(table) as { props: string } | undefined;
  if (!row) return;
  const props = JSON.parse(row.props) as Record<string, unknown>;
  if (fields.length) props.textKeys = fields; else delete props.textKeys;
  db.prepare('UPDATE bc_tables SET props = ? WHERE name = ?').run(JSON.stringify(props), table);
  forgetRules(db);
};

export interface Collision { id: string; field: string; values: string[] }
/**
 * Puts the table under the rule (or takes it off when it has no text key), when no two values of a key field collide; else leaves
 * it as it is and lists the first collisions. Every row's key is written in one pass. Runs inside the caller's transaction.
 */
export function applyTextKeys(db: DatabaseSync, design: TableDesign): { ok: true; fields: string[] } | { ok: false; collisions: Collision[] } {
  const order = orderOf(db);
  const specs = keySpecs(design);
  const collisions: Collision[] = [];
  const keys = new Map<string, [string, number][]>();
  for (const spec of specs) {
    const seen = new Map<string, string>();
    const rows: [string, number][] = [];
    const bad = new Set<string>();
    const cols = spec.fields.map(quoteIdent).join(', ');
    for (const r of db.prepare(`SELECT rowid AS r, ${cols} FROM ${quoteIdent(design.name)}`).iterate() as Iterable<Record<string, unknown>>) {
      const k = keyOf(spec, (f) => r[f], order);
      if (k === null) continue;
      const shown = spec.fields.map((f) => String(r[f])).join(' / ');
      const first = seen.get(k);
      if (first !== undefined) { bad.add(first); bad.add(shown); } else seen.set(k, shown);
      rows.push([k, Number(r.r)]);
    }
    if (bad.size) collisions.push({ id: spec.id, field: spec.fields.join(' + '), values: [...bad].slice(0, 20) });
    keys.set(spec.id, rows);
  }
  if (collisions.length) return { ok: false, collisions };
  if (!specs.length) { if (hasTable(db)) db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ?`).run(design.name); setRule(db, design.name, []); return { ok: true, fields: [] }; }
  ensure(db);
  db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ?`).run(design.name);
  const put = db.prepare(`INSERT INTO ${TABLE} (tbl, fld, k, rid) VALUES (?, ?, ?, ?)`);
  for (const [fld, rows] of keys) for (const [k, rid] of rows) put.run(design.name, fld, k, rid);
  setRule(db, design.name, specs.map((k) => k.id));
  return { ok: true, fields: specs.map((k) => k.id) };
}

/**
 * Before a write of `values` (stored values by field name) to row `rowid` (null: a new row): the first key field whose value is
 * the same key as another row's, or undefined. An entry whose row no longer holds that value is stale and is dropped.
 */
export function textKeyClash(db: DatabaseSync, design: TableDesign, values: Record<string, unknown>, rowid: number | null): string | undefined {
  syncTextKeys(db, design);
  const ruled = ruleFields(db, design.name);
  if (!ruled.length || !hasTable(db)) return undefined;
  const order = orderOf(db);
  for (const spec of keySpecs(design).filter((k) => ruled.includes(k.id))) {
    if (!spec.fields.some((f) => Object.keys(values).some((k) => sameName(k, f))) && rowid !== null) continue; // none of its fields is written
    const k = keyOf(spec, valuesOf(db, design, spec, values, rowid), order);
    if (k === null) continue;
    const hit = q(db, `SELECT rid FROM ${TABLE} WHERE tbl = ? AND fld = ? AND k = ?`).get(design.name, spec.id, k) as { rid: number } | undefined;
    if (!hit || hit.rid === rowid) continue;
    const row = readRow(db, design.name, hit.rid, spec.fields);
    if (Object.keys(row).length && keyOf(spec, (f) => row[f], order) === k) return spec.fields[0];
    db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ? AND fld = ? AND k = ?`).run(design.name, spec.id, k); // stale: its row is gone or changed
  }
  return undefined;
}

/** After a write of row `rowid`: its keys now (what it held before is dropped by its rowid). */
export function recordTextKeys(db: DatabaseSync, design: TableDesign, rowid: number, values: Record<string, unknown>, isNew = false): void {
  const ruled = ruleFields(db, design.name);
  if (!ruled.length || !hasTable(db)) return;
  const order = orderOf(db);
  for (const spec of keySpecs(design).filter((k) => ruled.includes(k.id))) {
    if (!spec.fields.some((f) => Object.keys(values).some((k) => sameName(k, f)))) continue; // not written: its key stays
    if (!isNew) q(db, `DELETE FROM ${TABLE} WHERE tbl = ? AND fld = ? AND rid = ?`).run(design.name, spec.id, rowid); // a new row has no key to drop
    const k = keyOf(spec, valuesOf(db, design, spec, values, rowid), order);
    if (k !== null) q(db, `INSERT OR REPLACE INTO ${TABLE} (tbl, fld, k, rid) VALUES (?, ?, ?, ?)`).run(design.name, spec.id, k, rowid);
  }
}

/**
 * A row just inserted: its keys, in one statement each (the unique key of bc_keys is the check). A key already held by another row
 * that still holds that value is a duplicate (TextKeyClash: the write rolls back); a stale holder is replaced.
 */
export function claimNewRowKeys(db: DatabaseSync, design: TableDesign, rowid: number, values: Record<string, unknown>): void {
  const ruled = ruleFields(db, design.name);
  if (!ruled.length || !hasTable(db)) return;
  const order = orderOf(db);
  for (const spec of keySpecs(design).filter((k) => ruled.includes(k.id))) {
    const k = keyOf(spec, valuesOf(db, design, spec, values, rowid), order);
    if (k === null) continue;
    try {
      q(db, `INSERT INTO ${TABLE} (tbl, fld, k, rid) VALUES (?, ?, ?, ?)`).run(design.name, spec.id, k, rowid);
    } catch (e) {
      if (((e as { errcode?: number }).errcode ?? 0) % 256 !== 19) throw e;
      const hit = q(db, `SELECT rid FROM ${TABLE} WHERE tbl = ? AND fld = ? AND k = ?`).get(design.name, spec.id, k) as { rid: number } | undefined;
      const row = hit ? readRow(db, design.name, hit.rid, spec.fields) : {};
      if (hit && hit.rid !== rowid && Object.keys(row).length && keyOf(spec, (f) => row[f], order) === k) throw new TextKeyClash(spec.fields[0]!);
      q(db, `INSERT OR REPLACE INTO ${TABLE} (tbl, fld, k, rid) VALUES (?, ?, ?, ?)`).run(design.name, spec.id, k, rowid); // stale
    }
  }
}

/** A table renamed or dropped: its keys follow or go (a dropped table's entries would only be stale, but they are data). */
/** The table leaves the rule (its values collide as Access reads them): no keys, no rule; the data is untouched. */
export function dropTextKeyRule(db: DatabaseSync, table: string): void {
  if (hasTable(db)) db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ?`).run(table);
  setRule(db, table, []);
}

/** Whether a write to `design` can touch text keys at all: its own, or the exact text of a parent's key a child value is replaced by. A run of
 *  many rows asks once (nothing changes the rules or the relations inside its transaction) and, when not, skips every key step per row. */
export function textKeysInPlay(db: DatabaseSync, design: TableDesign): boolean {
  if (ruleFields(db, design.name).length) return true;
  return listRelations(db).some((r) => r.enforce && sameName(r.childTable, design.name) && ruleFields(db, r.parentTable).length > 0);
}

/** The two tables of this file: made from the rows, so never saved, copied or repaired as data. */
export const isTextKeyTable = (name: string): boolean => name === TABLE || name === 'bc_keys_state';
/** Whether the base holds text keys at all (a base without any pays nothing for them). */
export const hasTextKeys = (db: DatabaseSync): boolean => hasTable(db);

/** The keys of rows `rowids` of `design` again from what they hold now (rows a cascade rewrote). */
export function refreshRowKeys(db: DatabaseSync, design: TableDesign, rowids: number[]): void {
  const ruled = ruleFields(db, design.name);
  if (!ruled.length || !hasTable(db)) return;
  const order = orderOf(db);
  const specs = keySpecs(design).filter((k) => ruled.includes(k.id));
  for (const rid of rowids) {
    const row = readRow(db, design.name, rid, [...new Set(specs.flatMap((k) => k.fields))]);
    for (const spec of specs) {
      db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ? AND fld = ? AND rid = ?`).run(design.name, spec.id, rid);
      const k = Object.keys(row).length ? keyOf(spec, (f) => row[f], order) : null;
      if (k !== null) db.prepare(`INSERT OR REPLACE INTO ${TABLE} (tbl, fld, k, rid) VALUES (?, ?, ?, ?)`).run(design.name, spec.id, k, rid);
    }
  }
}

export function moveTextKeys(db: DatabaseSync, from: string, to: string | null): void {
  if (!hasTable(db)) return;
  if (to === null) db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ?`).run(from);
  else db.prepare(`UPDATE ${TABLE} SET tbl = ? WHERE tbl = ?`).run(to, from);
}

/** Keys of tables that no longer exist, and of rows that no longer exist (a table emptied, rows removed by another tool). */
export function purgeTextKeys(db: DatabaseSync): void {
  if (!hasTable(db)) return;
  db.exec(`DELETE FROM ${TABLE} WHERE tbl NOT IN (SELECT name FROM sqlite_master WHERE type = 'table')`);
  for (const t of db.prepare(`SELECT DISTINCT tbl FROM ${TABLE}`).all() as { tbl: string }[]) {
    db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ? AND rid NOT IN (SELECT rowid FROM ${quoteIdent(t.tbl)})`).run(t.tbl);
  }
}
/** Keys of rows just deleted from `table`. */
export function dropRowKeys(db: DatabaseSync, table: string, rowids: number[]): void {
  if (!rowids.length || !hasTable(db)) return;
  for (let i = 0; i < rowids.length; i += 500) {
    const ids = rowids.slice(i, i + 500);
    db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ? AND rid IN (${ids.map(() => '?').join(', ')})`).run(table, ...ids);
  }
}

/** Thrown inside a write's transaction by the key check: the write is refused as a duplicate of `field`. */
export class TextKeyClash extends Error { constructor(readonly field: string) { super(`text key clash: ${field}`); } }

// ---- Files that travel (0.9.1 or another tool wrote the file after this version) ----------------------------------------------
// SQLite counts the commits of a file in its header (rollback-journal mode: bytes 24-27, one more per commit, whoever commits).
// Every commit of BaseCraft stores in `bc_keys_state` the counter its commit makes. Before it stamps, a commit (or the first keyed
// write of a transaction) compares the file's counter with the stored one: another counter means another program committed since, and
// every table under the rule is marked dirty (persisted, so a crash forgets nothing). A dirty table has its keys built again before
// its next write is checked; if its values now collide it leaves the rule and the collision is kept for the user (keyNotices). A
// commit of BaseCraft that bypassed tx.ts only costs a needless rebuild, never a missed one. The file is read again only when
// PRAGMA data_version says another connection committed (our own commits leave it as it is).

const STATE = 'bc_keys_state';
/** Counted for the tests: a session that only BaseCraft wrote must never rebuild keys. */
export const stats = { rebuilds: 0 };
const hasState = (db: DatabaseSync): boolean => !!q(db, `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(STATE);
/** The commit counter of the file as it is on disk (null: an in-memory base, or a file that cannot be read). */
function headerCounter(db: DatabaseSync): number | null {
  try {
    const path = db.location();
    if (!path) return null;
    const fd = fs.openSync(path, 'r');
    try { const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 24); return b.readUInt32BE(0); } finally { fs.closeSync(fd); }
  } catch { return null; }
}
const setProp = (db: DatabaseSync, table: string, key: string, value: unknown): void => {
  const row = db.prepare('SELECT props FROM bc_tables WHERE name = ?').get(table) as { props: string } | undefined;
  if (!row) return;
  const props = JSON.parse(row.props) as Record<string, unknown>;
  if (value === undefined) delete props[key]; else props[key] = value;
  db.prepare('UPDATE bc_tables SET props = ? WHERE name = ?').run(JSON.stringify(props), table);
};
const isDirty = (db: DatabaseSync, table: string): boolean => {
  const c = ctx(db);
  let d = c.dirty.get(table);
  if (d === undefined) {
    const row = q(db, 'SELECT props FROM bc_tables WHERE name = ? LIMIT 1').get(table) as { props: string } | undefined;
    try { d = row ? (JSON.parse(row.props) as { textKeysDirty?: unknown }).textKeysDirty === true : false; } catch { d = false; }
    c.dirty.set(table, d);
  }
  return d;
};

/** Collisions found when another program's writes were taken in: told to the user once (takeKeyNotices). */
const notices = new WeakMap<DatabaseSync, { table: string; field: string; values: string[] }[]>();
export function takeKeyNotices(db: DatabaseSync): { table: string; field: string; values: string[] }[] {
  const n = notices.get(db) ?? [];
  notices.delete(db);
  return n;
}

/**
 * Whether another program committed since BaseCraft last looked: marks the keyed tables dirty. Our own commits that bypass tx.ts
 * (opening, settings, layouts, close, compact...) move the file's counter too, so the counter alone cannot tell them from another
 * program's: `foreign` is set when the file is opened with a stored counter that is not the file's (the last session did not end
 * stamped, or another program wrote since) and when PRAGMA data_version moves (another connection committed); it is cleared once
 * the tables are marked and the commit that persists the marks stamps. Once per data_version.
 */
function checkForeign(db: DatabaseSync): void {
  const c = ctx(db);
  if (c.checked) return;
  c.checked = true;
  if (!c.foreign || !hasState(db)) return;
  for (const t of q(db, `SELECT name FROM bc_tables`).all() as { name: string }[]) if (ruleFields(db, t.name).length) { setProp(db, t.name, 'textKeysDirty', true); c.dirty.set(t.name, true); }
}
/** Stores the counter this commit will leave; the marks of a foreign write are in this transaction. */
function stamp(db: DatabaseSync): void {
  const c = ctx(db);
  if (!hasState(db)) return;
  checkForeign(db);
  const cur = headerCounter(db);
  if (cur === null) return;
  q(db, `INSERT INTO ${STATE} (id, counter) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET counter = excluded.counter`).run(cur + 1);
  c.foreign = false;
}
setBeforeCommit((db) => { if (db.isTransaction) stamp(db); });
// At the opening, the stored counter against the file's: a difference is another program's write (or a session that did not end).
let trustNext = false;
/** The next opening is of a file BaseCraft just wrote itself (the copy Compact makes): its stored counter is not another program's doing. */
export const trustNextOpening = (): void => { trustNext = true; };
setAfterOpen((db) => {
  try {
    const c = ctx(db);
    if (trustNext) { trustNext = false; return; }
    if (!hasState(db)) return;
    const s = (q(db, `SELECT counter FROM ${STATE} WHERE id = 1`).get() as { counter: number } | undefined)?.counter;
    const cur = headerCounter(db);
    c.foreign = cur === null || s !== cur;
  } catch { /* not a base this applies to */ }
});
// At the close, what BaseCraft alone wrote is stamped (one place for every way a connection ends: session, command line, server, split).
const closeOriginal = DatabaseSync.prototype.close;
DatabaseSync.prototype.close = function (this: DatabaseSync): void {
  try {
    if (this.isOpen && !this.isTransaction && ctxs.has(this)) {
      const c = ctx(this);
      if (!c.foreign && hasState(this)) { this.exec('BEGIN IMMEDIATE'); try { stamp(this); this.exec('COMMIT'); } catch (e) { try { this.exec('ROLLBACK'); } catch { /* closed */ } throw e; } }
    }
  } catch { /* a read-only connection, a busy file: the next opening rebuilds, never wrongly trusts */ }
  closeOriginal.call(this);
};
/**
 * At the opening: when another program wrote since the last session, the keyed tables have their keys built again now, not at the
 * first write (which would freeze for seconds on a big table). Once per opening; nothing when only BaseCraft wrote.
 */
export function settleTextKeys(db: DatabaseSync): void {
  if (!hasState(db)) return;
  checkForeign(db); // the marks (a commit of the opening may already have made them)
  const dirty = (q(db, `SELECT name FROM bc_tables`).all() as { name: string }[]).filter((t) => ruleFields(db, t.name).length && isDirty(db, t.name));
  if (dirty.length) inTransaction(db, () => { for (const t of dirty) syncTextKeys(db, tableDesign(db, t.name)); });
}

/** After a Compact or any rewrite of the file by BaseCraft itself: the counter is ours again (nothing is rebuilt). */
export function restampTextKeys(db: DatabaseSync): void {
  const c = ctx(db);
  c.checked = true; // what the file holds is BaseCraft's own: no foreign write to look for
  c.foreign = false;
  c.next = null;
}

/**
 * Called under the write lock before a keyed table is written: takes in another program's commits (marks the keyed tables dirty) and
 * builds this table's keys again when it is dirty. A table whose values now collide (written by the other side) leaves the rule: its
 * keys are dropped, the data stays as it is, and the collision is kept to be told (takeKeyNotices).
 */
export function syncTextKeys(db: DatabaseSync, design: TableDesign): void {
  if (!ruleFields(db, design.name).length) return;
  checkForeign(db);
  if (!isDirty(db, design.name)) return;
  stats.rebuilds++;
  const r = applyTextKeys(db, design);
  if (!r.ok) {
    db.prepare(`DELETE FROM ${TABLE} WHERE tbl = ?`).run(design.name); setRule(db, design.name, []);
    notices.set(db, [...(notices.get(db) ?? []), ...r.collisions.map((x) => ({ table: design.name, field: x.field, values: x.values }))]);
  }
  setProp(db, design.name, 'textKeysDirty', undefined);
  forgetRules(db);
}

// ---- A child written in another case, spelling... of its parent's key ------------------------------------------------------------
// In Access « ABC » under a parent « abc » is a valid child. SQLite's FOREIGN KEY, which stays in the file, compares bytes; so the
// write layer stores in the child the PARENT'S EXACT TEXT: the parent is found by the engine's key (bc_keys) and its text is what is
// written. The user's « ABC » is accepted and reads « abc » afterwards. No parent by key: the text goes as typed and SQLite refuses it
// as today. Null and '' as today.

/**
 * The texts to write instead of the child values of `values` (stored values by field name of a write to `design`; `rowid`: the row an
 * update changes, whose other fields complete a composite key). By field name; only fields that differ.
 */
export function parentTexts(db: DatabaseSync, design: TableDesign, values: Record<string, unknown>, rowid: number | null): Record<string, unknown> {
  const esc = JSON.stringify(design.name).replace(/[%_!]/g, '!$&');
  if (!q(db, "SELECT 1 FROM bc_relations WHERE props LIKE ? ESCAPE '!' LIMIT 1").get('%"childTable":' + esc + '%')) return {};
  const out: Record<string, unknown> = {};
  let order: SortOrderId | undefined;
  for (const r of listRelations(db)) {
    if (!r.enforce || !sameName(r.childTable, design.name)) continue;
    if (!r.childFields.some((c) => Object.keys(values).some((k) => sameName(k, c)))) continue; // no part of it written
    if (!ruleFields(db, r.parentTable).length) continue;
    const parent = tableDesign(db, r.parentTable);
    const spec = keySpecs(parent).find((k) => k.fields.length === r.parentFields.length && k.fields.every((f) => r.parentFields.some((p) => sameName(p, f))) && ruleFields(db, parent.name).includes(k.id));
    if (!spec) continue;
    const own = (f: string) => Object.entries(values).find(([k]) => sameName(k, f));
    const missing = r.childFields.filter((f) => !own(f));
    const held = rowid !== null && missing.length ? readRow(db, design.name, rowid, missing) : {};
    const child = (f: string): unknown => { const w = own(f); return w ? w[1] : held[f] ?? null; };
    const byParent = (pf: string): unknown => child(r.childFields[r.parentFields.findIndex((p) => sameName(p, pf))]!);
    order ??= orderOf(db);
    const k = keyOf(spec, byParent, order);
    if (k === null || r.parentFields.some((_, i) => child(r.childFields[i]!) === '')) continue;
    const hit = db.prepare(`SELECT rid FROM ${TABLE} WHERE tbl = ? AND fld = ? AND k = ?`).get(parent.name, spec.id, k) as { rid: number } | undefined;
    if (!hit) continue;
    const row = readRow(db, parent.name, hit.rid, spec.fields);
    if (!Object.keys(row).length || keyOf(spec, (f) => row[f], order) !== k) continue; // stale: no parent
    r.parentFields.forEach((pf, i) => {
      const cf = r.childFields[i]!;
      const exact = row[spec.fields.find((f) => sameName(f, pf))!];
      if (own(cf) && exact !== undefined && exact !== child(cf)) out[own(cf)![0]] = exact;
    });
  }
  return out;
}
