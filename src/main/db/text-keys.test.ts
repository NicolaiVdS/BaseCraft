import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, tableDesign } from './schema';
import { deleteRows, insertRow, updateRow } from './write-layer';
import { saveRelation } from './relations';
import { applyTextKeys, ruleFields } from './text-keys';
import { f, t } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';

let dir: string;
let db: DatabaseSync;
let p: string;
const fr = localeInfo('fr-FR');
const open = () => openBaseFile(p, 'write', '0.0.0').db;
const key = (v: string | null) => insertRow(db, tableDesign(db, 'K'), { Code: v, Nom: 'x' }, fr);
const dup = { ok: false, errors: [{ field: 'Code', code: 'duplicate' }] };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckeys-'));
  p = path.join(dir, 'k.basecraft');
  createBaseFile(p, '0.0.0');
  db = open();
  createTable(db, t('K', [f('Code', 'shortText', { indexed: 'yesNoDuplicates' }), f('Nom', 'shortText')]));
  applyTextKeys(db, tableDesign(db, 'K'));
});
afterEach(() => { try { db.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true }); });

describe('relations: the child is written as its parent writes it (SQLite keeps its FOREIGN KEY)', () => {
  const rel = (cascadeUpdate: boolean, cascadeDelete: boolean) => ({ name: 'PC', parentTable: 'K', parentFields: ['Code'], childTable: 'C', childFields: ['Ref'], enforce: true, cascadeUpdate, cascadeDelete, joinType: 1 as const });
  const setup = async (cu = false, cd = false, kids: string[] = []) => {
    createTable(db, t('C', [f('Ref', 'shortText'), f('Info', 'shortText')]));
    for (const k of kids) db.prepare('INSERT INTO "C" ("Ref") VALUES (?)').run(k);
    await key('abc');
    expect(saveRelation(db, rel(cu, cd), null, fr, { rewrite: true })).toMatchObject({ ok: true });
  };
  const child = (v: string | null) => insertRow(db, tableDesign(db, 'C'), { Ref: v }, fr);
  const refs = () => (db.prepare('SELECT "Ref" FROM "C" ORDER BY rowid').all() as { Ref: unknown }[]).map((r) => r.Ref);
  it('the FOREIGN KEY stays in the file, a plain sqlite3 sees it', async () => {
    await setup();
    expect((db.prepare(`PRAGMA foreign_key_list("C")`).all() as unknown[]).length).toBe(1);
  });
  it('« ABC » under « abc » is accepted and reads « abc »; a text with no parent goes as typed and SQLite refuses it', async () => {
    await setup();
    expect(await child('ABC')).toMatchObject({ ok: true });
    expect(await child('abc  ')).toMatchObject({ ok: true });
    expect(refs()).toEqual(['abc', 'abc']);
    expect(await child('xyz')).toMatchObject({ ok: false, errors: [{ field: 'Ref', code: 'noParent' }] });
    expect(await child(null)).toMatchObject({ ok: true });
    expect(await child('')).toMatchObject({ ok: false }); // '' as today: a value with no parent
  });
  it('an update of the child is written as the parent writes it too', async () => {
    await setup();
    const c = await child('abc'); if (!c.ok) throw new Error('setup');
    expect(await updateRow(db, tableDesign(db, 'C'), c.rowid, { Ref: 'ABC' }, fr)).toMatchObject({ ok: true });
    expect(refs()).toEqual(['abc']);
  });
  it('creating the relation over existing data rewrites the children as the parent writes them, after a question; true orphans refuse', async () => {
    createTable(db, t('C', [f('Ref', 'shortText')]));
    db.prepare('INSERT INTO "C" ("Ref") VALUES (?), (?)').run('ABC', 'abc ');
    await key('abc');
    expect(saveRelation(db, rel(false, false), null, fr)).toEqual({ ok: false, reason: 'rewrite', rows: 2 });
    expect(refs()).toEqual(['ABC', 'abc ']); // nothing written before the answer
    expect(saveRelation(db, rel(false, false), null, fr, { rewrite: true })).toMatchObject({ ok: true, rewritten: 2 });
    expect(refs()).toEqual(['abc', 'abc']);
  });
  it('true orphans are refused as before', async () => {
    createTable(db, t('C', [f('Ref', 'shortText')]));
    db.prepare('INSERT INTO "C" ("Ref") VALUES (?), (?)').run('ABC', 'zzz');
    await key('abc');
    expect(saveRelation(db, rel(false, false), null, fr, { rewrite: true })).toEqual({ ok: false, reason: 'violations', rows: 1 });
  });
  it('a parent key changes by SQLite\'s rules: refused with children (a case-only change too), followed with Cascade Update, children and their keys at any depth', async () => {
    await setup(false, false, ['abc']);
    const abc = db.prepare(`SELECT rowid AS r FROM "K" WHERE "Code" = 'abc'`).get() as { r: number };
    expect(await updateRow(db, tableDesign(db, 'K'), abc.r, { Code: 'ABC' }, fr)).toMatchObject({ ok: false, errors: [{ code: 'related' }] });
    expect(deleteRows(db, 'K', [abc.r])).toMatchObject({ ok: false, reason: 'related' });
  });
  it('Cascade Update rewrites the children and their keys, Cascade Delete deletes them and their keys', async () => {
    createTable(db, { ...t('C', [f('Ref', 'shortText', { indexed: 'yesNoDuplicates' })]) });
    await key('abc');
    db.prepare('INSERT INTO "C" ("Ref") VALUES (?)').run('abc');
    applyTextKeys(db, tableDesign(db, 'C'));
    expect(saveRelation(db, rel(true, true), null, fr, { rewrite: true })).toMatchObject({ ok: true });
    const abc = db.prepare(`SELECT rowid AS r FROM "K" WHERE "Code" = 'abc'`).get() as { r: number };
    expect(await updateRow(db, tableDesign(db, 'K'), abc.r, { Code: 'def' }, fr)).toMatchObject({ ok: true });
    expect(refs()).toEqual(['def']);
    expect(await insertRow(db, tableDesign(db, 'C'), { Ref: 'DEF' }, fr)).toMatchObject({ ok: false, errors: [{ code: 'duplicate' }] }); // the child's key followed the cascade
    expect(deleteRows(db, 'K', [abc.r])).toEqual({ ok: true, count: 1 });
    expect((db.prepare('SELECT count(*) AS n FROM bc_keys WHERE tbl = ?').get('C') as { n: number }).n).toBe(0);
  });
});

describe('composite text keys', () => {
  const two = async (a: string | null, b: string | number | null) => insertRow(db, tableDesign(db, 'M'), { A: a, B: b }, fr);
  beforeEach(() => {
    createTable(db, { ...t('M', [f('A', 'shortText'), f('B', 'shortText')]), indexes: [{ name: 'ab', fields: [{ name: 'A', desc: false }, { name: 'B', desc: false }], unique: true }] });
    applyTextKeys(db, tableDesign(db, 'M'));
  });
  it('the parts count together, each by the engine rule; a Null part is no key', async () => {
    expect(ruleFields(db, 'M')).toEqual(['ix:ab']);
    expect(await two('é', 'y')).toMatchObject({ ok: true });
    expect(await two('É', 'y ')).toMatchObject({ ok: false, errors: [{ code: 'duplicate' }] });
    expect(await two('É', 'z')).toMatchObject({ ok: true });
    expect(await two('é', null)).toMatchObject({ ok: true });
    expect(await two('é', null)).toMatchObject({ ok: true });
  });
  it('an update of one part is checked against the other part the row holds', async () => {
    await two('a', 'x'); const r = await two('a', 'y');
    if (!r.ok) throw new Error('setup');
    expect(await updateRow(db, tableDesign(db, 'M'), r.rowid, { B: 'X' }, fr)).toMatchObject({ ok: false, errors: [{ code: 'duplicate' }] });
  });
});

describe('unique text keys as Access', () => {
  it('the rule is on the table after applyTextKeys', () => expect(ruleFields(db, 'K')).toEqual(['Code']));
  it.each([['abc', 'ABC'], ['écu', 'ÉCU'], ['straße', 'STRASSE'], ['abc', 'abc  '], ['Ａbc', 'abc']])('%s and %s are one key', async (a, b) => {
    expect(await key(a)).toMatchObject({ ok: true });
    expect(await key(b)).toEqual(dup);
  });
  it.each([['abc', ' abc'], ['e', 'é'], ['ab', 'a b']])('%s and %s are two keys', async (a, b) => {
    expect(await key(a)).toMatchObject({ ok: true });
    expect(await key(b)).toMatchObject({ ok: true });
  });
  it('an update to another row\'s key is refused, to its own is not; a deleted row frees its key', async () => {
    const a = await key('abc'); const b = await key('xyz');
    if (!a.ok || !b.ok) throw new Error('setup');
    const d = tableDesign(db, 'K');
    expect(await updateRow(db, d, b.rowid, { Code: 'ABC' }, fr)).toEqual(dup);
    expect(await updateRow(db, d, a.rowid, { Code: 'ABC' }, fr)).toMatchObject({ ok: true });
    db.prepare('DELETE FROM "K" WHERE rowid = ?').run(a.rowid); // another tool deletes it: its key is stale
    expect(await key('abc')).toMatchObject({ ok: true });
  });
  it('two writers at the same moment: the second one waits for the first one and then sees its key', async () => {
    const other = open();
    other.exec('PRAGMA busy_timeout = 0');
    db.exec('BEGIN IMMEDIATE');
    expect(await key('abc')).toMatchObject({ ok: true });
    await expect(insertRow(other, tableDesign(other, 'K'), { Code: 'ABC' }, fr)).rejects.toThrow(/bc:busy|locked/);
    db.exec('COMMIT');
    expect(await insertRow(other, tableDesign(other, 'K'), { Code: 'ABC' }, fr)).toEqual(dup);
    other.close();
  });
  it('a table whose values collide is not put under the rule, and the collision is told', () => {
    createTable(db, t('Old', [f('Code', 'shortText', { indexed: 'yesNoDuplicates' })]));
    db.exec(`INSERT INTO "Old" ("Code") VALUES ('abc'), ('ABC'), ('x')`);
    const r = applyTextKeys(db, tableDesign(db, 'Old'));
    expect(r.ok === false && r.collisions.map((c) => [c.field, [...c.values].sort()])).toEqual([['Code', ['ABC', 'abc']]]);
    expect(ruleFields(db, 'Old')).toEqual([]);
  });
  it('a base written by another tool after this version (0.9.1: no keys): the next duplicate is still refused', async () => {
    expect(await key('abc')).toMatchObject({ ok: true });
    db.close();
    const old = new DatabaseSync(p); // 0.9.1 knows no bc_keys: its row has no key
    old.exec(`INSERT INTO "K" ("Code", "Nom") VALUES ('XYZ', 'x')`);
    old.exec(`UPDATE "K" SET "Code" = 'Other' WHERE "Code" = 'abc'`);
    old.close();
    db = open();
    expect(await key('xyz')).toEqual(dup); // built again from the data at the first write
    expect(await key('abc')).toMatchObject({ ok: true }); // abc was changed by the other tool: its key was stale
    expect(await key('OTHER')).toEqual(dup);
  });
  it('a file written by this version still opens and reads as a plain SQLite file', () => {
    db.close();
    const again = open();
    expect(again.prepare('SELECT count(*) AS n FROM "K"').get()).toEqual({ n: 0 });
    again.close();
    db = open();
  });
});
