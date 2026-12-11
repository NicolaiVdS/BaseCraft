// Messages between the main process and the data process (utilityProcess, host.ts): one request, one reply; events
// (state change, import progress) go to the main process unasked.
import type { SessionState } from '../../shared/api';
import type { ImportProgress } from '../../shared/import-text';
import type { Session } from '../session';
import type { SortOrderId } from '../../shared/sort-orders';

export type HostRequest = { id: number; method: string; args: unknown[] };
export type HostReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; name: string; message: string };
export type HostEvent = { event: 'stateChanged'; state: SessionState } | ({ event: 'importProgress' } & ImportProgress)
  | { event: 'exportProgress'; job: string; done: number; total: number };
export interface HostOpen { path: string; create: boolean; /** The new base's sort order (Options › General). */ sortOrder?: SortOrderId; appVersion: string; region: string; sessionId: string;
  /** Shared-data settings of the workstation (C3 R7, R11); `settleMs` is the e2e seam of R5. */
  shared: { openMode: 'shared' | 'exclusive'; updateRetries: number; updateRetryMs: number; settleMs?: number };
  /** A runtime base's <userData>/front-ends: a front-end on a share opens from its local copy there (C3 R14). */
  frontEndCache?: string;
  /** e2e only (unpackaged + BASECRAFT_E2E=1): folders whose front-ends count as on a share for that copy alone. */
  frontEndNetworkDirs?: string[];
  /** G1 (the web server, src/server): the published file is opened shared and read-only, with no lock (SessionDeps.web). */
  web?: true;
  /** e2e only (unpackaged + BASECRAFT_E2E=1 + BASECRAFT_E2E_FAKE_SERVER=1): server sources read the fake connector (C4). */
  fakeServer?: true;
  /** D1: resources/odbc.ps1 (Windows), main's own path: the ODBC links read through it at login and Refresh Link. */
  odbcScript?: string;
  /** The ODBC helper (bc-odbc), main's own path: ODBC links read through it. */
  odbcHelper?: string;
  /** e2e only (unpackaged + BASECRAFT_E2E=1 + BASECRAFT_E2E_FAKE_ODBC=1): the ODBC runner is a fake (D1). */
  fakeOdbc?: true;
  /** e2e only (unpackaged + BASECRAFT_E2E=1, unless BASECRAFT_E2E_SYNC_FULL=1): the connections skip the disk flush of each commit (file-format.ts setTestSynchronous). */
  fastSync?: true }

/**
 * The only session methods a request may name (besides 'open'): those the main process calls. A batch that adds an IPC
 * handler over a new session method appends its name here (host.test.ts checks ipc.ts against this list).
 */
export const HOST_METHODS: ReadonlySet<string> = new Set<keyof Session>([
  'listTables', 'tableDesign', 'saveTable', 'renameTable', 'dropTable', 'testRules', 'dataMacros', 'saveDataMacros', 'runDataMacro', 'copyTable', 'appendTable',
  'count', 'page', 'insert', 'insertMany', 'update', 'updateMany', 'delete', 'scriptTransaction', 'lookup',
  'attachmentList', 'attachmentAdd', 'attachmentRemove', 'attachmentGet', 'attachmentPreview', 'attachmentFaces',
  'listRelations', 'saveRelation', 'deleteRelation', 'relationsLayout', 'saveRelationsLayout', 'saveColumnWidths', 'saveSheetLayout', 'cascadeChildren',
  'importPreview', 'importRun', 'importExcelPreview', 'importExcelRun', 'importSpecs', 'saveImportSpec', 'deleteImportSpec',
  'objectsListing', 'objectsNeeds', 'objectsNeedsTo', 'objectsCopyFrom', 'objectsCopyTo',
  'listObjects', 'getObject', 'saveObject', 'renameObject', 'deleteObject', 'copyObject', 'setDescription', 'autoCorrectDependents', 'applyProperties',
  'describeSource', 'pageSource', 'chartData', 'domain', 'saveSource', 'autoLookup', 'actionCount', 'runAction',
  'activeContent', 'setContentEnabled', 'dbUuid', 'dataSequence',
  'startup', 'saveStartup', 'webApp', 'saveWebApp', 'sortOrder', 'setSortOrder', 'navOptions', 'saveNavOptions', 'baseTheme', 'saveBaseTheme', 'applyThemeToAll',
  'listResources', 'getResources', 'addResource', 'replaceResource', 'removeResource',
  'exportText',
  'exportRowCount',
  'exportExcel',
  'exportMarkup', 'exportToServer', 'savedExports', 'saveSavedExport', 'deleteSavedExport', 'savedImports', 'saveSavedImport', 'deleteSavedImport',
  'saveCopy',
  'compact',
  'splitDatabase',
  'inspectLinkFile', 'inspectAccessImport', 'createLinks', 'listLinks', 'refreshLinks', 'relink', 'convertLink', 'unlockAccess', 'serverKeys', 'setCredential', 'login', 'loginDefaults',
  'inspectServer', 'createServerLinks', 'relinkServer',
  'migrateToServer', 'importServerTables', 'importAccessTables', 'odbcDsns', 'inspectOdbc', 'importOdbcTables', 'linkOdbcTables', 'linkTextFile', 'linkExcelSheet',
  'takeOverLock', 'tick', 'dataStamp', 'close',
  'interrupt', // R12: answered out of the queue (host.ts), while another call runs
]);

/** The exports only read, page by page, and run for minutes: they go out at once and do not hold the queue (the application stays usable, two exports run side by side). */
export const PARALLEL_METHODS: ReadonlySet<string> = new Set(['exportText', 'exportExcel', 'exportMarkup', 'exportToServer']);

/** R16: the HOST_METHODS that only read (retried once on a transient SQLITE_CORRUPT). */
export const READ_METHODS: ReadonlySet<string> = new Set<keyof Session>([
  'listTables', 'tableDesign', 'dataMacros', 'count', 'page', 'lookup', 'attachmentList', 'attachmentGet', 'attachmentPreview', 'attachmentFaces', 'cascadeChildren', 'listRelations', 'relationsLayout',
  'describeSource', 'pageSource', 'chartData', 'domain', 'autoLookup', 'actionCount', 'listObjects', 'getObject', 'importSpecs', 'savedExports', 'savedImports', 'startup', 'webApp', 'sortOrder', 'baseTheme', 'listResources', 'getResources', 'autoCorrectDependents',
  'activeContent', 'dbUuid', 'dataStamp', 'dataSequence',
]);
