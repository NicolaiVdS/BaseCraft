import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addServerLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import type { RemoteTable } from './connectors/connector';
import { testConnector } from './connectors/test-connector';
import { f, t } from '../shared/test-fixtures';

// An Update or Delete of server rows chosen by a local table finds each row again by its exact key: a server that keeps 'a', 'A' and 'a ' as three keys
// must not give one row's values to another (the fake's find without `exact` compares without case and trailing spaces, as the generators do).
const P = { host: 'db.example', port: 5432, database: 'ventes', user: 'ana', tls: 'verify-full', timeout: 60 };
const KEY = 'postgresql://db.example:5432/ventes?tls=verify-full';
const cles: RemoteTable = { name: 'Cles', remote: 'Cles', schema: 'public', key: ['k'], skipped: [], design: t('Cles', [f('k', 'shortText'), f('v', 'number', { numberSize: 'longInteger' })]) };
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const opts = { skipFailures: false, replaceTable: false };
let dir: string;
let s: Session;
let fake: ReturnType<typeof testConnector>;
const state = async () => (await s.page('Cles', { offset: 0, limit: 50 })).rows.map((r) => r.values as unknown[]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
const q = (sql: string) => ({ kind: 'sql' as const, sql });

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bckeys-')));
  const fe = join(dir, 'f.basecraft');
  createBaseFile(fe, '0.0.0');
  const db = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(db, t('La', [f('id', 'autoNumber'), f('k', 'shortText')]));
  db.exec(`INSERT INTO La (k) VALUES ('A'), ('é')`);
  addServerLinks(db, 'postgresql', P, [cles]);
  db.close();
  fake = testConnector({ looseFind: true, tables: [cles], rows: { Cles: [['a', 1], ['A', 2], ['a ', 3], ['é', 4], ['e', 5]] } });
  s = Session.open(fe, { ...deps, connectors: { postgresql: fake } });
  s.setCredential(KEY, 'ana', 'secret');
  s.setContentEnabled(s.activeContent().fingerprint);
});
afterEach(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('keys that differ only by case or a trailing space', () => {
  it('Update writes to each chosen row the value computed for it', async () => {
    const r = await s.runAction(q('UPDATE Cles INNER JOIN La ON Cles.k = La.k SET Cles.v = Cles.v + 100'), {}, opts);
    expect(r).toEqual({ ok: true, count: 4 });
    expect(await state()).toEqual([['A', 102], ['a', 101], ['a ', 103], ['e', 5], ['é', 104]]);
  });
  it('Delete deletes every chosen row, whatever its neighbours', async () => {
    expect(await s.runAction(q('DELETE Cles.* FROM Cles INNER JOIN La ON Cles.k = La.k'), {}, opts)).toEqual({ ok: true, count: 4 });
    expect(await state()).toEqual([['e', 5]]);
  });
  it('a row that is not found again undoes the whole action', async () => {
    s.close();
    fake = testConnector({ looseFind: true, vanish: 'é', tables: [cles], rows: { Cles: [['a', 1], ['A', 2], ['a ', 3], ['é', 4], ['e', 5]] } });
    s = Session.open(join(dir, 'f.basecraft'), { ...deps, connectors: { postgresql: fake } });
    s.setCredential(KEY, 'ana', 'secret');
    s.setContentEnabled(s.activeContent().fingerprint);
    const r = await s.runAction(q('UPDATE Cles INNER JOIN La ON Cles.k = La.k SET Cles.v = Cles.v + 100'), {}, { ...opts, skipFailures: true });
    expect(r).toMatchObject({ ok: false, reason: 'rowErrors', byCause: { lock: 1 } });
    expect(await state()).toEqual([['A', 2], ['a', 1], ['a ', 3], ['e', 5], ['é', 4]]);
    expect(fake.log).toContain('rollback');
  });
});

describe('a server table without a key', () => {
  it('is refused before the count, with its reason', async () => {
    s.close();
    const sans: RemoteTable = { ...cles, name: 'Sans', remote: 'Sans', key: [], design: t('Sans', [f('k', 'shortText'), f('v', 'number', { numberSize: 'longInteger' })]) };
    const fe = join(dir, 'g.basecraft');
    createBaseFile(fe, '0.0.0');
    const db = openBaseFile(fe, 'write', '0.0.0').db;
    createTable(db, t('La', [f('id', 'autoNumber'), f('k', 'shortText')]));
    addServerLinks(db, 'postgresql', P, [sans]);
    db.close();
    s = Session.open(fe, { ...deps, connectors: { postgresql: testConnector({ tables: [sans], rows: { Sans: [['a', 1]] } }) } });
    s.setCredential(KEY, 'ana', 'secret');
    s.setContentEnabled(s.activeContent().fingerprint);
    const sql = 'UPDATE Sans INNER JOIN La ON Sans.k = La.k SET Sans.v = 1';
    await expect(s.actionCount(q(sql), {})).rejects.toThrow('bc:serverNotSupported|noKey|Sans');
    await expect(s.actionCount(q('DELETE Sans.* FROM Sans INNER JOIN La ON Sans.k = La.k'), {})).rejects.toThrow('bc:serverNotSupported|noKey|Sans');
  });
});
