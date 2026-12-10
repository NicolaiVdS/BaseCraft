// A subreport control in report Design view draws the design of its Source Object (section bars, controls), clipped in its frame; a report that
// holds itself, a missing one and a table are drawn clearly; the drawing follows a save of the subreport made in another tab.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { saveObject } from '../../src/main/db/objects';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { clients, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const SHOTS = join('test-results', 'subform-design');
const cur = (page: Page) => page.locator('.doc:not([hidden])');
const ctl = (page: Page, name: string) => cur(page).getByTestId(`ctl-${name}`);
const box = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown>, width = 1800, height = 340): ControlDef => ({ kind, name, left, top, width, height, props });
const reportOf = (detail: ControlDef[], head: ControlDef[] = []): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [
  { kind: 'pageHeader', height: head.length ? 567 : 0, props: head.length ? {} : { Visible: false }, controls: head },
  { kind: 'detail', height: 2600, props: {}, controls: detail },
  { kind: 'pageFooter', height: 0, props: { Visible: false }, controls: [] }] });
const sub = (name: string, source: string, w = 4000, h = 1800, left = 300): ControlDef => box('subform', name, left, 500, { SourceObject: source }, w, h);
const save = (db: Parameters<typeof createTable>[0], name: string, doc: DesignDoc) => { const r = saveObject(db, 'report', name, doc, null); if (!r.ok) throw new Error(r.reason); };

const base = () => seedBase('fx-sous-etat-creation', (db) => {
  createTable(db, t('Clients', clients.fields));
  save(db, 'Lignes', reportOf([box('label', 'Prix', 100, 100, { Caption: 'Prix unitaire' }), box('textBox', 'Nom', 2200, 100, { ControlSource: 'Nom' })], [box('label', 'Entete', 100, 100, { Caption: 'Lignes de la commande' })]));
  save(db, 'Principal', reportOf([sub('SousEtat', 'Lignes'), sub('SousAbsent', 'Nexiste', 2000, 800, 4500), box('label', 'Hors', 6900, 100, { Caption: 'Hors cadre' })]));
  save(db, 'Boucle', reportOf([sub('Moi', 'Boucle2')]));
  save(db, 'Boucle2', reportOf([box('label', 'Dedans', 100, 100, { Caption: 'Dans la boucle' }), sub('Retour', 'Boucle', 3000, 900)]));
});
const design = async (page: Page, name: string) => {
  await page.getByTestId(`nav-item-report-${name}`).click({ button: 'right' });
  await page.getByTestId('nav-menu-design').click();
  await expect(cur(page).getByTestId('designer')).toBeVisible();
};
const frame = (page: Page, name: string) => ctl(page, name).getByTestId('sub-design').first();

test('report Design view: the subreport control draws its report, clipped; a missing one and a loop are said', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'Principal');
    const f = frame(page, 'SousEtat');
    await expect(f).toHaveAttribute('data-subdesign', 'ready');
    await expect(f.getByTestId('sub-section-pageHeader')).toBeVisible();
    await expect(f.getByTestId('sub-section-detail')).toBeVisible();
    await expect(f).toContainText('Prix unitaire');
    await expect(f).toContainText('Lignes de la commande');
    const r = await f.boundingBox(), c = await ctl(page, 'SousEtat').boundingBox();
    expect(r!.width).toBeLessThanOrEqual(c!.width + 1);
    await expect(frame(page, 'SousAbsent').getByTestId('sub-note-missing')).toContainText('Nexiste');
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, 'report-with-subreport.png') });
    await f.getByTestId('sub-section-detail').click();
    await expect(ctl(page, 'SousEtat')).toHaveAttribute('aria-pressed', 'true');
    await design(page, 'Boucle');
    await expect(frame(page, 'Moi')).toContainText('Dans la boucle');
    await expect(frame(page, 'Moi').getByTestId('sub-note-recursive')).toBeVisible();
  } finally { await app.close(); }
});

test('report Design view: the frame follows a save of the subreport made in another tab', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'Principal');
    await expect(frame(page, 'SousEtat')).toContainText('Prix unitaire');
    await design(page, 'Lignes');
    await ctl(page, 'Prix').click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.locator('[data-testid^="doc-tab-"]', { hasText: '•' })).toHaveCount(0);
    await page.locator('[data-testid^="doc-tab-"]', { hasText: 'Principal' }).click();
    await expect(frame(page, 'SousEtat')).not.toContainText('Prix unitaire');
    await expect(frame(page, 'SousEtat')).toContainText('Lignes de la commande');
  } finally { await app.close(); }
});

test('report Design view: the context menu of a subreport control opens its report in a new window', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [base()], env: FR });
  try {
    await design(page, 'Principal');
    await ctl(page, 'SousEtat').click({ button: 'right' });
    const item = page.getByTestId('design-menu-subreportNewWindow');
    await expect(item).toContainText('Sous-état dans une nouvelle fenêtre');
    await page.screenshot({ path: join(SHOTS, 'report-subreport-menu.png') });
    await item.click();
    const tabs = page.locator('[role="tab"][data-testid^="doc-tab-"]');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.filter({ hasText: 'Lignes' })).toHaveAttribute('aria-selected', 'true');
    await tabs.filter({ hasText: 'Principal' }).click();
    await ctl(page, 'SousEtat').click({ button: 'right' });
    await page.getByTestId('design-menu-subreportNewWindow').click();
    await expect(tabs).toHaveCount(2);
    await expect(tabs.filter({ hasText: 'Lignes' })).toHaveAttribute('aria-selected', 'true');
  } finally { await app.close(); }
});
