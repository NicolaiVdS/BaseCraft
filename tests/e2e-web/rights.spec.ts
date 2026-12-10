import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

// M25: the rights ticked in Publish for web are what the server enforces, on a live PostgreSQL, by direct calls of the page's own API (the socket), with application accounts
// (roles come from the users file, so they can be withdrawn while a page is open).
const PG_URL = process.env.BASECRAFT_WEB_PG_URL_G7 ?? 'postgres://postgres:g7admin@127.0.0.1:15447/postgres';
const pgConfig = () => { const u = new URL(PG_URL); return { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }; };
type Win = { basecraft: Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>> };
let dir: string, proc: ChildProcess, url: string, users: string;
const env = (): NodeJS.ProcessEnv => { const e: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL, BASECRAFT_WEB_AUDIT: join(dir, 'admin-audit.log') }; delete e.ELECTRON_RUN_AS_NODE; return e; };
const cli = (...a: string[]) => execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', ...a, '--users', users], { env: { ...env(), BASECRAFT_WEB_NEW_PASSWORD: 'long enough password' } });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-rights-')));
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-rights-base.ts', dir], { env: env(), stdio: 'inherit' });
  users = join(dir, 'users.json');
  for (const [n, r] of [['clerk', 'staff'], ['sales', 'sales'], ['boss', 'boss,sales']]) cli('add', '--name', n!, '--roles', r!);
  const u = new URL(PG_URL);
  proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'r.basecraftr'), '--port', '0', '--python', 'build/python', '--audit', join(dir, 'audit.log'), '--refresh', '300', '--auth', 'app', '--users', users],
    { env: { ...env(), BASECRAFT_WEB_DB_USER: decodeURIComponent(u.username), BASECRAFT_WEB_DB_PASSWORD: decodeURIComponent(u.password) } });
  url = await new Promise<string>((resolve, reject) => {
    const log: string[] = [], t = setTimeout(() => reject(new Error(`no start: ${log.join('')}`)), 30000);
    proc.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
    proc.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc.on('exit', (c) => reject(new Error(`ended (${c}): ${log.join('')}`)));
  });
});
test.afterAll(async () => {
  if (proc.exitCode === null) { proc.kill(); await new Promise((r) => proc.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const c = new pg.Client(pgConfig()); await c.connect(); await c.query('DROP TABLE IF EXISTS r_cust'); await c.end();
});
test.beforeEach(async () => {
  const c = new pg.Client(pgConfig()); await c.connect();
  await c.query(`TRUNCATE r_cust RESTART IDENTITY; INSERT INTO r_cust (name, phone, salary) VALUES ('Ann','1',100),('Bob','2',200),('Cy','3',300)`); await c.end();
});
const sql = async <T = Record<string, unknown>>(q: string): Promise<T[]> => { const c = new pg.Client(pgConfig()); await c.connect(); try { return (await c.query(q)).rows as T[]; } finally { await c.end(); } };
const as = async (browser: Browser, user: string): Promise<Page> => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(url); await page.fill('#u', user); await page.fill('#p', 'long enough password'); await page.click('#b');
  await expect(page.getByTestId('nav-item-form-FC')).toBeVisible({ timeout: 30000 });
  return page;
};
const call = (page: Page, group: string, method: string, ...args: unknown[]) =>
  page.evaluate(([g, m, a]) => (window as unknown as Win).basecraft[g as string]![m as string]!(...(a as unknown[])).then((v) => ({ ok: v }), (e: Error) => ({ err: e.message })), [group, method, args] as const);

/** The reference of the row whose name is `name`, as the server gives it. */
const rid = async (page: Page, name: string) => ((await call(page, 'rows', 'page', 'r_cust', { offset: 0, limit: 50 })) as { ok: { rows: { rowid: unknown; values: unknown[] }[] } }).ok.rows.find((r) => r.values[1] === name)!.rowid;

test('change without add, one column only, a key, a query, a bulk paste: refused whatever the page sends, and nothing is written', async ({ browser }) => {
  const clerk = await as(browser, 'clerk');
  const [r1, r2] = [await rid(clerk, 'Ann'), await rid(clerk, 'Bob')];
  expect(await call(clerk, 'rows', 'update', 'r_cust', r1, { name: 'Anna' })).toHaveProperty('ok');
  expect(await call(clerk, 'rows', 'update', 'r_cust', r1, { phone: '9', salary: 1 })).toEqual({ err: expect.stringContaining('bc:webRefused|rights|r_cust.salary') });
  expect(await call(clerk, 'rows', 'update', 'r_cust', r1, { id: 77 })).toEqual({ err: expect.stringContaining('bc:webRefused|rights') });
  expect(await call(clerk, 'rows', 'insert', 'r_cust', { name: 'New' })).toEqual({ err: expect.stringContaining('bc:webRefused|rights|r_cust') });
  expect(await call(clerk, 'rows', 'delete', 'r_cust', [r2])).toEqual({ err: expect.stringContaining('bc:webRefused|rights|r_cust') });
  expect(await call(clerk, 'rows', 'insertMany', 'r_cust', [{ name: 'X' }])).toHaveProperty('err');
  // a record through the query: its column outside the list, then inside it
  expect(await call(clerk, 'sources', 'save', { kind: 'query', name: 'Q_Cust' }, { rowid: r2, values: { salary: 1 } })).toEqual({ err: expect.stringContaining('bc:webRefused|rights|r_cust.salary') });
  expect(await call(clerk, 'sources', 'save', { kind: 'query', name: 'Q_Cust' }, { rowid: null, values: { name: 'Q' } })).toHaveProperty('err');   // FQ has no Add
  expect(await call(clerk, 'sources', 'save', { kind: 'query', name: 'Q_Cust' }, { rowid: r2, values: { name: 'Robert' } })).toHaveProperty('ok');
  // an action query that is not published does not exist
  expect(await call(clerk, 'queries', 'runAction', { kind: 'query', name: 'Q_Nope' }, {})).toHaveProperty('err');
  expect(await call(clerk, 'queries', 'runAction', { kind: 'sql', sql: 'DELETE FROM r_cust' }, {})).toHaveProperty('err');
  expect(await sql('SELECT id, name, phone, salary FROM r_cust ORDER BY id')).toEqual([
    { id: 1, name: 'Anna', phone: '1', salary: 100 }, { id: 2, name: 'Robert', phone: '2', salary: 200 }, { id: 3, name: 'Cy', phone: '3', salary: 300 }]);
});

test('add for sales only, delete for boss only; a column outside the list is refused on insert too', async ({ browser }) => {
  const sales = await as(browser, 'sales');
  expect(await call(sales, 'rows', 'insert', 'r_cust', { name: 'Dee', salary: 5 })).toEqual({ err: expect.stringContaining('r_cust.salary') });
  expect(await call(sales, 'rows', 'insert', 'r_cust', { name: 'Dee', phone: '4' })).toHaveProperty('ok');
  const dee = await rid(sales, 'Dee');
  expect(await call(sales, 'rows', 'delete', 'r_cust', [dee])).toEqual({ err: expect.stringContaining('bc:webRefused|rights|r_cust') });
  const boss = await as(browser, 'boss');
  expect(await call(boss, 'rows', 'delete', 'r_cust', [dee])).toHaveProperty('ok');
  expect((await sql('SELECT count(*)::int AS n FROM r_cust'))[0]).toEqual({ n: 3 });
});

test('the roles withdrawn while the page is open: the next call is refused', async ({ browser }) => {
  const sales = await as(browser, 'sales');
  expect(await call(sales, 'rows', 'insert', 'r_cust', { name: 'Eve' })).toHaveProperty('ok');
  cli('roles', '--name', 'sales', '--roles', 'nobody');
  const r = await call(sales, 'rows', 'insert', 'r_cust', { name: 'Fay' });
  expect(r).toHaveProperty('err');
  expect((await sql<{ name: string }>("SELECT name FROM r_cust WHERE name = 'Fay'")).length).toBe(0);
  cli('roles', '--name', 'sales', '--roles', 'sales');
});

test('on a phone the pane is hidden at the start, and the session bar does not cover the status bar', async ({ browser }) => {
  const page = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
  await page.goto(url); await page.fill('#u', 'clerk'); await page.fill('#p', 'long enough password'); await page.click('#b');
  await expect(page.getByTestId('web-session-bar')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('nav-show')).toBeVisible();   // the application shows the pane again once its session is read: the page hides it each time until the first touch
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('nav-pane')).toBeHidden();
  const bar = (await page.getByTestId('web-session-bar').boundingBox())!, status = (await page.locator('footer.status').boundingBox())!;
  expect(bar.y + bar.height <= status.y || bar.y >= status.y + status.height).toBe(true);
});
