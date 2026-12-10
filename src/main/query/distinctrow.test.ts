// DISTINCTROW as Access: every expected result below was read from DAO (DAO.DBEngine.120, same data, 2026-12-08).
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { printSql } from '../../shared/query/print';
import { parseSql } from '../../shared/query/sql-parser';
import { actionCount, runAction } from './action';
import { describeQuerySource, pageQuerySource } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string;
let session: Session;
let db: DatabaseSync;
const ctx = { info: localeInfo('en-US'), writeSeq: () => 0 };
const int = { numberSize: 'longInteger' as const };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdr-'));
  session = Session.create(path.join(dir, 't.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('Cust', [f('ID', 'autoNumber'), f('Region', 'shortText'), f('City', 'shortText')]));
  createTable(db, t('Ord', [f('OrdNo', 'autoNumber'), f('CID', 'number', int), f('Amt', 'number', int)]));
  createTable(db, t('Item', [f('IID', 'autoNumber'), f('OrdNo', 'number', int), f('Pname', 'shortText')]));
  createTable(db, t('Nopk', [f('A', 'number', int), f('B', 'number', int)]));
  for (const [r, c] of [['N', 'a'], ['N', 'a'], ['N', 'b'], ['S', 'c'], ['S', 'c']]) db.exec(`INSERT INTO "Cust" ("Region", "City") VALUES ('${r}', '${c}')`);
  [1, 1, 2, 4, 5, 5, 5].forEach((c, i) => db.exec(`INSERT INTO "Ord" ("CID", "Amt") VALUES (${c}, ${(i + 1) * 10})`));
  [1, 1, 2, 3, 3, 7].forEach((o, i) => db.exec(`INSERT INTO "Item" ("OrdNo", "Pname") VALUES (${o}, 'p${(i + 1) % 2}')`));
  for (const [a, b] of [[1, 1], [1, 1], [2, 2], [1, 1], [null, null]]) db.exec(`INSERT INTO "Nopk" VALUES (${a}, ${b})`);
  session.saveObject('query', 'qPlain', { formatVersion: '1.0', sql: 'SELECT Cust.Region, Cust.ID FROM Cust' }, null);
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const rows = (sql: string): string[] =>
  pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 1000 }, ctx).rows.map((r) => r.map((v) => String(v ?? '')).join('|')).sort();
const J = 'Cust INNER JOIN Ord ON Cust.ID = Ord.CID';

// [label, SQL, DAO's rows]
const CASES: [string, string, string[]][] = [
  ['one table: no effect', 'SELECT DISTINCTROW Region, City FROM Cust', ['N|a', 'N|a', 'N|b', 'S|c', 'S|c']],
  ['one table without a key: whole records kept', 'SELECT DISTINCTROW A, B FROM Nopk', ['1|1', '1|1', '1|1', '2|2', '|']],
  ['join, output from one table', `SELECT DISTINCTROW Cust.Region FROM ${J}`, ['N', 'N', 'S', 'S']],
  ['join, output from both: no effect', `SELECT DISTINCTROW Cust.Region, Ord.Amt FROM ${J}`,
    ['N|10', 'N|20', 'N|30', 'S|40', 'S|50', 'S|60', 'S|70']],
  ['join, the key of the one side', `SELECT DISTINCTROW Cust.ID FROM ${J}`, ['1', '2', '4', '5']],
  ['join, the many side only: every record', `SELECT DISTINCTROW Ord.CID FROM ${J}`, ['1', '1', '2', '4', '5', '5', '5']],
  ['T.*', `SELECT DISTINCTROW Cust.* FROM ${J}`, ['1|N|a', '2|N|a', '4|S|c', '5|S|c']],
  ['T.* of both: no effect', `SELECT DISTINCTROW Cust.*, Ord.* FROM ${J}`, ['1|N|a|1|1|10', '1|N|a|2|1|20', '2|N|a|3|2|30', '4|S|c|4|4|40', '5|S|c|5|5|50', '5|S|c|6|5|60', '5|S|c|7|5|70']],
  ['three tables, output from one', `SELECT DISTINCTROW Cust.Region FROM (${J}) INNER JOIN Item ON Ord.OrdNo = Item.OrdNo`, ['N', 'N', 'S']],
  ['three tables, output from two', `SELECT DISTINCTROW Cust.Region, Item.Pname FROM (${J}) INNER JOIN Item ON Ord.OrdNo = Item.OrdNo`,
    ['N|p0', 'N|p0', 'N|p1', 'N|p1', 'N|p1', 'S|p0']],
  ['three tables, Ord only', `SELECT DISTINCTROW Ord.CID FROM (${J}) INNER JOIN Item ON Ord.OrdNo = Item.OrdNo`, ['1', '1', '2', '5']],
  ['LEFT JOIN: a record without a match is one row', 'SELECT DISTINCTROW Cust.Region FROM Cust LEFT JOIN Ord ON Cust.ID = Ord.CID', ['N', 'N', 'N', 'S', 'S']],
  ['LEFT JOIN, the null-extended side', 'SELECT DISTINCTROW Ord.CID FROM Cust LEFT JOIN Ord ON Cust.ID = Ord.CID', ['', '1', '1', '2', '4', '5', '5', '5']],
  ['a saved query joined', 'SELECT DISTINCTROW qPlain.Region FROM qPlain INNER JOIN Ord ON qPlain.ID = Ord.CID', ['N', 'N', 'S', 'S']],
  ['a saved query alone: no effect', 'SELECT DISTINCTROW Region FROM qPlain', ['N', 'N', 'N', 'S', 'S']],
  ['an expression over one table', `SELECT DISTINCTROW Cust.Region & "x" AS X FROM ${J}`, ['Nx', 'Nx', 'Sx', 'Sx']],
  ['an expression over two tables', `SELECT DISTINCTROW Cust.Region & Ord.CID AS X FROM ${J}`, ['N1', 'N1', 'N2', 'S4', 'S5', 'S5', 'S5']],
  ['constants only: every combination', `SELECT DISTINCTROW 1 AS X FROM ${J}`, ['1', '1', '1', '1', '1', '1', '1']],
  ['a table order by an unnamed table', `SELECT DISTINCTROW Cust.Region FROM ${J} ORDER BY Ord.Amt DESC`, ['N', 'N', 'S', 'S']],
  ['WHERE', `SELECT DISTINCTROW Cust.Region FROM ${J} WHERE Ord.Amt > 20`, ['N', 'S', 'S']],
  ['TOP applies after the records, ties kept', `SELECT DISTINCTROW TOP 3 Cust.Region FROM ${J} ORDER BY Cust.Region`, ['N', 'N', 'S', 'S']],
  ['GROUP BY: no effect', `SELECT DISTINCTROW Cust.Region, Count(*) AS N FROM ${J} GROUP BY Cust.Region`, ['N|3', 'S|4']],
  ['totals without a group', `SELECT DISTINCTROW Count(*) AS N FROM ${J}`, ['7']],
  ['UNION ALL: each member by itself', `SELECT DISTINCTROW Cust.Region FROM ${J} UNION ALL SELECT DISTINCTROW Region FROM Cust`, ['N', 'N', 'N', 'N', 'N', 'S', 'S', 'S', 'S']],
  ['a subquery in the select', `SELECT DISTINCTROW Cust.Region FROM ${J} WHERE Ord.Amt IN (SELECT DISTINCTROW Amt FROM Ord)`, ['N', 'N', 'S', 'S']],
  ['a derived table', `SELECT DISTINCTROW s.Region FROM (SELECT DISTINCTROW Cust.Region, Cust.ID FROM ${J}) AS s`, ['N', 'N', 'S', 'S']],
  ['cross join, one table named', 'SELECT DISTINCTROW Cust.Region FROM Cust, Ord', ['N', 'N', 'N', 'S', 'S']],
  ['an alias is a record source of its own', 'SELECT DISTINCTROW a.Region FROM Cust AS a INNER JOIN Cust AS b ON a.Region = b.Region', ['N', 'N', 'N', 'S', 'S']],
  ['records without a key are told apart', 'SELECT DISTINCTROW Nopk.A FROM Nopk INNER JOIN Cust ON Nopk.A = Cust.ID', ['1', '1', '1', '2']],
  ['records without a key, the other table', 'SELECT DISTINCTROW Cust.ID FROM Nopk INNER JOIN Cust ON Nopk.A = Cust.ID', ['1', '2']],
];

it.each(CASES)('%s', (_label, sql, expected) => {
  expect(rows(sql)).toEqual([...expected].sort());
});

it('DISTINCT stays DISTINCT', () => {
  expect(rows(`SELECT DISTINCT Cust.Region FROM ${J}`)).toEqual(['N', 'S']);
  expect(rows('SELECT DISTINCT Region, City FROM Cust')).toEqual(['N|a', 'N|b', 'S|c']);
});

it('prints and parses back as DISTINCTROW, and DISTINCT with it is refused', () => {
  const sql = printSql(parseSql(`SELECT DISTINCTROW TOP 2 Cust.Region FROM ${J}`));
  expect(sql).toContain('SELECT DISTINCTROW TOP 2');
  expect(printSql(parseSql(sql))).toBe(sql);
  expect(() => parseSql('SELECT DISTINCT DISTINCTROW Region FROM Cust')).toThrow();
  expect(printSql(parseSql('DELETE DISTINCTROW Cust.* FROM Cust INNER JOIN Ord ON Cust.ID = Ord.CID'))).toContain('DELETE DISTINCTROW');
  expect(printSql(parseSql('UPDATE DISTINCTROW Cust INNER JOIN Ord ON Cust.ID = Ord.CID SET Cust.City = "z"'))).toContain('UPDATE DISTINCTROW');
});

it('pages of a DISTINCTROW query: two consecutive pages, a filter with a function, a sort with ties', () => {
  const ref = { kind: 'sql', sql: `SELECT DISTINCTROW Cust.ID, Cust.Region FROM ${J} ORDER BY Cust.Region` } as const;
  const p1 = pageQuerySource(db, ref, { offset: 0, limit: 3 }, ctx), p2 = pageQuerySource(db, ref, { offset: 3, limit: 3 }, ctx);
  expect(p1.total).toBe(4);
  expect([...p1.rows, ...p2.rows].map((r) => r[0]).sort()).toEqual([1, 2, 4, 5]);
  const f1 = pageQuerySource(db, ref, { offset: 0, limit: 10, where: 'Left([Region], 1) = "S"' }, ctx);
  expect(f1.rows.map((r) => r[0]).sort()).toEqual([4, 5]);
  const s = pageQuerySource(db, ref, { offset: 0, limit: 2, sort: [{ field: 'Region', dir: 'desc' }] }, ctx);
  const s2 = pageQuerySource(db, ref, { offset: 2, limit: 2, sort: [{ field: 'Region', dir: 'desc' }] }, ctx);
  expect([...s.rows, ...s2.rows].map((r) => r[1])).toEqual(['S', 'S', 'N', 'N']);
  expect(new Set([...s.rows, ...s2.rows].map((r) => r[0])).size).toBe(4);
});

it('a DISTINCTROW query stays updatable, a DISTINCT one does not (DAO: dynaset edit OK / read only)', () => {
  expect(describeQuerySource(db, { kind: 'sql', sql: 'SELECT DISTINCTROW ID, Region FROM Cust' }, ctx.info)).toMatchObject({ updatable: true });
  expect(describeQuerySource(db, { kind: 'sql', sql: `SELECT DISTINCTROW Cust.ID, Cust.Region FROM ${J}` }, ctx.info)).toMatchObject({ updatable: true });
  expect(describeQuerySource(db, { kind: 'sql', sql: 'SELECT DISTINCT ID, Region FROM Cust' }, ctx.info)).toMatchObject({ updatable: false });
  const p = pageQuerySource(db, { kind: 'sql', sql: `SELECT DISTINCTROW Cust.ID, Cust.Region FROM ${J}` }, { offset: 0, limit: 10 }, ctx);
  expect(p.rows).toHaveLength(4);
  expect(p.rowids.every((r) => r !== null)).toBe(true);
});

// DAO: DELETE / UPDATE DISTINCTROW over a one-to-many join touch each record of the target once; INSERT … SELECT DISTINCTROW adds one row a combination.
const opts0 = { skipFailures: false, replaceTable: false };
const actx = { ...ctx, now: () => new Date(2026, 9, 23) };
const ids = (sql: string) => rows(sql);

it('DELETE DISTINCTROW removes each target record once, the same records as without it', async () => {
  const sql = `DELETE DISTINCTROW Cust.* FROM ${J}`;
  expect(actionCount(db, { kind: 'sql', sql }, {}, actx)).toEqual({ count: 4, table: 'Cust' });
  expect(await runAction(db, { kind: 'sql', sql }, {}, opts0, actx)).toEqual({ ok: true, count: 4 });
  expect(ids('SELECT ID FROM Cust')).toEqual(['3']);
  expect(ids('SELECT OrdNo FROM Ord')).toHaveLength(7);
});

it('DELETE DISTINCTROW with a WHERE on the other table', async () => {
  expect(await runAction(db, { kind: 'sql', sql: `DELETE DISTINCTROW Cust.* FROM ${J} WHERE Ord.Amt > 40` }, {}, opts0, actx)).toEqual({ ok: true, count: 1 });
  expect(ids('SELECT ID FROM Cust')).toEqual(['1', '2', '3', '4']);
});

it('UPDATE DISTINCTROW changes each record of the table it sets once', async () => {
  createTable(db, t('Cnt', [f('ID', 'autoNumber'), f('N', 'number', int)]));
  [1, 2, 3].forEach(() => db.exec('INSERT INTO "Cnt" ("N") VALUES (0)'));
  expect(await runAction(db, { kind: 'sql', sql: 'UPDATE DISTINCTROW Cnt INNER JOIN Ord ON Cnt.ID = Ord.CID SET Cnt.N = Cnt.N + 1' }, {}, opts0, actx)).toMatchObject({ ok: true });
  expect(ids('SELECT ID, N FROM Cnt')).toEqual(['1|1', '2|1', '3|0']);
});

it('INSERT … SELECT DISTINCTROW adds a row a combination of the tables named', async () => {
  createTable(db, t('Dest', [f('Region', 'shortText'), f('N', 'number', int)]));
  expect(await runAction(db, { kind: 'sql', sql: `INSERT INTO Dest (Region, N) SELECT DISTINCTROW Cust.Region, 1 FROM ${J}` }, {}, opts0, actx)).toEqual({ ok: true, count: 4 });
  expect(ids('SELECT Region FROM Dest')).toEqual(['N', 'N', 'S', 'S']);
  expect(await runAction(db, { kind: 'sql', sql: `SELECT DISTINCTROW Cust.Region INTO Made FROM ${J}` }, {}, opts0, actx)).toEqual({ ok: true, count: 4 });
});

it('a query stored by an earlier version (Access\'s own text, DISTINCTROW in it) gives Access\'s rows as it opens, nothing re-imported', () => {
  // 0.8 / 0.9 imports kept the text Access saved: opening it needs no new import
  expect(session.saveObject('query', 'qOld', { formatVersion: '1.0', sql: `SELECT DISTINCTROW Cust.Region FROM (${J});` }, null)).toEqual({ ok: true });
  const p = pageQuerySource(db, { kind: 'query', name: 'qOld' }, { offset: 0, limit: 100 }, ctx);
  expect(p.rows.map((r) => r[0]).sort()).toEqual(['N', 'N', 'S', 'S']);
  expect(p.total).toBe(4);
  // as the query is a source of another one
  expect(rows('SELECT qOld.Region FROM qOld')).toEqual(['N', 'N', 'S', 'S']);
});
