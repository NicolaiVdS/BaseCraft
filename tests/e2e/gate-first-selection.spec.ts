// The first selection a sheet makes by itself (when it opens, after a sort, a refresh, a return to its tab) never replaces one the user has made: a click made
// at once stays, and the keys typed after it go to the clicked cell. Table, query, form Datasheet view, subform.
import { test, expect, type Page } from '@playwright/test';
import { saveObject } from '../../src/main/db/objects';
import type { DesignDoc, ControlDef } from '../../src/shared/design/model';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import { formGrid, colLeft, launchApp, seedBase, seedForm } from './helpers';

const box = (name: string, left: number, props: Record<string, unknown>, kind: ControlDef['kind'] = 'textBox'): ControlDef =>
  ({ kind, name, left, top: 100, width: 2268, height: 340, props });
const doc = (table: string, controls: ControlDef[], props: Record<string, unknown>): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: table }, props: { Width: 9000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 4000, props: {}, controls }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const seed = (name: string) => seedBase(name, (db) => {
  seedSales(db); seedSalesRelation(db);
  saveObject(db, 'query', 'QClients', { formatVersion: '1.0', sql: 'SELECT [N°], Nom, Ville FROM Clients ORDER BY [N°];' }, null);
  seedForm(db, 'FFeuille', doc('Clients', [box('Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }), box('Ville', 2500, { ControlSource: 'Ville', TabIndex: 1 })], { DefaultView: 'datasheet' }));
  seedForm(db, 'Cmd', doc('Commandes', [box('N°', 100, { ControlSource: 'N°', TabIndex: 0 }), box('Montant', 2500, { ControlSource: 'Montant', TabIndex: 1 })], { DefaultView: 'datasheet' }));
  seedForm(db, 'Fiche', doc('Clients', [box('Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }),
    { kind: 'subform', name: 'Commandes', left: 100, top: 800, width: 4000, height: 2400, props: { SourceObject: 'Cmd', LinkMasterFields: 'N°', LinkChildFields: 'Client', TabIndex: 1 } }], {}));
});
const sheet = (page: Page) => page.locator('[data-testid="datasheet"]:visible').getByTestId('data-grid-canvas');

/** Row 3 of the table or query sheet that has just opened is clicked at once; 1.2 s later the click still holds and the focus is on that cell. */
async function clickAtOnce(page: Page, row: number): Promise<void> {
  const canvas = sheet(page);
  await canvas.waitFor();
  const b = (await canvas.boundingBox())!;
  await page.mouse.click(b.x + colLeft(2) + 30, b.y + 34 + row * 30 + 15);
}
async function heldOnRow(page: Page, row: number): Promise<void> {
  await page.waitForTimeout(1200);
  await expect(page.locator('[data-testid="nav-record-input"]:visible')).toHaveValue(String(row + 1));
  await expect(page.locator('[data-testid="datasheet"]:visible').getByTestId(`glide-cell-3-${row}`)).toBeFocused();
}

test('a query: a click made at once is kept', async () => {
  test.setTimeout(120_000);
  for (let i = 0; i < 3; i++) {
    const { app, page } = await launchApp({ args: [seed('gfs-q')] });
    try {
      await page.getByTestId('nav-item-query-QClients').dblclick();
      await clickAtOnce(page, 2);
      await heldOnRow(page, 2);
    } finally { await app.close(); }
  }
});

test('a table: after a sort, a refresh, a return to the tab, the click made at once is kept and the keys go to that cell', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [seed('gfs-t')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await sheet(page).waitFor();
    for (const how of ['sort', 'refresh', 'tab', 'filter'] as const) {
      await clickAtOnce(page, 0);
      await expect(page.locator('[data-testid="nav-record-input"]:visible')).toHaveValue('1');
      if (how === 'sort') { await page.getByTestId('ribbon-tab-home').click(); await page.getByTestId('cmd-sortDesc').click(); }
      else if (how === 'refresh') await page.keyboard.press('Shift+F9');
      else if (how === 'tab') { await page.getByTestId('nav-item-Commandes').dblclick(); await page.getByTestId('doc-tab-Commandes').waitFor(); await page.getByTestId('doc-tab-Clients').click(); }
      else { await page.getByTestId('ribbon-tab-home').click(); await page.getByTestId('cmd-filterSelection').click(); }
      await clickAtOnce(page, 2);   // at once, whatever the sheet is doing
      await page.keyboard.type('Zed', { delay: 1 });
      await page.waitForTimeout(1200);
      await expect(page.locator('[data-testid="nav-record-input"]:visible')).toHaveValue('3');
      await expect(page.locator('#portal textarea, #portal input')).toHaveValue(/Zed$/);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
  } finally { await app.close(); }
});

test('a form in Datasheet view and a subform: a click made at once is kept, the keys go to the clicked cell', async () => {
  test.setTimeout(240_000);
  for (let i = 0; i < 3; i++) {
    const { app, page } = await launchApp({ args: [seed('gfs-f')] });
    try {
      await page.getByTestId('nav-item-form-FFeuille').dblclick();
      const g = formGrid(page, page.getByTestId('form-datasheet'), [151, 151]);
      await page.getByTestId('form-datasheet').getByTestId('data-grid-canvas').waitFor();
      await g.at(1, 2);
      await page.keyboard.type('Qq', { delay: 1 });
      await page.waitForTimeout(1200);
      await expect(g.cell(1, 2)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#portal textarea, #portal input')).toHaveValue(/Qq$/);
      await page.keyboard.press('Escape');
    } finally { await app.close(); }
    const again = await launchApp({ args: [seed('gfs-s')] });
    try {
      const p = again.page;
      await p.getByTestId('nav-item-form-Fiche').dblclick();
      const s = formGrid(p, p.getByTestId('form-ctl-Commandes'), [150, 150]);
      await p.getByTestId('form-ctl-Commandes').getByTestId('data-grid-canvas').waitFor();
      await s.at(1, 1);
      await p.waitForTimeout(1200);
      await expect(s.cell(1, 1)).toHaveAttribute('aria-selected', 'true');
    } finally { await again.app.close(); }
  }
});
