// A query that reads several sources runs on the front-end's connection with the other sources attached (decision 1 of
// docs/superpowers/specs/2026-12-08-queries-over-several-sources.md). Only code here attaches, from sources the front-end stores and
// LinkedSources.open has judged: nothing a query says can name a file (the authorizer denies ATTACH, the parser has none).
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { QueryBindError } from '../../shared/query/bind';
import { memoryUri } from '../db/memory-db';

/** SQLite's own limit (SQLITE_MAX_ATTACHED, `PRAGMA compile_options`). */
export const MAX_ATTACHED = 10;
/** The schema a source is attached under: its id is a UUID the front-end stored. */
export const schemaOf = (sourceId: string): string => `bcs_${sourceId.replace(/[^0-9A-Za-z]/g, '')}`;

/** `file:` URI of a database file, read only (`\host\share\f` as `file:////host/share/f`, as SQLite wants it). */
export function fileUri(p: string): string {
  const u = pathToFileURL(p);
  const unc = u.hostname !== '' ? `//${u.hostname}${u.pathname}` : u.pathname;
  return `file:${unc.startsWith('//') ? '//' + unc : unc}?mode=ro`;
}

export interface AttachSpec { source: string; db: DatabaseSync; path: string }

/** What each connection has attached: schema -> the URI it holds, oldest use first. */
const attached = new WeakMap<DatabaseSync, Map<string, { uri: string; file?: string }>>();

/** The URI a schema of `db` was attached from (its key table's stamp). */
export function attachedStamp(db: DatabaseSync, schema: string): string {
  const a = attached.get(db)?.get(schema);
  if (!a) return `none${Math.random()}`;
  if (a.file === undefined) return a.uri;   // a copy in memory never changes: a new copy has another name
  // a file: what its commits change (a re-attached schema starts its own data_version over): the change counter of its header (rollback journal), size and time
  try {
    const mode = (db.prepare(`PRAGMA "${schema}".journal_mode`).get() as { journal_mode: string }).journal_mode;
    if (mode === 'wal') return `wal${Math.random()}`;   // a WAL file's header does not move at a commit: never trusted
    const fd = fs.openSync(a.file, 'r');
    try {
      const head = Buffer.alloc(100);
      fs.readSync(fd, head, 0, 100, 0);
      const st = fs.fstatSync(fd);
      return `${a.uri}:${head.readUInt32BE(24)}:${st.size}:${st.mtimeMs}`;
    } finally { fs.closeSync(fd); }
  } catch { return `unreadable${Math.random()}`; }
}

/** The schemas now attached to `db` by this module (the authorizer reads from these only). */
export const attachedSchemas = (db: DatabaseSync): string[] => [...(attached.get(db)?.keys() ?? [])];

/** Attaches each source of `specs` to `front` (one that is attached already to the same database stays; one whose database was
 *  replaced (a copy built again) is attached again). More than MAX_ATTACHED at once: bc:queryBind|tooManySources|10; the schemas
 *  of other sources are detached when room is needed. */
export function attachSources(front: DatabaseSync, specs: AttachSpec[]): void {
  if (specs.length > MAX_ATTACHED) throw new QueryBindError('tooManySources', String(MAX_ATTACHED));
  const held = attached.get(front) ?? new Map<string, { uri: string; file?: string }>();
  attached.set(front, held);
  const wanted = new Set(specs.map((s) => schemaOf(s.source)));
  for (const s of specs) {
    const schema = schemaOf(s.source);
    const uri = memoryUri(s.db) ?? fileUri(s.path);
    const now = held.get(schema);
    if (now?.uri === uri) { held.delete(schema); held.set(schema, now); continue; }   // used last
    if (now !== undefined) { front.exec(`DETACH DATABASE "${schema}"`); held.delete(schema); }
    for (const [other] of held) {
      if (held.size < MAX_ATTACHED) break;
      if (wanted.has(other)) continue;
      front.exec(`DETACH DATABASE "${other}"`);
      held.delete(other);
    }
    front.prepare(`ATTACH DATABASE ? AS "${schema}"`).run(uri);
    held.set(schema, { uri, ...(memoryUri(s.db) === undefined ? { file: s.path } : {}) });
  }
}

/** Detaches what `attachSources` attached: BEGIN IMMEDIATE on this connection would start a write transaction on every attached file and the file's own connection could not commit. */
export function detachAll(front: DatabaseSync): void {
  const held = attached.get(front);
  for (const schema of held?.keys() ?? []) front.exec(`DETACH DATABASE "${schema}"`);
  held?.clear();
}
