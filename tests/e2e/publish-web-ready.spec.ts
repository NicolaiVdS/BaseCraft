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
    // the summary, then the findings by object: a group folds and unfolds (button with aria-expanded)
    await expect(page.getByTestId('pw-report-summary')).toHaveText(/ 3 .* 2 .* 1$/);
    const toggle = page.getByTestId('pw-group-toggle-Util');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('pw-report-files-Util')).toHaveCount(0);
    await toggle.click();
    await expect(page.getByTestId('pw-report-files-Util')).toBeVisible();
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

// The report of many findings: grouped by object, the first groups open, the advice of a group whose findings all share it said once, long code kept to the dialog's width.
const NL = String.fromCharCode(10);

test('Publish for web: many findings, the first groups open, the shared advice said once, nothing wider than the dialog', async () => {
  const many = ['import os', 'import shutil', 'import glob', 'import tempfile', 'import zipfile', 'import pathlib'].join(NL) + NL;
  const mixed = ['import smtplib', 'import socket', 'import subprocess', 'def f():', '    return open("' + 'x'.repeat(400) + '.txt")'].join(NL) + NL;
  const base = seedBase('ventes', (db) => {
    seedSales(db);
    saveObject(db, 'module', 'AFiles', { formatVersion: '1.0', source: many, exports: [] } as never, null);
    saveObject(db, 'module', 'BMixed', { formatVersion: '1.0', source: mixed, exports: [] } as never, null);
  });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: join(dirname(base), 'ventes-web2.basecraftr') } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    await expect(page.getByTestId('publish-web-dialog')).toBeVisible();
    await expect(page.getByTestId('pw-report-summary')).toHaveText(/ 10 .* 2 .* 0$/);
    // 10 findings in all: the first group (6) is open, the second (4) is folded, in the order of the Navigation Pane (by name)
    await expect(page.getByTestId('pw-group-toggle-AFiles')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('pw-group-toggle-BMixed')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-testid^="pw-report-files-"]')).toHaveCount(6);
    await expect(page.getByTestId('pw-group-hint-AFiles')).toBeVisible();
    await page.getByTestId('pw-group-toggle-BMixed').click();
    await expect(page.getByTestId('pw-group-hint-BMixed')).toHaveCount(0);
    await expect(page.getByTestId('pw-report-network-BMixed')).toBeVisible();
    // the long excerpt is kept to the dialog: no horizontal overflow of the dialog
    const wide = await page.getByTestId('publish-web-dialog').evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(wide).toBe(false);
  } finally {
    await app.close();
  }
});
