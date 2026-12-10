import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { addLinks } from '../../src/main/links/store';
import { seedSales } from '../../src/main/query/test-db';
import type { BasecraftApi } from '../../src/shared/api';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FR = { BASECRAFT_REGION: 'fr-FR' };
const doc = (page: Page) => page.locator('section[role=tabpanel]:not([hidden])');

// Batch 20: the designer joins a local table and a linked one, and the datasheet shows them (SEVERAL_SOURCES_SHOT: a folder for the picture).
test('Query Design: a local table and a linked table joined, drawn and run', async () => {
  const data = seedBase('Ventes-donnees', (db) => seedSales(db));
  const front = seedBase('Ventes', (db) => {
    createTable(db, t('Notes', [f('id', 'autoNumber'), f('Client', 'number', { numberSize: 'longInteger' }), f('Texte', 'shortText')]));
    db.exec(`INSERT INTO Notes (Client, Texte) VALUES (1, 'Relancer'), (3, 'Devis envoyé'), (9, 'Client inconnu')`);
    addLinks(db, front0(db), 'basecraft', data, ['Clients']);
  });
  const { app, page } = await launchApp({ args: [front], env: FR });
  try {
    await page.getByTestId('ribbon-tab-create').click();
    await page.getByTestId('cmd-createQueryDesign').click();
    await expect(page.getByTestId('show-table')).toBeVisible();
    await page.getByTestId('show-table-Notes').check();
    await page.getByTestId('show-table-add').click();
    await page.getByTestId('show-table-tab-links').click();
    await page.getByTestId('show-table-Clients').check();
    await page.getByTestId('show-table-add').click();
    await page.getByTestId('show-table-close').click();
    await expect(doc(page).getByTestId('qbe-box-Notes')).toBeVisible();
    await expect(doc(page).getByTestId('qbe-box-Clients')).toBeVisible();
    // the join is drawn by dragging a field onto the other table's field, as for two local tables
    await doc(page).getByTestId('qbe-field-Notes-Client').dragTo(doc(page).getByTestId('qbe-field-Clients-N°'));
    await expect(doc(page).getByTestId('qbe-join-0')).toHaveAttribute('data-kind', 'inner');
    await doc(page).getByTestId('qbe-field-Notes-Texte').dblclick();
    await doc(page).getByTestId('qbe-field-Clients-Nom').dblclick();
    await doc(page).getByTestId('qbe-field-Clients-Ville').dblclick();
    if (process.env.SEVERAL_SOURCES_SHOT) await page.screenshot({ path: join(process.env.SEVERAL_SOURCES_SHOT, 'designer-fr.png') });
    await page.getByTestId('status-view-datasheet').click();
    await expect(doc(page).getByTestId('nav-record-count')).toHaveText('2');   // the third note names no client
    await expect(doc(page).getByTestId('data-grid-canvas')).toBeVisible();
    const rows = await page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.sources.page(
      { kind: 'sql', sql: 'SELECT Texte, Nom, Ville FROM Notes INNER JOIN Clients ON Notes.Client = Clients.[N°] ORDER BY Notes.id' }, { offset: 0, limit: 10 }).then((p) => p.rows));
    expect(rows).toEqual([['Relancer', 'Dupont', 'Lyon'], ['Devis envoyé', 'Durand', 'Paris']]);
    if (process.env.SEVERAL_SOURCES_SHOT) await page.screenshot({ path: join(process.env.SEVERAL_SOURCES_SHOT, 'datasheet-fr.png') });
    void fr;
  } finally { await app.close(); }
});

let path0 = '';
function front0(db: import('node:sqlite').DatabaseSync): string {
  path0 = (db.prepare('PRAGMA database_list').get() as { file: string }).file;
  return path0;
}
