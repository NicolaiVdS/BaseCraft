// Parity batch 18: the module editor (Run, procedures, error at its line with the variables, Compile, Find in all modules) and the guide's examples.
// PAR18_SHOTS=<folder>: also writes the pictures (French).
import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTable } from '../../src/main/db/schema'
import { insertRow } from '../../src/main/db/write-layer'
import { saveObject } from '../../src/main/db/objects'
import { localeInfo } from '../../src/shared/locale-format'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase } from './helpers'

type W = { __bcPython: { immediate(line: string): Promise<string> } }
const imm = (page: Page, line: string) => page.evaluate((l) => (window as unknown as W).__bcPython.immediate(l), line)
const rejection = (page: Page, line: string) =>
  page.evaluate(async (l) => { try { await (window as unknown as W).__bcPython.immediate(l); return null } catch (e) { return String((e as Error).message) } }, line)
const ready = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)
const editor = (page: Page) => page.locator('[data-testid="module-editor"]:visible')
const SHOTS = process.env.PAR18_SHOTS

const SOURCE = [
  'def aller():', '    tempvars["x"] = 5', '    return 7', '',
  'def boom():', '    n = 3', '    s = "abc"', '    return n / 0', '',
  'def avec(a):', '    return a', '',
].join('\n')

test('Module editor: Run (F5) on the procedure under the caret, the list of procedures, an error at its line with the variables, Compile, Find in all modules', async () => {
  test.setTimeout(300_000)
  const base = seedBase('par18ed', (db) => {
    saveObject(db, 'module', 'Outils', { formatVersion: '1.0', source: SOURCE, exports: [{ name: 'aller', params: [] }, { name: 'boom', params: [] }, { name: 'avec', params: ['a'] }] }, null)
    saveObject(db, 'module', 'Casse', { formatVersion: '1.0', source: 'def f(:\n', exports: [] }, null)
  })
  const { app, page } = await launchApp({ args: [base], env: SHOTS ? { BASECRAFT_REGION: 'fr-FR' } : {} })
  try {
    await ready(page)
    await page.getByTestId('nav-item-module-Outils').dblclick()
    await expect(editor(page).locator('.cm-content')).toHaveText(/def aller/)
    await page.getByTestId('ribbon-tab-moduleDesign').click()
    await expect(page.getByTestId('cmd-moduleRun')).toBeVisible()
    await expect(page.getByTestId('cmd-moduleStop')).toBeDisabled()
    // the list of procedures above the text
    expect((await page.getByTestId('module-procs').locator('option').allTextContents()).slice(1)).toEqual(['aller', 'boom', 'avec'])
    // F5 with the caret in aller: runs it, asking nothing
    await editor(page).locator('.cm-content').click()
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('F5')
    await expect.poll(() => imm(page, '?tempvars["x"]')).toBe('5')
    await expect(page.getByTestId('module-procs')).toHaveValue('aller')
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, 'editeur-bouton-executer.png') }) }
    // the caret in boom: the error is shown at its line with the values of the simple variables
    await page.keyboard.press('Control+Home')
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('F5')
    await expect(page.getByTestId('module-error')).toContainText('ZeroDivisionError')
    await expect(page.getByTestId('module-error')).toContainText('n = 3')
    await expect(page.getByTestId('module-error')).toContainText("s = 'abc'")
    await expect(editor(page).locator('.cm-bc-error-line')).toHaveCount(1)
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, 'editeur-executer-erreur-a-sa-ligne.png') }) }
    // the caret in a procedure that needs an argument: the list of the others
    await page.keyboard.press('Control+End')
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp')
    await page.keyboard.press('F5')
    await expect(page.getByTestId('module-run-list')).toBeVisible()
    await expect(page.getByTestId('module-run-aller')).toBeVisible()
    await expect(page.getByTestId('module-run-avec')).toHaveCount(0)
    await page.keyboard.press('Escape')
    // Compile: the module with a syntax error is named, with its line
    await page.getByTestId('cmd-moduleCompile').click()
    await expect(page.getByTestId('module-compile-errors')).toContainText('Casse')
    await page.getByTestId('module-compile-go').click()
    await expect(page.getByTestId('doc-tab-module-Casse')).toBeVisible()
    // Find in all modules: the lines with their module
    await page.getByTestId('doc-tab-module-Outils').click()
    await page.getByTestId('cmd-moduleFind').click()
    await page.getByTestId('module-find-what').fill('return')
    await page.getByTestId('module-find-go').click()
    await expect(page.getByTestId('module-find-hits').locator('li')).toHaveCount(3)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'editeur-recherche-tous-les-modules.png') })
    await page.getByTestId('module-find-close').click()
  } finally { await app.close() }
})

test('docs/python.md: the examples marked `python run` run without error', async () => {
  test.setTimeout(240_000)
  const guide = readFileSync(join(__dirname, '../../docs/python.md'), 'utf8').replace(/\r\n/g, '\n')
  const blocks = [...guide.matchAll(/```python run\n([\s\S]*?)```/g)].map((m) => m[1]!)
  expect(blocks.length).toBeGreaterThanOrEqual(4)
  const base = await seedBase('par18d', async (db) => {
    createTable(db, t('Commandes', [f('Id', 'autoNumber'), f('Client', 'shortText', { required: true }), f('Montant', 'currency')]))
    createTable(db, t('Archive', [f('Id', 'autoNumber'), f('Client', 'shortText')]))
    for (let i = 1; i <= 3; i++) await insertRow(db, t('Commandes', [f('Id', 'autoNumber'), f('Client', 'shortText', { required: true }), f('Montant', 'currency')]), { Client: `C${i}`, Montant: i * 10 }, localeInfo('en-US'))
  })
  const { app, page } = await launchApp({ args: [base] })
  try {
    await ready(page)
    for (const code of blocks) expect(await rejection(page, code.replace(/\n$/, '')), code).toBeNull()
  } finally { await app.close() }
})
