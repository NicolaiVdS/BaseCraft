// UPDATE, DELETE and INSERT with a saved query as the target, every expectation read from DAO (DAO.DBEngine.120, 2026-12-09, uq1.ps1): the query is the rows (its own WHERE, TOP,
// joins and DISTINCTROW kept), the columns are the fields of the tables behind them; totals, DISTINCT, UNION and crosstab queries are refused.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable } from '../db/schema';
import { saveRelation } from '../db/relations';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { actionCount, runAction } from './action';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/x', windowsDriveType: () => 3 };
const ctx = { info: localeInfo('en-US'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
const opts0 = { skipFailures: false, replaceTable: false };
const int = { numberSize: 'longInteger' as const };
let dir: string;
let session: Session;
let db: DatabaseSync;

const QS: Record<string, string> = {
  q_where: 'SELECT A.id, A.ca, A.t FROM A WHERE A.z = 1',
  q_alias: 'SELECT A.id AS k, A.ca AS c2, A.ca + 1 AS calc FROM A WHERE A.z = 1',
  q_star: 'SELECT * FROM A WHERE A.z = 1',
  q_join: 'SELECT A.id, A.ca, B.v, B.id AS bid FROM A INNER JOIN B ON A.id = B.aid',
  q_left: 'SELECT A.id, A.ca, B.v, B.id AS bid FROM A LEFT JOIN B ON A.id = B.aid',
  q_dr: 'SELECT DISTINCTROW A.id, A.ca FROM A INNER JOIN B ON A.id = B.aid',
  q_top: 'SELECT TOP 2 A.id, A.ca FROM A ORDER BY A.id DESC',
  q_dist: 'SELECT DISTINCT A.z FROM A',
  q_tot: 'SELECT A.z, Sum(A.ca) AS s FROM A GROUP BY A.z',
  q_union: 'SELECT id, ca FROM A UNION ALL SELECT id, v FROM B',
  q_nested: 'SELECT q_where.id, q_where.ca FROM q_where WHERE q_where.id > 1',
  q_j2: 'SELECT B.id AS bid, B.v, A.id, A.ca FROM B INNER JOIN A ON A.id = B.aid',
  q_j3: 'SELECT A.id, A.ca, B.id AS bid, B.v FROM B INNER JOIN A ON A.id = B.aid',
  q_j4: 'SELECT A.id, A.ca, B.id AS bid, B.v FROM A RIGHT JOIN B ON A.id = B.aid',
  q_j5: 'SELECT A.id, A.ca, B.id AS bid, B.v FROM B LEFT JOIN A ON A.id = B.aid',
  q_cnt: 'SELECT A.id, A.ca, (SELECT Count(*) FROM B WHERE B.aid = A.id) AS n FROM A',
  q_e1: 'SELECT A.id, A.ca + (SELECT Count(*) FROM B WHERE B.aid = A.id) AS x FROM A',
  q_n1: 'SELECT q_cnt.id FROM q_cnt',
  q_n2: 'SELECT q_cnt.id, q_cnt.n FROM q_cnt',
  q_c1: 'SELECT 1 AS one FROM A',
  q_c2: 'SELECT A.id, 5 AS k FROM A',
  q_bj: 'SELECT B.id, B.aid, B.v FROM B INNER JOIN A ON A.id = B.aid WHERE A.z = 1',
  q_nj: 'SELECT q_join.id, q_join.ca FROM q_join',
  q_ct: 'TRANSFORM Sum(A.ca) SELECT A.z FROM A GROUP BY A.z PIVOT A.id',
};
const dump = () => {
  const a = (db.prepare('SELECT id, ca, z, t FROM A ORDER BY id').all() as Record<string, unknown>[]).map((r) => Object.values(r).map((v) => v ?? '').join(',')).join(' | ');
  const b = (db.prepare('SELECT id, aid, v FROM B ORDER BY id').all() as Record<string, unknown>[]).map((r) => Object.values(r).map((v) => v ?? '').join(',')).join(' | ');
  return `A[${a}] B[${b}]`;
};
const run = (sql: string) => runAction(db, { kind: 'sql', sql }, {}, opts0, ctx);
const A0 = 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,t3 | 4,4,0,t4 | 5,5,1,t5]', B0 = 'B[1,1,10 | 2,1,11 | 3,3,30 | 4,9,90]';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcust-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('A', [f('id', 'number', { ...int, primaryKey: true }), f('ca', 'number', int), f('z', 'number', int), f('t', 'shortText', { size: 10 })]));
  createTable(db, t('B', [f('id', 'autoNumber'), f('aid', 'number', int), f('v', 'number', int)]));
  db.exec("INSERT INTO A VALUES (1,1,1,'t1'),(2,2,0,'t2'),(3,3,1,'t3'),(4,4,0,'t4'),(5,5,1,'t5'); INSERT INTO B (aid, v) VALUES (1,10),(1,11),(3,30),(9,90)");
  for (const [n, sql] of Object.entries(QS)) expect(session.saveObject('query', n, { formatVersion: '1.0', sql }, null)).toEqual({ ok: true });
  session.setContentEnabled(session.activeContent().fingerprint);
  expect(dump()).toBe(`${A0} ${B0}`);
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('UPDATE of a saved query', () => {
  const cases: [string, number, string, string][] = [   // [sql, affected, A after, B after]
    ['UPDATE q_where SET q_where.ca = q_where.ca + 100', 3, 'A[1,101,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,105,1,t5]', B0],
    ['UPDATE q_where SET ca = ca + 100', 3, 'A[1,101,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,105,1,t5]', B0],
    ['UPDATE q_where SET q_where.ca = q_where.ca + 100 WHERE q_where.id > 2', 2, 'A[1,1,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,105,1,t5]', B0],
    ['UPDATE q_alias SET q_alias.c2 = q_alias.c2 + 100', 3, 'A[1,101,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,105,1,t5]', B0],
    ['UPDATE q_alias SET q_alias.c2 = q_alias.calc', 3, 'A[1,2,1,t1 | 2,2,0,t2 | 3,4,1,t3 | 4,4,0,t4 | 5,6,1,t5]', B0],
    ['UPDATE q_star SET q_star.ca = 0', 3, 'A[1,0,1,t1 | 2,2,0,t2 | 3,0,1,t3 | 4,4,0,t4 | 5,0,1,t5]', B0],
    ["UPDATE q_star SET q_star.t = 'zz' WHERE q_star.id = 3", 1, 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,zz | 4,4,0,t4 | 5,5,1,t5]', B0],
    ['UPDATE q_join SET q_join.ca = q_join.ca + 100', 3, 'A[1,201,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,5,1,t5]', B0],
    ['UPDATE q_join SET q_join.v = q_join.v + 1', 3, A0, 'B[1,1,11 | 2,1,12 | 3,3,31 | 4,9,90]'],
    ['UPDATE q_join SET q_join.v = q_join.ca', 3, A0, 'B[1,1,1 | 2,1,1 | 3,3,3 | 4,9,90]'],
    ['UPDATE q_join SET q_join.ca = 7, q_join.v = 8', 3, 'A[1,7,1,t1 | 2,2,0,t2 | 3,7,1,t3 | 4,4,0,t4 | 5,5,1,t5]', 'B[1,1,8 | 2,1,8 | 3,3,8 | 4,9,90]'],
    ['UPDATE q_left SET q_left.ca = q_left.ca + 100', 6, 'A[1,201,1,t1 | 2,102,0,t2 | 3,103,1,t3 | 4,104,0,t4 | 5,105,1,t5]', B0],
    // A LEFT JOIN with several children on one parent: DAO applies the passes of the null-extended side from its last record to its first (ends on the first child's value, 2026-12-09)
    ['UPDATE q_left SET q_left.ca = q_left.v + q_left.bid', 6, 'A[1,11,1,t1 | 2,,0,t2 | 3,33,1,t3 | 4,,0,t4 | 5,,1,t5]', B0],
    ['UPDATE q_left SET q_left.v = 9', 6, A0, 'B[1,1,9 | 2,1,9 | 3,3,9 | 4,9,90 | 5,,9 | 6,,9 | 7,,9]'],
    ['UPDATE q_dr SET q_dr.ca = q_dr.ca + 100', 2, 'A[1,101,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,5,1,t5]', B0],
    ['UPDATE q_top SET q_top.ca = 0', 2, 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,t3 | 4,0,0,t4 | 5,0,1,t5]', B0],
    ['UPDATE q_nested SET q_nested.ca = 0', 2, 'A[1,1,1,t1 | 2,2,0,t2 | 3,0,1,t3 | 4,4,0,t4 | 5,0,1,t5]', B0],
    ['UPDATE q_where INNER JOIN B ON q_where.id = B.aid SET q_where.ca = q_where.ca + 100', 3, 'A[1,201,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,5,1,t5]', B0],
    ['UPDATE q_where AS q SET q.ca = q.ca + 100', 3, 'A[1,101,1,t1 | 2,2,0,t2 | 3,103,1,t3 | 4,4,0,t4 | 5,105,1,t5]', B0],
  ];
  for (const [sql, n, a, b] of cases) {
    it(sql, async () => {
      expect(actionCount(db, { kind: 'sql', sql }, {}, ctx).count).toBe(n);
      expect(await run(sql)).toEqual({ ok: true, count: n });
      expect(dump()).toBe(`${a} ${b}`);
    });
  }
  it('a computed column is no field; totals, DISTINCT, UNION and crosstab queries are no updatable query', async () => {
    for (const sql of ['UPDATE q_alias SET q_alias.calc = 5', 'UPDATE q_dist SET q_dist.z = 5', 'UPDATE q_tot SET q_tot.z = 5', 'UPDATE q_union SET q_union.ca = 5', 'UPDATE q_ct SET q_ct.z = 5']) {
      await expect(run(sql), sql).rejects.toThrow(/queryBind/);
    }
    expect(dump()).toBe(`${A0} ${B0}`);
  });
});

describe('DELETE FROM a saved query', () => {
  const cases: [string, number, string][] = [   // [sql, deleted, A after]
    ['DELETE FROM q_where', 3, 'A[2,2,0,t2 | 4,4,0,t4]'],
    ['DELETE FROM q_where WHERE q_where.id = 3', 1, 'A[1,1,1,t1 | 2,2,0,t2 | 4,4,0,t4 | 5,5,1,t5]'],
    ['DELETE q_where.* FROM q_where', 3, 'A[2,2,0,t2 | 4,4,0,t4]'],
    ['DELETE FROM q_top', 2, 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,t3]'],
    ['DELETE FROM q_nested', 2, 'A[1,1,1,t1 | 2,2,0,t2 | 4,4,0,t4]'],
    ['DELETE FROM q_star', 3, 'A[2,2,0,t2 | 4,4,0,t4]'],
  ];
  for (const [sql, n, a] of cases) {
    it(sql, async () => {
      expect(actionCount(db, { kind: 'sql', sql }, {}, ctx).count).toBe(n);
      expect(await run(sql)).toEqual({ ok: true, count: n });
      expect(dump()).toBe(`${a} ${B0}`);
    });
  }
  it('a query over a join, DISTINCT, totals, UNION or crosstab holds no table to delete from', async () => {
    for (const sql of ['DELETE FROM q_join', 'DELETE FROM q_left', 'DELETE FROM q_dr', 'DELETE FROM q_dist', 'DELETE FROM q_tot', 'DELETE FROM q_union', 'DELETE FROM q_ct']) {
      await expect(run(sql), sql).rejects.toThrow(/queryBind/);
    }
    expect(dump()).toBe(`${A0} ${B0}`);
  });
});

describe('INSERT INTO a saved query', () => {
  const A1 = 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,t3 | 4,4,0,t4 | 5,5,1,t5 | 20,5,,]';
  const ok: [string, string, string][] = [   // [sql, A after, B after]
    ['INSERT INTO q_where (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_alias (k, c2) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_star (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_top (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_nested (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_dr (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_join (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_j2 (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_j4 (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_j5 (id, ca) VALUES (20, 5)', A1, B0],
    ['INSERT INTO q_j4 (bid, v) VALUES (20, 5)', A0, 'B[1,1,10 | 2,1,11 | 3,3,30 | 4,9,90 | 20,,5]'],
    ['INSERT INTO q_j5 (bid, v) VALUES (20, 5)', A0, 'B[1,1,10 | 2,1,11 | 3,3,30 | 4,9,90 | 20,,5]'],
    ['INSERT INTO q_j4 (id, bid) VALUES (35, 43)', 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,t3 | 4,4,0,t4 | 5,5,1,t5 | 35,,,]', 'B[1,1,10 | 2,1,11 | 3,3,30 | 4,9,90 | 43,35,]'],
    ['INSERT INTO q_j5 (id, ca, bid, v) VALUES (35, 7, 43, 8)', 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,t3 | 4,4,0,t4 | 5,5,1,t5 | 35,7,,]', 'B[1,1,10 | 2,1,11 | 3,3,30 | 4,9,90 | 43,35,8]'],
    ['INSERT INTO q_where (id, ca) SELECT id + 100, ca FROM A WHERE id < 3', 'A[1,1,1,t1 | 2,2,0,t2 | 3,3,1,t3 | 4,4,0,t4 | 5,5,1,t5 | 101,1,, | 102,2,,]', B0],
  ];
  for (const [sql, a, b] of ok) {
    it(sql, async () => {
      expect(await run(sql)).toMatchObject({ ok: true });
      expect(dump()).toBe(`${a} ${b}`);
    });
  }
  it('refused: a column of the many side of an inner join, a computed column, DISTINCT, totals, UNION, crosstab, a field of two tables', async () => {
    for (const sql of ['INSERT INTO q_join (bid, v) VALUES (20, 5)', 'INSERT INTO q_left (bid, v) VALUES (20, 5)', 'INSERT INTO q_left (bid) VALUES (20)', 'INSERT INTO q_j2 (bid, v) VALUES (20, 5)', 'INSERT INTO q_j3 (bid, v) VALUES (20, 5)', 'INSERT INTO q_alias (calc) VALUES (5)',
      'INSERT INTO q_dist (z) VALUES (5)', 'INSERT INTO q_tot (z) VALUES (5)', 'INSERT INTO q_union (id, ca) VALUES (20, 5)', 'INSERT INTO q_ct (z) VALUES (5)', 'INSERT INTO q_left (id, bid) VALUES (20, 21)', 'INSERT INTO q_join (id, bid) VALUES (20, 21)',
      'INSERT INTO q_where (nope) VALUES (5)']) {
      await expect(run(sql), sql).rejects.toThrow(/queryBind/);
    }
    expect(dump()).toBe(`${A0} ${B0}`);
  });
  it('a duplicate or a Null key is refused as in a table', async () => {
    expect(await run('INSERT INTO q_where (id, ca) VALUES (1, 5)')).toMatchObject({ ok: false });
    expect(await run('INSERT INTO q_where (ca) VALUES (5)')).toMatchObject({ ok: false });
    expect(dump()).toBe(`${A0} ${B0}`);
  });
});

describe('a subquery or no field in the list (DAO, reviewer 2026-12-09)', () => {
  it('DELETE FROM and INSERT INTO are refused, nothing changes; UPDATE of the plain columns works', async () => {
    for (const sql of ['DELETE FROM q_cnt', 'DELETE FROM q_e1', 'DELETE FROM q_n2', 'DELETE FROM q_c1', 'INSERT INTO q_cnt (id, ca) VALUES (20, 1)', 'INSERT INTO q_e1 (id) VALUES (20)', 'INSERT INTO q_n2 (id) VALUES (20)', 'INSERT INTO q_c1 (one) VALUES (1)']) {
      await expect(run(sql), sql).rejects.toThrow();
      expect(dump(), sql).toBe(`${A0} ${B0}`);
    }
    expect(await run('UPDATE q_cnt SET ca = 9')).toMatchObject({ ok: true });
  });
  it('a nested query that does not list the subquery column, and a constant beside a field, are fine', async () => {
    expect(await run('INSERT INTO q_n1 (id) VALUES (20)')).toMatchObject({ ok: true });
    expect(await run('DELETE FROM q_c2')).toMatchObject({ ok: true });
  });
});

describe('INSERT INTO the many side of an inner join (DAO, 2026-12-09)', () => {
  it('a typed link that finds its parent inserts; none found, a Null link or no link at all are refused', async () => {
    expect(await run('INSERT INTO q_bj (aid, v) VALUES (1, 5)')).toMatchObject({ ok: true });
    expect(dump()).toContain('B[1,1,10 | 2,1,11 | 3,3,30 | 4,9,90 | 5,1,5]');
    for (const sql of ['INSERT INTO q_bj (aid, v) VALUES (99, 5)', 'INSERT INTO q_bj (aid, v) VALUES (Null, 5)', 'INSERT INTO q_bj (v) VALUES (5)']) {
      const before = dump();
      expect(await run(sql).catch(() => ({ ok: false })), sql).toMatchObject({ ok: false });
      expect(dump(), sql).toBe(before);
    }
  });
  it('the one side of a join query read through another query', async () => {
    expect(await run('INSERT INTO q_nj (id, ca) VALUES (20, 1)')).toMatchObject({ ok: true });
  });
});

describe('the order of the passes over several children of a parent (DAO, 2026-12-09)', () => {
  const ca = () => (db.prepare('SELECT ca FROM A WHERE id = 1').get() as { ca: number }).ca;
  it('the null-extended side is run from its last record to its first; an inner join, or a WHERE on that side, from the first', async () => {
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(1);
    await run('UPDATE B RIGHT JOIN A ON A.id = B.aid SET A.ca = B.id + 10');
    expect(ca()).toBe(11);
    await run('UPDATE A INNER JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(2);
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id + 20 WHERE B.v > 5');
    expect(ca()).toBe(22);
  });
});

describe('the order of the passes follows the index of the link (DAO, reviewer 2026-12-09)', () => {
  const ca = () => (db.prepare('SELECT ca FROM A WHERE id = 1').get() as { ca: number }).ca;
  const rebuild = (extra: Partial<ReturnType<typeof t>> = {}, aid: Record<string, unknown> = {}) => {
    db.exec('DROP TABLE B');
    createTable(db, { ...t('B', [f('id', 'autoNumber'), f('aid', 'number', { ...int, ...aid }), f('v', 'number', int)]), ...extra });
    db.exec('INSERT INTO B (aid, v) VALUES (1,10),(1,11),(3,30),(9,90)');
  };
  const ix = (...names: string[]) => ({ indexes: [{ name: 'ixl', fields: names.map((name) => ({ name, desc: false })), unique: false }] });
  it('no index: last to first; an index whose first field is the link: first to last, in a table, a saved query and a join', async () => {
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(1);
    await run('UPDATE q_left SET ca = bid');
    expect(ca()).toBe(1);
    rebuild({}, { indexed: 'yesDuplicates' });
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(2);
    await run('UPDATE B RIGHT JOIN A ON A.id = B.aid SET A.ca = B.id + 10');
    expect(ca()).toBe(12);
    await run('UPDATE q_left SET ca = bid + 20');
    expect(ca()).toBe(22);
  });
  it('an index of several fields counts by its first field only', async () => {
    rebuild(ix('aid', 'v'));
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(2);
    rebuild(ix('v', 'aid'));
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(1);
  });
  it('a primary key counts by its first field, in the order of the key and not of the fields of the table', async () => {
    const key = (first: string, second: string) => {
      db.exec('DROP TABLE B');
      const k = { ...int, primaryKey: true };
      createTable(db, t('B', first === 'id' ? [f('id', 'number', k), f('aid', 'number', k), f('v', 'number', int)] : [f('aid', 'number', k), f('id', 'number', k), f('v', 'number', int)]));
      db.exec(`INSERT INTO B (id, aid, v) VALUES (1,1,10),(2,1,11),(3,3,30)`);
      return second;
    };
    key('aid', 'id');   // PRIMARY KEY (aid, id): the link starts the key
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(2);
    key('id', 'aid');   // PRIMARY KEY (id, aid): the link is the second field
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(1);
  });
  it('an index made by raw SQL counts, as the file holds it', async () => {
    db.exec('CREATE INDEX raw_aid ON B (aid DESC)');
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(2);
  });
  it('an enforced relationship indexes the link, an unenforced one does not', async () => {
    const rel = { name: 'AB', parentTable: 'A', parentFields: ['id'], childTable: 'B', childFields: ['aid'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 as const };
    db.exec('DELETE FROM B WHERE aid = 9');
    expect(saveRelation(db, { ...rel, enforce: false }, null, localeInfo('en-US'))).toMatchObject({ ok: true });
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(1);
    expect(saveRelation(db, rel, 'AB', localeInfo('en-US'))).toMatchObject({ ok: true });
    await run('UPDATE A LEFT JOIN B ON A.id = B.aid SET A.ca = B.id');
    expect(ca()).toBe(2);
  });
  it('a saved query that joins reverses once more; its own WHERE on the null-extended side makes the join an inner one', async () => {
    expect(session.saveObject('query', 'q_o', { formatVersion: '1.0', sql: 'SELECT A.id, A.ca, q_left.bid FROM A LEFT JOIN q_left ON A.id = q_left.id' }, null)).toEqual({ ok: true });
    expect(session.saveObject('query', 'q_w', { formatVersion: '1.0', sql: 'SELECT A.id, A.ca, B.id AS bid FROM A LEFT JOIN B ON A.id = B.aid WHERE B.v > 10' }, null)).toEqual({ ok: true });
    session.setContentEnabled(session.activeContent().fingerprint);
    await run('UPDATE q_o SET ca = bid');
    expect(ca()).toBe(2);
    await run('UPDATE q_w SET ca = bid + 10');
    expect(ca()).toBe(12);
    rebuild({}, { indexed: 'yesDuplicates' });
    await run('UPDATE q_o SET ca = bid + 20');
    expect(ca()).toBe(21);
  });
});
