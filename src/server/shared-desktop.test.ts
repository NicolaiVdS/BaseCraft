// G8: a base the desktop has open, served to browsers over HTTPS. The "desktop" is an in-process data host opened as Electron's main process opens it (no `web`, with its lock); the browsers' sessions
// attach to it (sharedHost): one writer, the whitelist and the accounts as ever.
import fs from 'node:fs';
import net from 'node:net';
import https from 'node:https';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CH, type SessionState } from '../shared/api';
import { createBaseFile, openBaseFile } from '../main/db/file-format';
import { createTable } from '../main/db/schema';
import { makeCertificate } from '../main/serve/cert';
import { f, t } from '../shared/test-fixtures';
import { emptyWebApp, type WebApp } from '../shared/web-app';
import { Accounts } from './accounts';
import { memoryAudit } from './audit';
import { createWebServer, type WebServer } from './http';
import { inProcess, sharedHost } from './session-link';

const dirs: string[] = [];
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const whitelist: WebApp = { ...emptyWebApp(), tables: [{ name: 'Items', read: ['*'], insert: ['staff'], update: ['staff'], delete: ['staff'] }] }; // Secret is not published

async function boot(extra: Record<string, unknown> = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcg8-')));
  dirs.push(dir);
  const base = join(dir, 'desk.basecraft');
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  createTable(db, t('Items', [f('Name', 'shortText'), f('Qty', 'number')]));
  createTable(db, t('Secret', [f('Code', 'shortText')]));
  db.exec("INSERT INTO Items (Name, Qty) VALUES ('first', 1); INSERT INTO Secret (Code) VALUES ('x')");
  db.close();
  const desk = inProcess()(() => undefined, () => undefined);
  let state = (await desk.call('open', [{ path: base, create: false, appVersion: '0.0.0', region: 'en-US', sessionId: 'desk', shared: { openMode: 'shared', updateRetries: 2, updateRetryMs: 250 } }])) as SessionState;
  closers.push(() => desk.close());
  fs.mkdirSync(join(dir, 'client')); fs.mkdirSync(join(dir, 'python')); fs.writeFileSync(join(dir, 'client/index.html'), '<html>app</html>');
  const accounts = new Accounts(join(dir, 'users.json'));
  await accounts.add('ana', 'ana long password', ['staff']);
  await accounts.add('viewer', 'viewer long password', ['reader']);
  const cert = makeCertificate(['localhost', '127.0.0.1']);
  const audit = memoryAudit();
  const wrote: number[] = [];
  const s: WebServer = createWebServer({ mode: 'app', app: whitelist, accounts, audit, tls: { key: cert.key, cert: cert.cert }, shared: { state: () => state }, factory: sharedHost((m, a) => desk.call(m, a)),
    clientDir: join(dir, 'client'), pythonDir: join(dir, 'python'), host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US', refreshSeconds: 60, idleSeconds: 60, onWrite: () => wrote.push(1), ...extra });
  closers.push(() => s.close());
  const port = await s.listen();
  const origin = `https://127.0.0.1:${port}`;
  const req = (path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const r = https.request({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', ca: cert.cert, servername: 'localhost', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json', origin }), ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text: d }));
    });
    r.on('error', reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const signIn = async (user: string, password: string) => { const r = await req('/api/login', { user, password }); return { r, cookie: String(r.headers['set-cookie']?.[0] ?? '').split(';')[0]! }; };
  const socket = (cookie: string) => new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, { ca: cert.cert, servername: 'localhost', headers: { cookie, origin } } as WebSocket.ClientOptions);
    ws.on('open', () => { closers.push(async () => ws.close()); resolve(ws); }); ws.on('error', reject);
  });
  return { port, s, desk, setContent: (c: SessionState['content']) => { state = { ...state, content: c }; }, req, signIn, socket, audit, wrote, accounts, cert };
}
const ask = (ws: WebSocket, ch: string, args: unknown[] = []) => new Promise<{ ok: boolean; value?: unknown; message?: string }>((resolve) => {
  const id = Math.floor(Math.random() * 1e9);
  const on = (d: WebSocket.RawData) => { const m = JSON.parse(String(d)); if (m.id === id) { ws.off('message', on); resolve(m); } };
  ws.on('message', on); ws.send(JSON.stringify({ id, ch, args }));
});
const pushes = (ws: WebSocket) => { const got: string[] = []; ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.push) got.push(m.push); }); return got; };
const waitFor = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 30)); };

describe('the desktop serving its local base over HTTPS', () => {
  it('signs in with a BaseCraft account on a Secure cookie, and the desktop base shows its real state', async () => {
    const { signIn, req, socket } = await boot();
    const { r, cookie } = await signIn('ana', 'ana long password');
    expect(r.status).toBe(200);
    expect(String(r.headers['set-cookie'])).toMatch(/^__Host-bc_session=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+; Secure/);
    expect(JSON.parse((await req('/api/me', undefined, { cookie })).text)).toMatchObject({ user: 'ana', roles: ['staff'] });
    const ws = await socket(cookie);
    const st = (await ask(ws, 'baseState')).value as Record<string, unknown>;
    expect(st).toMatchObject({ fileName: 'desk.basecraft', readOnly: false, content: 'none' });
    expect(st.readOnlyReason).toBeUndefined();
    expect(JSON.stringify(st)).not.toContain(os.tmpdir().replace(/\\/g, '\\\\'));
  });

  it('follows the content decision of the desktop: disabled there, disabled here', async () => {
    const { signIn, socket, setContent } = await boot();
    const ws = await socket((await signIn('ana', 'ana long password')).cookie);
    expect(((await ask(ws, 'baseState')).value as { content: string }).content).toBe('none');
    setContent('disabled');
    expect(((await ask(ws, 'baseState')).value as { content: string }).content).toBe('disabled');
    setContent('enabled');
    expect(((await ask(ws, 'baseState')).value as { content: string }).content).toBe('enabled');
  });

  it('lets a browser edit the local table, and the desktop (the single writer) sees the row; a desktop write shows in the browser', async () => {
    const { signIn, socket, desk, wrote, audit } = await boot();
    const ws = await socket((await signIn('ana', 'ana long password')).cookie);
    const ins = await ask(ws, 'rowsInsert', ['Items', { Name: 'from the web', Qty: 7 }]);
    expect(ins.ok, ins.message).toBe(true);
    expect(await desk.call('count', ['Items', []])).toBe(2);
    expect(wrote.length).toBe(1);
    expect(audit.events.find((e) => e.ev === 'write')).toMatchObject({ user: 'ana', ch: 'rowsInsert', what: 'Items' });
    const id = (ins.value as { rowid: number }).rowid;
    const upd = await ask(ws, 'rowsUpdate', ['Items', id, { Qty: 8 }, { Qty: 7 }]);
    expect(upd.ok, upd.message).toBe(true);
    // the other direction: the desktop writes, the browser reads the new value
    await desk.call('update', ['Items', 1, { Name: 'edited on the desktop' }, undefined]);
    const page = (await ask(ws, 'rowsPage', ['Items', { offset: 0, limit: 10 }])).value as { rows: { values: unknown[] }[] };
    expect(page.rows.map((r) => r.values[0])).toContain('edited on the desktop');
    expect(page.rows.map((r) => r.values[0])).toContain('from the web');
    expect((await ask(ws, 'rowsDelete', ['Items', [id]])).ok).toBe(true);
    expect(await desk.call('count', ['Items', []])).toBe(1);
  });

  it('refuses what the whitelist and the roles refuse, as ever', async () => {
    const { signIn, socket, desk, audit } = await boot();
    const viewer = await socket((await signIn('viewer', 'viewer long password')).cookie);
    expect((await ask(viewer, 'rowsCount', ['Items'])).value).toBe(1);
    const w = await ask(viewer, 'rowsInsert', ['Items', { Name: 'no' }]);
    expect(w.ok).toBe(false);
    expect(w.message).toMatch(/^bc:/);
    expect(await desk.call('count', ['Items', []])).toBe(1);
    const secret = await ask(viewer, 'rowsCount', ['Secret']); // unpublished: it does not exist for the web
    expect(secret.ok).toBe(false);
    expect(secret.message).toBe('bc:notFound');
    const staff = await socket((await signIn('ana', 'ana long password')).cookie);
    expect((await ask(staff, 'rowsInsert', ['Secret', { Code: 'y' }])).message).toBe('bc:notFound');
    for (const ch of ['tablesSave', 'objectsSave', 'baseSaveAs', 'baseClose']) expect((await ask(staff, ch, [])).message, ch).toBe('bc:runtimeBase');
    expect(audit.events.filter((e) => e.ev === 'refused').length).toBeGreaterThan(0);
  });

  it('a browser Stop never cancels the desktop, and closing the server leaves the desktop host open', async () => {
    const { signIn, socket, s, desk } = await boot();
    const ws = await socket((await signIn('ana', 'ana long password')).cookie);
    expect((await ask(ws, 'queriesCancel')).ok).toBe(true);
    await s.close();
    expect(await desk.call('count', ['Items', []])).toBe(1);
  });

  it('tells every tab before it stops, lists who is connected, and tells the browsers when the desktop wrote', async () => {
    const { signIn, socket, s } = await boot();
    const ws = await socket((await signIn('ana', 'ana long password')).cookie);
    await ask(ws, 'rowsCount', ['Items']);
    const got = pushes(ws);
    expect(s.sessions()).toMatchObject([{ user: 'ana', tabs: 1 }]);
    s.changed();
    await waitFor(() => got.includes(CH.baseDataChanged));
    expect(got).toContain(CH.baseDataChanged);
    s.announce('serverStopping');
    await waitFor(() => got.includes('serverStopping'));
    expect(got).toContain('serverStopping');
  });

  it('refuses a plain HTTP client on its port, and a Host that is not this PC\'s when publicHost is set', async () => {
    const { s, req } = await boot({ publicHost: ['127.0.0.1:1'] });
    expect((await req('/')).status).toBe(421);
    expect((await req('/healthz')).status).toBe(200);
    expect(s.sessions()).toEqual([]);
  });
});

describe('HTTPS hardening', () => {
  it('sends Strict-Transport-Security, and takes only an Origin of the same scheme, host and port', async () => {
    const { req, port } = await boot();
    expect((await req('/')).headers['strict-transport-security']).toBe('max-age=86400');
    for (const origin of ['http://127.0.0.1', `http://127.0.0.1:${port}`, 'https://127.0.0.1:1', 'https://127.0.0.1']) expect((await req('/api/login', { user: 'ana', password: 'ana long password' }, { origin })).status, origin).toBe(403);
    expect((await req('/api/login', { user: 'ana', password: 'ana long password' })).status).toBe(200);
  });
  it('closes a connection that never completes its TLS handshake', async () => {
    const { port } = await boot({ handshakeTimeoutSeconds: 0.3 });
    const closed = await new Promise<boolean>((resolve) => { const c = net.connect(port, '127.0.0.1'); c.on('close', () => resolve(true)); c.on('error', () => undefined); setTimeout(() => { c.destroy(); resolve(false); }, 3000); });
    expect(closed).toBe(true);
  });
});
