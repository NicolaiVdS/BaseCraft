import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type AggregateOptions } from 'node:sqlite';
import { BC_ATTACHMENTS_DDL, BC_LINKS_DDL, BC_OBJECTS_DDL, BC_RELATIONS_DDL, BC_RESOURCES_DDL, BC_SOURCES_DDL, MIGRATIONS } from './migrations'; // migrations.ts only imports types from here
import { withTextOrder } from '../../shared/expr/library';
import { fold, SQL_AGGREGATES, SQL_FUNCTIONS } from '../../shared/expr/sql';
import { DOMAIN_FUNCTIONS } from '../../shared/expr/catalog';
import { domainHook } from './domain-hook';
import { inTransaction, notifyOpen } from './tx';
import { gateError, gateTriggers } from './trigger-gate';
import { RawFile } from './raw-pages';
import { readSortOrder } from './sort-order';
import { DEFAULT_NEW_SORT_ORDER, sortKey, type SortOrderId } from '../../shared/sort-orders';
import { registerTick } from './deadline';
import { guardErrors } from './udf-errors';

export const FILE_EXTENSION = '.basecraft';
export const APPLICATION_ID = 0x42435246; // 'BCRF'
export const CURRENT_FORMAT = { major: 1, minor: 5 };

/** Every CREATE TABLE of a new base's bc_* tables, in order (createBaseFile runs them; openPlainSqlite runs them as TEMP). */
export const SYSTEM_DDL: readonly string[] = [
  'CREATE TABLE bc_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE bc_tables (name TEXT PRIMARY KEY COLLATE NOCASE, props TEXT NOT NULL DEFAULT '{}')`,
  `CREATE TABLE bc_fields (table_name TEXT NOT NULL COLLATE NOCASE, field_name TEXT NOT NULL COLLATE NOCASE,
  position INTEGER NOT NULL, props TEXT NOT NULL, PRIMARY KEY (table_name, field_name))`,
  BC_RELATIONS_DDL,
  BC_OBJECTS_DDL,
  BC_SOURCES_DDL,
  BC_LINKS_DDL,
  BC_RESOURCES_DDL,
  BC_ATTACHMENTS_DDL,
];

export interface BaseMeta {
  formatMajor: number;
  formatMinor: number;
  appVersion: string;
  dbUuid: string;
  createdAt: string;
  options: Record<string, unknown>;
}
export interface Migration {
  toMajor: number;
  toMinor: number;
  up(db: DatabaseSync): void;
}
export type BaseFileErrorCode = 'exists' | 'notBasecraft' | 'newerMajor' | 'needsMigration' | 'needsDesigner' | 'cannotOpen' | 'fileMissing' | 'fileInUse' | 'fileDenied' | 'damaged' | 'pathTooLong';
export class BaseFileError extends Error {
  constructor(public code: BaseFileErrorCode, message?: string, public path?: string) {
    super(message ?? code);
    this.name = 'BaseFileError';
  }
}
export interface OpenedBase {
  db: DatabaseSync;
  meta: BaseMeta;
  migrated: boolean;
  backupPath?: string;
}

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'latin1');

/** `order`: the text order to use instead of the file's own (a linked file is read in the order of the database that links it). */
export function registerFunctions(db: DatabaseSync, order: SortOrderId = readSortOrder(db).applied): void {
  // Every function is directOnly: BaseCraft's schema never calls one (its indexes are on plain columns, its CHECKs use SQLite's operators), so a view, a trigger or a CHECK of a received file cannot (schema-code.test.ts).
  guardErrors(db);   // before any function: node:sqlite loses the errors of some (udf-errors.ts)
  // The base's sort order (sort-order.ts): bc_okey is a text's key; bc_skey (queries' ORDER BY) takes it for texts. `legacy` is bc_fold, as bc_skey already is.
  const key = sortKey(order);
  // Every function that may compare texts (compareText) runs with the base's order as the text order.
  const own = <A extends unknown[], R>(fn: (...a: A) => R) => withTextOrder(order, fn);
  db.function('bc_fold', { deterministic: true, directOnly: true }, (x) => (x === null || x === undefined ? null : fold(String(x))));
  // Fonctions des expressions compilées par sql.ts : seulement dans les requêtes générées, jamais dans le schéma.
  for (const [name, { deterministic, fn }] of Object.entries(SQL_FUNCTIONS)) db.function(name, { deterministic, directOnly: true, varargs: true, useBigIntArguments: true }, own(fn));
  if (domainHook.factory) for (const name of DOMAIN_FUNCTIONS) db.function(`bc_fn_${name}`, { deterministic: false, directOnly: true, varargs: true, useBigIntArguments: true }, own(domainHook.factory(db, name)));
  registerTick(db);
  db.function('bc_okey', { deterministic: true, directOnly: true }, (x) => (x === null || x === undefined ? null : key(String(x))));
  const skey = SQL_FUNCTIONS.bc_skey!.fn;   // registered again in every case: a linked file's connection can change its order
  db.function('bc_skey', { deterministic: true, directOnly: true, varargs: true, useBigIntArguments: true }, order === 'legacy' ? own(skey) : (x) => (typeof x === 'string' ? key(x) : skey(x)));
  for (const [name, a] of Object.entries(SQL_AGGREGATES)) {
    db.aggregate(name, { ...a, step: own(a.step), result: own(a.result), directOnly: true, varargs: true, useBigIntArguments: true } as unknown as AggregateOptions);
  }
}

/** Every function registerFunctions adds (the SQL authorizer allows only these, plus count, rank and row_number). */
export const REGISTERED_FUNCTIONS: ReadonlySet<string> = new Set(['bc_fold', 'bc_okey', 'bc_tick', ...Object.keys(SQL_FUNCTIONS), ...Object.keys(SQL_AGGREGATES)]);

/** `sortOrder`: the new base's order (Options › General); absent: the default of a new base. */
export function createBaseFile(filePath: string, appVersion: string, sortOrder: SortOrderId = DEFAULT_NEW_SORT_ORDER): void {
  if (fs.existsSync(filePath)) throw new BaseFileError('exists');
  const db = new DatabaseSync(filePath);
  try {
    db.exec(`PRAGMA application_id=${APPLICATION_ID}`);
    db.exec('BEGIN');
    for (const ddl of SYSTEM_DDL) db.exec(ddl);
    const ins = db.prepare('INSERT INTO bc_meta (key, value) VALUES (?, ?)');
    ins.run('format_major', String(CURRENT_FORMAT.major));
    ins.run('format_minor', String(CURRENT_FORMAT.minor));
    ins.run('app_version', appVersion);
    ins.run('db_uuid', crypto.randomUUID());
    ins.run('created_at', new Date().toISOString());
    ins.run('options', JSON.stringify({ sortOrder }));
    db.exec('COMMIT');
  } catch (e) {
    db.close();
    fs.rmSync(filePath, { force: true });
    throw e;
  }
  db.close();
}

// First 100 bytes: magic + application_id (bytes 68-71, big-endian). No SQLite involved.
function looksLikeBaseCraft(filePath: string): boolean {
  const buf = Buffer.alloc(100);
  const fd = fs.openSync(filePath, 'r');
  try {
    return (
      fs.readSync(fd, buf, 0, 100, 0) === 100 &&
      buf.subarray(0, 16).equals(SQLITE_HEADER) &&
      buf.readUInt32BE(68) === APPLICATION_ID
    );
  } finally {
    fs.closeSync(fd);
  }
}

/** Windows reads a path of 259 characters at most, and SQLite makes files beside the base (-wal, -shm, -journal) whose names are longer: a base
 *  whose path has 248 characters or more, when its open failed, failed for that (Node does not add the `\\?\` prefix that lifts the limit). */
export function pathTooLong(p: string | undefined): boolean {
  return process.platform === 'win32' && !!p && !p.startsWith('\\\\?\\') && p.length >= 248;
}

/** What an open that failed on the disk (or in SQLite) tells the user: the file is not there, another program holds it, or its pages cannot be read (a copy cut short). */
export function openFailureCode(e: unknown): BaseFileErrorCode | null {
  const x = e as NodeJS.ErrnoException & { errcode?: number };
  if (x?.code === 'ENOENT' || x?.code === 'ENOTDIR') return 'fileMissing';
  if (x?.code === 'EBUSY') return 'fileInUse';
  if (x?.code === 'EPERM' || x?.code === 'EACCES') return 'fileDenied';   // access refused by the system: its own message, not « in use »
  const primary = typeof x?.errcode === 'number' ? x.errcode % 256 : 0;
  return primary === 11 || primary === 26 ? 'damaged' : null; // SQLITE_CORRUPT, SQLITE_NOTADB
}

/** Header check only (no SQLite): throws BaseFileError fileMissing, fileInUse, cannotOpen (unreadable) or notBasecraft. */
export function checkBaseFile(filePath: string): void {
  let ok: boolean;
  try {
    ok = looksLikeBaseCraft(filePath);
  } catch (e) {
    throw new BaseFileError(openFailureCode(e) ?? 'cannotOpen', undefined, filePath);
  }
  if (!ok) throw new BaseFileError(headerTorn(filePath) ? 'damaged' : 'notBasecraft', undefined, filePath);
}

/** A file that is not a BaseCraft header but whose pages are: its first page was overwritten. A SQLite file of another program, or a file that
 *  is no database at all, has no table pages behind a missing header. Repair (repair.ts) reads such a file. */
export function headerTorn(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(16);
      if (fs.readSync(fd, head, 0, 16, 0) === 16 && head.equals(SQLITE_HEADER)) return false; // a SQLite file of something else
    } finally { fs.closeSync(fd); }
    const raw = new RawFile(filePath, 4096);
    try {
      let tables = 0;
      for (let n = 2; n <= Math.min(raw.pageCount, 40); n++) if (raw.kind(n) === 0x0d || raw.kind(n) === 0x05) tables++;
      return tables >= 2;
    } finally { raw.close(); }
  } catch { return false; }
}

function readMeta(db: DatabaseSync): BaseMeta {
  const m = new Map<string, string>();
  for (const r of db.prepare('SELECT key, value FROM bc_meta').all() as { key: string; value: string }[]) m.set(r.key, r.value);
  const rawMajor = m.get('format_major') ?? '';
  const rawMinor = m.get('format_minor') ?? '';
  if (!/^\d+$/.test(rawMajor) || !/^\d+$/.test(rawMinor)) throw new Error('bad format version');
  const major = Number(rawMajor);
  const minor = Number(rawMinor);
  return {
    formatMajor: major,
    formatMinor: minor,
    appVersion: m.get('app_version') ?? '',
    dbUuid: m.get('db_uuid') ?? '',
    createdAt: m.get('created_at') ?? '',
    options: JSON.parse(m.get('options') ?? '{}') as Record<string, unknown>,
  };
}

/** bc_meta options (untrusted file content): anything but an object reads as {}. */
export function readOptions(db: DatabaseSync): Record<string, unknown> {
  const row = db.prepare(`SELECT value FROM bc_meta WHERE key = 'options'`).get() as { value: string } | undefined;
  try {
    const o: unknown = JSON.parse(row?.value ?? '{}');
    return o !== null && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Changes the options in place (other keys are kept), atomically. */
export function updateOptions(db: DatabaseSync, fn: (o: Record<string, unknown>) => void): void {
  inTransaction(db, () => {
    const o = readOptions(db);
    fn(o);
    db.prepare(`INSERT INTO bc_meta (key, value) VALUES ('options', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(o));
  });
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
function stamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** Copies the base to `<name>.backup-YYYYMMDD-HHMMSS[-n].basecraft` beside it (never overwriting a file) and returns that path.
 *  Before a format migration and before Compact and Repair (spec 6). */
export function backupCopy(filePath: string, now: Date = new Date()): string {
  const base = path.join(path.dirname(filePath), `${path.basename(filePath, FILE_EXTENSION)}.backup-${stamp(now)}`);
  // A migration retried within the same second (the first one failed) gets its own name; a backup is never overwritten.
  for (let n = 0; ; n++) {
    const backupPath = `${base}${n ? `-${n}` : ''}${FILE_EXTENSION}`;
    try {
      fs.copyFileSync(filePath, backupPath, fs.constants.COPYFILE_EXCL);
      return backupPath;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 99) throw e;
    }
  }
}

/** Test-only: the disk flush of a write connection's commits. A write costs 16 ms with FULL and 1 ms with OFF; the application
 *  always runs FULL. The only callers are tests/vitest-sync-off.ts (every vitest worker) and the data process when main passes
 *  `fastSync` (main sets it only unpackaged, under BASECRAFT_E2E=1): no environment variable reaches this module. A test about
 *  crash safety or the pragma sets 'FULL' back. */
let testSynchronous: 'FULL' | 'OFF' = 'FULL';
export const setTestSynchronous = (v: 'FULL' | 'OFF'): void => { testSynchronous = v; };

/** A value bigger than this cannot be made by an expression (printf width, zeroblob, replace...): the schema code of a received file (an expression index, a generated column) cannot make a statement allocate and fill a gigabyte
 *  (SQLite's own default is 1,000,000,000). The biggest value BaseCraft stores is an attachment, 25 MB. */
export const SQL_LIMITS = { length: 128 * 1024 * 1024 };
/** `opts.migrate` false (a runtime base, which never changes a base's format): a base with a migration pending is refused with
 *  needsDesigner, whatever the mode, before any backup or write. `opts.olderMinorAsIs` (a linked file, which a front-end never
 *  migrates): an older minor of the current major is opened as it is, in either mode, with no migration, no backup and no
 *  app_version stamp; an older major, whose migration a front-end must not run, is refused with needsDesigner as `migrate: false` does. */
export function openBaseFile(
  filePath: string,
  mode: 'write' | 'readOnly',
  appVersion: string,
  opts: { current?: { major: number; minor: number }; migrations?: Migration[]; now?: () => Date; migrate?: boolean; olderMinorAsIs?: boolean } = {},
): OpenedBase {
  const current = opts.current ?? CURRENT_FORMAT;
  const migrations = opts.migrations ?? MIGRATIONS;
  const now = opts.now ?? (() => new Date());

  // 1. header + application_id from raw bytes, before SQLite ever opens the file
  checkBaseFile(filePath);

  // 2. read-only inspection
  const probe = (): BaseMeta => {
    const p = new DatabaseSync(filePath, { readOnly: true });
    try {
      const appId = (p.prepare('PRAGMA application_id').get() as { application_id: number }).application_id;
      if (appId !== APPLICATION_ID) throw new BaseFileError('notBasecraft');
      return readMeta(p);
    } finally {
      p.close();
    }
  };
  const HOT_JOURNAL = 776; // SQLITE_READONLY_ROLLBACK
  let meta: BaseMeta;
  try {
    try {
      meta = probe();
    } catch (e) {
      if (mode !== 'write' || (e as { errcode?: number }).errcode !== HOT_JOURNAL) throw e;
      // crashed base: a write connection lets SQLite roll the hot journal back
      const r = new DatabaseSync(filePath);
      try {
        r.prepare('SELECT count(*) FROM sqlite_master').get();
      } finally {
        r.close();
      }
      meta = probe();
    }
  } catch (e) {
    if (e instanceof BaseFileError) throw e;
    // unreadable bc_meta, bad version, hot journal in readOnly: cannotOpen; a truncated or overwritten file: damaged
    throw new BaseFileError(openFailureCode(e) === 'damaged' ? 'damaged' : 'cannotOpen', undefined, filePath);
  }

  // 3. version check
  if (meta.formatMajor > current.major) throw new BaseFileError('newerMajor');
  const older = meta.formatMajor < current.major || (meta.formatMajor === current.major && meta.formatMinor < current.minor);
  const pending = older
    ? migrations
        .filter((m) => m.toMajor > meta.formatMajor || (m.toMajor === meta.formatMajor && m.toMinor > meta.formatMinor))
        .filter((m) => m.toMajor < current.major || (m.toMajor === current.major && m.toMinor <= current.minor))
        .sort((a, b) => a.toMajor - b.toMajor || a.toMinor - b.toMinor)
    : [];
  if (meta.formatMajor < current.major && !pending.some((m) => m.toMajor === current.major)) {
    throw new BaseFileError('cannotOpen'); // no migration path: never re-stamp without a schema change
  }
  const needsMigration = older && pending.length > 0 && !(opts.olderMinorAsIs && meta.formatMajor === current.major);
  if (needsMigration && (opts.migrate === false || opts.olderMinorAsIs)) throw new BaseFileError('needsDesigner');
  if (needsMigration && mode === 'readOnly') throw new BaseFileError('needsMigration');

  const backupPath = needsMigration ? backupCopy(filePath, now()) : undefined;

  // 4. reopen in requested mode
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(filePath, { readOnly: mode === 'readOnly', timeout: 5000, limits: SQL_LIMITS });
  } catch {
    throw new BaseFileError('cannotOpen');
  }
  try {
    if (mode === 'write') {
      db.exec('PRAGMA journal_mode=DELETE');
      db.exec(`PRAGMA synchronous=${testSynchronous}`);
    }
    db.exec('PRAGMA trusted_schema=OFF');   // a view, trigger or constraint of a received file calls no function that is not safe for it
    db.exec('PRAGMA foreign_keys=ON');
    db.exec('PRAGMA legacy_alter_table=OFF'); // a table rename rewrites the REFERENCES clauses of the other tables
    db.exec('PRAGMA busy_timeout=5000');
    registerFunctions(db);
    if (mode === 'write') { notifyOpen(db); gateTriggers(db, () => false); }   // a trigger of the file never runs for the open's own writes (the session takes the gate over)
    if (needsMigration) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const live = readMeta(db);   // read again under the lock: another process may have migrated the file while this one waited
        if (live.formatMajor > current.major) throw new BaseFileError('newerMajor');
        const below = (major: number, minor: number) => live.formatMajor < major || (live.formatMajor === major && live.formatMinor < minor);
        for (const m of pending) if (below(m.toMajor, m.toMinor)) m.up(db);
        const upd = db.prepare('UPDATE bc_meta SET value = ? WHERE key = ?');
        if (below(current.major, current.minor)) {
          upd.run(String(current.major), 'format_major');
          upd.run(String(current.minor), 'format_minor');
        }
        if (mode === 'write' && meta.appVersion !== appVersion) upd.run(appVersion, 'app_version');
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw gateError(db, e);
      }
      meta = readMeta(db);
    } else if (mode === 'write' && meta.appVersion !== appVersion && !opts.olderMinorAsIs) { // a linked file is never stamped
      try { db.prepare('UPDATE bc_meta SET value = ? WHERE key = ?').run(appVersion, 'app_version'); } catch (e) { if (!/contentDisabled/.test(String(gateError(db, e)))) throw e; }   // the stamp waits when a trigger would fire
      meta = readMeta(db);
    }
  } catch (e) {
    db.close();
    throw e;
  }
  return { db, meta, migrated: needsMigration, backupPath };
}
