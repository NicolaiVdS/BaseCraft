// A subform control in form Design view draws the design of its Source Object (sections, controls, theme), clipped in its frame; a table,
// a query, an unknown or a missing object and a form that holds itself have a clear drawing; the drawing follows a save of the subform
// made in another tab; a click inside the frame selects the subform control itself; its context menu opens the subform in a new window.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { saveObject } from '../../src/main/db/objects';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { clients, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const SHOTS = join('test-results', 'subform-design');
const cur = (page: Page) => page.locator('.doc:not([hidden])');
const ctl = (page: Page, name: string) => cur(page).getByTestId(`ctl-${name}`);
const box = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown>, width = 1800, height = 340): ControlDef => ({ kind, name, left, top, width, height, props });
const formOf = (header: ControlDef[], detail: ControlDef[], props: Record<string, unknown> = {}, height = 3000): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9000, ...props },
  sections: [{ kind: 'formHeader', height: header.length ? 600 : 0, props: header.length ? {} : { Visible: false }, controls: header },
    { kind: 'detail', height, props: {}, controls: detail }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] });
const sub = (name: string, source: string, w = 4000, h = 2400, left = 300): ControlDef => box('subform', name, left, 900, { SourceObject: source }, w, h);
const lbl = (name: string, caption: string, left = 100, top = 100): ControlDef => box('label', name, left, top, { Caption: caption });

const base = () => seedBase('fx-sous-form-creation', (db) => {
  createTable(db, t('Clients', clients.fields));
  seedForm(db, 'Commandes', formOf([lbl('Titre', 'Titre des commandes')], [lbl('Montant', 'Montant total'), box('textBox', 'Num', 2200, 100, { ControlSource: 'Nom' })], {}, 1500));
  seedForm(db, 'Feuille', formOf([], [box('textBox', 'N', 100, 100, { ControlSource: 'Nom' }), box('textBox', 'M', 100, 500, { ControlSource: 'Nom' })], { DefaultView: 'datasheet' }, 1200));
  seedForm(db, 'Large', formOf([], [lbl('Loin', 'Tout à droite', 11000, 2000)], { Width: 14000 }, 4000));
  seedForm(db, 'Fiche', formOf([lbl('Tete', 'Fiche client')], [sub('SousCmd', 'Commandes'), sub('SousFeuille', 'Feuille', 3000, 1500, 4600), lbl('Hors', 'Hors cadre', 5000, 100)]));
  seedForm(db, 'Cas', formOf([], [sub('Absent', 'Nexiste', 2000, 800, 100), sub('SurTable', 'Clients', 2000, 800, 2300), sub('Vide', '', 2000, 800, 4500), sub('SurGrand', 'Large', 2000, 1000, 6700)]));
  saveObject(db, 'query', 'QClients', { formatVersion: '1.0', sql: 'SELECT Nom, Email FROM Clients;' }, null);
  seedForm(db, 'Requete', formOf([], [sub('SurReq', 'QClients', 3000, 1000)]));
  // performance: 6 subforms of 60 controls, and the same form with its subforms empty (the baseline)
  const sixty = Array.from({ length: 60 }, (_, i) => box('textBox', `T${i}`, 100 + (i % 6) * 1500, 100 + Math.floor(i / 6) * 400, { ControlSource: 'Nom' }, 1400));
  seedForm(db, 'Soixante', formOf([], sixty, {}, 4200));
  const six = (source: string) => formOf([], [...Array.from({ length: 6 }, (_, i) => sub(`S${i}`, source, 2600, 2000, 100 + (i % 3) * 2800)).map((c, i) => ({ ...c, top: 900 + Math.floor(i / 3) * 2200 })), lbl('Bouge', 'Bouge', 100, 100)], {}, 5600);
  seedForm(db, 'SixSous', six('Soixante'));
  seedForm(db, 'SixVides', six(''));
  seedForm(db, 'A', formOf([], [sub('SousB', 'B')]));
  seedForm(db, 'B', formOf([], [lbl('LblB', 'Je suis B'), sub('SousA', 'A', 3000, 1500)]));
});
const design = async (page: Page, name: string) => {
  await page.getByTestId(`nav-item-form-${name}`).click({ button: 'right' });
  await page.getByTestId('nav-menu-design').click();
  await expect(cur(page).getByTestId('designer')).toBeVisible();
};
const frame = (page: Page, name: string) => ctl(page, name).getByTestId('sub-design').first();
const shot = async (page: Page, name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

test('Design view: the subform control draws its form (bars, controls), clipped, and a click in it selects the control', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'Fiche');
    const f = frame(page, 'SousCmd');
    await expect(f).toHaveAttribute('data-subdesign', 'ready');
    await expect(f.getByTestId('sub-section-formHeader')).toBeVisible();
    await expect(f.getByTestId('sub-section-detail')).toBeVisible();
    await expect(f).toContainText('Titre des commandes');
    await expect(f).toContainText('Montant total');
    const r = await f.boundingBox(), c = await ctl(page, 'SousCmd').boundingBox();
    expect(r!.width).toBeLessThanOrEqual(c!.width + 1);   // clipped to its frame
    // a datasheet-by-default subform is drawn as a design, not as a datasheet
    await expect(frame(page, 'SousFeuille')).toContainText('Détail');
    await shot(page, 'form-with-subforms');
    // a click inside the frame selects the subform control itself
    await f.getByTestId('sub-section-detail').click();
    await expect(ctl(page, 'SousCmd')).toHaveAttribute('aria-pressed', 'true');
    await expect(f.locator('[data-ctl]')).toHaveCount(0);
  } finally { await app.close(); }
});

test('Design view: a larger design scrolls in its frame; unknown, empty, table, query and a form that holds itself are drawn clearly', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'Cas');
    await expect(frame(page, 'Absent').getByTestId('sub-note-missing')).toContainText('Nexiste');
    await expect(frame(page, 'SurTable').getByTestId('sub-fields')).toContainText('Nom');
    await expect(frame(page, 'Vide')).toHaveAttribute('data-subdesign', 'empty');
    const big = frame(page, 'SurGrand');
    await expect(big).toHaveAttribute('data-subdesign', 'ready');
    expect(await big.evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).overflowX !== 'hidden')).toBe(true);
    await design(page, 'Requete');
    await expect(frame(page, 'SurReq').getByTestId('sub-fields')).toContainText('Email');
    await design(page, 'A');
    await expect(frame(page, 'SousB')).toContainText('Je suis B');
    await expect(frame(page, 'SousB').getByTestId('sub-note-recursive')).toBeVisible();   // A in B in A: said, not drawn again
  } finally { await app.close(); }
});

test('Design view: the frame follows a save of the subform made in another tab', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'Fiche');
    await expect(frame(page, 'SousCmd')).toContainText('Montant total');
    await design(page, 'Commandes');
    await ctl(page, 'Montant').click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.locator('[data-testid^="doc-tab-"]', { hasText: '•' })).toHaveCount(0);
    await page.locator('[data-testid^="doc-tab-"]', { hasText: 'Fiche' }).click();
    await expect(frame(page, 'SousCmd')).not.toContainText('Montant total');
    await expect(frame(page, 'SousCmd')).toContainText('Titre des commandes');
  } finally { await app.close(); }
});

test('Design view: a form of 6 subforms of 60 controls opens and drags as a form of empty subforms does', async () => {
  test.setTimeout(180000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  const times: Record<string, number[]> = {};
  try {
    for (const name of ['SixVides', 'SixSous']) {
      const from = Date.now();
      await design(page, name);
      if (name === 'SixSous') for (let i = 0; i < 6; i++) await expect(frame(page, `S${i}`)).toHaveAttribute('data-subdesign', 'ready');
      const opened = Date.now() - from;
      const target = ctl(page, 'Bouge');
      await target.click();
      const b = (await target.boundingBox())!;
      const steps: number[] = [];
      for (let k = 0; k < 3; k++) {
        const t0 = Date.now();
        await page.mouse.move(b.x + 5, b.y + 5);
        await page.mouse.down();
        for (let i = 1; i <= 20; i++) await page.mouse.move(b.x + 5 + i * 8, b.y + 5 + i * 2);
        await page.mouse.up();
        steps.push(Date.now() - t0);
        await page.keyboard.press('ControlOrMeta+z');
      }
      times[name] = [opened, ...steps];
    }
    console.log('PERF subforms (open, 3 drags of 20 moves) ms:', JSON.stringify(times));
    expect(times.SixSous[0]).toBeLessThan(times.SixVides[0] + 4000);
    expect(Math.min(...times.SixSous.slice(1))).toBeLessThan(Math.max(...times.SixVides.slice(1)) * 2 + 500);
  } finally { await app.close(); }
});

test('Design view: the context menu of a subform control opens its form in a new window, or brings its tab to the front', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'Fiche');
    await ctl(page, 'SousCmd').click({ button: 'right' });
    const menu = page.getByTestId('design-menu');
    await expect(menu).toBeVisible();
    const ids = await menu.locator('[role^="menuitem"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace('design-menu-', '')));
    expect(ids.slice(-4)).toEqual(['specialEffect', 'subformNewWindow', 'formProps', 'props']);
    expect(ids).not.toContain('conditional');
    const item = page.getByTestId('design-menu-subformNewWindow');
    await expect(item).toContainText('Sous-formulaire dans une nouvelle fenêtre');
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, 'form-subform-menu.png') });
    await item.click();
    const tabs = page.locator('[role="tab"][data-testid^="doc-tab-"]');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.filter({ hasText: 'Commandes' })).toHaveAttribute('aria-selected', 'true');
    await tabs.filter({ hasText: 'Fiche' }).click();   // back to the main form: the subform's tab is open, it comes to the front, no third tab
    await ctl(page, 'SousCmd').click({ button: 'right' });
    await page.getByTestId('design-menu-subformNewWindow').click();
    await expect(tabs).toHaveCount(2);
    await expect(tabs.filter({ hasText: 'Commandes' })).toHaveAttribute('aria-selected', 'true');
  } finally { await app.close(); }
});
