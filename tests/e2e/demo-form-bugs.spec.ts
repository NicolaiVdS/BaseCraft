// Demo-base bugs: a combo box's After Update on a subform's new-record row, a Python function as a Default Value, and the
// new-record row of a subform whose parent is not saved yet.
import { test, expect, type Page } from '@playwright/test';
import { saveObject } from '../../src/main/db/objects';
import { saveRelation } from '../../src/main/db/relations';
import { createTable } from '../../src/main/db/schema';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { formGrid, launchApp, seedBase, seedForm } from './helpers';

const box = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown>, width = 1500, height = 340): ControlDef =>
  ({ kind, name, left, top, width, height, props });
const formOf = (table: string, detail: ControlDef[], props: Record<string, unknown> = {}, height = 4000): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: table }, props: { Width: 9000, ...props },
  sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height, props: {}, controls: detail },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] },
  ],
});
const setNote = { embedded: { formatVersion: '1.0' as const, items: [{ k: 'action', action: 'SetValue', args: { Item: '[Note]', Expression: '[Note] & "x"' } }] } };
const act = (action: string, args: Record<string, string> = {}) => ({ k: 'action', action, args });
const emb = (...items: unknown[]) => ({ embedded: { formatVersion: '1.0' as const, items } });
const log = (n: string) => act('SetTempVar', { Name: 'Log', Expression: `[TempVars]![Log] & "|${n}"` });
const rows = (page: Page, table: string) => page.evaluate((tb) => (window as unknown as { basecraft: BasecraftApi }).basecraft.rows.page(tb, { offset: 0, limit: 100 })
  .then((p) => p.rows.map((r) => r.values)), table);

const clients = t('Clients', [f('N', 'autoNumber'), f('Nom', 'shortText')]);
const cmds = t('Cmds', [f('Id', 'autoNumber'), f('Client', 'number', { numberSize: 'longInteger' }), f('Statut', 'shortText'), f('Note', 'shortText'), f('Ok', 'yesNo'), f('Ok2', 'yesNo')]);

const SOURCE = `
def after():
    me.Note.value = (me.Note.value or "") + "x"

def veto():
    me.Note.value = "v"
    docmd.cancel_event()

def tag():
    return "T-1"
`;
const base = () => seedBase('demo-form-bugs', (db) => {
  const m = saveObject(db, 'module', 'Dm', { formatVersion: '1.0', source: SOURCE, exports: [{ name: 'after', params: [] }, { name: 'tag', params: [] }, { name: 'veto', params: [] }] }, null);
  if (!m.ok) throw new Error(m.reason);
  createTable(db, clients);
  createTable(db, cmds);
  db.exec(`INSERT INTO "Clients"("Nom") VALUES ('Dupont')`);
  db.exec(`INSERT INTO "Cmds"("Client") VALUES (1)`);
  saveRelation(db, { name: '', parentTable: 'Clients', parentFields: ['N'], childTable: 'Cmds', childFields: ['Client'],
    enforce: true, cascadeUpdate: false, cascadeDelete: true, joinType: 1 }, null, localeInfo('en-US'));
  const child = (view: 'single' | 'datasheet', kind: 'py' | 'macro' = 'py') => formOf('Cmds', [
    box('textBox', 'Id', 100, 100, { ControlSource: 'Id', TabIndex: 0 }),
    box('comboBox', 'Statut', 1700, 100, { ControlSource: 'Statut', TabIndex: 1, RowSourceType: 'valueList', RowSource: 'Open;Closed', AfterUpdate: kind === 'py' ? '=after()' : setNote }),
    box('textBox', 'Note', 3300, 100, { ControlSource: 'Note', TabIndex: 2 })], view === 'datasheet' ? { DefaultView: 'datasheet' } : {});
  for (const [v, view, kind] of [['Single', 'single', 'py'], ['Sheet', 'datasheet', 'py'], ['SingleM', 'single', 'macro'], ['SheetM', 'datasheet', 'macro']] as const) {
    seedForm(db, `Cmds${v}`, child(view, kind));
  }
  seedForm(db, 'Solo', child('single'));
  const vetoed = child('datasheet');
  for (const x of vetoed.sections) for (const c of x.controls) if (c.name === 'Statut') c.props.BeforeUpdate = '=veto()';
  seedForm(db, 'Vetoed', vetoed);
  // event order: the control's Before / After Update, then the form's
  seedForm(db, 'CmdsLog', formOf('Cmds', [box('textBox', 'Id', 100, 100, { ControlSource: 'Id', TabIndex: 0 }),
    box('textBox', 'Note', 1700, 100, { ControlSource: 'Note', TabIndex: 1, BeforeUpdate: emb(log('cBU'), { k: 'if', branches: [{ cond: '[Note] = "no"', items: [act('CancelEvent')] }] }), AfterUpdate: emb(log('cAU')) })],
  { DefaultView: 'datasheet', BeforeUpdate: emb(log('fBU')), AfterUpdate: emb(log('fAU')) }));
  seedForm(db, 'FicheLog', formOf('Clients', [box('textBox', 'N', 100, 100, { ControlSource: 'N', TabIndex: 0 }),
    box('subform', 'Cmds', 100, 1000, { SourceObject: 'CmdsLog', LinkMasterFields: 'N', LinkChildFields: 'Client', TabIndex: 1 }, 6000, 3000),
    box('commandButton', 'cmdLog', 7000, 100, { Caption: 'Log', TabIndex: 2, OnClick: emb(act('MessageBox', { Message: '="L" & [TempVars]![Log]', Title: 'Test', Beep: 'no', Type: 'none' })) })]));
  seedForm(db, 'MidForm', formOf('Clients', [box('textBox', 'Nom', 100, 100, { ControlSource: 'Nom', TabIndex: 0 }),
    box('subform', 'Leaf', 100, 600, { SourceObject: 'CmdsSingleM', TabIndex: 1 }, 6000, 2000)], {}, 3000));
  seedForm(db, 'TopForm', formOf('Clients', [box('subform', 'Mid', 100, 100, { SourceObject: 'MidForm', TabIndex: 0 }, 7000, 3500)], {}, 4000));
  seedForm(db, 'Checks', formOf('Cmds', [box('textBox', 'Id', 100, 100, { ControlSource: 'Id', TabIndex: 0 }),
    box('checkBox', 'Ok', 1700, 100, { ControlSource: 'Ok', TabIndex: 1, BeforeUpdate: emb(act('CancelEvent')) }), box('checkBox', 'Ok2', 3300, 100, { ControlSource: 'Ok2', TabIndex: 2 })], { DefaultView: 'datasheet' }));
  const withDefault = (d: DesignDoc, text: string): DesignDoc => ({ ...d, sections: d.sections.map((x) => (x.kind !== 'detail' ? x
    : { ...x, controls: x.controls.map((c) => (c.name === 'Note' ? { ...c, props: { ...c.props, DefaultValue: text } } : c)) })) });
  seedForm(db, 'SoloDef', withDefault(child('single'), '=tag()'));
  seedForm(db, 'SoloSheet', withDefault(child('datasheet'), 'tag()'));
  for (const v of ['Single', 'Sheet', 'SingleM', 'SheetM']) {
    seedForm(db, `Fiche${v}`, formOf('Clients', [
      box('textBox', 'N', 100, 100, { ControlSource: 'N', TabIndex: 0 }), box('textBox', 'Nom', 1800, 100, { ControlSource: 'Nom', TabIndex: 1 }),
      box('subform', 'Cmds', 100, 1000, { SourceObject: `Cmds${v}`, LinkMasterFields: 'N', LinkChildFields: 'Client', TabIndex: 2 }, 6000, 3000)]));
  }
});

const pickStatut = async (page: Page, scope: ReturnType<Page['locator']>) => {
  await scope.getByTestId('form-ctl-Statut-toggle').click();
  await page.getByTestId('form-list-Statut').getByRole('option').first().click();
};

for (const kind of ['Python', 'macro'] as const) {
  const m = kind === 'macro' ? 'M' : '';
  for (const which of ['existing', 'new'] as const) {
    test(`a combo box ${kind} After Update fires once on the ${which} row of a subform in Single Form view`, async () => {
      test.setTimeout(240_000);
      const { app, page } = await launchApp({ args: [base()] });
      try {
        await page.getByTestId(`nav-item-form-FicheSingle${m}`).dblclick();
        const sub = page.getByTestId('form-ctl-Cmds');
        await expect(sub).toBeVisible();
        if (which === 'new') await sub.getByTestId('nav-new').click();
        await pickStatut(page, sub);
        await expect(sub.getByTestId('form-ctl-Note')).toHaveValue('x', { timeout: 90_000 });
        await page.waitForTimeout(1500);
        await expect(sub.getByTestId('form-ctl-Note')).toHaveValue('x');   // not twice
      } finally { await app.close(); }
    });
    test(`a combo box ${kind} After Update fires once on the ${which} row of a subform in Datasheet view`, async () => {
      test.setTimeout(240_000);
      const { app, page } = await launchApp({ args: [base()] });
      try {
        await page.getByTestId(`nav-item-form-FicheSheet${m}`).dblclick();
        const grid = formGrid(page, page.getByTestId('form-ctl-Cmds'), [100, 100, 100]);
        await expect(grid.count).toHaveText(/1/);
        const row = which === 'existing' ? 0 : 1;
        await grid.click(1, row);
        await grid.type('Open');
        await expect(grid.cell(1, row)).toHaveText('Open');
        await expect(grid.cell(2, row)).toHaveText('x', { timeout: 90_000 });
        await page.waitForTimeout(1500);
        await expect(grid.cell(2, row)).toHaveText('x');   // not twice
      } finally { await app.close(); }
    });
  }
}

test('control: the same combo on a main form', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-Solo').dblclick();
    const sub = page.getByTestId('form-run');
    await pickStatut(page, sub);
    await expect(sub.getByTestId('form-ctl-Note')).toHaveValue('x', { timeout: 90_000 });
  } finally { await app.close(); }
});

test('a subform under a new, unsaved master shows its new-record row; entering it saves the master, then the row takes the link value', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-FicheSingle').dblclick();
    const sub = page.getByTestId('form-ctl-Cmds');
    await expect(sub).toBeVisible();
    await page.getByTestId('form-run').first().locator(':scope > .recnav').getByTestId('nav-new').click();
    await page.getByTestId('form-ctl-Nom').first().fill('Durand');
    await expect(sub.getByTestId('nav-new')).toBeEnabled();   // the new-record row is there although the master is not saved
    await expect(sub.getByTestId('form-ctl-Statut')).toBeVisible();
    await sub.getByTestId('form-ctl-Statut-toggle').click();   // the focus enters the subform
    await expect.poll(async () => (await rows(page, 'Clients')).map((r) => r[1])).toEqual(['Dupont', 'Durand']);
    await page.getByTestId('form-list-Statut').getByRole('option').first().click();
    await expect(sub.getByTestId('form-ctl-Note')).toHaveValue('x', { timeout: 90_000 });
    await page.getByTestId('form-ctl-Nom').first().click();   // the row is saved with the new master's number
    await expect.poll(async () => (await rows(page, 'Cmds')).map((r) => [r[1], r[2]])).toEqual([[1, null], [2, 'Open']]);
  } finally { await app.close(); }
});

test('a Python function as a control Default Value fills the new record (single form and datasheet)', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-SoloDef').dblclick();
    const run = page.getByTestId('form-run');
    await run.locator(':scope > .recnav').getByTestId('nav-new').click();
    await expect(run.getByTestId('form-ctl-Note')).toHaveValue('T-1', { timeout: 90_000 });
    await page.getByTestId('nav-item-form-SoloSheet').dblclick();
    const grid = formGrid(page, page.getByTestId('form-run').last(), [100, 100, 100]);
    await expect(grid.cell(2, 1)).toHaveText('T-1', { timeout: 30_000 });
  } finally { await app.close(); }
});

test('Datasheet view: a cancelled Before Update on a combo pick restores the value before, shows nothing', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-Vetoed').dblclick();
    const grid = formGrid(page, page.getByTestId('form-run'), [100, 100, 100]);
    await grid.click(1, 0);
    await grid.type('Open');
    await expect(grid.cell(2, 0)).toHaveText('v', { timeout: 90_000 });   // its Python ran
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(grid.cell(1, 0)).toHaveText('');   // a pick goes back, as in Form view
    await expect(grid.cell(1, 0)).toHaveAttribute('aria-selected', 'true');   // the focus on its cell
    await expect(page.getByTestId('modal')).toHaveCount(0);
  } finally { await app.close(); }
});

const readLog = async (page: Page) => {
  await page.getByTestId('form-ctl-cmdLog').click();
  await expect(page.getByTestId('macro-msgbox')).toBeVisible();
  const text = (await page.getByTestId('macro-msgbox-text').textContent()) ?? '';
  await page.getByTestId('macro-msgbox-ok').click();
  return text;
};

test('Datasheet view: a cell edited then a Tab or a record move at once: control Before / After Update, then the form; a cancelled control Before Update prevents the save, a typed text stays and Escape undoes', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-FicheLog').dblclick();
    const grid = formGrid(page, page.getByTestId('form-ctl-Cmds'), [100, 100]);
    await expect(grid.count).toHaveText(/1/);
    await grid.click(1, 0);
    await grid.type('abc');
    await page.keyboard.press('ArrowDown');   // at once: the record move
    await expect.poll(async () => (await rows(page, 'Cmds')).map((r) => r[3])).toEqual(['abc']);
    expect(await readLog(page)).toBe('L|cBU|cAU|fBU|fAU');
    // cancelled: nothing saved, the typed text stays with the focus, no message; Escape undoes
    await grid.click(1, 0);
    await grid.type('no');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(grid.cell(1, 0)).toHaveText('no');
    await expect(grid.cell(1, 0)).toHaveAttribute('aria-selected', 'true');
    expect((await rows(page, 'Cmds')).map((r) => r[3])).toEqual(['abc']);
    await page.keyboard.press('Escape');
    await expect(grid.cell(1, 0)).toHaveText('abc');
  } finally { await app.close(); }
});

test('Datasheet view: a cancelled Before Update on a check box cell restores its value', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-Checks').dblclick();
    const grid = formGrid(page, page.getByTestId('form-run'), [100, 100, 100]);
    await grid.click(2, 0);
    await page.keyboard.press('Space');
    await expect(grid.cell(2, 0)).toHaveText('true');   // a check box without veto: toggled
    await grid.click(1, 0);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(grid.cell(1, 0)).toHaveText('false');   // vetoed: back
  } finally { await app.close(); }
});

test('typing in a subform under a new master left untouched: nothing is saved, the message names the master form', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-FicheSheet').dblclick();
    await page.getByTestId('form-run').first().locator(':scope > .recnav').getByTestId('nav-new').click();
    const grid = formGrid(page, page.getByTestId('form-ctl-Cmds'), [100, 100, 100]);
    await expect(grid.add).toBeEnabled();
    await grid.click(2, 0);
    await grid.type('x');
    await page.getByTestId('form-ctl-Nom').click();   // the focus leaves the subform: its record is saved
    await expect(page.getByTestId('modal')).toContainText('FicheSheet');
    await page.getByTestId('modal-btn-ok').click();
    expect((await rows(page, 'Cmds')).length).toBe(1);
  } finally { await app.close(); }
});

test('an embedded macro event of a form two subform levels down acts on that instance', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp({ args: [base()] });
  try {
    await page.getByTestId('nav-item-form-TopForm').dblclick();
    const leaf = page.getByTestId('form-ctl-Mid').getByTestId('form-ctl-Leaf');
    await expect(leaf).toBeVisible();
    await pickStatut(page, leaf);
    await expect(leaf.getByTestId('form-ctl-Note')).toHaveValue('x', { timeout: 30_000 });
  } finally { await app.close(); }
});
