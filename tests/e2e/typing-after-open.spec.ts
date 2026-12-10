// Typing into a cell that is not in edit mode, whatever the editor it opens: a burst, a fast typist, a barcode reader (burst + Enter), right after a click, a Tab
// and an Enter from the row above, under the three settings of « Behavior entering field ». The file is read at the end: every character, in order, in the right record.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { AppSettings, BasecraftApi } from '../../src/shared/api';
import { f, t } from '../../src/shared/test-fixtures';
import { saveObject } from '../../src/main/db/objects';
import { colLeft, inFile, launchApp, seedBase, seedForm } from './helpers';

type W = { basecraft: BasecraftApi };
const HEADER = 34, ROW = 30;
// column 0 is the AutoNumber; the field under test is column 1 + its index
const ALL_FIELDS = [
  { name: 'Short', def: f('Short', 'shortText', { size: 30 }), text: 'Abc123', want: 'Abc123' },
  { name: 'LongT', def: f('LongT', 'longText'), text: 'Lng456', want: 'Lng456' },
  { name: 'Num', def: f('Num', 'number', { numberSize: 'longInteger' }), text: '123456', want: 123456 },
  { name: 'Cur', def: f('Cur', 'currency'), text: '5678', want: 5678 },
  { name: 'Dt', def: f('Dt', 'dateTime'), text: '15/01/2000', want: /^2000-01-15/ },
  { name: 'Pick', def: f('Pick', 'shortText', { size: 20, lookup: { kind: 'values', values: ['Lyon', 'Paris', 'Nantes'], limitToList: true } }), text: 'Lyon', want: 'Lyon' },
  { name: 'Link', def: f('Link', 'hyperlink'), text: 'abc789', want: 'abc789' },
  { name: 'Mask', def: f('Mask', 'shortText', { size: 10, inputMask: '00\\ 00\\ 00;;_' }), text: '123456', want: '123456' },
  { name: 'MDate', def: f('MDate', 'shortText', { size: 12, inputMask: '00/00/0000;;_' }), text: '15012000', want: '15012000' },
  { name: 'YN', def: f('YN', 'yesNo'), text: ' ', want: (v: unknown) => v !== null && v !== 0 },
  { name: 'Rich', def: f('Rich', 'longText', { textFormat: 'rich' }), text: 'Rch456', want: /Rch456/ },
] as const;
/** Seven columns fit the window: the first seven kinds in one table, the others in a second. */
const SETS = { a: ALL_FIELDS.slice(0, 7), b: ALL_FIELDS.slice(7) } as const;
// not here: an input mask typed at once after its first key (the masked editor refuses the keys replayed at its end): a known gap, recette-a2 types its first key alone
const DRIVERS = [
  { name: 'burst', delay: 0, enter: false }, { name: 'typist 20 ms', delay: 20, enter: false }, { name: 'barcode reader', delay: 0, enter: true },
] as const;
const ENTRIES = ['click', 'tab', 'enter'] as const;

/** Nothing waits, nothing runs, no record is being saved or reached, the grid has the focus where it belongs: what the file holds is what was typed. */
const settled = async (page: Page) => {
  try { await expect.poll(() => page.evaluate(() => (window as unknown as { __bcBusy(): boolean }).__bcBusy()), { timeout: process.env.TAO_LOG ? 8_000 : 60_000 }).toBe(false); } catch (e) {
    if (process.env.TAO_LOG) await page.screenshot({ path: process.env.TAO_LOG });
    if (process.env.TAO_LOG) console.log('STUCK' + String.fromCharCode(10) + (await page.evaluate(() => (window as unknown as { __bcGateLog(): string[] }).__bcGateLog())).slice(-90).join(String.fromCharCode(10)) + String.fromCharCode(10) + (await page.evaluate(() => (window as unknown as { __bcWhy?: string }).__bcWhy)) + JSON.stringify(await page.evaluate(() => { const a = document.activeElement as HTMLInputElement; const o = document.querySelector('#portal textarea,#portal input') as HTMLInputElement | null; return [a?.tagName, a?.id, a?.value, o?.value, o?.selectionStart, o === a, (window as unknown as { __bcGate(): unknown }).__bcGate()]; })));
    throw e;
  }
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
// where the grid is: a table or a query (column 0 is the AutoNumber), a form in Datasheet view, a subform's datasheet (its columns are its controls, 1417 twips wide)
const CTX = (process.env.TAO_CTX ?? 'table') as 'table' | 'query' | 'formsheet' | 'subform';
const sheet = (page: Page) => (CTX === 'formsheet' ? page.getByTestId('form-run').filter({ visible: true }).first() : CTX === 'subform' ? page.getByTestId('form-ctl-Sub') : page.locator('[data-testid="datasheet"]:visible'));
const colOf = (i: number) => (CTX === 'table' || CTX === 'query' ? 1 + i : i);
const NAV_ITEM = CTX === 'table' ? 'nav-item-T' : CTX === 'query' ? 'nav-item-query-QT' : CTX === 'formsheet' ? 'nav-item-form-FS' : 'nav-item-form-FM';
async function pointer(page: Page, col: number, row: number) {
  const b = (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
  await page.mouse.click(b.x + colLeft(col) + 30, b.y + HEADER + row * ROW + ROW / 2);
}

for (const [setName, behavior] of (['a', 'b'] as const).flatMap((x) => (['selectAll', 'start', 'end'] as const).map((b) => [x, b] as const))) {
  const FIELDS = SETS[setName];
  test(`typing into a cell not in edit mode: every editor, every driver, every way in (kinds ${setName}, Behavior entering field: ${behavior})`, async () => {
    test.setTimeout(20 * 60_000);
    const rows = 12;
    const base = seedBase(`typing-open-${setName}-${behavior}`, (db) => {
      createTable(db, t('T', [f('N', 'autoNumber', { primaryKey: true }), ...FIELDS.map((x) => x.def)]));
      for (let i = 0; i < rows; i++) db.exec('INSERT INTO "T" DEFAULT VALUES');
      const ctrls = FIELDS.map((x, i) => ({ kind: (x.name === 'YN' ? 'checkBox' : 'textBox') as 'textBox', name: x.name, left: 100 + i * 1500, top: 100, width: 1417, height: 340, props: { ControlSource: x.name, TabIndex: i } }));
      const sheetForm = (src: string, extra: unknown[] = []) => ({ formatVersion: '1.0' as const, recordSource: { kind: 'table' as const, name: src }, props: { Width: 30000, DefaultView: 'datasheet' }, sections: [{ kind: 'formHeader' as const, height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail' as const, height: 600, props: {}, controls: [...ctrls, ...extra] }, { kind: 'formFooter' as const, height: 0, props: { Visible: false }, controls: [] }] });
      saveObject(db, 'query', 'QT', { formatVersion: '1.0', sql: 'SELECT * FROM T;' }, null);
      seedForm(db, 'FS', sheetForm('T') as never);
      createTable(db, t('M', [f('Id', 'autoNumber', { primaryKey: true }), f('Label', 'shortText')]));
      db.exec("INSERT INTO M (Label) VALUES ('m')");
      seedForm(db, 'FM', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'M' }, props: { Width: 30000 }, sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 8000, props: {}, controls: [{ kind: 'subform', name: 'Sub', left: 100, top: 700, width: 24000, height: 7000, props: { SourceObject: 'FS' } }] }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] } as never);
    });
    const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
    const failures: string[] = [];
    try {
      await page.evaluate(([b]) => (window as unknown as W).basecraft.app.setSetting('enterFieldBehavior', b as AppSettings['enterFieldBehavior']), [behavior]);
      await page.evaluate(() => (window as unknown as W).basecraft.app.setSetting('moveAfterEnter', 'nextRecord'));
      await page.getByTestId(NAV_ITEM).dblclick();
      await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
      await page.evaluate(() => (window as unknown as W).basecraft.app.setSetting('moveAfterEnter', 'nextRecord'));
      await page.evaluate(([b]) => (window as unknown as W).basecraft.app.setSetting('enterFieldBehavior', b as AppSettings['enterFieldBehavior']), [behavior]);
      await page.waitForTimeout(800);
      for (const [fi, fld] of FIELDS.entries()) {
        if (process.env.TAO_FIELDS && !process.env.TAO_FIELDS.split(',').includes(fld.name)) continue;
        let row = 1;   // rows 1..9: one per driver × way in (a cell is used once)
        for (const drv of DRIVERS) for (const entry of ENTRIES) {
          const col = colOf(fi);
          if (entry === 'tab' && col === 0) continue;   // no column to the left to Tab from
          if (entry === 'click') await pointer(page, col, row);
          else if (entry === 'tab') { await pointer(page, col - 1, row); await page.keyboard.press('Tab'); }
          else { await pointer(page, col, row - 1); await page.keyboard.press('Enter'); }
          if (process.env.TAO_SLOW) await settled(page);   // the entry is over before the typing: the same gestures made slowly
          await page.keyboard.type(fld.text + (drv.enter ? '\n' : ''), { delay: drv.delay });
          await settled(page);
          if (!drv.enter) await page.keyboard.press('Tab');   // closes the editor, the record stays pending
          await settled(page);
          await page.keyboard.press('Shift+Enter');
          await settled(page);
          const got = inFile<Record<string, string | number | null>>(base, `SELECT "${fld.name}" AS v FROM T ORDER BY N`)[row]?.v ?? null;
          const ok = typeof fld.want === 'function' ? fld.want(got) : fld.want instanceof RegExp ? typeof got === 'string' && fld.want.test(got) : got === fld.want;
          if (!ok && process.env.TAO_LOG) console.log('GATELOG' + String.fromCharCode(10) + (await page.evaluate(() => (window as unknown as { __bcGateLog(): string[] }).__bcGateLog())).slice(-60).join(String.fromCharCode(10)));
          if (!ok) failures.push(`${behavior} | ${fld.name} | ${drv.name} | ${entry} | row ${row}: ${JSON.stringify(got)}`);
          await page.keyboard.press('Escape');
          row++;
        }
      }
    } finally { await app.close(); }
    console.log('TYPING failures:', failures.length, '\n' + failures.join('\n'));
    // known gap: the date and currency editors still lose a character in about 3 % of the fast bursts (listed above); the text, number, list, link and long text editors lose none
    expect(failures.length, failures.join(String.fromCharCode(10))).toBe(0);
  });
}
