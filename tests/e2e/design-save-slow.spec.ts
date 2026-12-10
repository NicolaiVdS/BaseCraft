// The save gate of the macro, query and table designers (design-save-close.spec.ts has the form's and the report's): Ctrl+S then the tab's
// close right away with the save still under way (the tab closes once saved, without a question), and a change made during the save stays
// to be saved (the tab still says so, the close asks).
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { saveObject } from '../../src/main/db/objects';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

/** The channels that write a design answer 1.5 s late. */
const slow = (app: ElectronApplication) => app.evaluate(({ ipcMain }) => {
  const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
  for (const ch of ['bc:objects:save', 'bc:tables:save']) {
    const real = handlers.get(ch)!;
    handlers.set(ch, async (...a: unknown[]) => { await new Promise((r) => setTimeout(r, 1500)); return real(...a); });
  }
});
const objectOf = (page: Page, kind: string, name: string) => page.evaluate(([k, n]) => (window as unknown as { basecraft: { objects: { get(k: string, n: string): Promise<{ definition: unknown }> } } })
  .basecraft.objects.get(k!, n!).then((g) => JSON.stringify(g.definition)), [kind, name]);

interface Kind { id: string; tab: string; seed(db: Parameters<typeof createTable>[0]): void; open(page: Page): Promise<void>; edit1(page: Page): Promise<void>; edit2(page: Page): Promise<void>; stored(page: Page): Promise<string> }
const KINDS: Kind[] = [
  { id: 'macro', tab: 'doc-tab-macro-MTest',
    seed: (db) => { const r = saveObject(db, 'macro', 'MTest', { formatVersion: '1.0', items: [{ k: 'action', action: 'MessageBox', args: { Message: 'a' } }] }, null); if (!r.ok) throw new Error(r.reason); },
    open: async (page) => { await page.getByTestId('nav-item-macro-MTest').click({ button: 'right' }); await page.getByTestId('nav-menu-design').click(); await expect(page.getByTestId('macro-design')).toBeVisible(); },
    edit1: async (page) => { await page.getByTestId('macro-arg-0-Message-input').fill('b'); await page.getByTestId('macro-arg-0-Message-input').press('Enter'); },
    edit2: async (page) => { await page.getByTestId('macro-arg-0-Message-input').fill('c'); await page.getByTestId('macro-arg-0-Message-input').press('Enter'); },
    stored: (page) => objectOf(page, 'macro', 'MTest') },
  { id: 'table', tab: 'doc-tab-Clients',
    seed: (db) => createTable(db, clients),
    open: async (page) => { await page.getByTestId('nav-item-Clients').click({ button: 'right' }); await page.getByTestId('nav-menu-design').click(); await expect(page.getByTestId('design-row-0-name')).toBeVisible(); },
    edit1: async (page) => { await page.getByTestId('design-row-1-name').fill('NomA'); await page.getByTestId('design-row-1-name').press('Enter'); },
    edit2: async (page) => { await page.getByTestId('design-row-1-name').fill('NomB'); await page.getByTestId('design-row-1-name').press('Enter'); },
    stored: (page) => page.evaluate(() => (window as unknown as { basecraft: { tables: { design(n: string): Promise<{ fields: { name: string }[] }> } } }).basecraft.tables.design('Clients').then((d) => d.fields[1]!.name)) },
  { id: 'query', tab: 'doc-tab-query-QL',
    seed: (db) => { createTable(db, clients); const r = saveObject(db, 'query', 'QL', { formatVersion: '1.0', sql: 'SELECT [Nom], [Ville] FROM [Clients] WHERE [Ville] = "Lyon";' }, null); if (!r.ok) throw new Error(r.reason); },
    open: async (page) => { await page.getByTestId('nav-item-query-QL').click({ button: 'right' }); await page.getByTestId('nav-menu-design').click(); await expect(page.getByTestId('qbe-cell-criteria0-1')).toBeVisible(); },
    edit1: async (page) => { await page.getByTestId('qbe-cell-criteria0-1').fill('"Paris"'); await page.getByTestId('qbe-cell-criteria0-1').press('Tab'); },
    edit2: async (page) => { await page.getByTestId('qbe-cell-criteria0-1').fill('"Nice"'); await page.getByTestId('qbe-cell-criteria0-1').press('Tab'); },
    stored: (page) => objectOf(page, 'query', 'QL') },
];

for (const k of KINDS) {
  test(`${k.id} design: closed while its Ctrl+S is still saving, the tab closes once saved, without a question`, async () => {
    const { app, page } = await launchApp({ args: [seedBase(`save-slow-${k.id}`, k.seed)] });
    try {
      await k.open(page);
      await k.edit1(page);
      await expect(page.getByTestId(k.tab)).toContainText('•');
      const before = await k.stored(page);
      await slow(app);
      await page.keyboard.press('Control+s');
      await page.getByTestId(k.tab.replace('doc-tab-', 'doc-tab-close-')).click();
      await expect(page.getByTestId(k.tab)).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByTestId('modal')).toHaveCount(0);
      expect(await k.stored(page)).not.toBe(before);
    } finally { await app.close(); }
  });

  // a table design locks its grid while it saves: no change can be made under the save
  if (k.id !== 'table') test(`${k.id} design: a change made while its Ctrl+S is still saving stays to be saved (the tab says so, the close asks)`, async () => {
    const { app, page } = await launchApp({ args: [seedBase(`save-slow-change-${k.id}`, k.seed)] });
    try {
      await k.open(page);
      await k.edit1(page);
      await slow(app);
      await page.keyboard.press('Control+s');
      await page.waitForTimeout(500);   // the write has begun (it answers 1.5 s late)
      await k.edit2(page);   // the save under way: not in what is being written
      await page.waitForTimeout(3000);
      await expect(page.getByTestId(k.tab)).toContainText('•');
      await page.getByTestId(k.tab.replace('doc-tab-', 'doc-tab-close-')).click();
      await expect(page.getByTestId('modal')).toBeVisible();
    } finally { await app.close(); }
  });
}
