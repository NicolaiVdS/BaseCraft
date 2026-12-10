// A base whose content is not enabled: no event of a form runs (the timer is not even started), no box comes back at each tick, and the window stays
// usable. The security bar is there; once the user enables the content, the timer starts and its macro works.
import { test, expect } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import type { MacroItem } from '../../src/shared/macro/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

const act = (action: string, args: Record<string, string> = {}): MacroItem => ({ k: 'action', action, args });
const embedded = (...items: MacroItem[]) => ({ embedded: { formatVersion: '1.0' as const, items } });
const box = (name: string, top: number): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props: { ControlSource: name } });
const msg = act('MessageBox', { Message: 'event', Title: 'Test', Beep: 'no', Type: 'none' });
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' },
  props: { Width: 6000, TimerInterval: 300, OnTimer: embedded(act('SetWarnings', { WarningsOn: 'no' }), act('RunSQL', { SQLStatement: "UPDATE U SET V = 'tick'" })), OnLoad: embedded(msg), OnCurrent: embedded(msg), OnActivate: embedded(msg), OnMouseMove: embedded(msg), OnResize: embedded(msg) },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1200, props: {}, controls: [{ ...box('Name', 100), props: { ControlSource: 'Name', OnKeyDown: embedded(msg), OnGotFocus: embedded(msg), OnChange: embedded(msg) } }, box('Other', 600)] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};

test('content not enabled: no event of the form runs, no box, the timer waits for the content to be enabled', async () => {
  test.setTimeout(120_000);
  const p = seedBase('content-off', (db: DatabaseSync) => {
    createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText')]));
    createTable(db, t('U', [f('Id', 'autoNumber'), f('V', 'shortText')]));
    db.exec("INSERT INTO U (V) VALUES ('off')");
    seedForm(db, 'F', doc);
    db.exec("INSERT INTO T (Name, Other) VALUES ('a', 'o1')");
  });
  const { app, page } = await launchApp({ args: [p], untrusted: true });
  try {
    await expect(page.getByTestId('banner-content')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('nav-item-form-F').dblclick();
    const name = page.getByTestId('form-ctl-Name').filter({ visible: true }).first();
    await expect(name).toBeVisible({ timeout: 60_000 });
    await name.click();
    await page.keyboard.type('xy', { delay: 0 });
    await page.mouse.move(300, 300);
    await page.waitForTimeout(2500);   // eight ticks of the timer
    await expect(page.getByTestId('macro-msgbox')).toHaveCount(0);
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(name).toHaveValue('axy');   // the window is usable: the typed text is there
    expect(inFile<{ V: string }>(p, 'SELECT V FROM U')[0]!.V).toBe('off');   // the timer's macro did not run
    // the content enabled: the timer starts
    await page.getByTestId('banner-enable-content').click();
    await expect.poll(() => inFile<{ V: string }>(p, 'SELECT V FROM U')[0]!.V, { timeout: 20_000 }).toBe('tick');
  } finally { await app.close(); }
});
