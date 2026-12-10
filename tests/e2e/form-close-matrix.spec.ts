// What was typed is never lost by a way out of the form: for each way (the tab's X, Ctrl+F4, Ctrl+W, File > Close, the window's X, a macro's Close,
// a Python close, Design view, Compact and Repair, opening another base) and each kind of entry (a new record, an edited one, a subform's record,
// a datasheet's cell still in edit, a new record with a slow Before Update), the entry is in the file when the way is over, or the user is asked
// (a box). Never a silent loss. BC_CLOSE_N: repetitions of each case (default 1); BC_CLOSE_ONLY="how:kind" runs one case.
import { test, expect, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import type { MacroItem } from '../../src/shared/macro/model';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, inFile, launchApp, pickView, seedBase, seedForm } from './helpers';

const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height: 340, props });
const act = (action: string): MacroItem => ({ k: 'action', action, args: {} });
const form = (source: string, controls: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: source }, props: { Width: 6000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 2400, props: {}, controls },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const data = (name: string, extra: ControlDef[] = [], props: Record<string, unknown> = {}) => form('T', [box('textBox', 'Name', 100, { ControlSource: 'Name' }), box('textBox', 'Other', 600, { ControlSource: 'Other' }), ...extra], props);
const buttons = (n: string): ControlDef[] => [
  box('commandButton', 'cmdMacro', 1100, { Caption: 'Macro', OnClick: { embedded: { formatVersion: '1.0', items: [act('CloseWindow')] } } }),
  box('commandButton', 'cmdPy', 1600, { Caption: 'Py', OnClick: `=close_${n}()` })];
const SRC = 'import time\ndef slowbu():\n    time.sleep(0.3)\ndef close_F():\n    docmd.close("form", "F")\ndef close_FSlow():\n    docmd.close("form", "FSlow")\n';

const seed = (name: string) => seedBase(name, (db: DatabaseSync) => {
  createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText')]));
  createTable(db, t('M', [f('Id', 'autoNumber'), f('Title', 'shortText')]));
  createTable(db, t('C', [f('Id', 'autoNumber'), f('MId', 'number', { numberSize: 'longInteger' }), f('Note', 'shortText')]));
  const m = saveObject(db, 'module', 'Ev', { formatVersion: '1.0', source: SRC, exports: ['slowbu', 'close_F', 'close_FSlow'].map((n) => ({ name: n, params: [] })) }, null);
  if (!m.ok) throw new Error(m.reason);
  seedForm(db, 'F', data('F', buttons('F')));
  seedForm(db, 'FSlow', data('FSlow', buttons('FSlow'), { BeforeUpdate: '=slowbu()' }));
  seedForm(db, 'FSheet', data('FSheet', [], { DefaultView: 'datasheet' }));
  seedForm(db, 'FS', { ...form('C', [box('textBox', 'Note', 100, { ControlSource: 'Note' })], { DefaultView: 'continuous' }) });
  seedForm(db, 'FM', form('M', [box('textBox', 'Title', 100, { ControlSource: 'Title' }),
    { kind: 'subform', name: 'Sub', left: 1701, top: 600, width: 3000, height: 1200, props: { SourceObject: 'FS', LinkMasterFields: 'Id', LinkChildFields: 'MId' } } as ControlDef]));
  db.exec("INSERT INTO T (Name, Other) VALUES ('a', 'o1'), ('c', 'o2')");
  db.exec("INSERT INTO M (Title) VALUES ('m1')");
});

type Kind = 'new' | 'edited' | 'sub' | 'sheet' | 'slow';
const KINDS: Kind[] = ['new', 'edited', 'sub', 'sheet', 'slow'];
const HOWS = ['tab', 'ctrlf4', 'ctrlw', 'fileclose', 'windowx', 'macro', 'py', 'design', 'compact', 'open'] as const;
type How = (typeof HOWS)[number];
const formOf = (k: Kind) => ({ new: 'F', edited: 'F', sub: 'FM', sheet: 'FSheet', slow: 'FSlow' })[k];
const sql = (k: Kind) => (k === 'sub' ? 'SELECT Note AS v FROM C' : 'SELECT Name AS v FROM T');
const saved = (p: string, k: Kind, tok: string) => inFile<{ v: string | null }>(p, sql(k)).some((r) => r.v === tok);

async function typeEntry(page: Page, k: Kind, tok: string): Promise<void> {
  const run = page.getByTestId('form-run').filter({ visible: true }).first();
  if (k === 'sheet') {
    const grid = page.getByTestId('data-grid-canvas').filter({ visible: true }).first();
    await expect(grid).toBeVisible({ timeout: 60_000 });
    const b = (await grid.boundingBox())!;
    await page.mouse.click(b.x + colLeft(0) + 40, b.y + 34 + 15);   // row 1, first column
    await page.keyboard.type(tok, { delay: 0 });   // the cell's editor is open and holds the text
    return;
  }
  const first = (k === 'sub' ? page.locator('.frun-subform').getByTestId('form-ctl-Note') : page.getByTestId('form-ctl-Name')).filter({ visible: true }).first();
  await expect(first).toBeVisible({ timeout: 60_000 });
  if (k === 'new' || k === 'slow') await run.locator(':scope > .recnav').getByTestId('nav-new').click();
  await first.click();
  if (k === 'edited') await page.keyboard.press('Control+A');
  await page.keyboard.type(tok, { delay: 0 });
}

async function leave(page: Page, how: How, k: Kind, other: string): Promise<'window' | 'tab' | 'base' | 'view'> {
  const fm = formOf(k);
  switch (how) {
    case 'tab': await page.getByTestId(`doc-tab-close-form-${fm}`).click(); return 'tab';
    case 'ctrlf4': await page.keyboard.press('Control+F4'); return 'tab';
    case 'ctrlw': await page.keyboard.press('Control+W'); return 'tab';
    case 'macro': await page.getByTestId('form-ctl-cmdMacro').click(); return 'tab';
    case 'py': await page.getByTestId('form-ctl-cmdPy').click(); return 'tab';
    case 'fileclose': await page.getByTestId('ribbon-tab-file').click(); await page.getByTestId('bs-close').click(); return 'base';
    case 'design': await page.getByTestId('ribbon-tab-home').click(); await pickView(page, 'viewDesign'); return 'view';
    case 'compact': await page.getByTestId('ribbon-tab-databaseTools').click(); await page.getByTestId('cmd-compactRepair').click(); return 'tab';
    case 'open': await page.getByTestId('ribbon-tab-file').click(); await page.getByTestId('bs-open').click(); void other; return 'base';
    case 'windowx': return 'window';
  }
}

const only = process.env.BC_CLOSE_ONLY;
const R = Number(process.env.BC_CLOSE_N ?? 1);
const rows: string[] = [];
for (const how of HOWS) for (const kind of KINDS) {
  if (only && only !== `${how}:${kind}`) continue;
  if ((how === 'macro' || how === 'py') && !(kind === 'new' || kind === 'edited' || kind === 'slow')) continue;
  test(`${how} with ${kind} entry: saved, or the user is asked`, async () => {
    test.setTimeout(300_000);
    const p = seed('close-matrix');
    const other = seed('close-matrix-other');
    const results: string[] = [];
    for (let i = 0; i < R; i++) {
      const tok = `${how}${kind}${i}`;
      const { app, page } = await launchApp({ args: [p], env: how === 'open' ? { BASECRAFT_E2E_OPEN_PATH: other } : {} });
      let outcome = 'LOST';
      try {
        await page.getByTestId(`nav-item-form-${formOf(kind)}`).dblclick();
        await typeEntry(page, kind, tok);
        const gone = await leave(page, how, kind, other).then(() => 'x', () => 'x');
        void gone;
        if (how === 'windowx') {
          void app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()).catch(() => undefined);
        }
        // the way is over (the tab, the view, the base or the window gone) or a box is up
        const end = Date.now() + 30_000;
        for (;;) {
          if (page.isClosed()) { outcome = 'window gone'; break; }
          const asked = await page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"]:not(.modal-tab-panel):not([data-testid="backstage"])')].map((m) => (m.textContent ?? '').trim().slice(0, 90))).catch(() => null);
          if (asked === null) { outcome = 'window gone'; break; }
          if (asked.length) { outcome = `ASKED ${JSON.stringify(asked[0])}`; break; }
          const over = await page.evaluate(({ f, how: h }) => {
            const tab = document.querySelector(`[data-testid="doc-tab-form-${f}"]`);
            if (h === 'design' || h === 'open' || h === 'fileclose' || h === 'compact') return !document.querySelector(`[data-testid="form-run"]`) || !tab;
            return !tab;
          }, { f: formOf(kind), how }).catch(() => true);
          if (over) { outcome = 'over'; break; }
          if (Date.now() > end) { outcome = 'TIMEOUT (still open, no box)'; break; }
          await new Promise((r) => setTimeout(r, 20));
        }
        if (outcome === 'over' || outcome === 'window gone') {
          if (outcome === 'window gone') await app.waitForEvent('close', { timeout: 20_000 }).catch(() => undefined);
          if (saved(p, kind, tok)) outcome = outcome === 'over' ? 'SAVED' : 'SAVED (window)';
          else {
            await new Promise((r) => setTimeout(r, 2500));
            outcome = saved(p, kind, tok) ? `LATE (written after the way was over)` : 'LOST';
          }
        } else if (outcome.startsWith('TIMEOUT')) {
          outcome = saved(p, kind, tok) ? 'SAVED (but the form stayed)' : outcome;
        }
      } finally { await app.close().catch(() => undefined); }
      results.push(outcome);
    }
    const line = `MATRIX ${how} | ${kind} | ${results.join(' ; ')}`;
    rows.push(line);
    console.log(line);
    expect(results.filter((r) => r === 'LOST' || r.startsWith('LATE') || r.startsWith('TIMEOUT'))).toEqual([]);
  });
}
