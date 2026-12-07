import { chromium, expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { saveStartupOptions, startupOptions } from '../../src/main/db/startup';
import { saveWebApp } from '../../src/main/db/web-app';
import { emptyWebApp } from '../../src/shared/web-app';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

// G8: the desktop serves its open local base to a browser over HTTPS; the browser edits, the desktop (the one writer) sees it, and the other way round.
test('serves a local base to a browser: sign in, edit, both ways, unpublished refused, stop disconnects', async () => {
  test.setTimeout(120_000);
  const base = seedBase('serve', (db) => {
    createTable(db, t('Items', [f('Name', 'shortText')]));
    createTable(db, t('Secret', [f('Code', 'shortText')]));
    db.exec("INSERT INTO Items (Name) VALUES ('first'); INSERT INTO Secret (Code) VALUES ('x')");
    saveObject(db, 'query', 'Q_Upd', { formatVersion: '1.0', sql: "UPDATE Items SET Name = 'by action'" }, null);
    // the base's own startup form (Options > Current Database), none chosen in Publish for web
    saveObject(db, 'form', 'Home', { formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 2000, props: {}, controls: [{ kind: 'label', name: 'Hello', left: 300, top: 300, width: 3000, height: 340, props: { Caption: 'Welcome here' } }] }] } as never, null);
    saveStartupOptions(db, { ...startupOptions(db), startupForm: 'Home' });
    saveWebApp(db, { ...emptyWebApp(), title: 'Serve', forms: [{ name: 'Home', roles: ['*'], rights: { edit: false, add: false, delete: false } }], tables: [{ name: 'Items', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }] });
  });
  const { app, page } = await launchApp({ args: [base] });
  const chromePath = chromium.executablePath();
  if (!existsSync(chromePath)) throw new Error(`no Chromium at ${chromePath}`);
  const browser = await chromium.launch();
  try {
    await expect(page.getByTestId('nav-item-Items')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-serve').click();
    await expect(page.getByTestId('serve-panel')).toBeVisible();
    await expect(page.getByTestId('serve-bind-local')).toBeChecked(); // this PC only by default
    await page.getByTestId('serve-new-name').fill('ana');
    await page.getByTestId('serve-new-password').fill('ana long password');
    await page.getByTestId('serve-add-account').click();
    await expect(page.getByTestId('serve-accounts')).toContainText('ana');
    await page.getByTestId('serve-port').fill('0');
    await page.getByTestId('serve-start').click();
    await expect(page.getByTestId('serve-state')).toHaveAttribute('data-running', 'true');
    const url = (await page.getByTestId('serve-urls').locator('code').first().textContent())!.trim();
    expect(url).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/$/);
    await expect(page.getByTestId('serve-urls-hint')).toHaveClass('srv-warn'); // this PC only: the address is no use to another one, and the page says so
    await expect(page.getByTestId('serve-fingerprint')).toHaveText(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    const web = await ctx.newPage();
    await web.goto(`${url}login`);
    await web.locator('#u').fill('ana');
    await web.locator('#p').fill('ana long password');
    await web.locator('#b').click();
    await web.waitForURL((u) => u.pathname === '/');
    await expect(web.getByTestId('web-session-bar')).toContainText('ana');
    await expect(web.getByText('Welcome here')).toBeVisible(); // the startup form opens in the browser as on the desktop
    // a browser uses the base, it never designs it: no design tab, though the desktop serves the base it designs
    await expect(web.getByTestId('ribbon-tab-home')).toBeVisible();
    for (const tab of ['create', 'externalData', 'databaseTools']) await expect(web.getByTestId(`ribbon-tab-${tab}`)).toHaveCount(0);
    await expect(page.getByTestId('serve-panel')).toBeVisible();
    const wb = <T,>(fn: string) => web.evaluate(fn) as Promise<T>;
    await expect.poll(() => wb<number>("window.basecraft.rows.count('Items')")).toBe(1);

    // the browser edits: the desktop sees the row
    await web.evaluate("window.basecraft.rows.insert('Items', { Name: 'from the web' })");
    await expect.poll(() => page.evaluate("window.basecraft.rows.count('Items')")).toBe(2);
    // the desktop edits: the browser reads it
    await page.evaluate("window.basecraft.rows.update('Items', 1, { Name: 'edited on the desktop' }, { Name: 'first' })");
    await expect.poll(async () => JSON.stringify(await wb<unknown>("window.basecraft.rows.page('Items', { offset: 0, limit: 10 })"))).toContain('edited on the desktop');
    // an action query run on the desktop reaches the browser within about a second
    await web.evaluate("window.__changed = false; window.basecraft.base.onDataChanged(() => { window.__changed = true; })");
    await page.evaluate("window.basecraft.queries.runAction({ kind: 'query', name: 'Q_Upd' }, {}, { skipFailures: false, replaceTable: false })");
    await expect.poll(() => web.evaluate('window.__changed'), { timeout: 3000 }).toBe(true);
    // an unpublished table does not exist for the browser
    expect(await web.evaluate("window.basecraft.rows.count('Secret').then(() => 'read', (e) => String(e.message))")).toContain('bc:notFound');
    // design is refused
    expect(await web.evaluate("window.basecraft.objects.delete('form', 'X').then(() => 'done', (e) => String(e.message))")).toContain('bc:runtimeBase');
    await expect(page.getByTestId('serve-users')).toContainText('ana');

    // stop: the browser is warned, then cut off
    await page.getByTestId('serve-stop').click();
    await expect(page.getByTestId('serve-state')).toHaveAttribute('data-running', 'false');
    await expect(web.getByTestId('web-stopping')).toBeVisible();
    await expect.poll(() => web.evaluate(`fetch('/healthz').then(() => 'up', () => 'down')`)).toBe('down');
    // start again on the same port: the page leaves the banner and lands on the sign-in
    const port = new URL(url).port;
    await page.getByTestId('serve-port').fill(port);
    await page.getByTestId('serve-start').click();
    await expect(page.getByTestId('serve-state')).toHaveAttribute('data-running', 'true');
    await web.waitForURL((u) => u.pathname === '/login', { timeout: 30_000 });
    await expect(web.getByTestId('web-stopping')).toHaveCount(0);
    await ctx.close();
  } finally {
    await browser.close();
    await app.close();
  }
});

test('a start that cannot happen says why, and the message stays', async () => {
  const base = seedBase('serve-busy', (db) => {
    createTable(db, t('Items', [f('Name', 'shortText')]));
    saveWebApp(db, { ...emptyWebApp(), tables: [{ name: 'Items', read: ['*'], insert: [], update: [], delete: [] }] });
  });
  const busy = net.createServer();
  await new Promise<void>((r) => busy.listen(0, '127.0.0.1', r));
  const port = (busy.address() as net.AddressInfo).port;
  const { app, page } = await launchApp({ args: [base] });
  try {
    await expect(page.getByTestId('nav-item-Items')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-serve').click();
    await page.getByTestId('serve-port').fill(String(port));
    await page.getByTestId('serve-start').click();
    await expect(page.getByTestId('serve-error')).toBeVisible();
    await page.waitForTimeout(2500); // past a status poll
    await expect(page.getByTestId('serve-error')).toBeVisible();
    await expect(page.getByTestId('serve-state')).toHaveAttribute('data-running', 'false');
  } finally {
    busy.close();
    await app.close();
  }
});
