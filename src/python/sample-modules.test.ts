import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// The Python modules of the English sample base compile and behave (the base is built by scripts/sample-base.mjs).
const sample = join(__dirname, '..', '..', 'samples', 'HarborRoasters.basecraft')
let py: PyodideInterface
const sources: Record<string, string> = {}

beforeAll(async () => {
  const db = new DatabaseSync(sample, { readOnly: true })
  for (const r of db.prepare("SELECT name, definition FROM bc_objects WHERE kind = 'module'").all() as { name: string; definition: string }[])
    sources[r.name] = JSON.parse(r.definition).source
  db.close()
  py = await loadPyodide()
}, 60_000)

describe.skipIf(!existsSync(sample))('sample modules', () => {
  const load = (name: string, setup = '') => py.runPython(`${setup}\nns = {}\nexec(${JSON.stringify(sources[name])}, ns)\nns`)
  it('Pricing', () => {
    const ns = load('Pricing', `
class Db:
    def open_recordset(self, sql): return [{"Quantity": 2, "UnitPrice": 10.0}, {"Quantity": 1, "UnitPrice": 5.5}]
db = Db()
__builtins__.db = db`)
    expect(ns.get('order_total')(1)).toBe(25.5)
    expect(ns.get('volume_discount')(10)).toBe(0.1)
    expect(ns.get('volume_discount')(2)).toBe(0)
    ns.destroy()
  })
  it('Stock', () => {
    const ns = load('Stock', `
class Db:
    def open_recordset(self, sql): return [{"UnitsInStock": 5}, {"UnitsInStock": 90}]
__builtins__.db = Db()
__builtins__.tempvars = {}`)
    ns.get('count_low_stock')(60)
    expect(py.runPython('__builtins__.tempvars["LowStock"]')).toBe(1)
    expect(ns.get('stock_status')(0)).toBe('Out of stock')
    expect(ns.get('stock_status')(10)).toBe('Low')
    expect(ns.get('stock_status')(100)).toBe('OK')
    ns.destroy()
  })
  it('OrderEvents compiles', () => {
    py.runPython(`compile(${JSON.stringify(sources['OrderEvents'])}, 'OrderEvents', 'exec')`)
  })
})
