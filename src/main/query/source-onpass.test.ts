// ctx.onPass: told before each long pass (the count over the query, a snapshot or the keys being built), its result called when the pass ends, even on an error.
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import type { SourcePageRequest } from '../../shared/record-source';
import { KEY_LIMITS, pageQuerySource, type QueryPass, type QueryRef } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { beforeEach as beforeEachKeys, afterEach as afterEachKeys } from 'vitest';
import { KEY_LIMITS as SORT_KEYS } from './source';

// These tests are about what the keys do once built: here a sorted page builds them from its second distinct offset (or at any offset past 0). The defaults, which wait
// for the fourth page or an offset above 2,000, are tested in source-sorted-keys.test.ts.
const SORT_KEYS_DEFAULTS = { ...SORT_KEYS };
beforeEachKeys(() => { SORT_KEYS.sortedKeysOffset = 0; SORT_KEYS.sortedKeysPages = 2; });
afterEachKeys(() => { Object.assign(SORT_KEYS, SORT_KEYS_DEFAULTS); });

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string, session: Session, db: DatabaseSync, seq = 0;
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });
let log: string[];
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => seq, onPass: (kind: QueryPass) => { log.push(`start ${kind}`); return () => { log.push(`end ${kind}`); }; } };
const page = (sql: string, req: Partial<SourcePageRequest>) => pageQuerySource(db, sqlRef(sql), { offset: 0, limit: 10, ...req }, ctx);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcpass-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('T', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('l', 'number', { numberSize: 'longInteger' }), f('txt', 'shortText', { size: 20 })]));
  const ins = db.prepare('INSERT INTO T(g,l,txt) VALUES (?,?,?)');
  for (let k = 0; k < 100; k++) ins.run(k % 3, k % 11, 'w' + (k % 7));
  seq = 1; log = [];
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('the count over a query that is not kept: one pass, started then ended', () => {
  page('SELECT id, l FROM T WHERE g = 1', { limit: 0 });
  expect(log).toEqual(['start count', 'end count']);
});

it('the build of the keys, once; the count and the pages after it read them: no pass', () => {
  const sql = 'SELECT id, l, txt FROM T WHERE Len(txt) > 0';
  page(sql, { offset: 5 });
  expect(log).toEqual(['start keys', 'end keys']);
  log.length = 0;
  page(sql, { offset: 20 }); page(sql, { limit: 0 });
  expect(log).toEqual([]);
  page(sql, { offset: 3, sort: [{ field: 'l', dir: 'asc' }] });   // a sort is another order: its own keys, built once
  page(sql, { offset: 13, sort: [{ field: 'l', dir: 'asc' }] });
  expect(log).toEqual(['start keys', 'end keys']);
});

it('the build of a snapshot, once; a page read from it: no pass', () => {
  const sql = 'SELECT g, Count(*) AS n FROM T GROUP BY g';
  page(sql, {});
  expect(log).toEqual(['start snapshot', 'end snapshot']);
  log.length = 0;
  page(sql, { offset: 1 });
  expect(log).toEqual([]);
});

it('a first page, a count from the cache, a query that is kept by nothing: nothing long happens, nothing is told', () => {
  page('SELECT id, l FROM T WHERE g = 1', { count: false });   // a first page
  page('SELECT id, l FROM T', { offset: 95 });   // plain LIMIT / OFFSET, its short page tells the count
  expect(log).toEqual([]);
  page('SELECT id, l FROM T WHERE g = 1', { limit: 0 });
  log.length = 0;
  page('SELECT id, l FROM T WHERE g = 1', { limit: 0 });   // from the cache
  expect(log).toEqual([]);
});

it('a count that throws at run time still ends', () => {
  // the count's statement fails when it runs (a function raising, a disk error): the connection is wrapped to make it so
  const failing = new Proxy(db, {
    get: (target, prop) => {
      const v = Reflect.get(target, prop) as unknown;
      if (prop !== 'prepare') return typeof v === 'function' ? v.bind(target) : v;
      return (sql: string) => {
        const stmt = target.prepare(sql);
        return /^SELECT count\(\*\) FROM \(/.test(sql) ? new Proxy(stmt, { get: (st, p) => (p === 'all' ? () => { throw new Error('boom'); } : typeof Reflect.get(st, p) === 'function' ? (Reflect.get(st, p) as (...a: unknown[]) => unknown).bind(st) : Reflect.get(st, p)) }) : stmt;
      };
    },
  });
  expect(() => pageQuerySource(failing, sqlRef('SELECT id, l FROM T WHERE g = 1'), { offset: 0, limit: 0 }, ctx)).toThrow();
  expect(log).toEqual(['start count', 'end count']);
});

it('a pass that throws still ends', () => {
  db.exec('PRAGMA temp_store = MEMORY');
  const sql = 'SELECT id, l, txt FROM T WHERE Len(txt) > 0';
  // the count over the query throws: the statement is wrong at run time (a table dropped under it)
  let calls = 0;
  const failing = { ...ctx, onPass: (kind: QueryPass) => { calls++; log.push(`start ${kind}`); return () => { log.push(`end ${kind}`); }; } };
  expect(() => pageQuerySource(db, sqlRef('SELECT id FROM T WHERE g = 1'), { offset: 0, limit: 0, where: '[nope] = 1' }, failing)).toThrow();
  expect(log.filter((x) => x.startsWith('start')).length).toBe(log.filter((x) => x.startsWith('end')).length);
  expect(calls).toBe(0);   // refused before any pass started
  // a build that fails (temp storage full) ends its pass too
  log.length = 0; seq++;
  db.exec('PRAGMA temp.max_page_count = 2');
  try { expect(page(sql, { offset: 5 }).rows).toHaveLength(10); } finally { db.exec('PRAGMA temp.max_page_count = 1073741823'); }
  expect(log).toEqual(['start keys', 'end keys']);
});

// A calculated output column (bc_out) is computed for every row by the key statement, never by the plain count: the count of such a query does not build the keys.
const CALC = 'SELECT id, l, Format(l, "000") AS fm FROM T WHERE Len(txt) > 0';
const ORACLE = 'SELECT id, l, Format(l, "000") AS fm FROM T WHERE Len(txt) > 0 AND Now() Is Not Null';   // volatile: the plain path, never the keys
const temps = () => Number((db.prepare("SELECT count(*) AS n FROM sqlite_temp_master WHERE name LIKE 'bcx_snapshot%'").get() as { n: number }).n);

it('a count-only request on a query with a calculated column: the plain count, no temp table', () => {
  const r = page(CALC, { limit: 0 });
  expect(log).toEqual(['start count', 'end count']);
  expect(temps()).toBe(0);
  expect(r.total).toBe(page(ORACLE, { limit: 0 }).total);
});

it('a calculated column, the count first, then pages (an offset, a sort): the total stays the plain count, the keys are built once', () => {
  const total = page(CALC, { limit: 0 }).total;
  log.length = 0;
  const a = page(CALC, { offset: 30 }), b = page(CALC, { offset: 60 });
  expect(log).toEqual(['start keys', 'end keys']);
  const s = page(CALC, { offset: 5, sort: [{ field: 'l', dir: 'desc' }] });
  expect(log).toEqual(['start keys', 'end keys', 'start keys', 'end keys']);   // the sort is another order: its own keys
  const reqs: [typeof a, Partial<SourcePageRequest>][] = [[a, { offset: 30 }], [b, { offset: 60 }], [s, { offset: 5, sort: [{ field: 'l', dir: 'desc' }] }]];
  for (const [x, req] of reqs) {
    const o = page(ORACLE, req);
    expect(x.rows).toEqual(o.rows); expect(x.rowids).toEqual(o.rowids); expect(x.total).toBe(total); expect(o.total).toBe(total);
  }
});

it('a calculated column, a sorted page first, then the count: the count reads the keys (no pass), the same total', () => {
  const a = page(CALC, { offset: 30, sort: [{ field: 'l', dir: 'desc' }] });
  expect(log).toEqual(['start keys', 'end keys']);
  log.length = 0;
  const n = page(CALC, { limit: 0 });
  expect(log).toEqual([]);
  const o = page(ORACLE, { offset: 30, sort: [{ field: 'l', dir: 'desc' }] });
  expect(a.rows).toEqual(o.rows); expect(a.rowids).toEqual(o.rowids);
  expect(n.total).toBe(o.total);
});

// With a calculated column, an unsorted page past the first reads keys only when the result is small (the build computes every output column of every row).
const withLimit = (n: number, f: () => void) => { const was = KEY_LIMITS.keysCalculatedRows; KEY_LIMITS.keysCalculatedRows = n; try { f(); } finally { KEY_LIMITS.keysCalculatedRows = was; } };
const SORT = [{ field: 'l', dir: 'desc' as const }];

it('a calculated column, a result above the limit: an unsorted page at an offset builds no keys and equals the plain path; a sorted page builds them', () => {
  withLimit(50, () => {
    const total = page(CALC, { limit: 0 }).total;   // 100 rows or less, above 50 here
    expect(total).toBeGreaterThan(50);
    log.length = 0;
    const a = page(CALC, { offset: 30 });
    expect(log).toEqual([]); expect(temps()).toBe(0);
    const o = page(ORACLE, { offset: 30 });
    expect(a.rows).toEqual(o.rows); expect(a.rowids).toEqual(o.rowids); expect(a.total).toBe(total);
    log.length = 0;
    page(CALC, { offset: 5, sort: SORT });
    expect(log).toEqual(['start keys', 'end keys']);
  });
});

it('a calculated column, a result under the limit: an unsorted page at an offset builds the keys; an unknown total pages plain', () => {
  withLimit(1000, () => {
    seq++;
    page(CALC, { limit: 0 });
    log.length = 0;
    const a = page(CALC, { offset: 30 });
    expect(log).toEqual(['start keys', 'end keys']);
    expect(a.rows).toEqual(page(ORACLE, { offset: 30 }).rows);
    seq++; log.length = 0;
    page(CALC, { offset: 30, count: false });   // the total is not known: plain
    expect(log).toEqual([]);
  });
});

it('without a calculated column the limit changes nothing', () => {
  withLimit(1, () => {
    const sql = 'SELECT id, l, txt FROM T WHERE Len(txt) > 0';
    page(sql, { offset: 5 });
    expect(log).toEqual(['start keys', 'end keys']);
  });
});
