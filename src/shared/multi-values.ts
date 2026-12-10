// A control that shows the values of an imported multivalued field (a combo box with check boxes, as Access draws it).
// The values live in a table of their own (access-multivalue.ts); the control reads and writes them through the form's record.
import type { FieldFilter } from './api';
import type { SqlValue } from './coerce';
import type { Expr } from './expr/ast';
import { serializeCriteria } from './expr/parser';
import type { KeyedRead } from './record-source';

/** `props.MultiValues` of a combo or list box, set by the import only: the table that holds the values, the pairs (field of the form's source, field of that table)
 *  that join a record to its values, and the field that holds one value. */
export interface MultiValues { table: string; keys: { parent: string; child: string }[]; value: string }

/** A multivalued column a table's datasheet draws (not a stored column): its name, the field it follows, and where its values are. */
export interface MultiColumn { field: string; after: string | null; values: MultiValues }

export function isMultiValues(v: unknown): v is MultiValues {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  return typeof m.table === 'string' && m.table !== '' && typeof m.value === 'string' && m.value !== '' && Array.isArray(m.keys) && m.keys.length > 0
    && m.keys.every((k) => typeof k === 'object' && k !== null && typeof (k as Record<string, unknown>).parent === 'string' && typeof (k as Record<string, unknown>).child === 'string');
}

/** Two stored values are the same value: a number and its text are (a list that shows names for numbers holds numbers, a text key holds text). */
const same = (a: SqlValue, b: SqlValue): boolean => a === b || (a !== null && b !== null && String(a) === String(b));
const distinct = (values: readonly SqlValue[]): SqlValue[] => values.filter((v, i) => v !== null && values.findIndex((w) => same(w, v)) === i);

/** The closed control's text: the label of each value, in the order given (the list's), joined by « ; ». */
export function shownValues(values: readonly SqlValue[], labels: (v: SqlValue) => string): string {
  return values.map(labels).join('; ');
}

/** What turns the values `before` into the values `after`: the ones to add and the ones to remove. */
export function valueChanges(before: readonly SqlValue[], after: readonly SqlValue[]): { add: SqlValue[]; remove: SqlValue[] } {
  const b = distinct(before), a = distinct(after);
  return { add: a.filter((v) => !b.some((w) => same(w, v))), remove: b.filter((v) => !a.some((w) => same(w, v))) };
}

/** The lines of the open list: the list's values, then the held values that left it (a value the list no longer offers stays in its records, ticked, until it is unticked). */
export function checkLines(list: readonly SqlValue[], held: readonly SqlValue[]): { value: SqlValue; left: boolean }[] {
  const lines = distinct(list).map((value) => ({ value, left: false }));
  return [...lines, ...distinct(held).filter((v) => !lines.some((l) => same(l.value, v))).map((value) => ({ value, left: true }))];
}

/** A record's key as a string, null when it has no key yet (a new record) or a part of it is empty. */
export function keyOf(values: readonly SqlValue[]): string | null {
  return values.length === 0 || values.some((v) => v === null || v === '') ? null : JSON.stringify(values);
}

/** The column a report adds to its data for a multivalued control: the control's text, « b; d ». */
export const multiField = (control: string): string => `·mv·${control}`;
export const isMultiField = (name: string): boolean => name.startsWith('·mv·');

/** The values of the list that are held, then the held ones that left it: the order the closed control shows them in. */
export const heldInOrder = (list: readonly SqlValue[], held: readonly SqlValue[]): SqlValue[] =>
  checkLines(list, held).filter((l) => held.some((h) => same(h, l.value))).map((l) => l.value);

export { same as sameValue };

const literal = (v: SqlValue): Expr => {
  if (typeof v === 'number') { const n: Expr = { k: 'num', v: String(Math.abs(v)) }; return v < 0 ? { k: 'un', op: '-', e: n } : n; }
  return { k: 'str', v: String(v ?? '') };
};
/** A read by key as criteria: each field must hold one of the values the keys give it (a superset of the keys when there are several fields: the caller keeps the exact ones).
 *  What a source that cannot search by key (a server table, a relationship that is not enforced) is asked instead; compared as any criterion is. */
export function keyFilters(by: KeyedRead): FieldFilter[] {
  return by.fields.map((field, i) => {
    const list = [...new Map(by.keys.map((k) => [String(k[i] ?? '').toLocaleLowerCase(), k[i] ?? null])).values()].filter((v) => v !== null) as SqlValue[];
    return { field, criteria: serializeCriteria({ k: 'in', e: { k: 'subject' }, list: list.map(literal), not: false }) };
  });
}
