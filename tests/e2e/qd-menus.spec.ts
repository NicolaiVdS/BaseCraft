import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, openDbOptions, seedSalesE2E, editorText } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FR = { BASECRAFT_REGION: 'fr-FR' };
const SHOTS = join('test-results', 'qd-menus');
const label = (key: string) => fr.query.ctx[key].replace('&', '');
const doc = (page: Page) => page.locator('section[role=tabpanel]:not([hidden])');
const menu = (page: Page, kind: string) => page.getByTestId(`qd-menu-${kind}`);
const item = (page: Page, kind: string, id: string) => page.getByTestId(`qd-menu-${kind}-${id}`);

/** A new query with Clients and Commandes shown (and their relation's join). */
async function newQuery(page: Page) {
  await page.getByTestId('ribbon-tab-create').click();
  await page.getByTestId('cmd-createQueryDesign').click();
  await page.getByTestId('show-table-Clients').check();
  await page.getByTestId('show-table-Commandes').check();
  await page.getByTestId('show-table-add').click();
  await page.getByTestId('show-table-close').click();
  await expect(doc(page).getByTestId('qbe-join-0')).toBeVisible();
}
const width = (page: Page, alias: string) => doc(page).getByTestId(`qbe-box-${alias}`).evaluate((e) => (e as HTMLElement).offsetWidth);
const height = (page: Page, alias: string) => doc(page).getByTestId(`qbe-box-${alias}`).evaluate((e) => (e as HTMLElement).offsetHeight);

test('Query Design field list menu: items, Open, Design View, Fit to Contents, Remove Table, Properties (Alias)', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qdm-list')], env: FR });
  try {
    await newQuery(page);
    await doc(page).getByTestId('qbe-box-Clients').locator('.rel-box-head').click({ button: 'right' });
    await expect(menu(page, 'list')).toBeVisible();
    // Access's items and keys (measured on its CommandBars), with the underlined access key
    for (const id of ['open', 'design', 'fit', 'remove', 'props']) await expect(item(page, 'list', id)).toHaveText(label(id));
    await expect(item(page, 'list', 'design').locator('u')).toHaveText('M');
    await expect(item(page, 'list', 'fit').locator('u')).toHaveText('u');
    await expect(menu(page, 'list').locator('[role=separator]')).toHaveCount(1);
    await page.screenshot({ path: join(SHOTS, 'field-list-menu-fr.png'), clip: await (async () => {
      const b = (await menu(page, 'list').boundingBox())!;
      return { x: Math.max(0, b.x - 120), y: Math.max(0, b.y - 60), width: b.width + 200, height: b.height + 120 };
    })() });
    await page.keyboard.press('Escape');
    await expect(menu(page, 'list')).toHaveCount(0);

    // Fit to Contents: Clients (short names) narrows; Commandes' box follows its own fields
    const before = await width(page, 'Clients');
    await doc(page).getByTestId('qbe-box-Clients').locator('.rel-box-head').click({ button: 'right' });
    await page.keyboard.press('u'); // the access key
    await expect.poll(() => width(page, 'Clients')).not.toBe(before);
    expect(await width(page, 'Commandes')).toBe(before);
    const fitted = await width(page, 'Clients');

    // Open: the table's datasheet; Design View: its design
    await doc(page).getByTestId('qbe-box-Commandes').locator('.rel-box-head').click({ button: 'right' });
    await item(page, 'list', 'open').click();
    await expect(page.getByTestId('doc-tab-Commandes')).toBeVisible();
    await expect(doc(page).getByTestId('nav-record-count')).toBeVisible();
    await page.getByTestId('doc-tab-query-Requête1').click();
    await doc(page).getByTestId('qbe-box-Commandes').locator('.rel-box-head').click({ button: 'right' });
    await item(page, 'list', 'design').click();
    await expect(page.getByTestId('ribbon-tab-design')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('doc-tab-query-Requête1').click();

    // Properties: Alias editable (the SQL follows), Source read-only
    await doc(page).getByTestId('qbe-field-Clients-Nom').dblclick();
    await doc(page).getByTestId('qbe-box-Clients').locator('.rel-box-head').click({ button: 'right' });
    await item(page, 'list', 'props').click();
    await expect(page.getByTestId('list-props-source')).toHaveValue('Clients');
    await expect(page.getByTestId('list-props-source')).toHaveJSProperty('readOnly', true);
    await expect(page.getByTestId('list-props-alias')).toHaveValue('Clients');
    await page.getByTestId('list-props-alias').fill('Cli');
    await page.getByTestId('list-props-alias').press('Enter');
    await expect(doc(page).getByTestId('qbe-box-Cli')).toBeVisible();
    expect(await width(page, 'Cli')).toBe(fitted); // the fitted size follows the rename
    await expect(doc(page).getByTestId('qbe-cell-table-0')).toHaveValue('Cli');
    await expect(doc(page).getByTestId('qbe-join-0')).toBeVisible();
    await page.getByTestId('cmd-viewSql').click();
    await expect.poll(() => editorText(doc(page).locator('.qd-sql-edit'))).toMatch(/\[Clients\] AS \[Cli\]/);
    await expect.poll(() => editorText(doc(page).locator('.qd-sql-edit'))).toMatch(/\[Cli\]\.\[Nom\]/);
    await page.getByTestId('status-view-design').click();

    // Remove Table: its joins and columns go with it
    await doc(page).getByTestId('qbe-box-Commandes').locator('.rel-box-head').click({ button: 'right' });
    await item(page, 'list', 'remove').click();
    await expect(doc(page).getByTestId('qbe-box-Commandes')).toHaveCount(0);
    await expect(doc(page).getByTestId('qbe-join-0')).toHaveCount(0);
    await expect(doc(page).getByTestId('qbe-cell-field-0')).toHaveValue('Nom'); // Cli's column stays
    // Shift+F10 on the focused box opens its menu
    await doc(page).getByTestId('qbe-box-Cli').focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu(page, 'list')).toBeVisible();
    await page.keyboard.press('Escape');
    // the grid of a column of a removed table: removing Cli takes its column
    await doc(page).getByTestId('qbe-box-Cli').locator('.rel-box-head').click({ button: 'right' });
    await item(page, 'list', 'remove').click();
    await expect(doc(page).getByTestId('qbe-cell-field-0')).toHaveValue('');
  } finally { await app.close(); }
});

test('Query Design: the field list of a query source opens the query and fits', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qdm-fit')], env: FR });
  try {
    await page.getByTestId('ribbon-tab-create').click();
    await page.getByTestId('cmd-createQueryDesign').click();
    await page.getByTestId('show-table-tab-queries').click();
    await page.getByTestId('show-table-QVentes').check();
    await page.getByTestId('show-table-add').click();
    await page.getByTestId('show-table-close').click();
    const box = doc(page).getByTestId('qbe-box-QVentes');
    await expect(box).toBeVisible();
    await box.locator('.rel-box-head').click({ button: 'right' });
    await item(page, 'list', 'open').click(); // a query source: Open runs the query
    await expect(page.getByTestId('doc-tab-query-QVentes')).toBeVisible();
    await expect(doc(page).getByTestId('nav-record-count')).toBeVisible();
    await page.getByTestId('doc-tab-query-Requête1').click();
    const w = await width(page, 'QVentes');
    await box.locator('.rel-box-head').click({ button: 'right' });
    await item(page, 'list', 'fit').click();
    await expect.poll(() => width(page, 'QVentes')).not.toBe(w);
  } finally { await app.close(); }
});

test('Query Design upper pane menu: Access\'s items, Query Type, SQL, Datasheet, Properties, Relationships, Close', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qdm-pane')], env: FR });
  try {
    await newQuery(page);
    const pane = doc(page).getByTestId('qbe-pane');
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await expect(menu(page, 'pane')).toBeVisible();
    for (const id of ['sql', 'sheet', 'showTable', 'params', 'qtype', 'spec', 'rel', 'props', 'close']) await expect(item(page, 'pane', id)).toHaveText(label(id));
    await expect(menu(page, 'pane').locator('[role=separator]')).toHaveCount(5);
    await expect(item(page, 'pane', 'rel').locator('u')).toHaveText('e'); // as Access's CommandBars have it
    await page.keyboard.press('Escape');
    // SQL View and back (a query needs a field to be written as SQL)
    await doc(page).getByTestId('qbe-field-Clients-Nom').dblclick();
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'sql').click();
    await expect(doc(page).locator('.qd-sql-edit')).toBeVisible();
    await page.getByTestId('status-view-design').click();
    // Query Type > Update
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'qtype').hover();
    const sub = page.getByTestId('qd-menu-pane-qtype-menu');
    await expect(sub.getByRole('menuitemradio')).toHaveCount(6);
    await expect(page.getByTestId('qd-menu-pane-qtype-sel')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('qd-menu-pane-qtype-upd').click();
    await expect(page.getByTestId('cmd-updateQuery')).toHaveAttribute('aria-pressed', 'true');
    // Specific SQL: Data Definition is off
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'spec').hover();
    await expect(page.getByTestId('qd-menu-pane-spec-dd')).toBeDisabled();
    await page.keyboard.press('Escape');
    // Parameters, Show Table, Properties
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'params').click();
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'showTable').click();
    await expect(page.getByTestId('show-table')).toBeVisible();
    await page.getByTestId('show-table-close').click();
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'props').click();
    await expect(page.getByTestId('query-props')).toBeVisible();
    // Relationships opens its window
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'rel').click();
    await expect(page.getByTestId('doc-tab-window-relations')).toBeVisible();
    await page.getByTestId('doc-tab-query-Requête1').click();
    // Close: the query is new, so it asks
    await pane.click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'close').click();
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal-btn-no').click();
    await expect(page.getByTestId('doc-tab-query-Requête1')).toHaveCount(0);
  } finally { await app.close(); }
});

test('Query Design pane menu: Datasheet View runs the query', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qdm-sheet')], env: FR });
  try {
    await newQuery(page);
    await doc(page).getByTestId('qbe-field-Clients-Nom').dblclick();
    await doc(page).getByTestId('qbe-pane').click({ button: 'right', position: { x: 4, y: 4 } });
    await item(page, 'pane', 'sheet').click();
    await expect(doc(page).getByTestId('nav-record-count')).toBeVisible();
  } finally { await app.close(); }
});

test('Query Design join line menu: Join Properties and Delete', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qdm-join')], env: FR });
  try {
    await newQuery(page);
    const join = doc(page).getByTestId('qbe-join-0');
    await join.locator('.rline-hit').click({ button: 'right' });
    await expect(menu(page, 'join')).toBeVisible();
    await expect(item(page, 'join', 'joinProps')).toHaveText(label('joinProps'));
    await expect(item(page, 'join', 'joinDel')).toHaveText(label('joinDel'));
    await item(page, 'join', 'joinProps').click();
    await expect(page.getByTestId('join-dialog')).toBeVisible();
    await page.getByTestId('join-ok').click();
    await join.focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu(page, 'join')).toBeVisible();
    await item(page, 'join', 'joinDel').click();
    await expect(doc(page).getByTestId('qbe-join-0')).toHaveCount(0);
  } finally { await app.close(); }
});

test('Query Design grid menu: Totals, Table Names, Copy, Paste, Cut, Zoom', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('qdm-grid')], env: FR });
  try {
    await newQuery(page);
    await doc(page).getByTestId('qbe-field-Clients-Nom').dblclick();
    const field = doc(page).getByTestId('qbe-cell-field-0');
    await field.click({ button: 'right' });
    for (const id of ['totals', 'names', 'cut', 'copy', 'paste', 'build', 'zoom', 'props']) await expect(item(page, 'grid', id)).toHaveText(label(id));
    await expect(menu(page, 'grid').locator('[role=separator]')).toHaveCount(3);
    // Totals: the row appears
    await expect(doc(page).getByTestId('qbe-cell-total-0')).toHaveCount(0);
    await item(page, 'grid', 'totals').click();
    await expect(doc(page).getByTestId('qbe-cell-total-0')).toBeVisible();
    // Table Names: on by default; the menu shows it checked, the click hides the row
    await expect(doc(page).getByTestId('qbe-cell-table-0')).toBeVisible();
    await field.click({ button: 'right' });
    await expect(item(page, 'grid', 'names')).toHaveAttribute('aria-checked', 'true');
    await expect(item(page, 'grid', 'totals')).toHaveAttribute('aria-checked', 'true');
    await item(page, 'grid', 'names').click();
    await expect(doc(page).getByTestId('qbe-cell-table-0')).toHaveCount(0);
    // Copy then Paste (into a criteria cell)
    await field.click({ button: 'right' });
    await item(page, 'grid', 'copy').click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Nom');
    const crit = doc(page).getByTestId('qbe-cell-criteria0-0');
    await crit.click({ button: 'right' });
    await item(page, 'grid', 'paste').click();
    await expect(crit).toHaveValue('Nom');
    await crit.press('Tab');
    // Cut empties the cell (nothing selected: the whole text goes)
    await crit.click({ button: 'right' });
    await item(page, 'grid', 'cut').click();
    await expect(crit).toHaveValue('');
    // Zoom: the cell's text in a box; OK writes it back
    await field.click({ button: 'right' });
    await item(page, 'grid', 'zoom').click();
    await expect(page.getByTestId('zoom-box-text')).toHaveValue('Nom');
    await page.getByTestId('zoom-box-text').fill('Prénom');
    await page.getByTestId('zoom-ok').click();
    await expect(field).toHaveValue('Prénom');
    // Properties: the query's sheet
    await field.click({ button: 'right' });
    await item(page, 'grid', 'props').click();
    await expect(page.getByTestId('query-props')).toBeVisible();
    // Shift+F10 in a cell
    await field.focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu(page, 'grid')).toBeVisible();
  } finally { await app.close(); }
});

test('Query Design: Use Shortcut Menus off gives no menu', async () => {
  const path = seedSalesE2E('qdm-off');
  let r = await launchApp({ args: [path], env: FR });
  const userDataDir = r.userDataDir;
  try {
    await r.page.getByTestId('ribbon-tab-file').click();
    await openDbOptions(r.page);
    await r.page.getByTestId('opt-db-statusbar').uncheck();   // what the second opening shows when the base's options are applied
    await r.page.getByTestId('opt-db-shortcutmenus').uncheck();
    await expect.poll(() => r.page.evaluate(() => (window as unknown as { basecraft: { base: { startup(): Promise<{ shortcutMenus: boolean; statusBar: boolean }> } } }).basecraft.base.startup())).toMatchObject({ shortcutMenus: false, statusBar: false });
  } finally { await r.app.close(); }
  r = await launchApp({ args: [path], env: FR, userDataDir });
  try {
    await expect(r.page.getByTestId('nav-item-Clients')).toBeVisible();
    await expect(r.page.getByTestId('status-mode')).toHaveCount(0);   // the options apply a moment after the base shows (the Shift key may still bypass them)
    await newQuery(r.page);
    await doc(r.page).getByTestId('qbe-box-Clients').locator('.rel-box-head').click({ button: 'right' });
    await doc(r.page).getByTestId('qbe-pane').click({ button: 'right', position: { x: 4, y: 4 } });
    await expect(r.page.locator('[data-testid^="qd-menu-"]')).toHaveCount(0);
  } finally { await r.app.close(); }
});
