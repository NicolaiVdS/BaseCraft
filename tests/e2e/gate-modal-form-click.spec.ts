// A modal (dialog) form is a form window like a tab or a pop-up: a click made while its event runs (the event changes the button it lands on) acts on the new button, once the event is over.
import { test, expect } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import type { MacroItem } from '../../src/shared/macro/model';
import { launchApp, seedBase, seedForm } from './helpers';

const act = (action: string, args: Record<string, string> = {}): MacroItem => ({ k: 'action', action, args });
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height: 340, props });
const form = (controls: ControlDef[]): DesignDoc => ({
  formatVersion: '1.0', recordSource: null, props: { Width: 6000 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 2000, props: {}, controls }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const SRC = `import time
def cmdA_Click():
    time.sleep(0.5)
    me.cmdB.caption = "New"

def cmdB_Click():
    me.Etat.value = "B"
`;

test('a click made while a modal form\'s event runs lands on the button the event changed', async () => {
  test.setTimeout(120_000);
  const p = seedBase('gate-modal-form', (db: DatabaseSync) => {
    const m = saveObject(db, 'module', 'Form_FD', { formatVersion: '1.0', source: SRC, exports: [{ name: 'cmdA_Click', params: [] }, { name: 'cmdB_Click', params: [] }] }, null);
    if (!m.ok) throw new Error(m.reason);
    seedForm(db, 'FMenu', form([box('commandButton', 'cmdOpen', 100, { Caption: 'Open', OnClick: { embedded: { formatVersion: '1.0' as const, items: [act('OpenForm', { FormName: 'FD', View: 'form', WindowMode: 'dialog' })] } } })]));
    seedForm(db, 'FD', form([
      box('commandButton', 'cmdA', 100, { Caption: 'A', OnClick: '[Event Procedure]' }),
      box('commandButton', 'cmdB', 600, { Caption: 'Old', OnClick: '[Event Procedure]' }),
      box('textBox', 'Etat', 1100, {})]));
  });
  const { app, page } = await launchApp({ args: [p] });
  try {
    await page.getByTestId('nav-item-form-FMenu').dblclick();
    await page.getByTestId('form-ctl-cmdOpen').click();
    const dialog = page.getByTestId('form-dialog-FD');
    await expect(dialog).toBeVisible({ timeout: 60_000 });
    await dialog.getByTestId('form-ctl-cmdA').click();   // the event runs for 0.5 s, then the caption of cmdB changes
    await dialog.getByTestId('form-ctl-cmdB').click({ noWaitAfter: true });   // made meanwhile
    await expect(dialog.getByTestId('form-ctl-cmdB')).toHaveText('New', { timeout: 30_000 });
    await expect(dialog.getByTestId('form-ctl-Etat')).toHaveValue('B', { timeout: 30_000 });
  } finally { await app.close(); }
});
