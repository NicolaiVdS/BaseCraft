// The index pre-filter: `(P) AND J` on an indexed Currency, Double (and Date/Time) column gives the rows of J alone (fastPath: false), on
// random data of every stored shape, with a fixed seed. See `prefilter` in compile.ts for the proofs.
// Under the order rule it is emitted only where no part of the answer depends on the order the rows are read: a totals query of whole numbers (`free`: a Count of the same rows).
// A plain SELECT, a sort, TOP n, DISTINCT, GROUP BY on a text or date get none; an index serves them through the probe's keyed form only (probe.test.ts, probe-order.test.ts).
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
const compiled = (sql: string, fastPath = true, values: Record<string, SqlValue> = {}) =>
  compileSelect(bindQuery(parseSql(sql), catalog), values, { locale: 'fr-FR', fastPath });
const ordered = (sql: string, fastPath: boolean, values?: Record<string, SqlValue>): string[] => {
  const c = compiled(sql, fastPath, values);
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  return (stmt.all(...c.params) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
const plan = (sql: string, values?: Record<string, SqlValue>): string => {
  const c = compiled(sql, true, values);
  return (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...c.params) as { detail: string }[]).map((r) => r.detail).join();
};

const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
/** The double next to `x` towards +Infinity (up) or -Infinity. */
const ulp = (x: number, up: boolean): number => {
  f64[0] = x;
  const neg = x < 0;
  u64[0] += up !== neg ? 1n : -1n;
  return f64[0];
};
const MAX = Number.MAX_VALUE;
const BOUNDS = [0, 1, 7, 10, 20, 99, -3, 99.5, 0.3, 12.3456, 1e15, -1e-7, 2147483648, 5];
/** What an amount column can hold: REALs on and around each bound (one ulp, the 4-decimal grid and just off it), and what another tool wrote. */
const AMOUNTS: (SqlValue | Uint8Array)[] = [null, '0x10', ' 7 ', '1e3', 'abc', '', '12abc', '5', new Uint8Array([1, 2, 3]), Infinity, -Infinity, MAX, -MAX, ulp(MAX, false), -0, 0.30000000000000004,
  ...BOUNDS.flatMap((b) => [b, ulp(b, true), ulp(b, false), b + 0.0001, b - 0.0001, b + 0.00005, b * (1 + 1e-14), b * (1 - 1e-14)])];
/** Date/Time stored shapes: BaseCraft's own, and what another tool can write (the evaluator reads most of them as dates, see the last test). */
const CANON = ['2025-03-01 00:00:00', '2025-03-01 10:30:00', '2025-03-05 10:30:00', '2025-03-31 23:59:59', '2025-04-01 00:00:00', '1899-12-29 06:00:00', '1899-12-29 18:00:00', '1899-12-30 00:00:00', '1899-12-30 12:00:00',
  '0100-01-01 00:00:00', '9999-12-31 23:59:59', '2025-02-30 00:00:00'];
const OTHER = ['2025-03-05', '2025-03-05T10:30:00', '2025-3-5', '2025/03/05', '5/3/2025', '03/05/2025', '5.3.2025', '10:30', '10:30:15', '45721', '45721.5', '5 mars 2025', '5-Mar-2025', '2025-03-05 24:00:00',
  '2025-03-05 10:30', ' 2025-03-05 ', '20250305', 'abc', '25-03-05', '03/05/25', ''];
const DATES: (SqlValue | Uint8Array)[] = [null, ...CANON, ...OTHER, new Uint8Array([9, 9])];

let seed = 20261208;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcpre-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, t('P', [f('id', 'autoNumber'), f('cur', 'currency', { indexed: 'yesDuplicates' }), f('curN', 'currency'), f('dbl', 'number', { numberSize: 'double', indexed: 'yesDuplicates' }),
    f('dblN', 'number', { numberSize: 'double' }), f('sng', 'number', { numberSize: 'single', indexed: 'yesDuplicates' }), f('k', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }),
    f('txt', 'shortText'), f('d', 'dateTime', { indexed: 'yesDuplicates' }), f('dN', 'dateTime')]));
  const ins = db.prepare('INSERT INTO "P" ("cur", "curN", "dbl", "dblN", "sng", "k", "txt", "d", "dN") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  // every value at least once in every column, then random combinations
  for (const v of AMOUNTS) ins.run(v, v, v, v, v, pick([null, 1, 7, 50]), pick(['a', 'ab', null]), pick(DATES), pick(DATES));
  for (const v of DATES) ins.run(pick(AMOUNTS), pick(AMOUNTS), pick(AMOUNTS), pick(AMOUNTS), pick(AMOUNTS), pick([null, 1, 7, 50]), 'a', v, v);
  for (let i = 0; i < 500; i++) ins.run(pick(AMOUNTS), pick(AMOUNTS), pick(AMOUNTS), pick(AMOUNTS), pick(AMOUNTS), pick([null, 1, 7, 50, i % 90]), pick(['a', 'ab', null]), pick(DATES), pick(DATES));
  db.exec('COMMIT');
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The pre-filter of an amount: `"cur" >= ?` or `("cur" BETWEEN ? AND ? OR "cur" > MAX)` right before the bc_ condition. */
const AMOUNT_PRE = /"a0"\."(?:cur|dbl)" (?:>= \?|<= \?|BETWEEN \? AND \?)/;
/** The query in its order-free form: a Count of the same rows. */
const free = (sql: string): string => sql.replace(/^SELECT .*? FROM /, 'SELECT Count(*) AS n FROM ');
const same = (sql: string, values?: Record<string, SqlValue>): void => {
  expect(ordered(`${sql} ORDER BY id`, true, values), sql).toEqual(ordered(`${sql} ORDER BY id`, false, values));
  expect(ordered(sql, true, values).sort(), sql).toEqual(ordered(sql, false, values).sort());
};

it('the amount stored shapes: every operator, same rows as the bc_* path', () => {
  for (const c of ['cur', 'dbl']) {
    for (const lit of ['99', '99.5', '10.000000000000002', '9.999999999999998', '0.3', '0.30000000000000004', '-3', '-0.0000001', '1000000000000000', '5.0', '2147483648']) {
      for (const op of ['=', '<', '<=', '>', '>=']) { same(`SELECT id FROM P WHERE ${c} ${op} ${lit}`); same(`SELECT id FROM P WHERE ${lit} ${op} ${c}`); }
      same(`SELECT id FROM P WHERE ${c} Between ${lit} And 20`);
      same(`SELECT id FROM P WHERE ${c} Between 20 And ${lit}`);
      same(`SELECT id FROM P WHERE ${c} In (${lit}, 7, 99)`);
    }
    for (const v of BOUNDS) for (const q of [v, ulp(v, true), ulp(v, false), v + 0.0001]) {
      for (const op of ['=', '<', '<=', '>', '>=', '<>']) same(`SELECT id FROM P WHERE ${c} ${op} [p]`, { p: q });
      same(`SELECT id FROM P WHERE ${c} Between [p] And [q]`, { p: q, q: 20 });
      same(`SELECT id FROM P WHERE ${c} Between [q] And [p]`, { p: q, q: 20 });
      same(`SELECT id FROM P WHERE ${c} In ([p], [q], 7)`, { p: q, q: 20 });
    }
    for (const x of ['Not Between 5 And 20', 'Not In (5, 20)', '<> 7', 'Is Null', 'Is Not Null']) same(`SELECT id FROM P WHERE ${c} ${x}`);
  }
}, 300000);

it('the bound is moved out for a decimal literal only, and the amount pre-filter is emitted on an indexed Currency or Double only', () => {
  for (const [sql, pre] of [
    ['SELECT id FROM P WHERE cur > 99', true], ['SELECT id FROM P WHERE cur < 99', true], ['SELECT id FROM P WHERE 99 > cur', true], ['SELECT id FROM P WHERE dbl = 7', true],
    ['SELECT id FROM P WHERE cur Between 10 And 20', true], ['SELECT id FROM P WHERE cur Between 20 And 10', true], ['SELECT id FROM P WHERE dbl In (1, 2, 3)', true],
    ['SELECT id FROM P WHERE cur > 99.5 AND k = 7', true], ['SELECT id FROM P WHERE cur > 99 AND txt Like "a*"', true],
    ['SELECT id FROM P WHERE curN > 99', false], ['SELECT id FROM P WHERE dblN Between 1 And 2', false], ['SELECT id FROM P WHERE sng > 99', false],
    ['SELECT id FROM P WHERE cur <> 99', false], ['SELECT id FROM P WHERE cur Not Between 1 And 2', false], ['SELECT id FROM P WHERE cur Not In (1, 2)', false],
    ['SELECT id FROM P WHERE cur > "x"', false], ['SELECT id FROM P WHERE cur > dbl', false], ['SELECT id FROM P WHERE cur > Null', false],
    ['SELECT id FROM P WHERE cur > 99 Or cur < 3', false], ['SELECT id FROM P WHERE cur + 1 > 99', false], ['SELECT TOP 5 id FROM P WHERE cur > 99', false],
    ['SELECT id FROM P WHERE cur > (SELECT Max(k) FROM P)', false],
  ] as [string, boolean][]) {
    const q = /TOP/.test(sql) ? sql : free(sql); // the pre-filter only where the order does not show: a totals query
    const c = compiled(q).sql;
    expect(AMOUNT_PRE.test(c), sql).toBe(pre);
    if (!pre && !sql.includes('SELECT Max')) expect(c, sql).toBe(compiled(q, false).sql); // a subquery's aggregate has its own native form
    expect(AMOUNT_PRE.test(compiled(sql + ' ORDER BY id').sql), sql).toBe(false); // sorted: none, whatever the criterion
  }
  expect(compiled(free('SELECT id FROM P WHERE cur > 99')).sql).toMatch(/"a0"\."cur" >= \?/);
  expect(compiled(free('SELECT id FROM P WHERE cur > 99')).params).toContain(99);
  expect(compiled(free('SELECT id FROM P WHERE cur > 99.5')).params.some((x) => typeof x === 'number' && x < 99.5 && x > 99.49)).toBe(true); // moved out
  expect(compiled(free('SELECT id FROM P WHERE cur > [p]'), true, { p: 99.5 }).params).toContain(99.5); // a parameter is not
  expect(compiled(free('SELECT id FROM P WHERE cur > 99'), false).sql).not.toMatch(/\?  *AND|>= \?/);
  // a HAVING never gets one
  expect(AMOUNT_PRE.test(compiled('SELECT cur, Count(*) FROM P GROUP BY cur HAVING cur > 3 AND Count(*) > 1').sql)).toBe(false);
  expect(AMOUNT_PRE.test(compiled('SELECT cur, Count(*) FROM P WHERE cur > 3 GROUP BY cur').sql)).toBe(true); // a WHERE of a grouped select does (numeric key, Count)
  expect(AMOUNT_PRE.test(compiled('SELECT txt, Count(*) FROM P WHERE cur > 3 GROUP BY txt').sql)).toBe(false); // a text key: the variant shows
  expect(AMOUNT_PRE.test(compiled('SELECT k, First(id) FROM P WHERE cur > 3 GROUP BY k').sql)).toBe(false); // First follows the order read
});

it('random amount criteria with And, native integers and bc_* conjuncts: same rows', () => {
  const LITS = ['0', '1', '7', '10', '20', '99', '-3', '99.5', '0.3', '12.3456', '1000000000000000', '-0.0000001', '10.000000000000002', '9.999999999999998', '99.00000000000001', '0.30000000000000004', '2147483648', '5.0', '[p]', '[q]'];
  const PV: Record<string, SqlValue>[] = BOUNDS.flatMap((b) => [{ p: b, q: ulp(b, true) }, { p: ulp(b, false), q: b }, { p: b + 0.0001, q: 20 }]);
  const crit = (c: string): string => {
    const L = (): string => pick(LITS), not = rnd() < 0.15 ? 'Not ' : '';
    switch (Math.floor(rnd() * 6)) {
      case 0: return `${c} ${pick(['=', '<>', '<', '<=', '>', '>='])} ${L()}`;
      case 1: return `${L()} ${pick(['=', '<', '<=', '>', '>='])} ${c}`;
      case 2: return `${c} ${not}Between ${L()} And ${L()}`;
      case 3: return `${c} ${not}In (${Array.from({ length: 1 + Math.floor(rnd() * 4) }, L).join(', ')})`;
      case 4: return `${c} Is ${not}Null`;
      default: return pick([`k ${pick(['=', '>', '<='])} ${pick(['1', '7', '50'])}`, 'txt Like "a*"', `k Between 1 And ${pick(['7', '50'])}`, 'txt Is Not Null']);
    }
  };
  let pre = 0;
  for (let i = 0; i < 2500; i++) {
    const cols = ['cur', 'dbl', 'curN', 'dblN']; // not sng: bc_cmp reads a Single column as a plain number (simpleOperand drops the size), the whole-tree form with fround, with or without the native path
    const where = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => crit(pick(cols))).join(' And ');
    const head = pick(['SELECT id', 'SELECT id', 'SELECT Count(*) AS n', 'SELECT Count(*) AS n', 'SELECT k, Count(*) AS n']);
    const q = `${head} FROM P WHERE ${where}${head.startsWith('SELECT k') ? ' GROUP BY k' : head === 'SELECT id' ? pick(['', ' ORDER BY id']) : ''}`;
    const values = pick(PV), a = ordered(q, true, values), b = ordered(q, false, values);
    expect(a, `${q} ${JSON.stringify(values)}`).toEqual(b); // in order, strictly: the rows themselves too
    const has = AMOUNT_PRE.test(compiled(q, true, values).sql);
    if (!/^SELECT id/.test(q)) { if (has) pre++; } else expect(has, q).toBe(false);
  }
  expect(pre).toBeGreaterThan(150); // only the totals queries
}, 300000);

it('the index serves an amount criterion', () => {
  expect(plan(free('SELECT id FROM P WHERE cur > 99'))).toMatch(/SEARCH a0 USING (?:COVERING )?INDEX bcx_P\.cur \(cur>\?\)/);
  expect(plan(free('SELECT id FROM P WHERE dbl > 99.5'))).toMatch(/USING (?:COVERING )?INDEX bcx_P\.dbl \(dbl>\?\)/);
  expect(plan(free('SELECT id FROM P WHERE cur Between 10 And 20'))).toMatch(/USING (?:COVERING )?INDEX bcx_P\.cur/);
  expect(plan(free('SELECT id FROM P WHERE cur < 10'))).toMatch(/USING (?:COVERING )?INDEX bcx_P\.cur/);
  expect(plan(free('SELECT id FROM P WHERE cur = 10'))).toMatch(/USING (?:COVERING )?INDEX bcx_P\.cur/);
  expect(plan(free('SELECT id FROM P WHERE dbl In (1, 5, 9)'))).toMatch(/USING (?:COVERING )?INDEX bcx_P\.dbl/);
  expect(plan(free('SELECT id FROM P WHERE cur > [p]'), { p: 5 })).toMatch(/USING (?:COVERING )?INDEX bcx_P\.cur \(cur>\?\)/);
  expect(plan('SELECT id FROM P WHERE curN > 99')).not.toMatch(/SEARCH/); // no index on the field: no pre-filter, nothing to serve
  expect(plan('SELECT id FROM P WHERE sng > 99')).not.toMatch(/SEARCH/);
});

it('a Date/Time criterion gets no pre-filter: the evaluator reads texts as dates that a day range of the stored text would miss', () => {
  // J reads as a date (fromStored, then toDate in compare) every one of these: none starts with YYYY-MM-DD, or has the 2-digit month and day
  const accepted = new Set(ordered('SELECT d FROM P WHERE d = #2025-03-05#', false).map((r) => r.split('|')[1] ?? r));
  for (const shape of ['2025-3-5', '2025/03/05', '03/05/2025', '45721', '5 mars 2025', '5-Mar-2025', ' 2025-03-05 ', '03/05/25']) expect(accepted.has(shape), shape).toBe(true);
  expect(ordered('SELECT d FROM P WHERE d <= #2025-03-05#', false).some((r) => r.endsWith('|10:30'))).toBe(true); // a time alone is 1899-12-30
  // so P = "d >= '2025-03-05' AND d < '2025-03-06'" would be narrower than J: no such P is emitted (a guard would be needed, see the report)
  const naive = new Set((db.prepare("SELECT d FROM P WHERE d >= '2025-03-05' AND d < '2025-03-06'").all() as { d: string }[]).map((r) => r.d));
  expect([...accepted].filter((x) => !naive.has(x)).length).toBeGreaterThan(5);
  for (const crit of ['d = #2025-03-05#', 'd >= #2025-03-01# And d <= #2025-03-31#', 'd Between #2025-03-31# And #2025-03-01#', 'd > #2025-03-05 10:30:00#', 'd < #1899-12-29 18:00:00#', 'd >= [p]', 'd Between [p] And #2025-03-31#']) {
    const sql = `SELECT id FROM P WHERE ${crit}`, values = { p: '2025-03-05 00:00:00' };
    expect(compiled(sql, true, values).sql, sql).not.toMatch(/"a0"\."d" (?:[<>]=?|=|BETWEEN) /); // (a top-level And is split in conjuncts either way)
    expect(ordered(sql, true, values), sql).toEqual(ordered(sql, false, values));
  }
});

it('no pre-filter where the order of the rows shows: an index walk would reorder them', () => {
  for (const sql of ['SELECT id FROM P WHERE cur > 99', 'SELECT id FROM P WHERE dbl Between 10 And 20 AND k = 7']) expect(AMOUNT_PRE.test(compiled(sql).sql), sql).toBe(false);
  expect(AMOUNT_PRE.test(compiled('SELECT id FROM P WHERE cur > 99 ORDER BY id').sql)).toBe(false); // sorted: the tied rows follow the order read
  expect(AMOUNT_PRE.test(compiled('SELECT Count(*) AS n FROM P WHERE cur > 99').sql)).toBe(true);
});
