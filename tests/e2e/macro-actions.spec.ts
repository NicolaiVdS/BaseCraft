// Batch 16: the macro actions of Access 365 that BaseCraft added, run in the real application: objects (Select, Copy, Delete, Rename in the Navigation Pane's
// selection, never the active document; an open object refused with Access's numbers 2008 and 2009), windows (MoveAndSizeWindow in the region's unit, kept
// reachable), the hourglass and Echo, Import/Export of text and spreadsheets, the Python module editor.
import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { saveStartupOptions } from '../../src/main/db/startup';
import { seedSales } from '../../src/main/query/test-db';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import { inFile, launchApp, seedBase } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const act = (action: string, args: Record<string, string> = {}) => ({ k: 'action', action, args });
const embedded = (...items: unknown[]) => ({ embedded: { formatVersion: '1.0', items } });
const box = (kind: string, name: string, top: number, props: Record<string, unknown>, left = 1701, w = 2268) => ({ kind, name, left, top, width: w, height: 340, props });
const form = (controls: unknown[]) => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 6000, props: {}, controls }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] });
const FILES = mkdtempSync(join(tmpdir(), 'bc-macro-actions-')).replace(/\\/g, '/');

const BUTTONS: Record<string, unknown[]> = {
  selDel: [act('SelectObject', { ObjectType: 'form', ObjectName: 'FDel', InDatabaseWindow: 'yes' }), act('DeleteObject')],
  selCopy: [act('SelectObject', { ObjectType: 'form', ObjectName: 'FOther', InDatabaseWindow: 'yes' }), act('CopyObject', { NewName: 'FOtherCopy' })],
  delNothing: [act('DeleteObject')],
  delActive: [act('DeleteObject', { ObjectType: 'form', ObjectName: 'FMain' })],
  renActive: [act('RenameObject', { NewName: 'FMain2', ObjectType: 'form', OldName: 'FMain' })],
  delOpen: [act('DeleteObject', { ObjectType: 'form', ObjectName: 'FOther' })],
  move: [act('MoveAndSizeWindow', { Right: '2 cm', Down: '1 cm', Width: '12 cm', Height: '9 cm' })],
  away: [act('MoveAndSizeWindow', { Right: '5000 cm', Down: '5000 cm', Width: '1 cm', Height: '1 cm' })],
  glass: [act('DisplayHourglassPointer', { HourglassOn: 'yes' }), act('Echo', { EchoOn: 'no', StatusBarText: 'Working...' }), act('MessageBox', { Message: '"paused"', Beep: 'no', Type: 'none' })],
  exportText: [act('ImportExportText', { TransferType: 'export', TableName: 'Clients', FileName: `${FILES}/clients.csv`, HasFieldNames: 'yes' })],
  importText: [act('ImportExportText', { TransferType: 'import', TableName: 'ClientsBack', FileName: `${FILES}/clients.csv`, HasFieldNames: 'yes' })],
  importMissing: [act('ImportExportText', { TransferType: 'import', TableName: 'Nope', FileName: `${FILES}/missing.csv`, HasFieldNames: 'yes' })],
  exportSheet: [act('ImportExportSpreadsheet', { TransferType: 'export', TableName: 'Clients', FileName: `${FILES}/clients.xlsx`, HasFieldNames: 'yes' })],
  rtDel: [act('SetWarnings', { WarningsOn: 'no' }), act('DeleteObject', { ObjectType: 'form', ObjectName: 'FDel' })],
  rtRen: [act('RenameObject', { NewName: 'FDel9', ObjectType: 'form', OldName: 'FDel' })],
  rtCopy: [act('CopyObject', { NewName: 'FDelCopy', SourceObjectType: 'form', SourceObjectName: 'FDel' })],
  module: [act('OpenModule', { ModuleName: 'Utils', ProcedureName: 'second' })],
};

const seed = (overlapping: boolean) => seedBase('macro-actions', (db: DatabaseSync) => {
  seedSales(db);
  for (const n of ['FOther', 'FDel']) saveObject(db, 'form', n, form([box('textBox', 'Nom', 100, { ControlSource: 'Nom' })]), null);
  saveObject(db, 'module', 'Utils', { formatVersion: '1.0', source: 'def first():\n    pass\n\ndef second():\n    pass\n', exports: [{ name: 'first', params: [] }, { name: 'second', params: [] }] }, null);
  const buttons = Object.keys(BUTTONS).map((k, i) => box('commandButton', `b_${k}`, 100 + (i % 10) * 400, { Caption: k, OnClick: embedded(...BUTTONS[k]!) }, 5000 + Math.floor(i / 10) * 1500, 1400));
  saveObject(db, 'form', 'FMain', form([box('textBox', 'Nom', 100, { ControlSource: 'Nom' }), ...buttons]), null);
  saveStartupOptions(db, { ...DEFAULT_STARTUP, overlappingWindows: overlapping });
});
const objects = (base: string) => inFile<{ kind: string; name: string }>(base, 'SELECT kind, name FROM bc_objects').map((r) => `${r.kind}:${r.name}`);
const press = (page: Page, k: string) => page.getByTestId(`form-ctl-b_${k}`).click();
/** The Action Failed window: its number and sentence; closed. */
async function failure(page: Page): Promise<string> {
  await expect(page.getByTestId('macro-failed')).toBeVisible();
  const text = `${await page.getByTestId('macro-failed-number').innerText()} | ${(await page.getByTestId('macro-failed-message').innerText()).replace(/\s+/g, ' ')}`;
  await page.getByTestId('macro-failed-stop').click();
  return text;
}

test.describe('macro actions of batch 16', () => {
  test('SelectObject In Navigation Pane then DeleteObject / CopyObject act on that object, never on the form that runs them', async () => {
    const base = seed(false);
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      await press(page, 'selCopy');
      await expect.poll(() => objects(base)).toContain('form:FOtherCopy');
      await expect(page.getByTestId('nav-item-form-FOther')).toHaveClass(/is-selected/);   // the pane really selected it
      await press(page, 'selDel');
      await expect.poll(() => objects(base)).not.toContain('form:FDel');
      expect(objects(base)).toContain('form:FMain');
    } finally { await app.close(); }
  });

  test('a blank DeleteObject acts on the selection of the Navigation Pane (the form just opened from it: open, refused 2008), never on anything else', async () => {
    const base = seed(false);
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      await press(page, 'delNothing');
      expect(await failure(page)).toMatch(/^2008 \| .*FMain/);
      expect(objects(base)).toEqual(expect.arrayContaining(['form:FMain', 'form:FDel', 'form:FOther']));
    } finally { await app.close(); }
  });

  test('an open object cannot be deleted or renamed: Access 2008 and 2009, nothing changes', async () => {
    const base = seed(false);
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      await press(page, 'delActive');
      expect(await failure(page)).toMatch(/^2008 \| .*FMain/);
      await press(page, 'renActive');
      expect(await failure(page)).toMatch(/^2009 \| .*FMain/);
      await page.getByTestId('nav-item-form-FOther').dblclick();   // FOther open too (its own tab)
      await page.getByTestId('doc-tab-form-FMain').click();
      await press(page, 'delOpen');
      expect(await failure(page)).toMatch(/^2008 \| .*FOther/);
      expect(objects(base)).toEqual(expect.arrayContaining(['form:FMain', 'form:FOther']));
    } finally { await app.close(); }
  });

  test('MoveAndSizeWindow in the region\'s unit moves the window; a window sent far away stays reachable', async () => {
    const base = seed(true);
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      const win = page.getByTestId('owin-form-FMain');
      await press(page, 'move');
      await expect.poll(async () => (await win.boundingBox())?.width).toBeGreaterThan(440);   // 12 cm is 454 px
      const area = (await page.getByTestId('owin-area').boundingBox())!;
      let b = (await win.boundingBox())!;
      expect(Math.round(b.x - area.x)).toBeGreaterThanOrEqual(70);   // 2 cm = 76 px from the left of the area
      await press(page, 'away');
      await expect.poll(async () => { const r = (await win.boundingBox())!; return r.x < area.x + area.width - 40; }).toBe(true);
      b = (await win.boundingBox())!;
      expect(b.width).toBeGreaterThanOrEqual(220);
      expect(b.height).toBeGreaterThanOrEqual(120);
      expect(b.x).toBeLessThan(area.x + area.width - 70);   // a stretch of its title bar is inside the area
      expect(b.y).toBeLessThan(area.y + area.height - 20);
    } finally { await app.close(); }
  });

  test('the hourglass and the Echo text last while the macro waits and go with it', async () => {
    const base = seed(false);
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      await press(page, 'glass');
      await expect(page.getByTestId('macro-msgbox-ok')).toBeVisible();
      expect(await page.evaluate(() => document.body.classList.contains('bc-hourglass'))).toBe(true);
      await expect(page.getByTestId('status-message')).toContainText('Working...');
      await page.getByTestId('macro-msgbox-ok').click();
      await expect.poll(() => page.evaluate(() => document.body.classList.contains('bc-hourglass'))).toBe(false);
      await expect(page.getByTestId('status-message')).not.toContainText('Working...');
    } finally { await app.close(); }
  });

  test('ImportExportText and ImportExportSpreadsheet write and read the files the macro names (content enabled); a missing file says so', async () => {
    const base = seed(false);
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      await press(page, 'exportText');
      await expect.poll(() => existsSync(`${FILES}/clients.csv`)).toBe(true);
      expect(readFileSync(`${FILES}/clients.csv`, 'utf8').split(/\r?\n/)[0]).toMatch(/Nom/);
      await press(page, 'importText');
      await expect.poll(() => { try { return inFile<{ n: number }>(base, 'SELECT COUNT(*) AS n FROM ClientsBack')[0]!.n; } catch { return 0; } }, { timeout: 15000 }).toBeGreaterThan(0);
      await press(page, 'exportSheet');
      await expect.poll(() => existsSync(`${FILES}/clients.xlsx`)).toBe(true);
      await press(page, 'importMissing');
      expect(await failure(page)).toMatch(/^3024 \| .*missing\.csv/);
    } finally { await app.close(); }
  });

  test('OpenModule opens the module at the procedure', async () => {
    const base = seed(false);
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      await press(page, 'module');
      await expect(page.getByTestId('module-editor')).toBeVisible();
    } finally { await app.close(); }
  });

  test('a .basecraftr base: the design is closed, DeleteObject, RenameObject, CopyObject and OpenModule are refused and nothing changes', async () => {
    const base = seed(false);
    const { app, page } = await launchApp({ args: [base], runtime: true, env: FR });
    try {
      await page.getByTestId('nav-item-form-FMain').dblclick();
      for (const k of ['rtDel', 'rtRen', 'rtCopy', 'module']) {
        await press(page, k);
        expect(await failure(page), k).toMatch(/runtime|exécution/i);
      }
      await expect(page.getByTestId('module-editor')).toHaveCount(0);
    } finally { await app.close(); }
    expect(objects(base)).toEqual(expect.arrayContaining(['form:FDel']));
    expect(objects(base)).not.toContain('form:FDelCopy');
  });
});
