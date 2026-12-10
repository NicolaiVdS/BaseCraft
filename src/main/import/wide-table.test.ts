// A table takes MAX_TABLE_FIELDS fields (1,999: SQLite's 2,000 columns, less the rowid every datasheet reads): every table accepted can be shown, edited, saved, queried, exported and compacted;
// one field more is refused with a message, in the design, the creation and every import, the key an import adds included.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import en from '../../shared/i18n/en.json';
import { defaultProps, MAX_TABLE_FIELDS, validateDesign } from '../../shared/field-types';
import { defaultExportSpec } from '../../shared/exchange';
import { localeInfo } from '../../shared/locale-format';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { checkSheetWidth, excelSource } from '../exchange/excel-read';
import { EXCEL_SPEC } from '../../shared/exchange';
import { runImport, type ImportTexts } from './text-import';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const texts: ImportTexts = { fieldPrefix: 'F', idName: 'N', errorSuffix: '_Err', errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log };
let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-wide-')); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const csv = (name: string, n: number) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, Array.from({ length: n }, (_, i) => 'c' + i).join(',') + '\n' + Array.from({ length: 5 }, (_, r) => Array.from({ length: n }, (_, i) => r + i).join(',')).join('\n') + '\n');
  return f;
};
const open = (name: string) => Session.create(path.join(dir, name), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
const target = (key: 'auto' | 'none') => ({ kind: 'new' as const, table: 'W', primaryKey: { kind: key } });

it('the limit counts the rowid of the datasheet', () => { expect(MAX_TABLE_FIELDS).toBe(1999); });

describe('a table at the limit', () => {
  for (const [cols, key] of [[1999, 'none'], [1998, 'auto']] as const) {
    it(`${cols} columns, key ${key}: imported, then shown, saved unchanged, queried, exported and compacted`, async () => {
      const s = open(`ok-${cols}.basecraft`);
      const f = csv(`ok-${cols}.csv`, cols);
      const pv = s.importPreview(f, null, 'F');
      expect(await s.importRun(f, { spec: pv.spec, target: target(key) }, texts)).toMatchObject({ ok: true, imported: 5 });
      const design = await s.tableDesign('W');
      expect(design.fields).toHaveLength(MAX_TABLE_FIELDS);
      expect((await s.page('W', { offset: 0, limit: 10 })).rows[0]!.values).toHaveLength(MAX_TABLE_FIELDS);
      const same = design.fields.map((x) => ({ name: x.name, sourceName: x.name }));
      expect(await s.saveTable({ originalName: 'W', design, mapping: same, allowDataLoss: false })).toMatchObject({ ok: true });
      expect(s.saveObject('query', 'Q', { formatVersion: '1.0', sql: 'SELECT * FROM W' }, null)).toEqual({ ok: true });
      expect((await s.pageSource({ kind: 'query', name: 'Q' }, { offset: 0, limit: 10 })).rows).toHaveLength(5);
      const out = path.join(dir, `out-${cols}.csv`);
      expect((await s.exportText({ ref: { kind: 'table', name: 'W' } }, defaultExportSpec(localeInfo('en-US')), out, { yes: 'Yes', no: 'No' })).ok).toBe(true);
      expect(fs.readFileSync(out, 'utf8').split('\n')[0]!.split(',')).toHaveLength(MAX_TABLE_FIELDS);
      expect((await s.compact()).ok).toBe(true);
      s.close();
    }, 120000);
  }
});

describe('a sheet (Excel, XML)', () => {
  const sheet = (n: number) => [Array.from({ length: n }, (_, i) => 'c' + i), Array.from({ length: n }, (_, i) => String(i))].map((r, i) => Object.assign(r, { line: i + 1 }));
  const fields = (n: number) => Array.from({ length: n }, (_, i) => ({ name: 'c' + i, type: 'shortText' as const, size: 255, indexed: 'no' as const, skip: false }));
  it('is refused past the width of a table, and the key counts', async () => {
    expect(() => checkSheetWidth(sheet(1999))).not.toThrow();
    expect(() => checkSheetWidth(sheet(2000))).toThrow('bc:tooManyColumns|1999|2000');
    const s = open('sheet.basecraft');
    const db = (s as unknown as { structureDb(): Parameters<typeof runImport>[0] }).structureDb();
    const plan = (key: 'auto' | 'none') => ({ spec: { ...EXCEL_SPEC, fields: fields(1999) }, target: target(key) });
    await expect(runImport(db, excelSource(sheet(1999), true), plan('auto'), localeInfo('en-US'), texts)).rejects.toThrow('bc:tooManyFileColumns|1999|2000');
    expect(await runImport(db, excelSource(sheet(1999), true), plan('none'), localeInfo('en-US'), texts)).toMatchObject({ ok: true });
    s.close();
  });
});

describe('one field over', () => {
  it('a file of 1,999 columns with the automatic key is refused with the real limit, before anything is made', async () => {
    const s = open('over-key.basecraft');
    const f = csv('over-key.csv', 1999);
    const pv = s.importPreview(f, null, 'F');
    await expect(s.importRun(f, { spec: pv.spec, target: target('auto') }, texts)).rejects.toThrow('bc:tooManyFileColumns|1999|2000');
    expect(() => s.tableDesign('W')).toThrow('unknown table');
    s.close();
  });
  it('a file of 2,000 columns is refused at its preview', () => {
    const s = open('over-file.basecraft');
    expect(() => s.importPreview(csv('over-file.csv', 2000), null, 'F')).toThrow('bc:tooManyFileColumns|1999|2000');
    s.close();
  });
  it('Table Design refuses a 2,000th field with a message, and a table cannot be created with it', async () => {
    const field = (i: number) => ({ name: 'h' + i, props: { ...defaultProps('shortText'), size: 10 } });
    const design = { name: 'T', fields: Array.from({ length: MAX_TABLE_FIELDS + 1 }, (_, i) => field(i)) };
    expect(validateDesign(design)).toEqual([{ code: 'tooManyFields' }]);
    expect(validateDesign({ ...design, fields: design.fields.slice(1) })).toEqual([]);
    expect(en.designError.tooManyFields).toMatch(/1,999/);
    const s = open('over-design.basecraft');
    await expect(s.saveTable({ originalName: null, design, mapping: [], allowDataLoss: false })).resolves.toMatchObject({ ok: false });
    s.close();
  });
});
