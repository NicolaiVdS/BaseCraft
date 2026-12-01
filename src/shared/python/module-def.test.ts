import { describe, expect, it } from 'vitest'
import { isModuleName, moduleDefForSave, newModuleDef, parseModuleDef } from './module-def'

describe('isModuleName', () => {
  it('accepts Python identifiers', () => {
    for (const n of ['Module1', 'outils_stock', 'Remises_été', '_x']) expect(isModuleName(n), n).toBe(true)
  })
  it('refuses the rest and the keywords', () => {
    for (const n of ['1abc', 'class', 'None', 'a b', 'a-b', '']) expect(isModuleName(n), n).toBe(false)
  })
})

describe('parseModuleDef', () => {
  const ok = { formatVersion: '1.0', source: 'x', exports: [{ name: 'f', params: ['a'] }] }
  it('accepts a valid definition', () => {
    expect(parseModuleDef(ok)).toEqual(ok)
    expect(newModuleDef()).toEqual({ formatVersion: '1.0', source: '', exports: [] })
  })
  it('keeps vba, refuses a malformed one', () => {
    const vba = { text: 'Sub A() End Sub', source: 'Module1' }
    expect(parseModuleDef({ ...ok, vba }).vba).toEqual(vba)
    expect(parseModuleDef(ok)).not.toHaveProperty('vba')
    for (const bad of [{ text: 1, source: 's' }, { text: 't' }, 'x', null]) expect(() => parseModuleDef({ ...ok, vba: bad })).toThrow('bc:badModule')
  })
  it('rejects invalid ones', () => {
    for (const bad of [{ ...ok, formatVersion: '2.0' }, { ...ok, source: 3 }, { ...ok, exports: [{ name: 'f' }] }, null, 'x'])
      expect(() => parseModuleDef(bad)).toThrow('bc:badModule')
  })
  it('moduleDefForSave keeps the stored vba, none for a new or vba-less module', () => {
    const vba = { text: 'Sub A() End Sub', source: 'Module1' }
    expect(moduleDefForSave({ vba }, 's', [])).toEqual({ formatVersion: '1.0', source: 's', exports: [], vba })
    for (const stored of [null, { vba: undefined }]) expect(moduleDefForSave(stored, 's', [])).toEqual({ formatVersion: '1.0', source: 's', exports: [] })
  })
})
