// Forms of Access SQL that the engine accepts (measured with DAO, see the audit queries-04, 05, 07, access-import-03, 04): ORDER BY a column number, > ALL / ANY / SOME,
// #21/10/2026#, DELETE with a list of fields, UNION after `;`, UPDATE of tables separated by commas.
import { beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { SqlValue } from '../../shared/coerce';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { createTable } from '../db/schema';
import { runAction } from './action';
import { bindQuery } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { pageQuerySource, queryCatalog, type QueryRef } from './source';

let db: DatabaseSync;
const info = localeInfo('en-US');
const ctx = { info, writeSeq: () => 0, now: () => new Date(2026, 0, 1) };
const sql = (text: string): QueryRef => ({ kind: 'sql', sql: text });
const rows = (text: string): SqlValue[][] => pageQuerySource(db, sql(text), { offset: 0, limit: 100 }, ctx).rows;
const run = (text: string) => runAction(db, sql(text), {}, { skipFailures: false, replaceTable: false }, ctx);

beforeEach(() => {
  db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl);
  createTable(db, t('P', [f('Id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Name', 'shortText'), f('Price', 'number', { numberSize: 'double' }), f('Day', 'dateTime')]));
  createTable(db, t('Q', [f('Id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Cost', 'number', { numberSize: 'double' })]));
  db.exec(`INSERT INTO P VALUES (1, 'b', 30, '2026-10-21 00:00:00'), (2, 'a', 10, '2026-10-05 00:00:00'), (3, 'c', 20, '2026-11-01 00:00:00');
    INSERT INTO Q VALUES (1, 15), (2, 25), (3, 5)`);
});

describe('ORDER BY a column number', () => {
  it('in a SELECT, in a UNION, descending', () => {
    expect(rows('SELECT Name, Price FROM P ORDER BY 1').map((r) => r[0])).toEqual(['a', 'b', 'c']);
    expect(rows('SELECT Name, Price FROM P ORDER BY 2 DESC').map((r) => r[0])).toEqual(['b', 'c', 'a']);
    expect(rows('SELECT Name AS N, Price FROM P UNION ALL SELECT Name, Price FROM P ORDER BY 1').map((r) => r[0])).toEqual(['a', 'a', 'b', 'b', 'c', 'c']);
    expect(rows('SELECT Name, Price FROM P UNION SELECT Name, Price FROM P ORDER BY 2 DESC').map((r) => r[0])).toEqual(['b', 'c', 'a']);
  });
});

describe('> ALL, ANY, SOME', () => {
  it('compares with the column of the subquery', () => {
    expect(rows('SELECT Id FROM P WHERE Price > ALL (SELECT Cost FROM Q)').map((r) => r[0])).toEqual([1]);
    expect(rows('SELECT Id FROM P WHERE Price > ANY (SELECT Cost FROM Q) ORDER BY 1').map((r) => r[0])).toEqual([1, 2, 3]);
    expect(rows('SELECT Id FROM P WHERE Price < SOME (SELECT Cost FROM Q) ORDER BY 1').map((r) => r[0])).toEqual([2, 3]);
    expect(rows('SELECT Id FROM P WHERE Price = ANY (SELECT Cost FROM Q)')).toEqual([]);
  });
  it('a Null in the subquery, an empty subquery, a Null on the left: as the engine (DAO: T 10,20,30,Null; U 15,25,Null; E empty; N Null)', () => {
    db.exec('CREATE TABLE T (v INTEGER); CREATE TABLE U (c INTEGER); CREATE TABLE E (c INTEGER); CREATE TABLE N (c INTEGER); INSERT INTO T VALUES (10),(20),(30),(NULL); INSERT INTO U VALUES (15),(25),(NULL); INSERT INTO N VALUES (NULL)');
    const r = (where: string) => rows(`SELECT v FROM T WHERE ${where} ORDER BY v`).map((x) => x[0]);
    expect(r('v > ALL (SELECT c FROM U)')).toEqual([]);
    expect(r('v > ANY (SELECT c FROM U)')).toEqual([20, 30]);
    expect(r('v < ALL (SELECT c FROM U)')).toEqual([]);
    expect(r('v < ANY (SELECT c FROM U)')).toEqual([10, 20]);
    expect(r('v = ANY (SELECT c FROM U)')).toEqual([]);
    expect(r('v <> ALL (SELECT c FROM U)')).toEqual([]);
    expect(r('NOT (v > ALL (SELECT c FROM U))')).toEqual([]);   // the engine reads it as v <= ALL: unknown for every row
    expect(r('NOT (v > ANY (SELECT c FROM U))')).toEqual([10, 20]);   // v <= ANY
    expect(r('NOT (v > ALL (SELECT c FROM E))')).toEqual([null, 10, 20, 30]);
    expect(r('v > ALL (SELECT c FROM E)')).toEqual([null, 10, 20, 30]);
    expect(r('v > ANY (SELECT c FROM E)')).toEqual([]);
    expect(r('v <> ALL (SELECT c FROM E)')).toEqual([null, 10, 20, 30]);
    for (const w of ['v > ALL (SELECT c FROM N)', 'v > ANY (SELECT c FROM N)', 'v <> ALL (SELECT c FROM N)']) expect(r(w), w).toEqual([]);
  });
});

describe('a day written day/month in SQL view', () => {
  it('#21/10/2026# is October 21, as the engine reads it', () => {
    expect(rows('SELECT Id FROM P WHERE Day = #21/10/2026#').map((r) => r[0])).toEqual([1]);
    expect(rows('SELECT Id FROM P WHERE Day = #10/21/2026#').map((r) => r[0])).toEqual([1]);
  });
});

describe('other forms', () => {
  it('SELECT ALL, a derived table without a name', () => {
    expect(rows('SELECT ALL Id FROM P ORDER BY 1').map((r) => r[0])).toEqual([1, 2, 3]);
    expect(rows('SELECT Count(*) FROM (SELECT DISTINCT Id FROM P)')).toEqual([[3]]);
  });
});

describe('an unknown function or field is named', () => {
  it('at run time', () => {
    expect(() => rows('SELECT Foo(Id) FROM P')).toThrow('bc:invalidQuery|unknownFunction|7|Foo');
    expect(() => rows('SELECT Nope FROM P')).toThrow('bc:missingParameter||Nope');   // as Access: an unknown name is a parameter; the prompt asks it by its name
  });
});

describe('action forms', () => {
  it('DELETE with a list of fields, DELETE T.*, DELETE FROM', async () => {
    expect(await run('DELETE P.Name, P.Price FROM P WHERE P.Id = 1')).toMatchObject({ ok: true, count: 1 });
    expect(await run('DELETE P.* FROM P WHERE P.Id = 2')).toMatchObject({ ok: true, count: 1 });
    expect(await run('DELETE FROM P WHERE Id = 3')).toMatchObject({ ok: true, count: 1 });
    expect(rows('SELECT Id FROM P')).toEqual([]);
  });
  it('UPDATE of tables separated by commas', async () => {
    expect(await run('UPDATE P, Q SET P.Price = Q.Cost WHERE P.Id = Q.Id')).toMatchObject({ ok: true, count: 3 });
    expect(rows('SELECT Id, Price FROM P ORDER BY 1')).toEqual([[1, 15], [2, 25], [3, 5]]);
  });
  it('a UNION whose first SELECT ends with `;`', () => {
    expect(rows('SELECT Id FROM P WHERE Id = 1;\nUNION SELECT Id FROM P WHERE Id = 2;').map((r) => r[0]).sort()).toEqual([1, 2]);
  });
});

describe('measured with DAO on Ord(Id, Cat, CustId, Grp) and Cust(Id, Name, Tag)', () => {
  beforeEach(() => {
    createTable(db, t('Ord', [f('Id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Cat', 'shortText'), f('CustId', 'number', { numberSize: 'longInteger' }), f('Grp', 'number', { numberSize: 'longInteger' })]));
    createTable(db, t('Cust', [f('Id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Name', 'shortText'), f('Tag', 'shortText')]));
    for (let i = 1; i <= 6; i++) db.exec(`INSERT INTO Ord VALUES (${i}, 'c${i}', ${i % 3}, ${i % 2})`);
    for (let i = 0; i < 3; i++) db.exec(`INSERT INTO Cust VALUES (${i}, 'n${i}', 't${i}')`);
  });
  it('ORDER BY the number of a column of * or T.*, out of range refused', () => {
    expect(rows('SELECT * FROM Ord ORDER BY 2 DESC').map((r) => r[0])).toEqual([6, 5, 4, 3, 2, 1]);
    expect(rows('SELECT Ord.*, Cust.Name FROM Ord INNER JOIN Cust ON Ord.CustId = Cust.Id ORDER BY 5 DESC, 1').map((r) => r[0])).toEqual([2, 5, 1, 4, 3, 6]);
    expect(() => rows('SELECT Id FROM Ord ORDER BY 3')).toThrow('bc:queryBind|orderPosition|3');
    expect(() => rows('SELECT Id FROM Ord ORDER BY 0')).toThrow('bc:queryBind|orderPosition|0');
  });
  it('ORDER BY the number of a constant column sorts nothing (the engine: every row, TOP keeps the ties)', () => {
    expect(rows('SELECT 7 AS a FROM Ord ORDER BY 1')).toHaveLength(6);
    expect(rows('SELECT Id, 5 AS x FROM Ord ORDER BY 2, 1 DESC').map((r) => r[0])).toEqual([6, 5, 4, 3, 2, 1]);
    expect(rows('SELECT TOP 2 Id, 1 AS x FROM Ord ORDER BY 2')).toHaveLength(6);
    expect(rows('SELECT DISTINCT 9 AS a, Grp FROM Ord ORDER BY 1, 2').map((r) => r[1])).toEqual([0, 1]);
    expect(rows('SELECT 9 AS a, Grp, Count(*) FROM Ord GROUP BY Grp ORDER BY 1, 2 DESC').map((r) => r[1])).toEqual([1, 0]);
    expect(rows('SELECT 9 AS a, Id FROM Ord UNION SELECT 8, Id FROM Ord ORDER BY 1, 2').map((r) => r[0])).toEqual([8, 8, 8, 8, 8, 8, 9, 9, 9, 9, 9, 9]);
    expect(rows('SELECT 9, Id FROM Ord UNION SELECT 8, Id FROM Ord ORDER BY 1, 2')).toHaveLength(12);
  });
  it('a correlated ALL / ANY / SOME sees the outer row', () => {
    expect(rows('SELECT O1.Id FROM Ord AS O1 WHERE O1.Id > ALL (SELECT Id FROM Ord AS O2 WHERE O2.Grp = O1.Grp AND O2.Id < 3) ORDER BY 1').map((r) => r[0])).toEqual([3, 4, 5, 6]);
    expect(rows('SELECT O1.Id FROM Ord AS O1 WHERE O1.Id > ANY (SELECT Id FROM Ord AS O2 WHERE O2.Grp = O1.Grp AND O2.Id < 3) ORDER BY 1').map((r) => r[0])).toEqual([3, 4, 5, 6]);
  });
  it('DELETE of a list of fields over a join is refused as the engine does; DELETE T.* over a join runs', async () => {
    expect(() => rows('SELECT 1 FROM Ord')).not.toThrow();
    await expect(run('DELETE Ord.Id, Ord.Cat FROM Ord INNER JOIN Cust ON Ord.CustId = Cust.Id')).rejects.toThrow('bc:queryBind|deleteTable');
    expect(rows('SELECT Id FROM Ord')).toHaveLength(6);
    expect(await run('DELETE Ord.* FROM Ord INNER JOIN Cust ON Ord.CustId = Cust.Id WHERE Cust.Id = 1')).toMatchObject({ ok: true, count: 2 });
    expect(rows('SELECT Id FROM Ord')).toHaveLength(4);
  });
  it('UPDATE A, B writes both tables and counts the joined rows once (engine: 4 after the delete above)', async () => {
    await run('DELETE Ord.* FROM Ord INNER JOIN Cust ON Ord.CustId = Cust.Id WHERE Cust.Id = 1');
    expect(await run("UPDATE Ord, Cust SET Ord.Cat = 'x', Cust.Tag = 'y' WHERE Ord.CustId = Cust.Id")).toMatchObject({ ok: true, count: 4 });
    expect(rows('SELECT Cat, Tag FROM Ord INNER JOIN Cust ON Ord.CustId = Cust.Id')).toEqual(Array(4).fill(['x', 'y']));
    expect(await run("UPDATE Ord INNER JOIN Cust ON Ord.CustId = Cust.Id SET Ord.Cat = 'z', Cust.Tag = 'w'")).toMatchObject({ ok: true, count: 4 });
  });
});

describe('the one type of IIf, Switch and Choose over several types (types and values measured with DAO)', () => {
  beforeEach(() => {
    createTable(db, t('M', [f('Id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('D', 'dateTime'), f('N', 'number', { numberSize: 'double' }), f('C', 'currency'), f('S', 'shortText'), f('B', 'yesNo')]));
    db.exec("INSERT INTO M VALUES (1, '2026-10-21 12:30:00', 2.5, 35000, 'x', 1)");
  });
  it.each([
    ['Int(D)', 'dateTime', '2026-10-21 00:00:00'], ['Fix(D)', 'dateTime', '2026-10-21 00:00:00'],
    ['IIf(Id=0,#6/23/2025#,Int(D))', 'dateTime', '2026-10-21 00:00:00'], ['IIf(Id=0,#6/23/2025#,N)', 'dateTime', '1900-01-01 12:00:00'],
    ['IIf(Id=0,#6/23/2025#,5)', 'dateTime', '1900-01-04 00:00:00'], ['IIf(Id=0,N,D)', 'dateTime', '2026-10-21 12:30:00'],
    ['IIf(Id=0,IIf(Id=0,D,5),7)', 'dateTime', '1900-01-06 00:00:00'], ['IIf(Id=1,IIf(Id=0,D,5),D)', 'dateTime', '1900-01-04 00:00:00'],
    ['IIf(Id=0,#6/23/2025#,B)', 'dateTime', '1899-12-29 00:00:00'],
    ['Switch(Id<1,1.5,Id<99,Hour(D))', 'number', 12], ['Switch(Id<1,#6/23/2025#,Id<99,Int(D))', 'dateTime', '2026-10-21 00:00:00'],
    ['Switch(Id<1,#6/23/2025#,Id<99,5)', 'dateTime', '1900-01-04 00:00:00'], ['Switch(Id<99,D)', 'dateTime', '2026-10-21 12:30:00'],
    ['Switch(Id<1,"a",Id<99,5)', 'shortText', '5'], ['Choose(2,1.5,Hour(D))', 'number', 12],
    ['IIf(Id=0,B,N)', 'number', 2.5], ['IIf(Id=0,1.5,B)', 'number', -1], ['IIf(Id>0,B,0)', 'number', -1], ['IIf(Id>0,B,Id>0)', 'yesNo', 1], ['IIf(Id=0,"a",B)', 'shortText', '-1'],
  ])('%s: %s, %s', (x, type, value) => {
    expect(bindQuery(parseSql(`SELECT ${x} AS v FROM M`), queryCatalog(db)).columns[0]!.type).toBe(type);
    expect(rows(`SELECT ${x} AS v FROM M`)).toEqual([[value]]);
    expect(rows(`SELECT Q.v FROM (SELECT ${x} AS v FROM M) AS Q`)).toEqual([[value]]);
  });
});
