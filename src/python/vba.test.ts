import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { installBasecraftLib } from '../renderer/python/install-lib'
import { FUNCTION_TABLE } from '../shared/expr/catalog'
import { LIBRARY } from '../shared/expr/library'
import { evaluate } from '../shared/expr/evaluate'
import { valueToWire, wireToValue } from '../shared/python/values'
import { parseCanonical } from '../shared/expr/parser'
import { convertVba } from '../shared/vba/convert'

const dir = join(__dirname, 'basecraft')
const files = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.py')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]))
const vbaDir = join(__dirname, '..', 'shared', 'vba')

let py: PyodideInterface
let calls: Array<[string, unknown[]]>
let handler: (method: string, args: unknown[]) => unknown
const run = (code: string) => py.runPython(`from basecraft import vba\n${code}`)
const js = (code: string) => (run(code) as { toJs(): unknown }).toJs()

beforeAll(async () => {
  py = await loadPyodide()
  py.registerJsModule('_bc_bridge', { call: (m: string, a: unknown[]) => { calls.push([m, a]); return handler(m, a) } })
  installBasecraftLib(py, files)
}, 60_000)
beforeEach(() => { calls = []; handler = () => null })

describe('basecraft.vba', () => {
  it('s, true, Nz, Null and Empty', () => {
    expect(run('vba.s(None) + vba.s(vba.EMPTY) + vba.s(True) + vba.s(7)')).toBe('True7')
    handler = (m, a) => (m === 'expr.call' ? `S${(a[1] as unknown[])[0]}` : null)
    expect(run('vba.s(3.5)')).toBe('S3.5')
    expect(calls[0]).toEqual(['expr.call', ['CStr', [3.5]]])
    expect(run('vba.true(None) is False and vba.true(0) is False and vba.true("2") and not vba.true("0") and vba.true(" TRUE ") and not vba.true("false")')).toBe(true)
    expect(run('import datetime\nvba.true(datetime.datetime(1899, 12, 30)) is False and vba.true(datetime.datetime(1899, 12, 30, 0, 1)) and vba.true(datetime.datetime(2026, 1, 1))')).toBe(true)
    for (const e of ['vba.true("x")', 'vba.true("")']) {
      let n: unknown
      try { run(e) } catch (x) { n = (x as { type?: string }).type }
      expect(n, e).toBe('VbaError')
    }
    expect(run('vba.Nz(None, 0) == 0 and vba.Nz(5, 0) == 5 and vba.Nz(None) is vba.EMPTY')).toBe(true)
    expect(run('vba.IsEmpty(vba.EMPTY) and not vba.IsEmpty(None) and vba.IsNull(None) and not vba.EMPTY')).toBe(true)
  })
  it('comparison: Null, case, numbers vs numeric text, binary', () => {
    expect(run('vba.eq(None, 1) is None and vba.lt(1, None) is None')).toBe(true)
    expect(run('vba.eq("ABC", "abc") and not vba.eq("ABC", "abc", binary=True) and vba.ne("a", "b")')).toBe(true)
    expect(run('vba.eq(10, "10") and vba.lt(2, "10") and vba.gt("b", "A") and vba.ge(3, 3.0) and vba.le(1, 2)')).toBe(true)
    expect(run('vba.eq(vba.EMPTY, "") and vba.eq(vba.EMPTY, 0)')).toBe(true)
  })
  it('comparison and arithmetic edge cases', () => {
    expect(run('vba.lt(5, "x") is True and vba.eq(5, "x") is False and vba.gt("x", 5) is True and vba.lt("a", "B") is True and vba.eq(True, -1) is True')).toBe(true)
    expect(run('vba.add("a", vba.EMPTY) == "a" and vba.add(vba.EMPTY, "b") == "b" and vba.add(vba.EMPTY, 1) == 1')).toBe(true)
    expect(run('vba.and_(True, 5) == 5 and vba.mod(-7, 2) == -1 and vba.mod(5.5, 2) == 0')).toBe(true)
  })
  it('InStr: start and compare arguments', () => {
    expect(js('[vba.InStr(1, "aBc", "b", 0), vba.InStr(1, "aBc", "b", 1), vba.InStr(1, "aBc", "B", 0), vba.InStr(2, "abab", "b", 0), vba.InStr("aBc", "b")]')).toEqual([0, 2, 2, 2, 2])
  })
  it('logic: three-valued and bitwise', () => {
    expect(js('[vba.and_(None, False), vba.and_(None, True), vba.or_(None, True), vba.or_(None, False), vba.xor_(None, 1)]')).toEqual([false, undefined, true, undefined, undefined])
    expect(js('[vba.and_(6, 3), vba.or_(6, 3), vba.xor_(6, 3), vba.and_(True, False), vba.or_(False, True)]')).toEqual([2, 7, 5, false, true])
    expect(js('[vba.not_(0), vba.not_(True), vba.not_(None), vba.not_(5)]')).toEqual([-1, false, undefined, -6])
  })
  it('arithmetic: Null, text +, division, banker rounding, signs', () => {
    expect(js('[vba.add("a", "b"), vba.add(1, 2), vba.add(None, 1), vba.add("1", 2), vba.sub(5, 2), vba.mul(2, 3.5), vba.div(None, 2)]')).toEqual(['ab', 3, undefined, 3, 3, 7, undefined])
    expect(run('vba.div(4, 2)')).toBe(2)
    expect(js('[vba.idiv(7, 2), vba.idiv(-7, 2), vba.idiv(2.5, 1), vba.idiv(3.5, 1), vba.idiv(7, -2)]')).toEqual([3, -3, 2, 4, -3])
    expect(js('[vba.mod(7, 3), vba.mod(-7, 3), vba.mod(7, -3), vba.mod(None, 3)]')).toEqual([1, -1, 1, undefined])
    expect(run('vba.add(vba.EMPTY, 1) == 1 and vba.add(True, 1) == 0')).toBe(true)
    for (const e of ['vba.div(1, 0)', 'vba.idiv(1, 0)', 'vba.mod(1, 0)']) {
      let n: unknown
      try { run(e) } catch (x) { n = (x as { type?: string }).type }
      expect(n).toBe('VbaError')
    }
  })
  it('text functions', () => {
    expect(run('vba.Mid("abcdef", 2, 3)')).toBe('bcd')
    expect(js('[vba.Mid("abc", 2), vba.Left("abc", 2), vba.Right("abc", 2), vba.Len("abc"), vba.Trim("  a "), vba.UCase("a"), vba.LCase("A"), vba.Left(None, 1)]')).toEqual(['bc', 'ab', 'bc', 3, 'a', 'A', 'a', undefined])
    expect(js('[vba.InStr("abc", "c"), vba.InStr(3, "abcabc", "c"), vba.InStr("abc", "X"), vba.InStr("ABC", "b"), vba.InStr("abc", "")]')).toEqual([3, 3, 0, 2, 1])
    expect(js('[vba.Val("12abc"), vba.Val(" 1 2.5"), vba.Val("x"), vba.IIf(1, "a", "b")]')).toEqual([12, 12.5, 0, 'a'])
  })
  it('arrays: Array, Split, Join, UBound, LBound, preserve; InStrRev, Asc, Chr', () => {
    expect(js('[vba.Split("a;b;;c", ";"), vba.Split(""), vba.Split("a b"), vba.Split("aXbxc", "x", -1, 1), vba.Split("a;b;c", ";", 2), vba.Split("abc", "")]')).toEqual([['a', 'b', '', 'c'], [], ['a', 'b'], ['a', 'b', 'c'], ['a', 'b;c'], ['abc']])
    expect(js('[vba.UBound(vba.Split("")), vba.UBound(vba.Array(1, 2, 3)), vba.LBound([5]), vba.Join(vba.Array("a", 1, None), "-"), vba.Join(["a", "b"])]')).toEqual([-1, 2, 0, 'a-1-', 'a b'])
    expect(js('[vba.preserve([1, 2], 4, 0), vba.preserve([1, 2, 3], 1, 0), vba.preserve([], 2, "")]')).toEqual([[1, 2, 0, 0], [1], ['', '']])
    expect(js('[vba.InStrRev("a\\\\b\\\\c", "\\\\"), vba.InStrRev("abcabc", "C"), vba.InStrRev("abcabc", "C", -1, 0), vba.InStrRev("abcabc", "b", 4), vba.InStrRev("abc", "x"), vba.InStrRev("", "a"), vba.InStrRev(None, "a")]')).toEqual([4, 6, 0, 2, 0, 0, undefined])
    expect(js('[vba.Asc("A"), vba.Asc("é"), vba.Asc("€"), vba.Chr(65), vba.Chr(10), vba.Chr(233), vba.Chr(128)]')).toEqual([65, 233, 128, 'A', '\n', 'é', '€'])
    expect(() => run('vba.UBound([1], 2)')).toThrow()
    expect(() => run('vba.Split(None)')).toThrow()
  })
  it('Collection', () => {
    expect(js('c = vba.Collection()\nc.Add("a"); c.Add("b", "K"); c.Add("z", before=1); c.Add("m", after=1)\n[c.Count, len(c), c.Item(1), c.Item("k"), list(c)]'))
      .toEqual([4, 4, 'z', 'b', ['z', 'm', 'a', 'b']])
    expect(run('c = vba.Collection(); c.Add(1, "x"); c.Remove("X"); c.Add(2); c.Remove(1); c.Count')).toBe(0)
    for (const [e, n] of [['c.Item(9)', 9], ['c.Item("no")', 5], ['c.Add(1, "x")', 457]] as const) {
      expect(run(`c = vba.Collection(); c.Add(0, "x")\ntry:\n    ${e}\nexcept vba.VbaError as e:\n    n = e.number\nn`)).toBe(n)
    }
  })
  it('domain functions go through db.open', () => {
    handler = (m) => (m === 'db.open' ? { handle: 1, fields: [{ name: 'Name', type: 'shortText' }], updatable: false, total: 1 } : m === 'db.page' ? { rows: [['Ann']], rowids: [1] } : null)
    expect(run('vba.DLookup("Name", "T", "Id = 3")')).toBe('Ann')
    expect(calls[0]).toEqual(['db.open', ['SELECT Name FROM T WHERE Id = 3', null]])
    run('vba.DSum("Qty", "T")')
    expect(calls.filter(([m]) => m === 'db.open')[1]![1][0]).toBe('SELECT Sum(Qty) FROM T')
    handler = (m) => (m === 'db.open' ? { handle: 1, fields: [{ name: 'x', type: 'number' }], updatable: false, total: 0 } : m === 'db.page' ? { rows: [], rowids: [] } : null)
    expect(run('vba.DLookup("a", "T") is None and vba.DCount("*", "T") == 0 and vba.DMax("a", "T") is None')).toBe(true)
  })
  it('domain functions release their handle', () => {
    handler = (m) => (m === 'db.open' ? { handle: 7, fields: [{ name: 'x', type: 'number' }], updatable: false, total: 1 } : m === 'db.page' ? { rows: [[1]], rowids: [1] } : null)
    run('for _ in range(100):\n    vba.DLookup("a", "T")')
    expect(calls.filter(([m]) => m === 'db.close')).toHaveLength(100)
    expect(calls.filter(([m]) => m === 'db.close')[0]![1]).toEqual([7])
    calls = []
    run('vba.DCount("*", "T")')
    expect(calls.at(-1)![0]).toBe('db.close')
  })
  it('resume_next and err', () => {
    expect(js('with vba.resume_next():\n    1 / 0\n[vba.err.number, vba.err.description != "", vba.true(vba.err.number)]')).toEqual([11, true, true])
    expect(js('vba.err.clear()\nwith vba.resume_next():\n    raise vba.VbaError(53, "gone", "src")\n[vba.err.number, vba.err.description, vba.err.source]')).toEqual([53, 'gone', 'src'])
    expect(run('with vba.resume_next():\n    int("x")\nvba.err.number')).toBe(13)
    // the host's stop is a KeyboardInterrupt: never swallowed
    expect(run('try:\n    with vba.resume_next():\n        raise KeyboardInterrupt()\nexcept KeyboardInterrupt:\n    r = "passed"\nr')).toBe('passed')
  })
  it('other built-ins ask the host; unknown names are refused', () => {
    handler = () => 'host'
    expect(run('vba.Format(3, "0.00")')).toBe('host')
    expect(calls[0]).toEqual(['expr.call', ['Format', [3, '0.00']]])
    expect(run('vba.format(3)')).toBe('host')
    expect(run('vba.Now()')).toBe('host')
    expect(() => run('vba.NoSuchThing')).toThrow(expect.objectContaining({ type: 'AttributeError' }))
    expect(run('hasattr(vba, "__path__")')).toBe(false)
  })
  it('EMPTY goes to the host as the library Empty and MISSING is not passed', () => {
    handler = () => true
    run('vba.IsNumeric(vba.EMPTY)')
    expect(calls[0]).toEqual(['expr.call', ['IsNumeric', [{ $empty: true }]]])
    calls = []
    run('vba.Format(3, vba.MISSING, vba.MISSING)')
    expect(calls[0]).toEqual(['expr.call', ['Format', [3]]])
    // a mocked host doing what the library does: Empty is 0 for CInt
    handler = (m, a) => (m === 'expr.call' ? valueToWire(LIBRARY.CInt!(((a[1] as unknown[]).map(wireToValue)), {} as never) as never) : null)
    expect(run('vba.CInt(vba.EMPTY)')).toBe(0)
    expect(calls.at(-1)).toEqual(['expr.call', ['CInt', [{ $empty: true }]]])
  })
  it('EMPTY and MISSING written to a control are Null, never their text', () => {
    handler = () => null
    run('from basecraft.objects import Control\nc = Control("form", "F", "txt")\nc.value = vba.EMPTY\nc.value = vba.MISSING')
    expect(calls).toEqual([['form.set', ['F', 'txt', 'value', null]], ['form.set', ['F', 'txt', 'value', null]]])
  })
  it('pure functions agree with the TypeScript library', async () => {
    const cases: Array<[string, string]> = [
      ['Left("héllo", 2)', 'vba.Left("héllo", 2)'], ['Right("hello", 9)', 'vba.Right("hello", 9)'], ['Mid("hello", 2)', 'vba.Mid("hello", 2)'],
      ['Mid("hello", 4, 9)', 'vba.Mid("hello", 4, 9)'], ['InStr("Hello", "L")', 'vba.InStr("Hello", "L")'], ['InStr(4, "hello", "l")', 'vba.InStr(4, "hello", "l")'],
      ['Trim("  a b  ")', 'vba.Trim("  a b  ")'], ['Len("abc")', 'vba.Len("abc")'], ['UCase("abc")', 'vba.UCase("abc")'], ['Val("3.5kg")', 'vba.Val("3.5kg")'],
      ['Nz(Null, 4)', 'vba.Nz(None, 4)'], ['IIf(1 = 1, "a", "b")', 'vba.IIf(True, "a", "b")']
    ]
    const env = { field: () => null, now: () => new Date(0), locale: 'en-US', lang: 'en' } as never
    for (const [ts, pyCode] of cases) {
      const v = await evaluate(parseCanonical(ts), env)
      expect(run(pyCode), ts).toEqual(v === null ? null : (v as { v: unknown }).v)
    }
  })
})

describe('coercion on assignment (R24), Replace', () => {
  const load = (lines: string[]): void => {
    const r = convertVba(lines.join('\n'), { kind: 'module', name: 'M', env: { modules: new Map() } })
    py.globals.set('_src', r.source)
    py.runPython('_ns = {}\nexec(_src, _ns)')
  }
  it('Nz(Null) in a typed String / Long variable and Function result behaves as VBA', () => {
    load(['Function S(x) As String', 'Dim t As String', 't = Nz(x)', 't = t & "!"', 'S = t', 'End Function',
      'Function Z(x) As String', 'Dim n As Long', 'n = Nz(x)', 'If n = 0 Then', 'Z = "zero"', 'Else', 'Z = "nonzero"', 'End If', 'End Function',
      'Function R(x) As String', 'R = Nz(x)', 'End Function'])
    expect(py.runPython('_ns["S"](None)')).toBe('!')
    expect(py.runPython('_ns["Z"](None)')).toBe('zero')
    expect(py.runPython('_ns["R"](None) == "" and _ns["R"](7) == "7"')).toBe(true)
  })
  it('to_str, to_num, to_bool, to_date', () => {
    expect(js('[vba.to_str(vba.EMPTY), vba.to_str(5), vba.to_num(vba.EMPTY), vba.to_num("12"), vba.to_num(2.5, "long"), vba.to_num(3.5, "integer"), vba.to_num(2.5), vba.to_bool(vba.EMPTY), vba.to_bool("1"), vba.to_bool(0)]'))
      .toEqual(['', '5', 0, 12, 2, 4, 2.5, false, true, false])
    expect(run('vba.to_date(vba.EMPTY) == vba.EMPTY_DATE and vba.to_date(1).day == 31')).toBe(true)
    for (const [e, n] of [['vba.to_str(None)', 94], ['vba.to_num(None)', 94], ['vba.to_bool(None)', 94], ['vba.to_date(None)', 94], ['vba.to_num(40000, "integer")', 6], ['vba.to_num(2**31, "long")', 6], ['vba.to_num(256, "byte")', 6], ['vba.to_num("x")', 13]] as const)
      expect(run(`try:\n    ${e}\nexcept vba.VbaError as e:\n    n = e.number\nn`), e).toBe(n)
  })
  it('Replace is binary by default, with start, count and compare', () => {
    expect(js('[vba.Replace("aBc", "b", "x"), vba.Replace("aBc", "b", "x", 1, -1, 1), vba.Replace("abab", "a", "-", 2), vba.Replace("aaaa", "a", "b", 1, 2), vba.Replace("a.b", ".", "\\\\"), vba.Replace("abc", "", "x"), vba.Replace(None, "a", "b")]'))
      .toEqual(['aBc', 'axc', 'b-b', 'bbaa', 'a\\b', 'abc', undefined])
  })
})

describe('names the converter can emit', () => {
  const src = readdirSync(vbaDir).filter((f) => f.endsWith('.ts') && !f.includes('test')).map((f) => readFileSync(join(vbaDir, f), 'utf8')).join('\n')
  // `vba.collection` is a type name read from VBA, not emitted
  const fixed = [...src.matchAll(/vba\.([A-Za-z_]\w*)/g)].map((m) => m[1]!).filter((n) => n !== 'collection')
  const viaTable = /const VBA_ONLY = \[([^\]]*)\]/.exec(src)![1]!.match(/'(\w+)'/g)!.map((q) => q.slice(1, -1)).filter((n) => !['MsgBox', 'InputBox', 'Err'].includes(n))
  const names = [...new Set([...fixed, ...viaTable, ...Object.keys(FUNCTION_TABLE), 'eq', 'ne', 'lt', 'le', 'gt', 'ge', 'and_', 'or_', 'xor_', 'not_', 'MISSING'])]
  it('every one exists in basecraft.vba', () => {
    expect(names.length).toBeGreaterThan(40)
    py.globals.set('names', names)
    expect(js('[n for n in names if not hasattr(vba, n)]')).toEqual([])
  })
  it('the built-in list equals the expression library', () => {
    const listed = /_LIBRARY = \(([^)]*)\)/.exec(files['vba.py']!)![1]!.match(/'([^']*)'/g)!.join(' ').replace(/'/g, '').split(/\s+/).filter(Boolean)
    expect(new Set(listed)).toEqual(new Set(Object.keys(FUNCTION_TABLE)))
    for (const n of Object.keys(LIBRARY)) expect(listed).toContain(n)
  })
})
