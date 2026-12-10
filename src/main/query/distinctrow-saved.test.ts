// DISTINCTROW over a saved query: its records are those of the tables behind the columns the select list names (DAO.DBEngine.120, 2026-12-08).
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { pageQuerySource } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/x', windowsDriveType: () => 3 };
const ctx = { info: localeInfo('en-US'), writeSeq: () => 0 };
const int = { numberSize: 'longInteger' as const };
let dir: string;
let session: Session;
let db: DatabaseSync;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdrs-'));
  session = Session.create(path.join(dir, 't.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('A', [f('ID', 'number', { ...int, primaryKey: true }), f('x', 'shortText'), f('g', 'number', int)]));
  createTable(db, t('B', [f('ID', 'number', { ...int, primaryKey: true }), f('AID', 'number', int), f('v', 'number', int)]));
  db.exec("INSERT INTO A VALUES (1,'p',1),(2,'p',1),(3,'q',2),(4,'q',9)");
  db.exec('INSERT INTO B VALUES (1,1,10),(2,1,11),(3,2,12),(4,3,13),(5,3,14),(6,4,15)');
  for (const [n, sql] of [['QA', 'SELECT ID, x, g FROM A'], ['QAj', 'SELECT A.ID, A.x, B.v FROM A INNER JOIN B ON A.ID = B.AID'], ['QAg', 'SELECT x, Count(*) AS n FROM A GROUP BY x'], ['QAd', 'SELECT DISTINCT x FROM A'], ['Q2', 'SELECT DISTINCTROW A.x FROM A INNER JOIN B ON A.ID = B.AID'], ['Q3', 'SELECT DISTINCTROW Q2.x FROM Q2'], ['QAg2', 'SELECT x, g, Count(*) AS n FROM A GROUP BY x, g'], ['QAd2', 'SELECT DISTINCT x, g FROM A']])
    expect(session.saveObject('query', n, { formatVersion: '1.0', sql }, null)).toEqual({ ok: true });
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const rows = (sql: string): string[] =>
  pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 1000 }, ctx).rows.map((r) => r.map((v) => String(v ?? '')).join('|')).sort();

const CASES: [string, string[]][] = [
  ['SELECT DISTINCTROW QA.x FROM QA INNER JOIN B ON QA.ID = B.AID', ['p', 'p', 'q', 'q']],
  ['SELECT DISTINCTROW B.v FROM QA INNER JOIN B ON QA.ID = B.AID', ['10', '11', '12', '13', '14', '15']],
  ['SELECT DISTINCTROW QA.g FROM QA INNER JOIN B ON QA.ID = B.AID', ['1', '1', '2', '9']],
  ['SELECT DISTINCTROW QAj.x FROM QAj, B', ['p', 'p', 'q', 'q']],
  ['SELECT DISTINCTROW QAj.x FROM QAj INNER JOIN B ON QAj.ID = B.AID', ['p', 'p', 'q', 'q']],
  ['SELECT DISTINCTROW QAg.x FROM QAg, B', ['p', 'q']],
  ['SELECT DISTINCTROW QAd.x FROM QAd, B', ['p', 'q']],
  ['SELECT DISTINCTROW QA.x FROM QA, B WHERE B.v > 12', ['p', 'p', 'q', 'q']],
  ['SELECT DISTINCTROW Q3.x FROM Q3 INNER JOIN A ON Q3.x = A.x', ['p', 'p', 'q', 'q']],
  // a totals, DISTINCT or UNION query has no record behind its rows: joined by a condition to a table, every row of the join stays; in a cross join each row of it is a record (DAO, 2026-12-09)
  ['SELECT DISTINCTROW QAg2.x FROM QAg2 INNER JOIN A ON QAg2.x = A.x', ['p', 'p', 'q', 'q', 'q', 'q']],
  ['SELECT DISTINCTROW QAd2.x FROM QAd2 INNER JOIN A ON QAd2.x = A.x', ['p', 'p', 'q', 'q', 'q', 'q']],
  ['SELECT DISTINCTROW QAd.x FROM QAd INNER JOIN A ON QAd.x = A.x', ['p', 'p', 'q', 'q']],
  ['SELECT DISTINCTROW QAd2.x FROM QAd2, A WHERE QAd2.x = A.x', ['p', 'p', 'q', 'q', 'q', 'q']],
  ['SELECT DISTINCTROW QAd.x FROM QAd, QAd2', ['p', 'p', 'p', 'q', 'q', 'q']],
  ['SELECT DISTINCTROW QAd.x FROM QAd, A, B', ['p', 'q']],
];
it.each(CASES)('%s', (sql, want) => { expect(rows(sql)).toEqual(want); });
