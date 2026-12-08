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
    await expect(readSheet(await book('sparse.xlsx', `${sheet}</sheetData>`), null)).rejects.toThrow('bc:fileTooLarge');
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
