// A datasheet over DISTINCTROW over a saved DISTINCTROW query that joins two tables: a row's number is the key table's rowid of the saved query (the many side), not that of
// the table the columns come from, so an edit writes the record shown (DAO edits A) and never a record of the other table that has the same rowid.
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { pageQuerySource } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/x', windowsDriveType: () => 3 };
const ctx = { info: localeInfo('en-US'), writeSeq: () => 0 };
const int = { numberSize: 'longInteger' as const };
let dir: string;
let session: Session;
let db: DatabaseSync;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdre-'));
  session = Session.create(path.join(dir, 't.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('A', [f('ID', 'number', { ...int, primaryKey: true }), f('x', 'shortText')]));
  createTable(db, t('B', [f('ID', 'number', { ...int, primaryKey: true }), f('AID', 'number', int), f('v', 'number', int), f('x', 'shortText')]));
  db.exec("INSERT INTO A VALUES (1,'a1'),(2,'a2'),(3,'a3')");
  // B's rowids 1..4 are also rowids of A: a wrong table would write into the record that has the same number
  db.exec("INSERT INTO B VALUES (1,3,10,'a1'),(2,3,11,'zz'),(3,1,12,'a2'),(4,2,13,'a3')");
  expect(session.saveObject('query', 'q1', { formatVersion: '1.0', sql: 'SELECT DISTINCTROW A.ID, A.x, B.v FROM A INNER JOIN B ON A.ID = B.AID' }, null)).toEqual({ ok: true });
  session.setContentEnabled(session.activeContent().fingerprint);
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const SQL = 'SELECT DISTINCTROW q1.ID, q1.x FROM q1';
const page = () => pageQuerySource(db, { kind: 'sql', sql: SQL }, { offset: 0, limit: 100 }, ctx);

it('the rows of the datasheet are those of the saved query, and an edit writes the record of A shown, not the one of A or B that has the same number', async () => {
  const p = page();
  expect(p.rows.map((r) => r.join('|')).sort()).toEqual(['1|a1', '2|a2', '3|a3', '3|a3']);   // as DAO: A 3 once for each of its two rows in q1
  const at = p.rows.findIndex((r) => r[0] === 1);
  const r = await session.saveSource({ kind: 'sql', sql: SQL }, { rowid: p.rowids[at] as number, values: { x: 'edited' }, expected: { ID: 1, x: 'a1' } });
  expect(r).toMatchObject({ ok: true });
  const dump = (tb: string) => (db.prepare(`SELECT ID, x FROM ${tb} ORDER BY ID`).all() as { ID: number; x: string }[]).map((x) => `${x.ID}|${x.x}`);
  expect(dump('A')).toEqual(['1|edited', '2|a2', '3|a3']);
  expect(dump('B')).toEqual(['1|a1', '2|zz', '3|a2', '4|a3']);   // B untouched
});
