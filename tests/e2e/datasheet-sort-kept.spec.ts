// A datasheet keeps its sort and filter with the table (Access's question at closing, the filter waits behind Toggle Filter), Filter By Form with
// an Or tab, Advanced Filter/Sort, the Click to Add menu.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { localeInfo } from '../../src/shared/locale-format';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, launchApp, seedBase, seedForm } from './helpers';

const en = localeInfo('en-US');
const clients = t('Clients', [f('N', 'autoNumber'), f('Nom', 'shortText'), f('Ville', 'shortText'), f('Solde', 'currency')]);
const HEADER = 34, ROW = 30;
const sheet = (page: Page) => page.locator('[data-testid="datasheet"]:visible');
const cell = (page: Page, col: number, row: number) => sheet(page).getByTestId(`glide-cell-${col + 1}-${row}`);
const count = (page: Page) => page.getByTestId('nav-record-count');
const base = (name: string) => seedBase(name, async (db) => {
  createTable(db, clients);
  for (const [Nom, Ville, Solde] of [['Dupont', 'Lyon', 1500], ['Durand', 'Paris', 200], ['Martin', 'Lyon', 50], ['Arnaud', 'Marseille', 900]] as const) await insertRow(db, clients, { Nom, Ville, Solde }, en);
});
async function open(page: Page) {
  await page.getByTestId('nav-item-Clients').dblclick();
  await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
  await expect(cell(page, 1, 0)).toBeAttached();
}
/** Filter By Form is in place: one blank row of text boxes; a cell is clicked and typed in at once (a user does not wait). */
async function fbfType(page: Page, col: number, text: string) {
  await page.getByTestId(`ff-${['N', 'Nom', 'Ville', 'Solde'][col]}`).click();
  await page.keyboard.type(text);
}
/** Ville = Paris, Or Marseille, in place. */
async function fbfParisOrMarseille(page: Page) {
  await page.getByTestId('cmd-filterAdvanced').click();
  await page.getByTestId('filter-menu-byForm').click();
  await fbfType(page, 2, 'Paris');
  await page.getByTestId('ff-tab-1').click();
  await fbfType(page, 2, 'Marseille');
  await page.getByTestId('ff-apply').click();
  await expect(count(page)).toHaveText('2');
}
async function clickCell(page: Page, col: number, row: number) {
  const b = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
  await page.mouse.click(b.x + colLeft(col) + 30, b.y + HEADER + row * ROW + ROW / 2);
  await expect(cell(page, col, row)).toBeFocused();
}

test('sort and filter are kept with the table; the filter waits behind Toggle Filter', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [await base('tri-conserve-1')] });
  try {
    await open(page);
    await clickCell(page, 2, 0);                                  // Lyon
    await page.getByTestId('cmd-filterSelection').click();
    await page.getByTestId('filter-menu-equals').click();
    await expect(count(page)).toHaveText('2');
    await clickCell(page, 1, 0);
    await page.getByTestId('cmd-sortDesc').click();
    await expect(cell(page, 1, 0)).toHaveText('Martin');
    await page.getByTestId('doc-tab-close-Clients').click();
    await page.getByTestId('modal-btn-yes').click();             // « Do you want to save changes to the layout of table 'Clients'? »
    await expect(page.getByTestId('doc-tab-close-Clients')).toHaveCount(0);
    await open(page);
    await expect(count(page)).toHaveText('4');                    // Filter On Load is No: the filter is kept, not applied
    await expect(cell(page, 1, 0)).toHaveText('Martin');          // Order By On Load is Yes
    await page.getByTestId('cmd-filterToggle').click();
    await expect(count(page)).toHaveText('2');
    // nothing changed since: closing asks nothing
    await page.getByTestId('cmd-filterToggle').click();
    await page.getByTestId('doc-tab-close-Clients').click();
    await expect(page.getByTestId('doc-tab-close-Clients')).toHaveCount(0);   // Toggle Filter is no layout change: nothing is asked
    await expect(page.getByTestId('modal')).toHaveCount(0);
  } finally { await app.close(); }
});

test('Filter By Form with an Or tab, Advanced Filter/Sort, Click to Add menu', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [await base('tri-conserve-2')] });
  try {
    await open(page);
    await fbfParisOrMarseille(page);
    await expect(cell(page, 1, 0)).toHaveText('Durand');
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-advanced').click();
    // the query designer's own grid over the source: its field list above, a double click adds the field as a column
    await page.getByTestId('qbe-field-Clients-Nom').dblclick();
    await page.getByTestId('qbe-cell-sort-0').selectOption({ index: 2 });   // Descending
    await expect(page.getByTestId('doc-tab-filter-ClientsFiltre1')).toBeVisible();   // a tab of its own, as Access names it (French)
    await page.getByTestId('cmd-filterAdvanced').click();                       // the ribbon's Advanced commands act on it
    await page.getByTestId('af-menu-apply').click();
    await expect(cell(page, 1, 0)).toHaveText('Durand');                        // back in the datasheet, sorted
    // closing the tab keeps its grid for the next time
    await page.getByTestId('doc-tab-close-filter-ClientsFiltre1').click();
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-advanced').click();
    await expect(page.getByTestId('qbe-cell-sort-0')).toHaveValue('desc');
    await page.getByTestId('doc-tab-close-filter-ClientsFiltre1').click();   // the tab has no row of buttons: its commands are the ribbon's Advanced menu
    // Click to Add: the column after the last one opens the menu of types
    const b = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(b.x + colLeft(4) + 40, b.y + HEADER / 2);
    await expect(page.getByTestId('click-to-add-menu')).toBeVisible();
    await expect(page.getByTestId('click-to-add-yesNo')).toBeVisible();
    await expect(page.getByTestId('click-to-add-lookup')).toBeVisible();
  } finally { await app.close(); }
});

test('a page read for the old filter that arrives after the new filter shows nothing', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [await base('tri-conserve-3')] });
  try {
    // every page read without a Where Condition is answered 2 s late: the unfiltered read of the grid is still on its way when the filter applies
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (e: unknown, ...a: any[]) => Promise<unknown>> })._invokeHandlers;
      for (const ch of ['bc:rows:page', 'bc:sources:page']) {
        const h = handlers.get(ch)!;
        handlers.set(ch, async (e, ...a) => { if (!a[1]?.where) await new Promise((r) => setTimeout(r, 2000)); return h(e, ...a); });
      }
    });
    await page.getByTestId('nav-item-Clients').dblclick();   // its first page is on its way (2 s) when the filter applies
    await expect(count(page)).toHaveText('4');
    await fbfParisOrMarseille(page);
    await page.waitForTimeout(3000);   // the late unfiltered replies have arrived
    await expect(cell(page, 1, 0)).toHaveText('Durand');
    await expect(cell(page, 1, 1)).toHaveText('Arnaud');
  } finally { await app.close(); }
});

test('Click to Add: a value typed in the cell of a record, and in the new record, makes the field with the guessed type', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [await base('tri-conserve-4')] });
  try {
    await open(page);
    const b = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(b.x + colLeft(4) + 40, b.y + HEADER + ROW / 2);   // first record, Click to Add column
    await expect(page.getByTestId('click-to-add-input')).toBeVisible();
    await expect(page.getByTestId('click-to-add-input')).toBeFocused();
    await page.keyboard.type('15%');
    await expect(page.getByTestId('click-to-add-input')).toHaveValue('15%');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('click-to-add-input')).toHaveCount(0);
    const read = () => page.evaluate(async () => {
      const bc = (window as any).basecraft;
      const d = await bc.tables.design('Clients');
      const rows = (await bc.rows.page('Clients', { offset: 0, limit: 10 })).rows.map((r: any) => r.values);
      return { last: d.fields.at(-1), rows };
    });
    await expect.poll(async () => (await read()).last?.name).toBe('Champ1');
    const r = await read();
    expect(r.last.props).toMatchObject({ type: 'number', numberSize: 'double', format: 'percent' });
    await expect.poll(async () => (await read()).rows.map((x: unknown[]) => x[4])).toEqual([0.15, null, null, null]);   // the value follows the field
    // the new record's row: a value typed there makes a field and starts a record
    await page.mouse.click(b.x + colLeft(5) + 40, b.y + HEADER + 4 * ROW + ROW / 2);
    await expect(page.getByTestId('click-to-add-input')).toBeVisible();
    await page.keyboard.type('7');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await read()).last?.name).toBe('Champ2');
    await expect.poll(async () => { const r = (await read()).rows; return [r.length, r[4]?.[5]]; }).toEqual([5, 7]);
  } finally { await app.close(); }
});

const box = (name: string, top: number, i: number): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props: { ControlSource: name, TabIndex: i } });
const fiche: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 2268, props: {}, controls: [box('Nom', 100, 0), box('Ville', 600, 1)] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };

test('a form keeps its sort and filter as Access does: the question at closing, sorted on reopening, the filter behind Toggle Filter', async () => {
  test.setTimeout(90_000);
  const path = await seedBase('tri-form', async (db) => {
    createTable(db, clients);
    for (const [Nom, Ville, Solde] of [['Dupont', 'Lyon', 1500], ['Durand', 'Paris', 200], ['Martin', 'Lyon', 50], ['Arnaud', 'Marseille', 900]] as const) await insertRow(db, clients, { Nom, Ville, Solde }, en);
    seedForm(db, 'Fiche', fiche);
  });
  const { app, page } = await launchApp({ args: [path] });
  try {
    await page.getByTestId('nav-item-form-Fiche').dblclick();
    await expect(page.getByTestId('form-ctl-Nom')).toHaveValue('Dupont');
    await page.getByTestId('form-ctl-Nom').click();
    await page.getByTestId('cmd-sortDesc').click();
    await expect(page.getByTestId('form-ctl-Nom')).toHaveValue('Martin');
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-byForm').click();
    await page.getByTestId('ff-ctl-Ville').fill('Lyon');
    await page.getByTestId('ff-apply').click();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
    await page.getByTestId('doc-tab-close-form-Fiche').click();
    await expect(page.getByTestId('modal')).toContainText('Fiche');
    await page.getByTestId('modal-btn-yes').click();
    await expect(page.getByTestId('doc-tab-close-form-Fiche')).toHaveCount(0);
    await page.getByTestId('nav-item-form-Fiche').dblclick();
    await expect(page.getByTestId('form-ctl-Nom')).toHaveValue('Martin');          // Order By On Load
    await expect(page.getByTestId('nav-record-count')).toHaveText('4');           // Filter On Load is No
    await page.getByTestId('nav-filtered').click();
    await expect(page.getByTestId('nav-record-count')).toHaveText('2');
  } finally { await app.close(); }
});

test('Click to Add: Paste as Fields makes a field per clipboard column, named by the first row, typed by the values, and fills the records', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [await base('tri-conserve-5')] });
  try {
    await open(page);
    const old = await app.evaluate(({ clipboard }) => clipboard.readText());
    await app.evaluate(({ clipboard }) => clipboard.writeText(['Prenom\tAge', 'Anna\t30', 'Bob\t41', ''].join('\n')));
    const b = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
    await page.mouse.click(b.x + colLeft(4) + 40, b.y + HEADER / 2);
    await page.getByTestId('click-to-add-paste').click();
    const read = () => page.evaluate(async () => {
      const bc = (window as any).basecraft;
      const d = await bc.tables.design('Clients');
      return { fields: d.fields.slice(4).map((x: any) => [x.name, x.props.type, x.props.numberSize]), rows: (await bc.rows.page('Clients', { offset: 0, limit: 10 })).rows.map((r: any) => r.values.slice(4)) };
    });
    await expect.poll(async () => (await read()).fields, { timeout: 30_000 }).toEqual([['Prenom', 'shortText', undefined], ['Age', 'number', 'longInteger']]);
    await expect.poll(async () => (await read()).rows, { timeout: 30_000 }).toEqual([['Anna', 30], ['Bob', 41], [null, null], [null, null]]);
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), old);
  } finally { await app.close(); }
});

test('Filter By Form in a form: a check box in three states, a text box, a subform filled in its place filters the master records', async () => {
  test.setTimeout(90_000);
  const cl = t('Clients', [f('N', 'autoNumber'), f('Nom', 'shortText'), f('Actif', 'yesNo')]);
  const cm = t('Commandes', [f('N', 'autoNumber'), f('Client', 'number', { numberSize: 'longInteger' }), f('Montant', 'number', { numberSize: 'longInteger' })]);
  const sub: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Commandes' }, props: { Width: 4000, DefaultView: 'datasheet' },
    sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 400, props: {}, controls: [box('Montant', 20, 0)] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
  const main: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
    sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
      { kind: 'detail', height: 3000, props: {}, controls: [box('Nom', 100, 0), { kind: 'checkBox', name: 'Actif', left: 1701, top: 600, width: 284, height: 284, props: { ControlSource: 'Actif', TabIndex: 1 } },
        { kind: 'subform', name: 'Sous', left: 100, top: 1000, width: 6000, height: 1600, props: { SourceObject: 'SousCmd', LinkMasterFields: 'N', LinkChildFields: 'Client', TabIndex: 2 } }] },
      { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
  const path = await seedBase('tri-form-sub', async (db) => {
    createTable(db, cl); createTable(db, cm);
    for (const [Nom, Actif] of [['Dupont', true], ['Durand', false], ['Martin', true]] as const) await insertRow(db, cl, { Nom, Actif }, en);
    for (const [Client, Montant] of [[1, 50], [1, 200], [2, 30]] as const) await insertRow(db, cm, { Client, Montant }, en);
    seedForm(db, 'SousCmd', sub); seedForm(db, 'Principal', main);
  });
  const { app, page } = await launchApp({ args: [path] });
  try {
    await page.getByTestId('nav-item-form-Principal').dblclick();
    await expect(page.getByTestId('nav-record-count').last()).toHaveText('3');
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-byForm').click();
    await expect(page.getByTestId('nav-record-count')).toHaveCount(0);          // no record bar
    await page.getByTestId('ff-ctl-Actif').click();                              // any -> Yes
    await page.getByTestId('ff-apply').click();
    await expect(page.getByTestId('nav-record-count').last()).toHaveText('2');          // Dupont, Martin
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-byForm').click();
    await page.getByTestId('ff-ctl-Actif').click();                              // Yes -> No
    await page.getByTestId('ff-ctl-Actif').click();                              // No -> any
    await page.getByTestId('ff-sub-Montant').fill('>100');                       // the subform, in its place
    await page.getByTestId('ff-apply').click();
    await expect(page.getByTestId('nav-record-count').last()).toHaveText('1');          // the clients that have an order over 100
  } finally { await app.close(); }
});

test('Filter By Form in a form: the pages of a tab control, a Lookup field by its shown text, the subform criteria back when it is opened again', async () => {
  test.setTimeout(120_000);
  const cl = t('Clients', [f('N', 'autoNumber'), f('Nom', 'shortText'), f('Ville', 'shortText')]);
  const cm = t('Commandes', [f('N', 'autoNumber'), f('Client', 'number', { numberSize: 'longInteger', lookup: { kind: 'table', table: 'Clients', boundField: 'N', displayFields: ['Nom'], limitToList: false } }), f('Montant', 'number', { numberSize: 'longInteger' })]);
  const sub: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Commandes' }, props: { Width: 4000, DefaultView: 'datasheet' },
    sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 400, props: {}, controls: [box('Montant', 20, 0)] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
  const tabs: ControlDef = { kind: 'tabControl', name: 'Onglets', left: 100, top: 100, width: 6000, height: 2800, props: { Pages: ['Identite', 'Details'], TabIndex: 0 }, children: [
    { ...box('Nom', 400, 1), props: { ControlSource: 'Nom', PageIndex: 0, TabIndex: 1 } }, { ...box('Ville', 400, 2), props: { ControlSource: 'Ville', PageIndex: 1, TabIndex: 2 } }] };
  const main: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
    sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
      { kind: 'detail', height: 4800, props: {}, controls: [tabs, { kind: 'subform', name: 'Sous', left: 100, top: 3100, width: 6000, height: 1400, props: { SourceObject: 'SousCmd', LinkMasterFields: 'N', LinkChildFields: 'Client', TabIndex: 3 } },
        { kind: 'textBox', name: 'Libre', left: 7000, top: 100, width: 1500, height: 340, props: { TabIndex: 4 } }] },
      { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
  const cmdForm: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Commandes' }, props: { Width: 6000 },
    sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 1200, props: {}, controls: [box('Client', 100, 0)] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
  const path = await seedBase('tri-form-tabs', async (db) => {
    createTable(db, cl); createTable(db, cm);
    for (const [Nom, Ville] of [['Dupont', 'Lyon'], ['Durand', 'Paris'], ['Martin', 'Lyon']] as const) await insertRow(db, cl, { Nom, Ville }, en);
    for (const [Client, Montant] of [[1, 50], [1, 200], [2, 30]] as const) await insertRow(db, cm, { Client, Montant }, en);
    seedForm(db, 'SousCmd', sub); seedForm(db, 'Principal', main); seedForm(db, 'Cmd', cmdForm);
  });
  const { app, page } = await launchApp({ args: [path] });
  try {
    await page.getByTestId('nav-item-form-Principal').dblclick();
    await expect(page.getByTestId('nav-record-count').last()).toHaveText('3');
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-byForm').click();
    await expect(page.getByTestId('ff-ctl-Nom')).toBeVisible();                   // the first page of the tab control, its strip working
    await expect(page.getByTestId('ff-ctl-Libre')).toBeDisabled();                // an unbound control: drawn, disabled
    await page.getByTestId('ff-page-Onglets-1').click();
    await page.getByTestId('ff-ctl-Ville').fill('Lyon');
    await page.getByTestId('ff-sub-Montant').fill('>100');
    await page.getByTestId('ff-apply').click();
    await expect(page.getByTestId('nav-record-count').last()).toHaveText('1');   // Lyon and an order over 100: Dupont
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-byForm').click();
    await expect(page.getByTestId('ff-sub-Montant')).toHaveValue('>100');         // the subform's criteria come back
    await page.getByTestId('ff-cancel').click();
    // a Lookup field: the shown text picks the stored value
    await page.getByTestId('nav-item-form-Cmd').dblclick();
    await page.getByTestId('cmd-filterAdvanced').click();
    await page.getByTestId('filter-menu-byForm').click();
    await page.getByTestId('ff-ctl-Client').fill('Durand');
    await page.getByTestId('ff-apply').click();
    await expect(page.getByTestId('nav-record-count').last()).toHaveText('1');   // the order of client 2
  } finally { await app.close(); }
});
