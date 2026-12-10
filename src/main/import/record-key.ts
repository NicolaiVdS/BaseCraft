import { attachmentName } from '../../shared/attachments';

const text = (v: unknown): string | undefined => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString().slice(0, 10); // mdb-reader gives the wall-clock time as UTC
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}[ T]/.test(v) ? v.slice(0, 10) : v;
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return undefined;
};

/** What tells the record in the name of a file made from one of its cells: its key fields' values joined by `-` (a date as YYYY-MM-DD),
 *  cleaned as any attachment name and cut to 60 characters; the row number when there is no key or a part of it is empty or not text. */
export function recordKey(row: Record<string, unknown>, keys: readonly string[], rowNumber: number): string {
  const parts = keys.map((k) => text(row[k]));
  if (!parts.length || parts.some((p) => !p)) return String(rowNumber);
  const clean = attachmentName(parts.join('-').replace(/[\\/]/g, '_'));
  return clean ? [...clean].slice(0, 60).join('') : String(rowNumber);
}
