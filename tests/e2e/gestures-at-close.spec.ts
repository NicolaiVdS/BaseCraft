// The application, or the base, is closed while typed gestures wait for a form's code (the typing gate holds them): the file is whole, nothing is
// written after the close, and what was typed and not yet played is lost with the unsaved record (what is lost is said: printed here).
import { test, expect, type Page } from '@playwright/test';
import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

const box = (name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props });
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 6000, OnDirty: '[Event Procedure]' },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1200, props: {}, controls: [box('Name', 100, { ControlSource: 'Name', OnChange: '[Event Procedure]' }), box('Other', 600, { ControlSource: 'Other', OnChange: '[Event Procedure]' })] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};
const base = () => seedBase('at-close', (db: DatabaseSync) => {
  createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText')]));
  const src = 'import time\ndef Name_Change():\n    time.sleep(0.25)\ndef Other_Change():\n    time.sleep(0.25)\ndef Form_Dirty():\n    time.sleep(0.25)\n';
  const m = saveObject(db, 'module', 'Form_F', { formatVersion: '1.0', source: src, exports: [{ name: 'Name_Change', params: [] }, { name: 'Other_Change', params: [] }, { name: 'Form_Dirty', params: [] }] }, null);
  if (!m.ok) throw new Error(m.reason);
  seedForm(db, 'F', doc);
  db.exec("INSERT INTO T (Name, Other) VALUES ('keep', 'me')");
});
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const state = (p: string) => ({ check: inFile<{ integrity_check: string }>(p, 'PRAGMA integrity_check').map((r) => r.integrity_check), rows: inFile<{ Name: string | null; Other: string | null }>(p, 'SELECT Name, Other FROM T ORDER BY Id'), size: statSync(p).size, mtime: statSync(p).mtimeMs });

for (const how of ['application', 'base'] as const) {
  test(`${how} closed while typed keys wait for the form's code: the file stays whole and is not written after the close`, async () => {
    test.setTimeout(180_000);
    const p = base();
    const { app, page } = await launchApp({ args: [p] });
    await page.getByTestId('nav-item-form-F').dblclick();
    const name = page.getByTestId('form-ctl-Name').filter({ visible: true }).first();
    await expect(name).toBeVisible({ timeout: 60_000 });
    await name.click();
    // 30 keys at once: the code of the first keeps the others waiting in the queue
    void (page as Page).keyboard.type('abcdefghijklmnopqrstuvwxyz0123', { delay: 0 }).catch(() => undefined);
    await wait(400);
    const gate = await page.evaluate(() => (window as unknown as { __bcGate(): { held: number } }).__bcGate()).catch(() => null);
    if (how === 'application') await app.close().catch(() => undefined);
    else { await page.evaluate(() => (window as unknown as { basecraft: { base: { close(): Promise<unknown> } } }).basecraft.base.close()).catch(() => undefined); await wait(2000); await app.close().catch(() => undefined); }
    await wait(1500);
    const a = state(p);
    await wait(2500);
    const b = state(p);
    console.log(`CLOSE ${how}: held at the close ${JSON.stringify(gate)}; file ${JSON.stringify(a.check)} rows ${JSON.stringify(a.rows)}`);
    expect(a.check).toEqual(['ok']);
    expect(b).toEqual(a);   // nothing written after the close
  });
}
