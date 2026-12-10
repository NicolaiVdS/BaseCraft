// Keeping is an optimisation: a temp table that cannot be made (temp storage full) leaves the plain LIMIT / OFFSET path, which answers the same rows.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import type { SourcePageRequest } from '../../shared/record-source';
import { pageQuerySource, type QueryRef } from './source';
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
let dir: string, session: Session, db: DatabaseSync;
const info = localeInfo('fr-FR');
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcfall-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

let seq = 0;
const ctx = { info, writeSeq: () => seq };
const temps = () => (db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type = 'table'").get() as { n: number }).n;
const PLAIN = 'Now() Is Not Null';   // volatile: the plain path, the oracle

beforeEach(() => {
  createTable(db, t('T', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('l', 'number', { numberSize: 'longInteger' }), f('txt', 'shortText', { size: 20 })]));
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO T(g,l,txt) VALUES (?,?,?)');
  for (let k = 0; k < 3000; k++) ins.run(k % 3, k % 11, 'w' + (k % 7));
  db.exec('COMMIT');
  seq = 1;
});

// [name, the query, the same query made volatile (the plain path, the oracle), the request]
// `pages`: the room left in temp storage; 1 lets nothing be created, 2 a table that its rows then overflow
const cases: [string, string, string, SourcePageRequest, number][] = [
  ['keys at an offset', 'SELECT id, l, txt FROM T WHERE Len(txt) > 0', `SELECT id, l, txt FROM T WHERE Len(txt) > 0 AND ${PLAIN}`, { offset: 5, limit: 20 }, 2],
  ['sorted past the first page', 'SELECT id, l, txt FROM T WHERE Len(txt) > 0', `SELECT id, l, txt FROM T WHERE Len(txt) > 0 AND ${PLAIN}`, { offset: 20, limit: 20, sort: [{ field: 'l', dir: 'asc' }] }, 2],
  ['count', 'SELECT id, l, txt FROM T WHERE Len(txt) > 0', `SELECT id, l, txt FROM T WHERE Len(txt) > 0 AND ${PLAIN}`, { offset: 0, limit: 0 }, 2],
  ['totals without GROUP BY', 'SELECT Count(*) AS n, Sum(l) AS s FROM T WHERE g >= 0', `SELECT Count(*) AS n, Sum(l) AS s FROM T WHERE g >= 0 AND ${PLAIN}`, { offset: 0, limit: 5 }, 1],
  ['GROUP BY', 'SELECT id, Count(*) AS n FROM T WHERE g >= 0 GROUP BY id', `SELECT id, Count(*) AS n FROM T WHERE g >= 0 AND ${PLAIN} GROUP BY id`, { offset: 0, limit: 5 }, 2],
  ['DISTINCT', 'SELECT DISTINCT id, txt FROM T WHERE g >= 0', `SELECT DISTINCT id, txt FROM T WHERE g >= 0 AND ${PLAIN}`, { offset: 1, limit: 5 }, 2],
  ['UNION', 'SELECT id FROM T WHERE g = 0 UNION SELECT id FROM T WHERE g = 1', `SELECT id FROM T WHERE g = 0 AND ${PLAIN} UNION SELECT id FROM T WHERE g = 1 AND ${PLAIN}`, { offset: 0, limit: 5 }, 2],
];

it.each(cases)('temp storage full: the plain path answers (%s)', (_name, sql, plain, req, pages) => {
  const want = pageQuerySource(db, sqlRef(plain), req, ctx);
  seq++;
  db.exec('PRAGMA temp_store = MEMORY');
  db.exec(`PRAGMA temp.max_page_count = ${pages}`);
  try {
    expect(pageQuerySource(db, sqlRef(sql), req, ctx)).toEqual(want);
    expect(pageQuerySource(db, sqlRef(sql), req, ctx)).toEqual(want);   // again: answered, no table left by the failed build
    expect(temps(), 'a build that failed leaves no table').toBe(0);
  } finally { db.exec('PRAGMA temp.max_page_count = 1073741823'); }
  expect(pageQuerySource(db, sqlRef(sql), req, ctx)).toEqual(want);   // room again, same sequence: not tried again (remembered as unusable)
  expect(temps()).toBe(0);
  seq++;   // the next write: kept as usual
  expect(pageQuerySource(db, sqlRef(sql), req, ctx)).toEqual(want);
  expect(temps()).toBeGreaterThan(0);
});

it('a query that is wrong still raises its own error', () => {
  db.exec('PRAGMA temp_store = MEMORY');
  db.exec('PRAGMA temp.max_page_count = 2');
  expect(() => pageQuerySource(db, sqlRef('SELECT id FROM T WHERE Len(nope) > 0'), { offset: 5, limit: 5 }, ctx)).toThrow();
});

it('a connection that refuses to make a temp table (a query_only that cannot be lifted): the same fallback', () => {
  const refusing = new Proxy(db, { get: (target, prop) => {
    const v = Reflect.get(target, prop) as unknown;
    if (prop === 'exec') return (sql: string) => { if (/^CREATE TEMP/.test(sql)) throw new Error('attempt to write a readonly database'); return target.exec(sql); };
    return typeof v === 'function' ? v.bind(target) : v;
  } });
  for (const [, sql, plain, req] of cases) {
    seq++;
    expect(pageQuerySource(refusing, sqlRef(sql), req, ctx)).toEqual(pageQuerySource(db, sqlRef(plain), req, ctx));
  }
  expect(temps()).toBe(0);
});
