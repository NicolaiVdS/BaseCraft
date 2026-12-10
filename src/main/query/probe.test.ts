// The probe (compile.ts, cond): an unsorted one-table query whose native criterion matches few rows is read through its index
// (`rowid IN (SELECT rowid ...)`), in the table's order; else the plus form. Same rows in the same order either way: only the speed depends on it.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import type { SqlValue } from '../../shared/coerce';
import { localeInfo } from '../../shared/locale-format';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { Session } from '../session';
import { authorizedPrepare } from './authorizer';
import { compileSelect, PROBE, type CompileOptions } from './compile';
import { pageQuerySource } from './source';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const K = 30;
const KEYED = /"a0"\.rowid IN \(SELECT rowid FROM "(\w+)" AS "a0" WHERE /;
let saved = PROBE.rows;
beforeEach(() => { saved = PROBE.rows; PROBE.rows = K; });
afterEach(() => { PROBE.rows = saved; });

/** A probe as the caller gives it: the rows of the SELECT, at most `limit`. */
const counting: CompileOptions['probe'] = (sel, limit) => Number((db.prepare(`SELECT count(*) AS n FROM (${sel.sql} LIMIT ${limit})`).get(...sel.params) as { n: number }).n);
const compiled = (sql: string, opts: Partial<CompileOptions> = {}, values: Record<string, SqlValue> = {}) => compileSelect(bindQuery(parseSql(sql), catalog), values, { locale: 'fr-FR', ...opts });
const run = (c: { sql: string; params: unknown[] }): string[] => {
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  return (stmt.all(...(c.params as SqlValue[])) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
/** The rows IN ORDER of the probing path and of fastPath false (0.9.2's reference). */
const both = (sql: string, values?: Record<string, SqlValue>): { a: string[]; b: string[]; sql: string } => {
  const c = compiled(sql, { probe: counting }, values);
  return { a: run(c), b: run(compiled(sql, { fastPath: false }, values)), sql: c.sql };
};
const plan = (c: { sql: string; params: unknown[] }): string => (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...(c.params as SqlValue[])) as { detail: string }[]).map((r) => r.detail).join('\n');

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcprobe-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  const int = { numberSize: 'longInteger' as const };
  createTable(db, t('T', [f('id', 'autoNumber'), f('k', 'number', { ...int, indexed: 'yesDuplicates' }), f('j', 'number', int), f('cur', 'currency', { indexed: 'yesDuplicates' }), f('txt', 'shortText')]));
  createTable(db, t('U', [f('id', 'autoNumber'), f('a', 'number', { ...int, indexed: 'yesDuplicates' }), f('b', 'number', { ...int, indexed: 'yesDuplicates' })]));
  createTable(db, t('V', [f('id', 'autoNumber'), f('x', 'number', { ...int, indexed: 'yesDuplicates' })]));
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO "T" ("k", "j", "cur", "txt") VALUES (?, ?, ?, ?)');
  // k: 400 values, 10 rows each, scattered (not in rowid order); j: 50 values, unindexed; cur: 1000 values, 4 rows each
  for (let i = 0; i < 4000; i++) ins.run(i % 97 === 0 ? null : (i * 37) % 400, i % 50, ((i * 13) % 1000) / 10, i % 3 ? 'a' : null);
  const u = db.prepare('INSERT INTO "U" ("a", "b") VALUES (?, ?)'), v = db.prepare('INSERT INTO "V" ("x") VALUES (?)');
  for (let i = 0; i < 2000; i++) { u.run((i * 17) % 200, (i * 31) % 100); v.run((i * 7) % 500); }
  db.exec('COMMIT');
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const FEW = ['SELECT * FROM T WHERE k < 3', 'SELECT * FROM T WHERE k Between 5 And 6', 'SELECT * FROM T WHERE k In (1, 2)', 'SELECT * FROM T WHERE k = 7 Or k = 9', 'SELECT * FROM T WHERE k > 396 AND j < 30',
  'SELECT * FROM T WHERE k Not In (1, 2) AND k < 2', 'SELECT * FROM T WHERE cur Between 1 And 1.5', 'SELECT * FROM T WHERE cur = 5.5', 'SELECT * FROM T WHERE k < 2 AND cur < 50',
  'SELECT TOP 5 * FROM T WHERE k < 3', 'SELECT TOP 100 * FROM T WHERE k Between 5 And 6', 'SELECT id, j FROM T WHERE k < 3', 'SELECT * FROM T WHERE k < 3 AND txt Is Not Null', 'SELECT DISTINCTROW * FROM T WHERE k < 3'];
const MANY = ['SELECT * FROM T WHERE k < 4', 'SELECT * FROM T WHERE k > 100', 'SELECT * FROM T WHERE k < 3 Or k > 390', 'SELECT * FROM T WHERE cur < 50', 'SELECT * FROM T WHERE j > 3 AND k < 20', 'SELECT TOP 5 * FROM T WHERE k > 100'];

it.each(FEW)('few rows (at most K): the keyed form, the rows in the table\'s order: %s', (sql) => {
  const { a, b, sql: s } = both(sql);
  expect(s).toMatch(KEYED);
  expect(a.length).toBeGreaterThan(0);
  expect(a).toEqual(b);
});
it.each(MANY)('more than K: today\'s form, the rows in the table\'s order: %s', (sql) => {
  const { a, b, sql: s } = both(sql);
  expect(s).not.toMatch(KEYED);
  expect(s).toBe(compiled(sql).sql);
  expect(a).toEqual(b);
});
it('a criterion near the ceiling: exactly K rows keyed, K + 1 not', () => {
  // k < 3 matches 30 rows (3 values x 10), minus the nulls which never match
  const n = run(compiled('SELECT id FROM T WHERE k < 3')).length;
  expect(n).toBeLessThanOrEqual(K + 1);
  PROBE.rows = n;
  expect(both('SELECT * FROM T WHERE k < 3').sql).toMatch(KEYED);
  PROBE.rows = n - 1;
  expect(both('SELECT * FROM T WHERE k < 3').sql).not.toMatch(KEYED);
});
it('a key, = and Is Null of one table keep their index outside the probe; the other conjuncts are probed together', () => {
  const lone = compiled('SELECT * FROM T WHERE k = 7', { probe: counting }).sql;
  expect(lone).toMatch(/WHERE "a0"\."k" = \?/);
  expect(lone).not.toMatch(KEYED);
  const mixed = compiled('SELECT * FROM T WHERE k = 7 AND j < 2 AND cur < 1', { probe: counting }).sql;
  expect(mixed).toMatch(/"a0"\."k" = \? AND "a0"\.rowid IN \(SELECT rowid FROM "T" AS "a0" WHERE .*\)/); // the key stays, then ONE list
  expect(mixed.match(/IN \(SELECT rowid/g)).toHaveLength(1);
});
it('without a probe, or with one that throws or does not know: exactly today\'s form', () => {
  for (const sql of FEW) {
    const today = compiled(sql).sql;
    expect(compiled(sql, {}).sql).toBe(today);
    expect(compiled(sql, { probe: () => undefined }).sql, sql).toBe(today);
    expect(compiled(sql, { probe: () => { throw new Error('SQLITE_BUSY'); } }).sql, sql).toBe(today);
    expect(compiled(sql, { probe: () => NaN }).sql, sql).toBe(today);
    expect(compiled(sql, { probe: () => -1 }).sql, sql).toBe(today);
  }
});
it('never in a join or a subquery', () => {
  const none = ['SELECT * FROM T INNER JOIN V ON T.k = V.x WHERE T.k < 3', 'SELECT * FROM T LEFT JOIN V ON T.k = V.x WHERE T.k < 3', 'SELECT * FROM T, V WHERE T.k < 3',
    'SELECT k, Count(*) FROM T WHERE k < 3 GROUP BY k', 'SELECT Count(*) FROM T WHERE k < 3',
    'SELECT * FROM T WHERE id In (SELECT x FROM V WHERE x < 3)', 'SELECT * FROM T WHERE Exists (SELECT * FROM V WHERE V.x = T.k And V.x < 3)'];
  for (const sql of none) expect(compiled(sql, { probe: counting }).sql, sql).not.toMatch(KEYED);
});
it('a covered SELECT (every column in one index) is keyed too, and still in the order of the table', () => {
  for (const sql of ['SELECT id, k FROM T WHERE k < 3', 'SELECT * FROM U WHERE a < 3', 'SELECT id FROM U WHERE a < 3 AND b < 50', 'SELECT TOP 5 id, k FROM T WHERE k < 3', 'SELECT First(id), Last(k) FROM T WHERE k < 3']) {
    const { a, b, sql: s } = both(sql);
    expect(s, sql).toMatch(KEYED);
    expect(a, sql).toEqual(b);
    expect(a, sql).toEqual(run(compiled(sql)));
    PROBE.rows = 1;   // more rows than K: exactly the no-probe SQL
    expect(compiled(sql, { probe: counting }).sql, sql).toBe(compiled(sql).sql);
    PROBE.rows = K;
  }
});
// where the order shows (a sort: its ties; TOP n; DISTINCT, GROUP BY, First, a floating sum: the variant shown, the first row) the keyed form still reads the rows in the table's order, as the plus form does: the index serves, the answer is the same
it.each(['SELECT * FROM T WHERE k < 3 ORDER BY id', 'SELECT * FROM T WHERE k < 3 ORDER BY j', 'SELECT * FROM T WHERE k < 3 ORDER BY j DESC, cur', 'SELECT TOP 5 * FROM T WHERE k < 3 ORDER BY j', 'SELECT TOP 10 PERCENT * FROM T WHERE k < 3 ORDER BY j', 'SELECT * FROM (SELECT * FROM T WHERE k < 3 ORDER BY j) AS q',
  'SELECT DISTINCT txt FROM T WHERE k < 3', 'SELECT DISTINCT TOP 3 j, txt FROM T WHERE k < 3 ORDER BY j', 'SELECT j, First(id), Last(txt), Sum(cur), Max(txt) FROM T WHERE k < 3 GROUP BY j', 'SELECT Sum(cur), First(j), Min(txt) FROM T WHERE k < 3 And j > 0'])('sorted, TOP, DISTINCT, GROUP BY, totals: the keyed form, the same rows in the same order: %s', (sql) => {
  const { a, b, sql: s } = both(sql);
  expect(s).toMatch(/"a\d"\.rowid IN \(SELECT rowid FROM "(\w+)" AS "a\d" WHERE /); // a derived table's own SELECT is a one-table level too
  expect(a).toEqual(b);
  expect(a).toEqual(run(compiled(sql)));
  expect(plan(compiled(sql, { probe: counting }))).toMatch(/LIST SUBQUERY/);
});
it('a SELECT whose columns are all in one index still gives the order of the table: the keyed form, the no-probe form and fastPath false agree', () => {
  for (const sql of ['SELECT id, a FROM U WHERE a < 3', 'SELECT id FROM U WHERE a In (1, 5, 9)', 'SELECT First(id), Last(id) FROM U WHERE a < 3']) {
    const none = run(compiled(sql)), keyed = compiled(sql, { probe: counting });
    expect(keyed.sql, sql).toMatch(KEYED);
    expect(run(keyed), sql).toEqual(none);
    if (!/First/.test(sql)) {
      const ids = none.map((r) => Number(r.split('|')[0]));
      expect(ids.length).toBeGreaterThan(1);
      expect(ids, sql).toEqual([...ids].sort((x, y) => x - y)); // the table's order, not the index's (a, then rowid)
      expect(plan(compiled(sql))).not.toMatch(/COVERING INDEX/);
    }
    expect(run(compiled(sql, { probe: counting })), sql).toEqual(none);
  }
});
it('plans: the index under K (a list of rowids), the scan above it', () => {
  const few = plan(compiled('SELECT * FROM T WHERE k < 3', { probe: counting })), many = plan(compiled('SELECT * FROM T WHERE k < 4', { probe: counting }));
  expect(few).toMatch(/LIST SUBQUERY/);
  expect(few).toMatch(/SEARCH a0 USING (?:COVERING )?INDEX bcx_T\.k/);
  expect(many).toMatch(/SCAN a0/);
  expect(many).not.toMatch(/SEARCH|LIST SUBQUERY/);
});
it('the rows keep the table\'s order after rows are written, whatever side of K the count falls', () => {
  const ref = (sql: string) => run(compiled(sql, { fastPath: false })), probed = (sql: string) => run(compiled(sql, { probe: counting }));
  const sql = 'SELECT * FROM T WHERE k = 3 Or k = 4';
  try {
    db.exec('BEGIN');
    for (let i = 0; i < 15; i++) {
      db.exec(`INSERT INTO "T" ("k", "j", "cur", "txt") VALUES (${3 + (i % 2)}, 1, 1, 'z')`);
      expect(probed(sql), String(i)).toEqual(ref(sql));
    }
    for (let i = 0; i < 15; i++) {
      db.exec(`DELETE FROM "T" WHERE rowid = (SELECT max(rowid) FROM "T" WHERE txt = 'z')`);
      expect(probed(sql), String(i)).toEqual(ref(sql));
    }
  } finally { db.exec('ROLLBACK'); }
});

// random queries on the real probe: a few thousand, in order
it('random unsorted queries compiled with a real probe: the rows in order equal fastPath false\'s', () => {
  let seed = 20261209;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const leaf = (): string => {
    switch (int(0, 7)) {
      case 0: return `k ${pick(['=', '<', '<=', '>', '>=', '<>'])} ${pick(['0', '3', '5', '395', '399', '200', '-1'])}`;
      case 1: return `k Between ${int(0, 399)} And ${int(0, 399)}`;
      case 2: return `k ${pick(['', 'Not '])}In (${Array.from({ length: int(1, 4) }, () => int(0, 399)).join(', ')})`;
      case 3: return `j ${pick(['=', '<', '>'])} ${int(0, 49)}`;
      case 4: return `cur ${pick(['=', '<', '>', '<='])} ${pick(['0', '5.5', '99.9', '50', '0.3'])}`;
      case 5: return `cur Between ${int(0, 99)} And ${int(0, 99)}.${int(0, 9)}`;
      case 6: return `k Is ${pick(['', 'Not '])}Null`;
      default: return `txt Is ${pick(['', 'Not '])}Null`;
    }
  };
  const tree = (d: number): string => (d > 0 && rnd() < 0.55 ? `(${tree(d - 1)} ${pick(['Or', 'And'])} ${tree(d - 1)})` : leaf());
  let keyed = 0, plus = 0;
  for (let i = 0; i < 3000; i++) {
    const where = rnd() < 0.5 ? tree(2) : `${tree(1)} And ${tree(1)}`;
    const sql = `SELECT ${pick(['', 'TOP 7 ', 'TOP 50 ', 'DISTINCTROW '])}${pick(['*', 'id, j', 'id, txt, k', 'id, k', 'j, cur'])} FROM T WHERE ${where}`;
    PROBE.rows = pick([K, 5, 300]);
    const { a, b, sql: s } = both(sql);
    expect(a, `${sql} K=${PROBE.rows}`).toEqual(b);
    if (KEYED.test(s)) keyed++; else plus++;
  }
  expect(keyed).toBeGreaterThan(300);
  expect(plus).toBeGreaterThan(300);
}, 300000);

// through pageQuerySource: the hook wired
it('pages through pageQuerySource: the count crosses K upward and downward between two pages, the pages still join', () => {
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcprobe-s-'));
  const session = Session.create(path.join(sdir, 't.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe: { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 }, sessionId: 'a' });
  const sdb = (session as unknown as { db: DatabaseSync }).db;
  const int = { numberSize: 'longInteger' as const };
  try {
    createTable(sdb, t('S', [f('id', 'autoNumber'), f('k', 'number', { ...int, indexed: 'yesDuplicates' }), f('txt', 'shortText')]));
    sdb.exec('BEGIN');
    for (let i = 0; i < 600; i++) sdb.exec(`INSERT INTO "S" ("k", "txt") VALUES (${i % 20}, 'r${i}')`);
    sdb.exec('COMMIT');
    let seq = 0;
    const ctx = { info: localeInfo('en-US'), writeSeq: () => seq };
    const sql = 'SELECT id, txt FROM S WHERE k = 1 Or k = 2'; // 60 rows
    const forms: boolean[] = [];
    const real = sdb.prepare.bind(sdb), spy = vi.spyOn(sdb, 'prepare');
    const page = (offset: number): string[] => {
      spy.mockClear();
      const r = pageQuerySource(sdb, { kind: 'sql', sql }, { offset, limit: 10 }, ctx).rows.map((x) => x.join('|'));
      forms.push(spy.mock.calls.some((c) => KEYED.test(String(c[0]))));
      return r;
    };
    const all = (): string[] => (sdb.prepare('SELECT "id", "txt" FROM "S" WHERE k = 1 OR k = 2 ORDER BY id').all() as { id: number; txt: string }[]).map((x) => `${x.id}|${x.txt}`);
    const del = (n: number): void => { sdb.exec(`DELETE FROM "S" WHERE id IN (SELECT id FROM "S" WHERE k = 1 ORDER BY id LIMIT ${n})`); seq++; };
    const add = (n: number): void => { for (let i = 0; i < n; i++) sdb.exec(`INSERT INTO "S" ("k", "txt") VALUES (1, 'n${i}')`); seq++; };
    const taken: string[] = [];
    PROBE.rows = 40;
    expect(all()).toHaveLength(60);
    del(25); // 35 rows: at most K
    taken.push(...page(0));
    add(10); // 45: above K
    taken.push(...page(10));
    del(10); // 35: below again
    taken.push(...page(20));
    add(12); // 47: above
    taken.push(...page(30));
    expect(forms).toEqual([true, false, true, false]);
    // each page is the plain path's, whatever the form: the one-table order (rowids ascending here)
    expect(taken).toHaveLength(40);
    expect(new Set(taken).size).toBe(40);
    const ids = taken.map((x) => Number(x.split('|')[0]));
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
    // a probe that cannot run (a busy or read-only file: here every EXPLAIN fails) gives the page of today's form
    spy.mockImplementation(((s: string) => { if (s.startsWith('EXPLAIN QUERY PLAN') || s.startsWith('SELECT count(*) AS n FROM (SELECT 1 FROM')) throw new Error('database is locked'); return real(s); }) as typeof sdb.prepare);
    const blocked = page(0);
    expect(forms.at(-1)).toBe(false);
    expect(blocked).toEqual(all().slice(0, 10));
    spy.mockRestore();
  } finally {
    session.close();
    fs.rmSync(sdir, { recursive: true, force: true });
  }
});
