// UPDATE over a join, the cases of three tables and of a SET on several tables, every expectation read from DAO (DAO.DBEngine.120, 2026-12-08):
// a pass is one ROW of the join whatever is Null in it; the rows are chosen once for every table of the SET; each pass writes every table from the values before it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable } from '../db/schema';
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

const tables = () => {
  createTable(db, t('P', [f('id', 'number', { ...int, primaryKey: true }), f('m', 'number', int)]));
  createTable(db, t('C', [f('id', 'autoNumber'), f('pid', 'number', int), f('q', 'number', int)]));
  createTable(db, t('D', [f('id', 'autoNumber'), f('cid', 'number', int), f('a', 'number', int)]));
};
const rowsOf = (sql: string) => (db.prepare(sql).all() as Record<string, number | null>[]).map((r) => Object.values(r).join('/')).join(' ; ');
const run = async (sql: string) => runAction(db, { kind: 'sql', sql }, {}, opts0, ctx);
const count = (sql: string) => actionCount(db, { kind: 'sql', sql }, {}, ctx).count;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcuj3-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  tables();
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('UPDATE over three tables', () => {
  const seed = () => { db.exec('INSERT INTO P VALUES (1, 0), (2, 0); INSERT INTO C VALUES (1, 1, 0), (2, 1, 0), (3, 2, 0); INSERT INTO D VALUES (1, 1, 0)'); };
  for (const j of ['(P INNER JOIN C ON P.id = C.pid) LEFT JOIN D ON C.id = D.cid', '(P LEFT JOIN C ON P.id = C.pid) LEFT JOIN D ON C.id = D.cid', '(P RIGHT JOIN C ON P.id = C.pid) LEFT JOIN D ON C.id = D.cid']) {
    it(`a row whose third record is Null is its own pass: ${j}`, async () => {
      seed();
      expect(count(`UPDATE ${j} SET P.m = P.m + 1`)).toBe(3);
      expect(await run(`UPDATE ${j} SET P.m = P.m + 1`)).toEqual({ ok: true, count: 3 });
      expect(rowsOf('SELECT id, m FROM P ORDER BY id')).toBe('1/2 ; 2/1');
    });
  }
  it('a SET on two tables: the rows are chosen once, for both', async () => {
    seed();
    db.exec('INSERT INTO D VALUES (2, 2, 0), (3, 99, 0)');
    const j = '(P INNER JOIN C ON P.id = C.pid) INNER JOIN D ON C.id = D.cid';
    expect(await run(`UPDATE ${j} SET P.m = 5, D.a = 9 WHERE P.m = 0`)).toEqual({ ok: true, count: 2 });
    expect(rowsOf('SELECT id, m FROM P ORDER BY id')).toBe('1/5 ; 2/0');
    expect(rowsOf('SELECT id, a FROM D ORDER BY id')).toBe('1/9 ; 2/9 ; 3/0');
  });
});

describe('UPDATE with a SET on both sides of a join', () => {
  it('each pass writes both, reading the values before the pass: C 5, 8, 11, 11 (measured)', async () => {
    db.exec('INSERT INTO P VALUES (1, 0), (2, 10); INSERT INTO C VALUES (1, 1, 5), (2, 1, 7), (3, 1, 9), (4, 2, 1)');
    expect(await run('UPDATE P INNER JOIN C ON P.id = C.pid SET P.m = P.m + 1, C.q = C.q + P.m')).toEqual({ ok: true, count: 4 });
    expect(rowsOf('SELECT id, m FROM P ORDER BY id')).toBe('1/3 ; 2/11');
    expect(rowsOf('SELECT id, q FROM C ORDER BY id')).toBe('1/5 ; 2/8 ; 3/11 ; 4/11');
  });
  it('a record the row has none of (an outer join) is appended, with the values of the SET only', async () => {
    db.exec('INSERT INTO P VALUES (1, 0), (2, 0); INSERT INTO C VALUES (1, 1, 0)');
    expect(await run('UPDATE P LEFT JOIN C ON P.id = C.pid SET P.m = 1, C.q = 2')).toEqual({ ok: true, count: 2 });
    expect(rowsOf('SELECT id, m FROM P ORDER BY id')).toBe('1/1 ; 2/1');
    expect(rowsOf('SELECT id, q FROM C ORDER BY id')).toBe('1/2 ; 2/2');
  });
});

describe('the order of the passes', () => {
  it('is the rowids of the tables, whatever index the join could use', async () => {
    db.exec('CREATE INDEX c_q ON C (q)');
    db.exec('INSERT INTO P VALUES (1, 0); INSERT INTO C VALUES (1, 1, 30), (2, 1, 10), (3, 1, 20)');
    await run('UPDATE P INNER JOIN C ON P.id = C.pid SET P.m = C.q');
    expect(rowsOf('SELECT id, m FROM P')).toBe('1/20');   // the last rowid wins
  });
});

describe('a null-extended table of an outer join', () => {
  it('a SET on it appends a record with those values only, one for each such row (measured)', async () => {
    db.exec('INSERT INTO P VALUES (1, 0), (2, 0); INSERT INTO C VALUES (1, 1, 0)');
    expect(await run('UPDATE P LEFT JOIN C ON P.id = C.pid SET C.q = 7')).toEqual({ ok: true, count: 2 });
    expect(rowsOf('SELECT id, pid, q FROM C ORDER BY id')).toBe('1/1/7 ; 2//7');
  });
});

describe('joins Access refuses in an UPDATE (error 3296)', () => {
  const seed = () => db.exec('INSERT INTO P VALUES (1, 0); INSERT INTO C VALUES (1, 1, 0); INSERT INTO D VALUES (1, 1, 0)');
  for (const [j, ok] of [
    ['(P INNER JOIN C ON P.id = C.pid) INNER JOIN D ON C.id = D.cid', true], ['(P INNER JOIN C ON P.id = C.pid) LEFT JOIN D ON C.id = D.cid', true],
    ['(P LEFT JOIN C ON P.id = C.pid) LEFT JOIN D ON C.id = D.cid', true], ['(P RIGHT JOIN C ON P.id = C.pid) INNER JOIN D ON C.id = D.cid', true],
    ['(P RIGHT JOIN C ON P.id = C.pid) LEFT JOIN D ON C.id = D.cid', true], ['(P RIGHT JOIN C ON P.id = C.pid) RIGHT JOIN D ON C.id = D.cid', true],
    ['(P LEFT JOIN C ON P.id = C.pid) INNER JOIN D ON C.id = D.cid', false], ['(P LEFT JOIN C ON P.id = C.pid) RIGHT JOIN D ON C.id = D.cid', false],
    ['(P INNER JOIN C ON P.id = C.pid) RIGHT JOIN D ON C.id = D.cid', false],
  ] as const) {
    it(`${j}: ${ok ? 'runs' : 'refused'}`, async () => {
      seed();
      if (ok) await expect(run(`UPDATE ${j} SET P.m = 1`)).resolves.toMatchObject({ ok: true });
      else await expect(run(`UPDATE ${j} SET P.m = 1`)).rejects.toThrow('joinExpression');
    });
  }
});

describe('saved queries as sources of an UPDATE', () => {
  const save = (name: string, sql: string) => { session.saveObject('query', name, { formatVersion: '1.0', sql }, null); session.setContentEnabled(session.activeContent().fingerprint); };
  const go = async (sql: string) => { save('QX', sql); return session.runAction({ kind: 'query', name: 'QX' }, {}, opts0); };
  it('a saved query is a source like a table: one pass for each of its rows, read live (DAO: P 1 = 21)', async () => {
    db.exec('INSERT INTO P VALUES (1, 0), (2, 0), (3, 0); INSERT INTO C VALUES (1, 1, 5), (2, 1, 7), (3, 1, 9), (4, 2, 1), (5, 3, 2)');
    save('QC', 'SELECT * FROM C WHERE q > 1');
    expect(await go('UPDATE P INNER JOIN QC ON P.id = QC.pid SET P.m = P.m + QC.q')).toEqual({ ok: true, count: 4 });
    expect(rowsOf('SELECT id, m FROM P ORDER BY id')).toBe('1/21 ; 2/0 ; 3/2');
  });
  it('a totals, DISTINCT or UNION query is refused', async () => {
    db.exec('INSERT INTO P VALUES (1, 0); INSERT INTO C VALUES (1, 1, 5)');
    save('QG', 'SELECT pid, Sum(q) AS s FROM C GROUP BY pid');
    await expect(go('UPDATE P INNER JOIN QG ON P.id = QG.pid SET P.m = QG.s')).rejects.toThrow('notUpdatableQuery');
    save('QD', 'SELECT DISTINCT pid FROM C');
    await expect(go('UPDATE P INNER JOIN QD ON P.id = QD.pid SET P.m = 1')).rejects.toThrow('notUpdatableQuery');
  });
});
