import { clickDataSource } from './helpers';
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveDriver, makeLiveSource, makeRudeSource } from '../../src/main/import/odbc.live';
import { launchApp, seedBase } from './helpers';

// Backlog C4: External Data › Import › « Base de données ODBC » reads a SQLite file through the SQLite ODBC driver (Windows with the
// driver installed, or BASECRAFT_ODBC_TEST_DRIVER); without one the test is skipped.
const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const title = (page: Page) => page.getByTestId('modal').locator('.modal-title');

test('External Data › Import › ODBC Database copies a table into a local table; a wrong source is said', async () => {
  const driver = liveDriver();
  test.skip(!driver, 'no SQLite ODBC driver (BASECRAFT_ODBC_TEST_DRIVER)');
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'bcodbc-e2e-'));
  const file = join(dir, 'src.db');
  makeLiveSource(file);
  const front = seedBase('Front', () => undefined);
  const { app, page } = await launchApp({ args: [front], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importOdbc');
    await expect(title(page)).toHaveText(fr.import.odbc.title);

    await page.getByTestId('odbc-connection').fill(`Driver={${driver}};Database=${join(dir, 'absent', 'no.db')}`);
    await page.getByTestId('odbc-connect').click();
    await expect(page.getByTestId('odbc-error')).toBeVisible();

    await page.getByTestId('odbc-connection').fill(`Driver={${driver}};Database=${file}`);
    await page.getByTestId('odbc-connect').click();
    await expect(page.getByTestId('link-table-Clients')).toBeVisible();
    await expect(page.getByTestId('link-ok')).toHaveText(fr.import.server.ok);
    await page.getByTestId('link-table-Clients').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('import-result')).toContainText(fr.import.server.done.replace('{{names}}', 'Clients'));
    await page.getByTestId('import-close').click();

    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(page.getByTestId('glide-cell-2-0')).toHaveText('Zoé "x"; é');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an ODBC import says the rows read, written and refused and the values changed; nothing is clipped, a date before the year 100 is empty and said', async () => {
  const driver = liveDriver();
  test.skip(!driver, 'no SQLite ODBC driver (BASECRAFT_ODBC_TEST_DRIVER)');
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'bcodbc-e2e-'));
  const file = join(dir, 'rude.db');
  makeRudeSource(file);
  const front = seedBase('Front', () => undefined);
  const { app, page } = await launchApp({ args: [front], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importOdbc');
    await page.getByTestId('odbc-connection').fill(`Driver={${driver}};Database=${file}`);
    await page.getByTestId('odbc-connect').click();
    await page.getByTestId('link-table-Rude').check();
    await page.getByTestId('link-ok').click();
    const counts = page.getByTestId('import-counts-Rude');
    await expect(counts).toContainText('lues 3');
    await expect(counts).toContainText('écrites 3');
    await expect(counts).toContainText('refusées 0');
    await expect(counts).toContainText('Rude_ErreursImportation');
    await page.getByTestId('import-close').click();
    const rows = await page.evaluate(() => (window as unknown as { basecraft: { rows: { page(t: string, o: object): Promise<{ rows: { values: unknown[] }[] }> } } }).basecraft.rows.page('Rude', { offset: 0, limit: 10 }));
    expect(rows.rows.map((r) => r.values.slice(1))).toEqual([
      [5, '7', 'ab', '2020-01-02 03:04:05', 1.5],
      [3000000000, '9007199254740993', 'abcdefgh', null, 1e300],
      [null, null, null, null, null],
    ]);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an ODBC link says the values left empty when it reads the table; a second link keeps the first readable', async () => {
  const driver = liveDriver();
  test.skip(!driver, 'no SQLite ODBC driver (BASECRAFT_ODBC_TEST_DRIVER)');
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'bcodbc-e2e-'));
  const file = join(dir, 'rude.db');
  makeRudeSource(file);
  makeLiveSource(file); // Clients and Pays beside Rude
  const front = seedBase('Front', () => undefined);
  const { app, page } = await launchApp({ args: [front], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importOdbc');
    await page.getByTestId('odbc-connection').fill(`Driver={${driver}};Database=${file}`);
    await page.getByTestId('odbc-mode-link').check();
    await page.getByTestId('odbc-connect').click();
    await page.getByTestId('link-table-Rude').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('import-counts-Rude')).toContainText('laissées vides');
    await page.getByTestId('import-close').click();
    // a second link of the same source: the first table is still readable
    const linked = await page.evaluate(([drv, f]) => (window as unknown as { basecraft: { odbc: { link(r: object, n: string[]): Promise<{ ok: boolean }> } } }).basecraft.odbc.link({ dsn: '', connection: `Driver={${drv}};Database=${f}`, user: '', password: '' }, ['Pays']), [driver!, file]);
    expect(linked.ok).toBe(true);
    const page1 = await page.evaluate(() => (window as unknown as { basecraft: { rows: { page(t: string, o: object): Promise<{ rows: unknown[] }> } } }).basecraft.rows.page('Rude', { offset: 0, limit: 10 }));
    expect(page1.rows).toHaveLength(3);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
