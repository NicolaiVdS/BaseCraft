// A row of an outer join with no record of the key table is edited as Access does (DAO.DBEngine.120, 2026-12-09, lj1/lj2/lj3 scripts): a field of a table the row has
// is written; a field of the key table makes its record, linked to the records the row has (defaults kept, Required enforced, a typed link must be the parent's);
// refused when a table between has no record (a key table below an absent table), or the absent table is a "one" table.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable } from '../db/schema';
import { Session } from '../session';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/x', windowsDriveType: () => 3 };
const int = { numberSize: 'longInteger' as const };
let dir: string;
let session: Session;
let db: DatabaseSync;
const rowsOf = (sql: string) => (db.prepare(sql).all() as Record<string, unknown>[]).map((r) => Object.values(r).join('/')).join(' ; ');

const J = 'SELECT A.ID, A.x, B.ID AS bid, B.AID, B.y, B.z FROM A LEFT JOIN B ON A.ID = B.AID ORDER BY A.ID, B.ID';
const page = (sql: string) => session.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 50 });
const save = (sql: string, rowid: number | string | null, values: Record<string, string | number | null>) => session.saveSource({ kind: 'sql', sql }, { rowid, values });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcjwo-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('A', [f('ID', 'number', { ...int, primaryKey: true }), f('x', 'number', int), f('t', 'shortText')]));
  createTable(db, t('B', [f('ID', 'autoNumber'), f('AID', 'number', int), f('y', 'number', { ...int, defaultValue: '5' }), f('z', 'shortText')]));
  createTable(db, t('C', [f('ID', 'autoNumber'), f('BID', 'number', int), f('w', 'number', int)]));
  db.exec("INSERT INTO A VALUES (1, 1, 'a1'), (2, 2, 'a2'), (3, 3, 'a3'); INSERT INTO B (AID, y, z) VALUES (1, 10, 'b1'), (1, 11, 'b2'), (9, 99, 'orph'); INSERT INTO C (BID, w) VALUES (1, 100)");
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('a row of a left join without its key record', () => {
  it('is told by the record it has, the others by their key record', async () => {
    const p = await page(J);
    expect(p.rowids).toEqual([1, 2, '~1:2', '~1:3']);
  });
  it('a field of the "one" table is written', async () => {
    expect(await save(J, '~1:2', { x: 22 })).toMatchObject({ ok: true, rowid: '~1:2', values: { x: 22, bid: null } });
    expect(rowsOf('SELECT ID, x FROM A ORDER BY ID')).toBe('1/1 ; 2/22 ; 3/3');
    expect(db.prepare('SELECT count(*) AS n FROM B').get()).toEqual({ n: 3 });
  });
  it('a field of the key table makes its record, linked, the default kept', async () => {
    const r = await save(J, '~1:2', { z: 'new' });
    expect(r).toMatchObject({ ok: true, values: { AID: 2, y: 5, z: 'new' } });
    expect(typeof (r as { rowid: unknown }).rowid).toBe('number');
    expect(rowsOf('SELECT ID, AID, y, z FROM B ORDER BY ID')).toBe('1/1/10/b1 ; 2/1/11/b2 ; 3/9/99/orph ; 4/2/5/new');
  });
  it('both together: the "one" field and the key record', async () => {
    await save(J, '~1:2', { x: 22, y: 55 });
    expect(rowsOf('SELECT ID, x FROM A ORDER BY ID')).toBe('1/1 ; 2/22 ; 3/3');
    expect(rowsOf('SELECT ID, AID, y FROM B WHERE ID > 3')).toBe('4/2/55');
  });
  it('a typed link is the parent\'s or refused (nothing written)', async () => {
    expect(await save(J, '~1:2', { AID: 2, y: 7 })).toMatchObject({ ok: true });
    expect(rowsOf('SELECT AID, y FROM B WHERE ID > 3')).toBe('2/7');
    expect(await save(J, '~1:3', { AID: 9, y: 7 })).toMatchObject({ ok: false, errors: [{ field: 'AID', code: 'noParent' }] });
    expect(db.prepare('SELECT count(*) AS n FROM B').get()).toEqual({ n: 4 });
  });
  it('a key record made by another user since the page: one more record is made (DAO), its record gone: deleted', async () => {
    db.exec('INSERT INTO B (AID, y) VALUES (2, 1)');
    expect(await save(J, '~1:2', { z: 'mine' })).toMatchObject({ ok: true });
    expect(rowsOf('SELECT AID, y, z FROM B WHERE AID = 2 ORDER BY ID')).toBe('2/1/ ; 2/5/mine');
    db.exec('DELETE FROM A WHERE ID = 3');
    expect(await save(J, '~1:3', { x: 5 })).toEqual({ ok: false, conflict: 'deleted' });
  });
  it('right join: the same', async () => {
    const R = 'SELECT A.ID, A.x, B.ID AS bid, B.AID, B.y FROM B RIGHT JOIN A ON A.ID = B.AID ORDER BY A.ID, B.ID';
    expect(await save(R, '~1:3', { x: 30 })).toMatchObject({ ok: true });
    expect(await save(R, '~1:2', { y: 8 })).toMatchObject({ ok: true });
    expect(rowsOf('SELECT ID, x FROM A WHERE ID > 1 ORDER BY ID')).toBe('2/2 ; 3/30');
    expect(rowsOf('SELECT AID, y FROM B WHERE ID > 3')).toBe('2/8');
  });
  it('the "one" side absent (orphan key record) stays refused, as Access', async () => {
    const R = 'SELECT A.ID AS ida, A.x, B.ID, B.AID, B.y FROM A RIGHT JOIN B ON A.ID = B.AID ORDER BY B.ID';
    expect(await save(R, 3, { x: 5 })).toMatchObject({ ok: false, errors: [{ field: 'x', code: 'noParent', table: 'A' }] });
    expect(await save(R, 3, { y: 5 })).toMatchObject({ ok: true });
  });
  it('through a saved query, and under DISTINCTROW (DAO: M6-M8)', async () => {
    expect(session.saveObject('query', 'QL', { formatVersion: '1.0', sql: J.replace(' ORDER BY A.ID, B.ID', '') }, null)).toEqual({ ok: true });
    session.setContentEnabled(session.activeContent().fingerprint);
    const S = 'SELECT * FROM QL ORDER BY ID, bid';
    expect((await page(S)).rowids).toEqual([1, 2, '~1:2', '~1:3']);
    expect(await save(S, '~1:3', { x: 31 })).toMatchObject({ ok: true });
    expect(await save(S, '~1:2', { y: 8 })).toMatchObject({ ok: true });
    const D = 'SELECT DISTINCTROW A.ID, A.x, B.y FROM A LEFT JOIN B ON A.ID = B.AID ORDER BY A.ID';
    expect((await page(D)).rowids).toEqual([1, 2, 4, '~1:3']);
    expect(await save(D, '~1:3', { y: 20 })).toMatchObject({ ok: true });
    expect(rowsOf('SELECT AID, y FROM B WHERE ID > 3 ORDER BY ID')).toBe('2/8 ; 3/20');
    expect(rowsOf('SELECT ID, x FROM A WHERE ID = 3')).toBe('3/31');
  });
  describe('three tables', () => {
    const Q = 'SELECT A.ID, A.x, B.ID AS bid, B.y, C.ID AS cid, C.w FROM (A LEFT JOIN B ON A.ID = B.AID) LEFT JOIN C ON B.ID = C.BID ORDER BY A.ID, B.ID';
    it('the key table made below a record the row has', async () => {
      const p = await page(Q);
      expect(p.rowids).toEqual([1, '~1:2', '~2:2', '~2:3']);
      expect(await save(Q, '~1:2', { w: 5 })).toMatchObject({ ok: true });
      expect(rowsOf('SELECT BID, w FROM C WHERE ID > 1')).toBe('2/5');
    });
    it('refused below an absent table, or for the absent middle table; the first table is written', async () => {
      expect(await save(Q, '~2:2', { w: 5 })).toMatchObject({ ok: false, errors: [{ field: 'w', code: 'noParent', table: 'B' }] });
      expect(await save(Q, '~2:2', { y: 5 })).toMatchObject({ ok: false, errors: [{ field: 'y', code: 'noParent', table: 'B' }] });
      expect(await save(Q, '~2:2', { x: 5 })).toMatchObject({ ok: true });
      expect(rowsOf('SELECT x FROM A WHERE ID = 2')).toBe('5');
    });
  });
});

describe('the link of a record, typed in a join that keeps no child without its parent (DAO)', () => {
  const INNER = 'SELECT A.ID, A.x, B.ID AS bid, B.AID, B.y FROM A INNER JOIN B ON A.ID = B.AID ORDER BY B.ID';
  const LEFT = 'SELECT A.ID, A.x, B.ID AS bid, B.AID, B.y FROM A LEFT JOIN B ON A.ID = B.AID ORDER BY B.ID';
  const KEEP = 'SELECT A.ID, A.x, B.ID AS bid, B.AID, B.y FROM B LEFT JOIN A ON A.ID = B.AID ORDER BY B.ID';
  it('an inner or left join: a link with no parent, or a Null, is refused; a parent is found', async () => {
    for (const q of [INNER, LEFT]) {
      expect(await save(q, 1, { AID: 20 })).toMatchObject({ ok: false, errors: [{ field: 'AID', code: 'noParent' }] });
      expect(await save(q, 1, { AID: null })).toMatchObject({ ok: false, errors: [{ code: 'noParent' }] });
    }
    expect(rowsOf('SELECT AID FROM B WHERE ID = 1')).toBe('1');
    expect(await save(INNER, 1, { AID: 3 })).toMatchObject({ ok: true });
    expect(rowsOf('SELECT AID FROM B WHERE ID = 1')).toBe('3');
  });
  it('a join that keeps the child whole: any link', async () => {
    expect(await save(KEEP, 1, { AID: 20 })).toMatchObject({ ok: true });
    expect(await save(KEEP, 2, { AID: null })).toMatchObject({ ok: true });
  });
});

describe('a link of two fields (DAO, reviewer 2026-12-09)', () => {
  const J2 = 'SELECT P2.k1, P2.k2, P2.pn, C2.id AS cid, C2.k1 AS ck1, C2.k2 AS ck2, C2.cy FROM P2 LEFT JOIN C2 ON (P2.k1 = C2.k1) AND (P2.k2 = C2.k2) ORDER BY P2.k1, P2.k2, C2.id';
  beforeEach(() => {
    createTable(db, { ...t('P2', [f('k1', 'number', int), f('k2', 'number', int), f('pn', 'shortText')]), indexes: [{ name: 'p2u', fields: [{ name: 'k1', desc: false }, { name: 'k2', desc: false }], unique: true }] });
    createTable(db, t('C2', [f('id', 'autoNumber'), f('k1', 'number', int), f('k2', 'number', int), f('cy', 'number', int)]));
    db.exec("INSERT INTO P2 VALUES (1, 1, 'a'), (1, 2, 'b'); INSERT INTO C2 (k1, k2, cy) VALUES (1, 1, 5)");
  });
  it('typing one component of an existing record finds the parent the other component names', async () => {
    expect(await save(J2, 1, { ck2: 2 })).toMatchObject({ ok: true });
    expect(rowsOf('SELECT k1, k2 FROM C2')).toBe('1/2');
    expect(await save(J2, 1, { ck2: 9 })).toMatchObject({ ok: false, errors: [{ code: 'noParent' }] });
  });
  it('typing one component on a row without a record makes it, the other component is the parent own', async () => {
    const p = await page(J2);
    const ref = p.rowids.find((x) => typeof x === 'string')!;
    expect(await save(J2, ref, { ck1: 1 })).toMatchObject({ ok: true });
    expect(rowsOf('SELECT k1, k2 FROM C2 ORDER BY id')).toBe('1/1 ; 1/2');
  });
});
