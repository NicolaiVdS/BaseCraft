// B6: code-behind modules. An [Event Procedure] runs <Control>_<Event> of Form_<Name>; View Code creates the module and the function;
// Convert Macros to Python on a form turns its embedded macros into procedures.
import { test, expect, type Page } from '@playwright/test'
import { saveObject } from '../../src/main/db/objects'
import { createTable } from '../../src/main/db/schema'
import { f, t } from '../../src/shared/test-fixtures'
import type { BasecraftApi } from '../../src/shared/api'
import type { ControlDef, DesignDoc } from '../../src/shared/design/model'
import { formGrid, launchApp, seedBase, seedForm } from './helpers'

const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}): ControlDef =>
  ({ kind, name, left: 1701, top, width: 2268, height: 340, props })
const form = (controls: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({
  formatVersion: '1.0', recordSource: null, props: { Width: 6000, ...props },
  sections: [{ kind: 'detail', height: 2400, props: {}, controls }],
})
const SOURCE = 'def cmdGo_Click():\n    me.Etat.value = "ok"\n\ndef Form_Load():\n    me.Etat.value = "ouvert"\n'
const embedded = { embedded: { formatVersion: '1.0' as const, items: [{ k: 'action', action: 'SetTempVar', args: { Name: 'x', Expression: '5' } }] } }

const base = () => seedBase('code-behind', (db) => {
  const m = saveObject(db, 'module', 'Form_FCode', { formatVersion: '1.0', source: SOURCE, exports: [{ name: 'cmdGo_Click', params: [] }, { name: 'Form_Load', params: [] }] }, null)
  if (!m.ok) throw new Error(m.reason)
  seedForm(db, 'FCode', form([box('textBox', 'Etat', 100), box('commandButton', 'cmdGo', 600, { Caption: 'Go', OnClick: '[Event Procedure]' })], { OnLoad: '[Event Procedure]' }))
  seedForm(db, 'FVide', form([box('commandButton', 'cmdX', 600, { Caption: 'X' })]))
  seedForm(db, 'FMacro', form([box('commandButton', 'cmdM', 600, { Caption: 'M', OnClick: embedded })]))
})

type Mod = { source: string; exports: { name: string }[] }
const getModule = (page: Page, name: string) => page.evaluate((n) => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get('module', n), name)
  .then((r) => r.definition as Mod)
const design = async (page: Page, name: string) => { await page.getByTestId(`nav-item-form-${name}`).click({ button: 'right' }); await page.getByTestId('nav-menu-design').click() }

test('[Event Procedure] runs the procedures of Form_<Name> (On Load and a button)', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    await page.getByTestId('nav-item-form-FCode').dblclick()
    const ctl = (n: string) => page.getByTestId(`form-ctl-${n}`)
    await expect(ctl('Etat')).toHaveValue('ouvert', { timeout: 120_000 })
    await ctl('cmdGo').click()
    await expect(ctl('Etat')).toHaveValue('ok', { timeout: 30_000 })
  } finally { await app.close() }
})

test('View Code opens the procedure; on an object without code it creates its module', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    await design(page, 'FCode')
    await page.getByTestId('cmd-viewCode').click()
    await expect(page.getByTestId('module-editor')).toBeVisible()
    await expect(page.locator('.cm-bc-error-line')).toContainText('def Form_Load(')

    await design(page, 'FVide')
    await page.getByTestId('cmd-viewCode').click()
    await expect.poll(() => getModule(page, 'Form_FVide').then((m) => m.source, () => ''), { timeout: 60_000 }).toContain('Code of the form FVide')
  } finally { await app.close() }
})

test('Convert Macros to Python on a form: the embedded macro becomes a procedure and [Event Procedure]', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    await design(page, 'FMacro')
    await expect(page.getByTestId('cmd-convertMacros')).toBeEnabled()
    await page.getByTestId('cmd-convertMacros').click()
    await page.getByTestId('convert-macros-ok').click()
    await expect(page.getByTestId('modal')).toContainText('Form_FMacro', { timeout: 120_000 })
    await page.getByTestId('modal-btn-ok').click()
    const m = await getModule(page, 'Form_FMacro')
    expect(m.source).toContain('def cmdM_Click():')
    expect(m.source).toContain('tempvars["x"] = 5')
    expect(m.exports.map((e) => e.name)).toEqual(['cmdM_Click'])
    await page.keyboard.press('Control+s')
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get('form', 'FMacro')).then((o) => JSON.stringify(o.definition)), { timeout: 30_000 }).toContain('[Event Procedure]')
  } finally { await app.close() }
})

const modules = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.list('module')).then((l) => l.map((m) => m.name).sort())
const nav = async (page: Page, item: string, cmd: string, name?: string) => {
  await page.getByTestId(item).click({ button: 'right' })
  await page.getByTestId(`nav-menu-${cmd}`).click()
  if (name === undefined) return
  if (cmd === 'rename') { await page.getByTestId('nav-rename').fill(name); await page.keyboard.press('Enter') } else { await page.getByTestId('modal-input').fill(name); await page.getByTestId('modal-btn-ok').click() }
}

test('the module follows its form: rename, copy, delete; a name giving the same module is refused', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    await nav(page, 'nav-item-form-FCode', 'rename', 'FRen')
    await expect.poll(() => modules(page)).toEqual(['Form_FRen'])
    expect((await getModule(page, 'Form_FRen')).source).toContain('def cmdGo_Click')

    await nav(page, 'nav-item-form-FRen', 'copy')
    await nav(page, 'nav-item-form-FRen', 'paste')
    await expect(page.getByTestId('paste-name')).toHaveValue('Copie de FRen')
    await page.getByTestId('paste-ok').click()
    await expect.poll(() => modules(page)).toEqual(['Form_Copie_de_FRen', 'Form_FRen'])

    // « Copie_de FRen » would give the module Form_Copie_de_FRen again: refused, nothing changes
    await nav(page, 'nav-item-form-FVide', 'rename', 'Copie de_FRen')
    await expect(page.getByTestId('modal')).toContainText('même module de code')
    await page.getByTestId('modal-btn-ok').click()
    await expect(page.getByTestId('nav-item-form-FVide')).toBeVisible()

    await nav(page, 'nav-item-form-FRen', 'delete')
    await page.getByTestId('modal-btn-yes').click()
    await expect.poll(() => modules(page)).toEqual(['Form_Copie_de_FRen'])
  } finally { await app.close() }
})

// a form shown in a subform control: `me` in its procedures is that instance, `me.parent` the form that holds it
const SUB_SOURCE = [
  'def cmdUp_Click():', '    me.parent.Remarque.value = f"{me.parent.Nom.value}:{me.Montant.value}"', '',
  'def cmdProc_Click():', '    me.Charge.value = me.parent.Marque(me.Montant.value)', '',   // a procedure of the module of the form that holds it
  'def Form_Open():', '    me.cmdUp.caption = "Haut"', '',
  'def Form_Load():', '    me.Charge.value = "oui"', '',
  'def Form_Current():', '    me.Courant.value = me.Montant.value', ''].join('\n')
const EVENTS = { OnOpen: '[Event Procedure]', OnLoad: '[Event Procedure]', OnCurrent: '[Event Procedure]' }
const bound = (table: string, controls: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => ({ ...form(controls, { Width: 9000, ...props }), recordSource: { kind: 'table', name: table } })
// `holder`: an event of FFiche whose procedure writes in the form of its subform control
const subBase = (holder?: 'Load' | 'Current') => seedBase('code-behind-subform', (db) => {
  const h = saveObject(db, 'module', 'Form_FFiche', { formatVersion: '1.0',
    source: `${holder ? `def Form_${holder}():\n    me.Lignes.form.cmdUp.caption = "Fiche"\n\n` : ''}def Marque(texte):\n    me.Remarque.value = f"{me.name}:{me.Nom.value}:{texte}"\n    return me.Nom.value\n`,
    exports: [...(holder ? [{ name: `Form_${holder}`, params: [] }] : []), { name: 'Marque', params: ['texte'] }] }, null)
  if (!h.ok) throw new Error(h.reason)
  createTable(db, t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText')]))
  createTable(db, t('Commandes', [f('N°', 'autoNumber'), f('Client', 'number', { numberSize: 'longInteger' }), f('Montant', 'number', { numberSize: 'longInteger' })]))
  db.exec(`INSERT INTO "Clients"("Nom") VALUES ('Dupont'), ('Martin')`)
  db.exec(`INSERT INTO "Commandes"("Client", "Montant") VALUES (2, 20), (1, 10)`)   // alone, FLignes starts on 20; under Dupont, on 10
  const m = saveObject(db, 'module', 'Form_FLignes', { formatVersion: '1.0', source: SUB_SOURCE,
    exports: ['cmdUp_Click', 'cmdProc_Click', 'Form_Open', 'Form_Load', 'Form_Current'].map((name) => ({ name, params: [] })) }, null)
  if (!m.ok) throw new Error(m.reason)
  seedForm(db, 'FLignes', bound('Commandes', [box('textBox', 'Montant', 100, { ControlSource: 'Montant' }), box('commandButton', 'cmdUp', 600, { Caption: 'Up', OnClick: '[Event Procedure]' }),
    { ...box('commandButton', 'cmdProc', 600, { Caption: 'Proc', OnClick: '[Event Procedure]' }), left: 4100, width: 800 },
    box('textBox', 'Charge', 1100), box('textBox', 'Courant', 1600)], EVENTS))
  seedForm(db, 'FFiche', bound('Clients', [box('textBox', 'Nom', 100, { ControlSource: 'Nom' }), box('textBox', 'Remarque', 500),
    { kind: 'subform', name: 'Lignes', left: 100, top: 1000, width: 5000, height: 1300, props: { SourceObject: 'FLignes', LinkMasterFields: 'N°', LinkChildFields: 'Client' } }],
    holder ? { [`On${holder}`]: '[Event Procedure]' } : {}))
})

test('in a subform, me is the subform and me.parent the form that holds it', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [subBase()] })
  try {
    await page.getByTestId('nav-item-form-FFiche').dblclick()
    const ctl = (n: string) => page.getByTestId(`form-ctl-${n}`)
    await expect(ctl('Montant')).toHaveValue('10', { timeout: 60_000 })
    await ctl('cmdUp').click()
    await expect(ctl('Remarque')).toHaveValue('Dupont:10', { timeout: 120_000 })
  } finally { await app.close() }
})

test("a subform's code runs a procedure of the module of the form that holds it (me.parent.Proc): me is that form in it, and its result comes back", async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [subBase()] })
  try {
    await page.getByTestId('nav-item-form-FFiche').dblclick()
    const sub = (n: string) => page.getByTestId('form-ctl-Lignes').getByTestId(`form-ctl-${n}`)
    await expect(sub('Charge')).toHaveValue('oui', { timeout: 60_000 })
    await sub('cmdProc').click()
    await expect(page.getByTestId('form-ctl-Remarque')).toHaveValue('FFiche:Dupont:10', { timeout: 120_000 })
    await expect(sub('Charge')).toHaveValue('Dupont')   // after the call, `me` is the subform again
    await expect(page.getByTestId('modal')).toHaveCount(0)
  } finally { await app.close() }
})

// Access loads a subform before the form that holds it: that form's On Load and first On Current find it there, its own On Open done
// (not that form's On Open: it runs before the form shows, its subforms are not there yet)
for (const holder of ['Load', 'Current'] as const) {
  test(`the On ${holder} of a form writes in its subform's form: the subform is loaded first`, async () => {
    test.setTimeout(240_000)
    const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [subBase(holder)] })
    try {
      await page.getByTestId('nav-item-form-FFiche').dblclick()
      const sub = (n: string) => page.getByTestId('form-ctl-Lignes').getByTestId(`form-ctl-${n}`)
      await expect(sub('cmdUp')).toHaveText('Fiche', { timeout: 60_000 })   // after the subform's own On Open (« Haut »)
      await expect(sub('Courant')).toHaveValue('10')
      await expect(page.getByTestId('modal')).toHaveCount(0)
    } finally { await app.close() }
  })
}

test("a subform's own On Open, On Load and On Current run on the subform, also while the same form is open in its own tab", async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [subBase()] })
  try {
    await page.getByTestId('nav-item-form-FLignes').dblclick()
    await expect(page.getByTestId('form-ctl-Courant')).toHaveValue('20', { timeout: 120_000 })
    await page.getByTestId('nav-item-form-FFiche').dblclick()
    const sub = (n: string) => page.getByTestId('form-ctl-Lignes').getByTestId(`form-ctl-${n}`)
    await expect(sub('cmdUp')).toHaveText('Haut', { timeout: 60_000 })
    await expect(sub('Charge')).toHaveValue('oui')
    await expect(sub('Courant')).toHaveValue('10')
    await sub('cmdUp').click()
    await expect(page.getByTestId('form-ctl-Remarque')).toHaveValue('Dupont:10', { timeout: 60_000 })
    // the tab of FLignes alone was not touched (a tab left stays in the page, hidden)
    await page.getByTestId('doc-tab-form-FLignes').click()
    await expect(page.locator('[data-testid="form-ctl-Courant"]:visible')).toHaveValue('20')
    await expect(page.locator('[data-testid="form-ctl-cmdUp"]:visible')).toHaveText('Haut')
  } finally { await app.close() }
})

// a subform inside a subform: `me` is the innermost one, `me.parent` the subform that holds it, `me.parent.parent` the form of the tab
const tall = (table: string, height: number, controls: ControlDef[], props: Record<string, unknown> = {}): DesignDoc => {
  const d = bound(table, controls, props)
  return { ...d, sections: [{ ...d.sections[0]!, height }] }
}
const mod = (db: Parameters<typeof saveObject>[0], name: string, lines: string[], exports: string[]) => {
  const r = saveObject(db, 'module', name, { formatVersion: '1.0', source: lines.join('\n') + '\n', exports: exports.map((e) => ({ name: e, params: e === 'Marque' ? ['texte'] : [] })) }, null)
  if (!r.ok) throw new Error(r.reason)
}
const people = (db: Parameters<typeof saveObject>[0]) => {
  createTable(db, t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText')]))
  createTable(db, t('Commandes', [f('N°', 'autoNumber'), f('Client', 'number', { numberSize: 'longInteger' }), f('Montant', 'number', { numberSize: 'longInteger' })]))
  db.exec(`INSERT INTO "Clients"("Nom") VALUES ('Dupont'), ('Martin')`)
  db.exec(`INSERT INTO "Commandes"("Client", "Montant") VALUES (2, 20), (1, 10)`)
}
const MARQUE = ['def Marque(texte):', '    me.Trace.value = f"{me.name}:{me.Nom.value}:{texte}"', '    return me.Nom.value', '']
const nestedBase = () => seedBase('code-behind-nested', (db) => {
  people(db)
  createTable(db, t('Lignes', [f('N°', 'autoNumber'), f('Commande', 'number', { numberSize: 'longInteger' }), f('Qte', 'number', { numberSize: 'longInteger' })]))
  db.exec(`INSERT INTO "Lignes"("Commande", "Qte") VALUES (1, 7), (2, 3)`)   // under Dupont: the order of 10, its line of 3
  mod(db, 'Form_FInner', [
    'def cmdIn_Click():',
    '    me.parent.Courant.value = f"{me.name}>{me.parent.name}>{me.parent.parent.name}"',
    '    me.parent.parent.Remarque.value = f"{me.parent.parent.Nom.value}:{me.parent.Montant.value}:{me.Qte.value}"',
    '    me.Note.value = me.parent.parent.Marque(me.Qte.value)', '',
    'def Form_Load():', '    me.Note.value = "charge"', ''], ['cmdIn_Click', 'Form_Load'])
  mod(db, 'Form_FMid', ['def Form_Load():', '    me.Courant.value = me.Detail.form.Note.value', '    me.Detail.form.cmdIn.caption = "Mid"', ''], ['Form_Load'])
  mod(db, 'Form_FTop', ['def Form_Load():', '    me.Remarque.value = me.Lignes.form.Courant.value', '    me.Lignes.form.Detail.form.Note.value = "top"', '', ...MARQUE], ['Form_Load', 'Marque'])
  seedForm(db, 'FInner', tall('Lignes', 1500, [box('textBox', 'Qte', 100, { ControlSource: 'Qte' }), box('commandButton', 'cmdIn', 500, { Caption: 'In', OnClick: '[Event Procedure]' }),
    box('textBox', 'Note', 900)], { OnLoad: '[Event Procedure]' }))
  seedForm(db, 'FMid', tall('Commandes', 3400, [box('textBox', 'Montant', 100, { ControlSource: 'Montant' }), box('textBox', 'Courant', 500),
    { kind: 'subform', name: 'Detail', left: 100, top: 900, width: 6000, height: 2300, props: { SourceObject: 'FInner', LinkMasterFields: 'N°', LinkChildFields: 'Commande' } }],
    { OnLoad: '[Event Procedure]' }))
  seedForm(db, 'FTop', tall('Clients', 5800, [box('textBox', 'Nom', 100, { ControlSource: 'Nom' }), box('textBox', 'Remarque', 500), box('textBox', 'Trace', 900),
    { kind: 'subform', name: 'Lignes', left: 100, top: 1400, width: 8000, height: 4200, props: { SourceObject: 'FMid', LinkMasterFields: 'N°', LinkChildFields: 'Client' } }],
    { OnLoad: '[Event Procedure]' }))
})

test('a subform inside a subform: each is loaded before the form that holds it, me.parent.parent is the form of the tab, and its procedure runs on it', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [nestedBase()] })
  try {
    await page.getByTestId('nav-item-form-FTop').dblclick()
    const top = (n: string) => page.getByTestId(`form-ctl-${n}`)
    const inner = (n: string) => page.getByTestId('form-ctl-Lignes').getByTestId('form-ctl-Detail').getByTestId(`form-ctl-${n}`)
    // the three On Load in Access's order: the innermost (« charge »), read by the one that holds it, itself read by the tab's form
    await expect(inner('Note')).toHaveValue('top', { timeout: 120_000 })
    await expect(top('Courant')).toHaveValue('charge')
    await expect(top('Remarque')).toHaveValue('charge')
    await expect(inner('cmdIn')).toHaveText('Mid')
    await expect(inner('Qte')).toHaveValue('3')
    await inner('cmdIn').click()
    await expect(top('Remarque')).toHaveValue('Dupont:10:3', { timeout: 60_000 })
    await expect(top('Courant')).toHaveValue('FInner>FMid>FTop')
    await expect(top('Trace')).toHaveValue('FTop:Dupont:3')
    await expect(inner('Note')).toHaveValue('Dupont')   // after the call, `me` is the innermost subform again
    await expect(page.getByTestId('modal')).toHaveCount(0)
  } finally { await app.close() }
})

// a subform on a page of a tab control that is not the one shown when the form opens
const tabBase = (holder: boolean) => seedBase('code-behind-tab', (db) => {
  people(db)
  mod(db, 'Form_FLignes', SUB_SOURCE.split('\n'), ['cmdUp_Click', 'cmdProc_Click', 'Form_Open', 'Form_Load', 'Form_Current'])
  mod(db, 'Form_FOnglets', [...(holder ? ['def Form_Load():', '    me.Remarque.value = "avant"', '    me.Lignes.form.cmdUp.caption = "Fiche"', '    me.Remarque.value = "apres"', ''] : []),
    'def Marque(texte):', '    me.Remarque.value = f"{me.name}:{me.Nom.value}:{texte}"', '    return me.Nom.value', '',
    'def cmdLire_Click():', '    me.Remarque.value = f"{me.Feuille.form.Montant.value}:{me.Lignes.form.Courant.value}"', ''], [...(holder ? ['Form_Load'] : []), 'Marque', 'cmdLire_Click'])
  seedForm(db, 'FLignes', bound('Commandes', [box('textBox', 'Montant', 100, { ControlSource: 'Montant' }), box('commandButton', 'cmdUp', 600, { Caption: 'Up', OnClick: '[Event Procedure]' }),
    { ...box('commandButton', 'cmdProc', 600, { Caption: 'Proc', OnClick: '[Event Procedure]' }), left: 4100, width: 800 },
    box('textBox', 'Charge', 1100), box('textBox', 'Courant', 1600)], EVENTS))
  seedForm(db, 'FFeuille', bound('Commandes', [box('textBox', 'N°', 100, { ControlSource: 'N°' }), box('textBox', 'Montant', 600, { ControlSource: 'Montant' })], { DefaultView: 'datasheet' }))
  seedForm(db, 'FOnglets', tall('Clients', 6400, [box('textBox', 'Nom', 100, { ControlSource: 'Nom' }), box('textBox', 'Remarque', 500),
    { ...box('commandButton', 'cmdLire', 100, { Caption: 'Lire', OnClick: '[Event Procedure]' }), left: 4500, width: 900 },
    { kind: 'tabControl', name: 'Onglets', left: 100, top: 1000, width: 7000, height: 5200, props: { Pages: ['Un', 'Deux'] }, children: [
      { ...box('textBox', 'SurUn', 1600), left: 300 },
      { kind: 'subform', name: 'Lignes', left: 300, top: 1500, width: 6000, height: 2300, props: { SourceObject: 'FLignes', LinkMasterFields: 'N°', LinkChildFields: 'Client', PageIndex: 1 } },
      { kind: 'subform', name: 'Feuille', left: 300, top: 3900, width: 6000, height: 2000, props: { SourceObject: 'FFeuille', LinkMasterFields: 'N°', LinkChildFields: 'Client', PageIndex: 1 } }] }],
    holder ? { OnLoad: '[Event Procedure]' } : {}))
})

test('a subform on a tab page shown later: me is the subform, me.parent the form, and its procedure runs on it', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [tabBase(false)] })
  try {
    await page.getByTestId('nav-item-form-FOnglets').dblclick()
    const sub = (n: string) => page.getByTestId('form-ctl-Lignes').getByTestId(`form-ctl-${n}`)
    await expect(page.getByTestId('form-ctl-Nom')).toHaveValue('Dupont', { timeout: 60_000 })
    await page.getByTestId('form-tab-Onglets-1').click()
    await expect(sub('cmdUp')).toHaveText('Haut', { timeout: 120_000 })
    await expect(sub('Charge')).toHaveValue('oui')
    await expect(sub('Courant')).toHaveValue('10')
    await sub('cmdUp').click()
    await expect(page.getByTestId('form-ctl-Remarque')).toHaveValue('Dupont:10', { timeout: 60_000 })
    await sub('cmdProc').click()
    await expect(page.getByTestId('form-ctl-Remarque')).toHaveValue('FOnglets:Dupont:10', { timeout: 60_000 })
    await expect(sub('Charge')).toHaveValue('Dupont')
    await expect(page.getByTestId('modal')).toHaveCount(0)
    // Access keeps the subform of a page left as it is: back on its page, what its code wrote is still there
    await page.getByTestId('form-tab-Onglets-0').click()
    await expect(page.getByTestId('form-ctl-SurUn')).toBeVisible()
    await page.getByTestId('form-tab-Onglets-1').click()
    await expect(sub('Charge')).toHaveValue('Dupont', { timeout: 30_000 })
  } finally { await app.close() }
})

test("the On Load of a form writes in the form of a subform that is on a tab page not shown yet (Access has loaded it)", async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [tabBase(true)] })
  try {
    await page.getByTestId('nav-item-form-FOnglets').dblclick()
    const sub = (n: string) => page.getByTestId('form-ctl-Lignes').getByTestId(`form-ctl-${n}`)
    await expect(page.getByTestId('form-ctl-Remarque')).toHaveValue(/avant|apres/, { timeout: 120_000 })   // its On Load has run, the page of the subform never shown
    await expect(page.getByTestId('form-ctl-Remarque')).toHaveValue('apres')
    await expect(page.getByTestId('modal')).toHaveCount(0)
    await page.getByTestId('form-tab-Onglets-1').click()
    await expect(sub('cmdUp')).toHaveText('Fiche', { timeout: 60_000 })
    // a datasheet loaded while hidden takes its place once shown: its row is there, a click selects its cell
    const sheet = formGrid(page, page.getByTestId('form-ctl-Feuille'), [151, 151])
    await expect(sheet.count).toHaveText('1')
    await sheet.click(1, 0)
    await expect(sheet.cell(1, 0)).toHaveText('10')
  } finally { await app.close() }
})

// a subform on a page not shown does not read again on each master move (one read after another over a slow link): its page showing, or code
// reaching it, reads it for the master's record; one with an On Current of its own still follows each move (its code runs, as in Access)
test("a subform on a tab page not shown: code reaching it and its page showing find the master record's rows", async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [tabBase(false)] })
  try {
    await page.getByTestId('nav-item-form-FOnglets').dblclick()
    const nom = page.getByTestId('form-ctl-Nom'), remarque = page.getByTestId('form-ctl-Remarque')
    await expect(nom).toHaveValue('Dupont', { timeout: 60_000 })
    await expect(page.getByTestId('form-ctl-Lignes').getByTestId('form-ctl-Courant')).toHaveValue('10', { timeout: 60_000 })   // its On Current has run, hidden
    await page.getByTestId('form-ctl-cmdLire').click()
    await expect(remarque).toHaveValue('10:10', { timeout: 60_000 })
    await nom.click()
    await page.keyboard.press('PageDown')
    await expect(nom).toHaveValue('Martin')
    await page.getByTestId('form-ctl-cmdLire').click()
    await expect(remarque).toHaveValue('20:20', { timeout: 60_000 })
    await nom.click()
    await page.keyboard.press('PageUp')
    await expect(nom).toHaveValue('Dupont')
    await page.getByTestId('form-tab-Onglets-1').click()   // no code reached it on this record: its page showing reads it
    const sheet = formGrid(page, page.getByTestId('form-ctl-Feuille'), [151, 151])
    await expect(sheet.count).toHaveText('1', { timeout: 30_000 })
    await expect(sheet.cell(1, 0)).toHaveText('10')
    await expect(page.getByTestId('form-ctl-Lignes').getByTestId('form-ctl-Courant')).toHaveValue('10')
    await expect(page.getByTestId('modal')).toHaveCount(0)
  } finally { await app.close() }
})
