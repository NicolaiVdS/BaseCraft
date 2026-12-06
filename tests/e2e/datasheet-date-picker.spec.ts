// The calendar button of a date cell being edited in a datasheet (table, query, form in Datasheet view): a picked day replaces
// the day and keeps the time. showPicker() cannot be driven by Playwright: the hidden date input is set directly.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { saveObject } from '../../src/main/db/objects';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, formGrid, launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const rows = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.rows.page('Commandes', { offset: 0, limit: 100 })
  .then((p) => p.rows.map((r) => r.values)));
const pick = (page: Page, day: string) => page.getByTestId('date-editor-date').evaluate((el, v) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, day);
const seed = (name: string, extra?: (db: Parameters<Parameters<typeof seedBase>[1] & object>[0]) => void) => seedBase(name, (db) => {
  createTable(db, t('Commandes', [f('N°', 'autoNumber'), f('Le', 'dateTime'), f('Note', 'shortText')]));
  db.exec(`INSERT INTO "Commandes"("Le","Note") VALUES ('2026-03-04 14:30:00','a'), ('2026-04-01 00:00:00','b')`);
  saveObject(db, 'query', 'QC', { formatVersion: '1.0', sql: 'SELECT [N°], Le, Note FROM Commandes;' }, null);
  extra?.(db);
});

for (const [name, nav] of [['table', 'nav-item-Commandes'], ['query', 'nav-item-query-QC']] as const) {
  test(`${name} datasheet: the calendar button writes the picked day and keeps the time`, async () => {
    const { app, page } = await launchApp({ args: [seed(`dsdp-${name}`)], env: FR });
    try {
      await page.getByTestId(nav).dblclick();
      const sheet = page.locator('[data-testid="datasheet"]:visible');
      const b = (await sheet.getByTestId('data-grid-canvas').boundingBox())!;
      const click = async (col: number, row: number) => {   // the grid takes the focus a moment after the click: a key sent at once goes elsewhere
        await page.mouse.click(b.x + colLeft(col) + 20, b.y + 34 + row * 30 + 15);
        await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement) || !!document.activeElement?.closest('#portal'))).toBe(true);
      };
      await click(1, 0);
      await page.keyboard.press('F2');
      await expect(page.getByTestId('date-editor')).toHaveValue('04/03/2026 14:30:00');
      await expect(page.getByTestId('date-editor-calendar')).toBeVisible();
      await pick(page, '2026-03-05');
      await expect(page.getByTestId('date-editor')).toHaveValue('05/03/2026 14:30:00');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('date-editor')).toHaveCount(0);
      await click(2, 1);   // leaving the record saves it
      await expect.poll(async () => (await rows(page))[0]![1]).toBe('2026-03-05 14:30:00');
      await expect(sheet).not.toHaveAttribute('aria-busy', 'true');
      // a date with no time stays date-only; a text field has no button
      await click(1, 1);
      await page.keyboard.press('F2');
      await expect(page.getByTestId('date-editor')).toHaveValue('01/04/2026');
      await pick(page, '2026-04-02');
      await page.keyboard.press('Enter');
      await click(2, 0);
      await expect.poll(async () => (await rows(page))[1]![1]).toBe('2026-04-02 00:00:00');
      await click(2, 0);
      await page.keyboard.press('F2');
      await expect(page.getByTestId('date-editor')).toHaveCount(0);
    } finally { await app.close(); }
  });
}

test('form in Datasheet view: the calendar button, unless Show Date Picker is Never', async () => {
  const box = (name: string, left: number, props: Record<string, unknown>): ControlDef => ({ kind: 'textBox', name, left, top: 100, width: 1800, height: 340, props });
  const doc = (detail: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'Commandes' }, props: { Width: 9000, ...props },
    sections: [{ kind: 'detail', height: 4000, props: {}, controls: detail }] });
  const path = seed('dsdp-form', (db) => {
    createTable(db, t('Clients', [f('N°', 'autoNumber')]));
    db.exec(`INSERT INTO "Clients" DEFAULT VALUES`);
    seedForm(db, 'Sous', doc([box('Le', 100, { ControlSource: 'Le', TabIndex: 0 }), box('Note', 2000, { ControlSource: 'Note', TabIndex: 1 }),
      box('Jamais', 3900, { ControlSource: 'Le', ShowDatePicker: 'never', TabIndex: 2 })], { DefaultView: 'datasheet' }));
    seedForm(db, 'Maitre', { ...doc([box('Nom', 100, { ControlSource: 'N°', TabIndex: 0 }),
      { kind: 'subform', name: 'Cmd', left: 100, top: 600, width: 6000, height: 2500, props: { SourceObject: 'Sous', TabIndex: 1 } }]), recordSource: { kind: 'table', name: 'Clients' } });
  });
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-item-form-Maitre').dblclick();
    const g = formGrid(page, page.getByTestId('form-ctl-Cmd'), [120, 120, 120]);
    await expect(g.cell(0, 0)).toHaveText('04/03/2026 14:30:00');
    await g.click(0, 0);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('date-editor-calendar')).toBeVisible();
    await pick(page, '2026-03-05');
    await page.keyboard.press('Enter');
    await g.click(1, 0);   // another cell of the record: still not saved
    await page.getByTestId('form-ctl-Cmd').getByTestId('nav-new').click();   // another record saves this one
    await expect.poll(async () => (await rows(page))[0]![1]).toBe('2026-03-05 14:30:00');
    await g.click(1, 0);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('date-editor')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await g.click(2, 0);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('date-editor')).toHaveCount(0);
  } finally { await app.close(); }
});

test('keyboard: Alt+Down opens the calendar, Esc keeps the value, Tab after a pick moves on; no button for a time format', async () => {
  const path = seedBase('dsdp-keys', (db) => {
    createTable(db, t('Commandes', [f('N°', 'autoNumber'), f('Le', 'dateTime'), f('Note', 'shortText'), f('Heure', 'dateTime', { format: 'shortTime' })]));
    db.exec(`INSERT INTO "Commandes"("Le","Note","Heure") VALUES ('2026-03-04 14:30:00','a','1899-12-30 08:15:00')`);
  });
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-item-Commandes').dblclick();
    const sheet = page.locator('[data-testid="datasheet"]:visible');
    const b = (await sheet.getByTestId('data-grid-canvas').boundingBox())!;
    const click = async (col: number, row: number) => {   // the grid takes the focus a moment after the click: a key sent at once goes elsewhere
        await page.mouse.click(b.x + colLeft(col) + 20, b.y + 34 + row * 30 + 15);
        await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement) || !!document.activeElement?.closest('#portal'))).toBe(true);
      };
    const entry = page.getByTestId('date-editor');
    await click(1, 0);
    await page.keyboard.press('F2');
    await expect(entry).toBeFocused();
    await page.keyboard.press('Alt+ArrowDown');   // opens the native calendar (not drivable): the entry keeps its text
    await expect(entry).toHaveValue('04/03/2026 14:30:00');
    await page.keyboard.press('Escape');          // closes the calendar only: the editor stays
    await expect(entry).toHaveValue('04/03/2026 14:30:00');
    await entry.focus();
    await pick(page, '2026-03-09');
    await expect(entry).toBeFocused();            // the focus is back in the cell
    await expect(entry).toHaveValue('09/03/2026 14:30:00');
    await page.keyboard.press('Tab');
    await expect(entry).toHaveCount(0);
    await expect(sheet.getByTestId('glide-cell-3-0')).toHaveAttribute('aria-selected', 'true');
    await click(1, 1);   // the new-record row: leaving the record saves it
    await expect(sheet).not.toHaveAttribute('aria-busy', 'true');
    await expect.poll(async () => (await rows(page))[0]![1]).toBe('2026-03-09 14:30:00');
    // Esc keeps the old value
    await expect(sheet).not.toHaveAttribute('aria-busy', 'true');
    await click(1, 0);
    await expect(sheet.getByTestId('glide-cell-2-0')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('F2');
    await expect(entry).toBeFocused();
    await pick(page, '2026-05-01');
    await page.keyboard.press('Escape');
    await expect(entry).toHaveCount(0);
    await expect(sheet.getByTestId('glide-cell-2-0')).toHaveText('09/03/2026 14:30:00');
    // a time-only format has no calendar
    await click(3, 0);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('date-editor')).toHaveCount(0);
  } finally { await app.close(); }
});
