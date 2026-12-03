import { describe, expect, it } from 'vitest'
import type { Expr, Stmt } from './ast'
import { lexVba } from './lexer'
import { parseVba } from './parser'

const mod = (src: string, kind: 'module' | 'class' = 'module') => parseVba(lexVba(src), kind)
/** Body of a one-procedure module. */
const body = (src: string): Stmt[] => mod(`Sub T()\n${src}\nEnd Sub`).procs[0].body
const one = (src: string): Stmt => body(src)[0]
type K<T extends Stmt['t']> = Extract<Stmt, { t: T }>
/** Compact S-expression of an expression. */
const sx = (e: Expr | null): string => {
  if (!e) return '_'
  switch (e.t) {
    case 'num': return e.v
    case 'str': return JSON.stringify(e.v)
    case 'date': return `#${e.v}#`
    case 'name': return e.name
    case 'member': return `${sx(e.obj)}.${e.name}`
    case 'bang': return `${sx(e.obj)}!${e.name}`
    case 'call': return `${sx(e.fn)}(${e.args.map((a) => (a.name ? a.name + ':=' : '') + sx(a.value)).join(',')})`
    case 'unary': return `(${e.op} ${sx(e.e)})`
    case 'binary': return `(${sx(e.l)} ${e.op} ${sx(e.r)})`
    case 'new': return `New ${e.type}`
    case 'typeOf': return `TypeOf ${sx(e.e)} Is ${e.type}`
  }
}
const ex = (src: string) => {
  const s = one(`x = ${src}`)
  if (s.t !== 'assign') throw new Error('not an assignment: ' + JSON.stringify(s))
  return sx(s.value)
}
const tag = (s: Stmt) => (s.t === 'comment' ? `c:${s.text}` : s.t)

describe('procedures', () => {
  it('reads headers', () => {
    const m = mod('Private Sub Form_Load()\nEnd Sub\nPublic Function F(ByVal a As Long, Optional b = 2) As String\n F = "x"\nEnd Function')
    const [a, f] = m.procs
    expect([a.kind, a.name, a.isPublic, a.params, a.line, a.endLine]).toEqual(['sub', 'Form_Load', false, [], 1, 2])
    expect([f.kind, f.name, f.isPublic, f.retType]).toEqual(['function', 'F', true, 'String'])
    expect(f.params.map((p) => [p.name, p.byRef, p.optional, p.type])).toEqual([['a', false, false, 'Long'], ['b', true, true, undefined]])
    expect(sx(f.params[1].def!)).toBe('2')
    expect(f.raw).toEqual(['Public Function F(ByVal a As Long, Optional b = 2) As String', ' F = "x"', 'End Function'])
  })
  it('reads a Property Get/Let pair, Static, ParamArray and array params', () => {
    const m = mod('Property Get X() As Long\n X = 1\nEnd Property\nProperty Let X(ByVal v As Long)\nEnd Property\nStatic Sub S(ParamArray a(), b() As Long)\nEnd Sub')
    expect(m.procs.map((p) => [p.kind, p.name])).toEqual([['propGet', 'X'], ['propLet', 'X'], ['sub', 'S']])
    expect(m.procs[2].isStatic).toBe(true)
    expect(m.procs[2].params.map((p) => [p.paramArray, p.type])).toEqual([[true, 'Variant()'], [false, 'Long()']])
  })
  it('keeps read statements when End is missing and reads the next procedure', () => {
    const m = mod('Sub A()\n x = 1\n If x Then\n  y = 2\nSub B()\n z = 3\nEnd Sub')
    expect(m.procs.map((p) => p.name)).toEqual(['A', 'B'])
    expect(m.procs[0].body.map((s) => s.t)).toEqual(['assign', 'unparsed'])
    expect(m.procs[0].endLine).toBe(4)
    expect(m.procs[1].body).toHaveLength(1)
  })
  it('a broken header becomes one unparsed decl and the module goes on', () => {
    const m = mod('Sub (\n x = 1\nEnd Sub\nSub Ok()\nEnd Sub')
    expect(m.decls).toMatchObject([{ kind: 'unparsed', line: 1, text: 'Sub (\n x = 1\nEnd Sub' }])
    expect(m.procs.map((p) => p.name)).toEqual(['Ok'])
  })
})

describe('module level', () => {
  it('reads declarations and keeps comments', () => {
    const m = mod(
      [
        'Option Explicit',
        "' about",
        'Private x As Long, y$',
        'Public Const K As String = "a", N = 2',
        'Public WithEvents f As Form',
        'Dim a(1 To 3) As Integer',
        'Public Enum Color',
        "  ' first",
        '  Red = 1',
        '  Blue',
        'End Enum',
        'Private Type P',
        '  a As Long',
        '  b As String * 10',
        'End Type',
        'Declare Function G Lib "k" (ByVal a As Long) As Long',
        'Implements IFoo',
        'x = 1',
        'Sub S()',
        'End Sub',
      ].join('\n'),
    )
    expect(m.comments.get(1)).toBe('Option Explicit')
    expect(m.comments.get(2)).toBe('about')
    expect(m.comments.get(8)).toBe('first')
    const d = m.decls
    expect(d[0]).toMatchObject({ kind: 'var', scope: 'private', line: 3 })
    expect((d[0] as { vars: { name: string; type?: string }[] }).vars.map((v) => [v.name, v.type])).toEqual([['x', 'Long'], ['y', 'String']])
    expect(d[1]).toMatchObject({ kind: 'const', isPublic: true })
    expect(d[2]).toMatchObject({ kind: 'var', withEvents: true })
    expect(d[3]).toMatchObject({ kind: 'var', scope: 'dim' })
    expect(d[4]).toMatchObject({ kind: 'enum', name: 'Color', isPublic: true })
    expect(d[5]).toMatchObject({ kind: 'type', name: 'P', isPublic: false })
    expect(d.slice(6).map((x) => [x.kind, x.line])).toEqual([['unparsed', 16], ['unparsed', 17], ['unparsed', 18]])
    expect(m.procs).toHaveLength(1)
  })
  it('skips Attribute lines and accepts class modules', () => {
    const m = mod('Attribute VB_Name = "C"\nPrivate m As Long\nPublic Property Get V() As Long\nEnd Property', 'class')
    expect(m.kind).toBe('class')
    expect(m.decls).toHaveLength(1)
    expect(m.procs[0].kind).toBe('propGet')
  })
})

describe('statements', () => {
  it('dim / redim', () => {
    expect(one('Dim a As Long, b(1 To 3, 5) As String, c As New Collection, d()')).toMatchObject({
      t: 'dim',
      kind: 'dim',
      vars: [
        { name: 'a', type: 'Long' },
        { name: 'b', isArray: true, dims: [{ lo: { v: '1' }, hi: { v: '3' } }, { lo: null, hi: { v: '5' } }] },
        { name: 'c', isNew: true, type: 'Collection' },
        { name: 'd', isArray: true, dims: [] },
      ],
    })
    expect(one('Const A = 1')).toMatchObject({ t: 'dim', kind: 'const' })
    expect(one('Static n As Long')).toMatchObject({ t: 'dim', kind: 'static' })
    expect(one('ReDim Preserve a(10)')).toMatchObject({ t: 'redim', preserve: true, vars: [{ name: 'a' }] })
  })
  it('assign / Set / call forms', () => {
    expect(one('x = 1')).toMatchObject({ t: 'assign', set: false })
    expect(one('Set o = New Foo')).toMatchObject({ t: 'assign', set: true })
    expect(one('Me.Caption = "a"')).toMatchObject({ t: 'assign' })
    expect(one('Mid(s, 1, 2) = "x"')).toMatchObject({ t: 'assign', target: { t: 'call' } })
    const c1 = one('MsgBox "a", vbOK') as K<'call'>
    expect([c1.t, c1.keyword, c1.args.length]).toEqual(['call', false, 2])
    const c2 = one('Call Foo(1, 2)') as K<'call'>
    expect([c2.keyword, sx(c2.callee), c2.args.length]).toEqual([true, 'Foo', 2])
    const c3 = one('DoCmd.OpenForm "F", acNormal, , , , acDialog') as K<'call'>
    expect([sx(c3.callee), c3.args.map((a) => sx(a.value))]).toEqual(['DoCmd.OpenForm', ['"F"', 'acNormal', '_', '_', '_', 'acDialog']])
    const c4 = one('Foo(1)') as K<'call'>
    expect([sx(c4.callee), c4.args.length]).toEqual(['Foo', 1])
    expect(one('Foo')).toMatchObject({ t: 'call', args: [] })
  })
  it('a `.x` or `!x` after a space is a member of the With object (an argument), not a member of what stands before', () => {
    const call = (src: string): [string, string[]] => { const c = one(src) as K<'call'>; return [sx(c.callee), c.args.map((a) => sx(a.value))] }
    expect(call('Foo .Name, 2')).toEqual(['Foo', ['_.Name', '2']])
    expect(call('Inv.Proc ![Field Name]')).toEqual(['Inv.Proc', ['_!Field Name']])
    expect(call('Inv.Proc !Qty, .Total')).toEqual(['Inv.Proc', ['_!Qty', '_.Total']])
    expect(call('rs.MoveNext')).toEqual(['rs.MoveNext', []])
    expect(ex('rs!Qty + Me.Total.Value')).toBe('(rs!Qty + Me.Total.Value)')
    expect(ex('Foo(.Name, !Qty)')).toBe('Foo(_.Name,_!Qty)')
    expect(sx((one('.Total = !Qty') as K<'assign'>).target)).toBe('_.Total')
  })
  it('a name may hold `°` (`N°`) and the letters `µ`, `ª`, `º`', () => {
    expect(ex('Me.N° + µm')).toBe('(Me.N° + µm)')
    const c = one('OpenIt Me.N°, 2') as K<'call'>
    expect([sx(c.callee), c.args.map((a) => sx(a.value))]).toEqual(['OpenIt', ['Me.N°', '2']])
  })
  it('named arguments', () => {
    expect(ex('F(a, x:=1, y:=2)')).toBe('F(a,x:=1,y:=2)')
    const c = one('DoCmd.Close acForm, "F", Save:=acSaveNo') as K<'call'>
    expect([c.args[2].name, sx(c.args[2].value)]).toEqual(['Save', 'acSaveNo'])
  })
  it('If: block, ElseIf, Else, single-line', () => {
    const s = one('If a Then\n x = 1\nElseIf b Then\n x = 2\nElse\n x = 3\nEnd If') as K<'if'>
    expect([s.inline, s.then.length, s.elifs.length, s.else?.length]).toEqual([false, 1, 1, 1])
    const i = one('If a Then x = 1 Else x = 2') as K<'if'>
    expect([i.inline, i.then.map((x) => x.t), i.else?.map((x) => x.t)]).toEqual([true, ['assign'], ['assign']])
    const j = one('If a Then x = 1: y = 2 Else z = 3') as K<'if'>
    expect([j.then.length, j.else?.length]).toEqual([2, 1])
    expect(body('If a Then Exit Sub\nx = 1').map((x) => x.t)).toEqual(['if', 'assign'])
  })
  it('Select Case', () => {
    const s = one('Select Case n\n Case 1, 2\n  a = 1\n Case 3 To 5\n  a = 2\n Case Is > 9\n  a = 3\n Case Else\n  a = 4\nEnd Select') as K<'select'>
    expect(s.cases.map((c) => c.tests?.map((t) => t.k))).toEqual([['value', 'value'], ['range'], ['is'], undefined])
    expect(s.cases.map((c) => c.body.length)).toEqual([1, 1, 1, 1])
    const t = one('Select Case n\n Case 1: a = 1\nEnd Select') as K<'select'>
    expect(t.cases[0].body).toHaveLength(1)
  })
  it('loops', () => {
    expect(one('For i = 1 To 10 Step 2\n x = i\nNext i')).toMatchObject({ t: 'for', step: { v: '2' }, body: [{ t: 'assign' }] })
    expect(one('For Each c In Me.Controls\n x = 1\nNext')).toMatchObject({ t: 'forEach' })
    expect(one('Do While a\n x = 1\nLoop')).toMatchObject({ t: 'do', test: 'while', at: 'top' })
    expect(one('Do Until a\nLoop')).toMatchObject({ test: 'until', at: 'top' })
    expect(one('Do\n x = 1\nLoop While a')).toMatchObject({ test: 'while', at: 'bottom', body: [{ t: 'assign' }] })
    expect(one('Do\nLoop')).toMatchObject({ test: null, at: null, cond: null })
    expect(one('While a\n x = 1\nWend')).toMatchObject({ t: 'while', body: [{ t: 'assign' }] })
  })
  it('With, Exit, On Error, Resume, labels, GoTo', () => {
    expect(one('With rs\n .Close\n !a = 1\nEnd With')).toMatchObject({ t: 'with', body: [{ t: 'call' }, { t: 'assign' }] })
    expect(body('Exit Sub\nExit Function\nExit Property\nExit For\nExit Do').map((s) => (s as K<'exit'>).what)).toEqual(['sub', 'function', 'property', 'for', 'do'])
    expect(one('On Error Resume Next')).toMatchObject({ t: 'onError', mode: 'resumeNext' })
    expect(one('On Error GoTo 0')).toMatchObject({ mode: 'goto0' })
    expect(one('On Error GoTo Handler')).toMatchObject({ mode: 'goto', label: 'Handler' })
    expect(body('Resume Next\nResume Done\nResume')).toMatchObject([{ target: 'next' }, { target: 'label', label: 'Done' }, { target: null }])
    expect(body('Handler:\nGoTo Handler')).toMatchObject([{ t: 'label', name: 'Handler' }, { t: 'goto', label: 'Handler' }])
  })
  it('keeps comments in place', () => {
    const b = body("' top\nx = 1 ' tail\nIf x Then ' hdr\n y = 2\nEnd If ' after\nRem old")
    expect(b.map(tag)).toEqual(['c:top', 'assign', 'c:tail', 'if', 'c:after', 'c:old'])
    expect((b[3] as K<'if'>).then.map(tag)).toEqual(['c:hdr', 'assign'])
  })
  it('a broken statement gives one unparsed and the next statements parse', () => {
    const b = body('x = 1\nOpen f For Input As #1\ny = 2\nx = = 3\nz = 4\nIf a Then\n Open g For Output As #2\n w = 1\nEnd If\nv = 5')
    expect(b.map((s) => s.t)).toEqual(['assign', 'unparsed', 'assign', 'unparsed', 'assign', 'if', 'assign'])
    expect(b[1]).toMatchObject({ t: 'unparsed', line: 3, text: 'Open f For Input As #1' })
    expect((b[5] as K<'if'>).then.map((s) => s.t)).toEqual(['unparsed', 'assign'])
  })
  it('never throws on garbage', () => {
    for (const src of ['Sub A(\nIf', 'If a Then\nSelect Case\nFor', 'End If\nNext\nLoop\nWend', 'x = (', '??', 'Sub A()\nDo\nIf x Then\nWith', 'Enum\nType', 'Case 1']) {
      expect(() => mod(src)).not.toThrow()
    }
  })
})

describe('expressions', () => {
  it('literals, members, bang, calls', () => {
    expect(ex('"a" & 1.5 & #1/31/2026#')).toBe('(("a" & 1.5) & #1/31/2026#)')
    expect(ex('Me.Name & Forms!F!c.Value')).toBe('(Me.Name & Forms!F!c.Value)')
    expect(ex('rs.Fields("a")(1)')).toBe('rs.Fields("a")(1)')
    expect(ex('New Collection')).toBe('New Collection')
    expect(ex('TypeOf c Is TextBox')).toBe('TypeOf c Is TextBox')
    expect(ex('x Is Nothing')).toBe('(x Is Nothing)')
    expect(ex('s Like "a*"')).toBe('(s Like "a*")')
  })
  it("follows VBA's precedence", () => {
    expect(ex('a & b + c')).toBe('(a & (b + c))')
    expect(ex('Not a = b')).toBe('(Not (a = b))')
    expect(ex('-2 ^ 2')).toBe('(- (2 ^ 2))')
    expect(ex('2 ^ -1')).toBe('(2 ^ (- 1))')
    expect(ex('a + b * c')).toBe('(a + (b * c))')
    expect(ex('a * b \\ c Mod d')).toBe('(((a * b) \\ c) Mod d)')
    expect(ex('a - b - c')).toBe('((a - b) - c)')
    expect(ex('a = b And c <> d Or e')).toBe('(((a = b) And (c <> d)) Or e)')
    expect(ex('a Or b And c')).toBe('(a Or (b And c))')
    expect(ex('a Xor b Or c')).toBe('(a Xor (b Or c))')
    expect(ex('a Imp b Eqv c')).toBe('(a Imp (b Eqv c))')
    expect(ex('(a + b) * c')).toBe('((a + b) * c)')
  })
})

describe('fix round 1: recovery', () => {
  const bad = '??' // makes any header or Case line unreadable
  const wrap = (inner: string) => body(`${inner}\nz = 9`)
  const onlyUnparsed = (inner: string, textHas: string[]) => {
    const b = wrap(inner)
    expect(b.map((s) => s.t)).toEqual(['unparsed', 'assign'])
    const u = b[0] as K<'unparsed'>
    expect(u.line).toBe(2)
    for (const w of textHas) expect(u.text).toContain(w)
  }
  it('a broken block header makes one unparsed with its whole block', () => {
    onlyUnparsed(`If ${bad} Then\n a = 1\n If q Then\n  b = 2\n End If\nElse\n c = 3\nEnd If`, ['a = 1', 'c = 3', 'End If'])
    onlyUnparsed(`If c Then\n a = 1\nElseIf ${bad} Then\n b = 2\nEnd If`, ['b = 2', 'End If'])
    onlyUnparsed(`For ${bad} = 1 To 3\n a = 1\n For j = 1 To 2\n  b = 2\n Next j\nNext`, ['a = 1', 'b = 2', 'Next j'])
    onlyUnparsed(`For Each ${bad} In c\n a = 1\nNext`, ['a = 1'])
    onlyUnparsed(`Do While ${bad}\n a = 1\n Do\n  b = 2\n Loop\nLoop`, ['a = 1', 'b = 2'])
    onlyUnparsed(`While ${bad}\n a = 1\nWend`, ['a = 1', 'Wend'])
    onlyUnparsed(`With ${bad}\n .x = 1\nEnd With`, ['.x = 1', 'End With'])
    onlyUnparsed(`Select Case ${bad}\n Case 1\n  a = 1\nEnd Select`, ['a = 1', 'End Select'])
  })
  it('a broken single-line If keeps the statements after its colons inside the unparsed', () => {
    onlyUnparsed(`If c Then a = 1 : b = ${bad}`, ['b = ??'])
  })
  it('a failing Case owns its body', () => {
    const s = one(`Select Case x\n Case 1\n  a = 1\n Case ${bad}\n  b = 2\n  Select Case y\n   Case 3\n    q = 1\n  End Select\n Case Else\n  c = 3\nEnd Select`) as K<'select'>
    expect(s.cases.map((c) => [c.tests === null ? 'else' : c.unparsed ? 'bad' : 'ok', c.body.map((b) => b.t)])).toEqual([
      ['ok', ['assign']], ['bad', []], ['else', ['assign']],
    ])
    expect(s.cases[1].unparsed).toContain('b = 2')
    expect(s.cases[1].unparsed).toContain('q = 1')
    expect(s.cases[1].unparsed).not.toContain('c = 3')
  })
  it('deep nesting fails to unparsed instead of overflowing the stack', () => {
    const N = 100000
    for (const e of ['('.repeat(N), '-'.repeat(N) + '1', 'Not '.repeat(N) + 'a', 'f('.repeat(N)]) {
      const b = body(`x = ${e}`)
      expect(b.map((s) => s.t)).toEqual(['unparsed'])
    }
    const m = mod(`Sub T()\n${'If a Then\n'.repeat(N)}${'End If\n'.repeat(N)}z = 9\nEnd Sub`)
    expect(m.procs).toHaveLength(1)
    expect(JSON.stringify(m.procs[0].body).includes('"unparsed"')).toBe(true)
  })
  it('closers must end the line', () => {
    for (const [src, w] of [['If c Then\n a = 1\nEnd If x', 'End If x'], ['For i = 1 To 2\n a = 1\nNext i x', 'Next i x'],
      ['Do\n a = 1\nLoop ??', 'Loop ??'], ['While c\n a = 1\nWend x', 'Wend x'], ['With o\n .x = 1\nEnd With x', 'End With x'],
      ['Select Case x\n Case 1\n  a = 1\nEnd Select x', 'End Select x']]) {
      const b = wrap(src)
      expect(b.map((s) => s.t), src).toEqual(['unparsed', 'assign'])
      expect((b[0] as K<'unparsed'>).text).toContain(w)
    }
  })
  it('Next with several names closes as many loops, matching names only', () => {
    const b = wrap('For i = 1 To 2\n For j = 1 To 2\n  a = 1\n Next j, i')
    expect(b.map((s) => s.t)).toEqual(['for', 'assign'])
    const outer = b[0] as K<'for'>
    expect(outer.body.map((s) => s.t)).toEqual(['for'])
    expect(wrap('For i = 1 To 2\n For j = 1 To 2\n  a = 1\n Next i, j').map((s) => s.t)).not.toEqual(['for', 'assign'])
    expect(wrap('For i = 1 To 2\n For j = 1 To 2\n  a = 1\n Next k').map((s) => s.t)).not.toEqual(['for', 'assign'])
    const f = wrap('For i = 1 To 2\n If c Then\n  For j = 1 To 2\n   a = 1\n  Next j, i\n End If\nNext')[0] as K<'for'>
    expect(JSON.stringify(f.body)).not.toContain('"t":"for"') // the inner loop is unparsed, not closed
    expect(JSON.stringify(f.body)).toContain('"t":"unparsed"')
  })
  it('a missing closer makes the whole block unparsed, nothing after it runs inside a body', () => {
    for (const src of [
      'For i = 1 To 2\n For j = 1 To 2\n  a = 1\n Next x, i',
      'For i = 1 To 2\n For j = 1 To 2\n  a = 1\n Next i, j',
      'For i = 1 To 2\n a = 1',
      'If c Then\n a = 1',
      'If c Then\n a = 1\nElse\n b = 2',
      'With o\n a = 1',
      'While c\n a = 1',
      'Do\n a = 1',
      'Select Case x\n Case 1\n  a = 1',
    ]) {
      const b = body(`${src}\nstmtAfter = 1`)
      // stmtAfter is in the unparsed text, or after it at procedure level (a multi-name Next ends the scanned range): never in a body
      expect(b[0].t, src).toBe('unparsed')
      expect(b.slice(1).every((x) => x.t === 'assign'), src).toBe(true)
      expect(JSON.stringify(b)).not.toMatch(/"body"|"then"|"cases"/)
    }
  })
  it('a trailing comment on a module declaration stays out of the next procedure', () => {
    const m = mod("Dim a As Long ' counter\nPrivate Const K = 1 ' limit\nSub T()\nx = 1\nEnd Sub")
    expect(m.procs[0].body.map((s) => s.t)).toEqual(['assign'])
    expect([...m.comments.values()]).toEqual([' counter', ' limit'].map((s) => expect.stringContaining(s.trim())))
  })
  it('survives hand-built logical lines with no tokens or no eol', () => {
    const lines = [
      { line: 1, physical: ['Sub T()'], toks: [] },
      { line: 2, physical: [''], toks: [] },
      { line: 3, physical: ['x'], toks: [{ k: 'id' as const, v: 'x', line: 3 }] },
      { line: 4, physical: ['End Sub'], toks: [] },
    ]
    expect(() => parseVba(lines, 'module')).not.toThrow()
    const m = parseVba([{ line: 1, physical: ['Sub T()'], toks: [{ k: 'kw', v: 'Sub', line: 1 }, { k: 'id', v: 'T', line: 1 }, { k: 'lp', v: '(', line: 1 }, { k: 'rp', v: ')', line: 1 }] },
      { line: 2, physical: ['x = 1'], toks: [{ k: 'id', v: 'x', line: 2 }, { k: 'op', v: '=', line: 2 }, { k: 'num', v: '1', line: 2 }] },
      { line: 3, physical: ['End Sub'], toks: [{ k: 'kw', v: 'End', line: 3 }, { k: 'kw', v: 'Sub', line: 3 }] }], 'module')
    expect(m.procs[0].body.map((s) => s.t)).toEqual(['assign'])
  })
})
