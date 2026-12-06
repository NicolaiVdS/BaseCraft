import { expect, test, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

// The web server (G1) on a published base linked to a live PostgreSQL: the renderer, unchanged, shows the server's rows in a browser;
// design and writes are refused; the server answers only a browser that has its token's cookie.
const PG_URL = process.env.BASECRAFT_WEB_PG_URL ?? 'postgres://postgres:g1web@127.0.0.1:15441/postgres';
const pgConfig = () => { const u = new URL(PG_URL); return { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }; };
type Win = { basecraft: Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>> };

let dir: string, server: ChildProcess, url: string, token: string;
const log: string[] = [];

test.beforeAll(async () => {
  test.setTimeout(240_000); // the base is built by the Session's own code through Vite's loader: about a minute on a busy machine
  const c = new pg.Client(pgConfig());
  await c.connect().catch((e) => { throw new Error(`no PostgreSQL at ${PG_URL} (BASECRAFT_WEB_PG_URL): ${e.message}`); });
  await c.end();
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-e2e-')));
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-base.ts', dir], { env, stdio: 'inherit' });
  const u = new URL(PG_URL);
  token = 'e2e-token-0123456789abcdef';
  server = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'demo.basecraftr'), '--port', '0', '--dev', 'true', '--token', token, '--python', 'build/python'],
    { env: { ...env, BASECRAFT_WEB_DB_USER: decodeURIComponent(u.username), BASECRAFT_WEB_DB_PASSWORD: decodeURIComponent(u.password) } });
  url = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    server.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
    server.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    server.on('exit', (code) => reject(new Error(`the server ended (${code}): ${log.join('')}`)));
  });
});
test.afterAll(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => server.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const c = new pg.Client(pgConfig());
  await c.connect(); await c.query('DROP TABLE IF EXISTS g1_clients'); await c.end();
});

const open = async (page: Page) => { await page.goto(`${url}?token=${token}`); await expect(page.getByTestId('nav-item-g1_clients')).toBeVisible({ timeout: 20000 }); };
const call = (page: Page, group: string, method: string, ...args: unknown[]) =>
  page.evaluate(([g, m, a]) => (window as unknown as Win).basecraft[g as string]![m as string]!(...(a as unknown[])).then(() => 'ok', (e: Error) => e.message), [group, method, args] as const);

test('no token, no page: the server answers nothing to a browser without its cookie', async ({ page }) => {
  const r = await page.goto(url);
  expect(r!.status()).toBe(401);
  expect((await page.request.get(`${url}assets/x.js`)).status()).toBe(401);
  expect((await page.goto(`${url}?token=wrong`))!.status()).toBe(401);
  await page.waitForTimeout(1500); // a wrong token delays the next attempt (G2 limits)
});

test('a datasheet and a form show the PostgreSQL rows, in an isolated page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); }); // the server's policy blocks nothing the app needs
  await open(page);
  expect(await page.evaluate(() => (window as unknown as { crossOriginIsolated: boolean }).crossOriginIsolated)).toBe(true); // COOP/COEP: Pyodide's precondition
  await page.getByTestId('nav-item-g1_clients').dblclick();
  await expect(page.getByTestId('nav-record-count')).toContainText('3');
  await expect(page.getByTestId('glide-cell-2-0')).toHaveText('Dupont');
  await expect(page.getByTestId('glide-cell-2-2')).toHaveText('Durand');
  await page.getByTestId('nav-item-form-F_Clients').dblclick();
  await expect(page.getByTestId('nav-record-count')).toContainText('3');
  await expect(page.locator('input[value="Dupont"]').first()).toBeVisible();
  // the Python runtime's files come from the same origin, under the isolation headers
  expect(await page.evaluate(async () => (await fetch('/python/pyodide.asm.wasm')).ok)).toBe(true);
  expect(errors).toEqual([]);
});

test('design and files are refused; reads still work (dev mode: no whitelist, so rows are written: G3)', async ({ page }) => {
  await open(page);
  for (const [g, m, ...a] of [['objects', 'save', 'form', 'X', {}, null], ['tables', 'drop', 'g1_clients'],
    ['base', 'saveAs'], ['links', 'create', '/etc/passwd', ['x']], ['importText', 'run', '/etc/passwd', {}, {}]] as [string, string, ...unknown[]][]) {
    expect(await call(page, g, m, ...a), `${g}.${m}`).toContain('bc:runtimeBase');
  }
  expect(await call(page, 'rows', 'count', 'g1_clients')).toBe('ok');
  const state = await page.evaluate(() => (window as unknown as Win).basecraft.base!.state!());
  expect(JSON.stringify(state)).not.toContain(dir); // the server's folders stay on the server
  await page.getByTestId('nav-item-g1_clients').dblclick();
  await expect(page.getByTestId('glide-cell-2-1')).toHaveText('Martin');
  // the server's rows are intact
  const c = new pg.Client(pgConfig());
  await c.connect();
  expect((await c.query('SELECT count(*)::int AS n FROM g1_clients')).rows[0].n).toBe(3);
  await c.end();
});

test('Python runs in the real worker under the isolation headers, reads the server table, and writes it through the API (G3)', async ({ page }) => {
  test.setTimeout(240_000);
  type Py = { __bcPython: { immediate(line: string): Promise<string> } };
  const imm = (line: string) => page.evaluate((l) => (window as unknown as Py).__bcPython.immediate(l).then((v) => `ok:${v}`, (e: Error) => `err:${e.message}`), line);
  await page.goto(`${url}?token=${token}&bc-e2e=1`);
  await expect(page.getByTestId('nav-item-g1_clients')).toBeVisible({ timeout: 20000 });
  const blocked: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) blocked.push(m.text()); });
  expect(await imm('?6*7')).toBe('ok:42'); // Pyodide, its worker and the SharedArrayBuffer bridge, from /python/ under COEP
  expect(await imm('?len(db.open_recordset("g1_clients"))')).toBe('ok:3'); // worker -> bridge -> renderer -> WebSocket -> Session -> PostgreSQL
  expect(await imm('?sorted(r["nom"] for r in db.open_recordset("g1_clients"))[0]')).toBe('ok:Dupont');
  expect(await imm('db.open_recordset("g1_clients").add({"nom": "Eve", "ville": "Paris"})')).not.toMatch(/^err:/); // dev mode has no whitelist: the write goes through
  expect(await imm('db.execute("DELETE FROM g1_clients")')).toMatch(/^err:.*SQL/); // SQL text is refused on the web, with its own message
  expect(blocked).toEqual([]);
  const c = new pg.Client(pgConfig());
  await c.connect();
  expect((await c.query('SELECT count(*)::int AS n FROM g1_clients')).rows[0].n).toBe(4);
  await c.query("DELETE FROM g1_clients WHERE nom = 'Eve'");
  await c.end();
});

test('Python msgbox shows the desktop modal in the browser and returns the clicked answer', async ({ page }) => {
  test.setTimeout(240_000);
  type Py = { __bcPython: { immediate(line: string): Promise<string> } };
  await page.goto(`${url}?token=${token}&bc-e2e=1`);
  await expect(page.getByTestId('nav-item-g1_clients')).toBeVisible({ timeout: 20000 });
  const run = page.evaluate(() => (window as unknown as Py).__bcPython.immediate('?msgbox("Delete it?", "yes_no", "Check")').then((v) => `ok:${v}`, (e: Error) => `err:${e.message}`));
  await expect(page.getByTestId('macro-msgbox-text')).toHaveText('Delete it?', { timeout: 120_000 });
  await page.getByTestId('macro-msgbox-no').click();
  expect(await run).toContain('no');
});

test('settings are the browser\'s own', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as Win).basecraft.app!.setTheme!('dark'));
  await page.reload();
  expect(await page.evaluate(async () => ((await (window as unknown as Win).basecraft.app!.getSettings!()) as unknown as { theme: string }).theme)).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('bc.settings'))).toContain('dark');
});
