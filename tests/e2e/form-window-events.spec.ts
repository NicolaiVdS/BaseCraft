// The window events of a form (batch 14): On Timer, On Unload (cancelled), On Key Down / Press / Up with Key Preview and the swallowing of a key
// (KeyCode = 0, KeyAscii = 0, KeyAscii changed), On Mouse Down with Button, Shift, X and Y.
import { test, expect } from '@playwright/test'
import { saveObject } from '../../src/main/db/objects'
import { createTable } from '../../src/main/db/schema'
import type { ControlDef, DesignDoc } from '../../src/shared/design/model'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase, seedForm } from './helpers'

const P = '[Event Procedure]'
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}, more: Partial<ControlDef> = {}): ControlDef =>
  ({ kind, name, left: 1701, top, width: 2268, height: 340, props, ...more })
const SOURCE = `def Form_Timer():
    me.Ticks.value = int(me.Ticks.value or 0) + 1

def Form_Unload():
    if me.Refuse.value:
        docmd.cancel_event()

def Form_KeyDown():
    me.Preview.value = (me.Preview.value or "") + "f"

def Nom_KeyPress():
    if event.key_ascii == ord("x"):
        event.key_ascii = 0
    elif event.key_ascii == ord("q"):
        event.key_ascii = ord("Q")

def Nom_KeyDown():
    if event.key_code == 122:
        event.key_code = 0
    me.Log.value = (me.Log.value or "") + "d"

def Nom_KeyUp():
    me.Log.value = (me.Log.value or "") + "u"

def Nom_MouseDown():
    me.Mouse.value = f"{event.button}/{event.shift}/{event.x > 0}/{event.y > 0}"
`
const PROCS = ['Form_Timer', 'Form_Unload', 'Form_KeyDown', 'Nom_KeyPress', 'Nom_KeyDown', 'Nom_KeyUp', 'Nom_MouseDown']
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: null, props: { Width: 9072, OnTimer: P, TimerInterval: 250, OnUnload: P, OnKeyDown: P, KeyPreview: true },
  sections: [{ kind: 'detail', height: 3400, props: {}, controls: [
    box('textBox', 'Nom', 100, { TabIndex: 0, OnKeyDown: P, OnKeyPress: P, OnKeyUp: P, OnMouseDown: P }),
    box('textBox', 'Ticks', 600, { TabIndex: 1 }), box('textBox', 'Log', 1100, { TabIndex: 2 }), box('textBox', 'Mouse', 1600, { TabIndex: 3 }),
    box('textBox', 'Preview', 2100, { TabIndex: 4 }), box('checkBox', 'Refuse', 2600, { TabIndex: 5 }, { width: 284, height: 284 }),
  ] }],
}
const base = () => seedBase('form-window-events', (db) => {
  createTable(db, t('Clients', [f('Nom', 'shortText')]))
  const m = saveObject(db, 'module', 'Form_FFenetre', { formatVersion: '1.0', source: SOURCE, exports: PROCS.map((name) => ({ name, params: [] })) }, null)
  if (!m.ok) throw new Error(m.reason)
  seedForm(db, 'FFenetre', doc)
})

test('timer, keys that can be swallowed or changed, mouse arguments, and Unload that keeps the form open', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ args: [base()] })
  try {
    await page.getByTestId('nav-item-form-FFenetre').dblclick()
    const ctl = (n: string) => page.getByTestId(`form-ctl-${n}`)
    // On Timer: it runs on its own, and keeps running (the count goes on growing)
    await expect(async () => { expect(Number(await ctl('Ticks').inputValue())).toBeGreaterThanOrEqual(3) }).toPass({ timeout: 30_000 })
    // the mouse: Button 1 (left), no Shift, a position inside the control
    await ctl('Nom').click()
    await expect(ctl('Mouse')).toHaveValue('1/0/True/True')
    // keys: x is swallowed (KeyAscii = 0), q becomes Q, F11 (122) is swallowed by On Key Down; the form sees each key first (Key Preview)
    await page.keyboard.type('axqb')
    await expect(ctl('Nom')).toHaveValue('aQb')
    await expect(ctl('Log')).toHaveValue('dudududu')
    await expect(ctl('Preview')).toHaveValue('ffff')
    // Unload: cancelled, the form stays; then allowed
    await ctl('Refuse').click()
    await page.getByTestId('doc-tab-close-form-FFenetre').click()
    await expect(ctl('Nom')).toBeVisible()
    await ctl('Refuse').click()
    await page.getByTestId('doc-tab-close-form-FFenetre').click()
    await expect(page.getByTestId('doc-tab-close-form-FFenetre')).toHaveCount(0)
  } finally { await app.close() }
})
