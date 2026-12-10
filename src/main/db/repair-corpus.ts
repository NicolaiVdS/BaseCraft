// A base for the repair tests: many tables (indexes, keys, long texts, attachments), objects, pictures. Deterministic.
import zlib from 'node:zlib';
import { CANON } from '../../shared/coerce';
import { defaultProps, type FieldDef, type FieldProps, type FieldType, type TableDesign } from '../../shared/field-types';
import { putAttachmentSet } from './attachments';
import { createBaseFile, openBaseFile } from './file-format';
import { saveRelation } from './relations';
import { createTable, reconcile } from './schema';
import { saveObject } from './objects';

const f = (name: string, type: FieldType, o: Partial<FieldProps> = {}): FieldDef => ({ name, props: { ...defaultProps(type), ...o } });
/** Small deterministic generator (the tests must replay the same base). */
const rng = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** A PNG in structure (signature, chunks with their checksums), its image data being filler: enough for the gallery and for a checksum check. */
function png(bytes: number, seed: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8;
  const idat = Buffer.from(Array.from({ length: bytes }, (_, k) => (k * 7 + seed) % 256));
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
}

export interface Corpus { path: string; tables: string[]; rowsPerTable: number }

export function buildCorpus(path: string, opts: { tables?: number; rows?: number; objects?: number } = {}): Corpus {
  const nTables = opts.tables ?? 20, rows = opts.rows ?? 1500, nObjects = opts.objects ?? 8;
  createBaseFile(path, '0.0.0');
  const db = openBaseFile(path, 'write', '0.0.0').db;
  const rand = rng(7);
  const tables: string[] = [];
  try {
    reconcile(db);
    for (let i = 1; i <= nTables; i++) {
      const name = `Table${String(i).padStart(2, '0')}`;
      tables.push(name);
      const design: TableDesign = { name, fields: [
        f('Id', 'autoNumber'), f('Name', 'shortText', { size: 60, indexed: i % 3 === 0 ? 'yesNoDuplicates' : 'yesDuplicates' }),
        f('Note', 'longText'), f('Qty', 'number', { numberSize: 'longInteger' }), f('Price', 'currency'), f('When', 'dateTime'),
        f('Flag', 'yesNo'), f('Ref', 'number', { numberSize: 'longInteger' }), ...(i === 3 ? [f('Files', 'attachment')] : []),
      ], indexes: i % 4 === 0 ? [{ name: 'QtyPrice', unique: false, fields: [{ name: 'Qty', desc: false }, { name: 'Price', desc: true }] }] : undefined };
      createTable(db, design);
    }
    for (let i = 2; i <= nTables; i += 2) { // a relation of every second table to the one before
      const r = saveRelation(db, { name: '', parentTable: tables[i - 2]!, parentFields: ['Id'], childTable: tables[i - 1]!, childFields: ['Ref'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 }, null, CANON);
      if (!r.ok) throw new Error(`relation ${tables[i - 1]}: ${r.reason}`);
    }
    db.exec('BEGIN');
    tables.forEach((name, t) => {
      const hasFiles = name === 'Table03';
      const ins = db.prepare(`INSERT INTO "${name}" ("Name","Note","Qty","Price","When","Flag","Ref"${hasFiles ? ',"Files"' : ''}) VALUES (?,?,?,?,?,?,?${hasFiles ? ',?' : ''})`);
      const count = rows + t * 7; // the tables differ in size: a table whose entry is lost is told by its counter
      for (let r = 1; r <= count; r++) {
        const long = r % 97 === 0 ? 'x'.repeat(5000 + Math.floor(rand() * 4000)) : `note ${t}-${r} ` + 'y'.repeat(Math.floor(rand() * 120));
        const ref = t % 2 === 1 ? 1 + Math.floor(rand() * (rows + (t - 1) * 7)) : 0; // children of an even index table point to the parent's rows
        const args: (string | number | null)[] = [`name ${t}-${r}-${Math.floor(rand() * 1e6)}`, long, Math.floor(rand() * 1000), Math.round(rand() * 1e5) / 100,
          `2026-${String(1 + (r % 12)).padStart(2, '0')}-${String(1 + (r % 28)).padStart(2, '0')}`, r % 2, ref || null];
        if (hasFiles) args.push(r % 50 === 0 ? putAttachmentSet(db, [{ name: `f${r}.bin`, data: new Uint8Array(Buffer.from('abc'.repeat(300 + (r % 400)))) }]) : null);
        ins.run(...args);
      }
    });
    db.exec('COMMIT');
    for (let n = 0; n < nObjects; n++) {
      for (const kind of ['form', 'report', 'query', 'macro', 'module'] as const) {
        const text = n === 0 ? 'z'.repeat(20000) : `object ${n} `.repeat(200);
        const ok = saveObject(db, kind, `${kind}${n}`, { formatVersion: '1.0', text, ...(kind === 'query' ? { sql: `SELECT * FROM ${tables[n % nTables]}` } : {}) }, null);
        if (!ok.ok) throw new Error(`object ${kind}${n}`);
      }
    }
    const pic = db.prepare("INSERT INTO bc_resources (name, type, data, created, modified) VALUES (?, 'png', ?, '2026-01-01', '2026-01-01')");
    for (let n = 0; n < 5; n++) pic.run(`picture${n}`, png(9000 + n * 3000, n));
  } finally {
    db.close();
  }
  return { path, tables, rowsPerTable: rows };
}
