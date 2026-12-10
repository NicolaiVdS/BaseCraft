// What a paste does in a datasheet (pure): where the rows of the clipboard go and which text each field gets. As Access:
// rows from a spreadsheet or from a datasheet's copy go over the records from the current cell down, the rows past the last
// record are added, the new record's row and Paste Append add them all; the fields are matched by position, or by name when the
// first row holds the names of the fields (records copied with their selectors); a single value fills the selected cells.
import { NO_TOKENS, YES_TOKENS, type CellInput, type SqlValue } from '../../shared/coerce';
import type { FieldType } from '../../shared/field-types';

export interface PasteField { name: string; caption: string }

/** The table's field of each column when the first row holds names of fields (case ignored, name or caption), else null. Every
 *  non-empty heading must be a field, each once, with two rows at least (the headings and a record). -1: a column to ignore. */
export function headerColumns(matrix: readonly (readonly string[])[], fields: readonly PasteField[]): number[] | null {
  if (matrix.length < 2) return null;
  const used = new Set<number>();
  let named = 0;
  const map = matrix[0]!.map((h) => {
    const s = h.trim().toLowerCase();
    if (s === '') return -1;
    const k = fields.findIndex((f, i) => !used.has(i) && (f.name.toLowerCase() === s || f.caption.toLowerCase() === s));
    if (k < 0) { named = -Infinity; return -1; }
    used.add(k);
    named++;
    return k;
  });
  return named > 0 ? map : null;
}

export interface PasteTarget {
  mode: 'cells' | 'append';
  shown: readonly number[];      // the fields shown, left to right (a hidden field is no column of the paste)
  col: number; row: number;      // the current cell: its field and its row (the row of the new record: `count`)
  count: number;                 // the saved records
  /** The selected cells (fields, rows), when more than one: a single value fills them. */
  range?: { cols: readonly number[]; row: number; rows: number };
}
export interface PasteOp { row: number | null /* null: a new record */; values: [field: number, text: string][] }
export interface PastePlan { ops: PasteOp[]; byName: boolean }

export function planPaste(matrix: readonly (readonly string[])[], fields: readonly PasteField[], t: PasteTarget): PastePlan {
  const head = t.mode === 'append' || matrix.length > 1 ? headerColumns(matrix, fields) : null;
  const data = head ? matrix.slice(1) : matrix;
  if (!data.length) return { ops: [], byName: !!head };
  if (!head && t.mode === 'cells' && t.range && data.length === 1 && data[0]!.length === 1) {
    // one value over several selected cells: each gets it
    const v = data[0]![0]!;
    return { byName: false, ops: Array.from({ length: Math.min(t.range.rows, Math.max(0, t.count - t.range.row)) }, (_, i) => ({ row: t.range!.row + i, values: t.range!.cols.map((c): [number, string] => [c, v]) })) };
  }
  const start = head || t.mode === 'append' ? 0 : Math.max(0, t.shown.indexOf(t.col));
  const fieldOf = (j: number): number => (head ? head[j] ?? -1 : t.shown[start + j] ?? -1);
  const ops = data.map((cells, i): PasteOp => {
    const at = t.mode === 'append' ? t.count : t.row + i;
    return { row: at < t.count ? at : null, values: cells.flatMap((text, j): [number, string][] => { const f = fieldOf(j); return f < 0 ? [] : [[f, text]]; }) };
  });
  return { ops, byName: !!head };
}

/** A field's own: the text a paste gives it, as the stored value or the edit text the write layer reads. */
export interface PasteTargetField {
  type: FieldType;
  /** A Lookup field's list: the text shown of each stored value (the first row of a text wins), when it is a list the field is limited to or not. */
  lookup?: ReadonlyMap<SqlValue, string>;
}
const SYMBOLS = /[$\u20ac\u00a3\u00a5\u20b9\u20bd\u20a9\u20aa\u20ab\u0e3f\u00a2]|\b(?:EUR|USD|GBP|JPY|CHF|CAD|AUD|NZD|CNY|INR|BRL|MXN|SEK|NOK|DKK|PLN|CZK|HUF|KRW|RUB|TRY|ZAR)\b|\bR\$|z\u0142|\bkr\b\.?|\bFr\./g;
/** A number or an amount as a spreadsheet shows it: "1 234,50 EUR", "$1,234.50", "(12,00)" (negative), "-5" with a minus sign. The text itself when nothing is left. */
export function plainNumber(text: string): string {
  let s = text.replace(/[\u00a0\u202f\u2009]/g, ' ').replace(SYMBOLS, '').replace(/\u2212/g, '-').replace(/\s+/g, ' ').trim();
  const neg = /^\(\s*(.*?)\s*\)$/.exec(s);
  if (neg) s = `-${neg[1]}`;
  return s === '' ? text.trim() : s;
}

/** The input a field is given for the pasted text: a Yes/No cell its truth, a Lookup field the stored value of the text shown (or
 *  of the stored value pasted: the list decides what it accepts), a Number or Currency the text without its symbol. */
export function pasteInput(f: PasteTargetField, text: string): CellInput {
  if (f.type === 'yesNo') {
    const s = text.trim().toLowerCase();
    return YES_TOKENS.includes(s) ? true : s === '' || NO_TOKENS.includes(s) ? false : text;
  }
  if (f.lookup) {
    const s = text.trim().toLowerCase();
    if (s === '') return null;
    let same: SqlValue | undefined, stored: SqlValue | undefined;
    for (const [value, shown] of f.lookup) {
      if (shown.toLowerCase() === s && same === undefined) same = value;
      if (stored === undefined && value !== null && String(value).toLowerCase() === s) stored = value;
    }
    return same ?? stored ?? text;
  }
  if (f.type === 'number' || f.type === 'currency') return plainNumber(text);
  return text;
}

/** A record that changed between the page of the paste and its own write is another user's change, unless every field that differs from what was expected holds what an earlier row of this same paste wrote
 *  (the rows of a join share their parent: Access applies both, the last value wins). `mine`: the values this paste wrote, by field. */
export function changedByPaste(current: readonly SqlValue[], expected: readonly SqlValue[], mine: ReadonlyMap<number, SqlValue>): boolean {
  return current.every((v, f) => JSON.stringify(v) === JSON.stringify(expected[f] ?? null) || (mine.has(f) && JSON.stringify(v) === JSON.stringify(mine.get(f))));
}
