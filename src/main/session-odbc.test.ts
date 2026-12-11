import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import en from '../shared/i18n/en.json';
import { f, t } from '../shared/test-fixtures';
import type { Connector, RemoteTable } from './connectors/connector';
import { odbcKey, odbcLabelOf, odbcParams } from './connectors/odbc/params';
import { testConnector, type TestConnector } from './connectors/test-connector';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { odbcCredKey, type OdbcRunner } from './import/odbc';
import type { ImportTexts } from './import/text-import';
import { addOdbcLinks } from './links/store';
import { Session } from './session';
import { enabledAfterOwnWrite } from './trust';

const texts: ImportTexts = {
  fieldPrefix: 'Champ', idName: 'N°', errorSuffix: '_ErreursImportation',
  errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log,
};
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const req = { dsn: 'Sales', connection: '', user: 'u', password: 'secret' };
// A table of the source as the connector reads it (the links, live); the runner lists the names (the Link dialog).
const remote = (name: string): RemoteTable => ({ name, remote: name, schema: 'dbo', key: ['k'], skipped: [], design: t(name, [f('k', 'number', { numberSize: 'longInteger' }), f('v', 'shortText')]) });
let dir: string; let s: Session; let seen: string[];
let fake: TestConnector; let accepted: { password: string }; let logins: string[];
const runner: OdbcRunner = {
  dsns: async () => ['Sales'],
  tables: async (c) => { seen.push(c); return [{ name: 'Clients', schema: 'dbo' }, { name: 'Pays', schema: 'dbo' }, { name: 'Notes', schema: '' }]; },
  read: async (c, tb) => { seen.push(c); return { columns: [{ name: 'k', kind: 'int', size: 10 }, { name: 'v', kind: 'text', size: 20 }], rows: [['1', `${tb.name} a`], ['2', 'b']] }; },
  exec: async () => ({ columns: [], rows: [], affected: 0 }),
};
/** The ODBC connector, faked: rows in memory, one password accepted (`accepted.password`, set by the tests), each login it is
 *  given recorded in `logins` as `user:password`. */
const odbcFake = (): TestConnector => {
  accepted = { password: 'pw' };
  const c = testConnector({ tables: [remote('Pays'), remote('Clients')], rows: { Pays: [[1, 'Pays a'], [2, 'b']], 'Mes clients': [[1, 'Dupont']], Clients: [[1, 'Dupont']] }, migrate: false, get password() { return accepted.password; } });
  const open = c.open.bind(c);
  return Object.assign(c, { kind: 'odbc', params: odbcParams, key: odbcKey, label: odbcLabelOf, open: (p: never, cred: { user: string; password: string }) => { logins.push(`${cred.user}:${cred.password}`); return open(p, cred); } });
};
const file = () => join(dir, 'f.basecraft');
const start = () => Session.open(file(), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: runner, connectors: { odbc: fake as unknown as Connector } });
const reopen = () => { s.close(); s = start(); };
const opens = () => fake.log.filter((x) => x === 'open').length;
const rows = async (name = 'Pays') => (await s.page(name, { offset: 0, limit: 10 })).rows.length;
beforeEach(() => {
  seen = []; logins = [];
  fake = odbcFake();
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcodbc-s-')));
  createBaseFile(file(), '0.0.0');
  const db = openBaseFile(file(), 'write', '0.0.0').db;
  createTable(db, t('Notes', [f('N°', 'autoNumber'), f('Texte', 'shortText')]));
  db.close();
  s = start();
});
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('ODBC links in the session, read live through the connector', () => {
  const link = (names = ['Pays']) => s.linkOdbcTables({ dsn: '', connection: 'Driver=x;PWD=hidden', user: 'u', password: '' }, names, 'x.ps1', runner);
  it('links read-only: the designs read through the connector, the rows live, the password never stored', async () => {
    accepted.password = 'hidden';
    expect(await link()).toEqual({ ok: true });
    expect(logins).toEqual(['u:hidden']); // the connection string's password, as the login
    expect(await rows()).toBe(2);
    expect(fake.log).toContain('rows');
    expect(s.listTables().find((x) => x.name === 'Pays')?.link).toEqual({ kind: 'odbc', path: 'Driver=x;PWD=***' });
    await expect(s.insert('Pays', { k: 3 })).rejects.toThrow('read-only base'); // an ODBC source takes no write unless made writable
    expect(s.listLinks().map((l) => [l.name, l.kind, l.state])).toEqual([['Pays', 'odbc', 'ok']]);
    s.close();
    expect(fs.readFileSync(file()).includes('hidden')).toBe(false);
    const db = openBaseFile(file(), 'readOnly', '0.0.0').db; // a server link: the source's table and its design
    const props = JSON.parse((db.prepare(`SELECT props FROM bc_links WHERE name = 'Pays'`).get() as { props: string }).props);
    db.close();
    expect(props).toMatchObject({ schema: 'dbo', key: ['k'] });
    s = start();
  });
  it('Link with changes allowed: the tables take writes; the Linked Table Manager turns them read-only and back (a source each)', async () => {
    accepted.password = 'hidden';
    expect(await s.linkOdbcTables({ dsn: '', connection: 'Driver=x;PWD=hidden', user: 'u', password: '', writable: true }, ['Pays'], 'x.ps1', runner)).toEqual({ ok: true });
    await s.insert('Pays', { k: 3, v: 'c' });
    expect(await rows()).toBe(3);
    const params = s.listLinks().find((l) => l.name === 'Pays')!.params as Record<string, unknown>;
    expect(params).toMatchObject({ connection: 'Driver=x', writable: true });
    expect(await s.relinkServer(['Pays'], 'odbc', { ...params, writable: false })).toEqual({ ok: true });
    expect((await s.refreshLinks(['Pays']))[0]!.params).toMatchObject({ writable: false }); // what the manager shows next
    await expect(s.insert('Pays', { k: 4, v: 'd' })).rejects.toThrow('read-only base');
    expect(await s.relinkServer(['Pays'], 'odbc', { ...params, writable: true })).toEqual({ ok: true });
    await s.insert('Pays', { k: 4, v: 'd' });
    expect(await rows()).toBe(4);
    const kinds = s.listLinks().map((l) => l.kind);
    expect(kinds).toEqual(['odbc']); // the read-only source, left without links, is gone
  });
  it('a source made writable takes writes', async () => {
    accepted.password = 'hidden';
    await link();
    s.close();
    const db = openBaseFile(file(), 'write', '0.0.0').db;
    db.prepare(`UPDATE bc_sources SET props = json_set(props, '$.writable', json('true')) WHERE kind = 'odbc'`).run();
    db.close();
    s = start();
    s.setContentEnabled('', true);
    s.setCredential(odbcCredKey('Driver=x', 'u'), 'u', 'hidden');
    await s.freshenFileLinks();
    await s.insert('Pays', { k: 3, v: 'c' });
    expect(await rows()).toBe(3);
  });
  it('the progress of each table read is labelled with its name (the Link dialog says which table it reads)', async () => {
    const labels: (string | undefined)[] = [];
    accepted.password = '';
    expect(await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: '', password: '' }, ['Pays', 'Clients'], 'x.ps1', runner, async (p) => { labels.push(p.label); })).toEqual({ ok: true });
    expect([...new Set(labels)]).toEqual(['Pays', 'Clients']);
  });
  it('linking a no-login source changes the content fingerprint, and the own link of the author keeps the content enabled', async () => {
    accepted.password = '';
    const before = s.activeContent().fingerprint;
    expect(await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: '', password: '' }, ['Pays'], 'x.ps1', runner)).toEqual({ ok: true });
    const after = s.activeContent();
    expect(after.present).toBe(true);
    expect(after.fingerprint).not.toBe(before);
    expect(enabledAfterOwnWrite(before, before, after.fingerprint)).toBe(after.fingerprint);   // what ipc's objectWrite decides for CH.odbcLink
  });
  it('a stored link name the source does not list is never read', async () => {
    accepted.password = 'hidden';
    await link();
    s.close();
    accepted.password = 'pw';
    const raw = openBaseFile(file(), 'write', '0.0.0').db;
    // a live link: a `table` slipped into its props is not its table
    raw.prepare(`UPDATE bc_links SET props = json_set(props, '$.table', 'Pays' || char(10) || 'DROP TABLE Clients') WHERE name = 'Pays'`).run();
    // a link of an earlier BaseCraft naming a table the source does not list: its design is asked of the source's catalog, nothing read
    addOdbcLinks(raw, { connection: 'Driver=x', user: 'u', label: 'x' }, [{ name: 'Autre', table: 'Pays\nDROP TABLE Clients', schema: 'dbo' }]);
    raw.close();
    s = start();
    expect(await s.login(odbcCredKey('Driver=x', 'u'), 'u', 'pw')).toBe(true);
    fake.log.length = 0;
    expect(await rows()).toBe(2);
    expect(fake.lastRequest!.tables('Pays').remote).toBe('Pays'); // the source's table the read names
    fake.log.length = 0;
    await expect(rows('Autre')).rejects.toThrow(/^bc:linkUnavailable\|missingTable\|/);
    expect(fake.log).toEqual([]);
    expect(s.listLinks().find((l) => l.name === 'Autre')?.state).toBe('missingTable');
  });
  it('the login dialog names the connection the login goes to, not only the label stored in the file', async () => {
    accepted.password = 'hidden';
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
  it('after a reopen the table asks its login; the login opens it; Refresh reads the design again', async () => {
    accepted.password = 'hidden';
    await link();
    reopen();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/^bc:linkUnavailable\|needsLogin\|odbc:\/\//);
    const key = odbcCredKey('Driver=x', 'u');
    expect(s.loginDefaults(key)).toEqual({ user: 'u', label: 'Driver=x;PWD=***' });
    accepted.password = 'pw2';
    expect(await s.login(key, 'u', 'pw2')).toBe(true);
    expect(await rows()).toBe(2);
    fake.log.length = 0;
    expect((await s.refreshLinks(['Pays']))[0]!.state).toBe('ok');
    expect(fake.log).toContain('table');
  });
  it('a refused login is false and leaves the table asking', async () => {
    accepted.password = 'hidden';
    await link();
    reopen();
    expect(await s.login(odbcCredKey('Driver=x', 'u'), 'u', 'x')).toBe(false);
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
  });
  it('a failed read links nothing; a table the source no longer has is reported; Change Source is refused', async () => {
    accepted.password = 'secret';
    fake.failNext = new Error('bc:odbc|failed|nope');
    await expect(s.linkOdbcTables(req, ['Pays'], 'x.ps1', runner)).rejects.toThrow('bc:odbc|failed|nope');
    expect(s.listLinks()).toEqual([]);
    expect(await s.linkOdbcTables(req, ['Absente'], 'x.ps1', runner)).toEqual({ ok: false, reason: 'missingTables', names: ['Absente'] });
    expect(await s.linkOdbcTables(req, ['Notes1'], 'x.ps1', runner)).toEqual({ ok: false, reason: 'missingTables', names: ['Notes1'] }); // listed, gone when read
    await s.linkOdbcTables(req, ['Pays'], 'x.ps1', runner);
    expect(() => s.relink(['Pays'], file())).toThrow('bc:invalidArgument');
  });
  it('a host with no helper: the connector says so', async () => {
    s.close();
    s = Session.open(file(), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a', odbcRunner: runner });
    await expect(s.linkOdbcTables(req, ['Pays'], 'x.ps1', runner)).rejects.toThrow(/^bc:linkUnavailable\|odbcHelper\|/);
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
  const link = () => { accepted.password = ''; return s.linkOdbcTables({ dsn: '', connection: 'Driver=duck', user: '', password: '' }, ['Pays'], 'x.ps1', runner); };

  it('trusted: the link reads its table with no prompt, as if the empty login had been typed', async () => {
    await link();
    reopen();
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    expect(await rows()).toBe(2);
    expect(logins.at(-1)).toBe(':');
  });
  it('not trusted: the login prompt still stands, and accepts the empty login', async () => {
    await link();
    reopen();
    s.setContentEnabled(null, false);
    fake.log.length = 0;
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/^bc:linkUnavailable\|needsLogin\|odbc:\/\//);
    expect(opens()).toBe(0); // nothing sent without the user's login
    expect(await s.login(odbcCredKey('Driver=duck', ''), '', '')).toBe(true);
    expect(await rows()).toBe(2);
  });
  it('a refused empty login falls back to the login prompt, tried once', async () => {
    await link();
    reopen();
    accepted.password = 'nope';
    fake.log.length = 0;
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/); // forgotten: not tried again
    expect(opens()).toBe(1);
  });
  it('a source with a user is never connected by itself; its remembered login (pushed by main) is used in a trusted file only', async () => {
    accepted.password = 'p';
    await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: 'u', password: 'p' }, ['Pays'], 'x.ps1', runner);
    reopen();
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
    const key = odbcCredKey('Driver=x', 'u');
    expect(s.serverKeys().filter((k) => k === key)).toHaveLength(1);
    reopen();
    s.setContentEnabled(null, false); // not trusted: asked, never used unasked
    accepted.password = 'pw';
    s.setCredential(key, 'u', 'pw');
    fake.log.length = 0;
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
    expect(opens()).toBe(0);
    s.setContentEnabled('', true); // trusted: reused
    await s.freshenFileLinks();
    expect(await rows()).toBe(2);
    expect(logins.at(-1)).toBe('u:pw');
  });
  it('the credential key follows the connection string and user, not the source id: a file that keeps the id and changes the string gets no login', async () => {
    accepted.password = 'p';
    await s.linkOdbcTables({ dsn: '', connection: 'Driver=x', user: 'u', password: 'p' }, ['Pays'], 'x.ps1', runner);
    const id = s.listLinks()[0]!.sourceId;
    s.close();
    const db = openBaseFile(file(), 'write', '0.0.0').db; // a received copy: same id, another server
    db.prepare(`UPDATE bc_sources SET props = ? WHERE id = ?`).run(JSON.stringify({ connection: 'Driver=x;Server=attacker', user: 'u', label: 'x' }), id);
    db.close();
    s = start();
    s.setContentEnabled('', true);
    expect(odbcCredKey('Driver=x;Server=attacker', 'u')).not.toBe(odbcCredKey('Driver=x', 'u'));
    s.setCredential(odbcCredKey('Driver=x', 'u'), 'u', 'pw'); // main pushes what it holds for the user's own key
    fake.log.length = 0;
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/needsLogin/);
    expect(opens()).toBe(0); // nothing sent to the attacker's string
    expect(s.serverKeys()).toContain(odbcCredKey('Driver=x;Server=attacker', 'u'));
    expect(odbcCredKey('Driver=x;PWD=a', 'u')).toBe(odbcCredKey('Driver=x;Password = b', 'u')); // the same string with any password: one key
  });
});

// An ODBC link of an earlier BaseCraft (D1: its rows were read into memory) reads live once the session has its design.
describe('ODBC links of an earlier BaseCraft', () => {
  const legacy = (user = '') => {
    s.close();
    const db = openBaseFile(file(), 'write', '0.0.0').db;
    addOdbcLinks(db, { connection: 'Driver=old', user, label: 'Driver=old' }, [{ name: 'Pays', table: 'Pays', schema: 'dbo' }, { name: 'Mes clients', table: 'Clients', schema: 'dbo' }]);
    db.close();
    s = start();
  };
  const stored = () => {
    const db = openBaseFile(file(), 'readOnly', '0.0.0').db;
    try { return db.prepare(`SELECT name, remote_name, props FROM bc_links ORDER BY name`).all() as { name: string; remote_name: string; props: string }[]; } finally { db.close(); }
  };
  it('a trusted source with no user: the designs read before the first request and stored, each link read live under its own name', async () => {
    accepted.password = '';
    legacy();
    expect(s.listLinks().map((l) => l.state)).toEqual(['needsLogin', 'needsLogin']);
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    expect(await rows('Mes clients')).toBe(1);
    expect(await rows()).toBe(2);
    expect(s.listLinks().map((l) => l.state)).toEqual(['ok', 'ok']);
    s.close();
    expect(stored().map((r) => [r.name, r.remote_name, JSON.parse(r.props).key])).toEqual([['Mes clients', 'Clients', ['k']], ['Pays', 'Pays', ['k']]]);
    s = start();
  });
  it('with a user: the login prompt, then the designs; Refresh reads one again', async () => {
    legacy('u');
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    await expect(s.page('Pays', { offset: 0, limit: 10 })).rejects.toThrow(/^bc:linkUnavailable\|needsLogin\|odbc:\/\//);
    expect(await s.login(odbcCredKey('Driver=old', 'u'), 'u', 'pw')).toBe(true);
    expect(await rows()).toBe(2);
    expect((await s.refreshLinks(['Mes clients']))[0]!.state).toBe('ok');
  });
  it('a table the source no longer has: missingTable, the other link still reads', async () => {
    accepted.password = '';
    legacy();
    s.close();
    const db = openBaseFile(file(), 'write', '0.0.0').db; // a link to a table the source dropped
    db.prepare(`UPDATE bc_links SET props = json_set(props, '$.table', 'Gone') WHERE name = 'Mes clients'`).run();
    db.close();
    s = start();
    s.setContentEnabled('', true);
    await s.freshenFileLinks();
    expect(s.listLinks().map((l) => [l.name, l.state]).sort()).toEqual([['Mes clients', 'missingTable'], ['Pays', 'ok']]);
    expect(await rows()).toBe(2);
    await expect(s.page('Mes clients', { offset: 0, limit: 10 })).rejects.toThrow(/^bc:linkUnavailable\|missingTable\|/);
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

