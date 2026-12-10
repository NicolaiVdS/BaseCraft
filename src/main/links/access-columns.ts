// The columns of an .accdb that mdb-reader 3.2.0 misreads or cannot read, and the one place that gives them right. The table's definition is
// shown to mdb-reader with those columns declared as bytes (calculated, Date/Time Extended) or as numbers (Attachment and multivalued: the
// number that links a row to its files or values), and BaseCraft decodes them. Nothing of mdb-reader is patched.
//  - calculated: 16-byte header, length, value (access-calculated.ts); the type of the result is the ResultType property (MSysObjects.LvProp)
//  - Date/Time Extended (type 0x14): a 42-byte ASCII slot (access-extended-date.ts)
//  - Attachment / multivalued (type 0x12): the cell is a Long, the complex id; the hidden table of the column comes from MSysComplexColumns
//  - OLE Object (type 0x0b): read as the 12-byte cell, its content by `oleBytes` (mdb-reader fails from 16 MiB, and a whole page of them would sit in memory)
//  - Hyperlink: a Long Text whose flags byte has 0x80
//  - Replication ID (type 0x0f): mdb-reader gives lower case without braces: spelled here as Access shows it, {UPPER CASE}
import type MDBReader from 'mdb-reader';
import type { Column, Table } from 'mdb-reader';
import { inflateSync } from 'node:zlib';
import type { Database } from 'mdb-reader-database';
import { noteUnread } from './access-guard';
import { ATTACHMENT_MAX_BYTES } from '../../shared/attachments';
import { Table as RawTable } from 'mdb-reader-lib/Table.js';
import { definition, OFF, pageSource, readProperties } from '../import/access-file-structure';
import { calculatedValue, LONG_TEXT, TYPES } from './access-calculated';
import { extendedDate } from './access-extended-date';

const CALCULATED = 0xc0, EXT_FLAGS = 16, FLAGS = 15, HYPERLINK = 0x80; // in a column's definition
const BINARY = 0x09, LONG_BINARY = 0x0b, LONG = 0x04, MEMO = 0x0c, COMPLEX = 0x12, EXTENDED = 0x14; // column types

export interface ComplexColumn { flatPage: number; kind: 'attachment' | 'value'; valueType?: Column['type']; valueSize?: number; precision?: number; scale?: number; /** the hidden table's own properties blob: the list of choices of a multivalued field is kept there, on its Value column */ list?: Buffer }
/** What is special in a table, by lower-case column name. `calculated`: the ResultType (-1: none known, the column is left out). */
export interface SpecialColumns { calculated: ReadonlyMap<string, number>; extended: ReadonlySet<string>; hyperlink: ReadonlySet<string>; complex: ReadonlyMap<string, ComplexColumn>; ole: ReadonlySet<string> }

const EMPTY: SpecialColumns = { calculated: new Map(), extended: new Set(), hyperlink: new Set(), complex: new Map(), ole: new Set() };
const known = new WeakMap<Table, SpecialColumns>();
const pagesOf = new WeakMap<Table, () => Database>();
/** The special columns of a table `openAccess`'s reader gave. */
export const specialColumns = (t: Table): SpecialColumns => known.get(t) ?? EMPTY;

type Format = { format: unknown };
const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const guid = (s: string) => (GUID.test(s) ? `{${s.toUpperCase()}}` : s);

/** `t` with its special columns read right. `bytes`: the same table, those columns as bytes or numbers (undefined: out of reach, those columns are
 *  left out). `kinds`: the ResultType of each calculated column (lower-case name). A column that cannot be read is a binary one: BaseCraft
 *  leaves it out and names it. */
export function calculatedTable(t: Table, bytes: Pick<Table, 'getData'> | { getData(o?: { columns?: string[] }): Record<string, unknown>[] } | undefined, kinds: ReadonlyMap<string, number>, db: Format, special?: SpecialColumns): Table {
  const kindOf = (name: string) => kinds.get(name.toLowerCase());
  const getColumns = () => t.getColumns().map((c) => {
    const k = kindOf(c.name);
    if (k !== undefined) {
      const type = bytes && TYPES[k];
      if (!type) return { ...c, type: 'binary' } as Column;
      // ponytail: a Decimal result has no declared scale (each value has its own): 10 decimals, what is beyond is rounded
      return { ...c, type, ...(type === 'text' ? { size: 510 } : {}), ...(type === 'numeric' ? { precision: 28, scale: 10 } : {}) } as Column;
    }
    if (c.type === 'datetimextended' && !bytes) return { ...c, type: 'binary' } as Column;
    if (c.type === 'complex' && !(bytes && special?.complex.has(c.name.toLowerCase()))) return { ...c, type: 'binary' } as Column;
    return c;
  });
  const out = {
    name: t.name, rowCount: t.rowCount, columnCount: t.columnCount, getColumns,
    getColumn: (name: string) => { const c = getColumns().find((x) => x.name === name); if (!c) throw new Error(`Could not find column with name ${name}`); return c; },
    getColumnNames: () => t.getColumnNames(),
    getData: (o?: Parameters<Table['getData']>[0]) => {
      const types = new Map(getColumns().map((c) => [c.name, c.type]));
      return ((bytes ?? t).getData(o as never) as Record<string, unknown>[]).map((row) => {
        for (const name of Object.keys(row)) {
          const k = kindOf(name), v = row[name];
          if (k !== undefined) { if (bytes) row[name] = calculatedValue(k, v as Buffer | null, db); }
          else if (types.get(name) === 'datetimextended' && Buffer.isBuffer(v)) row[name] = extendedDate(v) ?? v.toString('latin1'); // not a date: the text, which `stored` cannot take and the import counts
          if (types.get(name) === 'repid' && typeof v === 'string') row[name] = guid(v);
        }
        return row;
      });
    },
  } as unknown as Table;
  if (special) known.set(out, special);
  return out;
}

interface TableInfo { page: number; kinds: Map<string, number>; lv?: Buffer }

/** Every user table of the catalogue, with the calculated columns it has. */
function catalogue(objects: Table): Map<string, TableInfo> {
  const out = new Map<string, TableInfo>();
  const mark = Buffer.from('ResultType', 'utf16le');
  for (const o of objects.getData({ columns: ['Id', 'Name', 'Type', 'LvProp'] }) as { Id: number; Name: string; Type: number; LvProp: Buffer | null }[]) {
    if (o.Type !== 1) continue;
    const kinds = new Map<string, number>();
    if (o.LvProp?.includes(mark)) for (const [name, p] of readProperties(o.LvProp)?.fields ?? []) { const k = p.get('ResultType'); if (typeof k === 'number' && p.get('Expression')) kinds.set(name, k); }
    out.set(o.Name, { page: o.Id & 0x00ffffff, kinds, ...(HIDDEN.test(o.Name) && o.LvProp ? { lv: o.LvProp } : {}) });
  }
  return out;
}

/** The hidden table of an Attachment or multivalued column: its FileData is read as mdb-reader reads it, not as an OLE field. */
const HIDDEN = /^f_[0-9a-f]{32}_/i;
type Resolve = (key: string) => ComplexColumn | undefined;

/** The pages of the table definition at `page`, or undefined: no such page, not a definition, a chain that loops or is too long. mdb-reader
 *  follows the next-page pointer of a definition without end, so every table built on a page number read from the file goes through here first. */
export function safeTable(db: Database, name: string, page: number, pages: Pick<Database, 'getPage' | 'findPageRow' | 'format'> = db): Table | undefined {
  try {
    if (!definition((n) => { try { return db.getPage(n); } catch { return undefined; } }, page)) return undefined;
    return new RawTable(name, pages, page);
  } catch { return undefined; }
}

/** Calls `fn(lower-case name, offset of the column's entry)` for each column of a joined table definition. */
function walkColumns(def: Buffer, fn: (key: string, at: number) => void): void {
  let cur = OFF.realStart + def.readInt32LE(OFF.real) * OFF.realEntry;
  const n = def.readUInt16LE(OFF.columns);
  for (let i = 0, names = cur + n * OFF.column; i < n; i++, cur += OFF.column) {
    const l = def.readUInt16LE(names);
    fn(def.toString('utf16le', names + 2, names + 2 + l).toLowerCase(), cur);
    names += 2 + l;
  }
}
const pagesOfDb = (db: Database) => (n: number): Buffer | undefined => { try { return db.getPage(n); } catch { return undefined; } };
/** `name` at `page` as a table whose definition `edit` has changed (its pages joined: no next one). */
function editedTable(name: string, db: Database, page: number, edit: (def: Buffer) => void): Table | undefined {
  const def = definition(pagesOfDb(db), page);
  if (!def) return undefined;
  def.writeUInt32LE(0, 4);
  edit(def);
  return new RawTable(name, { format: db.format, getPage: (p: number) => (p === page ? def : db.getPage(p)), findPageRow: (p: number) => db.findPageRow(p) }, page);
}

/** The lower-case names of the Long Text columns of the table at `page` that Access marks as hyperlinks. */
function hyperlinksOf(db: Database, page: number): Set<string> {
  const out = new Set<string>();
  const def = definition(pagesOfDb(db), page);
  if (def) walkColumns(def, (key, at) => { if (def[at] === MEMO && (def[at + FLAGS]! & HYPERLINK) !== 0) out.add(key); });
  return out;
}

/** The table at `page` with its special columns declared as bytes or numbers; fills `into` (and drops from `kinds` the columns the definition does not mark). */
function bytesTable(name: string, db: Database, page: number, kinds: Map<string, number>, into: { extended: Set<string>; complex: Map<string, ComplexColumn>; ole: Set<string> }, resolve: Resolve, ole: boolean): Table | undefined {
  const marked = new Set<string>();
  const table = editedTable(name, db, page, (def) => walkColumns(def, (key, cur) => {
    const type = def[cur]!;
    if ((def[cur + EXT_FLAGS]! & CALCULATED) === CALCULATED) {
      marked.add(key);
      def[cur] = kinds.get(key) === LONG_TEXT ? LONG_BINARY : BINARY;
    } else if (type === LONG_BINARY && ole) {
      into.ole.add(key);
      def[cur] = BINARY; // its cell as it is: 12 bytes
    } else if (type === EXTENDED) {
      into.extended.add(key);
      def[cur] = BINARY; // its 42 bytes, fixed length as the definition says
    } else if (type === COMPLEX) {
      const c = resolve(key);
      if (c) { into.complex.set(key, c); def[cur] = LONG; } else def[cur] = BINARY; // a column whose hidden table is not found: bytes, left out and named
    }
  }));
  if (!table) return undefined;
  for (const k of [...kinds.keys()]) if (!marked.has(k)) kinds.delete(k);
  for (const k of marked) if (!kinds.has(k)) kinds.set(k, -1); // no known result type: left out
  return table;
}

/** Makes `r`, the reader of the Access file `file`, give its special columns right. `jet3` (Access 97): its definitions are not read here, so
 *  its columns are left as mdb-reader gives them. The catalogue is looked at on the first table
 *  asked for; the pages are opened again (for a protected file: its key derived once more, once for the reader) only when a table has a
 *  column that needs its definition (calculated, extended, Attachment, multivalued), or when `hyperlink` is read. */
export function readSpecialColumns(r: MDBReader, file: Buffer, password?: string, jet3 = false): void {
  const plain = r.getTable.bind(r);
  let tables: Map<string, TableInfo> | undefined;
  let complexRows: { ConceptualTableID: number; ColumnName: string; FlatTableID: number }[] | undefined;
  const made = new Map<string, Table>();
  r.getTable = (name: string) => {
    const t = plain(name);
    if (/^MSys/i.test(name)) return t;
    const kept = made.get(name);
    if (kept) return kept;
    let cols: Column[];
    try { cols = t.getColumns(); } catch { return t; }
    const done = (out: Table) => { made.set(name, out); return out; };
    if (jet3) return done(calculatedTable(t, undefined, new Map(), { format: undefined }));
    if (!tables) try { tables = catalogue(plain('MSysObjects')); } catch { tables = new Map(); } // a damaged catalogue: the tables as mdb-reader gives them
    const info = tables.get(name);
    const types = new Set(cols.map((c) => c.type));
    if (!info) return done(calculatedTable(t, t, new Map(), { format: undefined }));
    let db: Database | undefined;
    const pages = () => (db ??= pageSource(r, file, password));
    const into = { extended: new Set<string>(), complex: new Map<string, ComplexColumn>(), ole: new Set<string>() };
    const kinds = new Map(info.kinds);
    let bytes: Table | undefined = t;
    if (kinds.size || types.has('datetimextended') || types.has('complex') || (types.has('ole') && !HIDDEN.test(name))) {
      try {
        const resolve: Resolve = (key) => {
          try {
            complexRows ??= plain('MSysComplexColumns').getData({ columns: ['ConceptualTableID', 'ColumnName', 'FlatTableID'] }) as NonNullable<typeof complexRows>;
            const row = complexRows.find((x) => (x.ConceptualTableID & 0x00ffffff) === info.page && String(x.ColumnName).toLowerCase() === key);
            if (!row) return undefined;
            const flatPage = row.FlatTableID & 0x00ffffff;
            const flat = safeTable(pages(), 'flat', flatPage)?.getColumns();
            if (!flat) return undefined;
            if (flat.some((c) => c.name === 'FileData')) return { flatPage, kind: 'attachment' };
            const value = flat.find((c) => c.name === 'Value');
            const list = [...(tables?.values() ?? [])].find((x) => x.page === flatPage)?.lv;
            return value ? { flatPage, kind: 'value', valueType: value.type, valueSize: value.size, ...(list ? { list } : {}), ...(value.precision !== undefined ? { precision: value.precision } : {}), ...(value.scale !== undefined ? { scale: value.scale } : {}) } : undefined;
          } catch { return undefined; }
        };
        bytes = bytesTable(name, pages(), info.page, kinds, into, resolve, !HIDDEN.test(name));
      } catch { bytes = undefined; }
    }
    // the hyperlink set is read from the definition only when something asks for it
    let marks: Set<string> | undefined;
    const special: SpecialColumns = { calculated: kinds, extended: into.extended, complex: into.complex, ole: into.ole,
      get hyperlink() { try { return (marks ??= hyperlinksOf(pages(), info.page)); } catch { return new Set<string>(); } } };
    const out = calculatedTable(t, bytes, kinds, db ?? { format: undefined }, special);
    pagesOf.set(out, pages);
    return done(out);
  };
}

// ---- long values and attachments ---------------------------------------------------------------------------------------------------------

export type PageReader = Pick<Database, 'getPage' | 'findPageRow'>;
const FILE_HEADER_SLACK = 64 * 1024; // what an attachment's own header may add to the file
/** The most a stored (maybe deflated) cell may hold: an incompressible file at the limit, its header and the wrapper. */
export const STORED_MAX = ATTACHMENT_MAX_BYTES + FILE_HEADER_SLACK + 8;

/** The bytes of a long value (Long Text, OLE, an attachment's FileData) from its 12-byte cell. The length is the low 30 bits of the first four
 *  bytes, the kind the top two (mdb-reader keeps 24 bits of the length and a whole byte of kind: it fails from 16 MiB). Pages are followed at most once.
 *  'tooLarge': longer than `max`, not read. null: damaged (a page missing, a chain that loops or ends short, a length that lies). */
export function longValue(db: PageReader, cell: Buffer, max: number): Buffer | 'tooLarge' | null {
  if (cell.length < 8) return null;
  const length = cell.readUInt32LE(0) & 0x3fffffff, kind = cell[3]! & 0xc0;
  if (length > max) return 'tooLarge';
  try {
    if (kind === 0x80) return cell.length >= 12 + length ? Buffer.from(cell.subarray(12, 12 + length)) : null; // inline
    if (kind === 0x40) { const row = db.findPageRow(cell.readUInt32LE(4)); return row.length >= length ? Buffer.from(row.subarray(0, length)) : null; } // one page
    if (kind !== 0) return null;
    const out = Buffer.alloc(length), seen = new Set<number>();
    let at = cell.readUInt32LE(4), done = 0;
    while (done < length) {
      if (at === 0 || seen.has(at)) return null;
      seen.add(at);
      const row = db.findPageRow(at);
      if (row.length <= 4) return null;
      at = row.readUInt32LE(0);
      const n = Math.min(row.length - 4, length - done);
      row.copy(out, done, 4, 4 + n);
      done += n;
    }
    return out;
  } catch (e) { noteUnread(e, 'MSysAccessStorage'); return null; }
}

/** What an attachment's FileData holds: `u32 flag` (0 raw, 1 deflate), `u32 length` (header and file), then (inflated) `u32 headerLength`,
 *  the header and the file. The inflated size is capped before it is made: a stream that lies cannot fill the memory. */
export function decodeAttachment(b: Buffer, max = ATTACHMENT_MAX_BYTES): Buffer | 'tooLarge' | null {
  if (b.length < 8) return null;
  const flag = b.readUInt32LE(0), declared = b.readUInt32LE(4);
  if (flag > 1) return null;
  if (declared > max + FILE_HEADER_SLACK) return 'tooLarge';
  let content = b.subarray(8);
  if (flag === 1) { try { content = inflateSync(content, { maxOutputLength: max + FILE_HEADER_SLACK }); } catch { return null; } }
  if (content.length < 4) return null;
  const head = content.readUInt32LE(0), end = Math.min(declared, content.length);
  if (head < 4 || head > end || content.length < declared) return null; // content shorter than its declared length: cut, damaged
  const file = content.subarray(head, end);
  return file.length > max ? 'tooLarge' : Buffer.from(file);
}

/** The content of an OLE Object cell (its 12 bytes, as a table that `specialColumns(t).ole` names gives them), up to a stored attachment's size. */
export function oleBytes(t: Table, cell: Buffer): Buffer | 'tooLarge' | null {
  const pages = pagesOf.get(t)?.();
  return pages ? longValue(pages, cell, STORED_MAX) : null;
}

/** A file of an attachment cell. `read` gives it when asked (one at a time: nothing is kept); 'tooLarge' sets `size`. */
export interface AccessFile { name: string; read(): Buffer | 'tooLarge' | null; size?: number }

/** The files of an Attachment column by complex number. The hidden table is read once (its FileData as the cells, not the files); each file is read by `read()`. */
export function attachmentsOf(t: Table, column: string): Map<number, AccessFile[]> {
  const c = specialColumns(t).complex.get(column.toLowerCase());
  const pages = pagesOf.get(t)?.();
  if (!c || c.kind !== 'attachment' || !pages) throw new Error('not an attachment column');
  const flat = editedTable('flat', pages, c.flatPage, (def) => walkColumns(def, (key, at) => { if (key === 'filedata' && def[at] === LONG_BINARY) def[at] = BINARY; }));
  if (!flat) throw new Error('damaged hidden table');
  const fk = flat.getColumns().find((x) => x.type === 'long' && !x.autoLong && !/^file(name|type|data|url|timestamp|flags)$/i.test(x.name));
  if (!fk) throw new Error('no foreign key');
  const out = new Map<number, AccessFile[]>();
  for (const row of flat.getData({ columns: [fk.name, 'FileName', 'FileData'] })) {
    const id = row[fk.name];
    if (typeof id !== 'number') continue;
    const cell = row.FileData;
    const file: AccessFile = { name: typeof row.FileName === 'string' ? row.FileName : '', read: () => {
      if (!Buffer.isBuffer(cell)) return null;
      const stored = longValue(pages, cell, STORED_MAX);
      if (stored === 'tooLarge') { file.size = cell.readUInt32LE(0) & 0x3fffffff; return 'tooLarge'; }
      if (!stored) return null;
      const data = decodeAttachment(stored);
      if (data === 'tooLarge') file.size = stored.length >= 8 ? stored.readUInt32LE(4) : 0;
      return data;
    } };
    (out.get(id) ?? out.set(id, []).get(id)!).push(file);
  }
  return out;
}

export const VALUES_SLICE = 10000; // rows of a hidden table read between two looks at Stop (skipping rows costs a look at each page's header, not their decoding)
/** The values of a multivalued column by complex number, in the order the hidden table's own AutoNumber gives them. The hidden table is read once, in
 *  slices of VALUES_SLICE rows: `between(rows read so far)` is awaited after each, so that the caller can show progress and look at Stop (it may throw).
 *  A Replication ID is spelled as everywhere else ({UPPER CASE}). Throws when the column is not multivalued or its hidden table is damaged. */
export async function valuesOf(t: Table, column: string, between?: (rows: number) => Promise<void>): Promise<Map<number, (string | number | bigint)[]>> {
  const c = specialColumns(t).complex.get(column.toLowerCase());
  const pages = pagesOf.get(t)?.();
  if (!c || c.kind !== 'value' || !pages) throw new Error('not a multivalued column');
  const flat = editedTable('flat', pages, c.flatPage, () => {});
  if (!flat) throw new Error('damaged hidden table');
  const cols = flat.getColumns();
  const value = cols.find((x) => /^value$/i.test(x.name));
  const fk = cols.find((x) => x.type === 'long' && !x.autoLong && !/^value$/i.test(x.name));
  const own = cols.find((x) => x.autoLong);
  if (!value || !fk) throw new Error('no foreign key');
  const rows: Record<string, unknown>[] = [];
  for (let at = 0; ; at += VALUES_SLICE) {
    const slice = flat.getData({ columns: [fk.name, value.name, ...(own ? [own.name] : [])], rowOffset: at, rowLimit: VALUES_SLICE });
    for (const r of slice) rows.push(r);
    await between?.(rows.length);
    if (slice.length < VALUES_SLICE) break;
  }
  if (own) rows.sort((a, b) => Number(a[own.name]) - Number(b[own.name]));
  const out = new Map<number, (string | number | bigint)[]>();
  for (const row of rows) {
    const id = row[fk.name], v = row[value.name];
    if (typeof id !== 'number' || v === null || v === undefined) continue;
    const x = value.type === 'repid' && typeof v === 'string' ? guid(v) : v as string | number | bigint;
    (out.get(id) ?? out.set(id, []).get(id)!).push(x);
  }
  return out;
}

/** The properties of a multivalued field's list of choices (DisplayControl, RowSourceType, RowSource, BoundColumn...) as the file keeps them: on the
 *  Value column of the hidden table, not on the field. Undefined when the file has none. */
export function valueProps(t: Table, column: string): Record<string, string | number | boolean> | undefined {
  const list = specialColumns(t).complex.get(column.toLowerCase())?.list;
  const props = list && readProperties(list)?.fields.get('value');
  return props && props.size ? Object.fromEntries(props) as Record<string, string | number | boolean> : undefined;
}
