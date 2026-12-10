// Échanges (A6) : types partagés de l'export. Module pur : utilisé par le processus de données, le principal et le rendu.
import type { CompactResult, ExportAccdbResult, FieldFilter, SplitResult } from './api';
import type { CellInput } from './coerce';
import type { LocaleInfo } from './locale-format';
import { validSpec, type ImportField, type ImportPlan, type ImportSpec } from './import-text';
import type { RecordSourceRef, SortSpec } from './record-source';

export const EXPORT_DELIMITERS = [',', ';', '\t', '|'] as const;
export const EXPORT_QUALIFIERS = ['"', "'", ''] as const;
export const EXPORT_ENCODINGS = ['utf-8-bom', 'utf-8', 'windows-1252'] as const;

/** Limites d'une feuille Excel : lignes de données (l'en-tête prend la 1 048 576e) et caractères d'une cellule. */
export const MAX_EXCEL_ROWS = 1_048_575;
export const MAX_EXCEL_CELL = 32_767;
/** Taille maximale d'un classeur à importer (lu en entier en mémoire). */
export const MAX_EXCEL_BYTES = 100 * 1024 * 1024;

/** Un classeur lu par l'import : cellules en texte canonique (nombre à point décimal, dates ISO), d'où ce profil. */
export const EXCEL_SPEC: ImportSpec = {
  format: 'delimited', delimiter: ',', qualifier: '"', hasHeader: false, encoding: 'utf-8', dateOrder: 'YMD', dateSep: '-', timeSep: ':',
  fourDigitYears: true, leadingZeros: false, decimalSep: '.', thousandsSep: '', breaks: [], fields: [],
};
/** Aperçu d'une feuille (`rows` hors en-tête) ; `fields` : champs déduits, comme pour un fichier texte. */
export interface ExcelPreview {
  sheets: string[]; sheet: string; hasHeader: boolean; header: string[] | null; rows: string[][]; columns: number; fields: ImportField[];
}

/** Réglages d'un export en fichier texte (lignes terminées par CR LF, comme Access). */
export interface ExportTextSpec {
  delimiter: (typeof EXPORT_DELIMITERS)[number]; qualifier: (typeof EXPORT_QUALIFIERS)[number]; hasHeader: boolean;
  encoding: (typeof EXPORT_ENCODINGS)[number];
  /** A text a spreadsheet would run as a formula (= @, or + - followed by more than a number) is written with a leading apostrophe. Absent: off, as Access writes the text. */
  protectFormulas?: boolean;
}
/** Ce qu'on exporte : une source, avec ses paramètres, son tri et son filtre (ceux de la feuille de données) ; `where` : la condition
 *  WHERE d'ouverture d'un état (OpenReport, R8), pour que l'export de l'aperçu ait les mêmes lignes. */
export interface ExportSource { ref: RecordSourceRef; params?: Record<string, CellInput>; sort?: SortSpec[]; filter?: FieldFilter[]; where?: string;
  /** The columns to write (names, any case, in the source's own order); absent: all. Set by the web server from the report that lets the export out, never read from a browser. */
  columns?: string[] }
export interface ExportWarnings { unmappable: number; truncated: number; ambiguous: number;
  /** Characters left out because the format cannot hold them (XML 1.0: control characters). */ removed?: number;
  /** Somebody else wrote to the data while the pages were read: the file may mix records of before and after (the result box says so and offers to export again). */ changed?: true;
  /** dBASE: field names changed, times of day dropped, numbers rounded or left empty. */ renamed?: number; timesDropped?: number; rounded?: number }
/** `file`: where the export wrote (set by the main process once it is done). `stopped`: Cancel was pressed while it ran: nothing was left, the file already there is kept. */
export type ExportResult = { ok: true; rows: number; warnings: ExportWarnings; file?: string } | { ok: false; reason: 'cancelled' }
  | { ok: false; reason: 'tooManyRows'; limit: number } | { ok: false; reason: 'stopped' };

/** The end of an export whose page was reloaded while it ran: its result, or the error it ended with (a `bc:` code). */
export type LostExportResult = { result: ExportResult } | { error: string } | { ended: LostJobEnd };
/** The end of a Save As, a backup, Compact, Split or an Access export whose page was reloaded while it ran (null: cancelled; saveAs: the base itself says it). */
export type LostJobEnd =
  | { kind: 'saveAs' }
  | { kind: 'backup'; path: string }
  | { kind: 'compact'; result: CompactResult }
  | { kind: 'split'; result: SplitResult }
  | { kind: 'accdb'; result: ExportAccdbResult | null };

/** An export that is running (the status bar's box). `total` is null until the first page says how many records the source has. `file`: the full path. */
export interface ExportJob { id: string; object: string; file: string; done: number; total: number | null; cancelling: boolean; started: number;
  /** What runs (absent: an export). `cancellable`: Cancel undoes it (absent: true for an export); `blocking`: it has its own dialog, with the same bar and numbers. */
  kind?: JobKind; cancellable?: boolean; blocking?: boolean }
/** The long operations the status bar follows (batch 33): one text per kind (exchange.jobs.<kind>). */
export const JOB_KINDS = ['export', 'accdb', 'import', 'migrate', 'split', 'compact', 'repair', 'backup', 'saveAs', 'copyObjects', 'actionQuery', 'structure', 'open', 'refreshLinks', 'serve', 'print', 'query', 'read', 'write'] as const;
export type JobKind = (typeof JOB_KINDS)[number];
/** The jobs that take the window (a modal box while they run, as in Access): what writes a file or a copy of the base, and Compact and Split. The others
 *  (a query, a page, the preparation of a report, a link refresh…) only show in the status bar; the imports, Repair and the copy of objects have their own dialogs (`blocking`). */
const BOXED: readonly JobKind[] = ['export', 'accdb', 'saveAs', 'backup', 'compact', 'split'];
export const isBoxed = (j: Pick<ExportJob, 'kind' | 'blocking'>): boolean => j.blocking !== true && (j.kind === undefined || BOXED.includes(j.kind));

/** The export commands of External Data (F1, F5): the text and Excel files, Access's XML data format, an HTML table. */
export type ExportFormat = 'text' | 'excel' | 'xml' | 'html' | 'rtf' | 'pdf' | 'dbf' | 'merge';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['text', 'excel', 'xml', 'html', 'rtf', 'pdf', 'dbf', 'merge'];
/** The formats `exportMarkup` writes: besides Access's XML and an HTML table, the RTF table, the PDF of the table, the dBASE file and the Word mail merge data source (a tab-delimited text with a header). */
export type MarkupFormat = Exclude<ExportFormat, 'text' | 'excel'>;
/** A PDF is drawn page by page from an HTML table: above this many records the export is refused (Excel and text have no such limit). */
export const MAX_PDF_ROWS = 50_000;

/** A saved export (F4, Access's Saved Exports): a table or query, whole, and the format with its options; where to write the file
 *  is asked at each run (the main process only writes to a path chosen in its own dialog). Stored in the base's options. */
export interface SavedExport { format: ExportFormat; kind: 'table' | 'query'; name: string; spec?: ExportTextSpec; description?: string }
const validDescription = (d: unknown): { description?: string } => (typeof d === 'string' && d !== '' && [...d].length <= 255 ? { description: d } : {});
export const validSavedName = (n: unknown): n is string => typeof n === 'string' && n.trim() === n && n.length > 0 && [...n].length <= 64 && n !== '__proto__';
export function validSavedExport(v: unknown): SavedExport | null {
  if (v === null || typeof v !== 'object') return null;
  const s = v as Record<string, unknown>;
  if (!EXPORT_FORMATS.includes(s.format as ExportFormat) || (s.kind !== 'table' && s.kind !== 'query') || typeof s.name !== 'string' || s.name === '') return null;
  const spec = s.format === 'text' ? validExportSpec(s.spec) : null;
  if (s.format === 'text' && !spec) return null;
  return { format: s.format as ExportFormat, kind: s.kind, name: s.name, ...(spec ? { spec } : {}), ...validDescription(s.description) };
}

/** A saved import (Access's Saved Imports): a text, Excel or XML file's plan (specification and target); the file is asked again at
 *  each run (the main process only reads a path chosen in its own dialog). `sheet`: the Excel sheet. Stored in the base's options. */
export interface SavedImport { source: 'text' | 'excel' | 'xml'; plan: ImportPlan; sheet?: string; description?: string }
export function validSavedImport(v: unknown): SavedImport | null {
  if (v === null || typeof v !== 'object') return null;
  const s = v as Record<string, unknown>;
  const p = s.plan as Record<string, unknown> | null;
  const t = p?.target as Record<string, unknown> | null | undefined;
  const spec = validSpec(p?.spec);
  const name = (x: unknown): x is string => typeof x === 'string' && x !== '' && [...x].length <= 64;
  if (!['text', 'excel', 'xml'].includes(s.source as string) || !spec || !t || typeof t !== 'object' || !name(t.table)) return null;
  const sheet = s.source === 'text' ? {} : name(s.sheet) ? { sheet: s.sheet } : null;
  if (!sheet) return null;
  let target: ImportPlan['target'];
  if (t.kind === 'append') {
    if (!Array.isArray(t.mapping) || t.mapping.length > 255 || !t.mapping.every((m) => m === null || name(m))) return null;
    target = { kind: 'append', table: t.table, mapping: t.mapping as (string | null)[] };
  } else if (t.kind === 'new') {
    const k = t.primaryKey as Record<string, unknown> | null;
    if (!k || typeof k !== 'object') return null;
    if (k.kind === 'auto' || k.kind === 'none') target = { kind: 'new', table: t.table, primaryKey: { kind: k.kind } };
    else if (k.kind === 'field' && name(k.field)) target = { kind: 'new', table: t.table, primaryKey: { kind: 'field', field: k.field } };
    else return null;
  } else return null;
  return { source: s.source as SavedImport['source'], plan: { spec, target }, ...sheet, ...validDescription(s.description) };
}

/** ';' quand la région écrit la virgule décimale (le fichier s'ouvre alors correctement dans Excel), sinon ','. */
export function defaultExportSpec(info: LocaleInfo): ExportTextSpec {
  return { delimiter: info.decimalSep === ',' ? ';' : ',', qualifier: '"', hasHeader: true, encoding: 'utf-8-bom', protectFormulas: false };
}

export function validExportSpec(v: unknown): ExportTextSpec | null {
  if (v === null || typeof v !== 'object') return null;
  const s = v as Record<string, unknown>;
  const has = (list: readonly unknown[], x: unknown) => list.includes(x);
  if (!has(EXPORT_DELIMITERS, s.delimiter) || !has(EXPORT_QUALIFIERS, s.qualifier) || !has(EXPORT_ENCODINGS, s.encoding) || typeof s.hasHeader !== 'boolean') return null;
  return { delimiter: s.delimiter as ExportTextSpec['delimiter'], qualifier: s.qualifier as ExportTextSpec['qualifier'], hasHeader: s.hasHeader, encoding: s.encoding as ExportTextSpec['encoding'], ...(typeof s.protectFormulas === 'boolean' ? { protectFormulas: s.protectFormulas } : {}) };
}

/** Export › ODBC Database: a table or query written as a new table on a PostgreSQL or SQL Server server. `params`: the connector's (never a password).
 *  `replace`: an existing table of that name is dropped inside the same transaction (asked first: `nameExists`). */
export interface ServerExportRequest { kind: 'postgresql' | 'sqlserver'; params: unknown; schema: string; table: string; replace?: boolean }
export type ServerExportResult = { ok: true; rows: number; table: string; schema: string; server: string; skipped: string[]; file?: string }
  | { ok: false; reason: 'noSchema'; schema: string } | { ok: false; reason: 'nameExists'; name: string } | { ok: false; reason: 'nameTooLong'; names: string[] }
  | { ok: false; reason: 'noColumns' } | { ok: false; reason: 'stopped' }
  | { ok: false; reason: 'failed'; error: string /* a bc: message */; field?: string };
