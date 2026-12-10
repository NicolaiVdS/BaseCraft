// A text without a key (a paste, an input method, a dictation) that comes while a handler runs goes where the focus is when the handler is over,
// as Access's type-ahead does: a handler that moves the focus (SetFocus) moves the text with it.
import { test, expect, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const box = (name: string, top: number, props: Record<string, unknown> = {}): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props });
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 6000 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 2400, props: {}, controls: [
    box('txtName', 100, { ControlSource: 'Name', OnChange: '[Event Procedure]' }), box('txtOther', 600, { ControlSource: 'Other' }), box('txtThird', 1100, { ControlSource: 'Third' })] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};
const SRC = `import time
def txtName_Change():
    time.sleep(0.4)
    if len(me.txtName.text) == 4:
        me.txtOther.set_focus()
`;
const seed = () => seedBase('gate-handler-focus', (db: DatabaseSync) => {
  createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText'), f('Third', 'shortText')]));
  const m = saveObject(db, 'module', 'Form_FCode', { formatVersion: '1.0', source: SRC, exports: [{ name: 'txtName_Change', params: [] }] }, null);
  if (!m.ok) throw new Error(m.reason);
  seedForm(db, 'FCode', doc);
});
const ctl = (page: Page, n: string) => page.getByTestId(`form-ctl-${n}`).filter({ visible: true }).first();
const settled = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { __bcBusy(): boolean }).__bcBusy()), { timeout: 30_000 }).toBe(false);

test('a text without a key typed while a handler runs goes to the box the handler gave the focus', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [await seed()] });
  try {
    await page.getByTestId('nav-item-form-FCode').dblclick();
    await expect(ctl(page, 'txtName')).toBeVisible({ timeout: 60_000 });
    await ctl(page, 'txtName').click();
    await page.keyboard.type('abcd', { delay: 3 });   // the fourth letter starts the handler, which ends by moving the focus to txtOther
    await page.keyboard.insertText('XY');
    await settled(page);
    expect([await ctl(page, 'txtName').inputValue(), await ctl(page, 'txtOther').inputValue()]).toEqual(['abcd', 'XY']);
  } finally { await app.close(); }
});

test('boxes filled one after the other while a handler runs each keep their own text', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [await seed()] });
  try {
    await page.getByTestId('nav-item-form-FCode').dblclick();
    await expect(ctl(page, 'txtName')).toBeVisible({ timeout: 60_000 });
    await ctl(page, 'txtName').fill('ab');   // OnChange runs for 0.4 s: what comes next is held
    await ctl(page, 'txtOther').fill('cd');
    await ctl(page, 'txtThird').fill('ef');
    await settled(page);
    expect([await ctl(page, 'txtName').inputValue(), await ctl(page, 'txtOther').inputValue(), await ctl(page, 'txtThird').inputValue()]).toEqual(['ab', 'cd', 'ef']);
  } finally { await app.close(); }
});

test('a box a replay focused earlier does not take the text typed later while a handler moves the focus to it', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ args: [await seed()] });
  try {
    await page.getByTestId('nav-item-form-FCode').dblclick();
    await expect(ctl(page, 'txtName')).toBeVisible({ timeout: 60_000 });
    await ctl(page, 'txtName').fill('ab');   // the handler runs: the next fill is held, and replayed into its own box (the replay focuses txtOther)
    await ctl(page, 'txtThird').fill('t');
    await ctl(page, 'txtOther').fill('x');
    await settled(page);
    expect([await ctl(page, 'txtName').inputValue(), await ctl(page, 'txtOther').inputValue(), await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))]).toEqual(['ab', 'x', 'form-ctl-txtOther']);
    await ctl(page, 'txtName').click();
    await page.keyboard.press('End');
    await page.keyboard.type('cd', { delay: 3 });   // the handler ends by moving the focus to txtOther, where the replay of an earlier text left it (three fills: the last replay forced its box)
    await page.keyboard.insertText('XY');
    await settled(page);
    expect([await ctl(page, 'txtName').inputValue(), await ctl(page, 'txtOther').inputValue()]).toEqual(['abcd', 'XY']);
  } finally { await app.close(); }
});
