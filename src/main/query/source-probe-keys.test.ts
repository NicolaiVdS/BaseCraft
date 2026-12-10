// Where the kept keys (source.ts, pageQuerySource) and the probe (compile.ts, cond) meet: an unsorted one-table query with a native criterion on an indexed field
// and a condition run through JavaScript. The probe chooses the statement's form at each page, and the keys are kept under that statement's text. Whatever the
// probe answers from one page to the next, the pages of a sequence join and are those of the plain path compiled without the probe.
// Also: the query's own ORDER BY, TOP n and DISTINCT (the keyed form reads the rows in the table's order, so the ties of a sort are the plus form's), text criteria on an indexed
// Short Text field (its pre-filter lives in the keyed form's list only), and a datasheet filter over a query whose own criterion is keyed.
// The long run (6 seeds x 300 queries): BASECRAFT_PAGES_LONG_TESTS=1 npx vitest run src/main/query/source-probe-keys.test.ts
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import type { SourcePageRequest } from '../../shared/record-source';
import { PROBE } from './compile';
import { KEY_LIMITS, pageQuerySource, type QueryRef } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const KEYED = /"a0"\.rowid IN \(SELECT rowid FROM "\w+" AS "a0" WHERE /;      // the probe's form (compile.ts)
const KEYS = /^INSERT INTO temp\."bcx_snapshot\d+" SELECT "bcx_rowid" FROM \(/; // the statement that keeps the keys (source.ts, keepTemp)
const PLAIN = 'Now() Is Not Null';   // always true and volatile: the plain LIMIT / OFFSET path answers
const int = { numberSize: 'longInteger' as const };
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });

let dir: string, session: Session, db: DatabaseSync, seq = 0;
let real: DatabaseSync['prepare'], spy: MockInstance<DatabaseSync['prepare']>;
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => seq };
const wasProbe = PROBE.rows, wasKeys = { ...KEY_LIMITS };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcprobekeys-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  real = db.prepare.bind(db);
  spy = vi.spyOn(db, 'prepare');
  seq = 0;
});
afterEach(() => {
  PROBE.rows = wasProbe;
  Object.assign(KEY_LIMITS, wasKeys);
  spy.mockRestore();
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The pages of one write sequence, one after the other. `blocked(page)`: the probe cannot run on that page (a busy file). */
function sequence(ref: QueryRef, limit: number, extra: Partial<SourcePageRequest>, plain = false, blocked?: (page: number) => boolean): { rowids: unknown[]; rows: unknown[][]; total: number } {
  const where = plain ? (extra.where ? `(${extra.where}) And ${PLAIN}` : PLAIN) : extra.where;
  const out = { rowids: [] as unknown[], rows: [] as unknown[][], total: 0 };
  for (let offset = 0, n = 0; ; offset += limit, n++) {
    if (blocked?.(n)) spy.mockImplementation(((s: string) => { if (s.startsWith('EXPLAIN QUERY PLAN')) throw new Error('database is locked'); return real(s); }) as DatabaseSync['prepare']);
    else spy.mockImplementation(real);
    const p = pageQuerySource(db, ref, { ...extra, ...(where !== undefined ? { where } : {}), offset, limit }, ctx);
    out.rowids.push(...p.rowids); out.rows.push(...p.rows); out.total = p.total;
    if (p.rows.length < limit) return out;
  }
}
/** The reference: the plain path of the statement compiled as without a probe (no K is low enough for the keyed form). */
function reference(ref: QueryRef, limit: number, extra: Partial<SourcePageRequest>) {
  const k = PROBE.rows;
  PROBE.rows = -1;
  try { return sequence(ref, limit, extra, true); } finally { PROBE.rows = k; }
}
const keysBuilt = (): string[] => spy.mock.calls.map((c) => String(c[0])).filter((s) => KEYS.test(s));
const keptTables = () => (real("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type = 'table'").get() as { n: number }).n;

describe('one table S, 60 rows of 600 match the native criterion', () => {
  const q = sqlRef('SELECT id, txt FROM S WHERE (k = 1 Or k = 2) And Len(txt) > 0');
  const ids = (): number[] => (real('SELECT id FROM "S" WHERE k IN (1, 2) ORDER BY id').all() as { id: number }[]).map((x) => x.id);   // one table: its order is the rowids'
  beforeEach(() => {
    createTable(db, t('S', [f('id', 'autoNumber'), f('k', 'number', { ...int, indexed: 'yesDuplicates' }), f('txt', 'shortText')]));
    db.exec('BEGIN');
    for (let i = 0; i < 600; i++) db.exec(`INSERT INTO "S" ("k", "txt") VALUES (${i % 20}, 'r${i}')`);
    db.exec('COMMIT');
  });

  it('few rows: the keys are kept once, from the keyed statement; the pages join, in the table\'s order', () => {
    PROBE.rows = 100; seq++;
    const got = sequence(q, 7, {});
    expect(keysBuilt()).toHaveLength(1);
    expect(keysBuilt()[0]).toMatch(KEYED);
    expect(got.rowids).toEqual(ids());
    expect(got.total).toBe(60);
    expect(got).toEqual(reference(q, 7, {}));
  });

  it('more rows than K: the keys are kept once, from the plus form; the same pages', () => {
    PROBE.rows = 59; seq++;
    const got = sequence(q, 7, {});
    expect(keysBuilt()).toHaveLength(1);
    expect(keysBuilt()[0]).not.toMatch(KEYED);
    expect(got.rowids).toEqual(ids());
    expect(got).toEqual(reference(q, 7, {}));
  });

  it('a datasheet filter and a page sort over a query whose own criterion is keyed: the pages are those of the plain path', () => {
    PROBE.rows = 100; seq++;
    for (const [sql, extra] of [
      ['SELECT id, txt, k FROM S WHERE (k = 1 Or k = 2) And Len(txt) > 0', { filter: [{ field: 'txt', criteria: 'Like "r1*"' }] }],
      ['SELECT id, txt, k FROM S WHERE (k = 1 Or k = 2) And Len(txt) > 0 ORDER BY txt', { filter: [{ field: 'k', criteria: '= 2' }] }],
      ['SELECT id, txt, k FROM S WHERE k < 3 And Len(txt) > 0', { filter: [{ field: 'k', criteria: '> 0' }], sort: [{ field: 'txt', dir: 'desc' }] }],
      ['SELECT TOP 20 id, txt, k FROM S WHERE k < 3 ORDER BY k', { filter: [{ field: 'txt', criteria: 'Like "r*0"' }] }],
    ] as [string, Partial<SourcePageRequest>][]) {
      spy.mockClear();
      const got = sequence(sqlRef(sql), 7, extra);
      expect(spy.mock.calls.some((c) => KEYED.test(String(c[0]))), sql).toBe(true);
      expect(got.rows.length, sql).toBeGreaterThan(0);
      expect(got, sql).toEqual(reference(sqlRef(sql), 7, extra));
    }
  });

  it('a covered SELECT (id and k are in one index): keyed pages and their count (compiled without the guard) agree, in the table\'s order', () => {
    for (const sql of ['SELECT id, k FROM S WHERE k In (1, 2)', 'SELECT id FROM S WHERE k In (1, 2) And Len(txt) > 0', 'SELECT TOP 25 id, k FROM S WHERE k In (1, 2)']) {
      PROBE.rows = 100; seq++;
      spy.mockClear();
      const got = sequence(sqlRef(sql), 7, {});
      expect(spy.mock.calls.some((c) => KEYED.test(String(c[0]))), sql).toBe(true);
      expect(got.rowids, sql).toEqual(ids().slice(0, got.rowids.length));
      expect(got.total, sql).toBe(got.rowids.length);   // the count (keyed too) is the rows
      expect(got, sql).toEqual(reference(sqlRef(sql), 7, {}));
    }
  });

  it('a probe that cannot run on some pages of one sequence:two statement texts, the keys of each kept once, the pages still join', () => {
    PROBE.rows = 100; seq++;
    const got = sequence(q, 7, {}, false, (n) => n % 2 === 1);   // pages 2, 4, 6, 8 compile the plus form
    const built = keysBuilt();
    expect(built).toHaveLength(2);
    expect(built.filter((s) => KEYED.test(s))).toHaveLength(1);
    expect(keptTables()).toBe(2);
    expect(got.rowids).toEqual(ids());
    expect(got.total).toBe(60);
    // and under a page sort, whose ties follow the statement's own order
    for (const dir of ['asc', 'desc'] as const) {
      KEY_LIMITS.sortedKeysOffset = 0; KEY_LIMITS.sortedKeysPages = 2; seq++;
      const sort = [{ field: 'txt', dir }];
      expect(sequence(q, 7, { sort }, false, (n) => n % 3 === 1).rowids, dir).toEqual(reference(q, 7, { sort }).rowids);
    }
  });

  it('the count crosses K between write sequences: each sequence reads its own form and keeps its own keys, the last ones dropped', () => {
    PROBE.rows = 40;
    const del = (n: number): void => { db.exec(`DELETE FROM "S" WHERE id IN (SELECT id FROM "S" WHERE k = 1 ORDER BY id LIMIT ${n})`); seq++; };
    const add = (n: number): void => { for (let i = 0; i < n; i++) db.exec(`INSERT INTO "S" ("k", "txt") VALUES (1, 'n${i}')`); seq++; };
    for (const [write, keyed] of [[() => del(25), true], [() => add(10), false], [() => del(10), true], [() => add(12), false]] as [() => void, boolean][]) {
      write();
      spy.mockClear();
      const got = sequence(q, 7, {});
      expect(keysBuilt()).toHaveLength(1);
      expect(KEYED.test(keysBuilt()[0]!)).toBe(keyed);
      expect(keptTables()).toBe(1);
      expect(got.rowids).toEqual(ids());
      expect(got.total).toBe(ids().length);
    }
  });
});

describe('generated sequences, K drawn at each query: the pages are those of the plain path without the probe', () => {
  /** A deterministic generator (mulberry32). */
  function rng(seed: number) {
    let s = seed >>> 0;
    const r = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    return { r, int: (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1)), pick: <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]! };
  }
  // a native criterion on `l` (always indexed) or `cur` (an amount: its pre-filter) with a condition run through JavaScript; then all native (the probe, no keys) and none native (keys, no probe)
  const conds = ['l < 2 And Len(txt) > 1', 'l Between 5 And 6 And Abs(m) >= 0', '(l = 1 Or l = 30) And Left(txt, 1) = "t"', 'l In (3, 4, 5) And Nz(m, 0) < 8', 'l > 35 And Len(tx2) = 2',
    'l < 20 And Len(txt) > 1', 'cur < 3 And Len(txt) > 0', 'cur Between 10 And 12 And Nz(l, 0) > 1', 'l < 3 And cur < 50 And Len(tx2) > 0', 'l < 3', 'Len(txt) > 1',
    'txt = "t3" And Len(tx2) > 0', 'txt In ("t1", "t2") And Len(txt) > 1', 'txt Like "t1*" And Nz(m, 0) < 8', 'txt = "t4" Or txt = "t5"', 'txt Like "t1*" And l > 30'];
  const shapes = [['id, txt, l, m', ['id', 'txt', 'l', 'm']], ['id, txt, tx2', ['id', 'txt', 'tx2']], ['id, l, m, cur', ['id', 'l', 'm', 'cur']], ['*', ['id', 'txt', 'l', 'm', 'cur', 'tx2']]] as const;

  function run(seed: number, queries: number): { both: number; plus: number } {
    const { r, int: n, pick } = rng(seed);
    const idx = () => pick(['no', 'yesDuplicates'] as const);
    createTable(db, t('T', [f('id', 'autoNumber'), f('txt', 'shortText', { size: 20, indexed: idx() }), f('l', 'number', { ...int, indexed: 'yesDuplicates' }), f('m', 'number', int),   // never indexed: a datasheet filter on an indexed field is the order rule's own test (fix/unsorted-table-order)
      f('cur', 'currency', { indexed: idx() }), f('tx2', 'shortText', { size: 10 })]));
    const ins = db.prepare('INSERT INTO T(txt,l,m,cur,tx2) VALUES (?,?,?,?,?)');
    db.exec('BEGIN');
    for (let k = n(300, 600); k > 0; k--) ins.run(r() < 0.1 ? null : 't' + n(0, 12), r() < 0.05 ? null : n(0, 39), r() < 0.1 ? null : n(0, 9), r() < 0.05 ? null : n(0, 999) / 10, 'q' + n(0, 3));
    db.exec('COMMIT');
    if (r() < 0.5) db.exec('ANALYZE');
    let both = 0, plus = 0;
    for (let k = 0; k < queries; k++) {
      const [cols, names] = pick(shapes);
      const head = pick(['', '', '', 'TOP 7 ', 'TOP 30 ', 'DISTINCT ']);
      const tail = head.startsWith('DISTINCT') ? '' : pick(['', '', ' ORDER BY m', ' ORDER BY l DESC', ' ORDER BY tx2, id DESC', ' ORDER BY txt']);   // ties: the order read
      const sql = `SELECT ${head}${cols} FROM T WHERE ${pick(conds)}${tail}`;
      const extra: Partial<SourcePageRequest> = {};
      if (r() < 0.4) extra.sort = [{ field: pick(names), dir: pick(['asc', 'desc'] as const) }];
      if (r() < 0.2 && names.includes('m' as never)) extra.filter = [{ field: 'm', criteria: pick(['> 3', 'Is Not Null', '< 8']) }];
      if (r() < 0.15) extra.where = `[id] > ${n(0, 60)}`;
      const limit = pick([4, 9, 20]);   // small pages: a criterion that matches few rows still spans several
      const early = r() < 0.5;   // the keys of a sorted query from its second page (else the shipped limits: the fourth)
      Object.assign(KEY_LIMITS, wasKeys, early ? { sortedKeysOffset: 0, sortedKeysPages: 2 } : {});
      PROBE.rows = pick([15, 60, 5000, 5000]);
      const blocked = r() < 0.25 ? (page: number) => page % 2 === 1 : undefined;
      seq++;
      const ref = sqlRef(sql);
      const label = `seed ${seed} #${k} K ${PROBE.rows} limit ${limit}${early ? ' early' : ''}${blocked ? ' blocked' : ''} ${sql} ${JSON.stringify(extra)}`;
      const want = reference(ref, limit, extra);
      spy.mockClear();
      const got = sequence(ref, limit, extra, false, blocked);
      const built = keysBuilt();
      if (built.some((s) => KEYED.test(s))) both++; else if (built.length) plus++;
      expect(got.rowids, label).toEqual(want.rowids);
      expect(got.rows, label).toEqual(want.rows);
      expect(got.total, label).toBe(want.total);
    }
    return { both, plus };
  }

  const long = process.env.BASECRAFT_PAGES_LONG_TESTS === '1';
  it.each(long ? [11, 22, 33, 44, 55, 66].map((s) => [s, 300]) : [[11, 40], [22, 40]])('seed %i, %i queries', (seed, queries) => {
    const { both, plus } = run(seed, queries);
    expect(both, 'keys kept from the keyed statement').toBeGreaterThan(queries / 10);
    expect(plus, 'keys kept from the plus form').toBeGreaterThan(queries / 10);
  }, 900_000);
});
