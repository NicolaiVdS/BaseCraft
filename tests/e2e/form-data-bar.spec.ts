// Conditional formatting « Compare to other records » (a data bar) in Form view: the bar behind the number follows the value among the records.
import { test, expect } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import type { DesignDoc } from '../../src/shared/design/model';
import { t, f } from '../../src/shared/test-fixtures';
import { localeInfo } from '../../src/shared/locale-format';
import { launchApp, seedBase, seedForm } from './helpers';

const table = t('Mesures', [f('N', 'number')]);
const DOC: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Mesures' }, props: { Width: 5000, DefaultView: 'single' }, sections: [
  { kind: 'detail', height: 1000, props: {}, controls: [{ kind: 'textBox', name: 'N', left: 300, top: 100, width: 2268, height: 340,
    props: { ControlSource: 'N', FormatConditions: JSON.stringify([{ op: 'dataBar', a: '', b: '', fore: '#ff0000', bar: { only: true } }]) } }] }] };

test('data bar: its length follows the value among the records; Show Bar Only hides the number until the box is edited', async () => {
  const base = await seedBase('data-bar', async (db) => {
    createTable(db, table);
    for (const N of [10, 50, 100]) await insertRow(db, table, { N }, localeInfo('fr-FR'));
    seedForm(db, 'Fiche', DOC);
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await page.getByTestId('nav-item-form-Fiche').dblclick();
    const box = page.getByTestId('form-ctl-N');
    const bar = () => box.evaluate((e) => [getComputedStyle(e).backgroundImage, getComputedStyle(e).color]);
    await expect.poll(async () => (await bar())[0]).toContain('rgb(255, 0, 0) 5%');   // 10 among 10..100: the shortest bar
    expect((await bar())[1]).toBe('rgba(0, 0, 0, 0)');   // the number is hidden
    await box.press('PageDown');
    await box.press('PageDown');
    await expect.poll(async () => (await bar())[0]).toContain('rgb(255, 0, 0) 100%');
  } finally { await app.close(); }
});
