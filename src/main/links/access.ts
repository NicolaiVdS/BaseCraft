// C2 R5-R7: an Access file (.mdb / .accdb) read with mdb-reader, never opened for writing, into a BaseCraft design and an
// in-memory SQLite copy of the rows. Nothing is written to the file or beside it; no password is stored, logged or returned.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { openMemory } from '../db/memory-db';
import MDBReader from 'mdb-reader';
import { XMLParser } from 'fast-xml-parser';
import type { Column, Table } from 'mdb-reader';
import { CANON, coerce } from '../../shared/coerce';
import { quoteIdent, validateDesign, type DesignErrorCode, type FieldDef, type FieldProps, type TableDesign } from '../../shared/field-types';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { createTable } from '../db/schema';
import { inTransaction } from '../db/tx';
import { readSpecialColumns, specialColumns } from './access-columns';
import { assertGuard, FileDamaged, guardMark, reading } from './access-guard';
import { trimEndOf } from '../../shared/trim-end';

/** `unsupported`: a DesignErrorCode, or `tableDamaged` (its definition cannot be read: the file is damaged). */
export interface AccessTableInfo { name: string; skipped: string[]; unsupported?: DesignErrorCode | 'tableDamaged' }

/** Readers of a Jet 3 file (Access 97): its text sizes are in characters, not bytes (m2). */
const JET3 = new WeakSet<MDBReader>();

export const isJet3 = (r: MDBReader): boolean => JET3.has(r);

/** The file starts like a Jet / ACE database (the signature at offset 4, in clear even when the file is password-protected). */
export function hasAccessSignature(path: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(path, 'r');
    const b = Buffer.alloc(19);
    fs.readSync(fd, b, 0, 19, 0);
    return /^Standard (Jet|ACE) DB$/.test(b.toString('latin1', 4, 19));
  } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** Why an Access file does not open, for the message: `fileEmpty` (0 bytes), `fileNotAccess` (not an Access file), `fileNewer` (a format this reader does not know),
 *  `fileTruncated` (cut short, a copy that did not end), `fileDamaged`, `fileInUse` (Access or another program holds it exclusively), `fileDenied` (no right to read it). */
export type AccessFileState = 'fileEmpty' | 'fileNotAccess' | 'fileNewer' | 'fileTruncated' | 'fileDamaged' | 'fileProtectionHeavy' | 'fileInUse' | 'fileDenied';
const unavailable = (state: 'needsPassword' | 'cannotOpen' | AccessFileState, path: string) => new Error(`bc:linkUnavailable|${state}|${path}`);

/** The true cause of a file that cannot be read (from the system's refusal, the file's size and signature, the reader's own message), or `cannotOpen` when none fits. */
export function whyUnreadable(e: unknown, path: string): AccessFileState | 'cannotOpen' {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'EBUSY' || code === 'ELOCKED') return 'fileInUse';
  if (code === 'EACCES' || code === 'EPERM') return 'fileDenied';
  const message = e instanceof Error ? e.message : '';
  let size = -1;
  try { size = fs.statSync(path).size; } catch { return 'cannotOpen'; }
  if (size === 0) return 'fileEmpty';
  if (/^Unsupported version/.test(message)) return 'fileNewer';
  if (message === 'Protection heavy') return 'fileProtectionHeavy';
  if (!hasAccessSignature(path)) return 'fileNotAccess';
  // a file with pages zeroed keeps its length, a cut one usually ends inside a page
  if (e instanceof FileDamaged ? size % 4096 !== 0 : /does not exist|out of range|Offset is outside|beyond/i.test(message)) return 'fileTruncated';
  return 'fileDamaged';
}

/** The rows every Access file has in its catalog (MSysObjects): itself and the system tables Access makes with every database. */
const CATALOG_ROWS = ['MSysObjects', 'MSysACEs', 'MSysQueries', 'MSysRelationships'];
/** The catalog is read through to its last page (a page that cannot be read is damage) and holds the rows every Access file has: a file whose catalog lacks them
 *  is damaged, not empty (a page of the catalog gone would otherwise read as « no table »). The row count of the header is not a proof: a healthy file can state
 *  one more than it holds (rows deleted, a transaction rolled back), until it is compacted. */
function checkCatalog(r: MDBReader, size: number, pageSize: number): void {
  reading('MSysObjects', () => {
    if (size % pageSize !== 0) throw new FileDamaged('file ends inside a page'); // a file is a whole number of pages: the last one is cut
    const names = new Set(r.getTableNames({ normalTables: false, systemTables: true }).map((x) => x.toLowerCase()));
    const lacking = CATALOG_ROWS.filter((x) => !names.has(x.toLowerCase()));
    if (lacking.length) throw new FileDamaged(`catalog without ${lacking.join(', ')}`);
    r.getTable('MSysObjects').getData({ columns: ['Id'] });
  });
}

// mdb-reader derives the key of a protected .accdb with 100 000 hash rounds (about 2 s of CPU, several times that on a loaded PC),
// for a wrong or missing password as for the right one. The outcome (a reader, or null for "Wrong password") is kept per
// file + stamp (size, mtime, ctime, inode) + sha256 of the password (never the password itself), so the same question is not asked
// twice. In memory only; a reader is read-only, so sharing it is safe. LRU: at most 8 outcomes and 256 MB of file bytes.
const CACHE_ENTRIES = 8, CACHE_BYTES = 256 * 1024 * 1024;
const keyed = new Map<string, { r: MDBReader | null; bytes: number }>();
const remember = (key: string, r: MDBReader | null, bytes: number): void => {
  keyed.set(key, { r, bytes });
  let total = 0; for (const v of keyed.values()) total += v.bytes;
  for (const k of keyed.keys()) {
    if (keyed.size <= CACHE_ENTRIES && total <= CACHE_BYTES) break;
    if (k === key) continue;
    total -= keyed.get(k)!.bytes; keyed.delete(k);   // oldest first
  }
};
/** Test seam: forgets every kept outcome. */
export const clearAccessCache = (): void => keyed.clear();

/** The most rounds of hash a protected file may ask for before its password is even tried. Access and Office write 100,000 (about 0.5 s of this
 *  reader's CPU for the three keys it derives; 2 s at this ceiling, four times what an honest file needs); the file states its own number and the
 *  derivation is synchronous, so a file may not choose its own cost. A larger one is refused (`fileProtectionHeavy`). */
export const MAX_SPIN_COUNT = 200_000;

// What mdb-reader 3.2.0 does with the descriptor (codec-handler/handlers/office/agile/EncryptionDescriptor.js): the bytes after the 8 of the header, decoded
// 'ascii', read by fast-xml-parser with these options. The check below reads the SAME text with the SAME parser, so it sees the numbers the reader will use.
const descriptorParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', parseAttributeValue: true });
const whole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Reads the protection of an Access 2007+ file from its header page, without computing anything: `encrypted` when a password protects the file;
 *  `refused` when the descriptor is not plainly what Office writes: `heavy` for a work factor over MAX_SPIN_COUNT, `damaged` for anything else that the
 *  strict reading and mdb-reader's own reading do not agree on (a byte above 127 or a control character, a spinCount written any way but digits or
 *  stated twice, sizes outside what a cipher and a hash have). When in doubt, refused. The format is the version byte at 0x14 (2 to 6: Access 2007 and later), as
 *  mdb-reader decides it: the engine name at offset 4 is never read by the reader, so it is not trusted here. */
export function protectionOf(buf: Buffer): { encrypted: boolean; refused: false | 'heavy' | 'damaged' } {
  if (buf.length < 0x2a0 || buf[0x14]! < 2 || buf[0x14]! > 6) return { encrypted: false, refused: false };
  // bytes 0x18 to 0x98 of the header are masked with RC4 under a fixed key (the same for every file); the key of the page encoding sits among them
  const S = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) { j = (j + S[i]! + [0xc7, 0xda, 0x39, 0x6b][i % 4]!) % 256; [S[i], S[j]] = [S[j]!, S[i]!]; }
  const header = Buffer.from(buf.subarray(0x18, 0x98));
  for (let k = 0, i = 0, j = 0; k < header.length; k++) { i = (i + 1) % 256; j = (j + S[i]!) % 256; [S[i], S[j]] = [S[j]!, S[i]!]; header[k] ^= S[(S[i]! + S[j]!) % 256]!; }
  if (header.subarray(0x3e - 0x18, 0x42 - 0x18).every((x) => x === 0)) return { encrypted: false, refused: false };
  const provider = buf.subarray(0x29b, 0x29b + buf.readUInt16LE(0x299)); // what mdb-reader slices from the same offsets
  const damaged = { encrypted: true, refused: 'damaged' as const };
  if (provider.length < 8 || `${provider.readUInt16LE(0)}.${provider.readUInt16LE(2)}` !== '4.4') return { encrypted: true, refused: false }; // not the agile encryption: no such work factor
  if (provider.readInt16LE(4) !== 0x40) return damaged;
  const text = provider.subarray(8);
  for (const c of text) if (c >= 0x80 || (c < 0x20 && c !== 9 && c !== 10 && c !== 13) || c === 0x7f) return damaged; // 'ascii' strips the high bit: the two readings would differ
  const xml = text.toString('ascii');
  const found = xml.match(/spincount/gi);
  const raw = /\sspinCount="(\d{1,9})"/.exec(xml);
  if (found?.length !== 1 || !raw) return damaged; // stated once, as digits between double quotes, or not at all
  try {
    const d = descriptorParser.parse(xml).encryption;
    const key = d.keyEncryptors.keyEncryptor['p:encryptedKey'], data = d.keyData;
    if (!whole(key.spinCount, 0, 1e9) || key.spinCount !== Number(raw[1])) return damaged;
    if (key.spinCount > MAX_SPIN_COUNT) return { encrypted: true, refused: 'heavy' };
    for (const e of [key, data]) {
      if (!whole(e.keyBits, 8, 1024) || !whole(e.blockSize, 1, 64) || !whole(e.hashSize, 1, 64) || typeof e.hashAlgorithm !== 'string' || e.hashAlgorithm.length > 16) return damaged;
    }
  } catch { return damaged; }
  return { encrypted: true, refused: false };
}

/** Reads the file once. bc:linkUnavailable|needsPassword|<path> (no or wrong password), |cannotOpen|<path> (anything else). */
export function openAccess(path: string, password?: string): MDBReader {
  let r: MDBReader;
  let format = 2;
  try {
    const st = fs.statSync(path);
    const key = `${path}|${st.size}|${st.mtimeMs}|${st.ctimeMs}|${st.ino}|${createHash('sha256').update(password ?? '').digest('hex')}`;
    const kept = keyed.get(key);
    if (kept) { keyed.delete(key); keyed.set(key, kept); }   // LRU: newest at the end
    if (kept && kept.r === null) throw new Error('Wrong password');
    const buf = fs.readFileSync(path);
    format = buf[0x14]; // format byte of the header: 0 = Jet 3, 1 = Jet 4, 2 and more = Access 2007+ (.accdb)
    const hit = format >= 2 && password !== undefined ? kept?.r : undefined; // an unprotected file is always read afresh (Refresh Link)
    if (hit) return hit;
    if (format >= 2) {
      const protection = protectionOf(buf);
      if (protection.refused) throw new Error(protection.refused === 'heavy' ? 'Protection heavy' : 'Protection refused'); // hostile or damaged: said so, no password is asked for
      if (protection.encrypted && password === undefined) throw new Error('Wrong password'); // no key is derived for a password nobody gave
    }
    try {
      const mark = guardMark();
      r = new MDBReader(buf, password === undefined ? undefined : { password });
      assertGuard(mark); // the reads of this reader pass through the guard of damaged files, else nothing is imported
      r.getTableNames(); // a file that is not Access can pass the constructor and fail here
      checkCatalog(r, buf.length, format === 0 ? 2048 : 4096);
      readSpecialColumns(r, buf, password, format === 0); // a Jet 4 .mdb has the same definitions as an .accdb; Jet 3 (Access 97) is read as mdb-reader gives it, less its Replication IDs
    } catch (e) {
      if (format >= 2 && e instanceof Error && e.message === 'Wrong password') remember(key, null, 0);
      throw e;
    }
    if (format >= 2 && password !== undefined) remember(key, r, buf.length);
  } catch (e) {
    if (e instanceof Error && e.message === 'bc:guardInactive') throw e;
    throw unavailable(e instanceof Error && e.message === 'Wrong password' ? 'needsPassword' : whyUnreadable(e, path), path);
  }
  // Jet 3/4 (.mdb): the password sits in the header and does not encrypt the data, so mdb-reader never refuses it. It is
  // obfuscation, not encryption: this comparison mirrors Access's prompt, it is not a security boundary. In memory only.
  // (.accdb: getPassword() is meaningless there; the encryption itself rejects a wrong password above.)
  const pw = format <= 1 ? r.getPassword() : null;
  if (pw && pw !== password) throw unavailable('needsPassword', path);
  if (format === 0) JET3.add(r);
  return r;
}

const NUMBER_SIZES: Partial<Record<Column['type'], 'byte' | 'integer' | 'longInteger' | 'single' | 'double' | 'decimal'>> = {
  byte: 'byte', integer: 'integer', long: 'longInteger', float: 'single', double: 'double', numeric: 'decimal'
};

/** The BaseCraft field of an Access column, or undefined when BaseCraft has no such type (attachment, OLE, binary, multivalued). `jet3`: a Jet 3 text size is in characters (one byte each), a later one in bytes (2 per character). */
export function fieldOf(c: Column, jet3: boolean, attachment: boolean): FieldDef | undefined {
  const base = { required: false, indexed: 'no', primaryKey: false } as const;
  const mk = (p: Partial<FieldProps> & Pick<FieldProps, 'type'>): FieldDef => ({ name: c.name, props: { ...base, ...p } });
  if (c.type === 'long' && c.autoLong) return mk({ type: 'autoNumber', primaryKey: true });
  if ((c.type === 'complex' || c.type === 'ole') && attachment) return mk({ type: 'attachment' }); // an OLE Object becomes an Attachment field (import only)
  switch (c.type) {
    case 'text': return mk({ type: 'shortText', size: Math.min(255, Math.max(1, jet3 ? c.size : c.size >> 1)) });
    case 'memo': return mk({ type: 'longText' });
    case 'boolean': return mk({ type: 'yesNo' });
    case 'datetime': case 'datetimextended': return mk({ type: 'dateTime' }); // an extended one comes as text from access-columns, fractions dropped by `stored`
    case 'currency': return mk({ type: 'currency' });
    case 'numeric': return mk({ type: 'number', numberSize: 'decimal', precision: c.precision, scale: c.scale });
    case 'bigint': return mk({ type: 'number', numberSize: 'decimal', precision: 19, scale: 0 }); // 64 bits: beyond a double
    case 'repid': return mk({ type: 'shortText', size: 38 }); // {XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX} as Access shows it (spelled by access-columns.ts)
    default: return NUMBER_SIZES[c.type] ? mk({ type: 'number', numberSize: NUMBER_SIZES[c.type] }) : undefined;
  }
}

/** A multivalued field of an Access table (an import turns each into a table of its own). `after`: the field of the table that stood before it
 *  (null: none), where the table's datasheet drew it. */
export interface MultiField { name: string; type: Column['type']; size: number; precision?: number; scale?: number; after: string | null }

/** R5: the BaseCraft design of an Access table (skipped columns left out); `jet3`: the table is from a Jet 3 file (Access 97). With
 *  `{ files: true }` (an import: the files are copied) an Attachment column is an Attachment field and a multivalued one is in `multi`, not skipped;
 *  without it (a link) both are left out. */
export function accessDesign(t: Table, jet3 = false, o?: { files: true }): { design: TableDesign; skipped: string[]; multi: MultiField[] } {
  const fields: FieldDef[] = [];
  const skipped: string[] = [];
  const multi: MultiField[] = [];
  const special = specialColumns(t);
  const attachments = new Set(o?.files ? [...[...special.complex].filter(([, c]) => c.kind === 'attachment').map(([k]) => k), ...special.ole] : []);
  for (const c of t.getColumns()) {
    const m = o?.files && c.type === 'complex' ? special.complex.get(c.name.toLowerCase()) : undefined;
    if (m?.kind === 'value' && m.valueType) { // a multivalued field: the import makes a table of its own
      multi.push({ name: c.name, type: m.valueType, size: m.valueSize ?? 0, ...(m.precision !== undefined ? { precision: m.precision } : {}), ...(m.scale !== undefined ? { scale: m.scale } : {}), after: fields.at(-1)?.name ?? null });
      continue;
    }
    const fd = fieldOf(c, jet3, attachments.has(c.name.toLowerCase()));
    if (fd && o?.files && fd.props.type === 'longText' && special.hyperlink.has(c.name.toLowerCase())) fd.props.accessHyperlink = true; // the value stays Access's whole string; a later version can turn the field into links
    if (fd) fields.push(fd); else skipped.push(c.name);
  }
  return { design: { name: t.name, fields }, skipped, multi };
}

/** R6: every user table, with its skipped columns, and unsupported when BaseCraft would refuse its design. Sorted as getTableNames. */
export function inspectAccess(r: MDBReader, o?: { files: true }): AccessTableInfo[] {
  return r.getTableNames().map((name) => {
    let read: ReturnType<typeof accessDesign>;
    try { read = reading(name, () => accessDesign(r.getTable(name), JET3.has(r), o)); } catch (e) { if (e instanceof FileDamaged) return { name, skipped: [], unsupported: 'tableDamaged' as const }; throw e; }
    const { design, skipped } = read;
    const bad = validateDesign(design)[0];
    return bad ? { name, skipped, unsupported: bad.code } : { name, skipped };
  });
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** mdb-reader gives the wall-clock time as a UTC Date: read it with the UTC getters, whatever the machine's time zone. */
const dateText = (d: Date | string) => typeof d === 'string' ? d.slice(0, 19) : // an extended date: 'YYYY-MM-DD HH:MM:SS.fffffff', whole seconds
   `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

/** True when a Currency value (the library's text, four decimals) does not come out of BaseCraft's storage as it went in: a Currency field is stored as a number
 *  of 64 bits with a fraction, which keeps 15 to 17 significant digits (a value beyond about 10^11 with its four decimals loses the last ones). */
export const currencyChanged = (v: unknown): boolean => {
  if (typeof v !== 'string') return false;
  const exact = v.includes('.') ? trimEndOf(v, '0').replace(/\.$/, '') : v;
  return String(Number(v)) !== exact;
};

/** An extended date that has a fraction of a second, which BaseCraft does not keep (`stored` drops it). */
export const hasFraction = (v: unknown): boolean => typeof v === 'string' && /\.\d*[1-9]\d*$/.test(v);

/** A value as the column stores it. Text is kept exactly (coerce would trim it); the rest goes through coerce. A value that does not fit is null. */
export function stored(fd: FieldDef, v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  const t = fd.props.type;
  if (t === 'autoNumber') return Number(v);
  if (t === 'shortText' || t === 'longText') return String(v);
  if (t === 'yesNo') return v ? 1 : 0;
  // A Single arrives widened to a double (0.1 as 0.10000000149011612): back to the 7 digits Access shows. A Large Number is a
  // bigint: its exact digits, as text (coerce takes no bigint).
  const input = t === 'dateTime' ? dateText(v as Date | string) : typeof v === 'bigint' ? String(v)
    : fd.props.numberSize === 'single' ? Number((v as number).toPrecision(7)) : (v as string | number);
  const c = coerce(fd, input, CANON);
  return c.ok ? c.value : null;
}

/** R3: an in-memory connection holding `names` (those still in the file; the others are reported missing), query_only. */
export function loadAccessCache(r: MDBReader, names: string[]): { db: DatabaseSync; missing: string[] } {
  const db = openMemory();
  try {
    registerFunctions(db);
    for (const ddl of SYSTEM_DDL) db.exec(ddl);
    const inFile = r.getTableNames();
    const missing = names.filter((n) => !inFile.includes(n));
    inTransaction(db, () => {
      for (const name of names.filter((n) => inFile.includes(n))) {
        const t = reading(name, () => r.getTable(name));
        const { design } = reading(name, () => accessDesign(t, JET3.has(r)));
        createTable(db, design);
        const insert = db.prepare(`INSERT INTO ${quoteIdent(design.name.normalize('NFC'))} (${design.fields.map((f) => quoteIdent(f.name)).join(', ')}) VALUES (${design.fields.map(() => '?').join(', ')})`);
        for (const row of reading(name, () => t.getData({ columns: design.fields.map((f) => f.name) }))) insert.run(...design.fields.map((f) => stored(f, row[f.name])));
      }
    });
    db.exec('PRAGMA query_only=ON');
    return { db, missing };
  } catch (e) {
    db.close();
    throw e;
  }
}
