import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { CH } from '../shared/api';
import { publishedBase } from './fixture';
import { browserRegion, createWebServer } from './http';
import { inProcess } from './session-link';

let dirs: string[] = [];
let server: ReturnType<typeof createWebServer>;
let origin: string;
let cookie: string;

beforeEach(async () => {
  const { dir, base } = publishedBase();
  const www = fs.mkdtempSync(join(os.tmpdir(), 'bcwww-'));
  dirs = [dir, www];
  fs.mkdirSync(join(www, 'client/assets'), { recursive: true }); fs.mkdirSync(join(www, 'python'));
  fs.writeFileSync(join(www, 'client/index.html'), '<html>app</html>'); fs.writeFileSync(join(www, 'client/assets/python-worker-abc.js'), '//w'); fs.writeFileSync(join(www, 'python/pyodide.asm.wasm'), 'w');
  fs.writeFileSync(join(www, 'secret.txt'), 'nope');
  server = createWebServer({ mode: 'dev', app: null, clientDir: join(www, 'client'), pythonDir: join(www, 'python'), token: 'dev-token', host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US',
    factory: inProcess(), fakeServer: true, login: { user: 'ana', password: 'secret' }, refreshSeconds: 60, idleSeconds: 1 });
  origin = `http://127.0.0.1:${await server.listen()}`;
  const r = await fetch(`${origin}/?token=dev-token`, { redirect: 'manual' });
  cookie = r.headers.get('set-cookie')!.split(';')[0]!;
});
afterEach(async () => { await server.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const get = (p: string, c: string | null = cookie) => fetch(`${origin}${p}`, { headers: c ? { cookie: c } : {}, redirect: 'manual' });
const socket = (opts: { cookie?: string | null; origin?: string | null } = {}) => new Promise<WebSocket>((resolve, reject) => {
  const h: Record<string, string> = {};
  if (opts.cookie !== null) h.cookie = opts.cookie ?? cookie;
  if (opts.origin !== null) h.origin = opts.origin ?? origin;
  const ws = new WebSocket(`${origin.replace('http', 'ws')}/ws`, { headers: h });
  ws.on('open', () => resolve(ws)); ws.on('error', reject); ws.on('unexpected-response', (_q, res) => reject(new Error(`status ${res.statusCode}`)));
});
const ask = (ws: WebSocket, ch: string, args: unknown[] = []) => new Promise<{ ok: boolean; value?: unknown; message?: string }>((resolve) => {
  const id = Math.floor(Math.random() * 1e9);
  const on = (d: WebSocket.RawData) => { const m = JSON.parse(String(d)); if (m.id === id) { ws.off('message', on); resolve(m); } };
  ws.on('message', on); ws.send(JSON.stringify({ id, ch, args }));
});

describe('the web server: login and files', () => {
  it('serves nothing without the token or its cookie, and takes the token once', async () => {
    expect((await get('/', null)).status).toBe(401);
    expect((await fetch(`${origin}/?token=wrong`)).status).toBe(401);
    const r = await fetch(`${origin}/?token=dev-token`, { redirect: 'manual' });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/');
    expect(r.headers.get('set-cookie')).toMatch(/^bc_session=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\//);
    expect((await get('/', 'bc_session=forged')).status).toBe(401);
    expect((await get('/healthz', null)).status).toBe(200);
  });
  it('gives every file the isolation headers Python needs, and the worker its CSP', async () => {
    const r = await get('/');
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('<html>app</html>');
    expect(r.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(r.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    const w = await get('/assets/python-worker-abc.js');
    expect(w.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(w.headers.get('cache-control')).toContain('immutable');
    expect((await get('/python/pyodide.asm.wasm')).headers.get('content-type')).toBe('application/wasm');
  });
  it('stays inside its folders', async () => {
    expect((await get('/..%2fsecret.txt')).status).toBe(404);
    expect((await get('/python/..%2f..%2fsecret.txt')).status).toBe(404);
    expect((await get('/secret.txt')).status).toBe(404);
    expect((await fetch(`${origin}/`, { method: 'POST', headers: { cookie } })).status).toBe(405);
  });
});

describe('the web server: the WebSocket', () => {
  it('refuses a socket with no cookie, a forged one, or another site as origin', async () => {
    await expect(socket({ cookie: null })).rejects.toThrow('status 401');
    await expect(socket({ cookie: 'bc_session=forged' })).rejects.toThrow('status 401');
    await expect(socket({ origin: 'http://evil.example' })).rejects.toThrow('status 403');
    await expect(socket({ origin: null })).rejects.toThrow('status 403');
  });
  it('answers a read at once (while the base opens), refuses a write and a design call, and hides what is not a bc: code', async () => {
    const ws = await socket();
    expect(await ask(ws, 'rowsCount', ['Clients'])).toEqual({ id: expect.any(Number), ok: true, value: 2 });
    expect(await ask(ws, 'attAdd', [])).toMatchObject({ ok: false, message: 'bc:webRefused|later' });
    expect(await ask(ws, 'objectsSave', ['form', 'F', {}, null])).toMatchObject({ ok: false, message: 'bc:runtimeBase' });
    expect(await ask(ws, 'rowsCount', ['NoSuchTable'])).toMatchObject({ ok: false });
    expect(((await ask(ws, 'baseState')).value as { readOnlyReason: string }).readOnlyReason).toBe('web');
    ws.close();
  });
  it('shares one Session between the tabs of a browser, and ends it after the grace once none is left', async () => {
    const a = await socket(), b = await socket();
    expect((await ask(a, 'rowsCount', ['Clients'])).value).toBe(2);
    expect((await ask(b, 'rowsCount', ['Clients'])).value).toBe(2);
    a.close(); b.close();
    await new Promise((r) => setTimeout(r, 1500)); // idleSeconds: 1
    const c = await socket();
    expect((await ask(c, 'rowsCount', ['Clients'])).value).toBe(2); // opened again
    c.close();
  });
});

describe('the browser region', () => {
  it('is the first language of the browser, the configured one otherwise', () => {
    expect(browserRegion('fr-FR,fr;q=0.9,en;q=0.8', 'en-US')).toBe('fr-FR');
    expect(browserRegion('de', 'en-US')).toBe('de');
    expect(browserRegion(undefined, 'en-US')).toBe('en-US');
    expect(browserRegion('*', 'en-US')).toBe('en-US');
    expect(browserRegion('not a tag!!', 'en-US')).toBe('en-US');
  });
});

// Limits and hardening (security review of G1)
const start = async (extra: Partial<Parameters<typeof createWebServer>[0]> = {}) => {
  const { dir, base } = publishedBase();
  const www = fs.mkdtempSync(join(os.tmpdir(), 'bcwww-'));
  fs.mkdirSync(join(www, 'client')); fs.mkdirSync(join(www, 'python')); fs.writeFileSync(join(www, 'client/index.html'), '<html>app</html>');
  dirs.push(dir, www);
  const s = createWebServer({ mode: 'dev', app: null, clientDir: join(www, 'client'), pythonDir: join(www, 'python'), token: 'dev-token', host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US',
    factory: inProcess(), fakeServer: true, login: { user: 'ana', password: 'secret' }, refreshSeconds: 60, idleSeconds: 1, ...extra });
  const url = `http://127.0.0.1:${await s.listen()}`;
  const login = async () => fetch(`${url}/?token=dev-token`, { redirect: 'manual' });
  return { s, url, login };
};

describe('the web server: limits', () => {
  it('sets the page policy, no framing and private caching on every answer', async () => {
    const r = await get('/');
    expect(r.headers.get('content-security-policy')).toContain("object-src 'none'");
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(r.headers.get('content-security-policy')).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('cache-control')).toContain('private');
    expect((await get('/assets/python-worker-abc.js')).headers.get('content-security-policy')).toContain("default-src 'none'"); // the worker keeps its own
  });
  it('slows a guesser of the token down: after a failure the next attempts wait, the right token included', async () => {
    const { s, url } = await start();
    expect((await fetch(`${url}/?token=wrong0`)).status).toBe(401);
    for (let i = 1; i < 4; i++) expect((await fetch(`${url}/?token=wrong${i}`)).status).toBe(429);
    expect((await fetch(`${url}/?token=dev-token`, { redirect: 'manual' })).status).toBe(429);
    await s.close();
  });
  it('holds at most maxSessions data processes', async () => {
    const { s, url, login } = await start({ maxSessions: 1 });
    const a = (await login()).headers.get('set-cookie')!.split(';')[0]!, b = (await login()).headers.get('set-cookie')!.split(';')[0]!;
    const open = (c: string) => new Promise<number>((resolve) => {
      const ws = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie: c, origin: url } });
      ws.on('open', () => resolve(101)); ws.on('unexpected-response', (_q, res) => resolve(res.statusCode!)); ws.on('error', () => undefined);
    });
    expect(await open(a)).toBe(101);
    expect(await open(b)).toBe(429);
    await s.close();
  });
  it('drops an expired cookie and its session on its own', async () => {
    const { s, url, login } = await start({ sessionMaxSeconds: 0.2 });
    const c = (await login()).headers.get('set-cookie')!.split(';')[0]!;
    expect((await fetch(`${url}/`, { headers: { cookie: c } })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    await s.sweep();
    expect((await fetch(`${url}/`, { headers: { cookie: c } })).status).toBe(401);
    await s.close();
  });
  it('answers 32 calls at a time on a socket, and no more', async () => {
    // the data process holds its answers until the 8 refusals are in: on a fast machine the first calls were answered before the last ones arrived
    let hold: Promise<void> | undefined, release = (): void => undefined;
    const { s, url, login } = await start({ factory: (onEvent, onExit) => { const h = inProcess()(onEvent, onExit); return { ...h, call: async (m, a) => { await hold; return h.call(m, a); } }; } });
    const c = (await login()).headers.get('set-cookie')!.split(';')[0]!;
    const ws = await new Promise<WebSocket>((resolve) => { const w = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie: c, origin: url } }); w.on('open', () => resolve(w)); });
    ws.setMaxListeners(100);
    expect((await ask(ws, 'rowsCount', ['Clients'])).value).toBe(2); // the base is open
    hold = new Promise((r) => { release = r; });
    let busy = 0;
    const answers = await Promise.all(Array.from({ length: 40 }, () => ask(ws, 'rowsCount', ['Clients']).then((a) => {
      if (a.message?.startsWith('bc:serverError|busy') && ++busy === 8) release();
      return a;
    })));
    expect(busy).toBe(8);
    expect(answers.filter((a) => a.ok).length).toBe(32);
    ws.close();
    await s.close();
  });
  it('rejects a message of more than 1 MiB', async () => {
    const ws = await socket();
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    ws.send(JSON.stringify({ id: 1, ch: 'rowsCount', args: ['x'.repeat(1024 * 1024 + 10)] }));
    expect(await closed).toBe(1009);
  });
  it('starts a new data process after one ended unasked, and closes the sockets of the dead one', async () => {
    let started = 0, crash = (): void => undefined;
    const { s, url, login } = await start({ factory: (onEvent, onExit) => { started++; crash = () => onExit(1); return inProcess()(onEvent, onExit); } });
    const c = (await login()).headers.get('set-cookie')!.split(';')[0]!;
    const open = () => new Promise<WebSocket>((resolve) => { const w = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie: c, origin: url } }); w.on('open', () => resolve(w)); });
    const a = await open();
    expect((await ask(a, 'rowsCount', ['Clients'])).value).toBe(2);
    const closed = new Promise<number>((r) => a.on('close', (code) => r(code)));
    crash();
    expect(await closed).toBe(1011);
    const b = await open();
    expect((await ask(b, 'rowsCount', ['Clients'])).value).toBe(2);
    expect(started).toBe(2);
    b.close();
    await s.close();
  });
  it('writes a safe Location, and does not believe X-Forwarded-Proto without trustProxy', async () => {
    const r = await fetch(`${origin}//evil.example/x?token=dev-token`, { redirect: 'manual', headers: { 'x-forwarded-proto': 'https' } });
    expect(r.headers.get('location')).toMatch(/^\/(?!\/)/);
    expect(r.headers.get('set-cookie')).not.toContain('Secure');
    const t = await start({ trustProxy: true });
    expect((await fetch(`${t.url}/?token=dev-token`, { redirect: 'manual', headers: { 'x-forwarded-proto': 'https' } })).headers.get('set-cookie')).toContain('; Secure');
    await t.s.close();
  });
});

describe('the web server: attachments (G3)', () => {
  const dl = (id: number, c: string | null = cookie) => get(`/api/attachment/Docs/Pieces/1/${id}`, c);
  it('a file is a download, whatever its type: octet-stream, attachment, nosniff, sandboxed; never inline', async () => {
    await (await socket()).close; // the session opens with the first socket
    const ws = await socket();
    expect((await ask(ws, 'rowsCount', ['Clients'])).ok).toBe(true);
    const list = (await ask(ws, 'attList', ['Docs', 'Pieces', 1])).value as { id: number; name: string }[];
    expect(list.map((x) => x.name)).toEqual(['note.txt', 'page.html', 'run.exe']);
    for (const f of list) {
      const r = await dl(f.id);
      expect(r.status, f.name).toBe(200);
      expect(r.headers.get('content-type')).toBe('application/octet-stream');
      expect(r.headers.get('content-disposition')).toMatch(new RegExp(`^attachment; filename="${f.name.replace('.', '\.')}"`));
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('content-security-policy')).toBe('sandbox');
    }
    expect(await (await dl(list[0]!.id)).text()).toBe('hello');
    expect((await dl(999)).status).toBe(404);
    expect((await dl(list[0]!.id, null)).status).toBe(401);
    expect((await get('/api/attachment/Docs/Pieces/1')).status).toBe(404);
    ws.close();
  });
  it('there is no upload: a POST is refused before its body is read, attAdd is refused on the socket', async () => {
    const ws = await socket();
    expect((await ask(ws, 'attAdd', ['Docs', 'Pieces', 1])).message).toBe('bc:webRefused|later');
    const body = new FormData();
    body.set('file', new File(['x'], 'a.txt'));
    expect((await fetch(`${origin}/api/attachment/Docs/Pieces/1`, { method: 'POST', body, headers: { cookie, origin } })).status).toBe(405);
    ws.close();
  });
});

describe('the web server: live refresh by push (G3)', () => {
  it('a write by one login reaches the other logins at once (refreshSeconds is 60), not the writer', async () => {
    const other = (await fetch(`${origin}/?token=dev-token`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0]!;
    const a = await socket(), b = await socket({ cookie: other });
    const pushes = (ws: WebSocket) => { const got: string[] = []; ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.push) got.push(m.push); }); return got; };
    const ga = pushes(a), gb = pushes(b);
    expect((await ask(a, 'rowsCount', ['Clients'])).value).toBe(2);
    expect((await ask(b, 'rowsCount', ['Clients'])).value).toBe(2);
    const id = ((await ask(a, 'rowsPage', ['Clients', { offset: 0, limit: 1 }])).value as { rows: { rowid: unknown }[] }).rows[0]!.rowid;
    expect((await ask(a, 'rowsUpdate', ['Clients', id, { Ville: 'Pau' }])).value).toMatchObject({ ok: true });
    for (let i = 0; i < 40 && !gb.includes(CH.baseDataChanged); i++) await new Promise((r) => setTimeout(r, 50));
    expect(gb).toContain(CH.baseDataChanged);
    expect(ga).not.toContain(CH.baseDataChanged);
    a.close(); b.close();
  });
});

describe('failure (G7): what a driver says stays in the log', () => {
  it('keeps the code of a server error and drops the text', async () => {
    const { failure } = await import('./http');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(failure(new Error('bc:serverError|connection|connect ECONNREFUSED 10.0.0.5:5432'))).toBe('bc:serverError|connection|see the server log');
    expect(failure(new Error('bc:serverError|rateLimited|Too many calls, slow down'))).toBe('bc:serverError|rateLimited|Too many calls, slow down');
    expect(failure(new Error('bc:notFound'))).toBe('bc:notFound');
    quiet.mockRestore();
  });
});
