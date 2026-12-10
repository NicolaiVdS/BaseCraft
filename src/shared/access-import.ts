// Access import (E1): the import report model and its plain-text form, shared by the main process and the renderer.
import type { ExportFailure } from './access-export';
import type { LostItem } from './access-pivot-chart';

/** Where a multivalued field's values went: `keys` pairs each field of the parent's key with its copy in the new table; `value` is the field that holds one value. */
export interface MultiTable { parent: string; field: string; table: string; keys: { parent: string; child: string }[]; value: string }

export type ReportLevel = 'carried' | 'approximated' | 'ignored';
export type ReportCode =
  | 'tableImported'        // carried      object: table, n: rows
  | 'structureExact'      // carried      object: table — keys, indexes and field properties read from the export
  | 'relationCreated'      // carried      object: relation name
  | 'dataMacrosImported'   // carried      object: table, n: how many macros (events and named) — the table's data macros
  | 'dataMacrosNotImported' // ignored     object: table, reason: what the designer's checks refused — the table's data macros stay out
  | 'dataMacroActionLeft'  // ignored      object: table, part: the action (SendEmail) that became a comment
  | 'keyApproximated'     // approximated object: table, part: the Access key's fields — kept as a unique index, the AutoNumber stays the key
  | 'propertyDropped'     // ignored      object: table, part: field (absent: the table's own rule), reason: 'defaultValue' | 'validationRule' | 'inputMask' | 'lookup' | 'calculated' | a DesignErrorCode
  | 'indexDropped'        // ignored      object: table, part: index name — over a skipped column, or refused by BaseCraft
  | 'keyAssumed'           // approximated object: table, part: the AutoNumber field taken as primary key
  | 'keyNotRead'           // approximated object: table (no AutoNumber: imported without a primary key)
  | 'relationNotEnforced'  // approximated object: relation name, reason: 'parentNotUnique' | 'violations'
  | 'valuesRewritten'      // approximated object: relation name, n: child texts written as in the parent (same key, other spelling)
  | 'structureNotRead'     // approximated without object: one line per import (indexes, rules, defaults, captions, lookups not read); with object: that table's structure was refused by its rows
  | 'propertyRelaxed'      // approximated object: table, part: field (several for a unique index), n: the first record (1 = first of the file) that contradicted the property, reason: 'required' | 'allowZeroLength' | 'unique' — the property was let go, the rest of the structure kept
  | 'fieldSkipped'         // ignored      object: table, part: column
  | 'rowsUnread'           // ignored      object: table, n: records read: a page of the table could not be read (the file is damaged), part of its records are missing (the header's count is no proof, so no total is given)
  | 'fieldUnread'          // ignored      object: table, part: multivalued field whose values the file could not give (damaged file)
  | 'relationsUnread'      // ignored      without object: the file's relationships could not be read (damaged file)
  | 'systemUnread'         // ignored      object: system table (MSysQueries, MSysAccessStorage...) a damaged page kept from being read: its queries, forms, reports, macros, code, themes or links may be missing
  | 'valuesLost'           // ignored      object: table, part: field, n: values that did not fit and became empty
  | 'fractionsDropped'     // approximated object: table, part: field, n: values whose fraction of a second (Date/Time Extended) was dropped
  | 'hyperlinkKept'        // carried      object: table, part: Hyperlink field, imported as Long Text holding Access's whole string (text#address#subaddress#tip); links come in a later version
  | 'currencyRounded'      // approximated object: table, part: Currency field, n: values whose last decimals the storage (a number of 64 bits) does not keep (beyond 15 significant digits)
  | 'filesImported'        // carried      object: table, part: Attachment field, n: files
  | 'fileTooLarge'         // ignored      object: table, part: "field: file name", n: its size in MB (BaseCraft keeps files up to 25 MB)
  | 'fieldToAttachment'    // approximated object: table, part: OLE Object field imported as an Attachment field, n: files made
  | 'oleKept'              // approximated object: table, part: OLE Object field, n: objects kept whole as .ole files (not a picture or a document BaseCraft can open)
  | 'fileDamaged'          // ignored      object: table, part: Attachment field, n: files (or cells) that could not be read
  | 'fieldToTable'         // approximated object: table, part: multivalued field, reason: the new table that holds its values
  | 'keyAdded'             // approximated object: table, part: the AutoNumber key made for it (it had no key), so that the values of a multivalued field can be told apart
  | 'valuesLeftOut'        // ignored      object: table, part: multivalued field, n: values left out of its table (one that does not fit the field, or that the same record already holds)
  | 'valuesUnattached'     // ignored      object: table, part: multivalued field, n: values of the hidden table that no record could take (no record uses them, or two records claim the same ones)
  | 'valuesWithoutKey'     // ignored      object: table, part: multivalued field, n: values of records that have no key value, which could not be attached to them
  | 'tableUnsupported'     // ignored      object: table, reason: a DesignErrorCode
  | 'tableLinked'          // ignored      object: a linked table of the Access file, reason (absent without relink): 'otherSource' | 'fileMissing' | 'notInFile' | 'cannotOpen' | 'sameFile'
  | 'tableRelinked'        // carried      object: the link's name here, part: the back-end file's name
  | 'backEndMigrated'     // carried      object: the back-end file's name, n: tables copied into this base
  | 'dataFileSplit'       // carried      object: the BaseCraft data file the migrated data went to (Split Database)
  | 'splitSkipped'        // ignored      the documents could not be closed: the data stays in this base, Split Database does it later
  | 'splitRefused'        // ignored      the split into a data file was refused: the data stays in this base
  | 'relationIgnored'      // ignored      object: Access's relationship name, reason: 'tableNotImported' | a RelationResult reason
  | 'queryImported'       // carried      object: query's name here, part: its name in Access when it changed
  | 'queryKeptAsText'     // approximated object: query, reason: 'unknownFunction' (part: the function) | 'dataDefinition' | 'notRead' | 'notBound' — saved as SQL text
  | 'querySourceMissing'  // approximated object: query, part: the table or query it reads that was not imported
  | 'queryUsesMulti'      // approximated object: query, part: `table.field` of a multivalued field it names, reason: the table that holds its values now (to join)
  | 'queryPassThrough'    // approximated object: query, part: the connection's kind — saved as SQL text, its source to be chosen again
  | 'querySkipped'        // ignored      object: query's name in Access, reason: 'nameInvalid' | 'duplicate' | 'unreadable'
  | 'formImported'        // carried      object: form's name here, part: its name in Access when it changed
  | 'reportImported'      // carried      same for a report
  | 'designSkipped'       // ignored      object: form or report's name in Access, reason: 'nameInvalid' | 'duplicate' | 'unreadable' | 'notRead'
  | 'designPropertiesIgnored' // ignored  object, n: property values not carried, part: `Name (count)` joined by ', '
  | 'designPivotChart'    // approximated object, part: what the chart plots, reason: what the PivotChart showed that the chart control does not
  | 'designModernChart'   // approximated object, part: what the chart plots, reason: what the modern chart showed that the chart control does not
  | 'designPivotHidden'    // approximated object, n: controls bound to the pivot table's fields, hidden behind the chart
  | 'designPivotTable'     // ignored      object: the form's PivotTable view is not carried
  | 'designPivotChartNotRead' // approximated object: the form's PivotChart view could not be read
  | 'designControlReplaced'   // approximated object, part: control, reason: its Access type — a label stands in its place
  | 'designMultiValues'    // carried      object, part: control, reason: the table of values — a combo box with check boxes
  | 'designMultiNoKey'     // approximated object, part: control — the source gives no key for the values: the control is left as it is
  | 'designEventDropped'  // ignored      object, part: the event or control, reason: 'procedure' | 'expression' | 'embeddedMacro'
  | 'designExpressionKept'    // approximated object, part: control (or 'grouping') — the expression is kept as written
  | 'designSectionDropped'    // ignored  object, part: Access section type
  | 'designControlRenamed'    // approximated object, part: old name, reason: new name
  | 'designPageDefault'   // approximated object: a report whose page setup was not read
  | 'designSourceMissing' // approximated object, part: a source this import did not bring (absent: the record source was not understood)
  | 'designSubformTable'  // approximated object, part: `Table.X` or `Query.X` shown by a subform
  | 'designSubformMade'   // approximated object, part: `Table.X` or `Query.X` shown by a subform, reason: the datasheet form made for it
  | 'macroImported'       // carried      object: macro's name here, part: its name in Access when it changed
  | 'macroActionComment'  // approximated object: the macro (or the form or report holding an embedded one), part: `<Owner>.<Event>: <Action>` or `<Action>`, n: how many
  | 'macroElseLost'       // approximated object: as above — the Else blocks of the macro are not carried
  | 'macroConditionKept'  // approximated object, part: the condition kept as written
  | 'macroNotConverted'   // approximated object — the macro's rows are kept as comments
  | 'macroArgumentDropped' // approximated object, part: `<Action>.<Argument>`
  | 'macroSkipped'        // ignored      object: macro's name in Access, reason: 'duplicate' | 'unreadable' | 'notRead' | 'nameInvalid'
  | 'moduleConverted'     // approximated object: module's name here, part: its name in Access when it changed, n: Python lines, todo: lines left to finish by hand
  | 'moduleNotConverted'  // approximated object: module or form or report — the converter failed, its VBA is kept as comments
  | 'moduleSkipped'       // ignored      object: module's name in Access, reason: 'duplicate' | 'unreadable' | 'notSaved' | a FileReadFailure
  | 'vbaSkipped'          // ignored      one line per import from the file alone whose VBA project gave no code at all, reason: a FileReadFailure
  | 'codeBehindConverted' // approximated object: the form or report, part: its module, n: Python lines, todo: lines left to finish by hand
  | 'codeBehindSkipped'   // ignored      object: the form or report, reason: 'nameTaken' | 'nameTooLong' | 'notSaved' | 'fileNotRead' — its [Event Procedure] events are dropped (nameTaken)
  | 'designEventProcedure' // approximated object: the form or report, part: the procedure to write in its module
  | 'noQueries'           // ignored      one line per import with macros and forms and reports but without queries: queries
  | 'noDesigns'           // ignored      one line per import with macros and queries but without forms and reports
  | 'noQueriesDesigns'    // ignored      one line per import with macros but without queries and forms and reports
  | 'macrosOnly'          // ignored      one line per import with forms and reports: macros and modules
  | 'designsOnly'         // ignored      one line per import with forms and reports but without queries: queries, macros and modules
  | 'formsOnly'           // ignored      one line per import with queries: forms, reports, macros and modules
  | 'tablesOnly';         // ignored      one line per import without queries: queries, forms, reports, macros and modules

export const REPORT_LEVEL: Readonly<Record<ReportCode, ReportLevel>> = {
  tableImported: 'carried', tableRelinked: 'carried', backEndMigrated: 'carried', dataFileSplit: 'carried', splitRefused: 'ignored', splitSkipped: 'ignored', relationCreated: 'carried', structureExact: 'carried', dataMacrosImported: 'carried', dataMacrosNotImported: 'ignored', dataMacroActionLeft: 'ignored',
  keyApproximated: 'approximated', propertyDropped: 'ignored', indexDropped: 'ignored',
  keyAssumed: 'approximated', keyNotRead: 'approximated', relationNotEnforced: 'approximated', valuesRewritten: 'approximated', structureNotRead: 'approximated',
  propertyRelaxed: 'approximated', fieldSkipped: 'ignored', rowsUnread: 'ignored', fieldUnread: 'ignored', relationsUnread: 'ignored', systemUnread: 'ignored', valuesLost: 'ignored', fractionsDropped: 'approximated', currencyRounded: 'approximated', hyperlinkKept: 'carried', filesImported: 'carried', fieldToAttachment: 'approximated', oleKept: 'approximated', fileTooLarge: 'ignored', fileDamaged: 'ignored', fieldToTable: 'approximated', keyAdded: 'approximated', valuesWithoutKey: 'ignored', valuesLeftOut: 'ignored', valuesUnattached: 'ignored', tableUnsupported: 'ignored', tableLinked: 'ignored',
  relationIgnored: 'ignored', tablesOnly: 'ignored',
  queryImported: 'carried', queryKeptAsText: 'approximated', querySourceMissing: 'approximated', queryUsesMulti: 'approximated', queryPassThrough: 'approximated',
  querySkipped: 'ignored', formsOnly: 'ignored',
  formImported: 'carried', reportImported: 'carried', designSkipped: 'ignored', designPropertiesIgnored: 'ignored', designControlReplaced: 'approximated', designMultiValues: 'carried', designMultiNoKey: 'approximated', designPivotChart: 'approximated', designModernChart: 'approximated', designPivotChartNotRead: 'approximated', designPivotHidden: 'approximated', designPivotTable: 'ignored',
  designEventDropped: 'ignored', designExpressionKept: 'approximated', designSectionDropped: 'ignored', designControlRenamed: 'approximated',
  designPageDefault: 'approximated', designSourceMissing: 'approximated', designSubformTable: 'approximated', designSubformMade: 'approximated', macrosOnly: 'ignored', designsOnly: 'ignored',
  macroImported: 'carried', macroActionComment: 'approximated', macroElseLost: 'approximated', macroConditionKept: 'approximated', macroNotConverted: 'approximated',
  macroArgumentDropped: 'approximated', macroSkipped: 'ignored', moduleConverted: 'approximated', moduleNotConverted: 'approximated', moduleSkipped: 'ignored', vbaSkipped: 'ignored', codeBehindConverted: 'approximated',
  codeBehindSkipped: 'ignored', designEventProcedure: 'approximated', noQueries: 'ignored', noDesigns: 'ignored', noQueriesDesigns: 'ignored',
};

export interface ReportLine { code: ReportCode; object?: string; part?: string; n?: number; todo?: number; reason?: string; lost?: LostItem[] /* designPivotChart: what the chart showed that the control does not */ }
export interface ImportReport { source: string /* the file's name, no folder */; lines: ReportLine[] }

/** A back-end data file the front-end's linked tables point to (inspect): `stored` the path Access recorded, `name` its file's name,
 *  `path` where it was found (the stored path, or beside the front-end), absent when it was not; `tables` how many linked tables go there. */
export interface AccessBackEnd { stored: string; name: string; path?: string; tables: number; large?: true /* over 1 GiB: read whole, the wizard warns */;
  /** the stored path names another computer: it was not looked up (the user locates the file to go there) */ remote?: true }
/** What to do with the front-end's linked tables: `migrate` copies the back-ends' tables, rows, keys, indexes and relationships into
 *  this base (the default), `link` links them read-only, `none` leaves them out. `located`: a back-end the user located, by its stored
 *  path (a path links.pick gave). `split`: after a migration, move the data to this BaseCraft data file (a path base.splitPick gave). */
export interface BackEndPlan { mode: 'migrate' | 'link' | 'none'; located?: Record<string, string>; split?: string }

/** `name`: the local name offered (the Access name, numbered when in use); `remote`: the Access name. */
export interface AccessImportInfo {
  tables: { name: string; remote: string; taken: false; skipped?: string[]; unsupported?: string }[];
  linked: string[]; relinkable: number /* the linked tables that point to an Access file */; warnSize: boolean;
  backEnds?: AccessBackEnd[]; // the Access files those tables point to, added by the data process's host (absent from the session's own answer)
  canExport: boolean; // this PC can run the export (Microsoft Access on Windows)
}
/** Where the exact structure comes from: none (the file alone), Access (the session runs the export), or an export folder `pickExport` gave. */
export type AccessStructureSource = { kind: 'file' } | { kind: 'access' } | { kind: 'folder'; dir: string };
export type AccessImportResult =
  | { ok: true; tables: { name: string; remote: string; rows: number }[]; queries: { name: string; remote: string }[];
    forms: { name: string; remote: string }[]; reports: { name: string; remote: string }[]; macros: { name: string; remote: string }[]; modules: { name: string; remote: string }[];
    /** The linked tables relinked (`relink`): `remote` the name in Access, `name` the link's name here. */
    links: { name: string; remote: string }[];
    /** The tables this import made of multivalued fields (the forms and reports it saved read them). */
    multi: MultiTable[]; report: ImportReport }
  | { ok: false; reason: 'missingTables'; names: string[] } | { ok: false; reason: 'cancelled' }
  | { ok: false; reason: 'export'; failure: ExportFailure };

/** The text key (after `import.report.line.`) of a line: structureNotRead with an object, and propertyDropped or indexDropped without a field or index, have their own sentence. */
export const lineKey = ({ code, object, part, reason }: ReportLine): string =>
  code === 'structureNotRead' && object !== undefined ? 'structureNotReadTable' : code === 'propertyDropped' && part === undefined ? 'propertyDroppedTable' : code === 'indexDropped' && part === undefined ? 'indexDroppedTable'
    : code === 'queryImported' && part !== undefined ? 'queryImportedAs' : code === 'formImported' && part !== undefined ? 'formImportedAs' : code === 'reportImported' && part !== undefined ? 'reportImportedAs' : code === 'macroImported' && part !== undefined ? 'macroImportedAs' : code === 'moduleConverted' && part !== undefined ? 'moduleConvertedAs'
    : reason === 'embedded' && /^macro(ElseLost|NotConverted|ActionComment|ConditionKept|ArgumentDropped)$/.test(code) ? `${code}In`
    : code === 'designEventDropped' ? `designEventDropped_${reason}` : code === 'tableLinked' && reason !== undefined ? `tableLinked_${reason}` : code === 'designSourceMissing' && part === undefined ? 'designSourceNotRead' : code === 'queryPassThrough' && part === undefined ? 'queryPassThroughPlain' : code;

// A reason is a code: shown as the text the Relationships window or the table designer already has, or as this report's own
const OWN_REASONS = ['tableNotImported', 'violations', 'required', 'allowZeroLength', 'unique', 'defaultValue', 'validationRule', 'inputMask', 'lookup', 'calculated',
  'unknownFunction', 'dataDefinition', 'notRead', 'notBound', 'nameInvalid', 'duplicate', 'unreadable', 'nameTaken', 'nameTooLong', 'notSaved', 'vbaProtected', 'fileNotRead', 'compiled'];
/** The text key of the reason `reason` of a line of code `code`. */
export const reasonKey = (code: string, reason: string): string =>
  reason.startsWith('dm_') ? `macro.dataProblem.${reason.slice(3)}` : (code === 'designSkipped' || code === 'macroSkipped' || code === 'moduleSkipped') && (reason === 'notRead' || reason === 'duplicate') ? `import.report.reason.design_${reason}`
    : OWN_REASONS.includes(reason) ? `import.report.reason.${reason}`
      : code === 'tableUnsupported' || code.startsWith('propertyDropped') ? `designError.${reason}` : `relations.error.${reason}`;

/** The sentence list of a PivotChart line's `lost` (each item its own text, `import.report.line.pivotLost_<code>`), the reason the line's text shows. */
export const pivotReason = (lost: readonly LostItem[] | undefined, t: (key: string, params?: Record<string, unknown>) => string): string =>
  (lost ?? []).map((x) => t(`import.report.line.pivotLost_${x.code}`, { a: x.args?.[0], b: x.args?.[1] }).trim()).join('; ');

/** The values a line's sentence takes. */
export const lineParams = (l: ReportLine, t: (key: string, params?: Record<string, unknown>) => string): Record<string, unknown> =>
  Object.fromEntries(Object.entries({ object: l.object, part: l.part, n: l.n, count: l.n, todo: l.todo, reason: l.code === 'designPivotChart' || l.code === 'designModernChart' ? pivotReason(l.lost, t) : l.reason }).filter(([, v]) => v !== undefined));

const ORDER: ReportLevel[] = ['ignored', 'approximated', 'carried'];

/** The report as plain text: a title line with `source`, then the three levels in the order ignored, approximated, carried,
 *  each with its heading and one line per ReportLine; a level without lines is left out. Lines end with '\n'. */
export function reportText(r: ImportReport, t: (key: string, params?: Record<string, unknown>) => string): string {
  let out = `${t('import.report.title', { source: r.source })}\n`;
  for (const level of ORDER) {
    const lines = r.lines.filter((l) => REPORT_LEVEL[l.code] === level);
    if (!lines.length) continue;
    out += `${t(`import.report.level.${level}`)}\n`;
    for (const l of lines) {
      out += `${t(`import.report.line.${lineKey(l)}`, lineParams(l, t)).trim()}\n`;
    }
  }
  return out;
}
