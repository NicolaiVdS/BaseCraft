// ODBC links in a session over the real helper and BASECRAFT_ODBC_TEST_DRIVER (SQLite's ODBC driver in CI); skipped without either.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openHelper } from './connectors/odbc/helper';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { liveDriver } from './import/odbc.live';
import type { OdbcRunner } from './import/odbc';
import { addOdbcLinks } from './links/store';
import { Session } from './session';

const exe = path.resolve(__dirname, '../../build/odbc-helper', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'bc-odbc.exe' : 'bc-odbc');
const driver = liveDriver();
const probe: RiskProbe = { platform: 'linux', env: {}, homedir: '/home/x', windowsDriveType: () => 3 };
// The Link dialog's list of the source's tables (the runner's; the rows and designs are the helper's)
const runner: OdbcRunner = { dsns: async () => [], tables: async () => [{ name: 'Clients', schema: '' }], read: async () => { throw new Error('unused'); }, exec: async () => { throw new Error('unused'); } };

describe.skipIf(!driver || !fs.existsSync(exe))('ODBC links in a session, live', () => {
  let dir: string; let s: Session;
  const connection = () => `Driver={${driver}};Database=${path.join(dir, 'c.db')}`;
  const start = () => Session.open(path.join(dir, 'f.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcHelper: exe, odbcRunner: runner });
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcodbc-s-'));
    const h = await openHelper([exe], Buffer.from(connection()));
    await h.call('exec', { sql: 'CREATE TABLE Clients (id INTEGER NOT NULL, Nom VARCHAR(30), Solde DOUBLE)' });
    await h.call('exec', { sql: 'CREATE UNIQUE INDEX clients_id ON Clients (id)' });
    await h.call('exec', { sql: "INSERT INTO Clients VALUES (1, 'Dupont', 12.5), (2, 'Martin', NULL), (3, 'Durand', -3.25)" });
    h.kill();
    createBaseFile(path.join(dir, 'f.basecraft'), '0.0.0');
    s = start();
  });
  afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('links a table and pages it live, read-only', async () => {
    expect(await s.linkOdbcTables({ dsn: '', connection: connection(), user: '', password: '' }, ['Clients'], '', runner)).toEqual({ ok: true });
    const p = await s.page('Clients', { offset: 1, limit: 5, sort: { field: 'id', dir: 'desc' } });
    expect(p.rows.map((r) => r.values)).toEqual([[2, 'Martin', null], [1, 'Dupont', 12.5]]);
    await expect(s.insert('Clients', { id: 4 })).rejects.toThrow('read-only base');
  });
  it('what the driver cannot do (a text sort or comparison: SQLite lists no UCASE) is computed on the front-end, as Access does', async () => {
    await s.linkOdbcTables({ dsn: '', connection: connection(), user: '', password: '' }, ['Clients'], '', runner);
    expect((await s.page('Clients', { offset: 0, limit: 5, sort: { field: 'Nom', dir: 'asc' } })).rows.map((r) => r.values[1])).toEqual(['Dupont', 'Durand', 'Martin']);
    const p = await s.pageSource({ kind: 'sql', sql: "SELECT Nom FROM Clients WHERE Nom = 'DUPONT' AND id < 3" }, { offset: 0, limit: 5 });
    expect(p.rows).toEqual([['Dupont']]);
    expect(p.rowids).toEqual([null]);
  });
  it('changes allowed: a record is written; a text over the column\'s size is refused by its field, never sent (Pervasive would cut it)', async () => {
    await s.linkOdbcTables({ dsn: '', connection: connection(), user: '', password: '', writable: true }, ['Clients'], '', runner);
    expect(await s.insert('Clients', { id: 4, Nom: 'Lefèvre', Solde: 1 })).toMatchObject({ ok: true });
    expect(await s.insert('Clients', { id: 5, Nom: 'x'.repeat(31) })).toEqual({ ok: false, errors: [{ field: 'Nom', code: 'tooLong' }] });
    expect((await s.page('Clients', { offset: 0, limit: 10, sort: { field: 'id', dir: 'asc' } })).rows.map((r) => r.values[1])).toEqual(['Dupont', 'Martin', 'Durand', 'Lefèvre']);
  });
  it('a link of an earlier BaseCraft reads live once trusted', async () => {
    s.close();
    const db = openBaseFile(path.join(dir, 'f.basecraft'), 'write', '0.0.0').db;
    addOdbcLinks(db, { connection: connection(), user: '', label: 'c.db' }, [{ name: 'Mes clients', table: 'Clients', schema: '' }]);
    db.close();
    s = start();
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    expect((await s.page('Mes clients', { offset: 0, limit: 10, sort: { field: 'id', dir: 'asc' } })).rows.map((r) => r.values[1])).toEqual(['Dupont', 'Martin', 'Durand']);
  });
});
