import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSales } from '../../src/main/query/test-db';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

// Batch 33: Cancel of a PDF export is honoured at any moment up to the replacement of the file: the hidden window stops, nothing is replaced, within seconds.
const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const seed = () => seedBase('export-pdf-cancel', (db) => {
  seedSales(db);
  createTable(db, t('Grande', [f('a', 'number'), f('b', 'shortText'), f('c', 'longText')]));
  const p = db.prepare('INSERT INTO Grande VALUES (?,?,?)');
  db.exec('BEGIN');
  for (let i = 0; i < Number(process.env.BC_PDF_ROWS ?? 45000); i++) p.run(i, 'ligne ' + i, 'texte long numero ' + i + ' abc def ghi');
  db.exec('COMMIT');
});
const startPdf = async (page: Page) => {
  await page.getByTestId('nav-item-Grande').click({ button: 'right' });
  await page.getByTestId('nav-menu-export').click();
  await page.getByTestId('nav-menu-export-pdf').click();
};

test('PDF export of 45,000 records: Cancel at 0, 2, 6 s and just before the end stops it within seconds and replaces nothing', async () => {
  test.setTimeout(560_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-pdfcancel-'));
  const pdf = join(dir, 'sortie.pdf');
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_PDF_PATH: pdf, BASECRAFT_E2E_EXPORT_PATH: pdf } });
  try {
    // the whole run first: how long it takes on this machine
    writeFileSync(pdf, 'ancien');
    const t0 = Date.now();
    await startPdf(page);
    await expect(page.getByTestId('modal')).toBeVisible({ timeout: 200_000 });
    const whole = Date.now() - t0;
    await page.getByTestId('modal-btn-ok').click();
    expect(readFileSync(pdf).subarray(0, 4).toString('latin1')).toBe('%PDF');
    for (const delay of [0, 2000, 6000, Math.max(0, whole - 1500)]) {
      writeFileSync(pdf, 'ancien');
      await startPdf(page);
      await expect(page.getByTestId('export-job-cancel')).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(delay);
      const gone = await page.getByTestId('export-job-cancel').count();
      if (gone === 0) { // finished before the click: only the last, nearly-complete delay can be this late; the old file was then replaced by a whole PDF
        await page.getByTestId('modal-btn-ok').click();
        continue;
      }
      const c0 = Date.now();
      await page.getByTestId('export-job-cancel').click();
      await expect(page.getByTestId('modal')).toContainText(fr.exchange.stopped, { timeout: 30_000 });
      expect(Date.now() - c0).toBeLessThan(5000);
      await page.getByTestId('modal-btn-ok').click();
      await expect(page.getByTestId('job-veil')).toHaveCount(0);
      expect(readFileSync(pdf, 'utf8')).toBe('ancien');
      expect(readdirSync(dir)).toEqual(['sortie.pdf']);
    }
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
  } finally { await app.close(); }
});
