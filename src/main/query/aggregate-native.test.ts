// Aggregates of a totals query. Part A: an aggregate over a plain column reads the stored value itself (`bc_agg_X(l, type, col, stored
// type)`), giving what `bc_agg_X(l, type, bc_val(stored type, col))` gave, on every field type, error included. Part B: Count, Min and
// Max of a native integer column are SQLite's own, giving what the bc_agg_ path gives. Random data, fixed seed.
import { afterAll, beforeAll, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync, AggregateOptions } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import type { SqlValue } from '../../shared/coerce';
import { AGGREGATES } from '../../shared/expr/catalog';
import { createAccumulator } from '../../shared/expr/aggregate';
import { num } from '../../shared/expr/library';
import { SQL_AGGREGATES } from '../../shared/expr/sql';
import { defaultProps, type FieldType, type NumberSize } from '../../shared/field-types';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect } from './compile';

const QUERIES: Record<string, string> = {
  rU: 'SELECT * FROM N1 UNION ALL SELECT * FROM N2 UNION ALL SELECT * FROM N3',
  rUd: 'SELECT * FROM N1 UNION SELECT * FROM N2',
  rUpart: 'SELECT q, g FROM N1 UNION ALL SELECT q, g FROM N2',
  rMixed: 'SELECT q AS v, g FROM N1 UNION ALL SELECT ext AS v, g FROM X',
  rText: 'SELECT q AS v FROM N1 UNION ALL SELECT txt AS v FROM N2',
  rPass: 'SELECT id, q, b, g FROM N1 WHERE g < 3',
  rNest: 'SELECT * FROM rU UNION ALL SELECT * FROM N1',
  rComp: 'SELECT q + 1 AS v, g FROM N1',
  rC: 'SELECT c, g FROM C1 UNION ALL SELECT c, g FROM C2 UNION ALL SELECT c, g FROM C3',
  rCd: 'SELECT c, g FROM C2 WHERE g < 4',
  rTot: 'SELECT g, Sum(c) AS s FROM CO GROUP BY g',
  rS: 'SELECT q FROM S UNION ALL SELECT q FROM S2',
  gQ: 'SELECT g, d, c FROM GT',
  gU: 'SELECT g, d, c FROM GN UNION ALL SELECT g, d, c FROM GT',
  gUn: 'SELECT g, d, c FROM GN UNION ALL SELECT g, d, c FROM GN2',
  gUd: 'SELECT g, d, c FROM GN UNION SELECT g, d, c FROM GN2',
};
let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: (n) => QUERIES[n] ?? null };
const compiled = (sql: string, fastPath: boolean) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
/** A value as a string: a BLOB (an encoded error, a Decimal) in hex; the rows in the order the statement gives. */
const show = (v: unknown): string => (v instanceof Uint8Array ? `x${Buffer.from(v).toString('hex')}` : `${typeof v === 'bigint' ? 'n' : ''}${String(v)}`);
const run = (sql: string, params: unknown[]): string[] => {
  const stmt = db.prepare(sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...(params as SqlValue[])) as unknown as unknown[][]).map((r) => r.map(show).join('|'));
};
const rows = (sql: string, fastPath: boolean): string[] => {
  const c = compiled(sql, fastPath);
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...(c.params as SqlValue[])) as unknown as unknown[][]).map((r) => r.map(show).join('|')).sort();
};

const BIG = 2n ** 53n;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcagg-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  let seed = 20261208;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

  // every field type; g groups
  createTable(db, t('T', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('b', 'number', { numberSize: 'byte' }), f('i', 'number', { numberSize: 'integer' }),
    f('l', 'number', { numberSize: 'longInteger' }), f('s', 'number', { numberSize: 'single' }), f('d', 'number', { numberSize: 'double' }), f('dec', 'number', { numberSize: 'decimal', precision: 18, scale: 3 }),
    f('c', 'currency'), f('dt', 'dateTime'), f('y', 'yesNo'), f('txt', 'shortText', { size: 20 })]));
  // N1..N3: whole numbers, the same columns; q a Long Integer, b a Byte, i an Integer
  for (const n of ['N1', 'N2', 'N3']) createTable(db, t(n, [f('id', 'autoNumber'), f('q', 'number', { numberSize: 'longInteger' }), f('b', 'number', { numberSize: 'byte' }), f('i', 'number', { numberSize: 'integer' }), f('g', 'number', { numberSize: 'byte' }), f('txt', 'shortText', { size: 20 })]));
  db.exec('CREATE TABLE "X" ("g" INTEGER, "ext" INTEGER, "r" REAL, "txt" TEXT)'); // adopted: no CHECK, anything anywhere

  db.exec('BEGIN');
  const ti = db.prepare('INSERT INTO "T" ("g", "b", "i", "l", "s", "d", "dec", "c", "dt", "y", "txt") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (let k = 0; k < 400; k++) {
    ti.run(int(0, 3), pick([null, 0, 7, 7.5, 255, int(0, 20)]), pick([null, -32768, 32767, 7.5, int(-50, 50)]), pick([null, 2147483647, -2147483648, 7.5, int(-100, 100)]),
      pick([null, 1.5, 0.1, -3.25, 1e10]), pick([null, 0.1, 0.2, 7, 1e300, -1e300, 1.5]), pick([null, '1.234', '-0.001', '12345678901234.567', 'x', 7]), pick([null, 1.5, 0.1, 7, 922337203685477.5, -3.25, 'abc']),
      pick([null, '2025-03-01 10:30:00', '2025-03-01', '1899-12-29 06:00:00', '9999-12-31 23:59:59', 'abc']), pick([0, 1]), pick([null, '', 'a', 'B', '12', '1,5', 'abc']));
  }
  const ids = new Set<bigint>([-5n, BIG - 1n, BIG, BIG + 1n, BIG + 3n, 2n ** 62n]);
  while (ids.size < 250) ids.add(BigInt(int(-20, 3000)));
  const idList = [...ids];
  const q = [null, -7, 0, 7, 7.5, -5.5, 2147483647, -2147483648, 2147483647, -2147483648];
  for (const n of ['N1', 'N2', 'N3']) {
    const ins = db.prepare(`INSERT INTO "${n}" ("id", "q", "b", "i", "g", "txt") VALUES (?, ?, ?, ?, ?, ?)`);
    for (let k = 0; k < 120; k++) ins.run(n === 'N1' ? idList.shift()! : null, pick([...q, int(-1000, 1000)]), pick([null, 0, 255, 7.5, int(0, 20)]), pick([null, -32768, 32767, 7.5, int(-50, 50)]), int(0, 4), pick([null, 'a', '5', 'b']));
  }
  const xi = db.prepare('INSERT INTO "X" ("g", "ext", "r", "txt") VALUES (?, ?, ?, ?)');
  const blob = new Uint8Array([1, 2, 3]);
  for (let k = 0; k < 200; k++) xi.run(int(0, 3), pick<SqlValue | bigint | Uint8Array>([null, 7, 9, '7', ' 9', 'abc', 7.5, BIG + 1n, blob, int(-20, 400)]), pick<SqlValue | Uint8Array>([null, 7, 7.5, 'abc', '1,5', 0.1, blob, 1e300]), pick([null, 'a', 'B', '12', blob as unknown as string]));
  // -0.0 into a Long Integer column (INTEGER affinity turns it into the integer 0), and three AutoNumbers whose sum passes 2^63
  db.exec('INSERT INTO "N3" ("q", "g") VALUES (-0.0, 9), (0, 9), (-0.0, 8)');
  createTable(db, t('O', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' })]));
  for (const id of [2n ** 62n, 2n ** 62n + 1n, 2n ** 62n + 2n]) db.prepare('INSERT INTO "O" ("id", "g") VALUES (?, 1)').run(id);
  db.exec('COMMIT');
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- Part A ----
const argType = (token: string) => { const [type, size] = token.split(':'); return JSON.stringify({ type, props: { ...defaultProps(type as FieldType), ...(size ? { numberSize: size as NumberSize } : {}) } }); };
const COLUMNS: [table: string, column: string, token: string][] = [
  ['T', 'id', 'autoNumber'], ['T', 'b', 'number:byte'], ['T', 'i', 'number:integer'], ['T', 'l', 'number'], ['T', 's', 'number:single'], ['T', 'd', 'number:double'], ['T', 'dec', 'number:decimal'],
  ['T', 'c', 'currency'], ['T', 'dt', 'dateTime'], ['T', 'y', 'yesNo'], ['T', 'txt', 'shortText'],
  ['X', 'ext', 'number'], ['X', 'r', 'number:double'], ['X', 'txt', 'shortText'], ['X', 'ext', 'dateTime'], ['X', 'r', 'currency'],
];
it('Part A: reading the stored value in the aggregate gives the result, or the error, of bc_val then the aggregate: every aggregate, field type, grouping and filter', () => {
  expect([...AGGREGATES].length).toBeGreaterThanOrEqual(11);
  let compared = 0, errors = 0;
  for (const name of AGGREGATES) {
    if (name === 'Count') { /* Count(*) is count(*), no function; Count(col) is compared like the others */ }
    for (const [table, col, token] of COLUMNS) {
      for (const [grouped, where] of [[false, ''], [true, ''], [false, ' WHERE 0'], [true, ` WHERE "${col}" IS NULL`], [true, ' WHERE "g" = 1']] as const) {
        const select = (arg: string) => `SELECT ${grouped ? '"g", ' : ''}bc_agg_${name}('fr-FR', ?, ${arg}) FROM "${table}"${where}${grouped ? ' GROUP BY "g" ORDER BY "g"' : ''}`;
        const params = [argType(token)];
        const before = run(select(`bc_val(?, "${col}")`), [...params, token]);
        const after = run(select(`"${col}", ?`), [...params, token]);
        expect(after, `${name}(${table}.${col} as ${token}) ${where}`).toEqual(before);
        compared++;
        errors += before.filter((r) => /x7b227422/.test(r)).length; // an encoded error ({"t":"err"…)
      }
    }
  }
  expect(compared).toBeGreaterThan(800);
  expect(errors).toBeGreaterThan(0); // the data makes some aggregates fail (a text in a number, a BLOB): their errors are the same too
});

it('Part A: a plain column is passed as the stored value, an expression keeps bc_val inside', () => {
  const c = compiled('SELECT g, Sum(l) AS s, Max(l + 1) AS m, Count(*) AS n FROM T GROUP BY g', false);
  expect(c.sql).toMatch(/bc_agg_Sum\(\?, \?, "a0"\."l", \?\)/);
  expect(c.sql).not.toMatch(/bc_val\(\?, "a0"\."l"\)\)\)/);
  expect(c.sql).toMatch(/bc_aggx_Max\(/); // the expression is the fused tree the aggregate runs itself (aggregate-fused.test.ts)
  expect(c.sql).not.toMatch(/bc_agg_Max\(\?, \?, "a0"\."l"/);
});

// ---- Part B ----
const NATIVE = /CAST\((count|min|max)\(/;
const SPLIT = /bc_agg_fin\(/;
/** [SQL, expected form with fastPath: native or bc_agg_]. */
const CASES: [string, 'native' | 'bc' | 'split'][] = [
  ['SELECT Min(q) AS a, Max(q) AS b, Count(q) AS c FROM N1', 'native'],
  ['SELECT Min(id) AS a, Max(id) AS b, Count(id) AS c FROM N1', 'native'],
  ['SELECT g, Min(b) AS a, Max(i) AS b, Count(q) AS c FROM N2 GROUP BY g', 'native'],
  ['SELECT Max(q) AS a FROM N1 WHERE g > 1 AND q > 0', 'native'],
  ['SELECT g, Max(q) AS a FROM N1 GROUP BY g HAVING Count(q) > 3', 'native'],
  ['SELECT Min(rU.q) AS a, Max(rU.q) AS b, Count(rU.q) AS c FROM rU', 'native'],
  ['SELECT Max(rU.id) AS a, Min(rU.id) AS b FROM rU', 'native'],
  ['SELECT g, Max(rU.i) AS a FROM rU GROUP BY g', 'native'],
  ['SELECT Max(rUd.q) AS a, Count(rUd.b) AS c FROM rUd', 'native'],
  ['SELECT Max(rUpart.q) AS a FROM rUpart', 'native'],
  ['SELECT Max(rNest.q) AS a, Min(rNest.id) AS b FROM rNest', 'native'],
  ['SELECT Max(rPass.q) AS a, Count(rPass.b) AS c FROM rPass', 'native'],
  ['SELECT Max(x.q) AS a FROM (SELECT q FROM N1) AS x', 'native'],
  ['SELECT Min(N1.q) AS a FROM N1 INNER JOIN N2 ON N1.g = N2.g', 'native'],
  ['SELECT Min(N2.q) AS a FROM N1 LEFT JOIN N2 ON N1.g = N2.g + 10', 'native'],
  // the neighbours: not a native integer column, an expression, or an aggregate left on bc_agg_
  ['SELECT Sum(q) AS a FROM N1', 'split'], ['SELECT Avg(q) AS a FROM N1', 'split'], ['SELECT Sum(rU.q) AS a FROM rU', 'split'], ['SELECT g, Sum(b) AS a, Avg(i) AS c FROM N2 GROUP BY g', 'split'],
  ['SELECT Sum(rUd.q) AS a FROM rUd', 'split'], ['SELECT Sum(rPass.q) AS a FROM rPass', 'split'], ['SELECT Sum(l) AS a FROM T', 'split'], ['SELECT g, Sum(q) AS a FROM N1 GROUP BY g HAVING Avg(q) > 1', 'split'],
  ['SELECT Sum(id) AS a, Avg(id) AS b FROM N1', 'bc'], ['SELECT Sum(ext) AS a FROM X', 'bc'], ['SELECT Sum(rMixed.v) AS a FROM rMixed', 'bc'], ['SELECT Sum(q + 1) AS a FROM N1', 'bc'], ['SELECT Sum(s) AS a, Avg(d) AS b, Sum(dec) AS d FROM T', 'bc'],
  ['SELECT First(q) AS a, Last(q) AS b FROM N1', 'bc'],
  ['SELECT StDev(q) AS a, Var(q) AS b FROM N1', 'bc'],
  ['SELECT Min(q + 1) AS a FROM N1', 'bc'], ['SELECT Max(rComp.v) AS a FROM rComp', 'bc'],
  ['SELECT Max(l) AS a FROM T', 'native'], // a table BaseCraft made
  ['SELECT Max(s) AS a, Min(d) AS b, Max(c) AS c, Min(dt) AS d, Count(y) AS e, Max(txt) AS f, Max(dec) AS g FROM T', 'bc'],
  ['SELECT Max(ext) AS a, Min(ext) AS b, Count(ext) AS c FROM X', 'bc'],
  ['SELECT Max(rMixed.v) AS a FROM rMixed', 'bc'], ['SELECT Max(rText.v) AS a FROM rText', 'bc'],
  ['SELECT Max(N1.q) AS a FROM N1 INNER JOIN X ON N1.g = X.g', 'native'],
  ['SELECT Max(X.ext) AS a FROM N1 INNER JOIN X ON N1.g = X.g', 'bc'],
];
it('Part B: Count, Min and Max of native integers are SQLite\'s own, giving the rows of the bc_agg_ path; the neighbours stay on it', () => {
  for (const [sql, form] of CASES) {
    const fast = compiled(sql, true), ref = compiled(sql, false);
    expect(NATIVE.test(fast.sql), sql).toBe(form === 'native');
    expect(SPLIT.test(fast.sql), `${sql} split`).toBe(form === 'split');
    expect(/(?<![a-z_])(sum|avg)\(/i.test(ref.sql), `${sql} with fastPath false`).toBe(false);
    expect(NATIVE.test(ref.sql), `${sql} with fastPath false`).toBe(false);
    expect(rows(sql, true), sql).toEqual(rows(sql, false));
  }
});

it('Part B: the owner\'s shape, a Sum over a saved UNION ALL of three tables, is split (SQLite\'s own sum, bc_agg_fin) and gives the answer; its Min, Max and Count are native', () => {
  const sum = compiled('SELECT Sum(rU.q) AS SommeDeQty FROM rU', true);
  expect(sum.sql).toContain('bc_agg_fin(');
  expect(sum.sql).toContain("sum(\"a0\".\"c1\" / 4294967296) FILTER (WHERE typeof(\"a0\".\"c1\") = 'integer' AND");
  expect(NATIVE.test(sum.sql)).toBe(false);
  const total = db.prepare('SELECT (SELECT sum(q) FROM N1) + (SELECT sum(q) FROM N2) + (SELECT sum(q) FROM N3) AS s').get() as { s: number };
  const [r] = rows('SELECT Sum(rU.q) AS SommeDeQty FROM rU', true);
  expect(Number(r)).toBeCloseTo(Number(total.s), 3);
  const n = compiled('SELECT Min(rU.q) AS a, Max(rU.q) AS b, Count(rU.q) AS c FROM rU', true);
  expect(n.sql.match(/CAST\((count|min|max)\(/g)?.length).toBe(3);
  expect(n.sql).not.toContain('bc_agg_');
  const exact = db.prepare('SELECT min(q), max(q), count(q) FROM (SELECT q FROM N1 UNION ALL SELECT q FROM N2 UNION ALL SELECT q FROM N3)').get() as Record<string, number>;
  expect(rows('SELECT Min(rU.q) AS a, Max(rU.q) AS b, Count(rU.q) AS c FROM rU', true)).toEqual([Object.values(exact).map(String).join('|')]);
});

it('Part B: no row, only NULL, an AutoNumber beyond 2^53 and the CHECK bounds give the same on both paths', () => {
  for (const where of ['q IS NULL', 'g > 100', 'id > 9007199254740990', 'id < 0', 'q = 2147483647 OR q = -2147483648', 'b = 7.5']) {
    const sql = `SELECT Min(q) AS a, Max(q) AS b, Count(q) AS c, Min(id) AS d, Max(id) AS e, Count(id) AS f, Min(b) AS g, Max(i) AS h FROM N1 WHERE ${where}`;
    expect(rows(sql, true), where).toEqual(rows(sql, false));
  }
  // a REAL (7.5) and an integer beyond 2^53, side by side
  expect(rows('SELECT Max(id) AS a, Min(id) AS b FROM N1 WHERE id > 9007199254740990', true)).toEqual(rows('SELECT Max(id) AS a, Min(id) AS b FROM N1 WHERE id > 9007199254740990', false));
});

it('Part B: a sweep of generated totals queries (aggregate, column, GROUP BY or not, WHERE or not, source) gives the rows of fastPath false', () => {
  let seed = 4242;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const sources: [string, string[]][] = [['N1', ['id', 'q', 'b', 'i']], ['rU', ['id', 'q', 'b', 'i']], ['rUd', ['q', 'b']], ['rPass', ['id', 'q', 'b']], ['rMixed', ['v']], ['X', ['ext', 'r']], ['T', ['l', 'b', 'd', 'c', 'id']], ['rNest', ['q', 'id']]];
  let native = 0, split = 0;
  for (let k = 0; k < 300; k++) {
    const [src, cols] = pick(sources);
    const aggs = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, j) => `${pick(['Count', 'Min', 'Max', 'Sum', 'Avg', 'First', 'Last', 'StDev'])}(${src}.${pick(cols)}) AS a${j}`);
    const grouped = rnd() < 0.5;
    const where = rnd() < 0.5 ? ` WHERE ${src}.${pick(cols)} ${pick(['>', '<', '=', '<>'])} ${pick(['0', '7', '-5', '255'])}` : '';
    const sql = `SELECT ${grouped ? `${src}.g AS grp, ` : ''}${aggs.join(', ')} FROM ${src}${where}${grouped ? ` GROUP BY ${src}.g` : ''}`;
    let fast;
    try { fast = compiled(sql, true); } catch { continue; } // a name a source does not have
    if (NATIVE.test(fast.sql)) native++;
    if (SPLIT.test(fast.sql)) split++;
    expect(rows(sql, true), sql).toEqual(rows(sql, false));
  }
  expect(native).toBeGreaterThan(30);
  expect(split).toBeGreaterThan(30);
});

const both = (sql: string): string[] => { const a = rows(sql, true); expect(a, sql).toEqual(rows(sql, false)); return a; };

it('Part B: no row and only Null give Null (Count 0) on both paths, with and without GROUP BY; Sum and Avg stay bc_agg_', () => {
  const all = 'Sum(q) AS a, Avg(q) AS b, Min(q) AS c, Max(q) AS d, Count(q) AS e';
  expect(both(`SELECT ${all} FROM N1 WHERE g > 100`)).toEqual(['null|null|null|null|0']);
  expect(both(`SELECT ${all} FROM N1 WHERE q IS NULL`)).toEqual(['null|null|null|null|0']);
  expect(both(`SELECT g, ${all} FROM N1 WHERE g > 100 GROUP BY g`)).toEqual([]);
  const groups = both(`SELECT g, ${all} FROM N1 WHERE q IS NULL GROUP BY g`);
  expect(groups.length).toBeGreaterThan(1);
  for (const r of groups) expect(r).toMatch(/^[^|]*\|null\|null\|null\|null\|0$/);
  expect(NATIVE.test(compiled(`SELECT ${all} FROM N1`, true).sql)).toBe(true); // Min, Max, Count
  expect(SPLIT.test(compiled(`SELECT Sum(q) AS a, Avg(q) AS b FROM N1`, true).sql)).toBe(true);
});

it("Part B: a sum past 2^63 is a number on today path (BigInt, then a double), never an error: Sum and Avg are not SQLite own", () => {
  const [r] = both('SELECT Sum(id) AS a, Avg(id) AS b, Min(id) AS c, Max(id) AS d, Count(id) AS e FROM O');
  const [sum, avg, min, max, count] = r.split('|').map(Number);
  expect(sum).toBe(3 * 2 ** 62 + 3); // the double nearest the exact sum
  expect(avg).toBe(2 ** 62);
  expect([min, max, count]).toEqual([2 ** 62, 2 ** 62, 3]);
  expect(() => db.prepare('SELECT sum(id) FROM O').all()).toThrow(/integer overflow/); // what SQLite's own would do
});

it('Part B: -0.0 is stored as the integer 0 in an integer column, so Min, Max and Count give the same 0 on both paths', () => {
  expect(db.prepare('SELECT DISTINCT typeof("q") AS t FROM "N3" WHERE "g" IN (8, 9)').all()).toEqual([{ t: 'integer' }]);
  for (const fn of ['Min', 'Max', 'Count']) {
    const sql = `SELECT ${fn}(q) AS a FROM N3 WHERE g >= 8`;
    expect(both(sql)).toEqual([fn === 'Count' ? '3' : '0']);
    const c = compiled(sql, true);
    const v = authorizedPrepare(db, c.sql).get(...(c.params as SqlValue[])) as Record<string, number>;
    expect(Object.is(Object.values(v)[0], -0)).toBe(false);
  }
  expect(both('SELECT Min(q) AS a, Max(q) AS b FROM N3 WHERE g = 8')).toEqual(['0|0']);
});

// ---- Sum and Avg of a native integer column: the split of each group (commit 1) ----
const countSteps = (): { steps: () => number } => {
  let n = 0;
  const a = SQL_AGGREGATES.bc_agg_part!;
  db.aggregate('bc_agg_part', { ...a, step: (acc: unknown, ...x: unknown[]) => { n++; return a.step(acc, ...x); }, varargs: true, useBigIntArguments: true } as unknown as AggregateOptions);
  return { steps: () => n };
};
it('Split: FILTER calls no step for a rejected row: none with only integers, three with three REALs among 10,000 rows (also through a UNION ALL)', () => {
  createTable(db, t('S', [f('id', 'autoNumber'), f('q', 'number', { numberSize: 'longInteger' }), f('g', 'number', { numberSize: 'byte' })]));
  createTable(db, t('S2', [f('id', 'autoNumber'), f('q', 'number', { numberSize: 'longInteger' }), f('g', 'number', { numberSize: 'byte' })]));
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO "S" ("q", "g") VALUES (?, ?)');
  for (let k = 0; k < 10000; k++) ins.run(k % 7 === 0 ? null : (k * 7919) % 2000 - 1000, k % 4);
  db.exec('INSERT INTO "S2" ("q", "g") SELECT "q", "g" FROM "S"');
  db.exec('COMMIT');
  const sql = 'SELECT g, Sum(q) AS a, Avg(q) AS b FROM S GROUP BY g';
  const probe = countSteps();
  expect(rows(sql, true)).toEqual(rows(sql, false));
  const before = probe.steps();
  expect(rows(sql, true).length).toBe(4);
  expect(probe.steps() - before).toBe(0);
  db.exec('UPDATE "S2" SET "q" = 7.5 WHERE "id" IN (5, 500, 9000)');
  const u = 'SELECT Sum(rS.q) AS a, Avg(rS.q) AS b FROM rS';
  const s0 = probe.steps();
  expect(rows(u, true)).toEqual(rows(u, false));
  expect(probe.steps() - s0).toBe(6); // 2 aggregates x 3 REAL rows (the fastPath false run calls none)
  const one = 'SELECT Sum(q) AS a FROM S2';
  const s1 = probe.steps();
  expect(rows(one, true)).toEqual(rows(one, false));
  expect(probe.steps() - s1).toBe(3);
});

it('Split: REAL values in an integer column join the exact sum as today (0.1 + 0.2 is 0.3, not 0.30000000000000004)', () => {
  createTable(db, t('W', [f('id', 'autoNumber'), f('q', 'number', { numberSize: 'longInteger' }), f('g', 'number', { numberSize: 'byte' })]));
  db.exec('INSERT INTO "W" ("q", "g") VALUES (0.1, 1), (0.2, 1), (7, 1), (3, 2), (NULL, 3), (0.1, 4), (2147483647, 4), (-2147483648, 4), (0.1, 5)');
  const sql = 'SELECT g, Sum(q) AS a, Avg(q) AS b FROM W GROUP BY g';
  expect(compiled(sql, true).sql).toMatch(SPLIT);
  expect(both(sql).find((r) => /^n?1|/.test(r))).toMatch(/^n?1|7.3|/);
});

// ---- Currency: Sum and Avg split by FILTER, Count with a BLOB check (commit 2) ----
const SHOW0 = (v: unknown): string => (Object.is(v, -0) ? '-0' : show(v));
const crows = (sql: string, fastPath: boolean): string[] => {
  const c = compiled(sql, fastPath);
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...(c.params as SqlValue[])) as unknown as unknown[][]).map((r) => r.map(SHOW0).join('|')).sort();
};
const cboth = (sql: string): string[] => { const a = crows(sql, true); expect(a, sql).toEqual(crows(sql, false)); return a; };
const BLOB = new Uint8Array([1, 2, 3]);

it('Currency proof: where the native test passes, CAST(round(x * 10000.0) AS INTEGER) is the integer the accumulator adds, on 2.4 million random doubles', () => {
  db.exec('CREATE TABLE "V" ("x" REAL)');
  let s = 777;
  const rnd = (): number => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const gen = (i: number): number => {
    const sign = rnd() < 0.5 ? -1 : 1, k = Math.floor(rnd() * 1e9), m = rnd();
    switch (i % 12) {
      case 0: return sign * k / 10000; // on the grid
      case 1: return sign * (k + 0.5) / 10000; // a half of the last decimal
      case 2: return sign * k / 100;
      case 3: return sign * k / 1e7; // more than 4 decimals
      case 4: return sign * (99999999999 + m); // near 1e11
      case 5: return sign * m * 1e-4; // tiny
      case 6: return sign * Math.floor(rnd() * 1e11); // integers in the REAL column
      case 7: return sign * (Math.floor(rnd() * 1e6) / 10000 + Math.floor(rnd() * 1e6) / 10000); // sums of grid values: often off the grid
      case 8: return sign * m * 10 ** Math.floor(rnd() * 20 - 8); // wide
      case 9: return sign * (Math.floor(rnd() * 1e6) + 0.5) / 10000; // exactly at a half
      case 10: return -0;
      default: return sign * Math.floor(rnd() * 1e5) * 0.1 + sign * 0.2; // 0.1 and 0.2 steps
    }
  };
  const ins = db.prepare('INSERT INTO "V" ("x") VALUES (?)');
  const N = 2400000;
  db.exec('BEGIN');
  for (let i = 0; i < N; i++) ins.run(gen(i));
  db.exec('COMMIT');
  const stmt = db.prepare(`SELECT "x", CASE WHEN typeof("x") = 'real' AND abs("x") < 1e11 AND CAST(round("x" * 10000.0) AS INTEGER) / 10000.0 = "x" THEN CAST(round("x" * 10000.0) AS INTEGER) END AS k FROM "V"`);
  stmt.setReadBigInts(true);
  let normal = 0, other = 0;
  for (const r of stmt.iterate() as Iterable<{ x: number; k: bigint | null }>) {
    const x = r.x;
    if (r.k === null) { other++; continue; }
    const a = createAccumulator('Sum', 'currency', defaultProps('currency'));
    a.add(num(x, 'cur'));
    if (a.state!().exact !== r.k) throw new Error(`x = ${x}: native ${r.k}, accumulator ${a.state!().exact}`);
    normal++;
  }
  expect(normal + other).toBe(N);
  expect(normal).toBeGreaterThan(N * 0.4);
  expect(other).toBeGreaterThan(N * 0.1); // off the grid, halves, too large, too many decimals: left to the accumulator
});

/** Tables of Currency values: C1..C3 (a few abnormal ones of every kind), CN (normal only), CS (C1's rows shuffled), CO (a total beyond the range), CE (empty). */
const abnormal: unknown[] = [0.1 + 0.2, 1.23456789, 0.00005, 0.00015, 99999999999.99995, 1e11, 123456789012.5, 1e300, -1e300, 5e-324, 'abc', ' 7 ', '0x10', BLOB, 922337203685477.5, -922337203685477.5, Infinity];
const normalValues = (rnd: () => number): number => { const k = Math.floor(rnd() * 2e9) - 1e9; return rnd() < 0.2 ? Math.floor(rnd() * 100) : k / 10000; };
it('Currency: set up tables', () => {
  let s = 31337;
  const rnd = (): number => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  for (const n of ['C1', 'C2', 'C3', 'CN', 'CS', 'CO', 'CE']) createTable(db, t(n, [f('id', 'autoNumber'), f('c', 'currency'), f('g', 'number', { numberSize: 'byte' })]));
  createTable(db, t('CD', [f('id', 'autoNumber'), f('d', 'number', { numberSize: 'double' }), f('g', 'number', { numberSize: 'byte' })]));
  const rowsC1: [unknown, number][] = [];
  for (let k = 0; k < 600; k++) rowsC1.push([rnd() < 0.08 ? abnormal[Math.floor(rnd() * abnormal.length)] : rnd() < 0.05 ? null : normalValues(rnd), Math.floor(rnd() * 5)]);
  db.exec('BEGIN');
  const put = (n: string, rowsOf: [unknown, number][]) => { const i = db.prepare(`INSERT INTO "${n}" ("c", "g") VALUES (?, ?)`); for (const [c, g] of rowsOf) i.run(c as SqlValue, g); };
  put('C1', rowsC1);
  put('C2', Array.from({ length: 500 }, () => [rnd() < 0.05 ? abnormal[Math.floor(rnd() * abnormal.length)] : rnd() < 0.1 ? null : normalValues(rnd), Math.floor(rnd() * 5)] as [unknown, number]));
  put('C3', Array.from({ length: 400 }, () => [normalValues(rnd), Math.floor(rnd() * 5)] as [unknown, number]));
  put('CN', Array.from({ length: 3000 }, () => [normalValues(rnd), Math.floor(rnd() * 3)] as [unknown, number]));
  const shuffled = rowsC1.map((r) => [rnd(), r] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  put('CS', shuffled);
  // a total beyond the Currency range: 10,000 rows of 99999999999.9999 (all normal) in group 0; a few in group 1 with abnormal ones; and negatives in group 2
  put('CO', [...Array.from({ length: 10000 }, () => [99999999999.9999, 0] as [unknown, number]), ...Array.from({ length: 9300 }, () => [99999999999.9999, 1] as [unknown, number]), [922337203685477.5, 1], [1e300, 3],
    ...Array.from({ length: 10000 }, () => [-99999999999.9999, 2] as [unknown, number]), [-922337203685477.5, 2], [5, 4], [922337203685477.5, 4], [922337203685477.5, 4]]);
  const di = db.prepare('INSERT INTO "CD" ("d", "g") VALUES (?, ?)');
  for (let k = 0; k < 300; k++) di.run(rnd() < 0.1 ? (abnormal[Math.floor(rnd() * abnormal.length)] as SqlValue) : rnd() * 1000 - 500, Math.floor(rnd() * 3));
  db.exec('COMMIT');
});

it('Currency: Sum and Avg are split, and give the rows of fastPath false with and without abnormal values, grouping, WHERE, through a saved query, a derived table and a UNION ALL', () => {
  const sums = 'Sum(c) AS a, Avg(c) AS b';
  for (const sql of [
    `SELECT ${sums} FROM C1`, `SELECT g, ${sums} FROM C1 GROUP BY g`, `SELECT g, ${sums} FROM C2 GROUP BY g`, `SELECT ${sums} FROM C3`, `SELECT g, ${sums} FROM CN GROUP BY g`,
    `SELECT ${sums} FROM CE`, `SELECT g, ${sums} FROM CE GROUP BY g`, `SELECT ${sums} FROM C1 WHERE g = 2`, `SELECT g, ${sums} FROM C1 WHERE c > 0 GROUP BY g`, `SELECT ${sums} FROM C1 WHERE c IS NULL`,
    `SELECT Sum(rC.c) AS a, Avg(rC.c) AS b FROM rC`, `SELECT g, Sum(rC.c) AS a FROM rC GROUP BY g`, `SELECT Sum(x.c) AS a FROM (SELECT c FROM C1) AS x`, `SELECT Sum(rCd.c) AS a FROM rCd`, `SELECT ${sums} FROM CO`, `SELECT g, ${sums} FROM CO GROUP BY g`,
    `SELECT Sum(C1.c) AS a FROM C1 INNER JOIN C2 ON C1.g = C2.g`,
  ]) {
    cboth(sql);
  }
  expect(SPLIT.test(compiled('SELECT Sum(c) AS a FROM C1', true).sql)).toBe(true);
  expect(SPLIT.test(compiled('SELECT Sum(rC.c) AS a FROM rC', true).sql)).toBe(true);
  expect(SPLIT.test(compiled('SELECT Sum(rCd.c) AS a FROM rCd', true).sql)).toBe(true);
  expect(SPLIT.test(compiled('SELECT Sum(d) AS a FROM CD', true).sql)).toBe(false); // Double stays on bc_agg_
});

it('Currency: the order of the rows never changes the result (the same rows shuffled, with abnormal ones, with and without GROUP BY)', () => {
  for (const [a, b] of [['C1', 'CS']]) {
    for (const mk of [(n: string) => `SELECT g, Sum(c) AS s, Avg(c) AS m, Count(c) AS n FROM ${n} GROUP BY g`, (n: string) => `SELECT Sum(c) AS s, Avg(c) AS m FROM ${n}`]) {
      expect(cboth(mk(b))).toEqual(cboth(mk(a)));
    }
  }
  // and rows of only normal values, in two orders
  const o1 = cboth('SELECT g, Sum(c) AS s, Avg(c) AS m FROM CN GROUP BY g');
  expect(o1.length).toBe(3);
});

it('Currency: a value off the 4-decimal grid (0.1 + 0.2 stored as 0.30000000000000004) goes to the accumulator, and the total is today\'s', () => {
  createTable(db, t('CG', [f('id', 'autoNumber'), f('c', 'currency'), f('g', 'number', { numberSize: 'byte' })]));
  db.exec('INSERT INTO "CG" ("c", "g") VALUES (0.30000000000000004, 1), (0.1, 1), (0.2, 1), (1.00005, 2), (1.00015, 2), (2.5, 2), (0.00005, 3)');
  const probe = countSteps();
  const sql = 'SELECT g, Sum(c) AS s, Avg(c) AS m FROM CG GROUP BY g';
  const before = probe.steps();
  const r = cboth(sql);
  expect(probe.steps() - before).toBe(2 * 4); // two aggregates x the 4 rows off the grid (0.30000000000000004, 1.00005, 1.00015, 0.00005)
  expect(r.find((x) => /^n?1\|/.test(x))).toMatch(/^n?1\|0\.6\|0\.2$/);
});

it('Currency: the step is never called with only normal values, and three times with three abnormal ones among 10,000 rows', () => {
  createTable(db, t('CM', [f('id', 'autoNumber'), f('c', 'currency'), f('g', 'number', { numberSize: 'byte' })]));
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO "CM" ("c", "g") VALUES (?, ?)');
  for (let k = 0; k < 10000; k++) ins.run(k % 9 === 0 ? null : ((k * 7919) % 200001 - 100000) / 10000, k % 3);
  db.exec('COMMIT');
  const probe = countSteps();
  const sql = 'SELECT g, Sum(c) AS a FROM CM GROUP BY g';
  const s0 = probe.steps();
  cboth(sql);
  expect(probe.steps() - s0).toBe(0);
  db.exec(`UPDATE "CM" SET "c" = 'abc' WHERE "id" = 5; UPDATE "CM" SET "c" = 0.00005 WHERE "id" = 500; UPDATE "CM" SET "c" = 1e300 WHERE "id" = 9000`);
  const s1 = probe.steps();
  expect(crows('SELECT Sum(c) AS a FROM CM', true)).toEqual(crows('SELECT Sum(c) AS a FROM CM', false));
  expect(probe.steps() - s1).toBe(3);
});

it('Currency: a total beyond the Currency range is today\'s overflow error value, not a failed statement, also in a HAVING, a nested total and a subquery', () => {
  const r = cboth('SELECT g, Sum(c) AS s, Avg(c) AS m FROM CO GROUP BY g');
  expect(r.filter((x) => /null/.test(x)).length).toBeGreaterThan(0); // an error value shows as Null in the output
  expect(r.length).toBe(5);
  cboth('SELECT g, Sum(c) AS s FROM CO GROUP BY g HAVING Sum(c) > 5');
  cboth('SELECT g FROM CO GROUP BY g HAVING Avg(c) < 0 OR Sum(c) > 0');
  cboth('SELECT Sum(rTot.s) AS a, Count(rTot.s) AS n FROM rTot');
  cboth('SELECT rTot.g, rTot.s FROM rTot WHERE rTot.s > 0');
  cboth('SELECT g, Sum(c) AS s FROM C1 WHERE c > (SELECT Sum(c) FROM C3) GROUP BY g');
  cboth('SELECT C1.g, C1.c FROM C1 WHERE C1.g IN (SELECT g FROM CO GROUP BY g HAVING Sum(c) > 0)');
  cboth('SELECT g, (SELECT Sum(c) FROM CO WHERE CO.g = C1.g) AS t FROM C1 GROUP BY g');
  expect(SPLIT.test(compiled('SELECT g, Sum(c) AS s FROM CO GROUP BY g HAVING Sum(c) > 5', true).sql)).toBe(true);
});

it('Currency: Count is SQLite\'s own count unless a BLOB is there, when the group is today\'s error; Double too', () => {
  for (const sql of ['SELECT Count(c) AS n FROM C1', 'SELECT g, Count(c) AS n FROM C1 GROUP BY g', 'SELECT g, Count(c) AS n FROM C3 GROUP BY g', 'SELECT Count(rC.c) AS n FROM rC', 'SELECT g, Count(d) AS n FROM CD GROUP BY g', 'SELECT Count(c) AS n FROM CE', 'SELECT g, Count(c) AS n FROM C1 WHERE g < 2 GROUP BY g']) cboth(sql);
  const c = compiled('SELECT g, Count(c) AS n FROM C3 GROUP BY g', true).sql;
  expect(c).toMatch(/CASE WHEN count\(\*\) FILTER \(WHERE typeof\(/);
  expect(c).toMatch(/bc_agg_Count\(/);
  createTable(db, t('CB', [f('id', 'autoNumber'), f('c', 'currency'), f('g', 'number', { numberSize: 'byte' })]));
  db.exec(`INSERT INTO "CB" ("c", "g") VALUES (1, 1), ('abc', 1), (NULL, 1), (2, 2)`);
  db.prepare('INSERT INTO "CB" ("c", "g") VALUES (?, 3)').run(BLOB);
  expect(cboth('SELECT g, Count(c) AS n FROM CB GROUP BY g')).toEqual(['n1|2', 'n2|1', 'n3|null']); // an error value shows as Null in the output
});

it('Currency: a sweep of generated totals queries (aggregate, column, GROUP BY or not, WHERE or not, source) gives the rows of fastPath false', () => {
  let s = 99;
  const rnd = (): number => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const sources: [string, string[]][] = [['C1', ['c']], ['C2', ['c']], ['C3', ['c']], ['CN', ['c']], ['CS', ['c']], ['CO', ['c']], ['CE', ['c']], ['rC', ['c']], ['rCd', ['c']], ['CD', ['d']], ['CM', ['c']]];
  let split = 0, cases = 0;
  for (let k = 0; k < 300; k++) {
    const [src, cols] = pick(sources);
    const aggs = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, j) => `${pick(['Count', 'Min', 'Max', 'Sum', 'Avg', 'Sum', 'Avg'])}(${src}.${pick(cols)}) AS a${j}`);
    const grouped = rnd() < 0.5;
    const where = rnd() < 0.4 ? ` WHERE ${src}.${pick(cols)} ${pick(['>', '<', '<>'])} ${pick(['0', '7', '-5', '0.5'])}` : '';
    const having = grouped && rnd() < 0.3 ? ` HAVING ${pick(['Sum', 'Avg', 'Count'])}(${src}.${pick(cols)}) ${pick(['>', '<'])} ${pick(['0', '100'])}` : '';
    const sql = `SELECT ${grouped ? `${src}.g AS grp, ` : ''}${aggs.join(', ')} FROM ${src}${where}${grouped ? ` GROUP BY ${src}.g` : ''}${having}`;
    let fast;
    try { fast = compiled(sql, true); } catch { continue; }
    cases++;
    if (SPLIT.test(fast.sql)) split++;
    expect(crows(sql, true), sql).toEqual(crows(sql, false));
  }
  expect(cases).toBeGreaterThan(250);
  expect(split).toBeGreaterThan(80);
});

// ---- Double (commit 3): what is native and what stays on bc_agg_, and why ----
it('Double: SQLite\'s sum() of REALs is today\'s Neumaier sum bit for bit, and Avg is its sum over the count (random doubles: wide exponents, cancellations, denormals, large groups, GROUP BY, through a UNION ALL)', () => {
  db.exec('CREATE TABLE "DQ" ("g" INTEGER, "x" REAL)');
  let s = 2468;
  const rnd = (): number => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const gen = (): number => {
    const k = rnd(), m = (rnd() - 0.5) * 2;
    if (k < 0.2) return m * 10 ** Math.floor((rnd() - 0.5) * 300); // wide exponents
    if (k < 0.4) return Math.round(m * 1e6) / 100;
    if (k < 0.5) return m * 5e-324 * Math.floor(rnd() * 1e6); // denormals
    if (k < 0.6) return 0.1 * Math.floor(rnd() * 10);
    if (k < 0.8) return m * 1e16;
    return m * 1e300 * (rnd() < 0.5 ? 1e8 : 1);
  };
  const props = { ...defaultProps('number'), numberSize: 'double' as NumberSize };
  const xsOf = new Map<number, number[]>();
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO "DQ" VALUES (?, ?)');
  const put = (g: number, x: number) => { ins.run(g, x); (xsOf.get(g) ?? xsOf.set(g, []).get(g)!).push(x); };
  for (let round = 0; round < 40; round++) {
    const n = round % 10 === 0 ? 4000 : 1 + Math.floor(rnd() * 50);
    for (let i = 0; i < n; i++) put(round * 3 + (i % 3), (round % 3 === 0 && i % 2 ? -1 : 1) * gen());
    if (round % 7 === 0) for (const x of [1e300, 1, -1e300]) put(round * 3, x); // a cancellation
  }
  db.exec('COMMIT');
  const today = (fn: 'Sum' | 'Avg', xs: number[]): number | null => {
    const a = createAccumulator(fn, 'number', props);
    for (const x of xs) a.add(num(x, 'dbl'));
    try { return (a.result() as { v: number } | null)?.v ?? null; } catch { return null; } // an overflow error
  };
  const finite = (x: number | null): number | null => (x !== null && Number.isFinite(x) ? x : null);
  let compared = 0;
  for (const r of db.prepare('SELECT g, sum(x) AS s, count(x) AS c FROM "DQ" GROUP BY g').all() as { g: number; s: number | null; c: number }[]) {
    const xs = xsOf.get(r.g)!, got = finite(r.s);
    expect(Object.is(got, today('Sum', xs)), `Sum of group ${r.g}: SQLite ${r.s}; the Double form of Sum and Avg (compile.ts, native) stands on this equality, checked on SQLite 3.54.1: if SQLite changed its sum(), drop that form (version here: ${(db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v})`).toBe(true);
    const avg = got === null ? null : finite(got / Number(r.c));
    expect(Object.is(avg, today('Avg', xs)), `Avg of group ${r.g}`).toBe(true);
    compared++;
  }
  // through a UNION ALL each group's rows come twice, in the same order
  for (const r of db.prepare('SELECT g, sum(x) AS s FROM (SELECT g, x FROM "DQ" UNION ALL SELECT g, x FROM "DQ") GROUP BY g').all() as { g: number; s: number | null }[]) {
    const xs = xsOf.get(r.g)!;
    expect(Object.is(finite(r.s), today('Sum', [...xs, ...xs])), `UNION ALL, group ${r.g}`).toBe(true);
    compared++;
  }
  expect(compared).toBeGreaterThan(200);
});

it("Double: Sum and Avg with a text in the column are today's (a text such as '0x10' is a valid addend, so an abnormal row does not decide the group); Count is native as for Currency", () => {
  createTable(db, t('DX', [f('id', 'autoNumber'), f('d', 'number', { numberSize: 'double' }), f('g', 'number', { numberSize: 'byte' })]));
  db.exec(`INSERT INTO "DX" ("d", "g") VALUES (1.5, 1), ('0x10', 1), (0.1, 1), (2, 2), ('abc', 2)`);
  expect(compiled('SELECT g, Sum(d) AS a, Avg(d) AS b FROM DX GROUP BY g', true).sql).toContain(`CASE WHEN (EXISTS (SELECT 1 FROM "DX" WHERE "d" > 1.7976931348623157e308 OR "d" < -1.7976931348623157e308)) THEN bc_agg_Sum`);
  const [one, two] = cboth('SELECT g, Sum(d) AS a FROM DX GROUP BY g');
  expect(one).toMatch(/^n1\|17\.6/); // 1.5 + 16 + 0.1: the text counts as 16
  expect(two).toBe('n2|null'); // 'abc': an error
  expect(compiled('SELECT g, Count(d) AS a FROM DX GROUP BY g', true).sql).toMatch(/CASE WHEN count\(\*\) FILTER/);
  expect(cboth('SELECT g, Count(d) AS a FROM DX GROUP BY g')).toEqual(['n1|3', 'n2|2']);
});

// ---- Guarded forms: Min and Max of a Currency or Double column, Sum and Avg of a Double column (commit 3) ----
// CASE WHEN guard THEN today's aggregate FILTER (WHERE guard) ELSE SQLite's own END, the guard being « the base column holds a text or a BLOB ».
const NATIVE_IS_GUARDED = /CASE WHEN \(EXISTS/;
const GUARD_TEST = /WHERE ("[^"]+") > 1\.7976931348623157e308 OR \1 < -1\.7976931348623157e308/g;
const G_ROWS: [string, (number | string | Uint8Array | null)[][]][] = [
  ['GN', Array.from({ length: 300 }, (_, k) => [k % 4, [null, 1.5, 0.1, -3.25, 1e10, 0.30000000000000004, 5, 0, -0.0, 2.5e-7, 123456.789, -1e300, 1e300][(k * 7) % 13], [null, 1.5, 0.1, -3.25, 7, 0.00005, 922337203685477.5, 0, -0.0, 1e11, 12.3456][(k * 5) % 11]])],
  ['GN2', Array.from({ length: 40 }, (_, k) => [k % 4, k % 5 === 0 ? null : (k * 0.37) - 5, k % 6 === 0 ? null : k * 1.25 - 9])],
  ['GT', [[1, 1.5, 1.5], [1, '0x10', '0x10'], [1, 0.1, 0.1], [2, 2, 2], [2, null, null], [3, 7.5, 7.5]]], // '0x10' is the number 16 for today's path
  ['GA', [[1, 1.5, 1.5], [1, 'abc', 'abc'], [2, 2, 2], [3, 5, 5]]],
  ['GB', [[1, 1.5, 1.5], [1, BLOB, BLOB], [2, 2, 2], [3, 5, 5]]],
  ['GI', [[1, 1.5, 1.5], [1, Infinity, Infinity], [2, -Infinity, -Infinity], [2, 1, 1], [3, Infinity, -Infinity], [4, 1e308, 1e300], [4, 1e308, 1e300], [4, 1e308, 1e300], [5, 3, 3]]],
  ['GE', []],
  ['GL', [[1, null, null], [1, null, null], [2, null, null]]],
  ['GX', [[1, 1, 1], [1, 2, 2], [9, 'abc', 'abc'], [9, 7, 7]]], // the abnormal row is in group 9: a WHERE leaves it out, the guard (the whole column) still sends the statement to today's path
  ['GZ', [[1, 0, 0], [1, -0.0, -0.0], [2, -0.0, -0.0], [2, 0, 0]]],
];
const gShape = (sql: string): boolean => NATIVE_IS_GUARDED.test(compiled(sql, true).sql);
const gQueries = (table: string): string[] => {
  const out: string[] = [];
  for (const [col, fns] of [['d', ['Min', 'Max', 'Sum', 'Avg']], ['c', ['Min', 'Max', 'Sum', 'Avg']]] as const) {
    for (const fn of fns) {
      out.push(`SELECT ${fn}(${col}) AS a FROM ${table}`, `SELECT g, ${fn}(${col}) AS a FROM ${table} GROUP BY g`, `SELECT ${fn}(${col}) AS a FROM ${table} WHERE g <> 9`, `SELECT g, ${fn}(${col}) AS a FROM ${table} WHERE g < 3 GROUP BY g HAVING Count(${col}) > 0`);
    }
    out.push(`SELECT Min(${col}) AS a, Max(${col}) AS b, Sum(${col}) AS s, Avg(${col}) AS m, Count(${col}) AS n FROM ${table}`);
  }
  return out;
};
it('Guarded: the native form gives the rows (or the error) of fastPath false on a column of only REALs and on each kind of abnormal value, with and without GROUP BY and WHERE', () => {
  db.exec('BEGIN');
  for (const [name, data] of G_ROWS) {
    createTable(db, t(name, [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('d', 'number', { numberSize: 'double' }), f('c', 'currency')]));
    const ins = db.prepare(`INSERT INTO "${name}" ("g", "d", "c") VALUES (?, ?, ?)`);
    for (const r of data) ins.run(...(r as SqlValue[]));
  }
  db.exec('COMMIT');
  let compared = 0, guarded = 0;
  for (const [name] of G_ROWS) {
    for (const sql of [...gQueries(name), `SELECT Min(d) AS a, Sum(d) AS b FROM ${name} WHERE 0`]) {
      if (gShape(sql)) guarded++;
      expect(crows(sql, true), sql).toEqual(crows(sql, false));
      compared++;
    }
  }
  expect(compared).toBeGreaterThan(300);
  expect(guarded).toBeGreaterThan(250);
  // a few values the comparison with today must keep: the sum of a text-free column, an overflow, Currency staying Currency, equal zeros
  expect(crows('SELECT Sum(d) AS a, Min(d) AS b, Max(d) AS c FROM GN2', true)[0]).toMatch(/^-?\d/);
  expect(crows('SELECT g, Sum(d) AS a FROM GI GROUP BY g', false).join(' ')).toMatch(/null/); // infinity and overflow are error values, which show as Null
  expect(crows('SELECT Sum(d) AS a FROM GE', true)).toEqual(['null']);
  expect(crows('SELECT Sum(d) AS a, Min(c) AS b FROM GL', true)).toEqual(['null|null']);
});

it('Guarded: through a saved query, a derived table, UNION ALL and UNION of tables (one of them abnormal), and a join', () => {
  const sqls = [
    'SELECT Min(gQ.d) AS a, Max(gQ.c) AS b, Sum(gQ.d) AS s, Avg(gQ.d) AS m FROM gQ',
    'SELECT g, Min(gU.d) AS a, Sum(gU.d) AS s FROM gU GROUP BY g', 'SELECT Max(gU.c) AS a, Avg(gU.d) AS m FROM gU',
    'SELECT g, Min(gUn.d) AS a, Max(gUn.c) AS b, Sum(gUn.d) AS s, Avg(gUn.d) AS m FROM gUn GROUP BY g', 'SELECT Min(gUd.d) AS a, Sum(gUd.d) AS s FROM gUd',
    'SELECT Min(x.d) AS a, Sum(x.d) AS s FROM (SELECT g, d FROM GT) AS x', 'SELECT Min(x.d) AS a, Sum(x.d) AS s FROM (SELECT g, d FROM GN) AS x',
    'SELECT Min(GN.d) AS a, Sum(GN.d) AS s FROM GN INNER JOIN GT ON GN.g = GT.g', 'SELECT Min(GT.d) AS a, Max(GT.c) AS b FROM GN INNER JOIN GT ON GN.g = GT.g',
    'SELECT GN.g, Sum(GN.d) AS s FROM GN LEFT JOIN GN2 ON GN.g = GN2.g + 10 GROUP BY GN.g',
  ];
  for (const sql of sqls) expect(crows(sql, true), sql).toEqual(crows(sql, false));
  // the guard names every base column of a UNION, once each; a plain table or a normal part is native
  const u = compiled('SELECT Min(gUn.d) AS a FROM gUn', true).sql;
  expect(u).toContain(`EXISTS (SELECT 1 FROM "GN" WHERE "d" > 1.7976931348623157e308 OR "d" < -1.7976931348623157e308) OR EXISTS (SELECT 1 FROM "GN2"`);
  // an expression, Single and an adopted table are not guarded
  for (const sql of ['SELECT Min(d + 1) AS a FROM GN', 'SELECT Sum(s) AS a, Min(s) AS b FROM T', 'SELECT Min(r) AS a, Sum(r) AS b FROM X']) expect(gShape(sql), sql).toBe(false);
});

const probeAgg = (names: string[]): (() => number) => {
  let n = 0;
  for (const name of names) {
    const a = SQL_AGGREGATES[name]!;
    db.aggregate(name, { ...a, step: (acc: unknown, ...x: unknown[]) => { n++; return a.step(acc, ...x); }, varargs: true, useBigIntArguments: true } as unknown as AggregateOptions);
  }
  return () => n;
};
it('Guarded: with a false guard the accumulator is stepped 0 times; with a true one, once a row, and the result is that of the old path', () => {
  const steps = probeAgg(['bc_agg_Min', 'bc_agg_Max', 'bc_agg_Sum', 'bc_agg_Avg']);
  const all = 'SELECT Min(d) AS a, Max(d) AS b, Sum(d) AS c, Avg(d) AS e FROM';
  const s0 = steps();
  const fast = crows(`${all} GN`, true);
  expect(steps() - s0).toBe(0); // 300 rows, 4 aggregates
  expect(fast).toEqual(crows(`${all} GN`, false));
  const s1 = steps();
  const slow = crows(`${all} GA`, true);
  expect(steps() - s1).toBe(4 * 4); // 4 aggregates x the 4 rows of GA
  expect(slow).toEqual(crows(`${all} GA`, false));
});

// How often the guard runs: the compiled statement with each guard's comparison wrapped in a counting function (the statement is prepared without the authorizer).
const guardRuns = (sql: string, params: unknown[]): { runs: number; mentions: number } => {
  let runs = 0;
  db.function('bc_probe', (x: unknown) => { runs++; return x as SqlValue; });
  const probed = sql.replace(GUARD_TEST, 'WHERE bc_probe($1) > 1.7976931348623157e308 OR bc_probe($1) < -1.7976931348623157e308');
  db.prepare(probed).all(...(params as SqlValue[]));
  return { runs, mentions: (sql.match(GUARD_TEST) ?? []).length };
};
it('Guarded: each guard is an uncorrelated subquery run once, a scan of its column, and stops at the first text or BLOB', () => {
  createTable(db, t('GP', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('d', 'number', { numberSize: 'double' })]));
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO "GP" ("g", "d") VALUES (?, ?)');
  for (let k = 0; k < 2000; k++) ins.run(k % 3, k * 0.5);
  db.exec('COMMIT');
  const sql = 'SELECT g, Sum(d) AS a, Max(d) AS b FROM GP GROUP BY g';
  const c = compiled(sql, true);
  let r = guardRuns(c.sql, c.params);
  expect(r.mentions).toBe(4); // two aggregates, two mentions each (the CASE and the FILTER)
  expect(r.runs).toBe(4 * 2000 * 2); // (two comparisons a value) not once a row of the query: once a statement, each a scan of the 2000 values
  const one = compiled('SELECT Min(d) AS a FROM GP', true);
  r = guardRuns(one.sql, one.params);
  expect(r.runs).toBe(2 * 2000 * 2);
  // an abnormal value in the first row: EXISTS stops there (and the whole statement is then today's)
  db.exec(`UPDATE "GP" SET "d" = 'abc' WHERE rowid = 1`);
  r = guardRuns(one.sql, one.params);
  expect(r.runs).toBe(2);
  expect(crows('SELECT Min(d) AS a FROM GP', true)).toEqual(crows('SELECT Min(d) AS a FROM GP', false));
});

it('Guarded: the guard is served by an index of the column when there is one (SEARCH ... USING INDEX), a scan of it without; a text, a BLOB or an infinity is exactly what compares beyond the largest double', () => {
  createTable(db, t('GI2', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('d', 'number', { numberSize: 'double' }), f('e', 'number', { numberSize: 'double' })]));
  db.exec('CREATE INDEX "GI2_d" ON "GI2" ("d")');
  const one = (col: string) => compiled(`SELECT Min(${col}) AS a FROM GI2`, true).sql;
  const indexed = (db.prepare(`EXPLAIN QUERY PLAN ${one('d')}`).all(...(compiled('SELECT Min(d) AS a FROM GI2', true).params as SqlValue[])) as { detail: string }[]).map((x) => x.detail);
  const bare = (db.prepare(`EXPLAIN QUERY PLAN ${one('e')}`).all(...(compiled('SELECT Min(e) AS a FROM GI2', true).params as SqlValue[])) as { detail: string }[]).map((x) => x.detail);
  expect(indexed.join(' / ')).toContain('SEARCH GI2 USING COVERING INDEX GI2_d (d>?)'); // one range above the largest double, one below the least
  expect(indexed.join(' / ')).toContain('SEARCH GI2 USING COVERING INDEX GI2_d (d<?)');
  expect(indexed.join(' / ')).not.toContain('SCAN GI2');
  expect(bare.join(' / ')).toContain('SCAN GI2');
  // the same set as the typeof test, on every storage class a REAL-affinity column can hold
  db.exec('CREATE TABLE "GK" ("x" REAL)');
  const ins = db.prepare('INSERT INTO "GK" VALUES (?)');
  for (const v of [null, 0, -0.0, 1, 1.5, 1e308, Infinity, -Infinity, '7', ' 7', '1e5', '0x10', 'abc', '', 'nan', 'Infinity', BLOB, new Uint8Array(0)]) ins.run(v as SqlValue);
  const byTest = db.prepare("SELECT rowid FROM GK WHERE typeof(x) NOT IN ('real', 'null') OR x IN (9e999, -9e999) ORDER BY rowid").all();
  const byOrder = db.prepare('SELECT rowid FROM GK WHERE x > 1.7976931348623157e308 OR x < -1.7976931348623157e308 ORDER BY rowid').all();
  expect(byOrder).toEqual(byTest);
  expect(byTest.length).toBe(9); // 0x10, abc, the empty text, nan, Infinity as a text, the two BLOBs, and the two infinities
});

it('Guarded: a sweep of generated totals queries over Double and Currency columns gives the rows of fastPath false', () => {
  let s = 4242;
  const rnd = (): number => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const sources = ['GN', 'GN2', 'GT', 'GA', 'GB', 'GI', 'GE', 'GL', 'GX', 'GZ', 'gQ', 'gU', 'gUn', 'gUd'];
  let cases = 0, guarded = 0;
  for (let k = 0; k < 400; k++) {
    const src = pick(sources), cols = ['d', 'c'];
    const aggs = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, j) => `${pick(['Min', 'Max', 'Sum', 'Avg', 'Count', 'Min', 'Max', 'Sum', 'Avg'])}(${src}.${pick(cols)}) AS a${j}`);
    const grouped = rnd() < 0.5;
    const where = rnd() < 0.4 ? ` WHERE ${src}.${pick(cols)} ${pick(['>', '<', '<>'])} ${pick(['0', '1', '-5', '0.5'])}` : '';
    const having = grouped && rnd() < 0.3 ? ` HAVING ${pick(['Sum', 'Avg', 'Count', 'Min'])}(${src}.${pick(cols)}) ${pick(['>', '<'])} ${pick(['0', '100'])}` : '';
    const sql = `SELECT ${grouped ? `${src}.g AS grp, ` : ''}${aggs.join(', ')} FROM ${src}${where}${grouped ? ` GROUP BY ${src}.g` : ''}${having}`;
    let fast;
    try { fast = compiled(sql, true); } catch { continue; }
    cases++;
    if (NATIVE_IS_GUARDED.test(fast.sql)) guarded++;
    expect(crows(sql, true), sql).toEqual(crows(sql, false));
  }
  expect(cases).toBeGreaterThan(350);
  expect(guarded).toBeGreaterThan(250);
});

// ---- Sum and Avg of an integer column: no 64-bit integer makes the native partial raise ----
it('Integer sums: whatever 64-bit integers the column holds (its CHECK removed by another tool), no error and the rows of fastPath false: the extremes, near 2^62, around 2^53, a mix', () => {
  createTable(db, t('HI', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('q', 'number', { numberSize: 'longInteger' })]));
  db.exec('DROP TABLE "HI"; CREATE TABLE "HI" ("id" INTEGER PRIMARY KEY, "g" INTEGER, "q" INTEGER)'); // BaseCraft still knows it: no CHECK any more
  const sets: [number, (bigint | number | null)[]][] = [
    [1, [9223372036854775807n, 9223372036854775807n]], [2, [2n ** 62n, 2n ** 62n + 1n, 2n ** 62n - 1n, 2n ** 62n]], [3, [-9223372036854775808n, -9223372036854775808n, 5]],
    [4, [9007199254740991n, 9007199254740991n, 1]], [5, [9007199254740992n, 3, 9007199254740993n]], [6, [-9007199254740991n, -9007199254740991n, 0, null]],
    [7, [2147483647, -2147483648, 7, 7.5, null]], [8, [9223372036854775807n, -9223372036854775808n]], [9, [null, null]],
  ];
  const ins = db.prepare('INSERT INTO "HI" ("g", "q") VALUES (?, ?)');
  for (const [g, vs] of sets) for (const v of vs) ins.run(g, v as SqlValue);
  for (let k = 0; k < 3000; k++) ins.run(10, 4294967295 + (k % 7)); // many large rows of one group
  const sqls = ['SELECT g, Sum(q) AS a, Avg(q) AS b FROM HI GROUP BY g', 'SELECT Sum(q) AS a, Avg(q) AS b FROM HI', 'SELECT Sum(q) AS a FROM HI WHERE g IN (1, 8)', 'SELECT g, Sum(q) AS a FROM HI GROUP BY g HAVING Avg(q) > 0'];
  expect(compiled(sqls[0], true).sql).toMatch(SPLIT);
  for (const sql of sqls) expect(crows(sql, true), sql).toEqual(crows(sql, false));
  const [one] = crows('SELECT Sum(q) AS a FROM HI WHERE g = 1', true);
  expect(one).not.toBe('null'); // today a double, 1.8446744073709552e19
});

it('Integer sums: an AutoNumber near 2^62 stays on the one-call-a-row path, gives today\'s value and raises nothing', () => {
  createTable(db, t('AN', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' })]));
  for (const id of [2n ** 62n, 2n ** 62n + 5n, 2n ** 62n + 9n, 4611686018427387911n]) db.prepare('INSERT INTO "AN" ("id", "g") VALUES (?, 1)').run(id as unknown as SqlValue);
  const sql = 'SELECT g, Sum(id) AS a, Avg(id) AS b FROM AN GROUP BY g';
  expect(compiled(sql, true).sql).not.toMatch(SPLIT);
  const r = crows(sql, true);
  expect(r).toEqual(crows(sql, false));
  expect(r[0]).toBe('n1|18446744073709552000|4611686018427388000'); // the doubles today gives
});
