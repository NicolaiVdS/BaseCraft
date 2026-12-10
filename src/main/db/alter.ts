import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SqlValue } from '../../shared/coerce';
import { convertValue, sameStorage, type Why } from '../../shared/convert-value';
import { defaultProps, isCalculated, type FieldProps, renamedIndexes, renamedRule, sameName, validateDesign, type FieldDef, type TableDesign } from '../../shared/field-types';
import type { LocaleInfo } from '../../shared/locale-format';
import {
  brokenObject, createTable, createTableStatements, DanglingKeyError, foreignKeyClauses, foreignKeys, isExternal, isQueryName, listTables, metadataNames, NameExistsError,
  purgeMetadata, quoteIdent, refColumns, relationsOf, renameTable, sameColumns, sqliteSameName, tableDesign, usableProps, ViewBrokenError, writeTableMetadata,
} from './schema';
import type { AlterResult, ConvertIssue, ConvertTexts, FieldMapping, Relation } from '../../shared/api';
import { countViolations } from './rules';
import { recomputeCalculated } from './calculated';
import { purgeOrphanSets } from './attachments';
import { isLinkName } from '../links/store';
import { busyOr, notifyRollback } from './tx';
import { applyTextKeys, dropTextKeyRule, keySpecs, moveTextKeys } from './text-keys';
export type { AlterResult, FieldMapping };
export { isExternal, sqlTokens } from './schema';

/** beforeCommit (O4 R1): more writes in the alteration's transaction, awaited once it succeeded; a throw rolls all back. */
interface AlterOptions { allowDataLoss: boolean; info: LocaleInfo; acceptExistingViolations?: boolean; beforeCommit?: (db: DatabaseSync) => Promise<void>; convertTexts?: ConvertTexts }
/** What a conversion that was allowed to lose values leaves: the issues, for the Convert Errors table. */
type Rebuilt = AlterResult & { issues?: ConvertIssue[] }

/** The fields form the primary key, or are one field with a "no duplicates" index, or are exactly the fields of a unique index of several (in any order, ascending or not):
 *  what a foreign key needs in its parent. */
export function uniqueKey(design: TableDesign, fields: string[]): boolean {
  const pk = design.fields.filter((x) => x.props.primaryKey).map((x) => x.name);
  if (pk.length > 0 && pk.length === fields.length && pk.every((x) => fields.includes(x))) return true;
  if ((design.indexes ?? []).some((ix) => ix.unique && ix.fields.length === fields.length && ix.fields.every((x) => fields.some((f) => sameName(f, x.name))))) return true;
  return fields.length === 1 && design.fields.some((x) => x.name === fields[0] && x.props.indexed === 'yesNoDuplicates');
}

/**
 * A field of a relation, or a column another table's real FOREIGN KEY references (A2-R14), that this alteration renames,
 * deletes, retypes or resizes; or a referenced key that loses its uniqueness. Access refuses these: the relation is deleted
 * first. `relation` is '' for a key that is no relation (another tool's); `table` is the other table.
 */
function relationField(db: DatabaseSync, old: TableDesign, design: TableDesign, sources: (string | null)[], relations: Relation[]): AlterResult {
  const uses: { fields: string[]; unique: boolean; relation: string; table: string }[] = [];
  for (const r of relations) {
    if (sqliteSameName(r.parentTable, old.name)) uses.push({ fields: r.parentFields, unique: r.enforce, relation: r.name, table: r.childTable });
    if (sqliteSameName(r.childTable, old.name)) uses.push({ fields: r.childFields, unique: false, relation: r.name, table: r.parentTable });
  }
  for (const k of foreignKeys(db).filter((x) => x.child !== old.name && sqliteSameName(x.parent, old.name))) {
    const fields = refColumns(db, k, old.name).map((c) => old.fields.find((x) => sameName(x.name, c))?.name ?? c);
    // Its relation only by a full match (A2-R15): another relation on the same child field has another parent.
    const rel = relations.find((r) => r.enforce && r.childTable === k.child && r.parentTable === old.name
      && sameColumns(r.childFields, k.from) && sameColumns(r.parentFields, fields));
    uses.push({ fields, unique: true, relation: rel?.name ?? '', table: k.child });
  }
  for (const u of uses) {
    for (const name of u.fields) {
      const before = old.fields.find((x) => x.name === name);
      const i = sources.indexOf(name);
      const after = i < 0 ? undefined : design.fields[i]!;
      if (!before || !after || after.name !== name || after.props.type !== before.props.type
        || after.props.numberSize !== before.props.numberSize || after.props.size !== before.props.size) {
        return { ok: false, reason: 'relationField', field: name, relation: u.relation, table: u.table };
      }
    }
    if (u.unique && !uniqueKey(design, u.fields)) return { ok: false, reason: 'relationField', field: u.fields[0]!, relation: u.relation, table: u.table };
  }
  return { ok: true };
}

/** Views of the base that no longer parse (SQLite reads a view when a statement uses it). */
function brokenViews(db: DatabaseSync): string[] {
  return (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'view'`).all() as { name: string }[]).map((x) => x.name).filter((v) => {
    try {
      db.prepare(`SELECT 1 FROM ${quoteIdent(v)} LIMIT 0`);
      return false;
    } catch {
      return true;
    }
  });
}

/** PRAGMA foreign_key_check of these tables only: an unrelated violation elsewhere is not this operation's business. */
export function checkForeignKeys(db: DatabaseSync, tables: string[]): void {
  for (const t of tables) if (db.prepare(`PRAGMA foreign_key_check(${quoteIdent(t)})`).all().length > 0) throw new Error(`foreign key violation: ${t}`);
}

/** The table and every table whose FOREIGN KEY references it (relations, or another tool's): what a rebuild of it can break. */
export function keyedTables(db: DatabaseSync, table: string): string[] {
  return [table, ...new Set(foreignKeys(db).filter((k) => sqliteSameName(k.parent, table) && k.child !== table).map((k) => k.child))];
}

/**
 * Runs `fn` in one transaction with foreign keys OFF, then checks the keys of `checked()`. OFF is set outside the transaction
 * (it has no effect inside one): dropping a rebuilt parent must neither cascade into its children nor fail on them.
 */
export function withForeignKeysOff<T extends { ok: boolean }>(db: DatabaseSync, fn: () => T, checked: () => string[]): T {
  if (db.isTransaction) throw new Error('a rebuild cannot run inside a transaction');
  const fk = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys;
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    const r = fn();
    if (r.ok) {
      checkForeignKeys(db, checked());
      db.exec('COMMIT');
    } else { notifyRollback(db); db.exec('ROLLBACK'); }
    return r;
  } catch (e) {
    if (db.isTransaction) { notifyRollback(db); db.exec('ROLLBACK'); }
    throw e;
  } finally {
    db.exec(`PRAGMA foreign_keys=${fk ? 'ON' : 'OFF'}`);
  }
}

/**
 * Rebuilds a managed table as it is, e.g. to apply a change of its FOREIGN KEY clauses. Values are copied as they are (same
 * columns: nothing to convert); rows that do not fit the table's own design (written by another tool) refuse it: external.
 */
export function rebuildSame(db: DatabaseSync, name: string, info: LocaleInfo): AlterResult {
  const d = tableDesign(db, name);
  try {
    return rebuild(db, d, d, d.fields.map((x) => x.name), { allowDataLoss: false, info }, true);
  } catch (e) {
    if (refusedBySqlite(e)) return { ok: false, reason: 'external' }; // the caller rolls back
    throw e;
  }
}

/** SQLite refused the rebuild because of rows outside the design: they break its constraints (copy, unique index). */
const refusedBySqlite = (e: unknown): boolean => e instanceof Error && /constraint failed/.test(e.message);

/**
 * Rebuilds `oldName` with `design` (which may rename the table) in one transaction.
 * Returns a result for user-fixable failures; throws for programming errors (bad mapping, unknown table,
 * unusable props, open transaction) and NameExistsError when `design.name` is taken by another table.
 */
export async function alterTable(db: DatabaseSync, oldName: string, design: TableDesign, mapping: FieldMapping[], opts: AlterOptions): Promise<AlterResult> {
  design = { ...design, name: design.name.normalize('NFC') }; // names are stored in NFC
  // The table's rule names fields by their source names: renamed fields are followed here, for every caller of saveTable.
  if (design.validationRule) design.validationRule = renamedRule(design.validationRule, mapping);
  // So does a Calculated field's expression (it names the table's other fields by their source names, as the rule does): renaming a
  // field it uses is followed, never refused.
  if (design.fields.some((fd) => fd.props.calculated)) {
    design = { ...design, fields: design.fields.map((fd) => (fd.props.calculated ? { ...fd, props: { ...fd.props, calculated: renamedRule(fd.props.calculated, mapping) } } : fd)) };
  }
  const old = tableDesign(db, oldName);
  // So do the indexes; a deleted field leaves them, as in Access, and an index left without a field goes.
  if (design.indexes) {
    const deleted = (n: string) => old.fields.some((x) => sameName(x.name, n)) && !mapping.some((m) => sameName(m.sourceName ?? m.name, n)); // a new field may take its name
    const kept = design.indexes.map((ix) => ({ ...ix, fields: ix.fields.filter((x) => !deleted(x.name)) })).filter((ix) => ix.fields.length);
    design.indexes = renamedIndexes(kept, mapping);
  }
  const errors = validateDesign(design);
  if (errors.length > 0) return { ok: false, reason: 'design', errors };
  for (const fd of design.fields) if (!usableProps(fd.props)) throw new Error(`invalid field properties: ${fd.name}`);
  if (mapping.length !== design.fields.length) throw new Error('mapping: one entry per design field expected');
  const sources = design.fields.map((fd) => {
    const m = mapping.filter((x) => x.name === fd.name);
    if (m.length !== 1) throw new Error(`mapping: ${fd.name} must appear exactly once`);
    const src = m[0]!.sourceName;
    if (src !== null && !old.fields.some((x) => x.name === src)) throw new Error(`mapping: unknown source field ${src}`);
    return src;
  });
  const used = sources.filter((s) => s !== null);
  if (new Set(used).size !== used.length) throw new Error('mapping: a source field is used twice');
  // A1 only rebuilds tables it fully manages: the rebuild would drop or change what it does not know (R17).
  if (isExternal(db, old)) return { ok: false, reason: 'external' };
  // Only a new name can clash (a twin another tool made, "été" beside "Été", does not stop altering "Été"). A query clash only
  // matters for a rename: a table that an older version let share a query's name can still be saved.
  if (design.name !== old.name && listTables(db).some((x) => x.name !== old.name && sameName(x.name, design.name))) throw new NameExistsError(design.name);
  if (!sameName(old.name, design.name) && (isQueryName(db, design.name) || isLinkName(db, design.name))) throw new NameExistsError(design.name);
  if (db.isTransaction) throw new Error('alterTable cannot run inside a transaction');
  const relations = relationsOf(db, old.name);
  const guarded = relationField(db, old, design, sources, relations);
  if (!guarded.ok) return guarded;

  const fk = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys;
  db.exec('PRAGMA foreign_keys=OFF'); // no effect inside a transaction: must come first (a dropped parent must not cascade)
  try {
    db.exec('BEGIN IMMEDIATE');
    const viewsBroken = brokenViews(db); // already broken (another tool's): not this alteration's doing
    let from = old;
    // A renamed table is renamed first: SQLite rewrites every REFERENCES to it (relations and other tools' keys alike), and
    // bc_relations follows. A rename by the rebuild (DROP, then RENAME of the copy) would leave them on the old name.
    if (old.name !== design.name) {
      renameTable(db, old.name, design.name);
      from = { ...old, name: design.name };
    }
    let r: AlterResult = rebuild(db, from, design, sources, opts);
    const issues = (r as Rebuilt).issues;
    if (r.ok) await recomputeCalculated(db, design, opts.info); // a calculated field's expression, source field or type may have changed
    // ponytail: awaited inside the open transaction; the evaluator only awaits settled promises (microtasks), so no other
    // IPC call can run on this connection meanwhile. A truly asynchronous function in a rule would need a lock here.
    if (r.ok && !opts.acceptExistingViolations) r = await existingViolations(db, old, design, sources, opts.info);
    // A view (of another tool) reading a field this alteration removes or renames would no longer parse: refused, named.
    const view = r.ok ? brokenViews(db).find((v) => !viewsBroken.includes(v)) : undefined;
    if (view !== undefined) r = { ok: false, reason: 'viewBroken', view };
    // The text keys of Access (« abc » is « ABC »): the table comes under the rule only if no two of its values collide. A key asked
    // now over such data is refused, with the values, as Access does; an old table that already had its key keeps its old rule, told.
    let keyNote: { field: string; values: string[] }[] | undefined;
    if (r.ok) {
      if (old.name !== design.name) moveTextKeys(db, old.name, design.name);
      const tk = applyTextKeys(db, tableDesign(db, design.name));
      if (!tk.ok) {
        const olds = new Set(keySpecs(old).map((k) => k.id));
        const fresh = tk.collisions.filter((c) => !olds.has(c.id));
        if (fresh.length) r = { ok: false, reason: 'keyCollision', collisions: fresh.map(({ field, values }) => ({ field, values })) };
        else { dropTextKeyRule(db, design.name); keyNote = tk.collisions.map(({ field, values }) => ({ field, values })); }
      }
    }
    if (r.ok) {
      checkForeignKeys(db, keyedTables(db, design.name));
      if (issues?.length) r = { ok: true, convertErrors: writeConvertErrors(db, issues, opts.convertTexts) };
      if (keyNote) r = { ...r, ok: true, textKeyCollisions: keyNote } as AlterResult;
      await opts.beforeCommit?.(db);
      db.exec('COMMIT');
    } else { notifyRollback(db); db.exec('ROLLBACK'); }
    return r.ok ? { ok: true, ...(r.convertErrors && { convertErrors: r.convertErrors }), ...(r.textKeyCollisions && { textKeyCollisions: r.textKeyCollisions }) } : r;
  } catch (e) {
    if (db.isTransaction) { notifyRollback(db); db.exec('ROLLBACK'); }
    const field = duplicateField(e, design.fields);
    if (field !== undefined) return { ok: false, reason: 'duplicate', field };
    if (e instanceof DanglingKeyError) return { ok: false, reason: 'danglingKey', table: e.table };
    if (e instanceof ViewBrokenError) return { ok: false, reason: 'viewBroken', view: e.view };
    const view = brokenObject(e);
    if (view !== undefined) return { ok: false, reason: 'viewBroken', view };
    throw busyOr(e);
  } finally {
    db.exec(`PRAGMA foreign_keys=${fk ? 'ON' : 'OFF'}`);
  }
}

// ponytail: copie ligne à ligne en JS (environ 200 000 lignes/s) ; un INSERT … SELECT direct serait plus rapide
// quand aucun type ne change, à faire si une mesure le demande.
function rebuild(db: DatabaseSync, old: TableDesign, design: TableDesign, sources: (string | null)[], opts: AlterOptions, verbatim = false): Rebuilt {
  const tmp = `bcx_tmp_${crypto.randomUUID().replace(/-/g, '')}`;
  db.exec(createTableStatements({ ...design, name: tmp }, foreignKeyClauses(db, design.name))[0]!);
  const r = verbatim ? copyVerbatim(db, old, tmp) : copyConverted(db, old, design, sources, opts, tmp);
  if (!r.ok) return r;
  const done = replaceTable(db, old, design, sources, tmp);
  return done.ok && (r as Rebuilt).issues ? { ok: true, issues: (r as Rebuilt).issues } : done;
}

/** Same design: INSERT … SELECT, rowids kept (a constraint the old rows break: see rebuildSame). */
function copyVerbatim(db: DatabaseSync, d: TableDesign, tmp: string): AlterResult {
  const auto = d.fields.findIndex((x) => x.props.type === 'autoNumber');
  const cols = [auto >= 0 ? quoteIdent(d.fields[auto]!.name) : 'rowid', ...d.fields.filter((_, i) => i !== auto).map((x) => quoteIdent(x.name))].join(', ');
  db.exec(`INSERT INTO ${quoteIdent(tmp)} (${cols}) SELECT ${cols} FROM ${quoteIdent(d.name)} ORDER BY rowid`);
  return { ok: true };
}

function copyConverted(db: DatabaseSync, old: TableDesign, design: TableDesign, sources: (string | null)[], opts: AlterOptions, tmp: string): Rebuilt {
  // A column whose type and size stay is copied as it is: nothing is read, trimmed or rewritten (Access never touches those values).
  const froms = sources.map((s) => old.fields.find((x) => x.name === s)?.props);
  const verbatim = design.fields.map((fd, i) => froms[i] !== undefined && froms[i]!.type !== 'attachment' && sameStorage(froms[i]!, fd.props));
  // The autoNumber column is the rowid alias; without one, the rowid is written explicitly. Rowids are kept.
  const auto = design.fields.findIndex((x) => x.props.type === 'autoNumber');
  const cols = [auto >= 0 ? quoteIdent(design.fields[auto]!.name) : 'rowid', ...design.fields.filter((_, i) => i !== auto).map((x) => quoteIdent(x.name))];
  const insert = db.prepare(`INSERT INTO ${quoteIdent(tmp)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  const select = db.prepare(
    `SELECT rowid AS r${sources.map((s, i) => (s === null ? '' : `, ${quoteIdent(s)} AS c${i}`)).join('')} FROM ${quoteIdent(old.name)} ORDER BY rowid`,
  );

  let lossyRows = 0;
  const issues: ConvertIssue[] = []; // all of them once the loss is accepted (Convert Errors), else the first ones (the question lists them)
  const note = (row: number, field: string, from: unknown, to: SqlValue, why: Why, fromProps?: FieldProps, toProps?: FieldProps) => {
    if (opts.allowDataLoss || issues.length < SAMPLES) issues.push({ row, field, from: shown(from, fromProps, opts.info), to: to === null ? null : shown(to, toProps, opts.info), why });
  };
  const missing = design.fields.map(() => 0); // rows left without a value, per required field
  for (const row of select.iterate() as Iterable<Record<string, unknown>>) {
    let rowid = row.r as SqlValue;
    const values: SqlValue[] = [];
    let lossy = false;
    let skip = false;
    design.fields.forEach((fd, i) => {
      const src = sources[i] === null ? null : row[`c${i}`];
      if (i === auto) {
        // The source value becomes the number; anything but an integer is lost and gets a fresh number.
        if (sources[i] !== null) {
          if (Number.isInteger(src)) rowid = src as number;
          else {
            rowid = null;
            if (src !== null) { lossy = true; note(Number(row.r), fd.name, src, null, 'unreadable'); }
          }
        }
        return;
      }
      let value: SqlValue;
      if (verbatim[i]) value = src as SqlValue;
      else if (fd.props.type === 'attachment') { // an Attachment cell is its set's id: a number means nothing to another type
        value = froms[i]?.type === 'attachment' ? (src as SqlValue) : null;
        if (froms[i]?.type !== 'attachment' && src !== null && src !== '') { lossy = true; note(Number(row.r), fd.name, src, null, 'unreadable', froms[i]); }
      }
      else if (froms[i]?.type === 'attachment') { value = null; if (src !== null) { lossy = true; note(Number(row.r), fd.name, '(attachments)', null, 'unreadable'); } }
      else {
        const c = convertValue(froms[i] ?? fd.props, fd.props, src, opts.info);
        value = c.value;
        if (c.fate !== 'exact' && !isCalculated(fd.props)) { lossy = true; note(Number(row.r), fd.name, src, c.value, c.why!, froms[i] ?? fd.props, fd.props); }
      }
      if (value === null && (fd.props.required || fd.props.primaryKey) && !isCalculated(fd.props)) {
        missing[i]!++;
        skip = true;
      }
      values.push(value);
    });
    if (lossy) lossyRows++;
    if (!skip) insert.run(rowid, ...values);
  }
  const req = missing.findIndex((n) => n > 0);
  if (req >= 0) return { ok: false, reason: 'required', field: design.fields[req]!.name, rows: missing[req]! };
  if (lossyRows > 0 && !opts.allowDataLoss) return { ok: false, reason: 'lossy', lossyRows, samples: issues };
  return { ok: true, issues };
}

const SAMPLES = 10;
/** A value as the user's region writes it (a date by its General Date, a number with the region's separator, a Yes as -1). */
const shown = (v: unknown, p: FieldProps | undefined, info: LocaleInfo): string => {
  if (v instanceof Uint8Array) return '(binary)';
  if (p === undefined || typeof v === 'bigint' || v === null) return String(v);
  const r = convertValue(p, { ...defaultProps('longText'), allowZeroLength: true }, v, info);
  return typeof r.value === 'string' ? r.value : String(v);
};

/** The Convert Errors table (Access's): a line per value the change of type lost or altered, in a table of its own name (never replaced). */
function writeConvertErrors(db: DatabaseSync, issues: ConvertIssue[], texts?: ConvertTexts): { table: string; rows: number } {
  const english: ConvertTexts = { table: 'Convert Errors', error: 'Error', field: 'Field', row: 'Record', value: 'Value',
    why: { unreadable: 'Type conversion failure', range: 'Value out of range', rounded: 'Value rounded', cut: 'Value cut', yesNo: 'Value changed to Yes or No', format: 'Formatting lost', zeroLength: 'Empty text not allowed' } };
  const t: ConvertTexts = { ...english, ...texts, why: { ...english.why, ...texts?.why } }; // a language file may lack them
  let name = t.table;
  for (let n = 1; listTables(db).some((x) => sameName(x.name, name)) || isQueryName(db, name) || isLinkName(db, name); n++) name = `${t.table}${n}`;
  const prop = (type: FieldDef['props']['type'], extra: Partial<FieldDef['props']> = {}) => ({ ...defaultProps(type), ...extra });
  createTable(db, { name, fields: [
    { name: t.error, props: prop('shortText') }, { name: t.field, props: prop('shortText') },
    { name: t.row, props: prop('number', { numberSize: 'longInteger' }) }, { name: t.value, props: prop('longText') },
  ] });
  const put = db.prepare(`INSERT INTO ${quoteIdent(name)} (${[t.error, t.field, t.row, t.value].map(quoteIdent).join(', ')}) VALUES (?, ?, ?, ?)`);
  for (const i of issues) put.run(t.why[i.why], i.field, i.row, i.from);
  return { table: name, rows: issues.length };
}

/** The copy `tmp` replaces `old` under the design's name, with its indexes, AutoNumber sequence and metadata. */
function replaceTable(db: DatabaseSync, old: TableDesign, design: TableDesign, sources: (string | null)[], tmp: string): AlterResult {
  const auto = design.fields.findIndex((x) => x.props.type === 'autoNumber');
  // Access never reuses an AutoNumber: carry the old sequence over.
  const seq = auto >= 0 ? ((db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(old.name) as { seq: number } | undefined)?.seq ?? 0) : 0;
  // Its metadata, exact name first: a twin's (another tool's "été" beside "Été") is never taken (A2-R14).
  const names = metadataNames(db, old.name);
  const metaTable = (db.prepare('SELECT name, props FROM bc_tables').all() as { name: string; props: string }[]).find((x) => x.name === names.table);
  const metaFields = (db.prepare('SELECT table_name, field_name, props FROM bc_fields').all() as { table_name: string; field_name: string; props: string }[])
    .filter((x) => names.fields !== undefined && sqliteSameName(x.table_name, names.fields));

  db.exec(`DROP TABLE ${quoteIdent(old.name)}`);
  // The copy takes the name with legacy_alter_table ON (SQLite's 12-step rebuild): nothing refers to the copy, foreign keys
  // are OFF, and a view elsewhere in the base that no longer parses (another tool's) must not refuse the rename.
  db.exec('PRAGMA legacy_alter_table=ON');
  try {
    db.exec(`ALTER TABLE ${quoteIdent(tmp)} RENAME TO ${quoteIdent(design.name)}`);
  } finally {
    db.exec('PRAGMA legacy_alter_table=OFF');
  }
  for (const s of createTableStatements(design).slice(1)) db.exec(s);
  if (auto >= 0 && seq > 0) {
    const upd = db.prepare('UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?').run(seq, design.name);
    if (Number(upd.changes) === 0) db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(design.name, seq);
  }

  // Old metadata moves to the new names (unknown keys survive renames), then the usual merge applies.
  purgeMetadata(db, old.name);
  purgeMetadata(db, design.name);
  if (metaTable) db.prepare('INSERT INTO bc_tables (name, props) VALUES (?, ?)').run(design.name, metaTable.props);
  const put = db.prepare('INSERT INTO bc_fields (table_name, field_name, position, props) VALUES (?, ?, ?, ?)');
  design.fields.forEach((fd, i) => {
    const m = sources[i] === null ? undefined : metaFields.find((x) => sameName(x.field_name, sources[i]!));
    if (m) put.run(design.name, fd.name, i, m.props);
  });
  writeTableMetadata(db, design);
  purgeOrphanSets(db); // an Attachment field dropped or converted
  return { ok: true };
}

/** A rule (a field's, or the table's) added or changed by this alteration, broken by rows of the rebuilt table: validationExisting. */
async function existingViolations(db: DatabaseSync, old: TableDesign, design: TableDesign, sources: (string | null)[], info: LocaleInfo): Promise<AlterResult> {
  for (const [i, fd] of design.fields.entries()) {
    const before = old.fields.find((x) => x.name === sources[i])?.props.validationRule;
    if (!fd.props.validationRule || fd.props.validationRule === before) continue;
    const rows = await countViolations(db, design, fd.name, info);
    if (rows > 0) return { ok: false, reason: 'validationExisting', field: fd.name, rows };
  }
  const before = old.validationRule && renamedRule(old.validationRule, design.fields.map((fd, i) => ({ name: fd.name, sourceName: sources[i] ?? null })));
  if (design.validationRule && design.validationRule !== before) { // the table's rule (field ''), unless only its fields were renamed
    const rows = await countViolations(db, design, '', info);
    if (rows > 0) return { ok: false, reason: 'validationExisting', field: '', rows };
  }
  return { ok: true };
}

/** Field named by `UNIQUE constraint failed: <table>.<col>[, …]` (table names never contain '.'). */
function duplicateField(e: unknown, fields: FieldDef[]): string | undefined {
  const m = /UNIQUE constraint failed: [^.]*\.(.*)$/s.exec(e instanceof Error ? e.message : '');
  return m ? fields.find((x) => m[1] === x.name || m[1]!.startsWith(`${x.name}, `))?.name : undefined;
}
