// Enter on the error box of a refused row closes it, whatever mouse press was held before (the key's click is not part of that press); Escape then cancels the row.
import { test, expect, type Page } from '@playwright/test';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import type { BasecraftApi } from '../../src/shared/api';
import { launchApp, seedBase, colLeft, inFile } from './helpers';

type Win = { basecraft: BasecraftApi };
const MARKER = 44, HEADER = 34, ROW = 30;
const nom = 30, montant = colLeft(1) - 44 + 30;
const doc = (page: Page) => page.locator('section[role=tabpanel]:not([hidden])');
const cell = (page: Page, col: number, row: number) => doc(page).getByTestId(`glide-cell-${col + 1}-${row}`);
const editor = (page: Page) => page.getByTestId('grid-editor-portal').locator('textarea, input:not([data-ds-hidden])');
async function grid(page: Page) { const c = doc(page).getByTestId('data-grid-canvas'); await expect(c).toBeVisible(); return (await c.boundingBox())!; }
async function click(page: Page, x: number, row: number, col: number) {
  const b = await grid(page);
  await page.mouse.click(b.x + MARKER + x, b.y + HEADER + row * ROW + ROW / 2);
  await settled(page);
}
const settled = (page: Page) => expect(doc(page).getByTestId('datasheet')).not.toHaveAttribute('aria-busy', 'true');
async function selectRow(page: Page, row: number) {
  const b = await grid(page);
  await page.mouse.click(b.x + MARKER / 2, b.y + HEADER + row * ROW + ROW / 2);
  await expect(doc(page).getByTestId('datasheet').locator(`tr[aria-rowindex="${row + 2}"]`)).toHaveAttribute('aria-selected', 'true');
}
const fileRows = (p: string, sql: string) => inFile<Record<string, unknown>>(p, sql).map((r) => Object.values(r).join('/')).join(' ; ');

test('Enter closes the error box of a refused row, Escape then cancels the row', async () => {
  test.setTimeout(240000);
  const p = seedBase('esc-after-box', (db) => { seedSales(db); seedSalesRelation(db); });
  const { app, page } = await launchApp({ enterMovesDown: true, args: [p], env: { BASECRAFT_REGION: 'fr-FR' } });
  const modal = () => page.getByTestId('modal');
  try {
    await page.getByTestId('nav-item-Commandes').dblclick();
    await expect(doc(page).getByTestId('nav-record-count')).toHaveText('5');
    const base = fileRows(p, 'SELECT [N°], Client, Montant FROM Commandes ORDER BY [N°]');
    const mx = colLeft(2) - 44 + 30;
    for (let i = 0; i < 6; i++) {
      await click(page, mx, 1, 2); await page.keyboard.press('0'); await page.keyboard.press('Enter');
      await expect(modal()).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(modal()).toHaveCount(0);   // the click of Enter was held by the gate after a held mouse press: the box stayed
      await page.keyboard.press('Escape');
      await settled(page);
      await expect(cell(page, 2, 1)).toHaveText(/^0,1/);
      expect(fileRows(p, 'SELECT [N°], Client, Montant FROM Commandes ORDER BY [N°]')).toBe(base);
    }
    // A save that succeeds, then Escape at once: the cell and the file both keep the new value (30 cycles; the value is put back after each).
    for (let i = 0; i < 30; i++) {
      await click(page, mx, 1, 2); await page.keyboard.press('7'); await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
      // the cell's text in the page's own tree (Glide's mirror of the canvas) follows the canvas by about 250 ms: waited for, the file (written at the save's answer) is waited for too
      await expect(cell(page, 2, 1)).toHaveText(/^7/);
      await expect.poll(() => fileRows(p, 'SELECT Montant FROM Commandes WHERE [N°] = 2')).toBe('7');
      await click(page, mx, 1, 2); for (const k of ['0', '.', '1', 'Enter']) await page.keyboard.press(k);
      await settled(page);
      await expect(cell(page, 2, 1)).toHaveText(/^0,1/);
    }
  } finally { await app.close(); }
});
