// A click the typing gate holds is played on the control it was made on. When that control has gone by then (a pop-up form closed by the click before it), what is
// under its point is clicked only when it belongs to the same form: never the shell, here the Enable Content button of the security bar under the pop-up.
import { test, expect } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import type { MacroItem } from '../../src/shared/macro/model';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const box = (name: string): ControlDef => ({ kind: 'textBox', name, left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: name } });
const act = (action: string, args: Record<string, string> = {}): MacroItem => ({ k: 'action', action, args });
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 6000, PopUp: true, OnCurrent: { embedded: { formatVersion: '1.0' as const, items: [act('SetWarnings', { WarningsOn: 'no' })] } } },   // an event: the base has content to enable
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1200, props: {}, controls: [box('Name')] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};

test('a held click whose control is gone is not played on the Enable Content button under it', async () => {
  test.setTimeout(120_000);
  const p = seedBase('gate-shell', (db: DatabaseSync) => {
    createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText')]));
    seedForm(db, 'F', doc);
    seedForm(db, 'G', { ...doc, props: { ...doc.props, PopUp: false } });   // another form stays open: what a closed form's click waits for is then not dropped with it
    db.exec("INSERT INTO T (Name) VALUES ('a'), ('b'), ('c')");
  });
  const { app, page } = await launchApp({ args: [p], untrusted: true });
  try {
    await expect(page.getByTestId('banner-content')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('nav-item-form-G').dblclick();
    await expect(page.getByTestId('form-ctl-Name').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('nav-item-form-F').dblclick();
    await expect(page.getByTestId('popup-F')).toBeVisible();
    const name = page.getByTestId('popup-F').getByTestId('form-ctl-Name');
    await expect(name).toBeVisible({ timeout: 60_000 });
    const centre = async (id: string) => { const b = (await page.getByTestId(id).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    // the pop-up is dragged by its title so that its close button is over the Enable Content button
    const [from, enable, close] = [await centre('popup-title-F'), await centre('banner-enable-content'), await centre('popup-close-F')];
    await page.mouse.move(from.x - 60, from.y); await page.mouse.down();
    await page.mouse.move(from.x - 60 + enable.x - close.x, from.y + enable.y - close.y, { steps: 8 }); await page.mouse.up();
    const at = await centre('popup-close-F');
    await name.click();
    // a record move in a busy data process: the two clicks that follow wait for it (held), the second one on the button the first one removes
    await app.evaluate(() => { setInterval(() => { const end = Date.now() + 250; while (Date.now() < end) { /* busy */ } }, 300); });
    await page.keyboard.press('PageDown');
    await page.mouse.click(at.x, at.y);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __bcBusy(): boolean }).__bcBusy()), { timeout: 20_000 }).toBe(false);
    await expect(page.getByTestId('popup-F')).toHaveCount(0);   // the first click closed the form
    await expect(page.getByTestId('banner-content')).toBeVisible();   // the second one did not enable the content
  } finally { await app.close(); }
});
