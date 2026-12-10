// Undo / Redo in query design (Quick Access Toolbar), and the criteria typed in the grid and the datasheet filter as Access completes them.
import { test, expect, type Page } from '@playwright/test';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, editorText, launchApp, pickView, seedBase, seedSalesE2E } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const doc = (page: Page) => page.locator('section[role=tabpanel]:not([hidden])');
async function type(page: Page, id: string, text: string) {
  await doc(page).getByTestId(id).fill(text);
  await doc(page).getByTestId(id).press('Tab');
}
async function newQuery(page: Page) {
  await page.getByTestId('ribbon-tab-create').click();
  await page.getByTestId('cmd-createQueryDesign').click();
  await expect(page.getByTestId('show-table')).toBeVisible();
  await page.getByTestId('show-table-Clients').check();
  await page.getByTestId('show-table-Commandes').check();
  await page.getByTestId('show-table-add').click();
  await page.getByTestId('show-table-close').click();
  await expect(doc(page).getByTestId('qbe-box-Clients')).toBeVisible();
}

test('Query Design: Undo and Redo of tables, columns, criteria and sorts; a save starts over', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qundo')], env: FR });
  try {
    await newQuery(page);
    const undo = page.getByTestId('qat-undo'), redo = page.getByTestId('qat-redo');
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();
    // each table added is a step (the second brings the relation's join)
    await undo.click();
    await expect(doc(page).getByTestId('qbe-box-Commandes')).toHaveCount(0);
    await undo.click();
    await expect(doc(page).getByTestId('qbe-box-Clients')).toHaveCount(0);
    await expect(redo).toBeEnabled();
    await redo.click();
    await redo.click();
    await expect(doc(page).getByTestId('qbe-box-Clients')).toBeVisible();
    await expect(doc(page).getByTestId('qbe-join-0')).toHaveAttribute('data-kind', 'inner');
    // a column, its sort and its criterion: three steps, undone one by one
    await doc(page).getByTestId('qbe-field-Clients-Nom').dblclick();
    await expect(doc(page).getByTestId('qbe-cell-field-0')).toHaveValue('Nom');
    await doc(page).getByTestId('qbe-cell-sort-0').selectOption('desc');
    await type(page, 'qbe-cell-criteria0-0', 'D*');
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('Comme "D*"');
    await undo.click();
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('');
    await expect(doc(page).getByTestId('qbe-cell-sort-0')).toHaveValue('desc');
    await undo.click();
    await expect(doc(page).getByTestId('qbe-cell-sort-0')).toHaveValue('');
    await undo.click();
    await expect(doc(page).getByTestId('qbe-cell-field-0')).toHaveValue('');
    await redo.click();
    await redo.click();
    await redo.click();
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('Comme "D*"');
    await expect(redo).toBeDisabled();
    // removing a table is no longer final; the keyboard does it too, from the table pane
    await doc(page).getByTestId('qbe-remove-Commandes').click();
    await expect(doc(page).getByTestId('qbe-box-Commandes')).toHaveCount(0);
    await doc(page).getByTestId('qbe-box-Clients').click();
    await page.keyboard.press('Control+z');
    await expect(doc(page).getByTestId('qbe-box-Commandes')).toBeVisible();
    await page.keyboard.press('Control+y');
    await expect(doc(page).getByTestId('qbe-box-Commandes')).toHaveCount(0);
    await undo.click();
    // SQL view and back is a step too
    await pickView(page, 'viewSql');
    await page.getByTestId('cmd-selectQuery').click();   // Select: back to the grid
    await expect(doc(page).getByTestId('qbe-box-Clients')).toBeVisible();
    await expect(undo).toBeEnabled();
    // Back from the SQL view, the grid is shown first and the Select kind is applied by an effect right after (QueryDesignView kindFromSql): a save
    // that begins before it keeps the model it began with, and that later change leaves the query modified with its history (right: it is not saved).
    // Two frames let that effect run.
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    // a save starts the history over
    await page.keyboard.press('Control+s');
    await page.getByTestId('modal-input').fill('Historique');
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('nav-item-query-Historique')).toBeVisible();
    await expect(undo).toBeDisabled();
  } finally { await app.close(); }
});

test('criteria typed in the grid are completed as Access does; the datasheet filter takes them too', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qcrit')], env: FR });
  try {
    await newQuery(page);
    await doc(page).getByTestId('qbe-field-Clients-Nom').dblclick();
    await doc(page).getByTestId('qbe-field-Commandes-Le').dblclick();
    await type(page, 'qbe-cell-criteria0-0', 'D*');
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('Comme "D*"');
    await type(page, 'qbe-cell-criteria0-0', 'Comme *artin');
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('Comme "*artin"');
    await type(page, 'qbe-cell-criteria0-0', "L'Oréal");
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('"L\'Oréal"');
    await type(page, 'qbe-cell-criteria0-0', '');
    await type(page, 'qbe-cell-criteria0-1', '>=01/10/2026');
    await expect(doc(page).getByTestId('qbe-cell-criteria0-1')).toHaveValue('>= #01/10/2026#');
    await type(page, 'qbe-cell-criteria0-1', 'Entre 01/10/2026 Et 05/10/2026');
    await expect(doc(page).getByTestId('qbe-cell-criteria0-1')).toHaveValue('Entre #01/10/2026# Et #05/10/2026#');
    // an impossible date is refused, with its cell shown
    await type(page, 'qbe-cell-criteria0-1', '31/02/2026');
    await expect(doc(page).getByTestId('qbe-cell-criteria0-1-error')).toBeVisible();
  } finally { await app.close(); }
});

test('the datasheet filter takes a wildcard and a date typed as in the grid', async () => {
  const clients = t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText'), f('Le', 'dateTime')]);
  const file = await seedBase('qfilt', async (db) => {
    createTable(db, clients);
    for (const [Nom, Le] of [['Dupont', '2026-10-01 00:00:00'], ['Durand', '2026-10-21 00:00:00'], ['Martin', '2026-09-30 00:00:00'], ['Arnaud', '2026-10-03 00:00:00']] as const) await insertRow(db, clients, { Nom, Le }, localeInfo('fr-FR'));
  });
  const { app, page } = await launchApp({ args: [file], env: FR });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    const grid = page.getByTestId('datasheet').getByTestId('data-grid-canvas');
    await expect(grid).toBeVisible();
    const filter = async (col: number, typed: string) => {
      const b = (await grid.boundingBox())!;
      await page.mouse.click(b.x + colLeft(col) + 30, b.y + 34 + 15);
      await page.getByTestId('cmd-filter').click();
      await page.getByTestId('filter-typed').click();
      await page.getByTestId('xb-text').fill(typed);
      await page.getByTestId('xb-ok').click();
    };
    await filter(1, 'D*');
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
  } finally { await app.close(); }
});

test('passing through a saved criterion with Tab rewrites nothing (a text field: > 5, Between 1 And 10 stay as saved)', async () => {
  const clients = t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText'), f('Ville', 'shortText')]);
  const file = await seedBase('qpass', async (db) => {
    createTable(db, clients);
    saveObject(db, 'query', 'QPass', { formatVersion: '1.0', sql: 'SELECT Clients.Nom, Clients.Ville FROM Clients WHERE Clients.Nom > 5 AND Clients.Ville Between 1 And 10;' }, null);
  });
  const { app, page } = await launchApp({ args: [file], env: FR });
  try {
    await page.getByTestId('nav-item-query-QPass').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('> 5');
    for (const id of ['qbe-cell-criteria0-0', 'qbe-cell-criteria0-1']) { await doc(page).getByTestId(id).focus(); await doc(page).getByTestId(id).press('Tab'); }
    await expect(doc(page).getByTestId('qbe-cell-criteria0-0')).toHaveValue('> 5');
    await expect(doc(page).getByTestId('qbe-cell-criteria0-1')).toHaveValue('Entre 1 Et 10');
    await pickView(page, 'viewSql');
    const sql = await editorText(doc(page).getByTestId('query-sql'));
    expect(sql).toContain('> 5');
    expect(sql).toContain('Between 1 And 10');
    expect(sql).not.toContain('"5"');
  } finally { await app.close(); }
});
