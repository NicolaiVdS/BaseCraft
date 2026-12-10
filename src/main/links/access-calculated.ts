// Calculated columns of an .accdb (Access 2010 and later). mdb-reader does not know them: it reads the header Access puts before the
// value as the value itself (0, 30/12/1899, garbled text), with no error. The column's own type may also differ from the type of the result.
// A stored value: 16 bytes, its length (4 bytes; 0: Null), the value as its type writes it, 3 bytes. A Long Text's is a long value
// holding the same. Only the decoding of one value is here; which columns are calculated, and the table shown to mdb-reader, are in access-columns.ts.
import type { Column } from 'mdb-reader';
import { readFieldValue } from 'mdb-reader-lib/data/index.js';

const HEADER = 16, DATA = 20;
export const DECIMAL = 16, LONG_TEXT = 12;

/** ResultType → the column type mdb-reader would give it. */
export const TYPES: Readonly<Record<number, Column['type']>> = {
  1: 'boolean', 2: 'byte', 3: 'integer', 4: 'long', 5: 'currency', 6: 'float', 7: 'double', 8: 'datetime', 10: 'text', [LONG_TEXT]: 'memo', 15: 'repid', [DECIMAL]: 'numeric', 19: 'bigint',
};
type Format = { format: unknown };

/** An OLE DECIMAL: reserved (2), scale, sign, then the high, low and middle 32 bits. */
function decimal(d: Buffer): string {
  const n = (BigInt(d.readUInt32LE(4)) << 64n) | (BigInt(d.readUInt32LE(12)) << 32n) | BigInt(d.readUInt32LE(8));
  const scale = d[2]!;
  const digits = n.toString().padStart(scale + 1, '0');
  return `${d[3]! & 0x80 ? '-' : ''}${digits.slice(0, digits.length - scale)}${scale ? `.${digits.slice(-scale)}` : ''}`;
}

/** The value in `b`, as mdb-reader gives one of that type; null: no value, or bytes that are not one. */
export function calculatedValue(kind: number, b: Buffer | null | undefined, db: Format): unknown {
  if (!b || b.length < DATA) return null;
  const len = b.readInt32LE(HEADER);
  if (len <= 0 || DATA + len > b.length) return null;
  const d = b.subarray(DATA, DATA + len);
  try {
    if (kind === 1) return d[0] !== 0;
    if (kind === DECIMAL) return decimal(d);
    return readFieldValue(d, { type: kind === LONG_TEXT ? 'text' : TYPES[kind]! }, db);
  } catch { return null; } // too short for its type
}
