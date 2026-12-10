import { test, expect, type Page } from '@playwright/test'
import { saveObject } from '../../src/main/db/objects'
import { createTable } from '../../src/main/db/schema'
import { f, t } from '../../src/shared/test-fixtures'
import { seedBase, launchApp } from './helpers'

type Host = { immediate(line: string): Promise<string>; interrupt(): void; state(): string; busy(): boolean; log(): readonly string[]; restart(): void }
type W = { __bcPython: Host; basecraft: { base: { state(): Promise<{ content?: string } | null> } } }
const imm = (page: Page, line: string) => page.evaluate((l) => (window as unknown as W).__bcPython.immediate(l), line)
const ticks = (page: Page, p: string) => page.evaluate((x) => (window as unknown as W).__bcPython.log().filter((l) => l.startsWith(x)).length, p)

const SRC = `import js, asyncio
import basecraft
from pyodide.ffi import create_proxy
c = {}
def hit(k):
    c[k] = c.get(k, 0) + 1
    basecraft.call('log.write', ['%s %d' % (k, c[k]) + chr(10)])
async def _aloop():
    while True:
        await asyncio.sleep(0.2)
        hit('tickasync')
def s_async():
    asyncio.ensure_future(_aloop()); return 'ok'
def _raf(t):
    hit('tickraf'); js.requestAnimationFrame(create_proxy(_raf))
def s_raf():
    js.requestAnimationFrame(create_proxy(_raf)); return 'ok'
def s_promise():
    js.Promise.resolve().then(create_proxy(lambda _: js.setInterval(create_proxy(lambda: hit('tickpromise')), 200))); return 'ok'
def s_micro():
    js.queueMicrotask(create_proxy(lambda: js.setInterval(create_proxy(lambda: hit('tickmicro')), 200))); return 'ok'
def s_timeout_chain():
    def again():
        hit('tickchain'); js.setTimeout(create_proxy(again), 200)
    js.setTimeout(create_proxy(again), 200); return 'ok'
`

test('python background work stops calling the bridge after the run ends', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ args: [seedBase('pybypass', (db) => {
    createTable(db, t('T', [f('Id', 'autoNumber')]))
    const r = saveObject(db, 'module', 'bg', { formatVersion: '1.0', source: SRC }, null); if (!r.ok) throw new Error(r.reason)
  })] })
  try {
    await expect.poll(() => page.evaluate(() => (window as unknown as W).basecraft.base.state().then((s) => s?.content))).toBe('enabled')
    expect(await imm(page, 'import bg')).toBe('')
    for (const [fn, key] of [['s_timeout_chain', 'tickchain'], ['s_async', 'tickasync'], ['s_raf', 'tickraf'], ['s_promise', 'tickpromise'], ['s_micro', 'tickmicro']]) {
      const r = await imm(page, '?bg.' + fn + '()')
      await page.waitForTimeout(1500)
      expect(r, fn).toBe('ok')
      expect(await ticks(page, key), fn + ' ticks after run end').toBe(0)
    }
  } finally { await app.close() }
})
