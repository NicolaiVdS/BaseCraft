// Minimal .xlsx reader on jszip: the typed value of every cell of a sheet (no styles beyond « is it a date »).
// A shared string, an inline string, a number, a boolean, an error, a date (by number format) ; a formula gives its cached result.
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';

export type XValue = string | number | boolean | Date | { error: string };
/** A sheet's rows that have at least one cell with a value; `cells` is sparse (index = column - 1). */
export interface XRow { line: number; cells: XValue[] }
export interface XSheet { name: string; rows(): Promise<XRow[]> }

const attr = (s: string, name: string) => new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)')`).exec(s)?.slice(1).find((x) => x !== undefined);
const codePoint = (n: number) => (n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd');
const unesc = (s: string) => s
  .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => e[0] === '#'
    ? codePoint(e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]!)
  .replace(/_x([0-9a-f]{4})_/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
/** The elements `tag` of `xml` (attribute text and body) in one linear pass: a start tag with no closing tag is skipped, and the search for a closing tag
 *  is not repeated once it failed (a file of unclosed tags costs no more than a normal one). */
function* elements(xml: string, tag: string): Generator<{ a: string; body: string; empty?: true }> {
  const open = `<${tag}`, close = `</${tag}>`;
  let i = 0, closable = true;
  for (;;) {
    i = xml.indexOf(open, i);
    if (i < 0) return;
    const from = i + open.length;
    if (/\w/.test(xml[from] ?? '')) { i = from; continue; } // another element name that starts with this one
    const gt = xml.indexOf('>', from);
    if (gt < 0) return;
    if (xml.charCodeAt(gt - 1) === 47 && gt - 1 >= from) { yield { a: xml.slice(from, gt - 1), body: '', empty: true }; i = gt + 1; continue; }
    const end = closable ? xml.indexOf(close, gt + 1) : -1;
    if (end < 0) { closable = false; i = gt + 1; continue; }
    yield { a: xml.slice(from, gt), body: xml.slice(gt + 1, end) };
    i = end + close.length;
  }
}
const each = (xml: string, tag: string) => [...elements(xml, tag)];
/** `x` without its `<tag ...>...</tag>` parts. */
function strip(x: string, tag: string): string {
  let out = '', i = 0;
  for (;;) {
    const s = x.indexOf(`<${tag}`, i), e = s < 0 ? -1 : x.indexOf(`</${tag}>`, s);
    if (e < 0) return out + x.slice(i);
    out += x.slice(i, s);
    i = e + tag.length + 3;
  }
}
const texts = (x: string) => each(strip(x, 'rPh'), 't').map((m) => unesc(m.body)).join('');
const first = (xml: string, tag: string): string | undefined => { for (const e of elements(xml, tag)) return e.empty ? undefined : e.body; return undefined; }; // <v/> holds no value
const colIndex = (ref: string) => [...ref.replace(/\d+$/, '').toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

const BUILTIN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateFormat = (code: string) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''));

/** Excel serial -> UTC date (the clock as written, no time-zone shift), to the second. */
function serialDate(n: number, date1904: boolean): Date {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : n < 61 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30); // the 1900 leap-year bug
  return new Date(epoch + Math.round(n * 86400) * 1000);
}

/** What a workbook may inflate to. The file itself is limited to 100 MiB (MAX_EXCEL_BYTES) and the XML of a workbook is about ten times its zip
 *  (a sheet of 1,000,000 rows of 15 numbers is about 600 MB of XML, a 100 MiB file about 1 GB): 1 GiB in all, 400 MiB for one part (under the
 *  longest string the engine holds). The sizes a zip declares can lie: the bytes are counted as they inflate. */
export const LIMITS = { unzipped: 1024 * 1024 * 1024, part: 400 * 1024 * 1024, parts: 20_000 };
/** Excel's own limits: a cell beyond them is not in a workbook Excel wrote. */
const MAX_COL = 16_384, MAX_ROW = 1_048_576;
const tooLarge = () => new Error('bc:fileTooLarge');

export async function openXlsx(path: string, limits = LIMITS): Promise<XSheet[]> {
  const zip = await JSZip.loadAsync(readFileSync(path));
  if (Object.keys(zip.files).length > limits.parts) throw tooLarge();
  let total = 0;
  const read = (name: string) => new Promise<string>((resolve, reject) => {
    const f = zip.file(name);
    if (!f) return resolve('');
    const parts: Buffer[] = [];
    let size = 0;
    const st = f.nodeStream('nodebuffer');
    st.on('data', (d: Buffer) => { size += d.length; total += d.length; if (size > limits.part || total > limits.unzipped) { st.pause(); reject(tooLarge()); } else parts.push(d); })
      .on('error', reject).on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
  });
  const wb = await read('xl/workbook.xml');
  if (!wb) throw new Error('not a workbook');
  const date1904 = /<workbookPr\b[^>]*date1904=["'](1|true)["']/.test(wb);
  const rels = new Map(each(await read('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [attr(r.a, 'Id'), attr(r.a, 'Target') ?? ''] as const));
  const shared = each(await read('xl/sharedStrings.xml'), 'si').map((s) => texts(s.body));
  const styles = await read('xl/styles.xml');
  const codes = new Map(each(styles, 'numFmt').map((n) => [Number(attr(n.a, 'numFmtId')), unesc(attr(n.a, 'formatCode') ?? '')]));
  const cellXfs = each(each(styles, 'cellXfs')[0]?.body ?? '', 'xf').map((x) => Number(attr(x.a, 'numFmtId') ?? 0));
  const dateStyle = cellXfs.map((id) => BUILTIN_DATES.has(id) || (codes.has(id) && isDateFormat(codes.get(id)!)));

  return each(wb, 'sheet').map(({ a }) => {
    const target = rels.get(attr(a, 'r:id')) ?? '';
    const file = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    let memo: Promise<XRow[]> | undefined;
    return { name: unesc(attr(a, 'name') ?? ''), rows: () => (memo ??= parse(file)) };
  });

  async function parse(file: string): Promise<XRow[]> {
    const xml = await read(file);
    const ranges: Rect[] = []; // merged ranges (column 1, row 1, column 2, row 2): a cell inside one, other than its top-left, has no value
    for (const m of each(xml, 'mergeCell')) {
      const [from, to] = (attr(m.a, 'ref') ?? '').split(':');
      if (!to) continue;
      const r: Rect = [colIndex(from!), parseInt(from!.replace(/\D/g, '')), colIndex(to), parseInt(to.replace(/\D/g, ''))];
      if (r.every(Number.isFinite) && r[0] <= r[2] && r[1] <= r[3] && r[0] <= MAX_COL && r[1] <= MAX_ROW) ranges.push([r[0], r[1], Math.min(r[2], MAX_COL), Math.min(r[3], MAX_ROW)]);
    }
    const rows: XRow[] = [];
    const at: { cells: XValue[]; col: number; line: number }[] = []; // every cell with a value, to test against the ranges once
    let line = 0;
    for (const row of each(xml, 'row')) {
      line = Number(attr(row.a, 'r') ?? line + 1);
      if (!(Number.isInteger(line) && line >= 1 && line <= MAX_ROW)) continue; // row 0 or past Excel's last: its cells are skipped
      const cells: XValue[] = [];
      let col = 0, any = false;
      for (const c of each(row.body, 'c')) {
        const ref = attr(c.a, 'r');
        col = ref ? colIndex(ref) : col + 1;
        if (!(col >= 1 && col <= MAX_COL)) continue; // beyond column XFD: skipped
        const t = attr(c.a, 't') ?? 'n';
        const v = first(c.body, 'v');
        let value: XValue | undefined;
        if (t === 'inlineStr') value = texts(c.body);
        else if (v === undefined) continue; // a styled empty cell, a formula never calculated
        else if (t === 's') value = shared[Number(v)] ?? '';
        else if (t === 'str') value = unesc(v);
        else if (t === 'b') value = v.trim() === '1';
        else if (t === 'e') value = { error: unesc(v) };
        else if (t === 'd') value = new Date(unesc(v).replace(/(\d)$/, '$1Z'));
        else {
          const n = Number(v);
          value = dateStyle[Number(attr(c.a, 's') ?? 0)] && Number.isFinite(n) ? serialDate(n, date1904) : n;
        }
        cells[col - 1] = value;
        any = true;
        at.push({ cells, col, line });
      }
      if (any) rows.push({ line, cells });
    }
    if (ranges.length) inRanges(ranges, at).forEach((merged, i) => { if (merged) at[i]!.cells[at[i]!.col - 1] = ''; });
    return rows;
  }
}

type Rect = [number, number, number, number];
/** For each point: is it in one of `ranges` without being that range's top-left cell? One sweep over the rows, the columns of the ranges open at
 *  the current row counted in a Fenwick tree: (ranges + points) x log, whatever the size of the ranges. */
function inRanges(ranges: Rect[], points: { col: number; line: number }[]): boolean[] {
  const xs = [...new Set(ranges.flatMap((r) => [r[0], r[2] + 1]))].sort((a, b) => a - b);
  const upTo = (c: number) => { let lo = 0, hi = xs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m]! <= c) lo = m + 1; else hi = m; } return lo; }; // columns of xs <= c
  const tree = new Int32Array(xs.length + 1);
  const add = (c: number, d: number) => { for (let i = upTo(c); i <= xs.length; i += i & -i) tree[i]! += d; };
  const depth = (c: number) => { let n = 0; for (let i = upTo(c); i > 0; i -= i & -i) n += tree[i]!; return n; };
  const topLeft = new Map<number, number>();
  for (const r of ranges) topLeft.set(r[0] * 2_097_152 + r[1], (topLeft.get(r[0] * 2_097_152 + r[1]) ?? 0) + 1);
  const byStart = ranges.map((_, i) => i).sort((a, b) => ranges[a]![1] - ranges[b]![1]), byEnd = byStart.slice().sort((a, b) => ranges[a]![3] - ranges[b]![3]);
  let s = 0, e = 0;
  const out: boolean[] = new Array(points.length).fill(false);
  for (const i of points.map((_, k) => k).sort((a, b) => points[a]!.line - points[b]!.line)) {
    const { col, line } = points[i]!;
    for (; s < byStart.length && ranges[byStart[s]!]![1] <= line; s++) { const r = ranges[byStart[s]!]!; add(r[0], 1); add(r[2] + 1, -1); }
    for (; e < byEnd.length && ranges[byEnd[e]!]![3] < line; e++) { const r = ranges[byEnd[e]!]!; add(r[0], -1); add(r[2] + 1, 1); }
    out[i] = depth(col) - (topLeft.get(col * 2_097_152 + line) ?? 0) > 0;
  }
  return out;
}
