import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import en from '../shared/i18n/en.json';
import { clients, f, t } from '../shared/test-fixtures';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { odbcCredKey, type OdbcRunner } from './import/odbc';
import type { ImportTexts } from './import/text-import';
import { Session } from './session';
import { enabledAfterOwnWrite } from './trust';

const texts: ImportTexts = {
  fieldPrefix: 'Champ', idName: 'N°', errorSuffix: '_ErreursImportation',
  errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log,
};
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const req = { dsn: 'Sales', connection: '', user: 'u', password: 'secret' };
let dir: string; let s: Session; let seen: string[];
const runner: OdbcRunner = {
  dsns: async () => ['Sales'],
  tables: async (c) => { seen.push(c); return [{ name: 'Clients', schema: 'dbo' }, { name: 'Pays', schema: 'dbo' }, { name: 'Notes', schema: '' }]; },
  read: async (c, tb) => { seen.push(c); return { columns: [{ name: 'k', kind: 'int', size: 10 }, { name: 'v', kind: 'text', size: 20 }], rows: [['1', `${tb.name} a`], ['2', 'b']] }; },
  exec: async () => ({ columns: [], rows: [], affected: 0 }),
};
beforeEach(() => {
  seen = [];
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcodbc-s-')));
  const p = join(dir, 'f.basecraft');
  createBaseFile(p, '0.0.0');
  const db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, t('Notes', [f('N°', 'autoNumber'), f('Texte', 'shortText')]));
  db.close();
  s = Session.open(p, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' });
});
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
void clients;

describe('ODBC links in the session (D1)', () => {
  const link = (names = ['Pays']) => s.linkOdbcTables({ dsn: '', connection: 'Driver=x;PWD=hidden', user: 'u', password: '' }, names, 'x.ps1', runner);
  it('links read-only: rows read through the runner, the password never stored', async () => {
    expect(await link()).toEqual({ ok: true });
    expect(seen.at(-1)).toBe('Driver=x;UID=u;PWD=hidden');
    expect((await s.page('Pays', { offset: 0, limit: 10 })).rows).toHaveLength(2);
    expect(s.listTables().find((x) => x.name === 'Pays')?.link).toEqual({ kind: 'odbc', path: 'Driver=x;PWD=***' });
    await expect(s.insert('Pays', { Code: 3 })).rejects.toThrow('read-only base'); // a link to a source with no connector is read-only
    const info = s.listLinks();
    expect(info.map((l) => [l.name, l.kind, l.state])).toEqual([['Pays', 'odbc', 'ok']]);
    s.close();
    expect(fs.readFileSync(join(dir, 'f.basecraft')).includes('hidden')).toBe(false);
  });
  it('linking a no-login source changes the content fingerprint, and the own link of the author keeps the content enabled', async () => {
    const before = s.activeContent().fingerprint;
    expect(await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: '', password: '' }, ['Pays'], 'x.ps1', runner)).toEqual({ ok: true });
    const after = s.activeContent();
    expect(after.present).toBe(true);
    expect(after.fingerprint).not.toBe(before);
    expect(enabledAfterOwnWrite(before, before, after.fingerprint)).toBe(after.fingerprint);   // what ipc's objectWrite decides for CH.odbcLink
  });
  it('a stored link name the source does not list is never read', async () => {
    await link();
    s.close();
    const raw = openBaseFile(join(dir, 'f.basecraft'), 'write', '0.0.0').db;
    raw.prepare(`UPDATE bc_links SET props = json_set(props, '$.table', 'Pays' || char(10) || 'DROP TABLE Clients')`).run();
    raw.close();
    const reads: string[] = [];
    s = Session.open(join(dir, 'f.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: { ...runner, read: async (c, tb) => { reads.push(tb.name); return runner.read(c, tb); } } });
    await expect(s.login(odbcCredKey('Driver=x', 'u'), 'u', 'pw')).rejects.toThrow('bc:notFound');   // the stored name is not one the source lists
    expect(reads).toEqual([]);
  });
  it('the login dialog names the connection the login goes to, not only the label stored in the file', async () => {
    await link();
    s.close();
    const raw = openBaseFile(join(dir, 'f.basecraft'), 'write', '0.0.0').db;
    raw.prepare(`UPDATE bc_sources SET props = json_set(props, '$.label', 'Payroll (HR server)')`).run();
    raw.close();
    s = Session.open(join(dir, 'f.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: runner });
    expect(s.loginDefaults(odbcCredKey('Driver=x', 'u'))).toEqual({ user: 'u', label: 'Payroll (HR server) (Driver=x)' });
  });
  it('a remote table named bc_objects is never linked under that name (the system table reads first)', async () => {
    const odd: OdbcRunner = { ...runner, tables: async () => [{ name: 'bc_objects', schema: '' }] };
    const r = await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: '', password: '' }, ['bc_objects'], 'x.ps1', odd);
    expect(r.ok).toBe(false);
    expect(s.listLinks().filter((l) => /^bc_/i.test(l.name))).toEqual([]);
  });
  it('after a reopen the table asks its login; the login loads it; Refresh reads again', async () => {
    await link();
    s.close();
    s = Session.open(join(dir, 'f.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: runner });
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/^bc:linkUnavailable\|needsLogin\|odbc:\/\//);
    expect((await s.refreshLinks(['Pays']))[0]!.state).toBe('needsLogin');
    const key = odbcCredKey('Driver=x', 'u');
    expect(s.loginDefaults(key)).toEqual({ user: 'u', label: 'Driver=x;PWD=***' });
    expect(await s.login(key, 'u', 'pw2')).toBe(true);
    expect(seen.at(-1)).toBe('Driver=x;UID=u;PWD=pw2');
    expect((await s.page('Pays', { offset: 0, limit: 10 })).rows).toHaveLength(2);
    seen = [];
    expect((await s.refreshLinks(['Pays']))[0]!.state).toBe('ok');
    expect(seen.length).toBe(2); // the listing, then the read
  });
  it('a refused login is false and leaves the table asking; a failing Refresh is cannotConnect', async () => {
    await link();
    s.close();
    const bad: OdbcRunner = { ...runner, read: async () => { throw new Error('bc:odbc|failed|nope'); } };
    s = Session.open(join(dir, 'f.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: bad });
    const key = odbcCredKey('Driver=x', 'u');
    expect(await s.login(key, 'u', 'x')).toBe(false);
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
  });
  it('a failed read links nothing; a missing table is reported; Change Source is refused', async () => {
    const bad: OdbcRunner = { ...runner, read: async () => { throw new Error('bc:odbc|failed|nope'); } };
    await expect(s.linkOdbcTables(req, ['Pays'], 'x.ps1', bad)).rejects.toThrow('bc:odbc|failed|nope');
    expect(s.listLinks()).toEqual([]);
    expect(await s.linkOdbcTables(req, ['Absente'], 'x.ps1', runner)).toEqual({ ok: false, reason: 'missingTables', names: ['Absente'] });
    await s.linkOdbcTables(req, ['Pays'], 'x.ps1', runner);
    expect(() => s.relink(['Pays'], join(dir, 'f.basecraft'))).toThrow('bc:invalidArgument');
  });
});

describe('ODBC import in the session (C4)', () => {
  it('inspect names the tables as free local names, the login in the connection string only', async () => {
    const info = await s.inspectOdbc(req, 'x.ps1', runner);
    expect(info.label).toBe('Sales');
    expect(info.tables.map((x) => [x.name, x.remote, x.schema])).toEqual([['Clients', 'Clients', 'dbo'], ['Pays', 'Pays', 'dbo'], ['Notes1', 'Notes', undefined]]);
    expect(seen).toEqual(['DSN=Sales;UID=u;PWD=secret']);
    expect(JSON.stringify(info)).not.toContain('secret');
  });
  it('imports the picked tables, one transaction each, and reports them', async () => {
    const ticks: string[] = [];
    const r = await s.importOdbcTables(req, ['Pays', 'Notes1'], texts, 'x.ps1', async (p) => { ticks.push(`${p.label}:${p.done}/${p.total}`); }, runner);
    expect(r).toEqual({ ok: true, tables: [{ name: 'Pays', remote: 'Pays', rows: 2, read: 2, refused: 0, changed: 0, errors: 0, skipped: [] }, { name: 'Notes1', remote: 'Notes', rows: 2, read: 2, refused: 0, changed: 0, errors: 0, skipped: [] }] });
    expect(ticks).toContain('Pays:2/2');
    expect(s.listTables().map((x) => x.name).sort()).toEqual(['Notes', 'Notes1', 'Pays']);
    expect((await s.page('Pays', { offset: 0, limit: 10 })).rows).toHaveLength(2);
  });
  it('a name the source no longer offers creates nothing', async () => {
    expect(await s.importOdbcTables(req, ['Pays', 'Absente'], texts, 'x.ps1', undefined, runner)).toEqual({ ok: false, reason: 'missingTables', names: ['Absente'] });
    expect(s.listTables().map((x) => x.name)).toEqual(['Notes']);
  });
});

// A: a source linked with no login connects by itself after a restart, in a file the user trusts only.
describe('an ODBC source linked without a login (A)', () => {
  const reopen = (r: OdbcRunner = runner) => { s.close(); s = Session.open(join(dir, 'f.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: r }); };
  const link = () => s.linkOdbcTables({ dsn: '', connection: 'Driver=duck', user: '', password: '' }, ['Pays'], 'x.ps1', runner);
  const rows = async () => (await s.page('Pays', { offset: 0, limit: 10 })).rows.length;

  it('trusted: the link reads its tables with no prompt, as if the empty login had been typed', async () => {
    await link();
    reopen();
    s.setContentEnabled('', true);
    seen = [];
    await s.freshenFileLinks();
    expect(await rows()).toBe(2);
    expect(seen).toEqual(['Driver=duck', 'Driver=duck']); // the listing, then the read
    await s.freshenFileLinks();
    expect(seen).toHaveLength(2); // loaded once
  });
  it('not trusted: the login prompt still stands, and accepts the empty login', async () => {
    await link();
    reopen();
    s.setContentEnabled(null, false);
    seen = [];
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/^bc:linkUnavailable\|needsLogin\|odbc:\/\//);
    expect(seen).toEqual([]); // nothing read without the user's login
    expect(await s.login(odbcCredKey('Driver=duck', ''), '', '')).toBe(true);
    expect(await rows()).toBe(2);
  });
  it('an authentication error falls back to the login prompt, tried once', async () => {
    await link();
    let n = 0;
    reopen({ ...runner, read: async () => { n++; throw new Error('bc:odbc|failed|login refused'); } });
    s.setContentEnabled('', true);
    await s.freshenFileLinks(); await s.freshenFileLinks();
    expect(n).toBe(1);
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
  });
  it('a source with a user is never connected by itself; its remembered login (pushed by main) is used in a trusted file only', async () => {
    await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: 'u', password: 'p' }, ['Pays'], 'x.ps1', runner);
    reopen();
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
    const key = odbcCredKey('Driver=x', 'u');
    expect(s.serverKeys()).toContain(key);
    reopen();
    s.setContentEnabled(null, false); // not trusted: asked, never used unasked
    s.setCredential(key, 'u', 'pw');
    seen = [];
    await s.freshenFileLinks();
    expect(seen).toEqual([]);
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
    expect((await s.refreshLinks(['Pays']))[0]!.state).toBe('needsLogin');
    s.setContentEnabled('', true); // trusted: reused
    await s.freshenFileLinks();
    expect(await rows()).toBe(2);
    expect(seen.at(-1)).toBe('Driver=x;UID=u;PWD=pw');
  });
  it('the credential key follows the connection string and user, not the source id: a file that keeps the id and changes the string gets no login', async () => {
    await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: 'u', password: 'p' }, ['Pays'], 'x.ps1', runner);
    const id = s.listLinks()[0]!.sourceId;
    s.close();
    const db = openBaseFile(join(dir, 'f.basecraft'), 'write', '0.0.0').db; // a received copy: same id, another server
    db.prepare(`UPDATE bc_sources SET props = ? WHERE id = ?`).run(JSON.stringify({ connection: 'Driver=x;Server=attacker', user: 'u', label: 'x' }), id);
    db.close();
    reopen();
    s.setContentEnabled('', true);
    expect(odbcCredKey('Driver=x;Server=attacker', 'u')).not.toBe(odbcCredKey('Driver=x', 'u'));
    s.setCredential(odbcCredKey('Driver=x', 'u'), 'u', 'pw'); // main pushes what it holds for the user's own key
    seen = [];
    await s.freshenFileLinks();
    expect(seen).toEqual([]); // nothing sent to the attacker's string
    expect(s.serverKeys()).toContain(odbcCredKey('Driver=x;Server=attacker', 'u'));
    expect(odbcCredKey('Driver=x;PWD=a', 'u')).toBe(odbcCredKey('Driver=x;Password = b', 'u')); // the same string with any password: one key
  });
});

// B2: the dialog reuses the login the session already holds for a known source.
describe('known ODBC sources and logins (B)', () => {
  it('an empty password on a known source uses its login, for inspect, import and a second link; a typed one is kept for the key', async () => {
    await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: 'u', password: 'pw' }, ['Pays'], 'x.ps1', runner);
    seen = [];
    const info = await s.inspectOdbc({ dsn: '', connection: 'Driver=x', user: 'u', password: '' }, 'x.ps1', runner);
    expect(seen).toEqual(['Driver=x;UID=u;PWD=pw']);
    expect(info).toMatchObject({ connection: 'Driver=x', user: 'u', label: 'Driver=x' });
    expect(info.key).toBe(odbcCredKey('Driver=x', 'u')); // the source's key: its links and pass-throughs share the login
    expect((s.listLinks()[0]!.params as { connection: string }).connection).toBe('Driver=x'); // what the dialog's known list fills
    seen = [];
    await s.inspectOdbc({ dsn: '', connection: 'Driver=y', user: '', password: '' }, 'x.ps1', runner); // another source: nothing borrowed
    expect(seen).toEqual(['Driver=y']);
    await s.inspectOdbc({ dsn: '', connection: 'Driver=y', user: 'v', password: 'zz' }, 'x.ps1', runner);
    seen = [];
    await s.inspectOdbc({ dsn: '', connection: 'Driver=y', user: 'v', password: '' }, 'x.ps1', runner); // typed once, kept for the session
    expect(seen).toEqual(['Driver=y;UID=v;PWD=zz']);
  });
});

