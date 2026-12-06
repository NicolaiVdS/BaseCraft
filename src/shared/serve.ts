// "Serve on the network" (G8): what the desktop's panel and the main process say to each other.
export type ServeBind = 'local' | 'all';
/** Why a start did not happen (the panel has a sentence for each). */
export type ServeErrorCode = 'noBase' | 'noWhitelist' | 'whitelist' | 'portInUse' | 'contentDisabled' | 'failed';
export interface ServeError { code: ServeErrorCode; /** The whitelist's errors, or the system's message. */ detail: string }
export interface ServeUser { user: string; ip: string; since: number; last: number; tabs: number }
export interface ServeStatus {
  running: boolean;
  port: number;
  bind: ServeBind;
  /** The addresses to give (https://name:port/ ...), empty when stopped. */
  urls: string[];
  /** The certificate's SHA-256 fingerprint (colon-separated), null until the first start. */
  fingerprint: string | null;
  /** The open base can be served at all (a base is open). */
  hasBase: boolean;
  /** The base holds a published whitelist (Publish for web); only the designer's .basecraft can change it from the panel. */
  published: boolean;
  /** A .basecraftr: its whitelist is in the file and cannot be edited here. */
  fixedList: boolean;
  /** Serving, and this PC's names or addresses are not the ones the certificate and the Host check were made for at the start: stop and start again. */
  networkChanged: boolean;
  /** Published tables that are server-linked (see publishedServerTables): the panel warns about them. */
  serverTables: string[];
  users: ServeUser[];
  /** The folder holding the users file, the audit log and the certificate. */
  folder: string;
  error?: ServeError;
}
/** The published tables that are linked to a server (PostgreSQL, SQL Server, ODBC): browsers reach them with this PC's connection, so the server's per-user rules do not apply to them. */
export function publishedServerTables(published: { name: string }[], linked: string[]): string[] {
  const l = new Set(linked.map((n) => n.toLowerCase()));
  return published.map((t) => t.name).filter((n) => l.has(n.toLowerCase()));
}
export interface ServeAccount { name: string; roles: string[]; hasPassword: boolean; disabled: boolean }
export const SERVE_MIN_PASSWORD = 10;
