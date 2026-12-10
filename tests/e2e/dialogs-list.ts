// Every dialog of the application and the way the layout spec (dialogs-fit.spec.ts) opens it. A dialog source file (one that has
// `modal-buttons`, or opens `modal.custom(`) that is not named in a step's `files` makes src/renderer/dialogs-list.test.ts fail:
// a new dialog is added here with the steps that open it, or in OTHER_FILES with the reason it needs none.
// A step opens its dialog (and may walk its pages: `look()` checks the dialog as it is, `shoot` is called by the spec);
// the spec closes it with Escape afterwards unless `close` says how.
import type { ElectronApplication, Page } from '@playwright/test';

export interface Ctx { page: Page; app: ElectronApplication; look(label?: string): Promise<void>; env: Record<string, string> }
export interface Step { id: string; files: string[]; run(c: Ctx): Promise<void>; close?(c: Ctx): Promise<void> }
export type SeedName = 'sales' | 'reports' | 'empty' | 'datamacros' | 'sweep';
export interface Group { name: string; seed: SeedName; steps: Step[] }

const tab = (p: Page, name: string) => p.getByTestId(`ribbon-tab-${name}`).click();
const cmd = (p: Page, id: string) => p.getByTestId(`cmd-${id}`).click();
const modal = (p: Page) => p.getByTestId('modal');
const tid = (p: Page, id: string) => p.getByTestId(id);
/** A ribbon command of a tab. */
const ribbon = async (p: Page, t: string, id: string) => { await tab(p, t); await cmd(p, id); };
/** An entry of External Data > New Data Source (clickDataSource of helpers, which the unit test of this list cannot load). */
const source = async (p: Page, side: 'file' | 'database' | 'other', id: string) => { await tab(p, 'externalData'); await cmd(p, 'newDataSource'); await tid(p, `nds-${side}`).click(); await cmd(p, id); };
/** Walks a wizard: looks at each page, then presses Next while there is one. */
async function walk(c: Ctx, next: string, enough = 8) {
  for (let i = 0; i < enough; i++) {
    await c.look(`page ${i + 1}`);
    const n = tid(c.page, next);
    if (!(await n.count()) || !(await n.isEnabled())) return;
    await n.click();
    await c.page.waitForTimeout(250);
  }
}

/** Closes the open document tabs (a design left open by an earlier step). */
const closeDesign = async (p: Page) => { await p.keyboard.press('Control+F4'); await p.waitForTimeout(300); if (await modal(p).count()) await p.keyboard.press('Escape'); };
/** Clicks the header of a datasheet column (colLeft of helpers: 1417/15 px a column by default). */
const pickColumn = async (p: Page, col: number) => {
  const b = (await p.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
  await p.mouse.click(b.x + col * (1417 / 15) + 30, b.y + 34 + 15);
};

export const GROUPS: Group[] = [
  {
    name: 'database tools and external data', seed: 'sales',
    steps: [
      { id: 'performance', files: ['database-tools/PerformanceDialog.tsx'], run: async ({ page }) => { await ribbon(page, 'databaseTools', 'analyzePerformance'); } },
      { id: 'dependencies', files: ['database-tools/DependenciesDialog.tsx'], run: async ({ page }) => { await tid(page, 'nav-item-Clients').click(); await ribbon(page, 'databaseTools', 'objectDependencies'); } },
      { id: 'documenter', files: ['database-tools/DocumenterDialog.tsx'], run: async ({ page }) => { await ribbon(page, 'databaseTools', 'databaseDocumenter'); } },
      { id: 'split', files: ['links/SplitDialog.tsx'], run: async ({ page }) => { await ribbon(page, 'databaseTools', 'splitDatabase'); } },
      { id: 'migrate', files: ['links/MigrateWizard.tsx'], run: async (c) => { await ribbon(c.page, 'databaseTools', 'moveToServer'); await walk(c, 'migrate-next'); }, close: async ({ page }) => { await page.keyboard.press('Escape'); } },
      { id: 'linked-table-manager', files: ['links/LinkedTableManager.tsx'], run: async ({ page }) => { await ribbon(page, 'externalData', 'linkedTableManager'); } },
      { id: 'saved-imports', files: ['exchange/SavedImportsDialog.tsx', 'exchange/SavedList.tsx'], run: async ({ page }) => { await ribbon(page, 'externalData', 'savedImports'); } },
      { id: 'saved-exports', files: ['exchange/SavedExportsDialog.tsx'], run: async ({ page }) => { await ribbon(page, 'externalData', 'savedExports'); } },
      { id: 'export-text', files: ['exchange/ExportTextDialog.tsx', 'exchange/export.ts', 'exchange/ExportDoneDialog.tsx'], run: async (c) => {
        await tid(c.page, 'nav-item-Commandes').click(); await ribbon(c.page, 'externalData', 'exportText'); await c.look('options');
        await tid(c.page, 'export-text-ok').click(); await c.look('done'); } },
      { id: 'export-select-object', files: [], run: async ({ page }) => { await tid(page, 'nav-item-Commandes').click({ button: 'right' }); await page.keyboard.press('Escape'); await ribbon(page, 'externalData', 'exportText'); } },
      { id: 'import-access', files: ['links/AccessImportDialog.tsx'], run: async ({ page }) => { await source(page, 'database', 'importAccess'); } },
      { id: 'link-sqlite', files: ['links/LinkDialog.tsx'], run: async ({ page }) => { await source(page, 'database', 'linkBaseCraft'); } },
      { id: 'import-odbc', files: ['links/OdbcImportDialog.tsx'], run: async ({ page }) => { await source(page, 'other', 'importOdbc'); } },
      { id: 'server-link', files: ['links/ServerLinkDialog.tsx'], run: async ({ page }) => { await source(page, 'database', 'linkPostgreSql'); } },
      { id: 'import-text', files: ['import-text/ImportTextWizard.tsx', 'import-text/AdvancedDialog.tsx'], run: async (c) => {
        await source(c.page, 'file', 'importText'); await tid(c.page, 'import-browse').click();
        for (let i = 0; i < 2; i++) { await c.look(`page ${i + 1}`); await tid(c.page, 'import-btn-next').click(); await c.page.waitForTimeout(250); }
        await c.look('delimited'); await tid(c.page, 'import-btn-advanced').click(); await c.look('advanced'); await tid(c.page, 'import-adv-cancel').click().catch(() => c.page.keyboard.press('Escape'));
        await walk(c, 'import-btn-next'); } },
      { id: 'publish-web', files: ['database-tools/PublishWebDialog.tsx', 'database-tools/WebReadyPanel.tsx'], run: async (c) => {
        const { page } = c;
        await tab(page, 'file'); await tid(page, 'bs-save-as').click(); await tid(page, 'saveas-web').click(); await tid(page, 'saveas-run').click();
        await tid(page, 'publish-web-dialog').waitFor();
        await c.look('rights');
        await tid(page, 'pw-on-table-Clients').check();
        await tid(page, 'pw-add-Clients').check();
        await tid(page, 'pw-split-Clients').click();
        await c.look('rights, different columns');
      }, close: async ({ page }) => { await page.keyboard.press('Escape'); await tid(page, 'bs-back').click().catch(() => {}); } },
    ],
  },
  {
    name: 'wizards, table design, queries, macros', seed: 'sales',
    steps: [
      { id: 'form-wizard', files: ['wizards/FormWizard.tsx', 'wizards/WizardShell.tsx'], run: async (c) => { await ribbon(c.page, 'create', 'formWizard'); await walk(c, 'wiz-next'); } },
      { id: 'report-wizard', files: ['wizards/ReportWizard.tsx'], run: async (c) => { await ribbon(c.page, 'create', 'reportWizard'); await walk(c, 'wiz-next'); } },
      { id: 'query-wizard', files: ['wizards/QueryWizard.tsx'], run: async (c) => { await ribbon(c.page, 'create', 'queryWizard'); await walk(c, 'wiz-next'); } },
      { id: 'more-forms', files: ['wizards/ChoiceMenu.tsx'], run: async ({ page }) => { await ribbon(page, 'create', 'moreForms'); } },
      { id: 'label-wizard', files: ['wizards/LabelWizard.tsx'], run: async (c) => { await ribbon(c.page, 'create', 'labels'); await walk(c, 'wiz-next'); } },
      { id: 'source-picker', files: ['shell/SourcePicker.tsx'], run: async ({ page }) => { await ribbon(page, 'create', 'createForm'); } },
      { id: 'run-macro', files: ['macro/RunMacroDialog.tsx'], run: async ({ page }) => { await ribbon(page, 'databaseTools', 'runMacro'); } },
      { id: 'object-properties', files: ['shell/ObjectProperties.tsx'], run: async ({ page }) => { await tid(page, 'nav-item-Clients').click({ button: 'right' }); await tid(page, 'nav-menu-properties').click(); } },
      { id: 'table-indexes', files: ['table-design/IndexesDialog.tsx', 'table-design/TableDesignView.tsx'], run: async ({ page }) => {
        await tid(page, 'nav-item-Clients').click({ button: 'right' }); await tid(page, 'nav-menu-design').click();
        await tid(page, 'design-row-1-name').click(); await tab(page, 'design'); await cmd(page, 'indexes'); } },
      { id: 'table-lookup', files: ['table-fields/LookupDialog.tsx', 'table-fields/table-fields-commands.ts'], run: async ({ page }) => { await closeDesign(page); await tid(page, 'nav-item-Clients').dblclick(); await tab(page, 'tableFields'); await pickColumn(page, 2); await cmd(page, 'modifyLookups'); } },
      { id: 'table-name-caption', files: ['table-fields/NameCaptionDialog.tsx'], run: async ({ page }) => { await cmd(page, 'nameCaption'); } },
      { id: 'query-parameters', files: ['query/ParametersDialog.tsx', 'query/QueryDesignView.tsx'], run: async ({ page }) => {
        await tid(page, 'nav-item-query-QDepuis').click({ button: 'right' }); await tid(page, 'nav-menu-design').click(); await cmd(page, 'parameters'); } },
    ],
  },
  {
    name: 'relations, navigation, reports', seed: 'reports',
    steps: [
      { id: 'navigation-options', files: ['shell/NavigationOptions.tsx'], run: async ({ page }) => {
        const box = (await page.locator('.nav-list').boundingBox())!;
        await page.locator('.nav-list').click({ button: 'right', position: { x: box.width / 2, y: box.height - 4 } });
        await tid(page, 'nav-pane-menu-options').click(); } },
      { id: 'report-page-setup', files: ['report/PageSetupDialog.tsx', 'report/design/ReportDesignView.tsx', 'report/ReportPreviewView.tsx'], run: async ({ page }) => {
        await tid(page, 'nav-item-report-Factures par client').click({ button: 'right' }); await tid(page, 'nav-menu-design').click();
        await tab(page, 'pageSetup'); await cmd(page, 'pageSetupDialog'); } },
      { id: 'report-page-numbers', files: ['report/design/PageNumbersDialog.tsx'], run: async ({ page }) => { await tab(page, 'reportDesign'); await cmd(page, 'pageNumbers'); } },
    ],
  },
  {
    name: 'datasheet, relations, forms', seed: 'sales',
    steps: [
      { id: 'relation', files: ['relations/RelationDialog.tsx'], run: async ({ page }) => {
        await ribbon(page, 'databaseTools', 'relationships'); await cmd(page, 'allRelationships'); await tid(page, 'rel-line-ClientsCommandes').dblclick(); } },
      { id: 'relationship-report', files: ['database-tools/DocumentDialog.tsx'], run: async ({ page }) => { await cmd(page, 'relationshipReport'); } },
      { id: 'datasheet-advanced-filter', files: ['datasheet/AdvancedFilterDialog.tsx', 'datasheet/DatasheetView.tsx'], run: async ({ page }) => {
        await closeDesign(page); await tid(page, 'nav-item-Clients').dblclick(); await tab(page, 'home'); await cmd(page, 'filterAdvanced'); await tid(page, 'filter-menu-saveAsQuery').click(); } },
      { id: 'form-tab-order', files: ['form/TabOrderDialog.tsx', 'form/FormDesignView.tsx'], run: async ({ page }) => {
        await ribbon(page, 'create', 'createBlankForm'); await tab(page, 'formDesign'); await cmd(page, 'tabOrder'); } },
    ],
  },
  {
    name: 'queries, messages, themes and exports', seed: 'sweep',
    steps: [
      // Add Tables and the query property sheet are panes of the design, not dialogs (dialog-check looks at dialogs): the pictures are taken by hand
      { id: 'query-make-table-name', files: [], run: async ({ page }) => { await ribbon(page, 'create', 'createQueryDesign'); await tab(page, 'queryDesign'); await cmd(page, 'makeTableQuery'); } },
      { id: 'query-append-name', files: [], run: async ({ page }) => { await page.keyboard.press('Escape'); await cmd(page, 'appendQuery'); } },
      { id: 'query-save-first', files: [], run: async ({ page }) => { await page.keyboard.press('Escape'); await page.keyboard.press('Control+F4'); },
        close: async ({ page }) => { await page.getByTestId('modal-btn-no').click().catch(() => {}); } },
      { id: 'action-confirm', files: [], run: async (c) => {
        for (const q of ['QDouble', 'QSuppr', 'QCopie', 'QAjout']) {   // the question of each kind of action query: Escape answers No
          await tid(c.page, `nav-item-query-${q}`).dblclick(); await c.look(q);
          await c.page.keyboard.press('Escape'); await c.page.waitForTimeout(250);
        } } },
      { id: 'datasheet-delete-records', files: [], run: async ({ page }) => {
        await tid(page, 'nav-item-Clients').dblclick();
        const b = (await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
        await page.mouse.click(b.x + 20, b.y + 34 + 15); await page.keyboard.press('Delete'); } },
      { id: 'find-replace', files: [], run: async ({ page }) => {
        await page.keyboard.press('Escape'); await tab(page, 'home'); await cmd(page, 'find'); await tid(page, 'find-tab-replace').click(); } },
      { id: 'expression-builder', files: [], run: async ({ page }) => {
        await closeDesign(page); await ribbon(page, 'create', 'createTableDesign');
        await tid(page, 'design-row-0-name').fill('Total'); await tid(page, 'design-row-0-type').selectOption('calculated'); } },
      { id: 'paste-object', files: [], run: async ({ page }) => {
        await closeDesign(page);
        await tid(page, 'nav-item-Clients').click({ button: 'right' }); await tid(page, 'nav-menu-copy').click();
        await tid(page, 'nav-item-Clients').click({ button: 'right' }); await tid(page, 'nav-menu-paste').click(); } },
      { id: 'compact', files: [], run: async ({ page }) => { await closeDesign(page); await ribbon(page, 'databaseTools', 'compactRepair'); } },
      { id: 'form-save-as', files: [], run: async ({ page }) => { await closeDesign(page); await ribbon(page, 'create', 'createBlankForm'); await page.keyboard.press('Control+s'); } },
      { id: 'report-save-as', files: [], run: async ({ page }) => { await closeDesign(page); await ribbon(page, 'create', 'createBlankReport'); await page.keyboard.press('Control+s'); } },
      { id: 'theme-customize-colors', files: ['designer/CustomizeColorsDialog.tsx'], run: async ({ page }) => {
        await closeDesign(page); await ribbon(page, 'create', 'createBlankForm'); await tab(page, 'formDesign'); await cmd(page, 'themeColors'); await tid(page, 'colors-customize').click(); } },
      { id: 'theme-customize-fonts', files: ['designer/CustomizeFontsDialog.tsx'], run: async ({ page }) => { await tab(page, 'formDesign'); await cmd(page, 'themeFonts'); await tid(page, 'fonts-customize').click(); } },
      { id: 'theme-save', files: [], run: async ({ page }) => { await tab(page, 'formDesign'); await cmd(page, 'themes'); await tid(page, 'theme-save').click(); } },
      { id: 'macro-message-box', files: ['macro/MessageBoxDialog.tsx'], run: async ({ page }) => {
        await closeDesign(page); await tid(page, 'nav-item-macro-MMessage').click({ button: 'right' }); await tid(page, 'nav-menu-open').click(); } },
      { id: 'macro-failed', files: ['macro/MacroFailedDialog.tsx'], run: async ({ page }) => { await tid(page, 'nav-item-macro-MEchec').click({ button: 'right' }); await tid(page, 'nav-menu-open').click(); } },
      { id: 'macro-convert', files: ['macro/ConvertMacrosDialog.tsx'], run: async ({ page }) => {
        await tid(page, 'nav-item-macro-MConv').click({ button: 'right' }); await tid(page, 'nav-menu-design').click(); await tab(page, 'macroDesign'); await cmd(page, 'convertMacros'); } },
      { id: 'relation-add-tables', files: ['relations/RelationDialog.tsx'], run: async ({ page }) => { await closeDesign(page); await ribbon(page, 'databaseTools', 'relationships'); await cmd(page, 'addTables'); } },
      { id: 'export-excel', files: [], run: async (c) => {
        await tid(c.page, 'nav-item-Commandes').click(); await ribbon(c.page, 'externalData', 'exportExcel'); await c.look('done'); } },
      { id: 'export-xml', files: [], run: async (c) => { await ribbon(c.page, 'externalData', 'exportXml'); await c.look('done'); } },
      { id: 'export-pdf', files: [], run: async (c) => { await ribbon(c.page, 'externalData', 'exportPdf'); await c.look('done'); } },
      { id: 'import-excel', files: [], run: async (c) => {
        await source(c.page, 'file', 'importExcel'); await tid(c.page, 'import-browse').click(); await walk(c, 'import-btn-next'); } },
      { id: 'import-xml', files: [], run: async (c) => {
        await source(c.page, 'file', 'importXml'); await tid(c.page, 'import-browse').click(); await walk(c, 'import-btn-next'); } },
    ],
  },
];

/** Source files that open a dialog and the step that covers them (checked by the unit test). Those not in a step's `files`: why. */
export const OTHER_FILES: Record<string, string> = {
  'python/ModuleEditorView.tsx': 'opens ModuleFindDialog',
  'python/ModuleFindDialog.tsx': 'NOT REACHED: Find and Replace in every module (python specs open it; run with BASECRAFT_DIALOG_CHECK)',
  'exchange/ExportServerDialog.tsx': 'NOT REACHED: needs a server link (the live ODBC export tests open it; run with BASECRAFT_DIALOG_CHECK)',
  'App.tsx': 'opens ExportReportDialog and SourcePicker (source-picker step)',
  'database-tools/RepairReportDialog.tsx': 'NOT REACHED: needs a damaged file (repair.spec.ts opens it, and the whole e2e run with BASECRAFT_DIALOG_CHECK looks at it)',
  'datasheet/AttachmentsDialog.tsx': 'NOT REACHED: needs an attachment field (attachments*.spec.ts open it; run with BASECRAFT_DIALOG_CHECK)',
  'datasheet/EditListDialog.tsx': 'NOT REACHED: edit-list items of a lookup (filters / form-lists specs open it; run with BASECRAFT_DIALOG_CHECK)',
  'datasheet/PasteErrors.tsx': 'NOT REACHED: a paste with refused cells (datasheet-clipboard spec)',
  'datasheet/SheetColors.tsx': 'NOT REACHED: colour dialog of the datasheet (datasheet-look spec)',
  'datasheet/SizeBox.tsx': 'NOT REACHED: Row height / Column width (datasheet specs)',
  'datasheet/SpellingDialog.tsx': 'NOT REACHED: needs BASECRAFT_E2E_MISSPELLED and a misspelled cell (autocorrect spec)',
  'datasheet/use-clipboard.tsx': 'opens PasteErrors',
  'datasheet/ZoomBox.tsx': 'NOT REACHED: cell context menu Zoom (qd-menus spec)',
  'designer/ChooseBuilder.tsx': 'NOT REACHED: the property sheet builder button (night/14-props owns the sheet)',
  'designer/PropertySheet.tsx': 'night/14-props owns it',
  'exchange/CopyObjectsDialog.tsx': 'NOT REACHED: paste of objects from another window (copy-objects spec)',
  'exchange/PasteDialog.tsx': 'NOT REACHED: paste of objects (copy-objects spec)',
  'exchange/paste-many.tsx': 'NOT REACHED: paste of several objects (nav-multi spec)',
  'exchange/saved-import.ts': 'opens the saved-imports dialog (saved-imports step)',
  'expr/ExpressionBuilder.tsx': 'NOT REACHED: Build button of a property (calculated-field spec)',
  'expr/ExpressionField.tsx': 'opens ExpressionBuilder',
  'form/controls/ChartCtl.tsx': 'opens the chart settings (chart-settings spec)',
  'form/FormRunView.tsx': 'opens write-conflict and sheet dialogs',
  'macro/SingleStepDialog.tsx': 'NOT REACHED: Single Step (macro-run spec)',
  'python/FunctionBuilder.tsx': 'NOT REACHED: Python builder (python-builder spec)',
  'python/PythonErrorDialog.tsx': 'NOT REACHED: a Python error (python-errors spec)',
  'query/JoinDialog.tsx': 'NOT REACHED: double click on a join line (join-entry spec)',
  'query/QueryProperties.tsx': 'NOT REACHED: Top Values and pass-through boxes inside the query property sheet, a pane (query-options spec)',
  'shell/autocorrect.ts': 'opens PropertyUpdateDialog',
  'shell/ExportReportDialog.tsx': 'NOT REACHED: after a report export (report-pdf spec)',
  'shell/LoginDialog.tsx': 'NOT REACHED: a base with logins (trust / runtime specs)',
  'shell/PropertyUpdateDialog.tsx': 'NOT REACHED: a rename that propagates (property-update spec)',
  'shell/WriteConflictDialog.tsx': 'NOT REACHED: two windows on one record (shared-data spec)',
  'data-macros/data-macros.tsx': 'night/17-datamacros owns it',
  'designer/ConditionsDialog.tsx': 'reviewed by the owner, keeps its look (format-conditions-report spec checks it in 11 languages)',
  'datasheet/FindDialog.tsx': 'reviewed by the owner, keeps its look (format-find specs)',
  'datasheet/use-find-replace.tsx': 'opens the Find box above',
  'shell/Modal.tsx': 'the confirm, prompt and custom boxes themselves: every step shows them',
};
