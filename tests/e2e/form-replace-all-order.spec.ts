// Replace All in a form (single, continuous, datasheet view): every record changes once, whatever the form's order and records (a save can move a record)
import { test, expect, type Page } from '@playwright/test';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

const box: ControlDef = { kind: 'textBox', name: 'Code', left: 100, top: 100, width: 1500, height: 340, props: { ControlSource: 'Code', TabIndex: 0 } };
const doc = (source: string, kind: 'table' | 'query', view: string, orderBy: string): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind, name: source }, props: { Width: 9000, DefaultView: view, ...(orderBy ? { OrderBy: orderBy } : {}) },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: view === 'single' ? 1200 : 500, props: {}, controls: [box] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const CONFIGS = [
  { name: 'plain', source: 'C', kind: 'table' as const, orderBy: '', from: 'K', to: 'KK', want: (i: number) => `KK${i}` },
  { name: 'sorted on the field', source: 'C', kind: 'table' as const, orderBy: 'Code', from: 'K', to: 'Z', want: (i: number) => `Z${i}` },
  { name: 'query with a criterion the new text no longer meets', source: 'QC', kind: 'query' as const, orderBy: '', from: 'K', to: 'Z', want: (i: number) => `Z${i}` },
];
for (const view of ['single', 'continuous', 'datasheet']) for (const c of CONFIGS) {
  test(`form Replace All, ${view} view, ${c.name}`, async () => {
    test.setTimeout(120_000);
    const base = seedBase(`form-ra-${view}-${c.name.length}`, (db) => {
      createTable(db, t('C', [f('N', 'autoNumber'), f('Code', 'shortText', { size: 10 })]));
      for (let i = 0; i < 8; i++) db.exec(`INSERT INTO "C"("Code") VALUES ('K${i}')`);
      saveObject(db, 'query', 'QC', { formatVersion: '1.0', sql: "SELECT N, Code FROM C WHERE Code Like 'K*' ORDER BY Code;" }, null);
      seedForm(db, 'FC', doc(c.source, c.kind, view, c.orderBy));
    });
    const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'en-US' } });
    let said = '';
    try {
      await page.getByTestId('nav-item-form-FC').dblclick();
      await expect(page.locator('[data-testid="nav-record-input"]:visible').first()).toHaveValue('1');
      if (view !== 'datasheet') await page.locator('[data-testid="form-ctl-Code"]:visible').first().click(); else await page.waitForTimeout(500);
      await page.getByTestId('ribbon-tab-home').click();
      await page.getByTestId('cmd-replace').click();
      await page.locator('[data-testid="find-look-in"]:visible').selectOption('document');
      await page.locator('[data-testid="find-match"]:visible').selectOption('anywhere');
      await page.locator('[data-testid="find-what"]:visible').fill(c.from);
      await page.locator('[data-testid="replace-with"]:visible').fill(c.to);
      await page.locator('[data-testid="replace-all"]:visible').click();
      await page.getByTestId('modal-btn-yes').click();
      await expect(page.getByTestId('modal')).toBeVisible({ timeout: 60_000 });
      said = (await page.getByTestId('modal').innerText()).replace(/\s+/g, ' ');
    } finally { await app.close(); }
    const got = inFile<{ Code: string }>(base, 'SELECT Code FROM C ORDER BY N').map((r) => r.Code).join(' ');
    console.log(`FORMRA ${view} | ${c.name} | said: ${said} | file: ${got}`);
    expect(got).toBe(Array.from({ length: 8 }, (_, i) => c.want(i)).join(' '));
  });
}
