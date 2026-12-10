// Navigation Options > Show System Objects: off by default; on, the pane lists the system tables (bc_*, USys*) with a dimmed icon, opened read-only.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { clients, f, t } from '../../src/shared/test-fixtures';
import { colLeft, inFile, launchApp, seedBase } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const notes = t('USysNotes', [f('N°', 'autoNumber', { primaryKey: true }), f('Texte', 'shortText', { size: 20 })]);
const seed = (name: string) => seedBase(name, (db) => { createTable(db, clients); createTable(db, notes); db.exec(`INSERT INTO USysNotes (Texte) VALUES ('a')`); });
const sheet = (page: Page) => page.locator('[data-testid="datasheet"]:visible');
async function showSystem(page: Page, on: boolean) {
  const box = (await page.locator('.nav-list').boundingBox())!;
  await page.locator('.nav-list').click({ button: 'right', position: { x: box.width / 2, y: box.height - 4 } });
  await page.getByTestId('nav-pane-menu-options').click();
  await page.getByTestId('nav-options-show-system').setChecked(on);
  await page.getByTestId('nav-options-ok').click();
}
/** A typed character in the first cell (column 1 is the first field after the selector) is refused: no editor opens, nothing is written. */
async function typeRefused(page: Page, row = 0) {
  const b = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
  await page.mouse.click(b.x + colLeft(1) + 30, b.y + 34 + row * 30 + 15);
  await page.keyboard.type('Z');
  await expect(page.locator('#portal textarea')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('#portal textarea')).toHaveCount(0);
}

test('Show System Objects: off by default, then bc_ and USys tables are listed dimmed; bc_ opens read-only, USys stays editable; saved with the base', async () => {
  const base = seed('nav-system');
  let { app, page, userDataDir } = await launchApp({ args: [base], env: FR });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await expect(page.getByTestId('nav-item-USysNotes')).toHaveCount(0);
    await expect(page.getByTestId('nav-item-bc_tables')).toHaveCount(0);
    await showSystem(page, true);
    for (const n of ['bc_tables', 'bc_fields', 'USysNotes']) await expect(page.getByTestId(`nav-item-${n}`)).toHaveClass(/is-system/);
    await expect(page.getByTestId('nav-item-Clients')).not.toHaveClass(/is-system/);
    // a bc_ table's menu: no design, no rename, no delete, no copy, no properties
    await page.getByTestId('nav-item-bc_tables').click({ button: 'right' });
    await expect(page.getByTestId('nav-menu-design')).toHaveCount(0);
    for (const id of ['rename', 'delete', 'copy']) await expect(page.getByTestId(`nav-menu-${id}`)).toBeDisabled();
    await page.keyboard.press('Escape');

    await page.getByTestId('nav-item-Clients').dblclick();   // control: an ordinary table opens its editor on a typed character
    await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
    const cb = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(cb.x + colLeft(1) + 30, cb.y + 34 + 15);
    await page.keyboard.type('Z');
    await expect(page.locator('#portal textarea')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByTestId('nav-item-bc_tables').dblclick();
    await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
    await expect(page.locator('[data-testid="nav-record-count"]:visible')).toHaveText('2');   // Clients and USysNotes
    // no Design view for it (status bar, ribbon), no copy, cut or export of it
    await expect(page.getByTestId('status-view-design')).toBeDisabled();
    await page.getByTestId('ribbon-tab-home').click();
    await expect(page.getByTestId('cmd-view')).toBeDisabled();
    for (const id of ['cmd-copy', 'cmd-cut']) await expect(page.getByTestId(id)).toBeDisabled();
    await page.getByTestId('ribbon-tab-externalData').click();
    for (const id of ['cmd-exportExcel', 'cmd-exportText']) await expect(page.getByTestId(id)).toBeDisabled();
    await page.getByTestId('ribbon-tab-home').click();
    const before = inFile(base, 'SELECT * FROM bc_tables ORDER BY name');
    await typeRefused(page);
    expect(inFile(base, 'SELECT * FROM bc_tables ORDER BY name')).toEqual(before);

    await page.getByTestId('doc-tab-close-bc_tables').click();
    await expect(page.getByTestId('doc-tab-bc_tables')).toHaveCount(0);
    await page.getByTestId('doc-tab-close-Clients').click();
    await expect(page.getByTestId('doc-tab-Clients')).toHaveCount(0);   // selected in the pane with nothing open: the ribbon is as for the open one
    await page.getByTestId('nav-item-bc_meta').click();
    for (const id of ['cmd-copy', 'cmd-cut']) await expect(page.getByTestId(id)).toBeDisabled();
    await page.getByTestId('ribbon-tab-externalData').click();
    for (const id of ['cmd-exportExcel', 'cmd-exportText']) await expect(page.getByTestId(id)).toBeDisabled();
    await page.getByTestId('ribbon-tab-home').click();
    await page.getByTestId('nav-item-USysNotes').dblclick();
    await expect(page.locator('[data-testid="nav-record-count"]:visible')).toHaveText('1');
    // a USys table is an ordinary table that Access only hides: it is edited, and its menu is complete
    const ub = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(ub.x + colLeft(1) + 30, ub.y + 34 + 15);
    await page.keyboard.type('Zed');
    await page.keyboard.press('Enter');
    await expect.poll(() => inFile<{ Texte: string }>(base, 'SELECT Texte FROM USysNotes ORDER BY 1').map((r) => r.Texte)).toContain('Zed');
    await page.getByTestId('nav-item-USysNotes').click({ button: 'right' });
    await expect(page.getByTestId('nav-menu-design')).toHaveCount(1);
    for (const id of ['rename', 'delete', 'copy']) await expect(page.getByTestId(`nav-menu-${id}`)).toBeEnabled();
    await page.keyboard.press('Escape');

    await app.close();   // saved with the base's other navigation options
    ({ app, page } = await launchApp({ args: [base], env: FR, userDataDir }));
    await expect(page.getByTestId('nav-item-bc_tables')).toHaveClass(/is-system/);
    await showSystem(page, false);
    await expect(page.getByTestId('nav-item-bc_tables')).toHaveCount(0);
  } finally { await app.close(); }
});
