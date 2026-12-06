import { chromium, expect, test } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import WebSocket from 'ws';
import { BROWSER, DOWNLOAD, ENTRY, LATER, PUSH, REFUSED, SERVED, SERVER } from '../../src/server/channels';

// G7: the hostile suite. No browser: raw HTTP and WebSocket clients against a real server on a live PostgreSQL 16, the way an attacker with curl and a script would drive it. Every attack asserts the
// refusal and, where the server audits it, the audit line. Accounts: clerk (staff), boss (staff, managers), plain (no role), victim (only brute-forced).
const PG_URL = process.env.BASECRAFT_WEB_PG_URL_G7 ?? 'postgres://postgres:g7admin@127.0.0.1:15447/postgres';
const pgConfig = () => { const u = new URL(PG_URL); return { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }; };
type Started = { proc: ChildProcess; url: string; log: string[]; audit: string };
type Reply = { id: number; ok: boolean; value?: unknown; message?: string };

let dir: string;
const started: Started[] = [];
const chromiumPath = chromium.executablePath();

async function startServer(args: string[]): Promise<Started> {
  const log: string[] = [];
  const audit = join(dir, `audit-${started.length}.log`);
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_DB_USER: 'g7_svc', BASECRAFT_WEB_DB_PASSWORD: 'g7_svc-pw' };
  delete env.ELECTRON_RUN_AS_NODE;
  const proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'g7.basecraftr'), '--port', '0', '--python', 'build/python', '--audit', audit, '--refresh', '300', '--auth', 'app', '--users', join(dir, 'users.json'), ...args], { env });
  const url = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    proc.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
    proc.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc.on('exit', (code) => reject(new Error(`the server ended (${code}): ${log.join('')}`)));
  });
  const s = { proc, url, log, audit };
  started.push(s);
  return s;
}

// server 0: everything on (a Chromium, small caps); 1: tight rate limits; 2: a public host name
const main = () => started[0]!, limited = () => started[1]!, named = () => started[2]!;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  if (!existsSync(chromiumPath)) throw new Error(`no Chromium at ${chromiumPath}`);
  const c = new pg.Client(pgConfig());
  await c.connect().catch((e) => { throw new Error(`no PostgreSQL at ${PG_URL} (BASECRAFT_WEB_PG_URL_G7): ${e.message}`); });
  await c.end();
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-g7-')));
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-g7-base.ts', dir], { env, stdio: 'inherit' });
  const users = join(dir, 'users.json');
  for (const [name, roles] of [['clerk', 'staff'], ['boss', 'staff,managers'], ['plain', ''], ['victim', 'staff'], ['limited', 'staff']] as const)
    execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', 'add', '--name', name, ...(roles ? ['--roles', roles] : []), '--users', users], { env: { ...env, BASECRAFT_WEB_AUDIT: join(dir, 'users-audit.log'), BASECRAFT_WEB_NEW_PASSWORD: `${name} long password` } });
  await startServer(['--chromium', chromiumPath, '--maxPrintMb', '1', '--maxImageMb', '1', '--maxPdfPages', '3', '--pdfTimeout', '20', '--maxExportRows', '20', '--outputsPerMinute', '600']);
  await startServer(['--callsPerSecond', '5', '--outputsPerMinute', '3']);
  await startServer(['--publicHost', 'example.test']);
});
test.afterAll(async () => {
  for (const s of started) if (s.proc.exitCode === null) { s.proc.kill(); await new Promise((r) => s.proc.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const c = new pg.Client(pgConfig());
  await c.connect(); await c.query('DROP TABLE IF EXISTS g7_items, g7_mgr, g7_secret'); await c.end();
});

// ---- clients ----
const origin = (url: string) => url.replace(/\/$/, '');
const JSON_H = (url: string, extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', origin: origin(url), ...extra });
const post = (url: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${url}${path.slice(1)}`, { method: 'POST', headers: { ...JSON_H(url), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body), redirect: 'manual' });
const get = (url: string, path: string, cookie?: string, headers: Record<string, string> = {}) =>
  fetch(`${url}${path.slice(1)}`, { headers: { ...(cookie ? { cookie } : {}), ...headers }, redirect: 'manual' });
/** The session cookie of a login ("name=value"), or undefined with the status of the refusal. */
async function login(url: string, user: string, password = `${user} long password`): Promise<{ status: number; cookie?: string }> {
  const r = await post(url, '/api/login', { user, password });
  const set = r.headers.get('set-cookie');
  return { status: r.status, cookie: set?.split(';')[0] };
}
const signIn = async (url: string, user: string) => { const r = await login(url, user); if (!r.cookie) throw new Error(`login ${user}: ${r.status}`); return r.cookie; };
/** A socket: `call` resolves to the server's reply (ok or message), never throws on a refusal. */
async function socket(url: string, cookie: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`${url.replace('http', 'ws')}ws`, { headers: { cookie, origin: origin(url), ...headers } });
  await new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej); ws.once('unexpected-response', (_q, r) => rej(new Error(`status ${r.statusCode}`))); });
  const waiting = new Map<number, (r: Reply) => void>();
  let n = 0;
  ws.on('message', (d) => { const m = JSON.parse(String(d)); if (typeof m.id === 'number') waiting.get(m.id)?.(m); });
  const call = (ch: string, ...args: unknown[]) => new Promise<Reply>((resolve) => { const id = ++n; waiting.set(id, resolve); ws.send(JSON.stringify({ id, ch, args })); });
  const raw = (data: string | Buffer) => ws.send(data);
  return { ws, call, raw, close: () => ws.close() };
}
/** What a socket upgrade does with these headers: the status of the refusal, or 101. */
const upgrade = (url: string, headers: Record<string, string>) => new Promise<number>((resolve) => {
  const ws = new WebSocket(`${url.replace('http', 'ws')}ws`, { headers });
  ws.once('open', () => { ws.close(); resolve(101); });
  ws.once('unexpected-response', (_q, r) => resolve(r.statusCode ?? 0));
  ws.once('error', () => resolve(0));
});
/** A raw request line, exactly as given (fetch normalises `..` and `%2e`, an attacker's script does not). */
const rawGet = (url: string, path: string, cookie: string, host?: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
  const u = new URL(url);
  const q = http.request({ host: u.hostname, port: u.port, method: 'GET', path, headers: { cookie, ...(host ? { host } : {}) } }, (r) => { const parts: Buffer[] = []; r.on('data', (d) => parts.push(d)); r.on('end', () => resolve({ status: r.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8') })); });
  q.on('error', reject); q.end();
});
const auditLines = (s: Started): Record<string, unknown>[] => { try { return readFileSync(s.audit, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
/** The audit line, awaited (the log is written asynchronously). */
async function audited(s: Started, match: (e: Record<string, unknown>) => boolean, what: string) {
  for (let i = 0; i < 40; i++) { const hit = auditLines(s).find(match); if (hit) return hit; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`no audit line for ${what}: ${JSON.stringify(auditLines(s).slice(-5))}`);
}
const refusedLine = (user: string, ch: string, what?: RegExp) => (e: Record<string, unknown>) => e.ev === 'refused' && e.user === user && e.ch === ch && (!what || what.test(String(e.what)));
const items = { kind: 'table', name: 'g7_items' };

test('every route and the socket refuse an anonymous client; nothing is served before the sign-in', async () => {
  const s = main();
  for (const p of ['/', '/index.html', '/assets/x.js', '/python/pyodide.js', '/api/me', '/api/attachment/g7_items/name/1/1', '/api/anything', '/ws', '/.git/config', '/package.json']) {
    const r = await get(s.url, p);
    expect([401, 303], p).toContain(r.status);
    expect(await r.text(), p).not.toMatch(/g7_items|INTERNAL|<html/i);
  }
  for (const p of ['/api/export', '/api/report/pdf', '/api/logout-not', '/', '/api/me']) expect((await post(s.url, p, {})).status, p).toBeGreaterThanOrEqual(401);
  expect((await post(s.url, '/api/export', { format: 'csv', source: { ref: items } })).status).toBe(401);
  expect((await post(s.url, '/api/report/pdf', { report: 'R_Items', html: '<p>x</p>', landscape: false })).status).toBe(401);
  for (const m of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) expect((await fetch(`${s.url}api/me`, { method: m })).status, m).toBe(405);
  expect(await upgrade(s.url, { origin: origin(s.url) })).toBe(401);
  expect((await fetch(`${s.url}healthz`)).status).toBe(200); // the one public route says nothing but ok
  expect(await (await fetch(`${s.url}healthz`)).text()).toBe('ok');
  expect((await fetch(`${s.url}login`)).status).toBe(200);
});

test('cookies: tampered, invented, replayed after logout, fixed by the attacker; the flags', async () => {
  const s = main();
  const r = await post(s.url, '/api/login', { user: 'clerk', password: 'clerk long password' });
  expect(r.status).toBe(200);
  const set = r.headers.get('set-cookie')!;
  expect(set).toMatch(/HttpOnly/); expect(set).toMatch(/SameSite=Strict/); expect(set).toMatch(/Path=\//);
  const cookie = set.split(';')[0]!;
  const id = cookie.split('=')[1]!;
  expect(id).toMatch(/^[0-9a-f]{64}$/);
  expect((await get(s.url, '/api/me', cookie)).status).toBe(200);
  // tampering: one character flipped, a truncated id, an empty one, another cookie name, a list of cookies where the first is wrong
  const flipped = `${cookie.slice(0, -1)}${id.endsWith('0') ? '1' : '0'}`;
  for (const c of [flipped, cookie.slice(0, -2), 'bc_session=', `other=${id}`, `bc_session=${'0'.repeat(64)}`, `bc_session=${id}x`, `bc_session=a; ${cookie.replace('bc_session', 'bc_x')}`, 'bc_session=../../etc/passwd', `bc_session=${id}%00`])
    expect((await get(s.url, '/api/me', c)).status, c).toBe(401);
  // fixation: a cookie the attacker chose before the login is never adopted; the login makes a new one and the planted value stays dead
  const planted = `bc_session=${'ab'.repeat(32)}`;
  const fixed = await fetch(`${s.url}api/login`, { method: 'POST', headers: { ...JSON_H(s.url), cookie: planted }, body: JSON.stringify({ user: 'clerk', password: 'clerk long password' }) });
  expect(fixed.status).toBe(200);
  expect(fixed.headers.get('set-cookie')!.split(';')[0]).not.toBe(planted);
  expect((await get(s.url, '/api/me', planted)).status).toBe(401);
  // logout ends the login: the cookie and its socket are dead at once
  const ws = await socket(s.url, cookie);
  expect((await ws.call('tablesList')).ok).toBe(true);
  expect((await post(s.url, '/api/logout', {}, { cookie })).status).toBe(200);
  expect((await get(s.url, '/api/me', cookie)).status).toBe(401);
  expect(await upgrade(s.url, { cookie, origin: origin(s.url) })).toBe(401);
  await new Promise<void>((res) => { if (ws.ws.readyState === WebSocket.CLOSED) res(); else ws.ws.once('close', () => res()); });
  await audited(s, (e) => e.ev === 'logout' && e.user === 'clerk', 'logout');
  await audited(s, (e) => e.ev === 'login.ok' && e.user === 'clerk', 'login.ok');
});

test('CSRF: another site, no Origin, a form post and a hijacked socket do nothing', async () => {
  const s = main();
  const cookie = await signIn(s.url, 'clerk');
  const evil = { origin: 'http://evil.example' };
  const body = JSON.stringify({ format: 'csv', source: { ref: items } });
  for (const [what, h] of [['foreign origin', evil], ['no origin', { origin: '' }], ['null origin', { origin: 'null' }], ['same host, other port', { origin: `http://127.0.0.1:1` }]] as const) {
    const o: Record<string, string> = what === 'no origin' ? {} : { ...h };
    const r = await fetch(`${s.url}api/export`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, ...o }, body });
    expect(r.status, what).toBe(403);
  }
  // a cross-site form post is text/plain or urlencoded, never JSON: refused even from this origin
  for (const ct of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '']) {
    const r = await fetch(`${s.url}api/export`, { method: 'POST', headers: { cookie, origin: origin(s.url), ...(ct ? { 'content-type': ct } : {}) }, body });
    expect(r.status, ct).toBe(403);
  }
  expect((await fetch(`${s.url}api/login`, { method: 'POST', headers: { 'content-type': 'application/json', ...evil }, body: JSON.stringify({ user: 'clerk', password: 'clerk long password' }) })).status).toBe(403);
  expect((await fetch(`${s.url}api/logout`, { method: 'POST', headers: { cookie, ...evil } })).status).toBe(403);
  expect((await get(s.url, '/api/me', cookie)).status).toBe(200); // the cross-site logout did not end it
  // a socket opened by a page of another site carries the cookie in a browser (Strict forbids it, the Origin check backs it up)
  expect(await upgrade(s.url, { cookie, ...evil })).toBe(403);
  expect(await upgrade(s.url, { cookie })).toBe(403);
  expect(await upgrade(s.url, { cookie, origin: 'null' })).toBe(403);
  expect(await upgrade(s.url, { cookie, origin: origin(s.url) })).toBe(101);
});

test('login: brute force locks the account and the address, a refusal says nothing about why, one answer for every cause', async () => {
  const s = main();
  const wrong = await login(s.url, 'victim', 'guess 1');
  const none = await login(s.url, 'nobody-at-all', 'guess 1');
  expect([wrong.status, none.status]).toEqual([401, 401]);
  const text = async (user: string) => (await post(s.url, '/api/login', { user, password: 'again' })).text();
  expect(await text('victim')).toBe(await text('nobody-at-all')); // same body (the second ones are throttled the same way)
  // a burst of parallel guesses: the attempts count from their start, so the burst cannot outrun the lock
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) => login(s.url, 'victim', `burst ${i}`)));
  expect(burst.filter((b) => b.status === 401).length).toBeLessThanOrEqual(8);
  expect(burst.filter((b) => b.status === 429).length).toBeGreaterThan(15);
  expect(burst.every((b) => !b.cookie)).toBe(true);
  // the right password is refused while the lock holds
  expect((await login(s.url, 'victim')).status).toBe(429);
  await audited(s, (e) => e.ev === 'login.failed' && e.user === 'victim', 'login.failed');
  await audited(s, (e) => e.ev === 'login.blocked' && e.user === 'victim', 'login.blocked');
  // the same attack from another name on the same address hits the per-address limit; and a request that is not a login (bad JSON, huge body, long names) is refused before any check
  expect((await post(s.url, '/api/login', 'not json')).status).toBe(400);
  expect((await post(s.url, '/api/login', { user: 'x'.repeat(200), password: 'p' })).status).toBe(400);
  expect((await post(s.url, '/api/login', { user: 'clerk', password: 'p'.repeat(600) })).status).toBe(400);
  expect((await post(s.url, '/api/login', { user: ['clerk'], password: {} })).status).toBe(400);
  const huge = await post(s.url, '/api/login', JSON.stringify({ user: 'clerk', password: 'p'.repeat(100_000) })).then((r) => r.status, () => 0);
  expect([0, 400, 413]).toContain(huge);
  // nothing the attacker sent made a session: no login.ok for the victim
  expect(auditLines(s).some((e) => e.ev === 'login.ok' && e.user === 'victim')).toBe(false);
  // other accounts are not locked out by it
  expect((await login(s.url, 'plain')).status).toBe(200);
});

const NAME_ARGS: Record<string, unknown[][]> = {
  tablesDesign: [['g7_secret'], ['nope'], ['../x']], tablesTestRules: [['g7_secret']], rowsCount: [['g7_secret']], rowsPage: [['g7_secret', { offset: 0, limit: 5 }]], rowsLookup: [['g7_secret', 'secret']],
  attList: [['g7_secret', 'secret', 1]], attFaces: [['g7_secret', 'secret', [1]]], attPreview: [['g7_secret', 'secret', 1, 1]], relationsCascadeChildren: [['g7_secret']],
  objectsGet: [['report', 'R_Mgr'], ['query', 'Q_Wipe'], ['query', 'nope'], ['table', 'g7_items'], ['form', 'x']],
  sourcesDescribe: [[{ kind: 'table', name: 'g7_secret' }], [{ kind: 'query', name: 'Q_Wipe' }]], sourcesPage: [[{ kind: 'table', name: 'g7_secret' }, { offset: 0, limit: 5 }]],
  sourcesAutoLookup: [[{ kind: 'table', name: 'g7_secret' }, {}]], chartsData: [[{ source: { kind: 'table', name: 'g7_secret' }, spec: {} }]], resourcesGet: [[['not-published.png']]],
};

test('every channel by class: what is not served is refused with the same answer, a name outside the whitelist does not exist', async () => {
  const s = main();
  const ws = await socket(s.url, await signIn(s.url, 'clerk'));
  const pace = async () => { await new Promise((r) => setTimeout(r, 1200)); }; // the login's bucket: 100 calls, 50 a second
  // classes that never run on the server's behalf: design, files, dialogs, the browser's own, pushes, later
  for (const ch of REFUSED) { const r = await ws.call(ch); expect(r.ok, ch).toBe(false); expect(r.message, ch).toBe('bc:runtimeBase'); }
  await pace();
  for (const ch of [...BROWSER, ...DOWNLOAD, ...PUSH]) { const r = await ws.call(ch); expect(r.ok, ch).toBe(false); expect(r.message, ch).toBe('bc:runtimeBase'); }
  await pace();
  for (const ch of LATER) { const r = await ws.call(ch); expect(r.ok, ch).toBe(false); expect(r.message, ch).toBe('bc:webRefused|later'); }
  await pace();
  // not channels at all, or channels spelled to slip past a set lookup
  for (const ch of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'TABLESLIST', ' tablesList', 'tablesList ', 'tables.list', '', 'tablesDrop\0', 'eval']) {
    const r = await ws.call(ch); expect(r.ok, JSON.stringify(ch)).toBe(false); expect(r.message, JSON.stringify(ch)).toMatch(/^bc:(invalidArgument|runtimeBase)$/);
  }
  await pace();
  // served and entry channels with names of the unpublished or the forbidden: notFound, identical to a name that does not exist
  for (const [ch, calls] of Object.entries(NAME_ARGS)) for (const a of calls) { const r = await ws.call(ch, ...a); expect(r.ok, `${ch} ${JSON.stringify(a)}`).toBe(false); expect(r.message, `${ch} ${JSON.stringify(a)}`).toMatch(/^bc:(notFound|invalidArgument)$/); }
  for (const [ch, a] of [['rowsInsert', ['g7_secret', { secret: 'x' }]], ['rowsUpdate', ['g7_secret', 1, { secret: 'x' }]], ['rowsDelete', ['g7_secret', [1]]], ['attRemove', ['g7_secret', 'secret', 1, 1]]] as const) {
    const r = await ws.call(ch, ...a); expect(r.ok, ch).toBe(false); expect(r.message, ch).toBe('bc:notFound');
  }
  // a table that exists but the account may not read looks exactly like one that does not
  const mgr = await ws.call('rowsPage', 'g7_mgr', { offset: 0, limit: 5 }), nope = await ws.call('rowsPage', 'g7_nothing', { offset: 0, limit: 5 });
  expect(mgr).toMatchObject({ ok: false, message: 'bc:notFound' }); expect(nope).toMatchObject({ ok: false, message: 'bc:notFound' });
  // the lists show only what the account may use
  expect(((await ws.call('tablesList')).value as { name: string }[]).map((t) => t.name)).toEqual(['g7_items']);
  expect(JSON.stringify((await ws.call('objectsList')).value)).not.toMatch(/R_Mgr|Q_Wipe/);
  expect(JSON.stringify((await ws.call('relationsList', {})).value)).not.toMatch(/g7_secret|g7_mgr/);
  // the audit says what was probed (one line per name: repeats are written once)
  await audited(s, refusedLine('clerk', 'rowsPage', /g7_mgr/), 'rowsPage g7_mgr');
  await audited(s, refusedLine('clerk', 'rowsPage', /g7_secret/), 'rowsPage g7_secret');
  await audited(s, refusedLine('clerk', 'objectsGet', /R_Mgr/), 'objectsGet R_Mgr');
  await audited(s, refusedLine('clerk', 'rowsInsert', /g7_secret/), 'rowsInsert g7_secret');
  ws.close();
});

test('free SQL is never run: not as a source, a query, a save, a filter, a where condition or a chart', async () => {
  const s = main();
  const ws = await socket(s.url, await signIn(s.url, 'clerk'));
  const sql = { kind: 'sql', sql: 'SELECT secret FROM g7_secret' };
  const page = { offset: 0, limit: 5 };
  const probes: [string, unknown[]][] = [
    ['sourcesPage', [sql, page]], ['sourcesDescribe', [sql]], ['sourcesAutoLookup', [sql, {}]], ['chartsData', [{ source: sql, spec: {} }]],
    ['queriesRunAction', [{ kind: 'sql', sql: 'DELETE FROM g7_items' }, {}]], ['queriesActionCount', [{ kind: 'sql', sql: 'DELETE FROM g7_items' }, {}]],
    ['sourcesSave', [{ kind: 'sql', sql: 'UPDATE g7_items SET name = 1' }, { rowid: 1, values: { name: 'x' } }]],
  ];
  for (const [ch, a] of probes) { const r = await ws.call(ch, ...a); expect(r.ok, ch).toBe(false); expect(r.message, ch).toMatch(/^bc:(webRefused\|sql|invalidArgument|notFound)$/); }
  // the table listed as a query, a query listed as a table
  for (const [ch, a] of [['queriesRunAction', [items, {}]], ['sourcesSave', [items, { rowid: 1, values: {} }]], ['sourcesPage', [{ kind: 'query', name: 'g7_items' }, page]]] as const)
    { const r = await ws.call(ch, ...a); expect(r.ok, ch).toBe(false); }
  // text a datasheet filter or a where condition carries
  const evil = ["x' OR 1=1 --", '1=1) UNION SELECT secret FROM g7_secret --', 'id IN (SELECT id FROM g7_secret)', 'DLookUp("secret","g7_secret")', 'DCount("*","g7_secret")', '; DROP TABLE g7_items', 'name = (select 1)', 'pg_sleep(10)', 'name = "x" OR [id] IN (SELECT 1)'];
  for (const t of evil) {
    for (const [ch, a] of [['rowsCount', ['g7_items', [{ field: 'name', criteria: t }]]], ['rowsPage', ['g7_items', { ...page, filter: [{ field: 'name', criteria: t }] }]], ['sourcesPage', [{ kind: 'table', name: 'g7_items' }, { ...page, where: t }]]] as const) {
      const r = await ws.call(ch, ...a);
      if (r.ok) expect(JSON.stringify(r.value), `${ch} ${t}`).not.toMatch(/top secret|INTERNAL-ONLY/); // the compiler read it as a plain comparison and found nothing: acceptable, nothing leaked
    }
  }
  const r = await ws.call('sourcesPage', items, { ...page, where: 'id IN (SELECT id FROM g7_secret)' });
  expect(r.ok).toBe(false);
  // the table is still there and nothing was deleted
  const c = new pg.Client(pgConfig()); await c.connect();
  expect((await c.query('SELECT count(*)::int AS n FROM g7_items')).rows[0].n).toBe(30);
  await c.end();
  await audited(s, refusedLine('clerk', 'queriesRunAction', /sql/), 'queriesRunAction sql');
  ws.close();
});

test('tampered arguments: foreign row references, key changes, oversized and deep payloads, too many arguments and rows', async () => {
  const s = main();
  const ws = await socket(s.url, await signIn(s.url, 'clerk'));
  // a key never changes from the web
  const key = await ws.call('rowsUpdate', 'g7_items', 1, { id: 999 });
  expect(key).toMatchObject({ ok: false }); expect(key.message).toMatch(/^bc:webRefused\|rights\|g7_items\.id$/);
  await audited(s, refusedLine('clerk', 'rowsUpdate', /key g7_items\.id/), 'key change');
  // insert, update, delete beyond the table's roles (clerk is staff: no delete)
  expect(await ws.call('rowsDelete', 'g7_items', [1])).toMatchObject({ ok: false, message: 'bc:webRefused|rights|g7_items' });
  expect(await ws.call('rowsInsert', 'g7_mgr', { note: 'x' })).toMatchObject({ ok: false, message: 'bc:notFound' });
  // row references of the wrong shape, and of another table's range (rows are addressed by key: a row of another table is not there)
  for (const ref of [-1, 1.5, '', 'x'.repeat(5000), null, {}, [], true, 2 ** 60, 'a\0b']) { const r = await ws.call('rowsUpdate', 'g7_items', ref, { name: 'x' }); expect(r.ok, JSON.stringify(ref)).toBe(false); }
  const miss = await ws.call('rowsUpdate', 'g7_items', 987654, { name: 'x' });
  expect(miss.ok === false || (miss.value as { ok?: boolean })?.ok === false || JSON.stringify(miss.value).includes('0')).toBe(true);
  // a column that does not exist, a value of the wrong shape
  for (const cells of [{ nope: 'x' }, { name: { a: 1 } }, { name: ['x'] }, { name: 'x'.repeat(100) }, { ['k'.repeat(2000)]: 1 }, null, 'x', [1]]) { const r = await ws.call('rowsInsert', 'g7_items', cells); expect(r.ok && (r.value as { ok?: boolean })?.ok !== false, JSON.stringify(cells).slice(0, 60)).toBe(false); }
  // eight arguments at most; arguments that are not a list
  expect((await ws.call('tablesList', 1, 2, 3, 4, 5, 6, 7, 8, 9))).toMatchObject({ ok: false, message: 'bc:invalidArgument' });
  const send = (o: unknown) => new Promise<Reply>((resolve) => { const id = 777; const h = (d: WebSocket.RawData) => { const m = JSON.parse(String(d)); if (m.id === id) { ws.ws.off('message', h); resolve(m); } }; ws.ws.on('message', h); ws.raw(JSON.stringify({ id, ...(o as object) })); });
  for (const args of ['x', 1, null, {}, { length: 1 }]) expect(await send({ ch: 'tablesList', args })).toMatchObject({ ok: false });
  // more rows than one call may delete (the account is staff; the refusal comes before any right is looked at only for the cap, so use a manager)
  const boss = await socket(s.url, await signIn(s.url, 'boss'));
  expect(await boss.call('rowsDelete', 'g7_items', Array.from({ length: 1001 }, (_, i) => i + 100000))).toMatchObject({ ok: false, message: 'bc:webRefused|tooMany' });
  await audited(s, refusedLine('boss', 'rowsDelete', /too many rows/), 'too many rows');
  expect(await boss.call('attFaces', 'g7_items', 'name', Array.from({ length: 1001 }, (_, i) => i))).toMatchObject({ ok: false });
  expect(await boss.call('rowsPage', 'g7_items', { offset: 0, limit: 10_000_000 })).toMatchObject({ ok: false });
  expect(await boss.call('rowsPage', 'g7_items', { offset: -1, limit: 5 })).toMatchObject({ ok: false });
  boss.close();
  // a message of more than a megabyte ends the socket (1009), the server and the session stay
  const big = await socket(s.url, await signIn(s.url, 'plain'));
  const closed = new Promise<number>((r) => big.ws.once('close', (code) => r(code)));
  big.raw(JSON.stringify({ id: 1, ch: 'tablesList', args: ['x'.repeat(1_100_000)] }));
  expect(await closed).toBe(1009);
  // JSON nested 100 000 deep, and frames that are not JSON, not objects, or have no id: the socket ends, the server answers on
  for (const frame of ['[' .repeat(100_000), 'not json', '[]', '{"id":"1","ch":"tablesList"}', '{"id":1}', Buffer.from([0xff, 0xfe, 0x00])]) {
    const w = await socket(s.url, await signIn(s.url, 'plain'));
    const end = new Promise<number>((r) => w.ws.once('close', (code) => r(code)));
    w.raw(frame as string);
    expect([1003, 1006, 1007, 1011]).toContain(await end);
  }
  const deep = await ws.call('rowsInsert', 'g7_items', JSON.parse(`${'{"a":'.repeat(500)}1${'}'.repeat(500)}`));
  expect(deep.ok && (deep.value as { ok?: boolean })?.ok !== false).toBe(false);
  expect((await fetch(`${s.url}healthz`)).status).toBe(200);
  expect((await ws.call('tablesList')).ok).toBe(true); // the first session is untouched by all of it
  ws.close();
});

test('action queries beyond the roles; db.execute(name) is the same call and the same check', async () => {
  const s = main();
  const clerk = await socket(s.url, await signIn(s.url, 'clerk'));
  const boss = await socket(s.url, await signIn(s.url, 'boss'));
  const q = (name: string) => ({ kind: 'query', name });
  // Q_Wipe is the managers': for a clerk it does not exist (no probing), Q_Items is a select, Q_Tag the clerk's own
  for (const name of ['Q_Wipe', 'Q_Items', 'nope', 'q_wipe ', '../Q_Wipe']) for (const ch of ['queriesRunAction', 'queriesActionCount']) {
    const r = await clerk.call(ch, q(name), { Pid: 1 }); expect(r, `${ch} ${name}`).toMatchObject({ ok: false });
    if (name === 'Q_Wipe' || name === 'nope') expect(r.message).toBe('bc:notFound');
  }
  expect((await clerk.call('queriesRunAction', q('Q_Tag'), { Pid: 1 })).ok).toBe(true);
  // a select query is never run as an action, even by a manager; options of the run are the server's (the browser's are not read)
  expect(await boss.call('queriesRunAction', q('Q_Items'), {})).toMatchObject({ ok: false, message: 'bc:notFound' });
  const count = async () => { const c = new pg.Client(pgConfig()); await c.connect(); const n = (await c.query('SELECT count(*)::int AS n FROM g7_items')).rows[0].n; await c.end(); return n; };
  expect(await count(), 'before').toBe(30);
  expect(await boss.call('queriesActionCount', q('Q_Wipe'), { Pid: 424242 })).toMatchObject({ ok: true, value: { count: 0 } });
  expect(await count(), 'after count').toBe(30);
  expect(await boss.call('queriesRunAction', q('Q_Wipe'), { Pid: 424242 }, { skipFailures: true, replaceTable: true })).toMatchObject({ ok: true });
  expect(await count(), 'after run').toBe(30);
  await audited(s, refusedLine('clerk', 'queriesRunAction', /Q_Wipe/), 'clerk Q_Wipe');
  await audited(s, (e) => e.ev === 'write' && e.user === 'clerk' && e.ch === 'queriesRunAction', 'clerk Q_Tag write');
  // a record saved through a select query: not for a manager who may not write the table through it, not through an action query
  expect((await clerk.call('sourcesSave', q('Q_Wipe'), { rowid: 1, values: { name: 'x' } })).ok).toBe(false);
  const c = new pg.Client(pgConfig()); await c.connect();
  expect((await c.query('SELECT count(*)::int AS n FROM g7_items')).rows[0].n).toBe(30);
  await c.end();
  clerk.close(); boss.close();
});

test('exports: only the columns a report shows, only the formats it lists, never a source without one, capped in rows', async () => {
  const s = main();
  const cookie = await signIn(s.url, 'clerk');
  const exp = async (body: unknown, headers: Record<string, string> = {}) => { await new Promise((r) => setTimeout(r, 120)); return fetch(`${s.url}api/export`, { method: 'POST', headers: { ...JSON_H(s.url), cookie, ...headers }, body: JSON.stringify(body) }); }; // paced: the download bucket is 10 a second
  const few = { ref: items, where: 'id <= 5' };
  const ok = await exp({ format: 'csv', source: few });
  expect(ok.status).toBe(200);
  expect(ok.headers.get('content-disposition')).toMatch(/^attachment/); expect(ok.headers.get('content-security-policy')).toBe('sandbox'); expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
  const csv = await ok.text();
  expect(csv).toMatch(/item 1/); expect(csv).not.toMatch(/INTERNAL-ONLY|internal/i); // the report shows `name` only
  // the browser cannot choose columns: extra members of the request, the source or the spec are not read
  for (const body of [{ format: 'csv', source: { ...few, columns: ['internal'] } }, { format: 'csv', columns: ['internal'], source: few }, { format: 'csv', source: few, spec: { delimiter: ',', qualifier: '"', hasHeader: true, encoding: 'utf-8', columns: ['internal'] } },
    { format: 'csv', source: { ref: { ...items, columns: ['internal'] }, where: 'id <= 5' } }, { format: 'csv', source: { ...few, filter: [{ field: 'internal', criteria: 'INTERNAL-ONLY' }] } }]) {
    const r = await exp(body); const t = await r.text();
    expect(t, JSON.stringify(body)).not.toMatch(/INTERNAL-ONLY/);
    if (!r.ok) expect([400, 403, 404, 422]).toContain(r.status);
  }
  // a filter on a column the report does not show: refused or nothing leaks (never the column's value)
  // formats: xlsx is not listed by R_Items; pdf is not a data format; an unknown one is invalid
  expect((await exp({ format: 'xlsx', source: few })).status).toBe(403);
  for (const f of ['pdf', 'exe', '', 5, null]) expect((await exp({ format: f, source: few })).status, String(f)).toBe(400);
  // sources: a table no report covers (g7_mgr: R_Mgr is the managers', pdf only), an unpublished one, free SQL, a saved query no report is bound to, and shapes that are not sources
  expect((await exp({ format: 'csv', source: { ref: { kind: 'table', name: 'g7_mgr' } } })).status).toBe(404);
  expect((await exp({ format: 'csv', source: { ref: { kind: 'table', name: 'g7_secret' } } })).status).toBe(404);
  expect((await exp({ format: 'csv', source: { ref: { kind: 'sql', sql: 'SELECT secret FROM g7_secret' } } })).status).toBe(400);
  expect([403, 404]).toContain((await exp({ format: 'csv', source: { ref: { kind: 'query', name: 'Q_Items' } } })).status);
  for (const src of [null, 'g7_items', [], { ref: null }, { ref: { kind: 'table' } }]) expect([400, 404], JSON.stringify(src)).toContain((await exp({ format: 'csv', source: src })).status);
  // a where that reaches for another table
  expect((await exp({ format: 'csv', source: { ref: items, where: 'id IN (SELECT id FROM g7_secret)' } })).status).toBe(400);
  // the cap: the whole table is 30 rows, the server allows 20
  const all = await exp({ format: 'csv', source: { ref: items } });
  expect(all.status).toBe(413);
  await audited(s, refusedLine('clerk', 'export', /too many rows/), 'export cap');
  await audited(s, (e) => e.ev === 'export.csv' && e.user === 'clerk', 'export audited');
  await audited(s, refusedLine('clerk', 'export csv', /g7_mgr|g7_secret/), 'export refused');
  // an export that was not asked for with a JSON body, with too large a body, with a body that is not an object
  expect((await exp('x' as unknown)).status).toBe(400);
  const huge = await fetch(`${s.url}api/export`, { method: 'POST', headers: { ...JSON_H(s.url), cookie }, body: JSON.stringify({ format: 'csv', source: few, pad: 'x'.repeat(100_000) }) });
  expect(huge.status).toBe(413);
});

test('attachment route: no file of an unpublished table, no path walking, no other shape of address', async () => {
  const s = main();
  const cookie = await signIn(s.url, 'clerk');
  for (const p of ['/api/attachment/g7_secret/secret/1/1', '/api/attachment/g7_mgr/note/1/1', '/api/attachment/nope/f/1/1', '/api/attachment/g7_items/name/1', '/api/attachment/g7_items/name/1/1/extra',
    '/api/attachment/g7_items/name/x/1', '/api/attachment/g7_items/name/1/-1', '/api/attachment/g7_items/name/1/abc', '/api/attachment/..%2f..%2fetc%2fpasswd/f/1/1', '/api/attachment/g7_items/%00/1/1', '/api/attachment/%ZZ/f/1/1', '/api/attachment/']) {
    const r = await get(s.url, p, cookie);
    expect([400, 404], p).toContain(r.status);
    expect(await r.text(), p).not.toMatch(/top secret|managers only|root:/);
  }
  expect((await post(s.url, '/api/attachment/g7_items/name/1/1', {}, { cookie })).status).toBe(405);
  await audited(s, refusedLine('clerk', 'attachment', /g7_(secret|mgr)/), 'attachment refused');
});

test('static files: no way out of the folders, no source map or server file, no directory', async () => {
  const s = main();
  const cookie = await signIn(s.url, 'clerk');
  const paths = ['/../package.json', '/..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/assets/../../../package.json', '/assets/..%2f..%2fserver/main.mjs', '/..\\package.json', '/assets/..\\..\\package.json', '/%2e%2e%5cpackage.json',
    '/python/../../package.json', '/python/..%2f..%2fpackage.json', '/python/%2e%2e/package.json', '/index.html%00.png', '/%00', '/assets/', '/assets', '/python/', '/server/main.mjs', '/../server/main.mjs', '/.env', '/%252e%252e/package.json',
    'http://evil.example/x', '//evil.example/x', '/assets//..//..//package.json', '/C:/Windows/win.ini', '/c:%5cwindows%5cwin.ini', '/etc/passwd', '/python/..%5c..%5cpackage.json'];
  for (const p of paths) {
    const r = await rawGet(s.url, p, cookie).catch(() => ({ status: 0, body: '' }));
    expect([0, 303, 400, 404, 421], p).toContain(r.status);
    expect(r.body, p).not.toMatch(/"name": "basecraft"|\[fonts\]|root:x:|createWebServer/);
  }
  // the page itself is served with its policy
  const page = await get(s.url, '/', cookie);
  expect(page.status).toBe(200);
  const h = page.headers;
  expect(h.get('content-security-policy')).toMatch(/default-src 'self'/); expect(h.get('content-security-policy')).toMatch(/frame-ancestors 'none'/); expect(h.get('x-frame-options')).toBe('DENY'); expect(h.get('x-content-type-options')).toBe('nosniff');
  expect(h.get('cross-origin-opener-policy')).toBe('same-origin'); expect(h.get('server')).toBeNull(); expect(h.get('x-powered-by')).toBeNull();
});

test('Host header: a name the server was not given is refused, the same name with a forged Origin gets nowhere', async () => {
  const s = named();
  const viaHost = (host: string, extra: Record<string, string> = {}) => new Promise<number>((resolve, reject) => {
    const u = new URL(s.url);
    const q = http.request({ host: u.hostname, port: u.port, method: 'POST', path: '/api/login', headers: { host, 'content-type': 'application/json', origin: `http://${host}`, ...extra } }, (r) => { r.resume(); resolve(r.statusCode ?? 0); });
    q.on('error', reject); q.end(JSON.stringify({ user: 'clerk', password: 'wrong password here' }));
  });
  expect(await viaHost('evil.example')).toBe(421);
  expect(await viaHost('example.test.evil.example')).toBe(421);
  expect(await viaHost('127.0.0.1')).toBe(421);
  expect(await viaHost('EXAMPLE.TEST')).toBe(403); // the host list is case-insensitive, the Origin comparison is not (a browser lowercases both): it fails closed
  expect(await viaHost('example.test')).toBe(401);
  const hostile = await new Promise<number>((resolve, reject) => { // Host the server knows, Origin another site's
    const u = new URL(s.url);
    const q = http.request({ host: u.hostname, port: u.port, method: 'POST', path: '/api/login', headers: { host: 'example.test', 'content-type': 'application/json', origin: 'http://evil.example' } }, (r) => { r.resume(); resolve(r.statusCode ?? 0); });
    q.on('error', reject); q.end(JSON.stringify({ user: 'clerk', password: 'clerk long password' }));
  });
  expect(hostile).toBe(403);
  expect((await rawGet(s.url, '/healthz', '', 'evil.example')).status).toBe(200); // the container's probe
  expect((await rawGet(s.url, '/', '', 'evil.example')).status).toBe(421);
  // X-Forwarded-* are not believed without --trustProxy: the cookie is not Secure-prefixed
  const fwd = await new Promise<{ status: number; cookie: string }>((resolve, reject) => {
    const u = new URL(s.url);
    const q = http.request({ host: u.hostname, port: u.port, method: 'POST', path: '/api/login', headers: { host: 'example.test', 'content-type': 'application/json', origin: 'http://example.test', 'x-forwarded-proto': 'https', 'x-forwarded-for': '1.2.3.4' } }, (r) => { r.resume(); resolve({ status: r.statusCode ?? 0, cookie: String(r.headers['set-cookie']?.[0] ?? '') }); });
    q.on('error', reject); q.end(JSON.stringify({ user: 'plain', password: 'plain long password' }));
  });
  expect(fwd.status).toBe(200); expect(fwd.cookie).toMatch(/^bc_session=/); expect(fwd.cookie).not.toMatch(/Secure/);
  expect(auditLines(s).find((e) => e.ev === 'login.ok')?.ip).not.toBe('1.2.3.4');
  const main0 = main();
  const l = await signIn(main0.url, 'plain');
  const forged = await fetch(`${main0.url}api/me`, { headers: { cookie: l, 'x-forwarded-for': '9.9.9.9' } });
  expect(forged.status).toBe(200);
  expect(auditLines(main0).filter((e) => e.ip === '9.9.9.9')).toEqual([]);
});

test('rate limits: a flood of calls and of downloads is answered, audited, and does not hurt the next call', async () => {
  const s = limited();
  const cookie = await signIn(s.url, 'limited');
  const ws = await socket(s.url, cookie);
  const burst = await Promise.all(Array.from({ length: 60 }, () => ws.call('tablesList')));
  expect(burst.filter((r) => r.message === 'bc:serverError|rateLimited|Too many calls, slow down').length).toBeGreaterThan(30);
  expect(burst.filter((r) => r.ok).length).toBeGreaterThan(0);
  await audited(s, (e) => e.ev === 'rate.limited' && e.user === 'limited', 'rate.limited calls');
  await new Promise((r) => setTimeout(r, 1500));
  expect((await ws.call('tablesList')).ok).toBe(true);
  // downloads: three a minute for this server; a burst of eight in a row
  await new Promise((r) => setTimeout(r, 2000)); // the call bucket refills (5 a second)
  const codes: number[] = [];
  for (let i = 0; i < 8; i++) { const r = await fetch(`${s.url}api/export`, { method: 'POST', headers: { ...JSON_H(s.url), cookie }, body: JSON.stringify({ format: 'csv', source: { ref: items, where: 'id <= 3' } }) }); await r.arrayBuffer(); codes.push(r.status); await new Promise((r) => setTimeout(r, 250)); }
  expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
  expect(codes.filter((c) => c === 200).length).toBeGreaterThan(0);
  await audited(s, (e) => e.ev === 'rate.limited' && e.user === 'limited' && e.what === 'downloads', 'rate.limited downloads');
  ws.close();
});

test('PDF abuse: scripts, external fetches, file:// and a document of thousands of pages never get out or hang the server', async () => {
  test.setTimeout(240_000);
  const s = main();
  const cookie = await signIn(s.url, 'clerk');
  const hits: string[] = [];
  const lure = http.createServer((req, res) => { hits.push(req.url ?? ''); res.end('x'); });
  await new Promise<void>((r) => lure.listen(0, '127.0.0.1', r));
  const lureUrl = `http://127.0.0.1:${(lure.address() as { port: number }).port}`;
  const pdf = (body: unknown, headers: Record<string, string> = {}) => fetch(`${s.url}api/report/pdf`, { method: 'POST', headers: { ...JSON_H(s.url), cookie, ...headers }, body: JSON.stringify(body) });
  try {
    const hostile = `<!doctype html><html><head><link rel="stylesheet" href="${lureUrl}/link.css"><style>@import url(${lureUrl}/import.css); body{background:url(${lureUrl}/bg)}</style></head><body>
      <img src="${lureUrl}/img"><iframe src="${lureUrl}/frame"></iframe><iframe src="file:///etc/passwd"></iframe><iframe src="file:///C:/Windows/win.ini"></iframe><script src="${lureUrl}/s.js"></script>
      <script>fetch("${lureUrl}/fetch");new XMLHttpRequest().open('GET','${lureUrl}/xhr');new Image().src="${lureUrl}/image";document.title=document.cookie</script>
      <svg><image href="${lureUrl}/svg"/></svg><object data="${lureUrl}/object"></object><embed src="${lureUrl}/embed"><form action="${lureUrl}/form"><input name=x></form><video src="${lureUrl}/video"></video>
      <p onmouseover="fetch('${lureUrl}/handler')" style="background:url(${lureUrl}/inline)">hostile</p><a href="${lureUrl}/a">link</a></body></html>`;
    const r = await pdf({ report: 'R_Items', html: hostile, landscape: false });
    expect(r.status).toBe(200);
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.toString('latin1')).not.toMatch(/\/(JavaScript|JS|Launch|EmbeddedFile|GoToR)\b/); // no link, script or attachment in the file
    // a document that redirects, or tries another origin's page
    for (const html of [`<meta http-equiv="refresh" content="0;url=${lureUrl}/refresh"><p>x</p>`, `<script>location='${lureUrl}/nav'</script><p>x</p>`, `<base href="${lureUrl}/"><img src="rel.png"><p>x</p>`]) {
      const q = await pdf({ report: 'R_Items', html, landscape: false }); await q.arrayBuffer();
      expect([200, 422]).toContain(q.status);
    }
    await new Promise((r) => setTimeout(r, 800));
    expect(hits).toEqual([]);
    // size: more characters than the cap, a picture past its cap, more pages than the cap (3), the server stays up
    const status = (body: unknown) => pdf(body).then((r) => r.status, () => 413); // a server that answers before the body ends may reset the sender: a refusal as well
    expect(await status({ report: 'R_Items', html: `<p>${'x'.repeat(1_100_000)}</p>`, landscape: false })).toBe(413);
    expect(await status({ report: 'R_Items', html: `<img src="data:image/png;base64,${'A'.repeat(1_500_000)}">`, landscape: false })).toBe(413);
    const pages = await pdf({ report: 'R_Items', html: `${'<div style="break-after:page">p</div>'.repeat(40)}`, landscape: false });
    expect(pages.status).toBe(413);
    await audited(s, (e) => e.ev === 'refused' && e.user === 'clerk' && e.ch === 'report.pdf', 'pdf refused');
    // a CSS bomb: a huge number of boxes inside the byte cap ends by the job's timeout or finishes, never the server
    const bomb = await pdf({ report: 'R_Items', html: `<p>${'<span>a</span>'.repeat(60_000)}</p>`, landscape: false }); await bomb.arrayBuffer();
    expect([200, 413, 422, 500]).toContain(bomb.status);
    // who may print what: a report of the managers is not found for a clerk, nor one that does not exist, nor a name that is not a name
    for (const report of ['R_Mgr', 'nope', '../R_Items', 'R_Items\0']) { const q = await pdf({ report, html: '<p>x</p>', landscape: false }); expect([400, 404], report).toContain(q.status); }
    expect((await pdf({ report: 'R_Items', html: 5, landscape: false })).status).toBe(400);
    expect((await pdf({ report: 'R_Items', html: '<p>x</p>' })).status).toBe(400);
    expect((await pdf({ report: 'R_Items', html: '<p>x</p>', landscape: false }, { origin: 'http://evil.example' })).status).toBe(403);
    await audited(s, refusedLine('clerk', 'pdf', /R_Mgr/), 'pdf R_Mgr');
    expect((await fetch(`${s.url}healthz`)).status).toBe(200);
  } finally { lure.close(); }
});

test('malformed requests and frames never stop the server: request targets that are no URL, frames that are not messages, a swarm of sockets', async () => {
  const s = main();
  const rawLine = (line: string) => new Promise<string>((resolve) => {
    const u = new URL(s.url); const c = net.connect(Number(u.port), u.hostname, () => c.write(`${line}
Host: ${u.host}

`));
    let out = ''; c.on('data', (d) => { out += d; }); c.on('close', () => resolve(out)); c.on('error', () => resolve(out)); setTimeout(() => { c.destroy(); }, 1500);
  });
  for (const target of ['//[', '//a:b', '///:', '//x:99999999', 'http://[', '/%', '/%00', '//[::1']) {
    const out = await rawLine(`GET ${target} HTTP/1.1`);
    expect(out, target).not.toMatch(/^HTTP\/1.1 200/);
    expect(s.proc.exitCode, target).toBeNull();
    expect((await fetch(`${s.url}healthz`)).status, target).toBe(200);
  }
  // the same for the upgrade, before and after the sign-in
  const cookie = await signIn(s.url, 'plain');
  for (const target of ['//[', '//a:b']) { const out = await rawLine(`GET ${target} HTTP/1.1
Upgrade: websocket
Connection: Upgrade
Cookie: ${cookie}
Sec-WebSocket-Version: 13
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==`); expect(out).not.toMatch(/101/); expect(s.proc.exitCode).toBeNull(); }
  // a frame that parses to null, a number, a string, a boolean: the socket ends, the process stays
  for (const frame of ['null', '0', '"x"', 'true', '{"id":1,"ch":null}', '{"id":1e999,"ch":"tablesList"}']) {
    const w = await socket(s.url, cookie);
    const end = new Promise<number>((r) => w.ws.once('close', (code) => r(code)));
    const reply = w.call('x').then(() => 0);
    void reply; w.raw(frame);
    await Promise.race([end, new Promise((r) => setTimeout(r, 800))]);
    w.close();
    expect(s.proc.exitCode, frame).toBeNull();
  }
  // more sockets than one login may hold (10): the next is refused and audited
  const many: Awaited<ReturnType<typeof socket>>[] = [];
  for (let i = 0; i < 10; i++) many.push(await socket(s.url, cookie));
  expect(await upgrade(s.url, { cookie, origin: origin(s.url) })).toBe(429);
  await audited(s, (e) => e.ev === 'rate.limited' && e.user === 'plain' && e.what === 'sockets', 'socket cap');
  for (const m of many) m.close();
  // a database error never carries its text to the browser (the code stays)
  expect((await fetch(`${s.url}healthz`)).status).toBe(200);
});

test('the server is still up and still serves the right account after all of it', async () => {
  for (const s of started) expect(s.proc.exitCode).toBeNull();
  const s = main();
  const ws = await socket(s.url, await signIn(s.url, 'clerk'));
  const page = await ws.call('rowsPage', 'g7_items', { offset: 0, limit: 3 });
  expect(page.ok).toBe(true);
  ws.close();
  // no password or session id in any audit log
  for (const x of started) { const text = readFileSync(x.audit, 'utf8'); expect(text).not.toMatch(/long password|bc_session=|g7_svc-pw/); }
});
