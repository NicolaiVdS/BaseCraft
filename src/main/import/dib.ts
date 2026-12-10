// A Device Independent Bitmap (what an OLE static picture of Access holds) as a PNG, which every system shows. Opaque pixels: the alpha of a
// DIB is not reliable. Not read: RLE, JPEG or PNG compression, or an image beyond MAX_PIXELS: undefined, the caller keeps the cell as it is.
import { crc32, deflateSync } from 'node:zlib';

const MAX_PIXELS = 64_000_000;

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A mask as the shift and the maximum of its run of bits; null: no bits. */
function maskOf(m: number): { shift: number; max: number } | null {
  if (!m) return null;
  let shift = 0;
  while (!((m >>> shift) & 1)) shift++;
  let bits = 0;
  while (((m >>> (shift + bits)) & 1) && shift + bits < 32) bits++;
  return { shift, max: 2 ** bits - 1 };
}

export function dibToPng(dib: Buffer): Buffer | undefined {
  try { return convert(dib); } catch { return undefined; }
}

function convert(dib: Buffer): Buffer | undefined {
  if (dib.length < 40) return undefined;
  const head = dib.readUInt32LE(0);
  if (head < 40 || head > dib.length) return undefined;
  const width = dib.readInt32LE(4), rawHeight = dib.readInt32LE(8), bits = dib.readUInt16LE(14), compression = dib.readUInt32LE(16);
  const height = Math.abs(rawHeight);
  if (width <= 0 || height === 0 || width * height > MAX_PIXELS || ![1, 4, 8, 16, 24, 32].includes(bits)) return undefined;
  if (compression !== 0 && compression !== 3) return undefined;
  if (compression === 3 && bits !== 16 && bits !== 32) return undefined;
  let at = head;
  let masks = bits === 16 ? [0x7c00, 0x03e0, 0x001f] : [0x00ff0000, 0x0000ff00, 0x000000ff];
  if (compression === 3) {
    if (head >= 52) masks = [dib.readUInt32LE(40), dib.readUInt32LE(44), dib.readUInt32LE(48)]; // inside a V4 or V5 header
    else { if (at + 12 > dib.length) return undefined; masks = [dib.readUInt32LE(at), dib.readUInt32LE(at + 4), dib.readUInt32LE(at + 8)]; at += 12; }
  }
  let palette: number[][] = [];
  if (bits <= 8) {
    const used = dib.readUInt32LE(32) || 1 << bits;
    if (used > 1 << bits) return undefined;
    if (at + used * 4 > dib.length) return undefined;
    palette = Array.from({ length: used }, (_, i) => [dib[at + i * 4 + 2]!, dib[at + i * 4 + 1]!, dib[at + i * 4]!]);
    at += used * 4;
  }
  const stride = (((width * bits + 31) >> 5) << 2);
  if (at + stride * height > dib.length) return undefined;
  const channels = masks.map(maskOf);
  if (bits <= 8) { // an indexed PNG: the rows stay packed as they are, so a large 1-bit scan costs what it weighs (RGB would be 24 times more)
    const rowBytes = (width * bits + 7) >> 3;
    const rows = Buffer.alloc(height * (1 + rowBytes));
    for (let y = 0; y < height; y++) {
      const from = at + stride * (rawHeight > 0 ? height - 1 - y : y);
      dib.copy(rows, y * (1 + rowBytes) + 1, from, from + rowBytes);
    }
    const plte = Buffer.alloc(3 << bits); // an index beyond the palette is black
    palette.forEach((c, i) => { plte[i * 3] = c[0]!; plte[i * 3 + 1] = c[1]!; plte[i * 3 + 2] = c[2]!; });
    const head8 = Buffer.alloc(13);
    head8.writeUInt32BE(width, 0); head8.writeUInt32BE(height, 4);
    head8[8] = bits; head8[9] = 3;
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head8), chunk('PLTE', plte), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  }
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const src = at + stride * (rawHeight > 0 ? height - 1 - y : y); // bottom-up unless the height is negative
    const dst = y * (1 + width * 3) + 1; // the filter byte before it is 0
    for (let x = 0; x < width; x++) {
      let rgb: number[];
      if (bits === 24) rgb = [dib[src + x * 3 + 2]!, dib[src + x * 3 + 1]!, dib[src + x * 3]!];
      else if (bits <= 8) {
        const per = 8 / bits, byte = dib[src + Math.floor(x / per)]!;
        rgb = palette[(byte >> (8 - bits * ((x % per) + 1))) & ((1 << bits) - 1)] ?? [0, 0, 0];
      } else {
        const v = bits === 16 ? dib.readUInt16LE(src + x * 2) : dib.readUInt32LE(src + x * 4);
        rgb = channels.map((c) => (c ? Math.round((((v >>> c.shift) & c.max) * 255) / c.max) : 0));
      }
      raw[dst + x * 3] = rgb[0]!; raw[dst + x * 3 + 1] = rgb[1]!; raw[dst + x * 3 + 2] = rgb[2]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 bits, RGB
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
