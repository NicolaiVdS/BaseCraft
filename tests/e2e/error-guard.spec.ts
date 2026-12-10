// A display error stays in the document that raised it: its tab, window, pop-up or dialog shows a panel (Retry, Close, Design view),
// the rest of the window and the other documents' unsaved work are untouched. An error outside any document shows a last panel
// that reloads the window. `window.__bcFail` (e2e only) makes a document, or the application, throw in its next render.
import { test, expect, type Page } from '@playwright/test';
import { saveStartupOptions } from '../../src/main/db/startup';
import { seedSales } from '../../src/main/query/test-db';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import { colLeft, inFile, launchApp, seedBase, seedForm } from './helpers';

type Fail = { kind: string; name: string } | 'app' | null;
const fail = (page: Page, what: Fail) => page.evaluate((w) => (window as unknown as { __bcFail(w: Fail): void }).__bcFail(w), what);
const FORM = (props: Record<string, unknown> = {}) => ({
  formatVersion: '1.0' as const, recordSource: { kind: 'table' as const, name: 'Clients' }, props: { Width: 6000, ...props },
  sections: [{ kind: 'formHeader' as const, height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail' as const, height: 1200, props: {}, controls: [{ kind: 'textBox' as const, name: 'Nom', left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
    { kind: 'formFooter' as const, height: 0, props: { Visible: false }, controls: [] }],
});
const seed = (name: string, overlapping = false) => seedBase(name, (db) => {
  seedSales(db);
  seedForm(db, 'FClients', FORM());
  seedForm(db, 'FPop', FORM({ PopUp: true, AutoCenter: true }));
  seedForm(db, 'FModal', FORM({ Modal: true, BorderStyle: 'dialog' }));
  saveStartupOptions(db, { ...DEFAULT_STARTUP, overlappingWindows: overlapping });
});
const FORM_FAIL = { kind: 'form', name: 'FClients' };
const shown = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });
const nom = (page: Page) => page.getByTestId('form-ctl-Nom').filter({ visible: true });

test('a form that fails shows its panel in its tab; the ribbon, the Navigation Pane and the other tab keep working', async () => {
  const { app, page } = await launchApp({ args: [seed('eg-tabs')] });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('nav-item-form-FClients').dblclick();
    await expect(nom(page)).toBeVisible();
    await fail(page, FORM_FAIL);
    await expect(shown(page, 'doc-error')).toBeVisible();
    await expect(page.getByTestId('doc-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('app-error')).toHaveCount(0);
    await page.getByTestId('ribbon-tab-create').click();
    await expect(page.getByTestId('ribbon-tab-create')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('nav-item-Commandes').dblclick();
    await expect(page.getByTestId('doc-tab-Commandes')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('doc-tab-Clients').click();
    await expect(shown(page, 'datasheet')).toBeVisible();
    await expect(shown(page, 'doc-error')).toHaveCount(0);
  } finally { await app.close(); }
});

test('a cell being edited in another tab survives the failure of a form, and is saved afterwards', async () => {
  const path = seed('eg-unsaved');
  const { app, page } = await launchApp({ args: [path] });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    const sheet = shown(page, 'datasheet');
    const b = (await sheet.getByTestId('data-grid-canvas').boundingBox())!;
    const click = (col: number, row: number) => page.mouse.click(b.x + colLeft(col) + 20, b.y + 34 + row * 30 + 15);
    await click(1, 0);
    await expect(sheet.getByTestId('glide-cell-2-0')).toBeFocused();
    await page.keyboard.type('X');
    await page.keyboard.type('YZ');
    await page.getByTestId('nav-item-form-FClients').dblclick();
    await expect(nom(page)).toBeVisible();
    await fail(page, FORM_FAIL);
    await expect(shown(page, 'doc-error')).toBeVisible();
    await page.getByTestId('doc-tab-Clients').click();
    await expect(shown(page, 'datasheet')).toBeVisible();
    // back on the cell: the typed text is still the cell's (its editor opens again). A click in the first frames after the tab is shown is not taken (the grid has not measured itself yet): made again until it is.
    await expect(async () => { await click(1, 0); await expect(page.locator('#portal textarea')).toHaveValue('XYZ', { timeout: 700 }); }).toPass({ timeout: 10_000 });
    // a click elsewhere saves the row
    await click(1, 2);
    await expect.poll(() => inFile<{ Nom: string }>(path, 'SELECT Nom FROM Clients ORDER BY 1').map((r) => r.Nom)).toContain('XYZ');
  } finally { await app.close(); }
});

test('Details shows the error, Try Again shows the form again once the failure is lifted', async () => {
  const { app, page } = await launchApp({ args: [seed('eg-retry')] });
  try {
    await page.getByTestId('nav-item-form-FClients').dblclick();
    await expect(nom(page)).toBeVisible();
    await fail(page, FORM_FAIL);
    const details = shown(page, 'doc-error-details');
    await expect(details).toBeVisible();
    await expect(details).not.toHaveAttribute('open', '');                       // collapsed
    await details.locator('summary').click();
    await expect(details).toContainText('forced display error');
    await shown(page, 'doc-error-retry').click();                                // the failure is still on: the panel comes back
    await expect(shown(page, 'doc-error')).toBeVisible();
    await fail(page, null);
    await shown(page, 'doc-error-retry').click();
    await expect(nom(page)).toBeVisible();
    await expect(page.getByTestId('doc-error')).toHaveCount(0);
  } finally { await app.close(); }
});

test('Close closes the failed tab without asking, and nothing it had registered blocks closing the window afterwards', async () => {
  const { app, page } = await launchApp({ args: [seed('eg-close')] });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('nav-item-form-FClients').dblclick();
    await nom(page).click();
    await page.keyboard.type('Zed');                                             // a record being edited: the form's close guard is registered
    await expect(page.getByTestId('doc-tab-form-FClients')).toContainText('•');
    await fail(page, FORM_FAIL);
    await shown(page, 'doc-error-close').click();
    await expect(page.getByTestId('doc-tab-form-FClients')).toHaveCount(0);
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(page.getByTestId('doc-tab-Clients')).toHaveAttribute('aria-selected', 'true');
    const gone = app.waitForEvent('close');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await gone;                                                                  // closed at once: no Save prompt held it
  } finally { await app.close().catch(() => undefined); }
});

test('Design view switches the failed form to its Design view, and is not offered in the Runtime', async () => {
  const { app, page } = await launchApp({ args: [seed('eg-design')] });
  try {
    await page.getByTestId('nav-item-form-FClients').dblclick();
    await expect(nom(page)).toBeVisible();
    await fail(page, FORM_FAIL);
    await expect(shown(page, 'doc-error-design')).toBeVisible();
    await fail(page, null);
    await shown(page, 'doc-error-design').click();
    await expect(shown(page, 'form-design')).toBeVisible();
    await expect(page.getByTestId('doc-error')).toHaveCount(0);
  } finally { await app.close(); }
  const rt = await launchApp({ runtime: true, args: [seed('eg-design-rt')] });
  try {
    await rt.page.getByTestId('nav-item-form-FClients').dblclick();
    await expect(nom(rt.page)).toBeVisible();
    await fail(rt.page, FORM_FAIL);
    await expect(shown(rt.page, 'doc-error')).toBeVisible();
    await expect(shown(rt.page, 'doc-error-retry')).toBeVisible();
    await expect(rt.page.getByTestId('doc-error-design')).toHaveCount(0);
  } finally { await rt.app.close(); }
});

test('overlapping windows: the failure stays in its window, the other window works', async () => {
  const { app, page } = await launchApp({ args: [seed('eg-owin', true)] });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('nav-item-form-FClients').dblclick();
    await expect(nom(page)).toBeVisible();
    await fail(page, FORM_FAIL);
    await expect(page.getByTestId('owin-form-FClients').getByTestId('doc-error')).toBeVisible();
    await expect(page.getByTestId('owin-Clients').getByTestId('doc-error')).toHaveCount(0);
    await expect(page.getByTestId('owin-Clients').getByTestId('datasheet')).toBeVisible();
    await page.getByTestId('owin-title-Clients').click();
    await expect(page.getByTestId('owin-Clients')).toHaveAttribute('data-front', 'true');
    await page.getByTestId('cmd-switchWindows').click();                         // the windows overlap: back to the form's by the Switch Windows menu
    await page.getByTestId('owin-switch-form-FClients').click();
    await page.getByTestId('owin-form-FClients').getByTestId('doc-error-close').click();
    await expect(page.getByTestId('owin-form-FClients')).toHaveCount(0);
  } finally { await app.close(); }
});

test('a pop-up form and a dialog form that fail show the panel in their own window and can be closed', async () => {
  const { app, page } = await launchApp({ args: [seed('eg-popup')] });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('nav-item-form-FPop').dblclick();
    await expect(page.getByTestId('popup-FPop')).toBeVisible();
    await fail(page, { kind: 'form', name: 'FPop' });
    await expect(page.getByTestId('popup-FPop').getByTestId('doc-error')).toBeVisible();
    await page.getByTestId('popup-FPop').getByTestId('doc-error-close').click();
    await expect(page.getByTestId('popup-FPop')).toHaveCount(0);
    await fail(page, null);

    await page.getByTestId('nav-item-form-FModal').dblclick();
    await expect(page.getByTestId('form-dialog-FModal')).toBeVisible();
    await fail(page, { kind: 'form', name: 'FModal' });
    await expect(page.getByTestId('form-dialog-FModal').getByTestId('doc-error')).toBeVisible();
    await page.getByTestId('form-dialog-FModal').getByTestId('doc-error-close').click();
    await expect(page.getByTestId('form-dialog-FModal')).toHaveCount(0);
    await fail(page, null);
    await page.getByTestId('ribbon-tab-create').click();
    await expect(page.getByTestId('ribbon-tab-create')).toHaveAttribute('aria-selected', 'true');
    await expect(shown(page, 'datasheet')).toBeVisible();
  } finally { await app.close(); }
});

test('an error outside any document shows the application panel; Reload the Window brings the application back', async () => {
  const { app, page } = await launchApp({ args: [seed('eg-app')] });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(shown(page, 'datasheet')).toBeVisible();
    await fail(page, 'app');
    await expect(page.getByTestId('app-error')).toBeVisible();
    await expect(page.getByTestId('app-root')).toHaveCount(0);
    await page.getByTestId('app-error-details').locator('summary').click();
    await expect(page.getByTestId('app-error-details')).toContainText('forced display error');
    await page.getByTestId('app-error-reload').click();
    await expect(page.getByTestId('app-error')).toHaveCount(0);
    await expect(page.getByTestId('app-root')).toBeVisible();
    await page.getByTestId('ribbon-tab-create').click();
    await expect(page.getByTestId('ribbon-tab-create')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('nav-item-Clients').dblclick();                        // the base is still open after the reload
    await expect(shown(page, 'datasheet')).toBeVisible();
  } finally { await app.close(); }
});
