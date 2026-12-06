// Right-click menus of the designers (Access's shortcut menus): a control in form Design view, the background of a section, a control
// in the report Design view, a control in form Layout view (sort and filter by selection on the records). The French labels come from
// the owner's Access captures (access keys underlined).
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { saveObject } from '../../src/main/db/objects';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { createLayout, membersOf } from '../../src/shared/design/layout-edit';
import { readLayouts } from '../../src/shared/design/layout';
import { clients, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const SHOTS = 'C:\\Users\\gonza\\AppData\\Local\\Temp\\claude\\a2721b49fc97c17d\\f2b44bad-3312-4ffc-8aee-4f3f69ccbf88\\scratchpad\\design-menus';
const cur = (page: Page) => page.locator('.doc:not([hidden])');
const ctl = (page: Page, name: string) => cur(page).getByTestId(`ctl-${name}`);
const menu = (page: Page, id: string) => page.getByTestId(`design-menu-${id}`);
const NOMS = ['Dupont', 'Martin', 'Durand', 'Petit', 'Leroy'];
const SOURCES = ['N°', 'Nom', 'Âge', 'Solde', 'Email'];
const N = [1, 2, 3, 4, 5];
const field = (i: number, left = 1500, label = true): ControlDef => ({ kind: 'textBox', name: `Texte${i}`, left, top: 200 + (i - 1) * 500, width: 2268, height: 340,
  props: { ControlSource: SOURCES[i - 1] },
  ...(label ? { children: [{ kind: 'label', name: `Étiquette${i}`, left: 100, top: 200 + (i - 1) * 500, width: 1200, height: 340, props: { Caption: `${SOURCES[i - 1]}:` } }] } : {}) });
const button: ControlDef = { kind: 'commandButton', name: 'Go', left: 6000, top: 200, width: 1400, height: 340, props: { Caption: 'Go' } };
const form = (controls: ControlDef[]): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [
  { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 3000, props: {}, controls },
  { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] });
const stackedForm = (): DesignDoc => { const d = form([...N.map((i) => field(i)), button]); return createLayout(d, membersOf(d, N.map((i) => `Texte${i}`)), 'stacked', { headerSection: 'formHeader' }); };
const report: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [
  { kind: 'pageHeader', height: 567, props: {}, controls: [] },
  { kind: 'detail', height: 1134, props: {}, controls: [
    { kind: 'textBox', name: 'Nom', left: 0, top: 0, width: 2268, height: 340, props: { ControlSource: 'Nom' } },
    { kind: 'textBox', name: 'Solde', left: 2400, top: 0, width: 2268, height: 340, props: { ControlSource: 'Solde' } }] },
  { kind: 'pageFooter', height: 567, props: {}, controls: [] }] };

const look = form([{ ...field(1, 1500, false), props: { ControlSource: 'Nom', FontWeight: 'bold', ForeColor: '#ff0000' } }, field(2, 1500, false),
  { kind: 'label', name: 'Lbl', left: 5000, top: 200, width: 600, height: 340, props: { Caption: 'Un libellé assez long pour tenir' } }]);
const base = () => seedBase('menus-contextuels-creation', (db) => {
  seedForm(db, 'Format', look);
  createTable(db, t('Clients', clients.fields));
  db.exec(`INSERT INTO "Clients"("Nom", "Âge", "Actif", "Solde", "Email") VALUES ${NOMS.map((n, i) => `('${n}', ${30 + i}, 0, ${100 * (i + 1)}, '${n.toLowerCase()}@x.fr')`).join(', ')}`);
  seedForm(db, 'Fiche', form([field(1, 1500, false), { ...field(2, 2400, false), width: 1800 }, field(3, 1500, false), button]));   // Texte2 narrower: Size to Widest changes it
  seedForm(db, 'Empilée', stackedForm());
  const r = saveObject(db, 'report', 'Etat', report, null);
  if (!r.ok) throw new Error(r.reason);
});
const getDoc = (page: Page, kind: 'form' | 'report', name: string) => page.evaluate(([k, n]) =>
  (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get(k as 'form', n), [kind, name]).then((r) => r.definition as DesignDoc);
const find = (doc: DesignDoc, name: string) => doc.sections.flatMap((s) => s.controls).flatMap((c) => [c, ...(c.children ?? [])]).find((c) => c.name === name);
const save = async (page: Page) => { const dirty = page.locator('[data-testid^="doc-tab-"]', { hasText: '•' }); await expect(dirty).toHaveCount(1); await page.keyboard.press('ControlOrMeta+s'); await expect(dirty).toHaveCount(0); };   // the change is on the design (dirty mark) before Ctrl+S, else the save could miss it
async function design(page: Page, kind: 'form' | 'report', name: string) {
  await page.getByTestId(`nav-item-${kind}-${name}`).click({ button: 'right' });
  await page.getByTestId('nav-menu-design').click();
  await expect(cur(page).getByTestId('designer')).toBeVisible();
}
const shot = async (page: Page, name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

test('form Design view: the control menu has Access\'s items, Change To, Special Effect, Align on several controls', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'form', 'Fiche');
    await ctl(page, 'Texte1').click({ button: 'right' });
    await expect(page.getByTestId('design-menu')).toBeVisible();
    const items = ['eventCode', 'builder', 'replaceWith', 'tabOrder', 'cut', 'copy', 'paste', 'pasteFormat', 'insert', 'mergeSplit', 'layout', 'selectRow', 'selectColumn',
      'align', 'size', 'position', 'gridlines', 'delete', 'deleteRow', 'deleteColumn', 'anchoring', 'backColor', 'foreColor', 'specialEffect', 'conditional', 'formProps', 'props'];
    const ids = await page.getByTestId('design-menu').locator('[role^="menuitem"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace('design-menu-', '')));
    expect(ids).toEqual(items);
    // the underlined access key of Access's French menu
    await expect(menu(page, 'eventCode')).toHaveText('Créer code événement...');
    await expect(menu(page, 'eventCode').locator('u')).toHaveText('C');
    await expect(menu(page, 'tabOrder').locator('u')).toHaveText('r');
    await expect(menu(page, 'selectRow').locator('u')).toHaveText('l');
    // greyed: no format copied, no builder, not in a layout
    for (const id of ['builder', 'pasteFormat', 'selectRow', 'selectColumn', 'deleteRow', 'deleteColumn']) await expect(menu(page, id)).toBeDisabled();
    await expect(menu(page, 'cut')).toBeEnabled();
    await shot(page, 'form-design-control-fr');
    // Change To: the text box becomes a combo box
    await menu(page, 'replaceWith').click();
    await expect(menu(page, 'replaceWith-comboBox')).toBeVisible();
    await menu(page, 'replaceWith-comboBox').click();
    await expect(page.getByTestId('design-menu')).toHaveCount(0);
    await save(page);
    expect(find(await getDoc(page, 'form', 'Fiche'), 'Texte1')?.kind).toBe('comboBox');

    // Special Effect on the control
    await ctl(page, 'Texte3').click({ button: 'right' });
    await menu(page, 'specialEffect').click();
    await menu(page, 'specialEffect-sunken').click();
    await save(page);
    expect(find(await getDoc(page, 'form', 'Fiche'), 'Texte3')?.props.SpecialEffect).toBe('sunken');

    // Align on a multi-selection: the menu of a control that belongs to it keeps it
    await ctl(page, 'Texte1').click();
    await ctl(page, 'Texte2').click({ modifiers: ['Shift'] });
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'align').click();
    await expect(menu(page, 'align-alignLeft')).toBeEnabled();
    await menu(page, 'align-alignLeft').click();
    await save(page);
    const d = await getDoc(page, 'form', 'Fiche');
    expect(find(d, 'Texte2')!.left).toBe(find(d, 'Texte1')!.left);
    // Size: to the widest on the same selection
    await ctl(page, 'Texte1').click({ button: 'right' });
    await menu(page, 'size').click();
    await expect(menu(page, 'size-sizeToWidest')).toBeEnabled();
    await menu(page, 'size-sizeToWidest').click();
    await save(page);
    const w = await getDoc(page, 'form', 'Fiche');
    expect(find(w, 'Texte2')!.width).toBe(find(w, 'Texte1')!.width);
    // Delete
    await ctl(page, 'Texte3').click({ button: 'right' });
    await menu(page, 'delete').click();
    await expect(ctl(page, 'Texte3')).toHaveCount(0);
  } finally { await app.close(); }
});

test('form Design view: Create Event Code opens the event procedure, Properties opens the sheet on the control, Conditional Formatting opens its manager', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'form', 'Fiche');
    await ctl(page, 'Go').click({ button: 'right' });
    await menu(page, 'eventCode').click();
    await expect(page.getByTestId('doc-tab-module-Form_Fiche')).toBeVisible({ timeout: 30000 });
    await page.getByTestId('doc-tab-form-Fiche').click();
    await expect(cur(page).getByTestId('designer')).toBeVisible();
    await expect(page.getByTestId('doc-tab-form-Fiche')).toContainText('•');   // the event is bound (unsaved)
    await save(page);
    expect(find(await getDoc(page, 'form', 'Fiche'), 'Go')?.props.OnClick).toBe('[Event Procedure]');

    // Properties: the sheet comes back, on that control
    await cur(page).getByTestId('sheet-close').click();
    await expect(cur(page).getByTestId('property-sheet')).toHaveCount(0);
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'props').click();
    await expect(cur(page).getByTestId('property-sheet')).toBeVisible();
    await expect(cur(page).getByTestId('sheet-object')).toHaveValue('c:Texte2');
    // Form Properties: the sheet on the form
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'formProps').click();
    await expect(cur(page).getByTestId('sheet-object')).toHaveValue('doc');
    // Conditional Formatting
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'conditional').click();
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.keyboard.press('Escape');
  } finally { await app.close(); }
});

test('form Design view: in a layout, select the row, delete the row, delete a column', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'form', 'Empilée');
    await ctl(page, 'Texte2').click({ button: 'right' });
    await expect(menu(page, 'selectRow')).toBeEnabled();
    await expect(menu(page, 'insert')).toBeEnabled();
    await shot(page, 'form-design-layout-control-fr');
    await menu(page, 'selectRow').click();
    await expect(cur(page).locator('[data-ctl].is-sel')).toHaveCount(2);   // the text box and its label
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'selectColumn').click();
    await expect(cur(page).locator('[data-ctl].is-sel').count()).resolves.toBeGreaterThan(2);
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'deleteRow').click();
    await expect(ctl(page, 'Texte2')).toHaveCount(0);
    await expect(ctl(page, 'Étiquette2')).toHaveCount(0);
    await expect(ctl(page, 'Texte3')).toHaveCount(1);
    // Layout ▸ Tabular
    await ctl(page, 'Texte3').click({ button: 'right' });
    await menu(page, 'layout').click();
    await expect(menu(page, 'layout-stacked')).toBeVisible();
    await expect(menu(page, 'layout-remove')).toBeEnabled();
  } finally { await app.close(); }
});

test('form Design view: the background menu (colours, Ruler, Grid, header and footer, properties)', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'form', 'Fiche');
    await cur(page).getByTestId('section-detail').locator('xpath=following-sibling::*[1]').click({ button: 'right', position: { x: 300, y: 150 } });
    const ids = await page.getByTestId('design-menu').locator('[role^="menuitem"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace('design-menu-', '')));
    expect(ids).toEqual(['eventCode', 'tabOrder', 'paste', 'backColor', 'altBack', 'ruler', 'grid', 'pageHF', 'formHF', 'formProps', 'props']);
    await expect(menu(page, 'altBack').locator('u')).toHaveText('A');
    await expect(menu(page, 'ruler').locator('u')).toHaveText('g');
    await expect(menu(page, 'grid').locator('u')).toHaveText('i');
    await expect(menu(page, 'ruler')).toHaveAttribute('aria-checked', 'true');
    await expect(menu(page, 'formHF')).toHaveAttribute('aria-checked', 'false');
    await expect(menu(page, 'pageHF')).toBeDisabled();   // a form has no page header
    await shot(page, 'form-design-background-fr');
    // Grid off: the dots go; the menu says so next time
    await menu(page, 'grid').click();
    await expect(cur(page).locator('.dz-surface.dz-nogrid')).toHaveCount(1);
    await cur(page).getByTestId('section-detail').locator('xpath=following-sibling::*[1]').click({ button: 'right', position: { x: 300, y: 150 } });
    await expect(menu(page, 'grid')).toHaveAttribute('aria-checked', 'false');
    // Form Header/Footer: shown
    await menu(page, 'formHF').click();
    await expect(cur(page).getByTestId('section-formHeader')).toBeVisible();
    await expect.poll(async () => (await cur(page).getByTestId('section-formHeader').boundingBox())?.height ?? 0).toBeGreaterThan(0);
    // the section's colour
    await cur(page).getByTestId('section-detail').locator('xpath=following-sibling::*[1]').click({ button: 'right', position: { x: 300, y: 150 } });
    await menu(page, 'backColor').click();
    await expect(page.getByTestId('design-menu-colors')).toBeVisible();
    await page.keyboard.press('Escape');
  } finally { await app.close(); }
});

test('report Design view: Group On, Total and Sort act on the field of the control; no Anchoring', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'report', 'Etat');
    await ctl(page, 'Solde').click({ button: 'right' });
    const ids = await page.getByTestId('design-menu').locator('[role^="menuitem"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace('design-menu-', '')));
    expect(ids).toEqual(['eventCode', 'builder', 'replaceWith', 'tabOrder', 'cut', 'copy', 'paste', 'pasteFormat', 'insert', 'mergeSplit', 'layout', 'selectRow', 'selectColumn',
      'groupOn', 'total', 'sortAsc', 'sortDesc', 'align', 'size', 'position', 'gridlines', 'delete', 'deleteRow', 'deleteColumn', 'backColor', 'foreColor', 'specialEffect', 'conditional', 'reportProps', 'props']);
    await expect(menu(page, 'groupOn').locator('u')).toHaveText('g');
    await expect(menu(page, 'reportProps').locator('u')).toHaveText('é');
    await shot(page, 'report-design-control-fr');
    // Total ▸ Sum: a sum in the report footer
    await menu(page, 'total').click();
    await expect(menu(page, 'total-Sum')).toBeVisible();
    await menu(page, 'total-Sum').click();
    // Group On Nom, Sort descending on Solde
    await ctl(page, 'Nom').click({ button: 'right' });
    await menu(page, 'groupOn').click();
    await ctl(page, 'Solde').click({ button: 'right' });
    await menu(page, 'sortDesc').click();
    await save(page);
    const d = await getDoc(page, 'report', 'Etat');
    const sums = d.sections.filter((s) => s.kind === 'reportFooter').flatMap((s) => s.controls).filter((c) => c.props.ControlSource === '=Sum([Solde])');
    expect(sums).toHaveLength(1);
    const grouping = d.props.grouping as { expression: string; order: string; header: boolean }[];
    expect(grouping.find((g) => g.expression === 'Nom')).toMatchObject({ header: true });
    expect(grouping.find((g) => g.expression === 'Solde')).toMatchObject({ order: 'desc', header: false });
    // Sort ascending turns the level around
    await ctl(page, 'Solde').click({ button: 'right' });
    await menu(page, 'sortAsc').click();
    await save(page);
    expect(((await getDoc(page, 'report', 'Etat')).props.grouping as { expression: string; order: string }[]).find((g) => g.expression === 'Solde')?.order).toBe('asc');
    // the background menu, report wording
    await cur(page).locator('[data-section-body]').filter({ has: page.locator('[data-ctl="Nom"]') }).click({ button: 'right', position: { x: 250, y: 60 } });
    await expect(menu(page, 'reportProps')).toBeVisible();
    await expect(menu(page, 'pageHF')).toBeEnabled();
    await expect(menu(page, 'reportHF')).toBeEnabled();
    await shot(page, 'report-design-background-fr');
  } finally { await app.close(); }
});

test('form Layout view: sort and Equals act on the records, clear filter, layout row selection', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await page.getByTestId('nav-item-form-Empilée').click({ button: 'right' });
    await page.getByTestId('nav-menu-layout').click();
    await expect(cur(page).getByTestId('layout-record-bar')).toBeVisible();
    await expect(ctl(page, 'Texte2')).toHaveText('Dupont');
    await ctl(page, 'Texte2').click({ button: 'right' });
    const ids = await page.getByTestId('design-menu').locator('[role^="menuitem"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace('design-menu-', '')));
    expect(ids).toEqual(['cut', 'copy', 'paste', 'pasteFormat', 'insert', 'mergeSplit', 'layout', 'selectRow', 'selectColumn', 'sortAZ', 'sortZA', 'clearFilter', 'textFilters',
      'equals', 'notEquals', 'contains', 'notContains', 'delete', 'deleteRow', 'deleteColumn', 'replaceWith', 'position', 'gridlines', 'anchoring', 'formProps', 'props']);
    await expect(menu(page, 'equals')).toContainText('Égal à « Dupont »');
    await expect(menu(page, 'sortAZ').locator('u')).toHaveText('e');
    await expect(menu(page, 'cut')).toBeDisabled();   // a bound control, in Layout view
    await expect(menu(page, 'clearFilter')).toBeDisabled();
    await shot(page, 'form-layout-control-fr');
    // Sort Z to A: the first record is now the last by name
    await menu(page, 'sortZA').click();
    await expect(ctl(page, 'Texte2')).toHaveText('Petit');
    // Equals "Petit": a single record
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'equals').click();
    await expect(cur(page).getByTestId('layout-record-pos')).toHaveText('1 / 1');
    // Clear the filter: the five records again
    await ctl(page, 'Texte2').click({ button: 'right' });
    await expect(menu(page, 'clearFilter')).toBeEnabled();
    await menu(page, 'clearFilter').click();
    await expect(cur(page).getByTestId('layout-record-pos')).toHaveText('1 / 5');
    // Does not contain: four records
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'notContains').click();
    await expect(cur(page).getByTestId('layout-record-pos')).toHaveText('1 / 4');
    // Layout: select the row
    await ctl(page, 'Texte3').click({ button: 'right' });
    await menu(page, 'selectRow').click();
    await expect(cur(page).locator('[data-ctl].is-sel')).toHaveCount(2);
    await expect(page.getByTestId('doc-tab-form-Empilée')).not.toContainText('•');   // nothing was modified by sorting or filtering
  } finally { await app.close(); }
});

test('the keyboard opens the control menu (Shift+F10, Menu key) at the control, not at 0, 0; deleting a layout row leaves no row behind', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'form', 'Empilée');
    await ctl(page, 'Texte2').focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('design-menu')).toBeVisible();
    const m = (await page.getByTestId('design-menu').boundingBox())!;
    const c = (await ctl(page, 'Texte2').boundingBox())!;
    expect(m.x).toBeGreaterThan(c.x - 1);
    expect(m.x).toBeLessThan(c.x + c.width);   // at the control, not at 0, 0 (the height: moved up inside the window when the menu does not fit below)
    await menu(page, 'deleteRow').click();
    await expect(ctl(page, 'Texte2')).toHaveCount(0);
    await save(page);
    expect(readLayouts(await getDoc(page, 'form', 'Empilée'))[0]!.rows).toHaveLength(4);   // five rows, one deleted: no empty line stays
    await ctl(page, 'Texte1').focus();
    await page.keyboard.press('ContextMenu');
    await expect(page.getByTestId('design-menu')).toBeVisible();
  } finally { await app.close(); }
});

test('form Design view: Paste Format applies the look of the last copy in one step; Size > To Fit sizes a label to its caption', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'form', 'Format');
    await ctl(page, 'Texte2').click({ button: 'right' });
    await expect(menu(page, 'pasteFormat')).toBeDisabled();   // nothing copied yet
    await page.keyboard.press('Escape');
    await ctl(page, 'Texte1').click();
    await page.keyboard.press('ControlOrMeta+c');
    await ctl(page, 'Texte2').click({ button: 'right' });
    await expect(menu(page, 'pasteFormat')).toBeEnabled();
    await expect(menu(page, 'pasteFormat')).toContainText('Coller le format');
    await menu(page, 'pasteFormat').click();
    // one undo step takes it back
    await page.keyboard.press('ControlOrMeta+z');
    await save(page);
    expect(find(await getDoc(page, 'form', 'Format'), 'Texte2')!.props.FontWeight).toBeUndefined();
    await ctl(page, 'Texte2').click({ button: 'right' });
    await menu(page, 'pasteFormat').click();
    await save(page);
    const d = await getDoc(page, 'form', 'Format');
    expect(find(d, 'Texte2')!.props).toMatchObject({ FontWeight: 'bold', ForeColor: '#ff0000' });
    expect(find(d, 'Texte1')!.props).toMatchObject({ FontWeight: 'bold' });
    // Size > To Fit: the label takes the width of its caption
    await ctl(page, 'Lbl').click({ button: 'right' });
    await menu(page, 'size').click();
    await expect(menu(page, 'size-sizeToFit')).toBeEnabled();
    await expect(menu(page, 'size-sizeToFit')).toHaveText('Ajuster au contenu');
    await menu(page, 'size-sizeToFit').click();
    await save(page);
    const l = find(await getDoc(page, 'form', 'Format'), 'Lbl')!;
    expect(l.width).toBeGreaterThan(1500);
    expect(l.width).toBeLessThan(5000);
    expect(l.height).not.toBe(340);
  } finally { await app.close(); }
});

test('report Layout view: the control menu has Group On, Total, the sorts and the report properties', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await page.getByTestId('nav-item-report-Etat').click({ button: 'right' });
    await page.getByTestId('nav-menu-layout').click();
    const nom = cur(page).getByTestId('layout-flow').locator('[data-name="Nom"]').first();
    await expect(nom).toBeVisible();
    await nom.click({ button: 'right' });
    await expect(page.getByTestId('design-menu')).toBeVisible();
    const ids = await page.getByTestId('design-menu').locator('[role^="menuitem"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace('design-menu-', '')));
    expect(ids).toEqual(['cut', 'copy', 'paste', 'pasteFormat', 'insert', 'mergeSplit', 'layout', 'selectRow', 'selectColumn', 'groupOn', 'total', 'sortAsc', 'sortDesc',
      'delete', 'deleteRow', 'deleteColumn', 'replaceWith', 'position', 'gridlines', 'reportProps', 'props']);
    await expect(menu(page, 'groupOn')).toBeEnabled();
    await menu(page, 'sortDesc').click();
    await expect(page.getByTestId('design-menu')).toHaveCount(0);
  } finally { await app.close(); }
});
