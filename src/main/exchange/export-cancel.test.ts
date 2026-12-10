// A Cancel, a failed read, a full disk or a closed base ends EVERY export writer within moments: the promise settles, the old file is
// untouched, no <file>.bc-tmp stays (batch 28 round 3: the Excel export's promise never settled when its source threw).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import type { SourceField, SourcePage } from '../../shared/record-source';
import { localeInfo } from '../../shared/locale-format';
import { writeTextExport } from './export-text';
import { writeExcelExport } from './export-excel';
import { writeMarkupExport } from './export-markup';
import { writeRtfExport } from './export-rtf';
import { writeDbfExport } from './export-dbf';

const fld = (name: string, type: string): SourceField => ({ name, type, props: { type } } as SourceField);
const FIELDS = [fld('a', 'number'), fld('b', 'shortText')];
const PAGES = 3, ROWS = 5000 * PAGES - 1000; // three pages, the last one short
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bccancel-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const info = localeInfo('fr-FR');
const texts = { yes: 'Oui', no: 'Non', info };
const rows = (o: number, l: number) => Array.from({ length: Math.max(0, Math.min(l, ROWS - o)) }, (_, i) => [o + i, 'n' + (o + i)]);
interface Hooks { tick(done: number, total: number): Promise<void>; page(o: number, l: number): Promise<SourcePage> }
const hooks = (cancelAt: number | null, failPageAt: number | null): Hooks => {
  let ticks = 0;
  return {
    tick: async () => { if (++ticks === cancelAt) throw new Error('bc:exportCancelled'); },
    page: async (o, l) => {
      if (failPageAt !== null && o >= failPageAt) throw new Error('bc:readFailed');
      return { rows: rows(o, l), rowids: [], total: ROWS } as unknown as SourcePage;
    },
  };
};
type Writer = (file: string, h: Hooks) => Promise<unknown>;
const WRITERS: Record<string, [string, Writer]> = {
  excel: ['o.xlsx', (path, h) => writeExcelExport({ fields: FIELDS, path, sheet: 'S', info, ...h })],
  text: ['o.csv', (path, h) => writeTextExport({ fields: FIELDS, path, texts, spec: { delimiter: ';', qualifier: '"', hasHeader: true, encoding: 'utf8' } as never, ...h })],
  xml: ['o.xml', (path, h) => writeMarkupExport({ format: 'xml', name: 'T', fields: FIELDS, path, texts, ...h })],
  html: ['o.html', (path, h) => writeMarkupExport({ format: 'html', name: 'T', fields: FIELDS, path, texts, ...h })],
  rtf: ['o.rtf', (path, h) => writeRtfExport({ name: 'T', fields: FIELDS, path, texts, ...h })],
  dbf: ['o.dbf', (path, h) => writeDbfExport({ fields: FIELDS, path, ...h })],
};
const race = <T,>(p: Promise<T>) => Promise.race([p, new Promise<string>((r) => setTimeout(() => r('HANG'), 5000))]);

describe.each(Object.entries(WRITERS))('%s', (_name, [file, write]) => {
  const cases: [string, number | null, number | null][] = [['Cancel at the first tick', 1, null], ['Cancel in the middle', 2, null], ['Cancel at the last tick', PAGES, null], ['a read error in the middle', null, 5000]];
  it.each(cases)('%s: settles, keeps the old file, leaves no temporary file', async (_c, cancelAt, failAt) => {
    const target = path.join(dir, file);
    fs.writeFileSync(target, 'OLD');
    const r = await race(write(target, hooks(cancelAt, failAt)).then(() => 'resolved', (e: Error) => e.message));
    expect(r).toBe(failAt !== null ? 'bc:readFailed' : 'bc:exportCancelled');
    expect(fs.readFileSync(target, 'utf8')).toBe('OLD');
    expect(fs.readdirSync(dir).sort()).toEqual([file]);
  });
  it('writes the whole file when nothing stops it', async () => {
    const target = path.join(dir, file);
    expect(await race(write(target, hooks(null, null)))).toMatchObject({ ok: true, rows: ROWS });
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.bc-tmp'))).toEqual([]);
  });
});

describe('excel: a full disk', () => {
  it('a stream that fails ends the export and keeps the old file', async () => {
    const target = path.join(dir, 'o.xlsx');
    fs.writeFileSync(target, 'OLD');
    let n = 0;
    const openStream = () => new Writable({ write(_c, _e, cb) { cb(++n > 3 ? new Error('ENOSPC') : null); } });
    const r = await race(writeExcelExport({ fields: FIELDS, path: target, sheet: 'S', info, openStream, ...hooks(null, null) }).then(() => 'resolved', (e: Error) => e.message));
    expect(r).toBe('bc:writeFailed');
    expect(fs.readFileSync(target, 'utf8')).toBe('OLD');
    expect(fs.readdirSync(dir)).toEqual(['o.xlsx']);
  });
});
