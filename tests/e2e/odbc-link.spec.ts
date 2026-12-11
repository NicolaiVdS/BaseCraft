import { clickDataSource } from './helpers';
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, seedBase } from './helpers';

// Backlog D1: External Data › ODBC Database › « Lier » on the fake ODBC source (BASECRAFT_E2E_FAKE_ODBC=1, host.ts: table Pays = France,
// Italie; it refuses a connection without PWD=secret). The password is never stored: after a restart the table asks its login.
const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const ENV = { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_FAKE_ODBC: '1' };

test('D1: an ODBC table linked read-only, its login asked again after a restart', async () => {
  test.setTimeout(120_000);
  const front = seedBase('Front', () => undefined);
  let { app, page, userDataDir } = await launchApp({ args: [front], env: ENV });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importOdbc');
    await expect(page.getByTestId('odbc-mode-link')).toBeVisible();
    await page.getByTestId('odbc-mode-link').check();
    await page.getByTestId('odbc-connection').fill('Driver=fake');
    await page.getByTestId('odbc-password').fill('secret');
    await page.getByTestId('odbc-remember').uncheck({ force: true, timeout: 2000 }).catch(() => undefined); // this test keeps nothing (a keyring may be there): the restart asks the login
    await page.getByTestId('odbc-connect').click();
    await expect(page.getByTestId('link-ok')).toHaveText(fr.link.ok);
    await page.getByTestId('link-table-Pays').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('link-dialog')).toHaveCount(0);

    await page.getByTestId('nav-item-Pays').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(page.getByTestId('glide-cell-2-0')).toHaveText('France');
    await app.close();

    // the password was never stored: a restart asks the login; a wrong one is refused, the right one shows the rows
    ({ app, page } = await launchApp({ args: [front], env: ENV, userDataDir }));
    await page.getByTestId('nav-item-Pays').dblclick();
    await expect(page.getByTestId('login-dialog')).toBeVisible();
    await page.getByTestId('login-remember').uncheck({ force: true, timeout: 2000 }).catch(() => undefined); // this test keeps nothing (a keyring may be there); remembering is odbc-pass-through.spec.ts's
    await page.getByTestId('login-user').fill('u');
    await page.getByTestId('login-password').fill('faux');
    await page.getByTestId('login-ok').click();
    await expect(page.getByTestId('login-error')).toHaveText(fr.link.login.wrong);
    await page.getByTestId('login-password').fill('secret');
    await page.getByTestId('login-ok').click();
    await expect(page.getByTestId('login-dialog')).toHaveCount(0);
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(page.getByTestId('glide-cell-2-1')).toHaveText('Italie');
  } finally {
    await app.close();
  }
});

test('D1: Link with changes allowed takes new records; the Linked Table Manager makes the link read-only', async () => {
  test.setTimeout(120_000);
  const front = seedBase('FrontW', () => undefined);
  const { app, page } = await launchApp({ args: [front], env: ENV });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importOdbc');
    await expect(page.getByTestId('odbc-writable')).toHaveCount(0); // Import copies: nothing to allow
    await page.getByTestId('odbc-mode-link').check();
    await expect(page.getByTestId('odbc-writable')).not.toBeChecked(); // read-only unless asked
    await page.getByTestId('odbc-writable').check();
    await page.getByTestId('odbc-connection').fill('Driver=fake');
    await page.getByTestId('odbc-password').fill('secret');
    await page.getByTestId('odbc-remember').uncheck({ force: true, timeout: 2000 }).catch(() => undefined);
    await page.getByTestId('odbc-connect').click();
    await page.getByTestId('link-table-Pays').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('link-dialog')).toHaveCount(0);

    await page.getByTestId('nav-item-Pays').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(page.getByTestId('nav-new')).toBeEnabled();
    await page.getByTestId('doc-tab-close-Pays').click();

    await page.getByTestId('cmd-linkedTableManager').click();
    await expect(page.getByTestId('ltm-writable-Pays')).toHaveText(` — ${fr.ltm.writable}`);
    await expect(page.getByTestId('ltm-writable')).toBeDisabled(); // nothing ticked
    await page.getByTestId('ltm-check-Pays').check();
    await expect(page.getByTestId('ltm-writable')).toHaveText(fr.ltm.readOnly);
    await page.getByTestId('ltm-writable').click();
    await expect(page.getByTestId('ltm-writable')).toBeEnabled();
    await expect(page.getByTestId('ltm-error')).toHaveCount(0);
    await expect(page.getByTestId('ltm-writable')).toHaveText(fr.ltm.allowChanges);
    await expect(page.getByTestId('ltm-writable-Pays')).toHaveCount(0);
    await expect(page.getByTestId('ltm-state-Pays')).toHaveText(fr.ltm.state.ok);
    await page.getByTestId('ltm-close').click();

    await page.getByTestId('nav-item-Pays').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(page.getByTestId('nav-new')).toBeDisabled();
  } finally {
    await app.close();
  }
});
