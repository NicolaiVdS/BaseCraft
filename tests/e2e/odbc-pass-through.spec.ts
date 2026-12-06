import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { addOdbcLinks } from '../../src/main/links/store';
import { launchApp, seedBase } from './helpers';

// Pass-through queries and no-login links on an ODBC source, on the fake ODBC runner (BASECRAFT_E2E_FAKE_ODBC=1, host.ts: table Pays =
// France, Italie; the string `nologin` needs no PWD; a SELECT also returns the SQL text sent in a third column; any other text is an action).
const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const ENV = { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_FAKE_ODBC: '1' };
const SQL = 'select * from pays -- as saved';
const odbc = (returnsRecords: boolean, sql: string) => ({ formatVersion: '2.0', sql,
  passThrough: { kind: 'odbc', params: { connection: 'Driver=nologin', user: '', label: 'Driver=nologin', timeout: 60 }, returnsRecords } });
const cellAt = (page: Page, col: number, row: number) => page.getByTestId(`glide-cell-${col + 1}-${row}`);
const seed = (links: boolean) => seedBase('Odbc', (db) => {
  for (const [n, d] of [['PPays', odbc(true, SQL)], ['UPays', odbc(false, 'delete from pays')]] as const) {
    const r = saveObject(db, 'query', n, d, null);
    if (!r.ok) throw new Error(r.reason);
  }
  if (links) addOdbcLinks(db, { connection: 'Driver=nologin', user: '', label: 'Driver=nologin' }, [{ name: 'Pays', table: 'Pays', schema: '' }]);
});

test('an ODBC pass-through reads through the runner, read-only, with no login prompt for a source without login (trusted file)', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [seed(false)], env: ENV });
  try {
    await page.getByTestId('nav-item-query-PPays').dblclick();
    await expect(page.getByTestId('login-dialog')).toHaveCount(0);
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(cellAt(page, 0, 0)).toHaveText('1');
    await expect(cellAt(page, 1, 0)).toHaveText('France');
    await expect(cellAt(page, 2, 0)).toHaveText(SQL);
    await expect(page.getByTestId('nav-new')).toBeDisabled();
  } finally {
    await app.close();
  }
});

test('in a file not trusted both variants are blocked until « Activer le contenu »; the action then runs', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [seed(false)], env: ENV, untrusted: true });
  try {
    await expect(page.getByTestId('banner-content')).toBeVisible();
    await page.getByTestId('nav-item-query-PPays').dblclick();
    await expect(page.getByTestId('modal')).toContainText(fr.dialog.error.contentDisabled);
    await page.getByTestId('modal-btn-ok').click();
    await page.getByTestId('nav-item-query-UPays').dblclick();
    await expect(page.getByTestId('modal')).toContainText(fr.query.action.contentDisabled);
    await page.getByTestId('modal-btn-ok').click();
    await page.getByTestId('banner-enable-content').click();
    await expect(page.getByTestId('banner-content')).toHaveCount(0);
    await page.getByTestId('nav-item-query-PPays').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await page.getByTestId('nav-item-query-UPays').dblclick();
    await expect(page.getByTestId('modal')).toHaveCount(0); // no question, done
  } finally {
    await app.close();
  }
});

test('A: a link without login connects by itself (trusted); in a file not trusted the prompt shows and accepts the empty login', async () => {
  test.setTimeout(120_000);
  const front = seed(true);
  let { app, page, userDataDir } = await launchApp({ args: [front], env: ENV });
  try {
    await page.getByTestId('nav-item-Pays').dblclick();
    await expect(page.getByTestId('login-dialog')).toHaveCount(0);
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await app.close();
    ({ app, page } = await launchApp({ args: [front], env: ENV, userDataDir, untrusted: true }));
    await page.getByTestId('nav-item-Pays').dblclick();
    await expect(page.getByTestId('login-dialog')).toBeVisible();
    await expect(page.getByTestId('login-ok')).toBeEnabled(); // nothing typed: the empty login is an answer
    await page.getByTestId('login-ok').click();
    await expect(page.getByTestId('login-dialog')).toHaveCount(0);
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
  } finally {
    await app.close();
  }
});
