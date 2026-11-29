import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXCEL_SPEC, MAX_EXCEL_BYTES } from '../../shared/exchange';
import type { ImportField, ImportSpec } from '../../shared/import-text';
import { defaultSpec } from '../../shared/import-text';
import { localeInfo } from '../../shared/locale-format';
import { writeXlsx } from '../../../tests/e2e/fixtures/xlsx-fixture';
import { buildExcelCache, buildTextCache, fileLinkDesign } from './file-link';

const fr = localeInfo('fr-FR');
let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcfl-')); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const f = (name: string, type: ImportField['type'], extra: Partial<ImportField> = {}): ImportField => ({ name, type, indexed: 'no', skip: false, ...extra });
const fields = [f('id', 'longInteger'), f('nom', 'shortText'), f('prix', 'currency')];
const spec = (o: Partial<ImportSpec> = {}): ImportSpec => ({ ...defaultSpec(fr), delimiter: ';', hasHeader: true, decimalSep: ',', thousandsSep: '', encoding: 'utf-8', fields, ...o });
const put = (n: string, data: string | Buffer) => { const p = path.join(dir, n); fs.writeFileSync(p, data); return p; };
const rows = (db: import('node:sqlite').DatabaseSync, t: string, cols: string) => (db.prepare(`SELECT ${cols} FROM "${t}" ORDER BY rowid`).all() as Record<string, unknown>[]).map((r) => Object.values(r));
const link = { name: 'T', props: { spec: spec(), columns: ['id', 'nom', 'prix'] } };

describe('text cache', () => {
  it('delimited with header', () => {
    const p = put('a.csv', '﻿id;nom;prix\r\n1;Café;2,50\r\n2;Thé;abc');
    const db = buildTextCache(p, [link], fr);
    expect(rows(db, 'T', 'id, nom, prix')).toEqual([[1, 'Café', 2.5], [2, 'Thé', null]]);
    db.close();
  });
  it('matches header names', () => {
    const p = put('b.csv', 'nom;nouveau;id;prix\r\nCafé;x;1;2,50');
    const db = buildTextCache(p, [link], fr);
    expect(rows(db, 'T', 'id, nom, prix')).toEqual([[1, 'Café', 2.5]]);
    expect(rows(db, 'T', '*')[0]).toHaveLength(3); // nouveau ignored
    db.close();
  });
  it('renamed column reads Null', () => {
    const p = put('c.csv', 'ident;nom;prix\r\n1;Café;2,50\r\n2;Thé;3');
    const db = buildTextCache(p, [link], fr);
    expect(rows(db, 'T', 'id')).toEqual([[null], [null]]);
    db.close();
  });
  it('no header matches by position', () => {
    const p = put('d.csv', '1;Café;2,50;extra\r\n2;Thé');
    const db = buildTextCache(p, [{ name: 'T', props: { spec: spec({ hasHeader: false }) } }], fr);
    expect(rows(db, 'T', 'id, nom, prix')).toEqual([[1, 'Café', 2.5], [2, 'Thé', null]]);
    db.close();
  });
  it('fixed width', () => {
    const p = put('e.txt', '001Café   2.50');
    const db = buildTextCache(p, [{ name: 'T', props: { spec: spec({ format: 'fixed', breaks: [3, 10], hasHeader: false, decimalSep: '.' }) } }], fr);
    expect(rows(db, 'T', 'id, nom, prix')).toEqual([[1, 'Café', 2.5]]);
    db.close();
  });
  it('windows-1252', () => {
    const p = put('g.csv', Buffer.from('id;nom;prix\r\n1;Th\xe9;1', 'latin1'));
    const db = buildTextCache(p, [{ name: 'T', props: { spec: spec({ encoding: 'windows-1252' }), columns: ['id', 'nom', 'prix'] } }], fr);
    expect(rows(db, 'T', 'nom')).toEqual([['Thé']]);
    db.close();
  });
  it('same-named or empty columns take distinct cells, by occurrence', () => {
    const two = [f('a', 'shortText'), f('a2', 'shortText'), f('b', 'shortText')];
    const p = put('dup.csv', 'a;a;b\r\n1;2;3');
    let db = buildTextCache(p, [{ name: 'T', props: { spec: spec({ fields: two }), columns: ['a', 'a', 'b'] } }], fr);
    expect(rows(db, 'T', '*')).toEqual([['1', '2', '3']]);
    db.close();
    const q = put('dup2.csv', ';;b\r\n1;2;3');
    db = buildTextCache(q, [{ name: 'T', props: { spec: spec({ fields: two }), columns: ['', '', 'b'] } }], fr);
    expect(rows(db, 'T', '*')).toEqual([['1', '2', '3']]);
    db.close();
  });
  it('skipped field', () => {
    const p = put('h.csv', 'id;nom;prix\r\n1;Café;2,50');
    const sf = [f('id', 'longInteger'), f('nom', 'shortText', { skip: true }), f('prix', 'currency')];
    expect(fileLinkDesign('T', sf).fields.map((x) => x.name)).toEqual(['id', 'prix']);
    const db = buildTextCache(p, [{ name: 'T', props: { spec: spec({ fields: sf }), columns: ['id', 'nom', 'prix'] } }], fr);
    expect(rows(db, 'T', 'id, prix')).toEqual([[1, 2.5]]);
    db.close();
  });
  it('never creates indexes, duplicates still load', () => {
    const p = put('u.csv', 'id;nom;prix\r\n1;a;1\r\n1;b;2');
    const uf = [f('id', 'longInteger', { indexed: 'yesNoDuplicates' }), f('nom', 'shortText'), f('prix', 'currency')];
    const db = buildTextCache(p, [{ name: 'T', props: { spec: spec({ fields: uf }), columns: ['id', 'nom', 'prix'] } }], fr);
    expect(rows(db, 'T', 'id, nom')).toEqual([[1, 'a'], [1, 'b']]);
    db.close();
  });
  it('too large', () => {
    const p = put('big.csv', '');
    fs.truncateSync(p, MAX_EXCEL_BYTES + 1);
    expect(() => buildTextCache(p, [link], fr)).toThrow('bc:fileTooLarge');
  });
  it('query only', () => {
    const db = buildTextCache(put('q.csv', 'id;nom;prix\r\n1;a;1'), [link], fr);
    expect(() => db.exec('INSERT INTO "T" (id) VALUES (9)')).toThrow();
    db.close();
  });
  it('a damaged field entry is a clean error', () => {
    const p = put('x.csv', 'id\r\n1');
    const bad = { spec: spec({ fields: [{ type: 'nope' } as unknown as ImportField] }) };
    expect(() => buildTextCache(p, [{ name: 'T', props: bad }], fr)).toThrow(/^bc:linkUnavailable\|cannotOpen\|/);
  });
});

describe('excel cache', () => {
  it('excel sheets', async () => {
    const p = path.join(dir, 'w.xlsx');
    const day = new Date(Date.UTC(2026, 9, 23));
    await writeXlsx(p, [
      { name: 'Feuil1', rows: [['n', 'd', 'f'], [1, day, { formula: 'A2*2', result: 2 }], [{ error: '#DIV/0!' }, day, 3]] },
      { name: 'Feuil2', rows: [['a'], ['x']] },
    ]);
    const f1 = { name: 'L1', remote: 'Feuil1', props: { hasHeader: true, columns: ['n', 'd', 'f'], fields: [f('n', 'double'), f('d', 'dateTime'), f('f', 'double')] } };
    const f2 = { name: 'L2', remote: 'Feuil2', props: { hasHeader: true, fields: [f('a', 'shortText')] } };
    const gone = { name: 'GoneLink', remote: 'Gone', props: { hasHeader: true, fields: [f('a', 'shortText')] } };
    const { db, missing } = await buildExcelCache(p, [f1, f2, gone], fr);
    expect(missing).toEqual(['GoneLink']);
    expect(rows(db, 'L1', 'n, f')).toEqual([[1, 2], [null, 3]]);
    expect(String(rows(db, 'L1', 'd')[0][0])).toContain('2026-10-23');
    expect(rows(db, 'L2', 'a')).toEqual([['x']]);
    expect(EXCEL_SPEC.hasHeader).toBe(false);
    db.close();
  });
});
