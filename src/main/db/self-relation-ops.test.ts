// A table related to itself through the operations around the engine: copy, append, compact, repair (Access: a copy never carries the relations).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session, type SessionDeps } from '../session';
import type { RiskProbe } from './location-risk';
import { listRelations } from './relations';
import { f, t } from '../../shared/test-fixtures';

let dir: string;
let s: Session;
const probe: RiskProbe = { platform: 'linux', env: {}, homedir: '/home/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const int = { numberSize: 'longInteger' as const };
const emp = t('Emp', [f('ID', 'number', { ...int, primaryKey: true }), f('Name', 'shortText'), f('Boss', 'number', int)]);
const ids = async (n: string) => (await s.page(n, { offset: 0, limit: 50, filter: [] })).rows.map((r) => `${r.values[0]}>${r.values[2] ?? ''}`);

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcselfops-'));
  s = Session.create(path.join(dir, 'b.basecraft'), deps);
  await s.saveTable({ originalName: null, design: emp, mapping: [], allowDataLoss: false });
  await s.insert('Emp', { ID: 1, Name: 'a', Boss: 1 });
  await s.insert('Emp', { ID: 2, Name: 'b', Boss: 1 });
  expect((s.saveRelation({ name: '', parentTable: 'Emp', parentFields: ['ID'], childTable: 'Emp', childFields: ['Boss'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 }, null)).ok).toBe(true);
});
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('a table related to itself', () => {
  it('a copy of the table (structure and data) carries the rows, not the relation: it is free, as in Access', async () => {
    expect(s.copyTable('Emp', 'Emp2')).toEqual({ ok: true });
    expect(await ids('Emp2')).toEqual(['1>1', '2>1']);
    expect(s.listRelations().map((r) => r.name)).toEqual(['EmpEmp']);
    expect(await s.delete('Emp2', [1])).toMatchObject({ ok: true }); // the copy has no relation: a parent with children goes
    expect(await s.delete('Emp', [1])).toMatchObject({ ok: false, reason: 'related' }); // the original keeps refusing it
  });
  it('compact keeps the relation, its integrity and the rows', async () => {
    const r = await s.compact();
    expect(r.ok).toBe(true);
    expect(s.listRelations().map((x) => [x.name, x.parentTable, x.childTable, x.enforce])).toEqual([['EmpEmp', 'Emp', 'Emp', true]]);
    expect(await ids('Emp')).toEqual(['1>1', '2>1']);
    expect(await s.insert('Emp', { ID: 3, Name: 'c', Boss: 9 })).toMatchObject({ ok: false }); // no such parent: still refused after the compact
  });
});

describe('paste and its undo in a table related to itself', () => {
  it('a paste writes in order: a record whose parent comes later is refused, the others are written; undoing it deletes the batch, whichever order', async () => {
    const r = await s.insertMany('Emp', [{ ID: 4, Name: 'd', Boss: 3 }, { ID: 3, Name: 'c', Boss: 3 }, { ID: 5, Name: 'e', Boss: 3 }, { ID: 6, Name: 'f', Boss: 5 }]);
    expect(r.map((x) => x.ok)).toEqual([false, true, true, true]);
    const rows = (await s.page('Emp', { offset: 0, limit: 50, filter: [] })).rows;
    const rowidOf = (id: number) => rows.find((x) => x.values[0] === id)!.rowid;
    // Undo Saved Record: every record of the paste in one delete, parents and their children together
    const del = await s.delete('Emp', [rowidOf(3), rowidOf(5), rowidOf(6)]);
    expect(del).toMatchObject({ ok: true, count: 3 });
    expect(await ids('Emp')).toEqual(['1>1', '2>1']);
  });
});

describe('repair of a base holding a table related to itself', () => {
  it('keeps the relation and its integrity, rows with their own parent and a child stored before its parent included, and tells no orphan', async () => {
    const file = path.join(dir, 'b.basecraft');
    s.close();
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(file);
    raw.exec('PRAGMA foreign_keys=OFF');
    raw.prepare('DELETE FROM "Emp"').run();
    raw.exec(`INSERT INTO "Emp" (ID, Name, Boss) VALUES (5, 'child first', 6), (6, 'own parent', 6)`); // stored child before parent: only a check at the end passes it
    raw.close();
    const { repairBase } = await import('./repair');
    const out = path.join(dir, 'fixed.basecraft');
    const r = await repairBase(file, { target: out });
    expect(JSON.stringify(r)).not.toMatch(/orphans/);
    const { openBaseFile } = await import('./file-format');
    const db = openBaseFile(out, 'readOnly', '0.0.0').db;
    expect(db.prepare('SELECT ID, Boss FROM "Emp" ORDER BY rowid').all().map((x) => `${(x as { ID: number }).ID}>${(x as { Boss: number }).Boss}`)).toEqual(['5>6', '6>6']);
    expect(listRelations(db).map((x) => [x.parentTable, x.childTable, x.enforce])).toEqual([['Emp', 'Emp', true]]);
    expect(db.prepare("SELECT \"table\" AS t, \"to\" AS k FROM pragma_foreign_key_list('Emp')").all()).toEqual([{ t: 'Emp', k: 'ID' }]); // the real key is still there
    db.close();
  });
});
