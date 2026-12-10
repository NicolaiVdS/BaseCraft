// Access parity of reports (batch 4): a control named in an expression, Running Sum and Hide Duplicates in Print Preview, an
// OpenReport condition that names no field fails the macro with the cause (reports-09).
import { test, expect, type Page } from '@playwright/test';
import { saveObject } from '../../src/main/db/objects';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import type { MacroItem } from '../../src/shared/macro/model';
import { launchApp, layoutFromDom, seedBase, seedReportsE2E } from './helpers';

const act = (action: string, args: Record<string, string> = {}): MacroItem => ({ k: 'action', action, args });
const ok = (r: { ok: boolean }) => { if (!r.ok) throw new Error('seed'); };
const FONT = { FontName: 'Liberation Sans', FontSize: 10, BorderStyle: 'transparent' };
const tb = (name: string, left: number, src: string, props: Record<string, unknown> = {}): ControlDef =>
  ({ kind: 'textBox', name, left, top: 0, width: 1500, height: 340, props: { ...FONT, ControlSource: src, ...props } });

/** Over the Factures source: the Detail shows the amount, its running sum, its share of the report's total (a control of the Report Footer) and the client (duplicates hidden). */
const PARITY: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Factures' },
  props: { Width: 9000, grouping: [], Filter: '[Client] = "Durand"', FilterOnLoad: true, OrderBy: '[N°]' },   // the report's own Filter and Order By
  sections: [
    { kind: 'detail', height: 340, props: {}, controls: [tb('Montant', 0, 'Montant'), tb('Cumul', 1600, '=[Montant]', { RunningSum: 'overAll' }), tb('Part', 3200, '=[Montant]/[TotalGeneral]', { Format: 'Percent' }),
      tb('Qui', 4800, 'Client', { HideDuplicates: true })] },
    { kind: 'reportFooter', height: 340, props: {}, controls: [tb('TotalGeneral', 0, '=Sum([Montant])')] },
  ],
};
const seed = () => seedBase('etats-parite', (db) => {
  seedReportsE2E(db);
  ok(saveObject(db, 'report', 'Parite', PARITY, null));
  ok(saveObject(db, 'macro', 'MInconnu', { formatVersion: '1.0', items: [
    act('OpenReport', { ReportName: 'Parite', View: 'preview', WhereCondition: '[Nope] = 1' }), act('MessageBox', { Message: 'jamais' })] }, null));
});

const item = (page: Page, name: string) => page.getByTestId('nav-group-report').getByTestId(`nav-item-report-${name}`);

test('a control name in an expression, Running Sum and Hide Duplicates in Print Preview', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'en-US' } });
  try {
    await item(page, 'Parite').dblclick();
    await expect(page.locator('.doc:not([hidden])').getByTestId('preview-page-of')).toHaveText(/^Page 1 (of|sur) \d+$/);
    const layout = await layoutFromDom(page);
    const rows = layout.pages.flatMap((p) => p.bands).filter((b) => b.section === 'detail').map((b) => b.lines.map((l) => l[0]));
    expect(rows).toHaveLength(5);   // Durand's five lines, in the order of N°
    expect(rows.map((r) => r[0])).toEqual(['$12.35', '$100.00', '$7.65', '$0.99', '$0.01']);
    expect(rows.map((r) => r[1])).toEqual(['12.35', '112.35', '120', '120.99', '121']);   // Running Sum over all
    expect(rows.map((r) => r[2])).toEqual(['10.21%', '82.64%', '6.32%', '0.82%', '0.01%']);   // each amount over 121, the total of the Report Footer
    expect(rows.map((r) => r[3])).toEqual(['Durand']);   // Hide Duplicates: only the first row prints the client
  } finally { await app.close(); }
});

test('OpenReport with a condition that names no field fails the macro with the cause, and opens nothing', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'en-US' } });
  try {
    await page.getByTestId('ribbon-tab-databaseTools').click();
    await page.getByTestId('cmd-runMacro').click();
    await page.getByTestId('run-macro-name').fill('MInconnu');
    await page.getByTestId('run-macro-name-list').getByRole('option', { name: 'MInconnu', exact: true }).click();
    await page.getByTestId('run-macro-ok').click();
    await expect(page.getByTestId('macro-failed')).toBeVisible();
    await expect(page.getByTestId('macro-failed')).toContainText('Nope');
    await expect(page.getByTestId('macro-msgbox')).toHaveCount(0);   // the macro did not go on
    await expect(page.getByTestId('doc-tab-report-Parite')).toHaveCount(0);
  } finally { await app.close(); }
});
