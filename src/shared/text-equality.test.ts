import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { engineKey } from './text-equality'
import { SORT_ORDERS, type SortOrderId } from './sort-orders'

// The measured table (DAO, a unique index per sort order). The pairs the key does not reproduce are listed: a known gap, not a surprise.
const KNOWN_GAPS = ['hangul jamo vs syllable']
const file = path.join(__dirname, 'text-equality.pairs.json')
describe('engineKey equals the engine on the measured pairs', () => {
  const pairs = JSON.parse(fs.readFileSync(file, 'utf-8')) as { name: string; a: string; b: string; engine: Record<string, string> }[]
  it('general order: every pair but the known gaps', () => {
    const bad = pairs.filter((p) => !KNOWN_GAPS.includes(p.name) && (engineKey(p.a) === engineKey(p.b)) !== (p.engine.general === 'EQUAL')).map((p) => p.name)
    expect(bad).toEqual([])
  })
  it.each(['turkish', 'danish', 'norwegian', 'icelandic'] as SortOrderId[])('%s: the pairs that differ by order', (order) => {
    const bad = pairs.filter((p) => !KNOWN_GAPS.includes(p.name) && (engineKey(p.a, order) === engineKey(p.b, order)) !== (p.engine[order] === 'EQUAL')).map((p) => p.name)
    expect(bad).toEqual([])
  })
  it('the sort orders offered are all measured', () => {
    for (const o of SORT_ORDERS.filter((x) => x !== 'legacy')) expect(Object.keys(pairs[0]!.engine)).toContain(o)
  })
})
