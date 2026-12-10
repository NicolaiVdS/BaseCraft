// The aggregate of an expression: `bc_aggx_X(l, type, id, l, field…)` runs the fused tree itself and gives what `bc_agg_X(l, type, bc_fx(id, l, field…))` gave, on every
// operator, library function, aggregate, source and kind of bad data, error included. Random data, fixed seed; fusedAggregate false is the reference.
import { afterAll, beforeAll, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import type { SqlValue } from '../../shared/coerce';
import { AGGREGATES } from '../../shared/expr/catalog';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect } from './compile';

const QUERIES: Record<string, string> = {
  qT: 'SELECT g, i, l, s, d, dec, c, dt, y, txt FROM T WHERE g < 3',
  qU: 'SELECT g, i, c, d FROM T UNION ALL SELECT g, i, c, d FROM T2',
  qJ: 'SELECT T.g AS g, T.c AS c, T.i AS i, P.k AS k FROM T INNER JOIN P ON T.l = P.id',
};
let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: (n) => QUERIES[n] ?? null };
const compiled = (sql: string, fused: boolean) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fusedAggregate: fused });
const show = (v: unknown): string => (v instanceof Uint8Array ? `x${Buffer.from(v).toString('hex')}` : `${typeof v === 'bigint' ? 'n' : ''}${String(v)}`);
/** The rows (sorted), or the error. */
const rows = (sql: string, fused: boolean): string[] | string => {
  try {
    const c = compiled(sql, fused);
    const stmt = authorizedPrepare(db, c.sql);
    stmt.setReturnArrays(true);
    stmt.setReadBigInts(true);
    return (stmt.all(...(c.params as SqlValue[])) as unknown as unknown[][]).map((r) => r.map(show).join('|')).sort();
  } catch (e) { return `error: ${String(e)}`; }
};

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcaggx-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  let seed = 20261208;
  const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const cols = () => [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('i', 'number', { numberSize: 'integer' }), f('l', 'number', { numberSize: 'longInteger' }),
    f('s', 'number', { numberSize: 'single' }), f('d', 'number', { numberSize: 'double' }), f('dec', 'number', { numberSize: 'decimal', precision: 18, scale: 3 }), f('c', 'currency'),
    f('dt', 'dateTime'), f('y', 'yesNo'), f('txt', 'shortText', { size: 20 })];
  createTable(db, t('T', cols()));
  createTable(db, t('T2', cols()));
  createTable(db, t('P', [f('id', 'autoNumber'), f('k', 'shortText', { size: 10 })]));
  db.exec('CREATE TABLE "X" ("g" INTEGER, "a" REAL, "b" INTEGER, "txt" TEXT)'); // adopted: a text or a BLOB can be anywhere
  db.exec('BEGIN');
  for (const n of ['T', 'T2']) {
    const ti = db.prepare(`INSERT INTO "${n}" ("g", "i", "l", "s", "d", "dec", "c", "dt", "y", "txt") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (let k = 0; k < 300; k++) {
      ti.run(int(0, 3), pick([null, 0, 7, -32768, 32767, int(-50, 50)]), pick([null, 0, 2147483647, -2147483648, 100000, int(-100, 100)]), pick([null, 1.5, 0.1, -3.25, 1e10]),
        pick([null, 0, 0.1, 0.2, 7, 1e300, -1e300, 1.5, int(-1000, 1000) / 8]), pick([null, '1.234', '-0.001', '12345678901234.567', 7, '0']),
        pick([null, 0, 1.5, 0.1, 7, 922337203685477.5, -3.25, 19.99, int(0, 99999) / 100, int(-9, 9) * 1e9]),
        pick([null, '2025-03-01 10:30:00', '2025-03-01', '1899-12-29 06:00:00', '9999-12-31 23:59:59']), pick([0, 1]), pick([null, '', 'a', 'B', '12', '1,5']));
    }
  }
  const pi = db.prepare('INSERT INTO "P" ("k") VALUES (?)');
  for (let k = 0; k < 40; k++) pi.run(pick(['a', 'A', 'b', 'é', 'e']));
  const xi = db.prepare('INSERT INTO "X" ("g", "a", "b", "txt") VALUES (?, ?, ?, ?)');
  const blob = new Uint8Array([1, 2, 3]);
  for (let k = 0; k < 200; k++) xi.run(int(0, 3), pick<SqlValue | Uint8Array>([null, 7, 7.5, 'abc', '1,5', 0.1, blob, 1e300, -2.5]), pick<SqlValue | Uint8Array>([null, 7, 9, '7', ' 9', 'abc', 7.5, blob, int(-20, 400)]), pick([null, 'a', '12', blob as unknown as string]));
  db.exec('COMMIT');
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Expressions over T: every operator, functions inside, Nulls, a division by zero, an overflow, every field type. */
const EXPRESSIONS = [
  '[i] * [c]', '[c] * 2', '[c] * [d]', '[l] + [i]', '[c] - [d]', '[d] / [i]', '[l] \\ [i]', '[l] Mod [i]', '[d] ^ 2', '-[c]', '[i] * [l] * [l]', '[l] * [l]',
  'Abs([c]) * [i]', 'Round([c] * [d], 2)', 'IIf([i] > 5, [c], [d])', 'IIf([i] > 5, [c], Null) * 2', 'Nz([c], 0) * [i]', 'Nz([i]) + 1', 'Int([d]) + [l]', 'Sqr(Abs([d]))',
  'Len([txt]) * [i]', 'CCur([d]) * [i]', '[dt] + 1', '[dt] - [dt]', '[dec] * [i]', '[dec] * [c]', '[dec] + [dec]', '[s] * [i]', '[s] * [s]', '[y] * 3', '[txt] & [i]', '[c] * 0.1',
  '[c] * [i] + [d]', '([c] + 1) * ([i] - 1)', 'Val([txt]) * 2', 'CLng([d])', 'Sgn([c]) * [l]', '[c] * [c] * [c]', '1 / ([i] - [i])', 'Format([c], "0.00")',
];
const SOURCES = ['T', 'qT', 'qU', 'qJ'] as const;
const forSource = (e: string, source: string): string | null => {
  if (source === 'qU' && /\[(l|s|dec|dt|y|txt)\]/.test(e)) return null;
  if (source === 'qJ' && /\[(l|s|d|dec|dt|y|txt)\]/.test(e)) return null;
  if (source === 'qT' && /\[id\]/.test(e)) return null;
  return e;
};

it('every aggregate of every expression, grouped or not, gives the rows (or the error) of fused false', () => {
  let compared = 0, errors = 0, fused = 0;
  for (const name of AGGREGATES) {
    for (const e of EXPRESSIONS) {
      for (const [grouped, where] of [[false, ''], [true, ''], [true, ' WHERE [g] = 1']] as const) {
        const sql = `SELECT ${grouped ? '[g], ' : ''}${name}(${e}) AS v FROM T${where}${grouped ? ' GROUP BY [g]' : ''}`;
        const ref = rows(sql, false), got = rows(sql, true);
        expect(got, sql).toEqual(ref);
        compared++;
        if (typeof ref === 'string' || ref.some((r) => /(^|[|])null([|]|$)/.test(r))) errors++; // an error is a Null in the result column (bc_out)
        if (compiled(sql, true).sql.includes('bc_aggx_')) fused++;
        expect(compiled(sql, false).sql).not.toContain('bc_aggx_');
      }
    }
  }
  expect(compared).toBeGreaterThan(1200);
  expect(errors).toBeGreaterThan(100); // the data makes many fail: division by zero, overflow, a text in a number, a date and a text
  expect(fused).toBeGreaterThan(1000);
});

it('through a saved query, a UNION ALL and a join', () => {
  let compared = 0;
  for (const source of ['qT', 'qU', 'qJ']) {
    for (const name of AGGREGATES) {
      for (const e of EXPRESSIONS) {
        const x = forSource(e, source);
        if (!x) continue;
        const sql = `SELECT [g], ${name}(${x}) AS v FROM ${source} GROUP BY [g]`;
        expect(rows(sql, true), sql).toEqual(rows(sql, false));
        compared++;
      }
    }
  }
  expect(compared).toBeGreaterThan(400);
});

it('a join of two tables, grouped on a text of the other: the battery\'s shape', () => {
  for (const name of ['Sum', 'Avg', 'Min', 'Max', 'Count', 'StDev']) {
    const sql = `SELECT [P].[k], ${name}([T].[i] * [T].[c]) AS v FROM [T] INNER JOIN [P] ON [T].[l] = [P].[id] GROUP BY [P].[k]`;
    expect(rows(sql, true), sql).toEqual(rows(sql, false));
  }
});

it('adopted data: a text, a BLOB, a Null or a REAL anywhere in the columns', () => {
  let bound = 0;
  for (const name of AGGREGATES) {
    for (const e of ['[a] * [b]', '[a] + 1', '[b] * 2', '[a] / [b]', '[txt] & [b]', 'Nz([a], 0) * 3', 'IIf([b] > 7, [a], [b])']) {
      for (const g of ['', ' GROUP BY [g]']) {
        const sql = `SELECT ${g ? '[g], ' : ''}${name}(${e}) AS v FROM X${g}`;
        // [a], [b], [txt] are not typed fields of a table made by BaseCraft: the query is bound on the adopted table
        const ref = rows(sql, false);
        expect(rows(sql, true), sql).toEqual(ref);
        if (Array.isArray(ref)) bound++;
      }
    }
  }
  expect(bound).toBeGreaterThan(100); // the table is read, not refused on both sides
});

it('a tree that calls Rnd keeps bc_fxn and the node form', () => {
  const sql = 'SELECT [g], Sum(Rnd() * [i]) FROM T GROUP BY [g]';
  expect(compiled(sql, true).sql).not.toContain('bc_aggx_');
});

it('a sweep of generated totals: expression of up to three operators, every aggregate, filters, grouping, source', () => {
  let seed = 7;
  const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const leaf = () => pick(['[i]', '[c]', '[d]', '[l]', '[g]', '2', '0.5', '[dec]', '[s]']);
  const gen = (depth: number): string => {
    if (depth === 0 || rnd() < 0.25) return leaf();
    const r = rnd();
    if (r < 0.7) return `(${gen(depth - 1)} ${pick(['+', '-', '*', '*', '/', '\\', 'Mod'])} ${gen(depth - 1)})`;
    if (r < 0.85) return `${pick(['Abs', 'Int', 'CCur', 'Nz', 'Round', 'Fix'])}(${gen(depth - 1)})`;
    return `IIf(${gen(depth - 1)} > ${gen(depth - 1)}, ${gen(depth - 1)}, ${gen(depth - 1)})`;
  };
  let compared = 0;
  const names = [...AGGREGATES];
  for (let k = 0; k < 400; k++) {
    const name = pick(names), e = gen(3), grouped = rnd() < 0.6, where = pick(['', ' WHERE [g] < 3', ' WHERE [i] > 0']);
    const sql = `SELECT ${grouped ? '[g], ' : ''}${name}(${e}) AS v FROM T${where}${grouped ? ' GROUP BY [g]' : ''}`;
    expect(rows(sql, true), sql).toEqual(rows(sql, false));
    compared++;
  }
  expect(compared).toBe(400);
});

it('the battery\'s query on a reduced data set gives the same rows', () => {
  createTable(db, t('Pr', [f('id', 'autoNumber'), f('cat', 'shortText', { size: 30 })]));
  createTable(db, t('OL', [f('id', 'autoNumber'), f('prod', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('qty', 'number', { numberSize: 'integer' }), f('price', 'currency')]));
  let seed = 42;
  const next = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  db.exec('BEGIN');
  const pi = db.prepare('INSERT INTO "Pr" ("cat") VALUES (?)');
  for (let k = 0; k < 1000; k++) pi.run(['Bikes', 'Helmets', 'Tires', 'Pedals', 'Lights', 'Bags', 'Tools', 'Clothing', 'Locks', 'Parts'][k % 10]!);
  const li = db.prepare('INSERT INTO "OL" ("prod", "qty", "price") VALUES (?, ?, ?)');
  for (let k = 0; k < 30000; k++) li.run(1 + Math.floor(next() * 1000), 1 + Math.floor(next() * 10), Math.round(next() * 20000) / 100);
  db.exec("COMMIT");
  const sql = 'SELECT [P].[cat], Sum([OL].[qty] * [OL].[price]) AS Total FROM [OL] INNER JOIN [Pr] AS [P] ON [OL].[prod] = [P].[id] GROUP BY [P].[cat]';
  const ref = rows(sql, false);
  expect(Array.isArray(ref) && ref.length).toBe(10);
  expect(rows(sql, true)).toEqual(ref);
  expect(compiled(sql, true).sql).toContain('bc_aggx_Sum(');
});
