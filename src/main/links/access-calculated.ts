// Calculated columns of an .accdb (Access 2010 and later). mdb-reader does not know them: it reads the header Access puts before the
// value as the value itself (0, 30/12/1899, garbled text), with no error. The column's own type may also differ from the type of the result.
// A stored value: 16 bytes, its length (4 bytes; 0: Null), the value as its type writes it, 3 bytes. A Long Text's is a long value
// holding the same. The columns have CALCULATED in their definition; the type of the result is the ResultType property (MSysObjects.LvProp).
import type MDBReader from 'mdb-reader';
import type { Column, Table } from 'mdb-reader';
import { Database } from 'mdb-reader-database';
import { readFieldValue } from 'mdb-reader-lib/data/index.js';
import { Table as RawTable } from 'mdb-reader-lib/Table.js';
import { definition, OFF, readProperties } from '../import/access-file-structure';

const CALCULATED = 0xc0, EXT_FLAGS = 16; // in a column's definition
const HEADER = 16, DATA = 20;
const BINARY = 0x09, LONG_BINARY = 0x0b; // column types mdb-reader gives as bytes
const DECIMAL = 16, LONG_TEXT = 12;

/** ResultType → the column type mdb-reader would give it. */
const TYPES: Readonly<Record<number, Column['type']>> = {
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

/** `t` with its calculated columns read right. `bytes`: the same table, those columns as bytes (undefined: out of reach). `kinds`: the
 *  ResultType of each calculated column (lower-case name). A column that cannot be read is a binary one: BaseCraft leaves it out and names it. */
export function calculatedTable(t: Table, bytes: Pick<Table, 'getData'> | { getData(o?: { columns?: string[] }): Record<string, unknown>[] } | undefined, kinds: ReadonlyMap<string, number>, db: Format): Table {
  const kindOf = (name: string) => kinds.get(name.toLowerCase());
  const getColumns = () => t.getColumns().map((c) => {
    const k = kindOf(c.name);
    if (k === undefined) return c;
    const type = bytes && TYPES[k];
    if (!type) return { ...c, type: 'binary' } as Column;
    // ponytail: a Decimal result has no declared scale (each value has its own): 10 decimals, what is beyond is rounded
    return { ...c, type, ...(type === 'text' ? { size: 510 } : {}), ...(type === 'numeric' ? { precision: 28, scale: 10 } : {}) } as Column;
  });
  return {
    name: t.name, rowCount: t.rowCount, columnCount: t.columnCount, getColumns,
    getColumn: (name: string) => { const c = getColumns().find((x) => x.name === name); if (!c) throw new Error(`Could not find column with name ${name}`); return c; },
    getColumnNames: () => t.getColumnNames(),
    getData: (o?: Parameters<Table['getData']>[0]) => (bytes ? (bytes.getData(o as never) as Record<string, unknown>[]).map((row) => {
      for (const name of Object.keys(row)) { const k = kindOf(name); if (k !== undefined) row[name] = calculatedValue(k, row[name] as Buffer | null, db); }
      return row;
    }) : t.getData(o)),
  } as unknown as Table;
}

interface Calculated { page: number; kinds: Map<string, number> }

/** The tables that have calculated columns. */
function calculatedTables(objects: Table): Map<string, Calculated> {
  const out = new Map<string, Calculated>();
  const mark = Buffer.from('ResultType', 'utf16le');
  for (const o of objects.getData({ columns: ['Id', 'Name', 'Type', 'LvProp'] }) as { Id: number; Name: string; Type: number; LvProp: Buffer | null }[]) {
    if (o.Type !== 1 || !o.LvProp?.includes(mark)) continue;
    const kinds = new Map<string, number>();
    for (const [name, p] of readProperties(o.LvProp)?.fields ?? []) { const k = p.get('ResultType'); if (typeof k === 'number' && p.get('Expression')) kinds.set(name, k); }
    if (kinds.size) out.set(o.Name, { page: o.Id & 0x00ffffff, kinds });
  }
  return out;
}

/** The table at `c.page`, its calculated columns declared as bytes; the columns the definition does not mark leave `c.kinds`. */
function bytesTable(name: string, db: Database, c: Calculated): Table | undefined {
  const def = definition((n) => { try { return db.getPage(n); } catch { return undefined; } }, c.page);
  if (!def) return undefined;
  def.writeUInt32LE(0, 4); // its pages joined: no next one
  const marked = new Set<string>();
  let cur = OFF.realStart + def.readInt32LE(OFF.real) * OFF.realEntry;
  const n = def.readUInt16LE(OFF.columns);
  for (let i = 0, names = cur + n * OFF.column; i < n; i++, cur += OFF.column) {
    const l = def.readUInt16LE(names);
    const key = def.toString('utf16le', names + 2, names + 2 + l).toLowerCase();
    names += 2 + l;
    if ((def[cur + EXT_FLAGS]! & CALCULATED) !== CALCULATED) continue;
    marked.add(key);
    def[cur] = c.kinds.get(key) === LONG_TEXT ? LONG_BINARY : BINARY;
  }
  for (const k of [...c.kinds.keys()]) if (!marked.has(k)) c.kinds.delete(k);
  for (const k of marked) if (!c.kinds.has(k)) c.kinds.set(k, -1); // no known result type: left out
  return new RawTable(name, { format: db.format, getPage: (p: number) => (p === c.page ? def : db.getPage(p)), findPageRow: (p: number) => db.findPageRow(p) }, c.page);
}

/** Makes `r`, the reader of the .accdb `file`, give its calculated columns right. The file is looked at on the first table asked for;
 *  its pages are opened again (for a protected file: its key derived again) only when a table has calculated columns. */
export function readCalculated(r: MDBReader, file: Buffer, password?: string): void {
  const plain = r.getTable.bind(r);
  let found: Map<string, Calculated> | undefined;
  let db: Database | undefined;
  const made = new Map<string, Table>();
  r.getTable = (name: string) => {
    const t = plain(name);
    if (/^MSys/i.test(name)) return t;
    if (!found) try { found = calculatedTables(plain('MSysObjects')); } catch { found = new Map(); } // a damaged catalogue: the tables as mdb-reader gives them
    const c = found.get(name);
    if (!c) return t;
    const kept = made.get(name);
    if (kept) return kept;
    let bytes: Table | undefined;
    try { db ??= new Database(file, password ?? ''); bytes = bytesTable(name, db, c); } catch { bytes = undefined; }
    const out = calculatedTable(t, bytes, c.kinds, db ?? { format: undefined });
    made.set(name, out);
    return out;
  };
}
