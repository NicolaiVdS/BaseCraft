// Contenu d'une zone de liste déroulante ou d'une zone de liste (module pur) : liste de valeurs ou table/requête lue par
// sources.describe/page, en LookupData d'A2 (colonnes visibles seulement, la première est le texte montré).
import type { LookupData } from '../../shared/api';
import { listItemText, listItemValue, type CellInput, type SqlValue } from '../../shared/coerce';
import type { ControlDef } from '../../shared/design/model';
import { DEFAULT_COLUMN_WIDTH, sameName, shownColumns, splitValueList, valueListRows } from '../../shared/field-types';
import { localeInfo } from '../../shared/locale-format';
import type { SourceField, SourceInfo } from '../../shared/record-source';
import { texts } from '../datasheet/cell-texts';
import { selectionCriteria } from '../datasheet/filter-model';
import { toSourceRef } from '../../shared/record-source';
import { fold } from '../shell/combobox-model';
export { listOptions, prefixMatch } from '../shell/combobox-model';   // shared with the datasheet's lookupEditor
import type { FormDataApi } from './record-controller';
import { prop } from './run-model';

/** Rows read after the first ones of a long list. */
export interface MoreRows { rows: LookupData['rows']; cells: SqlValue[][] }
export const LIST_MAX = 5000;   // as rows.lookup's LOOKUP_MAX
/** ponytail: another row of Continuous Forms draws this many list box rows from its value, not all (a list box taller than that
 *  shows blank below them there); virtualise the list box if that matters. */
export const LIST_PEEK = 40;
/** The rows [start, end[ a list box draws: all on the current record; on another row, at most LIST_PEEK, from its value. */
export function listWindow(count: number, row: number, other: boolean): [number, number] {
  if (!other) return [0, count];
  const start = Math.max(0, Math.min(row, count - LIST_PEEK));
  return [start, Math.min(count, start + LIST_PEEK)];
}

/** props.ColumnWidths '0;1417' -> [0, 1417] (integer twips, contract 1.4); absent or unreadable -> undefined. */
export function columnWidthsOf(c: ControlDef): number[] | undefined {
  const v = c.props.ColumnWidths;
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 ? [v] : undefined;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const parts = v.trim().replace(/;$/, '').split(';').map((x) => x.trim());
  return parts.every((x) => /^\d+$/.test(x)) ? parts.map(Number) : undefined;
}

const int = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : fallback);

/** The control's list: a value list as typed (its bound items converted as the bound field stores them), or the first Column
 *  Count fields of a table or query (at most LIST_MAX rows: truncated beyond). An unknown source or one that cannot be read
 *  gives no rows and its error; never throws. `askParams`: the values of a parameterized source (null: declined, no rows).
 *  `ctx.passThroughs`: pass-through queries, refused (C6 R9: never a list's source; reading one would run its text). */
export async function loadRowSource(c: ControlDef, bound: SourceField | null, api: Pick<FormDataApi, 'describe' | 'page'>,
  ctx: { locale: string; lang: 'fr' | 'en'; fourDigitYear?: boolean; tables: string[]; queries: string[]; passThroughs?: string[] },
  askParams?: (p: SourceInfo['parameters']) => Promise<Record<string, CellInput> | null>): Promise<{ data: LookupData; truncated: boolean; cells: SqlValue[][]; error?: unknown; check?: (text: string) => Promise<{ value: SqlValue } | null>;
  more?: () => Promise<MoreRows & { done: boolean }>; byValue?: (v: SqlValue) => Promise<MoreRows> }> {
  const count = int(prop(c, 'ColumnCount'), 1);
  const b = int(prop(c, 'BoundColumn'), 1) - 1;
  const cw = columnWidthsOf(c);
  const shown = shownColumns(cw, count);
  const widths = shown.map((i) => cw?.[i] ?? DEFAULT_COLUMN_WIDTH);
  const source = String(prop(c, 'RowSource') ?? '');
  const withHeads = prop(c, 'ColumnHeads') === true;
  const empty = (error?: unknown) => ({ data: { rows: [], widths }, truncated: false, cells: [], ...(error === undefined ? {} : { error }) });
  if (prop(c, 'RowSourceType') === 'valueList') {
    const info = localeInfo(ctx.locale);
    const list = valueListRows({ values: splitValueList(source), columnCount: count, columnHeads: withHeads });
    const rows = list.rows.map((r) => ({
      value: r[b] === undefined ? null : bound ? listItemValue(bound, r[b]) : r[b],
      display: shown.map((i) => (i === b && bound ? listItemText(bound.type, r[i] ?? '', info) : r[i] ?? '')),
    }));
    return { data: { rows, widths, ...(list.heads ? { heads: shown.map((i) => list.heads![i] ?? '') } : {}) }, truncated: false, cells: list.rows.map((r) => r.slice(0, count)) };
  }
  if (source.trim() === '') return empty();
  const ref = toSourceRef(source, ctx.tables, ctx.queries);
  if (!ref) return empty(new Error(`bc:notFound ${source}`));
  if (ref.kind === 'query' && ctx.passThroughs?.some((n) => sameName(n, ref.name))) return empty(new Error(`bc:queryBind|passThroughAsSource|${ref.name}`));
  try {
    const info = await api.describe(ref);
    const params = info.parameters.length && askParams ? await askParams(info.parameters) : undefined;
    if (params === null) return empty();
    const page = await api.page(ref, { offset: 0, limit: LIST_MAX, ...(params && { params }) });
    const cols = info.fields.slice(0, count);
    const rows = page.rows.map((r) => ({
      value: r[b] ?? null,
      display: shown.map((i) => (cols[i] ? texts(cols[i], r[i] ?? null, ctx)[0] : '')),
    }));
    const heads = withHeads ? { heads: shown.map((i) => (cols[i] ? cols[i].props.caption || cols[i].name : '')) } : {};   // as rows.lookup
    const truncated = page.total > LIST_MAX, shownCol = cols[shown[0] ?? 0];
    // a list cut at LIST_MAX rows: the check of a text not in the rows read asks the source itself (Limit To List must not refuse a valid value beyond them)
    const check = truncated && shownCol
      ? async (text: string): Promise<{ value: SqlValue } | null> => {
        const row = (await api.page(ref, { offset: 0, limit: 1, filter: [{ field: shownCol.name, criteria: selectionCriteria('equals', shownCol, text) }], ...(params && { params }) })).rows[0];
        return row ? { value: row[b] ?? null } : null;
      }
      : undefined;
    // beyond the first LIST_MAX rows: the next ones as one scrolls (`more`), the row of a value stored or picked beyond them (`byValue`)
    let loaded = page.rows.length;
    const asRows = (rs: SqlValue[][]) => ({
      rows: rs.map((r) => ({ value: r[b] ?? null, display: shown.map((i) => (cols[i] ? texts(cols[i], r[i] ?? null, ctx)[0] : '')) })),
      cells: rs.map((r) => r.slice(0, count)),
    });
    const more = truncated
      ? async () => {
        const next = await api.page(ref, { offset: loaded, limit: LIST_MAX, ...(params && { params }) });
        loaded += next.rows.length;
        return { ...asRows(next.rows), done: next.rows.length === 0 || loaded >= next.total };
      }
      : undefined;
    const boundCol = cols[b];
    const byValue = truncated && boundCol
      ? async (v: SqlValue) => {
        const hit = (await api.page(ref, { offset: 0, limit: 1, filter: [{ field: boundCol.name, criteria: selectionCriteria('equals', boundCol, String(v)) }], ...(params && { params }) })).rows;
        return asRows(hit);
      }
      : undefined;
    return { data: { rows, widths, ...heads }, truncated, cells: page.rows.map((r) => r.slice(0, count)), ...(check ? { check } : {}), ...(more ? { more } : {}), ...(byValue ? { byValue } : {}) };
  } catch (e) {
    return empty(e);
  }
}

/** The first row whose shown text is `text`, case and accents ignored (Access); -1. */
export function rowOfText(data: LookupData, text: string): number {
  return data.rows.findIndex((r) => fold(r.display[0] ?? '') === fold(text));
}

const indexes = new WeakMap<LookupData, Map<CellInput, number>>();
/** Each bound value's first row, built once per list read. */
function indexOf(data: LookupData): Map<CellInput, number> {
  let m = indexes.get(data);
  if (!m) {
    m = new Map();
    data.rows.forEach((r, i) => { if (r.value !== null && !m!.has(r.value)) m!.set(r.value, i); });
    indexes.set(data, m);
  }
  return m;
}

/** The row an entry stands for: its bound value as stored (looked up at once), else as its edit text (`editOf`); -1 (blank included). */
export function rowOfValue(data: LookupData, input: CellInput, editOf: (v: SqlValue) => string): number {
  if (input === null || input === '') return -1;
  return indexOf(data).get(input) ?? data.rows.findIndex((r) => r.value !== null && editOf(r.value) === String(input));
}

/** Limit To List: whether an entry is in no row. A text typed (`typed`, still the entry) is compared with the shown texts, as
 *  Access does (typing a hidden bound N° is not in the list); a value written by a row pick, or stored, with the bound values.
 *  Blank is always allowed. */
export function outOfList(data: LookupData, input: CellInput, typed: string | undefined, editOf: (v: SqlValue) => string): boolean {
  if (input === null || input === '') return false;
  return typed !== undefined && typed === input ? rowOfText(data, typed) < 0 : rowOfValue(data, input, editOf) < 0;
}
