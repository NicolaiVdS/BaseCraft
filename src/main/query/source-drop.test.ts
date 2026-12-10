// The kept tables of pageQuerySource (source.ts, keepTemp): none is left behind by a failed read, and a DROP that cannot be done never reaches the user.
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { pageQuerySource, type QueryRef } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
let dir: string, session: Session, db: DatabaseSync, seq = 0;
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => seq };
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });
const kept = () => (db.prepare("SELECT name FROM temp.sqlite_schema WHERE type = 'table' AND name LIKE 'bcx_snapshot%'").all() as { name: string }[]).map((r) => r.name);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdrop-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('Mots', [f('Id', 'autoNumber'), f('Mot', 'shortText')]));
  const ins = db.prepare('INSERT INTO "Mots" ("Mot") VALUES (?)');
  for (let i = 0; i < 50; i++) ins.run('mot' + i);
  seq = 0;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('a key table whose read fails is dropped with its entry (a key above 2^53), not left in the temp schema', () => {
  db.prepare('INSERT INTO "Mots" ("Id", "Mot") VALUES (?, ?)').run(9007199254740993n, 'big');   // not a safe integer: reading it throws
  for (let k = 0; k < 200; k++) {
    seq++;   // a new write sequence each time
    // the plain path reads the same key and raises the same error: the page fails, what must not stay is the key table
    expect(() => pageQuerySource(db, sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) > 0'), { offset: 45, limit: 10 }, ctx)).toThrow('tooComplex');
  }
  expect(kept().length).toBeLessThanOrEqual(4);
});

it('a DROP that cannot be done (a statement still reads the table) never fails a page, and is done once the statement is finished', () => {
  const ref = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) > 0');
  const page = () => pageQuerySource(db, ref, { offset: 5, limit: 10 }, ctx);
  seq++;
  const want = page().rows;
  const [held] = kept();
  expect(held).toBeDefined();
  const it1 = db.prepare(`SELECT * FROM temp."${held}"`).iterate();   // a recordset's statement, half read
  it1.next();
  for (let k = 0; k < 5; k++) {
    seq++;   // the sequence moves: the table is to be dropped, which SQLite refuses
    expect(page().rows).toEqual(want);
  }
  expect(kept()).toContain(held);                  // still there, put off (SQLite refuses any DROP while a statement of the connection is open)
  it1.return?.();                                  // finished
  seq++;
  expect(page().rows).toEqual(want);
  expect(kept()).not.toContain(held);              // dropped at the next opportunity, with the others put off meanwhile
  expect(kept().length).toBeLessThanOrEqual(4);
});
