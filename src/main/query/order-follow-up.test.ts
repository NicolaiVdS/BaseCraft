// Follow-ups of order-independent.test.ts: a join key keeps its index at every level (0.9.2 emitted it native), a lone `= n` filter over a query whose columns an index covers,
// a scalar subquery with several rows, a derived table and a saved query under an unsorted outer query.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { pageQuerySource } from './source';
import { localeInfo } from '../../shared/locale-format';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect } from './compile';

let dir: string;
let db: DatabaseSync;
const SAVED: Record<string, string> = { Q: 'SELECT TT.id, TT.g, TT.b FROM TT WHERE TT.b > 3' };
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: (n) => SAVED[n] ?? null };
const compiled = (sql: string, fastPath = true) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
const run = (sql: string, fastPath = true): string[] => {
  const c = compiled(sql, fastPath);
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...c.params) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
const plan = (sql: string): string => { const c = compiled(sql); return (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...c.params) as { detail: string }[]).map((r) => r.detail).join(' ; '); };

const NORD = 400, NPROD = 5;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcorderfu-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  let seed = 31337;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  // JO / JD: an order table and an order-details table whose only index is the unique multi-field (ordno, pid): the rows of JD are NOT in order of ordno
  createTable(db, t('JO', [f('id', 'autoNumber'), f('cust', 'number', { numberSize: 'longInteger' })]));
  const jd = t('JD', [f('id', 'autoNumber'), f('ordno', 'number', { numberSize: 'longInteger' }), f('pid', 'number', { numberSize: 'longInteger' }), f('price', 'number', { numberSize: 'double' })]);
  jd.indexes = [{ name: 'ix_ord_pid', fields: [{ name: 'ordno', desc: false }, { name: 'pid', desc: false }], unique: true }];
  createTable(db, jd);
  db.exec('BEGIN');
  for (let i = 0; i < NORD; i++) db.prepare('INSERT INTO "JO" ("cust") VALUES (?)').run(1 + Math.floor(rnd() * 7));
  const keys: [number, number][] = [];
  for (let o = 1; o <= NORD; o++) for (let q = 1; q <= NPROD; q++) keys.push([o, q]);
  for (let i = keys.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [keys[i], keys[j]] = [keys[j], keys[i]]; }
  for (const [o, q] of keys) db.prepare('INSERT INTO "JD" ("ordno", "pid", "price") VALUES (?, ?, ?)').run(o, q, Math.round(rnd() * 100000) / 7);
  // K: id, a, b, c; a single index on b and an index (a, b)
  const k = t('K', [f('id', 'autoNumber'), f('a', 'number', { numberSize: 'longInteger' }), f('b', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('c', 'number', { numberSize: 'longInteger' })]);
  k.indexes = [{ name: 'ix_ab', fields: [{ name: 'a', desc: false }, { name: 'b', desc: false }], unique: false }];
  createTable(db, k);
  // TT: g, b with an index on b and (g, b); the rows of one g are spread over the table
  const tt = t('TT', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'longInteger' }), f('b', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' })]);
  tt.indexes = [{ name: 'ix_gb', fields: [{ name: 'g', desc: false }, { name: 'b', desc: false }], unique: false }];
  createTable(db, tt);
  for (let i = 0; i < 600; i++) {
    db.prepare('INSERT INTO "K" ("a", "b", "c") VALUES (?, ?, ?)').run(Math.floor(rnd() * 6), Math.floor(rnd() * 10), i);
    db.prepare('INSERT INTO "TT" ("g", "b") VALUES (?, ?)').run(1 + Math.floor(rnd() * 5), Math.floor(rnd() * 40));
  }
  db.exec('COMMIT');
});
afterAll(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('a join key keeps its index at every level: what 0.9.2 emitted, SCAN of the big table and SEARCH of the other, never a nested scan', () => {
  const GROUPED = [
    'SELECT JO.cust, Sum(JD.price * JD.pid) AS s, First(JD.pid) AS f FROM JO INNER JOIN JD ON JO.id = JD.ordno GROUP BY JO.cust',
    'SELECT JO.cust, Sum(JD.price) AS s FROM JO INNER JOIN JD ON JO.id = JD.ordno GROUP BY JO.cust',
    'SELECT JO.cust, Sum(JD.price * JD.pid) AS s, First(JD.pid) AS f FROM JO, JD WHERE JO.id = JD.ordno GROUP BY JO.cust',
    'SELECT DISTINCT JO.cust, JD.price * 0 AS z FROM JO INNER JOIN JD ON JO.id = JD.ordno',
  ];
  it.each(GROUPED)('%s', (sql) => {
    const c = compiled(sql);
    expect(c.sql).not.toMatch(/\+"a\d"\."(id|ordno)"/);
    expect(plan(sql)).not.toMatch(/SCAN a0.*SCAN a1/);   // the nested scan of the two tables
    expect(plan(sql)).toMatch(/SCAN a1 ; SEARCH a0 USING INTEGER PRIMARY KEY/);   // 0.9.2's plan (measured on the extracted v0.9.2)
  });
  it('the values are 0.9.2\'s: the rows of the big table read in its own order (First = the first row of JD in the table)', () => {
    // 0.9.2's join read JD in the table's order (SCAN a1): First(pid) of a customer is the pid of its lowest-id row of JD
    const orders = new Map(db.prepare('SELECT id, cust FROM JO').all().map((r) => [Number((r as { id: number }).id), Number((r as { cust: number }).cust)]));
    const first = new Map<number, number>(), sum = new Map<number, number>();
    for (const r of db.prepare('SELECT ordno, pid, price FROM JD ORDER BY id').all() as { ordno: number; pid: number; price: number }[]) {
      const cu = orders.get(Number(r.ordno))!;
      if (!first.has(cu)) first.set(cu, Number(r.pid));
      sum.set(cu, (sum.get(cu) ?? 0) + Number(r.price) * Number(r.pid));
    }
    for (const row of run(GROUPED[0])) {
      const [cu, s, fi] = row.split('|').map(Number);
      expect(fi, `First for ${cu}`).toBe(first.get(cu));
      expect(Math.abs(s - sum.get(cu)!) / Math.abs(sum.get(cu)!)).toBeLessThan(1e-9);
    }
  });
  it('a correlated comparison against an enclosing level still carries the plus (a covering index of the inner table would give another First)', () => {
    const sql = 'SELECT TT.id, (SELECT First(x.id) FROM TT AS x WHERE x.g = TT.g) AS f FROM TT WHERE TT.id < 20';
    expect(compiled(sql).sql).toMatch(/\+"a1"\."g" = \+"a0"\."g"|\+"a0"\."g" = \+"a1"\."g"/);
  });
});

describe('a lone = n filter over a query keeps the order of the query when a covering index exists', () => {
  const info = localeInfo('fr-FR');
  const ctx = { info, writeSeq: () => 0 };
  const page = (sql: string, req: { filter?: { field: string; criteria: string }[]; where?: string }): string[] =>
    pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 5000, ...req }, ctx).rows.map((r) => r.map(String).join('|'));
  it.each([
    'SELECT K.id, K.a, K.b FROM K',          // every column is in the index (a, b): 0.9.2 scanned it in its own order
    'SELECT K.id, K.a, K.b, K.c FROM K',     // c is in no index: the table is scanned
    'SELECT K.id, K.b FROM K',               // the single index of b covers it
  ])('%s, b = 5: the rows of the same filter written as a Where Condition (bc_*, 0.9.2)', (sql) => {
    const ref = page(sql, { where: '[b] = 5' });
    expect(ref.length).toBeGreaterThan(20);
    expect(page(sql, { filter: [{ field: 'b', criteria: '=5' }] })).toEqual(ref);
    expect(page(sql, { filter: [{ field: 'b', criteria: 'Is Null' }] })).toEqual(page(sql, { where: '[b] Is Null' }));
  });
});

describe('a scalar subquery with several rows, a derived table and a saved query under an unsorted outer query', () => {
  it('a scalar subquery that returns several rows is an error, never the first row (so no order-dependent value)', () => {
    const sql = 'SELECT TT.id, (SELECT x.b FROM TT AS x WHERE x.g = TT.g AND x.b > 3) AS v FROM TT';
    const a = (() => { try { return run(sql); } catch (e) { return String(e); } })(), b = (() => { try { return run(sql, false); } catch (e) { return String(e); } })();
    expect(a).toMatch(/subqueryRows/);
    expect(b).toMatch(/subqueryRows/);
  });
  it.each([
    'SELECT * FROM (SELECT TT.id, TT.g FROM TT WHERE TT.b > 3) AS q',
    'SELECT * FROM Q',
    'SELECT * FROM (SELECT TT.id, TT.g FROM TT WHERE TT.b > 3 And TT.g = 2) AS q WHERE q.g = 2',
    'SELECT q.g, First(q.id) AS f, Last(q.id) AS l, Sum(q.b) AS s FROM Q AS q GROUP BY q.g',
    'SELECT q.g, Count(*) AS n FROM (SELECT TT.id, TT.g FROM TT WHERE TT.b > 5) AS q GROUP BY q.g',
  ])('%s: the inner native conjunct does not walk an index of its table; the rows are those of 0.9.2', (sql) => {
    const c = compiled(sql);
    expect(c.sql).not.toMatch(/(?<!\+)"a\d"\."b" [<>]=? \?/);   // every range comparison of the inner table's b carries the plus
    expect(plan(sql)).not.toMatch(/SEARCH a\d USING (COVERING )?INDEX (bcx_TT\.b|ix_gb) \(b>/);
    // the table's order, where fastPath false gives the covering index's: compared with the SAME table through fastPath false
    expect(run(sql)).toEqual(run(sql, false));
  });
});
