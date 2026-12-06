import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import pg from 'pg';

// G6: the sample web application (samples/web-app) in a real Chromium on a live PostgreSQL. Before conversion the Python buttons run SQL text, which the web refuses; after the one-click
// conversion (SQL text to saved queries) they work through the server; a CSV and an XLSX export of the report hold only the columns the report reads (internal_note stays out).
const PG_URL = process.env.BASECRAFT_WEB_PG_URL_G6 ?? 'postgres://postgres:pw@127.0.0.1:55432/postgres';
const pgConfig = () => { const u = new URL(PG_URL); return { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }; };
type Started = { proc: ChildProcess; url: string };

let dir: string;
const started: Started[] = [];

async function startServer(base: string): Promise<Started> {
  const log: string[] = [];
  const u = new URL(PG_URL);
  const proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', base, '--port', '0', '--python', 'build/python', '--audit', join(dir, `audit-${started.length}.log`), '--refresh', '300',
    '--auth', 'app', '--users', join(dir, 'users.json')], { env: { ...process.env, BASECRAFT_WEB_DB_USER: decodeURIComponent(u.username), BASECRAFT_WEB_DB_PASSWORD: decodeURIComponent(u.password) } });
  const url = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    proc.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
    proc.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc.on('exit', (code) => reject(new Error(`the server ended (${code}): ${log.join('')}`)));
  });
  const s = { proc, url };
  started.push(s);
  return s;
}
const build = (folder: string, ...extra: string[]) => {
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'samples/web-app/build-sample.ts', folder, ...extra], { env, stdio: 'inherit' });
};

let plain: Started, converted: Started;
test.beforeAll(async () => {
  test.setTimeout(300_000);
  const c = new pg.Client(pgConfig());
  await c.connect().catch((e) => { throw new Error(`no PostgreSQL at ${PG_URL} (BASECRAFT_WEB_PG_URL_G6): ${e.message}`); });
  await c.end();
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-g6-')));
  build(join(dir, 'plain'));
  build(join(dir, 'converted'), '--convert');
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', 'add', '--name', 'agent', '--roles', 'staff', '--users', join(dir, 'users.json')], { env: { ...env, BASECRAFT_WEB_AUDIT: join(dir, 'admin-audit.log'), BASECRAFT_WEB_NEW_PASSWORD: 'agent long password' } });
  plain = await startServer(join(dir, 'plain', 'helpdesk.basecraftr'));
  converted = await startServer(join(dir, 'converted', 'helpdesk.basecraftr'));
});
test.afterAll(async () => {
  for (const s of started) if (s.proc.exitCode === null) { s.proc.kill(); await new Promise((r) => s.proc.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const c = new pg.Client(pgConfig());
  await c.connect(); await c.query('DROP TABLE IF EXISTS hd_tickets, hd_customers'); await c.end();
});

const sql = async <T = Record<string, unknown>>(q: string): Promise<T[]> => {
  const c = new pg.Client(pgConfig());
  await c.connect();
  try { return (await c.query(q)).rows as T[]; } finally { await c.end(); }
};
const as = async (browser: Browser, url: string): Promise<Page> => {
  const page = await (await browser.newContext({ acceptDownloads: true, locale: 'en-US' })).newPage();
  await page.goto(url);
  await expect(page).toHaveURL(/\/login$/);
  await page.fill('#u', 'agent'); await page.fill('#p', 'agent long password');
  await page.click('#b');
  await expect(page.getByTestId('nav-item-form-F_Tickets')).toBeVisible({ timeout: 30000 });
  return page;
};
const openForm = async (page: Page) => { await page.getByTestId('nav-item-form-F_Tickets').dblclick(); await expect(page.getByTestId('form-run').first()).toBeVisible(); };
const statuses = async () => (await sql<{ id: number; status: string }>('SELECT id, status FROM hd_tickets ORDER BY id')).map((r) => r.status);

test.beforeEach(async () => { await sql(`UPDATE hd_tickets SET status = CASE id WHEN 1 THEN 'open' WHEN 2 THEN 'pending' WHEN 3 THEN 'open' WHEN 4 THEN 'pending' ELSE 'closed' END`); });

test('before conversion the SQL text of the Python button is refused with its own message and nothing changes', async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await as(browser, plain.url);
  await openForm(page);
  await page.getByTestId('form-ctl-closePending').click();
  await expect(page.getByTestId('modal')).toContainText('use a saved query', { timeout: 120_000 });
  expect(await statuses()).toEqual(['open', 'pending', 'open', 'pending', 'closed']);
  await page.context().close();
});

test('after conversion both buttons run their saved query through the server; the form reference travels as a parameter', async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await as(browser, converted.url);
  await openForm(page);
  await page.getByTestId('form-ctl-closePending').click();
  await expect.poll(statuses, { timeout: 120_000 }).toEqual(['open', 'closed', 'open', 'closed', 'closed']);
  // the form shows ticket 1, customer 1: "close customer" closes their tickets only
  await page.getByTestId('form-ctl-closeForCustomer').click();
  await expect.poll(statuses, { timeout: 60000 }).toEqual(['closed', 'closed', 'open', 'closed', 'closed']);
  await page.context().close();
});

test('an export of the report holds only the columns the report reads: internal_note, id and the others stay out of CSV and XLSX', async ({ browser }) => {
  const page = await as(browser, converted.url);
  const post = (format: string) => page.evaluate(async (f) => {
    const r = await fetch('/api/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: f, source: { ref: { kind: 'table', name: 'hd_tickets' } }, name: 'Tickets' }) });
    return { status: r.status, bytes: Array.from(new Uint8Array(await r.arrayBuffer())) };
  }, format);
  const csv = await post('csv');
  expect(csv.status).toBe(200);
  const text = Buffer.from(csv.bytes).toString('utf8');
  expect(text).toContain('title');
  expect(text).toContain('Printer jams');
  expect(text).not.toContain('internal_note');
  expect(text).not.toContain('VIP');
  expect(text).not.toContain('customer_id');
  const xlsx = await post('xlsx');
  expect(xlsx.status).toBe(200);
  const zip = await JSZip.loadAsync(Buffer.from(xlsx.bytes));
  const xml = (await Promise.all(Object.keys(zip.files).filter((n) => /xl\/(sharedStrings|worksheets\/sheet\d)\.xml$/.test(n)).map((n) => zip.files[n]!.async('string')))).join('');
  expect(xml).toContain('Printer jams');
  expect(xml).not.toContain('internal_note');
  expect(xml).not.toContain('VIP');
  await page.context().close();
});
