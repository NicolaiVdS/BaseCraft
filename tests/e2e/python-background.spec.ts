// A timer armed by Python (js.setInterval / js.setTimeout) ends with the run that armed it: no background traffic with the host idle, and no transaction opened behind the user.
import { test, expect, type Page } from '@playwright/test'
import { saveObject } from '../../src/main/db/objects'
import { createTable } from '../../src/main/db/schema'
import { f, t } from '../../src/shared/test-fixtures'
import { seedBase, launchApp } from './helpers'

type Host = { immediate(line: string): Promise<string>; interrupt(): void; state(): string; busy(): boolean; log(): readonly string[]; restart(): void }
type W = { __bcPython: Host; basecraft: { base: { state(): Promise<{ content?: string } | null> }; rows: { insert(t: string, v: Record<string, unknown>): Promise<unknown> } } }
const imm = (page: Page, line: string) => page.evaluate((l) => (window as unknown as W).__bcPython.immediate(l), line)
const ticks = (page: Page) => page.evaluate(() => (window as unknown as W).__bcPython.log().filter((l) => l.startsWith('background tick')).length)
const host = (page: Page) => page.evaluate(() => { const h = (window as unknown as W).__bcPython; return { state: h.state(), busy: h.busy() } })

const BG = `import js
import basecraft
from pyodide.ffi import create_proxy

count = [0]
tx = [None]

def _tick():
    count[0] += 1
    basecraft.call('log.write', ['background tick %d\\n' % count[0]])

def start():
    js.setInterval(create_proxy(_tick), 200)
    return 'started'

def _begin():
    tx[0] = basecraft.call('db.trans', ['begin'])
    basecraft.call('log.write', ['background begin: depth %s\\n' % tx[0]])

def begin_later():
    js.setTimeout(create_proxy(_begin), 300)
    return 'armed'
`

test('timers armed by a run end with it', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp({ args: [seedBase('python-background', (db) => {
    createTable(db, t('T', [f('Id', 'autoNumber'), f('A', 'number', { numberSize: 'longInteger' })]))
    const r = saveObject(db, 'module', 'bg', { formatVersion: '1.0', source: BG }, null); if (!r.ok) throw new Error(r.reason)
  })] })
  try {
    await expect.poll(() => page.evaluate(() => (window as unknown as W).basecraft.base.state().then((s) => s?.content))).toBe('enabled')
    expect(await imm(page, 'import bg')).toBe('')
    expect(await imm(page, '?bg.start()')).toBe('started')
    await page.waitForTimeout(1500)
    expect(await ticks(page)).toBe(0)
    expect(await imm(page, '?bg.begin_later()')).toBe('armed')
    await page.waitForTimeout(1500)
    const outcome = await page.evaluate(() => Promise.race([
      (window as unknown as W).basecraft.rows.insert('T', { A: 1 }).then(() => 'written', (e: Error) => `refused: ${e.message}`),
      new Promise<string>((r) => setTimeout(() => r('still waiting'), 5000)),
    ]))
    expect(outcome).toBe('written')
    expect(await host(page)).toEqual({ state: 'idle', busy: false })
  } finally { await app.close() }
})
