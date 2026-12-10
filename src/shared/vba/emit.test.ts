import { describe, expect, it } from 'vitest'
import { convertVba } from './convert'
import { isValidPythonShape, stripTrailingComment } from './emit'
import type { VbaEnv } from './symbols'

const env: VbaEnv = { modules: new Map([['Utils', { python: 'Utils', kind: 'module', publics: ['Helper'] }]]) }
/** Lines inside the one def of a converted `Sub T()` / `Function F(x)` (4 leading spaces removed). */
const inSub = (vba: string, head = 'Sub T(x, y)', tail = 'End Sub'): string[] => {
  const r = convertVba(`${head}\n${vba}\n${tail}`, { kind: 'module', name: 'M', env })
  const lines = r.source.split('\n')
  const at = lines.findIndex((l) => l.startsWith('def '))
  return lines.slice(at + 1, -1).map((l) => l.replace(/^ {4}/, ''))
}
const fn = (vba: string): string[] => inSub(vba, 'Function F(x)', 'End Function')
const R = String.raw

describe('flow', () => {
  it('If / ElseIf / Else and single-line If', () => {
    expect(inSub('Dim a As Long\nIf a > 1 Then\n  a = 1\nElseIf a = 0 Then\n  a = 2\nElse\n  a = 3\nEnd If\nIf a = 1 Then a = 5')).toEqual([
      'a = 0', 'if a > 1:', '    a = 1', 'elif a == 0:', '    a = 2', 'else:', '    a = 3', 'if a == 1:', '    a = 5',
    ])
  })
  it('For with Step, inclusive end, negative step, variable bound', () => {
    expect(inSub('Dim i As Long, n As Long\nFor i = 1 To n Step 2\n  n = 0\nNext\nFor i = 10 To 1 Step -1\n  n = 1\nNext')).toEqual([
      'i = 0', 'n = 0', 'for i in range(1, n + 1, 2):', '    n = 0', 'for i in range(10, 0, -1):', '    n = 1',
    ])
  })
  it('For Each', () => {
    expect(inSub('Dim v, c\nFor Each v In c\n  c = v\nNext')).toEqual(['v = vba.EMPTY', 'c = vba.EMPTY', 'for v in c:', '    c = v'])
  })
  it('the four Do forms, While/Wend, Exit For/Do', () => {
    const src = [
      'Dim n As Long', 'Do While n > 0', ' n = n - 1', 'Loop', 'Do Until n > 5', ' n = n + 1', 'Loop', 'Do', ' n = n + 1',
      ' If n > 3 Then Exit Do', 'Loop While n < 9', 'Do', ' n = n - 1', 'Loop Until n < 0', 'While n < 3', ' n = n + 1', 'Wend',
      'For n = 1 To 3', ' Exit For', 'Next',
    ].join('\n')
    expect(inSub(src)).toEqual([
      'n = 0',
      'while n > 0:', '    n = n - 1',
      'while not n > 5:', '    n = n + 1',
      'while True:', '    n = n + 1', '    if n > 3:', '        break', '    if not n < 9:', '        break',
      'while True:', '    n = n - 1', '    if n < 0:', '        break',
      'while n < 3:', '    n = n + 1',
      'for n in range(1, 4):', '    break',
    ])
  })
  it('Exit For inside a Do is a TODO, not a wrong break', () => {
    expect(inSub('Do\n Exit For\nLoop')).toEqual(['while True:', '    # TODO VBA (line 3, approx): Exit For', '    pass'])
  })
  it('Select Case: lists, Is, ranges, Case Else', () => {
    const src = 'Dim n As Long, t As String\nSelect Case n\n Case 1, 2\n  t = "a"\n Case Is > 5\n  t = "b"\n Case 6 To 9\n  t = "c"\n Case Else\n  t = "d"\nEnd Select'
    expect(inSub(src)).toEqual([
      'n = 0', 't = ""', 'if n == 1 or n == 2:', '    t = "a"', 'elif n > 5:', '    t = "b"', 'elif n >= 6 and n <= 9:', '    t = "c"', 'else:', '    t = "d"',
    ])
  })
  it('Select Case on a Null-able expression evaluates it once and compares through helpers', () => {
    expect(inSub('Dim t As String\nSelect Case Left(t, 1)\n Case "a"\n  t = "x"\nEnd Select').slice(1)).toEqual([
      '_sel = vba.Left(t, 1)', 'if vba.true(vba.eq(_sel, "a", binary=True)):', '    t = "x"',
    ])
  })
  it('a Select with an unparsed Case becomes one TODO block, no case body emitted', () => {
    const out = inSub('Dim n\nSelect Case n\n Case 1\n  n = 1\n Case Foo(\n  n = 2\nEnd Select\nn = 9')
    expect(out.filter((l) => !l.startsWith('# TODO') && /n = [12]/.test(l))).toEqual([])
    expect(out.filter((l) => l.startsWith('# TODO')).length).toBe(6)
    expect(out.at(-1)).toBe('n = 9')
  })
  it('With: the object itself when it is a name, a local named after it otherwise; nested', () => {
    const out = inSub('Dim rs\nWith rs\n  With Utils.Helper\n    x = .Y\n  End With\nEnd With')
    expect(out[0]).toBe('rs = vba.EMPTY')
    expect(out[1]).toBe('w_helper = Utils.Helper()')
    expect(out[2]).toMatch(/^# TODO VBA \(line 5, unknownMember\): x = \.Y/)
  })
  it('Function result through result, a return at every exit', () => {
    expect(fn('Dim s As String\nIf x Then\n F = 1\n Exit Function\nEnd If\nF = F + 1')).toEqual([
      'result = vba.EMPTY', 's = ""', 'if vba.true(x):', '    result = 1', '    return result', 'result = vba.add(result, 1)', 'return result',
    ])
    expect(inSub('Dim n\nIf n Then Exit Sub').slice(1)).toEqual(['if vba.true(n):', '    return'])
  })
  it('a typed Function starts from its type default', () => {
    expect(inSub('F = 1', 'Function F() As Long')).toEqual(['result = 0', 'result = 1', 'return result'])
  })
})

describe('declarations', () => {
  it('Dim defaults per type', () => {
    expect(inSub('Dim a As Integer, b As String, c As Boolean, d As Variant, e As Object, f, g As Date, h(3) As String, k() As Long')).toEqual([
      'a = 0', 'b = ""', 'c = False', 'd = vba.EMPTY', 'e = None', 'f = vba.EMPTY', 'g = vba.EMPTY_DATE', 'h = [""] * 4', 'k = []',
    ])
  })
  it('a module global assigned in a procedure gets a global line', () => {
    const r = convertVba('Private n As Long\nSub T()\n  n = n + 1\nEnd Sub', { kind: 'module', name: 'M', env })
    expect(r.source).toContain('n = 0\n\n\ndef T():\n    global n\n    n = n + 1\n')
  })
})

describe('expressions', () => {
  it('spec 5.3 f-string example, verbatim', () => {
    const r = convertVba(`Sub T(x)\n  s ="SELECT * FROM T WHERE Customer = '" & x & "'"\nEnd Sub`, { kind: 'module', name: 'M', env })
    expect(r.source).toContain(`s = f"SELECT * FROM T WHERE Customer = '{vba.s(x)}'"`)
  })
  it('a known String is bare, a known number is wrapped', () => {
    expect(inSub('Dim a As String, n As Long, r As String\nr = a & "-" & n').slice(3)).toEqual(['r = f"{a}-{vba.s(n)}"'])
  })
  it('braces in literals are doubled; a backslash part is joined with +', () => {
    expect(inSub('Dim r As String\nr = "{" & r & "}"').slice(1)).toEqual(['r = f"{{{r}}}"'])
    expect(inSub(R`Dim r As String
r = "a" & r & "b\c"`).slice(1)).toEqual([R`r = f"a{r}" + "b\\c"`])
    expect(inSub('Dim r As String\nr = r & vbCrLf').slice(1)).toEqual([R`r = f"{r}" + "\r\n"`])
  })
  it('a quote inside a literal stays a plain string joined with +', () => {
    expect(inSub('Dim r As String\nr = r & "say ""hi"""').slice(1)).toEqual([R`r = f"{r}" + "say \"hi\""`])
  })
  it('integer division, Mod, date literal', () => {
    expect(inSub(R`Dim n As Long
n = n \ 2
n = n Mod 3
n = #1/31/2026#`).slice(1)).toEqual(['n = vba.idiv(n, 2)', 'n = vba.mod(n, 3)', 'n = datetime.datetime(2026, 1, 31)'])
  })
  it('Null-able comparison and arithmetic go through helpers; If on them uses vba.true', () => {
    expect(inSub('If x = 1 Then\n y = x + 1\nEnd If\nIf x Is Nothing Then y = 0')).toEqual([
      'if vba.true(vba.eq(x, 1)):', '    y = vba.add(x, 1)', 'if x is None:', '    y = 0',
    ])
  })
  it('hex literals wrap like VBA, unary minus on a Null-able uses vba.sub', () => {
    expect(inSub('Dim a, b\na = &HFF\nb = &HFFFF\na = -b').slice(2)).toEqual(['a = 0xFF', 'b = -1', 'a = vba.sub(0, b)'])
  })
  it('calls: other module, built-in; an unknown name is a TODO', () => {
    expect(inSub('Helper 1\nx = Utils.Helper(2)\ny = Nz(x, 0)\nFoo 3')).toEqual([
      'Utils.Helper(1)', 'x = Utils.Helper(2)', 'y = vba.Nz(x, 0)', '# TODO VBA (line 5, unknownName): Foo 3',
    ])
  })
})

describe('unparsed and TODO lines', () => {
  it('one unparsed statement: the rest is converted', () => {
    expect(inSub('a = 1\nb = (\nc = 3')).toEqual(['a = 1', '# TODO VBA (line 3, unparsed): b = (', 'c = 3'])
  })
  it('a statement split by a colon repeats its line once', () => {
    expect(inSub('a = 1 : b = (').filter((l) => l.startsWith('# TODO')).length).toBe(1)
  })
})

describe('isValidPythonShape', () => {
  it('accepts valid text, rejects the structural errors', () => {
    expect(isValidPythonShape(['def f():', '    return f"{a}{{b}}" + "x#"'])).toBe(true)
    expect(isValidPythonShape(['def f(:', '    pass'])).toBe(false)
    expect(isValidPythonShape(['if x:', 'y = 1'])).toBe(false)
    expect(isValidPythonShape(['if x:'])).toBe(false)
    expect(isValidPythonShape(['if x:', ' \ty = 1'])).toBe(false)
    expect(isValidPythonShape(['x = (1,', '    2)', '# ( comment'])).toBe(true)
  })
})

// --- fix round 1 (rulings R5-R11) ---
const lines = (vba: string): string[] => convertVba(vba, { kind: 'module', name: 'M', env }).source.split('\n').filter((l) => l && !/^(#\s*Converted|from basecraft|import )/.test(l))
const after = (vba: string): string[] => { const l = lines(vba); return l.slice(l.findIndex((x) => x.startsWith('def T')) + 1) }
const T = (extra: string, ...body: string[]): string[] => lines(`Sub T(ByVal s As String, ByVal a As Long, ByVal b As Long, ByVal v)\n${extra}\n${body.join('\n')}\nEnd Sub`).slice(1)

describe('fix round 1', () => {
  it('R7 text compare: Option Compare Database is case-insensitive, Binary keeps ==', () => {
    const body = ['If s = "abc" Then', '  a = 1', 'End If']
    expect(after(['Option Compare Database', 'Sub T(s As String, a As Long)', ...body, 'End Sub'].join('\n'))).toEqual(['    if vba.eq(s, "abc"):', '        a = 1'])
    expect(after(['Option Compare Binary', 'Sub T(s As String, a As Long)', ...body, 'End Sub'].join('\n'))).toEqual(['    if s == "abc":', '        a = 1'])
    expect(after(['Option Compare Binary', 'Sub T(v, a As Long)', 'If v = "a" Then', '  a = 1', 'End If', 'End Sub'].join('\n'))).toEqual(['    if vba.true(vba.eq(v, "a", binary=True)):', '        a = 1'])
    expect(after(['Option Compare Text', 'Sub T(s As String, a As Long)', 'Select Case s', 'Case "a"', '  a = 1', 'End Select', 'End Sub'].join('\n')))
      .toEqual(['    if vba.eq(s, "a"):', '        a = 1'])
  })
  it('a failed If header with a continuation covers the whole span once', () => {
    expect(lines('Sub Q(a As Long)\n  If a > unknownA And _\n     a > 0 Then\n    r = 3\n    r = 4\n  End If\n  r = 5\nEnd Sub').slice(1)).toEqual([
      '    # TODO VBA (line 2, unknownName): If a > unknownA And _',
      '    # TODO VBA (line 3, unknownName): a > 0 Then',
      '    # TODO VBA (line 4, unknownName): r = 3',
      '    # TODO VBA (line 5, unknownName): r = 4',
      '    # TODO VBA (line 6, unknownName): End If',
      '    r = 5',
    ])
  })
  it('a failed ElseIf header: inner TODOs are dropped, every VBA line once, one note', () => {
    const r = convertVba('Sub P(a As Long)\n  If a > 1 Then\n    w = unknownThing\n  ElseIf a > unknownA Then\n    r = 3\n  End If\nEnd Sub', { kind: 'module', name: 'M', env })
    const todo = r.source.split('\n').filter((l) => l.includes('# TODO'))
    expect(todo.map((l) => /line (\d+)/.exec(l)![1])).toEqual(['2', '3', '4', '5', '6'])
    expect(r.notes).toEqual([{ proc: 'P', line: 2, reason: 'unknownName' }])
  })
  it('R11 Dim in a loop is initialised once at the top', () => {
    expect(lines('Sub T(n As Long)\n  Dim i As Long\n  For i = 1 To n\n    Dim cnt As Long\n    cnt = cnt + 1\n  Next i\nEnd Sub').slice(1))
      .toEqual(['    i = 0', '    cnt = 0', '    for i in range(1, n + 1):', '        cnt = cnt + 1'])
  })
  it('R10 a For variable read after the loop gets a TODO on the for line', () => {
    expect(lines('Sub T(ByVal n As Long, ByVal i As Long)\n  For i = 1 To 3\n    n = n + 1\n  Next i\n  n = i\nEnd Sub').slice(1))
      .toEqual(['    # TODO VBA (line 2, approx): For i = 1 To 3', '    for i in range(1, 4):', '        n = n + 1', '    n = i'])
    expect(lines('Sub T(ByVal n As Long, ByVal i As Long)\n  For i = 1 To 3\n    n = n + 1\n  Next i\n  For i = 1 To 3\n  n = 2\n  Next i\nEnd Sub').some((l) => l.includes('TODO'))).toBe(false)
  })
  it('R8 backslash is vba.idiv', () => {
    expect(T('', R`a = -7 \ 2`, R`a = a \ b`)).toEqual(['    a = vba.idiv(-7, 2)', '    a = vba.idiv(a, b)'])
  })
  it('R9 And / Or: Python operators only on known bools without a call on the right', () => {
    const src = 'Function Ok() As Boolean\nEnd Function\nSub T(a As Long, b As Long, v, s As String)\n'
      + 'If a > 1 And b > 2 Then a = 1\nIf a > 1 Or Ok() Then a = 2\nIf v And a Then a = 3\na = b Or 4\nEnd Sub'
    expect(after(src)).toEqual([
      '    if a > 1 and b > 2:', '        a = 1', '    if (a > 1) | Ok():', '        a = 2', '    if vba.true(vba.and_(v, a)):', '        a = 3', '    a = vba.or_(b, 4)',
    ])
  })
  it('R5 Not on a Null-able value is vba.not_', () => {
    expect(T('', 'If Not v Then a = 1', 'If Not a > 1 Then a = 2')).toEqual(['    if vba.true(vba.not_(v)):', '        a = 1', '    if not a > 1:', '        a = 2'])
  })
  it('R6 Optional defaults and IsMissing', () => {
    const r = lines('Sub T(Optional ByVal a As Long, Optional s As String, Optional v, Optional w As Variant)\n  If IsMissing(v) Then a = 1\nEnd Sub')
    expect(r.slice(0, 3)).toEqual(['def T(a=0, s="", v=vba.MISSING, w=vba.MISSING):', '    if v is vba.MISSING:', '        a = 1'])
  })
  it('convertVba never throws: an exception while emitting a procedure comments that procedure', async () => {
    const m = await import('./emit-expr')
    const { vi } = await import('vitest')
    const spy = vi.spyOn(m, 'expr').mockImplementationOnce(() => { throw new Error('boom') })
    try {
      const r = convertVba('Sub A()\n  x = 1\nEnd Sub\nSub B()\n  y = 2\nEnd Sub', { kind: 'module', name: 'M', env })
      expect(r.source).toContain('# TODO VBA (line 1, unparsed): Sub A()')
      expect(r.source).toContain('def B():\n    y = 2')
      expect(r.notes).toEqual([{ proc: 'A', line: 1, reason: 'unparsed' }])
    } finally { spy.mockRestore() }
  })
  it('minor: `Not x Is Nothing` is `is not`, `f(1) = x` is a TODO, a named argument takes the declared spelling', () => {
    expect(T('', 'If Not v Is Nothing Then a = 1')[0]).toBe('    if v is not None:')
    expect(lines('Sub T()\n  F(1) = 2\nEnd Sub\nFunction F(a)\nEnd Function').slice(1, 2)).toEqual(['    # TODO VBA (line 2, approx): F(1) = 2'])
    expect(lines('Sub T()\n  Foo bar:=1\nEnd Sub\nSub Foo(Optional BAR As Long)\nEnd Sub')[1]).toBe('    Foo(BAR=1)')
  })
})

describe('fix round 2', () => {
  it('a local Const is hoisted above the Dim that uses it as an array bound', () => {
    const out = inSub('Const N = 5\nDim a(N) As Long\na(0) = 1')
    expect(out.indexOf('N = 5')).toBeGreaterThanOrEqual(0)
    expect(out.indexOf('N = 5')).toBeLessThan(out.findIndex((l) => l.startsWith('a = ')))
    expect(out.filter((l) => l.startsWith('N = ')).length).toBe(1)
    expect(out).toEqual(['N = 5', 'a = [0] * (N + 1)', 'a[0] = 1'])
  })
  it('two local Consts keep their VBA order when the second uses the first', () => {
    const out = inSub('Const K = 2\nConst M = K * 3\nDim arr(M) As Long\narr(0) = 1')
    expect(out[0]).toBe('K = 2')
    expect(out[1]).toMatch(/^M = .*K/)
    expect(out[2]).toBe('arr = [0] * (M + 1)')
    expect(out[3]).toBe('arr[0] = 1')
  })
})

describe('error handling and ByRef (Task 7)', () => {
  const V = 'Sub T(ByVal x, ByVal y)'
  const W = 'with vba.resume_next():'
  it('a one-statement Resume Next region is one with', () => {
    expect(inSub('On Error Resume Next\nx = y / 2\nOn Error GoTo 0\ny = 1', V)).toEqual(['vba.err.clear()', W, '    x = vba.div(y, 2)', 'vba.err.clear()', 'y = 1'])
  })
  it('three statements are three with; Exit Sub is not wrapped; the region ends at the procedure end', () => {
    expect(inSub('On Error Resume Next\nx = 1\ny = 2\nx = y\nExit Sub', V)).toEqual([
      'vba.err.clear()', W, '    x = 1', W, '    y = 2', W, '    x = y', 'return',
    ])
  })
  it('another On Error ends the region; every On Error statement resets Err', () => {
    expect(inSub('On Error Resume Next\nx = 1\nOn Error GoTo 0\nIf Err.Number <> 0 Then x = 2', V)).toEqual([
      'vba.err.clear()', W, '    x = 1', 'vba.err.clear()', 'if vba.err.number != 0:', '    x = 2',
    ])
  })
  it('an If in a region: the condition goes into a temp (True on failure: VBA enters the branch), each branch statement is wrapped', () => {
    expect(inSub('On Error Resume Next\nIf Helper(x) Then\n x = 1\nEnd If\nIf Err.Number <> 0 Then\n Err.Clear\nEnd If', V)).toEqual([
      'vba.err.clear()', '_c1 = True', W, '    _c1 = vba.true(Utils.Helper(x))', 'if _c1:', '    ' + W, '        x = 1',
      '_c2 = True', W, '    _c2 = vba.err.number != 0', 'if _c2:', '    vba.err.clear()',
    ])
  })
  it('ElseIf with a failing condition nests in an else; plain conditions stay elif', () => {
    expect(inSub('On Error Resume Next\nIf x = 1 Then\n y = 1\nElseIf Helper(y) Then\n y = 2\nElse\n y = 3\nEnd If', V)).toEqual([
      'vba.err.clear()', '_c1 = True', W, '    _c1 = vba.true(vba.eq(x, 1))', 'if _c1:', '    ' + W, '        y = 1',
      'else:', '    _c2 = True', '    ' + W, '        _c2 = vba.true(Utils.Helper(y))', '    if _c2:', '        ' + W, '            y = 2',
      '    else:', '        ' + W, '            y = 3',
    ])
  })
  it('Do While with a failing condition is re-evaluated each pass; a For bound that may fail gets a TODO', () => {
    expect(inSub('On Error Resume Next\nDo While Helper(x)\n x = 1\nLoop\nFor x = 1 To Helper(y)\n y = 1\nNext', V)).toEqual([
      'vba.err.clear()', 'while True:', '    _c1 = True', '    ' + W, '        _c1 = vba.true(Utils.Helper(x))', '    if not _c1:', '        break', '    ' + W, '        x = 1',
      '# TODO VBA (line 6, approx): For x = 1 To Helper(y)', 'for x in range(1, Utils.Helper(y) + 1):', '    ' + W, '        y = 1',
    ])
  })
  it('the classic handler: try / except, Exit Sub is a return, Resume <exit label> ends the handler, Err reads vba.err', () => {
    const src = 'Dim a As Long\nOn Error GoTo Err_T\na = 1 / x\nExit_T:\nExit Sub\nErr_T:\nMsgBox Err.Description\nResume Exit_T'
    expect(inSub(src, 'Sub T(ByVal x)')).toEqual([
      'a = 0', 'try:', '    vba.err.clear()', '    a = vba.to_num(vba.div(1, x), "long")', '    return', 'except Exception as _e:', '    vba.err.set(_e)', '    msgbox(vba.err.description)',
    ])
  })
  it('the classic handler in a Function: Exit Function returns result; GoTo exit label returns', () => {
    const src = 'On Error GoTo H\nIf x = 0 Then GoTo Done\nF = 1 / x\nDone:\nExit Function\nH:\nF = -1\nIf Err.Number = 11 Then Resume Done'
    expect(fn(src)).toEqual([
      'result = vba.EMPTY', 'try:', '    vba.err.clear()', '    if vba.true(vba.eq(x, 0)):', '        return result', '    result = vba.div(1, x)', '    return result',
      'except Exception as _e:', '    vba.err.set(_e)', '    result = -1', '    if vba.err.number == 11:', '        return result', 'return result',
    ])
  })
  it('Resume Next at the end of the handler cannot be written: TODO, the handler is kept', () => {
    const out = fn('On Error GoTo H\nF = 1 / x\nExit Function\nH:\nF = -1\nResume Next')
    expect(out).toContain('    # TODO VBA (line 7, onErrorGoto): Resume Next')
    expect(out).toContain('except Exception as _e:')
  })
  it('a GoTo retry loop and a lone On Error GoTo are TODO', () => {
    const out = inSub('retry:\nx = x + 1\nIf x < 3 Then GoTo retry\nOn Error GoTo H', V)
    expect(out.filter((l) => l.includes('TODO'))).toEqual([
      '# TODO VBA (line 2, goto): retry:', '    # TODO VBA (line 4, goto): If x < 3 Then GoTo retry', '# TODO VBA (line 5, onErrorGoto): On Error GoTo H',
    ])
  })
  it('C1: an operator expression may fail (x / y) in If, For bound, Select header and Do While under Resume Next', () => {
    expect(inSub('On Error Resume Next\nIf x / y > 1 Then\n x = 1\nEnd If', V)).toEqual([
      'vba.err.clear()', '_c1 = True', W, '    _c1 = vba.true(vba.gt(vba.div(x, y), 1))', 'if _c1:', '    ' + W, '        x = 1',
    ])
    expect(inSub('On Error Resume Next\nDo While x / y > 1\n x = 1\nLoop', V)).toContain('    _c1 = True')
    const f = inSub('On Error Resume Next\nFor x = 1 To y / 2\n y = 1\nNext', V)
    expect(f.filter((l) => l.includes('TODO'))).toEqual(['# TODO VBA (line 3, approx): For x = 1 To y / 2'])
    const s = inSub('On Error Resume Next\nSelect Case x / y\nCase 1\n y = 1\nEnd Select', V)
    expect(s.filter((l) => l.includes('TODO'))).toEqual(['# TODO VBA (line 3, approx): Select Case x / y'])
  })
  it('I1: an On Error nested in a block is a TODO and the procedure gets one approx TODO (never a silent difference)', () => {
    const a = inSub('If x Then On Error Resume Next\ny = 1 / x', V)
    expect(a[0]).toBe('# TODO VBA (line 1, approx): error mode set inside a block (line 2); check which statements ignore errors')
    expect(a.filter((l) => l.includes('onErrorGoto'))).toHaveLength(1)
    const b = inSub('On Error Resume Next\nIf x Then\nOn Error GoTo 0\nEnd If\ny = 1 / x', V)
    expect(b[0]).toContain('(line 1, approx): error mode set inside a block (line 4)')
    expect(b.filter((l) => l.includes('onErrorGoto'))).toHaveLength(1)
    const c = inSub('Dim i\nFor i = 1 To 3\ny = 1 / x\nOn Error Resume Next\nNext', V)
    expect(c.join(' ')).toContain('(line 1, approx): error mode set inside a block (line 5)')
    expect(c.filter((l) => l.includes('onErrorGoto'))).toHaveLength(1)
  })
  it('I2: an array element or a member passed to a ByRef parameter the callee assigns gets the byRef TODO', () => {
    const vba = 'Sub B(a() As Long, n As Long)\nn = 1\nEnd Sub\nSub U()\nDim arr(3) As Long\nDim rs As DAO.Recordset\nB arr, arr(1)\nB arr, rs!F\nB arr, 5\nEnd Sub'
    const out = convertVba(vba, { kind: 'module', name: 'M', env: { modules: new Map() } as never }).source
    expect(out.match(/byRef\): B arr/g)).toHaveLength(2)
  })
  it('Err.Raise, Err.Clear, Err.Source', () => {
    expect(inSub('Err.Raise 5, "src", "desc"\nErr.Raise 6\nErr.Clear\nx = Err.Source', V)).toEqual([
      'raise vba.VbaError(5, "desc", "src")', 'raise vba.VbaError(6)', 'vba.err.clear()', 'x = vba.err.source',
    ])
  })
  it('ByRef: the def and a call site passing a variable get a TODO; a literal, a ByVal parameter and an unassigned ByRef do not', () => {
    const vba = 'Sub Bump(ByRef n As Long, ByVal m As Long, k As Long)\nn = m + k\nEnd Sub\nSub U()\nDim v As Long\nBump v, 1, 2\nBump 5, v, 1\nBump 5, 1, v\nEnd Sub'
    const r = convertVba(vba, { kind: 'module', name: 'M', env })
    expect(r.source.split('\n').filter((l) => l.includes('TODO VBA'))).toEqual([
      '# TODO VBA (line 1, byRef): Sub Bump(ByRef n As Long, ByVal m As Long, k As Long)',
      '    # TODO VBA (line 6, byRef): Bump v, 1, 2',
    ])
    expect(r.source).toContain('    Bump(v, 1, 2)')
  })
})

describe('stripTrailingComment', () => {
  const old = (l: string) => l.replace(/\s+#.*$/, '').trimEnd();
  it('gives what the regular expression gave, on random lines', () => {
    const alphabet = ['a', ' ', ' ', '\t', '#', '#', '\r', '\n', ' ', ':', '"'];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let n = 0; n < 20000; n++) {
      const len = Math.floor(rnd() * 14);
      let l = '';
      for (let k = 0; k < len; k++) l += alphabet[Math.floor(rnd() * alphabet.length)];
      expect(stripTrailingComment(l), JSON.stringify(l)).toBe(old(l));
    }
  });
  it('reads a line of 40,000 spaces in no time', () => {
    const t = Date.now();
    expect(stripTrailingComment(' '.repeat(40000) + 'x')).toBe(' '.repeat(40000) + 'x');
    expect(stripTrailingComment(' '.repeat(40000))).toBe('');
    expect(stripTrailingComment('x' + ' #'.repeat(20000))).toBe('x');
    expect(Date.now() - t).toBeLessThan(500);
  });
});
