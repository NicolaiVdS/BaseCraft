// Export › ODBC Database on the live servers (the same environment variables as the migration's live tests; skipped without them).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerKind } from '../../shared/api';
import type { ServerExportRequest } from '../../shared/exchange';
import type { Credentials } from '../connectors/connector';
import { CONNECTORS } from '../connectors/registry';
import { openPg } from '../connectors/postgres/driver';
import { liveParams, liveUrl, withSchema } from '../connectors/postgres/live';
import { openMs } from '../connectors/sqlserver/driver';
import { mssqlLive, mssqlUrl, withDatabase } from '../connectors/sqlserver/live';
import { createBaseFile, openBaseFile } from '../db/file-format';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { seedSales } from '../query/test-db';

let dir: string;
let file: string;
let db: DatabaseSync;
const sessions: Session[] = [];
beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcexpsrv-')));
  file = join(dir, 'front.basecraft');
  createBaseFile(file, '0.0.0');
  db = openBaseFile(file, 'write', '0.0.0').db;
  seedSales(db);
});
afterEach(async () => {
  for (const x of sessions.splice(0)) await x.close();
  if (db.isOpen) db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
function session(kind: ServerKind, params: unknown, login: Credentials): Session {
  db.close();
  const x = Session.open(file, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'e' });
  sessions.push(x);
  const c = CONNECTORS[kind]!;
  x.setCredential(c.key(c.params(params)), login.user, login.password);
  return x;
}
const noop = async () => {};

describe.skipIf(!liveUrl)('export to PostgreSQL (live)', () => {
  it('a table is written with its key, refused when it exists, replaced when asked, a query without key', async () => {
    await withSchema(async (_admin, schema) => {
      const { params, login } = liveParams();
      const s = session('postgresql', params, login);
      const req = (table: string, replace?: boolean): ServerExportRequest => ({ kind: 'postgresql', params, schema, table, ...(replace ? { replace } : {}) });
      expect(await s.exportToServer({ ref: { kind: 'table', name: 'Clients' } }, req('Copie'), noop)).toMatchObject({ ok: true, rows: 3 });
      expect(await s.exportToServer({ ref: { kind: 'table', name: 'Clients' } }, req('Copie'), noop)).toEqual({ ok: false, reason: 'nameExists', name: 'Copie' });
      expect(await s.exportToServer({ ref: { kind: 'table', name: 'Commandes' } }, req('Copie', true), noop)).toMatchObject({ ok: true, rows: 5 });
      const c = await openPg(params, login);
      try {
        const t = (await c.tables()).find((x) => x.name === 'Copie' && x.schema === schema)!;
        expect(t.key.length).toBe(1);
      } finally { await c.close(); }
    });
  }, 120_000);
  it('a Cancel rolls back: nothing on the server', async () => {
    await withSchema(async (admin, schema) => {
      const { params, login } = liveParams();
      const s = session('postgresql', params, login);
      await expect(s.exportToServer({ ref: { kind: 'table', name: 'Commandes' } }, { kind: 'postgresql', params, schema, table: 'Stop' }, async () => { throw new Error('bc:exportCancelled'); })).rejects.toThrow('bc:exportCancelled');
      const n = await admin.query('SELECT count(*) AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = $1', [schema]);
      expect(Number((n.rows[0] as { n: string }).n)).toBe(0);
    });
  }, 120_000);
});

describe.skipIf(!mssqlUrl)('export to SQL Server (live)', () => {
  it('a table is written, refused when it exists, replaced when asked', async () => {
    await withDatabase(async (_admin, database) => {
      const params = { ...mssqlLive().params, database }, login = mssqlLive().login;
      const s = session('sqlserver', params, login);
      const req = (replace?: boolean): ServerExportRequest => ({ kind: 'sqlserver', params, schema: 'dbo', table: 'Copie', ...(replace ? { replace } : {}) });
      expect(await s.exportToServer({ ref: { kind: 'table', name: 'Clients' } }, req(), noop)).toMatchObject({ ok: true, rows: 3 });
      expect(await s.exportToServer({ ref: { kind: 'table', name: 'Clients' } }, req(), noop)).toEqual({ ok: false, reason: 'nameExists', name: 'Copie' });
      expect(await s.exportToServer({ ref: { kind: 'table', name: 'Commandes' } }, req(true), noop)).toMatchObject({ ok: true, rows: 5 });
      const c = await openMs(params, login);
      await c.close();
    });
  }, 120_000);
});
