// Changing the key of a record whose primary key is one whole-number field (it is the SQLite rowid): the key changes, related
// records follow when the relation cascades updates, a refused change says why, the user stays on the same record, and the
// next edit of that record goes to the record (never to another one that now has the old number).
import { test, expect, type Page } from '@playwright/test';
import { saveRelation } from '../../src/main/db/relations';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, formGrid, inFile, launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const HEADER = 34, ROW = 30;
const box = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown>, width = 1500, height = 340): ControlDef =>
  ({ kind, name, left, top, width, height, props });
const formOf = (table: string, detail: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: table }, props: { Width: 9000, ...props },
  sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 4000, props: {}, controls: detail },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] },
  ],
});

// KA / CA: the relation cascades updates; KB / CB: it enforces integrity without cascade. Each key is a Long Integer, not an AutoNumber.
const base = () => seedBase('fx-key-change', (db) => {
  for (const [k, c] of [['KA', 'CA'], ['KB', 'CB']] as const) {
    createTable(db, t(k, [f('Code', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText')]));
    createTable(db, t(c, [f('N°', 'autoNumber'), f('Ref', 'number', { numberSize: 'longInteger' }), f('Info', 'shortText')]));
    db.exec(`INSERT INTO "${k}" ("Code", "Nom") VALUES (1, 'a'), (2, 'b'), (3, 'c'); INSERT INTO "${c}" ("Ref", "Info") VALUES (1, 'x'), (1, 'y'), (2, 'z')`);
    saveRelation(db, { name: '', parentTable: k, parentFields: ['Code'], childTable: c, childFields: ['Ref'], enforce: true, cascadeUpdate: k === 'KA', cascadeDelete: false, joinType: 1 },
      null, localeInfo('fr-FR'));
    seedForm(db, `S${c}`, formOf(c, [box('textBox', 'N°', 100, 100, { ControlSource: 'N°', TabIndex: 0 }), box('textBox', 'Info', 1800, 100, { ControlSource: 'Info', TabIndex: 1 })],
      { DefaultView: 'datasheet', AllowAdditions: false }));
    seedForm(db, `F${k}`, formOf(k, [box('textBox', 'Code', 100, 100, { ControlSource: 'Code', TabIndex: 0 }), box('textBox', 'Nom', 1800, 100, { ControlSource: 'Nom', TabIndex: 1 }),
      box('subform', c, 100, 700, { SourceObject: `S${c}`, LinkMasterFields: 'Code', LinkChildFields: 'Ref', TabIndex: 2 }, 4000, 2000)]));
  }
});

const codes = (path: string, table: string) => inFile<{ Code: number; Nom: string }>(path, `SELECT Code, Nom FROM "${table}" ORDER BY rowid`).map((r) => `${r.Code}${r.Nom}`);
const refs = (path: string, table: string) => inFile<{ Ref: number }>(path, `SELECT Ref FROM "${table}" ORDER BY "N°"`).map((r) => r.Ref);

const sheet = (page: Page) => page.locator('[data-testid="datasheet"]:visible');
const cell = (page: Page, col: number, row: number) => sheet(page).getByTestId(`glide-cell-${col + 1}-${row}`);
const editor = (page: Page) => page.getByTestId('grid-editor-portal').locator('textarea, input:not([data-ds-hidden])');
async function click(page: Page, col: number, row: number) {
  const b = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
  await page.mouse.click(b.x + colLeft(col) + 20, b.y + HEADER + row * ROW + ROW / 2);
  await expect(cell(page, col, row)).toHaveAttribute('aria-selected', 'true');
  await expect(sheet(page).locator('td[role=gridcell]:focus')).toHaveCount(1);
  await expect(sheet(page)).not.toHaveAttribute('aria-busy', 'true');
}
/** Types `text` in the selected cell (the first key opens the editor) and closes the editor with Enter. */
async function typeCell(page: Page, text: string) {
  await page.keyboard.press(text[0]!);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(text.slice(1));
  await page.keyboard.press('Enter');
  await expect(editor(page)).toHaveCount(0);
}

test('datasheet: the key changes, the selection stays on its record, the next edit goes to that record, a duplicate is refused', async () => {
  const path = base();
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-item-KA').dblclick();
    await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
    await expect(cell(page, 1, 0)).toHaveText('a');
    // 1 -> 10 (cascade: its two children follow), then down: the record is saved and goes after 2 and 3
    await click(page, 0, 0);
    await typeCell(page, '10');
    await page.keyboard.press('ArrowDown');   // the cursor was on Nom of row 0 after Enter; down leaves the row
    await expect.poll(() => codes(path, 'KA')).toEqual(['2b', '3c', '10a']);
    expect(refs(path, 'CA')).toEqual([10, 10, 2]);
    // the cursor stays on the record it moved to (b, now row 0), not on the row index it had
    await expect(cell(page, 1, 0)).toHaveText('b');
    await expect(cell(page, 1, 0)).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 1, 2)).toHaveText('a');
    // the moved record edited again at once: written to the record (Code 10), not to the one that had its old number
    await click(page, 1, 2);
    await typeCell(page, 'dix');
    await click(page, 1, 0);
    await expect.poll(() => codes(path, 'KA')).toEqual(['2b', '3c', '10dix']);
    // 2 -> 1 (free now): it goes first; then 3 -> 1 is refused as a duplicate and nothing is written
    await click(page, 0, 0);
    await typeCell(page, '1');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => codes(path, 'KA')).toEqual(['1b', '3c', '10dix']);
    await click(page, 0, 1);
    await typeCell(page, '1');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal-btn-ok').click();
    expect(codes(path, 'KA')).toEqual(['1b', '3c', '10dix']);
  } finally {
    await app.close();
  }
});

test('form with a subform on the key: the related records follow, the form stays on the record and saves its next edit there', async () => {
  const path = base();
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-item-form-FKA').dblclick();
    const code = page.getByTestId('form-ctl-Code'), nom = page.getByTestId('form-ctl-Nom');
    const sub = formGrid(page, page.getByTestId('form-ctl-CA'), [100, 100]);
    await expect(nom).toHaveValue('a');
    await expect(sub.count).toHaveText('2');
    await code.fill('10');
    await page.keyboard.press('Shift+Enter');   // save the record
    await expect.poll(() => codes(path, 'KA')).toEqual(['2b', '3c', '10a']);
    expect(refs(path, 'CA')).toEqual([10, 10, 2]);
    await expect(code).toHaveValue('10');
    await expect(nom).toHaveValue('a');
    await expect(sub.count).toHaveText('2');
    await expect(sub.cell(1, 0)).toHaveText('x');
    // the same record edited again at once, then its key again
    await nom.fill('a2');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => codes(path, 'KA')).toEqual(['2b', '3c', '10a2']);
    await code.fill('20');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => codes(path, 'KA')).toEqual(['2b', '3c', '20a2']);
    expect(refs(path, 'CA')).toEqual([20, 20, 2]);
    await expect(sub.count).toHaveText('2');
    // a duplicate: refused with its message box, nothing written; Esc Esc undoes the typed value (undo)
    await code.fill('2');
    await page.keyboard.press('Shift+Enter');
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal-btn-ok').click();
    expect(codes(path, 'KA')).toEqual(['2b', '3c', '20a2']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(code).toHaveValue('20');
  } finally {
    await app.close();
  }
});

test('form without cascade: the change is refused naming the related table, and undo leaves the record as it was', async () => {
  const path = base();
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-item-form-FKB').dblclick();
    const code = page.getByTestId('form-ctl-Code');
    await expect(code).toHaveValue('1');
    await code.fill('10');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(code).toHaveValue('1');
    await code.fill('10');
    await page.keyboard.press('Shift+Enter');
    await expect(page.getByTestId('modal')).toContainText('CB');
    await page.getByTestId('modal-btn-ok').click();
    expect(codes(path, 'KB')).toEqual(['1a', '2b', '3c']);
    expect(refs(path, 'CB')).toEqual([1, 1, 2]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(code).toHaveValue('1');
  } finally {
    await app.close();
  }
});
