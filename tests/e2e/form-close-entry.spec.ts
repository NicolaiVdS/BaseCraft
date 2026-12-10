// An entry is never lost by closing the form: a record just typed (new, or edited) and the form closed at once (the tab's X, Ctrl+F4, Ctrl+W,
// no pause) is saved, or the user is asked; the file holds the text. BC_CLOSE_N sets the number of closes of each kind (default 6).
import { test, expect, type Page } from '@playwright/test';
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
const N = Number(process.env.BC_CLOSE_N ?? 6);
const names = (p: string) => inFile<{ Name: string | null }>(p, 'SELECT Name FROM T').map((r) => r.Name);

for (const where of ['new', 'edited'] as const) for (const how of ['tab', 'ctrlf4', 'ctrlw'] as const) {
  test(`closing the form (${how}) at once after typing in ${where === 'new' ? 'a new record' : 'an existing record'}: the entry is in the file`, async () => {
    test.setTimeout(600_000);
    const p = seedBase('close-entry', (db: DatabaseSync) => {
      createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText')]));
      seedForm(db, 'F', doc);
      db.exec("INSERT INTO T (Name, Other) VALUES ('a', 'o1'), ('c', 'o2')");
    });
    const { app, page } = await launchApp({ args: [p] });
    try {
      const lost: string[] = [];
      for (let i = 0; i < N; i++) {
        const tok = `${how}${where}${i}`;
        await page.getByTestId('nav-item-form-F').dblclick();
        const name = page.getByTestId('form-ctl-Name').filter({ visible: true }).first();
        await expect(name).toBeVisible({ timeout: 60_000 });
        if (where === 'new') await page.getByTestId('form-run').filter({ visible: true }).first().locator(':scope > .recnav').getByTestId('nav-new').click();
        await name.click();
        if (where === 'edited') await page.keyboard.press('Control+A');
        await page.keyboard.type(tok, { delay: 0 });
        await closeNow(page, how);
        // the form is gone, or a question is asked (then it is answered Yes: saved)
        const from = Date.now();
        await expect.poll(async () => (await page.getByTestId('form-ctl-Name').count()) === 0, { timeout: 30_000, intervals: [20] }).toBe(true);
        // the form is gone: the entry is already in the file (a write that comes after the close is a write the close did not wait for)
        const at = Date.now() - from;
        if (!names(p).includes(tok)) { lost.push(tok + ' (late)'); await expect.poll(() => names(p).includes(tok), { timeout: 20_000 }).toBe(true).catch(() => lost.push(tok)); }
        if (process.env.BC_CLOSE_TIMES) console.log('CLOSE', tok, 'gone after', at, 'ms');
      }
      expect(lost).toEqual([]);
    } finally { await app.close(); }
  });
}

async function closeNow(page: Page, how: 'tab' | 'ctrlf4' | 'ctrlw'): Promise<void> {
  if (how === 'tab') await page.getByTestId('doc-tab-close-form-F').click();
  else await page.keyboard.press(how === 'ctrlf4' ? 'Control+F4' : 'Control+W');
}

// The fuzz's own trail (AllowEdits off, Cycle current page): a new record typed, undone with Esc, deleted, Ctrl+', typed again, then the form closed:
// the last entry is in the file.
for (const edits of [false, true]) {
  test(`a new record after Esc, Delete Record and Ctrl+' (AllowEdits ${edits}), typed and the form closed at once: the entry is in the file`, async () => {
    test.setTimeout(600_000);
    const p = seedBase('close-trail', (db: DatabaseSync) => {
      createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText'), f('Qty', 'number')]));
      const d: DesignDoc = { ...doc, props: { Width: 6000, AllowEdits: edits, Cycle: 'currentPage', OrderBy: 'Other DESC, Id' },
        sections: [doc.sections[0]!, { ...doc.sections[1]!, controls: [box('Name', 100), box('Other', 600), box('Qty', 1100)] }, doc.sections[2]!] };
      seedForm(db, 'F', d);
      db.exec("INSERT INTO T (Name, Other, Qty) VALUES ('a', 'o1', 1), ('c', 'o2', 2)");
    });
    const { app, page } = await launchApp({ args: [p] });
    try {
      const lost: string[] = [];
      for (let i = 0; i < N; i++) {
        const tok = `y${900 + i}`;
        await page.getByTestId('nav-item-form-F').dblclick();
        const name = page.getByTestId('form-ctl-Name').filter({ visible: true }).first();
        await expect(name).toBeVisible({ timeout: 60_000 });
        await page.getByTestId('ribbon-tab-home').click();
        await page.getByTestId('form-run').filter({ visible: true }).first().locator(':scope > .recnav').getByTestId('nav-new').click();
        await name.click();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.type('93', { delay: 0 });
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Escape');
        await page.keyboard.type('x842', { delay: 0 });
        await page.keyboard.press('Control+A'); await page.keyboard.type('y120', { delay: 0 });
        await page.keyboard.press('Escape');
        await page.getByTestId('cmd-deleteRecord').click({ timeout: 1500 }).catch(() => undefined);   // disabled when the record is clean
        const yes = page.getByRole('button', { name: /^(Oui|Yes)$/ });
        if (await yes.isVisible().catch(() => false)) await yes.click();
        await page.keyboard.press("Control+'");
        await page.keyboard.press('Control+A'); await page.keyboard.type(tok, { delay: 0 });
        await page.keyboard.press('Control+F4');
        await expect.poll(async () => (await page.getByTestId('form-ctl-Name').count()) === 0, { timeout: 30_000, intervals: [20] }).toBe(true);
        if (!inFile<{ Other: string | null }>(p, 'SELECT Other FROM T').some((r) => r.Other === tok)) lost.push(tok);
      }
      expect(lost).toEqual([]);
    } finally { await app.close(); }
  });
}
