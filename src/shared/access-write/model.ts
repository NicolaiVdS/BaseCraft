// The plan an Access build runs (export to .accdb, P1): plain JSON the main process writes as `plan.json` into the export folder
// and `resources/access-build.ps1` reads. Pure types, no I/O. Forms, reports, macros and modules (P2, P3) are lists the script
// already loads when they are present; P1 leaves them empty.

/** The Access column types the script creates (DDL names: COUNTER, TEXT, MEMO, BYTE, SHORT, LONG, SINGLE, DOUBLE, DECIMAL, CURRENCY, DATETIME, YESNO). */
export type AccType = 'counter' | 'text' | 'memo' | 'byte' | 'integer' | 'long' | 'single' | 'double' | 'decimal' | 'currency' | 'date' | 'yesNo' | 'attachment';

export interface PlanLookup {
  control: 'combo' | 'list';
  sourceType: 'Value List' | 'Table/Query' | 'Field List';
  source: string;
  boundColumn: number; columnCount: number; columnHeads: boolean;
  /** Access's text, `0cm;3cm`, decimal point (the script converts to the machine's separator). */
  columnWidths: string;
  listRows: number; listWidth: string; limitToList: boolean; allowValueListEdits: boolean;
}

export interface PlanField {
  name: string; type: AccType;
  size?: number; precision?: number; scale?: number;
  /** Hyperlink: a memo with the hyperlink attribute. Rich: a memo whose TextFormat is rich text. */
  hyperlink?: true; richText?: true;
  required: boolean; allowZeroLength: boolean;
  defaultValue?: string; validationRule?: string; validationText?: string;
  caption?: string; description?: string; format?: string; inputMask?: string;
  /** 0..15, absent: Auto. */
  decimalPlaces?: number;
  /** A calculated field: the expression (Access syntax) and the result type is `type`. */
  calculated?: string;
  /** Datasheet column width in twips (0 hidden). */
  columnWidth?: number;
  lookup?: PlanLookup;
  /** Position in the table's CSV file; absent for an attachment (its files go through `attachments`). */
  csv?: number;
}
export interface PlanIndex { name: string; fields: { name: string; desc: boolean }[]; unique: boolean }
export interface PlanAttachment { field: string; /** the row's key (the table's single primary key) */ key: string | number; files: { name: string; file: string }[] }
export interface PlanTable {
  name: string; description?: string; validationRule?: string; validationText?: string;
  fields: PlanField[]; primaryKey: string[]; indexes: PlanIndex[];
  rows: number;
  /** CSV file name inside `data/` (absent: no rows). `emptyMarks`: columns where an empty string (not Null) exists: written as the mark and fixed after the load. */
  dataFile?: string; emptyMarks: { field: string; mark: string }[];
  /** The single-field key used to find a row again (attachments, a calculated column Access refused). */
  keyField?: string;
  attachments: PlanAttachment[];
}
export interface PlanRelation {
  name: string; parent: string; child: string; parentFields: string[]; childFields: string[];
  enforce: boolean; cascadeUpdate: boolean; cascadeDelete: boolean; joinType: 1 | 2 | 3;
}
export interface PlanQuery {
  name: string; sql: string;
  /** A pass-through query: the connection (no password) and whether it returns rows. */
  passThrough?: { link: PlanConnection; returnsRecords: boolean };
}
/** A server connection with no password: the script builds the ODBC string with the first installed driver of `drivers`. */
export interface PlanConnection {
  kind: 'postgresql' | 'sqlserver' | 'odbc';
  drivers: string[]; server?: string; port?: number; database?: string; user?: string; tls?: 'verify-full' | 'require' | 'disable';
  /** odbc: the source's connection string as stored (no password). */
  connection?: string;
  /** A key into the passwords the script reads on stdin (absent: no stored credential). */
  credential?: string;
}
export type PlanLink =
  | { name: string; kind: 'server'; connection: PlanConnection; remote: string; schema?: string }
  | { name: string; kind: 'excel'; path: string; sheet: string; hasHeader: boolean }
  | { name: string; kind: 'text'; path: string; hasHeader: boolean }
  | { name: string; kind: 'access'; path: string; remote: string };
export interface PlanProperty { name: string; type: 'text' | 'bool'; value: string | boolean }
/** A conditional format rule (set through Access's object model after the load); colours are Access's BGR numbers. */
export interface PlanCondition { op: 'between' | 'notBetween' | 'hasFocus' | 'dataBar' | 'equal' | 'notEqual' | 'greater' | 'less' | 'greaterEqual' | 'lessEqual' | 'expression'; a: string; b?: string; disabled?: boolean; /** data bar: 0 automatic, 1 number, 2 percent, and Show Bar Only */ barShort?: number; barLong?: number; barOnly?: boolean; bold?: boolean; italic?: boolean; underline?: boolean; fore?: number; back?: number }
/** A form, report, macro or module: its SaveAsText file (UTF-16, under `access/`), and for a form or report the conditional formats of its controls. */
export interface PlanDocument { name: string; file: string; conditions?: { control: string; rules: PlanCondition[] }[]; /** the object holds code-behind; `fileNoCode`: the same text without it, loaded when Access refuses the code (VBA project access not trusted) */ code?: boolean; fileNoCode?: string }
export interface BuildPlan {
  formatVersion: 1;
  source: string;
  tables: PlanTable[];
  relations: PlanRelation[];
  links: PlanLink[];
  /** In dependency order: a query comes after the queries it reads. */
  queries: PlanQuery[];
  properties: PlanProperty[];
  /** Loaded with Application.LoadFromText (forms 2, reports 3, macros 4, modules 5), in this order (a subform before the form that holds it). */
  forms: PlanDocument[]; reports: PlanDocument[]; macros: PlanDocument[]; modules: PlanDocument[];
  /** The data macros of the tables, loaded with LoadFromText acTableDataMacro (12) once every table exists; `name` is the table. */
  dataMacros?: PlanDocument[];
}

export type ExportReportCode =
  | 'tableExported'        // carried      object: table, n: rows
  | 'relationExported'     // carried      object: relation
  | 'queryExported'        // carried      object: query
  | 'linkExported'         // carried      object: link
  | 'startupExported'      // carried      one line: the startup options carried
  | 'fieldApproximated'    // approximated object: table, part: field, reason: 'calculatedRefused' | 'format' | 'decimalDouble' | 'dateRange'
  | 'valuesLost'           // ignored      object: table, part: field, n, reason: 'dateRange' | 'attachmentKey' | 'emptyString'
  | 'propertyNotCarried'   // ignored      object: table, part: field (absent: the table), reason: 'refused' (Access refused the value)
  | 'indexNotCarried'      // ignored      object: table, part: index name
  | 'tableNotExported'     // ignored      object: table, reason: 'name' | 'refused'
  | 'relationNotExported'  // ignored      object: relation, reason: 'refused'
  | 'queryNotExported'     // ignored      object: query, reason: 'unreadable' | 'refused' | 'noSource'
  | 'queryPassThrough'     // approximated object: query — the connection has no password
  | 'linkNoPassword'       // approximated object: link — made without a stored password (Access asks at first use)
  | 'linkNotExported'      // ignored      object: link, reason: 'noCredentials' | 'contentDisabled' | 'refused' | 'basecraft' | 'sqlite' | 'unreadable'
  | 'linkApproximated'     // approximated object: link, reason: 'textSpec'
  | 'startupNotCarried'    // ignored      part: option
  | 'formExported'         // carried      object: form
  | 'reportExported'       // carried      object: report
  | 'macroExported'        // carried      object: macro
  | 'dataMacrosExported'   // carried      object: table — its data macros (events and named macros), as Access's XML
  | 'dataMacrosNotExported' // ignored     object: table, reason: 'unreadable' | 'refused'
  | 'moduleExported'       // carried      object: module
  | 'codeFromPython'       // approximated object: module, form or report whose code was written in Python: kept as VBA comments
  | 'layoutNotCarried'     // approximated object: form or report, n: layouts (the controls keep their positions)
  | 'macroActionNotCarried'// approximated object: macro, part: action (kept as a comment row)
  | 'eventNotCarried'      // ignored      object: form or report, part: control.event, reason: 'noCode' | 'python' | 'expression'
  | 'controlNotCarried'    // ignored      object, part: control, reason: 'chart' | 'navigationControl' | 'picture' | 'section'
  | 'conditionsNotCarried' // ignored      object, part: control (Access refused the conditional format)
  | 'formNotExported'      // ignored      object: form, reason: 'name' | 'unreadable' | 'refused'
  | 'reportNotExported'    // ignored      object: report
  | 'macroNotExported'     // ignored      object: macro
  | 'moduleNotExported'    // ignored      object: module, reason: 'name' | 'orphan' | 'refused'
  | 'designPropertyNotCarried' // ignored   object, part: property, reason: 'tabOrder' | 'notHere' | 'unmapped'
  | 'embeddedActionNotCarried' // approximated object, part: action, event: Control.Event
  | 'multiValuesNotCarried' // approximated object: form or report, part: control, reason: the table of its values (the control is exported as an unbound combo box)
  | 'eventMacroMissing'    // approximated object, part: control.event: the macro it names was not exported
  | 'expressionRisky'      // approximated object, part: the functions (Shell, CreateObject...) its expressions call
  | 'codeNotLoaded';       // ignored      object, reason: 'trust' | 'refused' (the VBA code was not put in the file)  // ignored      modules (P3)

export type ExportReportLevel = 'carried' | 'approximated' | 'ignored';
export const EXPORT_LEVEL: Readonly<Record<ExportReportCode, ExportReportLevel>> = {
  tableExported: 'carried', relationExported: 'carried', queryExported: 'carried', linkExported: 'carried', startupExported: 'carried',
  fieldApproximated: 'approximated', queryPassThrough: 'approximated', linkNoPassword: 'approximated', linkApproximated: 'approximated',
  valuesLost: 'ignored', propertyNotCarried: 'ignored', indexNotCarried: 'ignored', tableNotExported: 'ignored', relationNotExported: 'ignored',
  queryNotExported: 'ignored', linkNotExported: 'ignored', startupNotCarried: 'ignored',
  formExported: 'carried', reportExported: 'carried', macroExported: 'carried', dataMacrosExported: 'carried', dataMacrosNotExported: 'ignored', moduleExported: 'carried',
  codeFromPython: 'approximated', layoutNotCarried: 'approximated', macroActionNotCarried: 'approximated',
  eventNotCarried: 'ignored', controlNotCarried: 'ignored', conditionsNotCarried: 'ignored', formNotExported: 'ignored', reportNotExported: 'ignored', macroNotExported: 'ignored', moduleNotExported: 'ignored', codeNotLoaded: 'ignored', designPropertyNotCarried: 'ignored', embeddedActionNotCarried: 'approximated', eventMacroMissing: 'approximated', multiValuesNotCarried: 'approximated', expressionRisky: 'approximated',
};
export interface ExportReportLine { code: ExportReportCode; object?: string; part?: string; n?: number; reason?: string; /** the event of an embedded macro: `Control.OnClick` */ event?: string }
export interface AccessExportReport { source: string; target: string; lines: ExportReportLine[] }

const ORDER: ExportReportLevel[] = ['ignored', 'approximated', 'carried'];
/** The report as plain text (as the import's): a title, then the levels ignored, approximated, carried, one line each; `t` is the i18n function. */
export function exportReportText(r: AccessExportReport, t: (key: string, params?: Record<string, unknown>) => string): string {
  let out = `${t('export.report.title', { source: r.source, target: r.target })}\n`;
  for (const level of ORDER) {
    const lines = r.lines.filter((l) => EXPORT_LEVEL[l.code] === level);
    if (!lines.length) continue;
    out += `${t(`export.report.level.${level}`)}\n`;
    for (const l of lines) {
      const params = Object.fromEntries(Object.entries({ object: l.object, part: l.part, n: l.n, count: l.n, event: l.event, reason: l.reason === undefined ? undefined : t(l.reason.startsWith('dm_') ? `macro.dataProblem.${l.reason.slice(3)}` : `export.report.reason.${l.reason}`) }).filter(([, v]) => v !== undefined));
      out += `${t(`export.report.line.${l.code}`, params).trim()}\n`;
    }
  }
  return out;
}
