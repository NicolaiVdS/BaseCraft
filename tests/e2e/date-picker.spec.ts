// The calendar button of a date text box: shown on a focused, editable box on a date field (ShowDatePicker 'forDates'), a picked day
// replaces the day of the entry and keeps its time. showPicker() cannot be driven by Playwright: the hidden date input is set directly.
import { test, expect, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const box = (name: string, top: number, props: Record<string, unknown>): ControlDef =>
  ({ kind: 'textBox', name, left: 100, top, width: 2268, height: 340, props: { FontName: 'Liberation Sans', FontSize: 10, ...props } });
const form = (controls: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Commandes' }, props: { Width: 4000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 2000, props: {}, controls },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const boxes = [box('Le', 100, { ControlSource: 'Le', TabIndex: 0 }), box('Note', 600, { ControlSource: 'Note', TabIndex: 1 }),
  box('LeVerrou', 1100, { ControlSource: 'Le', Locked: true, TabIndex: 2 })];
const rows = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.rows.page('Commandes', { offset: 0, limit: 100 })
  .then((p) => p.rows.map((r) => r.values)));
const vis = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

const seed = (name: string, doc: DesignDoc, rule?: string, mask?: string) => seedBase(name, (db) => {
  createCommandes(db, rule, mask);
  seedForm(db, 'F', doc);
});
function createCommandes(db: DatabaseSync, rule?: string, mask?: string) {
  createTable(db, t('Commandes', [f('N°', 'autoNumber'), f('Le', 'dateTime', { ...(rule ? { validationRule: rule, validationText: 'Trop tôt' } : {}), ...(mask ? { inputMask: mask } : {}) }), f('Note', 'shortText')]));
  db.prepare('INSERT INTO "Commandes" ("Le", "Note") VALUES (?, ?)').run(mask ? '2026-03-04' : '2026-03-04 14:30:00', 'a');
  db.prepare('INSERT INTO "Commandes" ("Le", "Note") VALUES (?, ?)').run(mask ? '2026-04-01' : '2026-04-01 00:00:00', 'b');
}
async function open(path: string) {
  const r = await launchApp({ args: [path], env: FR });
  await r.page.getByTestId('nav-item-form-F').dblclick();
  await expect(vis(r.page, 'form-ctl-Le').first()).toBeVisible();
  return r;
}
/** What the calendar returns: the hidden date input is set to the picked day. */
const pick = (page: Page, name: string, day: string) => vis(page, `form-ctl-${name}-date`).evaluate((el, v) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, day);

test('button on a date box with the focus', async () => {
  const { app, page } = await open(seed('dp-focus', form(boxes)));
  try {
    await expect(vis(page, 'form-ctl-Le-calendar')).toHaveCount(0);
    await vis(page, 'form-ctl-Le').click();
    await expect(vis(page, 'form-ctl-Le-calendar')).toBeVisible();
    await vis(page, 'form-ctl-Note').click();
    await expect(vis(page, 'form-ctl-Le-calendar')).toHaveCount(0);
    await expect(page.getByTestId('form-ctl-Note-calendar')).toHaveCount(0);
  } finally { await app.close(); }
});

test('picking writes the date and keeps the time', async () => {
  const { app, page } = await open(seed('dp-pick', form(boxes)));
  try {
    await vis(page, 'form-ctl-Le').click();
    await pick(page, 'Le', '2026-03-05');
    await expect(vis(page, 'form-ctl-Le')).toHaveValue('05/03/2026 14:30:00');   // written as typed in the locale, not as ISO text
    await expect(vis(page, 'form-dirty')).toBeVisible();
    await page.keyboard.press('Shift+Enter');
    await expect.poll(async () => (await rows(page))[0]![1]).toBe('2026-03-05 14:30:00');
  } finally { await app.close(); }
});

test('no button when not editable', async () => {
  const locked = await open(seed('dp-locked', form(boxes)));
  try {
    await vis(locked.page, 'form-ctl-LeVerrou').click();
    await expect(vis(locked.page, 'form-ctl-LeVerrou-calendar')).toHaveCount(0);
  } finally { await locked.app.close(); }
  const ro = await open(seed('dp-noedit', form(boxes, { AllowEdits: false })));
  try {
    await vis(ro.page, 'form-ctl-Le').click();
    await expect(vis(ro.page, 'form-ctl-Le-calendar')).toHaveCount(0);
  } finally { await ro.app.close(); }
  const cont = await open(seed('dp-cont', form([boxes[0]!], { DefaultView: 'continuous' })));
  try {
    await expect(cont.page.getByTestId('form-ctl-Le')).toHaveCount(3);   // two records and the new one
    await cont.page.getByTestId('form-ctl-Le').nth(1).click();
    await expect(cont.page.getByTestId('form-ctl-Le-calendar')).toHaveCount(1);
    await expect(cont.page.getByTestId('form-ctl-Le').nth(1).locator('xpath=following-sibling::button')).toHaveCount(1);
  } finally { await cont.app.close(); }
});

test('ShowDatePicker never', async () => {
  const { app, page } = await open(seed('dp-never', form([box('Le', 100, { ControlSource: 'Le', ShowDatePicker: 'never', TabIndex: 0 })])));
  try {
    await vis(page, 'form-ctl-Le').click();
    await expect(page.getByTestId('form-ctl-Le-calendar')).toHaveCount(0);
  } finally { await app.close(); }
});

test('validation rule refuses a picked date', async () => {
  const { app, page } = await open(seed('dp-rule', form(boxes), '>=#01/01/2026#'));
  try {
    await vis(page, 'form-ctl-Le').click();
    await pick(page, 'Le', '2025-12-31');
    await expect(vis(page, 'form-ctl-Le')).toHaveValue('31/12/2025 14:30:00');
    await page.keyboard.press('Shift+Enter');   // the field's rule is checked at the save, as for a typed date
    await expect(page.getByTestId('modal')).toContainText('Trop tôt');
    await page.getByTestId('modal-btn-ok').click();
    await expect(vis(page, 'form-error-Le')).toHaveText('Trop tôt');
    await expect(vis(page, 'form-ctl-Le')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(vis(page, 'form-ctl-Le')).toHaveValue(/^04\/03\/2026/);
    expect((await rows(page))[0]![1]).toBe('2026-03-04 14:30:00');
  } finally { await app.close(); }
});

test('click then type keeps the focus', async () => {
  const { app, page } = await open(seed('dp-type', form(boxes)));
  try {
    const le = vis(page, 'form-ctl-Le');
    await le.click();
    await expect(vis(page, 'form-ctl-Le-calendar')).toBeVisible();
    await expect(le).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('06/03/2026');
    await expect(le).toBeFocused();
    await expect(le).toHaveValue('06/03/2026');
  } finally { await app.close(); }
});

test('the calendar button keeps the focus and opens on the day', async () => {
  const { app, page } = await open(seed('dp-button', form(boxes)));
  try {
    await vis(page, 'form-ctl-Le').click();
    await vis(page, 'form-ctl-Le-calendar').click();
    await expect(vis(page, 'form-ctl-Le')).toBeFocused();
    await expect(vis(page, 'form-ctl-Le-date')).toHaveValue('2026-03-04');
  } finally { await app.close(); }
});

test('picking in a box with an input mask', async () => {
  const { app, page } = await open(seed('dp-mask', form(boxes), undefined, '00/00/0000;0;_'));
  try {
    await vis(page, 'form-ctl-Le').click();
    await pick(page, 'Le', '2026-03-05');
    await expect(vis(page, 'form-ctl-Le')).toHaveValue(/^05\/03\/2026/);
    await page.keyboard.press('Shift+Enter');
    await expect.poll(async () => (await rows(page))[0]![1]).toBe('2026-03-05 00:00:00');
  } finally { await app.close(); }
});
