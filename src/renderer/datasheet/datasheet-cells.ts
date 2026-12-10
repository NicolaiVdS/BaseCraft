// Valeur stockée ↔ cellule de Glide. Affichage selon la région ; texte modifiable que la couche d'écriture relit.
import { GridCellKind, type EditableGridCell, type GridCell, type TextCell } from '@glideapps/glide-data-grid';
import type { LookupData } from '../../shared/api';
import { coerce, type CellInput, type SqlValue } from '../../shared/coerce';
import type { FieldDef, LookupProps } from '../../shared/field-types';

export { defaultValues } from './default-values';
export { editText, texts } from './cell-texts';
import { info, texts } from './cell-texts';

/** Whether a Lookup field gets its drop-down list: one with rows; an empty value list too when its items can be edited (its
 *  « Edit List Items » stays reachable). Otherwise it is shown and edited as a plain field. */
export const hasLookupEditor = (l: LookupProps, rows: number): boolean => rows > 0 || (l.kind === 'values' && !!l.allowValueListEdits);

/** A Lookup field's list as the datasheet shows it: its visible columns, and the text of each stored value (the first visible
 *  column, as in Access; the first row wins). */
export interface LookupList extends LookupData { text: Map<SqlValue, string> }
export function lookupList(data: LookupData): LookupList {
  const text = new Map<SqlValue, string>();
  for (const r of data.rows) if (!text.has(r.value)) text.set(r.value, r.display[0] ?? '');
  return { ...data, text };
}

/** A Lookup field's cell: it shows the list text, which is also its accessible text and what a copy takes; `bound` is the
 *  stored value it stands for (the editor starts on it). An edit gives the edit text of the value chosen (fromEdit). */
export type LookupCell = TextCell & { bound: SqlValue };
const lookupCell = (shown: string, bound: SqlValue, readonly: boolean): LookupCell =>
  ({ kind: GridCellKind.Text, data: shown, displayData: shown, allowOverlay: true, readonly, bound });

/** `lookup`: the field's list (given only for a Lookup field): the cell shows the list text, or the raw value when absent. */
export function toCell(field: FieldDef, value: SqlValue, ctx: { locale: string; lang?: 'fr' | 'en'; fourDigitYear?: boolean; readOnly: boolean; lookup?: LookupList }): GridCell {
  const readonly = ctx.readOnly || field.props.type === 'autoNumber';
  if (field.props.type === 'attachment') { // a paperclip and the number of files; the box opens on a double-click (the view)
    const shown = `📎 (${typeof value === 'number' ? value : 0})`;
    return { kind: GridCellKind.Text, data: shown, displayData: shown, allowOverlay: false, readonly: true };
  }
  if (ctx.lookup) return lookupCell(value === null ? '' : ctx.lookup.text.get(value) ?? texts(field, value, ctx)[0], value, readonly);
  if (field.props.type === 'yesNo') {
    return { kind: GridCellKind.Boolean, data: value !== null && Number(value) !== 0, allowOverlay: false, readonly };
  }
  const [displayData, data] = texts(field, value, ctx);
  const numeric = ['autoNumber', 'number', 'currency'].includes(field.props.type);
  return { kind: GridCellKind.Text, data, displayData, allowOverlay: true, readonly, ...(numeric ? { contentAlign: 'right' as const } : {}) };
}

/** R13: the text if it fits `width` (padding 10 px each side), else as many '#' as fit (at least one). */
export function fitNumber(text: string, width: number, measure: (s: string) => number): string {
  if (measure(text) + 20 <= width) return text;
  return '#'.repeat(Math.max(1, Math.floor((width - 20) / measure('#'))));
}

/** Text width in the grid's cell font, from one offscreen canvas; cached per font and text. */
const measureCache = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null | undefined;
export const measureIn = (font: string) => (s: string): number => {
  const k = `${font}|${s}`;
  let w = measureCache.get(k);
  if (w === undefined) {
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (!measureCtx) return 0;
    measureCtx.font = font;
    w = measureCtx.measureText(s).width;
    if (measureCache.size > 5000) measureCache.clear();
    measureCache.set(k, w);
  }
  return w;
};

/** « Vérifier les champs numériques tronqués »: a Number, Currency or AutoNumber Text cell too wide for its column shows ####;
 *  a copy still gives the shown value. Only right-aligned cells (those showing a number): a Lookup's list text and the (New) label stay. */
export function truncateNumber(field: FieldDef, cell: GridCell, width: number, measure: (s: string) => number): GridCell {
  if (cell.kind !== GridCellKind.Text || cell.contentAlign !== 'right' || !['autoNumber', 'number', 'currency'].includes(field.props.type) || !cell.displayData) return cell;
  const shown = fitNumber(cell.displayData, width, measure);
  return shown === cell.displayData ? cell : { ...cell, displayData: shown, copyData: cell.displayData };
}

/** A cell of the pending row: what was typed, as typed (the write layer converts it when the row is saved); for a Lookup
 *  field, the list text of the value it stands for. */
export function inputCell(field: FieldDef, input: CellInput, ctx: { readOnly: boolean; locale?: string; lookup?: LookupList }): GridCell {
  const readonly = ctx.readOnly || field.props.type === 'autoNumber';
  if (ctx.lookup) {
    const r = coerce(field, input, info(ctx.locale ?? 'en-US'));
    const value = r.ok ? r.value : null;
    const text = value === null ? undefined : ctx.lookup.text.get(value);
    return lookupCell(text ?? (input === null ? '' : String(input)), text === undefined ? null : value, readonly);
  }
  if (field.props.type === 'yesNo') return { kind: GridCellKind.Boolean, data: input === true, allowOverlay: false, readonly };
  const text = input === null ? '' : String(input);
  return { kind: GridCellKind.Text, data: text, displayData: text, allowOverlay: true, readonly };
}

export function fromEdit(_field: FieldDef, cell: EditableGridCell): CellInput {
  switch (cell.kind) {
    case GridCellKind.Boolean: return cell.data === true;
    case GridCellKind.Text: return cell.data;
    default: return null; // the datasheet only makes Text and Boolean cells
  }
}

/** A1: a paste fills one row at most (a row is saved as a whole; several rows would need several commits). */
export function pasteAllowed(target: { rows: number }): boolean {
  return target.rows <= 1;
}
