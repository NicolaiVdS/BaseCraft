// Access import without Microsoft Access: the structure of the tables (keys, indexes, field properties, table properties) read
// from the file itself, in the shape resources/access-export.ps1 gives, so that withStructure lays it over the design unchanged.
// Field and table properties: MSysObjects.LvProp ("MR2" blob). Indexes: the table definition page (TDEF), Jet 4 / ACE offsets
// (mdbtools HACKING, Jackcess TableImpl/IndexData). Jet 3 (.mdb of Access 97) is not read: undefined is
// returned and the import goes on as it does without a structure. Anything not understood leaves the table out, never a guess.
import type MDBReader from 'mdb-reader';
import { Database } from 'mdb-reader-database';
import type { ExportField, ExportIndex, ExportTable } from '../../shared/access-export';

type Value = string | number | boolean;
const PAGE = 4096; // Jet 4 / ACE
const TDEF = 2; // page type of a table definition
const SYSTEM = 0x80000002; // MSysObjects.Flags: system object, or hidden by Access (as an attachment's data table)
const MAX_TDEF_PAGES = 64, MAX_TDEF_BYTES = 4 * 1024 * 1024; // a real table definition is a few pages
const COMPLEX = 0x12; // column type: attachment or multi-value
// Offsets of the Jet 4 / ACE table definition page (as mdb-reader's JetFormat has them).
export const OFF = { columns: 45, logical: 47, real: 51, realStart: 63, realEntry: 12, column: 25, colNum: 5, realDef: 52, logicalDef: 28, realMax: 10 };

/** The properties DAO reports for a field, which the export keeps in `props` (the rest are fields of the export entry itself). */
const FIELD_PROPS = ['Caption', 'Description', 'Format', 'InputMask', 'DecimalPlaces', 'TextFormat', 'DisplayControl', 'RowSourceType', 'RowSource',
  'BoundColumn', 'ColumnCount', 'ColumnHeads', 'ColumnWidths', 'ListRows', 'ListWidth', 'LimitToList', 'AllowValueListEdits', 'Expression'];

type PropMap = Map<string, Value>;
export interface Properties { table: PropMap; fields: Map<string, PropMap> }

/** The properties of a table (`table`) and of each of its fields (`fields`, by lower-case name) from a LvProp blob; undefined when it is
 *  not a Jet 4 / ACE one ("MR2") or its layout is not what is expected. */
export function readProperties(b: Buffer | null | undefined): Properties | undefined {
  if (!b || b.length < 8 || b.toString('latin1', 0, 4) !== 'MR2\0') return undefined;
  try {
    const out: Properties = { table: new Map(), fields: new Map() };
    let names: string[] = [];
    for (let p = 4; p < b.length;) {
      const len = b.readUInt32LE(p), type = b.readUInt16LE(p + 4);
      if (len < 6 || p + len > b.length) return undefined;
      if (type === 0x80) {
        names = [];
        for (let q = p + 6; q < p + len;) { const l = b.readUInt16LE(q); names.push(b.toString('utf16le', q + 2, q + 2 + l)); q += 2 + l; }
      } else if (type === 0 || type === 1) {
        // [int32 length of what names the owner][int16 length][name]: the owner (a field; empty for the table), then its properties
        const head = b.readUInt32LE(p + 6);
        const nl = b.readUInt16LE(p + 10);
        const owner = b.toString('utf16le', p + 12, p + 12 + nl);
        const props: PropMap = new Map();
        for (let q = p + 6 + head; q < p + len;) {
          const el = b.readUInt16LE(q);
          if (el < 8 || q + el > p + len) return undefined;
          const kind = b[q + 3]!, idx = b.readUInt16LE(q + 4), dl = b.readUInt16LE(q + 6);
          const d = b.subarray(q + 8, q + 8 + dl);
          const whole = d.length === dl && 8 + dl <= el; // a property cut short is skipped alone, not the blob
          const name = names[idx];
          let v: Value | undefined;
          if (!whole) v = undefined;
          else if (kind === 1) v = d.some((x) => x !== 0);
          else if (kind >= 2 && kind <= 4) v = dl === 1 ? d[0] : dl === 2 ? d.readInt16LE(0) : dl === 4 ? d.readInt32LE(0) : undefined; // by size: a byte, an Integer, a Long
          else if (kind === 10 || kind === 12) v = d.toString('utf16le');
          if (name !== undefined && v !== undefined) props.set(name, v);
          q += el;
        }
        // a second chunk of the same owner adds to the first
        const into = type === 0 ? out.table : (out.fields.get(owner.toLowerCase()) ?? out.fields.set(owner.toLowerCase(), new Map()).get(owner.toLowerCase())!);
        for (const [k, v] of props) into.set(k, v);
      }
      p += len;
    }
    return out;
  } catch { return undefined; }
}

const str = (m: PropMap, k: string): string => { const v = m.get(k); return typeof v === 'string' ? v : ''; };
const flag = (m: PropMap, k: string): boolean => m.get(k) === true;

/** The pages of a table definition, joined as mdb-reader joins them (the first whole, the next ones without their 8-byte header). */
export function definition(page: (n: number) => Buffer | undefined, first: number): Buffer | undefined {
  const parts: Buffer[] = [];
  let size = 0;
  const seen = new Set<number>();
  for (let n = first; n > 0; ) {
    const cur = page(n);
    if (seen.has(n) || !cur || cur.length < 8 || cur[0] !== TDEF || cur[1] !== 1) return undefined; // not a table definition
    seen.add(n);
    size += cur.length;
    if (parts.length >= MAX_TDEF_PAGES || size > MAX_TDEF_BYTES) return undefined; // a hostile chain: nothing is read
    parts.push(parts.length ? cur.subarray(8) : cur);
    n = cur.readUInt32LE(4);
  }
  return parts.length ? Buffer.concat(parts) : undefined;
}

/** The columns (number → name) and indexes of a table definition page. */
function readDefinition(t: Buffer): { columns: Map<number, { name: string; complex: boolean }>; indexes: ExportIndex[] } | undefined {
  try {
    const nCols = t.readUInt16LE(OFF.columns), nLogical = t.readInt32LE(OFF.logical), nReal = t.readInt32LE(OFF.real);
    if (nCols > 255 || nLogical < 0 || nLogical > 1000 || nReal < 0 || nReal > 1000) return undefined;
    let cur = OFF.realStart + nReal * OFF.realEntry;
    let names = cur + nCols * OFF.column;
    const columns = new Map<number, { name: string; complex: boolean }>();
    for (let i = 0; i < nCols; i++, cur += OFF.column) {
      const l = t.readUInt16LE(names);
      columns.set(t.readUInt16LE(cur + OFF.colNum), { name: t.toString('utf16le', names + 2, names + 2 + l), complex: t[cur] === COMPLEX });
      names += 2 + l;
    }
    const real: { cols: { name: string; desc: boolean }[]; unique: boolean; complex: boolean }[] = [];
    for (let i = 0; i < nReal; i++, names += OFF.realDef) {
      const cols: { name: string; desc: boolean }[] = [];
      let complex = false;
      for (let k = 0; k < OFF.realMax; k++) {
        const n = t.readUInt16LE(names + 4 + k * 3);
        if (n === 0xffff) continue;
        const c = columns.get(n);
        if (c === undefined) return undefined;
        complex ||= c.complex;
        cols.push({ name: c.name, desc: (t[names + 6 + k * 3]! & 1) === 0 });
      }
      real.push({ cols, unique: (t[names + 4 + 30 + 12]! & 1) !== 0, complex });
    }
    const defs = names;
    names += nLogical * OFF.logicalDef;
    const indexes: ExportIndex[] = [];
    for (let i = 0; i < nLogical; i++) {
      const at = defs + i * OFF.logicalDef;
      const r = real[t.readInt32LE(at + 8)];
      const type = t[at + 23]!;
      const l = t.readUInt16LE(names);
      const name = t.toString('utf16le', names + 2, names + 2 + l);
      names += 2 + l;
      if (!r) return undefined;
      // Access's own: the index of an attachment or multi-value column, and the parent side of a relationship, are not in DAO's list
      if (r.complex || (type === 2 && t[at + 12] !== 2)) continue;
      indexes.push({ name, primary: type === 1, unique: r.unique, foreign: type === 2, fields: r.cols });
    }
    return { columns, indexes };
  } catch { return undefined; }
}

/** The structure of the tables of the Access file `file` (its bytes; `r`: the reader of the same file), as an export gives it. Undefined
 *  when the file is not Jet 4 / ACE, or its password is wrong. A table that cannot be read is left out. Tables are those of the file
 *  that are not system (MSys*, ~*) nor linked. */
export function readFileStructure(r: MDBReader, file: Buffer, password?: string): ExportTable[] | undefined {
  if (file.length < 2 * PAGE || file[0x14]! < 1) return undefined; // Jet 3 (version byte 0) is not read
  // The pages as mdb-reader itself reads them (decrypted with the password of an encrypted file). Its Database class is not exported: it comes
  // through the build alias `mdb-reader-database` (electron.vite.config.ts, vitest.config.ts), pinned with mdb-reader 3.2.0.
  let page: (n: number) => Buffer | undefined;
  try { const db = new Database(file, password ?? ''); page = (n) => { try { return db.getPage(n); } catch { return undefined; } }; } catch { return undefined; }
  let objects: { Id: number; Name: string; Type: number; Flags: number; LvProp: Buffer | null }[];
  try { objects = r.getTable('MSysObjects').getData({ columns: ['Id', 'Name', 'Type', 'Flags', 'LvProp'] }) as typeof objects; } catch { return undefined; }
  const tables: ExportTable[] = [];
  let tried = 0;
  for (const o of objects) {
    if (o.Type !== 1 || /^(MSys|~)/i.test(o.Name) || (o.Flags & SYSTEM) !== 0) continue; // system or hidden (the table of an attachment's files)
    tried++;
    const def = definition(page, o.Id & 0x00ffffff);
    const parsed = def && readDefinition(def);
    const props = o.LvProp ? readProperties(o.LvProp) : { table: new Map<string, Value>(), fields: new Map<string, PropMap>() }; // no blob: a table without any property
    if (!parsed || !props) continue;
    const fields: ExportField[] = [...parsed.columns.values()].map(({ name, complex }) => {
      const m = props.fields.get(name.toLowerCase()) ?? new Map<string, Value>();
      const kept: Record<string, Value> = {};
      for (const k of FIELD_PROPS) { const v = m.get(k); if (v !== undefined) kept[k] = v; }
      if (complex && kept.DisplayControl === undefined) kept.DisplayControl = 126; // an attachment: DAO gives it its control, a multi-value field stores its own
      return { name, type: 0, size: 0, attributes: 0, required: flag(m, 'Required'), allowZeroLength: flag(m, 'AllowZeroLength'),
        defaultValue: str(m, 'DefaultValue'), validationRule: str(m, 'ValidationRule'), validationText: str(m, 'ValidationText'), props: kept };
    });
    tables.push({ name: o.Name, validationRule: str(props.table, 'ValidationRule'), validationText: str(props.table, 'ValidationText'),
      description: str(props.table, 'Description'), fields, indexes: parsed.indexes });
  }
  return tried > 0 && tables.length === 0 ? undefined : tables; // nothing read at all: not understood
}
