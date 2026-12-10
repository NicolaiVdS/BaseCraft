// Batch 35: an open query or form is not run again without a reason (Access keeps the records of an open datasheet when its tab
// or the window comes back, and Save As keeps what is on screen). The gestures below each count the calls that read a source
// (the data process runs a query for each) between the gesture and its end: zero, except after a write elsewhere (the rows read
// again behind the rows on screen, no « Exécution… » box) and for Refresh.
// NORERUN_LOG=<file> appends « gesture: runs » lines; NORERUN_MEASURE=1 only measures (no assertion on the zeros).
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { appendFileSync } from 'node:fs';
import type { BasecraftApi } from '../../src/shared/api';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm, seedSalesE2E } from './helpers';

type Win = { basecraft: BasecraftApi };
const READS = ['bc:sources:describe', 'bc:sources:page', 'bc:rows:count', 'bc:rows:page', 'bc:rows:lookup', 'bc:sources:autoLookup'];

/** Counts the calls of the channels that read a source; each answers `delay` ms late (a query made slow on purpose). */
const instrument = (app: ElectronApplication, delay: number) => app.evaluate(({ ipcMain }, [channels, ms]) => {
  const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
  const g = globalThis as unknown as { __runs: Record<string, number> };
  g.__runs = {};
  for (const ch of channels as string[]) {
    const real = handlers.get(ch);
    if (!real) continue;
    handlers.set(ch, async (...a: unknown[]) => { g.__runs[ch] = (g.__runs[ch] ?? 0) + 1; if (ms as number > 0) await new Promise((r) => setTimeout(r, ms as number)); return real(...a); });
  }
}, [READS, delay] as const);
const runs = (app: ElectronApplication) => app.evaluate(() => { const g = globalThis as unknown as { __runs: Record<string, number> }; return { ...g.__runs }; });
const reset = (app: ElectronApplication) => app.evaluate(() => { (globalThis as unknown as { __runs: Record<string, number> }).__runs = {}; });
const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
const settle = (page: Page) => page.waitForTimeout(5000);

const doc = (page: Page) => page.locator('section[role=tabpanel]:not([hidden])');
const openQuery = async (page: Page, name: string) => {
  await page.getByTestId(`nav-item-query-${name}`).dblclick();
  await expect(page.getByTestId(`doc-tab-query-${name}`)).toBeVisible();
  await expect(doc(page).getByTestId('nav-record-count')).not.toHaveText('');
};
const gestures: [string, (p: { app: ElectronApplication; page: Page }) => Promise<void>][] = [
  ['tab switched away and back', async ({ page }) => { await page.getByTestId('doc-tab-query-QVentes').click(); await expect(page.getByTestId('doc-tab-query-QVentes')).toHaveAttribute('aria-selected', 'true'); await page.getByTestId('doc-tab-query-QClientsLyon').click(); }],
  ['File page opened and closed', async ({ page }) => { await page.getByTestId('ribbon-tab-file').click(); await page.getByTestId('bs-back').click(); }],
  ['window blurred and focused', async ({ app, page }) => {
    await page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.emit('blur'); w.emit('focus'); });
  }],
  ['Save Object As (File page)', async ({ page }) => {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-type-object').click();
    await page.getByTestId('saveas-run').click();
    await page.getByTestId('modal-input').fill('QCopie');
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('nav-item-query-QCopie')).toBeVisible();
  }],
  ['navigation pane hidden and shown', async ({ page }) => { await page.getByTestId('nav-hide').click(); await page.getByTestId('nav-show').click(); }],
  ['View > Datasheet View (same view)', async ({ page }) => { await page.getByTestId('status-view-datasheet').click(); }],
  ['Ctrl+S (layout saved)', async ({ page }) => { await doc(page).click({ position: { x: 5, y: 5 } }); await page.keyboard.press('Control+s'); await page.waitForTimeout(300); }],
];

for (const [name, run] of gestures) {
  test(`no run: ${name}`, async () => {
    test.setTimeout(60_000);
    const { app, page } = await launchApp({ args: [seedSalesE2E('norerun')] });
    try {
      await openQuery(page, 'QClientsLyon');
      await openQuery(page, 'QVentes');
      await page.getByTestId('doc-tab-query-QClientsLyon').click();
      await settle(page);
      await instrument(app, 1500);
      await reset(app);
      await run({ app, page });
      await settle(page);
      const r = await runs(app);
      if (process.env.NORERUN_LOG) appendFileSync(process.env.NORERUN_LOG, `${name}: ${total(r)} ${JSON.stringify(r)}\n`);
      if (process.env.NORERUN_MEASURE !== '1') expect(total(r), JSON.stringify(r)).toBe(0);
    } finally { await app.close(); }
  });
}

// A query whose design was edited and run as it stands (unsaved), then saved from the grid, by Ctrl+S or by Save Object As.
const seedDesign = () => seedBase('norerun-design', (db) => {
  seedSales(db);
  const r = saveObject(db, 'query', 'QL', { formatVersion: '1.0', sql: 'SELECT [Nom], [Ville] FROM [Clients] WHERE [Ville] = "Lyon";' }, null);
  if (!r.ok) throw new Error(r.reason);
});
const designFlows: [string, (p: { page: Page }) => Promise<void>][] = [
  ['design edited and run: Ctrl+S in the grid', async ({ page }) => { await page.keyboard.press('Control+s'); }],
  ['design edited and run: File > Save Object As', async ({ page }) => {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-type-object').click();
    await page.getByTestId('saveas-run').click();
    await page.getByTestId('modal-btn-yes').click();   // the design is saved first
    await page.getByTestId('modal-input').fill('QL2');
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('nav-item-query-QL2')).toBeVisible();
  }],
  ['design edited and run: back to design and to the datasheet', async ({ page }) => {
    await page.getByTestId('status-view-design').click();
    await expect(page.getByTestId('qbe-cell-criteria0-1')).toBeVisible();
    await page.getByTestId('status-view-datasheet').click();
  }],
];
for (const [name, run] of designFlows) {
  test(`no run: ${name}`, async () => {
    test.setTimeout(60_000);
    const { app, page } = await launchApp({ args: [seedDesign()] });
    try {
      await page.getByTestId('nav-item-query-QL').click({ button: 'right' });
      await page.getByTestId('nav-menu-design').click();
      await page.getByTestId('qbe-cell-criteria0-1').fill('"Paris"');
      await page.getByTestId('qbe-cell-criteria0-1').press('Tab');
      await page.getByTestId('status-view-datasheet').click();
      await expect(doc(page).getByTestId('nav-record-count')).not.toHaveText('');
      await settle(page);
      await instrument(app, 1500);
      await reset(app);
      await run({ page });
      await settle(page);
      const r = await runs(app);
      if (process.env.NORERUN_LOG) appendFileSync(process.env.NORERUN_LOG, `${name}: ${total(r)} ${JSON.stringify(r)}\n`);
      // Design to Datasheet view runs the query (Access does too); only the saves and the tab or window changes above run nothing
      if (process.env.NORERUN_MEASURE !== '1') { if (name.includes('back to design')) expect(total(r)).toBeGreaterThan(0); else expect(total(r), JSON.stringify(r)).toBe(0); }
    } finally { await app.close(); }
  });
}

// Forms: a single form, a continuous form with a subform, the datasheet view; the tab goes to the table's datasheet and comes back.
const col = (n: string, left: number, top: number, extra: Record<string, unknown> = {}): ControlDef => ({ kind: 'textBox', name: n, left, top, width: 1500, height: 340, props: { ControlSource: n, ...extra } });
const formDoc = (table: string, detail: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: table }, props: { Width: 9000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 4000, props: {}, controls: detail }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const seedForms = () => seedBase('norerun-forms', (db) => {
  seedSales(db);
  seedSalesRelation(db);
  seedForm(db, 'Lignes', formDoc('Commandes', [col('N°', 100, 100), col('Montant', 1800, 100)], { DefaultView: 'datasheet' }));
  seedForm(db, 'Fiche', formDoc('Clients', [col('N°', 100, 100), col('Nom', 1800, 100),
    { kind: 'subform', name: 'Cmd', left: 100, top: 1000, width: 4000, height: 3000, props: { SourceObject: 'Lignes', LinkMasterFields: 'N°', LinkChildFields: 'Client' } }]));
  seedForm(db, 'Continu', formDoc('Commandes', [col('N°', 100, 100), col('Montant', 1800, 100)], { DefaultView: 'continuous' }));
});
for (const form of ['Fiche', 'Continu', 'Lignes']) {
  test(`no run: form ${form}, tab switched away and back`, async () => {
    test.setTimeout(60_000);
    const { app, page } = await launchApp({ args: [seedForms()] });
    try {
      await page.getByTestId(`nav-item-form-${form}`).dblclick();
      await expect(page.getByTestId(`doc-tab-form-${form}`)).toBeVisible();
      await page.getByTestId('nav-item-Clients').dblclick();
      await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
      await settle(page);
      await page.getByTestId(`doc-tab-form-${form}`).click();
      await settle(page);
      await instrument(app, 1500);
      await reset(app);
      await page.getByTestId('doc-tab-Clients').click();
      await settle(page);
      await page.getByTestId(`doc-tab-form-${form}`).click();
      await settle(page);
      const r = await runs(app);
      if (process.env.NORERUN_LOG) appendFileSync(process.env.NORERUN_LOG, `form ${form}, tab switched away and back (the table too): ${total(r)} ${JSON.stringify(r)}\n`);
      if (process.env.NORERUN_MEASURE !== '1') expect(total(r), JSON.stringify(r)).toBe(0);
    } finally { await app.close(); }
  });
}

// After a write while the tab was away: the rows on screen stay usable while they are read again, then the new record shows;
// no « Exécution… » box covers the window for that.
test('a record added while the tab was away shows on its return, the rows on screen staying usable', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('norerun-write')] });
  try {
    await openQuery(page, 'QClientsLyon');
    await expect(doc(page).getByTestId('nav-record-count')).toHaveText('2');
    const before = 2;
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
    await page.evaluate(() => (window as unknown as Win).basecraft.rows.insert('Clients', { Nom: 'Zed', Ville: 'Lyon' }));
    await settle(page);
    await instrument(app, 1500);
    await reset(app);
    await page.getByTestId('doc-tab-query-QClientsLyon').click();
    await expect(doc(page).getByTestId('nav-record-count')).toHaveText(String(before + 1), { timeout: 15_000 });
    expect(total(await runs(app))).toBeGreaterThan(0);
    await expect(page.getByTestId('export-jobs')).toHaveCount(0);
  } finally { await app.close(); }
});

// The pages a wheel scrolls past are never read: a datasheet reads one page at a time, the latest the view asks for, and its tab's
// close leaves none queued. Each page answers 300 ms late here (a deep OFFSET read on a big table); 40 wheel steps 40 ms apart.
test('scrolling: 40 wheel steps read a few pages, the last one on screen, and the tab closed leaves no read queued', async () => {
  test.setTimeout(120_000);
  const file = seedBase('norerun-wheel', (db) => {
    createTable(db, t('Gros', [f('Id', 'autoNumber'), f('Val', 'number')]));
    db.exec('WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 200000) INSERT INTO "Gros" ("Val") SELECT n FROM s');
  });
  const { app, page } = await launchApp({ args: [file] });
  try {
    await page.getByTestId('nav-item-Gros').dblclick();
    const grid = page.locator('[data-testid="datasheet"]:visible');
    await expect(doc(page).getByTestId('nav-record-count')).toHaveText(/^200\D?000$/);
    await instrument(app, 300);
    await reset(app);
    const b = (await grid.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    for (let k = 0; k < 40; k++) { await page.mouse.wheel(0, 100000); await page.waitForTimeout(40); }
    await page.waitForTimeout(2500);
    const wheel = (await runs(app))['bc:rows:page'] ?? 0;
    expect(wheel, 'pages read for 40 wheel steps').toBeLessThanOrEqual(12);
    await page.mouse.wheel(0, 100000);
    await page.waitForTimeout(40);
    await page.getByTestId('doc-tab-close-Gros').click();   // closed during a read
    await reset(app);
    await page.waitForTimeout(2000);
    expect((await runs(app))['bc:rows:page'] ?? 0, 'pages read after the tab closed').toBeLessThanOrEqual(1);
  } finally { await app.close(); }
});
