// `column = constant` keeps its index where it must: on a unique key (at most one row of its table: no order to protect) and in a join (0.9.2's plan and
// order; the unary plus of an unsorted query left no constraint on the table, so the planner started from the other table and looked this one up row by row:
// 20 ms became 1 s on 200,000 rows). Measured on the 200,000-row tables of the review; here the same shapes on 100 and 1,000 rows, whose plans are the same.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect } from './compile';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const compiled = (sql: string, fastPath = true) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
const read = (c: { sql: string; params: unknown[] }): string[] => {
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...(c.params as never[])) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
const plan = (c: { sql: string; params: unknown[] }): string[] => (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...(c.params as never[])) as { detail: string }[]).map((r) => r.detail);
/** The same statement with a unary plus before the compared column: the form of an unsorted query where the order shows (the table's order, no index). */
const plused = (c: { sql: string; params: unknown[] }, col: string): { sql: string; params: unknown[] } => ({ ...c, sql: c.sql.replaceAll(`${col} = ?`, `+${col} = ?`) });

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcjeq-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  let seed = 20261209;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const L = { numberSize: 'longInteger' } as const;
  createTable(db, t('A', [f('id', 'autoNumber'), f('k', 'number', L), f('s', 'shortText')]));
  createTable(db, t('B', [f('id', 'autoNumber'), f('aid', 'number', { ...L, indexed: 'yesDuplicates' }), f('cid', 'number', { ...L, indexed: 'yesDuplicates' }), f('n', 'number', L),
    f('code', 'number', { ...L, indexed: 'yesNoDuplicates' }), f('tx', 'shortText')]));
  createTable(db, t('C', [f('id', 'autoNumber'), f('g', 'number', L)]));
  db.exec('BEGIN');
  const a = db.prepare('INSERT INTO "A" ("k", "s") VALUES (?, ?)'), c = db.prepare('INSERT INTO "C" ("g") VALUES (?)');
  for (let i = 0; i < 100; i++) { a.run(int(0, 50), ['abc', 'ABC', 'Abc', 'x'][int(0, 3)]); c.run(int(0, 30)); }
  const b = db.prepare('INSERT INTO "B" ("aid", "cid", "n", "code", "tx") VALUES (?, ?, ?, ?, ?)');
  for (let i = 1; i <= 1000; i++) b.run(int(1, 100), int(1, 100), int(0, 40), i, ['abc', 'ABC', 'Abc', 'x'][int(0, 3)]);
  db.exec('COMMIT');
  db.exec('ANALYZE');
});
afterAll(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('= a constant in a join: no unary plus, 0.9.2\'s plan (the table that is searched is read first), its rows in the table\'s order', () => {
  // the first table of the plan is the one the equality filters (a0 / a1: aliases in FROM order)
  it.each([
    ['SELECT B.id, B.n, C.id, C.g FROM B INNER JOIN C ON B.cid = C.id WHERE B.n = 3', /^SCAN a0/, '"a0"."n"'],
    ['SELECT B.id, B.n, C.id, C.g FROM B INNER JOIN C ON B.cid = C.id WHERE B.n = 3 ORDER BY B.id', /^SCAN a0/, '"a0"."n"'],
    ['SELECT B.id, B.n, C.id, C.g FROM B LEFT JOIN C ON B.cid = C.id WHERE B.n = 3', /^SCAN a0/, '"a0"."n"'],
    ['SELECT A.id, A.s, B.id, B.n FROM A INNER JOIN B ON A.id = B.aid WHERE B.n = 3', /^SCAN a1/, '"a1"."n"'],
    ['SELECT A.id, A.s, B.id, B.n, C.id FROM (A INNER JOIN B ON A.id = B.aid) INNER JOIN C ON B.cid = C.id WHERE B.n = 3', /^SCAN a1/, '"a1"."n"'],
  ])('%s', (sql, first, col) => {
    const c = compiled(sql);
    expect(c.sql).not.toContain(`+${col}`);
    expect(c.sql).toContain(`${col} = ?`);
    expect(plan(c)[0], c.sql).toMatch(first);
    const fast = read(c), plain = read(compiled(sql, false));
    expect(fast.length).toBeGreaterThan(0);
    expect([...fast].sort()).toEqual([...plain].sort());
    expect(fast, 'the order of fastPath false').toEqual(plain);
  });
});

describe('= a constant on a unique key: no unary plus in any shape, the key is searched, one row of its table', () => {
  const KEYS: [string, string, string][] = [['B.id', '"a0"."id"', '500'], ['B.code', '"a0"."code"', '500']];   // the AutoNumber key; a field with a unique index
  const SHAPES: ((k: string) => string)[] = [
    (k) => `SELECT B.id, B.n, C.id, C.g FROM B INNER JOIN C ON B.cid = C.id WHERE ${k}`,
    (k) => `SELECT B.id, B.n, C.id, C.g FROM B INNER JOIN C ON B.cid = C.id WHERE ${k} ORDER BY C.g`,
    (k) => `SELECT A.id, B.id, B.n FROM A INNER JOIN B ON A.id = B.aid WHERE ${k}`,
    (k) => `SELECT B.id, B.n FROM B WHERE ${k} ORDER BY B.n`,
    (k) => `SELECT B.tx, First(B.n) AS f, Count(*) AS n FROM B WHERE ${k} GROUP BY B.tx`,
    (k) => `SELECT A.id, (SELECT First(B.n) FROM B WHERE ${k}) AS f FROM A WHERE A.id < 10`,
    (k) => `SELECT DISTINCT B.tx FROM B WHERE ${k}`,
  ];
  it.each(KEYS.flatMap(([ref, col, v]) => SHAPES.map((s, i) => [ref, col, i, s(`${ref} = ${v}`)] as const)))('%s, case %#', (_ref, col, _i, sql) => {
    const c = compiled(sql);
    expect(c.sql).not.toContain('+"');
    expect(plan(c).some((d) => /^SEARCH a\d USING (INTEGER PRIMARY KEY|(COVERING )?INDEX)/.test(d)), plan(c).join(' ; ')).toBe(true);
    // the rows and their order: those of the plus form (the table's order) and of fastPath false (sets: a join's plan is the planner's)
    expect(read(c), 'the plus form').toEqual(read(plused(c, col)));
    const plain = read(compiled(sql, false));
    expect([...read(c)].sort()).toEqual([...plain].sort());
  });
  it('what is not an = on a unique key or in a join keeps its plus where the order shows', () => {
    expect(compiled('SELECT B.id, B.n FROM B WHERE B.n > 5').sql).toContain('+"a0"."n" > ?');
    expect(compiled('SELECT B.tx, First(B.id) AS f FROM B WHERE B.n > 5 GROUP BY B.tx').sql).toContain('+"a0"."n" > ?');
    expect(compiled('SELECT B.id, B.n, C.id FROM B INNER JOIN C ON B.cid = C.id WHERE B.n > 5').sql).toContain('+"a0"."n" > ?');
    // inside an Or SQLite answers term after term (the order of the terms, not the table's): the plus stays
    expect(compiled('SELECT B.id, B.n FROM B WHERE B.id = 7 Or B.id = 9').sql).toContain('+"a0"."id" = ?');
    expect(compiled('SELECT B.id, B.n, C.id FROM B INNER JOIN C ON B.cid = C.id WHERE B.n = 3 Or B.n = 4').sql).toContain('+"a0"."n" = ?');
  });
});
