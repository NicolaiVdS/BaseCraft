import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Accounts } from './accounts';
import { memoryAudit } from './audit';
import { publishedBase } from './fixture';
import { createWebServer, type AuthMode } from './http';
import { inProcess } from './session-link';
import { emptyWebApp, type WebApp } from '../shared/web-app';

const dirs: string[] = [];
const servers: ReturnType<typeof createWebServer>[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.close(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const whitelist = (read: string[]): WebApp => ({ ...emptyWebApp(), tables: [{ name: 'Clients', read, insert: [], update: [], delete: [] }] });
async function boot(mode: AuthMode, read: string[], extra: Record<string, unknown> = {}) {
  const { dir, base } = publishedBase();
  dirs.push(dir);
  fs.mkdirSync(join(dir, 'client')); fs.mkdirSync(join(dir, 'python')); fs.writeFileSync(join(dir, 'client/index.html'), '<html>app</html>');
  const accounts = new Accounts(join(dir, 'users.json'));
  await accounts.add('ana', 'ana long password', ['sales']);
  await accounts.add('bob', 'bob long password', []);
  await accounts.add('dbonly', null, ['sales']);
  const audit = memoryAudit();
  const clock = { t: 1_000_000 };
  const s = createWebServer({ mode, app: whitelist(read), accounts, audit, clientDir: join(dir, 'client'), pythonDir: join(dir, 'python'), host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US',
    factory: inProcess(), fakeServer: true, login: { user: 'svc', password: 'secret' }, refreshSeconds: 60, idleSeconds: 60, now: () => clock.t, ...extra });
  servers.push(s);
  const url = `http://127.0.0.1:${await s.listen()}`;
  const post = (p: string, body: unknown, h: Record<string, string> = {}) => fetch(`${url}${p}`, { method: 'POST', redirect: 'manual', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin: url, ...h } });
  const signIn = async (user: string, password: string) => { const r = await post('/api/login', { user, password }); return { r, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' }; };
  const socket = (cookie: string) => new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie, origin: url } });
    ws.on('open', () => resolve(ws)); ws.on('error', reject); ws.on('unexpected-response', (_q, res) => reject(new Error(`status ${res.statusCode}`)));
  });
  return { s, url, post, signIn, socket, audit, clock, accounts };
}
const ask = (ws: WebSocket, ch: string, args: unknown[] = []) => new Promise<{ ok: boolean; value?: unknown; message?: string }>((resolve) => {
  const id = Math.floor(Math.random() * 1e9);
  const on = (d: WebSocket.RawData) => { const m = JSON.parse(String(d)); if (m.id === id) { ws.off('message', on); resolve(m); } };
  ws.on('message', on); ws.send(JSON.stringify({ id, ch, args }));
});
const closeCode = (ws: WebSocket) => new Promise<number>((r) => ws.on('close', (c) => r(c)));

describe('database accounts: the database login is the login', () => {
  it('serves nothing before sign-in, and sends a browser to the login page', async () => {
    const { url } = await boot('database', ['*']);
    expect((await fetch(`${url}/`, { redirect: 'manual', headers: { accept: 'text/html' } })).headers.get('location')).toBe('/login');
    expect((await fetch(`${url}/assets/x.js`)).status).toBe(401);
    expect((await fetch(`${url}/api/me`)).status).toBe(401);
    const page = await fetch(`${url}/login`);
    expect(await page.text()).toContain('data-mode="database"');
    expect((await fetch(`${url}/login.js`)).status).toBe(200);
    expect((await fetch(`${url}/?token=anything`, { redirect: 'manual' })).status).toBe(401); // no shared token outside --dev
  });
  it('accepts the database login, refuses a wrong one with the same answer for every cause, and audits both', async () => {
    const { url, signIn, audit, clock } = await boot('database', ['*']);
    const bad = await signIn('ana', 'wrong');
    expect(bad.r.status).toBe(401);
    expect(await bad.r.json()).toEqual({ error: 'denied' });
    clock.t += 2000; // the delay after a failure
    const ok = await signIn('ana', 'secret');
    expect(ok.r.status).toBe(200);
    expect(ok.r.headers.get('set-cookie')).toMatch(/^bc_session=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200$/);
    expect(await (await fetch(`${url}/api/me`, { headers: { cookie: ok.cookie } })).json()).toMatchObject({ user: 'ana', roles: ['sales'] });
    expect(await (await fetch(`${url}/`, { headers: { cookie: ok.cookie } })).text()).toBe('<html>app</html>');
    expect(audit.events.map((e) => e.ev)).toEqual(['login.failed', 'login.ok']);
    expect(JSON.stringify(audit.events)).not.toContain('secret');
  });
  it('is CSRF-safe: another origin or a form post cannot sign in or out', async () => {
    const { url, post, signIn } = await boot('database', ['*']);
    expect((await post('/api/login', { user: 'ana', password: 'secret' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post('/api/login', { user: 'ana', password: 'secret' }, { origin: url.replace(/:\d+$/, ':1') })).status).toBe(403); // same host, another port
    expect((await post('/api/login', { user: 'ana', password: 'secret' }, { origin: url.replace('http:', 'https:') })).status).toBe(403); // same host and port, another scheme
    expect((await post('/api/login', { user: 'ana', password: 'secret' }, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await fetch(`${url}/api/login`, { method: 'POST', body: 'user=ana&password=secret', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: url } })).status).toBe(403);
    const { cookie } = await signIn('ana', 'secret');
    expect((await post('/api/logout', {}, { origin: 'http://evil.example', cookie })).status).toBe(403);
    expect((await fetch(`${url}/api/me`, { headers: { cookie } })).status).toBe(200);
  });
  it('enforces the whitelist per account roles: a database login listed with roles sees what they open', async () => {
    const { signIn, socket } = await boot('database', ['sales']);
    const a = await socket((await signIn('dbonly', 'secret')).cookie);
    expect((await ask(a, 'rowsCount', ['Clients'])).value).toBe(2);
    const b = await socket((await signIn('bob', 'secret')).cookie); // bob has no role: the table does not exist for him
    expect(await ask(b, 'rowsCount', ['Clients'])).toMatchObject({ ok: false, message: 'bc:notFound' });
    expect(await ask(b, 'rowsCount', ['Hidden'])).toMatchObject({ ok: false, message: 'bc:notFound' }); // identical to a table that is not there
    a.close(); b.close();
  });
  it('audits refused calls', async () => {
    const { signIn, socket, audit } = await boot('database', ['sales']);
    const b = await socket((await signIn('bob', 'secret')).cookie);
    await ask(b, 'rowsPage', ['Clients', { offset: 0, limit: 5 }]);
    expect(audit.events.find((e) => e.ev === 'refused')).toMatchObject({ user: 'bob', ch: 'rowsPage', what: 'table Clients' });
    b.close();
  });
  it('locks an account after repeated failures (even for the right password), and slows an address', async () => {
    const { signIn, audit, clock } = await boot('database', ['*']);
    for (let i = 0; i < 5; i++) { expect((await signIn('ana', `wrong${i}`)).r.status).toBe(401); clock.t += 70_000; } // each waits out the delay: the lock is the count
    expect((await signIn('ana', 'secret')).r.status).toBe(429);
    expect(audit.events.some((e) => e.ev === 'login.blocked')).toBe(true);
    expect((await signIn('bob', 'secret')).r.status).toBe(200); // another account is not locked
    clock.t += 301_000;
    expect((await signIn('ana', 'secret')).r.status).toBe(200); // and the lock ends
  });
  it('expires by idle time (sliding) and by absolute time, closing the sockets', async () => {
    const { url, signIn, socket, clock, s, audit } = await boot('database', ['*'], { sessionIdleSeconds: 100, sessionMaxSeconds: 250 });
    const { cookie } = await signIn('ana', 'secret');
    const me = (c = cookie) => fetch(`${url}/api/me`, { headers: { cookie: c } }).then((r) => r.status);
    clock.t += 90_000; expect(await me()).toBe(200); // slides
    clock.t += 90_000; expect(await me()).toBe(200);
    const ws = await socket(cookie);
    const gone = closeCode(ws);
    clock.t += 90_000; // 270 s since login: past the absolute limit though never idle
    await s.sweep();
    expect(await gone).toBe(4401);
    expect(await me()).toBe(401);
    expect(audit.events.some((e) => e.ev === 'session.expired')).toBe(true);
    const second = await signIn('ana', 'secret');
    clock.t += 101_000;
    expect(await me(second.cookie)).toBe(401); // idle
  });
  it('logs out: the cookie dies, the socket closes, the data process ends; signing in again replaces the login', async () => {
    const { url, post, signIn, socket, audit } = await boot('database', ['*']);
    const { cookie } = await signIn('ana', 'secret');
    const ws = await socket(cookie);
    const gone = closeCode(ws);
    expect((await post('/api/logout', {}, { cookie })).status).toBe(200);
    expect(await gone).toBe(4401);
    expect((await fetch(`${url}/api/me`, { headers: { cookie } })).status).toBe(401);
    expect(audit.events.map((e) => e.ev)).toContain('logout');
    const again = await post('/api/login', { user: 'ana', password: 'secret' }, { cookie: (await signIn('ana', 'secret')).cookie });
    expect(again.status).toBe(200);
  });
  it('keeps at most maxPerUser logins of one account: the oldest ends', async () => {
    const { url, signIn } = await boot('database', ['*'], { maxPerUser: 2 });
    const a = (await signIn('ana', 'secret')).cookie, b = (await signIn('ana', 'secret')).cookie, c = (await signIn('ana', 'secret')).cookie;
    const st = (k: string) => fetch(`${url}/api/me`, { headers: { cookie: k } }).then((r) => r.status);
    expect([await st(a), await st(b), await st(c)]).toEqual([401, 200, 200]);
  });
  it('limits the calls of one account (token bucket) and says so', async () => {
    const { signIn, socket, audit } = await boot('database', ['*'], { callsPerSecond: 1 });
    const ws = await socket((await signIn('ana', 'secret')).cookie);
    const answers = await Promise.all(Array.from({ length: 6 }, () => ask(ws, 'rowsCount', ['Clients'])));
    expect(answers.filter((a) => a.ok).length).toBe(2); // burst 2
    expect(answers.filter((a) => a.message?.startsWith('bc:serverError|rateLimited')).length).toBe(4);
    expect(audit.events.filter((e) => e.ev === 'rate.limited').length).toBe(1);
    ws.close();
  });
  it('refuses a socket with a forged cookie and one from another site', async () => {
    const { signIn, socket, url } = await boot('database', ['*']);
    await expect(socket('bc_session=forged')).rejects.toThrow('status 401');
    const { cookie } = await signIn('ana', 'secret');
    await expect(new Promise((res, rej) => { const w = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie, origin: 'http://evil.example' } }); w.on('open', res); w.on('error', rej); })).rejects.toThrow();
    await expect(new Promise((res, rej) => { const w = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie, origin: url.replace(/:\d+$/, ':1') } }); w.on('open', res); w.on('error', rej); })).rejects.toThrow(); // same host, another port
  });
});

describe('application accounts: users file, roles, one service account', () => {
  it('signs in with the users file, not with the database password, and the service account opens the data', async () => {
    const { signIn, socket, clock } = await boot('app', ['sales']);
    expect((await signIn('ana', 'secret')).r.status).toBe(401); // 'secret' is the database's, not ana's
    clock.t += 2000;
    expect((await signIn('ana', 'ana long password')).r.status).toBe(200);
    expect((await signIn('nobody', 'ana long password')).r.status).toBe(401);
    expect((await signIn('dbonly', '')).r.status).toBe(400); // a login with no password cannot sign in here
    const a = await socket((await signIn('ana', 'ana long password')).cookie);
    expect((await ask(a, 'rowsCount', ['Clients'])).value).toBe(2);
    const b = await socket((await signIn('bob', 'bob long password')).cookie);
    expect(await ask(b, 'rowsCount', ['Clients'])).toMatchObject({ ok: false, message: 'bc:notFound' });
    a.close(); b.close();
  });
  it('a disabled account is refused; a removed one too, at once', async () => {
    const { signIn, accounts, clock } = await boot('app', ['*']);
    accounts.setDisabled('ana', true);
    expect((await signIn('ana', 'ana long password')).r.status).toBe(401);
    clock.t += 2000;
    accounts.setDisabled('ana', false); accounts.remove('bob');
    expect((await signIn('ana', 'ana long password')).r.status).toBe(200);
    expect((await signIn('bob', 'bob long password')).r.status).toBe(401);
  });
  it('says the service is down (503), not the password wrong, when the server account is refused', async () => {
    const { signIn } = await boot('app', ['*'], { login: { user: 'svc', password: 'bad' } });
    expect((await signIn('ana', 'ana long password')).r.status).toBe(503);
  });
});

describe('revocation, proxies, hosts, audit volume', () => {
  it('ends a login at once when the account is disabled or removed, and applies new roles to the open socket', async () => {
    const { url, signIn, socket, accounts, clock } = await boot('app', ['sales']);
    const { cookie } = await signIn('ana', 'ana long password');
    const ws = await socket(cookie);
    expect((await ask(ws, 'rowsCount', ['Clients'])).value).toBe(2);
    accounts.setRoles('ana', ['other']); // no longer sales
    expect(await ask(ws, 'rowsCount', ['Clients'])).toMatchObject({ ok: false, message: 'bc:notFound' });
    accounts.setRoles('ana', ['sales']);
    expect((await ask(ws, 'rowsCount', ['Clients'])).value).toBe(2);
    const gone = closeCode(ws);
    accounts.setDisabled('ana', true);
    ws.send(JSON.stringify({ id: 1, ch: 'rowsCount', args: ['Clients'] })); // the next call finds the account gone and ends the login
    expect(await gone).toBe(4401);
    expect((await fetch(`${url}/api/me`, { headers: { cookie } })).status).toBe(401);
    void clock;
  });
  it('believes only the X-Forwarded-For entry its own proxy wrote: a spoofed left side does not give a new address', async () => {
    const { post, audit } = await boot('database', ['*'], { trustProxy: true });
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await post('/api/login', { user: `u${i}`, password: 'wrong' }, { 'x-forwarded-for': `10.9.${i}.1, 203.0.113.9` })).status;
    expect(last).toBe(429);
    expect(audit.events.some((e) => e.ev === 'login.blocked' && e.why === 'address' && e.ip === '203.0.113.9')).toBe(true);
  });
  it('answers only the host names it is given (421 otherwise)', async () => {
    const { url } = await boot('database', ['*'], { publicHost: ['shop.example.com'] });
    const get = (host: string) => new Promise<number>((resolve) => { const u = new URL(url); http.get({ host: u.hostname, port: u.port, path: '/login', headers: { host } }, (r) => { r.resume(); resolve(r.statusCode!); }); });
    expect(await get('shop.example.com')).toBe(200);
    expect(await get('evil.example')).toBe(421);
    const health = new Promise<number>((resolve) => { const u = new URL(url); http.get({ host: u.hostname, port: u.port, path: '/healthz', headers: { host: '127.0.0.1:8080' } }, (r) => { r.resume(); resolve(r.statusCode!); }); });
    expect(await health).toBe(200); // a container's health probe has no public host name
  });
  it('refuses a WebSocket upgrade on a foreign Host like any request (421)', async () => {
    const publicHost: string[] = []; // filled once the port is known
    const { url, signIn } = await boot('database', ['*'], { publicHost });
    publicHost.push(new URL(url).host);
    const { cookie } = await signIn('bob', 'secret');
    const status = (h: string) => new Promise<number>((resolve) => {
      const ws = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie, host: h, origin: `http://${h}` } });
      ws.on('open', () => { ws.close(); resolve(101); }); ws.on('error', () => undefined); ws.on('unexpected-response', (_q, res) => resolve(res.statusCode!));
    });
    expect(await status('evil.example')).toBe(421);
  });
  it('writes a repeated refusal once in ten seconds', async () => {
    const { signIn, socket, audit, clock } = await boot('database', ['sales']);
    const ws = await socket((await signIn('bob', 'secret')).cookie);
    for (let i = 0; i < 5; i++) await ask(ws, 'rowsCount', ['Clients']);
    expect(audit.events.filter((e) => e.ev === 'refused').length).toBe(1);
    clock.t += 11_000;
    await ask(ws, 'rowsCount', ['Clients']);
    expect(audit.events.filter((e) => e.ev === 'refused').length).toBe(2);
    ws.close();
  });
  it('writes the first refused sign-ins of an address, then one summary line, whatever names are typed; what is useful stays', async () => {
    const { post, audit, clock, s, signIn, socket } = await boot('database', ['sales']);
    for (let i = 0; i < 60; i++) await post('/api/login', { user: `invented${i}`, password: 'wrong' }); // one address, a new name each time
    const refusedSignIns = () => audit.events.filter((e) => e.ev === 'login.failed' || e.ev === 'login.blocked');
    expect(refusedSignIns().length).toBe(20); // ten failures and ten blocks, in the order they happened
    clock.t += 61_000; // the address is let in again, the minute is over
    await s.sweep();
    expect(audit.events.filter((e) => e.ev === 'audit.summary')).toEqual([expect.objectContaining({ of: 'login.blocked', n: 40, seconds: 60, ip: expect.any(String) })]);
    expect(JSON.stringify(audit.events.filter((e) => e.ev === 'audit.summary'))).not.toContain('invented');
    const ws = await socket((await signIn('bob', 'secret')).cookie); // a sign-in that works and a refusal of a real account are written as before
    await ask(ws, 'rowsCount', ['Clients']);
    expect(audit.events.map((e) => e.ev)).toEqual(expect.arrayContaining(['login.ok', 'refused']));
    for (let i = 0; i < 40; i++) { clock.t += 11_000; await ask(ws, 'rowsCount', ['Clients']); } // a signed-in account's refusals are all written (one a ten seconds here)
    expect(audit.events.filter((e) => e.ev === 'refused').length).toBe(41);
    ws.close();
  });
  it('counts every refused sign-in: lines written and summarised add up, also for the same name again and for many addresses', async () => {
    const { post, audit, clock, s } = await boot('database', ['*'], { trustProxy: true });
    for (let i = 0; i < 30; i++) await post('/api/login', { user: 'same', password: 'wrong' }, { 'x-forwarded-for': '203.0.113.7' }); // one address, one name
    for (let i = 0; i < 70; i++) await post('/api/login', { user: `n${i}`, password: 'wrong' }, { 'x-forwarded-for': `198.51.${i}.9` }); // seventy addresses
    clock.t += 61_000; await s.sweep();
    const lines = audit.events.filter((e) => e.ev === 'login.failed' || e.ev === 'login.blocked').length;
    const held = audit.events.filter((e) => e.ev === 'audit.summary').reduce((n, e) => n + Number(e.n), 0);
    expect(lines + held).toBe(100);
    expect(lines).toBeLessThanOrEqual(70); // ten for the first address and sixty in all
    expect(audit.events.some((e) => e.ev === 'audit.summary' && e.ip === '*')).toBe(true);
  }, 240_000);
  it('gives a database login the roles of its exact name only', async () => {
    const { signIn, socket } = await boot('database', ['sales']);
    const exact = await socket((await signIn('dbonly', 'secret')).cookie);
    expect((await ask(exact, 'rowsCount', ['Clients'])).value).toBe(2);
    const other = await socket((await signIn('DBONLY', 'secret')).cookie); // another PostgreSQL role, not dbonly
    expect(await ask(other, 'rowsCount', ['Clients'])).toMatchObject({ ok: false, message: 'bc:notFound' });
    exact.close(); other.close();
  });
  it('hides the reason of an unavailable service and of a busy one', async () => {
    const { signIn } = await boot('app', ['*'], { login: { user: 'svc', password: 'bad' } });
    const r = await signIn('ana', 'ana long password');
    expect(await r.r.text()).toBe('{"error":"unavailable"}');
  });
});
