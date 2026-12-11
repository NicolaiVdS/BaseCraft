// Repair of a damaged base (Access's Compact and Repair on a file it cannot open): what can be read is saved into a NEW file, the
// damaged file is never touched, and the report says exactly what was lost. Reading is SQLite's own (node:sqlite) on a scratch copy:
// table by table, by ranges of the row number around the damaged pages (the b-tree of the table is walked by `rowid >` and
// `rowid >=` seeks, so a bad leaf or interior page loses its own range and nothing else). Only when SQLite cannot load the schema
// (a damaged page of sqlite_master, a header gone) are the pages read by hand (raw-pages.ts) to list the tables, and the design
// BaseCraft keeps in its own bc_* tables makes again what the file no longer says.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { defaultProps, sameName, quoteIdent, type TableDesign, type FieldDef } from '../../shared/field-types';
import type { LostKind, LostObject, LostRange, RepairNote, RepairReport, RepairResult, RepairTable } from '../../shared/repair';
import { plainEntry, recoveryEntries } from '../../shared/repair';
import { attachmentFields } from './attachments';
import { CURRENT_FORMAT, FILE_EXTENSION, SYSTEM_DDL, createBaseFile, headerTorn, openBaseFile } from './file-format';
import { peekLock } from './lock';
import os from 'node:os';
import { definitionJson } from './objects';
import { RawFile, type Value } from './raw-pages';
import { createTable, createTableStatements, foreignKeyClauses, reconcile, sanitizeStoredProps, tableDesign, usableProps } from './schema';
import { applyTextKeys, dropTextKeyRule, isTextKeyTable, ruleFields } from './text-keys';
import { inTransaction } from './tx';
import { parseObject } from './props';

/** The stamp of a repaired file's name, as backupCopy writes it. */
const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
const stamp = (d: Date): string => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

export interface RepairOptions {
  /** The new file; absent: `<name>.repaired-<stamp>` beside the damaged one (never over a file). */
  target?: string;
  appVersion?: string;
  now?: Date;
  /** The sentence of a line of « Recovery Errors » (the caller's language); English when absent. */
  describe?: (e: ReturnType<typeof recoveryEntries>[number]) => string;
  /** The name of the table of errors, in the caller's language. */
  errorsTable?: string;
  /** A folder for the work files (the caller removes it, and with it what a cancelled repair left); default: a new one in the temporary folder. */
  workDir?: string;
  tick?: (phase: 'copy' | 'schema' | 'data' | 'finish', done: number, total: number, label?: string) => void;
}

// The schema text of a damaged file is run by prepare().run(), never exec(): SQLite compiles one statement and ignores what follows it.
const SYSTEM_NAMES = SYSTEM_DDL.map((s) => /CREATE TABLE (\w+)/.exec(s)![1]!);
const isSystem = (n: string) => SYSTEM_NAMES.includes(n);
/** The functions a table's own text may call (the length check of a short text, a date default, the plain scalar ones; never printf, randomblob, zeroblob, hex, replace, which can build a huge value). */
const TABLE_FUNCTIONS: ReadonlySet<string> = new Set(['length', 'integer', 'int', 'bigint', 'smallint', 'tinyint', 'text', 'real', 'varchar', 'nvarchar', 'char', 'nchar', 'character', 'decimal', 'numeric', 'float', 'double', 'in', 'check', 'key', 'unique', 'default', 'not', 'and', 'or', 'between', 'on', 'using', 'collate', 'date', 'time', 'datetime', 'julianday', 'strftime', 'abs', 'lower', 'upper', 'coalesce', 'ifnull', 'nullif', 'substr', 'trim', 'ltrim', 'rtrim', 'round', 'typeof', 'instr']);
/** Whether the text of a table taken from a damaged file is a plain CREATE TABLE this program may run: one statement, no query, no generated column, and no call but the
 *  closed list above (the length check, the type names that take a size, the words that open a parenthesis). Any other text is not run: the table is made again from the design. */
export function plainCreateTable(sql: string): boolean {
  const bare = sql.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|`[^`]*`|\[[^\]]*\]/g, '""').replace(/;\s*$/, '');
  if (!/^\s*CREATE\s+TABLE\b/i.test(bare) || /;|--|\/\*|\b(SELECT|GENERATED|AS)\b/i.test(bare)) return false;
  const rest = bare.replace(/^\s*CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?[^\s(]+/i, '').replace(/\bREFERENCES\s+[^\s(]+/gi, '');
  for (const m of rest.matchAll(/([A-Za-z_][\w$]*)\s*\(/g)) if (!TABLE_FUNCTIONS.has(m[1]!.toLowerCase())) return false;
  return true;
}
const MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const yieldLoop = () => new Promise<void>((r) => setImmediate(r));
const errcode = (e: unknown) => (e as { errcode?: number }).errcode;
/** Any failure of SQLite itself while reading (corrupt, not a database, short read, I/O): damage. Others are bugs and propagate. */
const damage = (e: unknown) => typeof errcode(e) === 'number';
const RID_MIN = -9007199254740991;

interface Entry { type: string; name: string; tbl: string; root: number; sql: string | null; /** made up from the design: the table is created again from it, with its keys */ synth?: boolean;
  /** found by what its pages look like: the row numbers its tree does not reach (it may be only a part of the table) */ partial?: LostRange[] }

// ---------- header ----------

/** The page size of the scratch copy: the header's when it holds, else the first size for which page 1 holds together. */
function pageSizeOf(file: string): { size: number; fromHeader: boolean } {
  const fd = fs.openSync(file, 'r');
  try {
    const h = Buffer.alloc(100);
    const n = fs.readSync(fd, h, 0, 100, 0);
    if (n === 100 && h.subarray(0, 16).equals(MAGIC)) {
      const v = h.readUInt16BE(16), size = v === 1 ? 65536 : v;
      if (size >= 512 && (size & (size - 1)) === 0) return { size, fromHeader: true };
    }
    for (const size of [4096, 8192, 1024, 2048, 16384, 32768, 65536]) {
      const raw = new RawFile(file, size);
      try { if (raw.pageCount >= 1 && raw.kind(1)) return { size, fromHeader: false }; } finally { raw.close(); }
    }
    return { size: 4096, fromHeader: false };
  } finally {
    fs.closeSync(fd);
  }
}

/** Puts the 100 bytes of page 1 in order on the scratch copy: what SQLite checks before reading anything. Returns whether the header was sound (its magic). */
function normalizeHeader(file: string, size: number): boolean {
  const fd = fs.openSync(file, 'r+');
  try {
    const h = Buffer.alloc(100);
    fs.readSync(fd, h, 0, 100, 0);
    const sound = h.subarray(0, 16).equals(MAGIC);
    if (!sound) h.fill(0, 16); // an overwritten header: nothing else in it can be trusted
    MAGIC.copy(h, 0);
    h.writeUInt16BE(size === 65536 ? 1 : size, 16);
    h[18] = 1; h[19] = 1; h[20] = 0; h[21] = 64; h[22] = 32; h[23] = 32; // rollback journal; the fixed payload fractions
    h.writeUInt32BE(1, 24); h.writeUInt32BE(1, 92); // the change counter and the « version valid for » agree: the page count below is believed
    h.writeUInt32BE(Math.floor(fs.fstatSync(fd).size / size), 28);
    h.writeUInt32BE(0, 32); h.writeUInt32BE(0, 36); // no free list: the scratch copy is only read, new pages go to its end
    h.writeUInt32BE(4, 44); // schema format
    h.writeUInt32BE(1, 56); // UTF-8
    h.writeUInt32BE(0, 52); h.writeUInt32BE(0, 64); // no auto-vacuum
    fs.writeSync(fd, h, 0, 100, 0);
    return sound;
  } finally {
    fs.closeSync(fd);
  }
}

// ---------- reading the pages by hand (the schema SQLite cannot load) ----------

/** The rows of sqlite_master read from the pages: the b-tree walked from page 1 when its root holds, else every page that looks like a leaf of it. */
function scanMaster(raw: RawFile, free: Set<number>): Entry[] {
  const out = new Map<string, Entry>();
  const take = (v: Value[]) => {
    if (v.length !== 5 || typeof v[0] !== 'string' || !['table', 'index'].includes(v[0]) || typeof v[1] !== 'string' || typeof v[2] !== 'string' || typeof v[3] !== 'number') return;
    const root = v[3], kind = raw.kind(root);
    if (root < 2 || root > raw.pageCount || (v[0] === 'table' ? kind !== 0x0d && kind !== 0x05 : kind !== 0x0a && kind !== 0x02)) return;
    if (v[4] !== null && typeof v[4] !== 'string') return;
    out.set(v[1], { type: v[0], name: v[1], tbl: v[2], root, sql: v[4] });
  };
  const seen = new Set<number>();
  const walk = (n: number, depth: number) => {
    if (seen.has(n) || depth > 8) return;
    seen.add(n);
    const kids = raw.children(n);
    if (kids) { for (const k of kids) walk(k, depth + 1); return; }
    const leaf = raw.leaf(n);
    if (leaf) for (const r of leaf.rows) take(r.values);
  };
  walk(1, 0);
  if (out.size === 0) { // page 1 does not hold: every leaf that looks like sqlite_master
    for (const [n, kind] of raw.pages()) {
      if (kind !== 0x0d || free.has(n) || n === 1) continue;
      const leaf = raw.leaf(n);
      if (leaf && leaf.rows.length && leaf.rows.every((r) => r.values.length === 5 && typeof r.values[0] === 'string' && ['table', 'index'].includes(r.values[0]))) for (const r of leaf.rows) take(r.values);
    }
  }
  return [...out.values()];
}

/** The roots of table b-trees nobody points to (and that are not free pages), with a sample of their first rows. */
function orphanRoots(raw: RawFile, free: Set<number>, known: Set<number>): { root: number; sample: Value[][]; min: number; max: number | null }[] {
  const referenced = new Set<number>(), tableKind = new Map<number, number>();
  for (const [n, kind] of raw.pages()) {
    if (kind === 0x0d || kind === 0x05) tableKind.set(n, kind);
    if (kind === 0x05) for (const c of raw.children(n) ?? []) referenced.add(c);
  }
  const out: { root: number; sample: Value[][]; min: number; max: number | null }[] = [];
  for (const n of tableKind.keys()) {
    if (referenced.has(n) || free.has(n) || known.has(n) || n === 1) continue;
    let p = n;
    for (let d = 0; d < 8 && tableKind.get(p) === 0x05; d++) p = raw.children(p)?.[0] ?? 0;
    const leaf = p ? raw.leaf(p) : null;
    if (!leaf || leaf.rows.length === 0) continue;
    if (leaf.rows.every((r) => r.values.length === 5 && typeof r.values[0] === 'string' && ['table', 'index'].includes(r.values[0]))) continue; // a leaf of sqlite_master
    let q = n; // the last row number of the tree: down its right edge
    for (let d = 0; d < 8 && tableKind.get(q) === 0x05; d++) q = raw.children(q)?.at(-1) ?? 0;
    const tail = q ? raw.leaf(q) : null;
    out.push({ root: n, sample: leaf.rows.slice(0, 8).map((r) => r.values), min: leaf.rows[0]!.rowid, max: tail?.rows.length ? tail.rows[tail.rows.length - 1]!.rowid : null });
  }
  return out;
}

const isText = (v: Value | undefined) => typeof v === 'string';
const isJson = (v: Value | undefined) => typeof v === 'string' && v.startsWith('{');
/** Whether the rows could be those of a bc_* table (its columns and what they hold). */
function systemShape(name: string, rows: Value[][]): boolean {
  const all = (f: (r: Value[]) => boolean) => rows.length > 0 && rows.every(f);
  switch (name) {
    case 'bc_meta': return all((r) => r.length === 2 && isText(r[0]) && isText(r[1])) && rows.some((r) => /^(format_major|format_minor|app_version|db_uuid|created_at|options)$/.test(String(r[0])));
    case 'bc_tables': return all((r) => r.length === 2 && isText(r[0]) && isJson(r[1])) && rows.some((r) => /"(created|modified|description|indexes)"|^\{\}$/.test(String(r[1])));
    case 'bc_fields': return all((r) => r.length === 4 && isText(r[0]) && isText(r[1]) && typeof r[2] === 'number' && isJson(r[3]));
    case 'bc_relations': return all((r) => r.length === 2 && isText(r[0]) && isJson(r[1])) && rows.some((r) => String(r[1]).includes('"parentTable"'));
    case 'bc_objects': return all((r) => r.length === 7 && ['query', 'form', 'report', 'macro', 'module'].includes(String(r[0])) && isText(r[1]) && isText(r[2]));
    case 'bc_sources': return all((r) => r.length === 3 && isText(r[0]) && isText(r[1]) && isJson(r[2]));
    case 'bc_links': return all((r) => r.length === 4 && isText(r[0]) && isText(r[1]) && isText(r[2]) && isJson(r[3]));
    case 'bc_resources': return all((r) => r.length === 5 && isText(r[0]) && ['png', 'jpeg', 'gif', 'webp'].includes(String(r[1])) && Buffer.isBuffer(r[2]));
    case 'bc_attachments': return all((r) => r.length === 6 && r[0] === null && typeof r[1] === 'number' && isText(r[2]) && isText(r[3]) && Buffer.isBuffer(r[4]));
    default: return false;
  }
}

/** Whether `rows` fit a field list (the storage class each type keeps). */
function fitsFields(fields: FieldDef[], rows: Value[][]): boolean {
  if (!rows.every((r) => r.length === fields.length)) return false;
  return rows.every((r) => fields.every((fd, i) => {
    const v = r[i]!, t = fd.props.type, num = typeof v === 'number' || typeof v === 'bigint';
    if (v === null) return true;
    switch (t) {
      case 'autoNumber': case 'yesNo': case 'attachment': return num;
      case 'shortText': case 'longText': case 'hyperlink': case 'dateTime': return typeof v === 'string';
      case 'number': return fd.props.numberSize === 'decimal' ? typeof v === 'string' : num;
      case 'currency': return num;
      default: return true;
    }
  }));
}

// ---------- the table of the damaged file, read by ranges ----------

interface Salvaged { saved: number; ranges: LostRange[]; singles: { rowid: number; label: string | null }[]; whole: boolean }

/** Walks `src.table` (rowid order) calling `onRow` for every row that can be read, and answers what could not: a range of row numbers for a
 *  bad page, a single row when only its overflow (long text, picture) is bad. `cols`: the quoted select list; `label`: columns that name a row. */
async function salvage(db: DatabaseSync, schema: string, table: string, cols: string, label: string | null, onRow: (rowid: number, v: unknown[]) => void): Promise<Salvaged> {
  const from = `${schema}.${quoteIdent(table)} NOT INDEXED`;
  const fast = db.prepare(`SELECT rowid AS bc_rowid, ${cols} FROM ${from} WHERE rowid > ? ORDER BY rowid`);
  fast.setReadBigInts(true);
  const next = db.prepare(`SELECT rowid AS r FROM ${from} WHERE rowid >= ? ORDER BY rowid LIMIT 1`);
  next.setReadBigInts(true);
  const one = db.prepare(`SELECT ${cols} FROM ${from} WHERE rowid = ?`);
  one.setReadBigInts(true);
  const named = label ? db.prepare(`SELECT ${label} FROM ${from} WHERE rowid = ?`) : null;
  const res: Salvaged = { saved: 0, ranges: [], singles: [], whole: false };
  let last = RID_MIN, n = 0;
  /** The first row at or after `y`: its number, null past the end of the table, undefined when the seek itself fails. */
  const seek = (y: number): number | null | undefined => {
    try {
      const r = next.get(y) as { r: bigint } | undefined;
      return r ? Number(r.r) : null;
    } catch (e) {
      if (!damage(e)) throw e;
      return undefined;
    }
  };
  let stuck = 0, before = RID_MIN - 1;
  for (;;) {
    // a damaged tree can hand out rows that never move `last` on (garbage pages): two turns without progress end the table, what follows is lost
    stuck = last === before ? stuck + 1 : 0;
    before = last;
    if (stuck >= 2) { res.ranges.push({ from: last === RID_MIN ? 1 : last + 1, to: null }); res.whole = res.saved === 0; return res; }
    try {
      for (const row of fast.iterate(last) as Iterable<Record<string, unknown>>) {
        const { bc_rowid, ...rest } = row;
        const rid = Number(bc_rowid);
        onRow(rid, Object.values(rest));
        last = Math.max(last, rid); // pages of one table may come out of order (swapped): their rows are still its rows
        res.saved++;
        if (++n % 4000 === 0) await yieldLoop();
      }
      return res;
    } catch (e) {
      if (!damage(e)) throw e;
    }
    // A page is unreadable just after `last`: the next row, or the range to skip.
    const r1 = seek(last + 1);
    if (r1 === null) return res; // nothing more
    if (r1 !== undefined) { // the next row is reachable, its payload is not (an overflow page): a single row
      try {
        const got1 = one.get(r1) as Record<string, unknown> | undefined;
        if (got1 === undefined) throw Object.assign(new Error('row gone'), { errcode: 11 }); // a file cut short: the row is not there to read
        onRow(r1, Object.values(got1));
        res.saved++;
      } catch (e) {
        if (!damage(e)) throw e;
        let name: string | null = null;
        try { name = named ? Object.values(named.get(r1) as Record<string, unknown>).map(String).join(' / ') : null; } catch { /* not even the name */ }
        res.singles.push({ rowid: r1, label: name });
      }
      last = r1;
      continue;
    }
    // The seek fails: find the first row number from which it works again, doubling then halving.
    let lo = last + 1, hi = last + 1, step = 1;
    while (seek(hi) === undefined) {
      lo = hi;
      step *= 2;
      hi = last + step;
      if (hi >= Number.MAX_SAFE_INTEGER / 2) { res.ranges.push({ from: last === RID_MIN ? 1 : last + 1, to: null }); res.whole = last === RID_MIN; return res; }
    }
    for (let round = 0; round < 4; round++) {
      while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (seek(mid) === undefined) lo = mid; else hi = mid; }
      let moved = false; // a healthy spot inside what was skipped (two bad pages close together): the first one found
      for (let k = 1; k < 16 && hi - (last + 1) > 16; k++) {
        const p = last + 1 + Math.floor(((hi - (last + 1)) * k) / 16);
        if (p > last + 1 && p < hi && seek(p) !== undefined) { lo = last + 1; hi = p; moved = true; break; }
      }
      if (!moved) break;
    }
    if (seek(hi) === null) { res.ranges.push({ from: last === RID_MIN ? 1 : last + 1, to: null }); res.whole = last === RID_MIN; return res; }
    if (hi - 1 >= (last === RID_MIN ? 1 : last + 1)) res.ranges.push({ from: last === RID_MIN ? 1 : last + 1, to: hi - 1 });
    last = hi - 1;
  }
}

/** How many rows an intact index lists, the best of them; null when none can be read. */
function indexCount(db: DatabaseSync, table: string, indexes: string[]): number | null {
  let best: number | null = null;
  for (const ix of indexes) {
    try {
      const n = Number((db.prepare(`SELECT count(*) AS n FROM src.${quoteIdent(table)} INDEXED BY ${quoteIdent(ix)}`).get() as { n: number | bigint }).n);
      if (best === null || n > best) best = n;
    } catch (e) { if (!damage(e)) throw e; }
  }
  return best;
}

// ---------- the new file ----------

const columnsOf = (db: DatabaseSync, schema: 'main' | 'src', table: string): { name: string; type: string; pk: number }[] =>
  db.prepare(`SELECT name, type, pk FROM pragma_table_info(?, ?)`).all(table, schema) as { name: string; type: string; pk: number }[];

/** The design BaseCraft stored for `name` in the new file's bc_* tables, or null when it cannot make a table. */
function designFromMeta(db: DatabaseSync, name: string): TableDesign | null {
  const rows = db.prepare('SELECT field_name, position, props FROM bc_fields NOT INDEXED WHERE table_name = ? ORDER BY position').all(name) as { field_name: string; position: number; props: string }[];
  const fields: FieldDef[] = [];
  for (const r of rows) {
    const p = sanitizeStoredProps(parseObject(r.props));
    if (!usableProps(p)) return null;
    fields.push({ name: r.field_name, props: p });
  }
  if (!fields.length) return null;
  const design: TableDesign = { name, fields };
  const meta = db.prepare('SELECT props FROM bc_tables NOT INDEXED WHERE name = ?').get(name) as { props: string } | undefined;
  const ix = meta ? parseObject(meta.props).indexes : undefined;
  if (Array.isArray(ix)) design.indexes = ix.filter((x): x is NonNullable<TableDesign['indexes']>[number] => x !== null && typeof x === 'object' && Array.isArray((x as { fields?: unknown }).fields) && typeof (x as { name?: unknown }).name === 'string');
  return design;
}

const emptyTable = (name: string): RepairTable => ({ name, saved: 0, lostRanges: [], lostRows: [], lostCount: null, refused: 0, suspect: [], rejected: [], unreadable: false });
/** A text with a NUL or a replacement character in it: what a zeroed or overwritten page of a long text leaves (SQLite has no checksum to tell). */
const looksDamaged = (v: unknown): boolean => typeof v === 'string' && (v.includes('\u0000') || v.includes('\uFFFD'));
/** A picture whose bytes still hold: a PNG's chunks all agree with their checksums, the others start as their type does. */
function pictureIntact(type: unknown, data: unknown): boolean {
  if (!(data instanceof Uint8Array) || data.length < 12) return false;
  const b = Buffer.from(data.buffer, data.byteOffset, data.length);
  if (type === 'png') {
    if (!b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true; // not a real PNG (the gallery keeps what it was given): nothing to check
    for (let o = 8; o + 12 <= b.length;) {
      const len = b.readUInt32BE(o);
      if (o + 12 + len > b.length) return false;
      if (zlib.crc32(b.subarray(o + 4, o + 8 + len)) !== b.readUInt32BE(o + 8 + len)) return false;
      o += 12 + len;
    }
  }
  return true;
}

/** The rows whose long texts hold what a damaged overflow page leaves (zeros, unreadable characters), at most 200. SQLite has no checksum: this is all that can be told. */
function suspectRows(db: DatabaseSync, table: string): number[] {
  const cols = (db.prepare('SELECT name FROM pragma_table_info(?, ?) WHERE upper(type) = ? OR upper(type) = ?').all(table, 'main', 'TEXT', '') as { name: string }[]).map((c) => quoteIdent(c.name));
  if (!cols.length) return [];
  const out: number[] = [];
  const long = cols.map((c) => `length(CAST(${c} AS BLOB)) >= 900`).join(' OR ');
  for (const r of db.prepare(`SELECT rowid AS bc_rid, ${cols.join(', ')} FROM main.${quoteIdent(table)} WHERE ${long}`).iterate() as Iterable<Record<string, unknown>>) {
    const { bc_rid, ...rest } = r;
    if (Object.values(rest).some(looksDamaged)) { out.push(Number(bc_rid)); if (out.length >= 200) break; }
  }
  return out;
}

const isSqliteHeader = (file: string): boolean => {
  try { const fd = fs.openSync(file, 'r'); try { const h = Buffer.alloc(16); return fs.readSync(fd, h, 0, 16, 0) === 16 && h.equals(MAGIC); } finally { fs.closeSync(fd); } } catch { return false; }
};
/** The work folders of a repair that was killed (the process, the machine): older than two hours, they go. */
function sweepLeftovers(): void {
  try {
    for (const n of fs.readdirSync(os.tmpdir())) {
      if (!n.startsWith('bcrepair-')) continue;
      const p = path.join(os.tmpdir(), n);
      try { if (Date.now() - fs.statSync(p).mtimeMs > 2 * 3600_000) fs.rmSync(p, { recursive: true, force: true }); } catch { /* in use */ }
    }
  } catch { /* no temporary folder to read */ }
}

/** A rollback journal as SQLite writes it: its magic, and an initial size that the file can have had (a file only grows during a transaction). */
function journalBelongs(file: string, dbSize: number): boolean {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const h = Buffer.alloc(32);
      if (fs.readSync(fd, h, 0, 32, 0) < 28 || !h.subarray(0, 8).equals(Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]))) return false;
      const sector = h.readUInt32BE(20), page = h.readUInt32BE(24), initial = h.readUInt32BE(16);
      return sector > 0 && page >= 512 && (page & (page - 1)) === 0 && initial * page <= dbSize + page;
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

const norm = (v: unknown): string => (v === null ? 'N' : typeof v === 'number' || typeof v === 'bigint' ? `n${Number(v)}` : typeof v === 'string' ? `t${v}` : `b${Buffer.from(v as Uint8Array).toString('hex')}`);
const rowKey = (rowid: number, values: readonly unknown[]): string => `${rowid}|${values.map(norm).join('|')}`;

interface LeafScan { page: number; first: number | null; last: number | null; foreign: boolean; foreignRows: { rowid: number; values: Value[] }[] }
/** The leaves of a table's b-tree, in order, read by hand: which of them are foreign (a page of another table put there). Only these keep their rows. */
function scanLeaves(file: string, size: number, root: number, ncols: number, seq: number | undefined): LeafScan[] {
  const raw = new RawFile(file, size);
  const out: LeafScan[] = [], seen = new Set<number>();
  try {
    const go = (n: number, depth: number): void => {
      if (seen.has(n) || depth > 12 || out.length > 5_000_000) return;
      seen.add(n);
      const kids = raw.children(n);
      if (kids) { for (const k of kids) go(k, depth + 1); return; }
      const lf = raw.leaf(n);
      if (!lf || !lf.rows.length) return;
      const foreign = lf.rows.some((r) => r.values.length !== ncols || (seq !== undefined && r.rowid > seq));
      out.push({ page: n, first: lf.rows[0]!.rowid, last: lf.rows[lf.rows.length - 1]!.rowid, foreign, foreignRows: foreign ? lf.rows : [] });
    };
    go(root, 0);
  } finally { raw.close(); }
  return out;
}

const known = (code: string, o: Partial<RepairNote> = {}): RepairNote => ({ code: code as RepairNote['code'], ...o });

/** A free name beside the damaged file for the repaired one. */
function targetFor(source: string, now: Date): string {
  const ext = path.extname(source) || FILE_EXTENSION;
  const base = path.join(path.dirname(source), `${path.basename(source, ext)}.repaired-${stamp(now)}`);
  for (let n = 0; ; n++) {
    const p = `${base}${n ? `-${n}` : ''}${ext}`;
    if (!fs.existsSync(p)) return p;
  }
}

/**
 * Saves what can be read of the damaged base `source` into a new base. Throws bc:repairNoSpace|needed|free before anything is written, and
 * bc:newerMajor for a file of a newer format. The damaged file is only copied (to a scratch file beside the target, removed at the end).
 */
export async function repairBase(source: string, opts: RepairOptions = {}): Promise<RepairResult> {
  const now = opts.now ?? new Date(), appVersion = opts.appVersion ?? '0.0.0', tick = opts.tick ?? (() => undefined);
  const sizeBefore = fs.statSync(source).size;
  // a file that is no database at all (empty, text, zeros, noise) is refused in plain words: there is nothing to save
  if (!(sizeBefore >= 512 && (isSqliteHeader(source) || headerTorn(source)))) throw new Error('bc:notDatabase');
  const held = peekLock(source);
  if (held && !held.stale) throw new Error(`bc:repairInUse|${held.info.user}@${held.info.host}`); // a window or a script writes it: not copied while it does
  const target = opts.target ?? targetFor(source, now);
  if (fs.existsSync(target)) throw new Error('bc:exists');
  const need = sizeBefore * 2 + 64 * 1024 * 1024;
  for (const where of [os.tmpdir(), path.dirname(target)]) {
    try {
      const sf = fs.statfsSync(where), free = Number(sf.bavail) * Number(sf.bsize);
      if (free < need) throw new Error(`bc:repairNoSpace|${Math.ceil(need / 1048576)}|${Math.floor(free / 1048576)}`);
    } catch (e) { if (e instanceof Error && e.message.startsWith('bc:')) throw e; /* a file system that does not tell: go on */ }
  }
  // the work files live in the temporary folder (a long path beside the source would break them); those of a repair that was killed go at the next start
  sweepLeftovers();
  const tmpDir = opts.workDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'bcrepair-'));
  const work = path.join(tmpDir, 'w.db'), fresh = path.join(tmpDir, 'n.db');
  const cleanup = () => { fs.rmSync(opts.workDir ? work : tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); for (const f of [fresh, `${work}-journal`, `${work}-wal`]) fs.rmSync(f, { force: true }); };
  const notes: RepairNote[] = [], lost: LostObject[] = [], tables: RepairTable[] = [];
  let db: DatabaseSync | undefined, objectsSaved = 0, picturesSaved = 0;
  const handles: DatabaseSync[] = [];
  try {
    tick('copy', 0, 1);
    fs.copyFileSync(source, work);
    // A journal beside the file is a crashed write: it goes with the copy so that SQLite rolls it back there (the file itself is never opened, never changed).
    // One that does not belong to the file, or is damaged, is not trusted: said.
    for (const [suffix, code] of [['-journal', 'journalRolledBack'], ['-wal', 'walRecovered']] as const) {
      if (!fs.existsSync(source + suffix)) continue;
      if (suffix === '-journal' && !journalBelongs(source + suffix, sizeBefore)) { notes.push(known('journalIgnored', { detail: 'journal' })); continue; }
      fs.copyFileSync(source + suffix, work + suffix);
      try { const d = new DatabaseSync(work); try { d.prepare('SELECT count(*) FROM sqlite_master').get(); } finally { d.close(); } } catch { /* damaged: below */ }
      if (fs.existsSync(work + suffix)) { fs.rmSync(work + suffix, { force: true }); notes.push(known('journalIgnored', { detail: suffix.slice(1) })); } else notes.push(known(code));
    }
    const { size, fromHeader } = pageSizeOf(work);
    let raw = new RawFile(work, size);
    const free = raw.freePages();
    raw.close();
    if (normalizeHeader(work, size) === false || !fromHeader) notes.push(known('headerRebuilt'));
    raw = new RawFile(work, size);

    // ----- the schema of the damaged file -----
    tick('schema', 0, 1);
    const open = (): DatabaseSync => {
      const d = new DatabaseSync(work, { defensive: false }); // the scratch copy's own schema may have to be written (sqlite_master)
      handles.push(d);
      // one by one: a pragma that has to read the schema fails on a file whose schema is damaged, the others must still be set
      for (const pr of ['synchronous=OFF', 'cell_size_check=ON', 'mmap_size=0', 'foreign_keys=OFF', 'journal_mode=OFF']) { try { d.exec(`PRAGMA ${pr}`); } catch (e) { if (!damage(e)) throw e; } }
      return d;
    };
    let src = open();
    let schemaError = '';
    const schemaLoads = (d: DatabaseSync) => { try { d.prepare('SELECT count(*) FROM sqlite_master').get(); return true; } catch (e) { if (!damage(e)) throw e; schemaError = (e as Error).message; return false; } };
    let entries: Entry[] = [];
    if (schemaLoads(src)) {
      entries = (src.prepare('SELECT type, name, tbl_name AS tbl, rootpage AS root, sql FROM sqlite_master').all() as unknown as Entry[]);
    } else {
      src.close();
      notes.push(known('schemaScanned'));
      entries = scanMaster(raw, free);
      entries = entries.filter((e) => e.type === 'table' || entries.some((t) => t.type === 'table' && t.name === e.tbl)); // an index whose table entry is lost cannot be loaded
      // page 1 becomes an empty sqlite_master, the entries found are put back
      const fd = fs.openSync(work, 'r+');
      try {
        const h = Buffer.alloc(8);
        h[0] = 0x0d; h.writeUInt16BE(0, 1); h.writeUInt16BE(0, 3); h.writeUInt16BE(size === 65536 ? 0 : size, 5); h[7] = 0;
        fs.writeSync(fd, h, 0, 8, 100);
      } finally { fs.closeSync(fd); }
      const insertAll = (list: Entry[]) => {
        const d = open();
        try {
          d.exec('PRAGMA writable_schema=ON');
          d.exec('BEGIN');
          const ins = d.prepare('INSERT INTO sqlite_master (type, name, tbl_name, rootpage, sql) VALUES (?, ?, ?, ?, ?)');
          for (const e of list) ins.run(e.type, e.name, e.tbl, e.root, e.sql);
          d.exec('COMMIT');
        } finally { d.close(); }
      };
      insertAll(entries);
      // system tables and user tables whose entry is gone: found by what their rows look like
      const have = new Set(entries.filter((e) => e.type === 'table').map((e) => e.name));
      const roots = new Set(entries.map((e) => e.root));
      const orphans = orphanRoots(raw, free, roots);
      const added: Entry[] = [];
      const ddl = new Map(SYSTEM_DDL.map((s, i) => [SYSTEM_NAMES[i]!, s]));
      for (const name of SYSTEM_NAMES) {
        if (have.has(name)) continue;
        const hit = orphans.filter((o) => !added.some((a) => a.root === o.root) && systemShape(name, o.sample));
        if (hit.length === 1) { added.push({ type: 'table', name, tbl: name, root: hit[0]!.root, sql: ddl.get(name)! }); have.add(name); }
      }
      if (added.length) { insertAll(added); entries.push(...added); }
      src = open();
      if (!schemaLoads(src)) throw new Error(`bc:repairFailed|schema|${schemaError}`);
      // user tables: from the design in the bc_* tables just found
      const seqs = new Map<string, number>();
      try { for (const r of src.prepare('SELECT name, seq FROM sqlite_sequence').all() as { name: string; seq: number | bigint }[]) seqs.set(r.name, Number(r.seq)); } catch (e) { if (!damage(e)) throw e; }
      const lostTables: { name: string; design: TableDesign }[] = [];
      if (have.has('bc_tables') && have.has('bc_fields')) {
        const names: string[] = [];
        const meta = db0(src);
        await salvage(src, 'main', 'bc_tables', 'name', null, (_r, v) => names.push(String(v[0])));
        for (const name of names) {
          if (have.has(name) || sameName(name, 'sqlite_sequence')) continue;
          const d = meta(name);
          if (d) lostTables.push({ name, design: d });
        }
      }
      const extra: Entry[] = [];
      const taken = new Set<number>(added.map((a) => a.root));
      for (const t of lostTables) {
        let hit = orphans.filter((o) => !taken.has(o.root) && !roots.has(o.root) && fitsFields(t.design.fields, o.sample));
        // several trees of that shape: the counter of the table (sqlite_sequence) is the last row number of its own
        if (hit.length > 1 && seqs.has(t.name)) hit = hit.filter((o) => o.max === seqs.get(t.name));
        if (hit.length === 1) {
          taken.add(hit[0]!.root);
          const o = hit[0]!, seq = seqs.get(t.name), partial: LostRange[] = [];
          // a tree found with no name may be only a branch of the table (its root page gone too): what lies before and after it is not known
          if (o.min > 1) partial.push({ from: 1, to: o.min - 1 });
          if (seq !== undefined && o.max !== null && o.max < seq) partial.push({ from: o.max + 1, to: seq });
          extra.push({ type: 'table', name: t.name, tbl: t.name, root: o.root, sql: createTableStatements(t.design)[0]!, synth: true, ...(partial.length ? { partial } : {}) });
        } else notes.push(known('tableNotLocated', { table: t.name }));
      }
      if (extra.length) { src.close(); insertAll(extra); entries.push(...extra); src = open(); }
    }
    raw.close();
    db = undefined;

    // ----- the new file -----
    createBaseFile(fresh, appVersion);
    const opened = openBaseFile(fresh, 'write', appVersion);
    const out = opened.db;
    out.exec('PRAGMA foreign_keys=OFF; PRAGMA synchronous=OFF; PRAGMA journal_mode=MEMORY');
    out.prepare('ATTACH DATABASE ? AS src').run(work);
    out.exec('PRAGMA cell_size_check=ON');
    db = out;
    const sound = (() => { try { const r = out.prepare('PRAGMA src.integrity_check(5)').all() as { integrity_check: string }[]; return r.length === 1 && r[0]!.integrity_check === 'ok'; } catch (e) { if (!damage(e)) throw e; return false; } })();
    const seqs = new Map<string, number>();
    try { for (const r of out.prepare('SELECT name, seq FROM src.sqlite_sequence').all() as { name: string; seq: number | bigint }[]) seqs.set(r.name, Number(r.seq)); } catch (e) { if (!damage(e)) throw e; }
    const tableEntries = entries.filter((e) => e.type === 'table' && !e.name.startsWith('sqlite_') && !isTextKeyTable(e.name)); // the text keys are made again from the rows saved (below)
    const entryOf = (name: string) => tableEntries.find((e) => e.name === name);
    const indexesOf = (table: string) => entries.filter((e) => e.type === 'index' && e.tbl === table);

    // Copies one table into the new file: at once when the file is sound, else by ranges, every row looked at. `label`: columns that name a lost row.
    const copyTable = async (name: string, label: string | null): Promise<RepairTable> => {
      const rep = emptyTable(name);
      let srcCols: ReturnType<typeof columnsOf>, dstCols: ReturnType<typeof columnsOf>;
      try { srcCols = columnsOf(out, 'src', name); dstCols = columnsOf(out, 'main', name); } catch (e) { if (!damage(e)) throw e; srcCols = []; dstCols = []; }
      const cols = dstCols.filter((c) => srcCols.some((s) => sameName(s.name, c.name))).map((c) => c.name);
      if (!srcCols.length || !dstCols.length || !cols.length) { rep.unreadable = true; return rep; }
      const alias = dstCols.filter((c) => c.pk > 0).length === 1 && dstCols.find((c) => c.pk > 0)!.type.toUpperCase() === 'INTEGER';
      const withRowid = !alias && !/WITHOUT ROWID/i.test(entryOf(name)?.sql ?? '');
      const list = cols.map(quoteIdent).join(', ');
      const target = `${quoteIdent(name)} (${withRowid ? 'rowid, ' : ''}${list})`;
      if (sound) { // one statement; any failure undoes it and the careful path takes over
        out.exec('SAVEPOINT bc_fast');
        try {
          out.exec(`INSERT INTO ${target} SELECT ${withRowid ? 'rowid, ' : ''}${list} FROM src.${quoteIdent(name)} NOT INDEXED ORDER BY rowid`);
          out.exec('RELEASE bc_fast');
          rep.saved = Number((out.prepare(`SELECT count(*) AS n FROM main.${quoteIdent(name)}`).get() as { n: number | bigint }).n);
          return rep;
        } catch (e) {
          try { out.exec('ROLLBACK TO bc_fast; RELEASE bc_fast'); } catch { if (out.isTransaction) out.exec('ROLLBACK'); } // a failed statement may have ended the savepoint itself
          out.exec(`DELETE FROM main.${quoteIdent(name)}`);
          if (!damage(e)) throw e;
        }
      }
      const ins = out.prepare(`INSERT INTO ${target} VALUES (${(withRowid ? ['?', ...cols] : cols).map(() => '?').join(', ')})`);
      // Rows are written in batches between two reads: a write transaction open across a read that fails would end in the damaged file's error.
      const rejectRef: { f: (rid: number, v: unknown[], why: string) => void } = { f: () => undefined };
      const batch: unknown[][] = [];
      const flush = () => {
        if (!batch.length) return;
        out.exec('BEGIN');
        for (const row of batch) {
          try { ins.run(...row as never[]); rep.saved++; } catch (e) {
            if ((errcode(e) ?? 0) % 256 !== 19) { out.exec('ROLLBACK'); throw e; }
            rejectRef.f(withRowid ? Number(row[0]) : -1, row.slice(withRowid ? 1 : 0), 'rule'); // a constraint of the new table (CHECK, NOT NULL, UNIQUE): the value is not one the table accepts
          }
        }
        out.exec('COMMIT');
        batch.length = 0;
      };
      // What an intact index says of the rows (when the file has problems): a row it does not list, or whose indexed values differ, is not this table's.
      let listed: Map<number, string> | null = null, indexed: string[] = [];
      for (const ix of indexesOf(name)) {
        try {
          const ixCols = (out.prepare(`SELECT name FROM pragma_index_info(?, 'src') ORDER BY seqno`).all(ix.name) as { name: string | null }[]).map((c) => c.name);
          if (!ixCols.length || ixCols.some((c) => c === null || !cols.some((x) => sameName(x, c)))) continue;
          const m = new Map<number, string>();
          const q = out.prepare(`SELECT rowid AS r, ${ixCols.map((c) => quoteIdent(c!)).join(', ')} FROM src.${quoteIdent(name)} INDEXED BY ${quoteIdent(ix.name)}`);
          q.setReadBigInts(true);
          for (const x of q.iterate() as Iterable<Record<string, unknown>>) { const { r, ...rest } = x; m.set(Number(r), JSON.stringify(Object.values(rest), (_k, y) => (typeof y === 'bigint' ? `${y}n` : y instanceof Uint8Array ? 'blob' : y))); }
          listed = m; indexed = ixCols as string[];
          break;
        } catch (e) { if (!damage(e)) throw e; }
      }
      const types = cols.map((c) => (dstCols.find((d) => sameName(d.name, c))?.type ?? '').toUpperCase());
      const reject = (rid: number, v: unknown[], why: string) => {
        if (why === 'rule') rep.refused++; // only a real row of the table counts as lost; a foreign one is not the table's
        if (rep.rejected.length < 200) rep.rejected.push({ rowid: rid, content: JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}` : x instanceof Uint8Array ? `<${x.length} bytes>` : x)).slice(0, 300), why });
      };
      rejectRef.f = reject;
      // Positive proof that a page is another table's: its records do not have this table's number of columns, or a row number past the table's own counter.
      const seq = seqs.get(name);
      const scan = !sound && entryOf(name) ? scanLeaves(work, size, entryOf(name)!.root, srcCols.length, seq) : null;
      const foreignKeys = new Set<string>();
      const spoilt: number[] = []; // rows the index lists as this table's, whose content is no longer theirs (a damaged long text): lost, not foreign
      for (const lf of scan ?? []) for (const r of lf.foreignRows) foreignKeys.add(rowKey(r.rowid, r.values.slice(0, srcCols.length).concat(Array(Math.max(0, srcCols.length - r.values.length)).fill(null))));
      const got = await salvage(out, 'src', name, cols.map(quoteIdent).join(', '), label, (rid, v) => {
        if (foreignKeys.size && foreignKeys.has(rowKey(rid, v))) { reject(rid, v, 'foreign'); return; }
        // a row must fit its table: the types its columns hold, and (with an intact index) be one the index lists
        const bad = v.findIndex((x, i) => x !== null && ((types[i] === 'INTEGER' && typeof x !== 'bigint') || (/^(REAL|FLOAT|DOUBLE)/.test(types[i]!) && typeof x !== 'number' && typeof x !== 'bigint') || (types[i] === 'TEXT' && typeof x !== 'string')));
        if (!sound && (bad >= 0 || (listed !== null && listed.get(rid) !== JSON.stringify(indexed.map((c) => v[cols.findIndex((x) => sameName(x, c))]), (_k, y) => (typeof y === 'bigint' ? `${y}n` : y instanceof Uint8Array ? 'blob' : y))))) { if (listed?.has(rid)) spoilt.push(rid); reject(rid, v, bad >= 0 ? 'types' : 'index'); return; }
        batch.push(withRowid ? [rid, ...v] : v);
        if (batch.length >= 1000) flush();
      });
      flush();
      // the room the foreign pages took: between the last good row before and the first good row after
      if (scan) {
        const good = scan.filter((l) => !l.foreign && l.first !== null);
        scan.forEach((l, i) => {
          if (!l.foreign) return;
          const before = [...scan.slice(0, i)].reverse().find((x) => !x.foreign && x.last !== null);
          const after = scan.slice(i + 1).find((x) => !x.foreign && x.first !== null);
          const from = (before?.last ?? 0) + 1, to = after?.first != null ? after.first - 1 : null;
          if (to === null || to >= from) got.ranges.push({ from, to });
        });
        void good;
      }
      rep.lostRanges = got.ranges;
      if (spoilt.length) {
        const there = out.prepare(`SELECT 1 FROM main.${quoteIdent(name)} WHERE rowid = ?`);
        for (const rid of new Set(spoilt)) if (!there.get(rid) && !got.singles.some((s) => s.rowid === rid)) got.singles.push({ rowid: rid, label: null });
      }
      rep.lostRows = got.singles.slice(0, 200).map((s) => s.rowid);
      rep.unreadable = got.whole && rep.saved === 0;
      if (got.ranges.length || got.singles.length || !sound) {
        const n = indexCount(out, name, indexesOf(name).map((e) => e.name));
        if (n !== null && n >= rep.saved + rep.refused) rep.lostCount = n - rep.saved - rep.refused;
        if (rep.lostCount === null && got.ranges.length === 0) rep.lostCount = got.singles.length || null;
        // no index to count by: the counter of the table says rows after the last saved one are missing (a file with problems only)
        if (!sound && n === null && seq !== undefined) {
          const top = Number((out.prepare(`SELECT coalesce(max(rowid), 0) AS m FROM main.${quoteIdent(name)}`).get() as { m: number | bigint }).m);
          if (seq > top && !rep.lostRanges.some((r) => r.to === null || r.to >= seq)) rep.lostRanges.push({ from: top + 1, to: seq });
        }
      }
      if (name === 'bc_objects') for (const s of got.singles) { const [k, n] = (s.label ?? '').split(' / '); lost.push({ kind: (k as LostKind) || 'form', name: n ?? null }); }
      if (name === 'bc_resources') for (const s of got.singles) lost.push({ kind: 'picture', name: s.label });
      return rep;
    };

    // The rows of table pages nobody points to any more (the interior page above them is gone) are put back where they fit: in the one table that
    // lost rows in their range and whose design they match. Two tables that could take them: left lost.
    const recoverLeaves = async (): Promise<void> => {
      const lossy = [...sysReps, ...tables].filter((t) => (t.lostRanges.length || t.unreadable) && out.prepare(`SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = ?`).get(t.name));
      if (!lossy.length) return;
      const raw2 = new RawFile(work, size);
      try {
        const referenced = new Set<number>(), leaves: number[] = [];
        for (const [n, kind] of raw2.pages()) {
          if (kind === 0x05) for (const c of raw2.children(n) ?? []) referenced.add(c);
          if (kind === 0x0d) leaves.push(n);
        }
        const roots = new Set(entries.map((e) => e.root));
        const fields = new Map(lossy.map((t) => [t.name, isSystem(t.name) ? null : designFromMeta(out, t.name)?.fields ?? null]));
        const got = new Map<string, [number, number][]>();
        for (const n of leaves) {
          if (n === 1 || referenced.has(n) || free.has(n) || roots.has(n)) continue;
          const leaf = raw2.leaf(n);
          if (!leaf || !leaf.rows.length || leaf.bad) continue;
          const rows = leaf.rows.map((r) => r.values), lo = leaf.rows[0]!.rowid, hi = leaf.rows[leaf.rows.length - 1]!.rowid;
          if (rows.every((v) => v.length === 5 && typeof v[0] === 'string' && ['table', 'index'].includes(v[0]))) continue;
          const inRange = (t: RepairTable) => t.unreadable || t.lostRanges.some((r) => lo >= r.from && (r.to === null || hi <= r.to));
          const cands = lossy.filter((t) => inRange(t) && (isSystem(t.name) ? systemShape(t.name, rows) : fields.get(t.name) ? fitsFields(fields.get(t.name)!, rows) : false));
          if (cands.length !== 1) continue;
          const t = cands[0]!;
          const cols = columnsOf(out, 'main', t.name);
          const alias = cols.findIndex((c) => c.pk > 0 && cols.filter((x) => x.pk > 0).length === 1 && c.type.toUpperCase() === 'INTEGER');
          const withRowid = alias < 0 && !/WITHOUT ROWID/i.test(entryOf(t.name)?.sql ?? '');
          const ins = out.prepare(`INSERT OR IGNORE INTO ${quoteIdent(t.name)} (${withRowid ? 'rowid, ' : ''}${cols.map((c) => quoteIdent(c.name)).join(', ')}) VALUES (${(withRowid ? ['?', ...cols] : cols).map(() => '?').join(', ')})`);
          out.exec('BEGIN');
          let added = 0;
          for (let i = 0; i < rows.length; i++) {
            const v = rows[i]!.map((x) => (Buffer.isBuffer(x) ? new Uint8Array(x) : x)) as unknown[];
            if (alias >= 0) v[alias] = leaf.rows[i]!.rowid;
            try { added += Number(ins.run(...(withRowid ? [leaf.rows[i]!.rowid, ...v] : v) as never[]).changes); } catch (e) { if ((errcode(e) ?? 0) % 256 !== 19) { out.exec('ROLLBACK'); throw e; } }
          }
          out.exec('COMMIT');
          t.saved += added;
          got.set(t.name, [...(got.get(t.name) ?? []), [lo, hi]]);
        }
        for (const t of lossy) {
          const segs = got.get(t.name);
          if (!segs) continue;
          // what is left of each lost range once the pages found are taken out
          let left: LostRange[] = t.unreadable && !t.lostRanges.length ? [{ from: 1, to: null }] : t.lostRanges;
          for (const [lo, hi] of segs) left = left.flatMap((r) => (hi < r.from || (r.to !== null && lo > r.to) ? [r] : [...(lo > r.from ? [{ from: r.from, to: lo - 1 }] : []), ...(r.to === null || hi < r.to ? [{ from: hi + 1, to: r.to }] : [])]));
          t.lostRanges = left;
          t.unreadable = t.unreadable && t.saved === 0;
          const n = indexCount(out, t.name, indexesOf(t.name).map((e) => e.name));
          t.lostCount = n !== null && n >= t.saved + t.refused ? n - t.saved - t.refused : null;
        }
      } finally { raw2.close(); }
    };

    // the bc_* tables first (the design every other table is made from)
    const SYS_ORDER = ['bc_meta', 'bc_tables', 'bc_fields', 'bc_relations', 'bc_sources', 'bc_links', 'bc_resources', 'bc_attachments', 'bc_objects'];
    let step = 0;
    const totalSteps = tableEntries.length + 1;
    const metaRows: [string, string][] = [];
    const sysReps: RepairTable[] = [];
    for (const name of SYS_ORDER) {
      tick('data', step++, totalSteps, name);
      if (!entryOf(name)) {
        if (name === 'bc_meta') notes.push(known('metaLost'));
        // another bc_* table that is not in the file: it held nothing the pages still show (an empty table has no page of rows to find)
        continue;
      }
      if (name === 'bc_meta') { // keep the base's identity and options; its format and version are the new file's
        await salvage(out, 'src', 'bc_meta', 'key, value', null, (_r, v) => { metaRows.push([String(v[0]), String(v[1])]); });
        const set = out.prepare('INSERT INTO bc_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
        for (const [k, v] of metaRows) if (!['format_major', 'format_minor', 'app_version'].includes(k)) { if (k === 'options') { try { JSON.parse(v); } catch { continue; } } set.run(k, v); }
        const major = Number(metaRows.find(([k]) => k === 'format_major')?.[1]);
        if (Number.isFinite(major) && major > CURRENT_FORMAT.major) throw new Error('bc:newerMajor');
        continue;
      }
      const rep = await copyTable(name, name === 'bc_objects' ? 'kind, name' : name === 'bc_resources' ? 'name' : null);
      sysReps.push(rep);
    }

    // the user's tables
    for (const e of tableEntries) {
      if (isSystem(e.name)) continue;
      tick('data', step++, totalSteps, e.name);
      let made = false;
      if (e.sql && !e.synth && plainCreateTable(e.sql)) {
        try { out.prepare(e.sql).run(); made = true; } catch (err) { if (!(err instanceof Error)) throw err; }
      }
      if (!made) {
        const d = designFromMeta(out, e.name);
        if (d) { try { for (const s of createTableStatements(d, foreignKeyClauses(out, e.name))) { if (/^CREATE TABLE/.test(s)) out.exec(s); } made = true; notes.push(known('tableFromDesign', { table: e.name })); } catch (err) { if (!(err instanceof Error)) throw err; } }
      }
      if (!made) { tables.push({ ...emptyTable(e.name), unreadable: true }); continue; }
      const rep = await copyTable(e.name, null);
      if (e.partial) rep.lostRanges.push(...e.partial);
      tables.push(rep);
      await yieldLoop();
    }
    // tables the design lists that the file no longer names
    for (const r of out.prepare('SELECT name FROM bc_tables').all() as { name: string }[]) {
      if (!tables.some((t) => sameName(t.name, r.name)) && !tableEntries.some((e) => sameName(e.name, r.name))) {
        if (!notes.some((n) => n.code === 'tableNotLocated' && n.table === r.name)) notes.push(known('tableNotLocated', { table: r.name }));
        const d = designFromMeta(out, r.name);
        if (d) { try { for (const st of createTableStatements(d, foreignKeyClauses(out, r.name))) { if (/^CREATE TABLE/.test(st)) out.exec(st); } } catch (err) { if (!(err instanceof Error)) throw err; } } // the structure at least
        tables.push({ ...emptyTable(r.name), unreadable: true });
      }
    }
    // pages whose parent is gone: their rows go back to the one table they can belong to
    await recoverLeaves();
    // what was copied is looked at: an object that is not what was saved, a picture that does not hold, a long text a damaged page left its mark on
    for (const r of out.prepare('SELECT rowid AS id, kind, name, definition FROM main.bc_objects').all() as { id: number | bigint; kind: string; name: string; definition: string }[]) {
      let def: unknown;
      try { def = JSON.parse(r.definition); } catch { def = null; }
      if (def !== null && definitionJson(def) !== null && !looksDamaged(r.definition)) continue;
      out.prepare('DELETE FROM main.bc_objects WHERE rowid = ?').run(r.id);
      lost.push({ kind: r.kind as LostKind, name: r.name });
    }
    for (const r of out.prepare('SELECT rowid AS id, name, type, data FROM main.bc_resources').all() as { id: number | bigint; name: string; type: string; data: unknown }[]) {
      if (pictureIntact(r.type, r.data)) continue;
      out.prepare('DELETE FROM main.bc_resources WHERE rowid = ?').run(r.id);
      lost.push({ kind: 'picture', name: r.name });
    }
    objectsSaved = Number((out.prepare('SELECT count(*) AS n FROM bc_objects').get() as { n: number | bigint }).n);
    picturesSaved = Number((out.prepare('SELECT count(*) AS n FROM bc_resources').get() as { n: number | bigint }).n);
    for (const rep of sysReps) {
      if (!(rep.lostRanges.length || rep.unreadable)) continue;
      const kind: LostKind = rep.name === 'bc_objects' ? 'form' : rep.name === 'bc_resources' ? 'picture' : rep.name === 'bc_attachments' ? 'attachment' : rep.name === 'bc_relations' ? 'relation' : rep.name === 'bc_links' ? 'link' : rep.name === 'bc_sources' ? 'source' : 'table';
      lost.push({ kind, name: rep.name === 'bc_tables' || rep.name === 'bc_fields' ? rep.name : null, n: rep.lostCount ?? undefined });
    }
    for (const t of tables) if (!t.unreadable) t.suspect = suspectRows(out, t.name);
    // the autonumber counters
    try {
      await salvage(out, 'src', 'sqlite_sequence', 'name, seq', null, (_r, v) => {
        const cur = out.prepare('SELECT seq FROM main.sqlite_sequence WHERE name = ?').get(String(v[0])) as { seq: number | bigint } | undefined;
        if (!cur) { if (entryOf(String(v[0]))) out.prepare('INSERT INTO main.sqlite_sequence (name, seq) VALUES (?, ?)').run(String(v[0]), v[1] as never); }
        else if (BigInt(v[1] as never) > BigInt(cur.seq)) out.prepare('UPDATE main.sqlite_sequence SET seq = ? WHERE name = ?').run(v[1] as never, String(v[0]));
      });
    } catch (e) { if (!damage(e)) throw e; }
    // the indexes the file named, then those the design asks for and the file lost
    tick('finish', 0, 1);
    out.exec('DETACH DATABASE src');
    for (const e of entries.filter((x) => x.type === 'index' && x.sql && !x.name.startsWith('sqlite_'))) {
      if (!tables.some((t) => t.name === e.tbl && !t.unreadable)) continue;
      try { if (!/^\s*CREATE\s+(UNIQUE\s+)?INDEX\b/i.test(e.sql!)) continue; out.prepare(e.sql!).run(); } catch (err) { notes.push(known('indexNotRebuilt', { table: e.tbl, detail: err instanceof Error ? err.message : String(err) })); }
    }
    const live = () => new Set((out.prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as { name: string }[]).map((r) => r.name.toLowerCase()));
    for (const t of tables) {
      if (t.unreadable) continue;
      const d = designFromMeta(out, t.name);
      if (!d) continue;
      for (const s of createTableStatements(d).slice(1)) {
        const nm = /INDEX\s+("(?:[^"]|"")*"|\S+)\s+ON/i.exec(s)?.[1]?.replace(/^"|"$/g, '').replace(/""/g, '"');
        if (nm && live().has(nm.toLowerCase())) continue;
        try { out.exec(s); } catch (err) { notes.push(known('indexNotRebuilt', { table: t.name, detail: err instanceof Error ? err.message : String(err) })); }
      }
    }
    // the metadata the file lost, made again from the tables; relations that no longer hold
    try {
      const r = reconcile(out);
      const byTable = new Map<string, string[]>();
      for (const f of r.addedFields) byTable.set(f.table, [...(byTable.get(f.table) ?? []), f.field]);
      for (const t of r.addedTables) if (!byTable.has(t)) byTable.set(t, []);
      if (byTable.size) for (const sys of ['bc_tables', 'bc_fields']) notes.push(known('designRebuilt', { table: sys, n: byTable.size, detail: [...byTable.keys()].join(', ') })); // the design tables themselves were made again
      for (const [table, fields] of byTable) { notes.push(known('designRebuilt', { table, n: fields.length, detail: fields.join(', ') })); notes.push(known('typesMayChange', { table, detail: fields.join(', ') })); } // said for each table and field: the types were guessed, no value is converted
      for (const d of r.downgradedRelations) notes.push(known('relationDowngraded', { detail: typeof d === 'string' ? d : JSON.stringify(d) }));
    } catch (e) { console.error(e); }
    // children without parents: kept, listed
    const fk = out.prepare('PRAGMA foreign_key_check').all() as { table: string; parent: string }[];
    const groups = new Map<string, number>();
    for (const r of fk) groups.set(`${r.table}\0${r.parent}`, (groups.get(`${r.table}\0${r.parent}`) ?? 0) + 1);
    for (const [k, n] of groups) { const [table, parent] = k.split('\0'); notes.push(known('orphans', { table, detail: parent, n })); }
    // attachments whose files are gone
    for (const t of tables) {
      if (t.unreadable) continue;
      let d: TableDesign;
      try { d = tableDesign(out, t.name); } catch { continue; }
      for (const fd of attachmentFields(d)) {
        const r = out.prepare(`UPDATE ${quoteIdent(t.name)} SET ${quoteIdent(fd.name)} = NULL WHERE ${quoteIdent(fd.name)} IS NOT NULL AND ${quoteIdent(fd.name)} NOT IN (SELECT set_id FROM bc_attachments)`).run();
        if (Number(r.changes)) notes.push(known('attachmentsEmptied', { table: t.name, n: Number(r.changes) }));
      }
    }
    // the tables whose text keys compare as Access does: their keys, from the rows saved; rows that now collide (a damaged value) leave the table with its plain index
    for (const t of tables) {
      if (t.unreadable || !ruleFields(out, t.name).length) continue;
      const r = inTransaction(out, () => { const made = applyTextKeys(out, tableDesign(out, t.name)); if (!made.ok) dropTextKeyRule(out, t.name); return made; });
      if (!r.ok) for (const c of r.collisions) notes.push(known('indexNotRebuilt', { table: t.name, detail: `${c.field}: ${c.values.slice(0, 5).join(', ')}` }));
    }
    const report: RepairReport = {
      complete: false, dataLost: false, rebuilt: false, tables, objectsSaved, picturesSaved, lost, notes, sizeBefore, sizeAfter: 0,
    };
    // Three states, never confused: data lost; nothing lost but parts of the file rebuilt (said); nothing wrong at all (the damaged file's own check was clean too).
    report.dataLost = tables.some((t) => t.unreadable || t.lostRanges.length || t.lostRows.length || t.refused || t.suspect.length || t.rejected.length || (t.lostCount ?? 0) > 0) || lost.length > 0
      || notes.some((n) => ['relationDowngraded', 'tableNotLocated', 'orphans', 'attachmentsEmptied', 'metaLost', 'indexNotRebuilt', 'journalIgnored'].includes(n.code));
    if (!report.dataLost && !sound) notes.push(known('sourceCheck'));
    report.rebuilt = !report.dataLost && notes.length > 0;
    report.complete = !report.dataLost && !report.rebuilt;
    // « Recovery Errors »
    if (!report.complete) {
      const entriesOut = recoveryEntries(report);
      const base = opts.errorsTable ?? 'Recovery Errors';
      let name = base;
      for (let i = 2; (out.prepare(`SELECT 1 FROM sqlite_master WHERE name = ? COLLATE NOCASE`).get(name)); i++) name = `${base} ${i}`;
      const fld = (n: string, type: 'autoNumber' | 'shortText' | 'longText'): FieldDef => ({ name: n, props: defaultProps(type) });
      createTable(out, { name, fields: [fld('ID', 'autoNumber'), fld('Type', 'shortText'), fld('Object', 'shortText'), fld('Description', 'longText')] });
      const ins = out.prepare(`INSERT INTO ${quoteIdent(name)} ("Type", "Object", "Description") VALUES (?, ?, ?)`);
      for (const e of entriesOut) ins.run(e.kind, e.name, (opts.describe ?? plainEntry)(e));
    }
    const check = out.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    out.close();
    db = undefined;
    src.close();
    if (!(check.length === 1 && check[0]!.integrity_check === 'ok')) throw new Error('bc:repairFailed|integrity');
    try { fs.renameSync(fresh, target); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
      fs.copyFileSync(fresh, `${target}.part`); // another volume: copied beside the target, then put in place
      fs.renameSync(`${target}.part`, target);
    }
    report.sizeAfter = fs.statSync(target).size;
    return { target, report };
  } finally {
    for (const h of [db, ...handles]) { try { h?.close(); } catch { /* closed */ } }
    cleanup();
  }
}

/** `meta(name)`: the design stored in the bc_* tables of the (scratch) database `d`, read through its own reader. */
function db0(d: DatabaseSync): (name: string) => TableDesign | null {
  return (name) => {
    try { return designFromMeta(d, name); } catch (e) { if (!damage(e)) throw e; return null; }
  };
}
