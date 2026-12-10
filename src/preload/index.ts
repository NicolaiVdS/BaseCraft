import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';
import { CH, type BasecraftApi, type SessionState, type SettingsView, type UpdateState } from '../shared/api';
import type { ImportProgress } from '../shared/import-text';
import type { ExportJob, LostExportResult } from '../shared/exchange';

let onClose: (() => void) | null = null;
// Registered at load, before the page subscribes: a close asked before (or without) a subscriber is not lost.
ipcRenderer.on(CH.closeRequested, () => {
  void ipcRenderer.invoke(CH.closeAck); // runs on the page's thread: a hung page never acknowledges
  if (onClose) onClose(); else void ipcRenderer.invoke(CH.closeAllowed);
});

// E2E only (main passes the argument when unpackaged): a fake spell checker, « wrong=right,… », for machines with no dictionary
const fakeSpell = process.argv.find((a) => a.startsWith('--bc-e2e-misspelled='))?.split('=').slice(1).join('=');
// Windows: Chromium's renderer API is blind to the OS spell checker, so the main process asks it (spellWarm fills this cache: word -> suggestions, null when correct)
const winSpell = process.platform === 'win32';
const winCache = new Map<string, string[] | null>();
const fakes = new Map((fakeSpell ?? '').split(',').filter(Boolean).map((p) => p.split('=') as [string, string]));

const api: BasecraftApi = {
  e2e: process.argv.includes('--bc-e2e'),
  app: {
    getSettings: () => ipcRenderer.invoke(CH.getSettings),
    scriptRun: (on) => { void ipcRenderer.invoke(CH.scriptRun, on); },
    onScriptWaiting: (cb) => { const l = (_: unknown, w: boolean) => cb(w); ipcRenderer.on(CH.scriptWaiting, l); return () => { ipcRenderer.removeListener(CH.scriptWaiting, l); }; },
    setZoomOverride: (p) => ipcRenderer.invoke(CH.setZoomOverride, p),
    setLocale: (l) => ipcRenderer.invoke(CH.setLocale, l),
    setTheme: (t) => ipcRenderer.invoke(CH.setTheme, t),
    languages: () => ipcRenderer.invoke(CH.appLanguages),
    addLanguage: () => ipcRenderer.invoke(CH.appAddLanguage),
    setSetting: (k, v) => ipcRenderer.invoke(CH.setSetting, k, v),
    pickFolder: () => ipcRenderer.invoke(CH.pickFolder),
    trust: () => ipcRenderer.invoke(CH.appTrust),
    clearApprovals: () => ipcRenderer.invoke(CH.appClearApprovals),
    onSettingsChanged: (cb) => {
      const listener = (_e: IpcRendererEvent, s: SettingsView) => cb(s);
      ipcRenderer.on(CH.settingsChanged, listener);
      return () => { ipcRenderer.removeListener(CH.settingsChanged, listener); };
    },
    info: () => ipcRenderer.invoke(CH.appInfo),
    licenses: () => ipcRenderer.invoke(CH.appLicenses),
    openExternal: (url) => ipcRenderer.invoke(CH.openExternal, url),
    updateState: () => ipcRenderer.invoke(CH.updateState),
    updateAnswer: (a) => ipcRenderer.invoke(CH.updateAnswer, a),
    updateCheckNow: () => ipcRenderer.invoke(CH.updateCheckNow),
    updateSkip: () => ipcRenderer.invoke(CH.updateSkip),
    updateWhatsNew: () => ipcRenderer.invoke(CH.updateWhatsNew),
    onUpdateChanged: (cb) => {
      const listener = (_e: IpcRendererEvent, s: UpdateState) => cb(s);
      ipcRenderer.on(CH.updateChanged, listener);
      return () => { ipcRenderer.removeListener(CH.updateChanged, listener); };
    },
    openHyperlink: (url) => ipcRenderer.invoke(CH.openHyperlink, url),
    setWindowIcon: (png) => ipcRenderer.invoke(CH.appSetIcon, png),
    edit: (cmd) => ipcRenderer.invoke(CH.edit, cmd),
    beep: () => ipcRenderer.invoke(CH.beep),
    writeClipboard: (text) => ipcRenderer.invoke(CH.appWriteClipboard, text),
    readClipboard: () => ipcRenderer.invoke(CH.appReadClipboard),
    spellPrepare: async () => {
      if (fakeSpell !== undefined) return true;
      if (winSpell) { winCache.clear(); return ipcRenderer.invoke(CH.spellPrepare); }   // the main process asks the OS checker
      if (!(await ipcRenderer.invoke(CH.spellPrepare))) return false;
      // a loaded dictionary finds a made-up word misspelled; none loaded finds nothing
      for (let i = 0; i < 40; i++, await new Promise((r) => setTimeout(r, 250))) if (webFrame.isWordMisspelled('qzxkvjw')) return true;
      return false;
    },
    spellWarm: async (words) => {
      const todo = [...new Set(words)].filter((w) => !winCache.has(w));
      if (!winSpell || fakeSpell !== undefined || !todo.length) return;
      const bad = (await ipcRenderer.invoke(CH.spellCheck, todo)) as Record<string, string[]>;
      for (const w of todo) winCache.set(w, bad[w] ?? null);
    },
    isMisspelled: (word) => (fakeSpell !== undefined ? fakes.has(word) : winSpell ? !!winCache.get(word) : webFrame.isWordMisspelled(word)),
    spellSuggestions: (word) => (fakeSpell !== undefined ? [fakes.get(word) ?? word] : winSpell ? winCache.get(word) ?? [] : webFrame.getWordSuggestions(word)),
    onCloseRequested: (cb) => {
      onClose = cb;
      return () => { if (onClose === cb) onClose = null; };
    },
    confirmClose: () => ipcRenderer.invoke(CH.closeAllowed),
  },
  serve: {
    status: () => ipcRenderer.invoke(CH.serveStatus),
    start: (port, bind) => ipcRenderer.invoke(CH.serveStart, port, bind),
    stop: () => ipcRenderer.invoke(CH.serveStop),
    accounts: () => ipcRenderer.invoke(CH.serveAccounts),
    account: (op, name, arg, roles) => ipcRenderer.invoke(CH.serveAccount, op, name, arg, roles),
    audit: (n) => ipcRenderer.invoke(CH.serveAudit, n),
    readiness: () => ipcRenderer.invoke(CH.serveReadiness),
    saveWhitelist: (a) => ipcRenderer.invoke(CH.serveSaveWhitelist, a),
  },
  base: {
    create: () => ipcRenderer.invoke(CH.baseCreate),
    open: (path) => ipcRenderer.invoke(CH.baseOpen, path),
    close: () => ipcRenderer.invoke(CH.baseClose),
    state: () => ipcRenderer.invoke(CH.baseState),
    takeOverLock: () => ipcRenderer.invoke(CH.baseTakeOverLock),
    openFailure: () => ipcRenderer.invoke(CH.baseOpenFailure),
    onStateChanged: (cb) => {
      const listener = (_e: IpcRendererEvent, s: SessionState | null) => cb(s);
      ipcRenderer.on(CH.baseStateChanged, listener);
      return () => { ipcRenderer.removeListener(CH.baseStateChanged, listener); };
    },
    onHostCrashed: (cb) => {
      const listener = () => cb();
      ipcRenderer.on(CH.baseHostCrashed, listener);
      return () => { ipcRenderer.removeListener(CH.baseHostCrashed, listener); };
    },
    onDataChanged: (cb) => {
      const listener = () => cb();
      ipcRenderer.on(CH.baseDataChanged, listener);
      return () => { ipcRenderer.removeListener(CH.baseDataChanged, listener); };
    },
    saveAs: () => ipcRenderer.invoke(CH.baseSaveAs),
    compact: () => ipcRenderer.invoke(CH.baseCompact),
    repair: (path) => ipcRenderer.invoke(CH.baseRepair, path),
    repairCancel: () => ipcRenderer.invoke(CH.baseRepairCancel),
    onRepairProgress: (cb) => {
      const listener = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p);
      ipcRenderer.on(CH.importProgress, listener);
      return () => { ipcRenderer.removeListener(CH.importProgress, listener); };
    },
    saveRuntime: () => ipcRenderer.invoke(CH.baseSaveRuntime),
    backup: () => ipcRenderer.invoke(CH.baseBackup),
    exportAccdb: () => ipcRenderer.invoke(CH.baseExportAccdb),
    exportObjectAccdb: (kind, name) => ipcRenderer.invoke(CH.objectsExportAccdb, kind, name),
    splitPick: () => ipcRenderer.invoke(CH.baseSplitPick),
    split: (p) => ipcRenderer.invoke(CH.baseSplit, p),
    enableContent: () => ipcRenderer.invoke(CH.baseEnableContent),
    fileInfo: () => ipcRenderer.invoke(CH.baseFileInfo),
    showInFolder: () => ipcRenderer.invoke(CH.baseShowInFolder),
    startup: () => ipcRenderer.invoke(CH.baseStartup),
    saveStartup: (o) => ipcRenderer.invoke(CH.baseSaveStartup, o),
    webApp: () => ipcRenderer.invoke(CH.webAppGet),
    publishWeb: (a) => ipcRenderer.invoke(CH.webAppPublish, a),
    sortOrder: () => ipcRenderer.invoke(CH.baseSortOrder),
    setSortOrder: (id) => ipcRenderer.invoke(CH.baseSetSortOrder, id),
    navOptions: () => ipcRenderer.invoke(CH.baseNavOptions),
    dataSequence: () => ipcRenderer.invoke(CH.baseDataSequence),
    saveNavOptions: (o) => ipcRenderer.invoke(CH.baseSaveNavOptions, o),
  },
  theme: {
    get: () => ipcRenderer.invoke(CH.baseTheme),
    set: (t) => ipcRenderer.invoke(CH.baseSaveTheme, t),
    applyToAll: (t, kind, openNames) => ipcRenderer.invoke(CH.baseApplyTheme, t, kind, openNames),
    onChange: (cb) => {
      const listener = () => cb();
      ipcRenderer.on(CH.baseThemeChanged, listener);
      return () => { ipcRenderer.removeListener(CH.baseThemeChanged, listener); };
    },
  },
  resources: {
    list: () => ipcRenderer.invoke(CH.resourcesList),
    pickFile: () => ipcRenderer.invoke(CH.resourcesPickFile),
    get: (names) => ipcRenderer.invoke(CH.resourcesGet, names),
    add: (name, dataUrl) => ipcRenderer.invoke(CH.resourcesAdd, name, dataUrl),
    replace: (name, dataUrl) => ipcRenderer.invoke(CH.resourcesReplace, name, dataUrl),
    remove: (name) => ipcRenderer.invoke(CH.resourcesRemove, name),
    onChange: (cb) => {
      const listener = () => cb();
      ipcRenderer.on(CH.resourcesChanged, listener);
      return () => { ipcRenderer.removeListener(CH.resourcesChanged, listener); };
    },
  },
  themes: {
    list: () => ipcRenderer.invoke(CH.themesList),
    save: (t, replace) => ipcRenderer.invoke(CH.themesSave, t, replace),
    remove: (name) => ipcRenderer.invoke(CH.themesRemove, name),
    importFile: () => ipcRenderer.invoke(CH.themesImport),
  },
  tables: {
    list: () => ipcRenderer.invoke(CH.tablesList),
    design: (name) => ipcRenderer.invoke(CH.tablesDesign, name),
    testRules: (name) => ipcRenderer.invoke(CH.tablesTestRules, name),
    dataMacros: (name) => ipcRenderer.invoke(CH.tablesDataMacros, name),
    saveDataMacros: (name, macros) => ipcRenderer.invoke(CH.tablesSaveDataMacros, name, macros),
    runDataMacro: (macro, params) => ipcRenderer.invoke(CH.tablesRunDataMacro, macro, params),
    save: (req) => ipcRenderer.invoke(CH.tablesSave, req),
    rename: (oldName, newName) => ipcRenderer.invoke(CH.tablesRename, oldName, newName),
    drop: (name) => ipcRenderer.invoke(CH.tablesDrop, name),
    saveColumnWidths: (name, widths) => ipcRenderer.invoke(CH.tablesSaveColumnWidths, name, widths),
    saveSheetLayout: (name, layout) => ipcRenderer.invoke(CH.tablesSaveSheetLayout, name, layout),
    copy: (name, newName, mode) => ipcRenderer.invoke(CH.tablesCopy, name, newName, mode),
    append: (from, to) => ipcRenderer.invoke(CH.tablesAppend, from, to),
  },
  rows: {
    count: (table, filter) => ipcRenderer.invoke(CH.rowsCount, table, filter),
    page: (table, req) => ipcRenderer.invoke(CH.rowsPage, table, req),
    insert: (table, values, exact) => ipcRenderer.invoke(CH.rowsInsert, table, values, exact),
    insertMany: (table, rows) => ipcRenderer.invoke(CH.rowsInsertMany, table, rows),
    update: (table, rowid, changes, expected, exact) => ipcRenderer.invoke(CH.rowsUpdate, table, rowid, changes, expected, exact),
    updateMany: (table, items, exact) => ipcRenderer.invoke(CH.rowsUpdateMany, table, items, exact),
    delete: (table, rowids) => ipcRenderer.invoke(CH.rowsDelete, table, rowids),
    transaction: (op) => ipcRenderer.invoke(CH.rowsTransaction, op),
    lookup: (table, field) => ipcRenderer.invoke(CH.rowsLookup, table, field),
  },
  attachments: {
    list: (table, field, rowid) => ipcRenderer.invoke(CH.attList, table, field, rowid),
    add: (table, field, rowid) => ipcRenderer.invoke(CH.attAdd, table, field, rowid),
    remove: (table, field, rowid, id) => ipcRenderer.invoke(CH.attRemove, table, field, rowid, id),
    preview: (table, field, rowid, id) => ipcRenderer.invoke(CH.attPreview, table, field, rowid, id),
    read: (table, field, rowid, id) => ipcRenderer.invoke(CH.attRead, table, field, rowid, id),
    saveTo: (table, field, rowid, id, path) => ipcRenderer.invoke(CH.attSaveTo, table, field, rowid, id, path),
    faces: (table, field, rowids) => ipcRenderer.invoke(CH.attFaces, table, field, rowids),
    save: (table, field, rowid, id) => ipcRenderer.invoke(CH.attSave, table, field, rowid, id),
    saveAll: (table, field, rowid) => ipcRenderer.invoke(CH.attSaveAll, table, field, rowid),
    open: (table, field, rowid, id, confirmed) => ipcRenderer.invoke(CH.attOpen, table, field, rowid, id, confirmed),
  },
  relations: {
    list: (opts) => ipcRenderer.invoke(CH.relationsList, opts),
    save: (rel, originalName, rewrite) => ipcRenderer.invoke(CH.relationsSave, rel, originalName, rewrite),
    delete: (name) => ipcRenderer.invoke(CH.relationsDelete, name),
    layout: () => ipcRenderer.invoke(CH.relationsLayout),
    saveLayout: (l) => ipcRenderer.invoke(CH.relationsSaveLayout, l),
    cascadeChildren: (table) => ipcRenderer.invoke(CH.relationsCascadeChildren, table),
  },
  importText: {
    pickFile: () => ipcRenderer.invoke(CH.importPick),
    allowPath: (path) => ipcRenderer.invoke(CH.importMacroPath, path),
    preview: (path, spec) => ipcRenderer.invoke(CH.importPreview, path, spec),
    run: (path, plan) => ipcRenderer.invoke(CH.importRun, path, plan),
    link: (path, spec, name, columns) => ipcRenderer.invoke(CH.linkText, path, spec, name, columns),
    onProgress: (cb) => {
      const listener = (_e: IpcRendererEvent, p: ImportProgress) => cb(p);
      ipcRenderer.on(CH.importProgress, listener);
      return () => { ipcRenderer.removeListener(CH.importProgress, listener); };
    },
    specs: () => ipcRenderer.invoke(CH.importSpecs),
    saveSpec: (name, spec) => ipcRenderer.invoke(CH.importSaveSpec, name, spec),
    deleteSpec: (name) => ipcRenderer.invoke(CH.importDeleteSpec, name),
  },
  importExcel: {
    pickFile: (kind) => ipcRenderer.invoke(CH.importExcelPick, kind),
    preview: (path, sheet, hasHeader) => ipcRenderer.invoke(CH.importExcelPreview, path, sheet, hasHeader),
    run: (path, sheet, hasHeader, plan) => ipcRenderer.invoke(CH.importExcelRun, path, sheet, hasHeader, plan),
    link: (path, sheet, hasHeader, fields, name, columns) => ipcRenderer.invoke(CH.linkExcel, path, sheet, hasHeader, fields, name, columns),
  },
  objectsCopy: {
    listing: (path) => ipcRenderer.invoke(CH.objectsCopyListing, path),
    needs: (path, selection, direction) => ipcRenderer.invoke(CH.objectsCopyNeeds, path, selection, direction),
    from: (path, selection, options) => ipcRenderer.invoke(CH.objectsCopyFrom, path, selection, options),
    to: (path, selection, options) => ipcRenderer.invoke(CH.objectsCopyTo, path, selection, options),
    clipSet: (kind, name) => ipcRenderer.invoke(CH.objectsClipSet, kind, name),
    clipGet: () => ipcRenderer.invoke(CH.objectsClipGet),
  },
  objects: {
    list: (kind) => ipcRenderer.invoke(CH.objectsList, kind),
    get: (kind, name) => ipcRenderer.invoke(CH.objectsGet, kind, name),
    save: (kind, name, definition, originalName) => ipcRenderer.invoke(CH.objectsSave, kind, name, definition, originalName),
    rename: (kind, oldName, newName) => ipcRenderer.invoke(CH.objectsRename, kind, oldName, newName),
    delete: (kind, name) => ipcRenderer.invoke(CH.objectsDelete, kind, name),
    copy: (kind, name, newName) => ipcRenderer.invoke(CH.objectsCopy, kind, name, newName),
    setDescription: (kind, name, description) => ipcRenderer.invoke(CH.objectsSetDescription, kind, name, description),
  },
  autoCorrect: { dependents: (changes) => ipcRenderer.invoke(CH.autoCorrectDependents, changes), applyProperties: (items) => ipcRenderer.invoke(CH.autoCorrectApplyProperties, items) },
  sources: {
    describe: (ref, params) => ipcRenderer.invoke(CH.sourcesDescribe, ref, params),
    page: (ref, req) => ipcRenderer.invoke(CH.sourcesPage, ref, req),
    save: (ref, req) => ipcRenderer.invoke(CH.sourcesSave, ref, req),
    autoLookup: (ref, values) => ipcRenderer.invoke(CH.sourcesAutoLookup, ref, values),
  },
  charts: { data: (req) => ipcRenderer.invoke(CH.chartsData, req) },
  domain: { run: (req) => ipcRenderer.invoke(CH.domainRun, req) },
  queries: {
    actionCount: (ref, params) => ipcRenderer.invoke(CH.queriesActionCount, ref, params),
    runAction: (ref, params, opts) => ipcRenderer.invoke(CH.queriesRunAction, ref, params, opts),
    cancel: () => ipcRenderer.invoke(CH.queriesCancel),
  },
  reports: {
    exportPdf: (r) => ipcRenderer.invoke(CH.reportsExportPdf, r),
    print: (r) => ipcRenderer.invoke(CH.reportsPrint, r),
    mailPdf: (r, mail) => ipcRenderer.invoke(CH.reportsMailPdf, r, mail),
  },
  forms: { printRecord: () => ipcRenderer.invoke(CH.formsPrintRecord) },
  exchange: {
    exportText: (src, spec, defaultName) => ipcRenderer.invoke(CH.exchangeExportText, src, spec, defaultName),
    exportExcel: (src, defaultName) => ipcRenderer.invoke(CH.exchangeExportExcel, src, defaultName),
    exportExcelTo: (src, path) => ipcRenderer.invoke(CH.exchangeExportExcelTo, src, path),
    exportTextTo: (src, spec, path) => ipcRenderer.invoke(CH.exchangeExportTextTo, src, spec, path),
    exportMarkup: (src, format, defaultName) => ipcRenderer.invoke(CH.exchangeExportMarkup, src, format, defaultName),
    exportServer: (src, req, defaultName) => ipcRenderer.invoke(CH.exchangeExportServer, src, req, defaultName),
    onJobs: (cb) => {
      const listener = (_e: IpcRendererEvent, jobs: ExportJob[]) => cb(jobs);
      ipcRenderer.on(CH.exportJobs, listener);
      return () => { ipcRenderer.removeListener(CH.exportJobs, listener); };
    },
    jobsBoot: () => ipcRenderer.invoke(CH.exchangeJobsBoot),
    onLostResult: (cb) => {
      const listener = (_e: IpcRendererEvent, r: LostExportResult) => cb(r);
      ipcRenderer.on(CH.exchangeLostResult, listener);
      return () => { ipcRenderer.removeListener(CH.exchangeLostResult, listener); };
    },
    cancelExport: (id) => ipcRenderer.invoke(CH.exchangeExportCancel, id),
    reveal: (path) => ipcRenderer.invoke(CH.exchangeReveal, path),
    savedList: () => ipcRenderer.invoke(CH.exchangeSavedList),
    saveSaved: (name, e) => ipcRenderer.invoke(CH.exchangeSavedSave, name, e),
    deleteSaved: (name) => ipcRenderer.invoke(CH.exchangeSavedDelete, name),
    savedImportList: () => ipcRenderer.invoke(CH.exchangeSavedImportList),
    saveSavedImport: (name, i) => ipcRenderer.invoke(CH.exchangeSavedImportSave, name, i),
    deleteSavedImport: (name) => ipcRenderer.invoke(CH.exchangeSavedImportDelete, name),
    onProgress: (cb) => {
      const listener = (_e: IpcRendererEvent, p: ImportProgress) => cb(p);
      ipcRenderer.on(CH.importProgress, listener);
      return () => { ipcRenderer.removeListener(CH.importProgress, listener); };
    },
  },
  links: {
    pick: (first) => ipcRenderer.invoke(CH.linksPick, first),
    inspect: (path) => ipcRenderer.invoke(CH.linksInspect, path),
    create: (path, tables) => ipcRenderer.invoke(CH.linksCreate, path, tables),
    list: () => ipcRenderer.invoke(CH.linksList),
    refresh: (names) => ipcRenderer.invoke(CH.linksRefresh, names),
    relink: (names, path) => ipcRenderer.invoke(CH.linksRelink, names, path),
    convert: (name) => ipcRenderer.invoke(CH.linksConvert, name),
    unlock: (path, password) => ipcRenderer.invoke(CH.linksUnlock, path, password),
    login: (key, user, password, remember) => ipcRenderer.invoke(CH.linksLogin, key, user, password, remember),
    loginInfo: (key) => ipcRenderer.invoke(CH.linksLoginInfo, key),
    inspectServer: (kind, params, password, remember) => ipcRenderer.invoke(CH.linksInspectServer, kind, params, password, remember),
    createServer: (kind, params, names) => ipcRenderer.invoke(CH.linksCreateServer, kind, params, names),
    relinkServer: (names, kind, params) => ipcRenderer.invoke(CH.linksRelinkServer, names, kind, params),
    canRemember: () => ipcRenderer.invoke(CH.linksCanRemember),
  },
  migrate: {
    run: (req) => ipcRenderer.invoke(CH.migrateRun, req),
    importTables: (kind, params, names) => ipcRenderer.invoke(CH.migrateImport, kind, params, names),
    onProgress: (cb) => {
      const listener = (_e: IpcRendererEvent, p: ImportProgress) => cb(p);
      ipcRenderer.on(CH.importProgress, listener);
      return () => { ipcRenderer.removeListener(CH.importProgress, listener); };
    },
  },
  odbc: {
    dsns: () => ipcRenderer.invoke(CH.odbcDsns),
    inspect: (req, remember) => ipcRenderer.invoke(CH.odbcInspect, req, remember),
    run: (req, names) => ipcRenderer.invoke(CH.odbcRun, req, names),
    link: (req, names) => ipcRenderer.invoke(CH.odbcLink, req, names),
    onProgress: (cb) => {
      const listener = (_e: IpcRendererEvent, p: ImportProgress) => cb(p);
      ipcRenderer.on(CH.importProgress, listener);
      return () => { ipcRenderer.removeListener(CH.importProgress, listener); };
    },
  },
  accessImport: {
    inspect: (path) => ipcRenderer.invoke(CH.accessImportInspect, path),
    run: (path, remotes, structure, keepDir, queries, designs, relink, macros) => ipcRenderer.invoke(CH.accessImportRun, path, remotes, structure, keepDir, queries, designs, relink, macros),
    pickExport: () => ipcRenderer.invoke(CH.accessImportPickExport),
    onProgress: (cb) => {
      const listener = (_e: IpcRendererEvent, p: ImportProgress) => cb(p);
      ipcRenderer.on(CH.importProgress, listener);
      return () => { ipcRenderer.removeListener(CH.importProgress, listener); };
    },
    saveReport: (text, defaultName) => ipcRenderer.invoke(CH.accessImportSaveReport, text, defaultName),
  },
};

contextBridge.exposeInMainWorld('basecraft', api);
