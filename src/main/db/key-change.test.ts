import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Relation } from '../../shared/api';
import { f, t } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, rowidAlias, tableDesign } from './schema';
import { saveRelation } from './relations';
import { updateRow } from './write-layer';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
const fr = localeInfo('fr-FR');
let dir: string;
let db: DatabaseSync;
const key = (size: string, pk = true) => f('Code', 'number', { numberSize: size as never, primaryKey: pk });
const parent = (size = 'longInteger') => t('T', [key(size), f('Nom', 'shortText')]);
const child = t('C', [f('Id', 'autoNumber'), f('Ref', 'number', { numberSize: 'longInteger' }), f('Info', 'shortText')]);
const rel = (cascadeUpdate: boolean): Relation => ({ name: '', parentTable: 'T', parentFields: ['Code'], childTable: 'C', childFields: ['Ref'], enforce: true, cascadeUpdate, cascadeDelete: false, joinType: 1 });
const rows = (sql: string) => db.prepare(sql).all() as Record<string, number | string>[];
const rid = (code: number) => (db.prepare('SELECT rowid AS r FROM T WHERE Code = ?').get(code) as { r: number }).r;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckc-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
});
afterEach(() => { try { db.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true }); });

describe('rowidAlias', () => {
  it.each([['longInteger', 'Code'], ['integer', 'Code'], ['byte', 'Code'], ['double', undefined], ['decimal', undefined]])('%s key', (size, alias) => {
    createTable(db, parent(size));
    expect(rowidAlias(db, tableDesign(db, 'T'))).toBe(alias);
  });
  it('an AutoNumber key and a table without primary key', () => {
    createTable(db, child);
    expect(rowidAlias(db, tableDesign(db, 'C'))).toBe('Id');
    createTable(db, t('N', [f('A', 'shortText')]));
    expect(rowidAlias(db, tableDesign(db, 'N'))).toBeUndefined();
  });
});

it('INTEGER PRIMARY KEY DESC is not a rowid alias', () => {
  db.exec('CREATE TABLE "D" ("Code" INTEGER PRIMARY KEY DESC, "Nom" TEXT)');
  db.exec('CREATE TABLE "E" ("Code" INTEGER, "Nom" TEXT, PRIMARY KEY ("Code" DESC))');
  db.exec('CREATE TABLE "F" ("Code" INTEGER PRIMARY KEY, "Nom" TEXT)');
  const d = (n: string) => ({ name: n, fields: [] }) as never;
  expect([rowidAlias(db, d('D')), rowidAlias(db, d('E')), rowidAlias(db, d('F'))]).toEqual([undefined, 'Code', 'Code']);
});

describe('changing the key of a record whose key is the rowid', () => {
  beforeEach(() => {
    createTable(db, parent());
    db.exec("INSERT INTO T (Code, Nom) VALUES (1,'a'),(2,'b')");
  });
  it.each(['longInteger', 'integer', 'byte'])('the key changes and the result carries the new rowid (%s)', async (size) => {
    db.exec('DROP TABLE T'); createTable(db, parent(size)); db.exec("INSERT INTO T (Code, Nom) VALUES (1,'a'),(2,'b')");
    const r = await updateRow(db, tableDesign(db, 'T'), rid(1), { Code: 10 }, fr);
    expect(r).toEqual({ ok: true, rowid: 10, values: [10, 'a'] });
    expect(rows('SELECT rowid AS r, Code FROM T ORDER BY Code')).toEqual([{ r: 2, Code: 2 }, { r: 10, Code: 10 }]);
  });
  it('a duplicate is refused and nothing moves', async () => {
    expect(await updateRow(db, tableDesign(db, 'T'), 1, { Code: 2 }, fr)).toEqual({ ok: false, errors: [{ field: 'Code', code: 'duplicate' }] });
    expect(rows('SELECT Code FROM T ORDER BY Code')).toEqual([{ Code: 1 }, { Code: 2 }]);
  });
  it('a swap in three steps keeps every row on its own record', async () => {
    db.exec("INSERT INTO T (Code, Nom) VALUES (100,'c')");
    const d = tableDesign(db, 'T');
    let r = await updateRow(db, d, 1, { Code: 101 }, fr);   // a (1) -> 101
    expect(r).toMatchObject({ ok: true, rowid: 101 });
    r = await updateRow(db, d, 2, { Code: 1 }, fr);         // b (2) -> 1
    expect(r).toMatchObject({ ok: true, rowid: 1, values: [1, 'b'] });
    r = await updateRow(db, d, 101, { Code: 2 }, fr);       // a (101) -> 2
    expect(r).toMatchObject({ ok: true, rowid: 2, values: [2, 'a'] });
    expect(rows('SELECT Code, Nom FROM T ORDER BY Code')).toEqual([{ Code: 1, Nom: 'b' }, { Code: 2, Nom: 'a' }, { Code: 100, Nom: 'c' }]);
  });
  it('a conflict check on the old row still works, then the write moves the row', async () => {
    const r = await updateRow(db, tableDesign(db, 'T'), 1, { Code: 5 }, fr, undefined, { expected: { Code: 1, Nom: 'a' } });
    expect(r).toMatchObject({ ok: true, rowid: 5 });
  });
  it('related records follow with cascade updates, and block without', async () => {
    createTable(db, child);
    expect(saveRelation(db, rel(true), null, fr).ok).toBe(true);
    db.exec('INSERT INTO C (Ref, Info) VALUES (1,\'x\'),(2,\'y\')');
    expect(await updateRow(db, tableDesign(db, 'T'), 1, { Code: 10 }, fr)).toMatchObject({ ok: true, rowid: 10 });
    expect(rows('SELECT Ref, Info FROM C ORDER BY Id')).toEqual([{ Ref: 10, Info: 'x' }, { Ref: 2, Info: 'y' }]);
  });
  it('related records refuse the change without cascade', async () => {
    createTable(db, child);
    expect(saveRelation(db, rel(false), null, fr).ok).toBe(true);
    db.exec('INSERT INTO C (Ref, Info) VALUES (1,\'x\')');
    const r = await updateRow(db, tableDesign(db, 'T'), 1, { Code: 10 }, fr);
    expect(r).toMatchObject({ ok: false, errors: [{ field: 'Code', code: 'related', table: 'C' }] });
    expect(rows('SELECT Code FROM T ORDER BY Code')).toEqual([{ Code: 1 }, { Code: 2 }]);
  });
  it('a child whose own key is its foreign key is renumbered by the cascade: the result names it, old and new', async () => {
    db.exec('CREATE TABLE "D" ("Ref" INTEGER PRIMARY KEY, "Info" TEXT, FOREIGN KEY ("Ref") REFERENCES "T" ("Code") ON UPDATE CASCADE)');
    db.exec('CREATE TABLE "E" ("Ref" INTEGER PRIMARY KEY, FOREIGN KEY ("Ref") REFERENCES "D" ("Ref") ON UPDATE CASCADE)');
    db.exec('CREATE TABLE "N" ("Ref" INTEGER PRIMARY KEY, FOREIGN KEY ("Ref") REFERENCES "T" ("Code") ON UPDATE NO ACTION)');   // no cascade: nothing to say
    db.exec("INSERT INTO D VALUES (1,'x'); INSERT INTO E VALUES (1)");
    expect(await updateRow(db, tableDesign(db, 'T'), 1, { Code: 10 }, fr)).toMatchObject({ ok: true, rowid: 10, renumbered: [{ table: 'D', old: 1, to: 10 }, { table: 'E', old: 1, to: 10 }] });
    expect(await updateRow(db, tableDesign(db, 'T'), 2, { Nom: 'z' }, fr)).not.toHaveProperty('renumbered');
  });
});
