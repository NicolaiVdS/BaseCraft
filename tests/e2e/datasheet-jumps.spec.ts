// Every long jump of a datasheet leaves its current cell in view: Ctrl+End then Ctrl+Home (record 1 current, the view back at the top),
// the record navigator (First, Last, Go To), Page Up / Page Down, Ctrl+Up / Ctrl+Down, Home / End.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { formGrid, launchApp, seedBase, seedForm } from './helpers';

const ROWS = 5000;
const sheet = (page: Page) => page.locator('[data-testid="datasheet"]:visible');
const current = (page: Page) => sheet(page).locator('td[role=gridcell][aria-selected="true"]');
const input = (page: Page) => page.getByTestId('nav-record-input').filter({ visible: true });
const nav = (page: Page, i: number) => page.locator('.recnav:visible button').nth(i);   // first, previous, next, last, new

/** A click on the grid right after it opens or reloads may land before the grid takes it: clicked again until the cell is selected. */
async function pick(page: Page, b: { x: number; y: number }, dy = 50): Promise<void> {
  await expect(async () => { await page.mouse.click(b.x + 160, b.y + dy); await expect(current(page)).toHaveCount(1, { timeout: 1500 }); }).toPass({ timeout: 10_000 });
}

/** The current cell is drawn: Glide lists the cells of the rows it shows, and marks the selected one. */
async function inView(page: Page): Promise<void> {
  await expect(current(page)).toHaveCount(1, { timeout: 8000 });
}

test('the datasheet keeps its current cell in view after every jump', async () => {
  test.setTimeout(180_000);
  const file = seedBase('jumps', (db) => {
    createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText')]));
    db.exec(`WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n<${ROWS}) INSERT INTO "T" ("Name") SELECT 'n'||n FROM s`);
  });
  const { app, page } = await launchApp({ args: [file] });
  try {
    await page.getByTestId('nav-item-T').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText(/^5\D?000$/);
    const b = (await sheet(page).boundingBox())!;
    await pick(page, b);
    await expect(input(page)).toHaveValue('1');
    const at = async (n: number) => { await expect(input(page)).toHaveValue(String(n)); await inView(page); await expect.poll(() => sheet(page).evaluate((el) => el.contains(document.activeElement))).toBe(true); };   // the focus is back in the grid

    await page.keyboard.press('Control+End'); await at(ROWS);
    await page.keyboard.press('Control+Home'); await at(1);          // the reported defect: the view stayed at the end
    await page.keyboard.press('Control+End'); await at(ROWS);
    await nav(page, 0).click(); await at(1);                          // First
    await nav(page, 3).click(); await at(ROWS);                       // Last
    await input(page).fill('2500'); await input(page).press('Enter'); await at(2500);   // Go To
    await page.keyboard.press('Control+Home'); await at(1);
    await page.keyboard.press('Control+ArrowDown'); await at(ROWS);
    await page.keyboard.press('Control+ArrowUp'); await at(1);
    for (let i = 0; i < 8; i++) await page.keyboard.press('PageDown');
    await inView(page);
    for (let i = 0; i < 8; i++) await page.keyboard.press('PageUp');
    await at(1);
    await page.keyboard.press('End'); await inView(page);
    await page.keyboard.press('Home'); await inView(page);
    await page.keyboard.press('Control+End'); await at(ROWS);
    await page.keyboard.press('Control+Home'); await at(1);
  } finally { await app.close(); }
});

test('a form in Datasheet view (as a subform is) keeps its current cell in view after Ctrl+End and Ctrl+Home', async () => {
  test.setTimeout(120_000);
  const box = (name: string, left: number): ControlDef => ({ kind: 'textBox', name, left, top: 100, width: 1500, height: 300, props: { ControlSource: name, TabIndex: left ? 1 : 0 } });
  const doc: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 4000, DefaultView: 'datasheet' }, sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 600, props: {}, controls: [box('Id', 100), box('Name', 1800)] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
  const file = seedBase('jumps-form', (db) => {
    createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText')]));
    db.exec(`WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n<${ROWS}) INSERT INTO "T" ("Name") SELECT 'n'||n FROM s`);
    seedForm(db, 'F', doc);
  });
  const { app, page } = await launchApp({ args: [file] });
  try {
    await page.getByTestId('nav-item-form-F').dblclick();
    const g = formGrid(page, page.getByTestId('form-run'), [100, 100]);
    await expect(g.count).toHaveText(/^5\D?000$/);
    await g.click(0, 0);
    const at = async (n: number) => { await expect(g.frame.getByTestId('nav-record-input')).toHaveValue(n === 1 ? '1' : String(n)); await expect(g.frame.locator('td[role=gridcell][aria-selected="true"]')).toHaveCount(1, { timeout: 8000 }); };
    await page.keyboard.press('Control+End'); await at(ROWS);   // the last record, not the new one after it
    await page.keyboard.press('Control+Home'); await at(1);
    await page.keyboard.press('Control+End'); await at(ROWS);
    await page.keyboard.press('Control+ArrowUp'); await at(1);
  } finally { await app.close(); }
});

test('End and Ctrl+End reach the last field, also when the table is wider than the window', async () => {
  test.setTimeout(120_000);
  const names = Array.from({ length: 14 }, (_, i) => `Field${i + 1}`);
  const file = seedBase('jumps-wide', (db) => {
    createTable(db, t('W', [f('Id', 'autoNumber'), ...names.map((n) => f(n, 'shortText', { })), ]));
    db.exec(`WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n<300) INSERT INTO "W" ("Field1") SELECT 'n'||n FROM s`);
  });
  const { app, page } = await launchApp({ args: [file] });
  try {
    await page.getByTestId('nav-item-W').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText('300');
    const b = (await sheet(page).boundingBox())!;
    await pick(page, b);
    const where = async () => (await current(page).first().getAttribute('data-testid')) ?? '';
    await expect(current(page)).toHaveCount(1);
    await page.keyboard.press('End');
    await expect.poll(where).toBe('glide-cell-15-0');
    await page.keyboard.press('Home');
    await expect.poll(where).toBe('glide-cell-1-0');
    await page.keyboard.press('Control+End');
    await expect.poll(where).toBe('glide-cell-15-299');
    await page.keyboard.press('Control+Home');
    await expect.poll(where).toBe('glide-cell-1-0');
  } finally { await app.close(); }
});

test('Ctrl+End and Ctrl+Home follow the sort order, and reach the last field when columns are frozen', async () => {
  test.setTimeout(120_000);
  const names = Array.from({ length: 14 }, (_, i) => `Field${i + 1}`);
  const file = seedBase('jumps-sorted', (db) => {
    createTable(db, t('W', [f('Id', 'autoNumber'), ...names.map((n) => f(n, 'shortText'))]));
    db.exec(`WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n<300) INSERT INTO "W" ("Field1") SELECT printf('n%04d', n) FROM s`);
  });
  const { app, page } = await launchApp({ args: [file] });
  try {
    await page.getByTestId('nav-item-W').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText('300');
    const b = (await sheet(page).boundingBox())!;
    const where = async () => (await current(page).first().getAttribute('data-testid')) ?? '';
    // Field1 sorted descending: the last record is the one with Id 1
    await pick(page, b);
    await expect(async () => { await page.mouse.click(b.x + 160, b.y + 50, { button: 'right' }); await expect(page.getByTestId('cell-menu')).toBeVisible({ timeout: 1500 }); }).toPass({ timeout: 10_000 });
    await page.getByTestId('cell-menu-sortDesc').click();
    await expect(page.getByTestId('cell-menu')).toHaveCount(0);
    await expect(sheet(page).getByTestId('glide-cell-1-0')).toHaveText('300');
    // no click on the grid: the keys are back on it, on the same cell, as the menu closed
    await expect.poll(where).toBe('glide-cell-2-0');
    await page.keyboard.press('Control+End');
    await expect.poll(where).toBe('glide-cell-15-299');
    await expect(input(page)).toHaveValue('300');
    await page.keyboard.press('Control+Home');
    await expect.poll(where).toBe('glide-cell-1-0');
    await expect(input(page)).toHaveValue('1');
    // Esc on the cell's menu: the grid has the keys, the same cell current
    await expect(async () => { await page.mouse.click(b.x + 160, b.y + 50, { button: 'right' }); await expect(page.getByTestId('cell-menu')).toBeVisible({ timeout: 1500 }); }).toPass({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('cell-menu')).toHaveCount(0);
    await page.keyboard.press('Control+End');
    await expect.poll(where).toBe('glide-cell-15-299');
    await page.keyboard.press('Control+Home');
    await expect.poll(where).toBe('glide-cell-1-0');
    // the ribbon's sort: the keys come back to the grid as well
    await page.getByTestId('cmd-sortAsc').click();
    await expect(sheet(page).getByTestId('glide-cell-1-0')).toHaveText('1');
    await page.keyboard.press('Control+End');
    await expect.poll(where).toBe('glide-cell-15-299');
    await page.keyboard.press('Control+Home');
    await expect.poll(where).toBe('glide-cell-1-0');
    // Field1 frozen: the last field is still reached, in view
    await pick(page, b);
    await page.getByTestId('cmd-moreRecords').click();
    await page.getByTestId('more-freeze').click();
    await pick(page, b);
    await page.keyboard.press('Control+End');
    await expect.poll(where).toBe('glide-cell-15-299');
    await expect(input(page)).toHaveValue('300');
    await page.keyboard.press('Control+Home');
    await expect.poll(where).not.toContain('-299');
    await expect(input(page)).toHaveValue('1');
  } finally { await app.close(); }
});

test('Ctrl+End in a subform goes to the last record of the subform, the master keeps its record', async () => {
  test.setTimeout(120_000);
  const box = (name: string, left: number, top: number, props: Record<string, unknown>, width = 1500, height = 340): ControlDef => ({ kind: 'textBox', name, left, top, width, height, props });
  const wrap = (table: string, detail: ControlDef[], props: Record<string, unknown>, height: number): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: table }, props: { Width: 6000, ...props }, sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height, props: {}, controls: detail }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] });
  const file = seedBase('jumps-sub', (db) => {
    createTable(db, t('M', [f('Id', 'autoNumber'), f('Name', 'shortText')]));
    createTable(db, t('D', [f('Id', 'autoNumber'), f('M', 'number', { numberSize: 'longInteger' }), f('Amount', 'number', { numberSize: 'longInteger' })]));
    db.exec(`INSERT INTO "M"("Name") VALUES ('a'), ('b')`);
    db.exec(`WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n<300) INSERT INTO "D" ("M", "Amount") SELECT 1, n FROM s`);
    seedForm(db, 'Sub', wrap('D', [box('Id', 100, 100, { ControlSource: 'Id', TabIndex: 0 }), box('Amount', 1800, 100, { ControlSource: 'Amount', TabIndex: 1 })], { DefaultView: 'datasheet' }, 600));
    seedForm(db, 'Master', wrap('M', [box('Name', 100, 100, { ControlSource: 'Name', TabIndex: 0 }),
      { kind: 'subform', name: 'Sub', left: 100, top: 600, width: 4000, height: 3200, props: { SourceObject: 'Sub', LinkMasterFields: 'Id', LinkChildFields: 'M', TabIndex: 1 } }], {}, 4000));
  });
  const { app, page } = await launchApp({ args: [file] });
  try {
    await page.getByTestId('nav-item-form-Master').dblclick();
    const g = formGrid(page, page.getByTestId('form-ctl-Sub'), [100, 100]);
    await expect(g.count).toHaveText('300');
    await g.click(0, 0);
    await page.keyboard.press('Control+End');
    await expect(g.frame.getByTestId('nav-record-input')).toHaveValue('300');
    await expect(g.frame.locator('td[role=gridcell][aria-selected="true"]')).toHaveCount(1, { timeout: 8000 });
    await page.keyboard.press('Control+Home');
    await expect(g.frame.getByTestId('nav-record-input')).toHaveValue('1');
    await expect(page.getByTestId('form-ctl-Name')).toHaveValue('a');
  } finally { await app.close(); }
});
