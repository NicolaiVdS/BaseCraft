// Lecture minimale d'un fichier TrueType / OpenType (head, hhea, hmtx, post, cmap, name, OS/2) : les avances et métriques verticales
// de font-metrics.json (le test, BC_WRITE_FONT_METRICS=1, le régénère) et celles d'une police installée (readInstalledFont, octets du disque : tout est borné).
import type { FontMetrics } from './font-metrics';

/** The embedded files (strict: any missing table is an error), with the version of the name table. */
export function readMetrics(buf: Uint8Array): FontMetrics & { version: string } {
  try {
    const dv = view(buf);
    return parse(dv, tables(dv, 0), false) as FontMetrics & { version: string };
  } catch {
    throw new Error('bad font');
  }
}

/** What an installed font file gives: the metrics Windows lays lines out with, and fsType (OS/2: embedding permissions). */
export type InstalledMetrics = FontMetrics & { fsType: number };

/**
 * A font file of this computer: a .ttf, an OpenType CFF (.otf), a variable font (its default instance), a symbol font (Wingdings:
 * U+F0xx also answers U+00xx), a .ttc collection (the face named `postscriptName`, else the first). Line metrics are the
 * ones GDI uses (OS/2 winAscent/winDescent, the line gap left over from hhea), the same ones Access lays a line out with.
 * Throws 'bad font' for anything unreadable; never reads outside the file.
 */
export function readInstalledFont(buf: Uint8Array, postscriptName?: string): InstalledMetrics {
  try {
    const dv = view(buf);
    let base = 0;
    if (tag(dv, 0) === 'ttcf') { // collection: the offsets of its fonts follow the header
      const n = Math.min(dv.getUint32(8), 256);
      const offs = Array.from({ length: n }, (_, i) => dv.getUint32(12 + 4 * i));
      base = offs.find((o) => postscriptName && postscriptOf(dv, tables(dv, o)) === postscriptName.toLowerCase()) ?? offs[0]!;
    }
    return parse(dv, tables(dv, base), true) as InstalledMetrics;
  } catch {
    throw new Error('bad font');
  }
}

const view = (buf: Uint8Array): DataView => new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
const tag = (dv: DataView, at: number): string => String.fromCharCode(dv.getUint8(at), dv.getUint8(at + 1), dv.getUint8(at + 2), dv.getUint8(at + 3));
interface Table { offset: number; length: number }

function tables(dv: DataView, base: number): Map<string, Table> {
  const out = new Map<string, Table>();
  for (let i = 0, n = dv.getUint16(base + 4); i < n; i++) {
    const at = base + 12 + 16 * i;
    const offset = dv.getUint32(at + 8), length = dv.getUint32(at + 12);
    if (offset + length > dv.byteLength) throw new Error('table out of file');
    out.set(tag(dv, at), { offset, length });
  }
  return out;
}

function parse(dv: DataView, tabs: Map<string, Table>, installed: boolean): FontMetrics & { version?: string; fsType?: number } {
  const table = (t: string): number => {
    const x = tabs.get(t);
    if (x === undefined) throw new Error(`missing ${t}`);
    return x.offset;
  };
  const head = table('head'), hhea = table('hhea'), hmtx = table('hmtx');
  const numberOfHMetrics = dv.getUint16(hhea + 34);
  if (numberOfHMetrics === 0) throw new Error('no hmtx');
  const advance = (glyph: number): number => dv.getUint16(hmtx + 4 * Math.min(glyph, numberOfHMetrics - 1));

  const runs: [number, number[]][] = [];
  for (const [cp, glyph] of readCmap(dv, table('cmap'), installed)) {
    const last = runs.at(-1);
    if (last && last[0] + last[1].length === cp) last[1].push(advance(glyph));
    else runs.push([cp, [advance(glyph)]]);
  }
  const upm = dv.getUint16(head + 18);
  if (upm === 0) throw new Error('no upm');
  const hAsc = dv.getInt16(hhea + 4), hDesc = dv.getInt16(hhea + 6), hGap = dv.getInt16(hhea + 8);
  const post = tabs.get('post')?.offset;
  const underlinePos = post === undefined ? 0 : dv.getInt16(post + 8), underlineThickness = post === undefined ? 0 : dv.getInt16(post + 10);
  if (!installed) {
    return { upm, ascender: hAsc, descender: hDesc, lineGap: hGap, underlinePos, underlineThickness, runs, version: readVersion(dv, table('name')) };
  }
  const os2 = tabs.get('OS/2');
  const fsType = os2 && os2.length >= 10 ? dv.getUint16(os2.offset + 8) : 0;
  let [ascender, descender, lineGap] = [hAsc, hDesc, hGap];
  if (os2 && os2.length >= 78) { // GDI: the cell is winAscent + winDescent, the leading what hhea adds to it
    const winA = dv.getUint16(os2.offset + 74), winD = dv.getUint16(os2.offset + 76);
    if (winA + winD > 0) { ascender = winA; descender = -winD; lineGap = Math.max(0, hGap - (winA + winD - (hAsc - hDesc))); }
  }
  if (ascender - descender + lineGap <= 0) throw new Error('no line height');
  return { upm, ascender, descender, lineGap, underlinePos, underlineThickness, runs, fsType };
}

/** The most code points a cmap is worth reading: more is a hostile or broken file. */
const MAX_WORK = 400_000;

/** Mapped BMP code points in increasing order, with their glyph. Strict (the embedded files): (3,10) format 12, otherwise (3,1) format 4.
 *  Installed: also Unicode platform 0, and the symbol subtable (3,0) whose U+F0xx answer U+00xx. */
function readCmap(dv: DataView, cmap: number, installed: boolean): Map<number, number> {
  const subs: { platform: number; encoding: number; offset: number; format: number }[] = [];
  for (let i = 0, n = dv.getUint16(cmap + 2); i < n; i++) {
    const at = cmap + 4 + 8 * i;
    const offset = cmap + dv.getUint32(at + 4);
    subs.push({ platform: dv.getUint16(at), encoding: dv.getUint16(at + 2), offset, format: dv.getUint16(offset) });
  }
  const find = (platform: number, encoding: number, format: number) => subs.find((s) => s.platform === platform && s.encoding === encoding && s.format === format);
  const sub = find(3, 10, 12) ?? find(3, 1, 4)
    ?? (installed ? find(0, 4, 12) ?? find(0, 3, 4) ?? subs.find((s) => s.platform === 0 && (s.format === 4 || s.format === 12)) ?? find(3, 0, 4) : undefined);
  if (!sub) throw new Error('no unicode cmap');
  const out = new Map<number, number>();
  let work = 0;
  const put = (c: number, g: number): void => {
    if (++work > MAX_WORK) throw new Error('cmap too large');
    out.set(c, g);
  };
  if (sub.format === 12) {
    for (let i = 0, n = dv.getUint32(sub.offset + 12); i < n; i++) {
      const at = sub.offset + 16 + 12 * i;
      const start = dv.getUint32(at), end = Math.min(dv.getUint32(at + 4), 0xffff), glyph = dv.getUint32(at + 8);
      for (let c = start; c <= end; c++) if (glyph + c - start !== 0) put(c, glyph + c - start);
    }
  } else {
    const segX2 = dv.getUint16(sub.offset + 6);
    const ends = sub.offset + 14, starts = ends + segX2 + 2, deltas = starts + segX2, rangeOffsets = deltas + segX2;
    for (let s = 0; s < segX2; s += 2) {
      const start = dv.getUint16(starts + s), end = dv.getUint16(ends + s);
      const delta = dv.getUint16(deltas + s), ro = dv.getUint16(rangeOffsets + s);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        let g = ro === 0 ? c : dv.getUint16(rangeOffsets + s + ro + 2 * (c - start));
        if (ro !== 0 && g === 0) continue;
        g = (g + delta) & 0xffff;
        if (g !== 0) put(c, g);
      }
    }
  }
  if (installed && sub.platform === 3 && sub.encoding === 0) { // symbol: U+F020..U+F0FF are the characters 0x20..0xFF
    for (const [c, g] of [...out]) if (c >= 0xf000 && c <= 0xf0ff && !out.has(c - 0xf000)) out.set(c - 0xf000, g);
  }
  return new Map([...out].sort((a, b) => a[0] - b[0]));
}

/** A string of the name table: Windows or Unicode UTF-16BE, otherwise Macintosh Roman read as ASCII. */
function readName(dv: DataView, name: number, id: number): string | undefined {
  const strings = name + dv.getUint16(name + 4);
  let mac: string | undefined;
  for (let i = 0, n = dv.getUint16(name + 2); i < n; i++) {
    const at = name + 6 + 12 * i;
    if (dv.getUint16(at + 6) !== id) continue;
    const platform = dv.getUint16(at), len = dv.getUint16(at + 8), off = strings + dv.getUint16(at + 10);
    if (platform === 3 || platform === 0) {
      let s = '';
      for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(dv.getUint16(off + k));
      return s;
    }
    if (platform === 1) mac ??= String.fromCharCode(...Array.from({ length: len }, (_, k) => dv.getUint8(off + k)));
  }
  return mac;
}

/** name ID 5 (version). */
function readVersion(dv: DataView, name: number): string {
  const v = readName(dv, name, 5);
  if (v === undefined) throw new Error('no version');
  return v;
}

/** name ID 6 (PostScript name) of one font of a collection, lower-cased; '' when it has no readable name table. */
function postscriptOf(dv: DataView, tabs: Map<string, Table>): string {
  try { const n = tabs.get('name'); return (n && readName(dv, n.offset, 6))?.toLowerCase() ?? ''; } catch { return ''; }
}
