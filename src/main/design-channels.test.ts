import { describe, expect, it } from 'vitest';
import { CH } from '../shared/api';
import { DESIGN_CHANNELS, isDesignChannel } from './design-channels';

// Every other channel: data entry, reads, the window's own and the main → renderer events. A new CH key fails the test below
// until it is listed here or in DESIGN_CHANNELS (does it write the base's design or structure?).
const DATA_CHANNELS: string[] = [
  CH.getSettings, CH.appLanguages, CH.appAddLanguage, CH.setZoomOverride, CH.setLocale, CH.setTheme, CH.setSetting, CH.pickFolder, CH.settingsChanged, CH.appInfo, CH.appLicenses, CH.appSetIcon, CH.openExternal, CH.updateState, CH.updateAnswer, CH.updateCheckNow, CH.updateSkip, CH.updateWhatsNew, CH.updateChanged, CH.openHyperlink, CH.edit, CH.beep, CH.appWriteClipboard, CH.appReadClipboard, CH.spellPrepare, CH.spellCheck,
  CH.appTrust, CH.appClearApprovals,
  CH.closeRequested, CH.closeAllowed, CH.closeAck,
  CH.baseOpen, CH.baseClose, CH.baseState, CH.baseTakeOverLock, CH.baseStateChanged, CH.baseHostCrashed, CH.baseDataChanged, CH.baseOpenFailure,
  CH.baseEnableContent, CH.baseFileInfo, CH.baseShowInFolder, CH.baseStartup, CH.baseSortOrder, CH.baseNavOptions, CH.baseDataSequence, CH.baseSaveNavOptions, CH.baseTheme, CH.baseThemeChanged, CH.resourcesList, CH.resourcesGet, CH.resourcesChanged, CH.themesList, CH.themesSave, CH.themesRemove, CH.themesImport,
  CH.tablesList, CH.tablesDesign, CH.tablesTestRules, CH.tablesRunDataMacro,   // a user macro's RunDataMacro: data entry, a runtime base keeps it
  CH.rowsCount, CH.rowsPage, CH.rowsInsert, CH.rowsInsertMany, CH.rowsUpdate, CH.rowsUpdateMany, CH.rowsDelete, CH.rowsTransaction, CH.rowsLookup,
  CH.attList, CH.attAdd, CH.attRemove, CH.attPreview, CH.attFaces, CH.attRead, CH.attSaveTo, CH.attSave, CH.attSaveAll, CH.attOpen,
  CH.relationsList, CH.relationsLayout, CH.relationsCascadeChildren,
  CH.importProgress, CH.importSpecs,
  CH.objectsList, CH.objectsGet,
  CH.sourcesDescribe, CH.sourcesPage, CH.sourcesSave, CH.sourcesAutoLookup, CH.chartsData,
  CH.domainRun,   // DLookup, DCount… of an expression: a read
  CH.queriesActionCount, CH.queriesRunAction, CH.queriesCancel,
  CH.reportsExportPdf, CH.reportsPrint, CH.reportsMailPdf, CH.formsPrintRecord, CH.exchangeExportText, CH.exchangeExportExcel, CH.exchangeExportExcelTo, CH.exchangeExportTextTo, CH.exchangeExportMarkup, CH.exchangeExportServer, CH.exchangeExportCancel, CH.exchangeReveal, CH.exportJobs, CH.exchangeJobsBoot, CH.exchangeLostResult, CH.exchangeSavedList, CH.exchangeSavedSave, CH.exchangeSavedDelete,
  CH.serveStatus, CH.serveStart, CH.serveStop, CH.serveAccounts, CH.serveAccount, CH.serveAudit, CH.serveReadiness, // G8: a .basecraftr can be served
  CH.linksRefresh, CH.linksUnlock, CH.linksLogin, CH.linksLoginInfo, // C4 R10: the Runtime logs in
  CH.scriptRun, CH.scriptWaiting, // a script's transaction: the renderer says when its handler runs, the main process says a write waits
];

describe('design channels', () => {
  it('every channel is design or data, never both', () => {
    for (const ch of Object.values(CH)) expect(Number(DESIGN_CHANNELS.has(ch)) + Number(DATA_CHANNELS.includes(ch)), ch).toBe(1);
    for (const ch of [...DESIGN_CHANNELS, ...DATA_CHANNELS]) expect(Object.values(CH)).toContain(ch);
    for (const ch of DATA_CHANNELS) expect(isDesignChannel(ch)).toBe(false);
  });
  it('what writes the base design is a design channel', () => {
    for (const ch of [CH.baseCreate, CH.baseSaveAs, CH.baseSaveRuntime, CH.baseBackup, CH.baseExportAccdb, CH.objectsExportAccdb, CH.baseCompact, CH.baseSaveStartup, CH.webAppGet, CH.webAppPublish, CH.baseSetSortOrder, CH.baseSaveTheme, CH.baseApplyTheme, CH.tablesSave, CH.relationsSave, CH.importRun, CH.objectsSave, CH.objectsSetDescription])
      expect(isDesignChannel(ch)).toBe(true);
  });
  it('writing the gallery is design, reading it is data', () => {
  for (const ch of [CH.resourcesAdd, CH.resourcesReplace, CH.resourcesRemove, CH.resourcesPickFile]) expect(isDesignChannel(ch)).toBe(true);
  for (const ch of [CH.resourcesList, CH.resourcesGet, CH.resourcesChanged]) expect(isDesignChannel(ch)).toBe(false);
});
  it('charts.data only reads: a data channel (Runtime keeps it)', () => { expect(isDesignChannel(CH.chartsData)).toBe(false); });
  it('link design channels are design, refresh is not', () => { // R15
    for (const ch of [CH.linksPick, CH.linksInspect, CH.linksCreate, CH.linksList, CH.linksRelink, CH.linksConvert,
      CH.linksInspectServer, CH.linksCreateServer, CH.linksRelinkServer, CH.linksCanRemember]) expect(isDesignChannel(ch)).toBe(true);
    expect(isDesignChannel(CH.linksRefresh)).toBe(false);
    expect(isDesignChannel(CH.linksUnlock)).toBe(false); // C2 R7: Runtime users unlock too
  });
  it('the Access import is design (E1: absent from the Runtime)', () => {
    for (const ch of [CH.accessImportInspect, CH.accessImportRun, CH.accessImportSaveReport, CH.accessImportPickExport]) expect(isDesignChannel(ch)).toBe(true);
  });
  it('the server migration is a design channel (C7 R1: absent from the Runtime)', () => {
    expect(isDesignChannel(CH.migrateRun)).toBe(true);
    expect(isDesignChannel(CH.migrateImport)).toBe(true); // R17
  });
});
