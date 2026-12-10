// `x [Not] In (SELECT c ...)` of native integers is SQLite's own (compile.ts, nativeConjunct): the rows of the bc_* path (fastPath
// false), on random data with a fixed seed, and the neighbours that must stay bc_*. The two In queries of the query battery, reduced.
import { afterAll, beforeAll, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import type { SqlValue } from '../../shared/coerce';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect } from './compile';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const compiled = (sql: string, fastPath = true, values: Record<string, SqlValue> = { p: 7 }) =>
  compileSelect(bindQuery(parseSql(sql), catalog), values, { locale: 'fr-FR', fastPath });
const ordered = (sql: string, fastPath: boolean, values?: Record<string, SqlValue>): string[] => {
  const c = compiled(sql, fastPath, values);
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...c.params) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
const rows = (sql: string, fastPath: boolean, values?: Record<string, SqlValue>): string[] => ordered(sql, fastPath, values).sort();
const rowsOrError = (sql: string, fastPath: boolean, values?: Record<string, SqlValue>): string[] | string => {
  try { return rows(sql, fastPath, values); } catch (e) { return `error: ${String(e)}`; }
};

const BIG = 2n ** 53n;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcinsub-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  let seed = 20261208;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  createTable(db, t('A', [f('id', 'autoNumber'), f('txt', 'shortText'), f('n', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' })]));
  createTable(db, t('B', [f('id', 'autoNumber'), f('aid', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('x', 'number', { numberSize: 'integer' })]));
  createTable(db, t('C', [f('id', 'autoNumber')]));
  createTable(db, t('D', [f('id', 'autoNumber'), f('d', 'dateTime')]));
  db.exec('CREATE TABLE "X" ("extInt" INTEGER, "t" TEXT)'); // adopted: no CHECK, anything in extInt
  db.exec('BEGIN');
  const ids = new Set<bigint>([-5n, 7n, 9n, BIG - 1n, BIG, BIG + 1n]);
  while (ids.size < 120) ids.add(BigInt(int(-5, 200)));
  const a = db.prepare('INSERT INTO "A" ("id", "txt", "n") VALUES (?, ?, ?)');
  for (const id of ids) a.run(id, pick(['a', 'b', null]), pick([null, -5, 7, 7.5, 9, int(-5, 60), int(-5, 60)]));
  const b = db.prepare('INSERT INTO "B" ("aid", "x") VALUES (?, ?)');
  for (let i = 0; i < 80; i++) b.run(pick([null, 7, 7.5, 9, -5, int(-5, 60)]), pick([null, int(-3, 3)]));
  for (const id of [7n, 9n, BIG, BIG + 1n]) db.prepare('INSERT INTO "C" ("id") VALUES (?)').run(id);
  db.prepare('INSERT INTO "D" ("d") VALUES (?)').run('2025-03-01 00:00:00');
  const x = db.prepare('INSERT INTO "X" ("extInt", "t") VALUES (?, ?)');
  for (let i = 0; i < 80; i++) x.run(pick<SqlValue | bigint>([null, 7, 9, '7', 'abc', 7.5, BIG + 1n, int(-5, 60)]), pick(['a', null]));
  // the battery's shape, reduced: Customers (AutoNumber ID, City), Orders (indexed Long Integer Customer, about 2 % Null, Freight)
  createTable(db, t('Customers', [f('ID', 'autoNumber'), f('Name', 'shortText'), f('City', 'shortText')]));
  createTable(db, t('Orders', [f('ID', 'autoNumber'), f('Customer', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('Freight', 'currency')]));
  const cities = ['Lyon', 'LYON', 'Paris', 'Lyôn', 'Marseille', 'lyon', 'Nantes', 'Lille'];
  const ic = db.prepare('INSERT INTO "Customers" ("Name", "City") VALUES (?, ?)');
  for (let i = 0; i < 2000; i++) ic.run(`Customer ${i + 1}`, cities[i % 8]);
  const io = db.prepare('INSERT INTO "Orders" ("Customer", "Freight") VALUES (?, ?)');
  for (let i = 0; i < 20000; i++) io.run(rnd() < 0.02 ? null : 1 + int(0, 1999), Math.round(rnd() * 10000) / 100);
  db.exec('COMMIT');
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A native `IN (SELECT "c0" FROM (` in the statement. */
const NATIVE = /IN \(SELECT "c0" FROM \(/;
const CASES: [string, 'native' | 'bc', Record<string, SqlValue>?][] = [
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B)', 'native'],
  ['SELECT * FROM A WHERE n Not In (SELECT aid FROM B)', 'native' /* a Null in the list: Null, no row (Access, as SQL) */],
  ['SELECT * FROM A WHERE n Not In (SELECT aid FROM B WHERE aid Is Not Null)', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B WHERE x > 1000)', 'native' /* an empty list */],
  ['SELECT * FROM A WHERE n Not In (SELECT aid FROM B WHERE x > 1000)', 'native' /* an empty list: Not In is True even for a Null n */],
  ['SELECT * FROM A WHERE id In (SELECT aid FROM B)', 'native' /* AutoNumber against a bounded column */],
  ['SELECT * FROM A WHERE id Not In (SELECT aid FROM B)', 'native'],
  ['SELECT * FROM B WHERE aid In (SELECT id FROM A)', 'native'],
  ['SELECT * FROM B WHERE aid Not In (SELECT id FROM A)', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B WHERE B.x > 2)', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT DISTINCT aid FROM B)', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT TOP 5 aid FROM B WHERE aid Is Not Null ORDER BY aid)', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B WHERE B.x < A.n)', 'native' /* correlated */],
  ['SELECT * FROM A WHERE n Not In (SELECT aid FROM B WHERE B.x = A.id)', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT B.aid FROM B INNER JOIN A AS A2 ON A2.id = B.aid)', 'native'],
  ['SELECT * FROM A WHERE [p] In (SELECT aid FROM B)', 'native'],
  ['SELECT * FROM A WHERE 7 In (SELECT aid FROM B)', 'native'],
  ['SELECT * FROM A WHERE 8 Not In (SELECT aid FROM B WHERE aid <> 8)', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B) AND txt = "a"', 'native'],
  ['SELECT * FROM A WHERE txt = "a" AND n Not In (SELECT aid FROM B) AND id > 5', 'native'],
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B WHERE aid In (SELECT id FROM A))', 'native'],
  ['SELECT * FROM A WHERE [p] In (SELECT aid FROM B)', 'bc', { p: '7' }],
  ['SELECT * FROM A WHERE [p] In (SELECT aid FROM B)', 'bc', { p: 7.5 }],
  // not native
  ['SELECT * FROM A WHERE id In (SELECT id FROM C)', 'bc' /* two AutoNumbers beyond 2^53 */],
  ['SELECT * FROM A WHERE id Not In (SELECT id FROM C)', 'bc'],
  ['SELECT * FROM A WHERE n In (SELECT aid + 0 FROM B)', 'bc' /* an expression */],
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B GROUP BY aid)', 'bc'],
  ['SELECT * FROM A WHERE n In (SELECT Max(aid) FROM B)', 'bc'],
  ['SELECT * FROM A WHERE n Or 7 In (SELECT aid FROM B)', 'bc'],
  ['SELECT * FROM A WHERE n In (7, 9) Or n In (SELECT aid FROM B)', 'bc' /* an Or: not a conjunct */],
  ['SELECT * FROM X WHERE extInt In (SELECT aid FROM B)', 'bc' /* adopted: text possible */],
  ['SELECT * FROM A WHERE n In (SELECT extInt FROM X)', 'bc'],
  ['SELECT * FROM A WHERE txt In (SELECT t FROM X)', 'bc'],
  ['SELECT * FROM D WHERE d In (SELECT d FROM D)', 'bc' /* Date/Time */],
  ['SELECT * FROM A WHERE n In (SELECT aid FROM B WHERE x = (SELECT id FROM C))', 'bc' /* bc_one: fails the statement */],
  ['SELECT * FROM A WHERE id = 7 AND n In (SELECT aid FROM B WHERE x = (SELECT id FROM C))', 'bc'],
];
it.each(CASES)('same rows with and without fast path: %s (%s)', (sql, path, values) => {
  expect(NATIVE.test(compiled(sql, true, values).sql)).toBe(path === 'native');
  const native = rowsOrError(sql, true, values);
  // B.aid holds Nulls: a Not In over it keeps no row, as Access (and SQL) do
  if (/Not In \(SELECT aid FROM B\)/.test(sql)) expect(native).toEqual([]);
  else if (path === 'native' && !sql.includes('x > 1000')) expect(native.length).toBeGreaterThan(0);
  expect(native).toEqual(rowsOrError(sql, false, values));
});

it('random In subqueries: same rows (or same error) with and without the native path', () => {
  let seed = 8122026;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const OUT = ['A.id', 'A.n', 'A.n', 'A.txt', 'A.id'], INNER: [string, string[]][] = [['B', ['aid', 'x', 'id', 'aid', 'aid']], ['C', ['id']], ['X', ['extInt', 't']]];
  const crit = (cols: string[]): string => (rnd() < 0.5 ? '' : ` WHERE ${pick(cols)} ${pick(['> 7', 'Is Not Null', '<> 7', '= A.n', '< A.id'])}`);
  let nativeCount = 0;
  for (let i = 0; i < 1500; i++) {
    const [tb, cols] = pick(INNER), col = pick(cols);
    const inner = `SELECT ${pick(['', '', 'DISTINCT '])}${col} FROM ${tb}${crit(cols)}`;
    const sql = `SELECT * FROM A WHERE ${pick(OUT)} ${pick(['', 'Not '])}In (${inner})${rnd() < 0.3 ? ' AND A.id > 3' : ''}`;
    let a: string[] | string, b: string[] | string;
    try { a = rowsOrError(sql, true); b = rowsOrError(sql, false); } catch (e) { throw new Error(`${sql}: ${String(e)}`); }
    expect(a, sql).toEqual(b);
    if (NATIVE.test(compiled(sql).sql)) nativeCount++;
  }
  expect(nativeCount).toBeGreaterThan(200);
}, 120000);

it('SQLite serves the test with its own index (the outer column, or the list)', () => {
  const plan = (sql: string): string => { const c = compiled(sql); return (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...c.params) as { detail: string }[]).map((r) => r.detail).join(); };
  // unsorted, the order shows: the outer column's index would give the list's order, so the table is scanned and the list probed (the table's order)
  const unsorted = plan('SELECT * FROM Orders WHERE Customer In (SELECT ID FROM Customers WHERE City = "Lyon")');
  expect(unsorted).toMatch(/SCAN a0.*LIST SUBQUERY/);
  expect(unsorted).not.toMatch(/SEARCH a0 USING INDEX bcx_Orders/);
  expect(ordered('SELECT * FROM Orders WHERE Customer In (SELECT ID FROM Customers WHERE City = "Lyon")', true)).toEqual(ordered('SELECT * FROM Orders WHERE Customer In (SELECT ID FROM Customers WHERE City = "Lyon")', false));
  expect(plan('SELECT * FROM Orders WHERE Customer In (SELECT ID FROM Customers WHERE City = "Lyon")'.replace("SELECT *","SELECT Count(*) AS c"))).toMatch(/SEARCH a0 USING (COVERING )?INDEX bcx_Orders\.Customer \(Customer=\?\).*LIST SUBQUERY/);
  expect(plan('SELECT * FROM Customers WHERE ID Not In (SELECT Customer FROM Orders WHERE Customer Is Not Null)')).toMatch(/LIST SUBQUERY.*COVERING INDEX bcx_Orders\.Customer/);
});

it('TOP n without a sort keeps the table\'s order, and an Or that holds a subquery In stays bc_*', () => {
  const ordered = (sql: string, fastPath: boolean): string[] => {
    const c = compiled(sql, fastPath);
    const stmt = authorizedPrepare(db, c.sql);
    stmt.setReturnArrays(true);
    stmt.setReadBigInts(true);
    return (stmt.all(...c.params) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
  };
  const top = 'SELECT TOP 5 * FROM Orders WHERE Customer In (SELECT ID FROM Customers WHERE City = "Lyon")';
  expect(compiled(top).sql).toMatch(NATIVE);
  expect(ordered(top, true)).toEqual(ordered(top, false)); // the index on Customer would give them by customer
  // a subquery In is proved as a conjunct only: as a branch of an Or (native since the Or of native branches) it is not taken
  expect(compiled('SELECT * FROM A WHERE n In (7, 9) Or n In (SELECT aid FROM B)').sql).not.toMatch(NATIVE);
  expect(compiled('SELECT * FROM A WHERE id > 3 AND (n = 7 Or n In (SELECT aid FROM B))').sql).not.toMatch(NATIVE);
});

it('the two In queries of the battery, reduced, are fast and give the rows of the bc_* path', () => {
  const IN = 'SELECT [ID], [Customer] FROM [Orders] WHERE [Customer] In (SELECT [ID] FROM [Customers] WHERE [City] = \'Lyon\')';
  const NOT_IN = 'SELECT [ID], [Name] FROM [Customers] WHERE [ID] Not In (SELECT [Customer] FROM [Orders] WHERE [Customer] Is Not Null AND [Freight] > 50)';
  for (const sql of [IN, NOT_IN]) {
    expect(NATIVE.test(compiled(sql).sql)).toBe(true);
    const t0 = performance.now();
    const native = rows(sql, true);
    expect(performance.now() - t0, sql).toBeLessThan(2500); // the loop took 4 s and 6 s here, an idle machine
    expect(native.length).toBeGreaterThan(0);
    expect(native).toEqual(rows(sql, false));
  }
}, 120000);
