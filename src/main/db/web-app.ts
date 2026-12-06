// The web whitelist in the base (bc_meta, options.webApp). The desktop writes it ("Publish for web"); the server reads it at start.
import { DatabaseSync } from 'node:sqlite';
import { parseWebApp, type WebApp } from '../../shared/web-app';
import { checkBaseFile, readOptions, updateOptions } from './file-format';

/** The stored whitelist, or null when the base has none. Throws on one that does not read exactly (fail closed). */
export function webAppOptions(db: DatabaseSync): WebApp | null {
  const raw = readOptions(db).webApp;
  return raw === undefined ? null : parseWebApp(raw);
}
export function saveWebApp(db: DatabaseSync, app: WebApp): void {
  const checked = parseWebApp(app);
  updateOptions(db, (o) => { o.webApp = checked; });
}
/** The server's read of a published file: a short read-only connection. */
export function peekWebApp(path: string): WebApp | null {
  checkBaseFile(path);
  const db = new DatabaseSync(path, { readOnly: true });
  try { return webAppOptions(db); } finally { db.close(); }
}
