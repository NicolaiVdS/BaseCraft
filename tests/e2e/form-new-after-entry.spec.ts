// New asked while a new record is being entered: that record is saved and a BLANK one comes; the next entry never goes over the record just
// saved. The navigation bar, the ribbon, Tab from the last field, a button's macro; read in the file.
import { test, expect } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height: 340, props });
const base = () => seedBase('new-after-entry', (db) => {
  createTable(db, t('Inv', [f('ID', 'autoNumber'), f('Nom', 'shortText')]));
  seedForm(db, 'Inv', {
    formatVersion: '1.0', recordSource: { kind: 'table', name: 'Inv' }, props: { Width: 9072 },
    sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
      { kind: 'detail', height: 1200, props: {}, controls: [box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }),
        box('commandButton', 'Neuf', 600, { Caption: 'Neuf', TabStop: false, OnClick: { embedded: { formatVersion: '1.0', items: [{ k: 'action', action: 'GoToRecord', args: { Record: 'new' } }] } } })] },
      { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
  });
});

for (const how of ['bar', 'ribbon', 'tab', 'macro'] as const) {
  test(`12 records entered one after the other, New by ${how}: 12 in the file`, async () => {
    const p = base();
    const { app, page } = await launchApp({ args: [p] });
    const names = Array.from({ length: 12 }, (_, i) => `n${i}`);
    try {
      await page.getByTestId('nav-item-form-Inv').dblclick();
      const nom = page.getByTestId('form-ctl-Nom').filter({ visible: true });
      await expect(nom).toBeVisible();
      await page.getByTestId('ribbon-tab-home').click();
      await nom.click();
      for (const n of names) {
        await page.keyboard.type(n, { delay: 40 });
        if (how === 'bar') await page.getByTestId('nav-new').filter({ visible: true }).click();
        else if (how === 'ribbon') await page.getByTestId('cmd-newRecord').click();
        else if (how === 'tab') await page.keyboard.press('Tab');
        else await page.getByTestId('form-ctl-Neuf').click();
        await expect(nom).toHaveValue('');   // a blank record, not the one just saved
        if (how === 'macro') await nom.click();
      }
    } finally { await app.close(); }
    expect(inFile<{ Nom: string }>(p, 'SELECT Nom FROM Inv ORDER BY ID').map((r) => r.Nom)).toEqual(names);
  });
}
