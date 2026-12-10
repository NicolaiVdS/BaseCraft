// Temp key tables of the joins ON text = text (compile.ts). SQLite cannot index a bc_* comparison, and Access finds such a
// row through the field's index: `temp."bcx_key_[table,field]"` holds, for each row of the table, its rowid and the comparison
// key of the field (bc_gkey: texts compareText finds equal share it), indexed by key. A temp table: nothing is written to the
// base's file, whose schema holds no bc_* function (any SQLite tool reads it), and each connection has its own.
import type { DatabaseSync } from 'node:sqlite';
import { quoteIdent } from '../../shared/field-types';
import { attachedStamp } from './attach';

/** Reserved (isReservedName): a temp table hides a main one of its name, and no user table takes this one. */
const PREFIX = 'bcx_key_';
/** The temp key table of `field` of `table`. Its name says what it holds: authorizedPrepare builds it from the statement alone. */
export const textKeyTable = (table: string, field: string, schema?: string): string => `${PREFIX}${JSON.stringify(schema === undefined ? [table, field] : [table, field, schema])}`;

/** A key table as compile.ts names it (quoteIdent); a lone `"` followed by a letter never sits inside another quoted name. */
const REF = /temp\."(bcx_key_(?:[^"]|"")*)"/g;
/** Rows this module wrote to temp tables, by connection: total_changes() counts them as it counts a write to the base. */
const own = new WeakMap<DatabaseSync, number>();
const one = (db: DatabaseSync, sql: string): number => Number(Object.values(db.prepare(sql).get() as Record<string, unknown>)[0]);

/**
 * Builds, or builds again, the temp key tables `sql` names; returns their names (the statement may read them). `isTable`: a
 * table the statement may read. A key table is good until something is written: by this connection (total_changes), by
 * another one (PRAGMA data_version) or to the schema (schema_version: a table dropped and made again). Its stamp is kept in
 * a temp table too, so a rolled back transaction takes both away.
 * ponytail: any write (a union's temp snapshot too) makes every key table be built again at its next use (about 125 ms a
 * field for 170,000 rows); a stamp per table, or temp triggers that keep the keys, if that ever shows.
 */
export function ensureTextKeys(db: DatabaseSync, sql: string, isTable: (name: string, schema?: string) => boolean): Set<string> {
  const names = new Set<string>();
  for (const m of sql.matchAll(REF)) names.add(m[1]!.replace(/""/g, '"'));
  if (!names.size) return names;
  const queryOnly = one(db, 'PRAGMA query_only') === 1; // an in-memory copy of a link: it refuses temp tables too
  if (queryOnly) db.exec('PRAGMA query_only=OFF');
  const before = one(db, 'SELECT total_changes()');
  try {
    const stamp = `${one(db, 'PRAGMA data_version')}:${one(db, 'PRAGMA schema_version')}:${before - (own.get(db) ?? 0)}`;
    db.exec('CREATE TEMP TABLE IF NOT EXISTS bcx_keys (name TEXT PRIMARY KEY, stamp TEXT NOT NULL)');
    const known = db.prepare('SELECT stamp FROM temp.bcx_keys WHERE name = ?');
    for (const name of names) {
      let pair: unknown;
      try { pair = JSON.parse(name.slice(PREFIX.length)); } catch { throw new Error('bc:invalidQuery'); }
      const [table, field, schema] = Array.isArray(pair) ? (pair as unknown[]) : [];
      if (typeof table !== 'string' || typeof field !== 'string' || (schema !== undefined && typeof schema !== 'string') || !isTable(table, schema as string | undefined)) throw new Error('bc:invalidQuery');
      // a table of another source attached to this connection (a query over several sources): its own version stamps its key table
      const mine = schema === undefined ? stamp : attachedStamp(db, schema);
      if ((known.get(name) as { stamp: string } | undefined)?.stamp === mine) continue;
      const t = `temp.${quoteIdent(name)}`;
      db.exec(`DROP TABLE IF EXISTS ${t}; CREATE TABLE ${t} (rid INTEGER PRIMARY KEY, k)`);
      db.exec(`INSERT INTO ${t} SELECT rowid, bc_gkey(${quoteIdent(field)}) FROM ${quoteIdent(schema ?? 'main')}.${quoteIdent(table)}`);
      db.exec(`CREATE INDEX temp.${quoteIdent(`${name}.k`)} ON ${quoteIdent(name)} (k)`);
      db.prepare('INSERT OR REPLACE INTO temp.bcx_keys (name, stamp) VALUES (?, ?)').run(name, mine);
    }
  } finally {
    own.set(db, (own.get(db) ?? 0) + one(db, 'SELECT total_changes()') - before);
    if (queryOnly) db.exec('PRAGMA query_only=ON');
  }
  return names;
}
