import { clickDataSource } from './helpers';
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { launchApp, seedBase } from './helpers';
import { writeXlsx } from './fixtures/xlsx-fixture';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const cell = (page: Page, col: number, row: number) => page.getByTestId(`glide-cell-${col + 1}-${row}`);
const cellEditor = (page: Page) => page.getByTestId('grid-editor-portal').locator('textarea, input:not([data-ds-hidden])'); // a date cell edits in an input (date picker), its hidden date input excluded

/** The wizard from External Data, the file picked, Link chosen, the steps passed to the finish step, finished. */
async function link(page: Page, cmd: string, before?: () => Promise<void>) {
  await page.getByTestId('ribbon-tab-externalData').click();
  await clickDataSource(page, cmd);
  await expect(page.getByTestId('import-wizard')).toBeVisible();
  await page.getByTestId('import-dest-link').check();
  await page.getByTestId('import-browse').click();
  await page.getByTestId('import-btn-next').click();
  await before?.();
  const step = page.getByTestId('import-step');
  for (let i = 0; i < 6 && (await step.getAttribute('data-step')) !== 'finish'; i++) {
    const from = await step.getAttribute('data-step');
    await page.getByTestId('import-btn-next').click();
    await expect(step).not.toHaveAttribute('data-step', from ?? '');
  }
  await expect(step).toHaveAttribute('data-step', 'finish');
  await page.getByTestId('import-btn-finish').click();
  await expect(page.getByTestId('import-summary-linked')).toBeVisible();
  await page.getByTestId('import-btn-close').click();
}
async function openSheet(page: Page, name: string) {
  await page.getByTestId(`nav-item-${name}`).dblclick();
  await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
}

test('links a CSV read-only, sees the file change, queries it, relinks it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-filelink-'));
  const csv = join(dir, 'prix.csv');
  const csv2 = join(dir, 'prix2.csv');
  writeFileSync(csv, 'Produit,Prix\nStylo,2\nCahier,5\n', 'utf8');
  writeFileSync(csv2, 'Produit,Prix\nGomme,1\nRègle,3\nCrayon,4\n', 'utf8');
  const { app, page } = await launchApp({ args: [seedBase('file-link', (db) => saveObject(db, 'query', 'QPrix', { formatVersion: '1.0', sql: 'SELECT * FROM prix WHERE Prix > 2;' }, null))], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_IMPORT_PATH: csv, BASECRAFT_E2E_LINK_PATH: csv2 } });
  try {
    await link(page, 'cmd-importText');
    await expect(page.getByTestId('nav-item-link-prix')).toBeVisible();

    // opened by the app after linking: 2 rows, read-only, a typed key edits nothing
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(page.getByTestId('nav-readonly')).toHaveText(fr.query.readOnly);
    await expect(page.getByTestId('nav-new')).toBeDisabled();
    await expect(cell(page, 0, 0)).toHaveText('Stylo');
    const b = (await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(b.x + 44 + 20, b.y + 34 + 15);
    await expect(cell(page, 0, 0)).toBeFocused();
    await page.keyboard.press('X');
    await expect(cellEditor(page)).toHaveCount(0);
    await expect(cell(page, 0, 0)).toHaveText('Stylo');

    // a saved query over the linked table (saved in the base before the link exists)
    await page.getByTestId('doc-tab-close-prix').click();
    await page.getByTestId('nav-item-query-QPrix').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    await expect(page.getByTestId('nav-record-count')).toHaveText('1');
    await expect(cell(page, 0, 0)).toHaveText('Cahier');
    await page.getByTestId('doc-tab-close-query-QPrix').click();

    // the file changes: the datasheet, reopened, shows its new row
    writeFileSync(csv, 'Produit,Prix\nStylo,2\nCahier,5\nGomme,1\n', 'utf8');
    await openSheet(page, 'prix');
    await expect(page.getByTestId('nav-record-count')).toHaveText('3');
    await page.getByTestId('doc-tab-close-prix').click();

    // Linked Table Manager: Relink to prix2.csv; Properties names the kind and the new path
    await page.getByTestId('ribbon-tab-externalData').click();
    await page.getByTestId('cmd-linkedTableManager').click();
    await expect(page.getByTestId('ltm-row-prix')).toContainText(fr.link.kind.text);
    await page.getByTestId('ltm-check-prix').check();
    await page.getByTestId('ltm-relink').click();
    await expect(page.getByTestId('ltm-path-prix')).toContainText('prix2.csv');
    await expect(page.getByTestId('ltm-state-prix')).toHaveText(fr.ltm.state.ok);
    await page.getByTestId('ltm-close').click();
    await openSheet(page, 'prix');
    await expect(page.getByTestId('nav-record-count')).toHaveText('3');
    await expect(cell(page, 0, 0)).toHaveText('Gomme');
    await page.getByTestId('doc-tab-close-prix').click();
    await page.getByTestId('nav-item-prix').click({ button: 'right' });
    await page.getByTestId('nav-menu-properties').click();
    await expect(page.getByTestId('object-properties-source')).toContainText('prix2.csv');
    await expect(page.getByTestId('object-properties-source-kind')).toHaveText(fr.link.kind.text);
    await page.getByTestId('object-properties-cancel').click();

    // an Excel file is not a text file: refused, nothing changed
    const xlsx = join(dir, 'x.xlsx');
    await writeXlsx(xlsx, [{ name: 'Feuil1', rows: [['A'], [1]] }]);
    await app.evaluate((_e, p) => { process.env.BASECRAFT_E2E_LINK_PATH = p; }, xlsx);
    await page.getByTestId('cmd-linkedTableManager').click();
    await page.getByTestId('ltm-check-prix').check();
    await page.getByTestId('ltm-relink').click();
    await expect(page.getByTestId('ltm-error')).toBeVisible();
    await expect(page.getByTestId('ltm-path-prix')).toContainText('prix2.csv');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('links an Excel sheet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-filelink-'));
  const xlsx = join(dir, 'classeur.xlsx');
  await writeXlsx(xlsx, [{ name: 'Feuil1', rows: [['A'], [1]] }, { name: 'Feuil2', rows: [['Nom', 'Qté'], ['Pomme', 3], ['Poire', 4]] }]);
  const { app, page } = await launchApp({ args: [seedBase('file-link-xl')], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_EXCEL_PATH: xlsx } });
  try {
    await link(page, 'cmd-importExcel', async () => {
      await page.getByTestId('import-sheet-Feuil2').click();
      await expect(page.getByTestId('import-sheet-Feuil2')).toBeChecked();
      await expect(page.getByTestId('import-preview')).toContainText('Pomme');
    });
    await expect(page.getByTestId('nav-item-link-Feuil2')).toBeVisible();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await expect(cell(page, 0, 0)).toHaveText('Pomme');
    await expect(page.getByTestId('nav-readonly')).toHaveText(fr.query.readOnly);
    await page.getByTestId('doc-tab-close-Feuil2').click();
    await page.getByTestId('nav-item-Feuil2').click({ button: 'right' });
    await page.getByTestId('nav-menu-properties').click();
    await expect(page.getByTestId('object-properties-source-kind')).toHaveText(fr.link.kind.excel);
    await page.getByTestId('object-properties-cancel').click();
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
