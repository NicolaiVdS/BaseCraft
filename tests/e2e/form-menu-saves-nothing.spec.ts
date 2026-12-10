// A right click on a control saves nothing (Access): the record stays dirty, no Before Update, no validation, until a command that needs the saved
// record is chosen (New Record, a sort, a filter), which saves it then.
import { test, expect } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

const box = (name: string, top: number): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props: { ControlSource: name } });
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 6000 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1200, props: {}, controls: [box('Name', 100), box('Other', 600)] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};
const base = () => seedBase('menu-saves-nothing', (db: DatabaseSync) => {
  createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText')]));
  seedForm(db, 'F', doc);
  db.exec("INSERT INTO T (Name, Other) VALUES ('a', 'o1')");
});
const names = (p: string) => inFile<{ Name: string | null }>(p, 'SELECT Name FROM T ORDER BY Id').map((r) => r.Name);

for (const where of ['new', 'edited'] as const) for (const choice of ['newRecord', 'sortAsc'] as const) {
  test(`right click on a control with ${where === 'new' ? 'a new record' : 'an edited record'} typed saves nothing; ${choice} saves it`, async () => {
    test.setTimeout(120_000);
    const p = base();
    const { app, page } = await launchApp({ args: [p] });
    try {
      await page.getByTestId('nav-item-form-F').dblclick();
      const name = page.getByTestId('form-ctl-Name').filter({ visible: true }).first();
      const other = page.getByTestId('form-ctl-Other').filter({ visible: true }).first();
      await expect(name).toBeVisible({ timeout: 60_000 });
      if (where === 'new') await page.getByTestId('form-run').filter({ visible: true }).first().locator(':scope > .recnav').getByTestId('nav-new').click();
      await name.click();
      if (where === 'edited') await page.keyboard.press('Control+A');
      await page.keyboard.type('typed', { delay: 0 });
      await other.click({ button: 'right' });
      await expect(page.getByTestId('cell-menu')).toBeVisible();
      await page.waitForTimeout(800);   // a save would be over by now
      expect(names(p)).toEqual(['a']);   // nothing written
      await expect(name).toHaveValue('typed');   // the entry is still there, not saved
      if (choice === 'sortAsc') await page.getByTestId('cell-menu-sortAsc').click();
      else {   // New Record is not in this menu (Access): the record bar's button
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('cell-menu')).toHaveCount(0);
        await expect(name).toHaveValue('typed');   // Escape closed the menu, not the entry
        await page.getByTestId('form-run').filter({ visible: true }).first().locator(':scope > .recnav').getByTestId('nav-new').click();
      }
      await expect.poll(() => names(p).includes('typed'), { timeout: 20_000 }).toBe(true);   // the command saved it
    } finally { await app.close(); }
  });
}
