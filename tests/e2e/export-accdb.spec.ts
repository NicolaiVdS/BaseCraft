import { test, expect } from '@playwright/test';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { seedSales } from '../../src/main/query/test-db';
import { launchApp, seedBase } from './helpers';

// File > Save As > Access Database (.accdb), and External Data > Export > Access, the same export: with Microsoft Access on this PC the engine really runs it (hidden, about a minute);
// without, the export folder `<name> (export)` is written beside the chosen file. Either way the report dialog says what was carried.
for (const from of ['Save As Access Database', 'External Data > Export > Access'] as const) test(`${from} shows the report and writes the .accdb, or the export folder without Access`, async () => {
  test.setTimeout(180_000);
  const base = seedBase('ventes', (db) => { seedSales(db); });
  const dir = dirname(base);
  const out = join(dir, 'ventes-export.accdb');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: out } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    if (from === 'Save As Access Database') {
      await page.getByTestId('ribbon-tab-file').click();
      await page.getByTestId('bs-save-as').click();
      await page.getByTestId('saveas-accdb').click();
      await page.getByTestId('saveas-run').click();
    } else {
      await page.getByTestId('ribbon-tab-externalData').click();
      await page.getByTestId('cmd-exportAccess').click();
    }
    await expect(page.getByTestId('export-report')).toBeVisible({ timeout: 150_000 });
    await expect(page.getByTestId('export-report-text')).toContainText('Clients');
    await expect(page.getByTestId('export-counts')).not.toContainText('Exported as it was: 0.');
    const folder = join(dir, 'ventes-export (export)');
    if (existsSync(out)) await expect(page.getByTestId('export-done')).toContainText('ventes-export.accdb');
    else { expect(existsSync(join(folder, 'plan.json'))).toBe(true); await expect(page.getByTestId('export-done')).toContainText('Build-Accdb.ps1'); }
    await page.getByTestId('export-close').click();
    expect(await page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<{ path: string } | null> } } }).basecraft.base.state().then((s) => s?.path))).toBe(base);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
});
