// A Windows device-independent bitmap (what Access keeps in `PictureData`) as a PNG. Pure module: no zlib, the PNG is not compressed.
// ponytail: stored deflate blocks, so the PNG is as big as its pixels; compress (node:zlib in the main process) if imported bases grow too much.

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b: Uint8Array): number { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function adler32(b: Uint8Array): number { let a = 1, s = 0; for (const x of b) { a = (a + x) % 65521; s = (s + a) % 65521; } return ((s << 16) | a) >>> 0; }
const be32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: number[] | Uint8Array): number[] {
  const body = Uint8Array.from([...[...type].map((c) => c.charCodeAt(0)), ...data]);
  return [...be32(data.length), ...body, ...be32(crc32(body))];
}

/** PNG of `rows` (each row: a filter byte 0, then the pixels), 8 bits per channel, RGB or RGBA. */
function png(width: number, height: number, alpha: boolean, rows: Uint8Array): Uint8Array {
  const z: number[] = [0x78, 0x01];
  for (let at = 0; at < rows.length || at === 0; at += 65535) {   // stored blocks
    const n = Math.min(65535, rows.length - at);
    z.push(at + n >= rows.length ? 1 : 0, n & 255, n >>> 8, ~n & 255, (~n >>> 8) & 255);
    for (let i = 0; i < n; i++) z.push(rows[at + i]!);
  }
  z.push(...be32(adler32(rows)));
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...be32(width), ...be32(height), 8, alpha ? 6 : 2, 0, 0, 0]), ...chunk('IDAT', z), ...chunk('IEND', [])]);
}

/** The PNG of a DIB (BITMAPINFOHEADER or later, uncompressed, 1, 4, 8, 24 or 32 bits per pixel); null for anything else or when the PNG
 *  would be over `maxBytes`. A 32-bit bitmap whose alpha is 0 everywhere is opaque (Windows leaves that byte unused). */
export function dibToPng(dib: Uint8Array, maxBytes: number): Uint8Array | null {
  if (dib.length < 40) return null;
  const v = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const head = v.getUint32(0, true), width = v.getInt32(4, true), h = v.getInt32(8, true), bits = v.getUint16(14, true);
  const height = Math.abs(h);
  if (head < 40 || head > dib.length || width <= 0 || height === 0 || v.getUint32(16, true) !== 0 || ![1, 4, 8, 24, 32].includes(bits)) return null;
  const colours = bits <= 8 ? v.getUint32(32, true) || 1 << bits : 0;
  const stride = (((width * bits + 31) >>> 5) << 2), start = head + colours * 4;
  if (colours > 256 || (width * 4 + 1) * height > maxBytes || start + stride * height > dib.length) return null;
  let alpha = false;
  if (bits === 32) for (let i = start + 3; i < start + stride * height && !alpha; i += 4) alpha = dib[i] !== 0;
  const n = alpha ? 4 : 3, rows = new Uint8Array((width * n + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = start + stride * (h > 0 ? height - 1 - y : y);   // a positive height: the last row first
    let o = (width * n + 1) * y + 1;
    for (let x = 0; x < width; x++) {
      let p: number;   // offset of the pixel's blue byte
      if (bits >= 24) p = row + x * (bits >> 3);
      else {
        const byte = dib[row + ((x * bits) >> 3)]!;
        p = head + 4 * ((byte >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1));
        if (p >= start) p = head;   // an index past the palette: its first colour
      }
      rows[o++] = dib[p + 2]!; rows[o++] = dib[p + 1]!; rows[o++] = dib[p]!;
      if (alpha) rows[o++] = dib[p + 3]!;
    }
  }
  const out = png(width, height, alpha, rows);
  return out.length > maxBytes ? null : out;
}
