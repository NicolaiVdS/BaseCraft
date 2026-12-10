// Menu contextuel du volet de navigation, éléments d'échange de A6 (règle C6) : Exporter › Fichier texte des tables et des
// requêtes. Mêmes id que les éléments du socle, qu'ils remplacent. Un seul appel par type d'objet ; les tâches suivantes y ajoutent.
import { Archive, ClipboardPaste, Cloud, Copy, Database, DatabaseZap, FileCode, FileSpreadsheet, FileText, FileType, FileType2, FolderInput, FolderOutput, Globe, ListChecks, Mails, Scissors, Server } from 'lucide-react';
import type { CopyKind } from '../../shared/copy-objects';
import { designNotLink, registerNavMenuItems, type NavMenuContext, type NavMenuItem } from '../shell/nav-menu';
import type { ExportFormat } from '../../shared/exchange';
import type { RecordSourceRef } from '../../shared/record-source';
import { api } from '../bridge';
import { exportObjectAs, exportObjectToAccess, exportToServer, type ObjectKind } from './export';
import { canPasteObjects, setClip } from './object-clipboard';
import { exportObjects } from './CopyObjectsDialog';
import { pasteClip } from './paste';
import { macroSession } from '../macro/temp-vars';

/** Right click › Export › BaseCraft Database: this object (and what it needs) goes into another BaseCraft file. Not in a runtime window (its design is closed). */
const exportBaseCraftItem: NavMenuItem = {
  id: 'baseCraft', group: 'transfer', order: 130, labelKey: 'nav.menu.exportBaseCraft', icon: DatabaseZap, visible: (c) => !c.runtime && !c.link,
  run: async (c) => { await exportObjects(c, c.kind as CopyKind, c.name); },
};
/** Access's Export submenu, in its order. A table or a query exports itself; a form or a report exports its record source (its Where
 *  Condition and filter are not in the saved definition). Greyed with a tooltip: what BaseCraft leaves out (Microsoft's online services,
 *  the ODBC database and one-object Access exports for now) and what Access offers for tables and queries only. */
const exportFrom = (c: NavMenuContext, format: ExportFormat): Promise<void> => exportObjectAs(c.modal, c.kind as ObjectKind, c.name, format);
const real = (id: string, order: number, labelKey: string, icon: NavMenuItem['icon'], format: ExportFormat): NavMenuItem => ({
  id, group: 'transfer', order, labelKey: `nav.menu.${labelKey}`, icon, run: (c) => exportFrom(c, format) });
const grey = (id: string, order: number, labelKey: string, icon: NavMenuItem['icon'], titleKey: string): NavMenuItem => ({
  id, group: 'transfer', order, labelKey: `nav.menu.${labelKey}`, icon, titleKey: `nav.menu.${titleKey}` });
/** The data-file formats: a form or a report is greyed for the ones Access offers for tables and queries only. */
const forData = (kind: 'data' | 'object', item: NavMenuItem): NavMenuItem =>
  kind === 'data' ? item : { ...item, titleKey: 'nav.menu.exportTableOnly', run: undefined };
const exportChildren = (kind: 'data' | 'object'): NavMenuItem[] => [
  grey('dataverse', 10, 'exportDataverse', Cloud, 'exportOnline'),
  real('excel', 20, 'exportExcel', FileSpreadsheet, 'excel'),
  grey('sharepoint', 30, 'exportSharePoint', ListChecks, 'exportOnline'),
  real('rtf', 40, 'exportRtf', FileType2, 'rtf'),
  ...(kind === 'data' ? [real('pdf', 50, 'exportPdf', FileType, 'pdf')] : []),
  { id: 'access', group: 'transfer', order: 60, labelKey: 'nav.menu.exportAccess', icon: Database, run: (c) => exportObjectToAccess(c.modal, c.kind as 'table' | 'query' | 'form' | 'report', c.name) },
  real('text', 70, 'exportText', FileText, 'text'),
  real('xml', 80, 'exportXml', FileCode, 'xml'),
  forData(kind, { id: 'odbc', group: 'transfer', order: 90, labelKey: 'nav.menu.exportOdbc', icon: Server, run: (c) => exportToServer(c.modal, c.kind === 'query' ? 'query' : 'table', c.name) }),
  real('html', 100, 'exportHtml', Globe, 'html'),
  forData(kind, real('dbf', 110, 'exportDbf', Archive, 'dbf')),
  forData(kind, real('merge', 120, 'exportMerge', Mails, 'merge')),
  exportBaseCraftItem,
];
/** A form's Export: its PDF is the same table as a table's (a form has no laid-out PDF of its own). */
const exportObjectItem: NavMenuItem = { id: 'export', group: 'transfer', order: 20, labelKey: 'nav.menu.export', icon: FolderOutput, visible: (c) => !c.runtime,
  submenu: [real('pdf', 50, 'exportPdf', FileType, 'pdf'), ...exportChildren('object')] };
/** The kinds with no data to export (macros, modules): only the BaseCraft Database item. */
const exportBareItem: NavMenuItem = { id: 'export', group: 'transfer', order: 20, labelKey: 'nav.menu.export', icon: FolderOutput, visible: (c) => !c.runtime, submenu: [exportBaseCraftItem] };
/** A report's Export keeps its own laid-out PDF (report-menu.ts, same id): this adds the others. */
const exportReportItem: NavMenuItem = { id: 'export', group: 'transfer', order: 20, labelKey: 'nav.menu.export', icon: FolderOutput, submenu: exportChildren('object') };

const exportItem: NavMenuItem = { id: 'export', group: 'transfer', order: 20, labelKey: 'nav.menu.export', icon: FolderOutput, enabled: (c) => !/^bc_/i.test(c.name), submenu: exportChildren('data') };   // a bc_ table is read through a SELECT only

let importExcel: (table: string) => void = () => {};
/** The shell opens the Excel import wizard with "Append to this table" preselected. */
export function setNavImportExcel(fn: (table: string) => void): void { importExcel = fn; }

// Replaces the foundation's placeholder; as a replacing parent it repeats the foundation's group, order, label, visible and enabled.
const importItem: NavMenuItem = {
  id: 'import', group: 'transfer', order: 10, labelKey: 'nav.menu.import', icon: FolderInput, visible: designNotLink, enabled: (c) => !c.readOnly && !macroSession.navLocked, submenu: [
    { id: 'excel', group: 'transfer', order: 20, labelKey: 'nav.menu.importExcel', icon: FileSpreadsheet, run: (c) => importExcel(c.name) },
  ],
};

// Cut, Copy and Paste: the foundation's ids, replaced. Cut and Paste need a writable base; Paste needs a clip and pastes it whatever object was
// right-clicked (a runtime menu has no Cut or Paste, as the foundation's). A linked table has none of them (C1 R8: its structure is its file's).
const clipboardItems: NavMenuItem[] = [
  { id: 'cut', group: 'clipboard', order: 10, labelKey: 'nav.menu.cut', icon: Scissors, visible: designNotLink, enabled: (c) => !c.readOnly,
    run: (c) => setClip({ kind: c.kind, name: c.name, cut: true }) },
  { id: 'copy', group: 'clipboard', order: 20, labelKey: 'nav.menu.copy', icon: Copy, visible: (c) => !c.link, enabled: (c) => !c.system && !c.runtime, run: (c) => setClip({ kind: c.kind, name: c.name, cut: false }) },   // a runtime base copies no object; a bc_ table is not copied
  { id: 'paste', group: 'clipboard', order: 30, labelKey: 'nav.menu.paste', icon: ClipboardPaste, visible: designNotLink, enabled: (c) => !c.readOnly && canPasteObjects(),
    run: (c) => pasteClip(c) },
];

registerNavMenuItems('table', [importItem, exportItem, ...clipboardItems]);
registerNavMenuItems('query', [exportItem, ...clipboardItems]);
registerNavMenuItems('form', [exportObjectItem, ...clipboardItems]);
registerNavMenuItems('report', [exportReportItem, ...clipboardItems]);
registerNavMenuItems('macro', [exportBareItem, ...clipboardItems]);
registerNavMenuItems('module', [exportBareItem, ...clipboardItems]);
