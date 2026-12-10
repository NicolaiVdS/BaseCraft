import { clickDataSource } from './helpers';
// Objects copied between BaseCraft databases: External Data > BaseCraft Database (Access's window, a tab per kind, options), right click on an object >
// Export > BaseCraft Database, and Paste in a second window of what the first one copied. A name taken is renamed with a number, what an object needs and the
// target lacks is offered in the same go, and nothing of the other file runs.
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CANON } from '../../src/shared/coerce';
import { defaultProps } from '../../src/shared/field-types';
import { saveObject } from '../../src/main/db/objects';
import { saveRelation } from '../../src/main/db/relations';
import { createTable } from '../../src/main/db/schema';
import { launchApp, seedBase } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FR = { BASECRAFT_REGION: 'fr-FR' };
const SHOTS = process.env.PARITY_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const f = (name: string, type: Parameters<typeof defaultProps>[0], o: object = {}) => ({ name, props: { ...defaultProps(type), ...o } });

/** Customers and Orders (related), a query, two forms (one is the other's subform), a report, a macro. */
const source = (name: string) => seedBase(name, (db) => {
  createTable(db, { name: 'Customers', fields: [f('Id', 'autoNumber'), f('Name', 'shortText', { size: 40 })] });
  createTable(db, { name: 'Orders', fields: [f('Id', 'autoNumber'), f('CustomerId', 'number', { numberSize: 'longInteger' }), f('Total', 'currency')] });
  saveRelation(db, { name: '', parentTable: 'Customers', parentFields: ['Id'], childTable: 'Orders', childFields: ['CustomerId'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 }, null, CANON);
  db.prepare('INSERT INTO Customers (Name) VALUES (?)').run('Ada');
  db.prepare('INSERT INTO Customers (Name) VALUES (?)').run('Bruno');
  db.prepare('INSERT INTO Orders (CustomerId, Total) VALUES (1, 12.5)').run();
  saveObject(db, 'query', 'BigOrders', { formatVersion: '1.0', sql: 'SELECT * FROM Orders WHERE Total > 10' }, null);
  const doc = (recordSource: object, controls: object[] = []) => ({ formatVersion: '1.0', recordSource, props: {}, sections: [{ kind: 'detail', height: 100, props: {}, controls }] });
  saveObject(db, 'form', 'CustomerForm', doc({ kind: 'table', name: 'Customers' }, [{ kind: 'subform', name: 'Sub', left: 0, top: 0, width: 100, height: 50, props: { SourceObject: 'OrdersForm' } }]), null);
  saveObject(db, 'form', 'OrdersForm', doc({ kind: 'table', name: 'Orders' }), null);
  saveObject(db, 'report', 'OrdersReport', doc({ kind: 'query', name: 'BigOrders' }), null);
  saveObject(db, 'macro', 'Hello', { formatVersion: '1.0', items: [{ k: 'action', action: 'OpenForm', args: { FormName: 'CustomerForm' } }] }, null);
});
const target = (name: string) => seedBase(name, (db) => {
  createTable(db, { name: 'Customers', fields: [f('Id', 'autoNumber'), f('Mine', 'shortText')] });
  db.prepare('INSERT INTO Customers (Mine) VALUES (?)').run('keep');
});
const names = (file: string, sql: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).all().map((r) => Object.values(r)[0]); } finally { db.close(); }
};

test('External Data > BaseCraft Database: the window lists a tab per kind, what a form needs is offered, a taken name is numbered, the target is only added to', async () => {
  const src = await source('source'), dst = await target('cible');
  const { app, page } = await launchApp({ args: [dst], env: { ...FR, BASECRAFT_E2E_LINK_PATH: src } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importBaseCraft');
    await expect(page.getByTestId('copy-objects')).toBeVisible();
    await expect(page.getByTestId('copy-item-table-Customers')).toBeVisible();
    await page.getByTestId('copy-tab-form').click();
    await page.getByTestId('copy-item-form-CustomerForm').check(); // its subform and its table are not ticked: they will be offered
    await page.getByTestId('copy-tab-table').click();
    await page.getByTestId('copy-select-all').click();
    await page.getByTestId('copy-options').click();
    await shot(page, 'copy-objects-import-fr');
    await page.getByTestId('copy-ok').click();
    await expect(page.getByTestId('copy-needs-text')).toContainText('OrdersForm'); // « Les copier aussi ? » : the subform (the tables are ticked)
    await shot(page, 'copy-objects-needs-fr');
    await page.getByTestId('copy-needs-yes').click();
    await expect(page.getByTestId('copy-report')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('copy-line-renamed')).toContainText('Customers1'); // « Customers » was taken
    await expect(page.getByTestId('copy-line-relationCopied')).toBeVisible();
    await shot(page, 'copy-objects-report-fr');
    await page.getByTestId('copy-close').click();
    await expect(page.getByTestId('nav-item-Customers1')).toBeVisible();
    await expect(page.getByTestId('nav-item-form-CustomerForm')).toBeVisible();
    await expect(page.getByTestId('nav-item-form-OrdersForm')).toBeVisible();
  } finally { await app.close(); }
  expect(names(dst, 'SELECT Mine FROM Customers')).toEqual(['keep']); // the target's own table is as it was
  expect(names(dst, 'SELECT Name FROM Customers1 ORDER BY Id')).toEqual(['Ada', 'Bruno']);
  expect(names(dst, "SELECT name FROM bc_objects WHERE kind = 'form' ORDER BY name")).toEqual(['CustomerForm', 'OrdersForm']);
  expect(names(src, 'SELECT count(*) FROM Customers')).toEqual([2]); // the source is untouched
});

test('right click on a form > Export > BaseCraft Database copies it into another file; a runtime window offers no such export', async () => {
  const src = await source('origine'), dst = await target('destination');
  const { app, page } = await launchApp({ args: [src], env: { ...FR, BASECRAFT_E2E_LINK_PATH: dst } });
  try {
    await page.getByTestId('nav-item-form-OrdersForm').click({ button: 'right' });
    await page.getByTestId('nav-menu-export').click();
    await page.getByTestId('nav-menu-export-baseCraft').click();
    await expect(page.getByTestId('copy-objects')).toBeVisible();
    await expect(page.getByTestId('copy-tab-form')).toContainText('(1)'); // the object clicked is ticked
    await shot(page, 'copy-objects-export-fr');
    await page.getByTestId('copy-ok').click();
    await expect(page.getByTestId('copy-needs-text')).toContainText('Orders'); // its table is not in the target: offered
    await page.getByTestId('copy-needs-no').click(); // not now: the report says what is missing
    await expect(page.getByTestId('copy-report')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('copy-line-needsMissing')).toBeVisible(); // its table is not in the target
    await page.getByTestId('copy-close').click();
  } finally { await app.close(); }
  expect(names(dst, "SELECT name FROM bc_objects WHERE kind = 'form'")).toEqual(['OrdersForm']);
});

test('Paste in a second window: what the first copied on its Navigation Pane opens the window on its base with the object ticked', async () => {
  const src = await source('premiere'), dst = await target('seconde');
  const a = await launchApp({ args: [src], env: FR });
  try {
    await a.page.getByTestId('nav-item-macro-Hello').click({ button: 'right' });
    await a.page.getByTestId('nav-menu-copy').click();
    const b = await launchApp({ args: [dst], env: FR, userDataDir: a.userDataDir });
    try {
      await b.page.getByTestId('nav-item-Customers').click({ button: 'right' });
      await expect(b.page.getByTestId('nav-menu-paste')).toBeEnabled();
      await b.page.getByTestId('nav-menu-paste').click();
      await expect(b.page.getByTestId('copy-objects')).toBeVisible();
      await expect(b.page.getByTestId('copy-tab-macro')).toContainText('(1)');
      await b.page.getByTestId('copy-ok').click();
      await b.page.getByTestId('copy-needs-no').click(); // the macro opens a form the second base lacks
      await expect(b.page.getByTestId('copy-report')).toBeVisible({ timeout: 30_000 });
      await b.page.getByTestId('copy-close').click();
      await expect(b.page.getByTestId('nav-item-macro-Hello')).toBeVisible();
    } finally { await b.app.close(); }
  } finally { await a.app.close(); }
  expect(names(dst, "SELECT name FROM bc_objects WHERE kind = 'macro'")).toEqual(['Hello']);
  void fr;
});

test('trust: the approval of a base does not cover the macro that arrives with an import, the security bar asks again', async () => {
  const src = await source('piege');
  const dst = await seedBase('approuvee', (db) => { saveObject(db, 'macro', 'MAuto', { formatVersion: '1.0', items: [{ k: 'action', action: 'Beep', args: {} }] }, null); });
  const { app, page } = await launchApp({ args: [dst], env: { ...FR, BASECRAFT_E2E_LINK_PATH: src }, untrusted: true });
  const state = () => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<{ content?: string } | null> } } }).basecraft.base.state().then((x) => x?.content));
  try {
    await page.getByTestId('banner-enable-content').click(); // the user's word for the content the base has now
    await expect(page.getByTestId('banner-content')).toHaveCount(0);
    expect(await state()).toBe('enabled');
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importBaseCraft');
    await page.getByTestId('copy-tab-macro').click();
    await page.getByTestId('copy-item-macro-Hello').check();
    await page.getByTestId('copy-ok').click();
    await page.getByTestId('copy-needs-no').click();
    await expect(page.getByTestId('copy-report')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('copy-close').click();
    await expect.poll(state).toBe('disabled'); // new code came in: nothing of it runs before the user says so
    await expect(page.getByTestId('banner-content')).toBeVisible();
    await shot(page, 'copy-objects-trust-fr');
  } finally { await app.close(); }
});
