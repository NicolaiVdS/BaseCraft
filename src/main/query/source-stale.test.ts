// A write moves the sequence before it happens (Session.writeDb): what a read keeps in between is not served after the write (Session.writeSeq).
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcstale-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('what a read keeps while a write is under way is not served after it', () => {
  let fresh = 5_000_000;
  const M = ' AND Now() Is Not Null';
  const Q = (m: string): [string, string, SourcePageRequest][] => [
    ['keys', `SELECT id, txt, l FROM T WHERE Len(txt) > 0${m}`, { offset: 2, limit: 500, sort: [{ field: 'l', dir: 'asc' }] }],
    ['count', `SELECT id, txt FROM T WHERE Len(txt) > 0${m}`, { offset: 0, limit: 0 }],
    ['totals', `SELECT Count(*) AS n, Sum(l) AS s, Max(l) AS mx FROM T WHERE g >= 0${m}`, { offset: 0, limit: 10 }],
    ['group', `SELECT g, Count(*) AS n, Max(l) AS mx FROM T WHERE g >= 0${m} GROUP BY g`, { offset: 0, limit: 10 }],
    ['distinct', `SELECT DISTINCT txt FROM T WHERE g >= 0${m}`, { offset: 1, limit: 100 }],
  ];
  /** `strict` false: the answer is only read (what the write has done by then is not the point), so that it is kept. */
  const check = async (when: string, strict = true) => {
    for (const [k, [name, sql, req]] of Q('').entries()) {
      const got = await session.pageSource(sqlRef(sql), req);
      const want = pageQuerySource(db, sqlRef(Q(M)[k]![1]), req, { info, writeSeq: () => fresh++ });
      if (strict) expect(got, `${when} [${name}]`).toEqual(want);
    }
  };
  beforeEach(() => {
    createTable(db, t('T', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('l', 'number', { numberSize: 'longInteger' }), f('txt', 'shortText', { size: 20 })]));
    const ins = db.prepare('INSERT INTO T(g,l,txt) VALUES (?,?,?)');
    for (let k = 0; k < 60; k++) ins.run(k % 3, k % 11, 'w' + (k % 7));
  });

  it.each(['insert', 'update', 'delete', 'insertMany'] as const)('a read issued while %s is in flight', async (op) => {
    await check('warm');
    const p = op === 'insert' ? session.insert('T', { g: 2, l: 77, txt: 'mid' })
      : op === 'update' ? session.update('T', 3, { l: 12345, txt: 'upd' })
      : op === 'delete' ? session.delete('T', [3])
      : session.insertMany('T', [{ g: 1, l: 55, txt: 'a' }, { g: 1, l: 56, txt: 'b' }]);
    const during = check('during', false);   // started between the sequence moving and the row changing
    await Promise.all([p, during]);
    await check('after');
  });

  it('a write through this connection after the sequence moved, and several writes of one call', async () => {
    await check('warm');
    await session.insert('T', { g: 1, l: 4, txt: 'zzz' });
    await check('insert');
    await session.insertMany('T', [{ g: 0, l: 1, txt: 'x' }, { g: 0, l: 2, txt: 'y' }, { g: 0, l: 3, txt: 'z' }]);
    await check('insertMany');
  });

  it('a transaction rolled back after a read inside it', async () => {
    await check('warm');
    db.exec('BEGIN');
    await session.insert('T', { g: 1, l: 99, txt: 'tx' });
    await check('inside');   // sees its own write, and keeps that under this sequence
    db.exec('ROLLBACK');
    await check('after the rollback');
  });

  it('another connection\'s write (data_version)', async () => {
    await check('warm');
    const other = new DatabaseSync(path.join(dir, 'test.basecraft'));
    other.exec(`INSERT INTO T(g,l,txt) VALUES (1, 99, 'other'); UPDATE T SET l = 1000 WHERE id = 3; DELETE FROM T WHERE id = 4`);
    other.close();
    await check('other connection');
  });
  it('the temp tables a read builds are not writes: the next page finds the kept keys, not a new sequence', async () => {
    const req = { offset: 2, limit: 5, sort: [{ field: 'l', dir: 'asc' as const }] };
    await session.pageSource(sqlRef(Q('')[0]![1]), req);
    const names = () => (db.prepare("SELECT name FROM temp.sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    const first = names();
    expect(first).toHaveLength(1);
    await session.pageSource(sqlRef(Q('')[0]![1]), { ...req, offset: 7 });
    await session.page('T', { offset: 0, limit: 5, sort: { field: 'l', dir: 'asc' } });
    await session.pageSource(sqlRef(Q('')[0]![1]), { ...req, offset: 12 });
    expect(names()).toEqual(first);
  });

});
