// Source d'enregistrements d'une feuille de requête, d'un formulaire ou d'un état (contrat A3/A4/A5, section 1.2).
// Le socle sert `table` ; le lot A3 sert `query` et `sql` (src/main/query/source.ts) sans changer ces types.
import type { FieldFilter, Renumbered, RowRef, RowWriteResult, WriteConflict } from './api';
import type { CellInput, SqlValue } from './coerce';
import { sameName, type FieldProps, type FieldType } from './field-types';
import type { MultiValues } from './multi-values';
import type { TotalFn } from './sheet-layout';

/** Sort key; several keys sort by the first, then the next… */
export interface SortSpec { field: string; dir: 'asc' | 'desc' }

export type RecordSourceRef = { kind: 'table'; name: string } | { kind: 'query'; name: string } | { kind: 'sql'; sql: string /* canonique */ };
export interface SourceField { name: string; type: FieldType; props: FieldProps; origin?: { table: string; field: string };
  /** A multivalued field (an imported Access field): the column shows its values (`b; d`), which live in a table of their own; `keyAt`: where, in a row of the page asked with
   *  `multiKeys`, the parent's key is, one index per key field of `values.keys`. */
  multi?: { values: MultiValues; keyAt: number[] } }
/** A table written through an updatable source (B4 R1, R2). */
export interface SourceTable { table: string; role: 'key' | 'one'; readOnly: string[]; lookupBy: string[] /* output columns whose change looks this table up, chains included (R4) */ }
export interface SourceInfo { fields: SourceField[]; updatable: boolean; keyTable?: string;
  parameters: { name: string; type: FieldType | null; props?: FieldProps }[];
  tables?: SourceTable[] /* updatable query or sql sources; [0] = keyTable */
  /** A crosstab (B4 R11): its headings from its IN list, from the data, or still unknown (the data, with parameters not given:
   *  `fields` are its row columns only). */
  crosstab?: { headings: 'fixed' | 'data' | 'needsParameters' } }
export interface SourcePageRequest { offset: number; limit: number; maxBytes?: number /* the web server's cap on the bytes of the page (read-cap.ts): over it, bc:tooLarge */; sort?: SortSpec[]; filter?: FieldFilter[]; params?: Record<string, CellInput>;
  where?: string /* an opening's Where Condition: canonical expression over the source's output columns, no member; ANDed with filter */
  fresh?: boolean /* C6 R7: an open or a Requery: a pass-through runs again */
  aggregates?: { field: string; fn: TotalFn }[] /* totals over every row the filter keeps, in SourcePage.aggregates (not for a server source) */
  rowids?: RowRef[] /* only these rows, by the key table's rowid (a Data Entry form's own records); a source that cannot say: bc:invalidArgument */
  keysOnly?: true /* only the rowids, in the order and under the filter of the request (rows left empty); up to MAX_KEY_ROWS at once */
  count?: false /* the rows only, not counted (a query's datasheet counts once idle, as Access): total is then -1 */
  multiJson?: true /* a browser's datasheet: a multivalued column holds the list of its values as JSON, no key follows (a browser is never given the keys of what the query does not show) */
  multiKeys?: true /* a query's datasheet: a multivalued column holds the list of its values as JSON, and each row brings after its columns the keys they were read by (SourceField.multi.keyAt); else the values as text, `b; d` */
  byKey?: KeyedRead /* a table only: the rows whose `fields` hold one of the `keys` (the values of a multivalued field by their parent's key), in rowid order; total is then -1 */ }
/** A read by key: `keys[i]` holds the values of `fields`, in order. */
export interface KeyedRead { fields: string[]; keys: SqlValue[][] }
export interface SourcePage { rows: SqlValue[][]; rowids: (RowRef | null)[]; total: number /* -1: not counted (count: false, no count kept) */; columns?: string[] /* a crosstab: this page's column names (R14) */; aggregates?: (number | string | null)[] /* the request's, in order; null: no value */ }
/** A record saved through an updatable query or SQL source (B4 R2, R3). */
export interface SourceSaveRequest { rowid: RowRef | null /* key table rowid; null = new record */; values: Record<string, CellInput> /* by output column */
  expected?: Record<string, SqlValue> /* by output column: the record as read when editing began (C3 R8) */ }
export type SourceSaveResult = { ok: true; rowid: RowRef; table?: string /* the key table written, for the renumbering log */; renumbered?: Renumbered[]; values: Record<string, SqlValue> /* re-read columns of the plan's tables, by output column */ }
  | Extract<RowWriteResult, { errors: unknown }>   // errors[].field = output column; table set for a 'one' table
  | WriteConflict<Record<string, SqlValue>>;      // current: the plan tables' columns read back, by output column

/** A row of an outer join with no record of the key table is told by the first record it does have, "~<plan table>:<rowid>" (the page's rowid of
 *  it, Access edits such a row: its "one" tables are written, the key record made when a field of it is typed). */
export function keylessRow(r: RowRef | null | undefined): { at: number; rowid: number } | null {
  const m = typeof r === 'string' ? /^~(\d+):(\d+)$/.exec(r) : null;
  return m ? { at: Number(m[1]), rowid: Number(m[2]) } : null;
}

/** An output column the user may write (R2): its origin is in one of `tables` and not a read-only join field; without
 *  `tables`, A3's rule (its origin is in `keyTable`). Computed or unknown columns never. */
export function writableColumn(info: SourceInfo, name: string): boolean {
  const origin = info.fields.find((f) => sameName(f.name, name))?.origin;
  if (!info.updatable || !origin) return false;
  if (!info.tables) return info.keyTable !== undefined && sameName(origin.table, info.keyTable);
  const t = info.tables.find((x) => sameName(x.table, origin.table));
  return !!t && !t.readOnly.some((x) => sameName(x, origin.field));
}

/** AutoLookup after `column` changed (R4): the 'one' tables it links (`lookupBy`, chains included), every link column of
 *  those tables (sources.autoLookup looks a table up only when all of its link is sent), and their output columns (the only
 *  ones a lookup may show and replace). A link of a table that is not looked up is left out: in Lignes ⋈ Commandes ⋈ Clients,
 *  a change of Commandes.Client looks Clients up from it, not through the order (whose stored Client is the old one). Null
 *  when `column` links no table. */
export function lookupFor(info: SourceInfo, column: string): { links: string[]; columns: string[] } | null {
  const all = info.tables ?? [];
  const tables = all.filter((x) => x.lookupBy.some((c) => sameName(c, column)));
  if (!tables.length) return null;
  const upstream = all.filter((x) => !tables.includes(x)).flatMap((x) => x.lookupBy);
  const links: string[] = [];
  for (const c of tables.flatMap((x) => x.lookupBy)) if (!links.some((l) => sameName(l, c)) && !upstream.some((u) => sameName(u, c))) links.push(c);
  const columns = info.fields.filter((f) => f.origin && tables.some((x) => sameName(x.table, f.origin!.table))).map((f) => f.name);
  return { links, columns };
}

/** Une instruction SQL (une table « Selections » reste une table), sinon une table, puis une requête ; inconnu ou vide -> null. */
export function toSourceRef(text: string, tables: string[], queries: string[]): RecordSourceRef | null {
  const s = text.trim();
  if (!s) return null;
  if (/^\s*(SELECT|TRANSFORM|PARAMETERS)\b/i.test(s)) return { kind: 'sql', sql: s };
  const table = tables.find((x) => sameName(x, s));
  if (table) return { kind: 'table', name: table };
  const query = queries.find((x) => sameName(x, s));
  return query ? { kind: 'query', name: query } : null;
}
