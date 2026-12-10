import { describe, expect, it } from 'vitest'
import { findMatches, procedureAt, procedures, replaceAll } from './module-search'

const SRC = 'import os\n\ndef a():\n    x = 1\n    return x\n\n@deco\nasync def b(n):\n    return n\n\nCONST = 3\n'
describe('module search', () => {
  it('finds without regard to case, by line and column', () => {
    expect(findMatches('Alpha\nbeta ALPHA alpha', 'alpha', { matchCase: false }).map((m) => [m.line, m.col])).toEqual([[1, 0], [2, 5], [2, 11]])
    expect(findMatches('Alpha\nbeta ALPHA alpha', 'alpha').map((m) => [m.line, m.col])).toEqual([[2, 11]])   // case counts by default
    expect(findMatches('a.b a b ab', 'a', { wholeWord: true }).map((m) => m.col)).toEqual([0, 4])
    expect(findMatches('x', '')).toEqual([])
  })
  it('replaces every occurrence as written, counting them', () => {
    expect(replaceAll('Total + total', 'total', 'Sum$&', { matchCase: false })).toEqual({ text: 'Sum$& + Sum$&', count: 2 })
    expect(replaceAll('Total + total', 'total', 'x')).toEqual({ text: 'Total + x', count: 1 })
    expect(replaceAll('a.b', '.', '-')).toEqual({ text: 'a-b', count: 1 })
  })
  it('lists the procedures and tells the one the caret is in', () => {
    expect(procedures(SRC).map((p) => [p.name, p.line])).toEqual([['a', 3], ['b', 8]])
    expect(procedureAt(SRC, SRC.indexOf('x = 1'))?.name).toBe('a')
    expect(procedureAt(SRC, SRC.indexOf('return n'))?.name).toBe('b')
    expect(procedureAt(SRC, SRC.indexOf('CONST'))).toBeNull()
    expect(procedureAt(SRC, 2)).toBeNull()
  })
})
