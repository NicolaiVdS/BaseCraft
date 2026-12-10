// Copying objects from one BaseCraft database to another (External Data › Import › BaseCraft Database, right click › Export › BaseCraft Database,
// Paste between two windows): the lists the window shows, what the user picked, the options, and what was done. No text here: each line has a code.

export type CopyKind = 'table' | 'query' | 'form' | 'report' | 'macro' | 'module';
export const COPY_KINDS: readonly CopyKind[] = ['table', 'query', 'form', 'report', 'macro', 'module'];

/** What the window lists, one tab per kind. */
export interface CopyListing {
  tables: { name: string; rows: number | null; description?: string }[];
  queries: string[]; forms: string[]; reports: string[]; macros: string[]; modules: string[];
  /** Tables the window cannot offer: linked tables (they point to a file of the other computer) and tables BaseCraft cannot copy. */
  notOffered: { name: string; why: 'linked' | 'unsupported' }[];
  relations: number;
  pictures: number;
  /** The base is old: it was read through an upgraded copy, the file itself is not touched. */
  upgraded: boolean;
  fileName: string;
}

export type CopySelection = Record<'tables' | 'queries' | 'forms' | 'reports' | 'macros' | 'modules', string[]>;

export interface CopyOptions {
  /** The relationships between the tables copied. */
  relations: boolean;
  /** true: Definition and Data; false: Definition only. */
  data: boolean;
  /** Queries as queries, or run and kept as tables (only a select query without parameters). */
  queriesAs: 'queries' | 'tables';
  /** The groups of the Navigation Pane that hold copied objects. */
  groups: boolean;
}
export const DEFAULT_COPY_OPTIONS: CopyOptions = { relations: true, data: true, queriesAs: 'queries', groups: true };

/** What an object names that the target does not have. `inSource`: the source has it, the user can have it copied in the same go. */
export interface CopyNeed { object: { kind: CopyKind; name: string }; needs: { kind: CopyKind | 'picture'; name: string }; inSource: boolean }

export interface CopiedObject { kind: CopyKind; name: string; as: string; rows?: number }

export interface CopyLine {
  code: 'renamed' | 'tableUnsupported' | 'nameInvalid' | 'objectInvalid' | 'rowsRefused' | 'relationCopied' | 'relationSkipped' | 'needsMissing'
    | 'pictureCopied' | 'pictureRenamed' | 'pictureMissing' | 'themeCarried' | 'queryNotRun' | 'groupCopied' | 'notFound' | 'companion' | 'linkedNotCopied';
  kind?: string;
  name?: string;
  as?: string;
  detail?: string;
  n?: number;
}

export interface CopyResult { ok: true; copied: CopiedObject[]; lines: CopyLine[]; /** The target now holds macros, modules, action queries or events: its trust is decided again. */ activeContent: boolean }

export const emptySelection = (): CopySelection => ({ tables: [], queries: [], forms: [], reports: [], macros: [], modules: [] });
export const selectionKey: Record<CopyKind, keyof CopySelection> = { table: 'tables', query: 'queries', form: 'forms', report: 'reports', macro: 'macros', module: 'modules' };
export const selectionCount = (s: CopySelection): number => Object.values(s).reduce((n, l) => n + l.length, 0);
