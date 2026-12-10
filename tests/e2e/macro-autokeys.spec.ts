// AutoKeys (macros-03): a macro named AutoKeys whose submacros are named by a key runs on that key, in a text box too, not in the Python editor, not while the
// content is not enabled, not when the base's « special keys » option is off.
import { test, expect, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { saveStartupOptions } from '../../src/main/db/startup';
import { seedSales } from '../../src/main/query/test-db';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import { launchApp, seedBase } from './helpers';

const msg = (text: string) => ({ k: 'action', action: 'MessageBox', args: { Message: `"${text}"`, Beep: 'no', Type: 'none' } });
const sub = (name: string, ...items: unknown[]) => ({ k: 'submacro', name, items });
const FORM = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 1200, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
const seed = (specialKeys = true) => seedBase('autokeys', (db: DatabaseSync) => {
  seedSales(db);
  saveObject(db, 'form', 'FClients', FORM, null);
  saveObject(db, 'module', 'Utils', { formatVersion: '1.0', source: 'def first():\n    pass\n', exports: [{ name: 'first', params: [] }] }, null);
  saveObject(db, 'macro', 'AutoKeys', { formatVersion: '1.0', items: [sub('{F2}', msg('f2 ran')), sub('^D', msg('ctrl d ran')), sub('+{F3}', msg('shift f3 ran')), sub('{DEL}', msg('delete ran')), sub('NotAKey', msg('never'))] }, null);
  if (!specialKeys) saveStartupOptions(db, { ...DEFAULT_STARTUP, specialKeys: false });
});
const shown = (page: Page) => page.getByTestId('macro-msgbox-text');

test.describe('AutoKeys', () => {
  test('a key runs its submacro on the form, in a text box (the key is taken, Delete does not delete), and Ctrl+Shift or Alt do not', async () => {
    const { app, page } = await launchApp({ args: [seed()] });
    try {
      await page.getByTestId('nav-item-form-FClients').dblclick();
      await page.getByTestId('form-ctl-Nom').click();
      await page.keyboard.press('F2');
      await expect(shown(page)).toContainText('f2 ran');
      await page.getByTestId('macro-msgbox-ok').click();
      const before = await page.getByTestId('form-ctl-Nom').inputValue();
      await page.keyboard.press('Control+D');
      await expect(shown(page)).toContainText('ctrl d ran');
      await page.getByTestId('macro-msgbox-ok').click();
      await page.keyboard.press('Shift+F3');
      await expect(shown(page)).toContainText('shift f3 ran');
      await page.getByTestId('macro-msgbox-ok').click();
      await page.keyboard.press('Delete');   // {DEL}: Access gives the key to the macro, the text is not touched
      await expect(shown(page)).toContainText('delete ran');
      await page.getByTestId('macro-msgbox-ok').click();
      expect(await page.getByTestId('form-ctl-Nom').inputValue()).toBe(before);
      await page.keyboard.press('Control+Shift+D');
      await page.keyboard.press('Alt+F2');
      await page.waitForTimeout(500);
      await expect(page.getByTestId('macro-msgbox-text')).toHaveCount(0);
    } finally { await app.close(); }
  });

  test('not in the Python module editor', async () => {
    const { app, page } = await launchApp({ args: [seed()] });
    try {
      await page.getByTestId('nav-item-module-Utils').dblclick();
      await page.getByTestId('module-editor').locator('.cm-content').click();
      await page.keyboard.press('F2');
      await page.waitForTimeout(600);
      await expect(page.getByTestId('macro-msgbox-text')).toHaveCount(0);
    } finally { await app.close(); }
  });

  test('not while the content is not enabled, nor with the special keys option off', async () => {
    const a = await launchApp({ args: [seed()], untrusted: true });
    try {
      await a.page.getByTestId('nav-item-form-FClients').dblclick().catch(() => {});
      await a.page.keyboard.press('F2');
      await a.page.waitForTimeout(600);
      await expect(a.page.getByTestId('macro-msgbox-text')).toHaveCount(0);
    } finally { await a.app.close(); }
    const b = await launchApp({ args: [seed(false)] });
    try {
      await b.page.getByTestId('nav-item-form-FClients').dblclick();
      await b.page.keyboard.press('F2');
      await b.page.waitForTimeout(600);
      await expect(b.page.getByTestId('macro-msgbox-text')).toHaveCount(0);
    } finally { await b.app.close(); }
  });
});
