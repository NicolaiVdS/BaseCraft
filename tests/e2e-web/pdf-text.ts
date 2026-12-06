// The text of a PDF made by Chromium (Skia): streams inflated, every font's ToUnicode map applied to the hex strings of the content streams. Enough to check what a report says; not a PDF reader.
import { inflateSync } from 'node:zlib';

export const has = (pdf: { text: string }, s: string): boolean => pdf.text.includes(s.replace(/\s+/g, ''));
export interface PdfInfo { text: string; pages: number; mediaBox: [number, number] | null; fontsEmbedded: boolean }

export function readPdf(buf: Buffer): PdfInfo {
  const raw = buf.toString('latin1');
  const objs = new Map<number, { dict: string; stream?: string }>();
  for (const m of raw.matchAll(/(\d+) 0 obj\s*([\s\S]*?)endobj/g)) {
    const body = m[2]!;
    const s = body.search(/stream\r?\n/);
    if (s < 0) { objs.set(Number(m[1]), { dict: body }); continue; }
    const dict = body.slice(0, s);
    let data = Buffer.from(body.slice(body.indexOf('\n', s) + 1, body.lastIndexOf('endstream')), 'latin1');
    if (/FlateDecode/.test(dict)) { try { data = inflateSync(data); } catch { /* truncated: left as is */ } }
    objs.set(Number(m[1]), { dict, stream: data.toString('latin1') });
  }
  const cmaps = new Map<number, Map<number, string>>(); // font object -> glyph code -> text
  const fontOf = new Map<string, number>(); // resource name -> font object
  for (const [id, o] of objs) {
    const tu = /\/ToUnicode\s+(\d+) 0 R/.exec(o.dict);
    if (tu && objs.get(Number(tu[1]))?.stream) {
      const map = new Map<number, string>();
      const cm = objs.get(Number(tu[1]))!.stream!;
      const uni = (h: string) => String.fromCharCode(...(h.match(/.{4}/g) ?? []).map((x) => parseInt(x, 16)));
      for (const b of cm.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const p of b[1]!.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) map.set(parseInt(p[1]!, 16), uni(p[2]!));
      for (const b of cm.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const p of b[1]!.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) {
        const lo = parseInt(p[1]!, 16), hi = parseInt(p[2]!, 16), base = parseInt(p[3]!, 16);
        for (let c = lo; c <= hi; c++) map.set(c, String.fromCharCode(base + c - lo));
      }
      cmaps.set(id, map);
    }
    for (const f of o.dict.matchAll(/\/(F\d+)\s+(\d+) 0 R/g)) fontOf.set(f[1]!, Number(f[2]));
  }
  let text = '';
  for (const o of objs.values()) {
    if (!o.stream || !/ Tf|\nTf/.test(o.stream) || !/T[jJ]/.test(o.stream)) continue;
    let cur: Map<number, string> | undefined;
    for (const t of o.stream.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf|<([0-9a-f]+)>|(T\*|Td|TD|Tm|ET)/gi)) {
      if (t[1]) cur = cmaps.get(fontOf.get(t[1])!);
      else if (t[2] && cur) for (const c of t[2].match(/.{4}/g) ?? []) text += cur.get(parseInt(c, 16)) ?? '';
      else if (t[3]) text += ' ';
    }
  }
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(raw);
  // glyphs are positioned one by one: no space survives, so a text is compared without its spaces (`has`)
  return { text: text.replace(/\s+/g, ''), pages: (raw.match(/\/Type\s*\/Page[^s]/g) ?? []).length, mediaBox: box ? [Number(box[1]), Number(box[2])] : null, fontsEmbedded: /\/FontFile2/.test(raw) };
}
