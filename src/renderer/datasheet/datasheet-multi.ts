// A table's multivalued columns in its datasheet (imported Access fields): not stored columns. Each is drawn after the real fields as a field of its own
// (so that hiding, moving, resizing and freezing work as for any column), its cell holding the values the row has, as a JSON list, read from the table of
// values one request per page. The cell shows « b; d »; its editor is the list of check boxes. Nothing here touches the table's own design.
import { GridCellKind, type TextCell } from '@glideapps/glide-data-grid';
import type { RowPage } from '../../shared/api';
import type { SqlValue } from '../../shared/coerce';
import { defaultProps, sameName, type FieldDef } from '../../shared/field-types';
import { heldInOrder, sameValue, shownValues, valueChanges, type MultiColumn, type MultiValues } from '../../shared/multi-values';
import { MultiStore } from '../form/multi-store';

/** A multivalued column of the shape: its place among the fields (after the real ones), where its values are, the list of choices. */
export interface SheetMulti {
  /** the field's name: the column's title and the key of its pending change */ name: string;
  /** index in the shape's fields */ col: number;
  /** the field the column stands after (null: at the end) */ after: string | null;
  spec: MultiValues;
  /** the list of choices of the value field, in its order, with the text of each */ rows: { value: SqlValue; label: string }[];
  /** the value(s) a new record starts with: the value field's default */ defaults: SqlValue[];
  /** the list is a list of values the user may edit (Allow Value List Edits): Edit List Items is offered */ editable: boolean;
  /** A query's column: at its own place among the columns, its cell already holds the values (the data process read them) and each row carries, at `keyAt`, the parent's
   *  key; nothing is read here. */
  inPlace?: true; keyAt?: number[];
}

/** The text of a value: its text in the list, else itself. */
export const labelOf = (m: SheetMulti, v: SqlValue): string => m.rows.find((r) => sameValue(r.value, v))?.label ?? String(v);

/** The field the shape holds for the column: a stored field in nothing but its name, type and place. */
export function virtualField(m: MultiColumn, value: FieldDef | undefined): FieldDef {
  const p = value?.props ?? defaultProps('shortText');
  return { name: m.field, props: { ...p, required: false, primaryKey: false, indexed: 'no', lookup: undefined, defaultValue: undefined, format: undefined, inputMask: undefined, validationRule: undefined, validationText: undefined, caption: undefined } };
}

/** The held values as a cell's pending input, and back; null: not an encoded list (a pasted text is refused). */
export const encodeHeld = (v: readonly SqlValue[]): string => JSON.stringify(v);
export function decodeHeld(text: unknown): SqlValue[] | null {
  if (typeof text !== 'string') return null;
  try {
    const v: unknown = JSON.parse(text);
    return Array.isArray(v) && v.every((x) => x === null || typeof x === 'string' || typeof x === 'number') ? (v as SqlValue[]).filter((x) => x !== null) : null;
  } catch { return null; }
}

/** The cell of a multivalued column: the text of the held values; `held` null: not read (shown empty, locked). */
export type MultiCell = TextCell & { held: SqlValue[] | null };
export function multiCell(m: SheetMulti, json: unknown, readOnly: boolean): MultiCell {
  const held = decodeHeld(json);
  const text = held ? shownValues(heldInOrder(m.rows.map((r) => r.value), held), (v) => labelOf(m, v)) : '';
  return { kind: GridCellKind.Text, data: text, displayData: text, copyData: text, allowOverlay: held !== null, readonly: readOnly || held === null, held };
}
export const isMultiCell = (c: unknown): c is MultiCell => typeof c === 'object' && c !== null && 'held' in c;

/** The rows of a page with the values of each multivalued column appended after the real fields: one read per column. A column that cannot be read
 *  (a rights refusal, a table gone) leaves null in its cells: shown empty and locked, never written over. */
export async function attachMulti(store: MultiStore, all: readonly SheetMulti[], fields: readonly FieldDef[], page: RowPage): Promise<RowPage> {
  const multi = all.filter((m) => !m.inPlace);
  if (!multi.length) return page;
  const real = multi[0]!.col;
  const slots: (string | null)[][] = page.rows.map(() => []);
  for (const m of multi) {
    const at = m.spec.keys.map((k) => fields.findIndex((f, i) => i < real && sameName(f.name, k.parent)));
    const keys = page.rows.map((r) => at.map((i) => (i < 0 ? null : r.values[i] ?? null)));
    const asked = keys.filter((k) => k.every((v) => v !== null && v !== ''));
    let got: Map<string, SqlValue[]> | null = null;
    if (asked.length) { try { got = await store.read(m.spec, asked); } catch { got = null; } } else got = new Map();
    page.rows.forEach((_, i) => { slots[i]!.push(got === null ? null : encodeHeld(got.get(MultiStore.key(keys[i]!)) ?? [])); });
  }
  return { ...page, rows: page.rows.map((r, i) => ({ ...r, values: [...r.values, ...slots[i]!] })) };
}

/** The values a record's cell changed to, written after the record (its key is then known): the rows added, then the rows removed. Returns the values
 *  now held, or the reason. */
export async function writeMulti(store: MultiStore, m: SheetMulti, key: readonly SqlValue[], before: readonly SqlValue[], want: readonly SqlValue[]):
  Promise<{ ok: true; held: SqlValue[] } | { ok: false; errors: { field: string; code: string; message?: string; table?: string }[]; held: SqlValue[] | null }> {
  const change = valueChanges(before, want);
  if (!change.add.length && !change.remove.length) return { ok: true, held: [...before] };
  try {
    const r = await store.write(m.spec, key, change);
    if (r.ok) return { ok: true, held: r.values };
    return { ok: false, errors: r.errors.map((e) => ({ field: m.name, code: String(e.code), ...(e.message !== undefined ? { message: e.message } : {}), table: e.table ?? m.spec.table })), held: await reread(store, m, key) };
  } catch (e) {
    return { ok: false, errors: [{ field: m.name, code: 'conflict', message: e instanceof Error ? e.message : String(e), table: m.spec.table }], held: await reread(store, m, key) };
  }
}
const reread = (store: MultiStore, m: SheetMulti, key: readonly SqlValue[]): Promise<SqlValue[] | null> =>
  store.read(m.spec, [key]).then((g) => g.get(MultiStore.key(key)) ?? [], () => null);

/** The display order of the shape's fields with each multivalued column after the field it follows in Access (the end when that field is gone). */
export function defaultOrder(fields: readonly FieldDef[], all: readonly SheetMulti[]): string[] {
  const multi = all.filter((m) => !m.inPlace);   // a query's column is where its query puts it
  const names = fields.slice(0, multi[0]?.col ?? fields.length).map((f) => f.name);
  for (const m of multi) {
    const at = m.after === null ? -1 : names.findIndex((n) => sameName(n, m.after!));
    names.splice(at < 0 ? names.length : at + 1, 0, m.name);
  }
  return names;
}
