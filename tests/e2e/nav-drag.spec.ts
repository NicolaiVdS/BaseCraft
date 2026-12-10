// A table or query of the Navigation Pane dragged onto the query designer's tables and the Relationships window, as in Access.
import { test, expect, type Locator } from '@playwright/test';
import { launchApp, seedSalesE2E } from './helpers';

const spot = async (pane: Locator, box: Locator) => { const a = (await pane.boundingBox())!, b = (await box.boundingBox())!; return { x: Math.round(b.x - a.x), y: Math.round(b.y - a.y) }; };
const near = (p: { x: number; y: number }, x: number, y: number) => { expect(Math.abs(p.x - x)).toBeLessThanOrEqual(3); expect(Math.abs(p.y - y)).toBeLessThanOrEqual(3); };

test('query design: tables and queries dropped where the pointer is, joined; never the query itself', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [seedSalesE2E('glisser')], env: { BASECRAFT_REGION: 'fr-FR' } });
  const doc = page.locator('.doc:not([hidden])');
  try {
    await page.getByTestId('ribbon-tab-create').click();
    await page.getByTestId('cmd-createQueryDesign').click();
    await page.keyboard.press('Escape');   // Show Table opens by itself
    const pane = doc.getByTestId('qbe-pane');
    await expect(pane).toBeVisible();
    await page.getByTestId('nav-item-Clients').dragTo(pane, { targetPosition: { x: 420, y: 60 } });
    const clients = doc.getByTestId('qbe-box-Clients');
    await expect(clients).toBeVisible();
    near(await spot(pane, clients), 380, 48);
    await expect(pane).not.toHaveClass(/is-drop/);
    await page.getByTestId('nav-item-Commandes').dragTo(pane, { targetPosition: { x: 80, y: 40 } });
    await expect(doc.getByTestId('qbe-box-Commandes')).toBeVisible();
    await expect(doc.getByTestId('qbe-join-0')).toHaveCount(1);   // the relation, as with Show Table
    near(await spot(pane, clients), 380, 48);   // the first box has not moved
    // dropped on a box: added too, under another alias
    await page.getByTestId('nav-item-Clients').dragTo(clients);
    await expect(doc.locator('[data-testid^="qbe-box-"]')).toHaveCount(3);
    // a saved query is a source; the query being designed is not
    const q = page.locator('[data-testid^="nav-item-query-"]').first();
    const name = (await q.getAttribute('data-testid'))!.replace('nav-item-query-', '');
    await q.dragTo(pane, { targetPosition: { x: 620, y: 30 } });
    await expect(doc.getByTestId(`qbe-box-${name}`)).toBeVisible();
    await q.click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await expect(doc.getByTestId('qbe-pane')).toBeVisible();
    const before = await doc.locator('[data-testid^="qbe-box-"]').count();
    await q.dragTo(doc.getByTestId('qbe-pane'), { targetPosition: { x: 600, y: 20 } });
    await page.waitForTimeout(300);
    await expect(doc.locator('[data-testid^="qbe-box-"]')).toHaveCount(before);
    // a click and a double-click on an item still select and open it
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
  } finally { await app.close(); }
});

test('Relationships: a table dropped where the pointer is, once', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('glisser-rel')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('ribbon-tab-databaseTools').click();
    await page.getByTestId('cmd-relationships').click();
    const canvas = page.getByTestId('relations-canvas');
    await expect(canvas).toBeVisible();
    const box = page.getByTestId('rel-table-Clients');
    if (await box.count()) { await box.focus(); await page.keyboard.press('Delete'); await expect(box).toHaveCount(0); }
    await page.getByTestId('nav-item-Clients').dragTo(canvas, { targetPosition: { x: 500, y: 200 } });
    await expect(box).toBeVisible();
    near(await spot(canvas, box), 460, 188);
    await page.getByTestId('nav-item-Clients').dragTo(canvas, { targetPosition: { x: 100, y: 300 } });
    await page.waitForTimeout(300);
    await expect(box).toHaveCount(1);
    near(await spot(canvas, box), 460, 188);
  } finally { await app.close(); }
});
