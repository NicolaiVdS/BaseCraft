// What an Access OLE Object cell holds, as a plain file (study 1.5): an Access header (signature 0x1C15, its own length), then an OLE 1.0 object
// (MS-OLEDS): a static picture (a DIB), an embedded Office document (its native data is a compound file), or a Package (any file). Bytes that
// are a picture or a PDF with no wrapper are that file. Anything else, a linked object included, is kept whole under the extension `ole`:
// nothing is guessed, nothing is lost. Every length is checked before a slice.
import { compoundStream, isCompound } from './compound-file';
import { dibToPng } from './dib';

export interface OleFile { ext: string; data: Buffer; name?: string }

const OFFICE: Record<string, { open: string; old: string }> = {
  'word.document.12': { open: 'docx', old: 'doc' }, 'word.document.8': { open: 'docx', old: 'doc' },
  'excel.sheet.12': { open: 'xlsx', old: 'xls' }, 'excel.sheet.8': { open: 'xlsx', old: 'xls' },
  'powerpoint.show.12': { open: 'pptx', old: 'ppt' }, 'powerpoint.show.8': { open: 'pptx', old: 'ppt' },
};

/** A reader that gives undefined (not throws) when a length runs past the bytes. */
class Cursor {
  constructor(readonly b: Buffer, public at = 0) {}
  u16(): number { if (this.at + 2 > this.b.length) throw new RangeError('end'); const v = this.b.readUInt16LE(this.at); this.at += 2; return v; }
  u32(): number { if (this.at + 4 > this.b.length) throw new RangeError('end'); const v = this.b.readUInt32LE(this.at); this.at += 4; return v; }
  i32(): number { if (this.at + 4 > this.b.length) throw new RangeError('end'); const v = this.b.readInt32LE(this.at); this.at += 4; return v; }
  take(n: number): Buffer { if (n > this.b.length - this.at) throw new RangeError('end'); const v = this.b.subarray(this.at, this.at + n); this.at += n; return v; }
  /** A string made of a length (with its NUL) and its bytes. */
  prefixed(): string { const n = this.u32(); if (n > 1024) throw new RangeError('long'); return this.take(n).toString('latin1').replace(/\0.*$/s, ''); }
  asciiz(): string { const end = this.b.indexOf(0, this.at); if (end < 0) throw new RangeError('end'); const s = this.b.toString('latin1', this.at, end); this.at = end + 1; return s; }
}

const extOf = (name: string): string => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? 'bin';

/** The file of bytes that start as a known picture or PDF; undefined otherwise. */
function sniff(b: Buffer): OleFile | undefined {
  const is = (hex: string, at = 0) => b.length >= at + hex.length / 2 && b.subarray(at, at + hex.length / 2).equals(Buffer.from(hex, 'hex'));
  if (is('ffd8ff')) return { ext: 'jpg', data: b };
  if (is('89504e470d0a1a0a')) return { ext: 'png', data: b };
  if (is('474946383761') || is('474946383961')) return { ext: 'gif', data: b };
  if (is('255044462d')) return { ext: 'pdf', data: b };
  if (is('424d') && b.length >= 18 && b.readUInt32LE(6) === 0 && [12, 40, 52, 56, 108, 124].includes(b.readUInt32LE(14))) return { ext: 'bmp', data: b };
  return undefined;
}

const NAME_BAD = /[\u0000-\u001f\u007f-\u009f�]/;
const ansi = new TextDecoder('windows-1252');

/** The UTF-16 trailer after a Package's file (a count of characters and the characters, three times: temporary path, label, source path), or
 *  undefined when there is none. Throws when it is there and does not add up. */
function trailerLabel(c: Cursor): string | undefined {
  if (c.at >= c.b.length) return undefined;
  const text = (): string => { const n = c.u32(); if (n > 1024) throw new RangeError('long'); return c.take(n * 2).toString('utf16le').replace(/\0.*$/s, ''); };
  text();
  return text();
}

/** A Package's stream, from its first byte after the size: type 2, label, source path, two longs, the temporary path (with its length), the file's size and bytes, then the trailer. */
function packageFile(body: Buffer): OleFile | undefined {
  const c = new Cursor(body);
  if (c.u16() !== 2) return undefined; // a file (1: a link, 3: a temporary copy)
  const label = ansi.decode(Buffer.from(c.asciiz(), 'latin1'));
  c.asciiz(); c.u32();
  const tmp = c.take(c.u32());
  if (tmp.length && tmp[tmp.length - 1] !== 0) return undefined;
  const data = Buffer.from(c.take(c.u32()));
  const wide = trailerLabel(c);
  const name = ((wide || label).split(/[\\/]/).pop() ?? '').trim();
  if (!name || NAME_BAD.test(name) || label === '') return undefined;
  return { ext: extOf(name), data, name };
}

/** The stream `\u0001Ole10Native` of a compound file made by an OLE server: `u32 size` and the content. */
function nativeOf(native: Buffer): Buffer | undefined {
  const s = compoundStream(native, '\u0001Ole10Native');
  if (!s || s.length < 4) return undefined;
  return s.readUInt32LE(0) <= s.length - 4 ? s.subarray(4) : s;
}

/** A Paint picture: a bitmap file, alone or in the native stream (with its size before it), as a PNG when it is a DIB we read. */
function paintFile(native: Buffer): OleFile | undefined {
  let bmp = native;
  if (isCompound(native)) { const s = nativeOf(native); if (!s) return undefined; bmp = s; }
  else if (bmp.length > 4 && bmp.readUInt32LE(0) === bmp.length - 4) bmp = bmp.subarray(4);
  if (bmp.length < 54 || bmp[0] !== 0x42 || bmp[1] !== 0x4d) return undefined;
  const png = dibToPng(bmp.subarray(14));
  return png ? { ext: 'png', data: png } : { ext: 'bmp', data: Buffer.from(bmp) };
}

function embedded(cls: string, native: Buffer): OleFile | undefined {
  if (cls === 'package') return packageFile(isCompound(native) ? nativeOf(native) ?? Buffer.alloc(0) : native);
  if (cls === 'pbrush' || cls === 'paint.picture') return paintFile(native);
  const office = OFFICE[cls];
  if (!office) return undefined;
  if (native.length > 4 && native.subarray(0, 4).equals(Buffer.from('504b0304', 'hex'))) return { ext: office.open, data: Buffer.from(native) }; // the zip itself
  if (!isCompound(native)) return undefined;
  const pack = cls.endsWith('.12') ? compoundStream(native, 'Package') : undefined;
  if (pack) return { ext: office.open, data: pack };
  return cls.endsWith('.8') ? { ext: office.old, data: Buffer.from(native) } : undefined; // the compound file is the .doc, .xls or .ppt
}

function ole1(b: Buffer): OleFile | undefined {
  const c = new Cursor(b);
  c.u32(); // version
  const format = c.u32(), cls = c.prefixed().toLowerCase();
  if (format === 3) { // a static picture
    if (cls !== 'dib') return undefined;
    c.i32(); c.i32();
    const png = dibToPng(c.take(c.u32()));
    return png ? { ext: 'png', data: png } : undefined;
  }
  if (format === 2) { c.prefixed(); c.prefixed(); return embedded(cls, c.take(c.u32())); } // topic and item names, then the native data
  return undefined; // a linked object: a path only
}

export function oleFile(cell: Buffer): OleFile {
  try {
    if (cell.length >= 4 && cell.readUInt16LE(0) === 0x1c15) {
      const start = cell.readUInt16LE(2), rest = cell.subarray(start);
      if (start >= 4 && start < cell.length) {
        let found: OleFile | undefined;
        try { found = ole1(rest); } catch { /* not an OLE 1.0 object */ }
        found ??= sniff(rest);
        if (found && (found.data.length > 0 || found.name !== undefined)) return found; // an empty file only from a Package, which names it
      }
    } else {
      const found = sniff(cell);
      if (found && found.data.length > 0) return found;
    }
  } catch { /* kept as it is */ }
  return { ext: 'ole', data: cell };
}
