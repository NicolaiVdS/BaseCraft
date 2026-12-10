// The designers' single way in (B5): run code imports `design` from here, never a designer. The designers are whatever this file
// reaches and run code does not (src/shared/designer-modules.test.ts reads it from the imports: no list to keep).
import { Code } from 'lucide-react';
import { EditListDialog } from '../datasheet/EditListDialog';
import { FormDesignView, requestFieldList as requestFormFieldList } from '../form/FormDesignView';
import { ImportTextWizard } from '../import-text/ImportTextWizard';
import { api } from '../bridge';
import { relatedGroups } from '../database-tools/dependencies';
import { publishWebDialog } from '../database-tools/PublishWebDialog';
import { loadDepWorld } from '../database-tools/load-world';
import { importAccessTables } from '../links/AccessImportDialog';
import { importSqliteTables } from '../links/LinkDialog';
import { linkedTableManagerItem } from '../links/LinkedTableManager';
import { MacroDesignView } from '../macro/MacroDesignView';
import { ImmediateWindow } from '../python/ImmediateWindow';
import { ModuleEditorView } from '../python/ModuleEditorView';
import '../python/module-menu';
import { openSqlView, QueryDesignView } from '../query/QueryDesignView';
import { RelationsView } from '../relations/RelationsView';
import { ReportDesignView, requestFieldList as requestReportFieldList } from '../report/design/ReportDesignView';
import { CurrentDatabaseOptions } from '../shell/CurrentDatabaseOptions';
import { registerDocumentView } from '../shell/document-views';
import { registerNavMenuItems } from '../shell/nav-menu';
import { FIELD_TYPES } from '../table-design/FieldPropertiesPanel';
import { TableDesignView } from '../table-design/TableDesignView';
import { AdvancedFilterDialog, FilterDesignView } from '../datasheet/AdvancedFilterDialog';
import { addMoreField, clickToAdd, renameFieldPrompt, editValidation, moreFieldsFor, setDataType, setFormat, tableFieldsCommands } from '../table-fields/table-fields-commands';
import type { DesignHooks } from './hooks';
import { shellDesignCommands } from './shell-design-commands';
import { seedTemplate } from './templates';

registerDocumentView('table', 'design', TableDesignView);
registerDocumentView('relations', 'run', RelationsView);
registerDocumentView('form', 'design', FormDesignView);
registerDocumentView('form', 'layout', FormDesignView);   // L2: the same component, Design <-> Layout never remounts (state, undo kept)
registerDocumentView('query', 'design', QueryDesignView);
registerDocumentView('report', 'design', ReportDesignView);
registerDocumentView('report', 'layout', ReportDesignView);   // L3: likewise for a report
registerDocumentView('macro', 'design', MacroDesignView);
registerDocumentView('module', 'design', ModuleEditorView);
registerDocumentView('filter', 'run', FilterDesignView);   // Advanced Filter/Sort, a tab of its own

registerNavMenuItems('query', [
  // A3 Task 9: the SQL view (part of the Design view)
  { id: 'sqlView', group: 'open', order: 30, labelKey: 'nav.menu.sqlView', icon: Code, visible: (c) => !c.runtime, run: (c) => openSqlView(c.dispatch, c.name) },
]);

// C1: a linked table's menu opens the Linked Table Manager, that link ticked
registerNavMenuItems('table', [linkedTableManagerItem]);

export const design: DesignHooks | null = {
  shellCommands: shellDesignCommands,
  requestFieldList: (kind, name) => (kind === 'form' ? requestFormFieldList : requestReportFieldList)(name),
  seedTemplate,
  importAccessFrom: importAccessTables,
  importSqliteFrom: importSqliteTables,
  ImportWizard: ImportTextWizard,
  CurrentDatabaseOptions,
  tableFieldsCommands, FIELD_TYPES, moreFieldsFor, addMoreField, clickToAdd, renameFieldPrompt, setDataType, setFormat, editValidation,
  EditListDialog, AdvancedFilterDialog, ImmediateWindow, publishWebDialog,
  loadRelated: async () => { const world = await loadDepWorld(api); return (objs) => relatedGroups(world, objs); },
};
