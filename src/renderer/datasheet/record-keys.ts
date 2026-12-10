// The keys of Access's datasheets and forms that act on a record or a field (Microsoft's « Keyboard shortcuts for Access »), pure:
// which key is which action, whatever the keyboard (the character typed decides, not its place: Ctrl+; and Ctrl+: are on the
// same key as the comma on a French keyboard). The datasheet and the Continuous and Single Forms apply the actions.
import type { FieldDef } from '../../shared/field-types';
import { formatDateTime } from '../../shared/locale-format';
import { isTimeFormat } from '../form/date-picker';
import { editText } from './cell-texts';

export type RecordKeyAction =
  | 'valueAbove'       // Ctrl+' and Ctrl+": the value of the same field in the previous record
  | 'dateNow'          // Ctrl+;  the current date
  | 'timeNow'          // Ctrl+:  the current time
  | 'defaultValue'     // Ctrl+Alt+Space  the field's default value
  | 'zoom'             // Shift+F2  the Zoom box
  | 'saveRecord'       // Shift+Enter
  | 'replace'          // Ctrl+H  Find and Replace on its Replace tab
  | 'undo'             // Ctrl+Z  the field, then the record, then the last saved record
  | 'deleteRecord'     // Ctrl+-
  | 'newRecord'        // Ctrl++
  | 'recordNumber'     // F5  the record number box
  | 'selectAll'        // Ctrl+A  all the records
  | 'extend';          // F8  extend mode (the arrows extend the selection until Esc or F8)

export interface KeyLike { key: string; code?: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }

/** The action of a key, or null. Alt alone or with Shift is never one (menu and access keys); Ctrl+Alt is AltGr on some keyboards, so only
 *  Ctrl+Alt+Space takes it. On the Mac Command stands for Ctrl in Ctrl+Z, Ctrl+A and Ctrl+H. */
export function recordKey(e: KeyLike): RecordKeyAction | null {
  const k = e.key, plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey) return k === ' ' || e.code === 'Space' ? 'defaultValue' : null;
  if (plain && !e.shiftKey) return k === 'F5' ? 'recordNumber' : k === 'F8' ? 'extend' : null;
  if (plain && e.shiftKey) return k === 'F2' ? 'zoom' : k === 'Enter' ? 'saveRecord' : null;
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey && !(e.ctrlKey && e.metaKey);
  if (!mod) return null;
  const l = k.toLowerCase();
  if (e.ctrlKey && !e.metaKey) {
    if (k === "'" || k === '"') return 'valueAbove';
    if (k === ';') return 'dateNow';
    if (k === ':') return 'timeNow';
    if (k === '-' || e.code === 'NumpadSubtract') return 'deleteRecord';
    if (k === '+' || e.code === 'NumpadAdd') return 'newRecord';
  }
  if (e.shiftKey) return null;
  return l === 'z' ? 'undo' : l === 'a' ? 'selectAll' : l === 'h' ? 'replace' : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** The edit text of the current date, or of the current time, for a field: a date and time field gets a value the write layer reads
 *  (a time alone, for a field shown as a time: its date is the day Access counts from), a text field the regional text. null: a field
 *  that takes neither (a number, a Yes/No…). */
export function nowText(field: FieldDef, kind: 'date' | 'time', locale: string, now: Date): string | null {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const t = field.props.type;
  if (t === 'dateTime') {
    const timeOnly = kind === 'time' && isTimeFormat(field.props.format);
    return editText(field, kind === 'date' ? `${day} 00:00:00` : `${timeOnly ? '1899-12-30' : day} ${time}`, locale);
  }
  if (t === 'shortText' || t === 'longText') return kind === 'date' ? formatDateTime(`${day} 00:00:00`, locale) : time;
  return null;
}
