// Packages and pictures as Windows itself writes them, and the rule every branch of the decoder keeps: a cell that is not Null ends as a file of
// at least one byte (a Package holding an empty file excepted), or whole as .ole.
import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { makeCompound } from './compound-kit';
import { compoundStream } from './compound-file';
import { oleFile } from './ole-object';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const str = (s: string) => Buffer.concat([u32(s.length + 1), Buffer.from(`${s}\0`, 'latin1')]);
const header = (type: number) => { const b = Buffer.alloc(27); b.writeUInt16LE(0x1c15, 0); b.writeUInt16LE(27, 2); b.writeUInt32LE(type, 4); return b; };
const embedded = (cls: string, native: Buffer) => Buffer.concat([u32(0x501), u32(2), str(cls), str(''), str(''), u32(native.length), native, Buffer.alloc(20)]);

// A real Package: ole32 (OleCreateFromFile, then OleConvertIStorageToOLESTREAM) made it from a file `été €.xyz` holding "hello\n", folder C:\bcpk,
// by tests/helpers/make-package-ole.ps1. Deflated, base64; the user's name in the temporary path replaced by `alice`.
const REAL = 'eNrtVjFPwkAU/grWCGEQBwem7hqiowwmBHBqxBDYbrk2jSLFViAGWGTyf7g7qL/Af6B/wETHrsa4SX3XQr2gA0QHDXzNu8t7d+/e5Xrfl1NUIAZgheyAmw1+aCFCEni4Tz9d3mSeMYFdxDH0E1iWYsrIAqyG6wp/6Pv+OOwv8K/wTjaUbIH5QgUOfR1oKOGE+hZ6mAXrUCPOCy1IkW4I3IXDe/Lca6dyXrx4VMSMgTLWlALVb8JFGQaOMSvWEFNE7dhIe6bN0yNNK8OGhW1sYR+cTqCOM1hT18+QCsrnOU2O2Osbfg+z1seEpgvei3+yRKaO/AXmAwr97XgyvEOT3E1RU9ZLmvxukN8Rrzu3pz+9uy8BH7yOpw2y3V4fhRwzTLfBPiOgXW1SSyO1ttVqM27XTYvlXbfIO5zpjsltVrWarpQjXi1Hlm07yQ2RiRwYamgTr1vUMuK5TTw3yWfIk/a4KAbc5+TrpEdmMIOhSjOENjF4NOqRSl5pWXRJI/tI0Mpfo+monkGruGh8m/t3oKhh/wEXzjBb';
const real = inflateSync(Buffer.from(REAL, 'base64'));
const NAME = '\u00e9t\u00e9 \u20ac.xyz';

describe('a Package as Windows writes it', () => {
  it('the sample holds no user name or personal path', () => {
    const text = [real.toString('latin1'), real.toString('utf16le'), real.subarray(1).toString('utf16le')].join(' ');
    expect(new Set([...text.matchAll(/Users.([a-z0-9._-]+)/gi)].map((m) => m[1]))).toEqual(new Set(['alice']));
    expect(real.length).toBeLessThan(2700);
  });
  it('gives the file and its name from the compound file (the Ole10Native stream)', () => {
    expect(oleFile(Buffer.concat([header(2), real]))).toEqual({ ext: 'xyz', data: Buffer.from('hello\n'), name: NAME });
  });
  it('reads the bare stream too, and its name from the ANSI label when there is no UTF-16 trailer', () => {
    const nativeAt = real.indexOf(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
    const cf = real.subarray(nativeAt, nativeAt + real.readUInt32LE(nativeAt - 4));
    const stream = compoundStream(cf, '\u0001Ole10Native')!;
    expect(stream.readUInt32LE(0)).toBe(stream.length - 4);
    const body = stream.subarray(4);
    expect(oleFile(Buffer.concat([header(2), embedded('Package', body)])).data).toEqual(Buffer.from('hello\n'));
    const noTrailer = body.subarray(0, body.indexOf(Buffer.from('hello\n')) + 6);
    const f = oleFile(Buffer.concat([header(2), embedded('Package', noTrailer)]));
    expect(f).toEqual({ ext: 'xyz', data: Buffer.from('hello\n'), name: NAME });
  });
  it('is kept whole when nothing is plausible: size past the end, no label, a control character in the name', () => {
    const nativeAt = real.indexOf(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
    const cf = real.subarray(nativeAt, nativeAt + real.readUInt32LE(nativeAt - 4));
    const body = Buffer.from(compoundStream(cf, '\u0001Ole10Native')!.subarray(4));
    const sizeAt = body.indexOf(Buffer.from('hello\n')) - 4;
    const cut = Buffer.from(body); cut.writeUInt32LE(5000, sizeAt);
    const noLabel = Buffer.from(body); noLabel[2] = 0; // the label becomes empty
    const control = Buffer.from(body.subarray(0, sizeAt + 10)); control[2] = 7; // no UTF-16 trailer, a BEL as the first character of the ANSI label
    for (const b of [cut, noLabel, control, body.subarray(0, 30)]) {
      const cell = Buffer.concat([header(2), embedded('Package', b)]);
      expect(oleFile(cell)).toEqual({ ext: 'ole', data: cell });
    }
  });
  it('a Package holding an empty file gives 0 bytes under its name', () => {
    const body = Buffer.concat([Buffer.from([2, 0]), Buffer.from('empty.txt\0C:\\x\\empty.txt\0'), u32(0x30000), u32(5), Buffer.from('C:\\t\0'), u32(0)]);
    expect(oleFile(Buffer.concat([header(2), embedded('Package', body)]))).toEqual({ ext: 'txt', data: Buffer.alloc(0), name: 'empty.txt' });
  });
});

describe('a Paint picture', () => {
  const dib = (() => { const h = Buffer.alloc(40); h.writeUInt32LE(40, 0); h.writeInt32LE(1, 4); h.writeInt32LE(1, 8); h.writeUInt16LE(1, 12); h.writeUInt16LE(24, 14); return Buffer.concat([h, Buffer.from([0, 0, 255, 0])]); })();
  const bmp = Buffer.concat([Buffer.from('BM'), u32(14 + dib.length), u32(0), u32(54), dib]);
  const sized = Buffer.concat([u32(bmp.length), bmp]);
  it('gives a PNG from the bitmap, in a compound file, in the bare stream or as the bitmap itself', () => {
    const cf = makeCompound([{ name: '\u0001Ole10Native', data: sized }, { name: 'Other', data: Buffer.from('x') }]);
    for (const cls of ['PBrush', 'Paint.Picture']) {
      for (const native of [cf, sized, bmp]) {
        const f = oleFile(Buffer.concat([header(2), embedded(cls, native)]));
        expect(f.ext).toBe('png');
        expect(f.data.subarray(1, 4).toString()).toBe('PNG');
      }
    }
  });
  it('gives the .bmp when it cannot be turned into a PNG, and keeps the cell whole when it is not a bitmap', () => {
    const rle = Buffer.from(bmp); rle.writeUInt32LE(1, 14 + 16);
    const f = oleFile(Buffer.concat([header(2), embedded('PBrush', rle)]));
    expect(f.ext).toBe('bmp');
    expect(f.data).toEqual(rle);
    const junk = Buffer.concat([header(2), embedded('PBrush', Buffer.from('not a picture at all'))]);
    expect(oleFile(junk)).toEqual({ ext: 'ole', data: junk });
  });
});

describe('every branch ends as a file or whole', () => {
  const dib = (() => { const h = Buffer.alloc(40); h.writeUInt32LE(40, 0); h.writeInt32LE(1, 4); h.writeInt32LE(1, 8); h.writeUInt16LE(1, 12); h.writeUInt16LE(24, 14); return Buffer.concat([h, Buffer.from([0, 0, 255, 0])]); })();
  const stat = (cls: string, d: Buffer) => Buffer.concat([u32(0x501), u32(3), str(cls), u32(1), u32(1), u32(d.length), d]);
  const zip = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(50, 1)]);
  const cells: [string, Buffer][] = [
    ['static dib', Buffer.concat([header(3), stat('DIB', dib)])], ['static dib, empty data', Buffer.concat([header(3), stat('DIB', Buffer.alloc(0))])],
    ['static dib, bad data', Buffer.concat([header(3), stat('DIB', Buffer.alloc(60))])], ['metafile', Buffer.concat([header(3), stat('METAFILEPICT', Buffer.alloc(8))])],
    ['word.12 with a zip', Buffer.concat([header(2), embedded('Word.Document.12', zip)])], ['word.12 with an empty native', Buffer.concat([header(2), embedded('Word.Document.12', Buffer.alloc(0))])],
    ['word.12 compound without Package', Buffer.concat([header(2), embedded('Word.Document.12', makeCompound([{ name: 'X', data: Buffer.from('y') }]))])],
    ['word.8 compound', Buffer.concat([header(2), embedded('Word.Document.8', makeCompound([{ name: 'WordDocument', data: Buffer.from('y') }]))])],
    ['unknown class', Buffer.concat([header(2), embedded('Foo.Bar', zip)])], ['package, empty native', Buffer.concat([header(2), embedded('Package', Buffer.alloc(0))])],
    ['package, truncated', Buffer.concat([header(2), embedded('Package', Buffer.from([2, 0, 65, 0]))])], ['pbrush, empty native', Buffer.concat([header(2), embedded('PBrush', Buffer.alloc(0))])],
    ['linked', Buffer.concat([header(1), u32(0x501), u32(1), str('Word.Document.12'), str('C:\\a.docx')])], ['header only', header(2)], ['two bytes', Buffer.from([0x15, 0x1c])],
    ['one byte', Buffer.from([7])], ['jpeg', Buffer.from('ffd8ff00', 'hex')], ['pdf', Buffer.from('%PDF-1.4')], ['text', Buffer.from('plain text')],
    ['access header then a jpeg', Buffer.concat([header(3), Buffer.from('ffd8ff00', 'hex')])], ['bad header size', Buffer.concat([Buffer.from([0x15, 0x1c, 0xff, 0xff]), Buffer.alloc(40)])],
    ['huge lengths', Buffer.concat([header(2), u32(0x501), u32(2), u32(0x7fffffff), Buffer.alloc(30)])],
  ];
  it.each(cells)('%s', (_, cell) => {
    const f = oleFile(cell);
    if (f.ext === 'ole') expect(f.data).toEqual(cell);
    else expect(f.data.length > 0 || f.name !== undefined, 'a file of at least 1 byte').toBe(true);
  });
});
