// A form or report that is closed without saving takes its code-behind module with it (Access keeps the code in the object).
import { test, expect, type Page } from '@playwright/test'
import { saveObject } from '../../src/main/db/objects'
import type { BasecraftApi } from '../../src/shared/api'
import { launchApp, seedBase, seedForm } from './helpers'

const base = () => seedBase('code-behind-discard', (db) => {
  seedForm(db, 'FVide', { formatVersion: '1.0', recordSource: null, props: { Width: 6000 }, sections: [{ kind: 'detail', height: 2400, props: {}, controls: [] }] })
  const m = saveObject(db, 'module', 'Form_FGarde', { formatVersion: '1.0', source: 'def Form_Load():\n    pass\n', exports: [{ name: 'Form_Load', params: [] }] }, null)
  if (!m.ok) throw new Error(m.reason)
  seedForm(db, 'FGarde', { formatVersion: '1.0', recordSource: null, props: { Width: 6000, OnLoad: '[Event Procedure]' }, sections: [{ kind: 'detail', height: 2400, props: {}, controls: [] }] })
})

const modules = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.list('module')).then((l) => l.map((m) => m.name))
const dirty = async (page: Page) => {
  await page.getByTestId('tool-label').click()
  await page.locator('.doc:not([hidden]) .dz-block', { has: page.getByTestId('section-detail') }).locator('.dz-body').click({ position: { x: 40, y: 8 } })
}
async function viewCodeThenDiscard(page: Page, kind: 'form' | 'report', name: string, closeModuleFirst: boolean, moduleGoes = true) {
  await page.getByTestId('cmd-viewCode').click()
  await expect(page.getByTestId('module-editor')).toBeVisible()
  const mod = `doc-tab-module-${kind === 'form' ? 'Form' : 'Report'}_${name}`
  await expect(page.getByTestId(mod)).toBeVisible()
  if (closeModuleFirst) await page.getByTestId(mod.replace('doc-tab-', 'doc-tab-close-')).click()
  else await page.getByTestId(`doc-tab-${kind}-${name}`).click()
  await page.getByTestId(`doc-tab-close-${kind}-${name}`).click()
  await page.getByTestId('modal-btn-no').click()
  await expect(page.getByTestId(`doc-tab-${kind}-${name}`)).toHaveCount(0)
  if (moduleGoes) await expect(page.getByTestId(mod)).toHaveCount(0)
}

test('a new report closed with No leaves no module, with the module tab open or closed first', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    for (const first of [false, true]) {
      await page.getByTestId('ribbon-tab-create').click()
      await page.getByTestId('cmd-createReportDesign').click()
      await expect(page.getByTestId('doc-tab-report-État1')).toBeVisible()
      await viewCodeThenDiscard(page, 'report', 'État1', first)
      expect(await modules(page)).not.toContain('Report_État1')
    }
  } finally { await app.close() }
})

test('a new form closed with No leaves no module', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    await page.getByTestId('ribbon-tab-create').click()
    await page.getByTestId('cmd-createFormDesign').click()
    await expect(page.getByTestId('doc-tab-form-Formulaire1')).toBeVisible()
    await viewCodeThenDiscard(page, 'form', 'Formulaire1', false)
    expect(await modules(page)).not.toContain('Form_Formulaire1')
  } finally { await app.close() }
})

test('a saved form whose changes are discarded loses the module View Code created, keeps one that existed', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    for (const [name, keeps] of [['FVide', false], ['FGarde', true]] as const) {
      await page.getByTestId(`nav-item-form-${name}`).click({ button: 'right' })
      await page.getByTestId('nav-menu-design').click()
      await dirty(page)
      await viewCodeThenDiscard(page, 'form', name, false, !keeps)
      expect((await modules(page)).includes(`Form_${name}`)).toBe(keeps)
    }
  } finally { await app.close() }
})

test('code the user saved in a module of a saved form survives a later discard of the design', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    await page.getByTestId('nav-item-form-FVide').click({ button: 'right' })
    await page.getByTestId('nav-menu-design').click()
    await page.getByTestId('cmd-viewCode').click()
    await page.locator('[data-testid="module-editor"]:visible .cm-content').click()
    await page.keyboard.type('# mon code')
    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('doc-tab-module-Form_FVide')).not.toContainText('•')
    await page.getByTestId('doc-tab-close-module-Form_FVide').click()
    await page.getByTestId('doc-tab-close-form-FVide').click()   // clean: no question
    await expect(page.getByTestId('doc-tab-form-FVide')).toHaveCount(0)
    await page.getByTestId('nav-item-form-FVide').click({ button: 'right' })
    await page.getByTestId('nav-menu-design').click()
    await dirty(page)
    await page.getByTestId('doc-tab-close-form-FVide').click()
    await page.getByTestId('modal-btn-no').click()
    await expect(page.getByTestId('doc-tab-form-FVide')).toHaveCount(0)
    expect(await modules(page)).toContain('Form_FVide')
  } finally { await app.close() }
})

test('a new form or report saved under another name takes its module along', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' }, args: [base()] })
  try {
    for (const [kind, cmd, tab, prefix, to] of [['form', 'createFormDesign', 'Formulaire1', 'Form', 'Autre'], ['report', 'createReportDesign', 'État1', 'Report', 'Etat']] as const) {
      await page.getByTestId('ribbon-tab-create').click()
      await page.getByTestId(`cmd-${cmd}`).click()
      await expect(page.getByTestId(`doc-tab-${kind}-${tab}`)).toBeVisible()
      await page.getByTestId('cmd-viewCode').click()
      await expect(page.locator('[data-testid="module-editor"]:visible')).toBeVisible()
      await page.getByTestId(`doc-tab-${kind}-${tab}`).click()
      await page.keyboard.press('Control+s')
      await page.getByTestId('modal-input').fill(to)
      await page.getByTestId('modal-btn-ok').click()
      await expect(page.getByTestId(`doc-tab-${kind}-${to}`)).toBeVisible()
      await expect.poll(() => modules(page)).toContain(`${prefix}_${to}`)
      expect(await modules(page)).not.toContain(`${prefix}_${tab}`)
    }
  } finally { await app.close() }
})
