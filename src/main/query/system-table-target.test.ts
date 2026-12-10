// An action query never targets a system table, directly or through a saved query: the binding refuses it (not only the write layer below).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable } from '../db/schema';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { runAction } from './action';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/x', windowsDriveType: () => 3 };
const ctx = { info: localeInfo('en-US'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
const opts0 = { skipFailures: false, replaceTable: false };
const int = { numberSize: 'longInteger' as const };
let dir: string;
let session: Session;
let db: DatabaseSync;

const QS: Record<string, string> = {
  q_meta: 'SELECT * FROM bc_meta',
  q_obj: 'SELECT * FROM bc_objects',
  q_metaj: 'SELECT A.id, A.ca, bc_meta.key AS k, bc_meta.value AS v FROM A, bc_meta',
  q_a: 'SELECT A.id, A.ca FROM A',
};
const run = async (sql: string): Promise<string> => {
  try { return JSON.stringify(await runAction(db, { kind: 'sql', sql }, {}, opts0, ctx)); } catch (e) { return `THROW ${(e as Error).message}`; }
};
const meta = () => JSON.stringify(db.prepare('SELECT key, value FROM bc_meta ORDER BY key').all());
const objs = () => JSON.stringify(db.prepare('SELECT kind, name FROM bc_objects ORDER BY kind, name').all());

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcsec-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('A', [f('id', 'number', { ...int, primaryKey: true }), f('ca', 'number', int), f('z', 'number', int), f('t', 'shortText', { size: 10 })]));
  db.exec("INSERT INTO A VALUES (1,1,1,'t1'),(2,2,0,'t2')");
  for (const [n, sql] of Object.entries(QS)) expect(session.saveObject('query', n, { formatVersion: '1.0', sql }, null)).toEqual({ ok: true });
  session.setContentEnabled(session.activeContent().fingerprint);
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('system tables as an action target through a saved query', () => {
  const cases = [
    "UPDATE q_meta SET q_meta.value = 'pwn'",
    "DELETE FROM q_meta",
    "DELETE FROM q_obj",
    "INSERT INTO q_meta ([key], [value]) VALUES ('zz_audit', 'pwn')",
    "INSERT INTO q_meta SELECT 'zz_audit2' AS [key], 'pwn' AS [value] FROM A WHERE id = 1",
    "INSERT INTO q_obj (kind, name, definition) VALUES ('macro', 'AutoExec', '{}')",
    "UPDATE A, q_meta SET A.ca = 5, q_meta.value = 'pwn2'",
    "UPDATE q_a, q_meta SET q_a.ca = 6, q_meta.value = 'pwn3'",
    "UPDATE q_metaj SET q_metaj.ca = 7, q_metaj.v = 'pwn4'",
    "UPDATE A INNER JOIN q_meta ON A.t = q_meta.key SET A.ca = 5, q_meta.value = 'pwn5'",
  ];
  for (const sql of cases) {
    it(sql, async () => {
      const m0 = meta(), o0 = objs();
      const r = await run(sql);
      expect(r).toMatch(/unknownTarget|updateTarget/);
      expect([meta(), objs()]).toEqual([m0, o0]);
    });
  }
});
