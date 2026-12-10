// The values of the multivalued columns of a query page: read apart, by the parent's key, from the table that holds them (access-multivalue.ts), in the data process:
// one indexed read a column, whatever the account that asks (a published query keeps its designer's power, as it does for any table it reads).
import type { DatabaseSync } from 'node:sqlite';
import type { SqlValue } from '../../shared/coerce';
import { sameName } from '../../shared/field-types';
import type { MultiValues } from '../../shared/multi-values';
import type { BoundQuery } from '../../shared/query/bind';
import { keyedSql } from '../db/rows';
import { tableDesign } from '../db/schema';

/** Two key parts are the same: numbers and their text, a text whatever its case (as the datasheet's store reads them). */
const part = (v: SqlValue): string => String(v ?? '').toLocaleLowerCase();
const keyText = (parts: readonly SqlValue[]): string => JSON.stringify(parts.map(part));
const PER_READ = 400;   // keys a statement binds: at most ~900 values, whatever the number of key fields

/** The values of each key, in the order the table holds them; a key without any gives []. */
export function valuesByKey(db: DatabaseSync, spec: MultiValues, keys: readonly (readonly SqlValue[])[]): Map<string, SqlValue[]> {
  const out = new Map<string, SqlValue[]>();
  const design = tableDesign(db, spec.table);
  const at = (n: string): number => { const i = design.fields.findIndex((x) => sameName(x.name, n)); if (i < 0) throw new Error('bc:notFound'); return i; };
  const cols = spec.keys.map((k) => design.fields[at(k.child)]!.name), keyAt = spec.keys.map((k) => at(k.child)), valueAt = at(spec.value);
  const unique = [...new Map(keys.map((k) => [keyText(k), k])).values()];
  for (const k of unique) out.set(keyText(k), []);
  const per = Math.max(1, Math.min(PER_READ, Math.floor(900 / Math.max(1, cols.length))));
  for (let from = 0; from < unique.length; from += per) {
    const chunk = unique.slice(from, from + per);
    const stmt = db.prepare(keyedSql(db, design, cols, chunk.length));
    stmt.setReturnArrays(true);
    for (const [, ...values] of stmt.all(...chunk.flatMap((k) => cols.map((_, i) => k[i] ?? null)), -1, 0) as unknown as SqlValue[][]) {
      const held = out.get(keyText(keyAt.map((i) => values[i] ?? null)));   // a superset when the key is not exact: the keys asked are the ones kept
      const v = values[valueAt] ?? null;
      if (held && v !== null) held.push(v);
    }
  }
  return out;
}

/** `b`'s multivalued columns of the rows `rows` (each led by `first` columns that are not the query's: its rowid) filled in place: the JSON list of the values when `json` (a
 *  datasheet draws the check list from it), else their text `b; d`, in value order. A row without its key (an outer join's, a new record) keeps Null. */
export function fillMulti(db: DatabaseSync, b: BoundQuery, rows: SqlValue[][], first: number, json: boolean): void {
  b.columns.forEach((col, k) => {
    const m = col.multi;
    if (!m) return;
    const keyOf = (r: SqlValue[]): SqlValue[] => m.keys.map((i) => r[first + i] ?? null);
    const asked = rows.map(keyOf).filter((key) => key.every((v) => v !== null && v !== ''));
    const got = valuesByKey(db, m.field.values, asked);
    for (const r of rows) {
      const key = keyOf(r);
      const held = key.every((v) => v !== null && v !== '') ? got.get(keyText(key)) ?? [] : null;
      r[first + k] = held === null ? null : json ? JSON.stringify(held) : [...held].sort(m.field.props.type === 'shortText' || m.field.props.type === 'longText' ? textOrder : order).map(String).join('; ');
    }
  });
}
const textOrder = (a: SqlValue, b: SqlValue): number => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
// the engine orders the values of a cell as it sorts them: numbers by value, text by character code
const order = (a: SqlValue, b: SqlValue): number => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
