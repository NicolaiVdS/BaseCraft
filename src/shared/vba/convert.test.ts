import { describe, expect, it } from 'vitest'
import { convertVba } from './convert'
import type { VbaEnv } from './symbols'

const env: VbaEnv = { modules: new Map([['Utils', { python: 'Utils', kind: 'module', publics: ['Helper'] }]]) }
const conv = (text: string, kind: 'module' | 'class' | 'form' | 'report' = 'module') => convertVba(text, { kind, name: 'Mod1', env })

describe('convertVba', () => {
  it('header, helper import and module imports, exact', () => {
    const r = conv("Sub T(y)\n  Utils.Helper 1\n  x = Nz(y, 0)\n  d = #1/2/2026#\nEnd Sub")
    expect(r.source.split('\n').slice(0, 5)).toEqual([
      '# Converted from VBA "Mod1" by BaseCraft. Lines marked TODO need your attention.',
      'from basecraft import vba',
      'import Utils',
      'import datetime',
      '',
    ])
  })
  it('no helper, no import lines', () => {
    const r = conv('Sub T()\n  x = 1\nEnd Sub')
    expect(r.source).toBe('# Converted from VBA "Mod1" by BaseCraft. Lines marked TODO need your attention.\ndef T():\n    x = 1\n')
  })
  it('VBA comments stay in place, a trailing one follows its statement', () => {
    const r = conv("' module note\nSub T()\n  ' inside\n  x = 1 ' tail\nEnd Sub")
    expect(r.source).toContain('# module note\n\n\ndef T():\n    # inside\n    x = 1  # tail\n')
  })
  it('exports: form module exports private event procedures, standard module prefixes Private with _', () => {
    const src = 'Private Sub cmdOK_Click()\nEnd Sub\nPublic Function F(a, ByVal b)\nEnd Function\nPrivate Function G()\nEnd Function\nSub H()\n  G\nEnd Sub'
    const f = conv(src, 'form')
    expect(f.exports).toEqual([
      { name: 'cmdOK_Click', params: [] }, { name: 'F', params: ['a', 'b'] }, { name: 'G', params: [] }, { name: 'H', params: [] },
    ])
    expect(f.source).toContain('def cmdOK_Click():')
    const m = conv(src, 'module')
    expect(m.exports.map((e) => e.name)).toEqual(['F', 'H'])
    expect(m.source).toContain('def _G():')
    expect(m.source).toContain('    _G()') // the call site carries the prefix
  })
  it('Review Focus 5: one unparsed statement, the rest converted, the function still exported', () => {
    const r = conv('Function F(a)\n  b = a + 1\n  c = (\n  F = b\nEnd Function')
    expect(r.source).toContain('def F(a):\n    result = vba.EMPTY\n    b = vba.add(a, 1)\n    # TODO VBA (line 3, unparsed): c = (\n    result = b\n    return result\n')
    expect(r.exports).toEqual([{ name: 'F', params: ['a'] }])
    expect(r.notes).toEqual([{ proc: 'F', line: 3, reason: 'unparsed' }])
  })
  it('a procedure that cannot be made valid becomes its VBA as comments plus one TODO, never exported', () => {
    const r = conv('Sub P(Optional a = Bar.Baz)\n  x = 1\nEnd Sub\nSub T()\n  x = 1\nEnd Sub')
    expect(r.source).toContain('# TODO VBA (line 1, unknownMember): Sub P(Optional a = Bar.Baz)\n#   x = 1\n# End Sub\n')
    expect(r.exports.map((e) => e.name)).toEqual(['T'])
    expect(r.notes).toEqual([{ proc: 'P', line: 1, reason: 'unknownMember' }])
  })
  it('unparsed declarations and unsupported statements keep their text as TODO lines', () => {
    const r = conv('Declare Function Foo Lib "x" ()\nSub T()\n  GoTo Done\nDone:\n  Beep\nEnd Sub')
    expect(r.source).toContain('# TODO VBA (line 1, declare): Declare Function Foo Lib "x" ()')
    expect(r.source).toContain('# TODO VBA (line 3, goto): GoTo Done')
  })
  it('module variables, constants and enums become globals', () => {
    const r = conv('Public Const K = 5\nPrivate s As String\nEnum E\n  A\n  B = 4\n  C\nEnd Enum')
    expect(r.source).toContain('K = 5\ns = ""\nA = 0\nB = 4\nC = B + 1\n')
  })
  it('a Variant call result and unknown names stay honest', () => {
    const r = conv('Sub T()\n  Foo = Bar(1)\nEnd Sub')
    expect(r.notes.map((n) => n.reason)).toEqual(['unknownName'])
  })
  it('lines counts the converted text', () => {
    const r = conv('Sub T()\nEnd Sub')
    expect(r.lines).toBe(r.source.split('\n').length - 1)
  })
})
