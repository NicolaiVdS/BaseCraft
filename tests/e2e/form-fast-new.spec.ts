// Entries are never lost: 40 times a new record is asked for (the navigation bar's New, Tab from the last field, Ctrl++, the ribbon's New) and
// typed in at once, with no pause; the file holds 40 records, each with its own text, in order. Also with a save made slow (a Before Update in
// Python), in Continuous Forms and in Datasheet view.
import { test, expect, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

const box = (name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props });
const doc = (props: Record<string, unknown> = {}, slow = false): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Inv' }, props: { Width: 6000, ...props, ...(slow ? { BeforeUpdate: '[Event Procedure]' } : {}) },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1200, props: {}, controls: [box('Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }), box('Num', 600, { ControlSource: 'Num', TabIndex: 1 })] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const FORMS: [string, DesignDoc][] = [['Single', doc()], ['Slow', doc({}, true)], ['Cont', doc({ DefaultView: 'continuous' })], ['Sheet', doc({ DefaultView: 'datasheet' })]];
const two = (): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Inv' }, props: { Width: 6000 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1700, props: {}, controls: [box('Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }), box('Ref', 600, { ControlSource: 'Ref', TabIndex: 1 }), box('Num', 1100, { ControlSource: 'Num', TabIndex: 2 })] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const base = (existing = 0) => seedBase('fast-new', (db: DatabaseSync) => {
  createTable(db, t('Inv', [f('ID', 'autoNumber'), f('Nom', 'shortText'), f('Ref', 'shortText'), f('Num', 'number', { numberSize: 'longInteger' })]));
  const src = 'import time\ndef Form_BeforeUpdate():\n    time.sleep(0.08)\n';
  const m = saveObject(db, 'module', 'Form_Slow', { formatVersion: '1.0', source: src, exports: [{ name: 'Form_BeforeUpdate', params: [] }] }, null);
  if (!m.ok) throw new Error(m.reason);
  for (const [n, d] of [...FORMS, ['Two', two()] as [string, DesignDoc]]) seedForm(db, n, d);
  for (let i = 0; i < existing; i++) db.exec('INSERT INTO Inv (Nom) VALUES (NULL)');
});
const N = Number(process.env.BC_FAST_N ?? 40);
const rows = (p: string) => inFile<{ Nom: string | null; Ref: string | null; Num: number | null }>(p, 'SELECT Nom, Ref, Num FROM Inv ORDER BY ID');
const askNew = async (page: Page, how: 'bar' | 'ctrlplus' | 'tab' | 'ribbon'): Promise<void> => {
  const form = page.getByTestId('form-run').filter({ visible: true }).first();
  if (how === 'bar') await form.locator(':scope > .recnav').getByTestId('nav-new').click();
  else if (how === 'ctrlplus') await page.keyboard.press('Control+NumpadAdd');
  else if (how === 'tab') { await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); }
  else await page.getByTestId('cmd-newRecord').click();
};

for (const [form, how] of [['Single', 'bar'], ['Single', 'tab'], ['Single', 'ribbon'], ['Slow', 'bar'], ['Cont', 'bar']] as const) {
  test(`${form}: 40 new records typed at once (${how}): 40 saved, in order`, async () => {
    test.setTimeout(300_000);
    const p = base();
    const { app, page } = await launchApp({ args: [p] });
    try {
      await page.getByTestId(`nav-item-form-${form}`).dblclick();
      const nom = page.getByTestId('form-ctl-Nom').filter({ visible: true }).first();
      await expect(nom).toBeVisible({ timeout: 90_000 });
      if (how === 'ribbon') await page.getByTestId('ribbon-tab-home').click();
      if (how === 'bar' || how === 'ribbon') await askNew(page, how);
      else { await nom.click(); }
      for (let i = 0; i < N; i++) {
        await page.keyboard.type('n' + i, { delay: 0 });
        if (how === 'tab') { await askNew(page, 'tab'); } else await askNew(page, how);
      }
      await page.keyboard.press('Shift+Enter');
      await expect.poll(() => rows(p).filter((r) => r.Nom !== null && r.Nom !== '').length, { timeout: 60_000 }).toBe(N);
    } finally { await app.close(); }
    expect(rows(p).map((r) => r.Nom).filter((x) => x)).toEqual(Array.from({ length: N }, (_, i) => 'n' + i));
  });
}

// Two text fields: a key typed after the gesture goes into the FIRST field of the record reached, never into the one left (with a number field
// last it would be refused; with two text fields it would be a silent entry in the wrong field).
for (const how of ['tab', 'enter', 'bar', 'ctrlplus', 'pagedown'] as const) {
  test(`Two text fields: ${N} records typed at once (${how}): each text in its first field, the others empty`, async () => {
    test.setTimeout(300_000);
    const p = base(how === 'pagedown' ? N + 1 : 0);
    const { app, page } = await launchApp({ args: [p] });
    try {
      await page.getByTestId('nav-item-form-Two').dblclick();
      const nom = page.getByTestId('form-ctl-Nom').filter({ visible: true }).first();
      await expect(nom).toBeVisible({ timeout: 90_000 });
      if (how === 'bar') await askNew(page, 'bar');
      else await nom.click();
      for (let i = 0; i < N; i++) {
        await page.keyboard.type('n' + i, { delay: 0 });
        if (how === 'tab') for (let k = 0; k < 3; k++) await page.keyboard.press('Tab');
        else if (how === 'enter') for (let k = 0; k < 3; k++) await page.keyboard.press('Enter');
        else if (how === 'pagedown') await page.keyboard.press('PageDown');
        else await askNew(page, how);
      }
      await page.keyboard.press('Shift+Enter');
      await expect.poll(() => rows(p).filter((r) => r.Nom !== null && r.Nom !== '').length, { timeout: 60_000 }).toBe(N);
    } finally { await app.close(); }
    const got = rows(p).filter((r) => r.Nom || r.Ref || r.Num !== null);
    expect(got.map((r) => r.Nom)).toEqual(Array.from({ length: N }, (_, i) => 'n' + i));
    expect(got.filter((r) => r.Ref || r.Num !== null)).toEqual([]);
  });
}
