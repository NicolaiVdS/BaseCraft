import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { saveObject } from './db/objects';
import type { OdbcExecOptions, OdbcRunner } from './import/odbc';
import { Session } from './session';

// Pass-through queries on an ODBC source: kind 'odbc', params { connection (no PWD), user, label, timeout }.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const pt = (returnsRecords: boolean, user = '', sql = returnsRecords ? 'SELECT * FROM pays' : 'DELETE FROM pays') =>
  ({ formatVersion: '2.0', sql, passThrough: { kind: 'odbc', params: { connection: 'Driver=duck', user, label: 'Driver=duck', timeout: 7 }, returnsRecords } });
const Q = { kind: 'query', name: 'Q' } as const;
let slow: OdbcRunner['exec'] | null = null;
let probes: (OdbcExecOptions | undefined)[] = [];
let dir: string; let s: Session; let calls: { c: string; sql: string; opts?: OdbcExecOptions }[]; let refuse: boolean;
const runner: OdbcRunner = {
  dsns: async () => [],
  tables: async (_c, o) => { probes.push(o); if (refuse) throw new Error('bc:odbc|failed|login refused'); return []; },
  read: async () => ({ columns: [], rows: [] }),
  exec: async (c, sql, opts) => {
    if (slow) return slow(c, sql, opts);
    calls.push({ c, sql, opts });
    return /^select/i.test(sql)
      ? { columns: [{ name: 'Code', kind: 'int', size: 10 }, { name: 'Nom', kind: 'text', size: 20 }, { name: 'Ne', kind: 'date', size: 19 }, { name: 'Ok', kind: 'bool', size: 1 }], rows: [['1', 'France', '2024-05-17 13:01:02', '1'], ['2', null, null, '0']], affected: 0 }
      : { columns: [], rows: [], affected: 4 };
  },
};
const open = (user = '') => {
  const fe = join(dir, `front-${user || 'none'}.basecraft`);
  createBaseFile(fe, '0.0.0');
  const db = openBaseFile(fe, 'write', '0.0.0').db;
  saveObject(db, 'query', 'Q', pt(true, user), null);
  saveObject(db, 'query', 'QNo', pt(false, user), null);
  db.close();
  s = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: runner });
};
beforeEach(() => { probes = []; slow = null; dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcodbcpt-'))); calls = []; refuse = false; });
afterEach(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('ODBC pass-through (C)', () => {
  it('trusted, no login: Returns Records yes runs through the runner, typed columns, a read-only snapshot, the timeout passed', async () => {
    open();
    s.setContentEnabled(s.activeContent().fingerprint, true);
    const info = await s.describeSource(Q);
    expect(info.updatable).toBe(false);
    expect(info.fields.map((x) => [x.name, x.type])).toEqual([['Code', 'number'], ['Nom', 'shortText'], ['Ne', 'dateTime'], ['Ok', 'yesNo']]);
    const p = await s.pageSource(Q, { offset: 0, limit: 10, fresh: true });
    expect(p.rows).toEqual([[1, 'France', '2024-05-17 13:01:02', 1], [2, null, null, 0]]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.c).toBe('Driver=duck'); // no password, no UID
    expect(calls[0]!.opts?.timeoutSec).toBe(7);
  });

  it('Returns Records no is an action: counted from the runner, blocked while the content is not enabled', async () => {
    open();
    s.setContentEnabled(null, false);
    await expect(s.runAction({ kind: 'query', name: 'QNo' }, {}, { confirmed: true } as never)).rejects.toThrow('bc:contentDisabled');
    expect(calls).toEqual([]);
    s.setContentEnabled(s.activeContent().fingerprint, true);
    expect(await s.runAction({ kind: 'query', name: 'QNo' }, {}, { confirmed: true } as never)).toEqual({ ok: true, count: 4 });
    expect(calls.map((x) => x.sql)).toEqual(['DELETE FROM pays']);
  });

  it('a file not trusted runs nothing, records or action (it would use the user\'s source with no question); trusted runs', async () => {
    open();
    s.setContentEnabled(s.activeContent().fingerprint, false); // content approved but the file is not trusted
    await expect(s.describeSource(Q)).rejects.toThrow('bc:contentDisabled');
    await expect(s.pageSource(Q, { offset: 0, limit: 1, fresh: true })).rejects.toThrow('bc:contentDisabled');
    s.setContentEnabled(null, false);
    await expect(s.describeSource(Q)).rejects.toThrow('bc:contentDisabled');
    expect(calls).toEqual([]);
    s.setContentEnabled(s.activeContent().fingerprint, true);
    expect((await s.describeSource(Q)).fields).toHaveLength(4);
    expect(calls).toHaveLength(1);
  });

  it('a source that refuses the empty login asks the login (one prompt, shared by its key); the login then runs it', async () => {
    open();
    s.setContentEnabled(s.activeContent().fingerprint, true);
    refuse = true;
    const err = await s.describeSource(Q).then(() => '', (e: Error) => e.message);
    expect(probes[0]?.timeoutSec).toBe(7); // the no-login probe has the timeout and Stop of a run
    expect(probes[0]?.signal).toBeDefined();
    const key = /^bc:linkUnavailable\|needsLogin\|(odbc:\/\/[0-9a-f]{32})$/.exec(err)?.[1];
    expect(key).toBeDefined();
    expect(s.serverKeys()).toContain(key);
    expect(s.loginDefaults(key!)).toEqual({ user: '', label: 'Driver=duck' });
    expect(await s.login(key!, '', '')).toBe(false);
    refuse = false;
    expect(await s.login(key!, '', '')).toBe(true);
    expect((await s.describeSource(Q)).fields).toHaveLength(4);
  });

  it('a source with a user asks its login first, then sends it in the connection string; a remembered one (pushed) is used', async () => {
    open('ana');
    s.setContentEnabled(s.activeContent().fingerprint, true);
    const key = s.serverKeys().find((k) => k.startsWith('odbc://'))!;
    await expect(s.describeSource(Q)).rejects.toThrow(`bc:linkUnavailable|needsLogin|${key}`);
    s.setCredential(key, 'ana', 'pw');
    await s.describeSource(Q);
    expect(calls[0]!.c).toBe('Driver=duck;UID=ana;PWD=pw');
  });

  it('Stop aborts the running statement', async () => {
    open();
    s.setContentEnabled(s.activeContent().fingerprint, true);
    let signal: AbortSignal | undefined;
    slow = (_c, _s, o) => new Promise((_, rej) => { signal = o?.signal; o?.signal?.addEventListener('abort', () => rej(new Error('bc:cancelled'))); });
    const run = s.describeSource(Q).catch((e: Error) => e.message);
    await new Promise((r) => setTimeout(r, 50));
    expect(await s.interrupt()).toBe(true);
    expect(await run).toBe('bc:cancelled');
    expect(signal?.aborted).toBe(true);
  });
});
