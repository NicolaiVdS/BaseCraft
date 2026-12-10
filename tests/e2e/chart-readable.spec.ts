// Charts that hide nothing and say why (parity batch 19): every category name on a wide chart, text readable on a light card in dark mode,
// a deleted source and an all-negative pie say why, sort and top N, and a chart in a subreport linked to the master record.
// With BASECRAFT_PICS=<folder> each case also writes its picture there (look at them; nothing is compared to a file).
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const region = localeInfo('fr-FR');
const PICS = process.env.BASECRAFT_PICS;
const shot = async (page: Page, name: string, el?: ReturnType<Page['locator']>) => {
  if (!PICS) return;
  mkdirSync(PICS, { recursive: true });
  await (el ?? page).screenshot({ path: join(PICS, `${name}.png`) });
};
const table = t('Produits', [f('Nom', 'shortText'), f('Famille', 'shortText'), f('Valeur', 'number', { numberSize: 'double' })]);
const chart = (name: string, top: number, props: Record<string, unknown>, width = 8200, height = 3200): ControlDef => ({ kind: 'chart', name, left: 100, top, width, height, props });
const base = { HasLegend: false, ChartAxis: ['Nom'], ChartValues: [{ field: 'Valeur', agg: 'sum' }] };
const form = (controls: ControlDef[], section: Record<string, unknown> = {}): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'Produits' }, props: { Width: 8600 },
  sections: [{ kind: 'detail', height: 3500, props: section, controls }] });
const seed = (name: string, docs: Record<string, DesignDoc>) => seedBase(name, async (db) => {
  createTable(db, table);
  for (let i = 1; i <= 12; i++) await insertRow(db, table, { Nom: `Produit numero ${i}`, Famille: i % 2 ? 'Dupont' : 'Martin', Valeur: i * 3 + (i === 5 ? 40 : 0) }, region);
  for (const [n, d] of Object.entries(docs)) seedForm(db, n, d);
});
const svg = (page: Page, name: string) => page.getByTestId(`form-ctl-${name}`).filter({ visible: true }).locator('svg').first();
async function mode(page: Page, m: 'light' | 'dark') {
  await page.getByTestId('ribbon-tab-file').click();
  await page.getByTestId('bs-options').click();
  await page.getByTestId('opt-theme').selectOption(m);
  await page.getByTestId('bs-back').click();
}
const words = (s: string, w: string) => s.split(w).length - 1;

test('twelve product names on a wide chart: all of them are written, and the axis title keeps clear', async () => {
  const { app, page } = await launchApp({ args: [await seed('chart-readable-names', { F: form([chart('G', 100, { ...base, ChartAxis: ['Nom'], ChartTitle: 'Produits' })]) })], env: FR });
  try {
    await page.getByTestId('nav-item-form-F').dblclick();
    await expect(svg(page, 'G')).toBeVisible();
    await expect.poll(async () => words(await svg(page, 'G').textContent() ?? '', 'numero')).toBe(12);   // every name, wrapped or turned
    await shot(page, 'names-light', page.getByTestId('form-ctl-G').filter({ visible: true }));
    await mode(page, 'dark');
    await expect.poll(async () => words(await svg(page, 'G').textContent() ?? '', 'numero')).toBe(12);
    await shot(page, 'names-dark', page.getByTestId('form-ctl-G').filter({ visible: true }));
  } finally { await app.close(); }
});

test('options-01: a light card in dark mode keeps dark chart text, a dark card in light mode keeps light text', async () => {
  const docs = { Clair: form([chart('G', 100, base)], { BackColor: '#f7f1e8' }), Sombre: form([chart('G', 100, base)], { BackColor: '#14171c' }) };
  const { app, page } = await launchApp({ args: [await seed('chart-readable-card', docs)], env: FR });
  const lum = (c: string | null) => { const n = (c ?? '#000000').replace('#', ''); const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16)); return (r! * 299 + g! * 587 + b! * 114) / 1000; };
  try {
    await mode(page, 'dark');
    await page.getByTestId('nav-item-form-Clair').dblclick();
    await expect(svg(page, 'G')).toBeVisible();
    await expect.poll(async () => lum(await svg(page, 'G').locator('text').first().getAttribute('fill'))).toBeLessThan(110);   // dark text on the light card
    await shot(page, 'card-light-in-dark', page.getByTestId('form-ctl-G').filter({ visible: true }));
    await page.getByTestId('doc-tab-close-form-Clair').click();
    await mode(page, 'light');
    await page.getByTestId('nav-item-form-Sombre').dblclick();
    await expect(svg(page, 'G')).toBeVisible();
    await expect.poll(async () => lum(await svg(page, 'G').locator('text').first().getAttribute('fill'))).toBeGreaterThan(150);   // light text on the dark card
    await shot(page, 'card-dark-in-light', page.getByTestId('form-ctl-G').filter({ visible: true }));
  } finally { await app.close(); }
});

test('a deleted source and an all-negative pie say why; sort and top N order the categories', async () => {
  const docs = {
    Perdu: form([chart('G', 100, { ...base, ChartSource: { kind: 'table', name: 'Disparue' } })]),
    Negatif: form([chart('G', 100, { ...base, ChartType: 'pie', ChartValues: [{ field: 'Valeur', agg: 'min' }], ChartAxis: ['Nom'], ChartSource: { kind: 'sql', sql: 'SELECT Nom, -Valeur AS Valeur FROM Produits' } })]),
    Tri: form([chart('G', 100, { ...base, ChartSort: 'valueDesc', ChartTop: 3 })]),
  };
  const { app, page } = await launchApp({ args: [await seed('chart-readable-why', docs)], env: FR });
  try {
    await page.getByTestId('nav-item-form-Perdu').dblclick();
    const empty = page.getByTestId('form-ctl-G').filter({ visible: true }).getByTestId('chart-empty');
    await expect(empty).toContainText('introuvable');
    await shot(page, 'source-missing', page.getByTestId('form-ctl-G').filter({ visible: true }));
    await page.getByTestId('doc-tab-close-form-Perdu').click();
    await page.getByTestId('nav-item-form-Negatif').dblclick();
    await expect(page.getByTestId('form-ctl-G').filter({ visible: true }).getByTestId('chart-empty')).toContainText(/positives/);
    await shot(page, 'pie-negative', page.getByTestId('form-ctl-G').filter({ visible: true }));
    await page.getByTestId('doc-tab-close-form-Negatif').click();
    await page.getByTestId('nav-item-form-Tri').dblclick();
    await expect(svg(page, 'G')).toBeVisible();
    // the three largest, largest first: numero 5 (55), then 12 (36), then 11 (33)
    await expect.poll(async () => ((await svg(page, 'G').textContent()) ?? '').match(/numero \d+/g)?.join('|') ?? '').toBe('numero 5|numero 12|numero 11');
    await shot(page, 'sort-top', page.getByTestId('form-ctl-G').filter({ visible: true }));
  } finally { await app.close(); }
});

test('charts-V02: a chart in a subreport prints, one per master record, with that record only', async () => {
  const path = await seedBase('chart-readable-sub', async (db) => {
    createTable(db, table);
    createTable(db, t('Familles', [f('Famille', 'shortText')]));
    for (const Famille of ['Dupont', 'Martin']) await insertRow(db, t('Familles', [f('Famille', 'shortText')]), { Famille }, region);
    for (let i = 1; i <= 6; i++) await insertRow(db, table, { Nom: `${i % 2 ? 'Dupont' : 'Martin'} article ${i}`, Famille: i % 2 ? 'Dupont' : 'Martin', Valeur: i * 5 }, region);
    const sub: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Produits' }, props: { Width: 8000 },
      sections: [{ kind: 'reportHeader', height: 2600, props: {}, controls: [chart('Graph', 100, { ...base, ChartTitle: 'Par famille' }, 7600, 2400)] }] };
    const main: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Familles' }, props: { Width: 8200 },
      sections: [{ kind: 'detail', height: 2800, props: {}, controls: [
        { kind: 'textBox', name: 'Famille', left: 100, top: 0, width: 3000, height: 300, props: { ControlSource: 'Famille' } },
        { kind: 'subform', name: 'S', left: 100, top: 340, width: 8000, height: 2400, props: { SourceObject: 'SousEtat', LinkMasterFields: 'Famille', LinkChildFields: 'Famille' } }] }] };
    for (const [n, d] of [['SousEtat', sub], ['Etat', main]] as const) { const ok = saveObject(db, 'report', n, d, null); if (!ok.ok) throw new Error(ok.reason); }
  });
  const { app, page } = await launchApp({ args: [path], env: FR });
  try {
    await page.getByTestId('nav-group-report').getByTestId('nav-item-report-Etat').dblclick();
    const view = page.locator('.doc:not([hidden])');
    await expect(view.getByTestId('preview-page-of')).toHaveText(/^Page 1 sur \d+$/);
    const charts = view.locator('.bc-chart svg');
    await expect(charts).toHaveCount(2);
    const a = (await charts.nth(0).textContent()) ?? '', b = (await charts.nth(1).textContent()) ?? '';
    expect(a).toContain('Dupont article 1');
    expect(a).not.toContain('Martin article');
    expect(b).toContain('Martin article 2');
    expect(b).not.toContain('Dupont article');
    await shot(page, 'subreport-chart', view.locator('.bc-page').first());
  } finally { await app.close(); }
});
