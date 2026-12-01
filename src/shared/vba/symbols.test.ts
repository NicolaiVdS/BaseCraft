import { describe, expect, it } from 'vitest'
import { lexVba } from './lexer'
import { parseVba } from './parser'
import { pyIdent, resolver, scanModule, symbols, type VbaEnv } from './symbols'

const mod = (src: string, kind: 'module' | 'class' = 'module') => parseVba(lexVba(src), kind)
const env = (modules: VbaEnv['modules'] = new Map(), form?: VbaEnv['form']): VbaEnv => ({ modules, form })
const M = (kind: 'module' | 'class', publics: string[]) => ({ python: 'x', kind, publics })

describe('scanModule', () => {
  it('lists publics, privates, globals, consts (enum members too)', () => {
    const m = mod('Private a As Long\nPublic b\nConst C = 1\nEnum E\n  X\n  Y\nEnd Enum\nSub P()\nEnd Sub\nPrivate Function Q()\nEnd Function')
    expect(scanModule(m)).toEqual({ publics: ['P'], privates: ['Q'], globals: ['a', 'b'], consts: ['C', 'X', 'Y'] })
  })
})

describe('resolver order', () => {
  const m = mod('Private g As Long\nSub Own()\nEnd Sub\nSub T(p)\n  Dim loc\n  tmp1 = 1\n  g = 2\nEnd Sub')
  const proc = m.procs[1]
  const e = env(new Map([['Other', M('module', ['Shared', 'Dup', 'Own'])], ['Other2', M('module', ['Dup'])], ['Clsx', M('class', ['Shared'])]]))
  const r = resolver(m, e, 'Self')
  it.each([
    ['LOC', { r: 'local' }], ['p', { r: 'local' }], ["Tmp1", { r: 'local' }], ['G', { r: 'global' }],
    ['own', { r: 'proc' }], ['shared', { r: 'otherProc', module: 'Other' }], ['Dup', { r: 'unknown' }],
    ['clsx', { r: 'class', module: 'Clsx' }], ['left', { r: 'builtin', py: 'vba.Left' }], ['MsgBox', { r: 'builtin', py: 'msgbox' }],
    ['inputbox', { r: 'builtin', py: 'inputbox' }], ['DLookup', { r: 'builtin', py: 'vba.DLookup' }], ['IsEmpty', { r: 'builtin', py: 'vba.IsEmpty' }],
    ['vbCrLf', { r: 'const', py: '"\\r\\n"' }], ['Nothing', { r: 'const', py: 'None' }], ['Empty', { r: 'const', py: 'vba.EMPTY' }],
    ['vbYes', { r: 'const', py: 'vbYes' }], ['vbCritical', { r: 'const', py: 'vbCritical' }], ['nope', { r: 'unknown' }],
  ])('%s', (n, want) => expect(r(n as string, proc)).toEqual(want))
  it('local beats global; own procedure beats another module', () => {
    const m1 = mod('Private x\nSub T(x)\nEnd Sub')
    expect(resolver(m1, env(), 'S')('x', m1.procs[0])).toEqual({ r: 'local' })
    expect(r('Own', proc)).toEqual({ r: 'proc' })
  })
  it('a name public only in the module itself is not another module', () => {
    expect(resolver(m, e, 'other')('Shared', proc)).toEqual({ r: 'unknown' })
  })
  it('class module: control and field are members', () => {
    const c = mod('Sub T()\nEnd Sub', 'class')
    const rc = resolver(c, env(new Map(), { kind: 'form', controls: ['Text0'], fields: ['Name'] }), 'Form_X')
    expect(rc('text0', c.procs[0])).toEqual({ r: 'member' })
    expect(rc('NAME', c.procs[0])).toEqual({ r: 'member' })
  })
  it('implicit locals are found in nested blocks, For variables included', () => {
    const q = mod('Sub T()\n  If True Then\n    For i = 1 To 2\n      acc = i\n    Next\n  End If\nEnd Sub')
    const rq = resolver(q, env(), 'S')
    expect(rq('acc', q.procs[0])).toEqual({ r: 'local' })
    expect(rq('I', q.procs[0])).toEqual({ r: 'local' })
  })
})

describe('pyIdent', () => {
  it('renames reserved words (a type local gives type_, at its uses too)', () => {
    for (const w of ['type', 'Type', 'vba', 'print', 'id', 'self', 'result']) expect(pyIdent(w)).toBe(`${w}_`)
    expect(pyIdent('class')).toBe('class_')
    expect(pyIdent('Left')).toBe('Left_')
    expect(pyIdent('total')).toBe('total')
    expect(pyIdent('my var')).toBe('my_var')
  })
})

describe('fix round 1', () => {
  it('a standard module name resolves to module, a class module name to class', () => {
    const m = mod('Sub T()\nEnd Sub')
    const r = resolver(m, env(new Map([['Utils', M('module', ['F'])], ['Clsy', M('class', [])]])), 'Self')
    expect(r('utils', m.procs[0])).toEqual({ r: 'module', module: 'Utils' })
    expect(r('CLSY', m.procs[0])).toEqual({ r: 'class', module: 'Clsy' })
  })
  it('canonical: one spelling per folded name', () => {
    const m = mod('Private Gl\nSub Foo(Pa)\n  Dim Total\n  total = 1\n  Imp1 = 2\n  imp1 = 3\nEnd Sub\nSub U()\nEnd Sub')
    const s = symbols(m, env(), 'S')
    const p = m.procs[0]
    expect(['total', 'TOTAL', 'Total'].map((n) => s.canonical(n, p))).toEqual(['Total', 'Total', 'Total'])
    expect(s.canonical('IMP1', p)).toBe('Imp1')
    expect(s.canonical('pa', p)).toBe('Pa')
    expect(s.canonical('gl', p)).toBe('Gl')
    expect(s.canonical('foo', m.procs[1])).toBe('Foo')
    expect(s.canonical('unknownThing', p)).toBe('unknownThing')
  })
  it('canonical: a Function name assigned in its body keeps the declared spelling', () => {
    const m = mod('Function Foo(x)\n  foo = x\nEnd Function')
    expect(symbols(m, env(), 'S').canonical('FOO', m.procs[0])).toBe('Foo')
  })
  it('resolveCall: the Function name with arguments is a recursive call, a bare name stays local', () => {
    const m = mod('Function Foo(x)\n  If x > 0 Then foo = Foo(x - 1)\nEnd Function')
    const s = symbols(m, env(), 'S')
    expect(s.resolveCall('Foo', m.procs[0])).toEqual({ r: 'proc' })
    expect(s.resolve('foo', m.procs[0])).toEqual({ r: 'local' })
  })
  it('named risks: Dim Left is local, a reserved-word local (id) is local and renamed', () => {
    const m = mod('Sub T()\n  Dim Left As String\n  Dim Id\n  Left = "a"\n  id = 1\nEnd Sub')
    const r = resolver(m, env(), 'S')
    expect(r('Left', m.procs[0])).toEqual({ r: 'local' })
    expect(r('ID', m.procs[0])).toEqual({ r: 'local' })
    expect(['type', 'Id'].map(pyIdent)).toEqual(['type_', 'Id_'])
  })
})

describe('other modules: vars (R20)', () => {
  it('a class entry carrying vars does not make a bare name resolve to it', () => {
    const m = mod('Sub T()\nEnd Sub')
    const e = env(new Map([['Cls', { python: 'Cls', kind: 'class', publics: [], vars: ['Total'] }]]))
    expect(resolver(m, e, 'Self')('Total', m.procs[0])).toEqual({ r: 'unknown' })
  })
  it('a module entry with vars resolves a bare name to otherVar', () => {
    const m = mod('Sub T()\nEnd Sub')
    const e = env(new Map([['B', { python: 'B', kind: 'module', publics: [], vars: ['MAX_ROWS'] }]]))
    expect(resolver(m, e, 'Self')('max_rows', m.procs[0])).toEqual({ r: 'otherVar', module: 'B' })
  })
})
