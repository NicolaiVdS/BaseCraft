// What Repair tells about a damaged base (main process, command line and the report window share it): per table the rows saved and
// the rows lost, the objects lost, the rest as notes. Nothing here is text: each line has a code and its values, written in the
// interface language by the caller (i18n `repair.entry.<code>`), and in English by `plainEntry` where no catalog is at hand.

/** Rows of a table whose row numbers could not be read: `from` to `to` (null: to the end of the table). The number of rows in it is unknown. */
export interface LostRange { from: number; to: number | null }

export interface RepairTable {
  name: string;
  saved: number;
  /** The row numbers that could not be read (a whole page or more at a time). */
  lostRanges: LostRange[];
  /** Rows lost that could be told one by one (a row whose long text or picture is unreadable): their row numbers, at most 200. */
  lostRows: number[];
  /** The number of rows lost when an intact index tells it; null: not known (at most the size of the ranges). */
  lostCount: number | null;
  /** Rows read but refused by the new table (a value its rules do not accept). */
  refused: number;
  /** The rows read that do not fit the table (a page of another table, a type the column cannot hold, a rule), with their content: at most 200. */
  rejected: { rowid: number; content: string; why: string }[];
  /** Rows saved whose long text holds what a damaged page leaves (zeros, unreadable characters): their row numbers, at most 200. */
  suspect: number[];
  /** The table could not be read at all, or not found: nothing of it was saved. */
  unreadable: boolean;
}

export type LostKind = 'query' | 'form' | 'report' | 'macro' | 'module' | 'picture' | 'attachment' | 'table' | 'relation' | 'link' | 'source';
export interface LostObject { kind: LostKind; name: string | null; /** how many rows of the system table could not be read, when no name is known */ n?: number }

export interface RepairNote {
  code: 'headerRebuilt' | 'schemaScanned' | 'tableFromDesign' | 'tableNotLocated' | 'indexNotRebuilt' | 'orphans' | 'attachmentsEmptied' | 'metaLost' | 'designRebuilt' | 'relationDowngraded' | 'journalRolledBack' | 'journalIgnored' | 'walRecovered' | 'typesMayChange' | 'sourceCheck';
  table?: string;
  detail?: string;
  n?: number;
}

export interface RepairReport {
  /** Nothing is missing: every table, row, object and picture was read. Only then may the result be called repaired. */
  complete: boolean;
  /** Some data could not be read and is lost. */
  dataLost: boolean;
  /** Nothing is lost, but parts of the file (header, schema, designs, journal) were rebuilt or rolled back: listed. */
  rebuilt: boolean;
  tables: RepairTable[];
  objectsSaved: number;
  picturesSaved: number;
  lost: LostObject[];
  notes: RepairNote[];
  /** The damaged file's size, the new file's size. */
  sizeBefore: number;
  sizeAfter: number;
}

export interface RepairResult { target: string; report: RepairReport }

/** One line of the report window and of the « Recovery Errors » table. */
export interface RecoveryEntry { code: string; kind: string; name: string; params: Record<string, string | number> }

const range = (r: LostRange): string => (r.to === null ? `${r.from}…` : r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`);

/** Every loss and every note as an entry: the table's rows (with the ranges), the objects, the notes. Tables with nothing lost give none. */
export function recoveryEntries(r: RepairReport): RecoveryEntry[] {
  const out: RecoveryEntry[] = [];
  for (const t of r.tables) {
    if (t.unreadable) out.push({ code: 'tableUnreadable', kind: 'table', name: t.name, params: {} });
    if (t.lostRanges.length || t.lostRows.length || t.lostCount) {
      const where = [...t.lostRanges.map(range), ...t.lostRows.slice(0, 20).map(String)].slice(0, 12).join(', ');
      out.push({ code: t.lostCount !== null ? 'rowsLost' : 'rowsLostRange', kind: 'table', name: t.name, params: { count: t.lostCount ?? 0, where, saved: t.saved } });
    }
    if (t.refused) out.push({ code: 'rowsRefused', kind: 'table', name: t.name, params: { count: t.refused } });
    for (const x of t.rejected) out.push({ code: 'rowRejected', kind: 'table', name: t.name, params: { n: x.rowid, detail: x.content, why: x.why } });
    if (t.suspect.length) out.push({ code: 'rowsSuspect', kind: 'table', name: t.name, params: { count: t.suspect.length, where: t.suspect.slice(0, 12).join(', ') } });
  }
  for (const o of r.lost) out.push({ code: o.name === null ? 'objectsLost' : 'objectLost', kind: o.kind, name: o.name ?? '', params: { count: o.n ?? 1 } });
  for (const n of r.notes) out.push({ code: n.code, kind: 'note', name: n.table ?? '', params: { detail: n.detail ?? '', n: n.n ?? 0 } });
  return out;
}

/** English wording, for the places with no catalog (the Recovery Errors table of a file repaired by a script). */
export function plainEntry(e: RecoveryEntry): string {
  const p = e.params;
  switch (e.code) {
    case 'tableUnreadable': return 'The table could not be read: none of its rows was saved.';
    case 'rowsLost': return `${p.count} row(s) lost (row numbers ${p.where}); ${p.saved} saved.`;
    case 'rowsLostRange': return `Some rows were lost: row numbers ${p.where} (their number is not known); ${p.saved} saved.`;
    case 'rowsSuspect': return `${p.count} row(s) were saved with a value that looks damaged (row numbers ${p.where}).`;
    case 'rowRejected': return `Row ${p.n} does not fit the table (${p.why}) and was not saved. Content: ${p.detail}`;
    case 'journalRolledBack': return 'A journal of unfinished changes was found beside the file: those changes were rolled back on the copy.';
    case 'journalIgnored': return `A ${p.detail} was found beside the file but does not belong to it or is damaged: it was ignored, some values may not be the last committed ones.`;
    case 'walRecovered': return 'A write-ahead log was found beside the file and was applied on the copy.';
    case 'typesMayChange': return 'The design of some tables was lost: their column types were guessed and may have changed.';
    case 'sourceCheck': return "The damaged file's own integrity check lists problems; rows read from damaged areas cannot be told from the table's own where no index can check them.";
    case 'rowsRefused': return `${p.count} row(s) read but refused by the table's rules.`;
    case 'objectLost': return `The ${e.kind} could not be read.`;
    case 'objectsLost': return `${p.count} ${e.kind}(s) could not be read; their names are lost.`;
    case 'headerRebuilt': return 'The header of the file was rebuilt.';
    case 'schemaScanned': return 'The list of tables was read by scanning the file.';
    case 'tableFromDesign': return 'The table was made again from the design stored in the base.';
    case 'tableNotLocated': return 'The table could not be found in the file: nothing of it was saved.';
    case 'indexNotRebuilt': return `The index could not be made again: ${p.detail}`;
    case 'orphans': return `${p.n} row(s) refer to a row that was lost (${p.detail}).`;
    case 'attachmentsEmptied': return `${p.n} cell(s) pointed to files that were lost: emptied.`;
    case 'metaLost': return 'Properties of the base were lost and are back to their defaults.';
    case 'relationDowngraded': return `A relation lost its referential integrity (the key of the table was not found): ${p.detail}`;
    case 'designRebuilt': return `${p.n} field description(s) were rebuilt from the table.`;
    default: return e.code;
  }
}

/** The sentence of an entry in a catalog's `repair` group: `{{name}}`, `{{kind}}` (its translated word) and the entry's own values filled in. */
export function describeEntry(c: { entry: Record<string, string>; kind: Record<string, string> }, e: RecoveryEntry): string {
  const text = c.entry[e.code] ?? plainEntry(e);
  const values: Record<string, string | number> = { name: e.name, kind: c.kind[e.kind] ?? e.kind, ...e.params };
  return text.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
