// Cells are built here as study 1.5 describes them (Access header 15 1C, then OLE 1.0); the Package layout is the Packager's, not measured on a real file.
import { describe, expect, it } from 'vitest';
import { makeCompound } from './compound-kit';
import { oleFile } from './ole-object';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const str = (s: string) => Buffer.concat([u32(s.length + 1), Buffer.from(`${s}\0`, 'latin1')]);
const accessHeader = (type: number, friendly = 'Photo') => { const b = Buffer.alloc(27 + friendly.length); b.writeUInt16LE(0x1c15, 0); b.writeUInt16LE(b.length, 2); b.writeUInt32LE(type, 4); return b; };
const cell = (type: number, ole1: Buffer) => Buffer.concat([accessHeader(type), ole1, Buffer.from('e5ad05fe', 'hex')]);
const embedded = (cls: string, native: Buffer) => Buffer.concat([u32(0x501), u32(2), str(cls), str(''), str(''), u32(native.length), native, Buffer.alloc(30)]); // then a presentation
const stat = (dib: Buffer) => Buffer.concat([u32(0x501), u32(3), str('DIB'), i32(4193), i32(-6879), u32(dib.length), dib]);

const dib = (() => { const h = Buffer.alloc(40); h.writeUInt32LE(40, 0); h.writeInt32LE(1, 4); h.writeInt32LE(1, 8); h.writeUInt16LE(1, 12); h.writeUInt16LE(24, 14); return Buffer.concat([h, Buffer.from([0, 0, 255, 0])]); })();
const zip = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('docx bytes '.repeat(500))]);
const pack = (name: string, file: Buffer) => Buffer.concat([Buffer.from([2, 0]), Buffer.from(`${name}\0C:\\tmp\\${name}\0`), u32(0x30000), u32(11), Buffer.from('C:\\tmp\\x.t\0'), u32(file.length), file]);

describe('oleFile', () => {
  it('a static DIB gives a PNG', () => {
    const f = oleFile(cell(3, stat(dib)));
    expect(f.ext).toBe('png');
    expect(f.data.subarray(1, 4).toString()).toBe('PNG');
  });
  it('an embedded Word.Document.12 gives the .docx of its Package stream, Excel and PowerPoint too', () => {
    for (const [cls, ext] of [['Word.Document.12', 'docx'], ['Excel.Sheet.12', 'xlsx'], ['PowerPoint.Show.12', 'pptx']] as const) {
      const f = oleFile(cell(2, embedded(cls, makeCompound([{ name: 'Package', data: zip }, { name: 'Other', data: Buffer.from('x') }]))));
      expect(f.ext).toBe(ext);
      expect(f.data).toEqual(zip);
    }
  });
  it('an Office 97-2003 object gives its compound file as .doc, .xls, .ppt', () => {
    const native = makeCompound([{ name: 'WordDocument', data: Buffer.alloc(5000, 7) }]);
    for (const [cls, ext] of [['Word.Document.8', 'doc'], ['Excel.Sheet.8', 'xls'], ['PowerPoint.Show.8', 'ppt']] as const) {
      const f = oleFile(cell(2, embedded(cls, native)));
      expect(f.ext).toBe(ext);
      expect(f.data).toEqual(native);
    }
  });
  it('a Package gives its file under its own name', () => {
    const file = Buffer.from('hello,world\n');
    expect(oleFile(cell(2, embedded('Package', pack('data.csv', file))))).toEqual({ ext: 'csv', data: file, name: 'data.csv' });
  });
  it('bytes that are a picture or a PDF are that file', () => {
    for (const [bytes, ext] of [['ffd8ffe000104a464946', 'jpg'], ['89504e470d0a1a0a0000', 'png'], ['474946383961010001', 'gif'], ['255044462d312e34', 'pdf']] as const) {
      expect(oleFile(Buffer.from(bytes, 'hex')).ext).toBe(ext);
      expect(oleFile(Buffer.concat([accessHeader(3), Buffer.from(bytes, 'hex')])).ext).toBe(ext); // behind the Access header too
    }
    const bmp = Buffer.alloc(60); bmp.write('BM'); bmp.writeUInt32LE(40, 14);
    expect(oleFile(bmp).ext).toBe('bmp');
  });
  it('anything else is kept whole as .ole: a linked object, a metafile, random bytes, truncated headers', () => {
    const linked = cell(1, Buffer.concat([u32(0x501), u32(1), str('Word.Document.12'), str('C:\\a.docx'), str(''), Buffer.alloc(20)]));
    const meta = cell(3, Buffer.concat([u32(0x501), u32(3), str('METAFILEPICT'), i32(1), i32(1), u32(4), Buffer.alloc(4)]));
    const random = Buffer.from(Array.from({ length: 200 }, (_, i) => (i * 37 + 11) & 255));
    random[0] = 0x01;
    const truncated = [cell(2, embedded('Package', pack('a.txt', Buffer.from('abc')))).subarray(0, 60), cell(3, stat(dib)).subarray(0, 50), Buffer.from([0x15, 0x1c]), Buffer.alloc(0)];
    const badNative = cell(2, embedded('Word.Document.12', Buffer.from('not a compound file')));
    for (const c of [linked, meta, random, badNative, ...truncated]) expect(oleFile(c)).toEqual({ ext: 'ole', data: c });
  });
  it('a lying length does not run past the cell', () => {
    const lie = cell(2, Buffer.concat([u32(0x501), u32(2), str('Package'), str(''), str(''), u32(0x7fffffff), Buffer.alloc(40)]));
    expect(oleFile(lie).ext).toBe('ole');
  });
});
