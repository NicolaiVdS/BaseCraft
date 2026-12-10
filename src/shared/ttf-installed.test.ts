import { describe, expect, it } from 'vitest';
import { readInstalledFont } from './ttf';

// A font made by hand, a few glyphs: .notdef, then one glyph per code point of `chars` with the advance 500 + 100 × its index.
interface Opts { chars: number[]; symbol?: boolean; otto?: boolean; win?: [number, number] | null; fsType?: number; ps?: string; hheaGap?: number }
const u16 = (v: number) => [(v >> 8) & 255, v & 255];
const u32 = (v: number) => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function tablesOf(o: Opts): Record<string, number[]> {
  const n = o.chars.length + 1;
  const head = new Array(54).fill(0); head.splice(18, 2, ...u16(1000));
  const hhea = new Array(36).fill(0); hhea.splice(4, 6, ...u16(800), ...u16(65536 - 200), ...u16(o.hheaGap ?? 90)); hhea.splice(34, 2, ...u16(n));
  const hmtx = Array.from({ length: n }, (_, g) => [...u16(g === 0 ? 400 : 500 + 100 * (g - 1)), 0, 0]).flat();
  const sorted = o.chars.map((c, i) => [o.symbol ? 0xf000 + c : c, i + 1] as const).sort((a, b) => a[0] - b[0]);
  const seg = [...sorted.map(([c, g]) => ({ s: c, e: c, d: (g - c) & 0xffff })), { s: 0xffff, e: 0xffff, d: 1 }];
  const sx2 = seg.length * 2;
  const f4 = [...u16(4), ...u16(16 + 4 * sx2), ...u16(0), ...u16(sx2), 0, 0, 0, 0, 0, 0, ...seg.flatMap((x) => u16(x.e)), 0, 0,
    ...seg.flatMap((x) => u16(x.s)), ...seg.flatMap((x) => u16(x.d)), ...seg.flatMap(() => u16(0))];
  const cmap = [...u16(0), ...u16(1), ...u16(3), ...u16(o.symbol ? 0 : 1), ...u32(12), ...f4];
  const nameStr = (id: number, s: string) => ({ id, bytes: s.split('').flatMap((c) => u16(c.charCodeAt(0))) });
  const names = [nameStr(5, 'Version 1.0'), nameStr(6, o.ps ?? 'Test-Regular')];
  let off = 0;
  const recs = names.flatMap((x) => { const r = [...u16(3), ...u16(1), ...u16(0x409), ...u16(x.id), ...u16(x.bytes.length), ...u16(off)]; off += x.bytes.length; return r; });
  const name = [...u16(0), ...u16(names.length), ...u16(6 + 12 * names.length), ...recs, ...names.flatMap((x) => x.bytes)];
  const post = new Array(32).fill(0); post.splice(8, 4, ...u16(65536 - 100), ...u16(50));
  const out: Record<string, number[]> = { head, hhea, hmtx, cmap, name, post };
  if (o.win !== null) {
    const os2 = new Array(78).fill(0); os2.splice(8, 2, ...u16(o.fsType ?? 0)); os2.splice(74, 4, ...u16((o.win ?? [900, 250])[0]), ...u16((o.win ?? [900, 250])[1]));
    out['OS/2'] = os2;
  }
  return out;
}

/** An sfnt (TrueType, or `otto`: the CFF tag) starting at `base` in a file whose first `base` bytes are for the caller. */
function sfnt(o: Opts, base = 0): number[] {
  const t = tablesOf(o);
  const tags = Object.keys(t).sort();
  const dir = 12 + 16 * tags.length;
  let at = base + dir;
  const recs: number[] = [], body: number[] = [];
  for (const k of tags) {
    const b = t[k]!;
    recs.push(...ascii(k.padEnd(4)), ...u32(0), ...u32(at), ...u32(b.length));
    body.push(...b, ...new Array((4 - (b.length % 4)) % 4).fill(0));
    at += b.length + ((4 - (b.length % 4)) % 4);
  }
  return [...(o.otto ? ascii('OTTO') : [0, 1, 0, 0]), ...u16(tags.length), 0, 0, 0, 0, 0, 0, ...recs, ...body];
}

const bytes = (a: number[]) => new Uint8Array(a);
const adv = (m: ReturnType<typeof readInstalledFont>, ch: string) => {
  const cp = ch.codePointAt(0)!;
  const r = m.runs.find(([f, a]) => cp >= f && cp < f + a.length);
  return r ? r[1][cp - r[0]] : undefined;
};

describe('readInstalledFont', () => {
  const chars = [...'A BÉ€'].map((c) => c.codePointAt(0)!);
  it('reads advances and the GDI line metrics (winAscent/winDescent, the rest of hhea as the gap)', () => {
    const m = readInstalledFont(bytes(sfnt({ chars })));
    expect(m.upm).toBe(1000);
    expect(adv(m, 'A')).toBe(500); expect(adv(m, ' ')).toBe(600); expect(adv(m, 'é')).toBeUndefined(); expect(adv(m, 'É')).toBe(800);
    expect([m.ascender, m.descender]).toEqual([900, -250]);
    expect(m.lineGap).toBe(0); // hhea cell 1000 + gap 90 < win cell 1150: nothing left
    expect(m.fsType).toBe(0);
  });
  it('without OS/2 the hhea metrics are used; fsType is reported', () => {
    const m = readInstalledFont(bytes(sfnt({ chars, win: null })));
    expect([m.ascender, m.descender, m.lineGap]).toEqual([800, -200, 90]);
    expect(readInstalledFont(bytes(sfnt({ chars, fsType: 2 }))).fsType).toBe(2);
  });
  it('an OpenType CFF file (OTTO) reads like a TrueType one', () => {
    expect(adv(readInstalledFont(bytes(sfnt({ chars, otto: true }))), 'B')).toBe(700);
  });
  it('a symbol font answers U+00xx for U+F0xx', () => {
    const m = readInstalledFont(bytes(sfnt({ chars: [0x41, 0x42], symbol: true })));
    expect(adv(m, 'A')).toBe(500); expect(adv(m, '')).toBe(600);
  });
  it('a collection: the face named by its PostScript name, else the first', () => {
    const a = sfnt({ chars: [0x41], ps: 'One' }, 20), bBase = 20 + a.length;
    const b = sfnt({ chars: [0x41, 0x42], ps: 'Two' }, bBase);
    // table offsets are absolute in the file: the second font's were made for `bBase`
    const file = bytes([...ascii('ttcf'), ...u32(0x10000), ...u32(2), ...u32(20), ...u32(bBase), ...a, ...b]);
    expect(adv(readInstalledFont(file), 'B')).toBeUndefined();
    expect(adv(readInstalledFont(file, 'TWO'), 'B')).toBe(600);
  });
  it('a damaged, truncated or hostile file is an error, never a crash or a loop', () => {
    const good = sfnt({ chars });
    expect(() => readInstalledFont(bytes([]))).toThrow('bad font');
    expect(() => readInstalledFont(bytes(good.slice(0, 40)))).toThrow('bad font');
    expect(() => readInstalledFont(bytes(good.slice(0, good.length - 30)))).toThrow('bad font');
    for (let i = 0; i < 200; i++) { // random flips: only "bad font" or a result
      const b = good.slice();
      b[(i * 7919) % b.length] = (i * 31) & 255;
      try { readInstalledFont(bytes(b)); } catch (e) { expect((e as Error).message).toBe('bad font'); }
    }
  });
});
