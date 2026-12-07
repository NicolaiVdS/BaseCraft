// What the web client may ask (G1). Every channel of the desktop API (CH, src/shared/api.ts) is in exactly one class below; channels.test.ts
// fails when a new channel is in none, so nobody forgets to decide. Deny by default: only SERVED and SERVER reach the Session.
//  SERVED   read calls over the open base (served.ts), arguments checked by ipc-validate.ts
//  SERVER   answered by the server itself, no Session call (state, app info, ...)
//  BROWSER  done by the browser shim (src/web/shim.ts), never sent: settings, clipboard, spell check, links, window
//  PUSH     server to browser events
//  ENTRY    data entry (G3): writes of rows, records, action queries and attachments' removal, each authorized for the account's roles (authorize.ts) before the Session
//  DOWNLOAD (G4) reports and exports: the browser shim answers them with a POST to an HTTP route (/api/report/pdf, /api/export), which authorizes them (guardOutput) and sends the
//           bytes as a download; on the socket they are refused (bc:runtimeBase), like BROWSER
//  LATER    wanted on the web, refused until their batch (`bc:webRefused|later`)
//  REFUSED  never on the web: design, files, dialogs, imports, links, migration (the web is use-only)
export const SERVED = [
  'tablesList', 'tablesDesign', 'tablesTestRules', 'rowsCount', 'rowsPage', 'rowsLookup', 'attList', 'attFaces',
  'relationsList', 'relationsLayout', 'relationsCascadeChildren', 'objectsList', 'objectsGet',
  'sourcesDescribe', 'sourcesPage', 'sourcesAutoLookup', 'chartsData', 'queriesCancel', 'attPreview',
  'baseStartup', 'baseSortOrder', 'baseNavOptions', 'baseTheme', 'resourcesList', 'resourcesGet',
] as const;
export const ENTRY = ['rowsInsert', 'rowsUpdate', 'rowsDelete', 'sourcesSave', 'queriesActionCount', 'queriesRunAction', 'attRemove'] as const;
export const SERVER = ['baseState', 'baseOpenFailure', 'appInfo', 'appLicenses', 'appTrust', 'themesList', 'appLanguages'] as const;
export const BROWSER = [
  'getSettings', 'setLocale', 'setTheme', 'setSetting', 'pickFolder', 'openExternal', 'openHyperlink', 'appSetIcon', 'edit', 'beep',
  'setZoomOverride', 'appWriteClipboard', 'appReadClipboard', 'spellCheck', 'spellPrepare', 'closeAllowed', 'closeAck', 'linksCanRemember',
  // attachments: the bytes travel on an HTTP download route, never on the socket
  'attRead', 'attSave', 'attSaveAll', 'attOpen',
] as const;
export const PUSH = ['settingsChanged', 'closeRequested', 'baseStateChanged', 'baseHostCrashed', 'baseDataChanged', 'baseThemeChanged', 'resourcesChanged', 'importProgress'] as const;
// reportsPrint and formsPrintRecord are the browser's own print (window.print, no server); the three exports and the PDF are built by the server
export const DOWNLOAD = ['reportsExportPdf', 'reportsPrint', 'formsPrintRecord', 'exchangeExportText', 'exchangeExportExcel', 'exchangeExportMarkup'] as const;
export const LATER = [
  'attAdd', // no upload: files live on local tables, read-only on the web (and a server table answers bc:serverNotSupported)
  'exchangeSavedList', 'baseEnableContent', 'linksRefresh', 'linksLogin', 'linksLoginInfo', 'linksUnlock',
] as const;
export const REFUSED = [
  'reportsMailPdf', 'exchangeExportExcelTo', // mail (SendObject) and a path on the server: never on the web
  'attSaveTo', // a path on the server
  'appAddLanguage', // the server's administrator adds language files (--languages)
  'appClearApprovals', 'baseCreate', 'baseOpen', 'baseClose', 'baseTakeOverLock', 'tablesSave', 'tablesRename', 'tablesDrop', 'tablesSaveColumnWidths', 'tablesSaveSheetLayout',
  'tablesDataMacros', 'tablesSaveDataMacros', 'tablesCopy', 'tablesAppend', 'relationsSave', 'relationsDelete', 'relationsSaveLayout',
  'importPick', 'importPreview', 'importRun', 'linkText', 'linkExcel', 'importExcelPick', 'importExcelPreview', 'importExcelRun', 'importSpecs', 'importSaveSpec', 'importDeleteSpec',
  'objectsSave', 'objectsRename', 'objectsDelete', 'objectsCopy', 'objectsSetDescription', 'autoCorrectDependents', 'autoCorrectApplyProperties',
  'exchangeSavedSave', 'exchangeSavedDelete', 'exchangeSavedImportList', 'exchangeSavedImportSave', 'exchangeSavedImportDelete',
  'serveStatus', 'serveStart', 'serveStop', 'serveAccounts', 'serveAccount', 'serveAudit', 'serveReadiness', 'serveSaveWhitelist', // G8: the desktop's own panel, never a browser
  'baseSaveAs', 'baseCompact', 'baseSaveRuntime', 'baseBackup', 'baseExportAccdb', 'baseSplitPick', 'baseSplit', 'baseSaveStartup', 'webAppGet', 'webAppPublish', 'baseSetSortOrder', 'baseSaveNavOptions', 'baseSaveTheme', 'baseApplyTheme',
  'themesSave', 'themesRemove', 'themesImport', 'resourcesAdd', 'resourcesReplace', 'resourcesRemove', 'resourcesPickFile',
  'linksPick', 'linksInspect', 'linksCreate', 'linksList', 'linksRelink', 'linksConvert', 'linksInspectServer', 'linksCreateServer', 'linksRelinkServer',
  'migrateRun', 'migrateImport', 'accessImportInspect', 'accessImportRun', 'accessImportSaveReport', 'accessImportPickExport', 'odbcDsns', 'odbcInspect', 'odbcRun', 'odbcLink',
] as const;
