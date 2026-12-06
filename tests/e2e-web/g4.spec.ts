import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import pg from 'pg';
import { has, readPdf } from './pdf-text';

// G4: reports, PDF and exports in a real Chromium on a live PostgreSQL 16: the report preview and its pages, the PDF made by the server's headless Chromium (A4, the embedded fonts, the text
// of the report, row-level security of the login), the browser's print when the server has no Chromium, exports as downloads (CSV, XLSX, XML, HTML) with the rights of the login, refusals and caps.
const PG_URL = process.env.BASECRAFT_WEB_PG_URL_G4 ?? 'postgres://postgres:g4admin@127.0.0.1:15444/postgres';
const pgConfig = () => { const u = new URL(PG_URL); return { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }; };
type Win = { basecraft: Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>> };
type Started = { proc: ChildProcess; url: string; log: string[]; audit: string };

let dir: string;
const started: Started[] = [];
const chromiumPath = chromium.executablePath();

async function startServer(args: string[], env: NodeJS.ProcessEnv): Promise<Started> {
  const log: string[] = [];
  const audit = join(dir, `audit-${started.length}.log`);
  const proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'g4.basecraftr'), '--port', '0', '--python', 'build/python', '--audit', audit, '--refresh', '300', ...args], { env: { ...process.env, ...env } });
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

test.beforeAll(async () => {
  test.setTimeout(300_000);
  if (!existsSync(chromiumPath)) throw new Error(`no Chromium at ${chromiumPath}`);
  const c = new pg.Client(pgConfig());
  await c.connect().catch((e) => { throw new Error(`no PostgreSQL at ${PG_URL} (BASECRAFT_WEB_PG_URL_G4): ${e.message}`); });
  await c.end();
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-g4-')));
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-g4-base.ts', dir], { env, stdio: 'inherit' });
  const users = join(dir, 'users.json');
  for (const [name, roles] of [['clerk', 'staff'], ['plain', '']] as const) execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', 'add', '--name', name, ...(roles ? ['--roles', roles] : []), '--users', users], { env: { ...env, BASECRAFT_WEB_AUDIT: join(dir, 'admin-audit.log'), BASECRAFT_WEB_NEW_PASSWORD: `${name} long password` } });
  // server 0: database accounts, a Chromium, small document caps; server 1: application accounts, NO Chromium, a small export cap
  await startServer(['--auth', 'database', '--users', users, '--chromium', chromiumPath, '--maxPrintMb', '1', '--maxImageMb', '1', '--outputsPerMinute', '600'], {});
  await startServer(['--auth', 'app', '--users', users, '--maxExportRows', '50'], { BASECRAFT_WEB_DB_USER: 'g4_svc', BASECRAFT_WEB_DB_PASSWORD: 'g4_svc-pw' });
});
test.afterAll(async () => {
  for (const s of started) if (s.proc.exitCode === null) { s.proc.kill(); await new Promise((r) => s.proc.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const c = new pg.Client(pgConfig());
  await c.connect(); await c.query('DROP TABLE IF EXISTS g4_sales, g4_plain, g4_secret'); await c.end();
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
const as = async (browser: Browser, url: string, user: string, password: string) => {
  const page = await (await browser.newContext({ acceptDownloads: true, locale: 'en-US', viewport: { width: 1280, height: 900 } })).newPage();
  await page.addInitScript(() => { // what the browser's print is given (the frames of the page), since a headless Chromium prints nothing visible
    (window as unknown as { __frames: string[] }).__frames = [];
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLIFrameElement) (window as unknown as { __frames: string[] }).__frames.push(n.srcdoc); }).observe(document, { childList: true, subtree: true });
  });
  await signIn(page, url, user, password);
  await expect(page.getByTestId('nav-item-report-R_Sales')).toBeVisible({ timeout: 30000 });
  return page;
};
const openPreview = async (page: Page) => {
  await page.getByTestId('nav-item-report-R_Sales').click({ button: 'right' });
  await page.getByTestId('nav-menu-printPreview').click();
  await expect(page.locator('.doc:not([hidden])').getByTestId('preview-page-of')).toHaveText(/^Page 1 of \d+$/, { timeout: 30000 });
};
const download = async (page: Page, click: () => Promise<unknown>) => {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: d.suggestedFilename(), data: readFileSync(await d.path()) };
};
const auditOf = (s: Started) => readFileSync(s.audit, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
const sheetText = async (xlsx: Buffer) => {
  const z = await JSZip.loadAsync(xlsx);
  return (await Promise.all(Object.keys(z.files).filter((n) => /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(n)).map((n) => z.file(n)!.async('string')))).join(' ');
};

test('preview in the browser: Print Preview pages, and the PDF is the server\'s A4 document with the embedded fonts and the login\'s own rows', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g4_alice', 'g4_alice-pw');
  await openPreview(alice);
  const pageOf = alice.locator('.doc:not([hidden])').getByTestId('preview-page-of');
  const total = Number(/of (\d+)/.exec((await pageOf.textContent())!)![1]);
  expect(total).toBeGreaterThanOrEqual(2); // 60 rows do not fit one page
  await alice.locator('.doc:not([hidden])').getByTestId('preview-nav-next').click();
  await expect(pageOf).toHaveText(`Page 2 of ${total}`);
  const f = await download(alice, async () => { await alice.getByTestId('cmd-exportPdf').click(); });
  expect(f.name).toBe('R_Sales.pdf');
  const pdf = readPdf(f.data);
  expect(f.data.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.pages).toBe(total);
  expect(Math.abs(pdf.mediaBox![0] - 595.28)).toBeLessThan(1); expect(Math.abs(pdf.mediaBox![1] - 841.89)).toBeLessThan(1);
  expect(pdf.fontsEmbedded).toBe(true);
  expect(has(pdf, 'Sales ledger G4')).toBe(true);
  expect(has(pdf, 'Alice item 1 $1.50')).toBe(true);
  expect(has(pdf, 'Alice item 60 $90.00')).toBe(true);
  expect(has(pdf, 'Page 2 of 2')).toBe(true);
  expect(has(pdf, 'Bob item')).toBe(false); // row-level security: the report of this login holds its own rows
  await expect(alice.getByTestId('modal')).toContainText(/PDF/i); // the renderer's own "saved" notice
  await alice.getByTestId('modal-btn-ok').click();
  const bob = await as(browser, dbUrl(), 'g4_bob', 'g4_bob-pw');
  await openPreview(bob);
  const b = readPdf((await download(bob, async () => { await bob.getByTestId('cmd-exportPdf').click(); })).data);
  expect(b.pages).toBe(1);
  expect(has(b, 'Bob item 3 $30.00')).toBe(true); expect(has(b, 'Alice item')).toBe(false);
  await alice.context().close(); await bob.context().close();
});

test('without a Chromium on the server the PDF is the browser\'s own print of the same document', async ({ browser }) => {
  const clerk = await as(browser, appUrl(), 'clerk', 'clerk long password');
  await openPreview(clerk);
  let hit = false;
  clerk.on('download', () => { hit = true; });
  await clerk.getByTestId('cmd-exportPdf').click();
  await expect.poll(() => clerk.evaluate(() => (window as unknown as { __frames: string[] }).__frames.length)).toBeGreaterThan(0);
  const html = await clerk.evaluate(() => (window as unknown as { __frames: string[] }).__frames[0]!);
  expect(html).toContain('Sales ledger G4'); expect(html).toContain('@page');
  expect(hit).toBe(false);
  await clerk.context().close();
});

test('exports are downloads of what the login may read: CSV, XLSX, XML and HTML, row-level security applied per database login', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g4_alice', 'g4_alice-pw');
  const bob = await as(browser, dbUrl(), 'g4_bob', 'g4_bob-pw');
  const src = { ref: { kind: 'table', name: 'g4_sales' } };
  const spec = { delimiter: ';', qualifier: '"', hasHeader: true, encoding: 'utf-8' };
  const run = async (page: Page, group: string, method: string, ...a: unknown[]) => {
    const dl = page.waitForEvent('download', { timeout: 15000 });
    dl.catch(() => undefined);
    const r = await val(page, group, method, ...a);
    const d = await dl;
    return { name: d.suggestedFilename(), data: readFileSync(await d.path()), r: r as { ok: { ok: boolean; rows: number } } };
  };
  const csv = await run(alice, 'exchange', 'exportText', src, spec, 'g4_sales');
  expect(csv.name).toBe('g4_sales.csv'); expect(csv.r.ok).toMatchObject({ ok: true, rows: 60 });
  const lines = csv.data.toString('utf8').trim().split(/\r?\n/);
  expect(lines[0]).toContain('produit'); expect(lines[0]).toContain(';'); expect(lines).toHaveLength(61);
  expect(csv.data.toString('utf8')).not.toContain('Bob item');
  const bx = await run(bob, 'exchange', 'exportExcel', src, 'g4_sales');
  expect(bx.name).toBe('g4_sales.xlsx'); expect(bx.r.ok.rows).toBe(3);
  const sheet = await sheetText(bx.data);
  expect(sheet).toContain('Bob item 2'); expect(sheet).not.toContain('Alice item');
  const xml = await run(bob, 'exchange', 'exportMarkup', src, 'xml', 'g4_sales');
  expect(xml.data.toString('utf8')).toContain('Bob item 1'); expect(xml.name).toBe('g4_sales.xml');
  const html = await run(alice, 'exchange', 'exportMarkup', src, 'html', 'g4_sales');
  expect(html.data.toString('utf8')).toContain('<table'); expect(html.data.toString('utf8')).toContain('Alice item 7');
  // a filter and a sort of the request are applied by the server, in the rights of the login
  const part = await run(alice, 'exchange', 'exportExcel', { ...src, filter: [{ field: 'montant', criteria: '>30' }], sort: [{ field: 'montant', dir: 'desc' }] }, 'g4_sales');
  expect(part.r.ok.rows).toBe(40); // montant is 1.5 x the item number: items 21 to 60
  await alice.context().close(); await bob.context().close();
});

test('refusals: an unpublished table, a published one no report lets out, free SQL, a subquery, mail, a path of the server; the audit says who', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g4_alice', 'g4_alice-pw');
  const err = async (group: string, method: string, ...a: unknown[]) => ((await val(alice, group, method, ...a)) as { err?: string }).err ?? 'NO ERROR';
  const t = (name: string, extra: object = {}) => ({ ref: { kind: 'table', name }, ...extra });
  expect(await err('exchange', 'exportExcel', t('g4_secret'), 'x')).toContain('bc:notFound');
  expect(await err('exchange', 'exportExcel', t('g4_plain'), 'x')).toContain('bc:webRefused|format|xlsx');
  expect(await err('exchange', 'exportExcel', { ref: { kind: 'sql', sql: 'SELECT * FROM g4_secret' } }, 'x')).toContain('bc:invalidArgument');
  expect(await err('exchange', 'exportExcel', t('g4_sales', { where: '(SELECT 1)' }), 'x')).toContain('bc:');
  expect(await err('reports', 'mailPdf', { html: '<p>x</p>', name: 'R_Sales', landscape: false }, { to: '', cc: '', bcc: '', subject: '', body: '' })).toContain('bc:runtimeBase');
  expect(await err('exchange', 'exportExcelTo', t('g4_sales'), '/tmp/x.xlsx')).toContain('bc:runtimeBase');
  expect(await err('reports', 'exportPdf', { html: '<p>x</p>', name: 'Ghost', landscape: false })).toContain('bc:notFound');
  const log = auditOf(started[0]!);
  expect(log.filter((e) => e.ev === 'refused' && e.user === 'g4_alice').map((e) => e.what).join('|')).toMatch(/g4_secret.*|xlsx g4_plain/s);
  expect(log.some((e) => e.ev === 'report.pdf' && e.user === 'g4_alice' && e.what === 'R_Sales' && Number(e.bytes) > 1000)).toBe(true);
  expect(log.some((e) => e.ev === 'export.xlsx' && e.user === 'g4_bob' && e.n === 3 && typeof e.ip === 'string')).toBe(true);
  expect(JSON.stringify(log)).not.toContain('Alice item'); // never the data
  await alice.context().close();
});

test('the print page cannot reach out: no request leaves the server for a picture, a stylesheet or a script of the document, and caps hold', async ({ browser }) => {
  const hits: string[] = [];
  const lure = http.createServer((req, res) => { hits.push(req.url ?? ''); res.end('x'); });
  await new Promise<void>((r) => lure.listen(0, '127.0.0.1', r));
  const port = (lure.address() as { port: number }).port;
  try {
    const alice = await as(browser, dbUrl(), 'g4_alice', 'g4_alice-pw');
    const post = (body: unknown) => alice.evaluate(async (b) => { const r = await fetch('/api/report/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, head: new TextDecoder().decode((await r.arrayBuffer()).slice(0, 5)) }; }, body);
    const lureUrl = `http://127.0.0.1:${port}`;
    const hostile = `<!doctype html><html><head><style>@page{size:A4;margin:0} body{background:url(${lureUrl}/css-bg)} @import url(${lureUrl}/import.css);</style><link rel="stylesheet" href="${lureUrl}/link.css"></head>
      <body><img src="${lureUrl}/img"><iframe src="${lureUrl}/frame"></iframe><iframe src="file:///etc/passwd"></iframe><script src="${lureUrl}/script.js"></script><script>fetch("${lureUrl}/fetch");new Image().src="${lureUrl}/image"</script>
      <p onmouseover="fetch('${lureUrl}/handler')">hostile</p><object data="${lureUrl}/object"></object><embed src="${lureUrl}/embed"><form action="${lureUrl}/form"></form></body></html>`;
    expect(await post({ report: 'R_Sales', html: hostile, landscape: false })).toEqual({ status: 200, head: '%PDF-' });
    // a page that sends itself elsewhere ends the job (a PDF of the page it went to would not be the report): never a hit, never a PDF of anything else
    const refresh = await post({ report: 'R_Sales', html: `<html><head><meta http-equiv="refresh" content="0;url=${lureUrl}/refresh"></head><body><p>x</p></body></html>`, landscape: false });
    expect([200, 422]).toContain(refresh.status);
    await new Promise((r) => setTimeout(r, 500));
    expect(hits).toEqual([]);
    // caps: a document past 1 MB, a picture past 1 MB inlined, and two builds at once by one account (the second waits)
    expect((await post({ report: 'R_Sales', html: `<p>${'x'.repeat(1_100_000)}</p>`, landscape: false })).status).toBe(413);
    expect((await post({ report: 'R_Sales', html: `<img src="data:image/png;base64,${'A'.repeat(1_500_000)}">`, landscape: false })).status).toBe(413);
    expect((await post({ report: 'R_Sales', html: '<p>ok</p>', landscape: false })).status).toBe(200);
    const two = await alice.evaluate(async () => {
      const go = () => fetch('/api/report/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: 'R_Sales', html: '<p>two</p>', landscape: false }) }).then((r) => r.status);
      return Promise.all([go(), go()]);
    });
    expect([...two].sort()).toEqual([200, 200]); // the second waits for its place (one build at a time per account), it is not refused
    // not logged in, or from another site: nothing
    expect((await fetch(`${dbUrl()}api/report/pdf`, { method: 'POST', headers: { 'content-type': 'application/json', origin: dbUrl().replace(/\/$/, '') }, body: '{}' })).status).toBe(401);
    expect(await alice.evaluate(async () => (await fetch('/api/report/pdf', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status)).toBe(403);
    await alice.context().close();
  } finally { lure.close(); }
});

test('exports have caps too: a source past the row limit is refused, nothing is left in the temporary folder', async ({ browser }) => {
  const clerk = await as(browser, appUrl(), 'clerk', 'clerk long password'); // the service account sees all 63 rows; the cap of this server is 50
  const r = await val(clerk, 'exchange', 'exportText', { ref: { kind: 'table', name: 'g4_sales' } }, { delimiter: ',', qualifier: '"', hasHeader: true, encoding: 'utf-8' }, 'g4_sales');
  expect((r as { err?: string }).err).toContain('bc:webRefused|tooMany');
  expect(readdirSync(tmpdir()).filter((n) => n.startsWith('bcweb-export-'))).toEqual([]);
  // and without a Chromium, a report the account may not open is notFound before anything else, one it may open says the server has no PDF
  const plain = await as(browser, appUrl(), 'plain', 'plain long password');
  const post = (report: string) => plain.evaluate(async (name) => (await fetch('/api/report/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: name, html: '<p>x</p>', landscape: false }) })).status, report);
  expect(await post('R_Staff')).toBe(404);
  expect(await post('R_Sales')).toBe(503);
  await clerk.context().close(); await plain.context().close();
});
