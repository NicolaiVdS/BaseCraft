// The events the Access import asked for, as measured in Access: a form's On Dirty, Before Del Confirm, After Del Confirm and its own
// On Got Focus, a combo box's On Not In List, On Key Down, a report's On Load; and Python's `event`, which gives their code what
// Access's event procedures get beside Cancel.
import { test, expect, type Page } from '@playwright/test'
import { saveObject } from '../../src/main/db/objects'
import { createTable } from '../../src/main/db/schema'
import type { ControlDef, DesignDoc } from '../../src/shared/design/model'
import type { MacroItem } from '../../src/shared/macro/model'
import { FACTURES_REPORT } from '../../src/shared/report/fixtures/factures'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase, seedForm, seedReportsE2E } from './helpers'

const FR = { BASECRAFT_REGION: 'fr-FR' }
const P = '[Event Procedure]'
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}, more: Partial<ControlDef> = {}): ControlDef =>
  ({ kind, name, left: 1701, top, width: 2268, height: 340, props, ...more })
const says = (text: string): { embedded: { formatVersion: '1.0'; items: MacroItem[] } } =>
  ({ embedded: { formatVersion: '1.0', items: [{ k: 'action', action: 'MessageBox', args: { Message: text, Title: text, Beep: 'no', Type: 'none' } }] } })
const SOURCE = `def Form_Dirty():
    me.Journal.value = (me.Journal.value or "") + "D"
    if me.Refuse.value:
        docmd.cancel_event()

def Nom_KeyDown():
    me.Touche.value = f"{event.key_code}/{event.shift}"

def Ville_NotInList():
    if event.new_data == "Nice":
        db.execute("INSERT INTO Villes (Nom) VALUES ('Nice')")
        event.response = 2
    else:
        event.response = 0
    me.Journal.value = (me.Journal.value or "") + "N"

def Form_BeforeDelConfirm():
    me.Journal.value = (me.Journal.value or "") + "B"
    if me.Refuse.value:
        docmd.cancel_event()
    else:
        event.response = 0

def Form_AfterDelConfirm():
    me.Journal.value = (me.Journal.value or "") + f"A{event.status}"
`
const PROCS = ['Form_Dirty', 'Nom_KeyDown', 'Ville_NotInList', 'Form_BeforeDelConfirm', 'Form_AfterDelConfirm']
const withCode: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072, OnDirty: P, BeforeDelConfirm: P, AfterDelConfirm: P },
  sections: [{ kind: 'detail', height: 3400, props: {}, controls: [
    box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0, OnKeyDown: P }),
    box('comboBox', 'Ville', 600, { ControlSource: 'Ville', TabIndex: 1, RowSourceType: 'tableQuery', RowSource: 'Villes', LimitToList: true, OnNotInList: P }),
    box('textBox', 'Journal', 1100, { TabIndex: 2 }),
    box('textBox', 'Touche', 1600, { TabIndex: 3 }),
    box('checkBox', 'Refuse', 2100, { TabIndex: 4 }, { width: 284, height: 284 }),
  ] }],
}
const plain = (controls: ControlDef[], props: Record<string, unknown>): DesignDoc =>
  ({ formatVersion: '1.0', recordSource: null, props: { Width: 6000, ...props }, sections: [{ kind: 'detail', height: 1500, props: {}, controls }] })

const base = () => seedBase('form-events-access', (db) => {
  createTable(db, t('Clients', [f('Nom', 'shortText'), f('Ville', 'shortText')]))
  createTable(db, t('Villes', [f('Nom', 'shortText')]))
  db.exec(`INSERT INTO "Clients"("Nom", "Ville") VALUES ('Dupont', 'Lyon'), ('Martin', 'Paris'), ('Durand', 'Lille')`)
  db.exec(`INSERT INTO "Villes"("Nom") VALUES ('Lille'), ('Lyon'), ('Paris')`)
  const m = saveObject(db, 'module', 'Form_FEvenements', { formatVersion: '1.0', source: SOURCE, exports: PROCS.map((name) => ({ name, params: [] })) }, null)
  if (!m.ok) throw new Error(m.reason)
  seedForm(db, 'FEvenements', withCode)
  seedForm(db, 'FSansControle', plain([box('label', 'Titre', 100, { Caption: 'Rien à saisir' })], { OnGotFocus: says('Focus du formulaire') }))
  seedForm(db, 'FAvecControle', plain([box('textBox', 'Zone', 100, { TabIndex: 0 })], { OnGotFocus: says('Jamais') }))
  seedReportsE2E(db)
  const r = saveObject(db, 'report', 'RCharge', { ...FACTURES_REPORT, props: { ...FACTURES_REPORT.props, OnLoad: says('Chargé') } }, null)
  if (!r.ok) throw new Error(r.reason)
})
async function msgbox(page: Page, title: string) {
  await expect(page.getByTestId('macro-msgbox')).toBeVisible()
  await expect(page.getByTestId('modal')).toContainText(title)
  await page.getByTestId('macro-msgbox-ok').click()
  await expect(page.getByTestId('macro-msgbox')).toHaveCount(0)
}

test('On Dirty, On Key Down, On Not In List, Before and After Del Confirm run their procedures, with what Access gives them', async () => {
  test.setTimeout(300_000)
  const { app, page } = await launchApp({ env: FR, args: [base()] })
  try {
    await page.getByTestId('nav-item-form-FEvenements').dblclick()
    const ctl = (n: string) => page.getByTestId(`form-ctl-${n}`)
    await expect(ctl('Nom')).toHaveValue('Dupont')

    // the first change of the record: On Dirty, once; each key: On Key Down, with the key
    await ctl('Nom').click()
    await page.keyboard.press('End')
    await page.keyboard.type('x')
    await expect(ctl('Journal')).toHaveValue('D', { timeout: 120_000 })
    await expect(ctl('Touche')).toHaveValue('88/0')
    await page.keyboard.type('y')
    await expect(ctl('Touche')).toHaveValue('89/0')
    await expect(ctl('Nom')).toHaveValue('Dupontxy')
    await expect(ctl('Journal')).toHaveValue('D')
    await page.keyboard.press('Escape')
    await expect(ctl('Nom')).toHaveValue('Dupont')

    // On Dirty cancelled: the change is refused, the record stays as it was
    await ctl('Refuse').click()
    await ctl('Nom').click()
    await page.keyboard.press('End')
    await page.keyboard.type('z')
    await expect(ctl('Journal')).toHaveValue('DD')
    await expect(ctl('Nom')).toHaveValue('Dupont')
    await ctl('Refuse').click()

    // On Not In List: its code adds the text to the list and says so (the text is taken, no message)...
    const idle = () => expect(page.locator('[data-testid="app-root"][inert]')).toHaveCount(0)   // the window is back once the code ends (R4)
    await ctl('Ville').click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('Nice')
    await page.keyboard.press('Tab')
    await expect(ctl('Journal')).toHaveValue('DDDN')   // its first change (On Dirty), then On Not In List
    await idle()
    await expect(ctl('Journal')).toBeFocused()
    await expect(ctl('Ville')).toHaveValue('Nice')
    await expect(page.getByTestId('form-error-Ville')).toHaveCount(0)   // taken: the list was read again and has it now
    await expect(page.getByTestId('modal')).toHaveCount(0)
    // ...or asks for no message: none, and the focus stays in the combo box
    await ctl('Ville').click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('Brest')
    await page.keyboard.press('Tab')
    await expect(ctl('Journal')).toHaveValue('DDDNN')
    await idle()
    await expect(ctl('Ville')).toBeFocused()
    await expect(ctl('Ville')).toHaveValue('Brest')
    await expect(page.getByTestId('modal')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(ctl('Ville')).toHaveValue('Lyon')

    // Before Del Confirm cancelled: nothing asked, nothing deleted, After Del Confirm told so (1)
    await ctl('Refuse').click()
    await page.getByTestId('cmd-deleteRecord').click()
    await expect(ctl('Journal')).toHaveValue('DDDNNBA1')
    await expect(ctl('Nom')).toHaveValue('Dupont')
    await expect(page.getByTestId('modal')).toHaveCount(0)
    // its code asks for no confirmation: the record is deleted without the box, After Del Confirm told so (0)
    await ctl('Refuse').click()
    await page.getByTestId('cmd-deleteRecord').click()
    await expect(ctl('Journal')).toHaveValue('DDDNNBA1BA0')
    await expect(ctl('Nom')).toHaveValue('Martin')
    await expect(page.getByTestId('nav-record-count').filter({ visible: true })).toHaveText('2')
  } finally { await app.close() }
})

test('a form\'s own On Got Focus only when no control can take the focus; a report\'s On Load when its preview opens', async () => {
  const { app, page } = await launchApp({ env: FR, args: [base()] })
  try {
    await page.getByTestId('nav-item-form-FSansControle').dblclick()
    await msgbox(page, 'Focus du formulaire')
    await page.getByTestId('nav-item-form-FAvecControle').dblclick()
    await expect(page.getByTestId('form-ctl-Zone')).toBeVisible()
    await expect(page.getByTestId('macro-msgbox')).toHaveCount(0)
    // back on the first form's tab: it gets the focus again
    await page.getByTestId('doc-tab-form-FSansControle').click()
    await msgbox(page, 'Focus du formulaire')

    await page.getByTestId('nav-item-report-RCharge').dblclick()
    await msgbox(page, 'Chargé')
    await expect(page.locator('.doc:not([hidden])').getByTestId('preview-page-of')).toHaveText(/^Page 1 sur \d+$/)
  } finally { await app.close() }
})
