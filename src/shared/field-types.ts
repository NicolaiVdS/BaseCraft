import { ExprSyntaxError } from './expr/ast'
import { parseMask } from './expr/input-mask'
import { RULE_FUNCTION_TABLE } from './expr/catalog'
import { fieldRefs, hasAggregate, hasMember, parseCanonical, renameRefs, serialize } from './expr/parser'

export type FieldType = 'autoNumber' | 'shortText' | 'longText' | 'number' | 'currency' | 'dateTime' | 'yesNo' | 'hyperlink' | 'attachment'
export type NumberSize = 'byte' | 'integer' | 'longInteger' | 'single' | 'double' | 'decimal'
/** What a new field takes (O3 R3): the Options' defaults; the type is never AutoNumber (a table has one). */
export interface FieldDefaults { type: Exclude<FieldType, 'autoNumber'>; textSize: number; numberSize: NumberSize }
export const DESIGN_DEFAULTS: Readonly<FieldDefaults> = { type: 'shortText', textSize: 255, numberSize: 'longInteger' }
/** Lookup tab, as in Access; an absent key takes Access's default. Widths in twips (1440 = 2,54 cm). Display Control: absent
 *  is Combo Box (a Text Box has no lookup). A List Box shows in the datasheet as a combo box, as in Access. */
interface LookupTab {
  limitToList: boolean; displayControl?: 'listBox' | 'comboBox'
  boundColumn?: number; columnCount?: number; columnHeads?: boolean; columnWidths?: number[]
  listRows?: number; listWidth?: number; allowValueListEdits?: boolean
}
export type LookupProps = LookupTab & (
  | { kind: 'values'; values: string[] }
  /** table: the Row Source as typed: a table name, else SQL or a saved query's name (its list served by A3).
   *  boundField, displayFields: a lookup saved before the Access properties (see accessColumns). */
  | { kind: 'table'; table: string; boundField?: string; displayFields?: string[] }
  | { kind: 'fieldList'; table: string }
)
export type TableLookup = Extract<LookupProps, { kind: 'table' }>
export interface FieldProps {
  type: FieldType; size?: number; numberSize?: NumberSize; precision?: number; scale?: number
  decimalPlaces?: 'auto' | number; caption?: string; description?: string
  required: boolean; allowZeroLength?: boolean; /** Long Text: Rich Text stores a limited HTML subset (rich-text.ts); absent: Plain Text */ textFormat?: 'plain' | 'rich'; indexed: 'no' | 'yesDuplicates' | 'yesNoDuplicates'
  primaryKey: boolean
  // expressions en forme canonique (voir contraintes A2) ; format et inputMask dépendent du type
  defaultValue?: string; validationRule?: string; validationText?: string
  /** Calculated field: the expression (canonical, names the table's other stored fields) the write layer stores in the column on
   *  every write; `type` is its result type. A plain optional key: an older version keeps it and shows an ordinary column. */
  calculated?: string
  format?: string; inputMask?: string; lookup?: LookupProps
  columnWidth?: number // datasheet column width in twips (0: hidden), saved by the layout question (not a design property)
  [unknownKey: string]: unknown // clés inconnues conservées (compatibilité mineure)
}
export interface FieldDef { name: string; props: FieldProps }
/** A column its server computes (C4 M2), never written: read-only in datasheets and forms. Connector-specific props (`pg*`) are
 *  carried in field props (bc_links.props); `pgGenerated` is PostgreSQL's generated column or GENERATED ALWAYS identity, `msComputed` SQL Server's computed or identity column (C5). */
export const serverComputed = (p: FieldProps): boolean => p.pgGenerated === true || p.msComputed === true || isCalculated(p);
/** The types a Calculated field can have as its result type (Access: Short Text, Long Text, Number, Currency, Date/Time, Yes/No). */
export const RESULT_TYPES: readonly FieldType[] = ['shortText', 'longText', 'number', 'currency', 'dateTime', 'yesNo']
/** A Calculated field (never an AutoNumber or a key): written by the write layer, read-only everywhere else. */
export const isCalculated = (p: FieldProps): boolean => typeof p.calculated === 'string' && p.calculated !== '' && p.type !== 'autoNumber' && !p.primaryKey;
/** A multi-field index (Indexes dialog); a one-field index of its own name is the field's Indexed property instead.
 *  Unknown keys (of the index and of each field) are kept, as for field props (minor-version compatibility). */
export interface IndexDef { name: string; fields: IndexField[]; unique: boolean; [unknownKey: string]: unknown }
export interface IndexField { name: string; desc: boolean; [unknownKey: string]: unknown }

/** The keys a type names itself, without its catch-all index signature (a union is read member by member). */
type KnownKeys<T> = T extends unknown ? keyof { [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K] } : never
/** The keys of a field's props, of its lookup, of an index and of an index field that this version of the application knows. Typed
 *  Record: a property added to FieldProps, LookupTab, IndexDef... does not compile until it is listed here, and the command line
 *  (which refuses any other key) then knows it too. */
export const FIELD_PROP_KEYS: Record<KnownKeys<FieldProps>, true> = {
  type: true, size: true, numberSize: true, precision: true, scale: true, decimalPlaces: true, caption: true, description: true, required: true,
  allowZeroLength: true, textFormat: true, indexed: true, primaryKey: true, defaultValue: true, validationRule: true, validationText: true,
  calculated: true, format: true, inputMask: true, lookup: true, columnWidth: true,
}
export const LOOKUP_PROP_KEYS: Record<KnownKeys<LookupProps>, true> = {
  kind: true, limitToList: true, displayControl: true, boundColumn: true, columnCount: true, columnHeads: true, columnWidths: true, listRows: true,
  listWidth: true, allowValueListEdits: true, values: true, table: true, boundField: true, displayFields: true,
}
export const INDEX_KEYS: Record<KnownKeys<IndexDef>, true> = { name: true, fields: true, unique: true }
export const INDEX_FIELD_KEYS: Record<KnownKeys<IndexField>, true> = { name: true, desc: true }

/** A stored IndexDef this version can read (another tool, or a newer version, may have written anything). */
export function readableIndex(ix: unknown): ix is IndexDef {
  const o = ix as { name?: unknown; unique?: unknown; fields?: unknown } | null
  return typeof o?.name === 'string' && typeof o.unique === 'boolean' && Array.isArray(o.fields)
    && o.fields.every((x: unknown) => typeof (x as { name?: unknown } | null)?.name === 'string' && typeof (x as { desc?: unknown }).desc === 'boolean')
}
/** validationRule: the record-level rule (Access's table Validation Rule), canonical; checked on the whole record.
 *  indexes: the Indexes dialog's other indexes, naming the fields as `fields` does (in a SaveTableRequest: by source names). */
export interface TableDesign { name: string; description?: string; validationRule?: string; validationText?: string; indexes?: IndexDef[]; fields: FieldDef[]; extra?: Record<string, unknown> }
export type DesignErrorCode = 'nameEmpty' | 'nameInvalid' | 'reservedName' | 'nameDuplicate' | 'noFields'
  | 'autoNumberMultiple' | 'autoNumberNotPrimaryKey' | 'shortTextSize' | 'decimalPrecision' | 'reservedFieldName'
  | 'invalidExpression' | 'invalidMask' | 'validationTextSize' | 'invalidIndex' | 'tooManyFields'
/** The most fields a table may have. SQLite stores 2,000 columns at most and every datasheet, form and export reads the row's `rowid` besides the fields
 *  (SELECT rowid, field1, ..., an Attachment's file count taking the place of its field): 1,999 fields make 2,000 columns. One rule for the design, the
 *  creation, the alteration and every import (what the file adds, its key, is counted by the import). */
export const MAX_TABLE_FIELDS = 1999
export interface DesignError { code: DesignErrorCode; field?: string; prop?: 'defaultValue' | 'validationRule' | 'calculated'; /** an unknown function in the expression (R6: the renderer says whether it is a Python one) */ fn?: string }

/** Types that take an input mask (as in Access); on another type a stored mask is ignored. */
export const MASK_TYPES: readonly FieldType[] = ['shortText', 'number', 'currency', 'dateTime']

/** Types that take a lookup (Short Text, Number, Yes/No, as in Access); on another type a stored lookup is ignored. */
export const LOOKUP_TYPES: readonly FieldType[] = ['shortText', 'number', 'yesNo']
export const lookupOf = (fd: FieldDef): LookupProps | undefined => (LOOKUP_TYPES.includes(fd.props.type) ? fd.props.lookup : undefined)

export const DEFAULT_COLUMN_WIDTH = 1440 // twips: Access's default column width (2,54 cm)
export const MAX_TWIPS = 31680 // 22 in, Access's limit for a width
export const LIST_ROWS = 16 // Access's default List Rows
const TWIPS_PER_CM = 1440 / 2.54

/** A width in cm as typed (« 2,54 », « 2.54cm »), in twips; null when unreadable or beyond 22 in. */
export function cmToTwips(text: string): number | null {
  const m = /^(\d+(?:[.,]\d*)?|[.,]\d+)\s*(?:cm)?$/i.exec(text.trim())
  const twips = m ? Math.round(Number(m[1]!.replace(',', '.')) * TWIPS_PER_CM) : NaN
  return twips <= MAX_TWIPS ? twips : null
}
export const twipsToCm = (twips: number, decimalSep: string): string => `${String(Math.round((twips / TWIPS_PER_CM) * 100) / 100).replace('.', decimalSep)}cm`

/** Column Widths as typed: cm separated by « ; », a blank one taking the default; '' gives [] (all default); null: unreadable. */
export function parseColumnWidths(text: string): number[] | null {
  if (text.trim() === '') return []
  const out = text.replace(/;\s*$/, '').split(';').map((x) => (x.trim() === '' ? DEFAULT_COLUMN_WIDTH : cmToTwips(x)))
  return out.every((x) => x !== null) ? (out as number[]) : null
}
export const columnWidthsText = (widths: number[], decimalSep: string): string => widths.map((x) => twipsToCm(x, decimalSep)).join(';')

/** The visible columns among the first `count`: a width of 0 hides one (Access); with every one hidden, the first. */
export function shownColumns(widths: number[] | undefined, count: number): number[] {
  const shown = Array.from({ length: count }, (_, i) => i).filter((i) => widths?.[i] !== 0)
  return shown.length ? shown : [0]
}

/** A value list read in rows of Column Count; with Column Heads, its first row is the heads (Access). */
export function valueListRows(l: { values: string[]; columnCount?: number; columnHeads?: boolean }): { heads?: string[]; rows: string[][] } {
  const n = l.columnCount ?? 1
  const rows: string[][] = []
  for (let i = 0; i < l.values.length; i += n) rows.push(l.values.slice(i, i + n))
  return l.columnHeads ? { heads: rows[0] ?? [], rows: rows.slice(1) } : { rows }
}

/** A value list as typed (« ; » between items, as Access writes it in every region): items trimmed, blank cells kept so the
 *  columns stay aligned; a trailing « ; » adds none. An item between double quotes (Access writes them so) may hold « ; », spaces
 *  and quotes (doubled), and loses its quotes; a quote that does not close an item is a character like the others (`"Big" Bob`). */
const QUOTED = /"((?:[^"]|"")*)" *(?=;|$)/y
export function splitValueList(text: string): string[] {
  if (text.trim() === '') return []
  const items: string[] = []
  for (let i = 0; i <= text.length;) {
    while (text[i] === ' ') i++
    QUOTED.lastIndex = i
    const q = QUOTED.exec(text)
    const end = text.indexOf(';', q ? QUOTED.lastIndex : i)
    items.push(q ? q[1]!.replaceAll('""', '"') : text.slice(i, end < 0 ? undefined : end).trim())
    if (end < 0) break
    i = end + 1
  }
  return items[items.length - 1] === '' ? items.slice(0, -1) : items
}

/** One item as a Row Source writes it: plain, or between double quotes (inner quotes doubled) when plain would be read as something else. */
const quoteListItem = (v: string): string => (/[;"]|^\s|\s$/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
/** Items as the Row Source text of a value list: what splitValueList reads back. */
export const joinValueList = (values: readonly string[]): string => values.map(quoteListItem).join(';')

/** The lookup with another Row Source Type. As in Access, the Row Source text, the columns and every other key are kept (a
 *  value list's items read as « ; »-separated text); only a pre-Access lookup's boundField and displayFields are dropped. */
export function withRowSourceType(l: LookupProps, kind: LookupProps['kind']): LookupProps {
  if (kind === l.kind) return l
  const { values: _v, table: _t, boundField: _b, displayFields: _d, ...rest } = l as LookupProps & Record<string, unknown>
  const text = l.kind === 'values' ? joinValueList(l.values) : l.table
  return (kind === 'values' ? { ...rest, kind, values: splitValueList(text) } : { ...rest, kind, table: text }) as LookupProps
}

/** Lookup tab properties typed as text (an unreadable entry blocks the save until fixed). */
export const LOOKUP_TEXT_KEYS = ['boundColumn', 'columnCount', 'columnWidths', 'listRows', 'listWidth'] as const
/** Whether the Lookup tab shows `key` for these props: a lookup type with a lookup (not a Text Box), and for a List Box, no
 *  List Rows, List Width nor Limit To List (Access). */
export function lookupRowShown(p: FieldProps, key: string): boolean {
  const l = LOOKUP_TYPES.includes(p.type) ? p.lookup : undefined
  return !!l && (l.displayControl !== 'listBox' || !['listRows', 'listWidth', 'limitToList'].includes(key))
}

const columnsOver = (count: number, bound: number, shown: number[]) =>
  ({ boundColumn: bound + 1, columnCount: count, columnWidths: Array.from({ length: count }, (_, i) => (shown.includes(i) ? DEFAULT_COLUMN_WIDTH : 0)) })

/** Access's wizard over a table's fields: bound to its key (else its first field), showing the next field, the key hidden. */
export function wizardColumns(fields: FieldDef[]): { boundColumn: number; columnCount: number; columnWidths: number[] } | null {
  if (!fields.length) return null
  const keys = fields.filter((x) => x.props.primaryKey)
  const bound = keys.length === 1 ? fields.indexOf(keys[0]!) : 0
  const next = fields.findIndex((_, i) => i !== bound)
  const shown = next < 0 ? bound : next
  return columnsOver(Math.max(bound, shown) + 1, bound, [shown])
}

/** A table lookup saved before the Access properties (boundField, displayFields) as Access columns over the source's fields
 *  `names` (resolved as field names are): the same list and texts. undefined when a name is gone; any other lookup as is. */
export function accessColumns(l: TableLookup, names: string[]): TableLookup | undefined {
  if (l.boundField === undefined) return l
  const { boundField, displayFields = [], ...rest } = l
  const at = (n: string) => { const i = names.indexOf(n); return i >= 0 ? i : names.findIndex((x) => sameName(x, n)) }
  const bound = at(boundField)
  const shown = displayFields.map(at)
  if (bound < 0 || shown.some((i) => i < 0)) return undefined
  return { ...rest, ...columnsOver(Math.max(bound, ...shown) + 1, bound, shown) }
}

const TYPE_SPECIFIC =['size', 'numberSize', 'precision', 'scale', 'decimalPlaces', 'allowZeroLength', 'textFormat', 'format', 'inputMask'] as const

export function defaultProps(type: FieldType): FieldProps {
  const base: FieldProps = { type, required: false, indexed: 'no', primaryKey: false }
  switch (type) {
    case 'autoNumber': return { ...base, primaryKey: true, indexed: 'yesNoDuplicates' }
    case 'shortText': return { ...base, size: 255, allowZeroLength: true }
    case 'number': return { ...base, numberSize: 'longInteger', decimalPlaces: 'auto', precision: 18, scale: 0 }
    case 'currency': return { ...base, decimalPlaces: 2 }
    default: return base
  }
}

/** A new field's props: the type's defaults with the client's default size (Text size, Number size). */
export function newFieldProps(type: FieldType, d: FieldDefaults): FieldProps {
  const p = defaultProps(type)
  return type === 'shortText' ? { ...p, size: d.textSize } : type === 'number' ? { ...p, numberSize: d.numberSize } : p
}

export function changeType(props: FieldProps, type: FieldType): FieldProps {
  const kept: Record<string, unknown> = { ...props }
  for (const k of TYPE_SPECIFIC) delete kept[k]
  const d = defaultProps(type)
  const specific = Object.fromEntries(TYPE_SPECIFIC.filter(k => k in d).map(k => [k, d[k]]))
  return { ...kept, ...specific, type } as FieldProps
}

export function isValidObjectName(name: string): boolean {
  if (name.length > 128) return false // 64 code points never take more than 128 UTF-16 units: no spread of a huge string
  const len = [...name].length
  // eslint-disable-next-line no-control-regex
  return len >= 1 && len <= 64 && !/^\s/.test(name) && !/[.!`[\]]/.test(name) && !/[\u0000-\u001f\u007f-\u009f]/.test(name)
    && !/\p{Cs}/u.test(name) // a lone surrogate: SQLite would store U+FFFD and the name could not be found again
}

/** The names SQLite answers a table's rowid to; a column of one of them takes that name from it. */
export const ROWID_NAMES = ['rowid', 'oid', '_rowid_']
/** The name the rowid of a table of these fields still answers to (a server table's temp copy keeps the server's column names,
 *  a Pervasive table's RowID among them); undefined when the three are taken. */
export const rowidName = (fields: readonly { name: string }[]): string | undefined => ROWID_NAMES.find(n => !fields.some(f => f.name.toLowerCase() === n))

export function isReservedName(name: string): boolean {
  return /^(bc_|bcx_|sqlite_)/.test(name.toLowerCase())
}

/** The metadata tables a SELECT may read (never write): not bc_resources / bc_attachments (blobs), not bcx_* nor sqlite_*. */
export const READABLE_SYSTEM_TABLES: readonly string[] = ['bc_meta', 'bc_tables', 'bc_fields', 'bc_relations', 'bc_objects', 'bc_sources', 'bc_links']
export const isReadableSystemTable = (name: string): boolean => READABLE_SYSTEM_TABLES.includes(name.toLowerCase())

/** Identifiant SQL entre guillemets doubles (seule façon d'insérer un nom dans du SQL). */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

/** Same object name for Access: case ignored, accents kept; compared in NFC (a decomposed é is the same é). */
export function sameName(a: string, b: string): boolean {
  return a === b || foldName(a) === foldName(b)
}

// The fold costs ~1 µs (ICU) and a report compares the same few names millions of times (fields, fonts): cached.
const folded = new Map<string, string>()
export function foldName(s: string): string {
  let f = folded.get(s)
  if (f === undefined) {
    if (folded.size >= 10000) folded.clear()   // ponytail: plain reset, never grows past 10,000 names
    folded.set(s, f = s.normalize('NFC').toLocaleLowerCase('und'))
  }
  return f
}

/** A field's expression is readable, and refers to no field (default value) or only to its own field (rule), as in Access. */
function validExpression(fd: FieldDef, prop: 'defaultValue' | 'validationRule'): true | { fn?: string } {
  const text = fd.props[prop]
  if (!text) return true
  try {
    const tree = parseCanonical(text, { criteria: prop === 'validationRule', functions: RULE_FUNCTION_TABLE })
    if (hasAggregate(tree) || hasMember(tree)) return {} // Sum, Count… need a group; a member has no value in a write
    const refs = fieldRefs(tree)
    return (prop === 'defaultValue' ? refs.length === 0 : refs.every(n => sameName(n, fd.name))) || {}
  } catch (e) {
    return unknownFn(e)
  }
}

/** A Calculated field's expression is readable and names only stored fields of the table: not itself, not another calculated one
 *  (no order to compute them in), no aggregate or member. */
function validCalculated(design: TableDesign, fd: FieldDef): true | { fn?: string } {
  try {
    const tree = parseCanonical(fd.props.calculated!, { functions: RULE_FUNCTION_TABLE })
    if (hasAggregate(tree) || hasMember(tree)) return {}
    return fieldRefs(tree).every(n => { const o = design.fields.find(x => sameName(x.name, n)); return !!o && o !== fd && !isCalculated(o.props) }) || {}
  } catch (e) {
    return unknownFn(e)
  }
}

/** The refusal of an expression that does not parse; an unknown function keeps its name. */
const unknownFn = (e: unknown): { fn?: string } => (e instanceof ExprSyntaxError && e.code === 'unknownFunction' && e.fn ? { fn: e.fn } : {})

/** The table's rule is readable and refers only to fields of the table: never another table, an aggregate or a function
 *  outside the catalogue (DCount… are unknown functions), as in Access. */
function validTableRule(design: TableDesign): true | { fn?: string } {
  if (!design.validationRule) return true
  try {
    const tree = parseCanonical(design.validationRule, { functions: RULE_FUNCTION_TABLE })
    return (!hasAggregate(tree) && !hasMember(tree) && fieldRefs(tree).every(n => design.fields.some(fd => sameName(fd.name, n)))) || {}
  } catch (e) {
    return unknownFn(e)
  }
}

/** The table's rule with each field renamed by `mapping` (source name -> new name) followed, all at once (a swap stays a swap).
 *  The rule names fields by their source names, as stored; unreadable: as is. */
export function renamedRule(rule: string, mapping: { name: string; sourceName: string | null }[]): string {
  const renamed = mapping.filter(m => m.sourceName !== null && m.sourceName !== m.name)
  if (!renamed.length) return rule
  try {
    return serialize(renameRefs(parseCanonical(rule), n => renamed.find(m => sameName(m.sourceName!, n))?.name))
  } catch {
    return rule
  }
}

/** Access's limits: 10 fields in an index, 32 indexes in a table. */
export const MAX_INDEX_FIELDS = 10
export const MAX_INDEXES = 32

/** The indexes with each field renamed by `mapping` (source name -> new name) followed, all at once (a swap stays a swap). */
export function renamedIndexes(indexes: IndexDef[], mapping: { name: string; sourceName: string | null }[]): IndexDef[] {
  const to = (n: string) => mapping.find(m => m.sourceName !== null && sameName(m.sourceName, n))?.name ?? n
  return indexes.map(ix => ({ ...ix, fields: ix.fields.map(x => ({ ...x, name: to(x.name) })) }))
}

/** Each index: a valid name of its own, 1 to 10 distinct fields of the table; at most 32 indexes (indexed fields counted). */
function validIndexes(design: TableDesign): boolean {
  const ixs = design.indexes ?? []
  if (!ixs.length) return true // a table made before the dialog (or by another tool) is never refused for its indexed fields
  const indexed = design.fields.filter(fd => fd.props.indexed !== 'no').length
  return ixs.length + indexed <= MAX_INDEXES && ixs.every((ix, i) => isValidObjectName(ix.name)
    && !ixs.slice(0, i).some(o => sameName(o.name, ix.name))
    && ix.fields.length >= 1 && ix.fields.length <= MAX_INDEX_FIELDS
    && ix.fields.every((x, j) => design.fields.some(fd => sameName(fd.name, x.name)) && !ix.fields.slice(0, j).some(o => sameName(o.name, x.name))))
}

export function validateDesign(design: TableDesign): DesignError[] {
  const errors: DesignError[] = []
  const nameErrors = (name: string, field?: string): void => {
    const code = name === '' ? 'nameEmpty' : !isValidObjectName(name) ? 'nameInvalid' : undefined
    if (code) errors.push(field === undefined ? { code } : { code, field })
  }
  nameErrors(design.name)
  // Réservé : tables seulement (une colonne ne peut pas entrer en collision avec une table système).
  if (isReservedName(design.name)) errors.push({ code: 'reservedName' })
  if (design.fields.length === 0) errors.push({ code: 'noFields' })
  if (design.fields.length > MAX_TABLE_FIELDS) errors.push({ code: 'tooManyFields' })
  const rule = validTableRule(design)
  if (rule !== true) errors.push({ code: 'invalidExpression', prop: 'validationRule', ...rule })
  if ([...design.validationText ?? ''].length > 255) errors.push({ code: 'validationTextSize' })
  if (!validIndexes(design)) errors.push({ code: 'invalidIndex' })

  const autoNumbers = design.fields.filter(x => x.props.type === 'autoNumber')
  if (autoNumbers.length > 1) errors.push({ code: 'autoNumberMultiple' })

  const seenNames = new Set<string>() // folded: a design of thousands of fields is checked in one pass
  design.fields.forEach((fd) => {
    const { name, props: p } = fd
    nameErrors(name, name)
    // Noms qui désignent le rowid en SQLite : une colonne ainsi nommée le masquerait.
    if (ROWID_NAMES.includes(name.toLowerCase())) errors.push({ code: 'reservedFieldName', field: name })
    if (seenNames.has(foldName(name))) errors.push({ code: 'nameDuplicate', field: name })
    seenNames.add(foldName(name))
    if (p.type === 'shortText' && !(Number.isInteger(p.size) && p.size! >= 1 && p.size! <= 255)) errors.push({ code: 'shortTextSize', field: name })
    if (p.type === 'number' && p.numberSize === 'decimal') {
      const { precision: pr, scale: sc } = p
      if (!(Number.isInteger(pr) && pr! >= 1 && pr! <= 28 && Number.isInteger(sc) && sc! >= 0 && sc! <= pr!)) errors.push({ code: 'decimalPrecision', field: name })
    }
    if (p.calculated) { const ok = validCalculated(design, fd); if (ok !== true) errors.push({ code: 'invalidExpression', field: name, prop: 'calculated', ...ok }) }
    for (const prop of ['defaultValue', 'validationRule'] as const) { const ok = validExpression(fd, prop); if (ok !== true) errors.push({ code: 'invalidExpression', field: name, prop, ...ok }) }
    if ([...p.validationText ?? ''].length > 255) errors.push({ code: 'validationTextSize', field: name })
    if (p.inputMask && MASK_TYPES.includes(p.type)) { try { parseMask(p.inputMask) } catch { errors.push({ code: 'invalidMask', field: name }) } }
    if (p.type === 'autoNumber' && (!p.primaryKey || design.fields.some(o => o !== fd && o.props.primaryKey))) errors.push({ code: 'autoNumberNotPrimaryKey', field: name })
  })
  return errors
}
