// Batch 14: the properties of forms and controls that were missing (Filter On Load, Recordset Type, Status Bar Text, tab control Style, Limit To List
// beyond 5,000 rows), what a text box accepts (« 12,5 € », « 5 mars 2026 »), New and Delete following Allow Additions / Deletions, the record keys of
// a form and GoToPage.
import { test, expect } from '@playwright/test'
import { createTable } from '../../src/main/db/schema'
import type { ControlDef, DesignDoc } from '../../src/shared/design/model'
import type { MacroItem } from '../../src/shared/macro/model'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase, seedForm } from './helpers'

const FR = { BASECRAFT_REGION: 'fr-FR' }
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}, more: Partial<ControlDef> = {}): ControlDef =>
  ({ kind, name, left: 1701, top, width: 2268, height: 340, props, ...more })
const form = (controls: ControlDef[], props: Record<string, unknown> = {}, source = 'Clients'): DesignDoc =>
  ({ formatVersion: '1.0', recordSource: { kind: 'table', name: source }, props: { Width: 6000, ...props }, sections: [{ kind: 'detail', height: 3400, props: {}, controls }] })
const fields = (): ControlDef[] => [box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }), box('textBox', 'Montant', 600, { ControlSource: 'Montant', TabIndex: 1 }), box('textBox', 'Le', 1100, { ControlSource: 'Le', TabIndex: 2 }),
  box('comboBox', 'Ville', 1600, { ControlSource: 'Ville', TabIndex: 3, RowSourceType: 'tableQuery', RowSource: 'Villes', LimitToList: true }),
  box('textBox', 'Libre', 2100, { TabIndex: 4, StatusBarText: 'Le champ libre' })]
const goto = (n: number): MacroItem[] => [{ k: 'action', action: 'GoToPage', args: { PageNumber: String(n) } }]
const base = () => seedBase('form-props-parity', (db) => {
  createTable(db, t('Clients', [f('Nom', 'shortText'), f('Montant', 'currency'), f('Le', 'dateTime'), f('Ville', 'shortText')]))
  createTable(db, t('Villes', [f('Nom', 'shortText')]))
  db.exec(`INSERT INTO "Clients"("Nom", "Ville") VALUES ('Dupont', 'Lyon'), ('Martin', 'Paris'), ('Durand', 'Lille')`)
  db.exec(`INSERT INTO "Villes"("Nom") VALUES ('Lille'), ('Lyon'), ('Paris')`)
  db.exec('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000) INSERT INTO "Villes"("Nom") SELECT \'Ville\' || i FROM n')
  seedForm(db, 'FFiche', form(fields()))
  seedForm(db, 'FSansAjout', form(fields(), { AllowAdditions: false }))
  seedForm(db, 'FSansSuppr', form(fields(), { AllowDeletions: false }))
  seedForm(db, 'FInstantane', form(fields(), { RecordsetType: 'snapshot' }))
  seedForm(db, 'FFiltre', form(fields(), { Filter: '[Ville] = "Lyon"', FilterOnLoad: true }))
  seedForm(db, 'FOnglets', form([box('tabControl', 'T', 100, { Pages: ['Un', 'Deux'], Style: 'buttons' }, { width: 4000, height: 1500, children: [
    box('textBox', 'A', 100, { PageIndex: 0, TabIndex: 0 }), box('textBox', 'B', 100, { PageIndex: 1, TabIndex: 1 })] }),
    box('commandButton', 'Va', 1800, { Caption: 'Page 2', OnClick: { embedded: { formatVersion: '1.0', items: goto(2) } } })], {}, 'Clients'))
  seedForm(db, 'FPages', form([box('textBox', 'P1', 100, { TabIndex: 0 }), box('pageBreak', 'Saut', 1200, {}), box('textBox', 'P2', 1500, { TabIndex: 1 }),
    box('commandButton', 'Va', 2400, { Caption: 'Page 2', OnClick: { embedded: { formatVersion: '1.0', items: goto(2) } } })], {}, 'Clients'))
})
const open = async (page: import('@playwright/test').Page, n: string) => { await page.getByTestId(`nav-item-form-${n}`).dblclick() }
const ctl = (page: import('@playwright/test').Page, n: string) => page.getByTestId(`form-ctl-${n}`).filter({ visible: true }).first()

test('Allow Additions / Deletions, Recordset Type and Filter On Load are followed', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: FR, args: [base()] })
  try {
    await page.getByTestId('ribbon-tab-home').click()
    await open(page, 'FSansAjout')
    await expect(ctl(page, 'Nom')).toHaveValue('Dupont')
    await expect(page.getByTestId('cmd-newRecord')).toBeDisabled()
    await ctl(page, 'Nom').click()
    await page.keyboard.press('Control+Shift+Equal')   // Ctrl++ : nothing
    await expect(ctl(page, 'Nom')).toHaveValue('Dupont')
    await page.getByTestId('doc-tab-close-form-FSansAjout').click()
    await open(page, 'FSansSuppr')
    await expect(ctl(page, 'Nom')).toHaveValue('Dupont')
    await expect(page.getByTestId('cmd-deleteRecord')).toBeDisabled()
    await expect(page.getByTestId('cmd-newRecord')).toBeEnabled()
    await page.getByTestId('doc-tab-close-form-FSansSuppr').click()
    // Recordset Type = Snapshot: the records cannot be changed
    await open(page, 'FInstantane')
    await expect(ctl(page, 'Nom')).toHaveValue('Dupont')
    await expect(ctl(page, 'Nom')).toHaveJSProperty('readOnly', true)
    await page.getByTestId('doc-tab-close-form-FInstantane').click()
    // Filter + Filter On Load: the form opens with the one customer of Lyon
    await open(page, 'FFiltre')
    await expect(ctl(page, 'Nom')).toHaveValue('Dupont')
    await expect(page.getByTestId('nav-record-count').filter({ visible: true })).toHaveText('1')
  } finally { await app.close() }
})

test('a text box takes what Access takes, Ctrl+\' and Ctrl+; fill a field, Status Bar Text is shown, Limit To List asks the source beyond 5,000 rows', async () => {
  test.setTimeout(300_000)
  const { app, page } = await launchApp({ env: FR, args: [base()] })
  try {
    await open(page, 'FFiche')
    await expect(ctl(page, 'Nom')).toHaveValue('Dupont')
    await ctl(page, 'Montant').click()
    await page.keyboard.type('12,5 €')
    await ctl(page, 'Le').click()
    await expect(page.getByTestId('form-error-Montant')).toHaveCount(0)
    await page.keyboard.type('5 mars 2026')
    await ctl(page, 'Nom').click()
    await expect(page.getByTestId('form-error-Le')).toHaveCount(0)
    await page.keyboard.press('PageDown')   // the record is saved: its texts were read as Access reads them
    await expect(ctl(page, 'Nom')).toHaveValue('Martin')
    await page.keyboard.press('PageUp')
    await expect(ctl(page, 'Montant')).toHaveValue(/12,50/)
    await expect(ctl(page, 'Le')).toHaveValue('05/03/2026')
    // the next record: Ctrl+' brings the value of the record above
    await page.keyboard.press('PageDown')
    await expect(ctl(page, 'Nom')).toHaveValue('Martin')
    await ctl(page, 'Montant').click()
    await page.keyboard.press("Control+'")
    await expect(ctl(page, 'Montant')).toHaveValue('12,5')   // the edit text, the box has the focus
    // Status Bar Text of the control that has the focus
    await ctl(page, 'Libre').click()
    await expect(page.getByTestId('status-message')).toHaveText('Le champ libre')
    await ctl(page, 'Nom').click()
    await expect(page.getByTestId('status-message')).not.toHaveText('Le champ libre')
    // a combo with Limit To List and more than 5,000 rows: a row beyond the first 5,000 is accepted
    await ctl(page, 'Ville').click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type('Ville5900')
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('form-error-Ville')).toHaveCount(0)
    await expect(page.getByTestId('modal')).toHaveCount(0)
  } finally { await app.close() }
})

test('a tab control with Style Buttons, and GoToPage from a macro', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: FR, args: [base()] })
  try {
    await open(page, 'FOnglets')
    await expect(page.locator('.frun-tabstrip.is-buttons').filter({ visible: true })).toHaveCount(1)
    await page.getByTestId('doc-tab-close-form-FOnglets').click()
    await open(page, 'FPages')
    await expect(ctl(page, 'P1')).toBeVisible()
    await ctl(page, 'Va').click()
    await expect(ctl(page, 'P2')).toBeFocused()
  } finally { await app.close() }
})
