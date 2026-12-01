import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { dibToPng } from './dib-png';
import { sniffPicture } from './pictures';

/** A DIB: header, palette (BGR0 quads), rows as given (already padded). */
function dib(width: number, height: number, bits: number, palette: number[][], rows: number[][]): Uint8Array {
  const b = new Uint8Array(40 + palette.length * 4 + rows.flat().length), v = new DataView(b.buffer);
  v.setUint32(0, 40, true); v.setInt32(4, width, true); v.setInt32(8, height, true); v.setUint16(12, 1, true); v.setUint16(14, bits, true);
  b.set(palette.flatMap((c) => [...c, 0]), 40);
  b.set(rows.flat(), 40 + palette.length * 4);
  return b;
}
/** The pixels of a PNG made by dibToPng: one array of channel values per row (filter byte removed). */
function pixels(png: Uint8Array): { width: number; height: number; type: number; rows: number[][] } {
  const v = new DataView(png.buffer, png.byteOffset), width = v.getUint32(16), height = v.getUint32(20), type = png[25]!;
  const len = v.getUint32(33), raw = inflateSync(png.subarray(41, 41 + len)), n = width * (type === 6 ? 4 : 3) + 1;   // IHDR is 25 bytes at 8, IDAT follows
  return { width, height, type, rows: Array.from({ length: height }, (_, y) => [...raw.subarray(y * n + 1, (y + 1) * n)]) };
}

describe('dibToPng', () => {
  it('24 bits: rows bottom-up, blue first, padded to four bytes', () => {
    const out = dibToPng(dib(2, 2, 24, [], [[1, 2, 3, 4, 5, 6, 0, 0], [7, 8, 9, 10, 11, 12, 0, 0]]), 1e6)!;
    expect(sniffPicture(out)).toBe('png');
    expect(pixels(out)).toEqual({ width: 2, height: 2, type: 2, rows: [[9, 8, 7, 12, 11, 10], [3, 2, 1, 6, 5, 4]] });
  });
  it('8, 4 and 1 bits read the palette; a negative height is top-down', () => {
    const pal = [[0, 0, 255], [0, 255, 0]];   // red, green
    expect(pixels(dibToPng(dib(2, -1, 8, pal.concat(Array(254).fill([0, 0, 0])), [[1, 0, 0, 0]]), 1e6)!).rows).toEqual([[0, 255, 0, 255, 0, 0]]);
    expect(pixels(dibToPng(dib(3, 1, 4, pal.concat(Array(14).fill([0, 0, 0])), [[0x10, 0x10, 0, 0]]), 1e6)!).rows).toEqual([[0, 255, 0, 255, 0, 0, 0, 255, 0]]);
    expect(pixels(dibToPng(dib(3, 1, 1, pal, [[0b01000000, 0, 0, 0]]), 1e6)!).rows).toEqual([[255, 0, 0, 0, 255, 0, 255, 0, 0]]);
  });
  it('32 bits: alpha kept when one pixel has some, opaque otherwise', () => {
    expect(pixels(dibToPng(dib(1, 1, 32, [], [[1, 2, 3, 0]]), 1e6)!)).toMatchObject({ type: 2, rows: [[3, 2, 1]] });
    expect(pixels(dibToPng(dib(1, 1, 32, [], [[1, 2, 3, 128]]), 1e6)!)).toMatchObject({ type: 6, rows: [[3, 2, 1, 128]] });
  });
  it('null for what it does not read: short, compressed, truncated, too big', () => {
    const ok = dib(2, 2, 24, [], [[1, 2, 3, 4, 5, 6, 0, 0], [7, 8, 9, 10, 11, 12, 0, 0]]);
    expect(dibToPng(ok.subarray(0, 39), 1e6)).toBeNull();
    expect(dibToPng(ok.subarray(0, ok.length - 1), 1e6)).toBeNull();
    const rle = ok.slice(); rle[16] = 1;
    expect(dibToPng(rle, 1e6)).toBeNull();
    expect(dibToPng(ok, 10)).toBeNull();
    expect(dibToPng(dib(0x7fffffff, 0x7fffffff, 24, [], []), 1e6)).toBeNull();
  });
});
