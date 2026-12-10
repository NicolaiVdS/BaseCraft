// The right-click menu of a datasheet cell (table, query, form Datasheet view) and of a bound control in Form view: Access's shortcut
// menu per field type, its filter items (Equals…, Clear filter), the sorts, the clipboard, Shift+F10, Use Shortcut Menus off.
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { saveStartupOptions } from '../../src/main/db/startup';
import { insertRow } from '../../src/main/db/write-layer';
import { SHIFT_GRACE_MS } from '../../src/renderer/shell/shift-key';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const fr = localeInfo('fr-FR');
const text = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const strip = (s: string) => s.replace('&', '');
const clients = t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText'), f('Ville', 'shortText'), f('Qte', 'number', { numberSize: 'longInteger' }),
  f('Naissance', 'dateTime'), f('Actif', 'yesNo')]);
const HEADER = 34, ROW = 30;
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height: 340, props });
const formDoc = (view?: string): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072, ...(view ? { DefaultView: view } : {}) },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 3402, props: {}, controls: [
      box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }), box('textBox', 'Ville', 600, { ControlSource: 'Ville', TabIndex: 1 }),
      box('textBox', 'Qte', 1100, { ControlSource: 'Qte', TabIndex: 2 }), box('checkBox', 'Actif', 1600, { ControlSource: 'Actif', TabIndex: 3 }),
    ] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const seed = (name: string, off = false) => seedBase(name, async (db) => {
  createTable(db, clients);
  for (const r of [{ Nom: 'Dupont', Ville: 'Lyon', Qte: 10, Naissance: '2020-01-05', Actif: true }, { Nom: 'Durand', Ville: 'Paris', Qte: 20, Naissance: '2021-02-06', Actif: false },
    { Nom: 'Martin', Ville: 'Lyon', Qte: null, Naissance: null, Actif: true }]) await insertRow(db, clients, r, fr);
  saveObject(db, 'query', 'QClients', { formatVersion: '1.0', sql: 'SELECT N°, Nom, Ville, Qte, Qte * 2 AS Dbl FROM Clients ORDER BY N°;' }, null);
  seedForm(db, 'FFiche', formDoc());
  seedForm(db, 'FFeuille', formDoc('datasheet'));
  if (off) saveStartupOptions(db, { ...DEFAULT_STARTUP, shortcutMenus: false });
});

const menu = (page: Page) => page.getByTestId('cell-menu');
const layout = (page: Page) => menu(page).evaluate((m) =>
  [...m.children].map((e) => (e.getAttribute('role') === 'separator' ? '|' : (e.querySelector('[role^="menuitem"]') ?? e).getAttribute('data-testid')!.replace('cell-menu-', ''))));
const item = (page: Page, id: string) => page.getByTestId(`cell-menu-${id}`);
const cell = (page: Page, col: number, row: number) => page.getByTestId(`glide-cell-${col + 1}-${row}`);
const count = (page: Page) => page.getByTestId('nav-record-count').filter({ visible: true });
const at = async (page: Page, col: number, row: number, widths: number[] = []) => {
  const b = (await page.getByTestId('data-grid-canvas').filter({ visible: true }).first().boundingBox())!;
  return { x: b.x + colLeft(col, widths) + 30, y: b.y + HEADER + row * ROW + ROW / 2 };
};
const rightClick = async (page: Page, col: number, row: number, widths: number[] = []) => { const p = await at(page, col, row, widths); await page.mouse.click(p.x, p.y, { button: 'right' }); await expect(menu(page)).toBeVisible(); };
/** CELL_MENU_SHOTS: a folder, the menu's screenshots go there (not a test check). */
const shot = async (page: Page, name: string) => { if (process.env.CELL_MENU_SHOTS) await page.screenshot({ path: join(process.env.CELL_MENU_SHOTS, `${name}.png`) }); };
const TEXT = ['cut', 'copy', 'paste', '|', 'sortAsc', 'sortDesc', '|', 'clearField', 'typed', '|', 'equals', 'notEquals', 'contains', 'notContains'];

test('table datasheet: items per type, Equals filters, Clear filter, sorts, typed filter, clipboard, Shift+F10, selection', async () => {
  const { app, page } = await launchApp({ args: [await seed('cell-menu')], env: FR, enterMovesDown: true });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();

    // a text cell (Ville = Lyon): Access's items in order; Paste and Clear filter are off
    await rightClick(page, 2, 0);
    expect(await layout(page)).toEqual(TEXT);
    await shot(page, 'datasheet-text-cell');
    await expect(item(page, 'cut')).toContainText(strip(text.datasheet.cellMenu.cut));
    await expect(item(page, 'equals')).toHaveText('Égal à « Lyon »');
    await expect(item(page, 'clearField')).toBeDisabled();
    await expect(item(page, 'sortAsc')).toHaveText('Trier de A à Z');
    await expect(item(page, 'cut').locator('u')).toHaveText('p');
    await expect(item(page, 'equals').locator('u')).toHaveText('g');
    await item(page, 'equals').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(count(page)).toHaveText('2');
    // Clear filter is on now
    await rightClick(page, 2, 0);
    await expect(item(page, 'clearField')).toBeEnabled();
    await expect(item(page, 'clearField')).toHaveText('Effacer le filtre dans Ville');
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');

    // a sort from the menu
    await rightClick(page, 1, 0);
    await item(page, 'sortDesc').click();
    await expect(cell(page, 1, 0)).toHaveText('Martin');
    await page.getByTestId('cmd-sortClear').click();

    // a number cell, a null number cell, a date cell, a Yes/No cell
    await rightClick(page, 3, 0);
    expect(await layout(page)).toEqual(['cut', 'copy', 'paste', '|', 'sortAsc', 'sortDesc', '|', 'clearField', 'typed', '|', 'equals', 'notEquals', 'lte', 'gte', 'between']);
    await expect(item(page, 'sortAsc')).toHaveText('Trier du plus petit au plus grand');
    await expect(item(page, 'typed')).toHaveText('Filtres numériques');
    await item(page, 'gte').click();
    await expect(count(page)).toHaveText('2');
    await rightClick(page, 3, 0);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
    await rightClick(page, 3, 2);
    expect((await layout(page)).slice(-2)).toEqual(['isNull', 'isNotNull']);
    await expect(item(page, 'isNull')).toHaveText('Est vide');
    await page.keyboard.press('Escape');
    await rightClick(page, 4, 0);
    expect((await layout(page)).slice(-5)).toEqual(['equals', 'notEquals', 'onOrAfter', 'onOrBefore', 'between']);
    await expect(item(page, 'typed')).toHaveText('Filtres de date');
    await expect(item(page, 'sortAsc')).toHaveText('Trier du plus ancien au plus récent');
    await page.keyboard.press('Escape');
    await rightClick(page, 5, 1);
    expect((await layout(page)).slice(-2)).toEqual(['selected', 'notSelected']);
    await item(page, 'notSelected').click();
    await expect(count(page)).toHaveText('1');
    await rightClick(page, 5, 0);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');

    // the typed filter: Text Filters > Begins With…
    await rightClick(page, 1, 0);
    await item(page, 'typed').click();
    await expect(page.getByTestId('cell-menu-typed-menu')).toBeVisible();
    await page.getByTestId('cell-menu-typed-typed-beginsWith').click();
    await page.getByTestId('modal').locator('input').fill('Du');
    await page.getByTestId('modal-btn-ok').click();
    await expect(count(page)).toHaveText('2');
    await rightClick(page, 1, 0);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');

    // clipboard: Copy then Paste into another cell
    await rightClick(page, 1, 0);
    await item(page, 'copy').click();
    await rightClick(page, 1, 1);
    await expect(item(page, 'paste')).toBeEnabled();
    await item(page, 'paste').click();
    await expect(cell(page, 1, 1)).toHaveText('Dupont');

    // Shift+F10 on the active cell; a right-click inside a selection of several keeps it and uses the active cell
    await page.keyboard.press('Escape');
    const p = await at(page, 2, 2);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.press('Shift+F10');
    await expect(menu(page)).toBeVisible();
    await expect(item(page, 'equals')).toHaveText('Égal à « Lyon »');
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    const q = await at(page, 2, 1);
    await page.keyboard.down('Shift');
    await page.mouse.click(q.x, q.y);
    await page.keyboard.up('Shift');
    await page.mouse.click(q.x, q.y, { button: 'right' });
    await expect(menu(page)).toBeVisible();
    expect(await layout(page)).toEqual(TEXT);
  } finally {
    await app.close();
  }
});

test('query datasheet: the same menu, Equals filters the query', async () => {
  const { app, page } = await launchApp({ args: [await seed('cell-menu-q')], env: FR, enterMovesDown: true });
  try {
    await page.getByTestId('nav-item-query-QClients').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    await rightClick(page, 2, 0);
    expect(await layout(page)).toEqual(TEXT);
    await item(page, 'equals').click();
    await expect(count(page)).toHaveText('2');
    await rightClick(page, 2, 0);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
    // a cell the sheet locks (a computed column, an AutoNumber): Cut and Paste are off, Copy stays, the filters stay
    for (const col of [0, 4]) {
      await rightClick(page, col, 0);
      await expect(item(page, 'cut')).toBeDisabled();
      await expect(item(page, 'paste')).toBeDisabled();
      await expect(item(page, 'copy')).toBeEnabled();
      await page.keyboard.press('Escape');
    }
    await rightClick(page, 1, 0);
    await expect(item(page, 'cut')).toBeEnabled();
  } finally {
    await app.close();
  }
});

test('access keys: a key shared by several items moves the focus from one to the next, a unique one acts', async () => {
  const { app, page } = await launchApp({ args: [await seed('cell-menu-keys')], env: FR, enterMovesDown: true });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    await rightClick(page, 2, 0);
    await item(page, 'equals').click();   // a filter on Ville: Clear filter is on
    await expect(count(page)).toHaveText('2');
    await rightClick(page, 2, 0);
    await page.keyboard.press('e');   // Tri&er twice
    await expect(item(page, 'sortAsc')).toBeFocused();
    await page.keyboard.press('e');
    await expect(item(page, 'sortDesc')).toBeFocused();
    await page.keyboard.press('e');
    await expect(item(page, 'sortAsc')).toBeFocused();
    await expect(menu(page)).toBeVisible();   // nothing ran
    await page.keyboard.press('f');   // E&ffacer and &Filtres: both enabled now
    await expect(item(page, 'clearField')).toBeFocused();
    await page.keyboard.press('f');
    await expect(item(page, 'typed')).toBeFocused();
    await expect(page.getByTestId('cell-menu-typed-menu')).toHaveCount(0);
    await page.keyboard.press('f');
    await expect(item(page, 'clearField')).toBeFocused();
    await page.keyboard.press('f');   // on Filtres, Enter would open it; here the key only moved
    await page.keyboard.press('g');   // É&gal: unique, it acts
    await expect(menu(page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('a Lookup field: the text filters compare the text shown', async () => {
  const path = await seedBase('cell-menu-lookup', async (db) => {
    const clientsT = t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText')]);
    const commandes = t('Commandes', [f('N°', 'autoNumber'), f('Client', 'number', {
      numberSize: 'longInteger', lookup: { kind: 'table', table: 'Clients', boundField: 'N°', displayFields: ['Nom'], limitToList: false },
    })]);
    createTable(db, clientsT);
    createTable(db, commandes);
    for (const Nom of ['Dupont', 'Durand', 'Martin']) await insertRow(db, clientsT, { Nom }, fr);
    for (const Client of [1, 2, 1]) await insertRow(db, commandes, { Client }, fr);
  });
  const { app, page } = await launchApp({ args: [path], env: FR, enterMovesDown: true });
  try {
    await page.getByTestId('nav-item-Commandes').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    await rightClick(page, 1, 0);
    expect((await layout(page)).slice(-4)).toEqual(['equals', 'notEquals', 'contains', 'notContains']);
    await expect(item(page, 'contains')).toHaveText('Contient « Dupont »');
    await item(page, 'contains').click();
    await expect(count(page)).toHaveText('2');
    await rightClick(page, 1, 0);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
    await rightClick(page, 1, 0);
    await item(page, 'typed').click();
    await page.getByTestId('cell-menu-typed-typed-beginsWith').click();
    await page.getByTestId('modal').locator('input').fill('Dur');
    await page.getByTestId('modal-btn-ok').click();
    await expect(count(page)).toHaveText('1');
    await expect(cell(page, 1, 0)).toHaveText('Durand');
    // an empty entry is refused: the dialog stays open with its error
    await rightClick(page, 1, 0);
    await item(page, 'typed').click();
    await page.getByTestId('cell-menu-typed-typed-contains').click();
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal-btn-cancel').click();
  } finally {
    await app.close();
  }
});

test('a Lookup field: the ribbon Selection menu compares the text shown, as the shortcut menu', async () => {
  const path = await seedBase('cell-menu-lookup-ribbon', async (db) => {
    const clientsT = t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText')]);
    const commandes = t('Commandes', [f('N°', 'autoNumber'), f('Client', 'number', {
      numberSize: 'longInteger', lookup: { kind: 'table', table: 'Clients', boundField: 'N°', displayFields: ['Nom'], limitToList: false },
    })]);
    createTable(db, clientsT);
    createTable(db, commandes);
    for (const Nom of ['Dupont', 'Dupontel', 'Martin']) await insertRow(db, clientsT, { Nom }, fr);
    for (const Client of [1, 2, 3, 1]) await insertRow(db, commandes, { Client }, fr);
  });
  const { app, page } = await launchApp({ args: [path], env: FR, enterMovesDown: true });
  try {
    await page.getByTestId('nav-item-Commandes').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    await rightClick(page, 1, 0);
    await page.keyboard.press('Escape');   // the cell is selected
    await page.getByTestId('cmd-filterSelection').click();
    await expect(page.getByTestId('filter-menu-contains')).toBeVisible();   // a Lookup field offers Contains, as the shortcut menu does
    await page.getByTestId('filter-menu-contains').click();
    await expect(count(page)).toHaveText('3');   // « Dupont » is in Dupont and Dupontel: the three orders of clients 1 and 2, not the stored number's
    await page.getByTestId('cmd-filterSelection').click();
    await page.getByTestId('filter-menu-equals').click();
    await expect(count(page)).toHaveText('2');   // Equals: the stored value
  } finally {
    await app.close();
  }
});

test('form Datasheet view: the same menu on a cell', async () => {
  const { app, page } = await launchApp({ args: [await seed('cell-menu-fd')], env: FR, enterMovesDown: true });
  try {
    await page.getByTestId('nav-item-form-FFeuille').dblclick();
    await expect(page.getByTestId('form-datasheet')).toBeVisible();
    await rightClick(page, 1, 0, [151]);   // Ville (Nom: 2268 twips)
    expect(await layout(page)).toEqual(TEXT);
    await item(page, 'equals').click();
    await expect(count(page)).toHaveText('2');
    await rightClick(page, 1, 0, [151]);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
  } finally {
    await app.close();
  }
});

test('Form view: the menu on a bound control, Equals, Clear filter, sort, Delete the selected text', async () => {
  const { app, page } = await launchApp({ args: [await seed('cell-menu-form')], env: FR });
  try {
    await page.getByTestId('nav-item-form-FFiche').dblclick();
    await expect(page.getByTestId('form-run')).toBeVisible();
    const ctl = (n: string) => page.getByTestId(`form-ctl-${n}`).filter({ visible: true });
    await ctl('Ville').click({ button: 'right' });
    await expect(menu(page)).toBeVisible();
    expect(await layout(page)).toEqual(['cut', 'copy', 'paste', '|', 'insert', 'merge', '|', 'sortAsc', 'sortDesc', '|', 'clearField', 'typed', '|', 'equals', 'notEquals', 'contains', 'notContains', '|', 'delete', 'replace', '|', 'formProps']);
    for (const id of ['insert', 'merge', 'replace', 'formProps', 'clearField', 'delete']) await expect(item(page, id)).toBeDisabled();
    await expect(item(page, 'equals')).toHaveText('Égal à « Lyon »');
    await item(page, 'equals').click();
    await expect(count(page)).toHaveText('2');
    await ctl('Ville').click({ button: 'right' });
    await expect(item(page, 'clearField')).toBeEnabled();
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
    // sort: Nom descending puts Martin first
    await ctl('Nom').click({ button: 'right' });
    await item(page, 'sortDesc').click();
    await expect(ctl('Nom')).toHaveValue('Martin');
    await page.getByTestId('cmd-sortClear').click();
    // a Yes/No control
    await ctl('Actif').click({ button: 'right' });
    await expect(item(page, 'selected')).toBeVisible();
    await page.keyboard.press('Escape');
    // a part of the text selected: Begins With «Du», Contains «Du»; Delete is on
    await ctl('Nom').click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+F10');
    await expect(item(page, 'beginsWith')).toHaveText('Commence par « Du »');
    await expect(item(page, 'contains')).toHaveText('Contient « Du »');
    await expect(item(page, 'endsWith')).toHaveCount(0);
    await expect(item(page, 'delete')).toBeEnabled();
    await item(page, 'beginsWith').click();
    await expect(count(page)).toHaveText('2');
    await ctl('Nom').click({ button: 'right' });
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
    // Delete: the selected text
    await ctl('Nom').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Shift+F10');
    await expect(menu(page)).toBeVisible();
    await item(page, 'delete').click();
    await expect(ctl('Nom')).toHaveValue('');
    // committed as typing is: leaving the record saves it, and it comes back empty
    await page.getByTestId('nav-record-input').filter({ visible: true }).fill('2');
    await page.keyboard.press('Enter');
    await expect(ctl('Nom')).toHaveValue('Durand');
    await page.getByTestId('nav-record-input').filter({ visible: true }).fill('1');
    await page.keyboard.press('Enter');
    await expect(ctl('Nom')).toHaveValue('');
    await page.keyboard.press('Escape');
    // a screenshot of the text box menu (French)
    await ctl('Nom').click({ button: 'right' });
    await expect(menu(page)).toBeVisible();
    await shot(page, 'form-view');
  } finally {
    await app.close();
  }
});

test('Use Shortcut Menus off: no cell menu', async () => {
  const { app, page } = await launchApp({ args: [await seed('cell-menu-off', true)], env: FR });
  try {
    await page.waitForTimeout(SHIFT_GRACE_MS * 2);
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    const p = await at(page, 1, 0);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.waitForTimeout(400);
    await expect(menu(page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('date filters: the periods and All Dates in the Period, in the cell menu and in the column menu', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [await seed('cell-menu-periods')], env: FR, enterMovesDown: true });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    // Date Filters > the periods, with Access's French captions
    await rightClick(page, 4, 0);
    await item(page, 'typed').click();
    const sub = (id: string) => page.getByTestId(`cell-menu-typed-${id}`);
    await expect(sub('period-tomorrow')).toHaveText('Demain');
    await expect(sub('period-nextQuarter')).toHaveText('Le trimestre prochain');
    await expect(sub('period-yearToDate')).toHaveText("L’année à ce jour");
    await expect(sub('period-future')).toHaveText('À venir');
    await sub('period-past').click();
    await expect(count(page)).toHaveText('2');   // both dated records are in the past, the blank one is not
    await rightClick(page, 4, 0);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
    await rightClick(page, 4, 0);
    await item(page, 'typed').click();
    await sub('period-future').click();
    await expect(count(page)).toHaveText('0');
    await rightClick(page, 4, 0);
    await item(page, 'clearField').click();
    await expect(count(page)).toHaveText('3');
    // All Dates in the Period: January of any year
    await rightClick(page, 4, 0);
    await item(page, 'typed').click();
    await sub('periodAll').click();
    await expect(sub('periodAll-part-q1')).toHaveText('Trimestre 1');
    await expect(sub('periodAll-part-m1')).toHaveText('Janvier');
    await sub('periodAll-part-m1').click();
    await expect(count(page)).toHaveText('1');
    await rightClick(page, 4, 0);
    await item(page, 'clearField').click();
    await rightClick(page, 4, 0);
    await item(page, 'typed').click();
    await sub('periodAll').click();
    await sub('periodAll-part-q1').click();
    await expect(count(page)).toHaveText('2');   // January and February
    // the column menu (Home > Filter): the same periods
    await page.getByTestId('cmd-filter').click();
    await page.getByTestId('filter-periods').click();
    await page.getByTestId('filter-period-past').click();
    await expect(count(page)).toHaveText('2');
  } finally { await app.close(); }
});
