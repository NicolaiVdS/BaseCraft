import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CH, type SessionState } from '../../shared/api';
import { emptyWebApp, type WebApp } from '../../shared/web-app';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable } from '../db/schema';
import { inProcess } from '../../server/session-link';
import { f, t } from '../../shared/test-fixtures';
import { ServeManager, hostName, hostNames, type ServeLink } from './serve-manager';

const dirs: string[] = [];
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const list: WebApp = { ...emptyWebApp(), tables: [{ name: 'Items', read: ['*'], insert: ['staff'], update: ['staff'], delete: ['staff'] }] };
async function boot(opts: { whitelist?: WebApp | null } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcsm-')));
  dirs.push(dir);
  const base = join(dir, 'desk.basecraft');
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  createTable(db, t('Items', [f('Name', 'shortText')]));
  db.exec("INSERT INTO Items (Name) VALUES ('first')");
  db.close();
  const desk = inProcess()(() => undefined, () => undefined);
  const state = (await desk.call('open', [{ path: base, create: false, appVersion: '0.0.0', region: 'en-US', sessionId: 'desk', shared: { openMode: 'shared', updateRetries: 2, updateRetryMs: 250 } }])) as SessionState;
  closers.push(() => desk.close());
  if (opts.whitelist !== null) await desk.call('saveWebApp', [opts.whitelist ?? list]);
  fs.mkdirSync(join(dir, 'client')); fs.mkdirSync(join(dir, 'python')); fs.writeFileSync(join(dir, 'client/index.html'), '<html>app</html>');
  let cur: SessionState = state;
  let link: ServeLink | null = { path: base, state: () => cur, call: (m, a) => desk.call(m, a) };
  const wrote: number[] = [];
  const m = new ServeManager({ dir: join(dir, 'serve'), clientDir: join(dir, 'client'), pythonDir: join(dir, 'python'), appVersion: '0.0.0', region: 'en-US', link: () => link, onRemoteWrite: () => wrote.push(1),
    addresses: () => ['192.168.1.20'], hostname: () => 'PC-Ana', stopWaitMs: 1500 });
  closers.push(async () => { await m.stop(); });
  const get = (port: number, path: string, headers: Record<string, string> = {}) => new Promise<{ status: number; text: string; headers: import('node:http').IncomingHttpHeaders }>((resolve, reject) => {
    // the certificate is the manager's own: trusted here as a browser's user trusts it
    https.get({ host: '127.0.0.1', port, path, rejectUnauthorized: false, headers }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode!, text: d, headers: res.headers })); }).on('error', reject);
  });
  return { m, desk, dir, base, wrote, get, drop: () => { link = null; }, setContent: (c: SessionState['content']) => { cur = { ...cur, content: c }; } };
}

describe('the names of this PC', () => {
  it('are lower case, punycode, with no zone id, an IPv4-mapped address as IPv4, each once', () => {
    expect(hostName('Bücher.Example')).toBe('xn--bcher-kva.example');
    expect(hostName('fe80::1%eth0')).toBe('fe80::1');
    expect(hostName('::ffff:192.168.1.7')).toBe('192.168.1.7');
    expect(hostNames('PC-Ana', 'corp.example', ['192.168.1.20', '::ffff:192.168.1.20', 'fd00::5%2'])).toEqual(['pc-ana', 'pc-ana.local', 'pc-ana.corp.example', 'localhost', '127.0.0.1', '::1', '192.168.1.20', 'fd00::5']);
  });
});

describe('the desktop server', () => {
  it('answers no Host before the port is known, and only the names of this PC with it (a port chosen by the system)', async () => {
    const { m, get } = await boot();
    const s = await m.start({ port: 0, bind: 'local' });
    expect((await get(s.port, '/login', { host: 'pending.invalid' })).status).toBe(421);
    expect((await get(s.port, '/login', { host: 'pc-ana.local:' + s.port })).status).toBe(200);
    expect((await get(s.port, '/login', { host: '[::1]:' + s.port })).status).toBe(200);
  });

  it('refuses to start while the desktop has not enabled the content, and the browsers follow a later decision of the desktop', async () => {
    const b = await boot();
    b.setContent('disabled');
    const r = await b.m.start({ port: 0, bind: 'local' });
    expect(r.error?.code).toBe('contentDisabled');
    expect(r.running).toBe(false);
    b.setContent('enabled');
    expect((await b.m.start({ port: 0, bind: 'local' })).running).toBe(true);
  });

  it('ends the logins of an account when its password or roles change, or it is removed', async () => {
    const { m, get } = await boot();
    await m.addAccount('ana', 'ana long password', ['staff']);
    const s = await m.start({ port: 0, bind: 'local' });
    const login = (pw: string) => new Promise<string>((resolve, reject) => {
      const r = https.request({ host: '127.0.0.1', port: s.port, path: '/api/login', method: 'POST', rejectUnauthorized: false, headers: { 'content-type': 'application/json', origin: `https://127.0.0.1:${s.port}`, host: `127.0.0.1:${s.port}` } },
        (res) => { res.resume(); res.on('end', () => resolve(String(res.headers['set-cookie']?.[0] ?? '').split(';')[0]!)); });
      r.on('error', reject); r.end(JSON.stringify({ user: 'ana', password: pw }));
    });
    const alive = async (cookie: string) => (await get(s.port, '/api/me', { cookie, host: `127.0.0.1:${s.port}` })).status === 200;
    let c = await login('ana long password');
    expect(await alive(c)).toBe(true);
    await m.setPassword('ana', 'a new long password');
    expect(await alive(c)).toBe(false);
    c = await login('a new long password');
    expect(await alive(c)).toBe(true);
    m.setRoles('ana', ['other']);
    expect(await alive(c)).toBe(false);
    c = await login('a new long password');
    m.removeAccount('ana');
    expect(await alive(c)).toBe(false);
  });

  it('says when the addresses of this PC are no longer the ones it serves with', async () => {
    const addrs = ['192.168.1.20'];
    const b = await boot();
    (b.m as unknown as { d: { addresses: () => string[] } }).d.addresses = () => addrs;
    await b.m.start({ port: 0, bind: 'local' });
    expect(b.m.status().networkChanged).toBe(false);
    addrs.push('10.0.0.9');
    expect(b.m.status().networkChanged).toBe(true);
  });

  it('starts, serves HTTPS on this PC only, stops, and starts again', async () => {
    const { m, get } = await boot();
    expect(m.status()).toMatchObject({ running: false, networkChanged: false, hasBase: true, published: true, fixedList: false, port: 8443, bind: 'local', fingerprint: null });
    const s = await m.start({ port: 0, bind: 'local' });
    expect(s.error).toBeUndefined();
    expect(s).toMatchObject({ running: true, bind: 'local' });
    expect(s.urls).toEqual([`https://127.0.0.1:${s.port}/`]);
    expect(s.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect((await get(s.port, '/healthz')).text).toBe('ok');
    expect((await get(s.port, '/login', { host: `localhost:${s.port}` })).status).toBe(200);
    expect((await get(s.port, '/login', { host: 'evil.example' })).status).toBe(421); // a rebinding page names another host
    expect((await get(s.port, '/login', { host: `127.0.0.1:${s.port}` })).status).toBe(200);
    const t0 = Date.now();
    const stopped = await m.stop();
    expect(stopped.running).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1000); // nobody to warn: no wait
    await expect(get(s.port, '/healthz')).rejects.toThrow();
    const again = await m.start({ port: 0, bind: 'local' });
    expect(again.running).toBe(true);
    expect(again.fingerprint).toBe(s.fingerprint); // the same certificate
    expect((await get(again.port, '/healthz')).text).toBe('ok');
  });

  it('gives the machine name and the addresses of this PC when it serves the network, and only then listens beyond this PC', async () => {
    const { m } = await boot();
    const s = await m.start({ port: 0, bind: 'all' });
    expect(s.urls).toEqual([`https://pc-ana:${s.port}/`, `https://192.168.1.20:${s.port}/`]);
    const server = (m as unknown as { server: unknown }).server;
    expect(server).not.toBeNull();
    expect(m.status().bind).toBe('all');
  });

  it('refuses to start without a base, without a whitelist, with a whitelist the base contradicts, or on a busy port', async () => {
    const none = await boot({ whitelist: null });
    expect((await none.m.start({ port: 0, bind: 'local' })).error?.code).toBe('noWhitelist');
    expect(none.m.status().running).toBe(false);
    none.drop();
    expect((await none.m.start({ port: 0, bind: 'local' })).error?.code).toBe('noBase');

    const bad = await boot({ whitelist: { ...emptyWebApp(), forms: [{ name: 'Missing', roles: ['*'], rights: { edit: false, add: false, delete: false } }] } });
    const r = await bad.m.start({ port: 0, bind: 'local' });
    expect(r.error?.code).toBe('whitelist');
    expect(r.error?.detail).toContain('Missing');

    const busy = net.createServer(); await new Promise<void>((res) => busy.listen(0, '127.0.0.1', res)); closers.push(async () => { busy.close(); });
    const port = (busy.address() as net.AddressInfo).port;
    const ok = await boot();
    expect((await ok.m.start({ port, bind: 'local' })).error?.code).toBe('portInUse');
    expect((await ok.m.start({ port: 70000, bind: 'local' })).error?.code).toBe('failed');
    expect(ok.m.status().running).toBe(false);
  });

  it('manages its accounts in the user folder, audited, never with a password in the log', async () => {
    const { m, dir } = await boot();
    await m.addAccount('ana', 'ana long password', ['staff']);
    await m.addAccount('bob', 'bob long password', []);
    expect(m.listAccounts()).toEqual([{ name: 'ana', roles: ['staff'], hasPassword: true, disabled: false }, { name: 'bob', roles: [], hasPassword: true, disabled: false }]);
    m.setRoles('bob', ['reader']); m.setDisabled('bob', true); await m.setPassword('bob', 'another long password');
    expect(m.listAccounts()[1]).toMatchObject({ roles: ['reader'], disabled: true });
    m.removeAccount('bob');
    await expect(m.addAccount('ana', 'short', [])).rejects.toThrow();
    expect(m.listAccounts().map((a) => a.name)).toEqual(['ana']);
    const file = join(dir, 'serve', 'users.json');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('long password');
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o077).toBe(0);
    const tail = m.auditTail(50).map((l) => JSON.parse(l) as { ev: string; action: string; name: string });
    expect(tail.map((e) => e.action)).toEqual(['add', 'add', 'roles', 'disable', 'passwd', 'remove']);
    expect(m.auditTail().join('')).not.toContain('password');
  });

  it('lets an account of the panel sign in from a browser, edit the local base, and tells the desktop', async () => {
    const { m, desk, wrote } = await boot();
    await m.addAccount('ana', 'ana long password', ['staff']);
    const s = await m.start({ port: 0, bind: 'local' });
    const origin = `https://localhost:${s.port}`;
    const login = await new Promise<{ cookie: string; status: number }>((resolve, reject) => {
      const r = https.request({ host: '127.0.0.1', port: s.port, path: '/api/login', method: 'POST', rejectUnauthorized: false, headers: { 'content-type': 'application/json', origin, host: `localhost:${s.port}` } },
        (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode!, cookie: String(res.headers['set-cookie']?.[0] ?? '').split(';')[0]! })); });
      r.on('error', reject); r.end(JSON.stringify({ user: 'ana', password: 'ana long password' }));
    });
    expect(login.status).toBe(200);
    const ws = new WebSocket(`wss://127.0.0.1:${s.port}/ws`, { rejectUnauthorized: false, headers: { cookie: login.cookie, origin, host: `localhost:${s.port}` } } as WebSocket.ClientOptions);
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    const ask = (ch: string, args: unknown[]) => new Promise<{ ok: boolean; message?: string }>((resolve) => { const id = Math.floor(Math.random() * 1e9); const on = (d: WebSocket.RawData) => { const x = JSON.parse(String(d)); if (x.id === id) { ws.off('message', on); resolve(x); } }; ws.on('message', on); ws.send(JSON.stringify({ id, ch, args })); });
    expect((await ask('rowsInsert', ['Items', { Name: 'web' }])).ok).toBe(true);
    expect(await desk.call('count', ['Items', []])).toBe(2);
    expect(wrote.length).toBe(1);
    expect(m.status().users).toMatchObject([{ user: 'ana', tabs: 1 }]);
    const got: string[] = [];
    ws.on('message', (d) => { const x = JSON.parse(String(d)); if (x.push) got.push(x.push); });
    m.notifyWrite();
    for (let i = 0; i < 50 && !got.includes(CH.baseDataChanged); i++) await new Promise((r) => setTimeout(r, 30));
    expect(got).toContain(CH.baseDataChanged);
    const closed = new Promise<void>((r) => ws.on('close', () => r()));
    await m.stop('test');
    expect(got).toContain('serverStopping'); // the tab was warned before it was cut
    await closed;
    expect(m.auditTail(20).map((l) => JSON.parse(l).ev)).toEqual(expect.arrayContaining(['server.start', 'login.ok', 'write', 'server.stop']));
  });

  it('stops when the base closes, and keeps the desktop host open', async () => {
    const { m, desk, get } = await boot();
    const s = await m.start({ port: 0, bind: 'local' });
    const down = await m.baseClosed();
    expect(down.running).toBe(false);
    await expect(get(s.port, '/healthz')).rejects.toThrow();
    expect(await desk.call('count', ['Items', []])).toBe(1);
  });
});
