// Small files that must not freeze or bloat the program: repeated column names, thousands of columns, stored links that list thousands of fields.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import en from '../../shared/i18n/en.json';
import { defaultProps, validateDesign } from '../../shared/field-types';
import { defaultSpec, fieldNames, type ImportField } from '../../shared/import-text';
import { localeInfo } from '../../shared/locale-format';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import type { ImportTexts } from './text-import';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const texts: ImportTexts = { fieldPrefix: 'F', idName: 'N', errorSuffix: '_Err', errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log };
const info = localeInfo('en-US');
let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-hostile-')); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const fld = (name: string): ImportField => ({ name, type: 'shortText', size: 255, indexed: 'no', skip: false });
const session = (name: string) => Session.create(path.join(dir, name), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });

describe('column names', () => {
  it('a header of one repeated name is numbered in linear time, with the same names', () => {
    const t = Date.now();
    const names = fieldNames(Array.from({ length: 30000 }, () => 'a'), 30000, 'F');
    expect(Date.now() - t).toBeLessThan(1000);
    expect(names.slice(0, 4)).toEqual(['a', 'a1', 'a2', 'a3']);
    expect(new Set(names).size).toBe(30000);
  });
  it('a numbered name met later still gets a free number', () => {
    expect(fieldNames(['a', 'a', 'a1', 'a', 'A'], 5, 'F')).toEqual(['a', 'a1', 'a11', 'a2', 'A3']);
  });
  it('validateDesign of thousands of fields is linear', () => {
    const design = { name: 'T', fields: Array.from({ length: 20000 }, (_, i) => ({ name: 'h' + i, props: { ...defaultProps('shortText'), size: 255 } })) };
    const t = Date.now();
    expect(validateDesign(design)).toEqual([{ code: 'tooManyFields' }]); // nothing else: the names are checked in one pass
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe('text import width', () => {
  it('a text file of 1,999 columns and 1,000 rows previews and imports, in seconds', async () => {
    const file = path.join(dir, 'w2000.csv');
    const cols = Array.from({ length: 1999 }, (_, i) => 'c' + i);
    fs.writeFileSync(file, cols.join(',') + '\n' + Array.from({ length: 1000 }, (_, r) => cols.map((_, i) => r + i).join(',')).join('\n') + '\n');
    const s = session('w2000.basecraft');
    let t = Date.now();
    const preview = s.importPreview(file, null, 'F');
    const previewMs = Date.now() - t;
    expect(preview.spec.fields).toHaveLength(1999);
    t = Date.now();
    const r = await s.importRun(file, { spec: preview.spec, target: { kind: 'new', table: 'T', primaryKey: { kind: 'none' } } }, texts);
    const importMs = Date.now() - t;
    console.log(`1999 x 1000 text file: preview ${previewMs} ms, import ${importMs} ms`);
    expect(r).toMatchObject({ ok: true, imported: 1000 });
    expect(previewMs + importMs).toBeLessThan(20000);
    s.close();
  });
  it('a text file of 20,000 columns is refused at the preview, at once, with a message of ours', () => {
    const file = path.join(dir, 'wide.csv');
    fs.writeFileSync(file, Array.from({ length: 20000 }, () => 'a').join(',') + '\n1\n');
    const s = session('wide.basecraft');
    const t = Date.now();
    expect(() => s.importPreview(file, null, 'F')).toThrow('bc:tooManyFileColumns|1999|20000');
    expect(Date.now() - t).toBeLessThan(1000);
    s.close();
  });
  it('a plan of 16,000 fields is refused before the design is validated', async () => {
    const file = path.join(dir, 'w2.csv'); fs.writeFileSync(file, 'a,b\n1,2\n');
    const s = session('w2.basecraft');
    const spec = { ...s.importPreview(file, null, 'F').spec, fields: Array.from({ length: 16000 }, (_, i) => fld('h' + i)) };
    const t = Date.now();
    await expect(s.importRun(file, { spec, target: { kind: 'new', table: 'T', primaryKey: { kind: 'none' } } }, texts)).rejects.toThrow('bc:tooManyFileColumns|1999|16000');
    expect(Date.now() - t).toBeLessThan(1000);
    s.close();
  });
  it('a stored text link that lists 9,000 fields is refused at its first use, quickly', async () => {
    const c = path.join(dir, 'any.csv'); fs.writeFileSync(c, 'a,b\n1,2\n');
    const f = path.join(dir, 'front2.basecraft');
    const s = session('front2.basecraft');
    s.linkTextFile(c, { ...defaultSpec(info), hasHeader: true, encoding: 'utf-8', fields: [fld('a'), fld('b')] }, 'T', null);
    s.close();
    const db = new DatabaseSync(f);
    const p = JSON.parse((db.prepare('SELECT props FROM bc_links WHERE name = ?').get('T') as { props: string }).props);
    p.spec.fields = Array.from({ length: 9000 }, (_, i) => fld('h' + i));
    db.prepare('UPDATE bc_links SET props = ? WHERE name = ?').run(JSON.stringify(p), 'T');
    db.close();
    const s2 = Session.open(f, { appVersion: '0.0.0', region: 'en-US', probe, lockDeps: { now: () => 0 }, sessionId: 'b' });
    const t = Date.now();
    await expect(s2.page('T', { offset: 0, limit: 5 })).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(1000);
    s2.close();
  });
});
