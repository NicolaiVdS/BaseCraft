// Access import without Microsoft Access (research): the VBA of a file, read from its VBA project (MSysAccessStorage › VBA ›
// VBAProject, the streams [MS-OVBA] describes) and written as SaveAsText gives it: one text per standalone module, and the
// code-behind of each form and report. Format notes: docs/analyse-access/form-blobs-vba.md.
// A project locked for viewing is never read (`locked`), and a module whose bytes are not understood is "not read" (null).
import type MDBReader from 'mdb-reader';
import { noteUnread } from '../links/access-guard';
import type { ExportModule, FileReadFailure } from '../../shared/access-export';
import { MAX_ACCESS_TEXT } from '../../shared/access-text';
import { readStorage } from './access-storage';

export interface VbaStorage {
  /** The standalone modules (standard and class), each with the text SaveAsText gives for it (null: not read). */
  modules: ExportModule[]
  /** The code-behind of a form or a report as SaveAsText writes it after `CodeBehindForm` / `CodeBehindReport`; null: it has none, or it was not read. */
  codeBehind: (kind: 'form' | 'report', name: string) => string | null
  /** True when the form or report has a module whose source was not read, in a project that was read (`refused` null). */
  codeNotRead: (kind: 'form' | 'report', name: string) => boolean
  /** True when the VBA project is locked for viewing: nothing is read from it (`modules` have no text, `codeBehind` gives null). */
  locked: boolean
  /** Why the project gave no source at all: protected (`locked`), or its streams are not understood. Null: it was read, or the file has none. */
  refused: FileReadFailure | null
}

const NONE: VbaStorage = { modules: [], codeBehind: () => null, codeNotRead: () => false, locked: false, refused: null };

// [MS-OVBA] 2.4.1 compression
const SIGNATURE_BYTE = 0x01;
const CHUNK_SIGNATURE = 0b011;
const CHUNK_SIZE = 4096; // decompressed bytes of a full chunk
const MIN_COPY_BITS = 4;
// limits
const MAX_RECORDS = 200_000; // records of a `dir` stream
const MAX_MODULES = 4096;
const MAX_TOTAL = 4 * MAX_ACCESS_TEXT; // bytes decompressed over a whole project

/** Decompresses a CompressedContainer (MS-OVBA 2.4.1) that starts at `start`. Null when the bytes are not a valid container
 *  or would give more than `max` bytes. */
export function decompressVba(buf: Uint8Array, start = 0, max = MAX_ACCESS_TEXT): Buffer | null {
  if (start < 0 || start >= buf.length || buf[start] !== SIGNATURE_BYTE) return null;
  // One buffer for the chunk at hand and one, grown as needed, for the whole: a stream can be made of a great many chunks of a
  // byte each, and a buffer kept per chunk would cost 4096 bytes for every 4 of the stream.
  const chunk = Buffer.alloc(CHUNK_SIZE);
  let out = Buffer.alloc(Math.min(max, 16 * CHUNK_SIZE));
  let total = 0;
  let pos = start + 1;
  while (pos < buf.length) {
    if (pos + 2 > buf.length) return null;
    const header = buf[pos]! | (buf[pos + 1]! << 8);
    if (((header >> 12) & 7) !== CHUNK_SIGNATURE) return null;
    const end = pos + (header & 0xfff) + 3; // the chunk size counts its own 2 header bytes
    if (end > buf.length) return null;
    const compressed = (header & 0x8000) !== 0;
    let n = 0;
    let p = pos + 2;
    if (!compressed) {
      if (end - p !== CHUNK_SIZE) return null;
      chunk.set(buf.subarray(p, end));
      n = CHUNK_SIZE;
    } else {
      while (p < end) {
        const flags = buf[p++]!;
        for (let bit = 0; bit < 8 && p < end; bit++) {
          if (!(flags & (1 << bit))) {
            if (n >= CHUNK_SIZE) return null;
            chunk[n++] = buf[p++]!;
            continue;
          }
          if (p + 2 > end || n === 0) return null;
          const token = buf[p]! | (buf[p + 1]! << 8);
          p += 2;
          // the bits the offset takes depend on how many bytes of this chunk are already decompressed: ceil(log2(n)), at least 4
          // (counted on the integer: no floating-point logarithm decides a bit boundary)
          const bits = Math.max(MIN_COPY_BITS, 32 - Math.clz32(n - 1));
          const lengthMask = 0xffff >> bits;
          const length = (token & lengthMask) + 3;
          const offset = (token >> (16 - bits)) + 1;
          if (offset > n || n + length > CHUNK_SIZE) return null;
          for (let i = 0; i < length; i++, n++) chunk[n] = chunk[n - offset]!;
        }
      }
    }
    if (total + n > max) return null;
    if (total + n > out.length) { const grown = Buffer.alloc(Math.min(max, Math.max(out.length * 2, total + n))); out.copy(grown, 0, 0, total); out = grown; }
    chunk.copy(out, total, 0, n);
    total += n;
    pos = end;
  }
  return out.subarray(0, total);
}

/** One module of the project, as its `dir` stream describes it. */
export interface VbaDirModule { name: string; stream: string; offset: number; type: 'procedural' | 'class' }
export interface VbaDir { codePage: number | null; modules: VbaDirModule[] }

const R = {
  codePage: 0x0003, version: 0x0009, end: 0x0010, name: 0x0019, streamName: 0x001a, offset: 0x0031,
  nameUnicode: 0x0047, streamNameUnicode: 0x0032, typeProcedural: 0x0021, typeClass: 0x0022, moduleEnd: 0x002b,
};

/** Walks the decompressed `dir` stream (MS-OVBA 2.3.4.2): records `u16 id, u32 size, data`; PROJECTVERSION is the one record
 *  whose size field (4) leaves 2 bytes of data after it. Null when a record does not fit. */
export function parseVbaDir(dir: Buffer, decode: (b: Buffer) => string = (b) => b.toString('latin1')): VbaDir | null {
  let pos = 0;
  let codePage: number | null = null;
  const modules: VbaDirModule[] = [];
  let cur: Partial<VbaDirModule> & { nameUnicode?: string; streamUnicode?: string } | null = null;
  for (let count = 0; ; count++) {
    if (count > MAX_RECORDS) return null;
    if (pos === dir.length) break; // a dir without its end record: tolerated once the records stop on a boundary
    if (pos + 6 > dir.length) return null;
    const id = dir.readUInt16LE(pos);
    const size = dir.readUInt32LE(pos + 2);
    const dataStart = pos + 6;
    const next = dataStart + size + (id === R.version ? 2 : 0);
    if (next > dir.length) return null;
    const data = dir.subarray(dataStart, dataStart + size);
    if (id === R.codePage && size === 2) codePage = data.readUInt16LE(0);
    else if (id === R.name) {
      if (modules.length >= MAX_MODULES) return null;
      cur = { name: decode(data) };
    } else if (cur) {
      if (id === R.nameUnicode) cur.nameUnicode = data.toString('utf16le');
      else if (id === R.streamName) cur.stream = decode(data);
      else if (id === R.streamNameUnicode) cur.streamUnicode = data.toString('utf16le');
      else if (id === R.offset && size === 4) cur.offset = data.readUInt32LE(0);
      else if (id === R.typeProcedural) cur.type = 'procedural';
      else if (id === R.typeClass) cur.type = 'class';
      else if (id === R.moduleEnd) {
        if (cur.offset === undefined || cur.type === undefined) return null;
        modules.push({ name: cur.nameUnicode ?? cur.name!, stream: cur.streamUnicode ?? cur.stream ?? '', offset: cur.offset, type: cur.type });
        cur = null;
      }
    }
    pos = next;
    if (id === R.end) break;
  }
  return { codePage, modules };
}

/** The PROJECT stream: names of the standalone modules (`Module=`, `Class=`) and of the document modules (`DocClass=`). */
export function parseVbaProject(text: string): { standalone: Set<string>; documents: Set<string>; fields: Map<string, string> } {
  const standalone = new Set<string>();
  const documents = new Set<string>();
  const fields = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('[')) break; // the sections after the properties hold nothing we need
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq);
    const value = line.slice(eq + 1);
    if (key === 'Module' || key === 'Class') standalone.add(value);
    else if (key === 'DocClass') documents.add(value.replace(/\/&H[0-9A-Fa-f]+$/, ''));
    else fields.set(key, value);
  }
  return { standalone, documents, fields };
}

/** Decrypts the Data of an encrypted PROJECT value (MS-OVBA 2.4.3.2); null when it is malformed. */
export function decryptVbaData(hex: string): Buffer | null {
  if (!/^(?:[0-9A-Fa-f]{2}){3,}$/.test(hex)) return null;
  const b = Buffer.from(hex, 'hex');
  const seed = b[0]!;
  if ((seed ^ b[1]!) !== 2) return null; // Version
  let plain = seed ^ b[2]!; // the project key is the first "unencrypted byte"
  let enc1 = b[2]!;
  let enc2 = b[1]!;
  let pos = 3;
  const next = (): number => {
    const e = b[pos++]!;
    const v = (e ^ ((enc2 + plain) & 0xff)) & 0xff;
    enc2 = enc1;
    enc1 = e;
    plain = v;
    return v;
  };
  const need = (n: number) => pos + n <= b.length;
  const ignored = (seed & 6) >> 1;
  if (!need(ignored + 4)) return null;
  for (let i = 0; i < ignored; i++) next();
  const length = next() | (next() << 8) | (next() << 16) | (next() * 0x1000000);
  if (!need(length)) return null;
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = next();
  return out;
}

/** True when the project is locked for viewing (Access: VBA project properties, « Lock project for viewing »), read on real files
 *  of both settings: the lock is the ProjectVisibilityState, the GC field (MS-OVBA 2.3.1.17, same encryption as 2.4.3.2): 0xFF visible,
 *  0 locked. A password alone (CMG state 4, DPB) leaves the code visible in Access, so it is read: the sources are stored without
 *  encryption either way. A GC that cannot be decrypted or holds another value counts as locked; no GC: locked only if CMG or DPB is there. */
export function isVbaProjectLocked(fields: Map<string, string>): boolean {
  const gc = fields.get('GC');
  if (gc === undefined) return fields.has('CMG') || fields.has('DPB'); // a password marker without its visibility field: not read
  const data = decryptVbaData(gc.replace(/^"|"$/g, ''));
  return !data || data.length !== 1 || data[0] !== 0xff;
}

const CODE_PAGE_LABELS: Record<number, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 65001: 'utf-8' };
/** A decoder for a Windows code page, or null when this Node build does not know it. */
export function codePageDecoder(codePage: number): ((b: Uint8Array) => string) | null {
  for (const label of [CODE_PAGE_LABELS[codePage], `windows-${codePage}`]) {
    if (!label) continue;
    try { const d = new TextDecoder(label); return (b) => d.decode(b); } catch { /* unknown label */ }
  }
  return null;
}

/** The VBA of an Access file. Never throws. A file without VBA project: no module and no code-behind. A project that is
 *  protected (`locked`) or whose streams are not understood: no code-behind, and the standalone modules the project names each
 *  with a text of null, so that the import says they were not read. */
export function readVbaStorage(r: MDBReader): VbaStorage {
  try { return read(r); } catch (e) { noteUnread(e, 'MSysAccessStorage'); return NONE; }
}

function read(r: MDBReader): VbaStorage {
  const storage = readStorage(r);
  const vba = storage?.child(storage.root, 'VBA');
  const project = storage && vba !== undefined ? storage.child(vba, 'VBAProject') : undefined;
  const code = storage && project !== undefined ? storage.child(project, 'VBA') : undefined;
  const projectText = storage && project !== undefined ? storage.bytes(project, 'PROJECT') : null;
  if (!storage || code === undefined || !projectText) return NONE;

  const info = parseVbaProject(projectText.toString('latin1'));
  // what is said when the sources are not read: the standalone modules are named (the project lists them in clear), without text
  // (which forms and reports have code is not looked for then: `refused` gives the report one line for the whole project)
  const unread = (refused: FileReadFailure): VbaStorage => {
    const locked = refused === 'vbaProtected';
    return { modules: [...info.standalone].map((name) => ({ name, text: null, reason: refused })), codeBehind: () => null, codeNotRead: () => false, locked, refused };
  };
  // An ACCDE or MDE (read from a real one): no `dir` stream, compiled `__SRP_n` streams in its place, and the project reads as locked.
  // A password-protected project keeps its `dir`, so it is told first.
  if (storage.bytes(code, 'dir') === null && storage.bytes(code, '__SRP_0') !== null) return unread('compiled');
  if (isVbaProjectLocked(info.fields)) return unread('vbaProtected');

  const dirBytes = storage.bytes(code, 'dir');
  const dirRaw = dirBytes && decompressVba(dirBytes);
  const dirFirst = dirRaw && parseVbaDir(dirRaw);
  if (!dirRaw || !dirFirst) return unread('fileNotRead');
  const decoder = dirFirst.codePage === null ? null : codePageDecoder(dirFirst.codePage);
  const dir = decoder ? parseVbaDir(dirRaw, (b) => decoder(b)) : dirFirst;
  if (!dir) return unread('fileNotRead');
  // the names of the PROJECT stream are written in the project's code page, like the sources (the fields read above for the
  // lock are plain ASCII): decoded as Latin-1, a name holding « œ » or « ’ » would not match its module
  const documentNames = decoder ? parseVbaProject(decoder(projectText)).documents : info.documents;

  let budget = MAX_TOTAL;
  // each module is decompressed once, whoever asks and however often
  const sources = new Map<VbaDirModule, string | null>();
  const source = (m: VbaDirModule): string | null => {
    const known = sources.get(m);
    if (known !== undefined) return known;
    const stream = storage.bytes(code, m.stream);
    // no source: a compiled-only file, or a damaged one
    const raw = !decoder || !stream || m.offset >= stream.length ? null : decompressVba(stream, m.offset, Math.min(MAX_ACCESS_TEXT, budget));
    if (raw) budget -= raw.length;
    const text = raw && decoder ? decoder(raw) : null;
    sources.set(m, text);
    return text;
  };

  const modules: ExportModule[] = [];
  // VBA names are not case sensitive: a form renamed only by case keeps the module name it had (null: two modules differ by case alone)
  const documents = new Map<string, VbaDirModule | null>();
  for (const m of dir.modules) {
    if (documentNames.has(m.name)) documents.set(m.name.toLowerCase(), documents.has(m.name.toLowerCase()) ? null : m);
    else { const text = sourceOfModule(source(m)); modules.push({ name: m.name, text, ...(text === null ? { reason: 'fileNotRead' as const } : {}) }); }
  }
  const document = (kind: 'form' | 'report', name: string) => documents.get(`${kind === 'form' ? 'Form' : 'Report'}_${name}`.toLowerCase());
  return {
    locked: false,
    refused: null,
    modules,
    codeBehind: (kind, name) => {
      const m = document(kind, name);
      return m ? sourceOfModule(source(m)) : null;
    },
    // a module of that name with no source read, or two that differ by case alone (null)
    codeNotRead: (kind, name) => { const m = document(kind, name); return m !== undefined && (m === null || source(m) === null); },
  };
}

const CRLF = '\r\n';

/** The attributes of the header that SaveAsText leaves out: Access writes them itself when it loads the module. */
const HIDDEN_ATTRIBUTE = /^Attribute VB_(?:Name|Base|TemplateDerived|Customizable) = /;

/** The text SaveAsText gives for a module or a code-behind from its stored source: the hidden attributes of the header removed, and no
 *  final line end. */
export function sourceOfModule(src: string | null): string | null {
  if (src === null) return null;
  const lines = src.split(CRLF);
  let i = 0;
  const kept: string[] = [];
  for (; i < lines.length && lines[i]!.startsWith('Attribute '); i++) if (!HIDDEN_ATTRIBUTE.test(lines[i]!)) kept.push(lines[i]!);
  const text = kept.concat(lines.slice(i)).join(CRLF);
  // the final line ends go (counted from the end: a pattern anchored at the end would try every run of line ends of the text)
  let end = text.length;
  while (end >= 2 && text.charCodeAt(end - 2) === 13 && text.charCodeAt(end - 1) === 10) end -= 2;
  return text.slice(0, end);
}
