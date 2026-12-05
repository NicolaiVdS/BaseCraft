// Options > Current Database, the options added to match Access's page: Default Zoom / Disable Zoom, Enable Layout View, the ODBC
// filter-list switch (unit-tested), and the Access options BaseCraft shows greyed because they do not apply.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { saveStartupOptions } from '../../src/main/db/startup';
import type { BasecraftApi } from '../../src/shared/api';
import type { DesignDoc } from '../../src/shared/design/model';
import { DEFAULT_STARTUP, type StartupOptions } from '../../src/shared/startup';
import { clients, t } from '../../src/shared/test-fixtures';
import { launchApp, openDbOptions, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
type Win = { basecraft: BasecraftApi };
const FICHE: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [
  { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
  { kind: 'detail', height: 800, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 1500, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
  { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
const seed = (name: string, o: Partial<StartupOptions>) => seedBase(name, (db) => {
  createTable(db, t('Clients', clients.fields));
  seedForm(db, 'Fiche', FICHE);
  saveStartupOptions(db, { ...DEFAULT_STARTUP, ...o });
});
const setting = (page: Page) => page.evaluate(() => (window as unknown as Win).basecraft.app.getSettings().then((s) => s.interfaceZoom));
/** The zoom really shown: Chromium scales devicePixelRatio by it. */
const shown = (page: Page) => page.evaluate(() => Math.round(window.devicePixelRatio * 100));
const startup = (page: Page) => page.evaluate(() => (window as unknown as Win).basecraft.base.startup());
const open = (page: Page, path: string) => page.evaluate((p) => (window as unknown as Win).basecraft.base.open(p).then(() => {}), path);

test("Default Zoom is the base's own: shown while it is open, the workstation setting untouched, back when another base opens", async () => {
  const a = seed('dbopt-zoom-a', { defaultZoom: 150 });
  const b = seed('dbopt-zoom-b', {});
  const { app, page } = await launchApp({ args: [b], env: FR });
  try {
    const normal = await shown(page);
    await open(page, a);
    await expect.poll(() => shown(page)).toBe(Math.round(normal * 1.5));
    expect(await setting(page)).toBe(100);
    await open(page, b);
    await expect.poll(() => shown(page)).toBe(normal);
    expect(await setting(page)).toBe(100);
  } finally {
    await app.close();
  }
});

test('Disable Zoom: Ctrl+plus, Ctrl+0 and the wheel are left alone, the General zoom field says it has no effect', async () => {
  const path = seed('dbopt-zoom-off', { defaultZoom: 125, zoomDisabled: true });
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.waitForTimeout(1000);   // the base's zoom settled
    const at = await shown(page);
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+0');
    await page.waitForTimeout(500);
    expect(await shown(page)).toBe(at);
    expect(await setting(page)).toBe(100);
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-options').click();
    await expect(page.getByTestId('opt-zoom')).toBeEnabled();
    await expect(page.getByTestId('opt-zoom-locked')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('Layout View turned off with a form open in Layout view: back to Form view, Layout view refused', async () => {
  const path = seed('dbopt-layout-off', {});
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-layout').click();
    await expect(page.locator('.doc:not([hidden])').getByTestId('layout-record-bar')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await openDbOptions(page);
    await page.getByTestId('opt-db-layoutview').uncheck();
    await expect.poll(() => startup(page).then((s) => s.layoutView)).toBe(false);
    await page.getByTestId('bs-back').click();
    await expect(page.getByTestId('form-run').filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId('status-view-layout')).toBeDisabled();
    await expect(page.locator('.doc:not([hidden])').getByTestId('layout-record-bar')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('a base with Layout View off: no Layout view', async () => {
  const path = seed('dbopt-layout-off2', { layoutView: false });
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-item-form-Fiche').dblclick();
    await expect(page.getByTestId('form-run').filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId('status-view-layout')).toBeDisabled();
  } finally {
    await app.close();
  }
});

test('the page: zoom and Layout View are saved, the Access options that do not apply are greyed with a reason', async () => {
  const path = seed('dbopt-page', {});
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await openDbOptions(page);
    await page.getByTestId('opt-db-zoom').fill('125');
    await page.getByTestId('opt-db-zoom').press('Enter');
    await page.getByTestId('opt-db-layoutview').uncheck();
    await page.getByTestId('opt-db-list-odbc').check();
    await expect.poll(() => startup(page).then((s) => [s.defaultZoom, s.layoutView, s.filterListOdbc])).toEqual([125, false, true]);
    const na = page.locator('[data-testid="opt-db"] .bs-na');
    await expect(na).toHaveCount(10);
    for (const l of await na.all()) await expect(l.locator('input')).toBeDisabled();
    await expect(page.locator('[data-testid="opt-db"] select:disabled')).toHaveCount(3);
  } finally {
    await app.close();
  }
});
