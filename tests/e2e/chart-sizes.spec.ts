// Small charts (120x100 to 400x250 px, a usual size in a form), all 25 types, in the real window with the real fonts: no text of a chart leaves its control
// and none covers another. The boxes are the svg texts' own (rotation included). BASECRAFT_PICS=<folder> also writes a picture per size.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { CHART_TYPES } from '../../src/shared/chart/spec';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const region = localeInfo('fr-FR');
const table = t('Commandes', [f('Client', 'shortText'), f('Mois', 'shortText'), f('Quantite', 'number', { numberSize: 'double' }), f('Montant', 'number', { numberSize: 'double' })]);
const SIZES = [[120, 100], [190, 130], [250, 160], [400, 250]] as const;
const COLS = 5;

function formFor(w: number, h: number): DesignDoc {
  const controls: ControlDef[] = CHART_TYPES.map((type, i) => {
    const xy = type === 'scatter' || type === 'bubble';
    const waterfall = type === 'waterfall';
    return { kind: 'chart', name: `G_${type}`, left: 100 + (i % COLS) * (w * 15 + 150), top: 100 + Math.floor(i / COLS) * (h * 15 + 150), width: w * 15, height: h * 15,
      props: { ChartType: type, ChartSource: { kind: 'table', name: 'Commandes' }, ChartAxis: [xy ? 'Quantite' : waterfall ? 'Mois' : 'Client'],
        ChartValues: [{ field: 'Montant', agg: xy || type === 'boxWhisker' ? 'none' : 'sum' }, ...(type === 'bubble' ? [{ field: 'Quantite', agg: 'none' }] : [])] } };
  });
  return { formatVersion: '1.0', recordSource: null, props: { Width: COLS * (w * 15 + 150) + 200 },
    sections: [{ kind: 'detail', height: Math.ceil(CHART_TYPES.length / COLS) * (h * 15 + 150) + 200, props: {}, controls }] };
}
const seed = (name: string) => seedBase(name, async (db) => {
  createTable(db, table);
  const rows: [string, string, number, number][] = [['Dupont Martin et Associes', '2026-01', 1, 10], ['Durand', '2026-02', 2, 20], ['Dupont Martin et Associes', '2026-03', 3, 5], ['Martin', '2026-01', 4, 7], ['Lefevre Industries', '2026-02', 5, 12], ['Durand', '2026-03', 6, -4]];
  for (const [Client, Mois, Quantite, Montant] of rows) await insertRow(db, table, { Client, Mois, Quantite, Montant }, region);
  for (const [w, h] of SIZES) seedForm(db, `F${w}`, formFor(w, h));
});

/** The svg texts' own boxes (rotation included, shrunk by 1 px: a rotated text's axis-aligned box would overlap its neighbour's without the texts touching). */
async function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type P = [number, number][];
    const out: string[] = [];
    const overlap = (a: P, b: P): boolean => {   // separating axis test on two convex quadrilaterals
      for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
        const p = poly[i]!, q = poly[(i + 1) % poly.length]!, nx = p[1] - q[1], ny = q[0] - p[0];
        const proj = (pts: P) => pts.map((v) => v[0] * nx + v[1] * ny);
        const pa = proj(a), pb = proj(b);
        if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
      }
      return true;
    };
    for (const frame of Array.from(document.querySelectorAll<HTMLElement>('.doc:not([hidden]) [data-testid^="form-ctl-G_"]'))) {
      const c = frame.getBoundingClientRect(), boxes: { poly: P; text: string }[] = [];
      for (const el of Array.from(frame.querySelectorAll<SVGTextElement>('svg text'))) {
        const text = (el.textContent ?? '').trim();
        if (!text) continue;
        const bb = el.getBBox(), m = el.getScreenCTM();
        if (!m || (bb.width === 0 && bb.height === 0)) continue;
        const at = (x: number, y: number): [number, number] => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
        const poly: P = [at(bb.x + 1, bb.y + 1), at(bb.x + bb.width - 1, bb.y + 1), at(bb.x + bb.width - 1, bb.y + bb.height - 1), at(bb.x + 1, bb.y + bb.height - 1)];
        boxes.push({ poly, text });
        const xs = poly.map((v) => v[0]), ys = poly.map((v) => v[1]);
        if (Math.min(...xs) < c.left - 1 || Math.min(...ys) < c.top - 1 || Math.max(...xs) > c.right + 1 || Math.max(...ys) > c.bottom + 1) {
          out.push(`${frame.dataset.testid}: "${text}" leaves the control [${Math.round(Math.min(...xs) - c.left)},${Math.round(Math.min(...ys) - c.top)},${Math.round(Math.max(...xs) - c.left)},${Math.round(Math.max(...ys) - c.top)} in ${Math.round(c.width)}x${Math.round(c.height)}]`);
        }
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        if (overlap(boxes[i]!.poly, boxes[j]!.poly)) out.push(`${frame.dataset.testid}: "${boxes[i]!.text}" covers "${boxes[j]!.text}" [${boxes[i]!.poly.map((v) => `${Math.round(v[0] - c.left)},${Math.round(v[1] - c.top)}`).join(" ")} / ${boxes[j]!.poly.map((v) => `${Math.round(v[0] - c.left)},${Math.round(v[1] - c.top)}`).join(" ")}]`);
      }
    }
    return out;
  });
}

for (const [w, h] of SIZES) test(`all chart types at ${w}x${h}: no text leaves its control or covers another`, async () => {
  const { app, page } = await launchApp({ args: [await seed(`chart-sizes-${w}`)], env: FR });
  try {
    await page.getByTestId(`nav-item-form-F${w}`).dblclick();
    await expect(page.getByTestId('form-run')).toBeVisible();
    await expect.poll(async () => page.getByTestId('chart-svg').count(), { timeout: 20000 }).toBeGreaterThanOrEqual(CHART_TYPES.length - 1);
    await page.waitForTimeout(1500);
    if (process.env.BASECRAFT_PICS) { mkdirSync(process.env.BASECRAFT_PICS, { recursive: true }); await page.getByTestId('form-run').screenshot({ path: join(process.env.BASECRAFT_PICS, `sizes-${w}x${h}.png`) }); }
    expect(await problems(page)).toEqual([]);
  } finally { await app.close(); }
});
