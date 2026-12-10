// Every page of one sequence comes from one order (source.ts, pageQuerySource): pages read one after the other join, with no row repeated or missing,
// and are the pages of the plain path (the same request made volatile). The long property test (6 seeds x 400 queries, ~6 min) runs with
// BASECRAFT_PAGES_LONG_TESTS=1 npx vitest run src/main/query/source-pages.test.ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import type { SourcePageRequest } from '../../shared/record-source';
import { KEY_LIMITS, pageQuerySource, type QueryRef } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string, session: Session, db: DatabaseSync, seq = 0;
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => seq };
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });
const PLAIN = 'Now() Is Not Null';   // an always true condition that calls Now(): volatile, so the plain LIMIT / OFFSET path answers (the oracle)

/** A deterministic generator (mulberry32). */
function rng(seed: number) {
  let s = seed >>> 0;
  const r = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  return { r, int: (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1)), pick: <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]! };
}

/** The pages of one write sequence, one after the other, as a datasheet reads them: the rowids, in order. */
function sequence(ref: QueryRef, limit: number, extra: Partial<SourcePageRequest>, plain = false): { rowids: unknown[]; rows: unknown[][]; total: number } {
  const where = plain ? (extra.where ? `(${extra.where}) And ${PLAIN}` : PLAIN) : extra.where;
  const out = { rowids: [] as unknown[], rows: [] as unknown[][], total: 0 };
  for (let offset = 0; ; offset += limit) {
    const p = pageQuerySource(db, ref, { ...extra, ...(where !== undefined ? { where } : {}), offset, limit }, ctx);
    out.rowids.push(...p.rowids); out.rows.push(...p.rows); out.total = p.total;
    if (p.rows.length < limit) return out;
  }
}
const dups = (ids: unknown[]) => ids.length - new Set(ids).size;

/** The plan of the page statement and the plan of the key statement's inner block (the same text, no limit), for a request that builds the keys; undefined when it builds none.
 *  The plan is the order of the rows when there is no ORDER BY: it must be the same text of plan on both. */
function plans(ref: QueryRef, extra: Partial<SourcePageRequest>): { page: string[]; keys: string[] } | undefined {
  const prepared: string[] = [], bound: unknown[][] = [];
  const spy = new Proxy(db, { get: (target, prop) => {
    const v = Reflect.get(target, prop) as unknown;
    if (prop === 'prepare') return (sql: string) => {
      const stmt = target.prepare(sql);
      return /^INSERT INTO temp/.test(sql) ? new Proxy(stmt, { get: (st, q) => (q === 'run' ? (...args: never[]) => { prepared.push(sql); bound.push(args); return st.run(...args); } : typeof Reflect.get(st, q) === 'function' ? (Reflect.get(st, q) as (...a: unknown[]) => unknown).bind(st) : Reflect.get(st, q)) }) : stmt;
    };
    return typeof v === 'function' ? v.bind(target) : v;
  } });
  pageQuerySource(spy, ref, { ...extra, offset: 5, limit: 7 }, ctx);
  const at = prepared.findIndex((x) => /^INSERT INTO temp\."bcx_snapshot\d+" SELECT "bcx_rowid" FROM \(/.test(x));
  const insert = prepared[at];
  if (!insert) return undefined;
  const inner = insert.slice(insert.indexOf('FROM (') + 6, insert.lastIndexOf(') WHERE typeof('));
  const own = bound[at]!.slice(0, -2) as number[];   // the query's own parameters, then LIMIT -1 and OFFSET 0
  const norm = (rows: { id: number; parent: number; detail: string }[]) => rows.map((r) => r.detail.replace(/subquery-\d+/g, 'subquery-N'));
  const explain = (sql: string, params: import("node:sqlite").SQLInputValue[]) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as unknown as { id: number; parent: number; detail: string }[];
  return { page: norm(explain(inner, [...own, 7, 5])), keys: norm(explain(insert.replace(/^INSERT INTO temp\."[^"]+" /, ''), [...own, -1, 0]).filter((r) => r.parent !== 0 || !/subquery/.test(r.detail))) };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcpages-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  seq = 0;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the pages of one sequence join', () => {
  it('an indexed filtered field (the key statement could be answered from the index)', () => {
    createTable(db, t('X', [f('id', 'autoNumber'), f('txt', 'shortText', { size: 20, indexed: 'yesDuplicates' }), f('l', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('m', 'number', { numberSize: 'longInteger' })]));
    const { int } = rng(7);
    const ins = db.prepare('INSERT INTO X(txt,l,m) VALUES (?,?,?)');
    for (let k = 0; k < 600; k++) ins.run('t' + int(0, 29), int(0, 39), int(0, 9));
    db.exec('ANALYZE');
    for (const q of ['SELECT id, txt, m FROM X WHERE Len(txt) > 1', 'SELECT id, l, m FROM X WHERE Abs(l) > 3', 'SELECT id, txt FROM X WHERE Len(txt) > 1']) {
      for (const limit of [7]) {
        seq++;
        const got = sequence(sqlRef(q), limit, {}), want = sequence(sqlRef(q), limit, {}, true);
        expect(dups(got.rowids), `${q} ${limit}`).toBe(0);
        expect(got.rowids, `${q} ${limit}`).toEqual(want.rowids);
      }
      seq++;
      const p = plans(sqlRef(q), {});
      expect(p, q).toBeDefined();
      expect(p!.keys, q).toEqual(p!.page);   // one plan: the covering index is not taken for the keys
    }
  });

  it('a sort with many ties and Nulls: the first page (the plain bounded sort) joins the pages read by keys (the full sort), whatever the limit', () => {
    createTable(db, t('X', [f('id', 'autoNumber'), f('txt', 'shortText', { size: 20 }), f('g', 'number', { numberSize: 'longInteger' }), f('h', 'number', { numberSize: 'longInteger' })]));
    const { r, int } = rng(5);
    const ins = db.prepare('INSERT INTO X(txt,g,h) VALUES (?,?,?)');
    for (let k = 0; k < 600; k++) ins.run('t' + int(0, 9), r() < 0.15 ? null : int(0, 2), r() < 0.5 ? null : int(0, 1));   // three values, a Null, most rows tied
    const q = sqlRef('SELECT id, txt, g, h FROM X WHERE Len(txt) > 1');
    for (const sort of [[{ field: 'g', dir: 'asc' }], [{ field: 'g', dir: 'desc' }], [{ field: 'h', dir: 'asc' }, { field: 'g', dir: 'desc' }]] as NonNullable<SourcePageRequest['sort']>[]) {
      for (const limit of [5, 100, 250]) {
        seq++;
        const got = sequence(q, limit, { sort }), want = sequence(q, limit, { sort }, true);
        const label = `${JSON.stringify(sort)} limit ${limit}`;
        expect(dups(got.rowids), label).toBe(0);
        expect(got.rowids.length, label).toBe(want.total);
        expect(got.rowids, label).toEqual(want.rowids);
      }
    }
  });

  it('a join walked either way', () => {
    createTable(db, t('T', [f('id', 'autoNumber'), f('txt', 'shortText', { size: 20 }), f('l', 'number', { numberSize: 'longInteger' })]));
    createTable(db, t('U', [f('id', 'autoNumber'), f('tid', 'number', { numberSize: 'longInteger' }), f('v', 'number', { numberSize: 'double' })]));
    const { int } = rng(9);
    const ti = db.prepare('INSERT INTO T(txt,l) VALUES (?,?)'), ui = db.prepare('INSERT INTO U(tid,v) VALUES (?,?)');
    for (let k = 0; k < 150; k++) { ti.run('s' + int(0, 20), int(0, 8)); ui.run(int(1, 150), int(0, 5)); }
    for (const [q, extra] of [
      ['SELECT T.id, T.txt, U.v, U.id AS uid FROM T LEFT JOIN U ON T.id = U.tid WHERE Nz(l,0) > 2', { where: '[uid] Is Not Null' }],
      ['SELECT T.id, T.txt, U.v, U.id AS uid FROM T LEFT JOIN U ON T.id = U.tid WHERE Nz(l,0) > 2', {}],
      ['SELECT U.id, U.v, T.txt FROM U INNER JOIN T ON U.tid = T.id WHERE Len(T.txt) > 0', {}],
    ] as [string, Partial<SourcePageRequest>][]) {
      for (const limit of [7]) {
        seq++;
        const got = sequence(sqlRef(q), limit, extra), want = sequence(sqlRef(q), limit, extra, true);
        expect(got.rowids, `${q} ${limit}`).toEqual(want.rowids);
      }
      seq++;
      const p = plans(sqlRef(q), extra);
      if (p) expect(p.keys, q).toEqual(p.page);
    }
  });
});

// A few thousand generated queries (BASECRAFT_PAGES_LONG_TESTS=1 for all of them, see below; the default run keeps 101 x 40 and 202 x 10): indexes on the filtered field and on others, joins both ways, the query's own ORDER BY, a page sort with ties and Nulls,
// a datasheet filter. The pages read one after the other at one write sequence are those of the plain path, in the same order.
describe('generated queries: the pages of a sequence are the pages of the plain path', () => {
  const keptTables = () => (db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type = 'table'").get() as { n: number }).n;
  const conds = ['Len(txt) > 1', 'Abs(l) > 3', 'Nz(l, 0) > 2', 'Left(txt, 2) = "t1"', 'Len(txt) > 0 And l > 3', 'l > 3', 'Len(txt) > 1 Or m = 2', 'Len(tx2) = 2', 'Nz(m, 0) + Nz(l, 0) > 6'];
  const shapes: { sql: (c: string, order: string) => string; cols: string[]; orders: string[] }[] = [
    { sql: (c, o) => `SELECT id, txt, l, m FROM T WHERE ${c}${o}`, cols: ['id', 'txt', 'l', 'm'], orders: ['', ' ORDER BY m', ' ORDER BY txt DESC', ' ORDER BY l, m DESC'] },
    { sql: (c, o) => `SELECT id, txt, tx2 FROM T WHERE ${c}${o}`, cols: ['id', 'txt', 'tx2'], orders: ['', ' ORDER BY tx2'] },
    { sql: (c, o) => `SELECT T.id, T.txt, U.v, U.id AS uid FROM T LEFT JOIN U ON T.id = U.tid WHERE ${c}${o}`, cols: ['id', 'txt', 'v', 'uid'], orders: ['', ' ORDER BY U.v'] },
    { sql: (c, o) => `SELECT U.id, U.v, T.txt FROM U INNER JOIN T ON U.tid = T.id WHERE ${c}${o}`, cols: ['id', 'v', 'txt'], orders: ['', ' ORDER BY T.txt'] },
    { sql: (c, o) => `SELECT T.id, T.l, U.v FROM T INNER JOIN U ON T.id = U.tid WHERE ${c}${o}`, cols: ['id', 'l', 'v'], orders: ['', ' ORDER BY T.l DESC'] },
    { sql: (c, o) => `SELECT T.id, T.l, U.v FROM U INNER JOIN T ON T.id = U.tid WHERE ${c}${o}`, cols: ['id', 'l', 'v'], orders: [''] },
  ];

  function run(seed: number, queries: number) {
    const { r, int, pick } = rng(seed);
    const idx = () => pick(['no', 'yesDuplicates'] as const);
    createTable(db, t('T', [f('id', 'autoNumber'), f('txt', 'shortText', { size: 20, indexed: idx() }), f('l', 'number', { numberSize: 'longInteger', indexed: idx() }), f('m', 'number', { numberSize: 'longInteger', indexed: idx() }), f('tx2', 'shortText', { size: 10, indexed: idx() })]));
    createTable(db, t('U', [f('id', 'autoNumber'), f('tid', 'number', { numberSize: 'longInteger', indexed: idx() }), f('v', 'number', { numberSize: 'double', indexed: idx() })]));
    const n = int(40, 90);
    const ti = db.prepare('INSERT INTO T(txt,l,m,tx2) VALUES (?,?,?,?)'), ui = db.prepare('INSERT INTO U(tid,v) VALUES (?,?)');
    for (let k = 0; k < n; k++) {
      ti.run(r() < 0.1 ? null : 't' + int(0, 12), r() < 0.1 ? null : int(0, 9), r() < 0.1 ? null : int(0, 4), 'q' + int(0, 3));
      if (r() < 0.8) ui.run(r() < 0.1 ? null : int(1, n + 3), r() < 0.1 ? null : int(0, 5));
    }
    if (r() < 0.7) db.exec('ANALYZE');
    let keyed = 0;
    for (let k = 0; k < queries; k++) {
      const shape = pick(shapes), cond = pick(conds);
      // a shape that does not read a column its condition names is skipped (an unknown field is an error on both paths)
      const sql = shape.sql(cond, pick(shape.orders));
      const extra: Partial<SourcePageRequest> = {};
      if (r() < 0.5) extra.sort = [{ field: pick(shape.cols), dir: pick(['asc', 'desc'] as const) }, ...(r() < 0.3 ? [{ field: pick(shape.cols), dir: pick(['asc', 'desc'] as const) }] : [])];
      if (r() < 0.25 && shape.cols.includes('l')) extra.filter = [{ field: 'l', criteria: pick(['> 3', 'Is Not Null', '< 8']) }];
      if (r() < 0.2) extra.where = `[${shape.cols[0]}] > ${int(0, 20)}`;
      const limit = pick([9, 20, 40]);
      seq++;
      const ref = sqlRef(sql);
      const label = `seed ${seed} #${k} limit ${limit} ${sql} ${JSON.stringify(extra)}`;
      let want: ReturnType<typeof sequence>;
      try { want = sequence(ref, limit, extra, true); } catch (e) { expect(() => sequence(ref, limit, extra), label).toThrow(); continue; }
      const got = sequence(ref, limit, extra);
      if (keptTables() > 0) { keyed++; seq++; const p = plans(ref, extra); if (p) expect(p.keys, label).toEqual(p.page); }
      expect(got.rowids, label).toEqual(want.rowids);
      expect(got.rows, label).toEqual(want.rows);
      expect(got.total, label).toBe(want.total);
      if (got.rowids.length) expect(dups(got.rowids.filter((x) => x !== null)), label).toBeLessThanOrEqual(dups(want.rowids.filter((x) => x !== null)));
    }
    return keyed;
  }

  // The default run: seed 101 with 40 queries and seed 202 with 10, which fail on the tree before the correction (101 at its 39th query, 202 at its 7th).
  // BASECRAFT_PAGES_LONG_TESTS=1: six seeds of 400 queries, about six minutes.
  const long = process.env.BASECRAFT_PAGES_LONG_TESTS === '1';
  // Two ways to build the keys of a sorted query: 'early' (from the second distinct offset, so most sequences read keys pages after a plain first page) and 'default' (the
  // shipped limits: plain pages 1 to 3, the keys from the fourth page of a sequence). The long run gives each seed one of them.
  const runs: [number, number, 'early' | 'default'][] = long ? [101, 202, 303, 404, 505, 606].map((x, i) => [x, 400, i % 2 ? 'default' : 'early']) : [[101, 40, 'early'], [202, 10, 'early'], [101, 40, 'default'], [202, 10, 'default']];
  it.each(runs)('seed %i, %i queries, %s keys', (seed, queries, mode) => {
    const was = { ...KEY_LIMITS };
    if (mode === 'early') { KEY_LIMITS.sortedKeysOffset = 0; KEY_LIMITS.sortedKeysPages = 2; }
    let keyed: number;
    try { keyed = run(seed, queries); } finally { Object.assign(KEY_LIMITS, was); }
    expect(keyed, 'the keys are really exercised').toBeGreaterThan(queries / 8);
  }, 600_000);
});
