// Replace All on a datasheet sorted by the column replaced: every record changes, the count is what was saved (a save moves a record in a sorted sheet).
import { test, expect } from '@playwright/test';
import { inFile, launchApp, seedBase } from './helpers';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';

for (const sorted of [false, true]) {
  test(`Replace All changes every record of a datasheet (sorted: ${sorted})`, async () => {
    const base = seedBase(`replace-all-sorted-${sorted}`, (db) => {
      createTable(db, t('C', [f('N', 'autoNumber'), f('Code', 'shortText', { size: 10 })]));
      for (let i = 0; i < 8; i++) db.exec(`INSERT INTO "C"("Code") VALUES ('K${i}')`);
    });
    const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'en-US' } });
    try {
      await page.getByTestId('nav-item-C').dblclick();
      const b = (await page.locator('[data-testid="datasheet"]:visible').getByTestId('data-grid-canvas').boundingBox())!;
      const x = b.x + 44 + 80 + 40;
      await page.mouse.click(x, b.y + 34 + 15);
      await page.getByTestId('ribbon-tab-home').click();
      if (sorted) { await page.getByTestId('cmd-sortAsc').click(); await page.mouse.click(x, b.y + 34 + 15); }
      await page.getByTestId('cmd-replace').click();
      await page.getByTestId('find-what').fill('K');
      await page.getByTestId('replace-with').fill('A');
      await page.getByTestId('find-match').selectOption('anywhere');
      await page.getByTestId('replace-all').click();
      await page.getByTestId('modal-btn-yes').click();
      await expect(page.getByTestId('modal')).toContainText('8 replacements made.');
      await page.getByTestId('modal-btn-ok').click();
      await expect.poll(() => inFile<{ Code: string }>(base, 'SELECT Code FROM C ORDER BY N').map((r) => r.Code).join(' ')).toBe('A0 A1 A2 A3 A4 A5 A6 A7');
    } finally { await app.close(); }
  });
}
