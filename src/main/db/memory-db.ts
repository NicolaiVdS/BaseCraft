// In-memory copies of linked sources (Access, text, Excel, ODBC) are named shared-cache databases, so the front-end's
// connection can ATTACH one when a query reads several sources (query/attach.ts). Nothing is written to disk.
import { DatabaseSync } from 'node:sqlite';

let next = 0;
const names = new WeakMap<DatabaseSync, string>();

/** A new empty in-memory database that another connection of this process can attach by `memoryUri`. */
export function openMemory(): DatabaseSync {
  const name = `bcmem${process.pid}_${++next}`;
  const db = new DatabaseSync(`file:${name}?mode=memory&cache=shared`);
  names.set(db, name);
  return db;
}

/** The URI that attaches `db`, when it was made by openMemory. */
export const memoryUri = (db: DatabaseSync): string | undefined => {
  const n = names.get(db);
  return n === undefined ? undefined : `file:${n}?mode=memory&cache=shared`;
};
