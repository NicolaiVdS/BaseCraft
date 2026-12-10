// Where the SQL of a connection looks its tables and saved queries up. A query that runs on a linked file's connection (or a lookup read
// on the front-end's) asks the session's catalog, with its links, never the file's own tables alone.
import type { DatabaseSync } from 'node:sqlite';
import type { QueryDb } from './source';

const scopes = new WeakMap<DatabaseSync, () => QueryDb>();
export const setDomainScope = (db: DatabaseSync, scope: () => QueryDb): void => { scopes.set(db, scope); };
export const hasDomainScope = (db: DatabaseSync): boolean => scopes.has(db);
/** What binds for `db`: its session's catalog when one was set, else `db` alone. */
export const scopeOf = (db: DatabaseSync): QueryDb => scopes.get(db)?.() ?? db;
