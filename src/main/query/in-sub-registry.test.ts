// The lists of `x In (SELECT ...)` live as long as the statement that built them (sql.ts, listScope): same rows as the plain path,
// whatever runs in between, and nothing is left behind.
import { afterAll, beforeAll, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { listScopes } from '../../shared/expr/sql';
import { f, t } from '../../shared/test-fixtures';
import { runAction } from './action';
import { authorizedPrepare } from './authorizer';
import { compileSelect } from './compile';
import { run } from './source';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string;
let session: Session;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const compiled = (sql: string, fastPath = true) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
const show = (rs: unknown[][]): string[] => rs.map((r) => r.map(String).join('|')).sort();
/** Run as a session runs it: inside the statement's listScope. */
const rows = (sql: string, fastPath = true): string[] => { const c = compiled(sql, fastPath); return show(run(db, c.sql, c.params)); };
const empty = { open: 0, lists: 0 };

const N = 6000;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcinreg-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('P', [f('id', 'autoNumber'), f('flag', 'number', { numberSize: 'longInteger' }), f('a', 'shortText'), f('b', 'shortText'), f('k', 'number', { numberSize: 'longInteger' })]));
  createTable(db, t('Q', [f('id', 'autoNumber'), f('a', 'shortText'), f('b', 'shortText'), f('k', 'number', { numberSize: 'longInteger' })]));
  createTable(db, t('T', [f('id', 'autoNumber'), f('v', 'number', { numberSize: 'longInteger' }), f('w', 'number', { numberSize: 'longInteger' })]));
  db.exec('BEGIN');
  const ip = db.prepare('INSERT INTO "P" ("flag", "a", "b", "k") VALUES (?, ?, ?, ?)');
  for (let i = 0; i < N; i++) ip.run(i === 0 || i === N - 1 ? 1 : 0, i % 7 === 0 ? 'X' : `a${i % 50}`, `b${i % 25}`, i % 100);
  const iq = db.prepare('INSERT INTO "Q" ("a", "b", "k") VALUES (?, ?, ?)');
  for (let i = 0; i < 300; i++) iq.run(i % 3 === 0 ? 'x' : `a${i % 20}`, `b${i % 25}`, i % 100);
  db.exec('COMMIT');
});
afterAll(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const FLAG = 'SELECT id FROM P WHERE (flag = 1 AND a In (SELECT a FROM Q)) OR b In (SELECT b FROM Q WHERE Q.k = P.k AND Q.id > 290)';
it('an uncorrelated list used on the first and the last row only, among thousands of correlated ones, gives the same rows', () => {
  const got = rows(FLAG);
  expect(got.length).toBeGreaterThan(2);
  expect(got).toEqual(rows(FLAG, false));
  expect(listScopes()).toEqual(empty);
}, 120000);

it('a statement run inside a running one (a domain function with an In of its own) leaves the outer list in place', () => {
  const NESTED = 'SELECT id FROM P WHERE (flag = 1 AND a In (SELECT a FROM Q)) OR DCount("*", "Q", "k = " & P.k & " AND b In (SELECT b FROM Q WHERE id > 290)") > 0';
  const got = rows(NESTED);
  expect(got.length).toBeGreaterThan(2);
  expect(got).toEqual(rows(NESTED, false));
  expect(listScopes()).toEqual(empty);
}, 120000);

it('a statement that throws leaves no scope open', () => {
  const c = compiled('SELECT id FROM Q WHERE a In (SELECT a FROM Q)');
  expect(() => run(db, `SELECT bc_one("c0") FROM (SELECT 1 AS c0 UNION ALL SELECT 2) WHERE EXISTS (${c.sql})`, c.params)).toThrow();
  expect(() => run(db, 'SELECT bc_one("c0") FROM (SELECT 1 AS c0 UNION ALL SELECT 2)', [])).toThrow();
  expect(listScopes()).toEqual(empty);
});

it('a statement run with no scope (prepared and run directly) gives the rows through the BLOB', () => {
  const sql = 'SELECT id FROM P WHERE a In (SELECT a FROM Q) AND id < 400';
  const c = compiled(sql);
  expect(c.sql).toContain('bc_list(');
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  const got = show(stmt.all(...c.params) as unknown as unknown[][]);
  expect(got.length).toBeGreaterThan(0);
  expect(got).toEqual(rows(sql, false));
});

it('5,000 statements in a row keep no list', () => {
  const c = compiled('SELECT id FROM Q WHERE a In (SELECT a FROM Q WHERE k = 5)');
  for (let i = 0; i < 5000; i++) run(db, c.sql, c.params);
  expect(listScopes()).toEqual(empty);
}, 120000);

it('the SQL of an uncorrelated In holds its inner query once, at every depth', () => {
  const one = compiled('SELECT id FROM Q WHERE a In (SELECT a FROM Q WHERE k = 7)').sql;
  const three = compiled('SELECT id FROM Q WHERE a In (SELECT a FROM Q WHERE a In (SELECT a FROM Q WHERE a In (SELECT a FROM Q WHERE k = 7)))').sql;
  const count = (sql: string, what: string): number => sql.split(what).length - 1;
  expect([count(one, 'bc_list('), count(one, 'bc_insub(')]).toEqual([1, 1]);
  expect([count(three, 'bc_list('), count(three, 'bc_insub(')]).toEqual([3, 3]);
  expect(count(three, 'k = ') + count(three, '"k" = ')).toBe(count(one, 'k = ') + count(one, '"k" = '));
  expect(three).not.toContain('bc_alive');
  expect(compiled('SELECT id FROM P WHERE b In (SELECT b FROM Q WHERE Q.k = P.k)').sql).toContain('bc_listb(');
});

// An action query reads its rows first (one statement, every row), then writes them: a list is never read again after a write.
// T holds (v, w) = (1, 2), (2, 3), (3, 4). `w = w + 1 WHERE v In (SELECT w FROM T)`: the list is {2, 3, 4}, the rows are those of v 2 and 3,
// so w becomes 2, 4, 5. A list read again after each write would see {2, 4, 4} when it reaches the third row and give 2, 4, 4.
const reseed = (): void => {
  db.exec('DELETE FROM "T"');
  for (const [v, w] of [[1, 2], [2, 3], [3, 4]]) db.prepare('INSERT INTO "T" ("v", "w") VALUES (?, ?)').run(v, w);
};
const column = (name: string): unknown[] => (db.prepare(`SELECT "${name}" FROM "T" ORDER BY rowid`).all() as Record<string, unknown>[]).map((r) => Number(r[name]));
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
const opts0 = { skipFailures: false, replaceTable: false };
const FORMS: [string, string, string][] = [
  ['native', 'SELECT w FROM T', ' IN (SELECT'],
  ['general (the list in its scope)', 'SELECT w + 0 FROM T', 'bc_list('],
  ['correlated (the BLOB)', 'SELECT w + 0 FROM T AS T2 WHERE T2.id > T.id - 100', 'bc_listb('],
];
for (const [name, list, marker] of FORMS) {
  it(`an action query on the same table writes the rows chosen before any write: ${name}`, async () => {
    reseed();
    const where = `v In (${list})`;
    expect(compiled(`SELECT id FROM T WHERE ${where}`).sql).toContain(marker);
    expect(rows(`SELECT v FROM T WHERE ${where}`)).toEqual(rows(`SELECT v FROM T WHERE ${where}`, false));
    expect(rows(`SELECT v FROM T WHERE ${where}`).map((r) => r.split('|').pop())).toEqual(['2', '3']);
    expect(await runAction(db, { kind: 'sql', sql: `UPDATE T SET w = w + 1 WHERE ${where}` }, {}, opts0, ctx)).toEqual({ ok: true, count: 2 });
    expect(column('w')).toEqual([2, 4, 5]);
    reseed();
    expect(await runAction(db, { kind: 'sql', sql: `DELETE FROM T WHERE ${where}` }, {}, opts0, ctx)).toEqual({ ok: true, count: 2 });
    expect(column('v')).toEqual([1]);
    expect(listScopes()).toEqual(empty);
  });
}
