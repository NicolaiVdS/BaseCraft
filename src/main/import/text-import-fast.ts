// The fast lane of an import: a table that no rule, default, macro, calculation or text key touches takes its rows straight from the
// file's cells to INSERT statements of many rows, without the write layer's per-row work. Every cell is converted by the very
// functions the write layer uses (coerce), with shortcuts only for plain shapes whose result is the same; a row that has anything
// to say (a value that cannot be stored, a cut text, a Required field left empty) is given back (SLOW) and goes through the write
// layer as before, so the errors table, its messages and its order do not change.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { coerce, type SqlValue } from '../../shared/coerce';
import { isCalculated, quoteIdent, type FieldDef, type TableDesign } from '../../shared/field-types';
import { normalizeValue, type ImportSpec } from '../../shared/import-text';
import type { LocaleInfo } from '../../shared/locale-format';
import { dataMacrosOf } from '../db/data-macro-run';
import { textKeysInPlay } from '../db/text-keys';
import { needsValue } from '../db/write-layer';
import type { Rec } from './text-parse';

export const SLOW = Symbol('slow');
const NONE: string[] = [];
type Cell = (raw: string, quoted: boolean) => SqlValue | typeof SLOW;

const NOT_A_NUMBER = '#'; // refused by coerce as invalidNumber
const DASH = 45;
const isDigit = (c: number) => c >= 48 && c <= 57;

/** `-?digits` as a number (-0 is 0), or undefined when the text has any other shape. */
function plainInteger(s: string, maxDigits: number): number | undefined {
  const n = s.length, from = s.charCodeAt(0) === DASH ? 1 : 0;
  if (n === from || n - from > maxDigits) return undefined;
  for (let i = from; i < n; i++) if (!isDigit(s.charCodeAt(i))) return undefined;
  return +s || 0;
}
/** `-?digits` with an optional decimal symbol and digits after it, as a number (-0 is 0): the same value as the canonical string coerce reads. */
function plainDecimal(s: string, dec: string, maxInt: number, maxFrac: number): number | undefined {
  const n = s.length, from = s.charCodeAt(0) === DASH ? 1 : 0;
  const at = dec ? s.indexOf(dec, from) : -1;
  const intEnd = at < 0 ? n : at;
  if (intEnd === from || intEnd - from > maxInt || (at >= 0 && (n - at - 1 < 1 || n - at - 1 > maxFrac))) return undefined;
  for (let i = from; i < n; i++) if (i !== at && !isDigit(s.charCodeAt(i))) return undefined;
  const v = +(at < 0 || dec === '.' ? s : s.slice(0, at) + '.' + s.slice(at + 1));
  return Number.isFinite(v) ? v || 0 : undefined;
}

function cellOf(fd: FieldDef, spec: ImportSpec, exact: boolean, info: LocaleInfo): Cell {
  const p = fd.props;
  const t = p.type;
  const kind = t === 'number' || t === 'currency' ? 'number' : t === 'dateTime' ? 'dateTime' : 'text';
  const textual = t === 'shortText' || t === 'longText';
  const size = t === 'shortText' ? p.size ?? 255 : Infinity;
  const needs = needsValue(fd);
  const dates = new Map<string, SqlValue>();
  /** What the write layer does with one cell: the import's own text rules, then coerce. */
  const generic: Cell = (raw, quoted) => {
    const v = normalizeValue(raw, kind, spec) ?? NOT_A_NUMBER;
    const mode = !textual ? undefined : exact ? 'all' : quoted ? 'leading' : undefined;
    if (v.length > size) { const cut = mode === 'all' ? v : mode === 'leading' ? v.trimEnd() : v.trim(); if ([...cut].length > size) return SLOW; }
    // a Yes/No text, or a date with its year (it does not depend on today), gives the same value each time: kept for the rows that repeat it
    const dated = t === 'yesNo' || (t === 'dateTime' && /\d{4}/.test(v));
    if (dated) { const hit = dates.get(v); if (hit !== undefined) return hit; }
    const r = coerce(fd, v === '' ? null : v, info, mode);
    if (!r.ok || (r.value === null && needs)) return SLOW;
    if (dated) { if (dates.size >= 65536) dates.clear(); dates.set(v, r.value); }
    return r.value;
  };
  if (textual && !(t === 'longText' && p.textFormat === 'rich')) {
    return (raw, quoted) => {
      if (raw === '') return needs ? SLOW : null;
      const mode = exact ? 'all' : quoted ? 'leading' : undefined;
      if (raw.length > size && [...(mode === 'all' ? raw : mode === 'leading' ? raw.trimEnd() : raw.trim())].length > size) return SLOW;
      if (mode === 'all') return raw;
      const s = mode === 'leading' ? raw.trimEnd() : raw.trim();
      if (s === '') return needs ? SLOW : null;
      return mode === 'leading' && s === '""' ? generic(raw, quoted) : s;
    };
  }
  if (t === 'number') {
    const size = p.numberSize ?? 'longInteger';
    if (size === 'longInteger') return (raw, quoted) => { const n = plainInteger(raw, 9); return n === undefined ? generic(raw, quoted) : n; };
    if (size === 'double') return (raw, quoted) => { const n = plainDecimal(raw, spec.decimalSep, 17, 17); return n === undefined ? generic(raw, quoted) : n; };
  }
  if (t === 'currency') return (raw, quoted) => { const n = plainDecimal(raw, spec.decimalSep, 14, 4); return n === undefined ? generic(raw, quoted) : n; };
  return generic;
}

export interface FastImport {
  /** The row's values (in the order of the INSERT) appended to `into`, or false: the row is for the write layer. */
  add(rec: Rec, into: SqlValue[]): boolean;
  /** Empty Yes/No cells of a row `add` took: the fields to count (the write layer counts them for the rows it takes). */
  emptyYesNo(rec: Rec): string[];
  columns: number;
  /** An INSERT of `rows` rows. */
  statement(rows: number): StatementSync;
}

/**
 * The fast lane for this import, or null when the table has anything the write layer must run per row: a field that is unmapped (its
 * default, Required, Yes/No filler), calculated, an attachment or ruled; a table rule; a data macro that fires on insert; text keys.
 */
export function fastImport(db: DatabaseSync, design: TableDesign, columns: (string | null)[], spec: ImportSpec, exact: boolean, info: LocaleInfo): FastImport | null {
  if (design.validationRule) return null;
  const events = dataMacrosOf(db, design).events;
  if (events?.beforeChange || events?.afterInsert) return null;
  const mapped = new Set(columns.filter((c): c is string => c !== null));
  const fields = design.fields.filter((fd) => fd.props.type !== 'autoNumber');
  for (const fd of fields) {
    if (!mapped.has(fd.name) || isCalculated(fd.props) || fd.props.validationRule || fd.props.type === 'attachment') return null;
  }
  if (fields.length === 0 || textKeysInPlay(db, design)) return null;
  const at = fields.map((fd) => columns.indexOf(fd.name));
  const cells = fields.map((fd) => cellOf(fd, spec, exact, info));
  const yesNo = fields.flatMap((fd, j) => (fd.props.type === 'yesNo' ? [{ name: fd.name, at: at[j]! }] : []));
  const head = `INSERT OR ABORT INTO ${quoteIdent(design.name)} (${fields.map((fd) => quoteIdent(fd.name)).join(', ')}) VALUES `;
  const one = `(${fields.map(() => '?').join(', ')})`;
  const statements = new Map<number, StatementSync>();
  return {
    columns: fields.length,
    add(rec, into) {
      const start = into.length;
      for (let j = 0; j < cells.length; j++) {
        const i = at[j]!;
        const v = cells[j]!(rec[i] ?? '', rec.quoted?.[i] === true);
        if (v === SLOW) { into.length = start; return false; }
        into.push(v);
      }
      return true;
    },
    emptyYesNo(rec) {
      if (yesNo.length === 0) return NONE;
      let out: string[] | undefined;
      for (const y of yesNo) if ((rec[y.at] ?? '').trim() === '') (out ??= []).push(y.name);
      return out ?? NONE;
    },
    statement(rows) {
      let st = statements.get(rows);
      if (!st) { st = db.prepare(head + Array(rows).fill(one).join(', ')); statements.set(rows, st); }
      return st;
    },
  };
}
