import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { dibToPng } from './dib';

/** The pixels of a PNG made by dibToPng: [r, g, b] by row, top first. */
function decode(png: Buffer): { width: number; height: number; pixels: number[][][] } {
  expect(png.subarray(0, 8)).toEqual(Buffer.from('89504e470d0a1a0a', 'hex'));
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const depth = png[24]!, colorType = png[25]!;
  let idat: Buffer = Buffer.alloc(0), plte: Buffer = Buffer.alloc(0);
  for (let o = 8; o < png.length;) { const n = png.readUInt32BE(o), type = png.toString('latin1', o + 4, o + 8); if (type === 'IDAT') idat = Buffer.concat([idat, png.subarray(o + 8, o + 8 + n)]); if (type === 'PLTE') plte = png.subarray(o + 8, o + 8 + n); o += 12 + n; }
  let raw = inflateSync(idat);
  if (colorType === 3) { // indexed: unpacked to RGB rows
    const rowBytes = (width * depth + 7) >> 3, rgb = Buffer.alloc(height * (1 + width * 3));
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const byte = raw[y * (1 + rowBytes) + 1 + ((x * depth) >> 3)]!, idx = (byte >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
      plte.copy(rgb, y * (1 + width * 3) + 1 + x * 3, idx * 3, idx * 3 + 3);
    }
    raw = rgb;
  } else expect([depth, colorType]).toEqual([8, 2]);
  const pixels = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => [...raw.subarray(y * (1 + width * 3) + 1 + x * 3, y * (1 + width * 3) + 4 + x * 3)]));
  return { width, height, pixels };
}

const header = (w: number, h: number, bits: number, compression = 0, used = 0, size = 40) => {
  const b = Buffer.alloc(size);
  b.writeUInt32LE(size, 0); b.writeInt32LE(w, 4); b.writeInt32LE(h, 8); b.writeUInt16LE(1, 12); b.writeUInt16LE(bits, 14); b.writeUInt32LE(compression, 16); b.writeUInt32LE(used, 32);
  return b;
};
const RED = [255, 0, 0], GREEN = [0, 255, 0], BLUE = [0, 0, 255], WHITE = [255, 255, 255];

describe('dibToPng', () => {
  it('32 bits with BI_BITFIELDS (what Access stores), bottom-up', () => {
    const masks = Buffer.alloc(12); masks.writeUInt32LE(0xff0000, 0); masks.writeUInt32LE(0xff00, 4); masks.writeUInt32LE(0xff, 8);
    const px = (c: number[]) => Buffer.from([c[2]!, c[1]!, c[0]!, 0]); // B G R unused
    const dib = Buffer.concat([header(2, 2, 32, 3), masks, px(BLUE), px(WHITE), px(RED), px(GREEN)]); // the bottom row first
    expect(decode(dibToPng(dib)!)).toEqual({ width: 2, height: 2, pixels: [[RED, GREEN], [BLUE, WHITE]] });
  });
  it('24 bits (rows padded to 4 bytes), top-down when the height is negative', () => {
    const row = (...c: number[][]) => Buffer.concat([...c.map((p) => Buffer.from([p[2]!, p[1]!, p[0]!])), Buffer.alloc(3)]);
    const dib = Buffer.concat([header(3, -1, 24), row(RED, GREEN, BLUE)]);
    expect(decode(dibToPng(dib)!).pixels).toEqual([[RED, GREEN, BLUE]]);
  });
  it('1, 4 and 8 bits through the palette', () => {
    const pal = (...c: number[][]) => Buffer.concat(c.map((p) => Buffer.from([p[2]!, p[1]!, p[0]!, 0])));
    expect(decode(dibToPng(Buffer.concat([header(3, 1, 1, 0, 2), pal(RED, BLUE), Buffer.from([0b01000000, 0, 0, 0])]))!).pixels).toEqual([[RED, BLUE, RED]]);
    expect(decode(dibToPng(Buffer.concat([header(3, 1, 4, 0, 3), pal(RED, GREEN, BLUE), Buffer.from([0x01, 0x20, 0, 0])]))!).pixels).toEqual([[RED, GREEN, BLUE]]);
    expect(decode(dibToPng(Buffer.concat([header(2, 1, 8), pal(...Array.from({ length: 256 }, (_, i) => i === 7 ? GREEN : RED)), Buffer.from([7, 0, 0, 0])]))!).pixels).toEqual([[GREEN, RED]]);
  });
  it('a 1-bit picture of 8,000 x 8,000 costs about what it weighs, not 190 MB', () => {
    const w = 8000, rowBytes = w / 8, dib = Buffer.concat([header(w, 8000, 1, 0, 2), Buffer.from([0, 0, 0, 0, 255, 255, 255, 0]), Buffer.alloc(rowBytes * 8000)]);
    const before = process.memoryUsage().arrayBuffers, t = Date.now();
    const png = dibToPng(dib)!;
    expect(png.subarray(0, 4)).toEqual(Buffer.from('89504e47', 'hex'));
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(40 * 1024 * 1024);
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it('16 bits, 5-5-5 by default', () => {
    const dib = Buffer.concat([header(2, 1, 16), Buffer.from([0x00, 0x7c, 0xe0, 0x03])]);
    expect(decode(dibToPng(dib)!).pixels).toEqual([[RED, GREEN]]);
  });
  it('gives undefined for what it does not read, or for a truncated or huge picture', () => {
    expect(dibToPng(Buffer.alloc(10))).toBeUndefined();
    expect(dibToPng(Buffer.concat([header(2, 2, 24, 1), Buffer.alloc(16)]))).toBeUndefined(); // RLE
    expect(dibToPng(Buffer.concat([header(2, 2, 24), Buffer.alloc(8)]))).toBeUndefined(); // pixels missing
    expect(dibToPng(Buffer.concat([header(100000, 100000, 1), Buffer.alloc(100)]))).toBeUndefined();
    expect(dibToPng(Buffer.concat([header(2, 2, 7), Buffer.alloc(16)]))).toBeUndefined();
  });
});
