import { test, expect } from '@playwright/test';
import { dirname, join } from 'node:path';
import { getObject, saveObject } from '../../src/main/db/objects';
import { openBaseFile } from '../../src/main/db/file-format';
import { seedSales } from '../../src/main/query/test-db';
import { launchApp, seedBase } from './helpers';

// G6: Publish for web lists what the web refuses (Python and macro SQL text, files, mail), converts the SQL text with a preview, publishes the new saved queries, and says when there is
// no server table for the constraints script.
test('Publish for web: the readiness report, a one-click conversion with preview, the saved query published, the code rewritten', async () => {
  const source = 'import os\n\ndef purge():\n    return db.execute("DELETE FROM Commandes WHERE Montant < 1")\n';
  const base = seedBase('ventes', (db) => {
    seedSales(db);
    saveObject(db, 'module', 'Util', { formatVersion: '1.0', source, exports: [{ name: 'purge', params: [] }] } as never, null);
    saveObject(db, 'macro', 'MClose', { formatVersion: '1.0', items: [{ k: 'action', action: 'EMailDatabaseObject', args: {} }] } as never, null);
  });
  const out = join(dirname(base), 'ventes-web.basecraftr');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: out } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    await expect(page.getByTestId('publish-web-dialog')).toBeVisible();
    // the report: files and SQL text in the module, mail in the macro
    await expect(page.getByTestId('pw-report-files-Util')).toBeVisible();
    await expect(page.getByTestId('pw-report-sqlText-Util')).toContainText(/4/);
    await expect(page.getByTestId('pw-report-mail-MClose')).toBeVisible();
    // preview, then apply: the original stays as a comment, the query exists and is published
    await page.getByTestId('pw-convert-sqlText-Util').click();
    await expect(page.getByTestId('pw-convert-sql')).toHaveText('DELETE FROM Commandes WHERE Montant < 1');
    await expect(page.getByTestId('pw-convert-after')).toContainText('db.execute("DeleteCommandes")');
    await expect(page.getByTestId('pw-convert-after')).toContainText('# web: was');
    await page.getByTestId('pw-convert-apply').click();
    await expect(page.getByTestId('pw-report-sqlText-Util')).toHaveCount(0);
    await expect(page.getByTestId('pw-on-query-DeleteCommandes')).toBeChecked();
    // no table is linked to a server: the constraints script says so
    await page.getByTestId('pw-constraints-open').click();
    await expect(page.getByTestId('pw-constraints-none')).toBeVisible();
    await page.getByTestId('pw-publish').click();
    await expect(page.getByTestId('modal')).toContainText('ventes-web.basecraftr');
    await page.getByTestId('modal-btn-ok').click();
  } finally {
    await app.close();
  }
  const { db } = openBaseFile(base, 'readOnly', '0.0.0');
  try {
    const mod = getObject(db, 'module', 'Util')!.definition as { source: string; exports: unknown[] };
    expect(mod.source).toContain('# web: was return db.execute("DELETE FROM Commandes WHERE Montant < 1")');
    expect(mod.source).toContain('return db.execute("DeleteCommandes")');
    expect(mod.exports).toEqual([{ name: 'purge', params: [] }]);
    expect(getObject(db, 'query', 'DeleteCommandes')!.definition).toMatchObject({ sql: 'DELETE FROM Commandes WHERE Montant < 1' });
  } finally { db.close(); }
});
