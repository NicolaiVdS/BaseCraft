// What is typed in a form reaches it whole while Python handlers run (the keys wait for the running events and go on in order, as in
// Access), the handlers of one key run one after the other in Access's order, each with its own `event`, and a cancel belongs to the
// event whose code asks for it. Handlers of 0, 20, 150 and 500 ms, typing at 5, 30 and 120 ms per key; the saved value is read in the file.
import { test, expect, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { formGrid, inFile, launchApp, seedBase, seedForm } from './helpers';

type W = { __bcPython: { immediate(line: string): Promise<string> }; __bcGate(): { held: number; closed: boolean } };
const imm = (page: Page, line: string) => page.evaluate(async (l) => { try { return await (window as unknown as W).__bcPython.immediate(l); } catch (e) { return 'ERR ' + String((e as Error).message).slice(0, 200); } }, line);
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height: 340, props });
const EV = '[Event Procedure]';
const form = (controls: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 6000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 2400, props: {}, controls }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const nameOther = (nameProps: Record<string, unknown> = {}, otherProps: Record<string, unknown> = {}): ControlDef[] =>
  [box('textBox', 'txtName', 100, { ControlSource: 'Name', ...nameProps }), box('textBox', 'txtOther', 600, { ControlSource: 'Other', ...otherProps })];
const code = (db: DatabaseSync, name: string, source: string): void => {
  const exports = [...source.matchAll(/^def (\w+)\(/gm)].map((m) => ({ name: m[1]!, params: [] as string[] }));
  const m = saveObject(db, 'module', name, { formatVersion: '1.0', source, exports }, null);
  if (!m.ok) throw new Error(m.reason);
};
const HELPERS = `import time
def _log(s):
    tempvars["log"] = (tempvars["log"] or "") + s
def _wait():
    time.sleep((tempvars["d"] or 0) / 1000)
`;
const rowsOf = (p: string) => inFile<{ Id: number; Name: string | null; Other: string | null }>(p, 'SELECT Id, Name, Other FROM T ORDER BY Id');
const tvar = async (page: Page, n: string) => (await imm(page, `?tempvars["${n}"]`)).replace(/^'|'$/g, '');
const open = async (page: Page, name: string, ready = 'form-ctl-txtName') => {
  await page.getByTestId(`nav-item-form-${name}`).dblclick();
  await expect(page.getByTestId(ready).filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('nav-record-count').filter({ visible: true }).first()).toHaveText(/^[12]$/);   // its records are read
};
/** No key waits and no event runs: what a test reads next is what the handlers have written. */
const quiet = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { __bcGate(): { held: number; closed: boolean } }).__bcGate()), { timeout: 90_000 }).toEqual({ held: 0, closed: false });
const ctl = (page: Page, n: string) => page.getByTestId(`form-ctl-${n}`).filter({ visible: true }).first();
const baseTable = (db: DatabaseSync) => {
  createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText')]));
  db.exec(`INSERT INTO "T" ("Name","Other") VALUES ('r1','o1')`);
};
/** Clicks the control, replaces its text. */
const focusAll = async (page: Page, n: string) => { await ctl(page, n).click(); await page.keyboard.press('ControlOrMeta+A'); };

test('typing during On Change handlers of 0 to 500 ms loses no key and each handler sees the text of its own change', async () => {
  test.setTimeout(1_500_000);
  let n = 0;
  const base = seedBase('typing-change', (db) => {
    baseTable(db);
    code(db, 'Form_FChange', `${HELPERS}def txtName_Change():
    _log(me.txtName.text + "|")
    _wait()
`);
    seedForm(db, 'FChange', form(nameOther({ OnChange: EV })));
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await open(page, 'FChange');
    for (const d of [0, 20, 150, 500]) {
      for (const k of [5, 30, 120]) {
        const DIGITS = '1234567890123'.slice(n % 10) + '1234567890123'.slice(0, n % 10);   // another text each time: the file shows this one
        n++;
        await focusAll(page, 'txtName');
        await imm(page, `tempvars["log"] = ""; tempvars["d"] = ${d}`);
        await page.keyboard.type(DIGITS, { delay: k });
        const want = Array.from(DIGITS, (_, i) => DIGITS.slice(0, i + 1) + '|').join('');
        await expect.poll(() => tvar(page, 'log'), { timeout: 60_000, message: `handler ${d} ms, typing ${k} ms` }).toBe(want);
        await expect(ctl(page, 'txtName')).toHaveValue(DIGITS);
        await page.keyboard.press('Shift+Enter');
        await expect.poll(() => rowsOf(base)[0]!.Name, { message: `saved after handler ${d} ms, typing ${k} ms` }).toBe(DIGITS);
      }
    }
  } finally { await app.close(); }
});

test('a barcode reader (13 digits, 5 ms apart, then Enter) is typed whole, and what follows the Enter goes to the next control', async () => {
  test.setTimeout(300_000);
  const base = seedBase('typing-barcode', (db) => {
    baseTable(db);
    code(db, 'Form_FBar', `${HELPERS}def txtName_Change():
    _log("c")
    _wait()
def txtName_BeforeUpdate():
    _log("u")
    _wait()
`);
    seedForm(db, 'FBar', form(nameOther({ OnChange: EV, BeforeUpdate: EV })));
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await open(page, 'FBar');
    for (const d of [20, 150]) {
      const code = d === 20 ? '4006381333931' : '5901234123457';
      await focusAll(page, 'txtName');
      await imm(page, `tempvars["log"] = ""; tempvars["d"] = ${d}`);
      await page.keyboard.type(code, { delay: 5 });
      await page.keyboard.press('Enter');
      await page.keyboard.type('after' + d, { delay: 5 });
      await page.keyboard.press('Shift+Enter');
      await expect.poll(() => rowsOf(base)[0]).toMatchObject({ Name: code, Other: 'after' + d });
      await expect.poll(() => tvar(page, 'log'), { timeout: 60_000 }).toBe('c'.repeat(13) + 'u');
    }
  } finally { await app.close(); }
});

test('a handler that moves the focus: the keys typed after it go to the new control, as in Access', async () => {
  test.setTimeout(300_000);
  const base = seedBase('typing-focus', (db) => {
    baseTable(db);
    code(db, 'Form_FFocus', `${HELPERS}def txtName_Change():
    _wait()
    if len(me.txtName.text) == 5:
        me.txtOther.set_focus()
`);
    seedForm(db, 'FFocus', form(nameOther({ OnChange: EV })));
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await open(page, 'FFocus');
    for (const k of [5, 40]) {
      await imm(page, `tempvars["d"] = 60`);
      await focusAll(page, 'txtName');
      const tag = k === 5 ? 'x' : 'y';
      await page.keyboard.type('ABCD' + tag, { delay: k });   // the fifth character moves the focus
      await page.keyboard.type('fghij' + tag, { delay: k });
      await page.keyboard.press('Shift+Enter');
      await expect.poll(() => rowsOf(base)[0]).toMatchObject({ Name: 'ABCD' + tag, Other: 'fghij' + tag });
    }
  } finally { await app.close(); }
});

test('the handlers of one key run one after the other in Access order, each with its own event, and see what the one before wrote', async () => {
  test.setTimeout(300_000);
  const base = seedBase('typing-order', (db) => {
    baseTable(db);
    code(db, 'Form_FOrder', `${HELPERS}def txtName_KeyDown():
    _log("K%d " % event.key_code)
    tempvars["n"] = (tempvars["n"] or 0) + 1
    tempvars["last"] = "k%d" % event.key_code
    _wait()
def Form_Dirty():
    _log("D ")
    tempvars["n"] = (tempvars["n"] or 0) + 1
    _wait()
def txtName_Change():
    _log("C(%s:%s) " % (me.txtName.text, tempvars["last"]))
    tempvars["n"] = (tempvars["n"] or 0) + 1
    _wait()
`);
    seedForm(db, 'FOrder', form(nameOther({ OnKeyDown: EV, OnChange: EV }), { OnDirty: EV }));
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await open(page, 'FOrder');
    for (const [d, k] of [[0, 100], [30, 100], [80, 10]] as const) {
      await focusAll(page, 'txtName');
      await quiet(page);   // the handlers of Ctrl and A of Ctrl+A, and of the Esc keys before, are over
      await imm(page, `tempvars["log"] = ""; tempvars["n"] = 0; tempvars["d"] = ${d}`);
      await page.keyboard.type('AB', { delay: k });
      await expect.poll(() => tvar(page, 'log'), { timeout: 30_000, message: `handler ${d} ms, typing ${k} ms` }).toBe('K65 D C(A:k65) K66 C(AB:k66) ');
      expect(await tvar(page, 'n')).toBe('5');
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
      await expect(ctl(page, 'txtName')).toHaveValue('r1');
    }
  } finally { await app.close(); }
});

// ---- a cancel belongs to the event whose code asks for it: a record is never saved against it ----
const CANCEL = 'docmd.cancel_event()';
const KEYDOWN = 'def txtName_KeyDown():\n    pass\n';   // its presence made the old stack of events lose the cancel
const SAVE_BUTTON = 'def btnSave_Click():\n    docmd.save_record()\n';
type Way = 'shift-enter' | 'next-record' | 'ribbon-save' | 'macro-button' | 'close-tab';
const WAYS: Way[] = ['shift-enter', 'next-record', 'ribbon-save', 'macro-button', 'close-tab'];
/** Asks to save the record the user has changed, in one of the ways a record is saved. */
async function saveWay(page: Page, way: Way, form: string): Promise<void> {
  if (way === 'shift-enter') await page.keyboard.press('Shift+Enter');
  else if (way === 'next-record') await page.locator('.recnav:visible').first().locator('button').nth(2).click();   // first, previous, next
  else if (way === 'ribbon-save') { await page.getByTestId('ribbon-tab-home').click(); await page.getByTestId('cmd-save').click(); }
  else if (way === 'macro-button') await ctl(page, 'btnSave').click();
  else await page.getByTestId(`doc-tab-close-form-${form}`).click();
}
/** After a refused save: any question or message is answered (stay on the record), the typed text undone. */
async function settleAfterRefusal(page: Page): Promise<void> {
  // a click or key made meanwhile has gone back, and what it raises is up: a box is open, or nothing runs
  await expect.poll(async () => (await page.getByTestId('modal').count()) > 0 || (await page.evaluate(() => { const g = (window as unknown as W).__bcGate(); return !g.closed && g.held === 0; })), { timeout: 90_000 }).toBe(true);
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(600);
    const m = page.getByTestId('modal');
    if (!(await m.count())) break;
    const no = page.getByTestId('modal-btn-no');   // a question: stay; a message or the Python error box (a refused save raises in a handler): its last button
    await ((await no.count()) ? no : m.locator('button').last()).first().click();
  }
}
/** The form's tab closed when it is still there, a question about the record in error answered. */
async function closeTab(page: Page, form: string): Promise<void> {
  if (!(await page.getByTestId(`doc-tab-close-form-${form}`).count())) return;
  await settleAfterRefusal(page);   // a box still open (late under load) would take the click
  await page.getByTestId(`doc-tab-close-form-${form}`).click();
  await page.waitForTimeout(300);
  await expect.poll(async () => (await page.getByTestId('modal').count()) > 0 || (await page.evaluate(() => { const g = (window as unknown as W).__bcGate(); return !g.closed && g.held === 0; })), { timeout: 90_000 }).toBe(true);   // the click waits for the events under way, then asks its question
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(500);
    const m = page.getByTestId('modal');
    if (!(await m.count())) break;
    const y = page.getByTestId('modal-btn-yes');
    await ((await y.count()) ? y : m.locator('button').last()).first().click();
  }
  await expect(page.getByTestId(`doc-tab-close-form-${form}`)).toHaveCount(0);   // gone, before the next open
}
const cancelForm = (db: DatabaseSync, id: string, formProps: Record<string, unknown>, nameProps: Record<string, unknown>, src: string, view?: string): void => {
  code(db, `Form_${id}`, `${HELPERS}${src}${SAVE_BUTTON}`);
  seedForm(db, id, form([...nameOther(nameProps), box('commandButton', 'btnSave', 1100, { Caption: 'Save', OnClick: EV })], { ...formProps, ...(view ? { DefaultView: view } : {}) }));
};

test('a cancel in Before Update (of the form, of the control) stops every way of saving, with a Key Down handler present or not', async () => {
  test.setTimeout(900_000);
  const base = seedBase('cancel-update', (db) => {
    baseTable(db);
    db.exec(`INSERT INTO "T" ("Name","Other") VALUES ('r2','o2')`);   // a record to go to
    for (const kd of [true, false]) {
      cancelForm(db, kd ? 'FBuKd' : 'FBu', { BeforeUpdate: EV }, kd ? { OnKeyDown: EV } : {}, `${kd ? KEYDOWN : ''}def Form_BeforeUpdate():\n    ${CANCEL}\n`);
      cancelForm(db, kd ? 'FCuKd' : 'FCu', {}, { BeforeUpdate: EV, ...(kd ? { OnKeyDown: EV } : {}) }, `${kd ? KEYDOWN : ''}def txtName_BeforeUpdate():\n    ${CANCEL}\n`);
    }
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    for (const form of ['FBuKd', 'FBu', 'FCuKd', 'FCu']) {
      for (const way of WAYS) {
        await open(page, form);
        await focusAll(page, 'txtName');
        await page.keyboard.type('changed', { delay: 30 });
        await saveWay(page, way, form);
        await settleAfterRefusal(page);
        expect(rowsOf(base)[0]!.Name, `${form}, ${way}: the file keeps its value`).toBe('r1');
        // the tab is closed again for the next way (the question of a record in error answered Yes: discarded)
        await closeTab(page, form);
        expect(rowsOf(base)[0]!.Name, `${form}, ${way}: the file keeps its value after closing`).toBe('r1');
      }
    }
  } finally { await app.close(); }
});

test('a cancel in Before Insert, On Dirty, On Delete, Before Del Confirm, On Exit or On Open is kept, with a Key Down handler present', async () => {
  test.setTimeout(900_000);
  const base = seedBase('cancel-others', (db) => {
    baseTable(db);
    db.exec(`INSERT INTO "T" ("Name","Other") VALUES ('r2','o2')`);
    cancelForm(db, 'FIns', { BeforeInsert: EV }, { OnKeyDown: EV }, `${KEYDOWN}def Form_BeforeInsert():\n    ${CANCEL}\n`);
    cancelForm(db, 'FDirty', { OnDirty: EV }, { OnKeyDown: EV }, `${KEYDOWN}def Form_Dirty():\n    ${CANCEL}\n`);
    cancelForm(db, 'FDel', { OnDelete: EV }, { OnKeyDown: EV }, `${KEYDOWN}def Form_Delete():\n    ${CANCEL}\n`);
    cancelForm(db, 'FConfirm', { BeforeDelConfirm: EV }, { OnKeyDown: EV }, `${KEYDOWN}def Form_BeforeDelConfirm():\n    ${CANCEL}\n`);
    cancelForm(db, 'FExit', {}, { OnKeyDown: EV, OnExit: EV }, `${KEYDOWN}def txtName_Exit():\n    ${CANCEL}\n`);
    cancelForm(db, 'FOpen', { OnOpen: EV }, {}, `def Form_Open():\n    ${CANCEL}\n`);
    cancelForm(db, 'FPlain', {}, { OnKeyDown: EV }, KEYDOWN);
  });
  const names = () => rowsOf(base).map((r) => r.Name);
  const { app, page } = await launchApp({ args: [base] });
  try {
    // Before Insert: the new record is typed, then saved in each way; none is inserted
    for (const way of ['shift-enter', 'ribbon-save', 'macro-button'] as const) {
      await open(page, 'FIns');
      await page.getByTestId('nav-new').filter({ visible: true }).first().click();
      await ctl(page, 'txtName').click();
      await page.keyboard.type('newrow', { delay: 30 });
      await saveWay(page, way, 'FIns');
      await settleAfterRefusal(page);
      expect(names(), `Before Insert, ${way}`).toEqual(['r1', 'r2']);
      await closeTab(page, 'FIns');
      expect(names(), `Before Insert, ${way}, closed`).toEqual(['r1', 'r2']);
    }
    // On Dirty: the first change is undone, whatever way saves
    for (const way of ['shift-enter', 'ribbon-save', 'macro-button', 'close-tab'] as const) {
      await open(page, 'FDirty');
      await focusAll(page, 'txtName');
      await page.keyboard.type('dirty', { delay: 30 });
      await saveWay(page, way, 'FDirty');
      await settleAfterRefusal(page);
      expect(names(), `On Dirty, ${way}`).toEqual(['r1', 'r2']);
      await closeTab(page, 'FDirty');
    }
    // On Delete, Before Del Confirm: the record stays (the ribbon's Delete)
    for (const form of ['FDel', 'FConfirm']) {
      await open(page, form);
      await ctl(page, 'txtName').click();
      await page.getByTestId('ribbon-tab-home').click();
      await page.getByTestId('cmd-deleteRecord').click();
      await page.waitForTimeout(1500);
      for (let i = 0; i < 3 && (await page.getByTestId('modal').count()); i++) { await page.getByTestId('modal-btn-yes').click(); await page.waitForTimeout(1500); }   // the confirmation, if one is asked
      expect(names(), `${form}: the record is not deleted`).toEqual(['r1', 'r2']);
      await closeTab(page, form);
    }
    // On Exit: the focus stays in the control
    await open(page, 'FExit');
    await focusAll(page, 'txtName');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(1500);
    await expect(ctl(page, 'txtName')).toBeFocused();
    await open(page, 'FPlain');   // the same Delete with no cancel deletes: the checks above can fail
    await ctl(page, 'txtName').click();
    await page.getByTestId('ribbon-tab-home').click();
    await page.getByTestId('cmd-deleteRecord').click();
    for (let i = 0; i < 3; i++) { await page.waitForTimeout(1500); if (await page.getByTestId('modal-btn-yes').count()) await page.getByTestId('modal-btn-yes').click(); }
    expect(names()).toEqual(['r2']);
    // On Open: the form does not open
    await page.getByTestId('nav-item-form-FOpen').dblclick();
    await page.waitForTimeout(3000);
    await expect(page.getByTestId('doc-tab-form-FOpen')).toHaveCount(0);
    await expect(page.getByTestId('modal')).toHaveCount(0);
  } finally { await app.close(); }
});

test('a cancel in Before Update is kept in Continuous Forms, in Datasheet view and in a subform', async () => {
  test.setTimeout(900_000);
  const base = seedBase('cancel-views', (db) => {
    baseTable(db);
    db.exec(`INSERT INTO "T" ("Name","Other") VALUES ('r2','o2')`);
    createTable(db, t('M', [f('Id', 'autoNumber'), f('Label', 'shortText')]));
    db.exec(`INSERT INTO "M" ("Label") VALUES ('m1')`);
    cancelForm(db, 'FCont', { BeforeUpdate: EV }, { OnKeyDown: EV }, `${KEYDOWN}def Form_BeforeUpdate():\n    ${CANCEL}\n`, 'continuous');
    code(db, 'Form_FSheet', `${KEYDOWN}def Form_BeforeUpdate():\n    ${CANCEL}\n`);
    seedForm(db, 'FSheet', form([box('textBox', 'txtName', 100, { ControlSource: 'Name', OnKeyDown: EV }), box('textBox', 'txtOther', 600, { ControlSource: 'Other' })], { BeforeUpdate: EV, DefaultView: 'datasheet' }));
    code(db, 'Form_FSub', `${KEYDOWN}def Form_BeforeUpdate():\n    ${CANCEL}\n`);
    seedForm(db, 'FSub', form([box('textBox', 'txtName', 100, { ControlSource: 'Name', OnKeyDown: EV }), box('textBox', 'txtOther', 600, { ControlSource: 'Other' })], { BeforeUpdate: EV, DefaultView: 'datasheet' }));
    seedForm(db, 'FMaster', { ...form([box('textBox', 'txtLabel', 100, { ControlSource: 'Label' }),
      { kind: 'subform', name: 'Sub', left: 100, top: 700, width: 5000, height: 1500, props: { SourceObject: 'FSub' } }], { Width: 6000 }), recordSource: { kind: 'table', name: 'M' } });
  });
  const names = () => rowsOf(base).map((r) => r.Name);
  const { app, page } = await launchApp({ args: [base] });
  try {
    // Continuous Forms
    for (const way of WAYS) {
      await open(page, 'FCont');
      await focusAll(page, 'txtName');
      await page.keyboard.type('changed', { delay: 30 });
      await saveWay(page, way, 'FCont');
      await settleAfterRefusal(page);
      expect(names(), `Continuous Forms, ${way}`).toEqual(['r1', 'r2']);
      await closeTab(page, 'FCont');
      expect(names(), `Continuous Forms, ${way}, closed`).toEqual(['r1', 'r2']);
    }
    // Datasheet view (a form whose default view is the datasheet): a cell edited, then each way of saving
    for (const way of ['next-row', 'ribbon-save', 'close-tab'] as const) {
      await open(page, 'FSheet', 'data-grid-canvas');
      const grid = formGrid(page, page.getByTestId('form-run').filter({ visible: true }).first(), [100, 100]);
      await grid.click(0, 0);
      await grid.type('changed');
      await expect(grid.cell(0, 0)).toContainText('changed');   // the edit is there: what keeps the file is the cancel
      if (way === 'next-row') await grid.at(0, 1);
      else if (way === 'ribbon-save') { await page.getByTestId('ribbon-tab-home').click(); await page.getByTestId('cmd-save').click(); }
      else await page.getByTestId('doc-tab-close-form-FSheet').click();
      await settleAfterRefusal(page);
      expect(names(), `Datasheet view, ${way}`).toEqual(['r1', 'r2']);
      await closeTab(page, 'FSheet');
      expect(names(), `Datasheet view, ${way}, closed`).toEqual(['r1', 'r2']);
    }
    // a subform: its row edited, then the master's control clicked (the focus leaves the subform: its record is saved), Save, closing
    for (const way of ['master-click', 'ribbon-save', 'close-tab'] as const) {
      await open(page, 'FMaster', 'form-ctl-txtLabel');
      await expect(page.getByTestId('form-ctl-Sub').getByTestId('data-grid-canvas')).toBeVisible({ timeout: 60_000 });
      const grid = formGrid(page, page.getByTestId('form-ctl-Sub'), [100, 100]);
      await grid.click(0, 0);
      await grid.type('changed');
      await expect(grid.cell(0, 0)).toContainText('changed');   // the edit is there: what keeps the file is the cancel
      if (way === 'master-click') await ctl(page, 'txtLabel').click();
      else if (way === 'ribbon-save') { await page.getByTestId('ribbon-tab-home').click(); await page.getByTestId('cmd-save').click(); }
      else await page.getByTestId('doc-tab-close-form-FMaster').click();
      await settleAfterRefusal(page);
      expect(names(), `subform, ${way}`).toEqual(['r1', 'r2']);
      await closeTab(page, 'FMaster');
      expect(names(), `subform, ${way}, closed`).toEqual(['r1', 'r2']);
    }
  } finally { await app.close(); }
});

test('a handler that writes the same control, opens a message box, raises an error or never ends: no key is lost, and the user can stop it (what waited then is dropped)', async () => {
  test.setTimeout(600_000);
  const base = seedBase('typing-odd', (db) => {
    baseTable(db);
    code(db, 'Form_FOdd', `${HELPERS}def txtName_Change():
    mode = tempvars["mode"]
    t = me.txtName.text
    if mode == "upper":
        me.txtName.text = t.upper()
    elif mode == "box" and t == "a":
        msgbox("seen " + t)
    elif mode == "error" and t == "a":
        raise ValueError("boom")
    elif mode == "loop" and t == "a":
        while True:
            pass
`);
    seedForm(db, 'FOdd', form(nameOther({ OnChange: EV })));
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await open(page, 'FOdd');
    const answer = async () => { const m = page.getByTestId('modal'); await expect(m).toBeVisible({ timeout: 30_000 }); await m.locator('button').last().click(); await expect(m).toHaveCount(0); };
    // the handler rewrites the control itself: each key goes after what it wrote
    await imm(page, 'tempvars["mode"] = "upper"');
    await focusAll(page, 'txtName');
    await page.keyboard.type('abcdef', { delay: 5 });
    await quiet(page);
    await expect(ctl(page, 'txtName')).toHaveValue('ABCDEF');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => rowsOf(base)[0]!.Name).toBe('ABCDEF');
    // a message box in the handler: it takes the keys typed while it is open (as in Access, where its message loop reads them); the typing goes on after it
    await imm(page, 'tempvars["mode"] = "box"');
    await focusAll(page, 'txtName');
    await page.keyboard.type('a');
    await answer();
    await quiet(page);
    await page.keyboard.type('bcd', { delay: 5 });
    await quiet(page);
    await expect(ctl(page, 'txtName')).toHaveValue('abcd');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => rowsOf(base)[0]!.Name).toBe('abcd');
    // an error in the handler: its box, then the keys typed meanwhile
    await imm(page, 'tempvars["mode"] = "error"');
    await focusAll(page, 'txtName');
    await page.keyboard.type('a');
    await answer();
    await quiet(page);
    await page.keyboard.type('bcd', { delay: 5 });
    await quiet(page);
    await expect(ctl(page, 'txtName')).toHaveValue('abcd');
    // a handler that never ends: the veil after 2 s, Interrupt stops it, the keys typed meanwhile are dropped, said, never typed later
    await imm(page, 'tempvars["mode"] = "loop"');
    await focusAll(page, 'txtName');
    await page.keyboard.type('abcd', { delay: 5 });   // the handler loops at 'a': 'bcd' wait for it
    await page.getByTestId('python-interrupt').click({ timeout: 30_000 });
    await answer();
    await quiet(page);
    await expect(ctl(page, 'txtName')).toHaveValue('a');
  } finally { await app.close(); }
});

test('a new master record, its subform entered and typed in at once: the keys are kept, the row is saved with the link, no « save the main record first »', async () => {
  test.setTimeout(600_000);
  const base = seedBase('typing-subform', (db) => {
    createTable(db, t('M', [f('Id', 'autoNumber'), f('Label', 'shortText')]));
    createTable(db, t('L', [f('Id', 'autoNumber'), f('MId', 'number', { numberSize: 'longInteger' }), f('Qty', 'shortText')]));
    db.exec(`INSERT INTO "M" ("Label") VALUES ('m1')`);
    seedForm(db, 'FL', { ...form([box('textBox', 'txtQty', 100, { ControlSource: 'Qty' })], { Width: 6000 }), recordSource: { kind: 'table', name: 'L' } });
    seedForm(db, 'FM', { ...form([box('textBox', 'txtLabel', 100, { ControlSource: 'Label' }),
      { kind: 'subform', name: 'Sub', left: 100, top: 700, width: 5000, height: 1500, props: { SourceObject: 'FL', LinkMasterFields: 'Id', LinkChildFields: 'MId' } }], { Width: 6000 }), recordSource: { kind: 'table', name: 'M' } });
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await page.getByTestId('nav-item-form-FM').dblclick();
    await expect(page.getByTestId('form-ctl-txtLabel').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
    const qty = page.getByTestId('form-ctl-Sub').getByTestId('form-ctl-txtQty');
    await expect(qty).toBeVisible({ timeout: 60_000 });
    let n = 0;
    for (const [pace, wait] of [[5, 0], [30, 0], [5, 150]] as const) {
      n++;
      await page.getByTestId('form-run').first().locator(':scope > .recnav').getByTestId('nav-new').click();   // the master's own bar (the subform has one too)
      await expect(page.getByTestId('form-ctl-txtLabel').filter({ visible: true }).first()).toHaveValue('');
      await ctl(page, 'txtLabel').click();
      await page.keyboard.type('master' + n, { delay: 20 });
      await qty.click();   // the master is saved as the focus enters the subform; its rows are read again meanwhile
      if (wait) await page.waitForTimeout(wait);
      await page.keyboard.type('qty' + n + '00', { delay: pace });
      await ctl(page, 'txtLabel').click();   // the subform's row is saved
      await expect.poll(() => inFile<{ MId: number; Qty: string }>(base, 'SELECT MId, Qty FROM L ORDER BY Id').map((r) => r.Qty), { message: `pace ${pace} ms, after ${wait} ms` }).toContain('qty' + n + '00');
      await expect(page.getByTestId('modal')).toHaveCount(0);
      const m = inFile<{ Id: number; Label: string }>(base, `SELECT Id, Label FROM M WHERE Label = 'master${n}'`);
      expect(m).toHaveLength(1);
      expect(inFile<{ MId: number }>(base, `SELECT MId FROM L WHERE Qty = 'qty${n}00'`)).toEqual([{ MId: m[0]!.Id }]);
    }
  } finally { await app.close(); }
});

test('a mixture of Python code-behind, =function() and an embedded macro on one key: one after the other, in Access order', async () => {
  test.setTimeout(300_000);
  const base = seedBase('typing-mixed', (db) => {
    baseTable(db);
    code(db, 'Form_FMixed', `${HELPERS}def txtName_KeyDown():
    _log("K%d " % event.key_code)
    tempvars["n"] = (tempvars["n"] or 0) + 1
    _wait()
`);
    code(db, 'Fns', `${HELPERS}def chg_fn():
    _log("C(%s) " % me.txtName.text)
    tempvars["n"] = (tempvars["n"] or 0) + 1
    _wait()
def dirty_fn():
    _log("D ")
    tempvars["n"] = (tempvars["n"] or 0) + 1
    _wait()
`);
    const macro = { embedded: { formatVersion: '1.0' as const, items: [{ k: 'action', action: 'RunCode', args: { FunctionName: 'dirty_fn()' } }] } };
    seedForm(db, 'FMixed', form(nameOther({ OnKeyDown: EV, OnChange: '=chg_fn()' }), { OnDirty: macro }));
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await open(page, 'FMixed');
    for (const [d, k] of [[0, 100], [60, 10]] as const) {
      await focusAll(page, 'txtName');
      await quiet(page);
      await imm(page, `tempvars["log"] = ""; tempvars["n"] = 0; tempvars["d"] = ${d}`);
      await page.keyboard.type('AB', { delay: k });
      await expect.poll(() => tvar(page, 'log'), { timeout: 30_000, message: `handler ${d} ms, typing ${k} ms` }).toBe('K65 D C(A) K66 C(AB) ');
      expect(await tvar(page, 'n')).toBe('5');
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
      await expect(ctl(page, 'txtName')).toHaveValue('r1');
    }
  } finally { await app.close(); }
});
