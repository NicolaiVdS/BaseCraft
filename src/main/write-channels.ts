import { CH } from '../shared/api';

/** The channels that WRITE the base (rows, action queries, objects, tables, relations, links, imports, startup and theme options...): after one succeeds, the browsers of the desktop's server are
 *  told the data changed. Explicit: a read-only dialog channel (import preview, link inspection, pickers) must not make browsers refresh. */
export const WRITE_CHANNELS: ReadonlySet<string> = new Set([
  CH.rowsInsert, CH.rowsInsertMany, CH.rowsUpdate, CH.rowsUpdateMany, CH.rowsDelete, CH.rowsTransaction, CH.sourcesSave, CH.queriesRunAction, CH.linksRefresh, CH.attAdd, CH.attRemove,
  CH.tablesSave, CH.tablesRename, CH.tablesDrop, CH.tablesCopy, CH.tablesAppend, CH.tablesSaveColumnWidths, CH.tablesSaveSheetLayout, CH.tablesSaveDataMacros, CH.tablesRunDataMacro,
  CH.relationsSave, CH.relationsDelete, CH.relationsSaveLayout,
  CH.objectsSave, CH.objectsRename, CH.objectsDelete, CH.objectsCopy, CH.objectsSetDescription, CH.autoCorrectApplyProperties,
  CH.importRun, CH.importExcelRun, CH.linkText, CH.linkExcel, CH.importSaveSpec, CH.importDeleteSpec, CH.exchangeSavedImportSave, CH.exchangeSavedImportDelete,
  CH.linksCreate, CH.linksRelink, CH.linksConvert, CH.linksCreateServer, CH.linksRelinkServer, CH.migrateRun, CH.migrateImport, CH.odbcLink, CH.accessImportRun,
  CH.baseCompact, CH.baseSaveStartup, CH.baseSetSortOrder, CH.baseSaveNavOptions, CH.baseSaveTheme, CH.baseApplyTheme, CH.webAppPublish, CH.serveSaveWhitelist,
  CH.resourcesAdd, CH.resourcesReplace, CH.resourcesRemove,
]);
