// A grid hidden then shown without being unmounted holds nothing: after the File page (or Options) is closed the focus is back on the datasheet's cell
// and the next gestures are played at once, not after the typing gate's 2 s bound. Esc with no editor open keeps the current cell.
import { test, expect } from '@playwright/test';
import { colLeft, launchApp, openDbOptions, seedSalesE2E } from './helpers';

test('back from the File page: the focus is on the current cell, no gesture is held', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [seedSalesE2E('gate-file')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    const canvas = page.getByTestId('datasheet').getByTestId('data-grid-canvas');
    await canvas.waitFor();
    const b = (await canvas.boundingBox())!;
    await page.mouse.click(b.x + colLeft(2) + 30, b.y + 49);
    await expect(page.getByTestId('nav-record-input')).toHaveValue('1');
    await page.getByTestId('ribbon-tab-file').click();
    await openDbOptions(page);
    await page.getByTestId('bs-back').click();
    // the focus is back on a cell, and nothing waits, within a few frames
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? ''), { timeout: 600 }).toMatch(/^glide-cell-/);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __bcBusy(): boolean }).__bcBusy()), { timeout: 600 }).toBe(false);
    const t0 = Date.now();
    await page.getByTestId('ribbon-tab-home').click();
    await page.mouse.click(b.x + colLeft(2) + 30, b.y + 79);
    await expect(page.getByTestId('nav-record-input')).toHaveValue('2', { timeout: 1000 });
    expect(Date.now() - t0).toBeLessThan(1500);
  } finally { await app.close(); }
});

test('Esc with no editor open keeps the current cell, whatever the number of Esc', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [seedSalesE2E('gate-esc')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    const canvas = page.getByTestId('datasheet').getByTestId('data-grid-canvas');
    await canvas.waitFor();
    const b = (await canvas.boundingBox())!;
    await page.mouse.click(b.x + colLeft(2) + 30, b.y + 79);
    await expect(page.getByTestId('nav-record-input')).toHaveValue('2');
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
    await expect(page.getByTestId('nav-record-input')).toHaveValue('2');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('nav-record-input')).toHaveValue('3');
  } finally { await app.close(); }
});

test('a click made right after a table opens is not replaced by the sheet\'s own first selection; the keys typed go to the clicked cell', async () => {
  test.setTimeout(180_000);
  for (let i = 0; i < 5; i++) {
    const { app, page } = await launchApp({ args: [seedSalesE2E('gate-open-click')], env: { BASECRAFT_REGION: 'fr-FR' } });
    try {
      await page.getByTestId('nav-item-Clients').dblclick();
      const canvas = page.getByTestId('datasheet').getByTestId('data-grid-canvas');
      await canvas.waitFor();
      const b = (await canvas.boundingBox())!;
      await page.mouse.click(b.x + colLeft(2) + 30, b.y + 34 + 2 * 30 + 15);   // row 3, at once
      await page.waitForTimeout(1200);
      await expect(page.getByTestId('nav-record-input')).toHaveValue('3');
      await expect(page.getByTestId('datasheet').getByTestId('glide-cell-3-2')).toBeFocused();
    } finally { await app.close(); }
  }
});
