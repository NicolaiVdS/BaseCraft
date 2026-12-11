// Connections to the linked files of a front-end (C1 R3, R4, R7): one SQLite connection and one lock per source, opened on first
// use and kept until close. Lives in the data process with the Session: lock observation (R13) is per process.
import { FileDamaged } from './access-guard';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { LinkState } from '../../shared/api';
import { isReservedName } from '../../shared/field-types';
import { localeInfo, type LocaleInfo } from '../../shared/locale-format';
import { APPLICATION_ID, BaseFileError, openBaseFile, registerFunctions, SQL_LIMITS, SYSTEM_DDL } from '../db/file-format';
import { gateTriggers, resyncGate } from '../db/trigger-gate';
import { readSortOrder } from '../db/sort-order';
import { acquireLock, peekLock, releaseIfOurs, takeOverStaleLock, type HeldLock, type LockDeps, type LockInfo, type LockResult } from '../db/lock';
import { detectLocationRisk, type LocationRisk, type RiskProbe } from '../db/location-risk';
import { joinPresence, presenceEntry, sharedRefusal } from '../db/presence';
import { peekStartup } from '../db/startup';
import type MDBReader from 'mdb-reader';
import { inspectAccess, isJet3, loadAccessCache, openAccess } from './access';
import { buildTextCache } from './file-link';
import { odbcCredKey } from '../import/odbc';
import { serverOf } from './network';
import { linkRows, ODBC, resolveSourcePath, sourceRows, type ExcelLinkProps, type LinkRow, type SourceKind } from './store';

/** shared: a data file written in shared mode, through this session's presence entry (C3 R3). */
export interface SourceConn { db: DatabaseSync | null; writable: boolean; state: LinkState; path: string; holder?: LockInfo; stale?: boolean; risk: LocationRisk; shared?: true }
export interface LinkedDeps { frontEnd: string; appVersion: string; sessionId: string; lockDeps?: LockDeps; probe: RiskProbe;
  /** The front-end's content is enabled and is the content approved (its own triggers and those of the linked BaseCraft files are part of it): the gate of the persistent triggers of a linked file. */ contentOk?: () => boolean;
  /** the number and date formats of the text files' values; en-US when the session gives none */ region?: LocaleInfo }

export const isWritable = (p: string): boolean => {
  try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; }
};

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'latin1');
const ZIP_HEADER = Buffer.from('PK\x03\x04', 'latin1');
const ACCESS_HEADERS = ['Standard Jet DB', 'Standard ACE DB'].map((h) => Buffer.from(h, 'latin1')); // at offset 4 (.mdb, .accdb)

/** R7, from the header: a BaseCraft file (its application_id), any other SQLite file, an Access file (C2 R2), else BaseFileError
 *  cannotOpen. The extension is never trusted. */
export function sourceKindOf(p: string): SourceKind {
  const buf = Buffer.alloc(100);
  let n = 0;
  try {
    const fd = fs.openSync(p, 'r');
    try { n = fs.readSync(fd, buf, 0, 100, 0); } finally { fs.closeSync(fd); }
  } catch { throw new BaseFileError('cannotOpen'); }
  if (ACCESS_HEADERS.some((h) => buf.subarray(4, 4 + h.length).equals(h))) return 'access';
  if (n < 100 || !buf.subarray(0, 16).equals(SQLITE_HEADER)) throw new BaseFileError('cannotOpen');
  return buf.readUInt32BE(68) === APPLICATION_ID ? 'basecraft' : 'sqlite';
}

/** An .xlsx or .xlsm file is a zip: it starts with PK\x03\x04 (the extension is never trusted). */
export function isZip(p: string): boolean {
  const buf = Buffer.alloc(4);
  try {
    const fd = fs.openSync(p, 'r');
    try { return fs.readSync(fd, buf, 0, 4, 0) === 4 && buf.equals(ZIP_HEADER); } finally { fs.closeSync(fd); }
  } catch { return false; }
}

/** The bc_* catalog as empty TEMP tables, so tableDesign, readRows and the write layer find it without writing to the file:
 *  every table for a plain SQLite file, the missing ones for an older minor of a BaseCraft file (PF3). */
function tempCatalog(db: DatabaseSync, missingOnly: boolean): void {
  for (const ddl of SYSTEM_DDL) {
    const name = /^CREATE TABLE (\w+)/.exec(ddl)![1];
    if (missingOnly && db.prepare(`SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = ?`).get(name)) continue;
    db.exec(ddl.replace(/^CREATE TABLE /, 'CREATE TEMP TABLE '));
  }
}

/** R7: a SQLite file BaseCraft did not make, used as it is: journal mode, schema and bc_* absence kept (data writes only). */
export function openPlainSqlite(p: string, mode: 'write' | 'readOnly'): DatabaseSync {
  const db = new DatabaseSync(p, { readOnly: mode === 'readOnly', timeout: 5000, limits: SQL_LIMITS });
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    db.exec('PRAGMA foreign_keys=ON');
    db.exec('PRAGMA busy_timeout=5000');
    registerFunctions(db);
    tempCatalog(db, false);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

const STATES: Partial<Record<string, LinkState>> = { newerMajor: 'newerMajor', needsDesigner: 'needsMigration', needsMigration: 'needsMigration' };
/** needsPassword: openAccess's bc:linkUnavailable|needsPassword|<path> (C2 R7). */
const stateOf = (e: unknown): LinkState =>
  (e instanceof BaseFileError && STATES[e.code]) || (e instanceof Error && e.message.startsWith('bc:linkUnavailable|needsPassword|') ? 'needsPassword' : 'cannotOpen');

/** A source file's connection: a linked file is never migrated (PF3): an older minor is used as it is, its missing bc_* tables TEMP. */
function openSource(kind: SourceKind, p: string, mode: 'write' | 'readOnly', appVersion: string): DatabaseSync {
  if (kind === 'sqlite') return openPlainSqlite(p, mode);
  const db = openBaseFile(p, mode, appVersion, { olderMinorAsIs: true }).db;
  try { tempCatalog(db, true); } catch (e) { db.close(); throw e; }
  return db;
}

/** A table of a file to link; an Access table (C2 R6) can have skipped columns, or be unsupported (not linkable). */
export interface SourceTable { name: string; skipped?: string[]; unsupported?: string }

/** R7: a file's kind and its linkable tables (real tables of the main schema, not reserved: no view, no virtual table), read
 *  read-only with no lock, then closed; an Access file's every user table (C2 R6). bc:linkUnavailable|<state>|<path> when it
 *  cannot be linked (needsPassword: a protected Access file opened without its right `password`). */
export function inspectSource(p: string, appVersion: string, password?: string): { kind: SourceKind; tables: SourceTable[] } {
  let db: DatabaseSync;
  let kind: SourceKind;
  try {
    kind = sourceKindOf(p);
    if (kind === 'access') {
      const tables = inspectAccess(openAccess(p, password)).map(({ name, skipped, unsupported }) =>
        ({ name, ...(skipped.length ? { skipped } : {}), ...(unsupported ? { unsupported } : {}) }));
      return { kind, tables };
    }
    db = openSource(kind, p, 'readOnly', appVersion);
  } catch (e) { throw new Error(`bc:linkUnavailable|${/^bc:linkUnavailable\|(file[A-Za-z]+)\|/.exec(e instanceof Error ? e.message : '')?.[1] ?? stateOf(e)}|${p}`); } // the true cause of an Access file that cannot be read (access.ts whyUnreadable) is kept
  try {
    const rows = db.prepare(`SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' ORDER BY bc_fold(name), name`).all() as { name: string }[];
    return { kind, tables: rows.map((r) => r.name).filter((n) => !isReservedName(n)).map((name) => ({ name })) };
  } finally { db.close(); }
}
const samePath = (a: string, b: string) => {
  const k = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return k(a) === k(b);
};

/** The real path (Windows ignores case), the path itself when it is gone: the key of an Access password. */
const realKey = (p: string) => {
  let r: string;
  try { r = fs.realpathSync.native(p); } catch { r = path.resolve(p); }
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/** stamp (C2 R4): sha1 of a copy-source's file size, modification time and linked rows (Access: names; text, Excel: name, remote
 *  and props, so a changed spec rebuilds) when its copy was built. lockBase: the
 *  lock.ts base path of `lock` when it is a presence entry (C3 R2), else the file itself. */
type Entry = SourceConn & { lock?: HeldLock; lockBase?: string; kind: SourceKind | typeof ODBC; stamp?: string };
const COPIES: (SourceKind | typeof ODBC)[] = ['access', 'text', 'excel']; // sources read through an in-memory copy
/** D1: the credential key (RemoteSources' `<scheme>://` form) and the "path" of an ODBC source. */
export const odbcKey = (s: { params?: unknown }): string => { const p = (s.params ?? {}) as Record<string, unknown>; return odbcCredKey(typeof p.connection === 'string' ? p.connection : '', typeof p.user === 'string' ? p.user : ''); };

export class LinkedSources {
  private conns = new Map<string, Entry>();
  private opens = 0;
  /** C2 R7: Access passwords by real path, for this session only: never written, logged or returned. */
  private readonly passwords = new Map<string, string>();
  /** Replaced Access copies, kept open until the next tick() or close(): a caller of this request may still hold one (m1). */
  private retired: DatabaseSync[] = [];
  /** Excel sources whose last build failed: the stamp it failed at (staleExcel does not retry it until the file changes). */
  private readonly failedFile = new Map<string, string>();

  /** The database's content is enabled (Session.setContentEnabled): files on another computer may be opened. */
  private foreign = false;
  constructor(private readonly front: () => DatabaseSync, private readonly deps: LinkedDeps) {}

  allowForeign(on: boolean): void { this.foreign = on; for (const c of this.conns.values()) if (c.db && c.kind === 'basecraft') resyncGate(c.db); }
  private readonly contentOn = (): boolean => (this.deps.contentOk ? this.deps.contentOk() : this.foreign);
  /** A file on another computer than the database's own is not touched (not even to see whether it exists: that already connects to it, with
   *  the user's Windows identity) until the content is enabled. Windows paths only; a mapped drive is a drive. */
  private blocked(p: string): boolean {
    const k = serverOf(p, this.deps.probe.platform);
    return k !== null && !this.foreign && k !== serverOf(this.deps.frontEnd, this.deps.probe.platform);
  }

  /** A linked file is read in the database's own text order, never in the file's (a data file split before 0.9.3 has none: Access sorts by the
   *  database that runs the query). */
  private connect(kind: SourceKind, p: string, mode: 'write' | 'readOnly'): DatabaseSync {
    const db = openSource(kind, p, mode, this.deps.appVersion);
    try { this.ordered(db); } catch (e) { db.close(); throw e; }
    if (kind !== 'sqlite') gateTriggers(db, this.contentOn);   // a BaseCraft file makes no trigger of its own; a plain SQLite file's belong to its program
    return db;
  }
  private ordered(db: DatabaseSync): void { registerFunctions(db, readSortOrder(this.front()).applied); }

  private connectSource(sourceId: string, write: boolean, takeOver: boolean): SourceConn {
    const row = sourceRows(this.front()).find((s) => s.id === sourceId);
    // D1: an ODBC source is loaded by the session (async, with the login): until then the key asks for it (bridge.ts: needsLogin)
    if (row?.kind === ODBC) return { db: null, writable: false, state: 'needsLogin', path: odbcKey(row), risk: 'local' };
    const p = row ? resolveSourcePath(row, this.deps.frontEnd) : '';
    const risk = detectLocationRisk(p, this.deps.probe);
    const failed = (state: LinkState): SourceConn => ({ db: null, writable: false, state, path: p, risk });
    if (!row) return failed('cannotOpen');
    if (this.blocked(p)) return failed('contentDisabled');
    if (row.kind !== 'basecraft' && row.kind !== 'sqlite' && row.kind !== 'access' && row.kind !== 'text' && row.kind !== 'excel') return failed('unsupportedKind');
    const kind = row.kind;
    if (!fs.existsSync(p)) return failed('missingFile');
    // the front-end itself: acquireLock would adopt its lock (same session id), and close() would release it
    if (samePath(p, this.deps.frontEnd)) return failed('cannotOpen');
    // an Excel copy is built by the session (async) and installed by setFileCache: none installed, or a failed build, is cannotOpen
    if (kind === 'excel') return failed('cannotOpen');
    if (kind === 'text') {
      try { return this.connectText(sourceId, p, risk); } catch (e) { return failed(stateOf(e)); }
    }
    try {
      if (sourceKindOf(p) !== kind) return failed('cannotOpen');
    } catch (e) { return failed(stateOf(e)); }
    if (kind === 'access') {
      try { return this.connectAccess(sourceId, p, risk); } catch (e) { return failed(stateOf(e)); }
    }
    if (kind === 'basecraft' && write) {
      let dataFile: boolean;
      try { dataFile = peekStartup(p)?.dataFile === true; } catch (e) { return failed(stateOf(e)); } // busy or unreadable: fail closed
      if (dataFile) return this.connectShared(sourceId, p, risk, takeOver);
    }
    let r: LockResult | null = null;
    if (write) {
      r = acquireLock(p, this.deps.sessionId, this.deps.lockDeps);
      if (r.status === 'heldByOther' && r.stale && takeOver) r = takeOverStaleLock(p, r.info, this.deps.sessionId, this.deps.lockDeps);
      if (r.status === 'acquired' && !isWritable(p)) { r.lock.release(); r = null; }
    }
    const lock = r?.status === 'acquired' ? r.lock : undefined;
    let db: DatabaseSync;
    try {
      // Lock first, then the write open: it rolls a hot journal back (a crashed writer of this file), and refuses an older
      // major or a newer one before writing anything.
      db = this.connect(kind, p, lock ? 'write' : 'readOnly');
    } catch (e) {
      lock?.release();
      return failed(stateOf(e));
    }
    this.opens++;
    const e: Entry = { db, writable: !!lock, state: lock ? 'ok' : 'readOnly', path: p, risk, kind, ...(lock ? { lock } : {}) };
    if (r?.status === 'heldByOther') Object.assign(e, { holder: r.info, stale: r.stale });
    this.conns.set(sourceId, e);
    return e;
  }

  /** C3 R3, R6: every link to a data file from a writable front-end is shared: the entry written before `${p}.lock` is checked
   *  (R5); the designer's exclusive lock (R4) makes it read-only, with its holder (a stale one taken over on Refresh). */
  private connectShared(sourceId: string, p: string, risk: LocationRisk, takeOver: boolean): SourceConn {
    const readOnly = (state: LinkState, extra: Partial<Entry> = {}): SourceConn => {
      let db: DatabaseSync;
      try { db = this.connect('basecraft', p, 'readOnly'); } catch (e) { return { db: null, writable: false, state: stateOf(e), path: p, risk }; }
      this.opens++;
      const e: Entry = { db, writable: false, state, path: p, risk, kind: 'basecraft', ...extra };
      this.conns.set(sourceId, e);
      return e;
    };
    const refusal = sharedRefusal(risk, this.deps.probe.platform);
    if (refusal) return readOnly(refusal); // no entry
    const entry = joinPresence(p, this.deps.sessionId, this.deps.lockDeps);
    if (!entry) return readOnly('readOnly');
    // our own session id: left by this session before a data-process restart (nothing beats it any more): removed
    releaseIfOurs(p, this.deps.sessionId, this.deps.lockDeps);
    let held = peekLock(p, this.deps.lockDeps);
    if (held && held.stale && takeOver) {
      const r = takeOverStaleLock(p, held.info, this.deps.sessionId, this.deps.lockDeps);
      if (r.status === 'acquired') { r.lock.release(); held = null; } else if (r.status === 'heldByOther') held = r;
    }
    if (held) {
      entry.release();
      return readOnly('readOnly', { holder: held.info, stale: held.stale });
    }
    let db: DatabaseSync;
    try { db = this.connect('basecraft', p, 'write'); } catch (e) { // never migrated, never stamped (C1 PF3)
      entry.release();
      return { db: null, writable: false, state: stateOf(e), path: p, risk };
    }
    this.opens++;
    const e: Entry = { db, writable: true, state: 'ok', path: p, risk, kind: 'basecraft', lock: entry, lockBase: presenceEntry(p, this.deps.sessionId), shared: true };
    this.conns.set(sourceId, e);
    return e;
  }

  /** C2 R4: the stamp of the copy a source's file and linked rows give now, and its links. */
  private stampOf(sourceId: string, p: string, kind: SourceKind): { stamp: string; links: LinkRow[]; names: string[] } {
    const st = fs.statSync(p);
    const links = linkRows(this.front()).filter((l) => l.sourceId === sourceId);
    const names = links.map((l) => l.remote);
    const rows = kind === 'access' ? names : links.map((l) => [l.name, l.remote, l.file ?? null]);
    return { stamp: createHash('sha1').update(JSON.stringify([st.size, st.mtimeMs, rows])).digest('hex'), links, names };
  }

  /** A text source is an in-memory copy of its file's tables, like an Access one (bc:fileTooLarge, bc:linkUnavailable: thrown,
   *  so cannotOpen). */
  private connectText(sourceId: string, p: string, risk: LocationRisk): Entry {
    const { stamp, links } = this.stampOf(sourceId, p, 'text'); // before the read: a save during it is seen by the next use
    const db = buildTextCache(p, links.map((l) => ({ name: l.name, props: (l.file && 'text' in l.file ? l.file.text : undefined) as never })),
      this.deps.region ?? localeInfo('en-US'));
    this.ordered(db);
    const e: Entry = { db, writable: false, state: 'ok', path: p, risk, kind: 'text', stamp };
    this.opens++;
    this.conns.set(sourceId, e);
    return e;
  }

  /** C2 R3: an Access source is an in-memory copy of its linked tables (query_only): never writable, no lock, nothing written
   *  beside the file. Throws when it cannot be read; a linked name gone from the file is missingTable (where()). */
  private connectAccess(sourceId: string, p: string, risk: LocationRisk): Entry {
    const { stamp, names } = this.stampOf(sourceId, p, 'access'); // before the read: a save during it is seen by the next use
    const r = openAccess(p, this.passwords.get(realKey(p))); // its errors carry the path only, never the password
    let db: DatabaseSync;
    try { ({ db } = loadAccessCache(r, names)); } catch (e) { console.error(e); throw e instanceof FileDamaged ? new Error(`bc:linkUnavailable|fileDamaged|${p}`) : e; } // m3: cannotOpen, with a trace; a damaged file is said so
    this.ordered(db);
    const e: Entry = { db, writable: false, state: 'ok', path: p, risk, kind: 'access', stamp };
    this.opens++; // a new copy: dataVersions() changes, so cached totals and snapshots go
    this.conns.set(sourceId, e);
    return e;
  }
  private fresh(sourceId: string, c: Entry): boolean {
    try { return this.stampOf(sourceId, c.path, c.kind as SourceKind).stamp === c.stamp; } catch { return false; }
  }

  /** Opened once and cached; never throws (state says why; a failure is not cached: the next use tries again). `write`: try the
   *  lock; false: read-only, no lock. A cached source whose file is gone (renamed or deleted under it) is closed and reported.
   *  An Access or text source whose file or linked rows changed is rebuilt (C2 R4; ponytail: one stat per use, a minimum interval if a
   *  share makes it slow); the old copy is retired, not closed: this request may still be reading it. */
  open(sourceId: string, write: boolean): SourceConn {
    const c = this.conns.get(sourceId);
    const valid = (e: Entry) => e.kind === ODBC || (!this.blocked(e.path) && fs.existsSync(e.path) && (e.kind === 'excel' ? isZip(e.path) : e.kind === 'access' || e.kind === 'text' ? this.fresh(sourceId, e) : true));
    if (c && valid(c)) return c;   // the gate follows the content state and the file's triggers
    if (c && COPIES.includes(c.kind)) {
      this.conns.delete(sourceId);
      if (c.db) this.retired.push(c.db);
    } else if (c) this.drop(sourceId);
    return this.connectSource(sourceId, write, false);
  }

  /** D1: `db` (an in-memory copy of the source's tables, query_only) becomes the ODBC source's connection; the old copy is retired. */
  setOdbc(sourceId: string, db: DatabaseSync): void {
    const old = this.conns.get(sourceId);
    if (old?.db) this.retired.push(old.db);
    this.opens++;
    this.conns.set(sourceId, { db, writable: false, state: 'ok', path: odbcKey(sourceRows(this.front()).find((x) => x.id === sourceId) ?? {}), risk: 'local', kind: ODBC });
  }

  /** The Excel sources the front-end links whose installed copy is not the one the file and the links give now (or has none, and
   *  did not fail at this stamp): the session builds them (async) and installs them with setFileCache / failFileCache. A missing
   *  file, or one that is no zip, is left out: open reports it. */
  staleExcel(): { sourceId: string; path: string; links: { name: string; remote: string; props: ExcelLinkProps }[]; stamp: string }[] {
    const out: ReturnType<LinkedSources['staleExcel']> = [];
    for (const s of sourceRows(this.front())) {
      if (s.kind !== 'excel') continue;
      const p = resolveSourcePath(s, this.deps.frontEnd);
      if (this.blocked(p) || !isZip(p)) continue;
      let r: ReturnType<LinkedSources['stampOf']>;
      try { r = this.stampOf(s.id, p, 'excel'); } catch { continue; }
      if (!r.links.length || this.conns.get(s.id)?.stamp === r.stamp || this.failedFile.get(s.id) === r.stamp) continue;
      const links = r.links.flatMap((l) => (l.file && 'excel' in l.file ? [{ name: l.name, remote: l.remote, props: l.file.excel }] : []));
      out.push({ sourceId: s.id, path: p, links, stamp: r.stamp });
    }
    return out;
  }

  /** The built copy of an Excel source (query_only, in memory): like setOdbc, the old copy is retired. */
  setFileCache(sourceId: string, db: DatabaseSync, stamp: string): void {
    const row = sourceRows(this.front()).find((s) => s.id === sourceId);
    const old = this.conns.get(sourceId);
    if (old?.db) this.retired.push(old.db);
    this.failedFile.delete(sourceId);
    this.opens++;
    const p = row ? resolveSourcePath(row, this.deps.frontEnd) : '';
    this.conns.set(sourceId, { db, writable: false, state: 'ok', path: p, risk: detectLocationRisk(p, this.deps.probe), kind: 'excel', stamp });
  }

  /** A failed build at `stamp`: not retried until the file or the links change; open reports cannotOpen. */
  failFileCache(sourceId: string, stamp: string): void {
    const old = this.conns.get(sourceId);
    if (old?.db) this.retired.push(old.db);
    this.conns.delete(sourceId);
    this.failedFile.set(sourceId, stamp);
  }

  /** C2 R7: `password` kept for the session when the Access file at `p` accepts it (true), false when it refuses it. `p` must be
   *  an Access source of the front-end or `picked` (the file the link dialog returned), else bc:invalidArgument. */
  unlockAccess(p: string, password: string, picked: boolean): boolean {
    const isSource = sourceRows(this.front()).some((s) => s.kind === 'access' && samePath(resolveSourcePath(s, this.deps.frontEnd), p));
    if (!picked && !isSource) throw new Error('bc:invalidArgument');
    try { openAccess(p, password); } catch (e) {
      if (stateOf(e) === 'needsPassword') return false;
      throw e;
    }
    this.passwords.set(realKey(p), password);
    return true;
  }

  /** The reader of the Access file `p`, opened with this session's password for it (bc:linkUnavailable|needsPassword|<p> without). */
  accessReader(p: string): { r: MDBReader; jet3: boolean } {
    const r = openAccess(p, this.passwords.get(realKey(p)));
    return { r, jet3: isJet3(r) };
  }

  /** This session's password for the Access file `p`, for the export script's stdin (batch E2); never returned to the renderer. */
  accessPassword(p: string): string | undefined {
    return this.passwords.get(realKey(p));
  }

  /** inspectSource with this session's password for `p` (C2 R7). */
  inspect(p: string): { kind: SourceKind; tables: SourceTable[] } {
    return inspectSource(p, this.deps.appVersion, this.passwords.get(realKey(p)));
  }

  /** Close, then open; takes a stale lock over (R4: the user's Refresh is the confirmation). An Access copy is rebuilt. */
  refresh(sourceId: string, write: boolean): SourceConn {
    this.failedFile.delete(sourceId);
    this.drop(sourceId);
    return this.connectSource(sourceId, write, true);
  }

  /** Closes a source (its lock released); its next use opens it again. */
  drop(sourceId: string): void {
    const c = this.conns.get(sourceId);
    if (!c) return;
    this.conns.delete(sourceId);
    try { c.db?.close(); } catch { /* already unusable */ } finally { c.lock?.release(); }
  }

  /** Heartbeats; a lost lock makes that source read-only (reopened so, with its holder). True when a lock was lost. A presence
   *  entry is written again first (C3 R2, as Session.beat()): a transient share error does not leave the link read-only. */
  tick(): boolean {
    this.closeRetired();
    let lost = false;
    for (const [id, c] of this.conns) {
      if (!c.lock || c.lock.heartbeat() === 'ok' || (c.lockBase && this.rejoin(c))) continue;
      lost = true;
      try { c.db?.close(); } catch { /* already unusable */ }
      let db: DatabaseSync | null = null; // c.kind: only a file with a lock gets here, never ODBC
      try { db = this.connect(c.kind as SourceKind, c.path, 'readOnly'); } catch (e) { console.error(e); }
      const v = peekLock(c.path, this.deps.lockDeps);
      const next: Entry = { db, writable: false, state: db ? 'readOnly' : 'cannotOpen', path: c.path, risk: c.risk, kind: c.kind };
      if (v) Object.assign(next, { holder: v.info, stale: v.stale });
      if (db) { this.conns.set(id, next); this.opens++; } // a new connection: dataVersions() changes
      else this.conns.delete(id);
    }
    return lost;
  }

  /** R2, R5: the entry released (only if still ours), written again, then the exclusive lock checked; held by another session
   *  (the designer's structure change while this entry was gone): the new entry released, false. */
  private rejoin(c: Entry): boolean {
    c.lock!.release();
    const entry = joinPresence(c.path, this.deps.sessionId, this.deps.lockDeps);
    if (!entry) return false;
    if (!peekLock(c.path, this.deps.lockDeps)) { c.lock = entry; return true; }
    entry.release();
    return false;
  }

  heldLockPaths(): string[] { return [...this.conns.values()].filter((c) => c.lock).map((c) => c.lockBase ?? c.path); }

  /** The count of connections opened, then PRAGMA data_version of each open one: another process's commit, or a new connection,
   *  changes the list. */
  dataVersions(): number[] {
    const out = [this.opens];
    for (const c of this.conns.values()) if (c.db) out.push((c.db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version);
    return out;
  }

  /** PRAGMA data_version of each open source by id (a source opened later has no entry before: opening one is not a change of the data). */
  versionsById(): Map<string, number> {
    const out = new Map<string, number>();
    for (const [id, c] of this.conns) if (c.db) out.set(id, (c.db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version);
    return out;
  }

  /** A linked BaseCraft or SQLite file with a connection of its own, open (not an in-memory copy of text, Excel, Access or ODBC rows, nor a server). */
  isFile(sourceId: string): boolean {
    const c = this.conns.get(sourceId);
    return !!c?.db && (c.kind === 'basecraft' || c.kind === 'sqlite');
  }

  /** What this session did itself to each open linked file: its total_changes() and whether a transaction is open on it. A connection's own writes move
   *  neither its PRAGMA data_version nor the front-end's counters: without this, a read in the middle of a write into a link (an insertMany, a transaction
   *  held open on the link) is kept under a sequence that the write does not move again. Files only: a copy is rebuilt (opens), never written. */
  ownChanges(): string[] {
    const out: string[] = [];
    for (const c of this.conns.values()) if (c.db && (c.kind === 'basecraft' || c.kind === 'sqlite')) out.push(`${(c.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n}/${c.db.isTransaction}`);
    return out;
  }

  private closeRetired(): void {
    for (const db of this.retired.splice(0)) try { db.close(); } catch { /* already unusable */ }
  }

  close(): void {
    for (const id of [...this.conns.keys()]) this.drop(id);
    this.closeRetired();
  }
}
