// Replace One, repeated, on a sorted datasheet and a sorted form: each click replaces the match found and finds the next; no record is skipped
import { test, expect } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

const box: ControlDef = { kind: 'textBox', name: 'Code', left: 100, top: 100, width: 1500, height: 340, props: { ControlSource: 'Code', TabIndex: 0 } };
const doc = (view: string): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'C' }, props: { Width: 9000, DefaultView: view, OrderBy: 'Code' },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 1200, props: {}, controls: [box] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
for (const where of ['datasheet', 'form']) {
  test(`Replace One on a sorted ${where}`, async () => {
    const base = seedBase(`replace-one-${where}`, (db) => {
      createTable(db, t('C', [f('N', 'autoNumber'), f('Code', 'shortText', { size: 10 })]));
      for (let i = 0; i < 8; i++) db.exec(`INSERT INTO "C"("Code") VALUES ('K${i}')`);
      seedForm(db, 'FC', doc('single'));
    });
    const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'en-US' } });
    try {
      if (where === 'datasheet') {
        await page.getByTestId('nav-item-C').dblclick();
        const b = (await page.locator('[data-testid="datasheet"]:visible').getByTestId('data-grid-canvas').boundingBox())!;
        const x = b.x + 44 + 80 + 40;
        await page.mouse.click(x, b.y + 34 + 15);
        await page.getByTestId('ribbon-tab-home').click();
        await page.getByTestId('cmd-sortAsc').click();
        await page.mouse.click(x, b.y + 34 + 15);
      } else {
        await page.getByTestId('nav-item-form-FC').dblclick();
        await page.locator('[data-testid="form-ctl-Code"]:visible').first().click();
        await page.getByTestId('ribbon-tab-home').click();
      }
      await page.getByTestId('cmd-replace').click();
      await page.locator('[data-testid="find-look-in"]:visible').selectOption('document');
      await page.locator('[data-testid="find-match"]:visible').selectOption('anywhere');
      await page.locator('[data-testid="find-search"]:visible').selectOption('down');
      await page.locator('[data-testid="find-what"]:visible').fill('K');
      await page.locator('[data-testid="replace-with"]:visible').fill('Z');
      for (let k = 0; k < 20; k++) {
        await page.locator('[data-testid="replace-one"]:visible').click();
        await page.waitForTimeout(500);
        if (await page.getByTestId('modal').count()) await page.getByTestId('modal-btn-ok').click();
      }
      // leave the record being edited, so that it is saved
      await page.keyboard.press('Escape');
    } finally { await app.close(); }
    const got = inFile<{ Code: string }>(base, 'SELECT Code FROM C ORDER BY N').map((r) => r.Code).join(' ');
    console.log(`ONE ${where} | file: ${got}`);
    // a form starts by finding (record 1 itself is not searched): as Access's Find Next
    expect(got).toBe(where === 'form' ? 'K0 Z1 Z2 Z3 Z4 Z5 Z6 Z7' : 'Z0 Z1 Z2 Z3 Z4 Z5 Z6 Z7');
  });
}
