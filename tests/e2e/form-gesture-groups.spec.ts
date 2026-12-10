// The criterion of Access's single input queue: for any sequence of gestures (typing, Backspace, arrows, Tab, Enter, Escape, Ctrl+A/S,
// text without a key, clicks on controls, New, Previous, Next, a button), at any speed and with handlers of any length, the saved tables end
// exactly as with the same form WITHOUT code (or, for a group whose code changes the form itself, WITH it) and the same gestures made slowly,
// one at a time, each over before the next. Groups: base (text boxes), combo (auto-expand, limit to list), check (check box, option group),
// rich (rich text), mask (input mask), cont (Continuous Forms), sheet (Datasheet view), sub (a subform under a master), handlers (code that
// moves the focus or the record). Seeds 1..20 of the base group are the fixed sequences of the repository; BC_GESTURE_GROUP=<name,...|all>,
// BC_GESTURE_SEQS=<n>, BC_GESTURE_FROM=<seed>, BC_GESTURE_DOUBLE=1 (the reference played twice for every seed: it must give the same table).
// Ctrl+Z (the browser's undo steps differ with how the text came) and Ctrl+V are not drawn: the system clipboard is not the test's.
import { test, expect, type Locator, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase, seedForm } from './helpers';

type W = { __bcPython: { immediate(line: string): Promise<string> }; __bcGate(): { held: number; closed: boolean } };
const imm = (page: Page, line: string) => page.evaluate(async (l) => { try { return await (window as unknown as W).__bcPython.immediate(l); } catch (e) { return 'ERR ' + String((e as Error).message).slice(0, 200); } }, line);
const quiet = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as W).__bcGate()), { timeout: 120_000 }).toEqual({ held: 0, closed: false });
/** Nothing waits, nothing runs, no move is under way, and two frames have drawn what the last gesture planned. */
const settled = async (page: Page) => {
  // a question waiting for its answer (a refused entry's message box) is a settled state: the command that raised it waits for the user
  await expect.poll(() => page.evaluate(() => !!document.querySelector('[aria-modal="true"]') || !(window as unknown as { __bcBusy(): boolean }).__bcBusy()), { timeout: 120_000 }).toBe(true);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
/** A letter the keyboard layout of the test has no key for, pressed as a real key (key and text), as a French keyboard gives an accented letter. */
const keyOf = async (page: Page, s: string) => { const c = await page.context().newCDPSession(page); try { await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: s, text: s, unmodifiedText: s }); await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: s }); } finally { await c.detach(); } };
const NL = String.fromCharCode(10);
const EV = '[Event Procedure]';
type Pt = { x: number; y: number };

const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}, left = 1701): ControlDef => ({ kind, name, left, top, width: 2268, height: 340, props });
const doc = (controls: ControlDef[], props: Record<string, unknown> = {}, source = 'T'): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: source }, props: { Width: 6000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] }, { kind: 'detail', height: 3400, props: {}, controls }, { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const SAVE = { embedded: { formatVersion: '1.0' as const, items: [{ k: 'action', action: 'SaveRecord', args: {} }] } };
const code = (db: DatabaseSync, name: string, source: string): void => {
  const exports = [...source.matchAll(/^def (\w+)\(/gm)].map((m) => ({ name: m[1]!, params: [] as string[] }));
  const m = saveObject(db, 'module', name, { formatVersion: '1.0', source, exports }, null);
  if (!m.ok) throw new Error(m.reason);
};
const WAIT = `import time
def _wait():
    time.sleep((tempvars["d"] or 0) / 1000)
`;
/** The events a form has with code, none without. */
const withEv = (hasCode: boolean, events: Record<string, unknown>) => (hasCode ? events : {});

interface Group {
  tables(db: DatabaseSync): void;
  /** The forms of the group: main form `FCode` (with code) and `FPlain` (without), the code's modules with them. */
  forms(db: DatabaseSync): void;
  ready: string;
  points(page: Page, name: string): Promise<Record<string, Pt>>;
  clicks: string[]; keys: string[]; texts: string[];
  tablesOf: string[];
  seed: string[];
  /** The reference runs the same code, slowly (the code changes the form itself: moves the focus or the record). */
  refWithCode?: boolean;
}
const at = async (l: Locator): Promise<Pt> => { const r = (await l.boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const ctl = (page: Page, n: string) => page.getByTestId(`form-ctl-${n}`).filter({ visible: true });
/** The master's own record bar. */
const navPoints = async (page: Page): Promise<Record<string, Pt>> => {
  const nav = page.getByTestId('form-run').filter({ visible: true }).first().locator(':scope > .recnav');
  return { new: await at(nav.getByTestId('nav-new')), prev: await at(nav.locator('button').nth(1)), next: await at(nav.locator('button').nth(2)) };
};
const TEXTS = ['abc', 'xy', '12', 'q w', 'hello'];
const KEYS = ['Backspace', 'Backspace', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Escape', 'ControlOrMeta+A', 'ControlOrMeta+S', 'Home', 'End'];
const NAV = ['new', 'next', 'prev'];
const TN = [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Other', 'shortText')];
const TN_SEED = ['DELETE FROM T', "INSERT INTO T (Name, Other) VALUES ('r1','o1')", "INSERT INTO T (Name, Other) VALUES ('r2','o2')"];

// ---- base: two text boxes and a button
const textBoxes = (c: boolean): ControlDef[] => [
  box('textBox', 'txtName', 100, { ControlSource: 'Name', ...withEv(c, { OnChange: EV }) }),
  box('textBox', 'txtOther', 600, { ControlSource: 'Other', ...withEv(c, { OnChange: EV }) }),
  box('commandButton', 'btnSave', 1100, { Caption: 'Save', OnClick: SAVE })];
const BASE_SRC = `${WAIT}def txtName_Change():\n    _wait()\ndef txtOther_Change():\n    _wait()\ndef Form_Dirty():\n    _wait()\n`;
const baseGroup: Group = {
  tables: (db) => { createTable(db, t('T', TN)); },
  forms: (db) => { code(db, 'Form_FCode', BASE_SRC); seedForm(db, 'FCode', doc(textBoxes(true), { OnDirty: EV })); seedForm(db, 'FPlain', doc(textBoxes(false))); },
  ready: 'form-ctl-txtName', tablesOf: ['T'], seed: TN_SEED,
  points: async (page) => ({ txtName: await at(ctl(page, 'txtName').first()), txtOther: await at(ctl(page, 'txtOther').first()), btnSave: await at(ctl(page, 'btnSave').first()), ...(await navPoints(page)) }),
  clicks: ['txtName', 'txtOther', 'btnSave', ...NAV], keys: KEYS, texts: TEXTS,
};

// ---- combo: auto-expand, limit to list
const comboControls = (c: boolean): ControlDef[] => [
  box('textBox', 'txtName', 100, { ControlSource: 'Name', ...withEv(c, { OnChange: EV }) }),
  box('comboBox', 'cboCat', 600, { ControlSource: 'Other', RowSourceType: 'valueList', RowSource: 'Alpha;Beta;Gamma', LimitToList: true, ...withEv(c, { OnChange: EV, AfterUpdate: EV }) }),
  box('commandButton', 'btnSave', 1100, { Caption: 'Save', OnClick: SAVE })];
const comboGroup: Group = {
  tables: baseGroup.tables,
  forms: (db) => { code(db, 'Form_FCode', `${WAIT}def txtName_Change():\n    _wait()\ndef cboCat_Change():\n    _wait()\ndef cboCat_AfterUpdate():\n    _wait()\n`); seedForm(db, 'FCode', doc(comboControls(true))); seedForm(db, 'FPlain', doc(comboControls(false))); },
  ready: 'form-ctl-txtName', tablesOf: ['T'], seed: ['DELETE FROM T', "INSERT INTO T (Name, Other) VALUES ('r1','Alpha')", "INSERT INTO T (Name, Other) VALUES ('r2','Beta')"],
  points: async (page) => ({ txtName: await at(ctl(page, 'txtName').first()), cboCat: await at(ctl(page, 'cboCat').first()), btnSave: await at(ctl(page, 'btnSave').first()), ...(await navPoints(page)) }),
  clicks: ['txtName', 'cboCat', 'cboCat', 'btnSave', ...NAV], keys: [...KEYS, 'ArrowDown', 'ArrowUp', 'ArrowDown'], texts: ['Al', 'Be', 'Ga', 'x', 'a', 'b'],
};

// ---- check: a check box, an option group
const checkControls = (c: boolean): ControlDef[] => [
  box('textBox', 'txtName', 100, { ControlSource: 'Name', ...withEv(c, { OnChange: EV }) }),
  box('checkBox', 'chkFlag', 600, { ControlSource: 'Flag', ...withEv(c, { AfterUpdate: EV }) }),
  { kind: 'optionGroup', name: 'grp', left: 1701, top: 1100, width: 2268, height: 900, props: { ControlSource: 'Choice', Caption: 'Choice', ...withEv(c, { AfterUpdate: EV }) },
    children: [{ kind: 'optionButton', name: 'optA', left: 1900, top: 1400, width: 284, height: 284, props: { OptionValue: 1 } }, { kind: 'optionButton', name: 'optB', left: 1900, top: 1700, width: 284, height: 284, props: { OptionValue: 2 } }] },
  box('commandButton', 'btnSave', 2300, { Caption: 'Save', OnClick: SAVE })];
const checkGroup: Group = {
  tables: (db) => { createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Flag', 'yesNo'), f('Choice', 'number', { numberSize: 'longInteger' })])); },
  forms: (db) => { code(db, 'Form_FCode', `${WAIT}def txtName_Change():\n    _wait()\ndef chkFlag_AfterUpdate():\n    _wait()\ndef grp_AfterUpdate():\n    _wait()\n`); seedForm(db, 'FCode', doc(checkControls(true))); seedForm(db, 'FPlain', doc(checkControls(false))); },
  ready: 'form-ctl-txtName', tablesOf: ['T'], seed: ['DELETE FROM T', "INSERT INTO T (Name, Flag, Choice) VALUES ('r1', 0, 1)", "INSERT INTO T (Name, Flag, Choice) VALUES ('r2', 1, 2)"],
  points: async (page) => ({ txtName: await at(ctl(page, 'txtName').first()), chkFlag: await at(ctl(page, 'chkFlag').first()), optA: await at(ctl(page, 'optA').first()), optB: await at(ctl(page, 'optB').first()), btnSave: await at(ctl(page, 'btnSave').first()), ...(await navPoints(page)) }),
  clicks: ['txtName', 'chkFlag', 'chkFlag', 'optA', 'optB', 'btnSave', ...NAV], keys: [...KEYS, ' ', ' ', 'ArrowDown', 'ArrowUp'], texts: TEXTS,
};

// ---- rich: a rich text box
const richControls = (c: boolean): ControlDef[] => [
  box('textBox', 'txtName', 100, { ControlSource: 'Name', ...withEv(c, { OnChange: EV }) }),
  { ...box('textBox', 'rtBody', 600, { ControlSource: 'Body', TextFormat: 'rich', ...withEv(c, { OnChange: EV }) }), height: 900 },
  box('commandButton', 'btnSave', 1700, { Caption: 'Save', OnClick: SAVE })];
const richGroup: Group = {
  tables: (db) => { createTable(db, t('T', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Body', 'longText', { textFormat: 'rich' })])); },
  forms: (db) => { code(db, 'Form_FCode', `${WAIT}def txtName_Change():\n    _wait()\ndef rtBody_Change():\n    _wait()\n`); seedForm(db, 'FCode', doc(richControls(true))); seedForm(db, 'FPlain', doc(richControls(false))); },
  ready: 'form-ctl-txtName', tablesOf: ['T'], seed: ['DELETE FROM T', "INSERT INTO T (Name, Body) VALUES ('r1','b1')", "INSERT INTO T (Name, Body) VALUES ('r2','b2')"],
  points: async (page) => ({ txtName: await at(ctl(page, 'txtName').first()), rtBody: await at(ctl(page, 'rtBody').first()), btnSave: await at(ctl(page, 'btnSave').first()), ...(await navPoints(page)) }),
  clicks: ['txtName', 'rtBody', 'rtBody', 'btnSave', ...NAV], keys: [...KEYS, 'ControlOrMeta+B', 'ControlOrMeta+I'], texts: TEXTS,
};

// ---- mask: an input mask
const maskControls = (c: boolean): ControlDef[] => [
  box('textBox', 'txtName', 100, { ControlSource: 'Name', ...withEv(c, { OnChange: EV }) }),
  box('textBox', 'txtTel', 600, { ControlSource: 'Other', InputMask: '00\\ 00\\ 00;;_', ...withEv(c, { OnChange: EV }) }),
  box('commandButton', 'btnSave', 1100, { Caption: 'Save', OnClick: SAVE })];
const maskGroup: Group = {
  tables: baseGroup.tables,
  forms: (db) => { code(db, 'Form_FCode', `${WAIT}def txtName_Change():\n    _wait()\ndef txtTel_Change():\n    _wait()\n`); seedForm(db, 'FCode', doc(maskControls(true))); seedForm(db, 'FPlain', doc(maskControls(false))); },
  ready: 'form-ctl-txtName', tablesOf: ['T'], seed: ['DELETE FROM T', "INSERT INTO T (Name, Other) VALUES ('r1','')", "INSERT INTO T (Name, Other) VALUES ('r2','12 34 56')"],
  points: async (page) => ({ txtName: await at(ctl(page, 'txtName').first()), txtTel: await at(ctl(page, 'txtTel').first()), btnSave: await at(ctl(page, 'btnSave').first()), ...(await navPoints(page)) }),
  clicks: ['txtName', 'txtTel', 'txtTel', 'btnSave', ...NAV], keys: KEYS, texts: ['12', '3', '45', '6', 'ab', '99'],
};

// ---- cont: Continuous Forms
/** A row only as high as its controls: the rows of the list all fit in the window, so no move of the record scrolls the list under a click aimed before it (a click is aimed where the control was seen). */
const slim = (d: DesignDoc): DesignDoc => ({ ...d, sections: d.sections.map((x) => (x.kind === 'detail' ? { ...x, height: 1500 } : x)) });
const contGroup: Group = {
  ...baseGroup,
  forms: (db) => { code(db, 'Form_FCode', BASE_SRC); seedForm(db, 'FCode', slim(doc(textBoxes(true), { OnDirty: EV, DefaultView: 'continuous' }))); seedForm(db, 'FPlain', slim(doc(textBoxes(false), { DefaultView: 'continuous' }))); },
  seed: [...TN_SEED, "INSERT INTO T (Name, Other) VALUES ('r3','o3')"],
  points: async (page) => ({ txtName: await at(ctl(page, 'txtName').nth(0)), txtOther: await at(ctl(page, 'txtOther').nth(0)), name2: await at(ctl(page, 'txtName').nth(1)), other2: await at(ctl(page, 'txtOther').nth(1)),
    btnSave: await at(ctl(page, 'btnSave').nth(0)), ...(await navPoints(page)) }),
  clicks: ['txtName', 'txtOther', 'name2', 'other2', 'btnSave', ...NAV],
};

// ---- sheet: Datasheet view
const sheetGroup: Group = {
  ...baseGroup,
  forms: (db) => { code(db, 'Form_FCode', BASE_SRC); seedForm(db, 'FCode', doc(textBoxes(true).slice(0, 2), { OnDirty: EV, DefaultView: 'datasheet' })); seedForm(db, 'FPlain', doc(textBoxes(false).slice(0, 2), { DefaultView: 'datasheet' })); },
  ready: 'data-grid-canvas',
  points: async (page) => {
    const b = (await page.getByTestId('form-run').filter({ visible: true }).first().getByTestId('data-grid-canvas').boundingBox())!;
    const cell = (c: number, r: number): Pt => ({ x: b.x + 44 + c * 100 + 20, y: b.y + 34 + r * 30 + 15 });
    return { c00: cell(0, 0), c10: cell(1, 0), c01: cell(0, 1), c11: cell(1, 1), c02: cell(0, 2), ...(await navPoints(page)) };
  },
  clicks: ['c00', 'c10', 'c01', 'c11', 'c02', ...NAV], keys: [...KEYS, 'F2', 'ArrowDown', 'ArrowUp'],
  seed: [...TN_SEED, "INSERT INTO T (Name, Other) VALUES ('r3','o3')"],
};

// ---- sub: a subform under a master
const subGroup: Group = {
  tables: (db) => { createTable(db, t('M', [f('Id', 'autoNumber'), f('Label', 'shortText')])); createTable(db, t('L', [f('Id', 'autoNumber'), f('MId', 'number', { numberSize: 'longInteger' }), f('Qty', 'shortText')])); },
  forms: (db) => {
    code(db, 'Form_FSubCode', `${WAIT}def txtQty_Change():\n    _wait()\n`);
    const sub = (c: boolean) => doc([box('textBox', 'txtQty', 100, { ControlSource: 'Qty', ...withEv(c, { OnChange: EV }) })], {}, 'L');
    seedForm(db, 'FSubCode', sub(true)); seedForm(db, 'FSubPlain', sub(false));
    code(db, 'Form_FCode', `${WAIT}def txtLabel_Change():\n    _wait()\n`);
    const master = (c: boolean) => doc([box('textBox', 'txtLabel', 100, { ControlSource: 'Label', ...withEv(c, { OnChange: EV }) }),
      { kind: 'subform', name: 'Sub', left: 100, top: 700, width: 5000, height: 1500, props: { SourceObject: c ? 'FSubCode' : 'FSubPlain', LinkMasterFields: 'Id', LinkChildFields: 'MId' } },
      box('commandButton', 'btnSave', 2400, { Caption: 'Save', OnClick: SAVE })], {}, 'M');
    seedForm(db, 'FCode', master(true)); seedForm(db, 'FPlain', master(false));
  },
  ready: 'form-ctl-txtLabel', tablesOf: ['M', 'L'],
  seed: ['DELETE FROM L', 'DELETE FROM M', "INSERT INTO M (Label) VALUES ('m1')", "INSERT INTO L (MId, Qty) SELECT Id, 'q1' FROM M WHERE Label = 'm1'"],
  points: async (page) => ({ txtLabel: await at(ctl(page, 'txtLabel').first()), sub: await at(page.getByTestId('form-ctl-Sub').getByTestId('form-ctl-txtQty').first()),
    subNew: await at(page.getByTestId('form-ctl-Sub').getByTestId('form-ctl-txtQty').last()), btnSave: await at(ctl(page, 'btnSave').first()), ...(await navPoints(page)) }),
  clicks: ['txtLabel', 'sub', 'subNew', 'btnSave', ...NAV], keys: KEYS, texts: TEXTS,
};

// ---- handlers: code that moves the focus, changes the record
const handlersGroup: Group = {
  ...baseGroup,
  forms: (db) => {
    code(db, 'Form_FCode', `${WAIT}def txtName_Change():
    _wait()
    if len(me.txtName.text) == 4:
        me.txtOther.set_focus()
def txtOther_Change():
    _wait()
    if len(me.txtOther.text) == 6:
        docmd.go_to_record("next")
`);
    seedForm(db, 'FCode', doc(textBoxes(true))); seedForm(db, 'FPlain', doc(textBoxes(true)));
  },
  refWithCode: true,
};

const GROUPS: Record<string, Group> = { base: baseGroup, combo: comboGroup, check: checkGroup, rich: richGroup, mask: maskGroup, cont: contGroup, sheet: sheetGroup, sub: subGroup, handlers: handlersGroup };

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
type Op = { k: 'type'; s: string } | { k: 'key'; key: string } | { k: 'click'; on: string } | { k: 'insert'; s: string };
function sequence(g: Group, seed: number): { ops: Op[]; d: number; gap: number } {
  const r = rng(seed), pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const inBox = g.clicks.filter((c) => !NAV.includes(c) && c !== 'btnSave');
  const ops: Op[] = [{ k: 'click', on: inBox[0]! }];
  for (let i = 0, n = 5 + Math.floor(r() * 8); i < n; i++) {
    const x = r();
    // a move (New, Previous, Next) is followed by a click in a box before any typing: keys typed during a move are Access's type-ahead, which depends on speed by design
    const last = ops.at(-1);
    if (last?.k === 'click' && NAV.includes(last.on)) ops.push({ k: 'click', on: pick(inBox) });
    ops.push(x < 0.4 ? { k: 'type', s: pick(g.texts) } : x < 0.65 ? { k: 'key', key: pick(g.keys) } : x < 0.93 ? { k: 'click', on: pick(g.clicks) } : { k: 'insert', s: pick(['é', '€']) });
  }
  return { ops, d: pick([0, 20, 150, 300]), gap: pick([5, 10, 30]) };
}

async function play(page: Page, g: Group, name: string, ops: Op[], gap: number, stepwise = false): Promise<void> {
  await page.getByTestId(`nav-item-form-${name}`).dblclick();
  await expect(page.getByTestId(g.ready).filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('nav-record-count').filter({ visible: true }).first()).toHaveText(/^\d+$/);
  await page.waitForTimeout(300);
  let where = await g.points(page, name);
  for (const op of ops) {
    if (op.k === 'type') await page.keyboard.type(op.s, { delay: gap });
    else if (op.k === 'key') await page.keyboard.press(op.key);
    else if (op.k === 'insert') await keyOf(page, op.s);   // the accented letter or euro sign is a real key, as a keyboard gives it: the app's typing gate holds it in order (an insertText CDP call on a focus that takes no text is dropped by the browser itself, before any listener)
    else {
      if (stepwise) {   // the reference aims at the control where it is now; a control that has scrolled out of view is scrolled to with the wheel, as a user does
        const run = page.getByTestId('form-run').filter({ visible: true }).first();
        for (let i = 0; ; i++) {
          where = await g.points(page, name);
          const body = (await run.boundingBox())!, p = where[op.on]!;
          const inside = p.y >= body.y && p.y <= body.y + body.height && p.x >= body.x && p.x <= body.x + body.width;
          if (inside) break;
          if (i >= 30) throw new Error('UNREACHABLE ' + op.on);   // not even the wheel brings it to the window: the sequence proves nothing
          await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2);
          await page.mouse.wheel(0, p.y < body.y ? -60 : 60);
          await settled(page);
        }
      }
      await page.mouse.click(where[op.on]!.x, where[op.on]!.y);
    }
    await page.waitForTimeout(gap);
    if (process.env.BC_GESTURE_TRACE && process.env.BC_GESTURE_TRACE !== 'gate') {
      if (process.env.BC_GESTURE_TRACE === '1') await settled(page);
      console.log('TRACE', name, JSON.stringify(op), JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('input.frun-text')].map((i) => (i as HTMLInputElement).value + '@' + (i as HTMLInputElement).selectionStart + (document.activeElement === i ? '*' : '')))));
    }
    if (stepwise) await settled(page);   // the reference: each gesture is over before the next is made
  }
  if (process.env.BC_GESTURE_TRACE === 'raw' || process.env.BC_GESTURE_TRACE === 'gate') { await quiet(page); console.log('GATELOG ' + name + NL + (await page.evaluate(() => (window as unknown as { __bcGateLog(): string[] }).__bcGateLog())).join(NL)); }
  await settled(page);
  await page.keyboard.press('Shift+Enter');
  await settled(page);
  await page.waitForTimeout(400);
  const tab = page.getByTestId(`doc-tab-close-form-${name}`);
  for (let i = 0; i < 10 && (await page.getByTestId('modal').count()); i++) {   // a refused entry's question is already up (Shift+Enter): answered Yes (discarded) before the tab is closed
    const y = page.getByTestId('modal-btn-yes');
    await ((await y.count()) ? y : page.getByTestId('modal').locator('button').last()).first().click();
    await page.waitForTimeout(300);
  }
  await tab.click();
  for (let i = 0; i < 10 && (await tab.count()); i++) {   // a question about a record in error is answered Yes (discarded), whenever it comes
    const asked = await expect.poll(async () => (await page.getByTestId('modal').count()) > 0 || (await tab.count()) === 0, { timeout: 8_000 }).toBe(true).then(() => true, () => false);
    // the box said an entry is not in the list and the form stays: the entry is undone (Esc), the tab closed again
    if (!asked) { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settled(page); await tab.click(); continue; }
    const m = page.getByTestId('modal');
    if (!(await m.count())) break;
    const y = page.getByTestId('modal-btn-yes');
    await ((await y.count()) ? y : m.locator('button').last()).first().click();
  }
  await expect(tab).toHaveCount(0);
}

const FROM = Number(process.env.BC_GESTURE_FROM ?? 1);
const COUNT = Number(process.env.BC_GESTURE_SEQS ?? 20);
const WHICH = (process.env.BC_GESTURE_GROUP ?? 'base').split(',').flatMap((x) => (x === 'all' ? Object.keys(GROUPS) : [x]));
for (const gname of WHICH) {
  const g = GROUPS[gname]!;
  test(`${gname}: ${COUNT} random gesture sequences: with code and fast = same form slow`, async () => {
    test.setTimeout(Math.max(600_000, COUNT * 50_000));
    const base = seedBase('gestures-' + gname, (db: DatabaseSync) => { g.tables(db); g.forms(db); });
    const table = () => g.tablesOf.map((n) => inFile<Record<string, unknown>>(base, `SELECT * FROM ${n} ORDER BY Id`).map((r) => Object.entries(r).filter(([k]) => k !== 'Id' && k !== 'MId').map(([, v]) => String(v ?? '')).join('/')).join(',')).join(' | ');
    const reset = (page: Page) => imm(page, g.seed.map((s) => `db.execute("${s.replace(/"/g, '\\"')}")`).join(NL));
    const { app, page } = await launchApp({ args: [base] });
    const bad: string[] = [], unstable: string[] = [];
    try {
      for (let seed = FROM; seed < FROM + COUNT; seed++) {
        const { ops, d, gap } = sequence(g, seed);
        try {
          await imm(page, `tempvars["d"] = ${d}`);
          const refName = g.refWithCode ? 'FCode' : 'FPlain';
          await reset(page);
          await play(page, g, refName, ops, 150, true);   // the reference: slowly, each gesture over before the next
          const want = table();
          await reset(page);
          await play(page, g, 'FCode', ops, gap);
          const got = table();
          let again = want;
          if (got !== want || process.env.BC_GESTURE_DOUBLE) {   // the reference twice: it must give the same table, else the sequence proves nothing
            await reset(page);
            await play(page, g, refName, ops, 150, true);
            again = table();
          }
          if (again !== want) unstable.push(`seed ${seed}: ${JSON.stringify(ops)}${NL}  first  ${want}${NL}  second ${again}`);
          else if (got !== want) bad.push(`seed ${seed} (handler ${d} ms, ${gap} ms): ${JSON.stringify(ops)}${NL}  want ${want}${NL}  got  ${got}`);
        } catch (e) {   // the harness lost the app's state (a tab that does not close): counted, the tabs closed, on
          if (String((e as Error).message).startsWith('UNREACHABLE')) unstable.push(`seed ${seed}: the reference cannot click ${String((e as Error).message).slice(12)} (it has scrolled out of view)`); else bad.push(`seed ${seed}: ${String((e as Error).message).slice(0, 160)}`);
          for (const n of ['FPlain', 'FCode']) { for (let i = 0; i < 3 && (await page.getByTestId('modal').count()); i++) await page.getByTestId('modal').locator('button').last().click().catch(() => undefined); await page.getByTestId(`doc-tab-close-form-${n}`).click({ timeout: 3000 }).catch(() => undefined); }
        }
        const valves = await page.evaluate(() => (window as unknown as { __bcValve?: () => string[] }).__bcValve?.().length ?? 0).catch(() => 0);   // the typing gate's 2 s bound: how many expiries so far (each is told with its seed)
        console.log(`SEQ ${gname} ${seed} ${bad.length} bad, ${unstable.length} unstable, ${valves} valve`);
      }
    } finally { await app.close(); }
    console.log(`SUMMARY ${gname} ${COUNT} sequences: ${COUNT - bad.length - unstable.length} equal, ${bad.length} differ, ${unstable.length} unstable reference`);
    console.log(unstable.join(NL));
    expect(bad, bad.join(NL)).toEqual([]);
  });
}
