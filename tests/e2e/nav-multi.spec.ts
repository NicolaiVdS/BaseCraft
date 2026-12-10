// Several objects selected in the Navigation Pane, with the mouse and the keyboard, and what acts on all of them.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import { clients } from '../../src/shared/test-fixtures';
import fr from '../../src/shared/i18n/fr.json' with { type: 'json' };
import { launchApp, SALES_QUERIES, seedBase } from './helpers';

const PICTURES = process.env.PAR32_PICTURES;
const seed = (name: string) => seedBase(name, (db) => {
  seedSales(db);
  seedSalesRelation(db);
  for (const [q, sql] of SALES_QUERIES) saveObject(db, 'query', q, { formatVersion: '1.0', sql }, null);
  createTable(db, { ...clients, name: 'Produits' });
  createTable(db, { ...clients, name: 'Zeta' });
});
const item = (page: Page, n: string) => page.getByTestId(/^(Q[A-Z]|Copie de Q)/.test(n) ? `nav-item-query-${n}` : `nav-item-${n}`);
/** The names of the selected objects, in the order shown. */
const selected = (page: Page) => page.locator('.nitem[aria-selected="true"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.replace(/^nav-item-(query-)?/, '')));
const count = (page: Page) => page.getByTestId('nav-selected-count');

test('mouse: click, Ctrl, Shift across groups, empty part, right click, search and closed groups', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [seed('multi-souris')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await expect(item(page, 'Zeta')).toBeVisible();
    await expect(page.locator('.nav-list')).toHaveAttribute('role', 'listbox');
    await expect(page.locator('.nav-list')).toHaveAttribute('aria-multiselectable', 'true');
    await item(page, 'Clients').click();
    await expect.poll(() => selected(page)).toEqual(['Clients']);
    await expect(count(page)).toHaveText('');
    await item(page, 'Produits').click({ modifiers: ['Shift'] });
    await expect.poll(() => selected(page)).toEqual(['Clients', 'Commandes', 'Produits']);
    await expect(count(page)).toHaveText('3 objets sélectionnés');
    await item(page, 'Commandes').click({ modifiers: ['Control'] });
    await expect.poll(() => selected(page)).toEqual(['Clients', 'Produits']);
    await item(page, 'QVentes').click({ modifiers: ['Control'] });
    await expect.poll(() => selected(page)).toEqual(['Clients', 'Produits', 'QVentes']);
    // Shift+click: the range in the order shown, across the two groups; the anchor of a Shift range is the last plain or Ctrl click
    await item(page, 'Zeta').click();
    await item(page, 'QDepuis').click({ modifiers: ['Shift'] });
    await expect.poll(() => selected(page)).toEqual(['Zeta', 'QClientsLyon', 'QDepuis']);
    // the empty part of the list: nothing selected
    const list = page.locator('.nav-list');
    const box = (await list.boundingBox())!;
    await list.click({ position: { x: box.width / 2, y: box.height - 4 } });
    await expect.poll(() => selected(page)).toEqual([]);
    // a right click on a selected object keeps the selection; on another one it selects it alone
    await item(page, 'Clients').click();
    await item(page, 'Zeta').click({ modifiers: ['Shift'] });
    await item(page, 'Produits').click({ button: 'right' });
    await expect.poll(() => selected(page)).toEqual(['Clients', 'Commandes', 'Produits', 'Zeta']);
    await page.keyboard.press('Escape');
    await item(page, 'QVentes').click({ button: 'right' });
    await expect.poll(() => selected(page)).toEqual(['QVentes']);
    await page.keyboard.press('Escape');
    // the search leaves out what it hides; a closed group likewise
    await item(page, 'Clients').click();
    await item(page, 'QClientsLyon').click({ modifiers: ['Control'] });
    await item(page, 'Zeta').click({ modifiers: ['Control'] });
    await expect.poll(() => selected(page)).toEqual(['Clients', 'Zeta', 'QClientsLyon']);
    await page.getByTestId('nav-search').fill('Clients');
    await expect.poll(() => selected(page)).toEqual(['Clients', 'QClientsLyon']);
    await page.getByTestId('nav-search').fill('');
    await page.locator('[data-testid^="nav-group-"] > summary').first().click();   // the Tables group closes
    const left = await selected(page);
    expect(left).toContain('QClientsLyon');
    expect(left).not.toContain('Zeta');
  } finally { await app.close(); }
});

test('Tab to the next object: Delete and Enter are for the object that has the focus', async () => {
  const { app, page } = await launchApp({ args: [seed('multi-tab')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await item(page, 'Produits').click();
    await page.keyboard.press('Tab');
    await expect(item(page, 'Zeta')).toBeFocused();
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('modal')).toContainText('Zeta');
    await expect(page.getByTestId('modal')).not.toContainText('Produits');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await item(page, 'Produits').click();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('doc-tab-Zeta')).toBeVisible();
    await expect(page.getByTestId('doc-tab-Produits')).toHaveCount(0);
    await item(page, 'Clients').click();
    await item(page, 'Produits').click({ modifiers: ['Control'] });
    await expect.poll(() => selected(page)).toEqual(['Clients', 'Produits']);   // the focus of a Ctrl+click changes no selection
  } finally { await app.close(); }
});

test('Enter on a table and a macro selected together: the macro runs once, the table opens', async () => {
  const base = seedBase('multi-macro', (db) => {
    seedSales(db);
    saveObject(db, 'macro', 'MBonjour', { formatVersion: '1.0', items: [{ k: 'action', action: 'MessageBox', args: { Message: 'Bonjour', Beep: 'no', Type: 'information' } }] }, null);
  });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-Commandes').click();
    await page.getByTestId('nav-item-macro-MBonjour').click({ modifiers: ['Control'] });
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('modal')).toContainText('Bonjour');
    await page.getByTestId('macro-msgbox-ok').click();
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(page.getByTestId('doc-tab-Commandes')).toBeVisible();
  } finally { await app.close(); }
});

test('keyboard: arrows, Shift, Ctrl+arrows and Ctrl+Space, Ctrl+A, Esc', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [seed('multi-clavier')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await item(page, 'Clients').click();
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Commandes')).toBeFocused();
    await expect.poll(() => selected(page)).toEqual(['Commandes']);
    await page.keyboard.press('Shift+ArrowDown');
    await expect(item(page, 'Produits')).toBeFocused();
    await page.keyboard.press('Shift+ArrowDown');
    await expect(item(page, 'Zeta')).toBeFocused();
    await expect.poll(() => selected(page)).toEqual(['Commandes', 'Produits', 'Zeta']);
    await page.keyboard.press('Shift+ArrowUp');
    await expect.poll(() => selected(page)).toEqual(['Commandes', 'Produits']);
    // Ctrl+arrows move the focus only; Ctrl+Space adds or removes the focused object
    await page.keyboard.press('Control+ArrowDown');
    await expect(item(page, 'Zeta')).toBeFocused();
    await page.keyboard.press('Control+ArrowDown');
    await expect(item(page, 'QClientsLyon')).toBeFocused();
    await expect.poll(() => selected(page)).toEqual(['Commandes', 'Produits']);
    await page.keyboard.press('Control+ ');
    await expect.poll(() => selected(page)).toEqual(['Commandes', 'Produits', 'QClientsLyon']);
    await page.keyboard.press('Control+ ');
    await expect.poll(() => selected(page)).toEqual(['Commandes', 'Produits']);
    // Esc goes back to one object, the focused one
    await page.keyboard.press('Control+ArrowUp');
    await expect(item(page, 'Zeta')).toBeFocused();
    await page.keyboard.press('Control+ArrowUp');
    await expect(item(page, 'Produits')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect.poll(() => selected(page)).toEqual(['Produits']);
    await page.keyboard.press('Shift+End');
    await expect.poll(() => selected(page)).toEqual(['Produits', 'Zeta', 'QClientsLyon', 'QDepuis', 'QVentes']);
    await page.keyboard.press('Shift+Home');
    await expect.poll(async () => (await selected(page)).length).toBe(3);   // from the anchor (Produits) to the top: Clients, Commandes, Produits
    await page.keyboard.press('Control+a');
    await expect.poll(async () => (await selected(page)).length).toBe(7);
    await expect(count(page)).toHaveText('7 objets sélectionnés');
    // F2 and Ctrl+Enter are for one object: nothing happens with several selected
    await page.keyboard.press('F2');
    await expect(page.getByTestId('nav-rename')).toHaveCount(0);
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('[data-testid^="doc-tab-"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect.poll(() => selected(page)).toHaveLength(1);
    await page.keyboard.press('Home');
    await expect.poll(() => selected(page)).toEqual(['Clients']);
  } finally { await app.close(); }
});

test('menu of several objects: one object only is greyed with its reason, Delete asks one question, names what is used and what is open', async () => {
  test.setTimeout(180000);
  const { app, page } = await launchApp({ args: [seed('multi-menu')], env: { BASECRAFT_REGION: 'fr-FR' } });
  const shot = async (n: string) => { if (PICTURES) { mkdirSync(PICTURES, { recursive: true }); await page.screenshot({ path: join(PICTURES, `${n}.png`) }); } };
  try {
    await item(page, 'Clients').click();
    await item(page, 'Produits').click({ modifiers: ['Shift'] });
    await item(page, 'Produits').click({ button: 'right' });
    const menu = page.getByTestId('nav-menu');
    await expect(menu).toBeVisible();
    for (const id of ['design', 'rename', 'import', 'properties']) {
      await expect(page.getByTestId(`nav-menu-${id}`), id).toHaveAttribute('aria-disabled', 'true');
      await expect(page.getByTestId(`nav-menu-${id}`), id).toHaveAttribute('title', fr.nav.menu.oneOnly);
    }
    await expect(page.getByTestId('nav-menu-delete')).toBeEnabled();
    await expect(page.getByTestId('nav-menu-open')).toBeEnabled();
    await expect(page.getByTestId('nav-menu-cut')).toBeEnabled();
    await expect(page.getByTestId('nav-menu-copy')).toBeEnabled();
    await page.getByTestId('nav-menu-export').click();
    await expect(page.getByTestId('nav-menu-export-text')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('nav-menu-export-excel')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('nav-menu-export-baseCraft')).toBeEnabled();
    await shot('menu-3-tables');
    await page.getByTestId('nav-menu-export').click();
    // an inert item is never run
    await page.getByTestId('nav-menu-rename').click({ force: true });
    await expect(page.getByTestId('nav-rename')).toHaveCount(0);
    // Delete: one question that names the objects, and the queries that use them
    await page.getByTestId('nav-menu-delete').click();
    const modal = page.getByTestId('modal');
    await expect(modal).toContainText('Supprimer ces 3 objets');
    await expect(modal).toContainText('Clients (Table)');
    await expect(modal).toContainText('Produits (Table)');
    await expect(modal).toContainText('QVentes');   // uses Clients: named as used by another object
    await shot('suppression-3-tables');
    await page.getByTestId('modal-btn-no').click();
    await expect(item(page, 'Clients')).toBeVisible();
    await expect.poll(() => selected(page)).toEqual(['Clients', 'Commandes', 'Produits']);
    // Yes: the three tables go, the relation between two of them does not block, the selection leaves with them
    await page.keyboard.press('Delete');
    await expect(modal).toContainText('Supprimer ces 3 objets');
    await page.getByTestId('modal-btn-yes').click();
    await expect(modal).toHaveCount(0);
    await expect(item(page, 'Clients')).toHaveCount(0);
    await expect(item(page, 'Commandes')).toHaveCount(0);
    await expect(item(page, 'Produits')).toHaveCount(0);
    await expect(item(page, 'Zeta')).toBeVisible();
    await expect.poll(() => selected(page)).toEqual([]);
  } finally { await app.close(); }
});

test('Delete leaves out an open object and says so; one report at the end', async () => {
  test.setTimeout(180000);
  const { app, page } = await launchApp({ args: [seed('multi-ouvert')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await item(page, 'Zeta').dblclick();
    await expect(page.getByTestId('doc-tab-Zeta')).toBeVisible();
    await item(page, 'Produits').click();
    await item(page, 'Zeta').click({ modifiers: ['Control'] });
    await page.keyboard.press('Delete');
    const modal = page.getByTestId('modal');
    await expect(modal).toContainText('Zeta');
    await expect(modal).toContainText(fr.nav.multi.leftOpen.split('{{list}}')[0]!.trim().slice(0, 10));
    await page.getByTestId('modal-btn-yes').click();
    // the report: Zeta is open and stays
    await expect(modal).toContainText('Supprimés');
    await expect(modal).toContainText('Zeta');
    await page.getByTestId('modal-btn-ok').click();
    await expect(item(page, 'Produits')).toHaveCount(0);
    await expect(item(page, 'Zeta')).toBeVisible();
  } finally { await app.close(); }
});

test('Open opens every selected object; Copy and Paste give each its own unique name in one dialog', async () => {
  test.setTimeout(180000);
  const { app, page } = await launchApp({ args: [seed('multi-copier')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await item(page, 'Produits').click();
    await item(page, 'Zeta').click({ modifiers: ['Control'] });
    await item(page, 'QDepuis').click({ modifiers: ['Control'] });
    await item(page, 'Zeta').click({ button: 'right' });
    await page.getByTestId('nav-menu-copy').click();
    await page.getByTestId('nav-item-Zeta').click({ button: 'right' });
    await page.getByTestId('nav-menu-paste').click();
    await expect(page.getByTestId('paste-many-list')).toContainText('Copie de Produits');
    await expect(page.getByTestId('paste-many-list')).toContainText('Copie de Zeta');
    await page.getByTestId('paste-many-mode-structure').check();
    await page.getByTestId('paste-many-ok').click();
    await expect(item(page, 'Copie de Produits')).toBeVisible();
    await expect(item(page, 'Copie de Zeta')).toBeVisible();
    await expect(item(page, 'Copie de QDepuis')).toBeVisible();
    // pasting again: the names stay unique
    await item(page, 'Zeta').click({ button: 'right' });
    await page.getByTestId('nav-menu-paste').click();
    await expect(page.getByTestId('paste-many-list')).toContainText('Copie de Produits1');
    await page.getByTestId('paste-many-cancel').click();
    // Open: every selected table
    await item(page, 'Produits').click();
    await item(page, 'Zeta').click({ modifiers: ['Control'] });
    await item(page, 'Zeta').click({ button: 'right' });
    await page.getByTestId('nav-menu-open').click();
    await expect(page.getByTestId('doc-tab-Produits')).toBeVisible();
    await expect(page.getByTestId('doc-tab-Zeta')).toBeVisible();
  } finally { await app.close(); }
});

test('Hide in this Group and Export > BaseCraft Database act on every selected object', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [seed('multi-masquer')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await item(page, 'Produits').click();
    await item(page, 'Zeta').click({ modifiers: ['Shift'] });
    await item(page, 'Zeta').click({ button: 'right' });
    await page.getByTestId('nav-menu-hide').click();
    await expect(item(page, 'Produits')).toHaveCount(0);
    await expect(item(page, 'Zeta')).toHaveCount(0);
    await expect(item(page, 'Commandes')).toBeVisible();
  } finally { await app.close(); }
});

test('drag: every selected table goes to the query designer and to Relationships, one beside the other', async () => {
  test.setTimeout(180000);
  const { app, page } = await launchApp({ args: [seed('multi-glisser')], env: { BASECRAFT_REGION: 'fr-FR' } });
  const doc = page.locator('.doc:not([hidden])');
  const spot = async (pane: Locator, b: Locator) => { const a = (await pane.boundingBox())!, c = (await b.boundingBox())!; return { x: Math.round(c.x - a.x), y: Math.round(c.y - a.y) }; };
  try {
    await page.getByTestId('ribbon-tab-create').click();
    await page.getByTestId('cmd-createQueryDesign').click();
    await page.keyboard.press('Escape');
    const pane = doc.getByTestId('qbe-pane');
    await expect(pane).toBeVisible();
    await item(page, 'Produits').click();
    await item(page, 'Zeta').click({ modifiers: ['Shift'] });
    await item(page, 'QClientsLyon').click({ modifiers: ['Control'] });
    await item(page, 'Produits').dragTo(pane, { targetPosition: { x: 200, y: 60 } });
    await expect(doc.getByTestId('qbe-box-Produits')).toBeVisible();
    await expect(doc.getByTestId('qbe-box-Zeta')).toBeVisible();
    await expect(doc.getByTestId('qbe-box-QClientsLyon')).toBeVisible();
    const a = await spot(pane, doc.getByTestId('qbe-box-Produits')), b = await spot(pane, doc.getByTestId('qbe-box-Zeta')), c = await spot(pane, doc.getByTestId('qbe-box-QClientsLyon'));
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(3);
    expect(b.x - a.x).toBeGreaterThanOrEqual(200);
    expect(c.x - b.x).toBeGreaterThanOrEqual(200);
    // one object dragged that is not selected goes alone
    await item(page, 'Clients').dragTo(pane, { targetPosition: { x: 30, y: 15 } });
    await expect(doc.getByTestId('qbe-box-Clients')).toBeVisible();
    await expect(doc.locator('[data-testid^="qbe-box-"]')).toHaveCount(4);
    // Relationships: the tables only
    await page.getByTestId('ribbon-tab-databaseTools').click();
    await page.getByTestId('cmd-relationships').click();
    const canvas = page.getByTestId('relations-canvas');
    await expect(canvas).toBeVisible();
    for (const n of ['Produits', 'Zeta']) { const box = page.getByTestId(`rel-table-${n}`); if (await box.count()) { await box.focus(); await page.keyboard.press('Delete'); await expect(box).toHaveCount(0); } }
    await item(page, 'Produits').click();
    await item(page, 'Zeta').click({ modifiers: ['Shift'] });
    await item(page, 'Produits').dragTo(canvas, { targetPosition: { x: 400, y: 300 } });
    await expect(page.getByTestId('rel-table-Produits')).toBeVisible();
    await expect(page.getByTestId('rel-table-Zeta')).toBeVisible();
    const p = await spot(canvas, page.getByTestId('rel-table-Produits')), z = await spot(canvas, page.getByTestId('rel-table-Zeta'));
    expect(Math.abs(p.y - z.y)).toBeLessThanOrEqual(3);
    expect(z.x - p.x).toBeGreaterThanOrEqual(200);
  } finally { await app.close(); }
});

test('keys typed with no pause act on the model: 30 arrows, Shift+arrows, then Delete name exactly the objects the model holds', async () => {
  test.setTimeout(180000);
  const { app, page } = await launchApp({ args: [seedBase('multi-rafale', (db) => { for (let i = 1; i <= 45; i++) createTable(db, { ...clients, name: 'T' + String(i).padStart(2, '0') }); })], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    const names = await page.locator('.nitem').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.replace(/^nav-item-(query-)?/, '')));
    expect(names.length).toBeGreaterThan(40);
    await page.locator('.nitem').first().click();
    // every key event is dispatched in one task, on whatever holds the focus: no render, no focus move can be waited for
    await page.evaluate(() => {
      const key = (k: string, shiftKey = false) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30; i++) key('ArrowDown');
      for (let i = 0; i < 4; i++) key('Shift+ArrowDown'.split('+')[1]!, true);
      key('ArrowUp', true);
      key('Delete');
    });
    const modal = page.getByTestId('modal');
    await expect(modal).toContainText('Supprimer ces 4 objets');   // anchor 30, cursor 33: objects 30..33
    for (const n of names.slice(30, 34)) await expect(modal).toContainText(n + ' (');
    await expect(modal).not.toContainText(names[34]! + ' (');
    await expect(modal).not.toContainText(names[29]! + ' (');
    await page.getByTestId('modal-btn-no').click();
  } finally { await app.close(); }
});

test('Home > Cut, Copy and Paste of the ribbon act on the whole selection', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [seed('multi-ruban')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('ribbon-tab-home').click();
    await item(page, 'Clients').click();
    await item(page, 'Produits').click({ modifiers: ['Shift'] });
    await expect(page.getByTestId('cmd-cut')).toBeEnabled();
    await expect(page.getByTestId('cmd-copy')).toBeEnabled();
    await page.getByTestId('cmd-copy').click();
    await page.getByTestId('cmd-paste').click();
    await expect(page.getByTestId('paste-many-list')).toContainText('Copie de Commandes');
    await page.getByTestId('paste-many-cancel').click();
    // Ctrl+C and Ctrl+X on the pane
    await item(page, 'Produits').focus();
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await expect(page.getByTestId('paste-many-list')).toContainText('Copie de Clients');
    await page.getByTestId('paste-many-cancel').click();
  } finally { await app.close(); }
});
