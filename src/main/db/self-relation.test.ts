// A relation of a table with itself (Employees.ReportsTo -> Employees.ID). Every behaviour below was read from DAO (DAO.DBEngine.120, 2026-12-08).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Relation } from '../../shared/api';
import { f, t } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';
import { createBaseFile, openBaseFile } from './file-format';
import { alterTable } from './alter';
import { createTable, renameTable, tableDesign, dropTable } from './schema';
import { deleteRows, deleteRowsWithMacros, insertRow, updateRow } from './write-layer';
import { setDataMacros } from './schema';
import type { DataMacros } from '../../shared/macro/data-macro';
import { deleteRelation, listRelations, saveRelation } from './relations';

const fr = localeInfo('fr-FR');
const now = () => new Date(2026, 9, 22);
let dir: string;
let db: DatabaseSync;
const int = { numberSize: 'longInteger' as const };
const emp = t('Emp', [f('ID', 'number', { ...int, primaryKey: true }), f('Name', 'shortText'), f('ReportsTo', 'number', int)]);
const rel: Relation = { name: '', parentTable: 'Emp', parentFields: ['ID'], childTable: 'Emp', childFields: ['ReportsTo'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 };
const add = (id: number, name: string, boss: number | null) => insertRow(db, tableDesign(db, 'Emp'), { ID: String(id), Name: name, ReportsTo: boss === null ? '' : String(boss) }, fr, now);
const rows = () => (db.prepare('SELECT ID, ReportsTo FROM "Emp" ORDER BY ID').all() as { ID: number; ReportsTo: number | null }[]).map((r) => `${r.ID}>${r.ReportsTo ?? ''}`);
const rowid = (id: number) => Number((db.prepare('SELECT rowid AS r FROM "Emp" WHERE ID = ?').get(id) as { r: number }).r);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcself-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, emp);
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('creating', () => {
  it('a table can be related to itself, with or without integrity; the default name is EmpEmp', () => {
    expect(saveRelation(db, { ...rel, enforce: false }, null, fr)).toMatchObject({ ok: true, relation: { name: 'EmpEmp', parentTable: 'Emp', childTable: 'Emp' } });
    expect(saveRelation(db, { ...rel, name: 'Boss', enforce: true }, 'EmpEmp', fr)).toMatchObject({ ok: true });
    expect(listRelations(db).map((r) => [r.name, r.enforce])).toEqual([['Boss', true]]);
  });
  it('the key of the table and a second field of it each take a relation; the same fields twice are refused', () => {
    expect(saveRelation(db, rel, null, fr)).toMatchObject({ ok: true });
    expect(saveRelation(db, rel, null, fr)).toMatchObject({ ok: false, reason: 'duplicate' });
    // the exchanged pair would be a cycle of keys through two relations
    expect(saveRelation(db, { ...rel, parentFields: ['ReportsTo'], childFields: ['ID'] }, null, fr)).toMatchObject({ ok: false });
  });
  it('refused over data that breaks it (DAO: the record that is required in Emp), accepted when every record is its own or a present parent', async () => {
    await add(1, 'a', 2);
    expect(saveRelation(db, rel, null, fr)).toMatchObject({ ok: false, reason: 'violations', rows: 1 });
    await add(2, 'b', null);
    expect(saveRelation(db, rel, null, fr)).toMatchObject({ ok: true });
  });
});

describe('integrity (no cascade)', () => {
  beforeEach(() => { expect(saveRelation(db, rel, null, fr)).toMatchObject({ ok: true }); });
  it('a child needs its parent; a record may be its own parent; a child never comes before its parent', async () => {
    expect((await add(1, 'boss', null)).ok).toBe(true);
    expect((await add(2, 'a', 1)).ok).toBe(true);
    expect((await add(3, 'b', 99)).ok).toBe(false);
    expect((await add(4, 'self', 4)).ok).toBe(true);
    expect((await add(5, 'c', 6)).ok).toBe(false);   // DAO: refused until 6 exists
    expect((await add(6, 'd', 1)).ok).toBe(true);
    expect(rows()).toEqual(['1>', '2>1', '4>4', '6>1']);
  });
  it('a parent with children cannot be deleted or change its key; a leaf and an own-parent record can go', async () => {
    await add(1, 'boss', null); await add(2, 'a', 1); await add(4, 'self', 4);
    expect(deleteRows(db, 'Emp', [rowid(1)])).toMatchObject({ ok: false });
    expect((await updateRow(db, tableDesign(db, 'Emp'), rowid(1), { ID: '10' }, fr, now)).ok).toBe(false);
    expect((await updateRow(db, tableDesign(db, 'Emp'), rowid(2), { ReportsTo: '77' }, fr, now)).ok).toBe(false);
    expect(deleteRows(db, 'Emp', [rowid(2)])).toMatchObject({ ok: true });
    expect(deleteRows(db, 'Emp', [rowid(4)])).toMatchObject({ ok: true });
    expect(rows()).toEqual(['1>']);
  });
  it('a record can be made its own parent', async () => {
    await add(6, 'd', null);
    expect((await updateRow(db, tableDesign(db, 'Emp'), rowid(6), { ReportsTo: '6' }, fr, now)).ok).toBe(true);
    expect(rows()).toEqual(['6>6']);
  });
});

describe('cascades', () => {
  beforeEach(async () => {
    expect(saveRelation(db, { ...rel, cascadeUpdate: true, cascadeDelete: true }, null, fr)).toMatchObject({ ok: true });
    await add(1, 'boss', null); await add(2, 'a', 1); await add(3, 'b', 2); await add(4, 'c', 3); await add(5, 'x', 1); await add(6, 'self', 6);
  });
  it('cascade update: the children follow the key, a record that is its own parent too', async () => {
    expect((await updateRow(db, tableDesign(db, 'Emp'), rowid(1), { ID: '100' }, fr, now)).ok).toBe(true);
    expect(rows()).toEqual(['2>100', '3>2', '4>3', '5>100', '6>6', '100>']);
    expect((await updateRow(db, tableDesign(db, 'Emp'), rowid(6), { ID: '60' }, fr, now)).ok).toBe(true);
    expect(rows()).toContain('60>60');
  });
  it('cascade delete: every level below goes; the record that is its own parent can be deleted', () => {
    expect(deleteRows(db, 'Emp', [rowid(2)])).toMatchObject({ ok: true });
    expect(rows()).toEqual(['1>', '5>1', '6>6']);
    expect(deleteRows(db, 'Emp', [rowid(6)])).toMatchObject({ ok: true });
    expect(rows()).toEqual(['1>', '5>1']);
  });
  it('a cycle (A -> B -> A) is deleted whole', async () => {
    await updateRow(db, tableDesign(db, 'Emp'), rowid(1), { ReportsTo: '5' }, fr, now);   // 1 reports to 5, 5 to 1
    expect(deleteRows(db, 'Emp', [rowid(5)])).toMatchObject({ ok: true });
    expect(rows()).toEqual(['6>6']);
  });
});

describe('only one cascade', () => {
  it('cascade update only: the parent cannot be deleted; cascade delete only: its key cannot change (DAO)', async () => {
    expect(saveRelation(db, { ...rel, cascadeUpdate: true }, null, fr)).toMatchObject({ ok: true });
    await add(1, 'boss', null); await add(2, 'a', 1);
    expect(deleteRows(db, 'Emp', [rowid(1)])).toMatchObject({ ok: false });
    expect(saveRelation(db, { ...rel, cascadeUpdate: false, cascadeDelete: true }, 'EmpEmp', fr)).toMatchObject({ ok: true });
    expect((await updateRow(db, tableDesign(db, 'Emp'), rowid(1), { ID: '9' }, fr, now)).ok).toBe(false);
  });
});

describe('design changes with the relation in place', () => {
  beforeEach(async () => {
    expect(saveRelation(db, { ...rel, cascadeDelete: true }, null, fr)).toMatchObject({ ok: true });
    await add(1, 'boss', null); await add(2, 'a', 1);
  });
  it('the table is renamed, the relation follows on both ends and the data stays', () => {
    renameTable(db, 'Emp', 'Staff');
    expect(listRelations(db)).toMatchObject([{ parentTable: 'Staff', childTable: 'Staff', parentFields: ['ID'], childFields: ['ReportsTo'], cascadeDelete: true }]);
    expect(db.prepare('SELECT count(*) AS n FROM "Staff"').get()).toEqual({ n: 2 });
    const r = deleteRows(db, 'Staff', [Number((db.prepare('SELECT rowid AS r FROM "Staff" WHERE ID = 1').get() as { r: number }).r)]);
    expect(r).toMatchObject({ ok: true });
    expect(db.prepare('SELECT count(*) AS n FROM "Staff"').get()).toEqual({ n: 0 });
  });
  it('a field of the relation cannot be renamed or deleted while the relation holds it (the relation goes first, as for any other)', async () => {
    const d = tableDesign(db, 'Emp');
    const renamed = { ...d, fields: d.fields.map((x) => ({ ...x, name: x.name === 'ReportsTo' ? 'Boss' : x.name })) };
    expect(await alterTable(db, 'Emp', renamed, d.fields.map((x) => ({ name: x.name === 'ReportsTo' ? 'Boss' : x.name, sourceName: x.name })), { allowDataLoss: false, info: fr }))
      .toMatchObject({ ok: false, reason: 'relationField', relation: 'EmpEmp' });
    const without = { ...d, fields: d.fields.filter((x) => x.name !== 'ReportsTo') };
    expect(await alterTable(db, 'Emp', without, without.fields.map((x) => ({ name: x.name, sourceName: x.name })), { allowDataLoss: true, info: fr }))
      .toMatchObject({ ok: false, reason: 'relationField' });
    expect(listRelations(db)).toHaveLength(1);
    // another field of the table can still change (the table is rebuilt with its key on itself)
    const other = { ...d, fields: d.fields.map((x) => ({ ...x, name: x.name === 'Name' ? 'Label' : x.name })) };
    expect(await alterTable(db, 'Emp', other, d.fields.map((x) => ({ name: x.name === 'Name' ? 'Label' : x.name, sourceName: x.name })), { allowDataLoss: false, info: fr })).toMatchObject({ ok: true });
    expect(rows()).toEqual(['1>', '2>1']);
    expect(deleteRows(db, 'Emp', [rowid(1)])).toMatchObject({ ok: true });   // the cascade survived the rebuild
    expect(rows()).toEqual([]);
  });
  it('deleting the relation keeps the rows and frees the key', async () => {
    expect(deleteRelation(db, 'EmpEmp', fr)).toEqual({ ok: true });
    expect((await add(3, 'z', 99)).ok).toBe(true);
    expect(rows()).toEqual(['1>', '2>1', '3>99']);
  });
  it('the table is not dropped while it holds the relation (as Access: the relations go first)', () => {
    expect(dropTable(db, 'Emp')).toEqual({ ok: false, reason: 'hasRelations' });
    expect(deleteRelation(db, 'EmpEmp', fr)).toEqual({ ok: true });
    expect(dropTable(db, 'Emp')).toEqual({ ok: true });
  });
});

describe('a table related to itself, beyond one level', () => {
  const tx = t('Tree', [f('Code', 'shortText', { size: 20, primaryKey: true }), f('Up', 'shortText', { size: 20 })]);
  it('text keys: a cascade delete releases the keys of every level (a key is free again at once, case-blind as Access)', async () => {
    createTable(db, tx);
    expect(saveRelation(db, { name: '', parentTable: 'Tree', parentFields: ['Code'], childTable: 'Tree', childFields: ['Up'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, fr)).toMatchObject({ ok: true });
    const ins = (c: string, u: string | null) => insertRow(db, tableDesign(db, 'Tree'), { Code: c, Up: u }, fr, now);
    for (const [c, u] of [['a', null], ['b', 'a'], ['c', 'b'], ['d', 'c']] as const) expect(await ins(c, u)).toMatchObject({ ok: true });
    const rid = (c: string) => Number((db.prepare('SELECT rowid AS r FROM "Tree" WHERE Code = ?').get(c) as { r: number }).r);
    expect(deleteRows(db, 'Tree', [rid('b')])).toMatchObject({ ok: true });
    expect(db.prepare('SELECT count(*) AS n FROM "Tree"').get()).toEqual({ n: 1 });
    for (const c of ['B', 'c', 'D']) expect((await ins(c, 'a')).ok).toBe(true);
  });
  it('data macros: a record that is its own parent, or a cycle, runs its delete events once', async () => {
    const dm = { events: { afterDelete: { formatVersion: '1.0', items: [{ k: 'action', action: 'CreateRecord', args: { TableName: 'Log', Values: 'Texte = "d"' } }] } } } as unknown as DataMacros;
    createTable(db, t('Log', [f('Id', 'autoNumber'), f('Texte', 'shortText', { size: 10 })]));
    expect(saveRelation(db, { ...rel, cascadeDelete: true }, null, fr)).toMatchObject({ ok: true });
    expect(setDataMacros(db, 'Emp', dm)).toBe(true);
    await add(1, 'a', null); await add(2, 'b', 1); await add(3, 'c', 3); await add(4, 'x', 5 > 9 ? 1 : null);
    await updateRow(db, tableDesign(db, 'Emp'), rowid(1), { ReportsTo: '2' }, fr, now);   // 1 <-> 2
    expect(await deleteRowsWithMacros(db, tableDesign(db, 'Emp'), [rowid(1), rowid(3)], fr, now)).toMatchObject({ ok: true });
    expect(rows()).toEqual(['4>']);
    expect((db.prepare('SELECT count(*) AS n FROM Log').get() as { n: number }).n).toBe(3);   // 1, 2 and 3: once each
  });
});
