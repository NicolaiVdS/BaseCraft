import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

// G2: accounts, roles, whitelist and enforcement against a live PostgreSQL 16 with two logins of different rights and a row-level-security policy.
// Database accounts: the database decides the rows (RLS) and the tables (grants) through BaseCraft. Application accounts: roles of the users file.
const PG_URL = process.env.BASECRAFT_WEB_PG_URL_G2 ?? 'postgres://postgres:g2admin@127.0.0.1:15442/postgres';
const pgConfig = () => { const u = new URL(PG_URL); return { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }; };
type Win = { basecraft: Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>> };
type Started = { proc: ChildProcess; url: string; log: string[] };

let dir: string;
const started: Started[] = [];

async function startServer(args: string[], env: NodeJS.ProcessEnv): Promise<Started> {
  const log: string[] = [];
  const proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'g2.basecraftr'), '--port', '0', '--python', 'build/python', '--audit', join(dir, `audit-${started.length}.log`), ...args], { env: { ...process.env, ...env } });
  const url = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    proc.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
    proc.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc.on('exit', (code) => reject(new Error(`the server ended (${code}): ${log.join('')}`)));
  });
  const s = { proc, url, log };
  started.push(s);
  return s;
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  const c = new pg.Client(pgConfig());
  await c.connect().catch((e) => { throw new Error(`no PostgreSQL at ${PG_URL} (BASECRAFT_WEB_PG_URL_G2): ${e.message}`); });
  await c.end();
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-g2-')));
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-g2-base.ts', dir], { env, stdio: 'inherit' });
  // application accounts: two users, the second one a manager
  const users = join(dir, 'users.json');
  const run = (a: string[], pw?: string) => execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', ...a, '--users', users], { env: { ...env, BASECRAFT_WEB_AUDIT: join(dir, 'admin-audit.log'), ...(pw ? { BASECRAFT_WEB_NEW_PASSWORD: pw } : {}) } });
  run(['add', '--name', 'clerk', '--roles', 'staff'], 'clerk long password');
  run(['add', '--name', 'boss', '--roles', 'staff,managers'], 'boss long password');
  // database accounts: the web login is the PostgreSQL login
  await startServer(['--auth', 'database', '--users', users], {});
  await startServer(['--auth', 'app', '--users', users], { BASECRAFT_WEB_DB_USER: 'g2_svc', BASECRAFT_WEB_DB_PASSWORD: 'g2_svc-pw' });
});
test.afterAll(async () => {
  for (const s of started) if (s.proc.exitCode === null) { s.proc.kill(); await new Promise((r) => s.proc.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const c = new pg.Client(pgConfig());
  await c.connect(); await c.query('DROP TABLE IF EXISTS g2_clients, g2_secret, g2_hidden'); await c.end();
});

const dbUrl = () => started[0]!.url, appUrl = () => started[1]!.url;
const signIn = async (page: Page, url: string, user: string, password: string) => {
  await page.goto(url);
  await expect(page).toHaveURL(/\/login$/);
  await page.fill('#u', user); await page.fill('#p', password);
  await page.click('#b');
};
const val = (page: Page, group: string, method: string, ...args: unknown[]) =>
  page.evaluate(([g, m, a]) => (window as unknown as Win).basecraft[g as string]![m as string]!(...(a as unknown[])).then((v) => ({ ok: v }), (e: Error) => ({ err: e.message })), [group, method, args] as const);
const names = (v: unknown) => ((v as { ok: { name: string }[] }).ok).map((x) => x.name).sort();
const as = async (browser: Browser, url: string, user: string, password: string) => {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, url, user, password);
  await expect(page.getByTestId('nav-item-g2_clients')).toBeVisible({ timeout: 30000 });
  return page;
};

test('the sign-in page: nothing without it, a refusal says nothing about why, the form signs in and out', async ({ page, request }) => {
  expect((await request.get(`${dbUrl()}assets/x.js`)).status()).toBe(401);
  await signIn(page, dbUrl(), 'g2_alice', 'wrong');
  await expect(page.locator('#e')).not.toHaveText('');
  await expect(page).toHaveURL(/\/login$/);
  await page.waitForTimeout(1500); // a failure delays the next attempt on the account (1 s)
  await page.fill('#u', 'g2_alice'); await page.fill('#p', 'g2_alice-pw'); await page.click('#b');
  await expect(page.getByTestId('nav-item-g2_clients')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('web-session-bar')).toContainText('g2_alice');
  await page.getByTestId('web-sign-out').click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get(`${dbUrl()}api/me`)).status()).toBe(401);
});

test('database accounts: the database enforces the rows (RLS) and the tables (grants) through BaseCraft', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g2_alice', 'g2_alice-pw');
  const bob = await as(browser, dbUrl(), 'g2_bob', 'g2_bob-pw');
  expect(await val(alice, 'rows', 'count', 'g2_clients')).toEqual({ ok: 2 });
  expect(await val(bob, 'rows', 'count', 'g2_clients')).toEqual({ ok: 1 }); // same code, same table: the policy of the bob login
  await alice.getByTestId('nav-item-g2_clients').dblclick();
  await expect(alice.getByTestId('nav-record-count')).toContainText('2');
  await bob.getByTestId('nav-item-g2_clients').dblclick();
  await expect(bob.getByTestId('nav-record-count')).toContainText('1');
  // g2_secret is not open to any role in a database-accounts server (roles [managers], nobody holds it here): the web answers notFound before the database is asked
  expect(await val(alice, 'rows', 'count', 'g2_secret')).toEqual({ err: expect.stringContaining('bc:notFound') });
  expect(names(await val(alice, 'tables', 'list'))).toEqual(['g2_clients']);
  await alice.context().close(); await bob.context().close();
});

test('probing and tampering: unlisted objects, free SQL, subqueries, design and writes all fail, each as a plain refusal', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g2_alice', 'g2_alice-pw');
  const nf = { err: expect.stringContaining('bc:notFound') };
  for (const [g, m, ...a] of [['rows', 'count', 'g2_hidden'], ['rows', 'page', 'g2_hidden', { offset: 0, limit: 5 }], ['tables', 'design', 'g2_hidden'], ['rows', 'count', 'no_such_table'],
    ['sources', 'page', { kind: 'table', name: 'g2_hidden' }, { offset: 0, limit: 5 }], ['sources', 'describe', { kind: 'query', name: 'whatever' }], ['sources', 'page', { kind: 'sql', sql: 'SELECT * FROM g2_hidden' }, { offset: 0, limit: 5 }],
    ['objects', 'get', 'form', 'F_Other']] as [string, string, ...unknown[]][]) expect(await val(alice, g, m, ...a), `${g}.${m}`).toEqual(nf);
  expect(await val(alice, 'sources', 'page', { kind: 'table', name: 'g2_clients' }, { offset: 0, limit: 5, where: '(SELECT 1 FROM g2_hidden) = 1' })).toEqual({ err: expect.stringContaining('bc:invalidArgument') });
  expect(await val(alice, 'rows', 'page', 'g2_clients', { offset: 0, limit: 5, filter: [{ field: 'nom', criteria: 'DLookup("note","g2_hidden")' }] })).toEqual({ err: expect.stringContaining('bc:invalidArgument') });
  expect(await val(alice, 'rows', 'page', 'g2_clients', { offset: 0, limit: 99999 })).toHaveProperty('err');
  for (const [g, m, ...a] of [['tables', 'drop', 'g2_clients'], ['objects', 'save', 'form', 'X', {}, null], ['base', 'saveAs']] as [string, string, ...unknown[]][])
    expect(await val(alice, g, m, ...a), `${g}.${m}`).toEqual({ err: expect.stringContaining('bc:runtimeBase') });
  expect(await val(alice, 'rows', 'insert', 'g2_clients', { nom: 'x' })).toEqual({ err: expect.stringContaining('bc:webRefused|rights|g2_clients') }); // G3: a write is a refusal with its reason (whitelist: no insert role)
  expect((await val(alice, 'objects', 'list', 'form') as { ok: { name: string }[] }).ok.map((o) => o.name)).toEqual(['F_Clients']);
  await alice.context().close();
  const c = new pg.Client(pgConfig());
  await c.connect();
  expect((await c.query('SELECT count(*)::int AS n FROM g2_clients')).rows[0].n).toBe(3);
  await c.end();
});

test('the audit log records sign-ins, failures and refusals, and no password', async () => {
  const text = readFileSync(join(dir, 'audit-0.log'), 'utf8');
  const events = text.trim().split('\n').map((l) => JSON.parse(l) as { ev: string; user?: string });
  expect(events.some((e) => e.ev === 'login.failed' && e.user === 'g2_alice')).toBe(true);
  expect(events.some((e) => e.ev === 'login.ok' && e.user === 'g2_bob')).toBe(true);
  expect(events.some((e) => e.ev === 'refused')).toBe(true);
  expect(events.some((e) => e.ev === 'logout')).toBe(true);
  expect(text).not.toContain('-pw');
});

test('application accounts: roles of the users file open the tables; the service account reads the data', async ({ browser }) => {
  const clerk = await as(browser, appUrl(), 'clerk', 'clerk long password');
  const boss = await as(browser, appUrl(), 'boss', 'boss long password');
  expect(await val(clerk, 'rows', 'count', 'g2_clients')).toEqual({ ok: 3 }); // no row filter of BaseCraft's: the service login's policy shows everything (documented: use database accounts for row rules)
  expect(await val(clerk, 'rows', 'count', 'g2_secret')).toEqual({ err: expect.stringContaining('bc:notFound') });
  expect(await val(boss, 'rows', 'count', 'g2_secret')).toEqual({ ok: 1 });
  expect(names(await val(boss, 'tables', 'list'))).toEqual(['g2_clients', 'g2_secret']);
  expect(names(await val(clerk, 'tables', 'list'))).toEqual(['g2_clients']);
  expect(await val(boss, 'rows', 'count', 'g2_hidden')).toEqual({ err: expect.stringContaining('bc:notFound') });
  // the database account's own password does not sign in here, and the users file's does not sign in to the database server
  const page = await (await browser.newContext()).newPage();
  await signIn(page, appUrl(), 'g2_alice', 'g2_alice-pw');
  await expect(page.locator('#e')).not.toHaveText('');
  await signIn(page, dbUrl(), 'clerk', 'clerk long password');
  await expect(page.locator('#e')).not.toHaveText('');
  await clerk.context().close(); await boss.context().close(); await page.context().close();
});

test('the server refuses a shared token outside --dev', async () => {
  writeFileSync(join(dir, 'x.txt'), '');
  const run = (args: string[]) => { try { execFileSync(process.execPath, ['out-web/server/main.mjs', ...args], { stdio: 'pipe' }); return ''; } catch (e) { return String((e as { stderr: Buffer }).stderr); } };
  expect(run(['--base', join(dir, 'g2.basecraftr'), '--token', 'a-shared-token-0123456789'])).toContain('--dev true only');
});
