// Gestionnaires ipcMain de l'API window.basecraft : émetteur vérifié, arguments vérifiés, une session à la fois.
import { app, clipboard, ipcMain, nativeTheme, safeStorage, session, shell, type BrowserWindow } from 'electron';
import { isSortOrder } from '../shared/sort-orders';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { accessSync, constants as fsConstants, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { mayOpenAttachment } from './attachment-open';
import { ATTACHMENT_MAX_BYTES, diskName, isRunnable } from '../shared/attachments';
import { CH, type AppInfo, type ContentState, type ExportAccdbResult, type LicenseEntry, type LinkResult, type OpResult, type RelationResult, type SaveTableResult, type SessionState, type SettingsView } from '../shared/api';
import type { AccessImportResult } from '../shared/access-import';
import { logLabels } from '../shared/autocorrect/labels';
import { MAX_EXCEL_ROWS, MAX_PDF_ROWS, isBoxed, type ExportResult, type LostExportResult, type LostJobEnd, type JobKind, type MarkupFormat, type ServerExportRequest } from '../shared/exchange';
import { sheetName } from '../shared/export-format';
import { isLanguageCode, isUiLanguage, resolveUiLanguage, type LanguagePack } from '../shared/i18n';
import { fileCatalog } from '../shared/i18n/language-file';
import { catalogs } from '../shared/i18n/catalogs';
import { regionTag } from '../shared/locale-format';
import { readNavOptions } from '../shared/nav-view';
import { RUNTIME_EXTENSION, isRuntimeBase } from '../shared/product';
import { COPY_KINDS, emptySelection, selectionKey, type CopyKind } from '../shared/copy-objects';
import { repairInProcess } from './db/repair-run';
import { FILE_EXTENSION, checkBaseFile, createBaseFile, openBaseFile } from './db/file-format';
import { baseFileInfo } from './file-info';
import { exportToAccdb, type ExportOutcome } from './export/access-build';
import { credentialsFrom } from './export/credentials';
import { backupName } from './backup-name';
import { HEARTBEAT_MS, keepAlive, releaseIfOurs } from './db/lock';
import { isDesignChannel } from './design-channels';
import { WRITE_CHANNELS } from './write-channels';
import { scriptGate } from './script-gate';
import { pickSpellLanguage, startWinSpell, winSpellTags, type WinSpell } from './spellcheck';
import { hasAccess, powershellPath } from './import/access-export';
import { hasAccessSignature } from './links/access';
import { hasSqliteSignature, hasZipSignature, newBasePath, openSourceKind, type OpenSourceKind } from './open-formats';
import { DbHost, callOwner, type AsyncSession } from './db-host/client';
import type { HostEvent, HostOpen } from './db-host/protocol';
import { accessBuildScript, accessExportScript, odbcHelper, odbcScript, spellcheckScript } from './app-protocol';
import { askRunAttachment, askStopExports, e2e, pickAttachmentPaths, pickAttachmentSavePath, pickExcelPath, pickExportPath, pickFolder, pickImportPath, pickLanguagePath, pickLinkPath, pickOpenPath, pickPdfPath, pickPicturePath, pickSavePath, pickThemePath, pickTextPath, showNotice } from './dialogs';
import { compactOnClose, whileCompacting } from './compact-on-close';
import { CloseVeto } from './close-veto';
import {
  copyOptions, copySelection, basePath, excelOutputPath, checkExcelTarget, checkWriteTarget, revealable, fileIn, freeName, NAMED_FILE, bad, cells, cellRows, updateItems, transactionOp, definition, exportSource, exportSpec, markupFormat, serverExportRequest, savedExport, savedImport, fieldFilters, importPath, importPlan, importSpec, linkFields, linkColumns, sheetOrNull, boolOrNull, importSpecOrNull, linkKindOrUndefined, linkPath, splitPath, reportBody, bareFileName, accessPassword, accessStructure, exportKeepDir, exportQueries, exportDesigns, exportRelink, backEndPlan, exportMacros, odbcRequest, serverKey, serverKind, relinkKind, serverParams, migrateRequest, loginUser, bool, unlockPath, nameList, linkPicks, objectKind, objectKindOrAll, pageRequest, relation,
  relationsLayout, columnWidths, sheetLayoutArg, relationsListOptions, saveRequest, lookupName, nameArg, printRequest, sourcePageRequest, chartDataRequest, domainRequest, sourceRef, sourceSaveRequest, expectedValues, clipboardText, spellWords, hyperlinkUrl, autoLookupRequest, rowRef, rowRefs, description, queryRef, queryParams, runActionOptions, startupOptions, webAppArg, navOptionsArg, themeArg, themeApplyArgs, resourceNameArg, resourceNamesArg, pictureDataUrlArg, iconBytes, settingValue, nameChanges, propertyTargetsArg, dataMacrosArg, uint, textOutputPath, importReadPath,
} from './ipc-validate';
import type { ImportTexts } from './import/text-import';
import { exportTargetProblem, viaTemp } from './exchange/atomic-file';
import { ExportJobs, type JobOptions } from './exchange/export-jobs';
import { PDF_FOOTER, PDF_MARGINS_IN, pdfDocument } from './exchange/export-pdf';
import { clearMailDrafts, mailPdf, pdfFileName, printDocument, printMainWindow, renderTablePdf, renderToPdf, replaceFile } from './report-print';
import { mailDraft } from './mailto';
import { setWindowIcon } from './window-icon';
import { addRecentFile, dialogDir, lastBaseToOpen, loadSettings, saveSettings, type AppSettings } from './settings';
import { inBaseFolder, readLinkedPictures } from './linked-picture';
import { readThmx } from './thmx';
import { addLanguage, readLanguages } from './languages';
import { readUserThemes, removeUserTheme, saveUserTheme } from './user-themes';
import { CredentialStore, refusedKey } from './credentials';
import { ServeManager } from './serve/serve-manager';
import { serveArgs } from './serve/serve-args';
import { UpdateChecker, getJson, releasesUrl } from './update-check';
import { netOpen } from './update-net';
import { isLocalAbsolute, ApprovalStore, contentState, effectiveTrust, enabledAfterOwnWrite, inTrustedFolder, isNetworkPath, readTrustConfig, systemTrustPath, trustsFile, type TrustConfig } from './trust';

let mainWindow: () => BrowserWindow | null = () => null;
let dir = '';
let settings: AppSettings;
/** The open base: its data process (db-host). The main process never opens SQLite itself. */
let host: DbHost | null = null;
let closing: Promise<void> = Promise.resolve();
/** G8: this application's web server (File > Share > Serve on the network). Created by registerIpc; stops with the base. */
let serve: ServeManager | undefined;
/** The channels that write the base: see write-channels.ts. */
const WRITES = WRITE_CHANNELS;
/** Linked-file locks (C1 R4) a stopped data process held under this opening: its restart adopts them on first use (same session
 *  id), and until then (or if it never uses them) this process beats and releases them. */
const carried = new WeakMap<DbHost, string[]>();
const linkedLocks = (h: DbHost): string[] => [...new Set([...(carried.get(h) ?? []), ...(h.state.linkedLocks ?? [])])];
/** Removes every lock of this opening a killed or closed data process may have left: the base's and its linked files'. */
const releaseLocks = (h: DbHost): void => {
  for (const p of [h.state.path, ...linkedLocks(h)]) releaseIfOurs(p, h.opened.sessionId); // state.path: a runtime base's local copy (C3 R14)
};
export const closeVeto = new CloseVeto();
/** This user's approvals and the administrator's trusted folders (trust.ts), set up once in registerIpc. */
let approvals: ApprovalStore;
let trustConfig: TrustConfig = { trustedFolders: [] };
let updates: UpdateChecker;
/** The administrator's folders and this user's own (network ones only while allowed). */
const trustCfg = (): TrustConfig => effectiveTrust(trustConfig, settings.trustedLocations, settings.trustNetwork, process.platform);
/** Server credentials (C4 R10, G2), set up once in registerIpc. */
let credentials: CredentialStore;

const region = () => regionTag(process.env.BASECRAFT_REGION ?? app.getSystemLocale());
/** The languages of the language files, read when the application starts and after one is added. */
let languages: LanguagePack[] = [];
const uiLanguage = () => resolveUiLanguage(settings.locale, region(), languages.filter((p) => p.texts).map((p) => p.code));
const catalog = () => { const l = uiLanguage(); return isUiLanguage(l) ? catalogs[l] : fileCatalog(languages.find((p) => p.code === l)!); };
/** What an import writes into the base, in the interface language (as Access does). */
const importTexts = (): ImportTexts => {
  const c = catalog();
  return { fieldPrefix: c.importText.fieldPrefix, idName: c.designer.defaultIdName, errorSuffix: c.importText.errorSuffix, errorFields: c.importText.errorFields, messages: c.fieldError, log: c.importText.log };
};
let importing = false;
/** The exports that run (status bar), told to the window on each change; the files this session exported (the only ones `reveal` shows). */
const exportJobs = new ExportJobs((list) => { const w = mainWindow(); if (w && !w.isDestroyed()) w.webContents.send(CH.exportJobs, list); });
const exportedFiles = new Set<string>();
/** The data process's methods with the job id after the arguments the session's own signature does not know (host.ts). */
const hostCall = (method: string, args: unknown[]): Promise<ExportResult> => ((need() as unknown as Record<string, (...a: unknown[]) => Promise<ExportResult>>)[method]!)(...args);
/** Closing the base or the application while exports run asks first; « stop » cancels them (nothing partial is left) and waits for their end. */
async function exportsMayStop(): Promise<boolean> {
  if (exportJobs.size === 0) return true;
  const x = catalog().exchange;
  if (!(await askStopExports(exportJobs.size, { message: x.stopExportsAsk, stop: x.stopExportsStop, keep: x.stopExportsKeep }))) return false;
  await Promise.all(exportJobs.list().filter(isBoxed).map((j) => cancelExport(j.id)));
  while (exportJobs.size) await new Promise((r) => setTimeout(r, 20));
  return true;
}
/** Cancel of a job (the status bar's button, Esc): only a job that can be undone; an export is interrupted by its id in the data process. */
async function cancelExport(id: string): Promise<void> {
  const j = exportJobs.list().find((x) => x.id === id);
  if (!j || (j.kind !== undefined && j.kind !== 'export' && j.cancellable !== true) || !exportJobs.markCancelling(id)) return;
  const c = exportJobs.cancelOf(id);
  if (c) await c(); else await host?.interrupt(id);
}
/** The job the data process's importProgress events belong to (one import at a time). */
let fedJob: string | null = null;
/** Save As > Access Database and Export > Access: one job, with the steps the Access build tells (else the moving bar); Cancel ends the build (the target is built apart, so it is untouched). null: cancelled. */
async function accdbJob(object: string, build: (tick: (done: number, total: number) => void, signal: AbortSignal) => Promise<ExportOutcome>): Promise<ExportOutcome | null> {
  const ac = new AbortController();
  const shown = (r: ExportOutcome): ExportOutcome | null => (ac.signal.aborted && !r.ok ? null : r);
  const r = await inJob('accdb', object, (job) => build((done, total) => exportJobs.progress(job, done, total), ac.signal), { cancellable: hasAccess(), cancel: () => ac.abort(), ended: (x) => ({ kind: 'accdb', result: shown(x) as ExportAccdbResult | null }) });
  return shown(r);
}
/** A job for what is usually quick (a page of records, a count, a PDF): registered only once it has run for LATE_JOB_MS, so a quick call costs nothing. `end` is idempotent. */
const LATE_JOB_MS = 400;
function lateJob(kind: JobKind, object: string, o: JobOptions = {}): { end(): void } {
  // The reads of one object (a datasheet's pages, its count, its lists) are ONE work, one line in the status bar: shown once the
  // first has run for LATE_JOB_MS, ended with the last. Never one for each page.
  if (kind === 'query' || kind === 'read') return sharedLateJob(kind, object, o);
  const since = Date.now();
  let id: string | undefined; let over = false;
  const timer = setTimeout(() => { if (!over) id = exportJobs.begin(object, '', { ...o, kind, since }).id; }, LATE_JOB_MS);
  return { end() { over = true; clearTimeout(timer); if (id !== undefined) { exportJobs.end(id); id = undefined; } } };
}
const reading = new Map<string, { n: number; since: number; timer: ReturnType<typeof setTimeout>; id?: string }>();
/** `read`: a slow read of a table says so (« Reading the table X »); `query`: a query's own text. */
function sharedLateJob(kind: 'query' | 'read', object: string, o: JobOptions): { end(): void } {
  const key = o.key ?? `${kind}:${object}`;
  let w = reading.get(key);
  if (!w) {
    const made = { n: 0, since: Date.now(), id: undefined as string | undefined, timer: setTimeout(() => { made.id = exportJobs.begin(object, '', { ...o, kind, since: made.since }).id; }, LATE_JOB_MS) };
    reading.set(key, (w = made));
  }
  w.n++;
  const mine = w;
  let over = false;
  return { end() {
    if (over) return;
    over = true;
    if (--mine.n > 0) return;
    clearTimeout(mine.timer);
    if (mine.id !== undefined) exportJobs.end(mine.id);
    if (reading.get(key) === mine) reading.delete(key);
  } };
}
/** The work a job stands for: its calls to the data process carry this key (callOwner), and the Cancel of the job ends those calls only, never another work's. */
/** An ad-hoc SQL query has no name: its own text tells it from another's (the pages and the count of one same view are one work). */
const sqlKey = (ref: { kind: string; sql?: string }): { key?: string } => (ref.kind === 'sql' ? { key: `sql:${ref.sql ?? ''}` } : {});
function ownOf(kind: JobKind, object: string, o: JobOptions): { key: string; o: JobOptions } {
  const key = o.key ?? `${kind}:${object}`;
  return { key, o: o.cancel === cancelCall ? { ...o, cancel: () => cancelCall(key) } : o };
}
async function inJobLate<T>(kind: JobKind, object: string, run: () => Promise<T>, o: JobOptions = {}): Promise<T> {
  const own = ownOf(kind, object, o);
  const j = lateJob(kind, object, own.o);
  try { return await callOwner.run(own.key, run); } finally { j.end(); }
}
/** A long operation in the status bar (batch 33): registered while `run` runs, shown after half a second. `fed`: the data process's importProgress events
 *  are its progress; `cancel`: what Cancel does (absent: the data process stops the job by its id, and `run` must pass it); a job with no `cancellable` has no Cancel. */
async function inJob<T>(kind: JobKind, object: string, run: (job: string) => Promise<T>, o: JobOptions & { fed?: boolean; ended?: (r: T) => LostJobEnd } = {}): Promise<T> {
  const own = ownOf(kind, object, o);
  const job = exportJobs.begin(object, '', { ...own.o, kind });
  if (o.fed) fedJob = job.id;
  try {
    // e2e only (as an export): a Save As, backup, Compact, Split or Access export waits while this file exists, so that a test can reload the page meanwhile
    const hold = e2e() && isBoxed({ kind }) ? process.env.BASECRAFT_E2E_EXPORT_HOLD_FILE : undefined;
    while (hold && existsSync(hold) && !exportJobs.list().find((x) => x.id === job.id)?.cancelling) await new Promise((ok) => setTimeout(ok, 50));
    const r = await callOwner.run(own.key, () => run(job.id));
    if (o.ended) lostResult(job.id, { ended: o.ended(r) }); // a page reloaded meanwhile is told the end, as an export's
    return r;
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (m === 'bc:exportCancelled') { lostResult(job.id, { error: 'bc:cancelled' }); throw new Error('bc:cancelled'); }
    if (o.ended) lostResult(job.id, { error: m });
    throw e;
  } finally {
    if (fedJob === job.id) fedJob = null;
    exportJobs.end(job.id);
  }
}
/** The page that started this export was reloaded (a crash of the page): the end is told to the new page, the old one's answer goes nowhere. */
function lostResult(id: string, r: LostExportResult): void {
  if (!exportJobs.isLost(id)) return;
  const w = mainWindow();
  if (w && !w.isDestroyed()) w.webContents.send(CH.exchangeLostResult, r);
}
/** One export: registered for the status bar from the file's choice to the end of the write. Not during an import (they share the data process's queue); the same file twice is refused (bc:exportRunning). */
async function withExport(object: string, file: string, run: (job: string, signal: AbortSignal) => Promise<ExportResult>): Promise<ExportResult> {
  if (importing) throw new Error('bc:invalidArgument');
  // Cancel stops the data process's writer (by the job's id) and whatever the main process does after it (the PDF's work window): the signal
  const ac = new AbortController();
  let id = '';
  const job = exportJobs.begin(object, file, { cancel: async () => { ac.abort(); await host?.interrupt(id); } });
  id = job.id;
  try {
    // e2e only: an export waits while this file exists (a test looks at the box, tries the window, then deletes it)
    const hold = e2e() ? process.env.BASECRAFT_E2E_EXPORT_HOLD_FILE : undefined;
    while (hold && existsSync(hold) && !ac.signal.aborted) await new Promise((ok) => setTimeout(ok, 50));
    if (ac.signal.aborted) throw new Error('bc:exportCancelled');
    const r = await run(job.id, ac.signal);
    if (!r.ok) { lostResult(job.id, { result: r }); return r; }
    exportedFiles.add(file);
    const done = { ...r, file };
    lostResult(job.id, { result: done });
    return done;
  } catch (e) {
    if (e instanceof Error && e.message === 'bc:exportCancelled') { lostResult(job.id, { result: { ok: false, reason: 'stopped' } }); return { ok: false, reason: 'stopped' }; }
    lostResult(job.id, { error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    exportJobs.end(job.id);
  }
}
/** Files the user chose in the main-side open dialog: the only ones the import may read (never a path made up by the renderer). */
const chosenImports = new Set<string>();
/** Files the user chose in the link dialog (C1): the only ones inspect, create and relink accept. */
const chosenLinks = new Set<string>();
/** Back-end files an Access import named in a password refusal: accepted by the password prompt (linksUnlock) only; emptied when the import ends. */
const chosenBackEnds = new Set<string>();
/** Folders the user chose for an Access export (E2): the only ones accessImport.run accepts as an export folder or as where to keep one. */
const chosenExports = new Set<string>();
/** Data files the user chose in the split's save dialog (C3 R13): the only targets base.split accepts. */
const chosenSplit = new Set<string>();

const HOMEPAGE = 'https://github.com/gdsolutions-dev/BaseCraft';
function appInfo(): AppInfo {
  return {
    version: app.getVersion(),
    electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node, sqlite: process.versions.sqlite ?? '',
    platform: process.platform, arch: process.arch,
    copyright: '© 2026 GD Solutions', licence: 'GNU AGPL v3',
    links: { homepage: HOMEPAGE, issues: `${HOMEPAGE}/issues`, licence: `${HOMEPAGE}/blob/main/LICENSE`,
      site: 'https://gdsolutions-dev.github.io/BaseCraft/', releases: `${HOMEPAGE}/releases` },
  };
}

function broadcast(s: SessionState | null): void {
  const w = mainWindow();
  if (w && !w.isDestroyed()) w.webContents.send(CH.baseStateChanged, s);
  if (s) serve?.stateChanged(); else void serve?.baseClosed();
}

/** The base's own zoom (Default Zoom, percent), while the base is open: it wins over the workstation's interface zoom, which it never changes. */
let zoomOverride: number | null = null;
const zoomFactor = (): number => (zoomOverride ?? settings.interfaceZoom) / 100;
const settingsView = (): SettingsView => ({ ...settings, uiLanguage: uiLanguage(), region: region() });
/** Every settings write reaches the window: it never asks again (the one refresh per write). */
function broadcastSettings(): void {
  const w = mainWindow();
  if (w && !w.isDestroyed()) { w.webContents.setZoomFactor(zoomFactor()); w.webContents.send(CH.settingsChanged, settingsView()); }   // C6: the interface zoom
}

/** One opening, start or restart of a base at a time (two quick opens of the same file must not race for its lock). Every
 *  IPC handler waits for them too. ponytail: an open that hangs (a data process that never answers) blocks every handler;
 *  add a timeout on DbHost.start if that is ever seen. */
let baseOps: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const r = baseOps.then(fn);
  baseOps = r.catch(() => {});
  return r;
}
/** What became of the base the system gave this process (command line, file association): null, or the `bc:<code>` error of its
 *  opening, which the window asks for once at startup (base.openFailure) and shows as an Open's. A base given after the window
 *  is up (macOS open-file) is not re-asked: ponytail: that one stays in the log; push an event if macOS is taken up again. */
let systemOpen: Promise<string | null> = Promise.resolve(null);
function fromSystem(opened: Promise<unknown>): Promise<void> {
  systemOpen = opened.then(() => null, (e) => (e instanceof Error ? e.message : String(e)));
  return opened.then(() => {});
}
export const openFromSystem = (path: string): Promise<void> => { trustBase(path); return fromSystem(openBase(path)); };

/** Startup with no base from the command line or the system (« Ouvrir la dernière base »): opens the most recent base if its
 *  path is valid and its file is there. The check is asynchronous (a base on a share that does not answer must not freeze the
 *  window); a missing file opens nothing, silently, and a base opened meanwhile from the Backstage wins. An existing file that
 *  fails to open is told like a command-line one (base.openFailure, which waits for this). */
export const openLastBase = (): Promise<void> =>
  fromSystem(lastBaseToOpen(settings, async (p) => (await stat(p)).isFile()).then((p) => (p && !hasBase() ? (trustBase(p), openBase(p)) : undefined)));

const DIR_CHECK_MS = 2000;
/** Where New, Open and Save As start (the default folder is read from a file a user may edit: it must be a folder now). Checked
 *  asynchronously and for 2 s at most: a default folder on a share that does not answer falls back to Documents. */
const startDir = (): Promise<string> => dialogDir(settings, app.getPath('documents'), (p) => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([stat(p).then((st) => st.isDirectory()), new Promise<boolean>((r) => { timer = setTimeout(r, DIR_CHECK_MS, false); })])
    .finally(() => clearTimeout(timer));
});

/** Settles once no opening or restart (Stop) is in progress: quitting waits for it, so the new process's lock is released. */
export const whenIdle = (): Promise<void> => baseOps.then(() => {});

const COMPACT_NOTICE_MS = 1500;
/** What « Compacter lors de la fermeture » asks of the base being closed: the compact keeps its lock alive and, if it takes long,
 *  says so (a close that waits must not look hung). */
const compactingSession = (h: DbHost) => ({
  startup: () => h.session.startup(),
  compact: () => whileCompacting(h.session.compact(), {
    beat: () => { for (const p of [h.state.path, ...linkedLocks(h)]) keepAlive(p, h.opened.sessionId); }, every: HEARTBEAT_MS, // its linked files' too (C1)
    notice: () => showNotice(catalog().dialog.compactOnClose, catalog().dialog.button.ok), after: COMPACT_NOTICE_MS,
  }),
});

/** Compacts the base if its options ask (compact-on-close.ts), closes it after the calls already queued (3 s at most), then
 *  removes its locks (and its linked files') if a killed process left them. The wait before the compact is bounded (compactOnClose reads the options for 3 s
 *  at most, as long as the close). ponytail: no ceiling on the compact itself (a large base on a slow share takes minutes, with
 *  the notice up and the lock beaten); a data process hung inside it holds the lock until someone kills it. Add a timeout that
 *  kills the data process if that is ever seen — the original stays intact either way. */
export function closeBase(): Promise<void> {
  const h = host;
  if (!h) return closing;
  host = null; scriptGate.reset();
  stamped = null; // R10: the next data process's first stamp is a baseline again
  const before = closing;
  const stopServing = serve?.baseClosed() ?? Promise.resolve(); // the browsers are warned and cut before the data process goes
  closing = stopServing.then(() => compactOnClose(compactingSession(h), h.state, (p) => rmSync(p, { force: true })))
    .then(() => h.close()).catch(console.error).finally(() => releaseLocks(h)).then(() => before);
  broadcast(null);
  return closing;
}

/** Windows shutdown or logoff: the process may end before an asynchronous close. The data process is killed (SQLite rolls
 *  an unfinished write back at the next open) and the lock is removed at once. */
export function abandonBase(): void {
  const h = host;
  if (!h) return;
  host = null; scriptGate.reset();
  stamped = null;
  void h.kill();
  void serve?.stop('shutdown');
  releaseLocks(h);
}

/** The data process ended on its own: the base is closed, and the window says so once (the calls it had pending reject
 *  bc:hostCrashed, which the renderer's error dialog leaves to this notice). */
function hostCrashed(h: DbHost): void {
  if (host !== h) return;
  host = null; scriptGate.reset();
  stamped = null;
  releaseLocks(h);
  void serve?.stop('data process ended'); // the browsers are told, then cut
  broadcast(null);
  const w = mainWindow();
  if (w && !w.isDestroyed()) w.webContents.send(CH.baseHostCrashed);
}

/** The workstation's shared-data options for the data process; the settle wait is only shortened by the e2e seam (never packaged). */
function sharedOptions(): HostOpen['shared'] {
  const { openMode, updateRetries, updateRetryMs } = settings;
  const settleMs = process.env.BASECRAFT_E2E === '1' && !app.isPackaged && process.env.BASECRAFT_E2E_SETTLE_MS !== undefined
    ? Number(process.env.BASECRAFT_E2E_SETTLE_MS) : undefined;
  return { openMode, updateRetries, updateRetryMs, ...(settleMs !== undefined && Number.isFinite(settleMs) ? { settleMs } : {}) };
}

/** A runtime base's local copies of front-ends on a share (C3 R14); the e2e seam names a local folder that counts as a share for
 *  the copy alone (never packaged). */
function frontEndCopies(path: string): Pick<HostOpen, 'frontEndCache' | 'frontEndNetworkDirs'> {
  if (!isRuntimeBase(path)) return {};
  const share = process.env.BASECRAFT_E2E === '1' && !app.isPackaged ? process.env.BASECRAFT_E2E_NETWORK_DIR : undefined;
  return { frontEndCache: join(dir, 'front-ends'), ...(share ? { frontEndNetworkDirs: [share] } : {}) };
}

/** e2e only (unpackaged + BASECRAFT_E2E=1 + BASECRAFT_E2E_FAKE_SERVER=1): server sources read the fake connector. */
const fakeServer = (): Pick<HostOpen, 'fakeServer'> =>
  (process.env.BASECRAFT_E2E === '1' && process.env.BASECRAFT_E2E_FAKE_SERVER === '1' && !app.isPackaged ? { fakeServer: true } : {});

const ODBC_KEY = /^odbc:\/\//;
const fakeOdbc = (): Pick<HostOpen, 'fakeOdbc'> =>
  (process.env.BASECRAFT_E2E === '1' && process.env.BASECRAFT_E2E_FAKE_ODBC === '1' && !app.isPackaged ? { fakeOdbc: true } : {});

/** e2e only: the data process commits without the disk flush (a write costs 1 ms instead of 16); BASECRAFT_E2E_SYNC_FULL=1 keeps it. */
const fastSync = (): Pick<HostOpen, 'fastSync'> =>
  (process.env.BASECRAFT_E2E === '1' && process.env.BASECRAFT_E2E_SYNC_FULL !== '1' && !app.isPackaged ? { fastSync: true } : {});

/** M6: the keys whose credential the current data process received from main. */
const pushed = new Set<string>();
/** R10: the credentials this process knows for the front-end's servers go to its data process (kept in its memory). A failure
 *  (no connection yet: needsRecovery) only means the login is asked at first use. Never logs a password. */
async function pushCredentials(h: DbHost): Promise<void> {
  pushed.clear();
  try {
    for (const key of await h.session.serverKeys()) {
      const c = credentials.get(key);
      if (c) { await h.session.setCredential(key, c.user, c.password); pushed.add(key); }
    }
  } catch { /* asked at first use */ }
}
/** M6: db-host lacks the credential main gave it for a key (bc:linkUnavailable|needsLogin|<key>): the server refused it and
 *  db-host forgot it. Main forgets it too: pushed again at each Stop restart, it would count one more failed login each time. */
function forgetRefused(e: unknown): void {
  const key = refusedKey(e);
  if (key !== null && pushed.delete(key)) credentials.forget(key);
}

/** Every start of a data process (openBase, Stop's restart) pushes the known credentials; takeOverLock keeps the process and
 *  pushes them again (a base opened in recovery had none). */
async function startHost(path: string, create: boolean, sessionId: string): Promise<DbHost> {
  let me: DbHost | null = null;
  const onEvent = (e: HostEvent) => {
    if (host !== me) return;
    const w = mainWindow();
    if (e.event === 'stateChanged') broadcast(me?.state ?? e.state); // with its content state (client.ts keeps it)
    else if (e.event === 'exportProgress') {
      exportJobs.progress(e.job, e.done, e.total);
      if (exportJobs.kindOf(e.job) !== 'export' && w && !w.isDestroyed()) w.webContents.send(CH.importProgress, { done: e.done, total: e.total }); // an import with a dialog
    } else {
      if (fedJob !== null) exportJobs.progress(fedJob, e.done, e.total);
      if (w && !w.isDestroyed()) { const { event: _event, ...p } = e; w.webContents.send(CH.importProgress, p); }
    }
  };
  try {
    const { host: h } = await inJobLate('open', basename(path), () => DbHost.start({ path, create, ...(create ? { sortOrder: settings.newSortOrder } : {}), appVersion: app.getVersion(), region: region(), sessionId, shared: sharedOptions(),
      ...frontEndCopies(path), ...fakeServer(), ...fakeOdbc(), ...fastSync(), odbcScript: odbcScript(), odbcHelper: odbcHelper() }, onEvent, () => { if (me) hostCrashed(me); })); // text keys out of date are rebuilt in there: the status bar says so after a moment
    me = h;
    await pushCredentials(h);
    return h;
  } catch (e) {
    releaseIfOurs(path, sessionId); // a process that ended during the open may leave its lock
    throw e;
  }
}

/** The active content enabled in each data process, by fingerprint ('' : none); absent or null: disabled. */
const enabledFor = new WeakMap<DbHost, string | null>();

/** Tells the data process which content runs (null: none, action queries refused) and whether its pass-throughs may use a
 *  stored password (C6 Task 8), and sets the state; broadcast if it changed. */
async function setContent(h: DbHost, fingerprint: string | null, content: ContentState, announce = true): Promise<void> {
  try { await h.session.setContentEnabled(fingerprint, trustsFile(content, h.opened.path, trustCfg(), process.platform)); } catch (e) { if (fingerprint !== null) throw e; } // null: a process gone runs nothing
  enabledFor.set(h, fingerprint);
  const changed = h.state.content !== content;
  h.state = { ...h.state, content };
  if (announce && changed && host === h) broadcast(h.state);
}

/**
 * Decides whether the active content of a base just opened (or reopened after Stop, or taken over) is enabled, and tells its
 * data process. Any failure (no connection yet: needsRecovery) leaves it disabled.
 */
async function decideContent(h: DbHost, announce = false): Promise<void> {
  try {
    const a = await h.session.activeContent();
    const content = contentState(a, await h.session.dbUuid(), h.opened.path, { store: approvals, cfg: trustCfg(), platform: process.platform });
    await setContent(h, content === 'disabled' ? null : a.fingerprint, content, announce);
  } catch {
    await setContent(h, null, 'disabled', announce);
  }
}

/** The data process refused an action query: its content changed since it was enabled (another connection). The bar shows. */
async function contentRefused<T>(fn: () => Promise<T>): Promise<T> {
  const h = host;
  try {
    return await fn();
  } catch (e) {
    if (h && e instanceof Error && e.message === 'bc:contentDisabled' && h.state.content !== 'disabled') await setContent(h, null, 'disabled');
    throw e;
  }
}

/** R5, after a successful save, rename, delete or copy of an object: content this user authors in a base whose content is
 *  enabled (or had none) is approved, if nothing changed it elsewhere before (enabledAfterOwnWrite); a base opened disabled
 *  stays disabled. One at a time, so that one write's "before" is never another's "after". ponytail: a write by another
 *  connection between the "before" read and this write is approved with it; closing that needs both in one data-process call. */
let objectWrites: Promise<unknown> = Promise.resolve();
function objectWrite<T extends { ok: boolean }>(fn: () => Promise<T>): Promise<T> {
  const run = async () => {
    const h = host;
    const enabled = h ? enabledFor.get(h) ?? null : null;
    let before: string | null = null;
    if (h && enabled !== null) try { before = (await h.session.activeContent()).fingerprint; } catch { /* decided below: disabled */ }
    const r = await tableOp(fn as () => Promise<TableOpResult>) as T | TableOpResult as T;
    if (!r.ok || !h || host !== h || enabled === null) return r;
    try {
      const a = await h.session.activeContent();
      const next = enabledAfterOwnWrite(enabled, before, a.fingerprint);
      if (next === null) await setContent(h, null, 'disabled');
      else {
        if (a.present) approvals.approve(await h.session.dbUuid(), next);
        await setContent(h, next, a.present ? 'enabled' : h.state.content ?? 'none');
      }
    } catch (e) {
      console.error(e); // the write succeeded; the content is decided again at the next opening
      await setContent(h, null, 'disabled');
    }
    return r;
  };
  const p = objectWrites.then(run);
  objectWrites = p.catch(() => {});
  return p;
}

/** The same file (its real path), case-insensitive on Windows and macOS: Save As never writes over the open base. */
const fileKey = (p: string): string => {
  let real: string;
  try { real = realpathSync.native(p); } catch { real = resolve(p); } // a new file has no real path yet
  return process.platform === 'win32' || process.platform === 'darwin' ? real.toLowerCase() : real;
};
function sameFile(a: string, b: string): boolean { return fileKey(a) === fileKey(b); }
/** The bases the user chose to open (a dialog, the system, the command line, the last base, the recent list of an earlier session, a repair's result):
 *  only those may be repaired while open. A base a page opened by naming its path is not in it. */
const userBases = new Set<string>();
const trustBase = (p: string): void => { userBases.add(fileKey(p)); };
const samePath = (a: string, b: string) => (process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));

/**
 * Checks (open) or creates (create) the target first, so a bad target leaves the current base open; then closes the
 * current base (one base per window, as in Access). The same file is closed first (its lock). File errors reject as
 * `bc:<code>` (the data process applies bcError).
 */
let opening = 0; // opens in flight: host is assigned only after the data process started
/** The files whose opening failed (the last few): with the open base, the only ones base.repair takes (the page never names another). */
const failedOpens: string[] = [];
export function openBase(path: string, create = false): Promise<SessionState> {
  opening++;
  return serial(async () => {
    try { return await openBaseNow(path, create); } catch (e) { if (!create && /^bc:damaged/.test(e instanceof Error ? e.message : '')) { failedOpens.push(path); if (failedOpens.length > 8) failedOpens.shift(); } throw e; }
  }).finally(() => { opening--; });
}
function openBaseNow(path: string, create: boolean): Promise<SessionState> {
  return (async () => {
    if (host && samePath(host.opened.path, path)) await closeBase();
    await closing; // a base still closing releases its lock first
    const h = await startHost(path, create, randomUUID());
    await decideContent(h);
    await closeBase();
    host = h; scriptGate.reset();
    refreshTick(); // the baseline
    try {
      settings = addRecentFile(settings, path, process.platform);
      saveSettings(dir, settings);
      broadcastSettings();
    } catch (e) {
      console.error(e); // recent files are a convenience: never fail an open that succeeded
    }
    broadcast(h.state);
    return h.state;
  })();
}

/** File > Open on an Access, Excel, text or SQLite file: a new base beside it, under its name (numbered when taken, never
 *  overwriting), is created and opened; the window then offers the import of that kind on the file (`importSource`, a path the
 *  import may now read). */
async function openSourceAsBase(src: string, kind: OpenSourceKind): Promise<SessionState & { importSource: { kind: OpenSourceKind; path: string } }> {
  const known = kind === 'access' ? hasAccessSignature(src) : kind === 'sqlite' ? hasSqliteSignature(src) : kind === 'excel' ? hasZipSignature(src) : true;
  if (!known) throw new Error(`bc:linkUnavailable|cannotOpen|${src}`); // before anything is created
  const made = newBasePath(src);
  trustBase(made);
  const state = await openBase(made, true);
  chosenLinks.add(src);
  chosenImports.add(src);
  return { ...state, importSource: { kind, path: src } };
}

/**
 * Heartbeat (every HEARTBEAT_MS, and when the machine wakes up). The main process beats the lock itself, so a long query
 * that keeps the data process busy does not let another workstation take the base over; the session's own check (a lost
 * lock switches to read-only) waits in its queue.
 */
let tickPending = false; // one queued tick at most: a long query does not pile them up
/** A base is open (or being opened) in this window. */
export const hasBase = (): boolean => host !== null || opening > 0;

export function heartbeat(): void {
  const h = host;
  if (!h) return;
  if (!h.state.readOnly) keepAlive(h.state.path, h.opened.sessionId);
  for (const p of linkedLocks(h)) keepAlive(p, h.opened.sessionId); // only while still ours
  if (tickPending) return;
  tickPending = true;
  h.session.tick().catch(console.error).finally(() => { tickPending = false; });
}

/**
 * C3 R10 Refresh interval: every « Intervalle d'actualisation » seconds, one queued dataStamp at most. The first answer from a
 * data process (an open, a restart: asked at once) is the baseline; a different one tells the window another workstation wrote.
 */
let refreshTimer: ReturnType<typeof setInterval> | undefined;
let stampPending: DbHost | null = null;
let stamped: { h: DbHost; stamp: string } | null = null;
function refreshTick(): void {
  const h = host;
  if (!h || stampPending === h) return;
  stampPending = h;
  h.session.dataStamp().then((stamp) => {
    const changed = stamped?.h === h && stamped.stamp !== stamp;
    stamped = { h, stamp };
    const w = mainWindow();
    if (changed && host === h && w && !w.isDestroyed()) w.webContents.send(CH.baseDataChanged);
  }).catch((e: unknown) => { if (!(e instanceof Error && e.message === 'bc:cancelled')) console.error(e); }) // Stop's kill
    .finally(() => { if (stampPending === h) stampPending = null; });
}
/** Started in registerIpc; a changed interval restarts it at once. */
function restartRefresh(): void {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(refreshTick, settings.refreshInterval * 1000);
}

/** The calls Stop may end: reads of a query or table, action queries (one transaction, rolled back) and the server migration
 *  (C7 R10: its server transaction rolled back, the front-end untouched). Never a row write, an import or another design change. */
const STOPPABLE = new Set(['describeSource', 'pageSource', 'actionCount', 'runAction', 'page', 'count', 'lookup',
  'migrateToServer', 'importServerTables', 'importAccessTables']); // C7 R10: its server transaction rolls back

/** What Cancel of a slow record write ends (its job is named « write:<table> »). */
const WRITE_STOPPABLE = new Set(['insert', 'insertMany', 'update', 'updateMany', 'delete']);

/** Of those, the reads: when the Cancel of a named work restarts the data process, the ones of other works that waited behind it are sent again (a write is never). */
const RESEND = new Set(['describeSource', 'pageSource', 'actionCount', 'page', 'count', 'lookup']);

/** R12: how long a server statement whose cancel was sent may take to answer before Stop kills the data process. */
export const INTERRUPT_WAIT_MS = 5000;

/**
 * Stop (Ctrl+Break, « Arrêter »): ends the oldest pending query call. A row write executing before it finishes first (a
 * committed write never answers bc:cancelled, so saving it again cannot duplicate it). A server statement running is
 * cancelled first (DbHost.stop, R12): settled within INTERRUPT_WAIT_MS, the data process lives on. Otherwise the data
 * process is killed (that call and the calls queued behind it, never started, reject bc:cancelled; SQLite rolls an
 * interrupted action query back) and the base reopens under the same opening (its lock is adopted).
 * DbHost keeps one call in flight, and stop() checks that the call still executes in the kill's own tick (the interrupt's
 * wait lets it answer, and the next call leave): the kill can only end the targeted call.
 * ponytail: a runAction that commits just as Stop lands is reported bc:cancelled although it was written (running it again
 * would repeat it); closing that gap needs a cooperative interrupt (sqlite3_interrupt), which node:sqlite does not expose.
 * ponytail: a tracked page waiting behind an import or a design save shows « Exécution… », but Stop waits for that write
 * to finish (it is never stopped); stopping imports would need their own cancellation.
 */
async function cancelCall(owner?: string): Promise<void> {
  const h = host;
  if (!h) return;
  // a work named (the line's job): its calls still waiting are taken back, the one executing is stopped; the calls of other works are left alone
  const stoppable = owner?.startsWith('write:') ? WRITE_STOPPABLE : STOPPABLE;
  if (owner !== undefined) for (const q of h.pendingCalls(stoppable, owner)) h.dropQueued(q);
  const id = h.pendingCall(stoppable, owner);
  if (id === null || !(await h.whenExecuting(id))) return;
  return serial(async () => {
    if (host !== h || !h.isExecuting(id)) return; // it ended meanwhile
    // R12: a server statement cancelled, or the call answered meanwhile (the next call, maybe a row save, is never killed),
    // or the base closed meanwhile: no kill. DbHost.stop re-checks in the kill's own tick.
    if (!(await h.stop(id, INTERRUPT_WAIT_MS, () => host === h, owner === undefined ? undefined : RESEND))) return;
    const again = h.takeRescued(); // the reads of other works that waited behind it: sent again, once, to the new process
    const refuse = () => { for (const p of again) p.reject(new Error('bc:cancelled')); };
    void serve?.stop('data process restarted'); // its sessions were attached to the process that was just ended
    try {
      const n = await startHost(h.opened.path, false, h.opened.sessionId);
      carried.set(n, linkedLocks(h));
      await decideContent(n);
      if (host !== h) { refuse(); await n.close(); return; } // closed meanwhile
      host = n; scriptGate.restarted();
      refreshTick(); // the baseline
      broadcast(n.state);
      n.adopt(again);
    } catch (e) {
      refuse();
      if (host === h) { host = null; scriptGate.reset(); }
      releaseLocks(h);
      broadcast(null);
      throw e;
    }
  });
}

/** Temp copies of opened attachments, removed when the app quits. */
const tempDirs = new Set<string>();

function need(): AsyncSession {
  if (!host) throw new Error('bc:noBase');
  return host.session;
}
// The data process recreates its errors with their name.
const isReadOnly = (e: unknown) => e instanceof Error && e.name === 'ReadOnlyError';
type TableOpResult = OpResult | SaveTableResult | RelationResult | LinkResult | { ok: true; count: number };
/** A design write: a read-only base resolves readOnly (`names` empty: LinkResult's, PF10). */
const tableOp = async (fn: () => Promise<TableOpResult>): Promise<TableOpResult> => {
  try { const r = await fn(); serve?.notifyWrite(); return r; } catch (e) { if (isReadOnly(e)) return { ok: false, reason: 'readOnly', names: [] }; throw e; }
};
/** A record write that lasts (a data macro, a rule, a lookup at work) shows in the status bar after half a second, and Cancel ends it: the data process is stopped and the write, not committed, is undone. */
const slowWrite = <T>(table: string, fn: () => Promise<T>): Promise<T> => inJobLate('write', table, fn, { cancellable: true, cancel: cancelCall });
const rowWrite = async <T>(fn: () => Promise<T>, own = false): Promise<T> => {
  if (!own) await exportJobs.idle(); // an export in progress holds the writes of the window (a script's timer, a macro): the file it writes is one state
  try { const r = await fn(); serve?.notifyWrite(); return r; } catch (e) { throw isReadOnly(e) ? new Error('bc:readOnly') : e; }
};

/** After an import: the code it brought (macros, modules, event properties, action queries) is not this user's own writing (R5
 *  covers what they author here), so the content is decided again as at an opening: a base nothing trusts shows the security
 *  bar at once, instead of running the imported code until its next opening. An import that brought none changes nothing. */
async function decideAfterImport(h: DbHost): Promise<void> {
  try {
    if ((await h.session.activeContent()).fingerprint === (enabledFor.get(h) ?? null)) return;
  } catch { /* decided below: disabled */ }
  await decideContent(h, true);
}

/** One import at a time; progress (the data process's importProgress events) goes to the window between blocks of records. */
async function runImport(run: (job: string) => Promise<unknown>, what: { kind: JobKind; object: string; cancel?: () => void | Promise<void>; cancellable?: boolean } = { kind: 'import', object: '' }): Promise<unknown> {
  if (importing || exportJobs.size) throw new Error('bc:invalidArgument');
  importing = true;
  const h = host;
  try {
    return await inJob(what.kind, what.object, (job) => rowWrite(() => run(job)), { blocking: true, fed: true, cancellable: what.cancellable === true, ...(what.cancel ? { cancel: what.cancel } : {}) });
  } finally {
    importing = false;
    if (h && host === h) await decideAfterImport(h); // stopped (Stop): the base reopened was decided at its start
  }
}

/** One export at a time, and not during an import (they share the progress event). The data process writes the file at the
 *  path chosen in the save dialog; nothing is written into the base. */
/** The number of records an export will write, counted before its job exists (Excel and PDF refuse too many): a slow count shows the line « Reading the table X » instead of leaving the window with no sign of work. */
const exportRows = (src: ReturnType<typeof exportSource>, object: string): Promise<number> => inJobLate('read', object, () => need().exportRowCount(src));
async function runExport(src: ReturnType<typeof exportSource>, spec: ReturnType<typeof exportSpec> | null, defaultName: string, markup?: MarkupFormat): Promise<unknown> {
  if (importing) throw new Error('bc:invalidArgument');
  {
    // Excel (no spec): too many rows is told before the dialog
    if (!spec && !markup && (await exportRows(src, defaultName)) > MAX_EXCEL_ROWS) return { ok: false, reason: 'tooManyRows', limit: MAX_EXCEL_ROWS };
    const { yes, no, textFilter, excelFilter, xmlFilter, htmlFilter, rtfFilter, dbfFilter, mergeFilter } = catalog().exchange;
    if (markup === 'pdf' && (await exportRows(src, defaultName)) > MAX_PDF_ROWS) return { ok: false, reason: 'tooManyRows', limit: MAX_PDF_ROWS };
    const filters = { xml: xmlFilter, html: htmlFilter, rtf: rtfFilter, dbf: dbfFilter, merge: mergeFilter, pdf: catalog().report.pdfFilter };
    const path = markup ? await pickExportPath(defaultName, markup, filters[markup])
      : await pickExportPath(defaultName, spec ? 'text' : 'excel', spec ? textFilter : excelFilter);
    if (path === null) return { ok: false, reason: 'cancelled' };
    return await withExport(defaultName, path, (job, signal) => markup === 'pdf' ? exportPdf(src, defaultName, path, { yes, no }, job, signal)
      : markup === 'merge' ? hostCall('exportText', [src, MERGE_SPEC, path, { yes, no, keepNumbers: true }, undefined, job])
      : markup ? hostCall('exportMarkup', [src, markup, defaultName, path, { yes, no }, undefined, job])
      : !spec ? hostCall('exportExcel', [src, path, sheetName(defaultName), undefined, job])
        : hostCall('exportText', [src, spec, path, { yes, no, neutralise: spec.protectFormulas === true, keepNumbers: true }, undefined, job]));
  }
}

/** Export › ODBC Database: one run like the file exports (status bar, Cancel, the same target twice refused); the server's own transaction rolls back. */
async function runExportServer(src: ReturnType<typeof exportSource>, req: ServerExportRequest, object: string): Promise<unknown> {
  if (importing) throw new Error('bc:invalidArgument');
  return await withExport(object, `${req.kind}:${req.schema}.${req.table}`, (job) => hostCall('exportToServer', [src, req, job]) as Promise<ExportResult>);
}

/** Word's mail merge data source: a tab-delimited text with the field names on the first line (UTF-8 with a mark, which Word reads). */
const MERGE_SPEC = { delimiter: '	', qualifier: '"', hasHeader: true, encoding: 'utf-8-bom' } as const;

/** The PDF of a table or query: the HTML table (as the HTML export writes it, in a temporary folder of our own) drawn by the hidden print window, A4,
 *  the header row repeated on each page. The progress and Cancel are the HTML export's. */
async function exportPdf(src: ReturnType<typeof exportSource>, name: string, path: string, texts: { yes: string; no: string }, job: string, signal: AbortSignal): Promise<ExportResult> {
  const problem = exportTargetProblem(path);
  if (problem) throw new Error(problem);
  const folder = await mkdtemp(join(tmpdir(), 'bc-pdf-'));
  try {
    const tmp = join(folder, 'table.html');
    const r = await hostCall('exportMarkup', [src, 'html', name, tmp, texts, undefined, job]) as ExportResult;
    if (!r.ok) return r;
    const stopped = () => { if (signal.aborted) throw new Error('bc:exportCancelled'); };
    stopped();
    const html = await readFile(tmp, 'utf8');
    const doc = pdfDocument(html);
    const pdf = await renderTablePdf({ html: doc.html, name, landscape: doc.landscape }, PDF_MARGINS_IN, PDF_FOOTER, signal);
    stopped();   // up to the replacement of the file
    try { await replaceFile(path, pdf); } catch (e) { console.error(e); throw new Error('bc:writeFailed'); }
    return r;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

/** E6b (macro ExportWithFormatting): the Excel export with no dialog, at `path`. The guard rails are here, not in the renderer: the base's content is
 *  enabled (as an action query), the path is absolute and ends in .xlsx, its folder exists (never created), it is not the open base's file. The
 *  data process writes through a temporary file and renames it: the file already there is kept on failure. */
async function runExportTo(src: ReturnType<typeof exportSource>, path: string): Promise<unknown> {
  const h = host;
  if (!h) throw new Error('bc:contentDisabled');
  path = checkExcelTarget(path, { content: h.state.content, protectedPaths: [h.opened.path, h.state.path], protectedFolders: [dir], platform: process.platform });
  const folder = dirname(path);
  if (!(await stat(folder).then((s) => s.isDirectory(), () => false))) throw new Error('bc:folderMissing');
  if (importing) throw new Error('bc:invalidArgument');
  {
    const object = src.ref.kind === 'table' || src.ref.kind === 'query' ? src.ref.name : '';
    if ((await exportRows(src, object)) > MAX_EXCEL_ROWS) return { ok: false, reason: 'tooManyRows', limit: MAX_EXCEL_ROWS };
    return await withExport(object, path, (job) => hostCall('exportExcel', [src, path, sheetName(object), undefined, job]));
  }
}

/** macros-01 (ImportExportText): the text export at `path` with no dialog, under the rules of runExportTo (content enabled, absolute, an existing folder, not the open base). */
async function runExportTextTo(src: ReturnType<typeof exportSource>, spec: ReturnType<typeof exportSpec>, path: string): Promise<unknown> {
  const h = host;
  if (!h) throw new Error('bc:contentDisabled');
  path = checkWriteTarget(path, { content: h.state.content, protectedPaths: [h.opened.path, h.state.path], protectedFolders: [dir], platform: process.platform }, /[^\\/]\.(csv|txt|tsv|tab)$/i);
  if (!(await stat(dirname(path)).then((s) => s.isDirectory(), () => false))) throw new Error('bc:folderMissing');
  if (importing) throw new Error('bc:busy');   // an import is running
  {
    const { yes, no } = catalog().exchange;
    const object = src.ref.kind === 'table' || src.ref.kind === 'query' ? src.ref.name : '';
    // the same file twice (three quick presses of the same macro button) is bc:exportRunning, as bc:busy was
    return await withExport(object, path, (job) => hostCall('exportText', [src, spec, path, { yes, no, neutralise: spec.protectFormulas === true, keepNumbers: true }, undefined, job]));
  }
}
/** macros-01: a file a macro names joins the ones the import channels read (what a dialog's pick does), under the same rules as a path written with no dialog. */
async function allowImportPath(v: unknown): Promise<string> {
  const h = host;
  if (!h) throw new Error('bc:contentDisabled');
  const path = checkWriteTarget(importReadPath(v), { content: h.state.content, protectedPaths: [h.opened.path, h.state.path], protectedFolders: [dir], platform: process.platform }, /[^\\/]\.(csv|txt|tsv|tab|xlsx|xlsm)$/i);
  if (!(await stat(path).then((s) => s.isFile(), () => false))) throw new Error('bc:fileNotFound');
  chosenImports.add(path);
  return path;
}

let stopSpell = (): void => {};
/** Quit: ends the Windows spell checker child. */
export const endSpell = (): void => stopSpell();

export function registerIpc(getMainWindow: () => BrowserWindow | null): void {
  app.on('quit', () => { for (const d of tempDirs) rmSync(d, { recursive: true, force: true }); });
  mainWindow = getMainWindow;
  void clearMailDrafts();
  dir = app.getPath('userData');
  settings = loadSettings(dir);
  const startRecent = new Set(settings.recentFiles.map(fileKey));   // what the user had opened in an earlier session
  const languageDirs = [join(dir, 'languages'), join(dirname(process.env.APPIMAGE ?? app.getPath('exe')), 'languages')];
  languages = readLanguages(languageDirs);
  approvals = new ApprovalStore(join(dir, 'trust.json'));
  credentials = new CredentialStore(join(dir, 'credentials.json'), safeStorage);
  // E2E only (unpackaged + BASECRAFT_E2E=1): the tests' trusted folders replace the system file.
  const e2eTrust = process.env.BASECRAFT_E2E === '1' && !app.isPackaged ? process.env.BASECRAFT_E2E_TRUST_CONFIG : undefined;
  trustConfig = readTrustConfig(e2eTrust || systemTrustPath(process.platform, process.env));
  // The notice of a newer version (batch 30): nothing is asked of the network until the user says yes (update-check.ts).
  const releases = releasesUrl(process.env, app.isPackaged);
  updates = new UpdateChecker({
    file: join(dir, 'update-check.json'), current: app.getVersion(), now: Date.now,
    off: () => releases === null || trustConfig.updateCheckOff === true || isRuntimeBase(host?.opened.path),
    fetchReleases: () => (releases === null ? Promise.reject(new Error('off')) : getJson(netOpen, releases)),
    changed: (s) => { const w = mainWindow(); if (w && !w.isDestroyed()) w.webContents.send(CH.updateChanged, s); },
  });
  // some time after the start, then every few hours (the checker itself asks at most once a day); an unpackaged run may shorten the wait
  const firstDelay = !app.isPackaged && Number(process.env.BASECRAFT_UPDATE_DELAY_MS) >= 0 && process.env.BASECRAFT_UPDATE_DELAY_MS ? Number(process.env.BASECRAFT_UPDATE_DELAY_MS) : 60_000;
  setTimeout(() => void updates.maybeCheck(), firstDelay).unref();
  setInterval(() => void updates.maybeCheck(), 6 * 60 * 60 * 1000).unref();
  // The native popups (<select> lists, menus, scroll bars) follow the app's theme, not Windows'.
  nativeTheme.themeSource = settings.theme;
  scriptGate.onWaiting = (waiting) => { const w = mainWindow(); if (w && !w.isDestroyed()) w.webContents.send(CH.scriptWaiting, waiting); };   // the status bar says why a write waits
  const handle = (ch: string, fn: (...args: unknown[]) => unknown) => {
    ipcMain.handle(ch, (e, ...args) => {
      const w = mainWindow();
      if (!w || e.sender !== w.webContents) throw new Error('Unauthorized IPC sender');
      // after an opening or a restart (Stop) in progress: the command-line base, a call issued just after Stop
      // M6; the link dialog's typed login, refused, leaves the key's credential as it was (RemoteSources.probe)
      return baseOps.then(() => {
        // The rule is design-channels.ts's: the same channels stay open for a .basecraftr base (data entry, exports,
        // nav options, themes, saved exports…), classified by design-channels.test.ts. Per call: the open base changes under a running window.
        if (isDesignChannel(ch) && isRuntimeBase(host?.opened.path)) throw new Error('bc:runtimeBase'); // a .basecraftr base cannot be designed
        return Promise.resolve(scriptGate.tag(() => fn(...args))).then((r) => { if (WRITES.has(ch)) serve?.notifyWrite(); return r; }); // one place for every write: the browsers refresh
      }).catch((err: unknown) => { if (ch !== CH.linksInspectServer) forgetRefused(err); throw err; });
    });
  };
  // kept in memory only once written: a failed save leaves getSettings as the file is
  const update = (patch: Partial<AppSettings>) => { const next = { ...settings, ...patch }; saveSettings(dir, next); settings = next; broadcastSettings(); };

  handle(CH.getSettings, () => { mainWindow()?.webContents.setZoomFactor(zoomFactor()); return settingsView(); });
  handle(CH.setZoomOverride, (p) => {
    if (p !== null && !(typeof p === 'number' && Number.isInteger(p) && p >= 25 && p <= 300)) throw new Error('bc:invalidArgument');
    zoomOverride = p;
    mainWindow()?.webContents.setZoomFactor(zoomFactor());
  });   // read at each start: the zoom applies
  handle(CH.setLocale, (l) => {
    if (l !== 'system' && !isLanguageCode(l)) throw new Error('Invalid locale');
    update({ locale: l as AppSettings['locale'] });
  });
  handle(CH.appLanguages, () => languages);
  handle(CH.appAddLanguage, async () => {
    const p = await pickLanguagePath(app.getPath('downloads'), catalog().app.language.filter);
    if (!p) return null;
    const code = addLanguage(languageDirs[0]!, p);
    languages = readLanguages(languageDirs);
    update({ locale: code });
    return code;
  });
  handle(CH.setTheme, (t) => {
    if (!['system', 'light', 'dark'].includes(t as string)) throw new Error('Invalid theme');
    update({ theme: t as AppSettings['theme'] });
    nativeTheme.themeSource = settings.theme;
  });
  handle(CH.setSetting, (k, v) => {
    const [key, val] = settingValue(k, v);
    if (key === 'trustedLocations' && !settings.trustNetwork && (val as AppSettings['trustedLocations']).some((l) => isNetworkPath(l.path, process.platform))) throw new TypeError('bc:invalidArgument');
    if (key === 'recentFiles' && !(val as string[]).every((f) => settings.recentFiles.includes(f))) throw new TypeError('bc:invalidArgument'); // Remove from list: never adds
    update({ [key]: val });
    if (key === 'refreshInterval') restartRefresh();
  });
  restartRefresh();
  handle(CH.appTrust, () => ({ folders: trustConfig.trustedFolders, approvals: approvals.count() }));
  handle(CH.appClearApprovals, () => { approvals.clear(); return { folders: trustConfig.trustedFolders, approvals: approvals.count() }; });
  handle(CH.pickFolder, () => startDir().then(pickFolder));
  handle(CH.appInfo, (): AppInfo => appInfo());
  // Packaged: resources/licenses.json (extraResources); unpackaged: out/licenses.json (npm run licenses).
  handle(CH.appLicenses, (): LicenseEntry[] => {
    try { return JSON.parse(readFileSync(app.isPackaged ? join(process.resourcesPath, 'licenses.json') : join(app.getAppPath(), 'out/licenses.json'), 'utf8')); } catch { return []; }
  });
  // Home > Clipboard outside the Navigation Pane: the sender's focused element handles it (same sender check as handle()).
  ipcMain.handle(CH.edit, (e, cmd) => {
    const w = mainWindow();
    if (!w || e.sender !== w.webContents) throw new Error('Unauthorized IPC sender');
    if (cmd !== 'cut' && cmd !== 'copy' && cmd !== 'paste') throw new TypeError('bc:invalidArgument');
    e.sender[cmd as 'cut' | 'copy' | 'paste']();
  });
  handle(CH.beep, () => { shell.beep(); });
  handle(CH.appReadClipboard, () => clipboard.readText());
  // Spelling: Chromium's Hunspell dictionary of the interface language, downloaded on first use (Google's CDN) and kept in the user data folder
  // On Windows Chromium uses the OS checker in the browser process, which the renderer cannot query: one PowerShell child asks it.
  let winSpell: WinSpell | null = null, winTags = '';
  stopSpell = () => winSpell?.stop();
  const winPrepare = async () => {
    const tags = winSpellTags(pickSpellLanguage(session.defaultSession.availableSpellCheckerLanguages, uiLanguage(), region()), uiLanguage(), region());
    if (winSpell && winSpell.alive() && winTags === tags.join() && await winSpell.ready) return true;   // one child for the session, restarted when the language changes or the child died
    winSpell?.stop();
    winTags = tags.join();
    winSpell = startWinSpell(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', spellcheckScript(), ...tags]);
    return winSpell.ready;
  };
  const spellPrepare = () => {
    if (process.platform === 'win32') return winPrepare();
    const ses = session.defaultSession;
    const lang = pickSpellLanguage(ses.availableSpellCheckerLanguages, uiLanguage(), region());
    if (lang && !ses.getSpellCheckerLanguages().includes(lang)) ses.setSpellCheckerLanguages([lang]);
    return lang !== null;
  };
  handle(CH.spellPrepare, spellPrepare);
  handle(CH.spellCheck, (words) => (winSpell ? winSpell.check(spellWords(words)) : {}));
  try { if (process.platform !== 'win32') void spellPrepare(); } catch (e) { console.error(e); }   // the download starts at launch, not at the first click
  handle(CH.appWriteClipboard, (text) => { clipboard.writeText(clipboardText(text)); });
  handle(CH.appSetIcon, (png) => {
    const bytes = iconBytes(png);
    const w = mainWindow();
    if (w && !w.isDestroyed()) setWindowIcon(w, bytes);
  });
  // A link a base's author typed (a label's HyperlinkAddress): the renderer asks the user first, the main process only checks the scheme.
  handle(CH.updateState, () => updates.state());
  handle(CH.updateAnswer, (a) => {
    if (a !== 'shown' && a !== 'yes' && a !== 'no' && a !== 'closed') throw new TypeError('bc:invalidArgument');
    const s = updates.answer(a);
    if (a === 'yes') void updates.maybeCheck();   // the user asked for it
    return s;
  });
  handle(CH.updateCheckNow, () => updates.checkNow());
  handle(CH.updateSkip, () => updates.skip());
  // The page is built here from the repository's address and the version found: the renderer sends nothing.
  handle(CH.updateWhatsNew, () => { const p = updates.page(); return p ? shell.openExternal(p) : undefined; });
  handle(CH.openHyperlink, (url) => shell.openExternal(hyperlinkUrl(url)));
  // The renderer never chooses the URL: only the links About shows may be opened, in the system browser.
  handle(CH.openExternal, (url) => {
    const links = appInfo().links;
    if (typeof url !== 'string' || !Object.values(links).includes(url)) throw new TypeError('bc:invalidArgument');
    return shell.openExternal(url);
  });

  // The renderer's documents agreed (pending rows saved or discarded): close without asking again. Deferred so that the
  // reply leaves first. destroy() emits 'closed' (the base is closed there), but not 'close'.
  handle(CH.closeAck, () => closeVeto.acknowledged());
  handle(CH.closeAllowed, async () => { if (!(await exportsMayStop())) return; setImmediate(() => { const w = mainWindow(); if (w && !w.isDestroyed()) w.destroy(); }); });

  handle(CH.baseCreate, async () => {
    if (!(await exportsMayStop())) return null;
    const p = await pickSavePath(catalog().dialog.newBaseName + FILE_EXTENSION, await startDir());
    if (p !== null && host && sameFile(p, host.opened.path)) throw new Error('bc:newOverOpen'); // never erase the open base (as Save As)
    if (p !== null) trustBase(p);
    return p === null ? null : openBase(p, true);
  });
  handle(CH.baseOpen, async (p) => {
    // the foreign formats depend on the base open now (none open: offered); a runtime window (.basecraftr) offers none
    if (!(await exportsMayStop())) return null;
    const runtime = isRuntimeBase(host?.opened.path);
    const c = catalog();
    const names = runtime ? null : { access: c.link.filterAccess, excel: c.exchange.excelFilter, text: c.importText.filterText, sqlite: c.link.filterSqlite, all: c.importText.filterAll };
    const path = p === undefined ? await pickOpenPath(await startDir(), names) : basePath(p);
    if (path === null) return null;
    if (p === undefined || startRecent.has(fileKey(path)) || userBases.has(fileKey(path))) trustBase(path);   // a path the page names is trusted only when the user already had it
    const kind = runtime ? null : openSourceKind(path);
    return kind ? openSourceAsBase(path, kind) : openBase(path);
  });
  handle(CH.baseClose, async () => { if (await exportsMayStop()) await closeBase(); });
  handle(CH.baseState, () => host?.state ?? null);
  handle(CH.baseOpenFailure, () => { const r = systemOpen; systemOpen = Promise.resolve(null); return r; }); // once; after the opening in progress (handle)
  // File › Save As (A6): a checked copy (VACUUM INTO), which then becomes the open base. Reads only: allowed read-only.
  handle(CH.baseSaveAs, async () => {
    need();
    const current = host!.opened.path;
    const p = await pickSavePath(catalog().dialog.copyName.replace('{{name}}', basename(current, FILE_EXTENSION)) + FILE_EXTENSION, await startDir());
    if (p === null) return null;
    if (sameFile(p, current)) throw new Error('bc:sameFile');
    await whenIdle();
    await inJob('saveAs', basename(p), () => need().saveCopy(p), { ended: () => ({ kind: 'saveAs' }) });
    trustBase(p);
    return openBase(p);
  });
  // Save for runtime: a checked copy as `.basecraftr`; the base stays open (the copy is for the users, not for the designer).
  const runtimeCopy = async (): Promise<string | null> => {
    need();
    const current = host!.opened.path;
    const p = await pickSavePath(basename(current, FILE_EXTENSION) + RUNTIME_EXTENSION, await startDir(), RUNTIME_EXTENSION);
    if (p === null) return null;
    if (sameFile(p, current)) throw new Error('bc:sameFile');
    await whenIdle();
    await inJob('saveAs', basename(p), () => need().saveCopy(p), { ended: () => ({ kind: 'saveAs' }) });
    return p;
  };
  handle(CH.baseSaveRuntime, async () => runtimeCopy());
  // G2 Publish for web: the whitelist is saved into the designer's base (it keeps it), then the copy is made as Save for runtime.
  // G8: Serve on the network. The panel's calls; the arguments are checked in serve-args.ts.
  serve = new ServeManager({
    dir: join(dir, 'web-serve'), appVersion: app.getVersion(), region: region(),
    clientDir: app.isPackaged ? join(process.resourcesPath, 'web-client') : join(__dirname, '../../out-web/client'),
    pythonDir: app.isPackaged ? join(process.resourcesPath, 'python') : join(__dirname, '../../build/python'),
    languages: () => languages,
    // the browsers' calls follow the open data process (a Stop restarts it) and only for the base that was served
    link: () => { const h = host; if (!h) return null; const path = h.opened.path; return { path, state: () => host?.state ?? h.state, call: (m, a) => { if (!host || host.opened.path !== path) throw new Error('bc:noBase'); return (host.session as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>)[m]!(...a); } }; },
    onRemoteWrite: () => { const w = mainWindow(); if (w && !w.isDestroyed()) w.webContents.send(CH.baseDataChanged); },
  });
  handle(CH.serveStatus, () => serve!.status());
  handle(CH.serveStart, (p, b) => { const a = serveArgs.start(p, b); return inJob('serve', '', () => serve!.start(a)); });
  handle(CH.serveStop, () => serve!.stop());
  handle(CH.serveAccounts, () => serve!.listAccounts());
  handle(CH.serveAccount, async (op, name, arg, roles) => {
    const c = serveArgs.account(op, name, arg, roles);
    if (c.op === 'add') await serve!.addAccount(c.name, c.password, c.roles);
    else if (c.op === 'password') await serve!.setPassword(c.name, c.password);
    else if (c.op === 'roles') serve!.setRoles(c.name, c.roles);
    else if (c.op === 'disable') serve!.setDisabled(c.name, c.disabled);
    else serve!.removeAccount(c.name);
    return serve!.listAccounts();
  });
  handle(CH.serveAudit, (n) => serve!.auditTail(serveArgs.count(n)));
  handle(CH.serveReadiness, () => serve!.readiness());
  handle(CH.serveSaveWhitelist, async (a) => { const w = webAppArg(a); await rowWrite(() => need().saveWebApp(w)); });
  handle(CH.webAppGet, () => need().webApp());
  handle(CH.webAppPublish, async (a) => { const app = webAppArg(a); await rowWrite(() => need().saveWebApp(app)); return runtimeCopy(); });
  // Back Up Database (Access's Save As page): <name>_YYYY-MM-DD.basecraft beside the base, a checked copy; the base stays open.
  handle(CH.baseBackup, async () => {
    need();
    const current = host!.opened.path;
    const p = await pickSavePath(backupName(current, new Date()), dirname(current));
    if (p === null) return null;
    if (sameFile(p, current)) throw new Error('bc:sameFile');
    await whenIdle();
    await inJob('backup', basename(p), () => need().saveCopy(p), { ended: () => ({ kind: 'backup', path: p }) });
    return p;
  });
  // Save As > Access Database (.accdb): a checked copy of the base is read (never the live file) and built with Access, hidden; no Access: the export folder.
  handle(CH.baseExportAccdb, async () => {
    need();
    const current = host!.opened.path, enabledNow = host!.state.content === 'enabled';   // files on other computers go with the export only then
    const p = await pickSavePath(basename(current, FILE_EXTENSION) + '.accdb', await startDir(), '.accdb');
    if (p === null) return null;
    await whenIdle();
    const dir = mkdtempSync(join(tmpdir(), 'bcexport-src-'));
    let db: DatabaseSync | undefined;
    try {
      const copy = join(dir, 'copy' + FILE_EXTENSION);
      return await accdbJob(basename(p), async (tick, signal) => {
        await need().saveCopy(copy);
        db = openBaseFile(copy, 'readOnly', app.getVersion()).db;
        return exportToAccdb({ db, source: basename(current), target: p, script: accessBuildScript(), opts: { credentialFor: credentialsFrom(credentials), files: { own: current, platform: process.platform, allowForeign: enabledNow } }, tick, signal });
      });
    } finally { try { db?.close(); } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } }
  });
  // Export > Access for one table, query, form or report: that object and what it needs (tables, queries) is copied with its rows into a new temporary
  // BaseCraft file, which is built into a NEW .accdb exactly as Save As does (never into an existing file). null: cancelled; {ok:false, reason:'exists'}: the file was there.
  handle(CH.objectsExportAccdb, async (k, n) => {
    need();
    if (!['table', 'query', 'form', 'report'].includes(k as string)) throw new TypeError('bc:invalidArgument');
    const kind = k as CopyKind, name = n;
    if (typeof name !== 'string' || !name || name.length > 255) throw new TypeError('bc:invalidArgument');
    const p = await pickSavePath(name + '.accdb', await startDir(), '.accdb');
    if (p === null) return null;
    if (existsSync(p)) return { ok: false, reason: 'exists' };
    await whenIdle();
    const dir = mkdtempSync(join(tmpdir(), 'bcexport-src-'));
    let db: DatabaseSync | undefined;
    try {
      const copy = join(dir, 'object' + FILE_EXTENSION);
      return await accdbJob(name, async (tick, signal) => {
      createBaseFile(copy, app.getVersion());
      const sel = emptySelection();
      sel[selectionKey[kind]].push(name);
      for (let round = 0; round < 6; round++) { // what an object needs may need more: the tables of a query, a query's queries
        let more = false;
        for (const x of await need().objectsNeedsTo(copy, sel)) {
          if (!x.inSource || x.needs.kind === 'picture') continue;
          const l = sel[selectionKey[x.needs.kind]];
          if (!l.includes(x.needs.name)) { l.push(x.needs.name); more = true; }
        }
        if (!more) break;
      }
      await need().objectsCopyTo(copy, sel, { relations: true, data: true, queriesAs: 'queries', groups: false });
      db = openBaseFile(copy, 'readOnly', app.getVersion()).db;
      return exportToAccdb({ db, source: basename(host!.opened.path), target: p, script: accessBuildScript(), opts: { credentialFor: credentialsFrom(credentials) }, tick, signal });
      });
    } finally { try { db?.close(); } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } }
  });
  // Repair of a damaged base: what can be read is saved into a new file beside it (repair.ts); the damaged file is only read. The base open (path
  // omitted, or the same file) is closed first, its lock released. No document is open (the renderer closed them), nothing of the base is run.
  let repairing: { cancel(): void } | null = null;
  handle(CH.baseRepair, async (p) => {
    if (repairing) throw new Error('bc:invalidArgument');
    const path = p === undefined ? (need(), host!.opened.path) : basePath(p);
    // the open base when the user chose it, or a file whose opening just failed as damaged: never a path the page names (nor a base it opened by naming it)
    if (!(host && sameFile(host.opened.path, path) && userBases.has(fileKey(path))) && !failedOpens.some((f) => sameFile(f, path))) throw new TypeError('bc:invalidArgument');
    if (host && samePath(host.opened.path, path)) await closeBase();
    const c = catalog();
    const run = repairInProcess({ source: path, appVersion: app.getVersion(), errorsTable: c.repair.errorsTable, texts: { entry: c.repair.entry, kind: c.repair.kind } }, (pr) => {
      const w = mainWindow();
      if (w && !w.isDestroyed()) w.webContents.send(CH.importProgress, { done: pr.done, total: pr.total, label: pr.label });
    });
    repairing = run;
    try {
      const r = await inJob('repair', basename(path), () => run.result, { blocking: true, cancellable: true, cancel: () => run.cancel() });
      if (r?.target) trustBase(r.target);   // the user is offered to open it
      return r;
    } finally { repairing = null; }
  });
  handle(CH.baseRepairCancel, () => { repairing?.cancel(); });
  // Copying objects between BaseCraft databases: the other file is one links.pick('basecraft') returned (never a path the page makes up), and never
  // this base itself. It is only read; what arrives is decided again as an import's content is (runImport).
  const copyPath = (p: unknown): string => {
    const path = linkPath(p, chosenLinks);
    if (host && sameFile(path, host.opened.path)) throw new Error('bc:sameBase');
    return path;
  };
  handle(CH.objectsCopyListing, (p) => need().objectsListing(p === undefined ? undefined : copyPath(p)));
  handle(CH.objectsCopyNeeds, (p, s, d) => (d === 'to' ? need().objectsNeedsTo(copyPath(p), copySelection(s)) : need().objectsNeeds(copyPath(p), copySelection(s))));
  handle(CH.objectsCopyFrom, async (p, s, o) => {
    const path = copyPath(p), sel = copySelection(s), opts = copyOptions(o);
    await whenIdle();
    return runImport(() => need().objectsCopyFrom(path, sel, opts), { kind: 'copyObjects', object: basename(path) });
  });
  handle(CH.objectsCopyTo, async (p, s, o) => {
    const path = copyPath(p), sel = copySelection(s), opts = copyOptions(o);
    await whenIdle();
    return inJob('copyObjects', basename(path), () => need().objectsCopyTo(path, sel, opts), { blocking: true });
  });
  // Copy on the Navigation Pane, for a paste in another window: one small file in the user's folder, read by the other process.
  const clipFile = () => join(dir, 'object-clipboard.json');
  handle(CH.objectsClipSet, (k, n) => {
    if (!host || !(COPY_KINDS as readonly unknown[]).includes(k)) throw new TypeError('bc:invalidArgument');
    try { writeFileSync(clipFile(), JSON.stringify({ path: host.opened.path, kind: k, name: lookupName(n), at: Date.now() }), 'utf8'); } catch (e) { console.error(e); }
  });
  handle(CH.objectsClipGet, () => {
    try {
      const c = JSON.parse(readFileSync(clipFile(), 'utf8')) as { path?: unknown; kind?: unknown; name?: unknown; at?: unknown };
      if (typeof c.path !== 'string' || typeof c.name !== 'string' || typeof c.at !== 'number' || !(COPY_KINDS as readonly unknown[]).includes(c.kind) || Date.now() - c.at > 12 * 3600_000) return null;
      // The file is another program's word: nothing touches the path before it is shown to be a local, absolute .basecraft (a \server path would send the user's credentials
      // at the first look), then only its header is read.
      if (!host || !isLocalAbsolute(c.path, process.platform) || /^[\\/]{2}/.test(c.path) || !/\.basecraft$/i.test(c.path)) return null;
      if (sameFile(c.path, host.opened.path) || !existsSync(c.path)) return null; // this base's own copy is the window's own clipboard
      try { checkBaseFile(c.path); } catch { return null; }
      chosenLinks.add(c.path); // a file the user copied from: the page may now name it, as for a file a dialog returned
      return { path: c.path, kind: c.kind as CopyKind, name: c.name };
    } catch { return null; }
  });
  // Compact and Repair (A6): the renderer has closed every document; a read-only session rejects (ReadOnlyError).
  handle(CH.baseCompact, async () => {
    await whenIdle();
    try {
      return await inJob('compact', basename(host!.opened.path), () => rowWrite(() => need().compact(), true), { ended: (result) => ({ kind: 'compact', result }) }); // its own job holds the window: it does not wait for itself
    } catch (e) {
      if (e instanceof Error && e.name === 'BaseLostError') await closeBase(); // no connection left: the base is closed
      throw e;
    }
  });
  // Split Database (C3 R12, R13): the data file proposed beside the base, `<name>_donnees`; the renderer has closed every document.
  handle(CH.baseSplitPick, async () => {
    need();
    const current = host!.opened.path;
    const p = await pickSavePath(catalog().split.defaultName.replace('{{name}}', basename(current, FILE_EXTENSION)) + FILE_EXTENSION, dirname(current));
    if (p !== null) chosenSplit.add(p);
    return p;
  });
  handle(CH.baseSplit, async (p) => {
    const path = splitPath(p, chosenSplit);
    await whenIdle();
    return inJob('split', basename(path), () => objectWrite(async () => need().splitDatabase(path)), { ended: (result) => ({ kind: 'split', result }) }); // the user's own link to the data file: the content enabled stays enabled
  });
  // Reopening in write mode, unlinking the lock (bcError in the data process); the content is decided again (a crashed base
  // could not be read before).
  handle(CH.baseTakeOverLock, async () => {
    need();
    const h = host!;
    await h.session.takeOverLock();
    await pushCredentials(h); // a base opened in recovery could not list its servers at its start
    await decideContent(h, true);
    return host === h ? h.state : null;   // closed meanwhile: no base
  });
  // « Activer le contenu »: approved for this file and content (local, so allowed read-only), enabled, broadcast.
  handle(CH.baseEnableContent, async () => {
    need();
    const h = host!;
    const a = await h.session.activeContent();
    if (a.present) approvals.approve(await h.session.dbUuid(), a.fingerprint);
    await setContent(h, a.fingerprint, 'enabled', false);
    if (host === h) broadcast(h.state);
    return h.state;
  });

  // File > Info: the facts of the open base's file, and « Open file location »: the open base's own file, never an argument.
  handle(CH.baseFileInfo, () => {
    need();
    return baseFileInfo(host!.opened.path, {
      platform: process.platform, realpath: (p) => realpathSync.native(p), stat: statSync,
      writable: (p) => { try { accessSync(p, fsConstants.W_OK); return true; } catch { return false; } },
      trusted: (p) => inTrustedFolder(p, trustCfg(), process.platform),
    });
  });
  handle(CH.baseShowInFolder, () => {
    need();
    const file = host!.opened.path;
    if (e2e()) (globalThis as { __shownInFolder?: string }).__shownInFolder = file; // a test reads it: no window of the file manager
    else shell.showItemInFolder(file);
  });

  handle(CH.tablesList, () => need().listTables());
  handle(CH.tablesDesign, (n) => need().tableDesign(lookupName(n)));
  handle(CH.tablesSave, (r) => { const req = saveRequest(r); return inJobLate('structure', req.design.name, () => objectWrite(() => need().saveTable(req, logLabels(catalog().autoCorrect), settings.propertyUpdateOptions, catalog().designer.convert))); });
  handle(CH.tablesRename, (a, b) => objectWrite(() => need().renameTable(lookupName(a), nameArg(b), logLabels(catalog().autoCorrect))));
  handle(CH.tablesDrop, (n) => tableOp(() => need().dropTable(lookupName(n))));
  handle(CH.tablesTestRules, (n) => need().testRules(lookupName(n)));
  handle(CH.tablesDataMacros, (n) => need().dataMacros(lookupName(n)));
  handle(CH.tablesSaveDataMacros, async (n, m) => {   // data macros are active content: the author's own save keeps the content enabled, as an object's
    const r = await objectWrite(async () => { await need().saveDataMacros(lookupName(n), dataMacrosArg(m)); return { ok: true as const, count: 0 }; });
    if (!r.ok) throw new Error('bc:readOnly');
  });
  handle(CH.tablesRunDataMacro, (m, p) => need().runDataMacro(lookupName(m), cells(p)));

  handle(CH.rowsCount, (t, f) => { const n = lookupName(t); return inJobLate('read', n, () => need().count(n, fieldFilters(f)), { cancellable: true, cancel: cancelCall }); });
  handle(CH.rowsPage, (t, r) => { const n = lookupName(t); return inJobLate('read', n, () => need().page(n, pageRequest(r)), { cancellable: true, cancel: cancelCall }); });
  handle(CH.rowsInsert, (t, v, x) => rowWrite(() => slowWrite(lookupName(t), () => need().insert(lookupName(t), cells(v), x === true))));
  handle(CH.rowsInsertMany, (t, v) => rowWrite(() => slowWrite(lookupName(t), () => need().insertMany(lookupName(t), cellRows(v)))));
  handle(CH.rowsUpdate, (t, id, c, x, e) => rowWrite(() => slowWrite(lookupName(t), () => need().update(lookupName(t), rowRef(id), cells(c), expectedValues(x), e === true))));
  handle(CH.rowsUpdateMany, (t, v, e) => rowWrite(() => slowWrite(lookupName(t), () => need().updateMany(lookupName(t), updateItems(v), e === true))));
  handle(CH.rowsDelete, (t, ids) => rowWrite(() => slowWrite(lookupName(t), () => need().delete(lookupName(t), rowRefs(ids)))));
  handle(CH.rowsTransaction, (op) => {
    const o = transactionOp(op);
    if (scriptGate.lost) {   // a Cancel restarted the data process: this script's transaction was rolled back with it. Its rollback or end closes the loss; every other call fails at once.
      if (o === 'rollback' || o === 'end') { scriptGate.clearLost(); return { depth: 0, lost: true }; }
      throw new Error('bc:transactionLost');
    }
    return rowWrite(() => need().scriptTransaction(o)).then((r) => { scriptGate.setDepth(r.depth); return r; });
  });   // the gate holds the other writes while the script's transaction is open
  handle(CH.scriptRun, (on) => { scriptGate.run(on === true); });   // a handler of the script is under way: what it writes is the script's
  handle(CH.rowsLookup, (t, fd) => need().lookup(lookupName(t), lookupName(fd)));

  // Attachment fields (C5): the main process alone touches the files (dialogs, reading, writing, opening).
  const att = (t: unknown, f: unknown, r: unknown) => [lookupName(t), lookupName(f), rowRef(r)] as const;
  handle(CH.attList, (t, f, r) => need().attachmentList(...att(t, f, r)));
  handle(CH.attAdd, async (t, f, r) => {
    const a = att(t, f, r);
    const paths = await pickAttachmentPaths();
    const files: { name: string; data: Uint8Array }[] = [];
    for (const p of paths) {
      if ((await stat(p)).size > ATTACHMENT_MAX_BYTES) throw new Error('bc:attachmentTooLarge'); // before reading it
      files.push({ name: basename(p), data: await readFile(p) });
    }
    return files.length ? rowWrite(() => need().attachmentAdd(...a, files)) : [];
  });
  handle(CH.attRemove, (t, f, r, id) => rowWrite(() => need().attachmentRemove(...att(t, f, r), uint(id))));
  handle(CH.attPreview, (t, f, r, id) => need().attachmentPreview(...att(t, f, r), uint(id)));
  handle(CH.attRead, (t, f, r, id) => need().attachmentGet(...att(t, f, r), uint(id)));
  handle(CH.attSaveTo, async (t, f, r, id, p) => {
    // a script's path (Python): the macro exports' rules (content enabled, local or network absolute path, a plain file name, not the open base),
    // not a program or script file, an existing folder, never over a file that exists
    const h = host;
    if (!h) throw new Error('bc:contentDisabled');
    const to = checkWriteTarget(typeof p === 'string' ? p : bad(), { content: h.state.content, protectedPaths: [h.opened.path, h.state.path], protectedFolders: [dir], platform: process.platform }, NAMED_FILE); // a name with an extension
    if (isRunnable(basename(to))) throw new TypeError('bc:invalidArgument');
    if (!(await stat(dirname(to)).then((d) => d.isDirectory(), () => false))) throw new Error('bc:folderMissing');
    const file = await need().attachmentGet(...att(t, f, r), uint(id));
    await writeFile(to, file.data, { flag: 'wx' });
  });
  handle(CH.attFaces, (t, f, ids) => need().attachmentFaces(lookupName(t), lookupName(f), rowRefs(ids)));
  handle(CH.attSave, async (t, f, r, id) => {
    const file = await need().attachmentGet(...att(t, f, r), uint(id));
    const to = await pickAttachmentSavePath(file.name);
    if (to === null) return false;
    await writeFile(to, file.data);
    return true;
  });
  handle(CH.attSaveAll, async (t, f, r) => {
    const a = att(t, f, r);
    const dir = await pickFolder(app.getPath('documents'), 'BASECRAFT_E2E_ATTACH_FOLDER');
    if (dir === null) return false;
    for (const info of await need().attachmentList(...a)) {
      const file = await need().attachmentGet(...a, info.id);
      await writeFile(freeName(dir, diskName(file.name)), file.data, { flag: 'wx' });
    }
    return true;
  });
  handle(CH.attOpen, async (t, f, r, id, confirmed) => {
    const file = await need().attachmentGet(...att(t, f, r), uint(id));
    const a = catalog().attachments;   // texts: attachments.openConfirmRunnable and attachments.open; the renderer asked the user (never opened silently); a program or script is asked about here too, whatever the page says
    if (!(await mayOpenAttachment(file.name, confirmed, () => askRunAttachment({ message: a.openConfirmRunnable.replace('{{name}}', file.name), open: a.open, cancel: catalog().dialog.button.cancel })))) return;
    const dir = mkdtempSync(join(tmpdir(), 'basecraft-attachment-'));
    tempDirs.add(dir);
    const to = fileIn(dir, diskName(file.name));
    await writeFile(to, file.data, { flag: 'wx' }); // the folder is new: nothing to overwrite
    if (!e2e()) { const err = await shell.openPath(to); if (err) throw new Error('bc:attachmentOpen'); }
    else process.env.BASECRAFT_E2E_ATTACH_OPENED = to; // e2e seam: nothing is launched, the test reads the temp copy's path
  });

  // Startup options (B3): a read-only base reads them; saving rejects (ReadOnlyError) like any write.
  handle(CH.baseStartup, () => need().startup());
  handle(CH.baseSaveStartup, (o) => rowWrite(() => need().saveStartup(startupOptions(o))));
  handle(CH.baseSortOrder, () => need().sortOrder());
  handle(CH.baseSetSortOrder, (id) => { if (!isSortOrder(id)) throw new Error('bc:invalidArgument'); return rowWrite(() => need().setSortOrder(id)); });
  handle(CH.baseNavOptions, () => need().navOptions());
  handle(CH.baseDataSequence, () => need().dataSequence());
  handle(CH.baseSaveNavOptions, (o) => rowWrite(() => need().saveNavOptions(readNavOptions(navOptionsArg(o)))));

  // Default theme (F2): a read-only base reads it; saving rejects like any write; open views refetch on the broadcast.
  handle(CH.baseTheme, () => need().baseTheme());
  // The user's themes (F2b): per user, in userData; no base needed, allowed read-only.
  handle(CH.themesList, () => readUserThemes(dir));
  handle(CH.themesSave, (t, replace) => saveUserTheme(dir, themeArg(t), replace === true));
  handle(CH.themesRemove, (name) => removeUserTheme(dir, lookupName(name)));
  handle(CH.themesImport, async () => {
    const p = await pickThemePath(catalog().themeGallery.thmxFilter);
    return p === null ? null : readThmx(p);
  });
  handle(CH.baseSaveTheme, async (t) => {
    await rowWrite(() => need().saveBaseTheme(themeArg(t)));
    const w = mainWindow();
    if (w && !w.isDestroyed()) w.webContents.send(CH.baseThemeChanged);
  });
  // Shared image gallery (F3): reads allowed read-only; writes are design channels (a runtime base has no handler) and broadcast.
  handle(CH.resourcesList, () => need().listResources());
  handle(CH.resourcesPickFile, async () => {   // kept relative to the base's folder, where a linked picture must be
    const p = await pickPicturePath(catalog().dialog.pictureFilter);
    if (p === null) return null;
    const rel = inBaseFolder(p, host?.opened.path, true);   // chosen in the dialog by the user
    if (rel === undefined) throw new TypeError('bc:pictureOutsideBase');
    return rel;
  });
  handle(CH.resourcesGet, async (names) => {
    const wanted = resourceNamesArg(names), found = await need().getResources(wanted);
    return { ...readLinkedPictures(wanted.filter((n) => !Object.hasOwn(found, n)), host?.opened.path, host?.state.content === 'enabled'), ...found };
  });
  const resourcesChanged = () => { const w = mainWindow(); if (w && !w.isDestroyed()) w.webContents.send(CH.resourcesChanged); };
  handle(CH.resourcesAdd, async (name, url) => { const n = await rowWrite(() => need().addResource(resourceNameArg(name), pictureDataUrlArg(url))); resourcesChanged(); return n; });
  handle(CH.resourcesReplace, async (name, url) => { await rowWrite(() => need().replaceResource(resourceNameArg(name), pictureDataUrlArg(url))); resourcesChanged(); });
  handle(CH.resourcesRemove, async (name) => { await rowWrite(() => need().removeResource(resourceNameArg(name))); resourcesChanged(); });
  handle(CH.baseApplyTheme, async (t, kind, names) => {
    const a = themeApplyArgs(t, kind, names);
    const r = await rowWrite(() => need().applyThemeToAll(a.theme, a.kind, a.names));
    const w = mainWindow();
    if (w && !w.isDestroyed()) w.webContents.send(CH.baseThemeChanged);
    return r;
  });

  handle(CH.relationsList, (o) => need().listRelations(relationsListOptions(o)));
  handle(CH.relationsSave, (r, o, w) => tableOp(() => need().saveRelation(relation(r), o === null ? null : lookupName(o), w === true)));
  handle(CH.relationsDelete, (n) => tableOp(() => need().deleteRelation(lookupName(n))));
  handle(CH.relationsLayout, () => need().relationsLayout());
  handle(CH.tablesSaveColumnWidths, (n, w) => rowWrite(() => need().saveColumnWidths(lookupName(n), columnWidths(w))));
  handle(CH.tablesSaveSheetLayout, (n, l) => rowWrite(() => need().saveSheetLayout(lookupName(n), sheetLayoutArg(l))));
  handle(CH.relationsSaveLayout, (l) => rowWrite(() => need().saveRelationsLayout(relationsLayout(l))));
  handle(CH.relationsCascadeChildren, (t) => need().cascadeChildren(lookupName(t)));

  handle(CH.importPick, async () => {
    const p = await pickImportPath({ text: catalog().importText.filterText, all: catalog().importText.filterAll });
    if (p !== null) chosenImports.add(p);
    return p;
  });
  handle(CH.importPreview, (p, s) => need().importPreview(importPath(p, chosenImports), importSpecOrNull(s), catalog().importText.fieldPrefix));
  handle(CH.importRun, (p, plan) => { const path = importPath(p, chosenImports); const pl = importPlan(plan); return runImport((job) => hostCall('importRun', [path, pl, importTexts(), job]), { kind: 'import', object: basename(path), cancellable: true }); });
  handle(CH.linkText, (p, spec, n, c) => {
    const path = linkPath(p, chosenImports); const sp = importSpec(spec); const name = nameArg(n); const cols = linkColumns(c, sp.fields);
    return objectWrite(() => need().linkTextFile(path, sp, name, cols));
  });
  handle(CH.linkExcel, (p, sheet, header, f, n, c) => {
    const path = linkPath(p, chosenImports); const sh = sheetOrNull(sheet); const hh = boolOrNull(header); const fields = linkFields(f); const name = nameArg(n); const cols = linkColumns(c, fields);
    if (sh === null || hh === null) throw new Error('bc:invalidArgument');
    return objectWrite(() => need().linkExcelSheet(path, sh, hh, fields, name, cols));
  });
  handle(CH.importExcelPick, async (kind) => {
    const p = kind === 'xml' ? await pickExcelPath(catalog().exchange.xmlFilter, 'xml') : await pickExcelPath(catalog().exchange.excelFilter);
    if (p !== null) chosenImports.add(p);
    return p;
  });
  handle(CH.importExcelPreview, (p, sheet, header) => need().importExcelPreview(importPath(p, chosenImports), sheetOrNull(sheet), boolOrNull(header), catalog().importText.fieldPrefix));
  handle(CH.importExcelRun, (p, sheet, header, plan) => {
    const path = importPath(p, chosenImports); const sh = sheetOrNull(sheet); const hh = boolOrNull(header); const pl = importPlan(plan);
    if (sh === null || hh === null) throw new Error('bc:invalidArgument');
    return runImport((job) => hostCall('importExcelRun', [path, sh, hh, pl, importTexts(), job]), { kind: 'import', object: basename(path), cancellable: true });
  });
  handle(CH.importSpecs, () => need().importSpecs());
  handle(CH.importSaveSpec, (n, s) => rowWrite(() => need().saveImportSpec(nameArg(n), importSpec(s))));
  handle(CH.importDeleteSpec, (n) => rowWrite(() => need().deleteImportSpec(lookupName(n))));

  // Linked tables (C1). Design (absent from a runtime base) but refresh (R15). The session refuses the front-end itself (self).
  handle(CH.linksPick, async (k) => {
    const c = catalog().link;
    const p = await pickLinkPath({ basecraft: c.filterBasecraft, sqlite: c.filterSqlite, access: c.filterAccess, text: catalog().importText.filterText, excel: catalog().exchange.excelFilter, all: catalog().importText.filterAll }, linkKindOrUndefined(k));
    if (p !== null) chosenLinks.add(p);
    return p;
  });
  handle(CH.linksInspect, (p) => need().inspectLinkFile(linkPath(p, chosenLinks)));
  handle(CH.linksCreate, (p, n) => { const path = linkPath(p, chosenLinks); const picks = linkPicks(n); return objectWrite(() => need().createLinks(path, picks)); });
  handle(CH.linksList, () => need().listLinks());
  handle(CH.linksRefresh, (n) => { const names = nameList(n); return inJob('refreshLinks', names.length === 1 ? names[0]! : '', () => need().refreshLinks(names)); });
  handle(CH.linksRelink, (n, p) => { const names = nameList(n); const path = linkPath(p, chosenLinks); return objectWrite(() => need().relink(names, path)); });
  handle(CH.linksConvert, (n) => objectWrite(() => need().convertLink(lookupName(n))));
  // C2 R7: data (a runtime base unlocks too); the session accepts a source of the front-end or the picked file only.
  handle(CH.linksUnlock, (p, pw) => { const path = unlockPath(p); return need().unlockAccess(path, accessPassword(pw), chosenLinks.has(path) || chosenBackEnds.has(path)); });
  // C4 R10: data too (a runtime base logs in). The password goes to the data process and the store, never back to the renderer.
  handle(CH.linksLogin, async (k, u, pw, r) => {
    const key = serverKey(k); const odbc = ODBC_KEY.test(key); const remember = bool(r);
    // an ODBC source may take no login at all (a DuckDB or SQLite DSN): empty user and password are answers
    const user = odbc && u === '' ? '' : loginUser(u); const password = odbc && pw === '' ? '' : accessPassword(pw);
    const ok = await need().login(key, user, password);
    if (ok) { credentials.set(key, { user, password }, remember); pushed.add(key); } else { credentials.forget(key); pushed.delete(key); } // M6
    return ok;
  });
  handle(CH.linksLoginInfo, async (k) => {
    const key = serverKey(k);
    const d = await need().loginDefaults(key);
    return { user: credentials.user(key) ?? d.user, label: d.label, canRemember: credentials.canStore(), allowEmpty: ODBC_KEY.test(key) };
  });
  // C4 Task 12, design: the server link dialog. Its login, accepted, is kept as `linksLogin` keeps one (R10, G2).
  handle(CH.linksInspectServer, async (k, p, pw, r) => {
    const kind = serverKind(k); const params = serverParams(kind, p) as { user: string }; const remember = bool(r);
    const password = pw === '' ? '' : accessPassword(pw); // '' (B1, a known server picked): the login this session or the keyring already holds for the key
    const info = await need().inspectServer(kind, params, params.user, password);
    if (password !== '') { credentials.set(info.key, { user: params.user, password }, remember); pushed.add(info.key); } // db-host keeps the dialog's accepted login too
    return info;
  });
  handle(CH.linksCreateServer, (k, p, n) => {
    const kind = serverKind(k); const params = serverParams(kind, p); const names = nameList(n);
    return tableOp(() => need().createServerLinks(kind, params, names));
  });
  handle(CH.linksRelinkServer, (n, k, p) => {
    const names = nameList(n); const kind = relinkKind(k); const params = serverParams(kind, p);
    return tableOp(() => need().relinkServer(names, kind, params));
  });
  handle(CH.linksCanRemember, () => credentials.canStore());
  // C7 R1: the renderer has closed every document (as the split); one at a time with imports and exports (their progress event).
  handle(CH.migrateRun, async (r) => {
    const req = migrateRequest(r);
    await whenIdle();
    return runImport(() => need().migrateToServer(req), { kind: 'migrate', object: '', cancellable: true, cancel: cancelCall });
  });
  // C7 R17: names are inspectServer's offered names; one at a time with imports and exports (their progress event).
  handle(CH.migrateImport, async (k, p, n) => {
    const kind = serverKind(k); const params = serverParams(kind, p); const names = nameList(n);
    await whenIdle();
    return runImport(() => need().importServerTables(kind, params, names, undefined, importTexts()), { kind: 'import', object: '', cancellable: true, cancel: cancelCall });
  });
  // C4: External Data › Import › ODBC Database. The script's path is the main process's own.
  handle(CH.odbcDsns, () => need().odbcDsns(odbcScript()));
  handle(CH.odbcInspect, async (r, rem) => { // B3: the login that worked is kept as a server's is (the keyring only on « Mémoriser »)
    const req = odbcRequest(r); const remember = rem === undefined ? false : bool(rem);
    const { key, ...info } = await need().inspectOdbc(req, odbcScript());
    if (req.password !== '') { credentials.set(key, { user: req.user, password: req.password }, remember); pushed.add(key); } // typed here: kept (a known login was not retyped)
    return info;
  });
  handle(CH.odbcRun, async (r, n) => {
    const req = odbcRequest(r); const names = nameList(n);
    await whenIdle();
    return runImport(() => need().importOdbcTables(req, names, importTexts(), odbcScript()), { kind: 'import', object: '' });
  });
  handle(CH.odbcLink, (r, n) => { const req = odbcRequest(r); const names = nameList(n); return objectWrite(() => need().linkOdbcTables(req, names, odbcScript())); }); // D1: a no-login source is content: the author's own link keeps the content enabled, as an object write
  // E1: the path is one links.pick returned; the file is only read. Progress and Stop as the other imports.
  // A back-end that needs its password: its path is named by the data process's refusal, and joins the paths the password prompt may unlock.
  handle(CH.accessImportInspect, async (p) => {
    try { return await need().inspectAccessImport(linkPath(p, chosenLinks)); } catch (e) {
      const m = /^bc:linkUnavailable\|needsPassword\|(.+)$/s.exec(e instanceof Error ? e.message : '');
      if (m && unlockPath(m[1])) chosenBackEnds.add(m[1]!);
      throw e;
    }
  });
  handle(CH.accessImportRun, async (p, n, st, keep, q, dz, rl, mc) => {
    const path = linkPath(p, chosenLinks); const names = nameList(n, 0); // none: the front-end's links, queries or macros alone
    const structure = accessStructure(st, chosenExports); const keepDir = exportKeepDir(keep, chosenExports); const queries = exportQueries(q); const designs = exportDesigns(dz); const relink = backEndPlan(rl, chosenLinks, chosenSplit); const macros = exportMacros(mc);
    await whenIdle();
    // The script's path is the main process's own, never the renderer's.
    let r: AccessImportResult;
    try { r = await runImport(() => need().importAccessTables(path, names, undefined, structure, keepDir, accessExportScript(), queries, designs, relink as boolean | undefined /* a plan travels as is: the data process's host takes it */, macros), { kind: 'import', object: basename(path), cancellable: true, cancel: cancelCall }) as AccessImportResult; } finally { chosenBackEnds.clear(); }
    // Split Database after a migration: the data moves to the data file chosen in the wizard (the wizard closed the documents first, or skipped the split)
    if (r.ok && typeof relink === 'object' && relink.split !== undefined && relink.mode === 'migrate' && r.tables.length > 0) {
      const s = await Promise.resolve(need().splitDatabase(relink.split)).catch(() => ({ ok: false as const }));
      r.report.lines.push('dataFile' in s ? { code: 'dataFileSplit', object: basename(s.dataFile) } : { code: 'splitRefused' });
    }
    return r;
  });
  handle(CH.accessImportPickExport, async () => {
    const p = await startDir().then((d) => pickFolder(d, 'BASECRAFT_E2E_EXPORT_DIR'));
    if (p !== null) chosenExports.add(p);
    return p;
  });
  handle(CH.accessImportSaveReport, async (t, n) => {
    const text = reportBody(t); const name = bareFileName(n);
    const path = await pickTextPath(name, catalog().exchange.textFilter);
    if (path === null) return false;
    await viaTemp(path, (tmp) => writeFile(tmp, text, 'utf8')); // a failure leaves the file already there untouched
    return true;
  });

  handle(CH.tablesCopy, (a, b, m) => {
    if (m !== undefined && m !== 'structure' && m !== 'data') throw new TypeError('bc:invalidArgument');
    return tableOp(() => need().copyTable(lookupName(a), nameArg(b), m));
  });
  handle(CH.tablesAppend, (a, b) => rowWrite(() => need().appendTable(lookupName(a), lookupName(b))));
  handle(CH.objectsList, (k) => need().listObjects(objectKindOrAll(k)));
  handle(CH.objectsGet, (k, n) => need().getObject(objectKind(k), lookupName(n)));
  handle(CH.objectsSave, (k, n, d, o) => objectWrite(() => need().saveObject(objectKind(k), nameArg(n), definition(d), o === null ? null : lookupName(o))));
  handle(CH.objectsRename, (k, a, b) => objectWrite(() => need().renameObject(objectKind(k), lookupName(a), nameArg(b), logLabels(catalog().autoCorrect))));
  handle(CH.autoCorrectDependents, (c) => need().autoCorrectDependents(nameChanges(c)));
  handle(CH.autoCorrectApplyProperties, (items) => objectWrite(async () => ({ ok: true, count: await need().applyProperties(propertyTargetsArg(items)) })));
  handle(CH.objectsDelete, (k, n) => objectWrite(() => need().deleteObject(objectKind(k), lookupName(n))));
  handle(CH.objectsCopy, (k, n, to) => objectWrite(() => need().copyObject(objectKind(k), lookupName(n), nameArg(to))));
  handle(CH.objectsSetDescription, (k, n, d) => tableOp(() => need().setDescription(k === 'table' ? k : objectKind(k), lookupName(n), description(d))));
  handle(CH.sourcesDescribe, (r, p) => need().describeSource(sourceRef(r), p === undefined ? undefined : queryParams(p)));
  handle(CH.sourcesPage, (r, q) => { const ref = sourceRef(r); return inJobLate(ref.kind === 'table' ? 'read' : 'query', ref.kind === 'sql' ? '' : ref.name, () => need().pageSource(ref, sourcePageRequest(q)), { cancellable: true, cancel: cancelCall, ...sqlKey(ref) }); });
  handle(CH.chartsData, (q) => need().chartData(chartDataRequest(q)));
  handle(CH.domainRun, (q) => need().domain(domainRequest(q)));
  handle(CH.sourcesSave, (r, q) => rowWrite(() => need().saveSource(...sourceSaveRequest(r, q))));
  handle(CH.sourcesAutoLookup, (r, v) => need().autoLookup(...autoLookupRequest(r, v)));
  handle(CH.queriesActionCount, (r, p) => { const ref = queryRef(r); return inJobLate('actionQuery', ref.kind === 'sql' ? '' : ref.name, () => contentRefused(() => need().actionCount(ref, queryParams(p))), { cancellable: true, cancel: cancelCall, ...sqlKey(ref) }); });
  handle(CH.queriesRunAction, (r, p, o) => { const ref = queryRef(r); return inJob('actionQuery', ref.kind === 'sql' ? '' : ref.name, (job) => contentRefused(() => hostCall('runAction', [ref, queryParams(p), runActionOptions(o), job]) as unknown as ReturnType<ReturnType<typeof need>['runAction']>), { cancellable: true, cancel: cancelCall, ...sqlKey(ref) }); });
  handle(CH.queriesCancel, () => cancelCall());

  // Reports: nothing is written into the base (allowed read-only); the PDF goes only to the path chosen in the dialog (4.8).
  handle(CH.reportsExportPdf, async (r) => {
    const req = printRequest(r);
    const path = await pickPdfPath(pdfFileName(req.name), catalog().report.pdfFilter);
    if (path === null) return 'canceled';
    const problem = exportTargetProblem(path);
    if (problem) throw new Error(problem);
    // an export like the others (the window waits, the box says what and where); Cancel closes the work window, nothing is written
    const ac = new AbortController();
    const job = exportJobs.begin(req.name, path, { cancel: () => ac.abort() });
    try {
      const pdf = await renderToPdf(req, ac.signal);
      if (ac.signal.aborted) return 'canceled';
      try {
        await replaceFile(path, pdf); // a failure leaves the PDF already there untouched
      } catch (e) {
        console.error(e);
        throw new Error('bc:writeFailed');
      }
      return 'saved';
    } catch (e) {
      if (ac.signal.aborted) return 'canceled';
      throw e;
    } finally { exportJobs.end(job.id); }
  });
  handle(CH.reportsPrint, (r) => { const req = printRequest(r); const j = lateJob('print', req.name); return printDocument(req, () => j.end()).finally(() => j.end()); });
  // E6d (macro EMailDatabaseObject): a PDF in the temp folder and a mail draft; unsafe as an action query: only while the content is enabled
  handle(CH.reportsMailPdf, async (r, mail) => {
    if (host?.state.content !== 'enabled') throw new Error('bc:contentDisabled');   // before anything else
    const req = printRequest(r), draft = mailDraft(mail);
    await mailPdf(req, draft);
  });
  handle(CH.formsPrintRecord, () => { const w = mainWindow(); if (!w) throw new Error('bc:printFailed'); return printMainWindow(w); });
  handle(CH.exchangeExportText, (s, spec, name) => runExport(exportSource(s), exportSpec(spec), lookupName(name)));
  handle(CH.exchangeExportExcel, (s, name) => runExport(exportSource(s), null, lookupName(name)));
  handle(CH.exchangeExportExcelTo, (s, p) => runExportTo(exportSource(s), excelOutputPath(p)));
  handle(CH.exchangeExportTextTo, (s, spec, p) => runExportTextTo(exportSource(s), exportSpec(spec), textOutputPath(p)));
  handle(CH.importMacroPath, (p) => allowImportPath(p));
  handle(CH.exchangeJobsBoot, () => exportJobs.adoptRunning());
  handle(CH.exchangeExportCancel, (id) => { if (typeof id !== 'string' || id.length > 20) throw new Error('bc:invalidArgument'); return cancelExport(id); });
  handle(CH.exchangeReveal, (p) => { if (!revealable(p, exportedFiles)) throw new Error('bc:invalidArgument'); if (!e2e()) shell.showItemInFolder(p); });
  handle(CH.exchangeExportServer, (s, r, name) => runExportServer(exportSource(s), serverExportRequest(r), lookupName(name)));
  handle(CH.exchangeExportMarkup, (s, format, name) => runExport(exportSource(s), null, lookupName(name), markupFormat(format)));
  // F4: the saved exports live in the base's options (a runtime base keeps them too, as it keeps the exports)
  handle(CH.exchangeSavedList, () => need().savedExports());
  handle(CH.exchangeSavedSave, (n, e) => rowWrite(() => need().saveSavedExport(nameArg(n), savedExport(e))));
  handle(CH.exchangeSavedDelete, (n) => rowWrite(() => need().deleteSavedExport(lookupName(n))));
  handle(CH.exchangeSavedImportList, () => need().savedImports());
  handle(CH.exchangeSavedImportSave, (n, i) => rowWrite(() => need().saveSavedImport(nameArg(n), savedImport(i))));
  handle(CH.exchangeSavedImportDelete, (n) => rowWrite(() => need().deleteSavedImport(lookupName(n))));
}
