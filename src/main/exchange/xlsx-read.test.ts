import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIMITS, openXlsx } from './xlsx-read';
import { readSheet } from './excel-read';

const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcxr-')); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A one-sheet workbook with the given sheet XML (inside <worksheet>), written to a file. */
async function book(name: string, sheet: string, extra: Record<string, string | Buffer> = {}): Promise<string> {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook ${ns} xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file('xl/worksheets/sheet1.xml', `<worksheet ${ns}>${sheet}</worksheet>`);
  for (const [k, v] of Object.entries(extra)) zip.file(k, v);
  const file = path.join(dir, name);
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return file;
}
const cell = (c: number, r: number) => `<c r="${String.fromCharCode(64 + c)}${r}"><v>${c * 1000 + r}</v></c>`;
const rowsOf = async (file: string) => (await (await openXlsx(file))[0]!.rows());
const timed = async <T>(f: () => Promise<T>): Promise<[T, number]> => { const t = Date.now(); const r = await f(); return [r, Date.now() - t]; };

describe('merged ranges', () => {
  it('blank every cell of a range except its top-left, whatever the order and overlaps', async () => {
    // references computed cell by cell, here only: 8 columns x 30 rows, random ranges (some overlapping, some a single cell)
    let seed = 7;
    const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); };
    for (let round = 0; round < 25; round++) {
      const rects: [number, number, number, number][] = [];
      for (let i = 0; i < 6; i++) { const c1 = 1 + rnd(7), r1 = 1 + rnd(27), c2 = c1 + rnd(3), r2 = r1 + rnd(4); rects.push([c1, r1, c2, r2]); }
      const merged = new Set<string>();
      for (const [c1, r1, c2, r2] of rects) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) merged.add(`${c}:${r}`);
      let sheet = '<sheetData>';
      for (let r = 1; r <= 30; r++) { sheet += `<row r="${r}">`; for (let c = 1; c <= 8; c++) sheet += cell(c, r); sheet += '</row>'; }
      const ref = (c: number, r: number) => `${String.fromCharCode(64 + c)}${r}`;
      sheet += `</sheetData><mergeCells>${rects.map(([c1, r1, c2, r2]) => `<mergeCell ref="${ref(c1, r1)}:${ref(c2, r2)}"/>`).join('')}</mergeCells>`;
      const rows = await rowsOf(await book(`m${round}.xlsx`, sheet));
      for (const { line, cells } of rows) for (let c = 1; c <= 8; c++) expect(cells[c - 1], `${c}:${line}`).toBe(merged.has(`${c}:${line}`) ? '' : c * 1000 + line);
    }
  });

  it('10,000 real ranges over 100,000 filled cells, and a sheet-wide range, stay fast', async () => {
    let sheet = '<sheetData>';
    for (let r = 1; r <= 10_000; r++) { sheet += `<row r="${r}">`; for (let c = 1; c <= 10; c++) sheet += cell(c, r); sheet += '</row>'; }
    sheet += '</sheetData><mergeCells>';
    for (let r = 1; r <= 10_000; r++) sheet += `<mergeCell ref="B${r}:C${r}"/>`;
    sheet += '</mergeCells>';
    const [rows, ms] = await timed(async () => rowsOf(await book('many.xlsx', sheet)));
    expect(rows).toHaveLength(10_000);
    expect(rows[5]!.cells.slice(0, 4)).toEqual([1006, 2006, '', 4006]);
    expect(ms).toBeLessThan(30_000); // loose: a loaded PC; the expansion cell by cell took minutes
    const [wide, ms2] = await timed(async () => rowsOf(await book('wide.xlsx', `<sheetData><row r="1">${cell(1, 1)}</row><row r="2">${cell(1, 2)}</row></sheetData><mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells>`)));
    expect(wide.map((r) => r.cells)).toEqual([[1001], ['']]);
    expect(ms2).toBeLessThan(15_000);
  }, 60_000);

  it('a million ranges (overlapping, nested, huge) over 100,000 cells do not stall the reader', async () => {
    let sheet = '<sheetData>';
    for (let r = 1; r <= 10_000; r++) { sheet += `<row r="${r}">`; for (let c = 1; c <= 10; c++) sheet += cell(c, r); sheet += '</row>'; }
    sheet += '</sheetData><mergeCells>';
    for (let i = 0; i < 1_000_000; i++) sheet += `<mergeCell ref="${String.fromCharCode(65 + (i % 5))}${1 + (i % 7)}:${String.fromCharCode(70 + (i % 5))}${1_000_000 - i}"/>`;
    sheet += '</mergeCells>';
    const [rows, ms] = await timed(async () => rowsOf(await book('million.xlsx', sheet)));
    expect(rows.length).toBe(10_000);
    expect(ms).toBeLessThan(60_000);
  }, 120_000);
});

describe('hostile files', () => {
  it('start tags that are never closed cost no more than closed ones', async () => {
    const [rows, ms] = await timed(async () => rowsOf(await book('unclosed.xlsx', `<sheetData>${'<row r="1"><c r="A1"><v>1</v>'.repeat(1) + '<row r="2">'.repeat(200_000)}</sheetData>`)));
    expect(rows).toEqual([]);
    expect(ms).toBeLessThan(30_000);
  });

  it('a cell outside the sheet Excel can hold is skipped, never made a huge row', async () => {
    const sheet = '<sheetData><row r="1"><c r="ZZZZZZ1"><v>1</v></c><c r="B1"><v>2</v></c></row><row r="99999999"><c r="A1"><v>3</v></c></row><row r="0"><c r="A1"><v>4</v></c></row><row r="2"><c r="A2"><v>5</v></c></row></sheetData>';
    const rows = await rowsOf(await book('far.xlsx', sheet));
    expect(rows.map((r) => [r.line, r.cells])).toEqual([[1, [undefined, 2]], [2, [5]]]);
    expect((await readSheet(await book('far2.xlsx', sheet), null)).records).toHaveLength(2);
  });

  it('a cell with an empty value is empty, a reference in lower case is read, a value of 0 stays 0', async () => {
    const rows = await rowsOf(await book('forms.xlsx', '<sheetData><row r="1"><c r="A1"><v/></c><c r="b1"><v>7</v></c><c r="C1"><v>0</v></c><c r="d1" t="str"><v/></c></row></sheetData>'));
    expect(rows[0]!.cells).toEqual([undefined, 7, 0]);
  });

  it('a sheet of rows with a cell in the last column is not read as a table of millions of cells', async () => {
    let sheet = '<sheetData>';
    for (let r = 1; r <= 5000; r++) sheet += `<row r="${r}"><c r="XFD${r}"><v>1</v></c></row>`;
    await expect(readSheet(await book('sparse.xlsx', `${sheet}</sheetData>`), null)).rejects.toThrow('bc:tooManyColumns|1999|16384');
  });

  it('counts what a part inflates to, not what the zip says: over the limit is bc:fileTooLarge', async () => {
    const big = Buffer.alloc(3 * 1024 * 1024, 0x20); // 3 MiB of spaces: a few KB in the zip
    const file = await book('bomb.xlsx', '<sheetData/>', { 'xl/sharedStrings.xml': big });
    expect(fs.statSync(file).size).toBeLessThan(50_000);
    await expect(openXlsx(file, { ...LIMITS, part: 1024 * 1024 }).then((s) => s[0]!.rows())).rejects.toThrow('bc:fileTooLarge');
    await expect(openXlsx(file, { ...LIMITS, unzipped: 2 * 1024 * 1024 })).rejects.toThrow('bc:fileTooLarge');
    await expect(openXlsx(file, { ...LIMITS, parts: 3 })).rejects.toThrow('bc:fileTooLarge');
    expect((await openXlsx(file)).map((s) => s.name)).toEqual(['S']); // the real limits are far above
  });

  it('an impossible character reference is a replacement character, not an error', async () => {
    const rows = await rowsOf(await book('cp.xlsx', '<sheetData><row r="1"><c r="A1" t="str"><v>a&#99999999;b</v></c></row></sheetData>'));
    expect(rows[0]!.cells[0]).toBe('a�b');
  });
});

describe('hostile workbooks: Excel limits, with a generous margin', () => {
  it('a text cell far over 32,767 characters is refused before it is copied', async () => {
    const huge = 'a'.repeat(1_200_000);
    await expect(rowsOf(await book('cell.xlsx', `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${huge}</t></is></c></row></sheetData>`))).rejects.toThrow('bc:excelBeyondLimits');
    await expect(rowsOf(await book('ss.xlsx', '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>', { 'xl/sharedStrings.xml': `<sst ${ns}><si><t>${huge}</t></si></sst>` }))).rejects.toThrow('bc:excelBeyondLimits');
    const ok = 'b'.repeat(40_000); // over the 32,767 of Excel but within the margin: kept
    expect((await rowsOf(await book('ok.xlsx', `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${ok}</t></is></c></row></sheetData>`)))[0]!.cells[0]).toBe(ok);
  });
  it('more rows than twice the last row of Excel (the same row repeated) is refused', async () => {
    const row = '<row r="7"><c r="A7"><v>1</v></c></row>';
    await expect(rowsOf(await book('rows.xlsx', `<sheetData>${row.repeat(2_200_000)}</sheetData>`))).rejects.toThrow('bc:excelBeyondLimits');
  });
  it('more cells in a row than twice the columns of Excel is refused', async () => {
    await expect(rowsOf(await book('cols.xlsx', `<sheetData><row r="1">${'<c r="A1"><v>1</v></c>'.repeat(34_000)}</row></sheetData>`))).rejects.toThrow('bc:excelBeyondLimits');
  });
  it('NUL and lone surrogates (what an entity or _xHHHH_ can spell) become a replacement character: the preview shows what the database holds', async () => {
    const rows = await rowsOf(await book('bad.xlsx', '<sheetData><row r="1"><c r="A1" t="str"><v>a&#0;b&#xD800;c_x0000_d_xDC00_e&#x1F600;_xD83D__xDE00_</v></c></row></sheetData>'));
    expect(rows[0]!.cells[0]).toBe('a�b�c�d�e\u{1F600}\u{1F600}');
  });
});

describe('what a small file may make the program hold', () => {
  it('rows of one far cell each are refused as the rows are read, not after all are built', async () => {
    let sheet = '<sheetData>';
    for (let r = 1; r <= 200_000; r++) sheet += `<row r="${r}"><c r="XFD${r}"><v>1</v></c></row>`;
    const file = await book('far200k.xlsx', `${sheet}</sheetData>`);
    const before = process.memoryUsage().heapUsed;
    const [res, ms] = await timed(() => rowsOf(file).then(() => 'read', (e: Error) => e.message));
    expect(res).toBe('bc:tooManyColumns|1999|16384');
    expect(ms).toBeLessThan(2000);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(150 * 1024 * 1024);
  });
  it('a long shared string named by thousands of cells is refused once the characters to write pass 150 million, at once', async () => {
    const big = 'S'.repeat(32_000);
    let sheet = '<sheetData>';
    for (let r = 1; r <= 3000; r++) sheet += `<row r="${r}">${Array.from({ length: 16 }, (_, c) => `<c r="${String.fromCharCode(65 + c)}${r}" t="s"><v>0</v></c>`).join('')}</row>`;
    const file = await book('amp.xlsx', `${sheet}</sheetData>`, { 'xl/sharedStrings.xml': `<sst ${ns}><si><t>${big}</t></si></sst>` });
    const [res, ms] = await timed(() => readSheet(file, null).then(() => 'read', (e: Error) => e.message));
    expect(res).toBe('bc:fileTooLarge');
    expect(ms).toBeLessThan(3000);
  });
  it('past 100 million characters the text must be what the file holds, within 16 times: a 900 KB string named by 200 cells (180 million) is refused, a 290 KB one by 400', async () => {
    for (const [name, len, cells] of [['bomb900.xlsx', 900_000, 200], ['bomb290.xlsx', 290_000, 400]] as const) {
      let sheet = '<sheetData>';
      for (let r = 1; r <= cells; r++) sheet += `<row r="${r}"><c r="A${r}" t="s"><v>0</v></c></row>`;
      const file = await book(name, `${sheet}</sheetData>`, { 'xl/sharedStrings.xml': `<sst ${ns}><si><t>${'S'.repeat(len)}</t></si></sst>` });
      expect(fs.statSync(file).size).toBeLessThan(5000);
      const [res, ms] = await timed(() => readSheet(file, null).then(() => 'read', (e: Error) => e.message));
      expect(res, name).toBe('bc:fileTooLarge');
      expect(ms, name).toBeLessThan(3000);
    }
  });
  it('blank padding in the sheet part does not count as text: a 900 KB string named by 200 cells is refused with 20 MB of spaces after the data too', async () => {
    let sheet = '<sheetData>';
    for (let r = 1; r <= 200; r++) sheet += `<row r="${r}"><c r="A${r}" t="s"><v>0</v></c></row>`;
    const file = await book('pad.xlsx', `${sheet}</sheetData>${' '.repeat(20_000_000)}`, { 'xl/sharedStrings.xml': `<sst ${ns}><si><t>${'S'.repeat(900_000)}</t></si></sst>` });
    expect(fs.statSync(file).size).toBeLessThan(100_000);
    const [res, ms] = await timed(() => readSheet(file, null).then(() => 'read', (e: Error) => e.message));
    expect(res).toBe('bc:fileTooLarge');
    expect(ms).toBeLessThan(3000);
  });
  it('padding inside the cells (attributes, digits of a number) does not count as text either', async () => {
    for (const pad of [(r: number) => `<c r="A${r}" t="s" x="${' '.repeat(60_000)}"><v>0</v></c><c r="B${r}"><v>${'0'.repeat(900_000)}1</v></c>`]) {
      let sheet = '<sheetData>';
      for (let r = 1; r <= 200; r++) sheet += `<row r="${r}">${pad(r)}</row>`;
      const file = await book('padc.xlsx', `${sheet}</sheetData>`, { 'xl/sharedStrings.xml': `<sst ${ns}><si><t>${'S'.repeat(900_000)}</t></si></sst>` });
      expect(await readSheet(file, null).then(() => 'read', (e: Error) => e.message)).toBe('bc:fileTooLarge');
    }
  });
  it('a sheet whose characters are what it holds is read past the free 100 million (the rule scaled down: 20,000 rows of 8 cells of distinct 20-character texts)', async () => {
    let sheet = '<sheetData>';
    for (let r = 1; r <= 20_000; r++) sheet += `<row r="${r}">${Array.from({ length: 8 }, (_, c) => `<c r="${'ABCDEFGH'[c]}${r}" t="inlineStr"><is><t>${String(r * 8 + c).padStart(20, 'x')}</t></is></c>`).join('')}</row>`;
    const file = await book('honestbig.xlsx', `${sheet}</sheetData>`);
    const rows = await openXlsx(file, { ...LIMITS, textFree: 1_000_000 }).then((sh) => sh[0]!.rows());
    expect(rows).toHaveLength(20_000);
    await expect(openXlsx(file, { ...LIMITS, textFree: 1_000_000, textRatio: 0.1 }).then((sh) => sh[0]!.rows())).rejects.toThrow('bc:fileTooLarge'); // the same file with the ratio of a bomb
  });
  it('3,000 rows with a value in the last column (XFD) are refused as too wide, before any row is built', async () => {
    let sheet = '<sheetData>';
    for (let r = 1; r <= 3000; r++) sheet += `<row r="${r}"><c r="XFD${r}"><v>1</v></c></row>`;
    const file = await book('xfd3000.xlsx', `${sheet}</sheetData>`);
    expect(fs.statSync(file).size).toBeLessThan(40_000);
    const before = process.memoryUsage().heapUsed;
    const [res, ms] = await timed(() => readSheet(file, null).then(() => 'read', (e: Error) => e.message));
    expect(res).toBe('bc:tooManyColumns|1999|16384');
    expect(ms).toBeLessThan(500);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(50 * 1024 * 1024);
  });
  it('an honest sheet that repeats long texts in every row is read whole (10,000 rows of 3,000 characters; 3 columns of 1,500)', async () => {
    for (const [name, cols, len] of [['rep1.xlsx', 1, 3000], ['rep3.xlsx', 3, 1500]] as const) {
      let sheet = '<sheetData>';
      for (let r = 1; r <= 10_000; r++) sheet += `<row r="${r}">${Array.from({ length: cols }, (_, c) => `<c r="${'ABC'[c]}${r}" t="s"><v>${c}</v></c>`).join('')}</row>`;
      const file = await book(name, `${sheet}</sheetData>`, { 'xl/sharedStrings.xml': `<sst ${ns}>${Array.from({ length: cols }, (_, c) => `<si><t>${String(c).repeat(len)}</t></si>`).join('')}</sst>` });
      const rows = await rowsOf(file);
      expect(rows).toHaveLength(10_000);
      expect(rows[9999]!.cells[cols - 1]).toBe(String(cols - 1).repeat(len));
    }
  }, 60000);
  it('an honest sheet that repeats a few long texts, or many short ones, is read whole', async () => {
    const para = 'p'.repeat(30_000);
    let sheet = '<sheetData>';
    for (let r = 1; r <= 100; r++) sheet += `<row r="${r}"><c r="A${r}" t="s"><v>0</v></c><c r="B${r}" t="s"><v>1</v></c></row>`;
    const file = await book('honest.xlsx', `${sheet}</sheetData>`, { 'xl/sharedStrings.xml': `<sst ${ns}><si><t>${para}</t></si><si><t>Paris</t></si></sst>` });
    const rows = await rowsOf(file);
    expect(rows).toHaveLength(100);
    expect(rows[99]!.cells).toEqual([para, 'Paris']);
  });
});
