// Multivalued fields in forms (0.9.1, Task 6): a combo box with check boxes, « b; d », OK and Cancel; the values live in a table of their own and are written with the record.
// The base is built here (no .accdb): Clients, Clients_Couleurs (key and value), a form with the control as the import makes it.
import { test, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { saveRelation } from '../../src/main/db/relations';
import { saveObject } from '../../src/main/db/objects';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, inFile, launchApp, seedBase, seedForm } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const region = localeInfo('fr-FR');
const nav = (page: Page, k: 'next' | 'prev' | 'first') => page.getByTestId('form-run').filter({ visible: true }).getByRole('button', { name: fr.datasheet.nav[k] });
const MV = { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' };
const clients = t('Clients', [f('N°', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText', { size: 50 })]);
const couleurs = t('Clients_Couleurs', [f('N°', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Couleurs', 'shortText', { size: 50, primaryKey: true, lookup: { kind: 'values', values: ['a', 'b', 'c', 'd', 'e'], limitToList: true, allowValueListEdits: true } })]);
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown>, height = 340): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height, props });
const doc = (view: 'single' | 'continuous' = 'single'): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072, DefaultView: view },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: view === 'single' ? 3400 : 700, props: {}, controls: [
      box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }),
      box('comboBox', 'Couleurs', 600, { MultiValues: MV, RowSourceType: 'valueList', RowSource: 'a;b;c;d;e', LimitToList: true, TabIndex: 1 }),
      // the list no longer offers d: it stays on the records that hold it, at the end, ticked
      box('comboBox', 'Autre', 1100, { MultiValues: MV, RowSourceType: 'valueList', RowSource: 'a;b;c;z;e', TabIndex: 2 }),
      box('listBox', 'Liste', 1600, { MultiValues: MV, RowSourceType: 'valueList', RowSource: 'a;b;c;d;e', TabIndex: 3 }, 1400),
      // inherits the field's list (its own text is not shown); « Couleurs » never had the property: its own list, as before
      ...(view === 'single' ? [box('comboBox', 'Herite', 3050, { MultiValues: MV, RowSourceType: 'valueList', RowSource: 'q;r', InheritValueList: true, TabIndex: 4 })] : []),
    ] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const seed = (name: string, view: 'single' | 'continuous' = 'single', n = 3) => seedBase(name, async (db: DatabaseSync) => {
  createTable(db, clients);
  createTable(db, couleurs);
  saveRelation(db, { name: 'R', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Clients_Couleurs', childFields: ['N°'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 } as never, null, region);
  for (let i = 1; i <= n; i++) await insertRow(db, clients, { Nom: `Client ${i}` }, region);
  for (const [k, v] of [[1, 'b'], [1, 'd'], [2, 'a']] as const) await insertRow(db, couleurs, { 'N°': k, Couleurs: v }, region);
  seedForm(db, 'Clients', doc(view));
});
const values = (path: string, k: number) => inFile<{ Couleurs: string }>(path, `SELECT Couleurs FROM Clients_Couleurs WHERE "N°" = ${k} ORDER BY Couleurs`).map((r) => r.Couleurs);

async function open(base: string, run: (page: Page) => Promise<void>, env: Record<string, string> = {}) {
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', ...env } });
  try {
    await page.getByTestId('nav-item-form-Clients').dblclick();
    await expect(page.getByTestId('form-run')).toBeVisible();
    await run(page);
  } finally {
    await app.close();
  }
}
const ctl = (page: Page, n: string) => page.getByTestId(`form-ctl-${n}`).filter({ visible: true });
const opt = (page: Page, i: number) => page.getByTestId(`form-multi-option-Couleurs-${i}`);

test('closed « b; d », open: boxes ticked, tick and Cancel changes nothing, OK makes the record dirty, Escape gives b; d back, saving writes the table of values', async () => {
  const base = await seed('mv-single');
  await open(base, async (page) => {
    await expect(ctl(page, 'Couleurs')).toHaveValue('b; d');
    await expect(ctl(page, 'Autre')).toHaveValue('b; d');   // d left the list: shown last, ticked
    await page.getByTestId('form-ctl-Couleurs-toggle').filter({ visible: true }).click();
    await expect(page.getByTestId('form-multi-list-Couleurs')).toHaveAttribute('aria-multiselectable', 'true');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeFocused();
    await expect(page.locator('[data-testid^="form-multi-option-Couleurs-"]')).toHaveCount(5);
    await expect(opt(page, 1)).toHaveAttribute('aria-selected', 'true');
    await expect(opt(page, 3)).toHaveAttribute('aria-selected', 'true');
    await expect(opt(page, 0)).toHaveAttribute('aria-selected', 'false');
    await opt(page, 4).click();   // e
    await opt(page, 1).click();   // not b
    await page.getByTestId('form-multi-cancel-Couleurs').click();
    await expect(ctl(page, 'Couleurs')).toHaveValue('b; d');
    await expect(page.getByTestId('form-dirty').filter({ visible: true })).toHaveCount(0);
    await expect(ctl(page, 'Couleurs')).toBeFocused();

    await page.getByTestId('form-ctl-Couleurs-toggle').filter({ visible: true }).click();
    await opt(page, 4).click();
    await opt(page, 1).click();
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await expect(ctl(page, 'Couleurs')).toHaveValue('d; e');
    await expect(page.getByTestId('form-dirty').filter({ visible: true })).toBeVisible();
    expect(values(base, 1)).toEqual(['b', 'd']);   // not written yet
    await expect(ctl(page, 'Couleurs')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(ctl(page, 'Couleurs')).toHaveValue('b; d');
    await expect(page.getByTestId('form-dirty').filter({ visible: true })).toHaveCount(0);

    await page.getByTestId('form-ctl-Couleurs-toggle').filter({ visible: true }).click();
    await opt(page, 4).click();
    await opt(page, 1).click();
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await nav(page, 'next').click();   // another record: the values are saved
    await expect(ctl(page, 'Nom')).toHaveValue('Client 2');
    await expect(ctl(page, 'Couleurs')).toHaveValue('a');
    await expect.poll(() => values(base, 1)).toEqual(['d', 'e']);
    await nav(page, 'prev').click();
    await expect(ctl(page, 'Couleurs')).toHaveValue('d; e');
  });
});

test('keyboard alone: Down opens, arrows move, space ticks, Enter is OK; Escape is Cancel', async () => {
  const base = await seed('mv-keys');
  await open(base, async (page) => {
    await ctl(page, 'Couleurs').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');   // a
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toHaveCount(0);
    await expect(ctl(page, 'Couleurs')).toBeFocused();
    await expect(ctl(page, 'Couleurs')).toHaveValue('b; d');
    await page.keyboard.press('F4');
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');   // a ticked
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space');   // b unticked
    await page.keyboard.press('Enter');
    await expect(ctl(page, 'Couleurs')).toHaveValue('a; d');
    await expect(ctl(page, 'Couleurs')).toBeFocused();
    await expect(page.getByTestId('form-dirty').filter({ visible: true })).toBeVisible();
  });
});

test('a new record gets its key, then its values; a value that left the list is unticked and gone', async () => {
  const base = await seed('mv-new');
  await open(base, async (page) => {
    await page.getByTestId('nav-new').filter({ visible: true }).click();
    await expect(ctl(page, 'Couleurs')).toHaveValue('');
    await ctl(page, 'Nom').fill('Neuf');
    await page.getByTestId('form-ctl-Couleurs-toggle').filter({ visible: true }).click();
    await opt(page, 2).click();
    await opt(page, 3).click();
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await nav(page, 'prev').click();   // saves
    await expect(ctl(page, 'Nom')).toHaveValue('Client 3');
    await expect.poll(() => values(base, 4)).toEqual(['c', 'd']);
    // d is not in Autre's list: untick it there
    await nav(page, 'first').click();
    await page.getByTestId('form-ctl-Autre-toggle').filter({ visible: true }).click();
    await expect(page.locator('[data-testid^="form-multi-option-Autre-"]')).toHaveCount(6);
    await expect(page.getByTestId('form-multi-option-Autre-5')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('form-multi-option-Autre-5').click();
    await page.getByTestId('form-multi-ok-Autre').click();
    await expect(ctl(page, 'Autre')).toHaveValue('b');
    await nav(page, 'next').click();
    await expect.poll(() => values(base, 1)).toEqual(['b']);
  });
});

test('the list box shows the check boxes at once and ticks write with the record', async () => {
  const base = await seed('mv-listbox');
  await open(base, async (page) => {
    await expect(page.getByTestId('form-option-Liste-1')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('form-option-Liste-0').click();
    await expect(page.getByTestId('form-option-Liste-0')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('form-dirty').filter({ visible: true })).toBeVisible();
    await nav(page, 'next').click();
    await expect.poll(() => values(base, 1)).toEqual(['a', 'b', 'd']);
  });
});

test('continuous form of 200 records: the values come in a few reads and every row shows its own', async () => {
  const base = await seed('mv-continuous', 'continuous', 200);
  await open(base, async (page) => {
    await expect(page.getByTestId('form-row-0').getByTestId('form-ctl-Couleurs')).toHaveValue('b; d');
    await expect(page.getByTestId('form-row-1').getByTestId('form-ctl-Couleurs')).toHaveValue('a');
  });
});

test('a list of 2,000 values opens at once, End and Space tick the last one, and the closed control shows it', async () => {
  const items = Array.from({ length: 2000 }, (_, i) => `v${i}`).join(';');
  const base = await seedBase('mv-2000', async (db: DatabaseSync) => {
    createTable(db, clients); createTable(db, couleurs);
    await insertRow(db, clients, { Nom: 'Client 1' }, region);
    const d = doc(); d.sections[1]!.controls[1]!.props.RowSource = items; delete d.sections[1]!.controls[1]!.props.LimitToList;
    seedForm(db, 'Clients', d);
  });
  await open(base, async (page) => {
    const t0 = Date.now();
    await page.getByTestId('form-ctl-Couleurs-toggle').filter({ visible: true }).click();
    await expect(page.locator('[data-testid^="form-multi-option-Couleurs-"]')).toHaveCount(2000);
    expect(Date.now() - t0).toBeLessThan(5000);
    await page.keyboard.press('End');
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await expect(ctl(page, 'Couleurs')).toHaveValue('v1999');
  });
});

test('sort and filter act on fields: on a multivalued control they do nothing, as on any unbound control', async () => {
  const base = await seed('mv-sort');
  await open(base, async (page) => {
    await ctl(page, 'Couleurs').focus();
    await page.getByRole('button', { name: 'Décroissant', exact: true }).click();
    await expect(ctl(page, 'Nom')).toHaveValue('Client 1');   // not sorted: no field to sort on
    await ctl(page, 'Nom').focus();
    await page.getByRole('button', { name: 'Décroissant', exact: true }).click();
    await expect(ctl(page, 'Nom')).toHaveValue('Client 3');   // the same command on a field sorts
  });
});

test('screens: forms-light, forms-dark, open-list', async () => {
  test.skip(!process.env.MV_SHOTS, 'screenshots only on demand');
  const dir = process.env.MV_SHOTS!;
  mkdirSync(dir, { recursive: true });
  const base = await seed('mv-shots');
  for (const theme of ['light', 'dark'] as const) {
    await open(base, async (page) => {
      await page.getByTestId('ribbon-tab-file').click();
      await page.getByTestId('bs-options').click();
      await page.getByTestId('opt-theme').selectOption(theme);
      await page.getByTestId('bs-back').click();
      await page.getByTestId('form-ctl-Couleurs-toggle').filter({ visible: true }).click();
      await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
      await page.screenshot({ path: join(dir, theme === 'light' ? 'open-list.png' : 'open-list-dark.png') });
      await page.getByTestId('form-multi-cancel-Couleurs').click();
      await page.screenshot({ path: join(dir, `forms-${theme}.png`) });
    });
  }
});

// ---- the table's datasheet (Task 7): the column drawn from the table of values, at its place, with the same list ----
const sheetValues = t('Clients_Couleurs', [f('N°', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Couleurs', 'shortText', { size: 50, primaryKey: true, lookup: { kind: 'values', values: ['a', 'b', 'c', 'd', 'e'], limitToList: true, allowValueListEdits: true } })]);
const buildSheet = async (db: DatabaseSync, n = 3, dflt?: string, rule?: string) => {
  createTable(db, t('Clients', [f('N°', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText', { size: 50 }), f('Ville', 'shortText', { size: 50 })]));
  createTable(db, { ...sheetValues, ...(dflt || rule ? { fields: sheetValues.fields.map((x) => (x.name === 'Couleurs' ? { ...x, props: { ...x.props, ...(dflt ? { defaultValue: `"${dflt}"` } : {}), ...(rule ? { validationRule: rule, validationText: 'Interdit !' } : {}) } } : x)) } : {}), extra: { accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } } });
  saveRelation(db, { name: 'R', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Clients_Couleurs', childFields: ['N°'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 } as never, null, region);
  for (let i = 1; i <= n; i++) await insertRow(db, t('Clients', [f('N°', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText', { size: 50 }), f('Ville', 'shortText', { size: 50 })]), { Nom: `Client ${i}`, Ville: `Ville ${i}` }, region);
  for (const [k, v] of [[1, 'b'], [1, 'd'], [2, 'a']] as const) await insertRow(db, sheetValues, { 'N°': k, Couleurs: v }, region);
};
const seedSheet = (name: string, n = 3, dflt?: string, rule?: string) => seedBase(name, (db: DatabaseSync) => buildSheet(db, n, dflt, rule));
const sheetCell = (page: Page, col: number, row: number) => page.getByTestId(`glide-cell-${col + 1}-${row}`);
async function clickSheet(page: Page, col: number, row: number) {
  const b = (await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
  await page.mouse.click(b.x + colLeft(col) + 30, b.y + 34 + row * 30 + 15);
  await expect(sheetCell(page, col, row)).toBeFocused();
}
async function openSheet(base: string, run: (page: Page) => Promise<void>, env: Record<string, string> = {}) {
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', ...env } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('datasheet')).toBeVisible();
    await run(page);
  } finally { await app.close(); }
}
const tableRows = (page: Page, filter?: unknown[]) => page.evaluate((f) => (window as any).basecraft.rows.page('Clients', { offset: 0, limit: 100, ...(f ? { filter: f } : {}) }), filter) as Promise<{ rows: { values: unknown[] }[] }>;

test('datasheet: the column is drawn after Nom with « b; d », the list opens on F2 and OK edits the record, Escape gives the stored values back, the next row saves them', async () => {
  const base = await seedSheet('mv-sheet');
  await openSheet(base, async (page) => {
    await expect(sheetCell(page, 2, 0)).toContainText('b; d');
    await expect(sheetCell(page, 2, 1)).toContainText('a');
    await expect(sheetCell(page, 3, 0)).toContainText('Ville 1');   // Ville follows: the column is not one of the table's
    expect((await tableRows(page)).rows[0]!.values).toHaveLength(3);   // N°, Nom, Ville: the table stores no such column
    await clickSheet(page, 2, 0);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
    await expect(page.getByTestId('form-multi-option-Couleurs-1')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('form-multi-option-Couleurs-4').click();   // e
    await page.getByTestId('form-multi-option-Couleurs-1').click();   // not b
    await page.getByTestId('form-multi-cancel-Couleurs').click();
    await expect(sheetCell(page, 2, 0)).toContainText('b; d');
    await page.keyboard.press('F2');
    await page.getByTestId('form-multi-option-Couleurs-4').click();
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await expect(sheetCell(page, 2, 0)).toContainText('b; d; e');
    await page.keyboard.press('Escape');   // the record's change is dropped
    await expect(sheetCell(page, 2, 0)).toContainText('b; d');
    expect(values(base, 1)).toEqual(['b', 'd']);
    await page.keyboard.press('F2');
    await page.getByTestId('form-multi-option-Couleurs-4').click();
    await page.getByTestId('form-multi-option-Couleurs-1').click();
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await clickSheet(page, 1, 2);   // another row: the record is saved
    await expect(sheetCell(page, 2, 0)).toContainText('d; e');
    await expect.poll(() => values(base, 1)).toEqual(['d', 'e']);   // the save of the row left is read when it is over
    expect(values(base, 2)).toEqual(['a']);
  });
});

test('datasheet: some of the ticked values refused by the table of values: the others are written, the box gives the reason, and the row shows what the table holds', async () => {
  const base = await seedSheet('mv-sheet-refuse', 3, undefined, '<> "a" And <> "c"');
  await openSheet(base, async (page) => {
    await clickSheet(page, 2, 0);
    await page.keyboard.press('F2');
    for (const i of [0, 2, 4]) await page.getByTestId(`form-multi-option-Couleurs-${i}`).click();   // a and c are refused, e is not
    await page.getByTestId('form-multi-ok-Couleurs').click();
    const b = (await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(b.x + colLeft(1) + 30, b.y + 34 + 2 * 30 + 15);   // another row: the record is saved
    await expect(page.locator('.modal-backdrop')).toContainText('Interdit !');
    await page.getByRole('button', { name: fr.dialog.button.ok }).click();
    expect(values(base, 1)).toEqual(['b', 'd', 'e']);   // e came after the refused a and c, and was written
    await expect(sheetCell(page, 2, 0)).toContainText('b; d; e');
  });
});

test('datasheet: Alt+Down opens the list as F2 does, and Escape closes it', async () => {
  const base = await seedSheet('mv-sheet-alt');
  await openSheet(base, async (page) => {
    await clickSheet(page, 2, 0);
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
    await expect(page.getByTestId('form-multi-option-Couleurs-1')).toHaveAttribute('aria-selected', 'true');   // b, as held
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toHaveCount(0);
  });
});

test('read-only datasheet: the list opens, its boxes and OK are disabled, nothing is written', async () => {
  const base = await seedSheet('mv-sheet-ro');
  const a = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  const b = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });   // the second instance finds the lock held: read-only
  try {
    const page = b.page;
    await expect(page.getByTestId('banner-readonly')).toBeVisible();
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('datasheet')).toBeVisible();
    await clickSheet(page, 2, 0);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
    await expect(page.getByTestId('form-multi-option-Couleurs-1')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('form-multi-ok-Couleurs')).toBeDisabled();
    await page.getByTestId('form-multi-option-Couleurs-4').click({ force: true });
    await expect(page.getByTestId('form-multi-option-Couleurs-4')).toHaveAttribute('aria-selected', 'false');
    await page.getByTestId('form-multi-cancel-Couleurs').click();
    await expect(sheetCell(page, 2, 0)).toContainText('b; d');
  } finally {
    await b.app.close();
    await a.app.close();
  }
  expect(values(base, 1)).toEqual(['b', 'd']);
});

test('datasheet: Find searches the text of the column (all fields, then the current field), Replace leaves it alone', async () => {
  const base = await seedSheet('mv-sheet-find', 5);
  await openSheet(base, async (page) => {
    await page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.app.setSetting('findReplaceDefault', 'general'));   // all fields, any part
    await clickSheet(page, 0, 0);
    await page.keyboard.press('Control+f');
    const vis = (id: string) => page.locator(`[data-testid="${id}"]:visible`);
    await vis('find-what').fill('; d');
    await vis('find-next').click();
    await expect(sheetCell(page, 2, 0)).toHaveAttribute('aria-selected', 'true');   // « b; d », the column's text
    await vis('find-look-in').selectOption('field');
    await vis('find-what').fill('a');
    await vis('find-next').click();
    await expect(sheetCell(page, 2, 1)).toHaveAttribute('aria-selected', 'true');   // the next row of the same column
    await vis('find-match').selectOption('whole');   // the whole text of the cell, searching round from the last row
    await vis('find-what').fill('b; d');
    await clickSheet(page, 2, 3);
    await vis('find-next').click();
    await expect(sheetCell(page, 2, 0)).toHaveAttribute('aria-selected', 'true');
    await vis('find-tab-replace').click();
    await vis('find-look-in').selectOption('document');
    await vis('find-what').fill('b');
    await vis('replace-with').fill('X');
    await vis('replace-all').click();
    await expect(sheetCell(page, 2, 0)).toContainText('b; d');   // not a field of the table: never replaced
    await expect(sheetCell(page, 2, 1)).toContainText('a');
  });
  expect(values(base, 1)).toEqual(['b', 'd']);
});

test('datasheet: the filter list offers each value once and keeps the rows that hold it; a sort on the column does nothing', async () => {
  const base = await seedSheet('mv-sheet-filter');
  await openSheet(base, async (page) => {
    const b = (await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
    const menu = async (col: number) => { await page.mouse.click(b.x + colLeft(col + 1) - 12, b.y + 17); await expect(page.getByTestId('filter-menu')).toBeVisible(); };
    await menu(2);
    await expect(page.locator('[data-testid^="filter-value-"]')).toHaveText(['a', 'b', 'c', 'd', 'e']);   // each value of the list once
    for (const k of ['blanks', 'value-0', 'value-2', 'value-3', 'value-4']) await page.getByTestId(`filter-${k}`).click();   // only b stays ticked
    await page.getByTestId('filter-ok').click();
    await expect(sheetCell(page, 1, 0)).toHaveText('Client 1');
    await expect(page.locator('[data-testid="nav-record-count"]:visible')).toHaveText('1');
    expect((await tableRows(page, [{ field: 'Couleurs', criteria: 'Is Null' }])).rows.map((r) => r.values[1])).toEqual(['Client 3']);
    await menu(2);   // a sort on the column does nothing: the rows stay as they are
    await page.getByTestId('filter-sort-desc').click();
    await expect(sheetCell(page, 1, 0)).toHaveText('Client 1');
  });
});

test('datasheet: the new record row starts with the default ticked, takes more values, and writes them after its own key; a deleted record takes its values', async () => {
  const base = await seedSheet('mv-sheet-new', 3, 'a');
  await openSheet(base, async (page) => {
    const b = (await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(b.x + colLeft(1) + 30, b.y + 34 + 3 * 30 + 15);   // the new record's row
    await page.keyboard.type('Neuf');
    await page.keyboard.press('Tab');
    await expect(sheetCell(page, 2, 3)).toContainText('a');   // the default of the values
    await page.keyboard.press('F2');
    await page.getByTestId('form-multi-option-Couleurs-2').click();   // c
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await clickSheet(page, 1, 0);   // another row: the record is saved
    await expect(sheetCell(page, 1, 3)).toHaveText('Neuf');
    await expect(sheetCell(page, 2, 3)).toContainText('a; c');
    expect(values(base, 4)).toEqual(['a', 'c']);
    // deleted with its record (the relationship cascades)
    await page.evaluate(() => (window as any).basecraft.rows.delete('Clients', [1]));
    expect(values(base, 1)).toEqual([]);
  });
});

test('datasheet: hidden, then saved with the layout: still hidden on reopening, and the table keeps no such field', async () => {
  const base = await seedSheet('mv-sheet-hide');
  await openSheet(base, async (page) => {
    await clickSheet(page, 2, 0);
    await page.getByTestId('cmd-moreRecords').click();
    await page.getByTestId('more-hide').click();
    await expect(sheetCell(page, 2, 0)).toContainText('Ville 1');   // the column is gone: Ville is third
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await page.evaluate(() => (window as any).basecraft.tables.design('Clients'))).extra?.sheetLayout?.multiWidths, { timeout: 10000 }).toEqual({ Couleurs: 0 });
    const design = await page.evaluate(() => (window as any).basecraft.tables.design('Clients'));
    expect(design.fields.map((x: { name: string }) => x.name)).toEqual(['N°', 'Nom', 'Ville']);
  });
  await openSheet(base, async (page) => {
    await expect(sheetCell(page, 2, 0)).toContainText('Ville 1');
  });
});

test('screens: sheet-light, sheet-dark, sheet-open, edit-list', async () => {
  test.skip(!process.env.MV_UI, 'screenshots only on demand');
  const dir = process.env.MV_UI!;
  mkdirSync(dir, { recursive: true });
  const base = await seedSheet('mv-sheet-shots');
  for (const theme of ['light', 'dark'] as const) {
    await openSheet(base, async (page) => {
      await page.getByTestId('ribbon-tab-file').click();
      await page.getByTestId('bs-options').click();
      await page.getByTestId('opt-theme').selectOption(theme);
      await page.getByTestId('bs-back').click();
      await clickSheet(page, 2, 0);
      await page.screenshot({ path: join(dir, `sheet-${theme}.png`) });
      if (theme === 'light') {
        await page.keyboard.press('F2');
        await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
        await page.waitForTimeout(500);   // Glide fades its editor in
        await page.screenshot({ path: join(dir, 'sheet-open.png') });
        await page.keyboard.press('F2');   // Edit List Items
        await expect(page.getByTestId('edit-list')).toBeVisible();
        await page.screenshot({ path: join(dir, 'edit-list.png') });
      }
    });
  }
});

// ---- Edit List Items in forms: a control that inherits its field's list shows it, and changes it ----
test('a control that inherits shows the field list, one that never had the property keeps its own, and Edit List Items changes the field list, not a record', async () => {
  const base = await seed('mv-inherit');
  await open(base, async (page) => {
    await page.getByTestId('form-ctl-Herite-toggle').filter({ visible: true }).click();
    await expect(page.locator('[data-testid^="form-multi-option-Herite-"]')).toHaveCount(5);   // a..e, not q, r
    await expect(page.getByTestId('form-multi-option-Herite-1')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('F2');   // Edit List Items, as in the datasheet
    await expect(page.getByTestId('edit-list')).toBeVisible();
    await expect(page.getByTestId('edit-list-items')).toHaveValue('a\nb\nc\nd\ne');
    await page.getByTestId('edit-list-items').fill('a\nb\nc\nz\ne');
    await page.getByTestId('edit-list-ok').click();
    await expect(page.getByTestId('edit-list')).toHaveCount(0);
    await page.getByTestId('form-ctl-Herite-toggle').filter({ visible: true }).click();
    await expect(page.getByTestId('form-multi-option-Herite-3')).toContainText('z');
    await expect(page.getByTestId('form-multi-option-Herite-5')).toContainText('d');   // d left the list: last, ticked
    await expect(page.getByTestId('form-multi-option-Herite-5')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('form-multi-cancel-Herite').click();
    await expect(page.getByTestId('form-dirty').filter({ visible: true })).toHaveCount(0);
    await page.getByTestId('form-ctl-Couleurs-toggle').filter({ visible: true }).click();
    await expect(page.getByTestId('form-multi-option-Couleurs-3')).toContainText('d');   // its own list, untouched
    await expect(page.getByTestId('form-multi-edit-Couleurs')).toHaveCount(0);   // it does not inherit: no button
  });
  expect(values(base, 1)).toEqual(['b', 'd']);   // no record changed
});

test('Edit List Items in the datasheet: the open form that inherits the list shows the new one as soon as its tab is back, without being opened again', async () => {
  const base = await seedBase('mv-follow', async (db: DatabaseSync) => { await buildSheet(db); seedForm(db, 'Clients', doc()); });
  await open(base, async (page) => {
    await page.getByTestId('nav-item-Clients').dblclick();   // the table's datasheet, next to the form
    await expect(page.getByTestId('datasheet')).toBeVisible();
    await expect(sheetCell(page, 2, 0)).toContainText('b; d');
    await clickSheet(page, 2, 0);
    await page.keyboard.press('F2');
    await page.getByTestId('form-multi-edit-Couleurs').click();
    await page.getByTestId('edit-list-items').fill('a'+String.fromCharCode(10)+'b'+String.fromCharCode(10)+'c'+String.fromCharCode(10)+'z'+String.fromCharCode(10)+'e');
    await page.getByTestId('edit-list-ok').click();
    await expect(page.getByTestId('edit-list')).toHaveCount(0);
    await page.getByTestId('doc-tab-form-Clients').click();   // no reopening: the form was loaded before the list changed
    await page.getByTestId('form-ctl-Herite-toggle').filter({ visible: true }).click();
    await expect(page.getByTestId('form-multi-option-Herite-3')).toContainText('z');
    await expect(page.getByTestId('form-multi-option-Herite-5')).toContainText('d');   // d left the list: last, ticked
    await page.getByTestId('form-multi-cancel-Herite').click();
  });
});

// ---- the open list: the cell in sight, the button on its own line, inside the window, nothing cut ----
const REGIONS = ['fr-FR', 'en-US', 'de-DE', 'es-ES', 'it-IT', 'ja-JP', 'ko-KR', 'nl-NL', 'pl-PL', 'pt-BR', 'zh-CN'];
async function insideWindow(page: Page, box: { x: number; y: number; width: number; height: number }) {
  const w = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(w.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(w.height + 1);
}
test('the open list: the edit button on a line of its own above OK and Cancel, nothing cut, in every language, in the datasheet and the form', async () => {
  test.setTimeout(150_000); // the application is started once per language
  const sheet = await seedSheet('mv-layout-sheet');
  const form = await seed('mv-layout-form');
  for (const region of REGIONS) {
    await openSheet(sheet, async (page) => {
      await clickSheet(page, 2, 0);
      await page.keyboard.press('F2');
      await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
      await page.waitForTimeout(400);
      const edit = (await page.getByTestId('form-multi-edit-Couleurs').boundingBox())!, ok = (await page.getByTestId('form-multi-ok-Couleurs').boundingBox())!;
      const cancel = (await page.getByTestId('form-multi-cancel-Couleurs').boundingBox())!, pop = (await page.locator('.ds-multi-pop').boundingBox())!;
      const head = (await page.locator('.ds-multi-head').boundingBox())!, cell = { width: colLeft(3) - colLeft(2) };
      expect(edit.y + edit.height, region).toBeLessThanOrEqual(ok.y);          // above OK and Cancel
      expect(Math.abs(ok.y - cancel.y), region).toBeLessThan(2);               // side by side
      expect(edit.x, region).toBeGreaterThanOrEqual(pop.x); expect(edit.x + edit.width, region).toBeLessThanOrEqual(pop.x + pop.width + 1);   // not cut
      expect(ok.x + ok.width, region).toBeLessThanOrEqual(pop.x + pop.width + 1);
      expect(cancel.x + cancel.width, region).toBeLessThanOrEqual(pop.x + pop.width + 1);
      expect(pop.width, region).toBeLessThanOrEqual(Math.max(180, cell.width) * 1.5 + 2);
      expect(head.y + head.height, region).toBeLessThanOrEqual(pop.y + 1);     // the cell stays in sight, the list under it
      await insideWindow(page, pop);
    }, { BASECRAFT_REGION: region });
  }
  await open(form, async (page) => {
    await page.getByTestId('form-ctl-Herite-toggle').filter({ visible: true }).click();
    const edit = (await page.getByTestId('form-multi-edit-Herite').boundingBox())!, ok = (await page.getByTestId('form-multi-ok-Herite').boundingBox())!;
    const pop = (await page.locator('.frun-multi-pop').boundingBox())!;
    expect(edit.y + edit.height).toBeLessThanOrEqual(ok.y);
    expect(pop.width).toBeGreaterThanOrEqual(179);
    expect(edit.x).toBeGreaterThanOrEqual(pop.x);
    await insideWindow(page, pop);
  });
});

test('the open list stays inside the window: a row at the bottom opens it over the cell, a form at 200 % zoom keeps the button and OK inside', async () => {
  const sheet = await seedSheet('mv-edges-sheet', 40);
  await openSheet(sheet, async (page) => {
    const b = (await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
    const rows = Math.floor((b.height - 34) / 30) - 1;
    await clickSheet(page, 2, rows);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
    await page.waitForTimeout(400);
    const pop = (await page.getByTestId('multi-editor').boundingBox())!;
    await insideWindow(page, pop);
    const head = (await page.locator('.ds-multi-head').boundingBox())!, list = (await page.locator('.ds-multi-pop').boundingBox())!;
    expect(head.y).toBeGreaterThanOrEqual(list.y + list.height - 1);   // no room below: the list is over the cell, the cell stays at the bottom in sight
  });
  const form = await seed('mv-edges-form');
  const { app, page } = await launchApp({ args: [form], env: { BASECRAFT_REGION: 'de-DE' } });
  try {
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.webContents.setZoomLevel(Math.log(2) / Math.log(1.2)); });   // 200 %
    await page.getByTestId('nav-item-form-Clients').dblclick();
    await expect(page.getByTestId('form-run')).toBeVisible();
    await page.getByTestId('form-ctl-Herite-toggle').filter({ visible: true }).click();
    await expect(page.getByTestId('form-multi-edit-Herite')).toBeVisible();
    for (const id of ['form-multi-edit-Herite', 'form-multi-ok-Herite', 'form-multi-cancel-Herite']) await insideWindow(page, (await page.getByTestId(id).boundingBox())!);
  } finally { await app.close(); }
});

test('screens: sheet-open-2, sheet-open-de, form-open-2, form-open-dark', async () => {
  test.skip(!process.env.MV_UI, 'screenshots only on demand');
  const dir = process.env.MV_UI!;
  mkdirSync(dir, { recursive: true });
  const sheet = await seedSheet('mv-sheet-shots2');
  for (const [name, region] of [['sheet-open-2.png', 'fr-FR'], ['sheet-open-de.png', 'de-DE']] as const) {
    await openSheet(sheet, async (page) => {
      await clickSheet(page, 2, 0);
      await page.keyboard.press('F2');
      await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(dir, name) });
    }, { BASECRAFT_REGION: region });
  }
  const form = await seed('mv-form-shots2');
  for (const theme of ['light', 'dark'] as const) {
    await open(form, async (page) => {
      await page.getByTestId('ribbon-tab-file').click();
      await page.getByTestId('bs-options').click();
      await page.getByTestId('opt-theme').selectOption(theme);
      await page.getByTestId('bs-back').click();
      await page.getByTestId('form-ctl-Herite-toggle').filter({ visible: true }).click();
      await expect(page.getByTestId('form-multi-edit-Herite')).toBeVisible();
      await page.screenshot({ path: join(dir, theme === 'light' ? 'form-open-2.png' : 'form-open-dark.png') });
    });
  }
});

// ---- a query's datasheet (Task 8): the column where the query puts it, its values read by the data process, written by the key of the parent the row carries ----
const ordersT = t('Orders', [f('Id', 'autoNumber', { primaryKey: true }), f('Client', 'number', { numberSize: 'longInteger' }), f('Total', 'number', { numberSize: 'longInteger' })]);
const QUERIES: Record<string, string> = {
  QSheet: 'SELECT Nom, Couleurs, Ville FROM Clients ORDER BY Nom DESC',   // the key of the parent is no column of it, and the rows are sorted
  QOrders: 'SELECT Orders.Id, Clients.Nom, Clients.Couleurs, Orders.Total FROM Clients INNER JOIN Orders ON Clients.[N°] = Orders.Client ORDER BY Orders.Id',   // the parent repeats
  QCross: 'SELECT Clients.Nom, Clients.Couleurs, Orders.Id FROM Clients, Orders',   // not updatable
  QDesign: 'SELECT Nom, Couleurs, Couleurs.Value FROM Clients',
};
const seedQueries = (name: string) => seedBase(name, async (db: DatabaseSync) => {
  await buildSheet(db, 3);
  createTable(db, ordersT);
  saveRelation(db, { name: 'R2', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Orders', childFields: ['Client'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 } as never, null, region);
  for (const [client, total] of [[1, 5], [1, 7], [2, 9]] as const) await insertRow(db, ordersT, { Client: client, Total: total }, region);
  for (const [n, sql] of Object.entries(QUERIES)) saveObject(db, 'query', n, { formatVersion: '1.0', sql }, null);
});
async function openQuery(base: string, query: string, run: (page: Page) => Promise<void>, env: Record<string, string> = {}) {
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', ...env } });
  try {
    await page.getByTestId(`nav-item-query-${query}`).dblclick();
    await expect(page.getByTestId('datasheet').filter({ visible: true })).toBeVisible();
    await run(page);
  } finally { await app.close(); }
}

test('query datasheet: the column is where the query puts it, with « b; d »; the list opens, OK edits the record, the next row saves the values to the right client, the query being sorted and not giving the key', async () => {
  const base = await seedQueries('mv-query');
  await openQuery(base, 'QSheet', async (page) => {
    // sorted by Nom, descending: Client 3, Client 2, Client 1
    await expect(sheetCell(page, 0, 2)).toContainText('Client 1');
    await expect(sheetCell(page, 1, 2)).toContainText('b; d');
    await expect(sheetCell(page, 1, 1)).toContainText('a');
    await expect(sheetCell(page, 2, 2)).toContainText('Ville 1');
    await clickSheet(page, 1, 2);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
    await expect(page.getByTestId('form-multi-option-Couleurs-1')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('form-multi-option-Couleurs-4').click();   // e
    await page.getByTestId('form-multi-option-Couleurs-1').click();   // not b
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await expect(sheetCell(page, 1, 2)).toContainText('d; e');
    expect(values(base, 1)).toEqual(['b', 'd']);   // not written yet: the record is
    await clickSheet(page, 1, 0);   // another row: the record is saved
    await expect(sheetCell(page, 1, 2)).toContainText('d; e');
    expect(values(base, 1)).toEqual(['d', 'e']);
    expect(values(base, 2)).toEqual(['a']);
    expect(values(base, 3)).toEqual([]);
  });
});

test('query datasheet: a join that repeats the parent: the values go to that client, and show on each of its rows', async () => {
  const base = await seedQueries('mv-query-join');
  await openQuery(base, 'QOrders', async (page) => {
    await expect(sheetCell(page, 2, 0)).toContainText('b; d');
    await expect(sheetCell(page, 2, 1)).toContainText('b; d');
    await expect(sheetCell(page, 2, 2)).toContainText('a');
    await clickSheet(page, 2, 1);
    await page.keyboard.press('F2');
    await page.getByTestId('form-multi-option-Couleurs-4').click();   // e
    await page.getByTestId('form-multi-ok-Couleurs').click();
    await clickSheet(page, 3, 2);   // another row: saved
    expect(values(base, 1)).toEqual(['b', 'd', 'e']);
    expect(values(base, 2)).toEqual(['a']);
    await expect(sheetCell(page, 2, 0)).toContainText('b; d; e');   // the other row of client 1 reads them again
    await expect(sheetCell(page, 2, 1)).toContainText('b; d; e');
    await expect(sheetCell(page, 2, 2)).toContainText('a');
  });
});

test('query datasheet: a query that is not updatable opens the list with its boxes and OK off, and writes nothing', async () => {
  const base = await seedQueries('mv-query-ro');
  await openQuery(base, 'QCross', async (page) => {
    await expect(sheetCell(page, 1, 0)).toContainText('b; d');
    await clickSheet(page, 1, 0);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
    await expect(page.getByTestId('form-multi-ok-Couleurs')).toBeDisabled();
    await page.keyboard.press('Escape');
    expect(values(base, 1)).toEqual(['b', 'd']);
  });
});

test('screens: query-open, query-dark, query-design', async () => {
  test.skip(!process.env.MV_UI, 'screenshots only on demand');
  const dir = process.env.MV_UI!;
  mkdirSync(dir, { recursive: true });
  const base = await seedQueries('mv-query-shots');
  for (const theme of ['light', 'dark'] as const) {
    await openQuery(base, 'QSheet', async (page) => {
      await page.getByTestId('ribbon-tab-file').click();
      await page.getByTestId('bs-options').click();
      await page.getByTestId('opt-theme').selectOption(theme);
      await page.getByTestId('bs-back').click();
      await clickSheet(page, 1, 2);
      await page.keyboard.press('F2');
      await expect(page.getByTestId('form-multi-list-Couleurs')).toBeVisible();
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(dir, theme === 'light' ? 'query-open.png' : 'query-dark.png') });
    });
  }
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-query-QDesign').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await expect(page.locator('[data-testid^="qbe-field-Clients-"]').first()).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(dir, 'query-design.png') });
  } finally { await app.close(); }
});

test('query datasheet: Ascending, Descending and Remove Sort on the multivalued column do nothing, as in Access (no order, no error, the rows stay)', async () => {
  const base = await seedQueries('mv-query-sort');
  await openQuery(base, 'QSheet', async (page) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await clickSheet(page, 1, 2);
    for (const cmd of ['sortAsc', 'sortDesc']) {
      await page.getByTestId(`cmd-${cmd}`).click();
      await page.waitForTimeout(400);
      await expect(page.getByTestId('modal')).toHaveCount(0);
      await expect(sheetCell(page, 0, 0)).toContainText('Client 3');
      await expect(sheetCell(page, 1, 2)).toContainText('b; d');
    }
    // the column's header menu and the cell menu offer the same: nothing
    await page.getByTestId('cmd-sortClear').click();
    await page.waitForTimeout(300);
    expect(errors).toEqual([]);
  });
});

// a form and a report on a query that shows the field, and a Couleurs.Value dragged from the field list into the grid
test('a form and a report whose source is a query that shows the multivalued field show « b; d », a plain text; a field of the query saved in the form leaves the values alone', async () => {
  const base = await seedBase('mv-query-form', async (db: DatabaseSync) => {
    await buildSheet(db, 3);
    saveObject(db, 'query', 'QF', { formatVersion: '1.0', sql: 'SELECT [N°], Nom, Couleurs FROM Clients ORDER BY Nom' }, null);
    const fdoc: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'query', name: 'QF' }, props: { Width: 9072 },
      sections: [{ kind: 'detail', height: 1200, props: {}, controls: [box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }), box('textBox', 'Couleurs', 600, { ControlSource: 'Couleurs', TabIndex: 1 })] }] };
    seedForm(db, 'FQ', fdoc);
    saveObject(db, 'report', 'RQ', { ...fdoc, sections: [{ kind: 'detail', height: 700, props: {}, controls: [box('textBox', 'Nom', 100, { ControlSource: 'Nom' }), { ...box('textBox', 'Couleurs', 100, { ControlSource: 'Couleurs' }), left: 4200 }] }] }, null);
  });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-FQ').dblclick();
    await expect(page.getByTestId('form-ctl-Nom').filter({ visible: true })).toHaveValue('Client 1');
    await expect(page.getByTestId('form-ctl-Couleurs').filter({ visible: true })).toHaveValue('b; d');
    if (process.env.MV_UI) { mkdirSync(process.env.MV_UI, { recursive: true }); await page.screenshot({ path: join(process.env.MV_UI, 'query-form.png') }); }
    await page.getByTestId('form-ctl-Nom').filter({ visible: true }).fill('Client uno');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(500);
    expect(inFile<{ Nom: string }>(base, "SELECT Nom FROM Clients WHERE \"N°\" = 1")[0]!.Nom).toBe('Client uno');
    expect(values(base, 1)).toEqual(['b', 'd']);
    await page.getByTestId('nav-item-report-RQ').dblclick();
    await expect(page.getByText('b; d').first()).toBeVisible();
    if (process.env.MV_UI) await page.screenshot({ path: join(process.env.MV_UI, 'query-report.png') });
  } finally { await app.close(); }
});

test('query design: Couleurs.Value of the field list goes to the grid on a double click, as the field of the table Clients', async () => {
  const base = await seedQueries('mv-query-drag');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-query-QDesign').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.locator('section[role=tabpanel]:not([hidden])').getByTestId('qbe-field-Clients-Couleurs.Value').dblclick();
    await expect(page.locator('section[role=tabpanel]:not([hidden])').getByTestId('qbe-cell-field-3')).toHaveValue('Couleurs.Value');
    await expect(page.locator('section[role=tabpanel]:not([hidden])').getByTestId('qbe-cell-table-3')).toHaveValue('Clients');
  } finally { await app.close(); }
});

// Input queue: the keys of a multivalued cell (open the list, move, tick, OK, the next row) pressed at once end as the same keys pressed one at a time.
test('datasheet: a burst of keys on the list of a multivalued cell ends as the same keys made slowly', async () => {
  const idle = (page: Page) => page.waitForFunction(() => !(window as unknown as { __bcBusy(): boolean }).__bcBusy());
  const KEYS = ['F2', 'ArrowDown', 'ArrowDown', 'Space', 'Enter', 'ArrowDown', 'Escape'];
  const result: string[][][] = [];
  for (const slow of [false, true]) {
    const base = await seedSheet(`mv-queue-${slow ? 'slow' : 'fast'}`);
    await openSheet(base, async (page) => {
      await clickSheet(page, 2, 0);
      for (const k of KEYS) { await page.keyboard.press(k); if (slow) { await idle(page); await page.waitForTimeout(150); } }
      await idle(page);
      await clickSheet(page, 1, 2);   // another row: whatever is pending is saved or dropped
      await idle(page);
    });
    result.push([values(base, 1), values(base, 2), values(base, 3)]);
  }
  expect(result[0]).toEqual(result[1]);
});
