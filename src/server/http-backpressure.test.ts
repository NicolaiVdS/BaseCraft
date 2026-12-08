// A browser that does not read what the server sends is cut off once nothing is taken for a while; one that reads slowly, or that pauses, keeps working, and a push never closes it.
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { publishedBase } from './fixture';
import { createWebServer } from './http';
import { inProcess } from './session-link';

let dirs: string[] = [];
let server: ReturnType<typeof createWebServer>;
let origin: string, cookie: string;
const MB = 1024 ** 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  const { dir, base } = publishedBase();
  const www = fs.mkdtempSync(join(os.tmpdir(), 'bcwww-'));
  dirs = [dir, www];
  fs.mkdirSync(join(www, 'client')); fs.mkdirSync(join(www, 'python'));
  server = createWebServer({ mode: 'dev', app: null, clientDir: join(www, 'client'), pythonDir: join(www, 'python'), token: 'dev-token', host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US',
    factory: inProcess(), fakeServer: true, login: { user: 'ana', password: 'secret' }, refreshSeconds: 60, idleSeconds: 60, stallSeconds: 8 });
  origin = `http://127.0.0.1:${await server.listen()}`;
  cookie = (await fetch(`${origin}/?token=dev-token`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0]!;
});
afterEach(async () => { await server.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const socket = () => new Promise<WebSocket>((resolve, reject) => {
  const ws = new WebSocket(`${origin.replace('http', 'ws')}/ws`, { headers: { cookie, origin } });
  ws.on('open', () => resolve(ws)); ws.on('error', reject);
});
const raw = (ws: WebSocket) => (ws as unknown as { _socket: { pause(): void; resume(): void } })._socket;
const get = (p: string) => fetch(`${origin}${p}`, { headers: { cookie } });
const tabs = () => server.sessions().reduce((n, s) => n + s.tabs, 0);

describe('downloads', () => {
  it('a page with a dozen attachments gets all of them: those over the limit of the login wait for their turn', async () => {
    const ws = await socket(); // the session opens with the first tab
    await new Promise((r) => { ws.send(JSON.stringify({ id: 1, ch: 'baseTheme', args: [] })); ws.once('message', r); });
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => get(`/api/attachment/Docs/Pieces/1/${(i % 3) + 1}`)));
    expect(rs.map((r) => r.status)).toEqual(Array(12).fill(200));
    for (const r of rs) await r.arrayBuffer();
    ws.close();
  });
});

describe('what waits to be sent to a connection', () => {
  it('a browser that never reads is cut off once the socket has taken nothing for a while', async () => {
    const ws = await socket();
    await sleep(100);
    expect(tabs()).toBe(1);
    raw(ws).pause();
    const chunk = 'x'.repeat(MB);
    for (let i = 0; i < 80; i++) { server.announce('big', chunk); await sleep(10); } // far more than the kernel buffers hold
    for (let i = 0; i < 20 && tabs() > 0; i++) await sleep(1000);
    expect(tabs()).toBe(0);
    ws.terminate();
  }, 60_000);
  it('a browser that reads slowly or pauses gets everything, a push does not close it, and its calls are answered', async () => {
    const ws = await socket();
    const got: number[] = [];
    ws.on('message', (d) => { const m = JSON.parse(String(d)) as { push?: string; value?: string }; if (m.push === 'big') got.push(m.value!.length); });
    raw(ws).pause();
    const chunk = 'y'.repeat(MB);
    for (let i = 0; i < 12; i++) { server.announce('big', chunk); await sleep(30); }
    server.announce('small', 1); // a small push while the big ones drain
    expect(tabs()).toBe(1);
    await sleep(6000); // a pause of 6 s
    expect(tabs()).toBe(1);
    raw(ws).resume();
    for (let i = 0; i < 100 && got.length < 12; i++) await sleep(50);
    expect(got).toHaveLength(12);
    const answer = await new Promise<{ ok: boolean }>((resolve) => { ws.once('message', (d) => resolve(JSON.parse(String(d)))); ws.send(JSON.stringify({ id: 1, ch: 'baseTheme', args: [] })); });
    expect(answer.ok).toBe(true);
    expect(tabs()).toBe(1);
    ws.close();
  }, 60_000);
});
