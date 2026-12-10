// Task 12: the native path for integer equalities gives the rows of the bc_* path, on random data (Null, negatives, integers
// around 2^53, an adopted table holding text and decimals in an INTEGER column), with a fixed seed.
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
import { compileAction, compileSelect } from './compile';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const compiled = (sql: string, fastPath = true, values: Record<string, SqlValue> = { p: 7 }) =>
  compileSelect(bindQuery(parseSql(sql), catalog), values, { locale: 'fr-FR', fastPath });
/** Rows as strings, in the order SQLite returns them, integers read exactly (bigint). */
const ordered = (sql: string, fastPath: boolean, values?: Record<string, SqlValue>): string[] => {
  const c = compiled(sql, fastPath, values);
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...c.params) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
/** The same, sorted (the two plans may read in different orders). */
const rows = (sql: string, fastPath: boolean, values?: Record<string, SqlValue>): string[] => ordered(sql, fastPath, values).sort();

/** A query whose rows have a visible order: no ORDER BY, GROUP BY, DISTINCT or aggregate, and no join: a native join key gives the planner an index, so it may walk the join the other way round than fastPath false does (the same rows; reported, see sameOrder for the joins whose order is kept). Counted in inOrder. */
let inOrder = 0;
const shows = (sql: string): boolean => !/ORDER BY|GROUP BY|DISTINCT|JOIN|FROM \w+, |\b(?:Count|Max|Min|Sum|Avg)\(/i.test(sql);
/** The rows of the native path and of fastPath false: in order where the order shows (the table's, as 0.9.2), else as sets. */
const sameRows = (sql: string, values?: Record<string, SqlValue>): string[] => {
  const a = shows(sql) ? ordered(sql, true, values) : rows(sql, true, values);
  if (shows(sql)) inOrder++;
  expect(a, sql).toEqual(shows(sql) ? ordered(sql, false, values) : rows(sql, false, values));
  return a;
};

const BIG = 2n ** 53n;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcfast-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  let seed = 20261023;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

  createTable(db, t('A', [f('id', 'autoNumber'), f('txt', 'shortText'), f('n', 'number', { numberSize: 'longInteger' })]));
  createTable(db, t('B', [f('id', 'autoNumber'), f('aid', 'number', { numberSize: 'longInteger' }), f('x', 'number', { numberSize: 'integer' })]));
  createTable(db, t('C', [f('id', 'autoNumber')]));
  createTable(db, t('D', [f('id', 'autoNumber'), f('k', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('b', 'number', { numberSize: 'byte' }),
    f('d', 'dateTime', { indexed: 'yesDuplicates' }), f('cur', 'currency'), f('dbl', 'number', { numberSize: 'double' })]));
  createTable(db, t('E', [f('id', 'autoNumber'), f('p1', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('p2', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' })]));
  db.exec('CREATE TABLE "X" ("extInt" INTEGER, "t" TEXT)'); // adopted: no CHECK, anything in extInt

  db.exec('BEGIN'); // one commit for the whole seed (still 30 % faster than 900 of them with synchronous=OFF)
  const ids = new Set<bigint>([-5n, -1n, 7n, 9n, BIG - 1n, BIG, BIG + 1n]);
  while (ids.size < 300) ids.add(BigInt(int(-20, 400)));
  const a = db.prepare('INSERT INTO "A" ("id", "txt", "n") VALUES (?, ?, ?)');
  for (const id of ids) a.run(id, pick(['a', 'A', 'ab', 'AB', 'b', null]), pick([null, -7, 0, 7, 7.5, 9, 2147483647, -2147483648, int(-10, 10)]));
  const b = db.prepare('INSERT INTO "B" ("aid", "x") VALUES (?, ?)');
  // a REAL passes the CHECK range of an integer column: 7.5 and -5.5 among the integers
  for (let i = 0; i < 300; i++) b.run(pick([null, 7, 7.5, 9, -5, -5.5, 2147483647, -2147483648, int(-20, 400)]), pick([null, int(-5, 5)]));
  for (const id of [7n, 9n, BIG, BIG + 1n]) db.prepare('INSERT INTO "C" ("id") VALUES (?)').run(id);
  const x = db.prepare('INSERT INTO "X" ("extInt", "t") VALUES (?, ?)');
  for (let i = 0; i < 300; i++) x.run(pick<SqlValue | bigint>([null, 7, 9, '7', ' 9', 'abc', 7.5, BIG + 1n, int(-20, 400)]), pick(['a', 'A', null]));
  // D: indexed Long Integer k (Nulls, the CHECK bounds, a REAL), a Byte, a Date/Time of every stored shape (see the Date/Time test)
  const DATES = [null, '2025-03-01 00:00:00', '2025-03-01 10:30:00', '2025-03-31 23:59:59', '2025-04-01 00:00:00', '2025-03-01', '2025-03-01T10:30:00', '1899-12-29 06:00:00', '1899-12-29 18:00:00',
    '1899-12-30 00:00:00', '1899-12-30 12:00:00', '0100-01-01 00:00:00', '9999-12-31 23:59:59', '2025-02-30 00:00:00', 'abc'];
  const d = db.prepare('INSERT INTO "D" ("k", "b", "d", "cur", "dbl") VALUES (?, ?, ?, ?, ?)');
  for (let i = 0; i < 400; i++) d.run(pick([null, -5, 0, 5, 7, 7.5, 50, 255, 2147483647, -2147483648, int(-20, 400), int(-20, 400)]), pick([null, 0, 7, 7.5, 255, int(0, 20)]), pick(DATES), pick([null, 1.5, 7, -3.25]), pick([null, 7, 7.5, 1e300]));
  const e = db.prepare('INSERT INTO "E" ("p1", "p2") VALUES (?, ?)');
  for (let i = 0; i < 400; i++) e.run(pick([null, int(0, 60)]), pick([null, int(0, 60)]));
  db.exec('COMMIT');
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A native comparison, BETWEEN, IN or IS NULL in the statement (the bc_* forms bind their operator and name no column operator). */
const NATIVE = /(?:"|\?|\)) (?:=|<>|<=?|>=?|BETWEEN|NOT IN|IN|IS (?:NOT )?NULL)(?: |$)/;
/** [SQL, path expected with fastPath (some native `=` in the statement, or bc_* only), parameter values]. */
const CASES: [string, 'native' | 'bc', Record<string, SqlValue>?][] = [
  ['SELECT * FROM A INNER JOIN B ON A.id = B.aid', 'native'],
  ['SELECT * FROM A LEFT JOIN B ON A.id = B.aid AND B.x > 2', 'native'],
  ['SELECT * FROM A WHERE id = 7 AND txt Like "a*"', 'native'],
  ['SELECT * FROM A WHERE id = [p]', 'native'],
  ['SELECT * FROM A WHERE id = 7 Or id = 9', 'native'],
  ['SELECT * FROM X INNER JOIN B ON X.extInt = B.aid', 'bc' /* adopted table: external, no native path */],
  // beyond the brief
  ['SELECT * FROM A WHERE id = [p]', 'bc', { p: '7' }], // a text value
  ['PARAMETERS [q] Long; SELECT * FROM B WHERE aid = [q] AND x Is Not Null', 'native', { q: -5 }],
  ['SELECT * FROM A INNER JOIN C ON A.id = C.id', 'bc' /* two AutoNumbers beyond 2^53 */],
  ['SELECT * FROM A WHERE id = 9007199254740991', 'native'],
  ['SELECT * FROM A WHERE id = 9007199254740993', 'bc' /* not a safe integer */],
  ['SELECT * FROM A INNER JOIN B ON B.aid = A.n AND A.txt = "a" AND 7 = 7', 'native' /* 7.5 = 7.5 on both paths */],
  ['SELECT * FROM A, B WHERE A.n = B.aid AND (B.x = 1 Or B.x Is Null)', 'native'],
  ['SELECT aid, Count(*) FROM B GROUP BY aid HAVING aid = 7 AND Count(*) > 0', 'native'],
  ['SELECT * FROM A WHERE Exists (SELECT * FROM B WHERE B.aid = A.id AND B.x <> 1)', 'native' /* the inner WHERE */],
  ['SELECT * FROM A INNER JOIN (SELECT aid FROM B) AS D ON A.id = D.aid', 'native' /* a derived table's column: a field passed through */],
  ['SELECT * FROM A INNER JOIN (SELECT aid + 0 AS k FROM B) AS D ON A.id = D.k', 'bc' /* a derived table's expression */],
  ['SELECT * FROM B RIGHT JOIN A ON A.id = B.aid', 'native'],
  ['SELECT * FROM A LEFT JOIN B ON A.id = B.aid WHERE B.x = 1', 'native'],
  ['SELECT * FROM A LEFT JOIN B ON A.id = B.aid WHERE B.aid Is Null', 'native'],
  ['SELECT * FROM B WHERE aid = 7.5', 'bc' /* not an integer literal; B.aid holds REALs */],
  ['SELECT * FROM A INNER JOIN B ON A.id = B.aid WHERE B.aid <> 7', 'native'],
  // several bc conjuncts, each its own condition: Null, and errors (text in X.extInt read as a number) exclude the row
  ['SELECT * FROM A WHERE txt = "a" AND n > 0', 'native'],
  ['SELECT * FROM A WHERE txt <> "b" AND n Is Not Null AND txt Like "a*"', 'native'],
  ['SELECT * FROM A WHERE txt <> "b" AND txt Like "a*"', 'bc'],
  ['SELECT * FROM X WHERE t = "a" AND extInt > 5', 'bc'],
  ['SELECT * FROM X WHERE extInt * 2 > 10 AND t Is Not Null', 'bc'],
  // comparisons of native integers
  ['SELECT * FROM D WHERE k >= 14', 'native'],
  ['SELECT * FROM D WHERE k < 7', 'native'],
  ['SELECT * FROM D WHERE k <= 7.5', 'bc' /* not an integer literal */],
  ['SELECT * FROM D WHERE k <> 7 AND b > 3', 'native'],
  ['SELECT * FROM D WHERE k >= -(-5)', 'bc' /* -(-5): only a negated literal is a constant */],
  ['SELECT * FROM D WHERE k > -5', 'native'],
  ['SELECT * FROM D WHERE k > [p]', 'native'],
  ['SELECT * FROM D WHERE k > [p]', 'bc', { p: '7' }], // a text parameter: the bc_* path reads it
  ['SELECT * FROM D WHERE k > [p]', 'bc', { p: 7.5 }],
  ['SELECT * FROM D WHERE k >= 2147483647', 'native'],
  ['SELECT * FROM D WHERE k < 9007199254740991', 'native'],
  ['SELECT * FROM D WHERE k < 9007199254740992', 'bc'],
  ['SELECT * FROM D WHERE b <= k', 'native'],
  ['SELECT * FROM A WHERE id >= 9007199254740991', 'native' /* AutoNumber against a safe literal: rounding is monotone */],
  ['SELECT * FROM A WHERE id > 7 AND id <= 9007199254740991', 'native'],
  ['SELECT * FROM A INNER JOIN C ON A.id < C.id', 'bc' /* AutoNumber against AutoNumber */],
  ['SELECT * FROM A INNER JOIN B ON A.id >= B.aid AND A.n < 8', 'native'],
  ['SELECT * FROM X WHERE extInt >= 7', 'bc'],
  ['SELECT * FROM X WHERE extInt <> 7 AND t Is Not Null', 'bc'],
  // Between
  ['SELECT * FROM D WHERE k Between 5 And 50', 'native'],
  ['SELECT * FROM D WHERE k Between 50 And 5', 'native' /* reversed bounds */],
  ['SELECT * FROM D WHERE k Not Between 50 And 5', 'native'],
  ['SELECT * FROM D WHERE k Not Between 5 And 50', 'native'],
  ['SELECT * FROM D WHERE k Between [p] And 100', 'native'],
  ['SELECT * FROM D WHERE k Between 100 And [p]', 'native'],
  ['SELECT * FROM D WHERE k Between -20 And 0 AND b Not Between 3 And 9', 'native'],
  ['SELECT * FROM D WHERE k Between b And 100', 'bc' /* a column bound: no min() and max() for the authorizer */],
  ['SELECT * FROM D WHERE k Between 100 And b', 'bc'],
  ['SELECT * FROM D WHERE k Not Between b And 7', 'bc'],
  ['SELECT * FROM D WHERE 7 Between b And k', 'bc'],
  ['SELECT * FROM D WHERE k Between 5 And 7.5', 'bc'],
  ['SELECT * FROM D WHERE k Between 5 And [p]', 'bc', { p: 'a' }],
  ['SELECT * FROM D WHERE k Between 5 And [p]', 'bc', { p: null }], // Null bound: Null
  ['SELECT * FROM D WHERE k Not Between 5 And [p]', 'bc', { p: null }],
  ['SELECT * FROM D WHERE k Between 5 And 9007199254740993', 'bc'],
  ['SELECT * FROM A WHERE id Between 7 And 9007199254740991', 'native'],
  ['SELECT * FROM A WHERE id Between 9007199254740991 And 7', 'native'],
  ['SELECT * FROM A INNER JOIN C ON A.id Between 7 And C.id', 'bc'],
  ['SELECT * FROM A INNER JOIN B ON B.aid Between 7 And A.id', 'bc'],
  ['SELECT * FROM A INNER JOIN B ON A.id Not Between B.aid And 9', 'bc'],
  ['SELECT * FROM A INNER JOIN B ON A.id Not Between 5 And 9 AND B.aid = A.id', 'native'],
  ['SELECT * FROM X WHERE extInt Between 5 And 9 AND t = "a"', 'bc'],
  // In
  ['SELECT * FROM D WHERE k In (5, 50, 7)', 'native'],
  ['SELECT * FROM D WHERE k Not In (5, 50, 7)', 'native'],
  ['SELECT * FROM D WHERE k In (5, [p], -5, 2147483647)', 'native'],
  ['SELECT * FROM D WHERE k Not In (5, [p])', 'native'],
  ['SELECT * FROM D WHERE k In (5, Null)', 'bc' /* a Null item */],
  ['SELECT * FROM D WHERE k Not In (5, Null)', 'bc'],
  ['SELECT * FROM D WHERE k In (5, 7.5)', 'bc'],
  ['SELECT * FROM D WHERE k In (5, b)', 'bc' /* a column item */],
  ['SELECT * FROM D WHERE k In (5, [p])', 'bc', { p: '7' }],
  ['SELECT * FROM D WHERE k In (5, 9007199254740993)', 'bc'],
  ['SELECT * FROM A WHERE id In (7, 9, 9007199254740991)', 'native'],
  ['SELECT * FROM A WHERE id Not In (7, 9, -5)', 'native'],
  ['SELECT * FROM X WHERE extInt In (7, 9)', 'bc'],
  ['SELECT * FROM X WHERE extInt Not In (7, 9) AND t Is Null', 'bc'],
  // Is Null
  ['SELECT * FROM D WHERE k Is Null', 'native'],
  ['SELECT * FROM D WHERE k Is Not Null AND b Is Null', 'native'],
  ['SELECT * FROM A WHERE id Is Not Null AND n Is Null', 'native'],
  ['SELECT * FROM A LEFT JOIN B ON A.id = B.aid WHERE B.x Is Null', 'native'],
  ['SELECT * FROM D WHERE d Is Null', 'bc' /* no CHECK on a Date/Time */],
  ['SELECT * FROM D WHERE cur Is Not Null', 'bc'],
  ['SELECT * FROM D WHERE dbl Is Null', 'bc'],
  ['SELECT * FROM A WHERE txt Is Null', 'bc'],
  ['SELECT * FROM X WHERE extInt Is Null', 'bc'],
  ['SELECT * FROM X WHERE extInt Is Not Null AND t = "a"', 'bc'],
  // not native: Date/Time (no CHECK; text order is not date order), Currency, Single/Double (REAL without CHECK)
  ['SELECT * FROM D WHERE d >= #2025-03-01# AND d <= #2025-03-31 23:59:59#', 'bc'],
  ['SELECT * FROM D WHERE d Between #2025-03-01# And #2025-03-31#', 'bc'],
  ['SELECT * FROM D WHERE d = #2025-03-01#', 'bc'],
  ['SELECT * FROM D WHERE d <> #2025-03-01 10:30:00#', 'bc'],
  ['SELECT * FROM D WHERE d < #1899-12-29 18:00:00#', 'bc'],
  ['SELECT * FROM D WHERE cur >= 1', 'bc'],
  ['SELECT * FROM D WHERE dbl > 7', 'bc'],
  // Or / nested And: native only when every branch is
  ['SELECT * FROM D WHERE k = 5 Or k = 7', 'native'],
  ['SELECT * FROM D WHERE k = 5 Or b = 7 Or k Is Null', 'native'],
  ['SELECT * FROM D WHERE k = 5 Or k = 7 Or k = 9 Or k = 50 Or k = 255', 'native'],
  ['SELECT * FROM D WHERE (k Between 50 And 5 And b > 3) Or k In (7, [p]) Or k Not Between -5 And 0', 'native'],
  ['SELECT * FROM D WHERE (k = 5 Or b = 7) And (k > 0 Or b Is Null) And k <> 9', 'native'],
  ['SELECT * FROM D WHERE (k = 5 And (b = 7 Or k Is Null)) Or k = -5', 'native'],
  ['SELECT * FROM D WHERE k = [p] Or k = -5', 'native'],
  ['SELECT * FROM D WHERE k = [p] Or k = -5', 'bc', { p: '7' }],
  ['SELECT * FROM D WHERE k = 5 Or k = Null', 'bc' /* Null operand */],
  ['SELECT * FROM D WHERE k = 5 Or cur > 1', 'bc' /* one branch not native */],
  ['SELECT * FROM D WHERE (k = 5 Or d = #2025-03-01#) And cur > 0', 'bc'],
  ['SELECT * FROM D WHERE k = 5 Or Not (k = 7)', 'bc'],
  ['SELECT * FROM D WHERE Not (k = 5 Or k = 7)', 'bc'],
  ['SELECT * FROM D WHERE k = 5 Or k Between b And 7', 'bc'],
  ['SELECT * FROM A WHERE id = 7 Or id = 9007199254740991 Or n = 9', 'native'],
  ['SELECT * FROM A INNER JOIN C ON A.id = C.id Or A.id = 7', 'bc' /* AutoNumber against AutoNumber */],
  ['SELECT * FROM A INNER JOIN B ON A.id = B.aid Or B.x = 1', 'native'],
  ['SELECT * FROM A LEFT JOIN B ON A.id = B.aid Or A.id = 9', 'native'],
  ['SELECT * FROM A LEFT JOIN B ON (A.id = B.aid And B.x > 0) Or (A.n = B.x And A.id > 7)', 'native'],
  ['SELECT aid, Count(*) FROM B GROUP BY aid HAVING aid = 7 Or aid Is Null', 'native'],
  ['SELECT * FROM A WHERE Exists (SELECT * FROM B WHERE B.aid = A.id Or B.x = 1)', 'native'],
  ['SELECT * FROM A WHERE Exists (SELECT * FROM B WHERE (B.aid = A.id And B.x <> 1) Or B.x Is Null)', 'native'],
  ['SELECT * FROM X WHERE extInt = 7 Or extInt = 9', 'bc'],
];
it.each(CASES)('same rows with and without fast path: %s (%s)', (sql, path, values) => {
  expect(NATIVE.test(compiled(sql, true, values).sql)).toBe(path === 'native');
  const native = sameRows(sql, values);
  if (path === 'native') expect(native.length).toBeGreaterThan(0);
});
it('a scalar subquery that can fail the statement keeps the whole condition in bc_* (fails on both paths)', () => {
  const sql = 'SELECT * FROM A WHERE id = 100000 AND n = (SELECT aid FROM B)'; // no row 100000; B has many rows
  expect(compiled(sql).sql).not.toMatch(/"id" = \?/);
  for (const fastPath of [true, false]) expect(() => rows(sql, fastPath), String(fastPath)).toThrow(/subqueryRows/);
});

it('native SQL is emitted only under the invariant', () => {
  expect(compiled('SELECT * FROM A INNER JOIN B ON A.id = B.aid').sql).toMatch(/ON "a0"\."id" = "a1"\."aid"/);
  expect(compiled('SELECT * FROM A WHERE txt = "x"').sql).not.toMatch(/"txt" = /);
  expect(compiled('SELECT * FROM X INNER JOIN B ON X.extInt = B.aid').sql).toMatch(/ON bc_(truth|cmp)\(/);
  expect(compiled('SELECT * FROM A WHERE id = 7 Or id = 9').sql).toMatch(/\(\+"a0"\."id" = \? OR \+"a0"\."id" = \?\)/);
  expect(compiled('SELECT * FROM A WHERE id = 7 Or id = 9', false).sql).not.toMatch(/"id" = \?/);
  // beyond the brief
  expect(compiled('SELECT * FROM A WHERE n > 7 AND txt Like "a*"').sql).toMatch(/WHERE \+"a0"\."n" > \? AND bc_(truth|fxt)\(/); // unsorted: no index, the table's order
  expect(compiled('SELECT * FROM A WHERE n > 7 AND txt Like "a*" ORDER BY id').sql).toMatch(/WHERE \+"a0"\."n" > \? AND bc_(truth|fxt)\(/); // sorted: ties follow the read order, so no index
  expect(compiled('SELECT Count(*) AS c FROM A WHERE n > 7 AND txt Like "a*"').sql).toMatch(/WHERE "a0"\."n" > \? AND bc_(truth|fxt)\(/); // an exact total: the index serves
  expect(compiled('SELECT * FROM A WHERE id = [p]', true, { p: '7' }).sql).not.toMatch(/"id" = \?/);
  expect(compiled('SELECT * FROM A INNER JOIN C ON A.id = C.id').sql).not.toMatch(/"id" = "a1"/);
  expect(compiled('SELECT * FROM A WHERE id = 9007199254740993').sql).not.toMatch(/"id" = \?/);
  expect(compiled('SELECT * FROM A INNER JOIN B ON A.id = B.aid', false).sql).not.toMatch(/"id" = /);
  const del = compileAction(bindQuery(parseSql('DELETE FROM B WHERE aid = 7'), catalog), {}, { locale: 'fr-FR' });
  expect(del.select.sql).toMatch(/WHERE "a0"\."aid" = \?$/);
});

const rowsOrError = (sql: string, fastPath: boolean, values?: Record<string, SqlValue>): string[] | string => {
  try { if (shows(sql)) { inOrder++; return ordered(sql, fastPath, values); } return rows(sql, fastPath, values); } catch (e) { return `error: ${String(e)}`; }
};
it('a Date/Time is not read natively: its text order is not its date order (no CHECK, and negative serials run backwards)', () => {
  // the evaluator orders by serial; before 1899-12-30 a time makes the serial smaller (-1.25 for 06:00, -1.75 for 18:00 of 1899-12-29)
  const serial = rows('SELECT d FROM D WHERE d < #1899-12-29 18:00:00#', false);
  expect(serial.some((r) => r.endsWith('|1899-12-29 06:00:00'))).toBe(false);
  const textRows = (db.prepare(`SELECT d FROM D WHERE d < '1899-12-29 18:00:00' AND d LIKE '1899%'`).all() as { d: string }[]).map((r) => r.d);
  expect(textRows).toContain('1899-12-29 06:00:00'); // in text order 06:00 is before 18:00; by serial it is after
  // a date-only text and a T separator, which the evaluator reads as dates, are not equal to the 'YYYY-MM-DD HH:MM:SS' text
  const midnight = (db.prepare(`SELECT count(*) AS n FROM D WHERE d = '2025-03-01 00:00:00'`).get() as { n: number }).n;
  expect(rows('SELECT d FROM D WHERE d = #2025-03-01#', false).length).toBeGreaterThan(midnight);
});

it('random criteria: same rows (or same error) with and without the native path', () => {
  let seed = 424242;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const LITS = ['0', '1', '5', '7', '9', '50', '255', '256', '-1', '-5', '-128', '32767', '32768', '2147483647', '2147483648', '-2147483648', '-2147483649', '7.5', '9007199254740991', '9007199254740992', '9007199254740993', '-9007199254740991', 'Null', '[p]', '[q]', '[p]', '[q]'];
  const SOURCES: [string, string[]][] = [['D', ['k', 'b', 'id', 'k', 'd', 'cur', 'dbl']], ['A', ['id', 'n', 'id', 'txt']], ['B', ['aid', 'x', 'id']], ['X', ['extInt', 't']]];
  const PV: Record<string, SqlValue>[] = [{ p: 7, q: 50 }, { p: -5, q: 2147483647 }, { p: '7', q: 5 }, { p: null, q: 7 }, { p: 7.5, q: -1 }, { p: 9007199254740991, q: 255 }, { p: 3, q: 3 }];
  const lit = (col: string): string => (col === 'd' && rnd() < 0.7 ? pick(['#2025-03-01#', '#2025-03-31 23:59:59#', '#1899-12-29 12:00:00#', '#0100-01-01#', '#9999-12-31#']) : pick(LITS));
  const crit = (cols: string[]): string => {
    const c = pick(cols), L = (): string => (rnd() < 0.15 ? pick(cols) : lit(c)), not = pick(['', 'Not ']);
    switch (Math.floor(rnd() * 5)) {
      case 0: return `${c} ${pick(['=', '<>', '<', '<=', '>', '>='])} ${L()}`;
      case 1: return `${c} ${not}Between ${L()} And ${L()}`;
      case 2: return `${c} ${not}In (${Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => (rnd() < 0.1 ? pick(cols) : lit(c))).join(', ')})`;
      case 3: return `${c} Is ${not}Null`;
      default: return `${L()} ${pick(['<', '>=', '='])} ${c}`;
    }
  };
  let nativeCount = 0;
  for (let i = 0; i < 3000; i++) {
    const [table, cols] = pick(SOURCES);
    const sql = `SELECT * FROM ${table} WHERE ${Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => crit(cols)).join(' And ')}`;
    const values = pick(PV);
    let a: string[] | string, b: string[] | string;
    try { a = rowsOrError(sql, true, values); b = rowsOrError(sql, false, values); } catch (e) { throw new Error(`${sql} ${JSON.stringify(values)}: ${String(e)}`); }
    expect(a, `${sql} ${JSON.stringify(values)}`).toEqual(b);
    if (NATIVE.test(compiled(sql, true, values).sql)) nativeCount++;
  }
  expect(nativeCount).toBeGreaterThan(700);
}, 120000);

const plan = (sql: string): string => {
  const c = compiled(sql);
  return (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...c.params) as { detail: string }[]).map((r) => r.detail).join();
};
it('the index is used', () => {
  expect(plan('SELECT * FROM A WHERE id = 7')).toMatch(/USING INTEGER PRIMARY KEY/);
  expect(plan('SELECT * FROM B INNER JOIN A ON A.id = B.aid')).toMatch(/SEARCH a1 USING INTEGER PRIMARY KEY/);
});
it.each([
  ['SELECT Count(*) AS c FROM D WHERE k >= 14', /SEARCH a0 USING (COVERING )?INDEX bcx_D.k \(k>\?\)/],
  ['SELECT Count(*) AS c FROM D WHERE k <> 14 AND k < 3', /USING (COVERING )?INDEX bcx_D.k \(k<\?\)/],
  ['SELECT Count(*) AS c FROM D WHERE k Between 119 And 100', /USING (COVERING )?INDEX bcx_D.k \(k>\? AND k<\?\)/],
  ['SELECT Count(*) AS c FROM D WHERE k Not Between 100 And 119', /USING (COVERING )?INDEX bcx_D\.k/],
  ['SELECT Count(*) AS c FROM D WHERE k In (5, 50, 500, 5000)', /USING (COVERING )?INDEX bcx_D\.k \(k=\?\)/],
  ['SELECT * FROM D WHERE k Is Null', /USING (COVERING )?INDEX bcx_D\.k \(k=\?\)/],
  ['SELECT * FROM D WHERE id > 100 AND id <= 200', /SEARCH a0 USING INTEGER PRIMARY KEY \(rowid>\? AND rowid<\?\)/],
])('the index serves %s', (sql, re) => {
  const p = plan(sql);
  expect(p).toMatch(re);
});

it('random Or / And trees of native and non-native criteria: same rows (or same error) with and without the native path', () => {
  let seed = 777001;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const LITS = ['0', '5', '7', '9', '50', '255', '-1', '-5', '2147483647', '7.5', '9007199254740991', 'Null', '[p]', '[q]'];
  const SOURCES: [string, string[]][] = [['D', ['k', 'b', 'id', 'k', 'k', 'cur', 'd']], ['A', ['id', 'n', 'id', 'txt']], ['B', ['aid', 'x', 'id']], ['X', ['extInt', 't']]];
  const PV: Record<string, SqlValue>[] = [{ p: 7, q: 50 }, { p: -5, q: 2147483647 }, { p: '7', q: 5 }, { p: null, q: 7 }, { p: 3, q: 3 }];
  const tree = (cols: string[], d: number): string => {
    if (d > 0 && rnd() < 0.6) return `(${tree(cols, d - 1)} ${pick(['Or', 'Or', 'And'])} ${tree(cols, d - 1)})`;
    const c = pick(cols), lit = (): string => (c === 'd' ? '#2025-03-01#' : pick(LITS)), not = pick(['', 'Not ']);
    switch (Math.floor(rnd() * 5)) {
      case 0: return `${c} ${pick(['=', '=', '<>', '<', '>='])} ${lit()}`;
      case 1: return `${c} ${not}Between ${lit()} And ${lit()}`;
      case 2: return `${c} ${not}In (${lit()}, ${lit()})`;
      case 3: return `${c} Is ${not}Null`;
      default: return `Not (${c} = ${lit()})`;
    }
  };
  let nativeOr = 0, bcOr = 0;
  for (let i = 0; i < 3000; i++) {
    const [table, cols] = pick(SOURCES);
    const sql = `SELECT * FROM ${table} WHERE ${tree(cols, 3)}${rnd() < 0.3 ? ` And ${tree(cols, 1)}` : ''}`;
    const values = pick(PV);
    const a = rowsOrError(sql, true, values);
    expect(a, `${sql} ${JSON.stringify(values)}`).toEqual(rowsOrError(sql, false, values));
    if (/ OR /.test(compiled(sql, true, values).sql.replace(/bc_[a-z_]+\([^)]*\)/g, ''))) nativeOr++; else bcOr++;
  }
  expect(nativeOr).toBeGreaterThan(200);
  expect(bcOr).toBeGreaterThan(300);
}, 120000);

it('an Or beside a scalar subquery that can fail the statement keeps the whole condition in bc_*', () => {
  const sql = 'SELECT * FROM A WHERE (id = 100000 Or id = 100001) AND n = (SELECT aid FROM B)';
  expect(compiled(sql).sql).not.toMatch(/ OR /);
  for (const fastPath of [true, false]) expect(() => rows(sql, fastPath), String(fastPath)).toThrow(/subqueryRows/);
});

it('a deep Or / And: 50 and 400 branches are native with the same rows; 500 stay bc_*', () => {
  const chain = (n: number): string => `SELECT * FROM D WHERE ${Array.from({ length: n }, (_, i) => `k = ${i * 3 - 20}`).join(' Or ')}`;
  for (const n of [50, 400]) {
    expect(compiled(chain(n)).sql).toMatch(/ OR /);
    expect(rows(chain(n), true)).toEqual(rows(chain(n), false));
  }
  const nest = `SELECT * FROM D WHERE (k = 5 And (b = 7 Or (k > 0 And (k < 9 Or (b Is Null And k <> 3))))) Or k = -5`;
  expect(compiled(nest).sql).toMatch(/ OR /);
  expect(rows(nest, true)).toEqual(rows(nest, false));
  // past the depth the bc_* path counts (450) the Or stays bc_*: SQLite's own limit (1000) is never reached
  expect(compiled(chain(500)).sql).not.toMatch(/ OR /);
  expect(rows(chain(500), true)).toEqual(rows(chain(500), false));
});

it.each([
  ['SELECT Count(*) AS c FROM D WHERE k = 3 Or k = 14', /SEARCH a0 USING (COVERING )?INDEX bcx_D.k \(k=\?\)/ /* one multi-point SEARCH */],
  ['SELECT Count(*) AS c FROM E WHERE p1 = 3 Or p2 = 14', /MULTI-INDEX OR.*bcx_E\.p1.*bcx_E\.p2/],
  ['SELECT Count(*) AS c FROM D WHERE (k Between 100 And 119) Or k = 5', /MULTI-INDEX OR/],
  ['SELECT Count(*) AS c FROM A WHERE id = 7 Or id = 9', /USING INTEGER PRIMARY KEY/],
])('the plan of %s', (sql, re) => {
  expect(plan(sql)).toMatch(re);
});

// The ORDER of the rows: without ORDER BY the rows come in the table's order, as with fastPath false (and in Access); the native
// Or and a lone native conjunct under TOP n carry a unary plus so that no index reorders them (see nativeConjunct).
const sameOrder = (sql: string, values?: Record<string, SqlValue>): void => {
  const a = ordered(sql, true, values);
  expect(a, sql).toEqual(ordered(sql, false, values));
  expect(a.length, `${sql} gives rows`).toBeGreaterThan(0);
};
it.each([
  'SELECT TOP 5 * FROM D WHERE id >= 380 Or id In (3, 2, 40)',
  'SELECT * FROM D WHERE id >= 380 Or id In (3, 2, 40)',
  'SELECT TOP 5 * FROM D WHERE id >= 380 Or k In (3, 2, 40)',
  'SELECT TOP 7 * FROM E WHERE p1 = 3 Or p2 = 14',
  'SELECT * FROM E WHERE p1 = 3 Or p2 = 14',
  'SELECT TOP 7 * FROM E WHERE p1 = 40 Or p1 = 3',
  'SELECT * FROM E WHERE p1 In (40, 3, 20) Or p1 Between 50 And 55',
  'SELECT TOP 5 * FROM E WHERE p1 > 55 Or p1 < 4',
  'SELECT TOP 10 PERCENT * FROM E WHERE p1 = 40 Or p2 = 3',
  'SELECT E.id FROM E INNER JOIN D ON D.id = E.p1 AND (D.k = 5 Or D.id = 300)',
  'SELECT * FROM (SELECT id, p1, p2 FROM E WHERE p1 = 40 Or p2 = 3) WHERE id > 0',
  'SELECT * FROM E WHERE Exists (SELECT TOP 1 * FROM D WHERE D.id = E.p1 And (D.k = 5 Or D.id = 7))',
])('an unsorted native Or keeps the table order: %s', (sql) => sameOrder(sql));
it.each([
  'SELECT TOP 5 * FROM E WHERE p1 > 30',
  'SELECT TOP 5 * FROM E WHERE p1 Between 10 And 12',
  'SELECT TOP 5 * FROM E WHERE p1 In (40, 3, 20)',
  'SELECT TOP 5 * FROM E WHERE p1 Is Null',
  'SELECT TOP 5 * FROM E WHERE p1 > p2',
  'SELECT TOP 5 * FROM E WHERE p1 Not In (40, 3, 20) And p2 > 10',
  'SELECT * FROM E WHERE p1 > 30',
  'SELECT * FROM E WHERE p1 Between 10 And 12',
  'SELECT * FROM E WHERE p1 In (40, 3, 20)',
  'SELECT * FROM E WHERE p1 < 30 And p2 > 10',
  'SELECT * FROM D WHERE k >= 14',
  'SELECT * FROM E WHERE p1 = 3',
  'SELECT * FROM E WHERE p1 = 3 AND p2 > 5',
  'SELECT * FROM E WHERE p1 Is Null',
  'SELECT * FROM D WHERE id In (300, 3, 200, 7)',
  'SELECT * FROM D WHERE id Between 20 And 30 AND k > 5',
  'SELECT * FROM D WHERE k <> 14 AND k < 3',
  'SELECT * FROM D WHERE k Not Between 100 And 119',
  'SELECT * FROM D WHERE k In (5, 50, 500, 5000)',
  'SELECT * FROM D WHERE id > 100 AND id <= 200',
  'SELECT * FROM E WHERE p1 Is Not Null AND p1 > 50',
  'SELECT E.id, D.k FROM E INNER JOIN D ON D.id = E.p1 WHERE E.p2 > 10',
  'SELECT E.id, D.k FROM E INNER JOIN D ON D.id = E.p1 WHERE D.k > 10',
  'SELECT E.id, D.k FROM D INNER JOIN E ON D.id = E.p1 WHERE D.k > 10 And E.p2 < 50',
  'SELECT E.id, D.k FROM E LEFT JOIN D ON D.id = E.p1 WHERE E.p2 > 10',
  'SELECT E.id, D.k FROM E LEFT JOIN D ON D.id = E.p1 AND D.k > 10',
  'SELECT E.id, D.k FROM D RIGHT JOIN E ON D.id = E.p1 AND E.p2 > 40',
  'SELECT * FROM E WHERE p1 In (SELECT k FROM D WHERE k > 40)',
  'SELECT * FROM E WHERE p1 Not In (SELECT k FROM D WHERE k > 40) And p2 > 5',
  'SELECT * FROM E WHERE Exists (SELECT * FROM D WHERE D.id = E.p1 And D.k > 3)',
])('an unsorted native conjunct keeps the table order, with or without TOP, on one table, a join and a subquery: %s', (sql) => sameOrder(sql));
it('an unsorted native conjunct (lone, Or, under TOP n, in a join) scans the table; only an exact total or a subquery keeps the index (a sort or a text grouping reads in table order too)', () => {
  for (const sql of ['SELECT * FROM E WHERE p1 > 55', 'SELECT TOP 5 * FROM E WHERE p1 > 55', 'SELECT * FROM E WHERE p1 = 3 Or p2 = 14', 'SELECT * FROM D WHERE id >= 380 Or k = 3', 'SELECT TOP 5 * FROM E WHERE p1 In (3, 4)',
    'SELECT * FROM E WHERE p1 Between 3 And 4 And p2 > 5'])
    expect(plan(sql), sql).toMatch(/SCAN a0/), expect(plan(sql), sql).not.toMatch(/SEARCH|MULTI/); // a scan of a covering index is the planner's, with or without the native path
  expect(plan('SELECT * FROM E WHERE p1 > 55 ORDER BY id')).not.toMatch(/SEARCH a0 USING INDEX bcx_E.p1/); // ties follow the read order
  expect(plan('SELECT Count(*) AS n FROM E WHERE p1 > 55')).toMatch(/USING (COVERING )?INDEX bcx_E\.p1/);
  expect(plan('SELECT * FROM A INNER JOIN B ON A.id = B.aid')).toMatch(/SEARCH/); // a join key keeps its index
});
it.each([
  'SELECT Count(*) AS c FROM E WHERE p1 = 3 Or p2 = 14 AND id > 0',
  'SELECT p1, Count(*) AS n FROM E WHERE p1 = 3 Or p1 = 14 GROUP BY p1',
  'SELECT DISTINCT p1 FROM E WHERE p1 = 3 Or p2 = 14',
  'SELECT Count(*) AS n FROM E WHERE p1 = 3 Or p2 = 14',
  'SELECT p1, Count(*) AS n FROM E GROUP BY p1 HAVING p1 = 3 Or p1 = 14',
  'SELECT Max(id) AS m FROM E WHERE p1 > 55',
])('a grouped on exact types or aggregated query keeps the index: %s', (sql) => {
  expect(plan(sql), sql).toMatch(/(SEARCH|SCAN) a0 USING (COVERING )?INDEX|MULTI-INDEX OR|SEARCH a0$/);
  expect(rows(sql, true), sql).toEqual(rows(sql, false));
  expect(rows(sql, true).length).toBeGreaterThan(0);
});

// A TOP n sorted by the key reads the table, not the index of p1 that holds id and p1 (a covering index scan gives the rows in the index's order: the statement reads a column no index holds, see uncoveredColumn); its rows are the same.
it('a TOP n sorted by the key reads the table whatever index covers it, with the same rows', () => {
  const sql = 'SELECT TOP 5 id FROM E WHERE p1 > 55 ORDER BY id';
  expect(plan(sql)).not.toMatch(/USING (COVERING )?INDEX/);
  expect(rows(sql, true)).toEqual(rows(sql, false));
  expect(rows(sql, true).length).toBeGreaterThan(0);
});

it('random unsorted queries (TOP, ORDER BY, GROUP BY, Or trees, indexed fields): the table order, else the same set', () => {
  let seed = 9090909;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const SOURCES: [string, string[]][] = [['E', ['p1', 'p2', 'id', 'p1', 'p2']], ['D', ['k', 'b', 'id', 'k']], ['A', ['id', 'n']]];
  const leaf = (cols: string[]): string => {
    const c = pick(cols), n = (): number => int(-5, 60), not = pick(['', 'Not ']);
    switch (int(0, 5)) {
      case 0: return `${c} ${pick(['=', '=', '<>', '<', '>=', '>', '<='])} ${n()}`;
      case 1: return `${c} ${not}Between ${n()} And ${n()}`;
      case 2: return `${c} ${not}In (${n()}, ${n()}, ${n()})`;
      case 3: return `${c} Is ${not}Null`;
      case 4: return `${c} ${pick(['<', '='])} ${pick(cols)}`;
      default: return `${c} = [p]`;
    }
  };
  const tree = (cols: string[], d: number): string => (d > 0 && rnd() < 0.6 ? `(${tree(cols, d - 1)} ${pick(['Or', 'Or', 'And'])} ${tree(cols, d - 1)})` : leaf(cols));
  let inOrderRandom = 0, sets = 0;
  for (let i = 0; i < 3000; i++) {
    const [table, cols] = pick(SOURCES);
    // a root Or, or a root And (lone conjuncts): none follows an index when nothing sorts
    const orRoot = rnd() < 0.5, where = orRoot ? `(${tree(cols, 3)} Or ${tree(cols, 2)})` : `${tree(cols, 3)}${rnd() < 0.3 ? ` And ${leaf(cols)}` : ''}`, key = pick(cols);
    const kind = int(0, 5), top = rnd() < 0.4 ? `TOP ${int(1, 30)} ` : '';
    const sql = kind === 0 ? `SELECT ${top}id FROM ${table} WHERE ${where} ORDER BY ${key}, id`
      : kind === 1 ? `SELECT ${key}, Count(*) AS cnt FROM ${table} WHERE ${where} GROUP BY ${key}`
      : kind === 2 ? `SELECT DISTINCT ${key} FROM ${table} WHERE ${where}`
      : kind === 3 ? `SELECT Count(*) AS cnt, Max(id) AS m FROM ${table} WHERE ${where}`
      : `SELECT ${top}* FROM ${table} WHERE ${where}`;
    const values = pick<Record<string, SqlValue>>([{ p: 7 }, { p: 3 }, { p: null }]);
    if (kind >= 4) { expect(ordered(sql, true, values), `${sql} ${JSON.stringify(values)}`).toEqual(ordered(sql, false, values)); inOrderRandom++; }
    else if (top === '' || kind === 0) { expect(rows(sql, true, values), `${sql} ${JSON.stringify(values)}`).toEqual(rows(sql, false, values)); sets++; }
  }
  expect(inOrderRandom).toBeGreaterThan(800);
  expect(sets).toBeGreaterThan(500);
}, 120000);

// DISTINCTROW (Access: one row for each combination of records of the tables the select list names) is not DISTINCT: it shows the order of the
// rows like any unsorted SELECT. Its GROUP BY on the rowids of the named tables is in the SQL, so the rows come in the order of that grouping
// (no window): the same on both paths. Unsorted, over one, two and three tables, a derived table (a saved query is the same compile), with TOP n.
it.each([
  'SELECT DISTINCTROW * FROM E WHERE p1 > 30',
  'SELECT DISTINCTROW TOP 5 * FROM E WHERE p1 > 30',
  'SELECT DISTINCTROW p1 FROM E WHERE p1 > 30 And p2 < 50',
  'SELECT DISTINCTROW TOP 6 * FROM E WHERE p1 Between 10 And 40 Or p2 = 3',
  'SELECT DISTINCTROW E.id, E.p1 FROM E INNER JOIN D ON D.id = E.p1 WHERE E.p2 > 10',
  'SELECT DISTINCTROW D.k FROM E INNER JOIN D ON D.id = E.p1 WHERE D.k > 10',
  'SELECT DISTINCTROW TOP 5 E.id FROM E INNER JOIN D ON D.id = E.p1 WHERE D.k > 10 And E.p2 < 50',
  'SELECT DISTINCTROW E.id FROM E LEFT JOIN D ON D.id = E.p1 WHERE E.p2 > 10',
  'SELECT DISTINCTROW E.id FROM E INNER JOIN D ON D.id = E.p1 INNER JOIN A ON A.id = E.p2 WHERE E.p2 > 10',
  'SELECT DISTINCTROW E.id, A.txt FROM E INNER JOIN D ON D.id = E.p1 INNER JOIN A ON A.id = E.p2 WHERE D.k > 10',
  'SELECT DISTINCTROW TOP 4 D.k FROM E INNER JOIN D ON D.id = E.p1 INNER JOIN A ON A.id = E.p2 WHERE E.p2 > 5',
  'SELECT DISTINCTROW S.k FROM E INNER JOIN (SELECT id AS i, k FROM D) AS S ON S.i = E.p1 WHERE E.p2 > 10',
  'SELECT DISTINCTROW TOP 5 E.id FROM E INNER JOIN (SELECT id AS i, k FROM D WHERE k > 10) AS S ON S.i = E.p1 WHERE E.p2 > 10',
  'SELECT DISTINCTROW * FROM (SELECT id, p1, p2 FROM E WHERE p1 > 30) AS S WHERE S.p2 > 5',
])('an unsorted DISTINCTROW query keeps the table order: %s', (sql) => sameOrder(sql));
it('an unsorted DISTINCTROW scans like any unsorted SELECT; a sorted one scans too (ties follow the read order)', () => {
  expect(plan('SELECT DISTINCTROW * FROM E WHERE p1 > 55')).not.toMatch(/SEARCH a0 USING INDEX bcx_E.p1/);
  expect(compiled('SELECT DISTINCTROW * FROM E WHERE p1 > 55').sql).toMatch(/\+"a0"\."p1" > \?/);
  expect(compiled('SELECT DISTINCTROW * FROM E WHERE p1 > 55 ORDER BY id').sql).toMatch(/\+"a0"\."p1" > \?/);
});
/** Unsorted queries over one, two and three tables and a derived table (every output covers the indexed fields of its table, so no covering index is scanned instead of the table), DISTINCTROW or not. */
const unsortedSweep = (count: number, seed0: number, keyword: (r: () => number) => string, three = true): { sql: string; single: boolean }[] => {
  let seed = seed0;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const crit = (cols: string[]): string => { const c = pick(cols); const k = int(0, 60); return pick([`${c} > ${k}`, `${c} < ${k}`, `${c} = ${k % 8}`, `${c} Between ${k} And ${k + 9}`, `${c} In (${k}, ${k % 9}, 3)`, `${c} Is Null`, `${c} <> ${k}`]); };
  const FROMS: [string, string[], string[]][] = [
    ['E', ['E.p1', 'E.p2', 'E.id'], ['*', 'id, p1, p2']],
    ['E INNER JOIN D ON D.id = E.p1', ['E.p2', 'E.p1', 'D.k'], ['E.id, E.p1, E.p2', 'D.k, D.b', 'E.id, E.p1, E.p2, D.b']],
    ['E LEFT JOIN D ON D.id = E.p1', ['E.p2', 'E.id'], ['E.id, E.p1, E.p2', 'D.k, D.b']],
    ['E INNER JOIN D ON D.id = E.p1 INNER JOIN A ON A.id = E.p2', ['E.p2', 'D.k', 'A.n'], ['E.id, E.p1, E.p2', 'D.k, D.b', 'A.n, A.txt', 'E.id, E.p1, E.p2, A.txt']],
    ['E INNER JOIN (SELECT id AS i, k FROM D) AS S ON S.i = E.p1', ['E.p2', 'S.k'], ['S.k, S.i', 'E.id, E.p1, E.p2']],
  ];
  const froms = three ? FROMS : FROMS.filter((x) => !x[0].includes('INNER JOIN A'));
  return Array.from({ length: count }, () => {
    const [from, cols, outs] = pick(froms);
    const where = `${crit(cols)}${rnd() < 0.5 ? ` ${pick(['And', 'Or'])} ${crit(cols)}` : ''}`;
    return { sql: `SELECT ${keyword(rnd)}${rnd() < 0.4 ? `TOP ${int(1, 30)} ` : ''}${pick(outs)} FROM ${from} WHERE ${where}`, single: !from.includes('JOIN') };
  });
};
it('random unsorted DISTINCTROW queries (one, two, three tables, TOP): the rows of fastPath false; in order on one table, a join may be walked from the other table by a native join key', () => {
  let joins = 0, moved = 0;
  for (const { sql, single } of unsortedSweep(200, 20, () => 'DISTINCTROW ')) {
    const a = ordered(sql, true), b = ordered(sql, false);
    if (single) { expect(a, sql).toEqual(b); continue; }
    joins++;
    if (/TOP/.test(sql)) continue; // TOP n over a join walked the other way is another set of rows: only the whole answers are compared
    expect(a.slice().sort(), sql).toEqual(b.slice().sort());
    if (a.join() !== b.join()) moved++;
  }
  expect(joins).toBeGreaterThan(100);
  expect(moved).toBeLessThan(joins / 2);
}, 120000);
it('how many queries were compared in order', () => { expect(inOrder).toBeGreaterThan(300); });
