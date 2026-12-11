// Vérification des arguments venus du rendu (entrée non fiable) et traduction des erreurs en codes `bc:`.
// Module pur, sans Electron : testé sous Node.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, posix, resolve, win32 } from 'node:path';
import { isLocalAbsolute } from './trust';
import { uncPath } from './links/network';
import { localTarget, thisMachine, type Machine } from './this-computer';
import type { ContentState, LinkPick } from '../shared/api';
import type { KeyedRead } from '../shared/record-source';
import {
  MAX_CRITERIA_CHARS, MAX_FILTERS, MAX_PRINT_HTML_CHARS, MAX_WHERE_CHARS, type FieldFilter, type NameChange, type ObjectKind, type PropertyItem, type PageRequest, type PrintRequest, type RowRef, type RecordSourceRef, type Relation, type RelationsLayout, type SaveTableRequest,
  type SourcePageRequest, type SourceSaveRequest, type QueryRef, type RunActionOptions, SETTING_KEYS, type AppSettings, type SettingKey, type LinkFileInfo,
} from '../shared/api';
import { AGGS, CHART_MAX_AXIS, CHART_MAX_VALUES, CHART_TYPES, DATE_GROUPS, type ChartSpec } from '../shared/chart/spec';
import type { ChartDataRequest } from '../shared/chart/query';
import type { DomainRequest } from '../shared/expr/domain';
import { parseWebApp, type WebApp } from '../shared/web-app';
import { isValidObjectName, MAX_INDEX_FIELDS, MAX_TWIPS, MAX_INDEXES } from '../shared/field-types';
import { PROPERTY_CATALOG } from '../shared/design/properties';
import { safeUrl } from '../shared/hyperlink';
import { parseSheetLayout, TOTAL_FNS, type SheetLayout, type TotalFn } from '../shared/sheet-layout';
import { checkedPicture } from './db/resources';
import { isResourceName } from '../shared/pictures';
import { isTheme, type Theme } from '../shared/design/theme';
import { pngSize } from '../shared/png';
import { cleanTitle, isValidIcon, MAX_APP_TITLE, type StartupOptions } from '../shared/startup';
import type { CellInput, SqlValue } from '../shared/coerce';
import { validExportSpec, validSavedExport, validSavedImport, type ServerExportRequest, type MarkupFormat, type ExportSource, type ExportTextSpec, type SavedExport, type SavedImport } from '../shared/exchange';
import { validFields, validSpec, type ImportField, type ImportPlan, type ImportSpec } from '../shared/import-text';
import { parseDataMacros, type DataMacros } from '../shared/macro/data-macro';
import { BaseFileError, FILE_EXTENSION, openFailureCode, pathTooLong } from './db/file-format';
import type { AccessStructureSource, BackEndPlan } from '../shared/access-import';
import { definitionJson, MAX_DEFINITION_CHARS } from './db/objects';
import { SETTING_CHECKS } from './settings';
import { CONNECTORS, isServerKind } from './connectors/registry';
import type { ServerKind } from './connectors/connector';
import type { MigrateRequest } from '../shared/migrate';
import { odbcParams } from './connectors/odbc/params';
import { MAX_ODBC, type OdbcRequest } from '../shared/odbc';

export { MAX_DEFINITION_CHARS };

import { emptySelection, type CopyOptions, type CopySelection } from '../shared/copy-objects';
export function bad(): never { throw new TypeError('bc:invalidArgument'); }

const isObj = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const isCell = (x: unknown) => x === null || typeof x === 'string' || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x));

export const str = (v: unknown): string => (typeof v === 'string' ? v : bad());

/** A string of at most `max` code points; the UTF-16 length is checked first (≤ 4 × max), so a huge string is refused
 *  before anything walks it. */
function boundedName(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length > max * 4) bad();
  let n = 0;
  for (const _ of v.normalize('NFC')) if (++n > max) bad(); // the core stores and counts names in NFC
  return v;
}
export const MAX_NAME_CHARS = 64;
export const MAX_LOOKUP_CHARS = 1024;
/** A name that CREATES or RENAMES a table, object, field or spec: at most 64 characters, as BaseCraft allows. */
export const nameArg = (v: unknown): string => boundedName(v, MAX_NAME_CHARS);
/** A name that LOOKS UP something that exists (table, object, field, sort or filter field, cell key, mapping source): at most
 *  1024 characters, so a table an external tool created with a long name stays readable (C8). */
export const lookupName = (v: unknown): string => boundedName(v, MAX_LOOKUP_CHARS);
export const uint = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : bad());
/** A row reference (C4 R4): a safe integer >= 0, or a connector token of 1..4096 characters. */
export const rowRef = (v: unknown): RowRef => (typeof v === 'string' && v.length >= 1 && v.length <= 4096 ? v : uint(v));
/** No length cap: a large local delete stays allowed. Array.from visits holes as undefined, so a sparse array is rejected. */
export const rowRefs = (v: unknown): RowRef[] => (Array.isArray(v) ? Array.from(v, rowRef) : bad());

/** An absolute path ending in the base extension (FILE_EXTENSION or RUNTIME_EXTENSION). A network share is allowed (bases live on shares); a device path (two separators, then a dot or a question mark) is not. */
export const basePath = (v: unknown): string =>
  typeof v === 'string' && isAbsolute(v) && /\.basecraftr?$/i.test(v) && !/^[\\/]{2}[.?][\\/]/.test(v) ? v : bad();

export function cells(v: unknown): Record<string, CellInput> {
  if (!isObj(v) || !Object.values(v).every(isCell)) bad();
  for (const k of Object.keys(v)) lookupName(k);
  return v as Record<string, CellInput>;
}

export function transactionOp(v: unknown): 'begin' | 'commit' | 'rollback' | 'end' { return v === 'begin' || v === 'commit' || v === 'rollback' || v === 'end' ? v : bad(); }

/** The records of `rows.insertMany`: at most MAX_INSERT_MANY, each as `cells` reads one. */
export const MAX_INSERT_MANY = 5000;
export function cellRows(v: unknown): Record<string, CellInput>[] {
  if (!Array.isArray(v) || v.length > MAX_INSERT_MANY) bad();
  return (v as unknown[]).map(cells);
}

/** The records of `rows.updateMany`: at most MAX_UPDATE_MANY, each a reference, its changes as `cells` reads them, its `expected` record as `rows.update` takes it. */
export const MAX_UPDATE_MANY = 1000;
export function updateItems(v: unknown): { rowid: RowRef; changes: Record<string, CellInput>; expected?: Record<string, SqlValue> }[] {
  if (!Array.isArray(v) || v.length > MAX_UPDATE_MANY) bad();
  return (v as unknown[]).map((x) => {
    if (!isObj(x)) return bad();
    const expected = expectedValues(x.expected);
    return { rowid: rowRef(x.rowid), changes: cells(x.changes), ...(expected ? { expected } : {}) };
  });
}

/** The BLOB bytes of one `expected` record, in all: the bound of clipboardText, the largest payload the renderer already sends
 *  (a record whose BLOBs pass it is refused bc:invalidArgument, as before C3 any larger clipboard text). */
export const MAX_EXPECTED_BYTES = 10 * 1024 * 1024;

/** C3 R8, the record as read when editing began: undefined → undefined; else a plain object of at most 1000 own keys
 *  (lookupName rule), values null | finite number | string (`SqlValue`) | Uint8Array (a BLOB, as readRows returns it: a linked
 *  SQLite table's; compared with `IS` byte for byte), at most MAX_EXPECTED_BYTES of BLOBs in all. */
export function expectedValues(v: unknown): Record<string, SqlValue> | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) bad();
  const keys = Object.keys(v);
  if (keys.length > 1000) bad();
  let bytes = 0;
  for (const k of keys) {
    lookupName(k);
    const x = v[k];
    if (x instanceof Uint8Array) { if ((bytes += x.byteLength) > MAX_EXPECTED_BYTES) bad(); continue; }
    if (!(x === null || typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x)))) bad();
  }
  return v as Record<string, SqlValue>;
}

/** C3 R9: the text Write Conflict › Copy to Clipboard puts there, at most 10 MB (UTF-16 code units). */
export const clipboardText = (v: unknown): string => (typeof v === 'string' && v.length <= 10 * 1024 * 1024 ? v : bad());

/** Home › Spelling on Windows: the words of one cell to check, at most 5000 strings of at most 100 characters. */
export const spellWords = (v: unknown): string[] => (Array.isArray(v) && v.length <= 5000 && v.every((w) => typeof w === 'string' && w.length <= 100) ? (v as string[]) : bad());

/** A hyperlink to open (D3): an http:, https: or mailto: URL; anything else is refused. Returns the normalised URL. */
export const hyperlinkUrl = (v: unknown): string => safeUrl(v) ?? bad();

/** An object's description (Properties dialog): null or at most 255 characters, as in Access. */
export const description = (v: unknown): string | null => (v === null ? null : boundedName(v, 255));

const OBJECT_KINDS: readonly string[] = ['query', 'form', 'report', 'macro', 'module'];
export const objectKind = (v: unknown): ObjectKind => (typeof v === 'string' && OBJECT_KINDS.includes(v) ? (v as ObjectKind) : bad());
export const objectKindOrAll = (v: unknown): ObjectKind | undefined => (v === undefined ? undefined : objectKind(v));

/** An object definition: a plain JSON object within the save limits (definitionJson), returned as JSON gives it back. */
export function definition(v: unknown, maxChars = MAX_DEFINITION_CHARS): unknown {
  const json = definitionJson(v, maxChars);
  return json === null ? bad() : (JSON.parse(json) as unknown);
}

/** A table's data macros (T2): a plain JSON object within the save limits; the macros' own checks (actions, expressions) are the session's. */
export function dataMacrosArg(v: unknown): DataMacros {
  return parseDataMacros(definition(v));
}

export function sourceRef(v: unknown): RecordSourceRef {
  if (!isObj(v)) bad();
  if (v.kind === 'table' || v.kind === 'query') return { kind: v.kind, name: lookupName(v.name) };
  if (v.kind === 'sql' && typeof v.sql === 'string' && v.sql.length <= MAX_SQL_CHARS) return { kind: 'sql', sql: v.sql };
  bad();
}

/** A domain function's call: the function, the three texts of its arguments (at most 4096 characters each), the locale; the data engine reads the texts and refuses what is not a column,
 *  a literal, an operator or a library function. */
const DOMAIN_NAMES = new Set(['DLookup', 'DCount', 'DSum', 'DAvg', 'DMin', 'DMax', 'DFirst', 'DLast', 'DStDev', 'DStDevP', 'DVar', 'DVarP']);
export function domainRequest(v: unknown): DomainRequest {
  if (!isObj(v) || typeof v.fn !== 'string' || !DOMAIN_NAMES.has(v.fn)) bad();
  const text = (x: unknown): string => (typeof x === 'string' && x.length <= 4096 ? x : bad());
  const r: DomainRequest = { fn: v.fn as string, expr: text(v.expr), domain: text(v.domain), criteria: v.criteria === null || v.criteria === undefined ? null : text(v.criteria) };
  if (typeof v.locale === 'string' && v.locale.length <= 35) r.locale = v.locale;
  if (v.params !== undefined) { if (!isObj(v.params) || !Object.values(v.params).every((x) => isCell(x) && (typeof x !== 'string' || x.length <= 4096))) bad(); r.params = v.params as DomainRequest['params']; }
  return r;
}

/** F4 charts.data: a strict spec (the reader of documents is lenient, this boundary is not), at most 8 axis fields, 1 legend, 16 values
 *  of at most 255 characters each, a known type, date grouping and aggregate; a link with as many values as fields. */
export function chartDataRequest(v: unknown): ChartDataRequest {
  if (!isObj(v) || !isObj(v.spec)) bad();
  const s = v.spec;
  const oneOf = <T extends string>(list: readonly T[], x: unknown): T => ((list as readonly unknown[]).includes(x) ? (x as T) : bad());
  const list = (x: unknown, max: number): unknown[] => (Array.isArray(x) && x.length <= max ? x : bad());
  const field = (x: unknown): string => { const n = boundedName(x, 255); return n === '' ? bad() : n; };
  const spec: ChartSpec = {
    type: oneOf(CHART_TYPES, s.type), source: s.source === null ? null : sourceRef(s.source),
    axis: list(s.axis, CHART_MAX_AXIS).map(field), dateGroup: oneOf(DATE_GROUPS, s.dateGroup),
    legend: s.legend === '' ? '' : field(s.legend),
    values: list(s.values, CHART_MAX_VALUES).map((x) => (isObj(x) ? { field: field(x.field), agg: oneOf(AGGS, x.agg) } : bad())),
  };
  const r: ChartDataRequest = { spec, source: sourceRef(v.source) };
  if (v.link !== undefined) {
    if (!isObj(v.link)) bad();
    const fields = list(v.link.fields, CHART_MAX_AXIS).map(field);
    const values = list(v.link.values, CHART_MAX_AXIS);
    if (values.length !== fields.length || !values.every((x) => isCell(x) && (typeof x !== 'string' || x.length <= 4096))) bad();
    r.link = { fields, values: values as CellInput[] };
  }
  if (v.params !== undefined) r.params = queryParams(v.params);
  return r;
}

export const MAX_PAGE_ROWS = 10_000;
/** The most rowids one keys-only page gives (numbers, not rows). */
export const MAX_KEY_ROWS = 250_000;
const MAX_SQL_CHARS = 1_048_576; // a query definition's SQL (definition.ts); Access stops at 64 000 characters
export const MAX_SORT_KEYS = 8;
const MAX_PARAMS = 100;
export { MAX_WHERE_CHARS };

/** A page of a record source: at most MAX_PAGE_ROWS rows, MAX_SORT_KEYS sort keys, MAX_FILTERS filters, MAX_PARAMS parameter
 *  values and a Where Condition of at most MAX_WHERE_CHARS characters. */
export function sourcePageRequest(v: unknown): SourcePageRequest {
  if (!isObj(v)) bad();
  const r: SourcePageRequest = { offset: uint(v.offset), limit: uint(v.limit) };
  if (v.keysOnly !== undefined) r.keysOnly = v.keysOnly === true ? true : bad();
  if (r.limit > (r.keysOnly ? MAX_KEY_ROWS : MAX_PAGE_ROWS)) bad();
  if (v.sort !== undefined) {
    if (!Array.isArray(v.sort) || v.sort.length > MAX_SORT_KEYS) bad();
    r.sort = Array.from(v.sort, (s) => (isObj(s) && (s.dir === 'asc' || s.dir === 'desc') ? { field: lookupName(s.field), dir: s.dir } : bad()));
  }
  if (v.filter !== undefined) r.filter = fieldFilters(v.filter);
  if (v.params !== undefined) r.params = queryParams(v.params);
  if (v.where !== undefined) r.where = typeof v.where === 'string' && v.where.length <= MAX_WHERE_CHARS ? v.where : bad();
  if (v.fresh !== undefined) r.fresh = typeof v.fresh === 'boolean' ? v.fresh : bad();
  if (v.count !== undefined) r.count = v.count === false ? false : bad();
  if (v.byKey !== undefined) r.byKey = keyedRead(v.byKey);
  if (v.multiKeys !== undefined) r.multiKeys = v.multiKeys === true ? true : bad();
  if (v.multiJson !== undefined) r.multiJson = v.multiJson === true ? true : bad();
  if (v.rowids !== undefined) r.rowids = Array.isArray(v.rowids) && v.rowids.length <= 500 && v.rowids.every((x) => Number.isInteger(x)) ? v.rowids as RowRef[] : bad();
  if (v.aggregates !== undefined) {
    if (!Array.isArray(v.aggregates) || v.aggregates.length > MAX_FIELDS) bad();
    r.aggregates = Array.from(v.aggregates, (a) => (isObj(a) && (TOTAL_FNS as readonly unknown[]).includes(a.fn) ? { field: lookupName(a.field), fn: a.fn as TotalFn } : bad()));
  }
  return r;
}

const MAX_KEYS = 1000, MAX_KEY_FIELDS = 8;
/** A read by key: 1 to MAX_KEY_FIELDS field names, at most MAX_KEYS keys of exactly that many text or number parts. */
function keyedRead(v: unknown): KeyedRead {
  if (!isObj(v) || !Array.isArray(v.fields) || v.fields.length < 1 || v.fields.length > MAX_KEY_FIELDS || !Array.isArray(v.keys) || v.keys.length > MAX_KEYS) bad();
  const fields = Array.from(v.fields as unknown[], lookupName), n = fields.length;
  const part = (x: unknown): SqlValue => (x === null || (typeof x === 'string' && x.length <= 4096) || (typeof x === 'number' && Number.isFinite(x)) ? x : bad());
  return { fields, keys: Array.from(v.keys as unknown[], (k) => (Array.isArray(k) && k.length === n ? Array.from(k as unknown[], part) : bad())) };
}

export function pageRequest(v: unknown): PageRequest {
  if (!isObj(v)) bad();
  const r: PageRequest = { offset: uint(v.offset), limit: uint(v.limit) };
  if (v.sort !== undefined) {
    const s = v.sort;
    if (!isObj(s) || (s.dir !== 'asc' && s.dir !== 'desc')) bad();
    r.sort = { field: lookupName(s.field), dir: s.dir };
  }
  if (v.filter !== undefined) r.filter = fieldFilters(v.filter);
  return r;
}

/** A datasheet filter: 0 to MAX_FILTERS {field, criteria} (only those cross); compileFilter checks names and criteria. */
export function fieldFilters(v: unknown): FieldFilter[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > MAX_FILTERS) bad();
  return Array.from(v, (x: unknown) => (isObj(x) && typeof x.criteria === 'string' && x.criteria.length <= MAX_CRITERIA_CHARS
    ? { field: lookupName(x.field), criteria: x.criteria } : bad()));
}

const fields = (v: unknown): string[] =>
  (Array.isArray(v) && v.length >= 1 && v.length <= 10 ? Array.from(v, lookupName) : bad());
export const bool = (v: unknown): boolean => (typeof v === 'boolean' ? v : bad());

/** A relation, field by field (only the known fields cross); saveRelation checks the names against the base. Its name creates
 *  or renames (nameArg; '' asks for a generated one); tables and fields are looked up (lookupName). */
export function relation(v: unknown): Relation {
  if (!isObj(v)) bad();
  const joinType = v.joinType === 1 || v.joinType === 2 || v.joinType === 3 ? v.joinType : bad();
  return {
    name: nameArg(v.name), parentTable: lookupName(v.parentTable), parentFields: fields(v.parentFields), childTable: lookupName(v.childTable),
    childFields: fields(v.childFields),
    enforce: bool(v.enforce), cascadeUpdate: bool(v.cascadeUpdate), cascadeDelete: bool(v.cascadeDelete), joinType,
  };
}

/** Column widths by field name: integers 1..MAX_TWIPS (own keys only: a field may be named "__proto__"). */
export function columnWidths(v: unknown): Record<string, number> {
  if (!isObj(v)) bad();
  const out: Record<string, number> = Object.create(null);
  for (const [k, w] of Object.entries(v)) {
    if (typeof w !== 'number' || !Number.isInteger(w) || w < 0 || w > MAX_TWIPS) bad(); // 0: the column is hidden (Access's convention)
    out[lookupName(k)] = w;
  }
  return out;
}

/** A datasheet layout: what `parseSheetLayout` accepts (the rest is left out). */
export function sheetLayoutArg(v: unknown): SheetLayout {
  if (!isObj(v)) bad();
  return parseSheetLayout(v);
}

/** Keyed by table name: a table may be named "__proto__" (IPC delivers it as an own key), so no prototype to set. */
export function relationsLayout(v: unknown): RelationsLayout {
  if (!isObj(v) || !isObj(v.tables)) bad();
  const tables: RelationsLayout['tables'] = Object.create(null);
  for (const [k, p] of Object.entries(v.tables)) {
    if (!isObj(p) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) bad();
    tables[lookupName(k)] = { x: p.x as number, y: p.y as number };
  }
  if (v.copies === undefined) return { tables };
  if (!isObj(v.copies)) bad();
  const copies: Record<string, string> = Object.create(null);
  for (const [k, t] of Object.entries(v.copies)) {
    if (typeof t !== 'string') bad();
    copies[lookupName(k)] = lookupName(t);
  }
  return { tables, copies };
}

const BOOLEAN_STARTUP_KEYS = ['showNavPane', 'runMode', 'statusBar', 'documentTabs', 'overlappingWindows', 'specialKeys', 'compactOnClose', 'datasheetDesign', 'fullMenus', 'shortcutMenus', 'iconForForms', 'frontEnd', 'dataFile', 'fourDigitYear', 'checkTruncatedNumbers', 'filterListIndexed', 'filterListNonIndexed', 'trackNameAutoCorrect', 'performNameAutoCorrect', 'logNameAutoCorrect', 'zoomDisabled', 'layoutView', 'filterListOdbc'] as const;
const STARTUP_KEYS = ['appTitle', 'appIcon', 'startupForm', 'ribbon', 'filterListMax', 'defaultZoom', ...BOOLEAN_STARTUP_KEYS];
/** A theme to save as the base default (F2). */
export function themeArg(v: unknown): Theme {
  if (!isTheme(v)) throw new TypeError('bc:invalidTheme');
  return v;
}

/** The name of a gallery image (F3). */
export function resourceNameArg(v: unknown): string {
  if (!isResourceName(v)) throw new TypeError('bc:invalidName');
  return v;
}

/** The names to read from the gallery: unknown ones are simply omitted from the answer. */
export function resourceNamesArg(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 100 || !v.every((n) => typeof n === 'string' && n.length <= 1030)) throw new TypeError('bc:invalidArgument');
  return v as string[];
}

/** A picture as a data URL (F3): bc:invalidPicture / bc:pictureTooLarge before main touches the base. */
export function pictureDataUrlArg(v: unknown): string {
  checkedPicture(v);
  return v as string;
}

/** Arguments of theme.applyToAll: a theme, a document kind, the names of the open documents. */
export function themeApplyArgs(t: unknown, kind: unknown, names: unknown): { theme: Theme; kind: 'form' | 'report'; names: string[] } {
  if (kind !== 'form' && kind !== 'report') throw new TypeError('bc:invalidArgument');
  if (!Array.isArray(names) || names.length > 1000 || !names.every((n) => typeof n === 'string' && n.length <= 1000)) throw new TypeError('bc:invalidArgument');
  return { theme: themeArg(t), kind, names: names as string[] };
}

/** The Navigation Pane options to save: a plain object; the main process re-reads it through readNavOptions. */
export function navOptionsArg(v: unknown): Record<string, unknown> {
  if (!isObj(v)) bad();
  return v;
}

/** The startup options to save: exactly the twenty-eight keys, each of its exact type, and already in the form readStartup reads back
 *  (a title that cleanTitle would change, an icon that is no PNG, a form that is no object name are refused, never repaired). */
export function startupOptions(v: unknown): StartupOptions {
  if (!isObj(v) || Object.keys(v).length !== STARTUP_KEYS.length || !STARTUP_KEYS.every((k) => Object.hasOwn(v, k))) bad();
  const { appTitle, appIcon, startupForm, ribbon } = v;
  if (typeof appTitle !== 'string' || appTitle.length > MAX_APP_TITLE * 2 || appTitle !== cleanTitle(appTitle)) bad(); // 255 code points never take more than 510 UTF-16 units
  if (typeof appIcon !== 'string' || (appIcon !== '' && !isValidIcon(appIcon))) bad();
  if (typeof startupForm !== 'string' || (startupForm !== '' && !isValidObjectName(startupForm))) bad();
  if (ribbon !== 'full' && ribbon !== 'simplified') bad();
  const filterListMax = v.filterListMax;
  if (typeof filterListMax !== 'number' || !Number.isInteger(filterListMax) || filterListMax < 0 || filterListMax > 32766) bad();
  const defaultZoom = v.defaultZoom;
  if (typeof defaultZoom !== 'number' || !Number.isInteger(defaultZoom) || defaultZoom < 25 || defaultZoom > 300) bad();
  const flags = {} as Record<(typeof BOOLEAN_STARTUP_KEYS)[number], boolean>;
  for (const k of BOOLEAN_STARTUP_KEYS) {
    const b = v[k];
    if (typeof b !== 'boolean') bad();
    flags[k] = b;
  }
  return { appTitle, appIcon, startupForm, ribbon, filterListMax, defaultZoom, ...flags };
}

/** The window icon the renderer re-encoded: null (BaseCraft's), or a Uint8Array of at most 1 MiB that starts as a PNG does (signature and IHDR chunk).
 *  Its size is checked where it is read (setWindowIcon: header first, then nativeImage). */
const MAX_ICON_BYTES = 1024 * 1024;
export function iconBytes(v: unknown): Uint8Array | null {
  if (v === null) return null;
  if (!(v instanceof Uint8Array) || v.byteLength > MAX_ICON_BYTES || pngSize(v) === null) bad();
  return v;
}

/** One workstation setting (app.setSetting): a key of SETTING_KEYS and a value that passes that key's own check (settings.ts). */
export function settingValue(k: unknown, v: unknown): [SettingKey, AppSettings[SettingKey]] {
  if (typeof k !== 'string' || !(SETTING_KEYS as readonly string[]).includes(k) || !SETTING_CHECKS[k as SettingKey](v)) bad();
  return [k as SettingKey, v as AppSettings[SettingKey]];
}

const MAX_FIELDS = 255; // as in Access; checked before a list is read (a sparse array claims billions of slots)
/** A Validation Rule: at most 2048 characters, as in Access. Its text (and a Validation Text, 255 code points as the UI) are
 *  strings: anything else would reach validateDesign and renamedRule as an untyped TypeError. */
export const MAX_RULE_CHARS = 2048;
function ruleProps(o: Record<string, unknown>): void {
  if (!(o.validationRule === undefined || (typeof o.validationRule === 'string' && o.validationRule.length <= MAX_RULE_CHARS))) bad();
  if (o.validationText !== undefined) boundedName(o.validationText, 255);
}

/**
 * Shape of a table save; createTable/alterTable validate the design itself and explain a bad name with a typed design error
 * (an empty name is nameEmpty, not bc:invalidArgument). Names here are only length caps, as statements: a name kept as it is
 * (the table's, or a field mapped from the same name) is a lookup (1024: an external table's long names stay); a new or
 * renamed one is limited to 64, a second defence behind the table designer's own check.
 */
export function saveRequest(v: unknown): SaveTableRequest {
  if (!isObj(v) || !(v.originalName === null || typeof v.originalName === 'string') || typeof v.allowDataLoss !== 'boolean'
    || !(v.acceptExistingViolations === undefined || typeof v.acceptExistingViolations === 'boolean')) bad();
  if (v.originalName !== null) lookupName(v.originalName);
  const d = v.design;
  if (!isObj(d) || typeof d.name !== 'string' || !(d.description === undefined || typeof d.description === 'string')
    || !(d.extra === undefined || isObj(d.extra)) || !Array.isArray(d.fields) || d.fields.length > MAX_FIELDS
    || !Array.isArray(v.mapping) || v.mapping.length > MAX_FIELDS) bad();
  if (d.name === v.originalName) lookupName(d.name); else nameArg(d.name);
  ruleProps(d);
  const kept = new Set<string>();
  for (const m of Array.from(v.mapping)) {
    if (!isObj(m) || typeof m.name !== 'string' || !(m.sourceName === null || typeof m.sourceName === 'string')) bad();
    if (m.sourceName !== null) lookupName(m.sourceName);
    if (m.sourceName === m.name) kept.add(m.name);
  }
  for (const x of Array.from(d.fields)) {
    if (!isObj(x) || typeof x.name !== 'string' || !isObj(x.props)) bad();
    ruleProps(x.props);
    if (kept.has(x.name)) lookupName(x.name); else nameArg(x.name);
  }
  // Indexes: shape and caps only (Access's 32 indexes of 10 fields); the core validates the names and fields.
  if (d.indexes !== undefined && (!Array.isArray(d.indexes) || d.indexes.length > MAX_INDEXES)) bad();
  for (const ix of Array.from((d.indexes ?? []) as unknown[])) {
    if (!isObj(ix) || typeof ix.name !== 'string' || typeof ix.unique !== 'boolean' || !Array.isArray(ix.fields) || ix.fields.length > MAX_INDEX_FIELDS) bad();
    lookupName(ix.name);
    for (const x of Array.from(ix.fields as unknown[])) {
      if (!isObj(x) || typeof x.name !== 'string' || typeof x.desc !== 'boolean') bad();
      lookupName(x.name);
    }
  }
  return v as unknown as SaveTableRequest;
}

const CHANGE_KINDS: readonly string[] = [...OBJECT_KINDS, 'table'];
const fieldRename = (v: unknown) => (isObj(v) ? { from: lookupName(v.from), to: nameArg(v.to) } : bad());
/** Name AutoCorrect's renames (O4 R10): at most 255 changes of at most 255 field renames each (a table save's fields). */
export function nameChanges(v: unknown): NameChange[] {
  if (!Array.isArray(v) || v.length > MAX_FIELDS) bad();
  return Array.from(v, (c): NameChange => {
    if (!isObj(c)) bad();
    if (c.k === 'object' && typeof c.kind === 'string' && CHANGE_KINDS.includes(c.kind)) {
      return { k: 'object', kind: c.kind as ObjectKind | 'table', from: lookupName(c.from), to: nameArg(c.to) };
    }
    if (c.k === 'fields' && Array.isArray(c.renames) && c.renames.length <= MAX_FIELDS) return { k: 'fields', table: lookupName(c.table), renames: Array.from(c.renames, fieldRename) };
    return bad();
  });
}

const DECIMAL_PLACES = PROPERTY_CATALOG.find((d) => d.name === 'DecimalPlaces')!.options!;   // 'auto', '0'…'15'
/** Property update options' items (O4 R12): at most 5000 controls to write; Decimal Places one of the control's values. */
export function propertyTargetsArg(v: unknown): PropertyItem[] {
  if (!Array.isArray(v) || v.length > 5000) bad();
  return Array.from(v, (x): PropertyItem => {
    if (!isObj(x) || (x.kind !== 'form' && x.kind !== 'report') || (x.prop !== 'Format' && x.prop !== 'DecimalPlaces')) return bad();
    if (x.prop === 'DecimalPlaces' && !DECIMAL_PLACES.includes(x.value as string)) return bad();
    return { kind: x.kind, name: lookupName(x.name), control: lookupName(x.control), prop: x.prop, value: boundedName(x.value, 255) };
  });
}

/** Sheet name of a workbook (Excel: 31 characters; a longer name is refused) or null. */
export function sheetOrNull(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v !== 'string' || v === '' || [...v].length > 31) bad();
  return v;
}
/** relations.list's options (C1): none, or `localOnly` (no linked file opened). */
export function relationsListOptions(v: unknown): { localOnly?: boolean } {
  if (v === undefined) return {};
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).some((k) => k !== 'localOnly')) bad();
  const { localOnly } = v as { localOnly?: unknown };
  return localOnly === undefined ? {} : { localOnly: bool(localOnly) };
}
export function boolOrNull(v: unknown): boolean | null {
  if (v !== null && typeof v !== 'boolean') bad();
  return v;
}

/**
 * File to import: only a path the main-side open dialog returned in this session (`chosen`), still an existing file.
 * Any size: a text file is read block by block (Excel and XML, read whole, have their own limit); a file over `maxBytes`, when given, rejects as bc:fileTooLarge.
 */
export function importPath(v: unknown, chosen: ReadonlySet<string>, maxBytes = Infinity): string {
  if (typeof v !== 'string' || !chosen.has(v) || !isAbsolute(v)) bad();
  let size: number;
  try {
    const st = statSync(v);
    if (!st.isFile()) bad();
    size = st.size;
  } catch {
    bad();
  }
  if (size > maxBytes) throw new Error('bc:fileTooLarge');
  return v;
}
/** A file to link (C1): as importPath (a path the link dialog returned, still an existing file), any size. The front-end itself
 *  is refused by the session (realpath), which answers `self`. */
export const linkPath = (v: unknown, chosen: ReadonlySet<string>): string => importPath(v, chosen);
/** An import report's text (E1): a string of at most 5,000,000 characters. */
export const reportBody = (v: unknown): string => (typeof v === 'string' && v.length <= 5_000_000 ? v : bad());
/** Where the exact structure comes from (E2): the file alone, Access, or an export folder; `dir` must be a folder `pickExport` returned. */
export function accessStructure(v: unknown, chosen: ReadonlySet<string>): AccessStructureSource | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'object' || v === null) bad();
  const { kind, dir } = v as { kind?: unknown; dir?: unknown };
  if (kind === 'file' || kind === 'access') return { kind };
  if (kind === 'folder' && typeof dir === 'string' && chosen.has(dir)) return { kind, dir };
  return bad();
}
/** Where the export folder is kept (E2): none, or a folder `pickExport` returned. */
export const exportKeepDir = (v: unknown, chosen: ReadonlySet<string>): string | undefined => (v === undefined ? undefined : typeof v === 'string' && chosen.has(v) ? v : bad());
/** Whether the saved queries come along (E3): absent or a boolean. */
export const exportQueries = (v: unknown): boolean | undefined => (v === undefined || typeof v === 'boolean' ? v : bad());
/** Whether the forms and reports come along (E4): the same rule. */
export const exportDesigns = exportQueries;
/** Whether the linked tables are relinked to their Access files: the same rule. */
export const exportRelink = exportQueries;
/** What becomes of the linked tables of an Access front-end: absent or a boolean (true: link them), or a plan. `located` holds paths
 *  links.pick returned (`chosen`), by the stored path they replace; `split` a path base.splitPick returned (`chosenSplit`). */
export function backEndPlan(v: unknown, chosen: ReadonlySet<string>, chosenSplit: ReadonlySet<string>): boolean | BackEndPlan | undefined {
  if (v === undefined || typeof v === 'boolean') return v;
  if (typeof v !== 'object' || v === null) return bad();
  const { mode, located, split } = v as { mode?: unknown; located?: unknown; split?: unknown };
  if (mode !== 'migrate' && mode !== 'link' && mode !== 'none') return bad();
  const out: BackEndPlan = { mode };
  if (located !== undefined) {
    if (typeof located !== 'object' || located === null || Array.isArray(located)) return bad();
    const entries = Object.entries(located as Record<string, unknown>);
    if (entries.length > 256) return bad();
    out.located = Object.fromEntries(entries.map(([stored, p]) => [stored.length <= 32767 ? stored : bad(), linkPath(p, chosen)]));
  }
  if (split !== undefined) out.split = splitPath(split, chosenSplit);
  return out;
}
/** Whether the macros and modules come along (E5): the same rule. */
export const exportMacros = exportQueries;
/** A default file name for a save dialog: a bare name (no folder), 1 to 255 characters. */
export const bareFileName = (v: unknown): string => (typeof v === 'string' && v.length >= 1 && v.length <= 255 && !/[\\/]/.test(v) ? v : bad());
/** The split's data file (C3 R13): as linkPath, a path its save dialog returned, absolute; it need not exist yet. */
export const splitPath = (v: unknown, chosen: ReadonlySet<string>): string => (typeof v === 'string' && chosen.has(v) && isAbsolute(v) ? v : bad());
/** The link dialog's first filter (C2 R10): none, or a source kind. */
export const linkKindOrUndefined = (v: unknown): LinkFileInfo['kind'] | 'text' | 'excel' | undefined =>
  v === undefined ? undefined : v === 'basecraft' || v === 'sqlite' || v === 'access' || v === 'text' || v === 'excel' ? v : bad();
/** The Access file to unlock (C2 R7): an absolute path of at most 32 767 UTF-16 units (Windows' long-path limit); the session
 *  then accepts only a source of the front-end or a picked file. */
export const unlockPath = (v: unknown): string => (typeof v === 'string' && v.length <= 32767 && isAbsolute(v) ? v : bad());
/** An Access password (C2 R7): 1 to 256 UTF-16 units. Never logged: a refusal names no value. */
export const accessPassword = (v: unknown): string => (typeof v === 'string' && v.length >= 1 && v.length <= 256 ? v : bad());
/** A server's credential key (C4 R10, `connector.key`): 1 to 1024 characters, `<scheme>://…`. Its password: accessPassword. */
export const serverKey = (v: unknown): string => (typeof v === 'string' && v.length <= 1024 && /^[a-z]+:\/\//.test(v) ? v : bad());
/** A server kind this BaseCraft has a connector for (C4 R1). */
export const serverKind = (v: unknown): ServerKind => (typeof v === 'string' && isServerKind(v) && CONNECTORS[v] ? v : bad());
/** A server's params as its connector reads them (`Connector.params`: never a password; bc:invalidArgument). */
/** C4: an ODBC login request: exactly one of a DSN and a connection string, bounded, no NUL; `writable` a boolean when given. */
export function odbcRequest(v: unknown): OdbcRequest {
  if (!isObj(v) || Object.keys(v).some((k) => !(k in MAX_ODBC) && k !== 'writable')) return bad();
  const out = {} as OdbcRequest;
  for (const [k, max] of Object.entries(MAX_ODBC) as [Exclude<keyof OdbcRequest, 'writable'>, number][]) {
    const x = v[k];
    if (typeof x !== 'string' || x.length > max || x.includes('\x00')) return bad();
    out[k] = x;
  }
  if (v.writable !== undefined && typeof v.writable !== 'boolean') return bad();
  if (v.writable) out.writable = true;
  return (out.dsn === '') === (out.connection.trim() === '') ? bad() : out;
}
/** A server's params as its connector reads them (ODBC's: its pure validator; its connector is main's, it needs the helper). */
export const serverParams = (kind: ServerKind, v: unknown): unknown => (kind === 'odbc' ? odbcParams(v) : CONNECTORS[kind]!.params(v));
/** Relink's kind (Change Source, the Linked Table Manager's Allow Changes): a kind with a connector here, or ODBC. */
export const relinkKind = (v: unknown): ServerKind => (v === 'odbc' ? 'odbc' : serverKind(v));
/** C7 R1: the migration wizard's run: a kind with a connector, its params as the connector reads them, a schema of 1 to 128
 *  characters (no other key). */
export function migrateRequest(v: unknown): MigrateRequest {
  if (v === null || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some((k) => !['kind', 'params', 'schema'].includes(k))) return bad();
  const { kind, params, schema } = v as Record<string, unknown>;
  const k = serverKind(kind);
  if (k === 'odbc') return bad(); // no migration into an ODBC source (capabilities.migrate)
  if (typeof schema !== 'string' || schema.length < 1 || schema.length > 128) return bad();
  return { kind: k, params: serverParams(k, params), schema };
}
/** Export › ODBC Database: the migration wizard's request (kind, params, schema) with the new table's name (1 to 128 characters) and whether an existing one may be replaced. */
export function serverExportRequest(v: unknown): ServerExportRequest {
  if (v === null || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some((k) => !['kind', 'params', 'schema', 'table', 'replace'].includes(k))) return bad();
  const { table, replace, ...rest } = v as Record<string, unknown>;
  if (typeof table !== 'string' || table.trim() === '' || table.length > 128 || (replace !== undefined && typeof replace !== 'boolean')) return bad();
  return { ...migrateRequest(rest), table: table.trim(), ...(replace === true ? { replace: true } : {}) };
}
/** A server login's user name (C4 R10): 1 to 256 UTF-16 units. */
export const loginUser = (v: unknown): string => (typeof v === 'string' && v.length >= 1 && v.length <= 256 ? v : bad());
/** Link names (C1): `min` (1; 0 for the Access import, E5) to 1000 names that look up something that exists. */
/** The tables of a file to link (0.9.1): 1 to 1000 pairs, the table's name in the file and the name it gets here. */
export const linkPicks = (v: unknown): LinkPick[] =>
  (Array.isArray(v) && v.length >= 1 && v.length <= 1000 ? Array.from(v, (x) => (isObj(x) ? { remote: lookupName(x.remote), name: lookupName(x.name) } : bad())) : bad());
/** What the copy window picked: the names of each kind (at most 1000 of each), whatever else is refused. */
export function copySelection(v: unknown): CopySelection {
  if (!isObj(v)) bad();
  const keys = ['tables', 'queries', 'forms', 'reports', 'macros', 'modules'] as const;
  const out = emptySelection();
  for (const k of keys) out[k] = v[k] === undefined ? [] : nameList(v[k], 0);
  if (Object.keys(v).some((k) => !(keys as readonly string[]).includes(k))) bad();
  return out;
}
export function copyOptions(v: unknown): CopyOptions {
  if (!isObj(v) || (v.queriesAs !== 'queries' && v.queriesAs !== 'tables')) bad();
  return { relations: bool(v.relations), data: bool(v.data), queriesAs: v.queriesAs, groups: bool(v.groups) };
}

export const nameList = (v: unknown, min = 1): string[] => (Array.isArray(v) && v.length >= min && v.length <= 1000 ? Array.from(v, lookupName) : bad());
export const importSpec = (v: unknown): ImportSpec => validSpec(v) ?? bad();
export const importSpecOrNull = (v: unknown): ImportSpec | null => (v === null ? null : importSpec(v));

/** The fields of a linked Excel sheet (an import's validator) and the file's columns they follow: null (by position) or one
 *  string per field (at most 255 entries of at most 255 characters). */
export function linkFields(v: unknown): ImportField[] { return validFields(v) ?? bad(); }
export function linkColumns(v: unknown, fields: ImportField[]): string[] | null {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length > 255 || v.length !== fields.length || !v.every((c) => typeof c === 'string' && [...c].length <= 255)) bad();
  return [...v] as string[];
}

/** Shape of an import plan; runImport checks the names against the base. */
export function importPlan(v: unknown): ImportPlan {
  if (!isObj(v) || !isObj(v.target)) bad();
  const spec = importSpec(v.spec);
  const t = v.target;
  const table = t.kind === 'new' ? nameArg(t.table) : lookupName(t.table);
  if (t.kind === 'new') {
    const pk = t.primaryKey;
    if (!isObj(pk)) bad();
    if (pk.kind === 'auto' || pk.kind === 'none') return { spec, target: { kind: 'new', table, primaryKey: { kind: pk.kind } } };
    if (pk.kind === 'field') return { spec, target: { kind: 'new', table, primaryKey: { kind: 'field', field: nameArg(pk.field) } } };
    bad();
  }
  if (t.kind !== 'append' || !Array.isArray(t.mapping) || t.mapping.length > 255) bad();
  const mapping = Array.from(t.mapping, (m) => (m === null ? m : lookupName(m)));
  return { spec, target: { kind: 'append', table, mapping } };
}

/** A report to print or export: html of at most 64 Mi characters, the report's name (1 to 1024 characters, C8 lookupName:
 *  a report an external tool named at length still prints; pdfFileName shortens the file proposed). */
export function printRequest(v: unknown): PrintRequest {
  if (!isObj(v) || typeof v.html !== 'string' || v.html.length > MAX_PRINT_HTML_CHARS || typeof v.landscape !== 'boolean' || v.name === '') bad();
  return { html: v.html, name: lookupName(v.name), landscape: v.landscape };
}

/** Opening/creating a base: BaseFileError → `bc:<code>`, with the file's path for the causes that name it (not found, in use, damaged, cannot be
 *  opened); a disk error is told by its cause (the file is not there, another program holds it); anything else is logged → `bc:cannotOpen`. */
export function bcError(e: unknown, path?: string): Error {
  // a path too long for Windows is the cause of a file that « is not there » or « cannot be opened »
  const named = (code: string, p: string | undefined) => { const c = (code === 'fileMissing' || code === 'cannotOpen') && pathTooLong(p) ? 'pathTooLong' : code; return new Error(p ? `bc:${c}|${p}` : `bc:${c}`); };
  if (e instanceof BaseFileError) return ['fileMissing', 'fileInUse', 'fileDenied', 'damaged', 'cannotOpen'].includes(e.code) ? named(e.code, e.path ?? path) : new Error(`bc:${e.code}`);
  if (e instanceof Error && e.message.startsWith('bc:')) return new Error(e.message); // bc:busy, bc:dataFileInUse|… (C3)
  const code = openFailureCode(e);
  if (code) return named(code, path);
  console.error(e);
  return named('cannotOpen', path);
}

/** An export's source (A6): a source ref and the datasheet's parameters, sort and filter, checked as a page request is. */
export function exportSource(v: unknown): ExportSource {
  if (!isObj(v)) bad();
  const { sort, filter, params, where } = sourcePageRequest({ offset: 0, limit: 0, sort: v.sort, filter: v.filter, params: v.params, where: v.where });
  return { ref: sourceRef(v.ref), ...(params ? { params } : {}), ...(sort ? { sort } : {}), ...(filter ? { filter } : {}), ...(where !== undefined ? { where } : {}) };
}
/** `name` as a file directly in `dir`: a name with a folder part, a drive or a stream is refused (what a file written for a stored name must satisfy). */
export function fileIn(dir: string, name: string): string {
  const p = join(dir, name);
  if (name === '' || name.includes(':') || dirname(resolve(p)) !== resolve(dir)) bad();
  return p;
}
/** `name` in `dir`, or "name (2).ext"... when the file exists (Save All and the command line never overwrite). */
export function freeName(dir: string, name: string): string {
  const ext = extname(name), stem = name.slice(0, name.length - ext.length);
  for (let i = 2, p = fileIn(dir, name); ; p = fileIn(dir, `${stem} (${i++})${ext}`)) if (!existsSync(p)) return p;
}
/** A file name with an extension (what a script may write: Attachment.save_to). */
export const NAMED_FILE = /[^\\/]\.[^.\\/ ]+$/;
/** E6b: the path an Excel export is written to with no dialog (ExportWithFormatting): a string, absolute, ending in .xlsx (any case). The folder's
 *  existence and "not the open base" are the handler's (they need the disk and the open base). */
export function excelOutputPath(v: unknown): string {
  if (typeof v !== 'string' || v.length > 1024 || v.includes('\0') || !isAbsolute(v) || !/[^\\/]\.xlsx$/i.test(v)) bad();
  return v;
}
/** macros-01: the path a text export is written to with no dialog (ImportExportText): a string, absolute, a .csv, .txt, .tsv or .tab file. */
export function textOutputPath(v: unknown): string {
  if (typeof v !== 'string' || v.length > 1024 || v.includes('\0') || !isAbsolute(v) || !/[^\\/]\.(csv|txt|tsv|tab)$/i.test(v)) bad();
  return v;
}
/** macros-01: the path of a file a macro reads with no dialog (the macro's import): a string, absolute, a text or workbook file. */
export function importReadPath(v: unknown): string {
  if (typeof v !== 'string' || v.length > 1024 || v.includes('\0') || !isAbsolute(v) || !/[^\\/]\.(csv|txt|tsv|tab|xlsx|xlsm)$/i.test(v)) bad();
  return v;
}
/** The main-side guard rails on a path a macro or a script writes to with no dialog (the Excel export, an attachment saved by Python), in this
 *  order: content enabled; a local absolute path (no device path), at most 1024 characters, a path `ext` accepts; on Windows a file name with no `:` (stream), no device name (con, nul, com1...), no trailing dot or
 *  space; a network path is allowed (the content being enabled is the owner's decision); not a protected file (the open base). Returns the
 *  normalised path. The folder's existence is the caller's (it needs the disk). */
/** « Show in folder » after an export: only a path this session exported AND that is a real file (an export to a server registers a `postgresql:<schema>.<table>`
 *  text as its file, which no file manager may be given). */
export const revealable = (p: unknown, exported: ReadonlySet<string>): p is string => typeof p === 'string' && exported.has(p) && isAbsolute(p) && existsSync(p);

/** The real path of `p`, which may not exist yet: the real path of its deepest existing part (short 8.3 names, links and junctions resolved) with
 *  the rest of the names after it. Only for the platform this process runs on (a test of another platform's paths compares text). */
export function realTarget(p: string, platform: NodeJS.Platform, via: { realpath?: (p: string) => string; machine?: Machine } = {}): string {
  if (platform !== process.platform) return p;
  const pp = platform === 'win32' ? win32 : posix, rest: string[] = [], realpath = via.realpath ?? realpathSync.native;
  let found = p;
  for (let q = p; ; q = pp.dirname(q)) {
    try { found = pp.join(realpath(q), ...rest.reverse()); break; } catch { /* not there yet */ }
    if (pp.dirname(q) === q) break;
    rest.push(pp.basename(q));
  }
  // a mapped drive (W:\) comes back as the share it maps (\STATION\Pro\...): a share of this computer is its folder, an administrative one is refused
  const unc = platform === 'win32' ? uncPath(found) : null;
  return unc === null ? found : localTarget(unc, via.machine ?? thisMachine()) ?? found;
}
/** Where a program or Office loads files from at its start, whatever the spelling of the path: the Startup folders of Windows (the user's and
 *  everyone's), Excel's XLSTART, Word's STARTUP, the add-in and template folders (Normal.dotm), the Office start folders of a machine. */
const START_FOLDER = /[\\/](?:start menu[\\/]programs[\\/]startup|microsoft[\\/](?:excel[\\/]xlstart|word[\\/]startup|addins|templates|outlook)|office\d*[\\/](?:xlstart|startup)|xlstart)(?:[\\/]|$)/i;
/** macOS and Linux: what the system starts or loads at login (launch agents and daemons, desktop autostart, the session's environment, systemd user units), the
 *  shell start files, the ssh settings. A short closed list: a name is judged whatever its case (a macOS volume ignores it). */
const LOGIN_PLACE = /[\\/](?:library[\\/]launch(?:agents|daemons)|\.config[\\/](?:autostart|environment\.d|systemd|fish|plasma-workspace)|\.local[\\/]bin|\.ssh|\.(?:bashrc|bash_profile|bash_login|bash_logout|bash_aliases|profile|zshrc|zshenv|zprofile|zlogin|zlogout|xprofile|xinitrc|xsessionrc|xsession|pam_environment|inputrc|gitconfig))(?:[\\/]|$)/i;
/** The application's own place for approvals when a machine has one (ProgramData\BaseCraft). */
const machineSettings = (env: NodeJS.ProcessEnv): string | undefined => (env.ProgramData ? join(env.ProgramData, 'BaseCraft') : undefined);

/** The main-side guard rails on a path a macro or a script writes to with no dialog: see `checkWriteTarget`. */
export function checkWriteTarget(path: string, o: { content: ContentState | undefined; protectedPaths: (string | undefined)[]; platform: NodeJS.Platform; protectedFolders?: (string | undefined)[]; env?: NodeJS.ProcessEnv; machine?: Machine; realpath?: (p: string) => string }, ext: RegExp): string {
  if (o.content !== 'enabled') throw new Error('bc:contentDisabled');
  const win = o.platform === 'win32', pp = win ? win32 : posix;
  if (typeof path !== 'string' || path.length > 1024 || !isLocalAbsolute(path, o.platform) || (win && /^[\\/](?![\\/])/.test(path)) || !ext.test(path)) throw new Error('bc:invalidArgument');
  const name = pp.basename(path);
  if (win && (name.includes(':') || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)$/i.test(name.split('.')[0].trim()) || /[. ]$/.test(name))) throw new Error('bc:invalidArgument');
  const norm = pp.normalize(path), key = (p: string) => (win || o.platform === 'darwin' ? pp.resolve(p).toLowerCase() : pp.resolve(p));
  if (win && /^[\\/](?![\\/])/.test(norm)) throw new Error('bc:invalidArgument');   // three backslashes normalise to a root-relative path
  // a name of this very computer (\\127.0.0.1\C$\..., \\localhost\share\...) is judged as the local folder it is; an administrative share (C$) is refused for any server
  const unc = win ? uncPath(norm) : null;
  const out = unc === null ? norm : localTarget(unc, o.machine ?? thisMachine()) ?? norm;
  // real paths, not the text: a short (8.3) name, a link or a junction leads to the same place (the target's deepest existing folder decides)
  const via = { realpath: o.realpath, machine: o.machine }, real = realTarget(out, o.platform, via), realKey = (p: string) => key(realTarget(p, o.platform, via));
  if (o.protectedPaths.some((p) => p && (key(p) === key(out) || realKey(p) === key(real)))) throw new Error('bc:invalidArgument');
  // not where a program is started from (the Startup folders of Windows, the start folders of Office), nor the application's own settings and approvals
  const under = (f: string) => key(out).startsWith(`${key(f)}${pp.sep}`) || key(real).startsWith(`${realKey(f)}${pp.sep}`);
  const folders = [...(o.protectedFolders ?? []), machineSettings(o.env ?? process.env)];
  if (START_FOLDER.test(out) || START_FOLDER.test(real) || LOGIN_PLACE.test(out) || LOGIN_PLACE.test(real) || folders.some((f) => f && under(f))) throw new Error('bc:invalidArgument');
  return out;
}
/** E6b (macro ExportWithFormatting): the same rules, the file ends in .xlsx (any case). */
export const checkExcelTarget = (path: string, o: Parameters<typeof checkWriteTarget>[1]): string => checkWriteTarget(path, o, /[^\\/]\.xlsx$/i);
export const exportSpec = (v: unknown): ExportTextSpec => validExportSpec(v) ?? bad();
export const markupFormat = (v: unknown): MarkupFormat => (v === 'xml' || v === 'html' || v === 'rtf' || v === 'pdf' || v === 'dbf' || v === 'merge' ? v : bad());
export const savedExport = (v: unknown): SavedExport => validSavedExport(v) ?? bad();
export const savedImport = (v: unknown): SavedImport => validSavedImport(v) ?? bad();

/** A3 action queries: a query or SQL ref (never a table), at most MAX_PARAMS parameter values, the run's two options. */
export const queryRef = (v: unknown): QueryRef => { const r = sourceRef(v); return r.kind === 'table' ? bad() : r; };
/** B4 sources.save: a query or SQL ref (never a table), a key rowid (null: a new record), values as cells(), expected values
 *  (C3 R8) as expectedValues(). */
export function sourceSaveRequest(r: unknown, q: unknown): [QueryRef, SourceSaveRequest] {
  if (!isObj(q)) bad();
  return [queryRef(r), { rowid: q.rowid === null ? null : rowRef(q.rowid) /* as rows.update */, values: cells(q.values), expected: expectedValues(q.expected) }];
}
/** B4 sources.autoLookup: a query or SQL ref (never a table), the link values as cells(). */
export const autoLookupRequest = (r: unknown, v: unknown): [QueryRef, Record<string, CellInput>] => [queryRef(r), cells(v)];
export function queryParams(v: unknown): Record<string, CellInput> {
  if (!isObj(v) || Object.keys(v).length > MAX_PARAMS) bad();
  return cells(v);
}
export function runActionOptions(v: unknown): RunActionOptions {
  if (!isObj(v)) bad();
  return { skipFailures: bool(v.skipFailures), replaceTable: bool(v.replaceTable) };
}

/** G2: the whitelist to publish, exactly as the strict reader of the server reads it (a refusal is bc:invalidArgument). */
export function webAppArg(v: unknown): WebApp {
  try { return parseWebApp(v); } catch { return bad(); }
}
