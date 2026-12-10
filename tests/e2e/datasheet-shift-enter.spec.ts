// Shift+Enter in a datasheet cell being edited saves the record (Short Text and Long Text alike) and puts no line break in the text;
// Ctrl+Enter is the new line of a Long Text cell, the editor staying open. Table datasheet and form in Datasheet view.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { localeInfo } from '../../src/shared/locale-format';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, formGrid, inFile, launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const HEADER = 34, ROW = 30;
const notes = t('Notes', [f('N°', 'autoNumber', { primaryKey: true }), f('Titre', 'shortText', { size: 50 }), f('Texte', 'longText'), f('Qte', 'number')]);
const box = (name: string, top: number): ControlDef => ({ kind: 'textBox', name, left: 100, top, width: 1500, height: 340, props: { ControlSource: name, TabIndex: top ? 1 : 0 } });
const form: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Notes' }, props: { Width: 9000, DefaultView: 'datasheet' },
  sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 3000, props: {}, controls: [box('Titre', 100), box('Texte', 600), box('Qte', 1100)] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] },
  ],
};
const seed = () => seedBase('ds-shift-enter', async (db) => {
  createTable(db, notes);
  for (const r of [{ Titre: 'Un', Texte: 'a' }, { Titre: 'Deux', Texte: 'b' }]) {
    const x = await insertRow(db, notes, r, localeInfo('fr-FR'));
    if (!x.ok) throw new Error(JSON.stringify(x));
  }
});
const rows = (base: string) => inFile<{ Titre: string; Texte: string }>(base, 'SELECT * FROM Notes ORDER BY "N°"');

type Click = (col: number, row: number) => Promise<void>;
/** The same checks in the table datasheet and in the form's. `click` selects a cell. */
async function checks(page: Page, base: string, click: Click) {
  const editor = page.locator('#portal textarea');
  for (const [col, key, value] of [[0, 'Titre', 'Un'], [1, 'Texte', 'a']] as const) {
    // the editor opened by typing, and the editor opened by a second click (the slow way); the text typed into both
    for (const how of ['type', 'click'] as const) {
      await click(col, 0);
      if (how === 'click') { await click(col, 0); await expect(editor).toBeVisible(); await page.keyboard.press('End'); }
      await page.keyboard.type('xy', { delay: 20 });
      await expect(editor).toHaveValue(how === 'type' ? 'xy' : `${value}xy`);
      await page.keyboard.press('Shift+Enter');
      const want = how === 'type' ? 'xy' : `${value}xy`;
      await expect.poll(async () => (await rows(base))[0]![key], { timeout: 10_000 }).toBe(want);
      await expect(editor).toHaveCount(0);
      expect((await rows(base))[0]![key]).not.toContain('\n');
      // restore for the next round
      await click(col, 0); await page.keyboard.type(value, { delay: 20 }); await page.keyboard.press('Shift+Enter');
      await expect.poll(async () => (await rows(base))[0]![key], { timeout: 10_000 }).toBe(value);
    }
  }
  // Ctrl+Enter: a new line in the Long Text cell, the editor stays open, Shift+Enter then saves it
  await click(1, 1); await click(1, 1); await expect(editor).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Enter');
  await page.keyboard.type('z', { delay: 20 });
  await expect(editor).toHaveValue('b\nz');
  await page.keyboard.press('Shift+Enter');
  await expect.poll(async () => (await rows(base))[1]!.Texte, { timeout: 10_000 }).toBe('b\nz');
  // Ctrl+Enter in a Short Text cell is a new line too (Access); in a number cell it does nothing (the editor stays, no line break)
  await click(0, 1); await click(0, 1); await expect(editor).toBeVisible();
  await page.keyboard.press('End'); await page.keyboard.press('Control+Enter'); await page.keyboard.type('q', { delay: 20 });
  await expect(editor).toHaveValue('Deux\nq');
  await page.keyboard.press('Shift+Enter');
  await expect.poll(async () => (await rows(base))[1]!.Titre, { timeout: 10_000 }).toBe('Deux\nq');
  for (const col of [2]) {
    await click(col, 1); await page.keyboard.type('1', { delay: 20 });
    await expect(editor).toBeVisible();
    await page.keyboard.press('Control+Enter');
    await page.keyboard.type('2', { delay: 20 });
    await expect(editor).toHaveValue('12');
    await page.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
  }
}

test('table datasheet: Shift+Enter in an open editor saves the record without a line break; Ctrl+Enter is the new line of a Long Text cell', async () => {
  const base = await seed();
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-Notes').dblclick();
    const sheet = page.locator('[data-testid="datasheet"]:visible');
    await expect(sheet.getByTestId('data-grid-canvas')).toBeVisible();
    const b = (await sheet.getByTestId('data-grid-canvas').boundingBox())!;
    await checks(page, base, async (c, r) => { await page.mouse.click(b.x + colLeft(c + 1) + 30, b.y + HEADER + r * ROW + ROW / 2); });
  } finally { await app.close(); }
});

test('form in Datasheet view: the same keys', async () => {
  const base = await seedBase('ds-shift-enter-form', async (db) => {
    createTable(db, notes);
    for (const r of [{ Titre: 'Un', Texte: 'a' }, { Titre: 'Deux', Texte: 'b' }]) {
      const x = await insertRow(db, notes, r, localeInfo('fr-FR'));
      if (!x.ok) throw new Error(JSON.stringify(x));
    }
    seedForm(db, 'FNotes', form);
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-form-FNotes').dblclick();
    const g = formGrid(page, page.getByTestId('form-run'), [100, 100, 100]);
    await checks(page, base, (c, r) => g.click(c, r));
  } finally { await app.close(); }
});
