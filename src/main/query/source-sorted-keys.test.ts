// When the keys of a SORTED query are built (source.ts, KEY_LIMITS.sortedKeysOffset / sortedKeysPages): plain sorted pages while the user scrolls a little, the keys
// once the user goes far, and every page of one sequence from one order whichever way it is read.
import { afterEach, beforeEach, expect, it } from 'vitest';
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

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
let dir: string, session: Session, db: DatabaseSync, seq = 0;
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => seq };
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });
const tables = () => (db.prepare("SELECT name FROM temp.sqlite_schema WHERE type = 'table' AND name LIKE 'bcx_snapshot%'").all() as { name: string }[]).map((r) => r.name);
const PLAIN = 'Now() Is Not Null';   // volatile: the plain LIMIT / OFFSET path answers (the oracle)
const Q = sqlRef('SELECT Id, Mot, G FROM T WHERE Id > 0');
const asc: SourcePageRequest['sort'] = [{ field: 'G', dir: 'asc' }];
const page = (offset: number, extra: Partial<SourcePageRequest> = {}, ref = Q) => pageQuerySource(db, ref, { offset, limit: 100, count: false, sort: asc, ...extra }, ctx);
const oracle = (offset: number, extra: Partial<SourcePageRequest> = {}) => page(offset, { ...extra, where: PLAIN });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcsorted-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('T', [f('Id', 'autoNumber'), f('Mot', 'shortText'), f('G', 'number', { numberSize: 'longInteger' })]));
  const ins = db.prepare('INSERT INTO T(Mot, G) VALUES (?, ?)');
  for (let i = 0; i < 2500; i++) ins.run('m' + (i % 13), i % 11 === 0 ? null : i % 7);   // seven values and Nulls: most rows tied on the sort
  seq = 1;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('the first three sorted pages at small offsets build nothing; the fourth distinct offset builds the keys, then the first page reads them', () => {
  for (const o of [0, 100, 200]) { page(o); expect(tables(), `offset ${o}`).toEqual([]); }
  page(300);
  expect(tables()).toHaveLength(1);
  const spy = db.prepare.bind(db), sqls: string[] = [];
  (db as { prepare: unknown }).prepare = (sql: string) => { sqls.push(sql); return spy(sql); };
  try { page(0); } finally { delete (db as { prepare?: unknown }).prepare; }
  expect(sqls.some((x) => /FROM temp\."bcx_snapshot\d+" WHERE rowid/.test(x)), 'page 1 reads the keys').toBe(true);
  expect(tables()).toHaveLength(1);
});

it('the same offset asked again (a refresh) is not a new page', () => {
  for (let k = 0; k < 6; k++) page(100);
  expect(tables()).toEqual([]);
  for (const o of [0, 200]) page(o);   // three distinct offsets in all
  expect(tables()).toEqual([]);
});

it('an offset beyond the limit builds the keys at once; at the limit it does not', () => {
  page(KEY_LIMITS.sortedKeysOffset);
  expect(tables()).toEqual([]);
  page(KEY_LIMITS.sortedKeysOffset + 1);
  expect(tables()).toHaveLength(1);
});

it('a new write sequence starts the count again, and another sort or other parameters have their own count', () => {
  for (const o of [0, 100, 200]) page(o);
  seq++;
  for (const o of [300, 400, 500]) page(o);   // a new sequence: three pages again, no build
  expect(tables()).toEqual([]);
  for (const o of [0, 100, 200]) page(o, { sort: [{ field: 'G', dir: 'desc' }] });   // another sort: its own count
  for (const o of [0, 100, 200]) page(o, {}, sqlRef('SELECT Id, Mot, G FROM T WHERE Id > 1'));   // another query: its own count
  expect(tables()).toEqual([]);
  page(600);   // the fourth distinct offset of the first sort in this sequence
  expect(tables()).toHaveLength(1);
});

it('the plain pages 1 to 3, then the pages read by keys, and a jump straight beyond the limit, are the pages of the plain path (ties and Nulls on the sort)', () => {
  for (const sort of [asc, [{ field: 'G', dir: 'desc' }], [{ field: 'Mot', dir: 'asc' }, { field: 'G', dir: 'desc' }]] as NonNullable<SourcePageRequest['sort']>[]) {
    seq++;
    const before = tables();
    for (let o = 0; o < 2500; o += 100) expect(page(o, { sort }), `${JSON.stringify(sort)} offset ${o}`).toEqual(oracle(o, { sort }));   // 1 to 3 plain, then the keys
    expect(tables().some((n) => !before.includes(n)), "the keys were built by the fourth page").toBe(true);
    seq++;
    for (const o of [2300, 0, 1000, 2400, 50]) expect(page(o, { sort }), `${JSON.stringify(sort)} jump ${o}`).toEqual(oracle(o, { sort }));   // the first asked is far: the keys at once
  }
});
