// What run code reaches of the designers (B5): only through `design` (design/entry.ts), null for a runtime base.
import type { ObjectSummary, TableSummary } from '../../shared/api';
import type { NavGroup, NavObject } from '../../shared/nav-view';
import type { RecordSourceRef } from '../../shared/record-source';
import type { AdvancedFilterDialog } from '../datasheet/AdvancedFilterDialog';
import type { EditListDialog } from '../datasheet/EditListDialog';
import type { publishWebDialog } from '../database-tools/PublishWebDialog';
import type { ImportTextWizard } from '../import-text/ImportTextWizard';
import type { ImmediateWindow } from '../python/ImmediateWindow';
import type { CurrentDatabaseOptions } from '../shell/CurrentDatabaseOptions';
import type { ModalApi } from '../shell/Modal';
import type { AppDispatch } from '../shell/nav-menu';
import type { CommandId } from '../shell/ribbon-model';
import type { AppAction, AppState } from '../state/app-state';
import type { FIELD_TYPES } from '../table-design/FieldPropertiesPanel';
import type { addMoreField, clickToAdd, renameFieldPrompt, editValidation, moreFieldsFor, setDataType, setFormat, tableFieldsCommands } from '../table-fields/table-fields-commands';

export interface DesignHooks {
  /** The shell's design commands, moved verbatim from App's registerCommands(SHELL_SCOPE): createTableDesign, createTable,
   *  importText, importExcel, importXml, linkBaseCraft (C1), linkAccess (C2), linkPostgreSql (C4), linkSqlServer (C5), importPostgreSql and importSqlServer (C7), importAccess (E1), importBaseCraft (objects of another BaseCraft database), splitDatabase (C3), moveToServer (C7), relationships, createFormDesign, createBlankForm, createForm, createQueryDesign, createSqlQuery,
   *  viewSql, createReport, createReportDesign, createBlankReport, createMacro. */
  shellCommands(env: DesignShellEnv): Partial<Record<CommandId, () => void | Promise<void>>>;
  requestFieldList(kind: 'form' | 'report', name: string): void;
  /** Options > Object Designers, form and report templates: the new tab `name` starts from the template (before it opens). */
  seedTemplate(kind: 'form' | 'report', name: string): Promise<void>;
  /** File › Open on an Access file: the Access import on the file the new base was made from (E5). True when something was imported. */
  importAccessFrom(modal: ModalApi, path: string): Promise<boolean>;
  /** File > Open on a SQLite file: its tables are copied into local tables (linked, then converted). */
  importSqliteFrom(modal: ModalApi, path: string): Promise<boolean>;
  ImportWizard: typeof ImportTextWizard;
  CurrentDatabaseOptions: typeof CurrentDatabaseOptions;
  tableFieldsCommands: typeof tableFieldsCommands;
  /** The Table Fields tab's menus (More Fields, Data Type, Format, Validation), shown by the datasheet. */
  FIELD_TYPES: typeof FIELD_TYPES;
  moreFieldsFor: typeof moreFieldsFor;
  addMoreField: typeof addMoreField;
  clickToAdd: typeof clickToAdd;
  renameFieldPrompt: typeof renameFieldPrompt;
  setDataType: typeof setDataType;
  setFormat: typeof setFormat;
  editValidation: typeof editValidation;
  EditListDialog: typeof EditListDialog;
  /** Advanced Filter/Sort: the query designer's grid over a datasheet's or form's source. */
  AdvancedFilterDialog: typeof AdvancedFilterDialog;
  /** D1 R12: the Immediate window (bottom pane); the shell keeps it mounted once opened. */
  ImmediateWindow: typeof ImmediateWindow;
  /** The Tables and Related Views category: reads every definition once, answers the grouping of a list of objects. */
  /** G2: Save As > Publish for web. */
  publishWebDialog: typeof publishWebDialog;
  loadRelated(): Promise<(objs: NavObject[]) => NavGroup[]>;
}

/** The App closures those handlers read — no more. */
export interface DesignShellEnv {
  modal: ModalApi;
  dispatch: AppDispatch;
  rawDispatch(a: AppAction): void;
  t(key: string, opts?: Record<string, unknown>): string;
  live: { readonly current: { state: AppState; tables: TableSummary[]; objects: ObjectSummary[]; navSelection?: { kind: string; name: string } | null } };
  sourceToCreate(titleKey: string): Promise<{ ref: RecordSourceRef; name: string } | null>;
  newForm(fieldList: boolean): Promise<void>;
  newQueryName(): string;
  newReportName(): string;
  newMacroName(): string;
  newModuleName(): string;
  setImporting(v: { source?: 'excel' | 'xml' }): void;
  /** Every document closed, each asked about its changes (as before Compact); false: one stayed. */
  closeDocuments(): Promise<boolean>;
  /** pythonEditor, Ctrl+G: shows or hides the Immediate window and focuses its input. */
  toggleImmediate(): void;
}
