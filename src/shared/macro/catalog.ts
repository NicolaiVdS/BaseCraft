// The closed catalogue of macro actions of stages B1 and B2 (spec 4.8). Pure module. Names, argument names and enum values are the
// invariant ones that a definition stores; the labels come from `macro.action.<Name>`, `macro.arg.<Arg>`,
// `macro.argValue.<Arg>.<value>` (an empty value uses the suffix `empty`) and `macro.category.<cat>`.
// B2 appended the 13 form actions (R4), the `dataEntry` category and the `reference` argument type.

export type ActionName = 'Beep' | 'ClearMacroError' | 'CloseDatabase' | 'CloseWindow' | 'MessageBox' | 'OnError' | 'OpenForm' | 'OpenQuery'
  | 'OpenReport' | 'OpenTable' | 'Quit' |
  // macros-01 (batch 16): the other actions of Access 365's catalogue that mean something here
  'CopyObject' | 'DeleteObject' | 'DisplayHourglassPointer' | 'Echo' | 'FindNextRecord' | 'ImportExportSpreadsheet' | 'ImportExportText' | 'RunSavedImportExport' | 'MaximizeWindow' | 'MinimizeWindow'
  | 'MoveAndSizeWindow' | 'NavigateTo' | 'LockNavigationPane' | 'SetDisplayedCategories' | 'OpenModule' | 'PrintObject' | 'PrintOut' | 'PrintPreview' | 'RemoveFilterSort' | 'RenameObject' | 'RepaintObject'
  | 'RestoreWindow' | 'SaveObject' | 'SelectObject' | 'SetFilter' | 'SetOrderBy' | 'SingleStep' | 'RemoveAllTempVars' | 'RemoveTempVar' | 'RunCode' | 'RunMacro' | 'RunMenuCommand' | 'RunSQL' | 'SetLocalVar' | 'SetTempVar'
  | 'SetWarnings' | 'StopAllMacros' | 'StopMacro'
  | 'CreateRecord' | 'RaiseError' | 'RunDataMacro' | 'SetField'   // data macros only (T2): never in a UI macro
  | 'CancelRecordChange' | 'EditRecord' | 'ExitForEachRecord' | 'ForEachRecord' | 'LogEvent' | 'LookUpRecord' | 'SetReturnVar'   // batch 17: the rest of Access's data macro actions
  | 'ApplyFilter'
  | 'CancelEvent'
  | 'DeleteRecord'
  | 'EMailDatabaseObject'
  | 'ExportWithFormatting'
  | 'FindRecord'
  | 'GoToControl'
  | 'GoToPage'
  | 'GoToRecord'
  | 'RefreshRecord'
  | 'Requery'
  | 'SaveRecord'
  | 'SearchForRecord'
  | 'SetProperty'
  | 'SetValue'
  | 'ShowAllRecords'
  | 'UndoRecord';
/** Access's categories that B1 and B2 fill. */
export type ActionCategory = 'ui' | 'macro' | 'system' | 'filter' | 'window' | 'objects'
  | 'dataEntry'
  | 'dataMacro';   // T2: the actions of a table's data macros; a UI macro refuses them
/** `text`: a literal, or `=` + a canonical expression evaluated at run time, as Access; `number`: the same with a number;
 *  `reference`: a canonical expression naming a control or field (SetValue's Item), edited as an expression, never evaluated by the engine. */
export type ArgType = 'text' | 'expression' | 'where' | 'number' | 'enum' | 'sql' | 'formName' | 'reportName' | 'queryName' | 'tableName'
  | 'macroName' | 'objectType' | 'objectName'
  | 'reference'
  | 'functionCall';   // `name(args)` or `=name(args)` of a Python function, kept raw (RunCode's FunctionName), parsed by parsePythonCall
export interface ArgDef { name: string; type: ArgType; options?: readonly string[]; default?: string; required?: boolean }
export interface ActionDef { name: ActionName; category: ActionCategory; unsafe: boolean; args: readonly ArgDef[] }

const arg = (name: string, type: ArgType, more: Partial<ArgDef> = {}): ArgDef => ({ name, type, ...more });
const required = { required: true };
const yesNo = ['yes', 'no'] as const;
const yesNoArg = (name: string, def: 'yes' | 'no'): ArgDef => arg(name, 'enum', { options: yesNo, default: def });
const view = (options: readonly string[]): ArgDef => arg('View', 'enum', { options, default: options[0] });
/** Access's AcObjectType of the actions that name an object: blank = the active object (the open document). */
const OBJECT_TYPES = ['', 'table', 'query', 'form', 'report', 'macro'] as const;
const act = (name: ActionName, category: ActionCategory, args: readonly ArgDef[] = [], unsafe = false): ActionDef => ({ name, category, unsafe, args });

export const ACTIONS: readonly ActionDef[] = [
  act('ApplyFilter', 'filter', [arg('WhereCondition', 'where', required)]),   // R4: no FilterName / ControlName
  act('Beep', 'system'),
  act('CancelEvent', 'macro'),
  act('ClearMacroError', 'macro'),
  act('CloseDatabase', 'system'),
  act('CopyObject', 'objects', [   // macros-01: inside this database only (a destination database names a file: refused); the object's data comes with a table
    arg('DestinationDatabase', 'text'), arg('NewName', 'text', required),
    arg('SourceObjectType', 'objectType', { options: OBJECT_TYPES, default: '' }), arg('SourceObjectName', 'objectName')], true),
  act('CloseWindow', 'window', [
    arg('ObjectType', 'objectType', { options: ['', 'table', 'query', 'form', 'report', 'macro'], default: '' }),
    arg('ObjectName', 'objectName')]),
  // data macros (batch 17). The blocks (CreateRecord, EditRecord, ForEachRecord, LookUpRecord) hold their statements in `items`; Alias names the block's record (default: the table's name)
  act('CancelRecordChange', 'dataMacro'),   // inside CreateRecord and EditRecord: the record is not saved
  act('CreateRecord', 'dataMacro', [arg('TableName', 'tableName', required), arg('Alias', 'text'), arg('Values', 'sql')]),   // T2: `Field = expression` per line (canonical), kept for macros stored before the block form
  act('EditRecord', 'dataMacro', [arg('Alias', 'text')]),
  act('ExitForEachRecord', 'dataMacro'),
  act('ForEachRecord', 'dataMacro', [arg('TableName', 'tableName', required), arg('WhereCondition', 'where'), arg('Alias', 'text')]),
  act('LogEvent', 'dataMacro', [arg('Description', 'text', required)]),
  act('LookUpRecord', 'dataMacro', [arg('TableName', 'tableName', required), arg('WhereCondition', 'where'), arg('Alias', 'text')]),
  act('SetReturnVar', 'dataMacro', [arg('Name', 'text', required), arg('Value', 'expression', required)]),
  act('DeleteObject', 'objects', [arg('ObjectType', 'objectType', { options: OBJECT_TYPES, default: '' }), arg('ObjectName', 'objectName')], true),
  act('DeleteRecord', 'dataEntry'),
  act('DisplayHourglassPointer', 'system', [yesNoArg('HourglassOn', 'yes')]),   // until the run ends, or until it is turned off
  act('Echo', 'macro', [yesNoArg('EchoOn', 'yes'), arg('StatusBarText', 'text')], true),   // nothing to freeze: the window repaints as it runs; the text goes to the status bar
  act('EMailDatabaseObject', 'objects', [   // E6d: Access's SendObject; a report as a PDF and a mail draft (the user attaches the file); nothing is sent; unsafe (it writes a file, opens the mail program)
    arg('ObjectType', 'enum', { options: ['report'], default: 'report' }),
    arg('ObjectName', 'text', required),
    arg('OutputFormat', 'enum', { options: ['pdf'], default: 'pdf' }),
    arg('To', 'text'), arg('Cc', 'text'), arg('Bcc', 'text'), arg('Subject', 'text'), arg('MessageText', 'text')], true),
  act('ExportWithFormatting', 'objects', [   // E6b: writes the workbook at OutputFile as Access's OutputTo does; unsafe (it writes a file)
    arg('ObjectType', 'enum', { options: ['table', 'query'], default: 'table' }),
    arg('ObjectName', 'text', required),
    arg('OutputFormat', 'enum', { options: ['excel'], default: 'excel' }),
    arg('OutputFile', 'text')], true),
  act('FindRecord', 'filter', [   // R4: no SearchAsFormatted
    arg('FindWhat', 'text', required),
    arg('Match', 'enum', { options: ['anywhere', 'whole', 'start'], default: 'whole' }),
    yesNoArg('MatchCase', 'no'),
    arg('Search', 'enum', { options: ['up', 'down', 'all'], default: 'all' }),
    yesNoArg('OnlyCurrentField', 'yes'),
    yesNoArg('FindFirst', 'yes')]),
  act('FindNextRecord', 'filter'),
  act('GoToControl', 'objects', [arg('ControlName', 'text', required)]),
  act('GoToPage', 'objects', [arg('PageNumber', 'number', required), arg('Right', 'number'), arg('Down', 'number')]),   // the first control of a page of the form (the pages are cut by its Page Break controls); Right and Down are Access's scroll offsets, not used here
  act('GoToRecord', 'objects', [   // R4: the active form (''), or a form; no table or query datasheets yet
    arg('ObjectType', 'objectType', { options: ['', 'form'], default: '' }),
    arg('ObjectName', 'objectName'),
    arg('Record', 'enum', { options: ['previous', 'next', 'first', 'last', 'goTo', 'new'], default: 'next' }),
    arg('Offset', 'number')]),
  act('ImportExportSpreadsheet', 'objects', [   // macros-01: Access's TransferSpreadsheet: a table or query to a workbook, or a workbook into a table (new, or appended); linking is the Linked Table dialog's
    arg('TransferType', 'enum', { options: ['import', 'export'], default: 'import' }),
    arg('SpreadsheetType', 'enum', { options: ['excel'], default: 'excel' }),
    arg('TableName', 'text', required), arg('FileName', 'text', required), yesNoArg('HasFieldNames', 'no')], true),
  act('ImportExportText', 'objects', [   // macros-01: Access's TransferText for delimited text: a table or query to a file, or a file into a table, with a saved import specification if named
    arg('TransferType', 'enum', { options: ['import', 'export'], default: 'import' }),
    arg('SpecificationName', 'text'), arg('TableName', 'text', required), arg('FileName', 'text', required), yesNoArg('HasFieldNames', 'no')], true),
  act('MaximizeWindow', 'window'),   // documents are tabs: as Access with tabbed documents, nothing to maximize
  act('MinimizeWindow', 'window'),
  act('MoveAndSizeWindow', 'window', [arg('Right', 'number'), arg('Down', 'number'), arg('Width', 'number'), arg('Height', 'number')]),
  act('LockNavigationPane', 'ui', [yesNoArg('Lock', 'no')]),   // the pane then refuses Rename and Delete until the base closes
  act('SetDisplayedCategories', 'ui', [yesNoArg('Show', 'yes'), arg('Category', 'text')]),   // a category of the pane's category menu on or off (blank: all of them)
  act('NavigateTo', 'ui', [arg('Category', 'text'), arg('Group', 'text')]),   // a category and group by the names the pane shows
  act('MessageBox', 'ui', [
    arg('Message', 'text', required),
    arg('Beep', 'enum', { options: yesNo, default: 'yes' }),
    arg('Type', 'enum', { options: ['none', 'critical', 'warning', 'question', 'information'], default: 'none' }),
    arg('Title', 'text')]),
  act('OnError', 'macro', [arg('GoTo', 'enum', { options: ['next', 'macroName', 'fail'], default: 'next' }), arg('MacroName', 'text')]),
  act('OpenForm', 'objects', [
    arg('FormName', 'formName', required),
    view(['form', 'datasheet', 'design']),
    arg('WhereCondition', 'where'),
    arg('DataMode', 'enum', { options: ['', 'add', 'edit', 'readOnly'], default: '' }),
    arg('WindowMode', 'enum', { options: ['normal', 'dialog'], default: 'normal' })]),   // R4, R12
  act('OpenModule', 'macro', [arg('ModuleName', 'text', required), arg('ProcedureName', 'text')], true),   // the Python module, at its function
  act('OpenQuery', 'filter', [arg('QueryName', 'queryName', required), view(['datasheet', 'design']), arg('DataMode', 'enum', { options: ['', 'edit', 'readOnly'], default: '' })]),
  act('OpenReport', 'objects', [arg('ReportName', 'reportName', required), view(['preview', 'print', 'design']), arg('WhereCondition', 'where')]),   // R7
  act('OpenTable', 'objects', [arg('TableName', 'tableName', required), view(['datasheet', 'design']), arg('DataMode', 'enum', { options: ['', 'edit', 'readOnly'], default: '' })]),
  act('PrintObject', 'objects'),   // Access's RunCommand Print: the active object
  act('PrintOut', 'system', [
    arg('PrintRange', 'enum', { options: ['all', 'selection', 'pages'], default: 'all' }), arg('PageFrom', 'number'), arg('PageTo', 'number'),
    arg('PrintQuality', 'enum', { options: ['high', 'medium', 'low', 'draft'], default: 'high' }), arg('Copies', 'number'), yesNoArg('CollateCopies', 'yes')], true),
  act('PrintPreview', 'objects'),
  act('Quit', 'system'),   // R6 (Access's QuitAccess)
  act('RaiseError', 'dataMacro', [arg('ErrorNumber', 'number'), arg('ErrorDescription', 'text')]),
  act('RefreshRecord', 'filter'),
  act('RemoveFilterSort', 'filter'),
  act('RenameObject', 'objects', [arg('NewName', 'text', required), arg('ObjectType', 'objectType', { options: OBJECT_TYPES, default: '' }), arg('OldName', 'objectName')], true),
  act('RepaintObject', 'objects', [arg('ObjectType', 'objectType', { options: OBJECT_TYPES, default: '' }), arg('ObjectName', 'objectName')]),
  act('RestoreWindow', 'window'),
  act('RemoveAllTempVars', 'macro'),
  act('RemoveTempVar', 'macro', [arg('Name', 'text', required)]),
  act('Requery', 'filter', [arg('ControlName', 'text')]),
  act('RunCode', 'macro', [arg('FunctionName', 'functionCall', required)], true),
  act('RunDataMacro', 'macro', [arg('MacroName', 'text', required), arg('Parameters', 'sql')], true),   // unsafe (it writes records, so it waits for Enable Content); a named data macro `Table.Macro`, from a user macro or from a data macro; Parameters: `name = expression` per line
  act('RunMacro', 'macro', [arg('MacroName', 'macroName', required), arg('RepeatCount', 'number'), arg('RepeatExpression', 'expression')]),
  act('RunMenuCommand', 'macro', [arg('Command', 'enum', { options: ['selectRecord', 'copy', 'paste', 'print', 'printSelection', 'undo', 'saveRecord', 'deleteRecord', 'removeFilterSort', 'findNext', 'goToFirst', 'goToLast', 'goToNext', 'goToPrevious', 'goToNew'], ...required })]),   // E6b: the record commands of an Access macro's RunCommand; `print` prints every record of the form (header, each detail, footer; at most 5000), `printSelection` the current record
  act('RunSQL', 'filter', [arg('SQLStatement', 'sql', required)], true),
  act('RunSavedImportExport', 'objects', [arg('SavedImportExportName', 'text', required)], true),   // as the Saved Imports and Saved Exports dialogs run one (the file is asked again)
  act('SaveObject', 'objects', [arg('ObjectType', 'objectType', { options: OBJECT_TYPES, default: '' }), arg('ObjectName', 'objectName')], true),
  act('SaveRecord', 'dataEntry'),
  act('SearchForRecord', 'filter', [   // E6b: the form's records, filter and sort as shown; the Combo Box Wizard's find-a-record list
    arg('ObjectType', 'objectType', { options: ['', 'form'], default: '' }),
    arg('ObjectName', 'objectName'),
    arg('Record', 'enum', { options: ['previous', 'next', 'first', 'last'], default: 'first' }),
    arg('WhereCondition', 'text', required)]),
  act('SelectObject', 'objects', [
    arg('ObjectType', 'objectType', { options: OBJECT_TYPES.slice(1), default: 'table' }), arg('ObjectName', 'objectName'), yesNoArg('InDatabaseWindow', 'no')]),
  act('SetField', 'dataMacro', [arg('Name', 'text', required), arg('Value', 'expression', required)]),
  act('SetFilter', 'filter', [arg('WhereCondition', 'where'), arg('ControlName', 'text')]),   // macros-01: applies the filter (no FilterName, as ApplyFilter: R4)
  act('SetLocalVar', 'macro', [arg('Name', 'text', required), arg('Expression', 'expression', required)]),
  act('SetOrderBy', 'filter', [arg('OrderBy', 'text'), arg('ControlName', 'text')]),
  act('SetProperty', 'objects', [   // R9
    arg('ControlName', 'text'),
    arg('Property', 'enum', { options: ['enabled', 'visible', 'locked', 'left', 'top', 'width', 'height', 'foreColor', 'backColor', 'caption', 'value'], default: 'enabled' }),
    arg('Value', 'text')]),
  act('SetTempVar', 'macro', [arg('Name', 'text', required), arg('Expression', 'expression', required)]),
  act('SetValue', 'objects', [arg('Item', 'reference', required), arg('Expression', 'expression', required)], true),   // R5: unsafe, as Access
  act('SetWarnings', 'system', [arg('WarningsOn', 'enum', { options: yesNo, default: 'no' })], true),
  act('ShowAllRecords', 'filter'),
  act('SingleStep', 'macro'),
  act('StopAllMacros', 'macro'),
  act('StopMacro', 'macro'),
  act('UndoRecord', 'ui'),
];

const byName = new Map<string, ActionDef>(ACTIONS.map((a) => [a.name, a]));
/** The definition of an action by its invariant name (case-sensitive: a stored name is exact); undefined for an unknown one. */
export const actionDef = (name: string): ActionDef | undefined => byName.get(name);
