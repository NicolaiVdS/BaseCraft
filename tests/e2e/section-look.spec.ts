// The Detail's Alternate Back Color in Continuous Forms (every other row, the new record's too; never in Single Form) and the form's Scroll Bars.
import { test, expect, type Locator } from '@playwright/test';
import type { DesignDoc } from '../../src/shared/design/model';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const form = (props: Record<string, unknown>): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Notes' }, props: { Width: 4000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 600, props: { BackColor: '#112233', AlternateBackColor: '#445566' },
      controls: [{ kind: 'textBox', name: 'Note', left: 100, top: 100, width: 2268, height: 340, props: { ControlSource: 'Note', TabIndex: 0 } }] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const css = (l: Locator, ...names: string[]) => l.evaluate((e, n) => { const s = getComputedStyle(e); return n.map((x) => s.getPropertyValue(x)); }, names);

test('a continuous form alternates its Detail\'s back colours, a single form does not; Scroll Bars hide the bars they leave out', async () => {
  const base = seedBase('aspect-section', (db) => {
    createTable(db, t('Notes', [f('N°', 'autoNumber'), f('Note', 'shortText')]));
    for (const n of ['a', 'b', 'c']) db.prepare('INSERT INTO "Notes" ("Note") VALUES (?)').run(n);
    seedForm(db, 'FContinu', form({ DefaultView: 'continuous', ScrollBars: 'vertical' }));
    seedForm(db, 'FUnique', form({ ScrollBars: 'neither' }));
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-form-FContinu').dblclick();
    const row = (i: number) => page.locator(`[data-testid="form-row-${i}"]:visible [data-testid="form-section-detail"]`);
    await expect(row(3)).toBeVisible();   // the new record's row
    const backs: string[] = [];
    for (const i of [0, 1, 2, 3]) backs.push((await css(row(i), 'background-color'))[0]!);
    expect(backs).toEqual(['rgb(17, 34, 51)', 'rgb(68, 85, 102)', 'rgb(17, 34, 51)', 'rgb(68, 85, 102)']);
    expect(await css(page.locator('[data-testid="form-rows"]:visible'), 'overflow-x', 'overflow-y')).toEqual(['hidden', 'auto']);   // Vertical Only

    await page.getByTestId('nav-item-form-FUnique').dblclick();
    const body = page.locator('[data-testid="form-body"]:visible');
    await expect(body).toBeVisible();
    expect(await css(body, 'scrollbar-width', 'overflow-y')).toEqual(['none', 'auto']);   // Neither: no bar, the body still scrolls
    expect(await css(body.getByTestId('form-section-detail'), 'background-color')).toEqual(['rgb(17, 34, 51)']);
  } finally {
    await app.close();
  }
});
