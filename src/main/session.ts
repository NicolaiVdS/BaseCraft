// Une base ouverte = fichier + verrou d'écriture + mode lecture seule.
// Elle vit dans le processus de données (db-host/host.ts, un utilityProcess) : le processus principal l'appelle par
// db-host/client.ts, une file par session, chaque méthode devenant asynchrone.
import { webDataFile } from './db/web-data-file';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  ActionResult, AutoCorrectReport, ConvertTexts, InsertManyResult, UpdateManyAnswer, PropertyItem, PropertyUpdate, CascadeChild, CompactResult, DeleteResult, QueryRef, RunActionOptions, FieldFilter, LinkFileInfo, LinkInfo, LinkPick, LinkResult, LinkState, LogLabels, LookupData, NameChange, ObjectKind, ObjectSummary, ObjRef, OpResult, Relation,
  RelationResult, RelationsLayout, RenameResult, RowRef, SaveTableRequest, SaveTableResult, ServerLinkInfo, SessionState, SplitResult,
} from '../shared/api';
import type { RecordSourceRef, SourceField, SourceInfo, SourcePage, SourcePageRequest, SourceSaveRequest, SourceSaveResult } from '../shared/record-source';
import type { CellInput, SqlValue } from '../shared/coerce';
import { defaultProps, foldName, isCalculated, isValidObjectName, isReservedName, lookupOf, quoteIdent, sameName, serverComputed, shownColumns, validateDesign, type FieldDef, type FieldProps, type TableDesign } from '../shared/field-types';
import { sanitizeTableName, uniqueName, type ImportField, type ImportPlan, type ImportProgress, type ImportResult, type ImportSpec, type TextPreview } from '../shared/import-text';
import type { OdbcRequest } from '../shared/odbc';
import { CACHE_TEXTS, connectionString, defaultRunner, importOdbcTable, linkConnection, odbcCredKey, odbcLabel, odbcNativeResult, splitPassword, type OdbcRunner, type OdbcTable } from './import/odbc';
import { unreadableOf } from './connectors/lost';
import type { MigrateRequest, MigrateResult, ServerImportResult } from '../shared/migrate';
import { localeInfo, type LocaleInfo } from '../shared/locale-format';
import type MDBReader from 'mdb-reader';
import { alterTable } from './db/alter';
import { applyAutoCorrect, applyPropertyUpdates } from './db/autocorrect';
import { planAutoCorrect, propertyTargets, type AutoCorrectPlan, type AutoCorrectWorld } from '../shared/autocorrect/plan';
import { saveTableChanges } from '../shared/autocorrect/sql';
import { applyTextKeys, moveTextKeys, purgeTextKeys, restampTextKeys, settleTextKeys, trustNextOpening, takeKeyNotices } from './db/text-keys';
import { compactBase, resetAutoNumbers, vacuumInto, type CopyDeps } from './db/copy-file';
import { backupCopy, BaseFileError, createBaseFile, openBaseFile } from './db/file-format';
import { gateTriggers, resyncGate } from './db/trigger-gate';
import { navForget } from './db/navigation';
import { clearThemeOverrides, copyObject, deleteObject, getObject, listObjects, renameObject, saveObject, setObjectDescription } from './db/objects';
import { acquireLock, peekLock, takeOverStaleLock, type HeldLock, type LockDeps, type LockInfo } from './db/lock';
import { detectLocationRisk, type LocationRisk, type RiskProbe } from './db/location-risk';
import { acquireExclusive, dataFileInUse, joinPresence, othersPresent, presenceEntry, sharedRefusal, type ExclusiveResult, type PresenceDeps } from './db/presence';
import { capped } from './db/read-cap';
import { aggregateRows, countRows, fieldListRows, LOOKUP_MAX, lookupRows, NO_LIST, readRowIds, readRows, readRowsByKey, readRowsByRowid, sourceListRows, type PageRequest, type RowPage } from './db/rows';
import {
  cascadeChildren, createTable, DanglingKeyError, DesignValidationError, dataDesign, dropTable, hasRealRowid, isQueryName, isTableName, listTables, NameExistsError, reconcile, renameTable,
  getDataMacros, sanitizeStoredProps, setColumnWidths, setDataMacros, setSheetLayout, setTableDescription, systemTableDesign, tableDesign, tableNames, usableProps, ViewBrokenError, type TableSummary,
} from './db/schema';
import { multiColumnsOf, multiFieldsOf } from './db/multi-columns';
import { keyFilters } from '../shared/multi-values';
import { splitDatabase } from './db/split';
import { importTables } from './migrate/import';
import { importAccess } from './import/access-import';
import { hasAccess, readAccessExport, readExportDesigns, readExportMacros, readExportModules, readExportQueries, runAccessExport } from './import/access-export';
import { readSavedQueries } from './import/access-saved-queries';
import { readFileStructure } from './import/access-file-structure';
import { readDesignBlobs } from './import/access-design-blobs';
import { readMacroBlobs } from './import/access-macro-blobs';
import { readVbaStorage } from './import/access-vba-storage';
import type { AccessExport, ExportDesign, ExportMacro, ExportModule, ExportQuery, FileReadFailure } from '../shared/access-export';
import type { AccessImportInfo, AccessImportResult, AccessStructureSource } from '../shared/access-import';
import { copyRows, deleteRowsWithMacros, insertRow, updateRow, type RowWriteResult } from './db/write-layer';
import { beginScriptTransaction, commitScriptTransaction, inTransaction, inTransactionAsync, notifyRollback, rollbackScriptTransaction, setWriteHook } from './db/tx';
import { MAX_SCRIPT_TRANSACTION_DEPTH, SCRIPT_TRANSACTION_LIMIT_MS, UPDATE_MANY_MS } from '../shared/api';
import { countViolations } from './db/rules';
import { deleteRelation, listRelations, relationsLayout, saveLinkedRelation, saveRelation, saveRelationsLayout } from './db/relations';
import { baseTheme, saveBaseTheme } from './db/theme';
import { attachmentNames, addAttachments, facesOf, purgeOrphanSets, getAttachment, listAttachments, previewAttachment, removeAttachment, type AttachmentInfo } from './db/attachments';
import type { AttachmentFace } from '../shared/attachments';
import { addResource, getResources, listResources, removeResource, replaceResource, type ResourceInfo } from './db/resources';
import type { Theme } from '../shared/design/theme';
import { navOptions, saveNavOptions } from './db/navigation';
import type { NavOptions } from '../shared/nav-view';
import { applyPendingSortOrder, readSortOrder, restoreSortOrder, setPendingSortOrder, type SortOrderState } from './db/sort-order';
import type { SortOrderId } from '../shared/sort-orders';
import { peekStartup, saveStartupOptions, startupOptions } from './db/startup';
import type { StartupOptions } from '../shared/startup';
import { saveWebApp, webAppOptions } from './db/web-app';
import type { WebApp } from '../shared/web-app';
import type { SheetLayout } from '../shared/sheet-layout';
import { writeTextExport } from './exchange/export-text';
import { writeExcelExport } from './exchange/export-excel';
import { writeMarkupExport } from './exchange/export-markup';
import { writeRtfExport } from './exchange/export-rtf';
import { writeDbfExport } from './exchange/export-dbf';
import { runServerExport } from './migrate/export';
import { deleteSavedExport, deleteSavedImport, loadSavedExports, loadSavedImports, saveSavedExport, saveSavedImport } from './exchange/saved';
import { EXCEL_SPEC, type ExcelPreview, type ExportResult, type ExportSource, type ExportWarnings, type ExportTextSpec, type SavedExport, type SavedImport, type ServerExportRequest, type ServerExportResult } from '../shared/exchange';
import { deleteSpec, loadSpecs, saveSpec } from './import/specs';
import { previewText, runImport, type ImportTexts } from './import/text-import';
import { checkSheetWidth, excelSource, previewExcel, readSheet } from './exchange/excel-read';
import { sniffEncoding } from './import/text-parse';
import { buildExcelCache, buildTextCache } from './links/file-link';
import { remoteExpandCrosstab } from './query/crosstab';
import { checkQueryDefinition, queryCatalog, describeQuerySource, pageQuerySource, compile, paramValues, resolve, run as runSql, sourceHasValue, tableOfSource, type QueryConn, type QueryCtx } from './query/source';
import { isMixed, LOCAL_SOURCE, QueryBindError, sourcesOf, toSourceInfo, type BoundQuery } from '../shared/query/bind';
import { attachSources, detachAll, type AttachSpec } from './query/attach';
import { materializeServers, serverSourcesOf } from './query/materialize';
import { hasDomainScope, setDomainScope } from './query/scope';
import { compileAction } from './query/compile';
import { bindQuery } from '../shared/query/bind';
import type { Expr } from '../shared/expr/ast';
import type { SqlOut } from '../shared/expr/sql';
import type { PassThroughProps } from '../shared/query/ast';
import { parseQueryDefinition, passThroughOf } from '../shared/query/definition';
import { loadSnapshot, passThroughServers, PT_TABLE, runNative, snapshotDesign } from './query/pass-through';
import { autoLookup, saveSourceRow } from './query/join-write';
import { keylessRow } from '../shared/record-source';
import { actionCount, runAction } from './query/action';
import { MAX_PAGE_ROWS } from './ipc-validate';
import { activeContent, linkedStamp, type ActiveContent } from './db/active-content';
import { copyObjects, listingOf, needsOf } from './db/copy-objects';
import { withSource, withTarget } from './db/copy-source';
import type { CopyListing, CopyNeed, CopyOptions, CopyResult, CopySelection } from '../shared/copy-objects';
import { isWritable, isZip, LinkedSources, sourceKindOf, type SourceConn } from './links/connections';
import {
  addFileLinks, addLinks, addServerLinks, findLink, ODBC, isLinkName, linkRows, relinkFileRows, relinkRows, patchLinkMeta, relinkServerRows, removeLink, resolveSourcePath, setLinkDescription, setServerDesign, serverSourceFor, sourceRows,
  type ExcelLinkProps, type LinkRow, type SourceRow, type TextLinkProps,
} from './links/store';
import { CONNECTORS, isServerKind, type ConnectorRegistry } from './connectors/registry';
import { odbcConnector } from './connectors/odbc';
import { linkedAs, type Connection, type Connector, type NativeResult, type RemoteTable, type ServerKind } from './connectors/connector';
import { isLost, RemoteSources } from './connectors/remote-sources';
import {
  degradedSource, fieldNames, remoteAutoLookup, remoteDelete, remoteHasValue, remoteInsert, remotePageSource, remoteSaveSource, remoteTableRef, remoteUpdate, rowSourceOf,
  type RemoteCtx,
} from './connectors/remote-data';
import { remoteActionCount, remoteRunAction } from './connectors/remote-action';
import { inspectAccess } from './links/access';
import { FileDamaged, takeUnread } from './links/access-guard';
import { accessLinkedTables, isAttachmentTable } from './import/access-links';
import { META_KEYS, withMetadata } from './links/meta';
import { refusedQueries, relinkData, runMigration, runMigrationFiles, switchLocal, type DataFile } from './migrate/run';
import { fold } from '../shared/expr/sql';
import { ExprRuntimeError, type Value } from '../shared/expr/ast';
import { domainSelect, type DomainAnswer, type DomainRequest } from '../shared/expr/domain';
import { fromStored } from '../shared/expr/evaluate';
import { LIBRARY } from '../shared/expr/library';
import { printSql } from '../shared/query/print';
import { domainAnswer } from './query/domain';
import { isModuleName, parseModuleDef } from '../shared/python/module-def';
import { codeBehindRefusal, copyCodeBehind, deleteCodeBehind, hasCodeBehind, renameCodeBehind } from './db/code-behind';
import { dataMacrosIssue, type DataMacros } from '../shared/macro/data-macro';
import { runNamedMacro } from './db/data-macro-run';
import { chartData } from './chart-data';
import type { ChartData, ChartDataRequest } from '../shared/chart/query';

export interface SessionDeps {
  appVersion: string;
  region: string;
  probe: RiskProbe;
  lockDeps?: LockDeps;
  sessionId?: string;
  onStateChanged?: (s: SessionState) => void; // lock lost, holder changed, taken over
  openFile?: typeof openBaseFile; // test seam
  migrate?: boolean; // false: a base of an older format is refused (needsDesigner), never migrated (a runtime base); default true
  openMode?: 'shared' | 'exclusive'; // a data file opened directly (C3 R3); default shared
  presence?: Pick<PresenceDeps, 'settleMs' | 'sleep' | 'readDir'>; // merged with lockDeps: one now/hostname
  origin?: string; // the original of a local copy (C3 R14): links resolve against its folder, fileName is its name
  runtime?: boolean; // runtime base: a front-end's local tables are read-only (C3 R15)
  web?: boolean; // G1: a published .basecraftr served to browsers by src/server: no lock, no presence, no reconcile, the file opened read-only and shared; only the server sources stay writable
  connectors?: ConnectorRegistry; // test seam (C4 R1); default CONNECTORS
  odbcScript?: string; // D1: resources/odbc.ps1 (Windows), main's own path, for the ODBC links read at login and Refresh
  odbcRunner?: OdbcRunner; // test seam (D1, e2e); default defaultRunner(odbcScript)
  odbcHelper?: string; // the ODBC helper (bc-odbc), main's own path: the ODBC connector's
}

const ODBC_KEY = /^odbc:\/\/(.+)$/;
/** D1: an ODBC source's stored params (tolerant: a file edited elsewhere). */
const odbcParams = (s: SourceRow): { connection: string; user: string; label: string } => {
  const p = (s.params ?? {}) as Record<string, unknown>;
  return { connection: typeof p.connection === 'string' ? p.connection : '', user: typeof p.user === 'string' ? p.user : '', label: typeof p.label === 'string' ? p.label : '' };
};

/** The credential key of an ODBC source (links and pass-throughs): bound to its connection string and user, never to the source's id. */
const odbcSourceKey = (x: SourceRow): string => odbcCredKey(odbcParams(x).connection, odbcParams(x).user);

/** The table a link reads in its source's connection: a text or Excel link's copy holds it under the link's name (its remote name is the file or sheet). */
const cacheTable = (l: LinkRow): string => (l.file ? l.name.normalize('NFC') : l.remote);

export class ReadOnlyError extends Error {
  constructor() {
    super('read-only base');
    this.name = 'ReadOnlyError';
  }
}

// Stands for "no lock file": takeOverStaleLock then simply acquires.
const NO_LOCK: LockInfo = { user: '?', host: '?', pid: 0, sessionId: '?', heartbeatAt: new Date(0).toISOString() };
/** A local table's row reference is a rowid; a connector token is refused (C4 R4). */
const localRowid = (r: RowRef): number => (typeof r === 'number' ? r : (() => { throw new Error('bc:invalidArgument'); })());
const isPlaceholder = (i: LockInfo) => i.pid === 0 && i.sessionId === '?';

/** A file above this size gets the import's size warning. Measured (E1): a 1.02 GiB file (800 000 rows, 6 fields) imported in 20 s with a
 *  peak of 1.4 GB, so 1 GiB, the largest size tried, is the ceiling. */
export const ACCESS_WARN_BYTES = 1024 * 1024 * 1024;

/** The script transaction of each connection (scriptTransaction): the write hook refuses a write once it was lost and counts a write as its activity. */
type ScriptTx = { depth: number; timer: NodeJS.Timeout | null; lost: boolean; last: number; linked: Set<DatabaseSync> };
const scriptTxByDb = new WeakMap<DatabaseSync, ScriptTx>();
/** The script transaction under way: a write to ANOTHER connection of the session (a linked BaseCraft file) joins it, with the same levels, committed and rolled back with it. */
let activeScript: { db: DatabaseSync; tx: ScriptTx } | null = null;
function joinLinked(act: { db: DatabaseSync; tx: ScriptTx }, db: DatabaseSync): void {
  beginScriptTransaction(db);
  for (let i = 1; i < act.tx.depth; i++) db.exec(`SAVEPOINT bcs_${i}`);
  act.tx.linked.add(db);
}
setWriteHook((db) => {
  const act = activeScript;
  if (act && act.tx.depth > 0 && db !== act.db && !act.tx.linked.has(db)) joinLinked(act, db);
  const tx = scriptTxByDb.get(db);
  if (!tx) return;
  if (tx.lost) throw new Error('bc:transactionLost');
  if (tx.depth > 0) tx.last = Date.now();
});

export class Session {
  private db: DatabaseSync | null = null;
  private lock: HeldLock | null = null;
  /** A data file open in shared mode: this session's presence entry (C3 R2), instead of the exclusive lock. */
  private presence: HeldLock | null = null;
  private readonly dataFile: boolean;
  /** R15: a front-end in a runtime base, whose local tables are read-only. */
  private readonly localReadOnly: boolean;
  /** G1: opened for the web server (SessionDeps.web). */
  private readonly web: boolean;
  /** Where links resolve: the original of a local copy (R14), else the base itself. */
  private readonly frontEndPath: string;
  private readonly presenceDeps: PresenceDeps;
  private observed: LockInfo | null = null; // exact object from the lock module: takeOverStaleLock needs it back
  private refused = false; // take-over refused on an unreadable lock: do not offer it again while it stays unreadable
  private closed = false;
  private _state!: SessionState;
  private readonly sessionId: string;
  private readonly risk: LocationRisk;
  private readonly info: LocaleInfo;
  private accessImporting = false;
  private stopAccessImport = false;
  private exportAbort: AbortController | null = null; // the running Access export, ended by interrupt()
  private readonly openFile: typeof openBaseFile;
  /** Write sequence of the cached query totals and sorted-order snapshots (readRows): moved by writeDb(), by another connection's commit, by a new connection. */
  private seq = 0;
  /** How many of the writes counted in `seq` changed no record (layouts). */
  private layoutWrites = 0;
  /** A script's transaction (scriptTransaction): its open levels, its limit's timer, and whether the limit rolled it back (said at the next call). */
  private scriptTx: ScriptTx = { depth: 0, timer: null, lost: false, last: 0, linked: new Set() };
  private seen: [DatabaseSync | null, string] = [null, ''];
  private seenOwn = '';
  /** The active content the main process enabled (trust.ts), by its fingerprint ('' : a base with none); null: disabled, until
   *  the main process says otherwise. */
  private enabledContent: string | null = null;
  /** C6 Task 8 (main's trustsFile): the user trusts this file, its pass-throughs may use a stored credential. */
  private trusted = false;
  private readonly links: LinkedSources;
  /** C4: the server sources' connections and credentials. */
  private readonly remote: RemoteSources;
  /** The connectors by kind (C4 R1): the ODBC one made with the helper main passes down. */
  private readonly connectors: ConnectorRegistry;
  /** D1: the logins of the ODBC sources (by source id) of this session: never written, never pushed from the store. */
  private readonly odbcCreds = new Map<string, { user: string; password: string }>(); // by credential key (odbcCredKey)
  /** The keys whose login was typed in this session (not pushed from the keyring): the only ones a file not trusted may use unasked. */
  private readonly odbcTyped = new Set<string>();
  /** D1: the sources whose tables are loaded this session; the ones a login (typed, remembered or none) was tried for without a prompt. */
  /** The designs of ODBC links of an earlier BaseCraft, read this session when the front-end could not store them (upgradeOdbc). */
  private readonly odbcDesigns = new Map<string, RemoteTable>();
  /** Why such a link has no design yet, by link name (upgradeOdbc). */
  private readonly odbcFailed = new Map<string, { state: LinkState; error?: string }>();
  /** The ODBC logins given to RemoteSources, by key (syncOdbcLogins). */
  private readonly odbcPushed = new Map<string, string>();
  private readonly odbcTried = new Set<string>();
  /** The ODBC pass-through running: Stop aborts it (kills the runner's child). */
  private odbcAbort: AbortController | null = null;
  /** R16: moves on every dataStamp() while a server connection is open. */
  private remoteTicks = 0;
  /** C6 R1, R7: each pass-through's last result, by foldName; dropped when the query is saved, renamed or deleted, and at close.
   *  A call is known by its request object (the ref of a describe, the request of a page): db-host's retry of a call (host.ts,
   *  SQLITE_CORRUPT) passes the same arguments, so it is the same call. ponytail: a snapshot a describe made and no page read
   *  (a design-only field list) serves the next open as is; a time or caller tag on describe if that staleness matters. */
  private readonly snapshots = new Map<string, { db: DatabaseSync; bound: BoundQuery; call: object /* the call that ran it */; byDescribe: boolean; pagedBy: object | null /* the last page call that read it */ }>();

  static create(path: string, deps: SessionDeps): Session {
    createBaseFile(path, deps.appVersion);
    return new Session(path, deps);
  }
  static open(path: string, deps: SessionDeps): Session {
    return new Session(path, deps);
  }

  private constructor(private readonly path: string, private readonly deps: SessionDeps) {
    this.sessionId = deps.sessionId ?? randomUUID();
    this.risk = detectLocationRisk(path, deps.probe); // once: the Windows drive probe can block ~0.5 s
    this.info = localeInfo(deps.region);
    this.openFile = deps.openFile ?? openBaseFile;
    this.frontEndPath = deps.origin ?? path;
    this.links = new LinkedSources(() => this.conn(), {
      frontEnd: this.frontEndPath, appVersion: deps.appVersion, sessionId: this.sessionId, contentOk: () => this.contentOn(), ...(deps.lockDeps ? { lockDeps: deps.lockDeps } : {}), probe: deps.probe, region: this.info,
    });
    this.connectors = deps.connectors ?? { ...CONNECTORS, odbc: odbcConnector(deps.odbcHelper ?? '') };
    this.remote = new RemoteSources(() => this.conn(), this.connectors, () => passThroughServers(this.conn()));
    this.presenceDeps = { ...deps.lockDeps, ...deps.presence };
    const startup = peekStartup(path);
    this.dataFile = startup?.dataFile === true;
    this.web = deps.web === true;
    this.localReadOnly = this.web || (deps.runtime === true && startup?.frontEnd === true);
    if (this.web) { // read-only and shared by design: the published file never changes, any number of sessions read it
      this._state = { ...this.readOnlyState(), readOnlyReason: 'web' };
      this.db = this.openReadOnly();
      return;
    }
    if (!this.dataFile) {
      this.apply(acquireLock(path, this.sessionId, deps.lockDeps));
      return;
    }
    const refusal = sharedRefusal(this.risk, deps.probe.platform); // R6: no entry, no lock
    if (!refusal) this.openData();
    else {
      this._state = { ...this.readOnlyState(), readOnlyReason: refusal };
      this.db = this.openReadOnly();
    }
  }

  /** A data file (C3 R3): the workstation's open mode, exclusive (and alone, R4) or shared. */
  private openData(): void {
    if (this.deps.openMode === 'exclusive') this.apply(acquireExclusive(this.path, this.sessionId, this.presenceDeps));
    else this.openShared();
  }

  /** R2, R5: the entry is written before the exclusive lock is checked. Write mode with no migration and no reconcile; an older
   *  format is migrated only by a session alone, which then keeps the exclusive lock (never by a runtime base). */
  private openShared(): void {
    const entry = joinPresence(this.path, this.sessionId, this.presenceDeps);
    if (!entry) return this.apply({ status: 'cannotLock', reason: 'EACCES' });
    const held = peekLock(this.path, this.deps.lockDeps);
    if (held) {
      entry.release();
      // our own session id: the data process restarted (Stop) after this session went exclusive: adopted, as acquireLock does
      return this.apply(held.info.sessionId === this.sessionId ? acquireLock(this.path, this.sessionId, this.deps.lockDeps) : held);
    }
    let db: DatabaseSync;
    try {
      db = this.openFile(this.path, 'write', this.deps.appVersion, { migrate: false }).db; // rolls a hot journal back
    } catch (e) {
      entry.release();
      if (!(e instanceof BaseFileError && e.code === 'needsDesigner') || this.deps.migrate === false) throw e;
      const r = acquireExclusive(this.path, this.sessionId, this.presenceDeps);
      if (r.status === 'inUse') throw dataFileInUse(r.users);
      return this.apply(r);
    }
    try { settleTextKeys(db); } catch (e) { db.close(); entry.release(); throw e; }
    this.db?.close();
    this.db = db;
    this.presence = entry;
    this.observed = null;
    this.refused = false;
    this._state = { ...this.readOnlyState(), readOnly: false, shared: true };
    this.syncLinkedLocks();
  }

  get state(): SessionState { return this._state; }

  private readOnlyState(): SessionState {
    return { path: this.path, fileName: basename(this.frontEndPath), ...(this.deps.origin ? { origin: this.deps.origin } : {}), readOnly: true, locationRisk: this.risk, ...(this.dataFile ? { dataFile: true as const } : {}) };
  }

  private openReadOnly(): DatabaseSync { return this.openFile(this.path, 'readOnly', this.deps.appVersion, { migrate: this.deps.migrate }).db; }

  /** Write mode when the lock is ours and the file writable (reconciled: under the exclusive lock only); read-only otherwise, with the reason. */
  private apply(r: ExclusiveResult): void {
    if (r.status === 'acquired' && !isWritable(this.path)) {
      r.lock.release();
      r = { status: 'cannotLock', reason: 'EACCES' };
    }
    if (r.status === 'acquired') {
      let db: DatabaseSync | undefined;
      try {
        const o = this.openFile(this.path, 'write', this.deps.appVersion, { migrate: this.deps.migrate }); // rolls a hot journal back, migrates
        db = o.db;
        const report = reconcile(db); // write mode only
        settleTextKeys(db); // keys another program's writes left out of date are built again now, not at the first write
        const s: SessionState = { ...this.readOnlyState(), readOnly: false };
        if (Object.values(report).some((a) => a.length > 0)) s.reconcileReport = report;
        if (o.backupPath) s.migratedBackupPath = o.backupPath;
        this._state = s;
      } catch (e) {
        db?.close();
        r.lock.release();
        throw e;
      }
      this.db?.close();
      this.db = db;
      this.lock = r.lock;
      this.observed = null;
      this.refused = false;
      return;
    }
    if (r.status === 'heldByOther') {
      // The same object back means the lock could not be read: offering the take-over again would loop forever.
      this.refused = r.info === this.observed;
      this._state = { ...this.readOnlyState(), readOnlyReason: 'heldByOther', lockHolder: r.info, lockStale: r.stale && !this.refused };
      this.observed = r.info;
    } else if (r.status === 'inUse') this._state = { ...this.readOnlyState(), readOnlyReason: 'inUse', users: r.users };
    else this._state = { ...this.readOnlyState(), readOnlyReason: 'fileReadOnly' };
    if (this.db) return;
    try {
      this.db = this.openReadOnly();
    } catch (e) {
      // Crashed base (hot journal) or pending migration behind a dead holder: only the write open of a take-over fixes it.
      const recoverable = r.status === 'heldByOther' && r.stale && e instanceof BaseFileError && (e.code === 'cannotOpen' || e.code === 'needsMigration');
      if (!recoverable) throw e;
      this._state.needsRecovery = true;
    }
  }

  /** Re-reads the lock of a read-only session (holder gone or no longer beating). Returns true if the state changed. */
  private peek(): boolean {
    const v = peekLock(this.path, this.deps.lockDeps);
    if (v && this.refused && isPlaceholder(v.info)) return false;
    this.refused = false;
    this.observed = v?.info ?? NO_LOCK;
    const before = JSON.stringify([this._state.lockHolder, this._state.lockStale]);
    const next: SessionState = { ...this._state, lockStale: v ? v.stale : true };
    if (v) next.lockHolder = v.info;
    else delete next.lockHolder;
    if (JSON.stringify([next.lockHolder, next.lockStale]) === before) return false;
    this._state = next;
    return true;
  }

  /** Heartbeat for the holder; lock re-check for read-only sessions. A lost lock switches to read-only. */
  tick(): void {
    if (this.closed) return;
    let changed = false;
    if (!this._state.readOnly) {
      if (!this.beat()) {
        // this.lock is kept: close() releases it only if it is still ours (transient write failure)
        let ro: DatabaseSync | null = null;
        try { ro = this.openReadOnly(); } catch (e) { console.error(e); } // retried by the next tick
        try { this.db?.close(); } catch { /* already unusable */ }
        this.db = ro;
        const { shared: _shared, ...rest } = this._state;
        this._state = { ...rest, readOnly: true, readOnlyReason: 'lockLost' };
        this.links.close(); // a read-only front-end writes no linked file: its links reopen read-only on next use
        changed = true;
      }
    } else if (!this.db && !this._state.needsRecovery) {
      try { this.db = this.openReadOnly(); } catch { /* still unreadable: next tick */ }
    }
    if (this._state.readOnlyReason === 'heldByOther' || this._state.readOnlyReason === 'lockLost') changed = this.peek() || changed;
    this.links.tick();
    if (this.syncLinkedLocks() || changed) this.deps.onStateChanged?.(this._state);
  }

  /** The exclusive lock's heartbeat, or the presence entry's: an entry someone removed is written again (C3 R2). */
  private beat(): boolean {
    if (!this.presence) return !this.lock || this.lock.heartbeat() === 'ok';
    if (this.presence.heartbeat() === 'ok') return true;
    this.presence.release(); // only if still ours (a failed write)
    this.presence = joinPresence(this.path, this.sessionId, this.presenceDeps);
    if (!this.presence) return false;
    // R5, as at open: written first, then the exclusive lock checked (taken while this entry was gone: a sleep past 30 s)
    const held = peekLock(this.path, this.deps.lockDeps);
    if (!held || held.info.sessionId === this.sessionId) return true;
    this.presence.release();
    this.presence = null;
    return false;
  }

  /** _state.linkedLocks follows the locks the links hold (R4) and the presence entry (C3 R2); true when it changed. */
  private syncLinkedLocks(): boolean {
    const held = [...(this.presence ? [presenceEntry(this.path, this.sessionId)] : []), ...this.links.heldLockPaths()];
    if (JSON.stringify(held) === JSON.stringify(this._state.linkedLocks ?? [])) return false;
    const { linkedLocks: _old, ...rest } = this._state;
    this._state = held.length ? { ...rest, linkedLocks: held } : rest;
    return true;
  }

  /** Takes over a stale lock; the lock module refuses a live one, so this also refreshes the holder's state. */
  takeOverLock(): SessionState {
    if (this.closed || !this.observed) return this._state;
    const r = takeOverStaleLock(this.path, this.observed, this.sessionId, this.deps.lockDeps);
    if (this.dataFile && r.status === 'acquired') {
      r.lock.release(); // the stale exclusive lock removed: the data file opens as at first (C3 R3)
      this.openData();
    } else this.apply(r);
    if (!this._state.readOnly) this.links.close(); // opened read-only meanwhile: writable on next use
    this.deps.onStateChanged?.(this._state);
    return this._state;
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    if (this.scriptTx.timer) clearTimeout(this.scriptTx.timer);   // closing the file rolls an open transaction back and gives the lock back
    if (activeScript?.tx === this.scriptTx) activeScript = null;   // the script of a closed base must not make the next base's writes join its transaction
    this.links.close();
    for (const k of [...this.snapshots.keys()]) this.dropSnapshot(k);
    try { this.db?.close(); } catch { /* already unusable */ } finally { this.lock?.release(); this.presence?.release(); }
    this.db = null;
    return this.remote.close();
  }

  /** The gate of the persistent triggers (trigger-gate.ts): content enabled AND still the content approved (a trigger added by another process changes it). Read by key: no more than a PRAGMA when nothing changed. */
  private gateKey = '';
  private gateFp = false;
  private readonly contentOn = (): boolean => {
    const fp = this.enabledContent;
    const db = this.db;
    if (fp === null || !db) return false;
    const v = (q: string): unknown => (Object.values(db.prepare(q).get() as Record<string, unknown>)[0]);
    const key = `${fp}|${String(v('PRAGMA schema_version'))}|${String(v('PRAGMA data_version'))}|${linkedStamp(db, { path: this.frontEndPath, platform: this.deps.probe.platform })}`;
    if (key !== this.gateKey) { this.gateKey = key; this.gateFp = activeContent(db, { path: this.frontEndPath, platform: this.deps.probe.platform }).fingerprint === fp; }
    return this.gateFp;
  };
  private conn(): DatabaseSync {
    if (!this.db) throw new Error(this._state.needsRecovery ? 'bc:needsRecovery' : 'bc:cannotOpen');
    gateTriggers(this.db, this.contentOn);   // a trigger of the file runs only once its content is enabled
    if (!hasDomainScope(this.db)) setDomainScope(this.db, () => this.qc());   // lookups and domain functions read the front-end's catalog with its links
    return this.db;
  }

  /** Server sources are writable when the front-end is, or for the web server (G1), whose front-end is read-only by design. */
  private get remoteWritable(): boolean { return !this._state.readOnly || this.web; }
  /** A server source takes writes: an ODBC one only when its owner said so (`writable`, set per source: Access writes to them too). */
  private serverWritable(x: SourceRow): boolean { return this.remoteWritable && (x.kind !== ODBC || (x.params as { writable?: unknown } | null)?.writable === true); }

  /** `data` false: a write that changes no record (a datasheet's column widths and layout): the sequence moves for the caches, not for dataSequence(). */
  private writeDb(data = true): DatabaseSync {
    this.tick();
    if (this._state.readOnly) throw new ReadOnlyError();
    this.seq++;
    if (!data) this.layoutWrites++;
    const db = this.conn();
    resyncGate(db);   // a write that does not go through inTransaction looks at the trigger list and the content state too
    detachAll(db);   // a write transaction would start on every attached file, and block its other writers (query/attach.ts)
    return db;
  }

  /** A write that changes no record (a layout): its row changes are not a write of data, so the sequence of the views does not move for them (the writeSeq's own-changes key is settled after it). */
  private layoutWrite<T>(run: (db: DatabaseSync) => T): T {
    const db = this.writeDb(false);
    const settled = this.seenOwn === this.ownChanges(db);
    try { return run(db); } finally { if (settled) this.seenOwn = this.ownChanges(db); }
  }

  /** C3 R4: a structure call. In shared mode it first takes the exclusive lock, kept until close (newcomers then open
   *  read-only), refused while anyone else is present: bc:dataFileInUse||<user (host), ...>. */
  private structureDb(): DatabaseSync {
    const db = this.writeDb();
    if (!this.presence) return db;
    const r = acquireExclusive(this.path, this.sessionId, this.presenceDeps);
    if (r.status === 'inUse') throw dataFileInUse(r.users);
    if (r.status === 'heldByOther') throw dataFileInUse([r.info]); // another one's structure change, during its settle wait
    if (r.status === 'cannotLock') throw new ReadOnlyError();
    this.lock = r.lock;
    this.presence.release();
    this.presence = null;
    const { shared: _shared, ...rest } = this._state;
    this._state = rest;
    this.syncLinkedLocks();
    this.deps.onStateChanged?.(this._state);
    return db;
  }

  /** The current write sequence; PRAGMA data_version changes when another connection (another BaseCraft) commits, to the
   *  front-end or to a linked file (one key with the links' versions). */
  private writeSeq(): number {
    const db = this.conn();
    const v = this.localStamp();
    const own = this.ownChanges(db);
    if (this.seen[0] !== db || this.seen[1] !== v || this.seenOwn !== own) {
      this.seen = [db, v];
      this.seenOwn = own;
      this.seq++;
    }
    return this.seq;
  }
  /** What this connection did itself: its row changes, and whether a transaction is open (a rollback leaves the changes as they were, and ends it).
   *  writeDb() moves the sequence BEFORE the write, and a read between the two (a macro or a script inside the write) keeps its answer under the new
   *  sequence: the write, when it is done, moves this, so that the sequence moves again and that answer is not served. */
  private ownChanges(db: DatabaseSync): string {
    return `${(db.prepare('SELECT total_changes() AS n').get() as { n: number }).n}/${db.isTransaction}${this.links.ownChanges().map((x) => `|${x}`).join('')}`;   // and each linked file's: its own writes move no data_version
  }
  /** A read that keeps answers by write sequence. The temp tables it builds are row changes too, and are not writes: nothing else runs during a
   *  synchronous read, so what changed meanwhile is its own, and is taken into account (else every page would find the sequence moved and build again). */
  private settled<T>(read: () => T): T {
    try { return read(); } finally { this.seenOwn = this.ownChanges(this.conn()); }
  }
  /** What an open view compares to know that a record may have changed meanwhile (batch 35): moves on every write of data, by this
   *  process, by another connection or by a link; not for a layout. Tied to this process: a restarted data process never repeats one. */
  dataSequence(): string { return `${process.pid}:${this.writeSeq() - this.layoutWrites}`; }
  /** The writeSeq key: the front-end's PRAGMA data_version and links.dataVersions(), as one string. Reads only (C3 R10: the
   *  main process's refresh timer compares it; own commits leave it unchanged). '' with no connection (needsRecovery, a failed
   *  read-only reopen): asked every interval, it must not throw then. */
  private localStamp(): string {
    if (!this.db) return '';
    return JSON.stringify([(this.conn().prepare('PRAGMA data_version').get() as { data_version: number }).data_version, ...this.links.dataVersions()]);
  }
  /** The refresh tick's key (C3 R10): the local stamp; while a server connection is open, a counter that moves on every call
   *  (C4 R16: a server has no cheap data version, so open views on server links refresh every interval). */
  dataStamp(): string {
    const local = this.localStamp();
    return this.remote.hasOpen() ? `${local}#${++this.remoteTicks}` : local;
  }
  private queryCtx(): QueryCtx { return { info: this.info, writeSeq: () => this.writeSeq() }; }

  /** The session's own design (never the renderer's); rowid-based access needs a real, unshadowed rowid. */
  private dataDesign(table: string): TableDesign { return dataDesign(this.conn(), table); }

  /** A link's source, opened on first use (R3), writable when the front-end is (PF5); linkedLocks follows. */
  private source(sourceId: string): SourceConn {
    // the separate web server reads no file of its own disk but a BaseCraft data file in the folder of the served base (web-data-file.ts): any other linked file is refused whatever it holds, without a look at it
    if (this.web && this.isFileSource(sourceId)) return { db: null, writable: false, state: 'unsupportedKind', path: '', risk: 'local' };
    const c = this.links.open(sourceId, !this._state.readOnly);
    if (this.syncLinkedLocks()) this.deps.onStateChanged?.(this._state);
    return c;
  }
  private isFileSource(sourceId: string): boolean {
    const row = sourceRows(this.conn()).find((x) => x.id === sourceId);
    return row !== undefined && row.kind !== ODBC && !isServerKind(row.kind) && !webDataFile(row, this.frontEndPath); // a data file beside the served base is read as it always was
  }
  /** A local table or query of a link's name wins (an older BaseCraft may have made one): that link is unusable until the local
   *  object is renamed. */
  private shadowed(front: DatabaseSync, name: string): boolean { return isReservedName(name) || isTableName(front, name) || isQueryName(front, name); }
  /** The link `name` stands for, unless a local object of that name wins. */
  private linkOf(name: string): LinkRow | undefined {
    const front = this.conn();
    return this.shadowed(front, name) ? undefined : findLink(front, name);
  }
  /** Where `name` lives: the front-end (a local table, or a name that is neither: the front-end's own errors stand), or a link's
   *  source, where it is `table`. bc:linkUnavailable|<state>|<path> when its source cannot be read or no longer holds the table.
   *  `write` (R8): ReadOnlyError when the front-end or the source is read-only; the write sequence moves (PF6). */
  private where(name: string, write = false): { db: DatabaseSync; table: string; link?: LinkRow; writable: boolean } {
    const front = write ? this.writeDb() : this.conn(); // ReadOnlyError for a read-only front-end; moves the sequence
    const link = this.shadowed(front, name) ? undefined : findLink(front, name);
    if (!link) {
      if (write && this.localReadOnly) throw new ReadOnlyError();
      return { db: front, table: name, writable: !this._state.readOnly && !this.localReadOnly };
    }
    const server = this.serverRow(link.sourceId);
    if (server) throw new Error(`bc:serverNotSupported|other|${server.kind}`); // every caller not routed to the remote path (C4)
    const c = this.sourceDb(link.sourceId, write);
    const table = cacheTable(link);
    if (!isTableName(c.db, table)) throw new Error(`bc:linkUnavailable|missingTable|${c.path}`);
    return { db: c.db, table, link, writable: c.writable };
  }
  /** A link source's open connection (bc:linkUnavailable|<state>|<path>); `write`: ReadOnlyError when it is read-only. */
  private sourceDb(sourceId: string, write: boolean): SourceConn & { db: DatabaseSync } {
    const c = this.source(sourceId);
    if (!c.db) throw new Error(`bc:linkUnavailable|${c.state}|${c.path}`);
    setDomainScope(c.db, () => this.qc());   // a domain function in a query on this file asks this front-end's catalog
    if (write && !c.writable) throw new ReadOnlyError();
    return c as SourceConn & { db: DatabaseSync };
  }
  /** Queries (R10): saved queries in the front-end, tables local or linked (a link's design is its source's), each tagged with
   *  its source; a bound query runs on its source's connection (where()'s rules: write needs a writable front-end too). */
  private qc(): QueryConn {
    const front = this.conn();
    setDomainScope(front, () => this.qc());
    return {
      front,
      catalog: {
        table: (name) => {
          if (isTableName(front, name)) return tableDesign(front, name);
          const system = systemTableDesign(front, name); // bc_objects…: read only, never a link
          if (system) return system;
          const link = this.linkOf(name);
          if (!link) return null;
          const server = this.serverRow(link.sourceId);
          if (server) return this.remoteTable(link, server).design; // C4 R6: the cached design, no connection
          const at = this.where(name);
          return tableDesign(at.db, at.table);
        },
        multi: (name) => (isTableName(front, name) ? multiFieldsOf(front, name) : []),   // a linked table's values are not tables of this base
        query: queryCatalog(front).query,
        sourceOf: (name) => this.linkOf(name)?.sourceId ?? LOCAL_SOURCE,
      },
      linkedFile: (source) => this.links.isFile(source),
      dbOf: (source, write) => {
        if (isMixed(source) || (this.mixServers && this.serverRow(source))) return this.mixedDb(source, write);
        const server = this.serverRow(source);
        if (server) throw new Error(`bc:serverNotSupported|other|${server.kind}`);
        if (source === LOCAL_SOURCE) {
          if (write && this.localReadOnly) throw new ReadOnlyError();
          return write ? this.writeDb() : front;
        }
        if (write) this.writeDb(); // a read-only front-end writes no linked file; the write sequence moves (PF6)
        return this.sourceDb(source, write).db;
      },
      // a local query: as a local table's (describeSource); a server source: when the front-end is writable (as a link's file, PF5)
      writable: (source) => (isMixed(source) ? false : source === LOCAL_SOURCE ? !this.localReadOnly : this.serverRow(source) ? this.serverWritable(this.serverRow(source)!) : this.source(source).writable),
      remote: (source) => {
        const server = this.serverRow(source);
        return server && {
          kind: server.kind,
          table: (name: string) => {
            const r = this.remoteOf(name);
            if (r?.source.id !== source) throw new Error('bc:notFound');
            return this.remoteTable(r.link, r.source);
          },
        };
      },
    };
  }
  /** > 0 while a query that mixes server tables runs on the rows brought into the front-end (withServers). */
  private mixServers = 0;
  /** An action query that runs on a server: its rows are the server's and so is its target. */
  private serverRun(ctx: RemoteCtx, b: BoundQuery): boolean { return ctx.qc.remote!(b.source) !== undefined && (b.targetSource ?? b.source) === b.source; }
  /** An Append, Update or Delete of a server table whose rows come from, or are chosen by, other sources: the rows are read on the front-end (their server tables brought in first,
   *  the target's too), written on the server in its own transaction (remoteRunAction). An Update or Delete finds the rows to write by their key: the select returns the key of the
   *  target and the new values, and each row's token is looked up on the server. */
  private appendToServer(ctx: RemoteCtx, b: BoundQuery, params: Record<string, CellInput>, opts: RunActionOptions): Promise<ActionResult> {
    const body = b.query.body;
    if (body.k === 'update' || body.k === 'delete') {
      const t = ctx.qc.remote!(b.targetSource!)!.table(b.keyTable!);
      if (!t.key.length || ctx.qc.writable?.(b.targetSource!) === false) return Promise.resolve({ ok: false, reason: 'readOnly' });
      const items = [...t.key.map((name) => ({ e: { k: 'id', name, table: b.keyAlias } as Expr })), ...(body.k === 'update' ? body.set.map((x) => ({ e: x.value })) : [])];
      const b2 = bindQuery({ params: b.query.params, body: { k: 'select', distinct: false, items, from: [body.from], ...(body.where ? { where: body.where } : {}), groupBy: [], orderBy: [] } }, ctx.qc.catalog);
      return this.withServers(ctx, b2, params, async () => {
        const c = compile(b2, paramValues(b2, params, this.info), this.info);
        const rows = runSql(ctx.qc.dbOf(b2.source, false), c.sql, c.params) as unknown as SqlOut[][];
        return remoteRunAction(ctx, b, params, opts, c.hasRowid ? rows.map((r) => r.slice(1)) : rows);   // an updatable select leads with its row number
      });
    }
    if (body.k !== 'insert' || 'values' in body.source) throw new QueryBindError('mixedSources', tableOfSource(b, b.source) ?? b.keyTable ?? '');
    return this.withServers(ctx, b, params, async () => {
      const { select } = compileAction(b, paramValues(b, params, this.info), { locale: this.info.locale });
      return remoteRunAction(ctx, b, params, opts, runSql(ctx.qc.dbOf(b.source, false), select.sql, select.params) as unknown as SqlOut[][]);
    });
  }
  /** The rows an action query would write in a server table when other sources feed it: counted on the front-end. */
  private async serverCount(ctx: RemoteCtx, ref: QueryRef, b: BoundQuery, params: Record<string, CellInput>): Promise<{ count: number; table: string }> {
    const body = b.query.body;
    if (body.k === 'insert' && 'values' in body.source) throw new QueryBindError('mixedSources', b.keyTable ?? '');
    const table = ctx.qc.remote!(b.targetSource!)!.table(b.keyTable!).name;
    if (body.k === 'insert') return this.withServers(ctx, b, params, async () => ({ ...actionCount(ctx.qc, ref, params, this.queryCtx(), b), table }));
    if (body.k !== 'update' && body.k !== 'delete') throw new Error('bc:invalidArgument');
    const t = ctx.qc.remote!(b.targetSource!)!.table(b.keyTable!);
    if (!t.key.length) throw new Error(`bc:serverNotSupported|noKey|${table}`); // rows are found again by key: refused before any count is shown
    const key = t.key.map((name) => ({ e: { k: 'id', name, table: b.keyAlias } as Expr }));
    const b2 = bindQuery({ params: b.query.params, body: { k: 'select', distinct: false, items: key, from: [body.from], ...(body.where ? { where: body.where } : {}), groupBy: [], orderBy: [] } }, ctx.qc.catalog);
    return this.withServers(ctx, b2, params, async () => {
      const c = compile(b2, paramValues(b2, params, this.info), this.info);
      const rows = runSql(ctx.qc.dbOf(b2.source, false), c.sql, c.params).map((r) => (c.hasRowid ? r.slice(1) : r));
      return { count: new Set(rows.map((r) => JSON.stringify(r))).size, table };
    });
  }
  /** `run` over the front-end after the server tables `b` reads were brought into temp tables (materialize.ts); `run` alone when it reads none.
   *  `params` (when the run takes any): a value missing or refused ends it before any server row is read, as Access asks for them first. */
  private async withServers<T>(ctx: RemoteCtx, b: BoundQuery, params: Record<string, CellInput> | undefined, run: () => T | Promise<T>): Promise<T> {
    if (!serverSourcesOf(ctx, b).length) return run();
    if (params) paramValues(b, params, this.info);
    const end = await materializeServers(ctx, b, this.conn());
    this.mixServers++;
    try { return await run(); } finally { this.mixServers--; end(); }
  }
  /** A query over several sources (batch 20) reads on the front-end with each other source attached; it never writes there
   *  (an action query writes in its target's own source). Each source comes through sourceDb: the rules of linked files apply. */
  private mixedDb(source: string, write: boolean): DatabaseSync {
    if (write) throw new Error('bc:invalidArgument');
    const specs: AttachSpec[] = [];
    for (const id of sourcesOf(source)) {
      if (id === LOCAL_SOURCE) continue;
      if (this.serverRow(id)) {   // a server's rows are read into temp tables first (withServers): never from here
        if (!this.mixServers) throw new QueryBindError('mixedSources', linkRows(this.conn()).find((l) => l.sourceId === id)?.name ?? '');
        continue;
      }
      const c = this.sourceDb(id, false);
      specs.push({ source: id, db: c.db, path: c.path });
    }
    const front = this.conn();
    attachSources(front, specs);
    return front;
  }
  /** `sourceId`'s row when it is a server source (C4). */
  private serverRow(sourceId: string): (SourceRow & { kind: ServerKind }) | undefined {
    if (sourceId === LOCAL_SOURCE) return undefined;
    const s = sourceRows(this.conn()).find((x) => x.id === sourceId);
    return s && isServerKind(s.kind) ? (s as SourceRow & { kind: ServerKind }) : undefined;
  }
  /** The server link `name` stands for, with its source. */
  private remoteOf(name: string): { link: LinkRow; source: SourceRow & { kind: ServerKind } } | undefined {
    const link = this.linkOf(name);
    const source = link && this.serverRow(link.sourceId);
    return source && { link: link!, source };
  }
  /** A server link as its connector reads it (C4 R6: its cached design, with BaseCraft's metadata over it, C7 R11);
   *  bc:linkUnavailable|unsupportedKind|<label> when that design is damaged. */
  private remoteTable(l: LinkRow, s: SourceRow): RemoteTable {
    const fields = this.cachedFields(l);
    if (!fields && l.odbc) return this.odbcDesigns.get(l.name) ?? this.odbcWaiting(l, s); // an ODBC link of an earlier BaseCraft
    if (!fields || !l.server) throw new Error(`bc:linkUnavailable|unsupportedKind|${this.serverLabel(s) || l.name}`); // no label: the link's name (M9)
    const { schema, key, skipped, version, meta } = l.server;
    return { name: l.name, remote: l.remote, ...(schema !== undefined ? { schema } : {}), design: withMetadata({ name: l.name, fields }, meta), key, skipped,
      ...(version !== undefined ? { version } : {}) };
  }
  /** The write sequence moves for a write to a server source (PF6): a read-only front-end refuses it (ReadOnlyError), except for the web server (G1), whose front-end is
   *  read-only by design and whose write goes to the server alone. */
  private remoteTick(): void { if (this.web) { this.tick(); this.seq++; } else this.writeDb(); }
  /** The server link `name` stands for, to write (R9: writable when the front-end is, a runtime base's included — only its local
   *  tables are read-only); ReadOnlyError otherwise, and the write sequence moves (PF6). */
  private remoteWritten(name: string): { sourceId: string; t: RemoteTable } | undefined {
    if (!this.remoteWritable) return undefined; // the caller's where(name, true) refuses it (even when the file cannot be read)
    const r = this.remoteOf(name);
    if (!r) return undefined;
    if (!this.serverWritable(r.source)) throw new ReadOnlyError(); // an ODBC source not made writable
    if (this.scriptTx.depth > 0) throw new Error('bc:linkedNoTransaction');   // a server's tables take no part in a script's transaction: refused, never half done
    const t = this.remoteTable(r.link, r.source);
    if (!t.key.length) throw new ReadOnlyError();   // a table without a key, a view: its rows cannot be found again, nothing is written to it (links-06)
    this.remoteTick();
    return { sourceId: r.source.id, t };
  }
  /** `hasValue` (C7 R12): Limit To List of a server link's field reads its Row Source where that source is. */
  private remoteCtx(): RemoteCtx {
    const qc = this.qc();
    const ctx: RemoteCtx = { remote: this.remote, qc, info: this.info, now: () => new Date(), hasValue: async (ref, column, value) => {
      const b = resolve(qc, ref);
      return qc.remote!(b.source) ? remoteHasValue(ctx, b, column, value) : sourceHasValue(qc, ref, column, value, this.info);
    } };
    return ctx;
  }
  /** A server table's page (C4 R5): the query `SELECT *` over it on its connection. */
  private remoteTablePage(name: string, req: SourcePageRequest, withTotal = true): Promise<SourcePage> {
    const ctx = this.remoteCtx();
    const ref = remoteTableRef(name);
    return this.serverPage(ctx, ref, resolve(ctx.qc, ref), req, withTotal);
  }
  /** A page of `b`, a query on one server source, planned on the server. One whose plan the connector refuses (a function or form it
   *  cannot send: bc:serverFunction, bc:serverNotSupported) is computed on the front-end, as Access does, its server tables brought in
   *  first with the criteria the connector takes (withServers); its rows are read-only there. */
  private async serverPage(ctx: RemoteCtx, ref: QueryRef, b: BoundQuery, req: SourcePageRequest, withTotal = true): Promise<SourcePage> {
    try { return await remotePageSource(ctx, b, req, withTotal); } catch (e) {
      if (!(e instanceof Error) || !/^bc:server(Function|NotSupported)\|/.test(e.message)) throw e;
    }
    const page = await this.withServers(ctx, b, req.params ?? {}, () => this.settled(() => pageQuerySource(ctx.qc, ref, req, this.queryCtx(), b)));
    return { ...page, rowids: page.rowids.map(() => null) };
  }
  /** R7: a linked table without a real rowid is read, read-only, as the query `SELECT *` over it (no rowids); null otherwise. */
  private noRowidLink(name: string): QueryRef | null {
    const at = this.where(name);
    return at.link && !hasRealRowid(at.db, tableDesign(at.db, at.table)) ? remoteTableRef(name) : null;
  }
  /** R8: a linked table's structure belongs to its file. */
  private noLink(name: string): void {
    if (this.linkOf(name)) throw new Error('bc:linkedTable');
  }

  /** Local tables, then links (no source opened), sorted together as liveTableNames sorts (bc_fold, then name). */
  listTables(): TableSummary[] {
    const front = this.conn();
    const local = listTables(front);
    const sources = sourceRows(front);
    const links = linkRows(front).filter((l) => !this.shadowed(front, l.name)).map((l): TableSummary => {
      const s = sources.find((x) => x.id === l.sourceId);
      const link = { kind: s?.kind ?? '', path: !s ? '' : s.kind === ODBC ? odbcParams(s).label : isServerKind(s.kind) ? this.serverLabel(s) : resolveSourcePath(s, this.frontEndPath) };
      return { name: l.name, ...(l.description !== undefined ? { description: l.description } : {}), link };
    });
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return [...local, ...links].sort((a, b) => cmp(fold(a.name), fold(b.name)) || cmp(a.name, b.name));
  }
  tableDesign(name: string): TableDesign {
    const link = this.linkOf(name);
    const server = link && this.serverRow(link.sourceId);
    if (server) return this.remoteTable(link!, server).design; // C4 R6: the cached design, no connection
    const at = this.where(name);
    const d = this.linkDesign(at);
    if (at.link) return d;   // a linked table: the values of its multivalued fields are not tables of this base
    const multiColumns = multiColumnsOf(at.db, at.table);   // not stored: the columns the datasheet draws from the tables of values (it has no other way to know)
    return multiColumns.length ? { ...d, extra: { ...d.extra, multiColumns } } : d;
  }
  /** A link's design as the front-end knows it: under the link's own name, not its table's name in the file (0.9.1). What runs as SQL on
   *  `at.db` (queries, rows, lookups) keeps `at.table`. */
  private linkDesign(at: { db: DatabaseSync; table: string; link?: LinkRow }): TableDesign {
    const d = tableDesign(at.db, at.table);
    return at.link && d.name !== at.link.name ? { ...d, name: at.link.name } : d;
  }

  /** Name AutoCorrect (O4 R1–R3): the plan of `changes` against the base before them, read from every object and local table;
   *  null with Suivi off (or nothing renamed). Objects in the Navigation Pane's order; modules are never read.
   *  ponytail: reads every object and table per plan (R1), and a rename plans twice (its dependents, then the rename):
   *  ≈0.4–0.6 s a plan for 30 tables, 400 queries and 150 forms (planAutoCorrect's ceiling). */
  private autoCorrectPlan(changes: NameChange[]): { o: StartupOptions; plan: AutoCorrectPlan } | null {
    const o = startupOptions(this.conn());
    if (!o.trackNameAutoCorrect || !changes.length) return null;
    return { o, plan: planAutoCorrect(this.autoCorrectWorld(o), changes) };
  }
  private autoCorrectWorld(o: StartupOptions): AutoCorrectWorld {
    const db = this.conn();
    const world: AutoCorrectWorld = { objects: [], corrupt: [], tables: listTables(db).map((x) => tableDesign(db, x.name)), catalog: this.qc().catalog, startupForm: o.startupForm, dataMacros: [] };
    for (const x of world.tables) { const m = getDataMacros(db, x.name); if (m.events || m.named) world.dataMacros!.push({ table: x.name, macros: m }); }
    for (const kind of ['query', 'form', 'report', 'macro'] as const) {
      for (const { name } of listObjects(db, kind)) {
        try { world.objects.push({ kind, name, definition: getObject(db, kind, name)!.definition }); } catch { world.corrupt.push({ kind, name }); }
      }
    }
    return world;
  }
  /** O4 R12: per field of `req` whose Format or Decimal Places changed (by the mapping), the bound controls with their own
   *  different value, in the base as saved. */
  private propertyUpdates(old: TableDesign, req: SaveTableRequest): PropertyUpdate[] {
    const changed: Omit<PropertyUpdate, 'targets'>[] = [];
    for (const m of req.mapping) {
      const was = old.fields.find((x) => m.sourceName !== null && sameName(x.name, m.sourceName));
      const now = req.design.fields.find((x) => x.name === m.name);
      if (!was || !now) continue;
      const fmt = now.props.format ?? '';
      if (fmt !== (was.props.format ?? '')) changed.push({ table: req.design.name, field: now.name, prop: 'Format', value: fmt });
      const dp = now.props.decimalPlaces;
      if (dp !== undefined && dp !== was.props.decimalPlaces) changed.push({ table: req.design.name, field: now.name, prop: 'DecimalPlaces', value: String(dp) });
    }
    if (!changed.length) return [];
    const world = this.autoCorrectWorld(startupOptions(this.conn()));
    return changed.map((c) => ({ ...c, targets: propertyTargets(world, c.table, c.field, c.prop, c.value) })).filter((u) => u.targets.length);
  }
  /** O4 R12: the values written to the controls in one transaction; a missing object or control is skipped. */
  applyProperties(items: PropertyItem[]): number {
    return applyPropertyUpdates(this.writeDb(), items);
  }
  /** R2: with Effectuer, `rename` and the plan's writes in one transaction (any throw rolls both back), logged with Historique;
   *  without it, the rename alone and the dependents listed `stale`. `rename` resolves a refusal (nothing written then). */
  private async autoCorrected(changes: NameChange[], labels: LogLabels | undefined, rename: (then?: (db: DatabaseSync) => Promise<void>) => Promise<OpResult | SaveTableResult>):
  Promise<{ r: OpResult | SaveTableResult; autoCorrect?: AutoCorrectReport }> {
    const p = this.autoCorrectPlan(changes);
    if (!p) return { r: await rename() };
    const { o, plan } = p;
    if (!o.performNameAutoCorrect) return { r: await rename(), autoCorrect: { corrected: [], failed: [], stale: [...plan.corrected, ...plan.failed] } };
    let log = {};
    const r = await rename(async (db) => { log = await applyAutoCorrect(db, plan, o.logNameAutoCorrect ? labels ?? null : null, this.info); });
    return { r, autoCorrect: { corrected: plan.corrected, failed: plan.failed, stale: [], ...log } };
  }
  /** R10: the objects a rename would correct or fail (names after it); [] with Suivi or Effectuer off (nothing rewritten). */
  autoCorrectDependents(changes: NameChange[]): ObjRef[] {
    if (!startupOptions(this.conn()).performNameAutoCorrect) return [];
    const p = this.autoCorrectPlan(changes);
    return p ? [...p.plan.corrected, ...p.plan.failed] : [];
  }

  /** `labels`: the log table's texts (O4 R9), in the UI language; without them nothing is logged (tests only; ipc always passes labels). */
  async saveTable(req: SaveTableRequest, labels?: LogLabels, offerPropertyUpdates = false, convertTexts?: ConvertTexts): Promise<SaveTableResult> {
    if (req.originalName !== null && this.remoteOf(req.originalName)) return this.saveLinkMeta(req.originalName, req.design);
    if (req.originalName !== null) this.noLink(req.originalName);
    const db = this.structureDb();
    try {
      if (req.originalName === null) {
        inTransaction(db, () => { createTable(db, req.design); applyTextKeys(db, tableDesign(db, req.design.name.normalize('NFC'))); }); // a new table is empty: under the rule at once
        return { ok: true };
      }
      const originalName = req.originalName;
      const old = offerPropertyUpdates ? tableDesign(db, originalName) : null;
      const changes = saveTableChanges(req);
      const { r, autoCorrect } = await this.autoCorrected(changes, labels, (beforeCommit) => alterTable(db, originalName, req.design, req.mapping, {
        allowDataLoss: req.allowDataLoss, info: this.info, acceptExistingViolations: req.acceptExistingViolations === true, ...(beforeCommit && { beforeCommit }), ...(convertTexts && { convertTexts }),
      }));
      if (!r.ok) return r as SaveTableResult;
      const propertyUpdates = old ? this.propertyUpdates(old, req) : [];
      const convertErrors = 'convertErrors' in r ? r.convertErrors : undefined;
      const textKeyCollisions = 'textKeyCollisions' in r ? r.textKeyCollisions : undefined;
      return autoCorrect || propertyUpdates.length || convertErrors || textKeyCollisions
        ? { ok: true, ...(autoCorrect && { autoCorrect }), ...(propertyUpdates.length && { propertyUpdates }), ...(convertErrors && { convertErrors }), ...(textKeyCollisions && { textKeyCollisions }) } : { ok: true };
    } catch (e) {
      if (e instanceof DesignValidationError) return { ok: false, reason: 'design', errors: e.errors };
      if (e instanceof NameExistsError) return { ok: false, reason: 'nameExists' };
      if (e instanceof DanglingKeyError) return { ok: false, reason: 'danglingKey', table: e.table };
      throw e;
    }
  }

  /** The Design view of a server link (C7 R11): its BaseCraft properties (META_KEYS, the table's texts) saved in bc_links.props.meta,
   *  each as it differs from what the server gives; its structure stays the server's (fields not already linked are ignored). */
  private saveLinkMeta(name: string, design: TableDesign): SaveTableResult {
    const db = this.writeDb();
    const link = this.linkOf(name)!;
    const fields: Record<string, Partial<FieldProps>> = {};
    for (const fd of design.fields) {
      const cached = link.server?.fields.find((x) => sameName(x.name, fd.name));
      if (!cached) continue;
      const own = fd.props as Record<string, unknown>, theirs = cached.props as Record<string, unknown>;
      fields[cached.name] = Object.fromEntries(META_KEYS.filter((k) => k !== 'columnWidth').map((k) => [k, JSON.stringify(own[k]) === JSON.stringify(theirs[k]) ? undefined : own[k]]));
    }
    const table = Object.fromEntries((['description', 'validationRule', 'validationText'] as const).flatMap((k) => (design[k] ? [[k, design[k]]] : [])));
    patchLinkMeta(db, link.name, fields, table);
    return { ok: true };
  }

  async renameTable(oldName: string, newName: string, labels?: LogLabels): Promise<RenameResult> {
    this.noLink(oldName);
    const db = this.structureDb();
    try {
      const to = newName.normalize('NFC');
      const { r, autoCorrect } = await this.autoCorrected(oldName === to ? [] : [{ k: 'object', kind: 'table', from: oldName, to }], labels, (then) =>
        inTransactionAsync(db, async () => { renameTable(db, oldName, newName); moveTextKeys(db, oldName, to); await then?.(db); return { ok: true as const }; }));
      return r.ok && autoCorrect ? { ok: true, autoCorrect } : r as RenameResult;
    } catch (e) {
      if (e instanceof DesignValidationError) return { ok: false, reason: 'nameInvalid' };
      if (e instanceof NameExistsError) return { ok: false, reason: 'nameExists' };
      if (e instanceof DanglingKeyError) return { ok: false, reason: 'danglingKey', table: e.table };
      if (e instanceof ViewBrokenError) return { ok: false, reason: 'viewBroken', view: e.view };
      throw e;
    }
  }

  /**
   * Copy of a table: structure and data (Access's "Structure and Data"), under a new name in the tables' namespace. The copy
   * is a managed table (no external flag). A table BaseCraft cannot address by rowid, or data the copy's constraints refuse
   * (an external table holding text in an INTEGER column), rejects bc:unsupportedTable and creates nothing. ponytail: only
   * INTEGER columns get a range CHECK; text in an inferred REAL or untyped column is copied as it is.
   */
  copyTable(name: string, newName: string, mode: 'structure' | 'data' = 'data'): OpResult {
    this.noLink(name);
    const db = this.structureDb();
    if (!listTables(db).some((x) => sameName(x.name, name))) return { ok: false, reason: 'notFound' };
    if (this.linkOf(newName)) return { ok: false, reason: 'nameExists' }; // links share the namespace
    const to = newName.normalize('NFC');
    if (validateDesign({ name: to, fields: [{ name: 'x', props: defaultProps('longText') }] }).length) return { ok: false, reason: 'nameInvalid' };
    const source = this.dataDesign(name); // bc:unsupportedTable: WITHOUT ROWID, or a field that shadows the rowid
    const fields = source.fields.map(({ name: n, props: { external: _external, ...props } }) => ({ name: n, props: props as FieldProps }));
    try {
      inTransaction(db, () => {
        createTable(db, { ...source, name: to, fields });
        setDataMacros(db, to, getDataMacros(db, source.name)); // the data macros go with the copy, as in Access (measured: CopyObject and TransferDatabase, with or without the data); they do not run for the copied rows
        if (mode === 'data') copyRows(db, source, to);
        applyTextKeys(db, tableDesign(db, to)); // the copy has its own keys (a copy that collides, no: it holds the original's values)
      });
      return { ok: true };
    } catch (e) {
      if (e instanceof NameExistsError) return { ok: false, reason: 'nameExists' };
      // SQLITE_CONSTRAINT (primary code 19): data the copy's CHECK, NOT NULL or UNIQUE refuses. Any other error passes through.
      const constraint = ((e as { errcode?: number }).errcode ?? 0) % 256 === 19;
      if (e instanceof DesignValidationError || constraint) throw new Error('bc:unsupportedTable');
      throw e;
    }
  }

  /**
   * Access's "Append Data to Existing Table": the source's rows go into `to`, fields matched by name; target fields without a
   * source (AutoNumber included) get their default or a new number. Each row goes through insertRow (rules, keys, conversions)
   * in one transaction; a refused row is skipped and counted. Appending a table to itself is refused as 0 rows.
   */
  async appendTable(from: string, to: string): Promise<{ appended: number; refused: number }> {
    this.noLink(to);
    const db = this.writeDb();
    const at = this.where(from); // a linked table is read on its own connection
    const src = dataDesign(at.db, at.table);
    const dst = this.dataDesign(to);
    if (!at.link && sameName(src.name, dst.name)) return { appended: 0, refused: 0 };
    const map = dst.fields.filter((d) => d.props.type !== 'autoNumber' && d.props.type !== 'attachment').flatMap((d) => {
      const s = src.fields.find((x) => sameName(x.name, d.name));
      return s ? [{ from: s.name, to: d.name }] : [];
    });
    if (map.length === 0) return { appended: 0, refused: 0 };
    const stmt = at.db.prepare(`SELECT ${map.map((m) => quoteIdent(m.from)).join(', ')} FROM ${quoteIdent(src.name)} ORDER BY rowid`);
    stmt.setReturnArrays(true);
    // readBigInts is off: an integer beyond 2^53 makes all() throw (ERR_OUT_OF_RANGE), never a rounded number
    const rows = stmt.all() as unknown as (string | number | null)[][];
    let appended = 0;
    await inTransactionAsync(db, async () => {
      for (const row of rows) {
        const values: Record<string, CellInput> = {};
        map.forEach((m, i) => { values[m.to] = row[i]!; });
        if ((await insertRow(db, dst, values, this.info, undefined, { bulk: true })).ok) appended++;
      }
    });
    this.seq++;
    return { appended, refused: rows.length - appended };
  }

  /** A link's Delete deletes the link only (R8, as Access). */
  dropTable(name: string): OpResult {
    const link = this.linkOf(name);
    if (!link) { const db = this.structureDb(); const r = dropTable(db, name); if (r.ok) purgeTextKeys(db); return r; }
    const db = this.writeDb();
    inTransaction(db, () => { removeLink(db, link.name); navForget(db, 'table', link.name); });
    this.closeUnused([link.sourceId]);
    return { ok: true };
  }

  // Link operations (C1 Task 5). A link is named after its remote table (R2): tables, queries and links share one namespace.
  private usableLinks(): LinkRow[] {
    const front = this.conn();
    return linkRows(front).filter((l) => !this.shadowed(front, l.name));
  }
  /** `names` as usable links, in that order; bc:notFound for any other name. */
  private linksNamed(names: string[]): LinkRow[] {
    const links = this.usableLinks();
    return names.map((n) => {
      const l = links.find((x) => sameName(x.name, n));
      if (!l) throw new Error('bc:notFound');
      return l;
    });
  }
  /** A server link's cached fields, their props checked as a local table's stored metadata (sanitizeStoredProps, usableProps);
   *  undefined when there is none or one field is unusable (a damaged design: the link reads as unsupportedKind). */
  private cachedFields(l: LinkRow): FieldDef[] | undefined {
    const fields = l.server?.fields.map((x) => ({ name: x.name, props: sanitizeStoredProps(x.props as unknown as Record<string, unknown>) }));
    return fields?.every((x) => usableProps(x.props)) ? (fields as FieldDef[]) : undefined;
  }
  /** A server source's params as its connector reads them, and its label (`connector.label`); null when this BaseCraft has no
   *  connector for its kind or cannot read its params. */
  private serverParams(s: SourceRow): { params: Record<string, unknown>; label: string } | null {
    const c = isServerKind(s.kind) ? this.connectors[s.kind] : undefined;
    try {
      if (c) { const params = c.params(s.params); return { params: params as Record<string, unknown>, label: c.label(params) }; }
    } catch { /* unreadable params */ }
    return null;
  }
  private serverLabel(s: SourceRow): string { return this.serverParams(s)?.label ?? ''; }
  /** `conn`: the link's file source, opened only for a file link. A server link's info needs no connection (C4 R17): its label,
   *  `unsupportedKind` when this BaseCraft has no connector for its kind or cannot read its params or cached design. */
  private linkInfo(l: LinkRow, conn: () => SourceConn): LinkInfo {
    const s = sourceRows(this.conn()).find((x) => x.id === l.sourceId);
    const kind = s?.kind ?? '';
    if (s && isServerKind(kind)) { // no risk: C3's location risks are a file's (a share, a synchronized folder)
      const d = this.serverParams(s);
      const ok = d && (this.cachedFields(l) || this.odbcDesigns.has(l.name));
      const waiting = !ok && l.odbc ? this.odbcFailed.get(l.name) ?? { state: 'needsLogin' as const } : undefined; // upgradeOdbc
      return { name: l.name, sourceId: l.sourceId, kind, path: d?.label ?? '', state: ok ? 'ok' : waiting?.state ?? 'unsupportedKind', ...(waiting?.error ? { error: waiting.error } : {}), ...(d ? { params: d.params } : {}),
        remote: l.remote, ...(l.server?.schema ? { schema: l.server.schema } : {}) };
    }
    const c = conn();
    const state = c.db && !isTableName(c.db, cacheTable(l)) ? 'missingTable' : c.state;
    return { ...(unreadableOf(l.sourceId) > 0 ? { unreadable: unreadableOf(l.sourceId) } : {}), name: l.name, sourceId: l.sourceId, kind, path: c.path, state, ...(!l.file && !sameName(l.remote, l.name) ? { remote: l.remote } : {}), ...(c.holder ? { holder: c.holder, stale: c.stale ?? false } : {}), risk: c.risk,
      ...(c.shared ? { shared: true as const } : {}) };
  }
  /** Closes the sources of `ids` no link uses any more (their locks released); linkedLocks follows. */
  private closeUnused(ids: string[]): void {
    const left = new Set(sourceRows(this.conn()).map((x) => x.id));
    for (const id of ids) {
      if (left.has(id)) continue;
      this.links.drop(id);
      void this.remote.drop(id); // a server source's connection
    }
    if (this.syncLinkedLocks()) this.deps.onStateChanged?.(this._state);
  }
  /** The front-end itself (its real path; Windows ignores case): never a source. */
  private isSelf(p: string): boolean {
    const key = (x: string) => { const r = realpathSync.native(x); return process.platform === 'win32' ? r.toLowerCase() : r; };
    try { return key(p) === key(this.path); } catch { return false; } // gone: inspectSource says so
  }

  /** The link dialog: `path`'s kind and linkable tables (R7), opened read-only with no lock, then closed; the front-end itself refused. */
  inspectLinkFile(path: string): LinkFileInfo {
    const front = this.conn();
    if (this.isSelf(path)) throw new Error(`bc:linkUnavailable|self|${path}`); // said before any table is ticked
    const { kind, tables } = this.links.inspect(path);
    const used = [...tables.map((x) => x.name)]; // a proposed name is free here and not another table of the file
    const out = tables.map((x) => {
      const taken = this.nameUsed(front, x.name);
      if (!taken) return { ...x, taken };
      let free = uniqueName(x.name, used);
      while (this.nameUsed(front, free)) { used.push(free); free = uniqueName(x.name, used); }
      used.push(free);
      return { ...x, taken, free };
    });
    const takenNames = [...listTables(front).map((x) => x.name), ...listObjects(front, 'query').map((x) => x.name), ...linkRows(front).map((l) => l.name)];
    return { kind: kind as LinkFileInfo['kind'], takenNames, tables: out };
  }
  private nameUsed(front: DatabaseSync, name: string): boolean { return this.shadowed(front, name) || isLinkName(front, name); }
  /** Links `tables` of `path`, each under its `name` (R2; a name other than the table's own is checked as a table's, nameInvalid): a name the
   *  front-end uses, or two picks with one name, refuses them all (nameExists). */
  createLinks(path: string, picks: LinkPick[]): LinkResult {
    const front = this.writeDb();
    if (this.isSelf(path)) return { ok: false, reason: 'self', names: [] };
    const { kind, tables } = this.links.inspect(path);
    const wanted = picks;
    const twice = picks.filter((p, i) => picks.slice(0, i).some((m) => sameName(m.remote, p.remote))).map((p) => p.name); // one table picked twice: refused, not dropped
    if (twice.length) return { ok: false, reason: 'nameExists', names: twice };
    const invalid = wanted.filter((p) => p.name !== p.remote && !isValidObjectName(p.name)).map((p) => p.name);
    if (invalid.length) return { ok: false, reason: 'nameInvalid', names: invalid };
    const taken = wanted.filter((p, i) => this.nameUsed(front, p.name) || wanted.slice(0, i).some((o) => sameName(o.name, p.name))).map((p) => p.name);
    if (taken.length) return { ok: false, reason: 'nameExists', names: taken };
    const missing = wanted.filter((p) => !tables.some((x) => !x.unsupported && x.name === p.remote)).map((p) => p.remote); // an unsupported Access table (C2 R6) too
    if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    addLinks(front, this.frontEndPath, kind, path, wanted.map((p) => (p.name === p.remote ? p.name : p)));
    return { ok: true };
  }
  /** The Linked Table Manager (R9): every usable link, its source opened as a read would (R4: writable when the front-end is). */
  listLinks(): LinkInfo[] {
    return this.usableLinks().map((l) => this.linkInfo(l, () => this.source(l.sourceId)));
  }
  /** Refresh Link (R4): each distinct source of `names` closed and reopened once; a stale lock is taken over. */
  async refreshLinks(names: string[]): Promise<LinkInfo[]> {
    if (this.web) throw new Error('bc:webRefused|later');
    const links = this.linksNamed(names);
    const conns = new Map<string, SourceConn>();
    const refresh = (id: string) => {
      let c = conns.get(id);
      if (!c) conns.set(id, (c = this.links.refresh(id, !this._state.readOnly)));
      return c;
    };
    const infos: LinkInfo[] = [];
    for (const l of links) {
      if (this.serverRow(l.sourceId)) infos.push(await this.refreshServer(l));
      else if (l.file && 'excel' in l.file) { // refresh drops an Excel copy: rebuilt before the state is read, never cannotOpen for that
        refresh(l.sourceId);
        await this.freshenFileLinks();
        infos.push(this.linkInfo(findLink(this.conn(), l.name) ?? l, () => this.source(l.sourceId)));
      } else infos.push(this.linkInfo(l, () => refresh(l.sourceId)));
    }
    if (this.syncLinkedLocks()) this.deps.onStateChanged?.(this._state);
    return infos;
  }
  /** The ODBC logins RemoteSources may use (D1): one typed in this session; in a file the user trusts, a remembered one (pushed by
   *  main) or, for a source linked with no user, the empty login. Each is pushed once: a login the source refused (RemoteSources
   *  forgot it) is not pushed again, the prompt asks. */
  private syncOdbcLogins(): void {
    for (const x of sourceRows(this.conn())) {
      if (x.kind !== ODBC) continue;
      const key = odbcSourceKey(x);
      const cred = this.odbcCreds.get(key) ?? (this.trusted && odbcParams(x).user === '' ? { user: '', password: '' } : undefined);
      if (!cred || !(this.trusted || this.odbcTyped.has(key))) continue; // a remembered login of a file not trusted is asked, never used
      const text = JSON.stringify(cred);
      if (this.odbcPushed.get(key) === text) continue;
      this.odbcPushed.set(key, text);
      this.remote.setCredential(key, cred);
      for (const y of sourceRows(this.conn())) if (y.kind === ODBC && odbcSourceKey(y) === key) this.odbcTried.delete(y.id); // tried again with it
    }
  }
  /** ODBC links of an earlier BaseCraft (D1: a table's name only, its rows read into memory) get their design from the source, as
   *  Refresh Link reads it: stored in the front-end, or kept for this session when the front-end is read-only. Before every request
   *  (freshenFileLinks): each source tried once per login; one without a usable login waits for the prompt. Never throws. */
  private async upgradeOdbc(): Promise<void> {
    this.syncOdbcLogins();
    const legacy = linkRows(this.conn()).filter((l) => l.odbc && !l.server && !this.odbcDesigns.has(l.name));
    for (const id of new Set(legacy.map((l) => l.sourceId))) {
      const x = this.serverRow(id);
      if (!x || this.odbcTried.has(id) || !this.odbcPushed.has(odbcSourceKey(x))) continue;
      this.odbcTried.add(id);
      const links = legacy.filter((l) => l.sourceId === id);
      try {
        const found = await this.remote.run(id, async (c) => {
          const out: (RemoteTable | null)[] = [];
          for (const l of links) out.push(await this.serverTable(c, l));
          return out;
        }, true);
        links.forEach((l, i) => {
          const t = found[i] ? linkedAs(found[i]!, l.name) : null;
          if (!t || t.unsupported) { this.odbcFailed.set(l.name, { state: t ? 'unsupportedKind' : 'missingTable' }); return; }
          this.odbcFailed.delete(l.name);
          try { if (this._state.readOnly) throw new ReadOnlyError(); setServerDesign(this.writeDb(), l.name, t); } catch { this.odbcDesigns.set(l.name, t); }
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        const state = /^bc:linkUnavailable\|(\w+)\|/.exec(msg)?.[1] as LinkState | undefined;
        for (const l of links) this.odbcFailed.set(l.name, state ? { state } : { state: 'cannotConnect', error: msg });
        if (!msg.startsWith('bc:')) console.error(e);
      }
    }
  }
  /** Why an ODBC link of an earlier BaseCraft has no design yet (upgradeOdbc): the login to give, or what its source answered. */
  private odbcWaiting(l: LinkRow, x: SourceRow): never {
    const f = this.odbcFailed.get(l.name);
    if (!f || f.state === 'needsLogin') throw new Error(`bc:linkUnavailable|needsLogin|${odbcSourceKey(x)}`);
    throw new Error(f.error ?? `bc:linkUnavailable|${f.state}|${this.serverLabel(x) || l.name}`);
  }
  private odbcRunner(): OdbcRunner { return this.deps.odbcRunner ?? defaultRunner(this.deps.odbcScript ?? ''); }
  /** D1: External Data > ODBC Database > Link: `names` (inspectOdbc's) linked to the tables of the source, read live through the ODBC
   *  connector (C4) with each one's design as the source gives it now; the connection string is stored without its password, the
   *  login only in this session. One the source no longer lists: missingTables; a design BaseCraft refuses: unsupportedKind; nothing
   *  linked then. `tick`: each table's design read (the Link dialog says which). */
  async linkOdbcTables(r: OdbcRequest, names: string[], script: string, runner: OdbcRunner = this.deps.odbcRunner ?? defaultRunner(script),
    tick: (p: ImportProgress) => Promise<void> = async () => {}): Promise<LinkResult> {
    const front = this.writeDb();
    const req = this.knownLogin(r);
    const found = await runner.tables(connectionString(req));
    const offered = this.freeNames(found.map((t) => sanitizeTableName(t.name, 'Table')));
    const wanted = names.filter((n, i) => names.findIndex((m) => sameName(m, n)) === i);
    const picked = wanted.map((n) => found[offered.indexOf(n)]);
    const missing = wanted.filter((_, i) => !picked[i]);
    if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    const { base, password } = splitPassword(connectionString({ ...req, user: '', password: '' }));
    const cred = { user: req.user, password: req.password || password };
    // a source that allows changes is a source of its own (params differ): links with and without them, as Access's per-table connect strings
    const { connector, p } = this.connectorOf(ODBC, { connection: base, user: req.user, label: odbcLabel(req), ...(req.writable && { writable: true }) });
    const read = await this.remote.probe(connector, p, cred, async (c) => {
      const out: (RemoteTable | null)[] = [];
      for (const [i, name] of wanted.entries()) {
        await tick({ done: i, total: wanted.length, label: name });
        const t = picked[i] as OdbcTable;
        const got = await c.table({ name, remote: t.name, ...(t.schema ? { schema: t.schema } : {}) });
        out.push(got && linkedAs(got, name));
      }
      return out;
    });
    const gone = wanted.filter((_, i) => !read[i]);
    if (gone.length) return { ok: false, reason: 'missingTables', names: gone };
    const unusable = wanted.filter((_, i) => read[i]!.unsupported);
    if (unusable.length) return { ok: false, reason: 'unsupportedKind', names: unusable };
    addServerLinks(front, ODBC, p, read as RemoteTable[]);
    const key = connector.key(p);
    this.odbcCreds.set(key, cred); this.odbcTyped.add(key); this.odbcPushed.set(key, JSON.stringify(cred));
    return { ok: true };
  }
  /** D1: the login dialog's answer for the key of an ODBC pass-through no source shares: tried on the source's tables list (true); a
   *  login the source refuses (bc:odbc|failed|...) is false; anything else rejects. */
  private async loginOdbc(key: string, user: string, password: string): Promise<boolean> {
    const pt = this.odbcPassThroughs().find((p) => odbcCredKey(p.connection, p.user) === key);
    if (!pt) throw new Error('bc:invalidArgument');
    try { await this.odbcRunner().tables(linkConnection(pt.connection, user, password)); } catch (e) {
      if (e instanceof Error && e.message.startsWith('bc:odbc|failed|')) return false;
      throw e;
    }
    this.odbcCreds.set(key, { user, password }); this.odbcTyped.add(key);
    return true;
  }
  /** `l`'s table as its server holds it now (null: gone). */
  private serverTable(c: Connection, l: LinkRow): Promise<RemoteTable | null> {
    const schema = l.server ? l.server.schema : l.odbc?.schema || undefined; // an ODBC link of an earlier BaseCraft: its own
    return c.table({ name: l.name, remote: l.remote, ...(schema !== undefined ? { schema } : {}) });
  }
  /** Refresh Link of a server link (C4): its table read again on its connection and that design cached (a read-only front-end
   *  keeps the old one; a design BaseCraft refuses is not cached: unsupportedKind); gone: missingTable; a server it cannot reach:
   *  that state, needsLogin too (the Linked Table Manager cannot show the login dialog over itself: opening the table asks it);
   *  another server error (a timeout, a refusal, a connection lost again): cannotConnect with that `error`, the other links still
   *  refreshed. Stop (bc:cancelled) ends the whole Refresh. */
  private async refreshServer(l: LinkRow): Promise<LinkInfo> {
    const info = () => this.linkInfo(findLink(this.conn(), l.name) ?? l, () => this.source(l.sourceId));
    let t: RemoteTable | null;
    try {
      t = await this.remote.run(l.sourceId, (c) => this.serverTable(c, l), true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      const state = /^bc:linkUnavailable\|(\w+)\|/.exec(msg)?.[1];
      if (state) return { ...info(), state: state as LinkState };
      if (!msg.startsWith('bc:') || msg.startsWith('bc:cancelled')) throw e;
      return { ...info(), state: 'cannotConnect', error: msg };
    }
    if (!t) return { ...info(), state: 'missingTable' };
    const linked = linkedAs(t, l.name);
    if (linked.unsupported) return { ...info(), state: 'unsupportedKind' };
    if (!this._state.readOnly) setServerDesign(this.writeDb(), l.name, linked);
    else if (l.odbc) this.odbcDesigns.set(l.name, linked); // an ODBC link of an earlier BaseCraft: its design for this session
    this.odbcFailed.delete(l.name);
    return info();
  }
  /** Change source / relocate (R9): `names` move to `path`, which must hold each one's table (else nothing changes). The names
   *  stay the remote names (R2). Sources left without links are deleted and closed. */
  relink(names: string[], path: string): LinkResult | Promise<LinkResult> {
    const front = this.writeDb();
    const links = this.linksNamed(names);
    if (links.some((l) => this.serverRow(l.sourceId))) throw new Error('bc:invalidArgument'); // a server link moves by relinkServer (an ODBC link is not moved, D1)
    if (this.isSelf(path)) return { ok: false, reason: 'self', names: [] };
    const fileKinds = new Set(links.map((l) => (l.file ? ('text' in l.file ? 'text' : 'excel') : 'access')));
    if (fileKinds.size > 1) throw new Error('bc:invalidArgument'); // a text or Excel link moves with links of its own kind only
    if (links.length && !fileKinds.has('access')) return this.relinkFile(front, links, [...fileKinds][0] as 'text' | 'excel', path);
    const { kind, tables } = this.links.inspect(path);
    const missing = links.filter((l) => !tables.some((t) => !t.unsupported && sameName(t.name, l.remote))).map((l) => l.name);
    if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    relinkRows(front, this.frontEndPath, links.map((l) => l.name), kind, path);
    this.closeUnused(links.map((l) => l.sourceId));
    return { ok: true };
  }
  /** relink of text or Excel links (C9): an Excel target must be a workbook holding every linked sheet; a text target must be neither
   *  a database nor a workbook (unsupportedKind). A text link's remote name becomes the new file's base name. */
  private async relinkFile(front: DatabaseSync, links: LinkRow[], kind: 'text' | 'excel', path: string): Promise<LinkResult> {
    const names = links.map((l) => l.name);
    const zip = isZip(path);
    if (kind === 'excel') {
      if (!zip) return { ok: false, reason: 'unsupportedKind', names };
      const sheets = await readSheet(path, null).then((r) => r.sheets, () => null); // a zip that is no workbook
      if (!sheets) return { ok: false, reason: 'unsupportedKind', names };
      const missing = links.filter((l) => !sheets.includes(l.remote)).map((l) => l.name);
      if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    } else {
      let known = zip;
      try { sourceKindOf(path); known = true; } catch { /* not a database: a text file */ }
      if (known) return { ok: false, reason: 'unsupportedKind', names };
    }
    relinkFileRows(front, this.frontEndPath, names, kind, path, kind === 'text' ? basename(path) : undefined);
    this.closeUnused(links.map((l) => l.sourceId));
    return { ok: true };
  }
  /** Links the text file `path` as table `name` (read-only): `spec` as the import reads it (`auto` encoding resolved now and stored),
   *  `columns` the file's columns the fields follow (null: by position). The copy is built first: a failure stores nothing. */
  linkTextFile(path: string, spec: ImportSpec, name: string, columns: string[] | null): LinkResult {
    const front = this.writeDb();
    if (this.isSelf(path)) return { ok: false, reason: 'self', names: [] };
    if (this.shadowed(front, name) || isLinkName(front, name)) return { ok: false, reason: 'nameExists', names: [name] };
    const stored = { ...spec, encoding: spec.encoding === 'auto' ? sniffEncoding(path) : spec.encoding };
    const props: TextLinkProps = { spec: stored, ...(columns ? { columns } : {}) };
    const cache = buildTextCache(path, [{ name, props }], this.info);
    try {
      addFileLinks(front, this.frontEndPath, 'text', path, [{ name, remote: basename(path), props }]);
    } catch (e) { cache.close(); throw e; }
    cache.close(); // the source stamps and builds its own copy at its first use
    return { ok: true };
  }
  /** The same for sheet `sheet` of the workbook `path` (its remote name). */
  async linkExcelSheet(path: string, sheet: string, hasHeader: boolean, fields: ImportField[], name: string, columns: string[] | null): Promise<LinkResult> {
    const front = this.writeDb();
    if (this.isSelf(path)) return { ok: false, reason: 'self', names: [] };
    if (!isZip(path)) throw new Error(`bc:linkUnavailable|cannotOpen|${path}`);
    if (this.shadowed(front, name) || isLinkName(front, name)) return { ok: false, reason: 'nameExists', names: [name] };
    const props: ExcelLinkProps = { hasHeader, fields, ...(columns ? { columns } : {}) };
    const built = await buildExcelCache(path, [{ name, remote: sheet, props }], this.info); // bc:invalidArgument: no such sheet
    built.db.close();
    addFileLinks(this.writeDb(), this.frontEndPath, 'excel', path, [{ name, remote: sheet, props }]);
    await this.freshenFileLinks();
    return { ok: true };
  }
  /** Builds the copies of the Excel sources whose file changed (before every request: host.ts). Never throws: a build that fails
   *  is not retried until the file changes, and its link reads cannotOpen. */
  async freshenFileLinks(): Promise<void> {
    await this.upgradeOdbc().catch((e) => console.error(e));
    try {
      for (const x of this.web ? [] : this.links.staleExcel()) {
        try {
          const { db } = await buildExcelCache(x.path, x.links, this.info);
          this.links.setFileCache(x.sourceId, db, x.stamp);
        } catch (e) {
          this.links.failFileCache(x.sourceId, x.stamp);
          console.error(e);
        }
      }
    } catch (e) { console.error(e); }
  }
  /** The connector of `kind` and `params` as it reads them; bc:invalidArgument otherwise. */
  private connectorOf(kind: ServerKind, params: unknown): { connector: Connector; p: unknown } {
    const connector = this.connectors[kind];
    if (!connector) throw new Error('bc:invalidArgument');
    return { connector, p: connector.params(params) };
  }
  /** `tables` under the link names offered (C4 Task 12): R6's, else with 1, 2… appended as Access does (a valid name cut first so
   *  the result keeps 64 characters); never a name the front-end or an earlier table of the list uses (sameName: `public.compta_X`
   *  and `compta.X`, `Clients` and `clients`). */
  private offered(tables: RemoteTable[]): RemoteTable[] {
    const names = this.freeNames(tables.map((t) => t.name));
    return tables.map((t, i) => linkedAs(t, names[i]!));
  }
  /** `names` made free, in order: 1, 2… appended when the front-end, a link or an earlier name of the list uses one (cut to 64 characters). */
  private freeNames(names: string[]): string[] {
    const front = this.conn();
    const used: string[] = [];
    const free = (n: string) => !used.some((u) => sameName(u, n)) && !this.shadowed(front, n) && !isLinkName(front, n);
    return names.map((t) => {
      let name = t;
      const chars = [...t];
      const base = (n: number) => (chars.length <= 64 ? chars.slice(0, 64 - String(n).length).join('') : t); // too long: R6's refusal stays
      // a reserved name (bc_…) is never free whatever its suffix: it stays as is, offered unsupported (reservedName)
      for (let i = 1; !isReservedName(t) && !free(name); i++) name = `${base(i)}${i}`;
      used.push(name);
      return name;
    });
  }
  /** The server link dialog (C4 Task 12): logs in to `params` with `user` and `password` (a refused login rejects
   *  bc:linkUnavailable|needsLogin|<key>, the key's credential left as it was; accepted, it becomes the key's credential) and lists its
   *  tables under the names offered. */
  async inspectServer(kind: ServerKind, params: unknown, user: string, password: string): Promise<ServerLinkInfo> {
    const { connector, p } = this.connectorOf(kind, params);
    const tables = this.offered(await this.remote.probe(connector, p, password === '' ? null : { user, password }, (c) => c.tables())); // no password: the key's (B1)
    return { key: connector.key(p), label: connector.label(p), tables: tables.map((t) => ({
      name: t.name, remote: t.remote, ...(t.schema !== undefined ? { schema: t.schema } : {}), taken: false, readOnly: t.key.length === 0,
      ...(t.skipped.length ? { skipped: t.skipped } : {}), ...(t.unsupported ? { unsupported: t.unsupported } : {}),
    })) };
  }
  /** Links `names`, names inspectServer offered, of the server `params` with their designs (R6), on the key's credential. A name
   *  the front-end uses refuses them all (nameExists); one the server no longer offers: missingTables. */
  async createServerLinks(kind: ServerKind, params: unknown, names: string[]): Promise<LinkResult> {
    const front = this.writeDb();
    const { connector, p } = this.connectorOf(kind, params);
    const tables = this.offered(await this.remote.probe(connector, p, null, (c) => c.tables()));
    const wanted = names.filter((n, i) => names.findIndex((m) => sameName(m, n)) === i);
    const taken = wanted.filter((n) => this.shadowed(front, n) || isLinkName(front, n));
    if (taken.length) return { ok: false, reason: 'nameExists', names: taken };
    const picked = wanted.map((n) => tables.find((t) => !t.unsupported && t.name === n));
    const missing = wanted.filter((_, i) => !picked[i]);
    if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    addServerLinks(front, kind, p, picked as RemoteTable[]);
    return { ok: true };
  }
  /** Relink (R9) to the server `params`: `names` keep their names and move there with its designs, each one's table (same schema and
   *  name) required (missingTables) and linkable (unsupportedKind), else nothing changes. Sources left without links are deleted,
   *  their connections closed. */
  async relinkServer(names: string[], kind: ServerKind, params: unknown): Promise<LinkResult> {
    const front = this.writeDb();
    const links = this.linksNamed(names);
    if (links.some((l) => !this.serverRow(l.sourceId))) throw new Error('bc:invalidArgument'); // a file link moves by relink
    if (links.some((l) => this.serverRow(l.sourceId)!.kind !== kind)) throw new Error('bc:invalidArgument'); // never switch a link's engine
    const { connector, p } = this.connectorOf(kind, params);
    const found = await this.remote.probe(connector, p, null, async (c) => {
      const out: (RemoteTable | null)[] = [];
      for (const l of links) out.push(await this.serverTable(c, l));
      return out;
    });
    const tables = found.map((t, i) => t && linkedAs(t, links[i]!.name));
    const missing = links.filter((_, i) => !tables[i]).map((l) => l.name);
    if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    const unusable = links.filter((_, i) => tables[i]!.unsupported).map((l) => l.name);
    if (unusable.length) return { ok: false, reason: 'unsupportedKind', names: unusable };
    relinkServerRows(front, links.map((l) => l.name), kind, p, tables as RemoteTable[]);
    this.closeUnused(links.map((l) => l.sourceId));
    return { ok: true };
  }
  /** C2 R7: an Access file's password, kept in the data process's memory for this session when the file accepts it (true).
   *  `path` must be an Access source of this front-end or the file the link dialog returned (`picked`), else bc:invalidArgument. */
  unlockAccess(path: string, password: string, picked: boolean): boolean { return this.links.unlockAccess(path, password, picked); }
  /** The reader of the Access file `path`, opened with this session's password for it (bc:linkUnavailable|needsPassword|<path> without). */
  accessReaderOf(path: string): MDBReader { return this.links.accessReader(path).r; }
  /** C4 R10: the credential keys of the front-end's server sources; the main process sends the credentials it knows for them. */
  serverKeys(): string[] {
    const odbc = [...sourceRows(this.conn()).filter((x) => x.kind === ODBC).map(odbcSourceKey), ...this.odbcPassThroughs().map((p) => odbcCredKey(p.connection, p.user))];
    return [...new Set([...this.remote.keys(), ...odbc])];
  }
  setCredential(key: string, user: string, password: string): void {
    if (ODBC_KEY.test(key)) { this.odbcCreds.set(key, { user, password }); this.syncOdbcLogins(); } // remembered (or typed, pushed again after a Stop): used as D1 allows
    else this.remote.setCredential(key, { user, password });
  }
  /** The ODBC pass-throughs of the front-end: their params. */
  private odbcPassThroughs(): { connection: string; user: string; label: string; timeout: number }[] {
    return passThroughServers(this.conn()).flatMap((p) => (p.kind === 'odbc' ? [p.params as { connection: string; user: string; label: string; timeout: number }] : []));
  }
  /** An ODBC pass-through's run (Returns Records yes or no): only in a file the user trusts (an ODBC source with no login would let a
   *  received file run its SQL on the user's own data source at once); the source's login (needsLogin|<key> without one: the prompt),
   *  the empty login when the source takes none. `timeout` (the sheet's, 0: none) kills the runner; Stop too. */
  private async runOdbc(pt: PassThroughProps, sql: string): Promise<NativeResult> {
    if (!this.trusted) throw new Error('bc:contentDisabled');
    this.needContent();
    const p = pt.params as { connection: string; user: string; timeout: number };
    const key = odbcCredKey(p.connection, p.user);
    const runner = this.odbcRunner();
    const abort = (this.odbcAbort = new AbortController()); // Stop reaches the probe as it does the run
    const opts = { timeoutSec: p.timeout, signal: abort.signal };
    let cred = this.odbcCreds.get(key);
    if (!cred) {
      if (p.user !== '') { this.odbcAbort = null; throw new Error(`bc:linkUnavailable|needsLogin|${key}`); }
      try { await runner.tables(linkConnection(p.connection, '', ''), opts); } catch (e) {
        if (this.odbcAbort === abort) this.odbcAbort = null;
        if (e instanceof Error && e.message.startsWith('bc:odbc|failed|')) throw new Error(`bc:linkUnavailable|needsLogin|${key}`, { cause: e });
        const timeout = e instanceof Error ? /^bc:timeout\|(.*)$/.exec(e.message) : null;
        throw timeout ? new Error(`bc:passThroughTimeout|${timeout[1]}`, { cause: e }) : e;
      }
      this.odbcCreds.set(key, (cred = { user: '', password: '' }));
    }
    try {
      const r = odbcNativeResult(await runner.exec(linkConnection(p.connection, cred.user, cred.password), sql, opts));
      if (pt.returnsRecords && !r.columns.length) throw new Error('bc:passThroughNoRecords');
      return r;
    } catch (e) {
      const timeout = e instanceof Error ? /^bc:timeout\|(.*)$/.exec(e.message) : null;
      if (timeout) throw new Error(`bc:passThroughTimeout|${timeout[1]}`, { cause: e });
      throw e;
    } finally { if (this.odbcAbort === abort) this.odbcAbort = null; }
  }
  /** C6 R4 for any kind: a server's connector, or an ODBC source's runner. */
  private native(pt: PassThroughProps, sql: string): Promise<NativeResult> {
    return pt.kind === 'odbc' ? this.runOdbc(pt, sql) : runNative(this.remote, pt, sql, this.trusted);
  }
  /** R10: the login dialog's answer: connects with it (true) or the server refuses it (false, forgotten). */
  async login(key: string, user: string, password: string): Promise<boolean> {
    if (!ODBC_KEY.test(key)) return this.remote.login(key, { user, password });
    const sources = sourceRows(this.conn()).filter((x) => x.kind === ODBC && odbcSourceKey(x) === key);
    if (!sources.length) return this.loginOdbc(key, user, password); // a pass-through's
    try {
      if (!(await this.remote.login(key, { user, password }))) return false;
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('bc:odbc|failed|')) return false; // what the driver says of a refused login varies
      throw e;
    }
    this.odbcCreds.set(key, { user, password }); this.odbcTyped.add(key); this.odbcPushed.set(key, JSON.stringify({ user, password }));
    for (const x of sources) this.odbcTried.delete(x.id);
    await this.upgradeOdbc(); // its links of an earlier BaseCraft read their designs now
    return true;
  }
  /** The login dialog's defaults: the source's `user` param and the connector's label. */
  loginDefaults(key: string): { user: string; label: string } {
    const s = sourceRows(this.conn()).find((x) => x.kind === ODBC && odbcSourceKey(x) === key);
    // the label is the file's own text: the dialog also names the connection the login goes to
    const named = (label: string, connection: string): string => { const real = odbcLabel({ dsn: '', connection, user: '', password: '' }); return label.includes(real) ? label : `${label} (${real})`; };
    if (s) return { user: odbcParams(s).user, label: named(odbcParams(s).label, odbcParams(s).connection) };
    const pt = ODBC_KEY.test(key) ? this.odbcPassThroughs().find((p) => odbcCredKey(p.connection, p.user) === key) : undefined;
    return pt ? { user: pt.user, label: named(pt.label, pt.connection) } : this.remote.loginDefaults(key);
  }
  /** R12 (Stop): called out of db-host's queue, while another call runs: cancels the running remote statement (true), never
   *  touches the base. False: nothing remote running (a local query is stopped by the kill). */
  async interrupt(): Promise<boolean> {
    if (this.accessImporting) { this.stopAccessImport = true; this.exportAbort?.abort(); return true; } // the flag is read between two pages of the import
    if (this.odbcAbort) { this.odbcAbort.abort(); return true; }
    return this.remote.interrupt();
  }
  /** Convert to Local Table (R12), one front-end transaction: the link removed first (PF16: createTable refuses a link's name),
   *  a local table of its design (`external` dropped), its rows copied as stored in rowid order (AutoNumber values kept). Rows
   *  the local table refuses: bc:unsupportedTable, nothing changed (as copyTable). The data file's relations are not copied. */
  convertLink(name: string): OpResult {
    const link = this.linkOf(name);
    if (!link) return { ok: false, reason: 'notFound' };
    const front = this.writeDb();
    const at = this.where(link.name);
    const source = dataDesign(at.db, at.table); // bc:unsupportedTable: WITHOUT ROWID
    const fields = source.fields.map(({ name: n, props: { external: _external, ...props } }) => ({ name: n, props: props as FieldProps }));
    const cols = source.fields.map((x) => quoteIdent(x.name)).join(', ');
    const read = at.db.prepare(`SELECT ${cols} FROM ${quoteIdent(source.name)} ORDER BY rowid`);
    read.setReturnArrays(true);
    read.setReadBigInts(true); // values as stored: an integer beyond 2^53 too
    try {
      inTransaction(front, () => {
        removeLink(front, link.name);
        createTable(front, { ...source, name: link.name, fields });
        const ins = front.prepare(`INSERT INTO ${quoteIdent(link.name)} (${cols}) VALUES (${source.fields.map(() => '?').join(', ')})`);
        for (const row of read.iterate()) ins.run(...(row as unknown as SQLInputValue[]));
      });
    } catch (e) {
      const constraint = ((e as { errcode?: number }).errcode ?? 0) % 256 === 19; // as copyTable
      if (e instanceof DesignValidationError || constraint) throw new Error('bc:unsupportedTable');
      throw e;
    }
    this.closeUnused([link.sourceId]);
    return { ok: true };
  }

  /** Datasheet column widths of a local table; a link's belong to its file. */
  saveColumnWidths(table: string, widths: Record<string, number>): void {
    const server = this.remoteOf(table); // a server link keeps them in bc_links.props.meta (C7 R11)
    if (server) return patchLinkMeta(this.writeDb(), server.link.name, Object.fromEntries(Object.entries(widths).map(([k, w]) => [k, { columnWidth: w }])));
    this.noLink(table);
    this.layoutWrite((db) => setColumnWidths(db, table, widths));
  }

  /** The rest of a local table's datasheet layout (see setSheetLayout). */
  saveSheetLayout(table: string, layout: SheetLayout): void {
    if (this.linkOf(table)) return; // ponytail: a link keeps its column widths only (saveColumnWidths); the rest of its layout lasts the session
    if (!this.layoutWrite((db) => setSheetLayout(db, table, layout))) throw new Error('bc:notFound');
  }

  /** The table's data macros (T2). */
  dataMacros(table: string): DataMacros {
    this.noLink(table);
    return getDataMacros(this.conn(), tableDesign(this.conn(), table).name);
  }
  /** A user macro's RunDataMacro: the named macro `Table.Macro`, run in one transaction with its parameters (no record: the table's fields read Null). */
  async runDataMacro(macro: string, params: Record<string, CellInput>): ReturnType<typeof runNamedMacro> {
    const dot = macro.indexOf('.');
    if (dot < 1) throw new Error('bc:notFound');
    this.needContent();   // it writes the base's records: it waits for Enable Content, as an action query
    const db = this.writeDb(), design = tableDesign(db, macro.slice(0, dot)), name = macro.slice(dot + 1);
    if (!Object.keys(getDataMacros(db, design.name).named ?? {}).some((n) => sameName(n, name))) throw new Error('bc:notFound');
    return runNamedMacro(db, design, name, params, this.info);
  }
  /** Replaces them: the caller's set is checked (dataMacrosIssue) before anything is written. */
  saveDataMacros(table: string, macros: DataMacros): void {
    this.noLink(table);
    if (dataMacrosIssue(macros) !== null) throw new Error('bc:invalidDefinition');
    if (!setDataMacros(this.writeDb(), table, macros)) throw new Error('bc:notFound');
  }

  async testRules(table: string): Promise<{ field: string; rows: number }[]> {
    this.noLink(table);
    const db = this.conn();
    const design = tableDesign(db, table);
    const out: { field: string; rows: number }[] = [];
    for (const field of [...design.fields.map((fd) => fd.name), '']) { // '': the table's rule, its own line
      const rows = await countViolations(db, design, field, this.info);
      if (rows) out.push({ field, rows });
    }
    return out;
  }

  // Data methods are routed (R8): a link's rows are read and written on its source's connection, by that file's rules (R6).
  async count(table: string, filter?: FieldFilter[]): Promise<number> {
    if (this.remoteOf(table)) return (await this.remoteTablePage(table, { offset: 0, limit: 0, ...(filter ? { filter } : {}) })).total;
    const q = this.noRowidLink(table);
    if (q) return (await this.pageSource(q, { offset: 0, limit: 0, ...(filter ? { filter } : {}) })).total;
    const { db, table: t } = this.where(table);
    return countRows(db, dataDesign(db, t).name, filter, this.info.locale);
  }
  async page(table: string, req: PageRequest): Promise<RowPage> {
    if (this.remoteOf(table)) {
      const { offset, limit, filter, sort } = req;
      const p = await this.remoteTablePage(table, { offset, limit, ...(filter ? { filter } : {}), sort: sort ? [sort] : [] }, false); // the datasheet counts with count()
      return capped(req.maxBytes, { rows: p.rows.map((values, i) => ({ rowid: p.rowids[i] ?? NaN, values })) }); // NaN: read-only (R4)
    }
    const q = this.noRowidLink(table);
    if (q) {
      const { offset, limit, filter, sort } = req;
      const p = await this.pageSource(q, { offset, limit, ...(filter ? { filter } : {}), ...(sort ? { sort: [sort] } : {}) });
      return capped(req.maxBytes, { rows: p.rows.map((values) => ({ rowid: NaN, values })) }); // no rowid: nothing to write back (R7)
    }
    const { db, table: t } = this.where(table);
    return this.settled(() => readRows(db, dataDesign(db, t), req, this.info.locale, undefined, this.writeSeq()));
  }

  /** Python's begin_trans / commit_trans / rollback, DAO's: one transaction for the session (what the script drives through forms joins it), levels nested with
   *  savepoints, an inner rollback undoing its level only. The first level holds the write lock: one with no write for SCRIPT_TRANSACTION_LIMIT_MS (a message box
   *  left open, a script that waits) is rolled back and LOST: every write after it is refused (bc:transactionLost) until the script calls rollback or ends
   *  (`end`: rolls back what is open and clears the loss), so « all or none » is never broken. Every write inside goes through the usual write layer. */
  scriptTransaction(op: 'begin' | 'commit' | 'rollback' | 'end'): { depth: number; lost?: boolean } {
    const tx = this.scriptTx, db = this.conn();
    scriptTxByDb.set(db, tx);
    const dbs = (): DatabaseSync[] => [db, ...tx.linked];
    const finish = (): void => { tx.depth = 0; tx.linked.clear(); activeScript = null; if (tx.timer) { clearTimeout(tx.timer); tx.timer = null; } };
    const rollbackAll = (): void => { for (const d of dbs()) { try { rollbackScriptTransaction(d); } catch { /* a linked file that went away */ } } };
    if (op === 'end' || (op === 'rollback' && tx.lost && tx.depth === 0)) {
      const had = tx.depth, lost = tx.lost;
      if (had > 0) rollbackAll();
      finish();
      tx.lost = false;
      if (had || lost) this.seq++;
      return { depth: had, lost };
    }
    if (tx.lost) throw new Error(op === 'begin' ? 'bc:transactionLost' : `bc:transactionTooLong||${SCRIPT_TRANSACTION_LIMIT_MS / 1000}`);
    if (op === 'begin') {
      if (tx.depth >= MAX_SCRIPT_TRANSACTION_DEPTH) throw new Error(`bc:transactionDepth||${MAX_SCRIPT_TRANSACTION_DEPTH}`);
      if (tx.depth === 0) {
        beginScriptTransaction(db);
        tx.last = Date.now();
        activeScript = { db, tx };
        const arm = (wait: number): void => {
          tx.timer = setTimeout(() => {
            tx.timer = null;
            if (tx.depth === 0) return;
            const idle = Date.now() - tx.last;
            if (idle < SCRIPT_TRANSACTION_LIMIT_MS) return arm(SCRIPT_TRANSACTION_LIMIT_MS - idle);   // written since: the limit counts from the last write
            rollbackAll(); finish(); tx.lost = true; this.seq++;
          }, wait);
          tx.timer.unref?.();
        };
        arm(SCRIPT_TRANSACTION_LIMIT_MS);
      } else for (const d of dbs()) d.exec(`SAVEPOINT bcs_${tx.depth}`);
      tx.depth++;
      return { depth: tx.depth };
    }
    if (tx.depth === 0) throw new Error('bc:noTransaction');
    tx.last = Date.now();
    const level = tx.depth - 1;
    if (op === 'commit') {
      if (level === 0) { for (const d of tx.linked) commitScriptTransaction(d); commitScriptTransaction(db); }
      else for (const d of dbs()) d.exec(`RELEASE bcs_${level}`);
    } else if (level === 0) rollbackAll();
    else { for (const d of dbs()) { d.exec(`ROLLBACK TO bcs_${level}; RELEASE bcs_${level}`); notifyRollback(d); } }
    if (op === 'rollback') this.seq++;   // what was read inside is not the data any more (the domain functions' cache follows writeSeq)
    if (level === 0) finish(); else tx.depth = level;
    return { depth: level };
  }

  /** The write's result with the collisions another program's writes left in a key (told once, by the window). */
  private withNotices<R extends RowWriteResult>(db: DatabaseSync, r: R): R {
    const n = takeKeyNotices(db);
    return n.length && r.ok ? { ...r, keyNotices: n } : r;
  }
  async insert(table: string, values: Record<string, CellInput>, exact = false): Promise<RowWriteResult> {
    const r = this.remoteWritten(table);
    if (r) return remoteInsert(this.remoteCtx(), r.sourceId, r.t, values, { enforceMask: true, typed: !exact });
    const { db, table: t, link } = this.where(table, true);
    return this.withNotices(db, this.linkNamed(link, await this.inLink(link, () => insertRow(db, dataDesign(db, t), values, this.info, undefined, { enforceMask: true, typed: !exact })))); // datasheet entry: masked
  }
  /** A write to a linked file whose structure changed since the link's design was read (a column renamed by another user): the
   *  write layer meets the real schema and says `unknown field`; the user is told the link needs a refresh, in plain words (links-04). */
  private async inLink<T>(link: LinkRow | undefined, fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (link && e instanceof Error && /^unknown field: /.test(e.message)) throw new Error(`bc:linkUnavailable|structureChanged|${link.name}`, { cause: e });
      throw e;
    }
  }
  /** A refusal that names a table of a linked file by the name the file gives it: told by the link's name, which the user sees (links-05). */
  private linkNamed<T extends RowWriteResult>(link: LinkRow | undefined, r: T): T {
    if (!link || r.ok || !('errors' in r)) return r;
    const links = linkRows(this.conn()).filter((l) => l.sourceId === link.sourceId);
    return { ...r, errors: r.errors.map((e) => { const l = e.table === undefined ? undefined : links.find((x) => cacheTable(x) === e.table); return l ? { ...e, table: l.name } : e; }) };
  }
  /** A paste: the records of `rows`, each as `insert` writes it, in one transaction (the write layer's bulk run: its data macros read once, no read back); a refused record is answered where it stands. */
  async insertMany(table: string, rows: Record<string, CellInput>[]): Promise<InsertManyResult[]> {
    const one = (x: RowWriteResult): InsertManyResult => (x.ok ? { ok: true, rowid: x.rowid, ...(x.gone && { gone: true as const }) } : 'errors' in x ? { ok: false, errors: x.errors } : { ok: false, errors: [] });
    const r = this.remoteWritten(table);
    if (r) { const out: InsertManyResult[] = []; for (const v of rows) out.push(one(await remoteInsert(this.remoteCtx(), r.sourceId, r.t, v, { enforceMask: true, typed: true }))); return out; }
    const { db, table: t, link } = this.where(table, true);
    const design = dataDesign(db, t);
    return this.inLink(link, () => inTransactionAsync(db, async () => {
      const out: InsertManyResult[] = [];
      for (const v of rows) out.push(one(await insertRow(db, design, v, this.info, undefined, { enforceMask: true, typed: true, bulk: true })));
      return out;
    }));
  }
  /** expected: the record as read when editing began, by field name (C3 R8). */
  async update(table: string, rowid: RowRef, changes: Record<string, CellInput>, expected?: Record<string, SqlValue>, exact = false): Promise<RowWriteResult> {
    const r = this.remoteWritten(table);
    if (r) return remoteUpdate(this.remoteCtx(), r.sourceId, r.t, rowid, changes, { enforceMask: true, typed: !exact, expected });
    const { db, table: t, link } = this.where(table, true);
    return this.withNotices(db, this.linkNamed(link, await this.inLink(link, () => updateRow(db, dataDesign(db, t), localRowid(rowid), changes, this.info, undefined, { enforceMask: true, typed: !exact, expected }))));
  }
  /** Replace All: the records of `items`, each as `update` writes it (its own savepoint inside the group's transaction: a refused record leaves its neighbours),
   *  until one is refused or UPDATE_MANY_MS of work is spent; the caller asks again for the rest, so the write lock is let go between two groups. A failure ends the group, kept up to there. */
  async updateMany(table: string, items: { rowid: RowRef; changes: Record<string, CellInput>; expected?: Record<string, SqlValue> }[], exact = false): Promise<UpdateManyAnswer> {
    const out: UpdateManyAnswer = { results: [] };
    const start = Date.now();
    const more = () => out.results.at(-1)?.ok !== false && Date.now() - start < UPDATE_MANY_MS;
    const r = this.remoteWritten(table);
    if (r) { // a table on a server: one update a record
      try { for (const it of items) { if (!more()) break; const x = await remoteUpdate(this.remoteCtx(), r.sourceId, r.t, it.rowid, it.changes, { enforceMask: true, typed: !exact, expected: it.expected }); out.results.push(x.ok ? { ok: true, rowid: x.rowid } : x); } } catch (e) { out.error = e instanceof Error ? e.message : String(e); }
      return out;
    }
    const { db, table: t, link } = this.where(table, true);
    const design = dataDesign(db, t);
    await this.inLink(link, () => inTransactionAsync(db, async () => {
      try {
        for (const it of items) {
          if (!more()) break;
          const x = this.linkNamed(link, await updateRow(db, design, localRowid(it.rowid), it.changes, this.info, undefined, { enforceMask: true, typed: !exact, expected: it.expected }));
          out.results.push(x.ok ? { ok: true, rowid: x.rowid } : x);
        }
      } catch (e) { out.error = e instanceof Error ? e.message : String(e); }   // the records before it are kept
    }));
    takeKeyNotices(db);
    return out;
  }
  async delete(table: string, rowids: RowRef[]): Promise<DeleteResult> {
    const r = this.remoteWritten(table);
    if (r) return remoteDelete(this.remoteCtx(), r.sourceId, r.t, rowids);
    const { db, table: t } = this.where(table, true);
    return deleteRowsWithMacros(db, dataDesign(db, t), rowids.map(localRowid), this.info);
  }
  /** Attachment fields (C5): on the file that owns the table (a linked BaseCraft file's own bc_attachments); a server link: bc:serverNotSupported. */
  attachmentList(table: string, field: string, rowid: RowRef): AttachmentInfo[] {
    const { db, table: t } = this.where(table);
    return listAttachments(db, t, field, localRowid(rowid));
  }
  attachmentAdd(table: string, field: string, rowid: RowRef, files: { name: string; data: Uint8Array }[]): string[] {
    const { db, table: t } = this.where(table, true);
    return addAttachments(db, t, field, localRowid(rowid), files);
  }
  attachmentRemove(table: string, field: string, rowid: RowRef, id: number): void {
    const { db, table: t } = this.where(table, true);
    removeAttachment(db, t, field, localRowid(rowid), id);
  }
  attachmentGet(table: string, field: string, rowid: RowRef, id: number): { name: string; data: Uint8Array } {
    const { db, table: t } = this.where(table);
    return getAttachment(db, t, field, localRowid(rowid), id);
  }
  attachmentFaces(table: string, field: string, rowids: RowRef[], maxBytes?: number): (AttachmentFace | null)[] {
    const { db, table: t } = this.where(table);
    return facesOf(db, t, field, rowids.map(localRowid), maxBytes);
  }
  attachmentPreview(table: string, field: string, rowid: RowRef, id: number): string | null {
    const { db, table: t } = this.where(table);
    return previewAttachment(db, t, field, localRowid(rowid), id);
  }
  /** A table-field lookup resolves its Row Source in the file that owns the field (R6); a server link's, as the front-end
   *  resolves its names (C7 R12), its first LOOKUP_MAX rows read through pageSource. */
  async lookup(table: string, field: string): Promise<LookupData> {
    const r = this.remoteOf(table);
    if (!r) {
      const { db, table: t } = this.where(table);
      return lookupRows(db, tableDesign(db, t), field, this.info);
    }
    const design = this.remoteTable(r.link, r.source).design;
    const fd = design.fields.find((x) => x.name === field);
    const l = fd && lookupOf(fd);
    if (!l || l.kind === 'values') return lookupRows(this.conn(), design, field, this.info); // a value list reads no table
    const qc = this.qc();
    if (l.kind === 'fieldList') return fieldListRows(l, fieldNames(qc, l.table));
    return degradedSource(async () => {
      const src = rowSourceOf(qc, l);
      if (!src || this.passThrough(src.ref)) return NO_LIST; // a pass-through is no Row Source (C6 R9), as a local lookup
      const { fields } = await this.describeSource(src.ref);
      const first = fields[shownColumns(src.lookup.columnWidths, Math.min(src.lookup.columnCount ?? 1, fields.length))[0]!];
      const sort = src.table && first ? [{ field: first.name, dir: 'asc' as const }] : [];
      const { rows } = await this.pageSource(src.ref, { offset: 0, limit: LOOKUP_MAX, sort });
      return sourceListRows(src.lookup, fields, rows, this.info);
    }, NO_LIST);
  }

  /** R11: the front-end's relations, then, for each source that opens, its relations between two tables linked from it (a
   *  failing source contributes none). `localOnly` (the Relationships window): the front-end's only, no linked file opened. */
  listRelations(opts: { localOnly?: boolean } = {}): Relation[] {
    const front = this.conn();
    const out = listRelations(front);
    if (opts.localOnly) return out;
    const links = this.usableLinks();
    // C2 R8: an Access file has no relations, not loaded for them; a server's are not read in C4
    const skip = new Set(sourceRows(front).filter((x) => x.kind === 'access' || x.kind === ODBC || isServerKind(x.kind)).map((x) => x.id));
    for (const id of new Set(links.map((l) => l.sourceId))) {
      if (skip.has(id)) continue;
      try {
        const c = this.source(id);
        if (!c.db) continue;
        const named = (remote: string) => links.find((l) => l.sourceId === id && sameName(l.remote, remote))?.name;
        for (const r of listRelations(c.db)) {
          const parentTable = named(r.parentTable);
          const childTable = named(r.childTable);
          if (parentTable && childTable) out.push({ ...r, parentTable, childTable, linked: true });
        }
      } catch (e) { console.error(e); }
    }
    return out;
  }
  saveRelation(rel: Relation, originalName: string | null, rewrite = false): RelationResult {
    const link = [rel.parentTable, rel.childTable].find((n) => this.linkOf(n));
    if (link === undefined) return saveRelation(this.structureDb(), rel, originalName, this.info, { rewrite });
    const design = (n: string): TableDesign => { const d = this.qc().catalog.table(n); if (!d) throw new Error('bc:notFound'); return { ...d, name: this.linkOf(n)?.name ?? d.name }; };   // a link by the name it has here
    return saveLinkedRelation(this.writeDb(), rel, originalName, design(rel.parentTable), design(rel.childTable), link, this.info);
  }
  deleteRelation(name: string): OpResult {
    const r = listRelations(this.conn()).find((x) => sameName(x.name, name));
    if (r && !r.enforce && [r.parentTable, r.childTable].some((n) => this.linkOf(n))) { this.writeDb().prepare('DELETE FROM bc_relations WHERE name = ?').run(r.name); return { ok: true }; }   // a relation to a linked table has no key to take away
    return deleteRelation(this.structureDb(), name, this.info);
  }
  relationsLayout(): RelationsLayout { return relationsLayout(this.conn()); }
  saveRelationsLayout(layout: RelationsLayout): void { saveRelationsLayout(this.writeDb(), layout); }
  cascadeChildren(table: string): CascadeChild[] {
    const { db, table: t, link } = this.where(table);
    return cascadeChildren(db, t).map((c) => { // the file's names, as the front-end knows them
      const n = (name: string) => linkRows(this.conn()).find((l) => link && l.sourceId === link.sourceId && sameName(l.remote, name))?.name ?? name;
      return link ? { ...c, table: n(c.table) } : c;
    });
  }

  importPreview(path: string, spec: ImportSpec | null, fieldPrefix: string): TextPreview {
    this.conn();
    return previewText(path, spec, this.info, fieldPrefix);
  }
  importRun(path: string, plan: ImportPlan, texts: ImportTexts, tick?: (done: number, total: number) => Promise<void>): Promise<ImportResult> {
    this.noLink(plan.target.table);
    // it yields between blocks (tick): a total cached meanwhile must not outlive the import
    return runImport(this.structureDb(), path, plan, this.info, texts, tick).finally(() => { this.seq++; });
  }
  importExcelPreview(path: string, sheet: string | null, hasHeader: boolean | null, fieldPrefix: string): Promise<ExcelPreview> {
    this.conn();
    return previewExcel(path, sheet, hasHeader, this.info, fieldPrefix);
  }
  /** The plan carries the user's fields and target; its spec is replaced by EXCEL_SPEC (the sheet's header row is dropped by the source). */
  async importExcelRun(path: string, sheet: string, hasHeader: boolean, plan: ImportPlan, texts: ImportTexts, tick?: (done: number, total: number) => Promise<void>): Promise<ImportResult> {
    this.noLink(plan.target.table);
    const db = this.structureDb();
    await tick?.(0, 0); // the box shows at once: reading a long sheet takes a while before the first block
    const { records } = await readSheet(path, sheet);
    checkSheetWidth(records);
    const spec = { ...EXCEL_SPEC, fields: plan.spec.fields };
    return runImport(db, excelSource(records, hasHeader), { ...plan, spec }, this.info, texts, tick).finally(() => { this.seq++; });
  }
  importSpecs(): Record<string, ImportSpec> { return loadSpecs(this.conn()); }

  listObjects(kind?: ObjectKind): ObjectSummary[] { return listObjects(this.conn(), kind); }
  getObject(kind: ObjectKind, name: string): { name: string; definition: unknown } {
    const o = getObject(this.conn(), kind, name);
    if (!o) throw new Error('bc:notFound');
    return o;
  }
  /** A query is checked and bound first (bc:invalidQuery|…, bc:queryBind|…, cycle included): nothing is written then. */
  saveObject(kind: ObjectKind, name: string, definition: unknown, originalName: string | null): OpResult {
    const db = this.writeDb();
    if (kind === 'module') { if (!isModuleName(name.normalize('NFC'))) return { ok: false, reason: 'badModuleName' }; parseModuleDef(definition); }
    if (kind === 'query') checkQueryDefinition(this.qc(), name.normalize('NFC'), definition, this.connectors);
    if (kind === 'query') { this.dropSnapshot(name); if (originalName !== null) this.dropSnapshot(originalName); }
    if (!hasCodeBehind(kind)) return saveObject(db, kind, name, definition, originalName);
    const to = name.normalize('NFC'), renamed = originalName !== null && !sameName(originalName, to);
    if (originalName === null || renamed) { const no = codeBehindRefusal(db, kind, to, originalName ?? undefined, renamed ? originalName : undefined); if (no) return no; }
    return inTransaction(db, () => {
      const r = saveObject(db, kind, name, definition, originalName);
      if (r.ok && renamed) renameCodeBehind(db, kind, originalName, to);
      return r;
    });
  }
  async renameObject(kind: ObjectKind, oldName: string, newName: string, labels?: LogLabels): Promise<RenameResult> {
    if (kind === 'query') this.dropSnapshot(oldName);
    const db = this.writeDb();
    const to = newName.normalize('NFC');
    if (kind === 'module' && !isModuleName(to)) return { ok: false, reason: 'badModuleName' };
    const no = hasCodeBehind(kind) && !sameName(oldName, to) ? codeBehindRefusal(db, kind, to, oldName, oldName) : null;
    if (no) return no;
    const { r, autoCorrect } = await this.autoCorrected(kind === 'module' || oldName === to ? [] : [{ k: 'object', kind, from: oldName, to }], labels, (then) =>
      inTransactionAsync(db, async () => {
        const x = renameObject(db, kind, oldName, newName);
        if (x.ok && hasCodeBehind(kind)) renameCodeBehind(db, kind, oldName, to);
        if (x.ok) await then?.(db);
        return x;
      }));
    return r.ok && autoCorrect ? { ok: true, autoCorrect } : r as RenameResult;
  }
  deleteObject(kind: ObjectKind, name: string): OpResult {
    if (kind === 'query') this.dropSnapshot(name);
    const db = this.writeDb();
    return inTransaction(db, () => {
      const r = deleteObject(db, kind, name);
      if (r.ok && hasCodeBehind(kind)) deleteCodeBehind(db, kind, name);
      return r;
    });
  }
  copyObject(kind: ObjectKind, name: string, newName: string): OpResult {
    const db = this.writeDb();
    if (kind === 'module' && !isModuleName(newName.normalize('NFC'))) return { ok: false, reason: 'badModuleName' };
    if (!hasCodeBehind(kind)) return copyObject(db, kind, name, newName);
    const no = codeBehindRefusal(db, kind, newName.normalize('NFC'), undefined, name);
    if (no) return no;
    return inTransaction(db, () => {
      const r = copyObject(db, kind, name, newName);
      if (r.ok) copyCodeBehind(db, kind, name, newName);
      return r;
    });
  }
  /** Properties dialog: a table keeps it in its metadata, an object in bc_objects. */
  setDescription(kind: ObjectKind | 'table', name: string, description: string | null): OpResult {
    const db = this.writeDb();
    if (kind !== 'table') return setObjectDescription(db, kind, name, description);
    const link = this.linkOf(name);
    if (link) { setLinkDescription(db, link.name, description); return { ok: true }; } // R8: bc_links.props.description
    return setTableDescription(db, name, description) ? { ok: true } : { ok: false, reason: 'notFound' };
  }

  /** A table record source: where it lives, and its data design (bc:notFound for neither a table nor a link of that name). */
  private sourceTable(name: string): { db: DatabaseSync; d: TableDesign } {
    const at = this.where(name);
    if (!at.link && !tableNames(at.db).some((x) => sameName(x, name))) throw new Error('bc:notFound');
    return { db: at.db, d: dataDesign(at.db, at.table) };
  }
  /** `query` and `sql`: src/main/query/source.ts (A3). A link is updatable when its source is writable and its table has a real
   *  rowid (R7: a WITHOUT ROWID table links read-only). */
  async describeSource(ref: RecordSourceRef, params?: Record<string, CellInput> /* a crosstab's (B4 R11) */): Promise<SourceInfo> {
    const pt = this.passThrough(ref);
    if (pt) { // C6 R7: run when this window has no snapshot of it; its columns have no origin (PassThrough is no table of the front-end)
      const info = toSourceInfo((await this.snapshotOf(pt, ref, false, true)).bound);
      return { ...info, fields: info.fields.map(({ origin: _origin, ...f }) => f) };
    }
    if (ref.kind !== 'table') {
      const ctx = this.remoteCtx();
      const b = resolve(ctx.qc, ref);
      if (!b.crosstab || !ctx.qc.remote!(b.source)) return b.crosstab ? this.withServers(ctx, b, params, () => describeQuerySource(ctx.qc, ref, this.info, params, b)) : describeQuerySource(ctx.qc, ref, this.info, params, b);
      // C7 R15: a crosstab on a server source: headings read on the server
      if (b.crosstab.headings !== 'fixed' && b.params.length && !params) return { ...toSourceInfo(b), crosstab: { headings: 'needsParameters' } };
      return toSourceInfo(await remoteExpandCrosstab(ctx, b, b.crosstab.headings === 'fixed' ? {} : paramValues(b, params ?? {}, this.info)));
    }
    const r = this.remoteOf(ref.name);
    if (r) {
      const t = this.remoteTable(r.link, r.source);
      const fields = t.design.fields.map((x) => ({ name: x.name, type: x.props.type, props: x.props, origin: { table: t.name, field: x.name } }));
      const readOnly = t.design.fields.filter((x) => serverComputed(x.props)).map((x) => x.name); // M2: shown read-only, never refused at save
      return { fields, updatable: t.key.length > 0 && this.serverWritable(r.source), keyTable: t.name, parameters: [], // R9: keyless = read-only
        tables: [{ table: t.name, role: 'key', readOnly, lookupBy: [] }] };
    }
    const at = this.where(ref.name);
    const d = at.link ? this.linkDesign(at) : this.sourceTable(ref.name).d;
    const updatable = at.link ? at.writable && hasRealRowid(at.db, tableDesign(at.db, at.table)) : !this.localReadOnly; // the file's own design: its name is the SQL's
    const fields = d.fields.map((x) => ({ name: x.name, type: x.props.type, props: x.props, origin: { table: d.name, field: x.name } }));
    const readOnly = d.fields.filter((x) => isCalculated(x.props)).map((x) => x.name); // Calculated fields: stored by the write layer, read-only in a form
    return { fields, updatable, keyTable: d.name, parameters: [], ...(readOnly.length && !at.link ? { tables: [{ table: d.name, role: 'key' as const, readOnly, lookupBy: [] }] } : {}) };
  }
  /** A local or linked BaseCraft table read by key (readRowsByKey); undefined for a server table, a link without a rowid, or keys no foreign key joins. */
  private pageByKey(name: string, by: NonNullable<SourcePageRequest['byKey']>, offset: number, limit: number, maxBytes?: number): SourcePage | undefined {
    if (this.remoteOf(name) || this.noRowidLink(name)) return undefined;
    const { db, d } = this.sourceTable(name);
    const page = readRowsByKey(db, d, by, offset, limit, maxBytes);
    return page && { rows: page.rows.map((r) => r.values), rowids: page.rows.map((r) => r.rowid), total: -1 };
  }
  /** Filtered as rows.page filters (compileFilter), and by `req.where`; `total` counts the kept rows. Contract 1.2: a sort or filter field the
   *  table lacks rejects bc:notFound, a criterion compileFilter refuses rejects bc:invalidArgument (rows.page keeps
   *  bc:invalidArgument for an unknown sort field and bc:invalidFilter). A table has no params. */
  /** A page of a source; for the web (`req.maxBytes`) one that weighs more than the cap is `bc:tooLarge` (a table is counted as its rows are read, the rest here). */
  async pageSource(ref: RecordSourceRef, req: SourcePageRequest): Promise<SourcePage> {
    return capped(req.maxBytes, await this.readSource(ref, req));
  }
  private async readSource(ref: RecordSourceRef, req: SourcePageRequest): Promise<SourcePage> {
    if (req.keysOnly && ref.kind !== 'table') { if (req.limit > MAX_PAGE_ROWS) throw new Error('bc:invalidArgument'); const { keysOnly: _only, ...rest } = req; return { ...(await this.pageSource(ref, rest)), rows: [] }; }   // a query runs as it does, no larger than any page of it: only its values are not sent
    const pt = this.passThrough(ref);
    if (pt) { // C6 R1: sorted, filtered and counted on the snapshot; a pass-through takes no parameters
      if (req.rowids) throw new Error('bc:invalidArgument');   // no key on its rows
      const s = await this.snapshotOf(pt, req, req.fresh === true, false);
      return pageQuerySource(s.db, ref as QueryRef, { ...req, params: {} }, { info: this.info, writeSeq: () => 0 }, s.bound);
    }
    if (req.byKey) {   // the values of a multivalued field by their parent's key: through the index when the table can say it is exact, else by criteria (a superset: the caller keeps the exact keys)
      if (ref.kind !== 'table' || req.rowids) throw new Error('bc:invalidArgument');
      if (!req.byKey.keys.length) return { rows: [], rowids: [], total: -1 };
      const fast = this.pageByKey(ref.name, req.byKey, req.offset, req.limit, req.maxBytes);
      if (fast) return fast;
      req = { ...req, filter: [...(req.filter ?? []), ...keyFilters(req.byKey)] };
    }
    if (ref.kind !== 'table') {
      const ctx = this.remoteCtx();
      const b = resolve(ctx.qc, ref);
      if (!ctx.qc.remote!(b.source)) return this.withServers(ctx, b, req.params ?? {}, () => this.settled(() => pageQuerySource(ctx.qc, ref, req, this.queryCtx(), b)));
      if (req.rowids) throw new Error('bc:invalidArgument');   // ponytail: no read by key on a server query (the caller scans); a key criterion in remotePageSource if it matters
      if (!b.crosstab) return this.serverPage(ctx, ref, b, req);
      // C7 R15: headings read on the server; a heading gone: its sort and criteria go, the page brings the columns (as pageQuerySource, B4 R14)
      const x = await remoteExpandCrosstab(ctx, b, paramValues(b, req.params ?? {}, this.info));
      const shown = (field: string) => x.columns.some((c) => sameName(c.name, field));
      const page = await remotePageSource(ctx, x, { ...req, sort: (req.sort ?? []).filter((v) => shown(v.field)), filter: (req.filter ?? []).filter((v) => shown(v.field)) });
      return { ...page, columns: x.columns.map((c) => c.name) };
    }
    if (this.remoteOf(ref.name)) { if (req.rowids) throw new Error('bc:invalidArgument'); return this.remoteTablePage(ref.name, req); }   // ponytail: as a server query
    const q = this.noRowidLink(ref.name);
    if (q) return await this.pageSource(q, req);
    const { db, d } = this.sourceTable(ref.name);
    if (req.rowids) {
      if (req.rowids.some((x) => typeof x !== 'number')) throw new Error('bc:invalidArgument');
      const { rows } = readRowsByRowid(db, d, req.rowids as number[], req.maxBytes);
      return { rows: rows.map((r) => r.values), rowids: rows.map((r) => r.rowid), total: rows.length };
    }
    const filter = req.filter ?? [];
    const missing = (name: string) => !d.fields.some((x) => sameName(x.name, name));
    const drawn = filter.some((f) => missing(f.field)) ? multiColumnsOf(db, d.name).map((c) => c.field) : [];   // a criterion on a multivalued column the datasheet draws (rows.ts)
    if (filter.some((f) => missing(f.field) && !drawn.some((n) => sameName(n, f.field))) || (req.sort ?? []).some((s) => missing(s.field))) throw new Error('bc:notFound');
    try {
      const { where } = req;
      if (req.keysOnly) { const ids = this.settled(() => readRowIds(db, d, { offset: req.offset, limit: req.limit, filter, ...(where !== undefined ? { where } : {}) }, this.info.locale, req.sort ?? [], this.writeSeq())); return { rows: [], rowids: ids, total: -1 }; }
      const { rows } = this.settled(() => readRows(db, d, { offset: req.offset, limit: req.limit, filter, ...(where !== undefined ? { where } : {}), ...(req.maxBytes !== undefined ? { maxBytes: req.maxBytes } : {}) }, this.info.locale, req.sort ?? [], this.writeSeq()));
      const aggregates = req.aggregates && aggregateRows(db, d, req.aggregates, filter, this.info.locale, where);
      // a page shorter than its limit shows where the rows end: no second read to count them
      return { rows: rows.map((r) => r.values), rowids: rows.map((r) => r.rowid), total: req.limit > 0 && rows.length < req.limit && (rows.length > 0 || req.offset === 0) ? req.offset + rows.length : countRows(db, d.name, filter, this.info.locale, where), ...(aggregates ? { aggregates } : {}) };
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('bc:invalidFilter')) throw new Error(e.message.startsWith('bc:invalidFilter|') ? e.message.replace('invalidFilter', 'invalidArgument') : 'bc:invalidArgument');   // R6: the unknown function's name stays
      throw e;
    }
  }
  /** A domain function (DLookup, DCount…) of an expression: the value over a table or saved query, local, linked file or server. Reads only. */
  async domain(req: DomainRequest): Promise<DomainAnswer> {
    const r = { ...req, locale: req.locale ?? this.info.locale };
    try {
      return domainAnswer(this.qc(), r, r.params, true);
    } catch (e) {
      // a saved query that asks for a parameter: the renderer knows the value (a control, a TempVar) and asks again
      if (e instanceof ExprRuntimeError && e.detail?.startsWith('bc:missingParameter||')) throw new Error(e.detail);
      if (!(e instanceof ExprRuntimeError && e.detail === 'serverDomain')) throw e;
    }
    // a server's table: the same SELECT, read through the connector (a page of one row)
    const ref: RecordSourceRef = { kind: 'sql', sql: printSql({ params: [], body: domainSelect(r, (n) => Object.hasOwn(LIBRARY, n)) }) };
    const [info, page] = await Promise.all([this.describeSource(ref), this.pageSource(ref, { offset: 0, limit: 1, count: false })]);
    const f = info.fields[0];
    const v = page.rows.length && f ? fromStored({ name: '', props: defaultProps(f.type) }, page.rows[0]![0] ?? null) : null;
    return { value: r.fn === 'DCount' && v === null ? { t: 'num', v: 0 } : v, keep: false };
  }
  /** F4: the grouped rows of a chart (src/main/chart-data.ts). Reads only, so it works on a read-only base. */
  chartData(req: ChartDataRequest): Promise<ChartData> {
    return chartData(this, req);
  }
  /** C6: the saved pass-through `ref` names, if it is one. */
  private passThrough(ref: RecordSourceRef): { name: string; sql: string; pt: PassThroughProps } | null {
    if (ref.kind !== 'query') return null;
    const o = getObject(this.conn(), 'query', ref.name);
    const pt = o && passThroughOf(o.definition);
    return pt ? { name: o.name, sql: parseQueryDefinition(o.definition).sql, pt } : null;
  }
  /** C6 R7: the pass-through's snapshot for `call`; it runs when there is none, or when `fresh` (an open, a Requery) unless
   *  the snapshot was made by a describe and no page has read it since (an open runs once, whatever else is read between). Returns Records No is no record source: bc:notSelectQuery, nothing sent (G1: Returns
   *  Records Yes is not active content, no needContent here).
   *  ponytail: one snapshot per query per window — a second view opening the same pass-through re-runs it and the first view's
   *  next pages read the new result; a snapshot id in the page request if it matters. */
  private async snapshotOf(q: { name: string; sql: string; pt: PassThroughProps }, call: object, fresh: boolean, byDescribe: boolean) {
    if (!q.pt.returnsRecords) throw new Error('bc:notSelectQuery');
    const key = foldName(q.name);
    const held = this.snapshots.get(key);
    // a fresh page does not re-run a snapshot a describe made that no page has read yet (an open: any number of describes first), nor
    // one this very call made or last read (db-host's retry of the call)
    if (held && (!fresh || (held.byDescribe && !held.pagedBy) || held.call === call || held.pagedBy === call)) { if (!byDescribe) held.pagedBy = call; return held; }
    // ponytail: the whole result in db-host's memory (pg buffers it), twice while it loads; a cursor (pg-cursor, a new dependency) if
    // results outgrow it — docs/postgresql.md says to filter on the server.
    const r = await this.native(q.pt, q.sql);
    if (this.closed) throw new Error('bc:cannotOpen'); // closed during the run: no snapshot made (nothing would close it), as conn()
    const db = loadSnapshot(snapshotDesign(r.columns), r.rows);
    let bound: BoundQuery;
    try {
      bound = resolve(db, { kind: 'sql', sql: `SELECT * FROM [${PT_TABLE}]` });
    } catch (e) {
      db.close();
      throw e;
    }
    bound.updatable = false;
    this.snapshots.get(key)?.db.close();
    const s = { db, bound, call, byDescribe, pagedBy: byDescribe ? null : call };
    this.snapshots.set(key, s);
    return s;
  }
  private dropSnapshot(name: string): void {
    const key = foldName(name);
    this.snapshots.get(key)?.db.close();
    this.snapshots.delete(key);
  }
  /** B4: a record of an updatable query (src/main/query/join-write.ts); a read-only base: ReadOnlyError. */
  async saveSource(ref: QueryRef, req: SourceSaveRequest): Promise<SourceSaveResult> {
    if (!this.web) this.writeDb(); // a read-only front-end: ReadOnlyError before anything is bound (the web one is read-only by design: only a server source is written, below)
    const ctx = this.remoteCtx();
    const qc = ctx.qc;
    const b = resolve(qc, ref);
    if (qc.remote!(b.source)) { if (this.web) this.remoteTick(); return remoteSaveSource(ctx, b, req, { enforceMask: true, typed: true }); } // R9, C5 R16
    const keyless = keylessRow(req.rowid);   // a row of an outer join with no key record: its reference names the record it has
    const rowid = req.rowid === null || keyless ? null : localRowid(req.rowid);
    const kl = keyless ? { ...keyless, ref: req.rowid as string } : undefined;
    // over several sources the key table is this base's (resolve): it is written on the front-end, the others on their own source
    if (isMixed(b.source)) { const front = qc.dbOf(LOCAL_SOURCE, true); qc.dbOf(b.source, false); return saveSourceRow(front, b, { ...req, rowid, ...(kl && { keyless: kl }) }, this.info, { of: (source) => qc.dbOf(source, true), attach: () => { qc.dbOf(b.source, false); } }); }   // attached first: the locator reads the other sources
    return saveSourceRow(qc.dbOf(b.source, true), b, { ...req, rowid, ...(kl && { keyless: kl }) }, this.info);
  }
  /** B4 R4: AutoLookup; reads only. On a server source, by the connector's find (C5 R16). */
  async autoLookup(ref: QueryRef, values: Record<string, CellInput>): Promise<Record<string, SqlValue>> {
    const ctx = this.remoteCtx();
    const b = resolve(ctx.qc, ref);
    if (ctx.qc.remote!(b.source)) return remoteAutoLookup(ctx, b, values);
    return autoLookup(ctx.qc.dbOf(b.source, false), b, values, this.info);
  }
  /** `fields`: the source's columns; an Attachment column of a table is exported as its files' names (a query's: its raw value, ponytail).
   *  One pass over a table of this base or of a linked file read in its own order (no sort): a page asked right after the one
   *  before it is read after that page's last record (readRows `after`, `total` -1), where an offset walks the table from its
   *  start, and counts it, again for every page (1,000,000 records of 200 fields: 200 pages that read as much as 100 passes
   *  over the table, 6 minutes for a text file). Each page is still a statement of its own, nothing stays open between two
   *  pages: a record deleted meanwhile no longer shifts the next page, one added after the last record written comes in its turn.
   *  ponytail: a query, and a table sorted through an index, still page by offset; a key on the query's own order if a big one is exported. */
  private exportPager(src: ExportSource, fields: SourceField[] = []): (offset: number, limit: number) => Promise<SourcePage> {
    const { ref, params, sort, filter, where } = src;
    const att = ref.kind === 'table' && !this.remoteOf(ref.name) ? fields.flatMap((f, i) => (f.type === 'attachment' ? [i] : [])) : [];
    let next = -1, last = NaN; // the offset that follows the page just read, and its last rowid: -1 when the next page cannot be read by key
    return async (offset, limit) => {
      const keyed = ref.kind === 'table' && offset > 0 && offset === next;
      let p: SourcePage;
      if (keyed) {
        const { db, d } = this.sourceTable(ref.name);
        const { rows } = readRows(db, d, { offset: 0, limit, after: last, ...(filter ? { filter } : {}), ...(where !== undefined ? { where } : {}) }, this.info.locale, []);
        p = { rows: rows.map((r) => r.values), rowids: rows.map((r) => r.rowid as number), total: -1 };
      } else p = await this.pageSource(ref, { offset, limit, ...(sort ? { sort } : {}), ...(filter ? { filter } : {}), ...(params ? { params } : {}), ...(where !== undefined ? { where } : {}) });
      if (limit > 0) {
        const id = p.rowids[p.rowids.length - 1];
        const byKey = ref.kind === 'table' && !sort?.length && typeof id === 'number' && Number.isFinite(id) && !this.remoteOf(ref.name) && !this.noRowidLink(ref.name);
        next = byKey ? offset + p.rows.length : -1;
        if (byKey) last = id;
      }
      if (!att.length || ref.kind !== 'table') return p;
      const { db, d } = this.sourceTable(ref.name);
      return { ...p, rows: p.rows.map((row, r) => row.map((v, i) => (att.includes(i) && typeof p.rowids[r] === 'number' ? attachmentNames(db, d, d.fields.find((x) => x.name === fields[i]!.name)!, p.rowids[r] as number) : v))) };
    };
  }
  /** The fields an export writes and its pager: all of the source's, or (web, `src.columns`) only the named ones. */
  private async exportParts(src: ExportSource): Promise<{ fields: SourceField[]; page: (offset: number, limit: number) => Promise<SourcePage> }> {
    const { fields } = await this.describeSource(src.ref, src.params);
    const page = this.exportPager(src, fields);
    if (!src.columns) return { fields, page };
    const keep = new Set(src.columns.map(foldName));
    const idx = fields.flatMap((f, i) => (keep.has(foldName(f.name)) ? [i] : []));
    return { fields: idx.map((i) => fields[i]!), page: async (o, l) => { const p = await page(o, l); return { ...p, rows: p.rows.map((r) => idx.map((i) => r[i]!)) }; } };
  }
  /** Writes the source (the datasheet's pages: pageSource, with its parameters, sort and filter) to `path`, a path the main
   *  process got from a save dialog. Reads only: allowed on a read-only base. Throws bc:writeFailed; the old file is kept. */
  async exportText(src: ExportSource, spec: ExportTextSpec, path: string, texts: { yes: string; no: string; neutralise?: boolean; keepNumbers?: boolean },
    tick?: (done: number, total: number) => Promise<void>): Promise<ExportResult> {
    return this.consistent(async () => {
      const { fields, page } = await this.exportParts(src);
      return writeTextExport({ fields, spec, path, tick, texts: { ...texts, info: this.info }, page });
    });
  }
  /** The pages of an export are short reads, one after the other, never one read transaction held (a colleague's save would wait for it, then fail as busy). The window
   *  that exports is blocked, so alone on its data the file is one exact state. The stamp (this connection's writes, other connections' commits: PRAGMA data_version,
   *  the linked files' versions) is taken before the first page and after the last: moved, somebody wrote meanwhile, and the result says so (warnings.changed) instead of
   *  pretending. No automatic retry. A failure or a refusal ends as it is. */
  private async consistent<T extends { ok: boolean; warnings?: ExportWarnings }>(run: () => Promise<T>): Promise<T> {
    const before = this.exportStamp();
    const r = await run();
    if (r.ok && r.warnings && !this.sameStamp(before, this.exportStamp())) r.warnings.changed = true;
    return r;
  }
  /** The front-end's data_version, this connection's writes, and the data_version of each linked source already open: a source the export opens itself (its first
   *  use in the session) moves no stamp, only a commit of somebody else does. */
  private exportStamp(): { local: string; links: Map<string, number> } {
    return { local: `${(this.conn().prepare('PRAGMA data_version').get() as { data_version: number }).data_version}|${(this.conn().prepare('SELECT total_changes() AS c').get() as { c: number }).c}`, links: this.links.versionsById() };
  }
  private sameStamp(a: { local: string; links: Map<string, number> }, b: { local: string; links: Map<string, number> }): boolean {
    if (a.local !== b.local) return false;
    for (const [id, v] of a.links) if (b.links.get(id) !== v) return false;
    return true;
  }
  /** The rows an export of `src` holds (the main process refuses an Excel export above the sheet limit before asking where). */
  async exportRowCount(src: ExportSource): Promise<number> { return (await this.exportPager(src)(0, 0)).total; }
  /** As exportText, to an .xlsx workbook with one sheet named `sheet`: typed cells, never formulas. A source above the Excel row
   *  limit resolves { ok: false, reason: 'tooManyRows' } and writes nothing. */
  async exportExcel(src: ExportSource, path: string, sheet: string, tick?: (done: number, total: number) => Promise<void>): Promise<ExportResult> {
    return this.consistent(async () => {
      const { fields, page } = await this.exportParts(src);
      return writeExcelExport({ fields, path, sheet, tick, info: this.info, page });
    });
  }
  /** As exportText, to an XML file in Access's data format (`format` xml: `name`, the table or query, is the record element) or an
   *  HTML table (F1, F5). */
  async exportMarkup(src: ExportSource, format: 'xml' | 'html' | 'rtf' | 'dbf', name: string, path: string, texts: { yes: string; no: string; neutralise?: boolean },
    tick?: (done: number, total: number) => Promise<void>): Promise<ExportResult> {
    return this.consistent(async () => {
      const { fields, page } = await this.exportParts(src);
      if (format === 'rtf') return writeRtfExport({ name, fields, path, tick, texts: { ...texts, info: this.info }, page });
      if (format === 'dbf') return writeDbfExport({ fields, path, tick, page });
      return writeMarkupExport({ format, name, fields, path, tick, texts: { ...texts, info: this.info }, page });
    });
  }
  /** Export › ODBC Database: the source written as a new table on a PostgreSQL or SQL Server server (reads this base only; the server's
   *  transaction rolls back on a failure or a Cancel, which `tick` signals by throwing bc:exportCancelled). */
  async exportToServer(src: ExportSource, req: ServerExportRequest, tick: (done: number, total: number) => Promise<void>): Promise<ServerExportResult> {
    const { fields, page } = await this.exportParts(src);
    const { connector, p } = this.connectorOf(req.kind, req.params);
    try {
      return await this.remote.once(req.kind, { ...(p as object), timeout: 0 }, true, (c, caps) => runServerExport({
        c, caps, label: connector.label(p), schema: req.schema, table: req.table, replace: req.replace === true, fields, isTable: src.ref.kind === 'table', page, tick }));
    } catch (e) {
      if (isLost(e)) throw new Error(`bc:linkUnavailable|cannotConnect|${connector.label(p)}`, { cause: e });
      throw e;
    }
  }
  /** F4: the saved exports (reads), saved and deleted by name (a read-only base: ReadOnlyError). */
  savedExports(): Record<string, SavedExport> { return loadSavedExports(this.conn()); }
  saveSavedExport(name: string, e: SavedExport): void { saveSavedExport(this.writeDb(), name, e); }
  deleteSavedExport(name: string): void { deleteSavedExport(this.writeDb(), name); }
  savedImports(): Record<string, SavedImport> { return loadSavedImports(this.conn()); }
  saveSavedImport(name: string, i: SavedImport): void { saveSavedImport(this.writeDb(), name, i); }
  deleteSavedImport(name: string): void { deleteSavedImport(this.writeDb(), name); }
  saveImportSpec(name: string, spec: ImportSpec): void { saveSpec(this.writeDb(), name, spec); }

  /** Active content (R3) and the base's identity, for the main process's decision (trust.ts). */
  /** Startup options (B3): read-only allowed; a wrong key reads as its default (R12). */
  startup(): StartupOptions { return startupOptions(this.conn()); }
  /** The data file option changed is a structure call (C3 R4): turned off while others write shared, the next opener would take
   *  the plain-base path (exclusive lock, reconcile) beside them. */
  saveStartup(o: StartupOptions): void {
    saveStartupOptions(o.dataFile !== startupOptions(this.conn()).dataFile ? this.structureDb() : this.writeDb(), o);
  }
  /** G2: the web whitelist ("Publish for web"); null when none, or when the stored one does not parse. */
  webApp(): WebApp | null { try { return webAppOptions(this.conn()); } catch { return null; } }
  saveWebApp(app: WebApp): void { saveWebApp(this.writeDb(), app); }
  /** C7: the base's sort order (applied, and the one waiting for Compact and Repair). */
  sortOrder(): SortOrderState { return readSortOrder(this.conn()); }
  setSortOrder(id: SortOrderId): void { setPendingSortOrder(this.writeDb(), id); }
  /** Navigation Pane options: read-only allowed. */
  navOptions(): NavOptions { return navOptions(this.conn()); }
  saveNavOptions(o: NavOptions): void { this.layoutWrite((db) => saveNavOptions(db, o)); }
  /** Default theme of the base (F2): read-only allowed; an invalid stored value reads as the built-in theme. */
  baseTheme(): Theme { return baseTheme(this.conn()); }
  saveBaseTheme(t: Theme): void { saveBaseTheme(this.writeDb(), t); }
  /** Shared image gallery (F3): reads work read-only; add, replace and remove need the write handle. */
  listResources(): ResourceInfo[] { return listResources(this.conn()); }
  getResources(names: string[]): Record<string, string> { return getResources(this.conn(), names); }
  addResource(name: string, dataUrl: string): string { return addResource(this.writeDb(), name, dataUrl); }
  replaceResource(name: string, dataUrl: string): void { replaceResource(this.writeDb(), name, dataUrl); }
  removeResource(name: string): void { removeResource(this.writeDb(), name); }
  /** Theme "all matching objects": the base default and the removal of every saved override of `kind`, in one transaction
   *  (the open documents in `skip` get the removal as an edit of their own). */
  applyThemeToAll(t: Theme, kind: 'form' | 'report', skip: string[]): { cleared: number } {
    const db = this.writeDb();
    return inTransaction(db, () => { saveBaseTheme(db, t); return { cleared: clearThemeOverrides(db, kind, skip) }; });
  }
  activeContent(): ActiveContent { return activeContent(this.conn(), { path: this.frontEndPath, platform: this.deps.probe.platform }); }
  dbUuid(): string {
    return (this.conn().prepare(`SELECT value FROM bc_meta WHERE key = 'db_uuid'`).get() as { value: string } | undefined)?.value ?? '';
  }
  setContentEnabled(fingerprint: string | null, trusted = false): void { this.enabledContent = fingerprint; this.trusted = trusted; if (this.db) resyncGate(this.db); this.links.allowForeign(fingerprint !== null); if (this.db) this.syncOdbcLogins(); }
  /** Read again at every call: content changed by another connection since it was enabled (an action query or a macro added
   *  or edited elsewhere) is not the content enabled, and is refused until approved. */
  private needContent(): void {
    if (this.enabledContent === null || this.activeContent().fingerprint !== this.enabledContent) throw new Error('bc:contentDisabled');
  }

  /** A3 action queries (src/main/query/action.ts; on a server source C7 R14, src/main/connectors/remote-action.ts), refused
   *  bc:contentDisabled while the active content is disabled. actionCount only reads; runAction on a read-only base: reason readOnly. */
  async actionCount(ref: QueryRef, params: Record<string, CellInput>): Promise<{ count: number; table: string }> {
    if (this.passThrough(ref)) throw new Error('bc:invalidArgument'); // the count of a pass-through is unknown: the renderer never asks
    this.needContent();
    const ctx = this.remoteCtx();
    const b = resolve(ctx.qc, ref, true);
    if ((b.targetSource ?? b.source) !== b.source && ctx.qc.remote!(b.targetSource!)) return this.serverCount(ctx, ref, b, params);
    return this.serverRun(ctx, b) ? remoteActionCount(ctx, b, params) : this.withServers(ctx, b, params, () => actionCount(ctx.qc, ref, params, this.queryCtx(), b));
  }
  async runAction(ref: QueryRef, params: Record<string, CellInput>, opts: RunActionOptions, tick?: (done: number, total: number) => Promise<void>): Promise<ActionResult> {
    const q = this.passThrough(ref);
    if (q?.pt.returnsRecords) throw new Error('bc:invalidArgument'); // C6 G1: Yes is read through describeSource/pageSource, never checks content
    this.needContent();
    if (q) {
      // R11: allowed on a read-only front-end too (the file is not written)
      return { ok: true, count: (await this.native(q.pt, q.sql)).affected };
    }
    // the front-end or the query's source read-only (dbOf, once bound): reason readOnly
    try {
      const ctx = this.remoteCtx();
      const b = resolve(ctx.qc, ref, true);
      const at = b.targetSource ?? b.source;
      if (at !== b.source && ctx.qc.remote!(at)) return await this.appendToServer(ctx, b, params, opts);   // rows of other sources into a server table
      if (!this.serverRun(ctx, b)) return await this.withServers(ctx, b, params, () => runAction(ctx.qc, ref, params, opts, { ...this.queryCtx(), now: () => new Date(), ...(tick && { tick }) }, b));
      this.remoteTick(); // a read-only front-end writes no server table (R9; the web one does); the write sequence moves (PF6)
      return await remoteRunAction(ctx, b, params, opts);
    } catch (e) {
      if (e instanceof ReadOnlyError) return { ok: false, reason: 'readOnly' };
      throw e;
    } finally {
      this.seq++; // it yields between rows (the write layer is async): a total cached meanwhile must not outlive the run
    }
  }
  deleteImportSpec(name: string): void { deleteSpec(this.writeDb(), name); }

  /** Save As (A6): a checked copy of the base at `target` (the main process then opens it). Reads only: allowed read-only. */
  async saveCopy(target: string, copyDeps: CopyDeps = {}): Promise<void> {
    const lockDeps = this.deps.lockDeps;
    const free = () => this.targetFree(target);
    free();
    const rename = copyDeps.rename ?? renameSync;
    // Checked again just before the rename: the copy may take long, and on macOS/Linux an instance that opened the target
    // meanwhile would go on writing to the unlinked file.
    vacuumInto(this.conn(), target, { ...copyDeps, rename, beforeReplace: free });
    // A stale lock left there (a crashed instance) would open the copy read-only: taken over then released, never a live one.
    try {
      const stale = peekLock(target, lockDeps);
      if (stale?.stale) {
        const r = takeOverStaleLock(target, stale.info, randomUUID(), lockDeps);
        if (r.status === 'acquired') r.lock.release();
      }
    } catch (e) { console.error(e); } // the copy is made: at worst it opens read-only
  }

  /** Save As's and the split's target: bc:targetInUse when another BaseCraft has it open, never replaced under it. */
  private targetFree(target: string): void {
    const held = peekLock(target, this.deps.lockDeps);
    if (held && !held.stale) throw new Error('bc:targetInUse');
    if (othersPresent(target, '', this.deps.lockDeps).length) throw new Error('bc:targetInUse'); // a data file others use in shared mode (C3 R13)
  }

  /** Split Database (C3 R12, R13): a structure call; the refusals first (no exclusive lock, no settle wait for them), then the
   *  backup, then db/split.ts. A refusal changes nothing. */
  splitDatabase(target: string): SplitResult {
    if (this._state.readOnly) return { ok: false, reason: 'readOnly' };
    if (listTables(this.conn()).length === 0) return { ok: false, reason: 'noTables' };
    if (this.isSelf(target)) return { ok: false, reason: 'self' };
    this.targetFree(target);
    let front: DatabaseSync;
    try { front = this.structureDb(); } catch (e) { if (e instanceof ReadOnlyError) return { ok: false, reason: 'readOnly' }; throw e; }
    const backupPath = backupCopy(this.path);
    const tables = splitDatabase(front, this.path, target, this.deps.appVersion, { beforeReplace: () => this.targetFree(target) });
    return { ok: true, tables, dataFile: target, backupPath };
  }

  /** Database Tools › Move Data › To a Server (C7 R1, R2, R8–R10): a structure call. The refusals first (readOnly, dataFile, noTables),
   *  then the run on its own connection (RemoteSources.once: Stop cancels its statement) with the login the wizard's connection
   *  step made the key's credential. */
  async migrateToServer(req: MigrateRequest, tick: (p: ImportProgress) => Promise<void> = async () => {}): Promise<MigrateResult> {
    if (this._state.readOnly) return { ok: false, reason: 'readOnly' };
    if (startupOptions(this.conn()).dataFile) return { ok: false, reason: 'dataFile' }; // its front-ends link these tables (R2)
    // A split front-end holds no table: its data file is migrated directly (relations, rows, designs read there), then its links follow.
    const data = listTables(this.conn()).length === 0 ? this.dataFilesOf() : [];
    if (!data.length && listTables(this.conn()).length === 0) return { ok: false, reason: 'noTables' }; // before connecting (the plan checks it again)
    let front: DatabaseSync;
    try { front = this.structureDb(); } catch (e) { if (e instanceof ReadOnlyError) return { ok: false, reason: 'readOnly' }; throw e; }
    let files: DataFile[] = [];
    try { files = data.map((f) => ({ id: f.id, db: this.sourceDb(f.id, false).db, backup: () => backupCopy(f.path) })); } catch { return { ok: false, reason: 'noTables' }; }
    const { connector, p } = this.connectorOf(req.kind, req.params);
    try {
      // no statement timeout on the run's connection (an index or a count on a GB-size table); Stop stays (R10). The links keep p's.
      const r = await this.remote.once(req.kind, { ...(p as object), timeout: 0 }, true, (c, caps) => {
        const run = { c, caps, kind: req.kind, params: p, label: connector.label(p), schema: req.schema, tick,
          queries: () => refusedQueries(this.remoteCtx(), c, caps, serverSourceFor(front, req.kind, p)) };
        return files.length
          ? runMigrationFiles(run, files, (f, tables, metas) => relinkData(front, f.id, req.kind, p, tables, metas))
          : runMigration({ ...run, front, backup: () => backupCopy(this.path), switchLocal: (tables, metas) => switchLocal(front, req.kind, p, tables, metas) });
      });
      if (r.ok) this.closeUnused([]); // the linked locks follow, the state with them
      return r;
    } finally {
      this.seq++; // every table became a link
    }
  }

  /** The BaseCraft data files the links of a split front-end go to (C8: one or several). */
  private dataFilesOf(): { id: string; path: string }[] {
    const front = this.conn();
    return sourceRows(front).filter((s) => s.kind === 'basecraft' && linkRows(front).some((l) => l.sourceId === s.id))
      .map((s) => ({ id: s.id, path: resolveSourcePath(s, this.frontEndPath) }));
  }

  /** External Data › Import › PostgreSQL / SQL Server (C7 R17): a structure call. `names` are names inspectServer offered (a name the
   *  front-end uses: nameExists; one the server no longer offers: missingTables, nothing created). The tables are read on a connection
   *  of their own (Stop cancels its statement) with the dialog's login, and created in one SQLite transaction. */
  async importServerTables(kind: ServerKind, params: unknown, names: string[], tick: (p: ImportProgress) => Promise<void> = async () => {}, texts: ImportTexts = CACHE_TEXTS): Promise<ServerImportResult> {
    const front = this.structureDb();
    const { connector, p } = this.connectorOf(kind, params);
    try {
      return await this.remote.once<ServerImportResult>(kind, p, true, async (c) => {
        const tables = this.offered(await c.tables());
        const wanted = names.filter((n, i) => names.findIndex((m) => sameName(m, n)) === i);
        const taken = wanted.filter((n) => this.shadowed(front, n) || isLinkName(front, n));
        if (taken.length) return { ok: false, reason: 'nameExists', names: taken };
        const picked = wanted.map((n) => tables.find((t) => !t.unsupported && t.name === n));
        const missing = wanted.filter((_, i) => !picked[i]);
        if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
        return importTables({ front, c, tables: picked as RemoteTable[], texts, region: this.info, tick });
      });
    } catch (e) {
      if (e instanceof Error && e.message === 'bc:cancelled') return { ok: false, reason: 'cancelled' };
      if (isLost(e)) throw new Error(`bc:linkUnavailable|cannotConnect|${connector.label(p)}`, { cause: e }); // rolled back with the connection
      throw e;
    } finally {
      this.seq++; // tables were created
    }
  }

  /** External Data › Import › ODBC Database (C4): the DSNs of this computer. `script`: resources/odbc.ps1 (Windows). */
  odbcDsns(script: string, runner: OdbcRunner = this.deps.odbcRunner ?? defaultRunner(script)): Promise<string[]> { return runner.dsns(); }

  /** The tables the source offers, with the names they would take here. Nothing is created. */
  /** `key`, `connection` (no PWD) and `user`: the source as a pass-through stores it; the login that just worked is the key's login for
   *  this session (the links of that source and its pass-throughs share it), the one asked once. */
  async inspectOdbc(r: OdbcRequest, script: string, runner: OdbcRunner = this.deps.odbcRunner ?? defaultRunner(script)): Promise<{ label: string; tables: ServerLinkInfo['tables']; key: string; connection: string; user: string }> {
    const req = this.knownLogin(r);
    const found = await runner.tables(connectionString(req));
    const names = this.freeNames(found.map((t) => sanitizeTableName(t.name, 'Table')));
    const { base, password } = splitPassword(connectionString({ ...req, user: '', password: '' }));
    const key = odbcCredKey(base, req.user);
    this.odbcCreds.set(key, { user: req.user, password: req.password || password }); this.odbcTyped.add(key);
    return { label: odbcLabel(req), tables: found.map((t, i) => ({ name: names[i]!, remote: t.name, ...(t.schema ? { schema: t.schema } : {}), taken: false, readOnly: false })),
      key, connection: base, user: req.user };
  }
  /** A request with no password for a source this session knows the login of (a link's, a remembered one): that login (B2). */
  private knownLogin(req: OdbcRequest): OdbcRequest {
    if (req.password !== '') return req;
    const { base } = splitPassword(connectionString({ ...req, user: '', password: '' }));
    const c = this.odbcCreds.get(odbcCredKey(base, req.user));
    return c ? { ...req, user: c.user, password: c.password } : req;
  }

  /** Copies the tables `names` (inspectOdbc's) into new local tables, one transaction each (ponytail: a failure leaves the tables copied
   *  before it; the server import is all or nothing). One the source no longer lists: missingTables, nothing created. */
  async importOdbcTables(r: OdbcRequest, names: string[], texts: ImportTexts, script: string, tick: (p: ImportProgress) => Promise<void> = async () => {},
    runner: OdbcRunner = this.deps.odbcRunner ?? defaultRunner(script)): Promise<ServerImportResult> {
    const db = this.structureDb();
    const connection = connectionString(this.knownLogin(r));
    const found = await runner.tables(connection);
    const offered = this.freeNames(found.map((t) => sanitizeTableName(t.name, 'Table')));
    const wanted = names.filter((n, i) => names.findIndex((m) => sameName(m, n)) === i);
    const picked = wanted.map((n) => found[offered.indexOf(n)]);
    const missing = wanted.filter((_, i) => !picked[i]);
    if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    const done: Extract<ServerImportResult, { ok: true }>['tables'] = [];
    try {
      for (const [i, t] of picked.entries()) {
        const name = wanted[i]!;
        const r = await importOdbcTable(db, runner, connection, t!, name, this.info, texts, (d, total) => tick({ done: d, total, label: name }));
        if (!r.result.ok) throw new Error('bc:unsupportedTable'); // a design BaseCraft refuses (the name was free a moment ago)
        const x = r.result;
        done.push({ name, remote: t!.name, rows: x.imported, read: x.read, refused: x.refused, changed: x.changed, errors: x.errors, ...(x.errorTable ? { errorTable: x.errorTable } : {}), skipped: r.skipped });
      }
    } finally {
      this.seq++; // tables were created
    }
    return { ok: true, tables: done };
  }

  /** External Data › Import › Access (E1): the tables of the Access file `path` (a path the dialog picked) with the names they would take. */
  inspectAccessImport(path: string): AccessImportInfo {
    const { r } = this.links.accessReader(path); // says the true cause when the file cannot be read (empty, cut short, damaged, in use, not an Access file…)
    const found = inspectAccess(r, { files: true });
    const names = this.freeNames(found.map((t) => t.name));
    return {
      tables: found.map((t, i) => ({ name: names[i]!, remote: t.name, taken: false as const,
        ...(t.skipped.length ? { skipped: t.skipped } : {}), ...(t.unsupported ? { unsupported: t.unsupported } : {}) })),
      linked: r.getTableNames({ normalTables: false, linkedTables: true }).filter((n) => !isAttachmentTable(n)),
      relinkable: accessLinkedTables(r).filter((l) => l.kind === 'access').length,
      warnSize: statSync(path).size > ACCESS_WARN_BYTES,
      canExport: hasAccess(),
    };
  }

  /** Imports `remotes` (names inspectAccessImport offered) of the Access file `path` into local tables, in one transaction. One the
   *  file no longer holds, or BaseCraft cannot hold: missingTables, nothing created. Stop: interrupt() sets the flag read between pages
   *  and ends a running export. `structure` (batch E2): the exact structure from Microsoft Access (`script`: access-export.ps1's path, given
   *  by the main process; the export runs in a temporary folder, deleted on every path, and is copied to `keepDir` first when given) or
   *  from an export folder; a refusal is `export` and nothing is created. */
  async importAccessTables(path: string, remotes: string[], tick: (p: ImportProgress) => Promise<void> = async () => {},
    structure?: AccessStructureSource, keepDir?: string, script?: string, queries?: boolean, designs?: boolean, relink?: boolean, macros?: boolean): Promise<AccessImportResult> {
    const front = this.structureDb();
    const { r, jet3 } = this.links.accessReader(path);
    const found = inspectAccess(r, { files: true });
    const wanted = remotes.filter((n, i) => remotes.findIndex((m) => sameName(m, n)) === i);
    const picked = wanted.map((n) => found.find((t) => !t.unsupported && t.name === n));
    const missing = wanted.filter((_, i) => !picked[i]);
    if (missing.length) return { ok: false, reason: 'missingTables', names: missing };
    const names = this.freeNames(wanted);
    this.stopAccessImport = false;
    this.accessImporting = true; takeUnread();
    let temp: string | undefined;
    try {
      let exported: AccessExport | undefined;
      let queryTexts: ExportQuery[] | undefined;
      let designTexts: ExportDesign[] | undefined;
      let macroTexts: ExportMacro[] | undefined;
      let moduleTexts: ExportModule[] | undefined;
      let vbaRefused: FileReadFailure | undefined;
      if (structure?.kind === 'folder') {
        const read = readAccessExport(structure.dir, basename(path));
        if (!read.ok) return { ok: false, reason: 'export', failure: read.reason };
        exported = read.export;
        if (queries) queryTexts = readExportQueries(structure.dir, exported);
        if (designs) designTexts = readExportDesigns(structure.dir, exported);
        if (macros) { macroTexts = readExportMacros(structure.dir, exported); moduleTexts = readExportModules(structure.dir, exported); }
      } else if (structure?.kind === 'access') {
        if (!script || !hasAccess()) return { ok: false, reason: 'export', failure: 'noAccess' };
        const kept = keepDir === undefined ? undefined : join(keepDir, `${basename(path)}.export`);
        if (kept !== undefined && existsSync(kept)) return { ok: false, reason: 'export', failure: 'badFolder' };
        temp = mkdtempSync(join(tmpdir(), 'basecraft-export-'));
        const out = join(temp, 'out');
        mkdirSync(out);
        this.exportAbort = new AbortController();
        const run = await runAccessExport({ script, source: path, out, password: this.links.accessPassword(path), signal: this.exportAbort.signal,
          tick: (done, total) => void tick({ done, total, label: 'import.access.exporting' }) });
        const stopped = this.exportAbort.signal.aborted;
        this.exportAbort = null;
        if (stopped) return { ok: false, reason: 'cancelled' };
        if (!run.ok) return { ok: false, reason: 'export', failure: run.reason };
        const read = readAccessExport(out, basename(path));
        if (!read.ok) return { ok: false, reason: 'export', failure: read.reason };
        exported = read.export;
        if (queries) queryTexts = readExportQueries(out, exported); // before the temporary folder goes
        if (designs) designTexts = readExportDesigns(out, exported);
        if (macros) { macroTexts = readExportMacros(out, exported); moduleTexts = readExportModules(out, exported); }
        if (kept !== undefined) {
          try { cpSync(out, kept, { recursive: true, errorOnExist: true, force: false }); } catch {
            rmSync(kept, { recursive: true, force: true });
            return { ok: false, reason: 'export', failure: 'failed' }; // permissions, disk full: not the existing-folder case
          }
        }
      } else { // the file alone: its tables' keys, indexes and properties are read from it, its queries are rebuilt from its system tables, its forms and reports from their blobs (research)
        // a file whose structure is not read (Access 97, a wrong password) goes on as before: the key assumed, no index, no field rule
        let tables: ReturnType<typeof readFileStructure>;
        try { tables = readFileStructure(r, readFileSync(path), this.links.accessPassword(path)); } catch { tables = undefined; } // unreadable: as a file without structure
        if (tables) exported = { manifest: { format: 1, accessVersion: '', source: basename(path), objects: [], errors: [] }, tables };
        if (queries) queryTexts = readSavedQueries(r);
        const vba = designs || macros ? readVbaStorage(r) : undefined; // read once: the code-behind of the designs and the modules
        if (designs) designTexts = readDesignBlobs(r, vba);
        // a VBA project that gave no code (protected, not understood) is said once, when the code is wanted (the macros box)
        if (macros) { macroTexts = readMacroBlobs(r); moduleTexts = vba!.modules; vbaRefused = vba!.refused ?? undefined; }
      }
      // a compiled file (ACCDE, MDE) has no VBA source whoever exports the rest: said once, whichever structure source was chosen
      if (macros && vbaRefused === undefined && structure !== undefined && structure.kind !== 'file' && readVbaStorage(r).refused === 'compiled') vbaRefused = 'compiled';
      try {
      return await importAccess({ front, r, jet3, source: basename(path), tables: wanted.map((remote, i) => ({ remote, name: names[i]! })),
        linked: r.getTableNames({ normalTables: false, linkedTables: true }).filter((n) => !isAttachmentTable(n)), info: this.info, tick, stopped: () => this.stopAccessImport,
        ...(exported ? { structure: exported } : {}), ...(queryTexts ? { queries: queryTexts } : {}), ...(designTexts ? { designs: designTexts } : {}), ...(macroTexts ? { macros: macroTexts } : {}), ...(moduleTexts ? { modules: moduleTexts } : {}), ...(vbaRefused ? { vbaRefused } : {}),
        ...(relink ? { relink: { frontEndPath: this.frontEndPath, importedFile: path, open: (p: string) => this.links.accessReader(p).r, catalog: this.qc().catalog } } : {}) });
      } catch (e) { throw e instanceof FileDamaged ? new Error(`bc:linkUnavailable|fileDamaged|${path}`) : e; } // a read of the file that failed outside a table's rows: said as damaged, nothing is imported
    } finally {
      this.exportAbort = null;
      // Access may still hold its copy for a moment after being ended: the async rm retries (rmSync does not). Best effort.
      if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }).catch(() => undefined);
      this.accessImporting = false;
      this.seq++; // tables were created
    }
  }

  private keyCollisions: { field: string; values: string[] }[] = [];
  /** Compact and Repair: every table with a text key comes under the rule when no two of its values collide (a table that collides stays as it is). */
  private keyRuleAtCompact(): void {
    const db = this.conn();
    this.keyCollisions = [];
    inTransaction(db, () => { for (const t of listTables(db)) { try { const r = applyTextKeys(db, tableDesign(db, t.name)); if (!r.ok) this.keyCollisions.push(...r.collisions.map((c) => ({ field: `${t.name}.${c.field}`, values: c.values }))); } catch { /* a table of another tool: left as it is */ } } });
  }

  /** Copying objects between databases (copy-objects.ts): the lists of this base (the export window), of another BaseCraft file (the import window), what
   *  a selection of that file names that this base lacks, the copy into this base, and the copy of this base's objects into another file. The other file is
   *  only read, or written under its lock in one transaction; nothing of it runs. */
  objectsListing(file?: string): CopyListing {
    if (file === undefined) return listingOf(this.conn(), basename(this.path));
    return withSource(file, this.deps.appVersion, (db, upgraded) => listingOf(db, basename(file), upgraded));
  }
  objectsNeeds(file: string, sel: CopySelection): CopyNeed[] {
    const db = this.conn();
    return withSource(file, this.deps.appVersion, (src) => needsOf(src, db, sel));
  }
  /** What this base's selection names that the base at `file` lacks (the export window). */
  objectsNeedsTo(file: string, sel: CopySelection): CopyNeed[] {
    const src = this.conn();
    return withSource(file, this.deps.appVersion, (dst) => needsOf(src, dst, sel));
  }
  objectsCopyFrom(file: string, sel: CopySelection, opts: CopyOptions, tick?: (done: number, total: number, label?: string) => void): CopyResult {
    const db = this.structureDb();
    try {
      return withSource(file, this.deps.appVersion, (src) => copyObjects(src, db, sel, opts, tick ? { tick } : {}));
    } finally {
      this.seq++; // tables and objects were added
    }
  }
  objectsCopyTo(file: string, sel: CopySelection, opts: CopyOptions): CopyResult {
    const src = this.conn();
    return withTarget(file, this.deps.appVersion, (dst) => copyObjects(src, dst, sel, opts));
  }

  /** Compact and Repair (A6): needs the write lock, which it keeps; the handle is closed for the swap, then reopened. */
  async compact(): Promise<CompactResult> {
    this.structureDb();
    let order: SortOrderState | null = null;
    try {
      const r = await compactBase({
        db: () => this.conn(), path: this.path,
        beforeCopy: () => { purgeOrphanSets(this.conn()); resetAutoNumbers(this.conn()); this.keyRuleAtCompact(); purgeTextKeys(this.conn()); order = applyPendingSortOrder(this.conn()); }, // unreferenced files go first. C7: the copy, and the reopened base, take the new order; the backup keeps the old
        close: () => { this.db?.close(); this.db = null; },
        reopen: () => {
          trustNextOpening(); // the compacted copy is BaseCraft's own
          const db = this.openFile(this.path, 'write', this.deps.appVersion, { migrate: this.deps.migrate }).db;
          try { reconcile(db); } catch (e) { db.close(); throw e; }
          this.db = db;
          restampTextKeys(db); inTransaction(db, () => undefined); // the file is BaseCraft's own again: its keys are good
        },
      });
      if (!r.ok && order && this.db) restoreSortOrder(this.db, order); // corrupt: nothing was replaced
      return r.ok && this.keyCollisions.length ? { ...r, textKeyCollisions: this.keyCollisions } : r;
    } catch (e) {
      if (order && this.db) { try { restoreSortOrder(this.db, order); } catch (e2) { console.error(e2); } } // the compact failed: the order chosen stays pending
      // No connection left (the reopen failed): the main process closes the base (BaseLostError, kept across the host).
      if (!this.db && e instanceof Error) e.name = 'BaseLostError';
      throw e;
    } finally {
      this.seq++; // VACUUM may renumber rowids: nothing cached from before stays valid
    }
  }
}
