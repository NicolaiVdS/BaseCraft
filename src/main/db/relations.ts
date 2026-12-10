// Relations entre tables : bc_relations (nom, props JSON), contrôles, et intégrité référentielle par de vraies clés étrangères
// SQLite (FOREIGN KEY dans la table enfant, reconstruite par le chemin d'alterTable). Une relation sans intégrité n'existe que
// dans bc_relations (jointures par défaut, A3).
import type { DatabaseSync } from 'node:sqlite';
import type { OpResult, Relation, RelationResult, RelationsLayout } from '../../shared/api';
import { isReservedName, isValidObjectName, sameName, type FieldDef, type TableDesign } from '../../shared/field-types';
import type { LocaleInfo } from '../../shared/locale-format';
import { isExternal, keyedTables, rebuildSame, uniqueKey, withForeignKeysOff } from './alter';
import { readOptions, updateOptions } from './file-format';
import { engineOrder, keyOfValues, refreshRowKeys } from './text-keys';
import { foreignKeyClauses, listRelations, quoteIdent, relationsOf, tableDesign } from './schema';

export { foreignKeyClauses, listRelations, relationsOf };

/** AutoNumber ↔ Long Integer; otherwise the same type, and the same size for a number (precision and scale for a decimal). */
function keyType(x: FieldDef): string {
  const p = x.props;
  if (p.type === 'autoNumber') return 'number:longInteger';
  if (p.type !== 'number') return p.type;
  const size = p.numberSize ?? 'longInteger';
  return size === 'decimal' ? `number:decimal:${p.precision}:${p.scale}` : `number:${size}`; // '12.50' never equals '12.5'
}

/** Child rows whose key (all fields set: a Null part is no reference, as in SQLite) has no parent row. */
function orphans(db: DatabaseSync, r: Relation): number {
  const c = r.childFields.map((x) => `c.${quoteIdent(x)}`);
  const match = r.parentFields.map((x, i) => `p.${quoteIdent(x)} = ${c[i]}`).join(' AND ');
  const sql = `SELECT count(*) AS n FROM ${quoteIdent(r.childTable)} AS c WHERE ${c.map((x) => `${x} IS NOT NULL`).join(' AND ')}
    AND NOT EXISTS (SELECT 1 FROM ${quoteIdent(r.parentTable)} AS p WHERE ${match})`;
  return Number((db.prepare(sql).get() as { n: number | bigint }).n);
}

/** Child rows whose key is the parent's by the engine's rule but not byte for byte, and the parent's text for each of their fields. */
function textRewrites(db: DatabaseSync, r: Relation, parent: TableDesign, child: TableDesign): { rowid: number; values: Record<string, unknown> }[] {
  const text = (d: TableDesign, f: string) => d.fields.some((x) => sameName(x.name, f) && ['shortText', 'longText', 'hyperlink'].includes(x.props.type));
  if (!r.parentFields.some((f) => text(parent, f))) return [];
  const spec = { id: '', fields: r.parentFields };
  const order = engineOrder(db);
  const exact = new Set<string>();
  const byKey = new Map<string, unknown[]>();
  const pc = r.parentFields.map(quoteIdent).join(', ');
  for (const row of db.prepare(`SELECT ${pc} FROM ${quoteIdent(parent.name)}`).iterate() as Iterable<Record<string, unknown>>) {
    const vals = r.parentFields.map((f) => row[f]);
    if (vals.some((v) => v === null)) continue;
    exact.add(JSON.stringify(vals));
    const k = keyOfValues(spec, (f) => row[f], order);
    if (k !== null && !byKey.has(k)) byKey.set(k, vals);
  }
  const out: { rowid: number; values: Record<string, unknown> }[] = [];
  const cc = r.childFields.map(quoteIdent).join(', ');
  for (const row of db.prepare(`SELECT rowid AS r, ${cc} FROM ${quoteIdent(child.name)}`).iterate() as Iterable<Record<string, unknown>>) {
    const vals = r.childFields.map((f) => row[f]);
    if (vals.some((v) => v === null || v === '') || exact.has(JSON.stringify(vals))) continue;
    const k = keyOfValues(spec, (f) => vals[r.parentFields.findIndex((p) => sameName(p, f))], order);
    const hit = k === null ? undefined : byKey.get(k);
    if (hit) out.push({ rowid: Number(row.r), values: Object.fromEntries(r.childFields.map((f, i) => [f, hit[i]])) });
  }
  return out;
}

const storedProps = (db: DatabaseSync, name: string): Record<string, unknown> => {
  const row = db.prepare('SELECT props FROM bc_relations WHERE name = ?').get(name) as { props: string } | undefined;
  try {
    const v: unknown = JSON.parse(row?.props ?? '{}');
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

type External = { ok: false; reason: 'external'; table: string };

/**
 * Rebuilds the children whose FOREIGN KEY clauses `change` alters (one transaction, foreign keys OFF, keys checked after).
 * A child that must be rebuilt but is external (A2-R13) refuses the whole change: its unknown clauses would be lost. A change
 * that rebuilds nothing (a relation without integrity) works on any table.
 */
function withChildren<T extends RelationResult | OpResult>(db: DatabaseSync, children: string[], info: LocaleInfo, change: () => T): T | External {
  // Live names, exact first: "été" made by another tool is not "Été" (A2-R14).
  const tables = [...new Set(children.map((t) => tableDesign(db, t).name))];
  // Worked out before the change: isExternal compares the table with the clauses of the relations as they are now.
  const external = tables.map((t) => isExternal(db, tableDesign(db, t)));
  const rebuilt: string[] = [];
  return withForeignKeysOff<T | External>(db, () => {
    const before = tables.map((t) => foreignKeyClauses(db, t).join('\n'));
    const r = change();
    for (const [i, t] of tables.entries()) {
      if (foreignKeyClauses(db, t).join('\n') === before[i]) continue;
      if (external[i] || !rebuildSame(db, t, info).ok) return { ok: false, reason: 'external', table: t }; // rolled back
      rebuilt.push(t);
    }
    return r;
  }, () => rebuilt.flatMap((t) => keyedTables(db, t))); // only what was rebuilt: nothing else changed
}

/**
 * Creates (`originalName` null) or replaces a relation. An empty name gets `<Parent><Child>`, with a number when taken.
 * Unknown keys of the stored relation are kept. Unknown tables or relation: programming error (throws).
 */
export function saveRelation(db: DatabaseSync, rel: Relation, originalName: string | null, info: LocaleInfo, opts: { rewrite?: boolean } = {}): RelationResult {
  const n = rel.parentFields.length;
  if (n < 1 || n > 10 || rel.childFields.length !== n) return { ok: false, reason: 'fieldsMismatch' };
  // Tables resolve exact first (A2-R14): twins ("Été" of BaseCraft, "été" of another tool) are two tables.
  const parent = tableDesign(db, rel.parentTable);
  const child = tableDesign(db, rel.childTable);
  const resolve = (d: TableDesign, names: string[]) => names.map((x) => d.fields.find((fd) => sameName(fd.name, x)));
  const pf = resolve(parent, rel.parentFields);
  const cf = resolve(child, rel.childFields);
  if (pf.some((x) => !x) || cf.some((x) => !x) || new Set(pf).size !== n || new Set(cf).size !== n) return { ok: false, reason: 'fieldsMismatch' };
  const all = listRelations(db);
  const original = originalName === null ? undefined : all.find((r) => sameName(r.name, originalName));
  if (originalName !== null && !original) throw new Error(`unknown relation: ${originalName}`);
  const parentFields = pf.map((x) => x!.name);
  const childFields = cf.map((x) => x!.name);
  // Access refuses a second relation between the same fields (pairs in any order, names compared as sameName does). A2-R15.
  const low = (x: string) => x.toLocaleLowerCase('und');
  const pairs = (r: { parentFields: string[]; childFields: string[] }) => r.parentFields.map((x, i) => `${low(x)}\0${low(r.childFields[i]!)}`).sort().join('\n');
  // The same fields with parent and child exchanged too: with integrity on both, the two keys would form a cycle.
  const mine = pairs({ parentFields, childFields });
  const twin = all.find((r) => r !== original && ((r.parentTable === parent.name && r.childTable === child.name && pairs(r) === mine)
    || (r.parentTable === child.name && r.childTable === parent.name && pairs({ parentFields: r.childFields, childFields: r.parentFields }) === mine)));
  if (twin) return { ok: false, reason: 'duplicate', relation: twin.name };
  // An external table cannot join a relation. One already in it stays editable: withChildren refuses only a rebuild, and
  // a key to an external parent is only added when the relation has integrity.
  if ((rel.enforce || !original || original.parentTable !== parent.name) && isExternal(db, parent)) return { ok: false, reason: 'external', table: parent.name };
  if ((!original || original.childTable !== child.name) && isExternal(db, child)) return { ok: false, reason: 'external', table: child.name };
  if (rel.enforce && !uniqueKey(parent, parentFields)) return { ok: false, reason: 'parentNotUnique' };
  if (pf.some((x, i) => keyType(x!) !== keyType(cf[i]!))) return { ok: false, reason: 'typesMismatch' };

  // Names are unique ignoring Unicode case: the NOCASE of the primary key only folds ASCII.
  const taken = (x: string) => all.some((r) => r !== original && sameName(r.name, x));
  let name = rel.name;
  if (name === '') {
    // Cut to the 64 characters of an object name, the number included.
    const cut = (suffix: string) => [...(parent.name + child.name)].slice(0, 64 - suffix.length).join('') + suffix;
    name = cut('');
    for (let i = 1; taken(name); i++) name = cut(String(i));
  } else if (!isValidObjectName(name) || isReservedName(name)) return { ok: false, reason: 'nameInvalid' };
  else if (taken(name)) return { ok: false, reason: 'nameExists' };

  const relation: Relation = {
    name, parentTable: parent.name, parentFields, childTable: child.name, childFields,
    enforce: rel.enforce, cascadeUpdate: rel.cascadeUpdate, cascadeDelete: rel.cascadeDelete, joinType: rel.joinType,
  };
  // A child that is its parent's key in another spelling (case, accents of the engine's rule, spaces at the end) is valid in Access:
  // it is rewritten as the parent writes it, after a question, and counted; true orphans are refused as before.
  const rewrites = relation.enforce ? textRewrites(db, relation, parent, child) : [];
  if (relation.enforce) {
    const rows = orphans(db, relation) - rewrites.length;
    if (rows > 0) return { ok: false, reason: 'violations', rows };
    if (rewrites.length > 0 && !opts.rewrite) return { ok: false, reason: 'rewrite', rows: rewrites.length };
  }
  return withChildren(db, original ? [original.childTable, child.name] : [child.name], info, () => {
    for (const w of rewrites) db.prepare(`UPDATE ${quoteIdent(child.name)} SET ${relation.childFields.map((f) => `${quoteIdent(f)} = ?`).join(', ')} WHERE rowid = ?`).run(...relation.childFields.map((f) => w.values[f] as string), w.rowid);
    if (rewrites.length) refreshRowKeys(db, tableDesign(db, child.name), rewrites.map((w) => w.rowid));
    const kept = original ? storedProps(db, original.name) : {};
    if (original) db.prepare('DELETE FROM bc_relations WHERE name = ?').run(original.name);
    const { name: _name, ...props } = relation;
    db.prepare('INSERT INTO bc_relations (name, props) VALUES (?, ?)').run(name, JSON.stringify({ ...kept, ...props }));
    return { ok: true as const, relation, ...(rewrites.length && { rewritten: rewrites.length }) };
  });
}

/**
 * A relation with a linked table on one side or both (Access: shown in the Relationships window, never enforced; the query designer joins by it). Stored in bc_relations like any other;
 * no key is made, no table rebuilt: the tables are the session's (`parent`, `child`: local designs or links'), `linked` the one that is not this base's.
 */
export function saveLinkedRelation(db: DatabaseSync, rel: Relation, originalName: string | null, parent: TableDesign, child: TableDesign, linked: string, info: LocaleInfo): RelationResult {
  if (rel.enforce) return { ok: false, reason: 'external', table: linked };
  const n = rel.parentFields.length;
  if (n < 1 || n > 10 || rel.childFields.length !== n) return { ok: false, reason: 'fieldsMismatch' };
  const pf = rel.parentFields.map((x) => parent.fields.find((fd) => sameName(fd.name, x)));
  const cf = rel.childFields.map((x) => child.fields.find((fd) => sameName(fd.name, x)));
  if (pf.some((x) => !x) || cf.some((x) => !x) || new Set(pf).size !== n || new Set(cf).size !== n) return { ok: false, reason: 'fieldsMismatch' };
  const all = listRelations(db);
  const original = originalName === null ? undefined : all.find((r) => sameName(r.name, originalName));
  if (originalName !== null && !original) throw new Error(`unknown relation: ${originalName}`);
  const parentFields = pf.map((x) => x!.name), childFields = cf.map((x) => x!.name);
  const low = (x: string) => x.toLocaleLowerCase('und');
  const pairs = (r: { parentFields: string[]; childFields: string[] }) => r.parentFields.map((x, i) => `${low(x)}\0${low(r.childFields[i]!)}`).sort().join('\n');
  const mine = pairs({ parentFields, childFields });
  const twin = all.find((r) => r !== original && ((r.parentTable === parent.name && r.childTable === child.name && pairs(r) === mine) || (r.parentTable === child.name && r.childTable === parent.name && pairs({ parentFields: r.childFields, childFields: r.parentFields }) === mine)));
  if (twin) return { ok: false, reason: 'duplicate', relation: twin.name };
  const taken = (x: string) => all.some((r) => r !== original && sameName(r.name, x));
  let name = rel.name;
  if (name === '') {
    const cut = (suffix: string) => [...(parent.name + child.name)].slice(0, 64 - suffix.length).join('') + suffix;
    name = cut('');
    for (let i = 1; taken(name); i++) name = cut(String(i));
  } else if (!isValidObjectName(name) || isReservedName(name)) return { ok: false, reason: 'nameInvalid' };
  else if (taken(name)) return { ok: false, reason: 'nameExists' };
  const relation: Relation = { name, parentTable: parent.name, parentFields, childTable: child.name, childFields, enforce: false, cascadeUpdate: false, cascadeDelete: false, joinType: rel.joinType };
  const write = () => {
    const kept = original ? storedProps(db, original.name) : {};
    if (original) db.prepare('DELETE FROM bc_relations WHERE name = ?').run(original.name);
    const { name: _name, ...props } = relation;
    db.prepare('INSERT INTO bc_relations (name, props) VALUES (?, ?)').run(name, JSON.stringify({ ...kept, ...props }));
    return { ok: true as const, relation };
  };
  // the enforced relation this replaces had a FOREIGN KEY (and its cascade) on its child: the child is rebuilt without it, in the same transaction
  return original?.enforce ? withChildren(db, [original.childTable], info, write) : write();
}

/** Deletes a relation; with integrity, its child is rebuilt without the FOREIGN KEY clause. */
export function deleteRelation(db: DatabaseSync, name: string, info: LocaleInfo): OpResult {
  const r = listRelations(db).find((x) => sameName(x.name, name));
  if (!r) throw new Error(`unknown relation: ${name}`);
  return withChildren(db, [r.childTable], info, () => {
    db.prepare('DELETE FROM bc_relations WHERE name = ?').run(r.name);
    return { ok: true as const };
  });
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Positions of the Relations window (bc_meta options.relationsLayout); untrusted file content, invalid entries dropped.
 *  Keyed by table name without a prototype: a table may be named "__proto__" (JSON.parse gives it as an own key). */
export function relationsLayout(db: DatabaseSync): RelationsLayout {
  const raw = readOptions(db).relationsLayout;
  const tables: RelationsLayout['tables'] = Object.create(null);
  if (isObj(raw) && isObj(raw.tables)) {
    for (const [k, v] of Object.entries(raw.tables)) {
      if (isObj(v) && Number.isFinite(v.x) && Number.isFinite(v.y)) tables[k] = { x: v.x as number, y: v.y as number };
    }
  }
  const copies: Record<string, string> = Object.create(null);
  if (isObj(raw) && isObj(raw.copies)) {
    for (const [k, v] of Object.entries(raw.copies)) if (typeof v === 'string' && Object.hasOwn(tables, k)) copies[k] = v;
  }
  return Object.keys(copies).length ? { tables, copies } : { tables };
}

export function saveRelationsLayout(db: DatabaseSync, layout: RelationsLayout): void {
  updateOptions(db, (o) => { o.relationsLayout = layout; });
}
