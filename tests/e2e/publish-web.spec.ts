import { test, expect } from '@playwright/test';
import { dirname, join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { peekWebApp, webAppOptions } from '../../src/main/db/web-app';
import { openBaseFile } from '../../src/main/db/file-format';
import { seedSales } from '../../src/main/query/test-db';
import { launchApp, seedBase } from './helpers';

// G2: File > Save As > Publish for web: defaults, the closure error and its fix, then the whitelist is in the base and in the .basecraftr.
test('Publish for web: defaults, a missing table blocks, Add what is required, the whitelist is written', async () => {
  const base = seedBase('ventes', (db) => {
    seedSales(db);
    saveObject(db, 'query', 'QClients', { formatVersion: '1.0', sql: 'SELECT Nom FROM Clients' }, null);
    saveObject(db, 'form', 'FClients', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [{ kind: 'detail', height: 100, props: {}, controls: [] }] }, null);
  });
  const out = join(dirname(base), 'ventes-web.basecraftr');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: out } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    const dlg = page.getByTestId('publish-web-dialog');
    await expect(dlg).toBeVisible();
    // defaults: the form and the table it reads are published, to any signed-in account; the query is not needed by anything
    await expect(page.getByTestId('pw-on-form-FClients')).toBeChecked();
    await expect(page.getByTestId('pw-roles-form-FClients')).toHaveValue('*');
    await expect(page.getByTestId('pw-on-table-Clients')).toBeChecked();
    await expect(page.getByTestId('pw-on-query-QClients')).not.toBeChecked();
    await expect(page.getByTestId('pw-no-issues')).toBeVisible();
    // untick the table: the form leaks, Publish is blocked
    await page.getByTestId('pw-on-table-Clients').uncheck();
    await expect(page.getByTestId('pw-issue-error-needs-FClients')).toBeVisible();
    await expect(page.getByTestId('pw-publish')).toBeDisabled();
    await page.getByTestId('pw-closure').click();
    await expect(page.getByTestId('pw-on-table-Clients')).toBeChecked();
    await expect(page.getByTestId('pw-publish')).toBeEnabled();
    await page.getByTestId('pw-title').fill('Ventes web');
    await page.getByTestId('pw-start').selectOption('FClients');
    await page.getByTestId('pw-roles-form-FClients').fill('admin, sales');
    await page.getByTestId('pw-publish').click();
    await expect(page.getByTestId('modal')).toContainText('ventes-web.basecraftr');
    await page.getByTestId('modal-btn-ok').click();
  } finally {
    await app.close();
  }
  const published = peekWebApp(out)!;
  expect(published).toMatchObject({ title: 'Ventes web', startForm: 'FClients', forms: [{ name: 'FClients', roles: ['admin', 'sales'], rights: { edit: false, add: false, delete: false } }],
    tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }], queries: [] });
  const { db } = openBaseFile(base, 'readOnly', '0.0.0');   // the designer's own base keeps it too
  try { expect(webAppOptions(db)).toEqual(published); } finally { db.close(); }
});
