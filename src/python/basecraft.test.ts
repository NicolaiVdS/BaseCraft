import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { installBasecraftLib } from '../renderer/python/install-lib'
import { RUNTIME_CONTROL_PROPS } from '../shared/design/runtime-props'
import { CONTROL_METHODS, CONTROL_PROPS, FORM_METHODS, FORM_PROPS, RECORDSET_MEMBERS, snake } from '../shared/python/members'

const dir = join(__dirname, 'basecraft')
const files = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => f.endsWith('.py'))
    .map((f) => [f, readFileSync(join(dir, f), 'utf8')])
)

let py: PyodideInterface
let calls: Array<[string, unknown[]]>
let handler: (method: string, args: unknown[]) => unknown
const mods: Record<string, string> = {}

const run = (code: string) => py.runPython(code)
const imm = (line: string) => py.runPython(`import basecraft.immediate as i\ni.run(${JSON.stringify(line)})`)

beforeAll(async () => {
  py = await loadPyodide()
  py.registerJsModule('_bc_bridge', {
    call: (method: string, args: unknown[]) => {
      calls.push([method, args])
      return handler(method, args)
    }
  })
  installBasecraftLib(py, files)
}, 60_000)

beforeEach(() => {
  calls = []
  handler = (m, a) => (m === 'modules.source' ? (mods[a[0] as string] ?? null) : null)
})

describe('basecraft', () => {
  it('immediate', () => {
    expect(imm('?2+2')).toBe('4')
    expect(imm('x = 3')).toBe('')
    expect(imm('?x*2')).toBe('6')
    expect(imm('?"é😀"')).toBe('é😀')
  })

  it('print goes to log.write', () => {
    imm('print("hello")')
    expect(calls).toContainEqual(['log.write', ['hello\n']])
  })

  it('msgbox / inputbox', () => {
    handler = () => 'yes'
    expect(run("msgbox('Hi', 'yes_no')")).toBe('yes')
    expect(calls[0]).toEqual(['ui.msgbox', ['Hi', 'yes_no', 'BaseCraft', null]])
    run('msgbox(object())')
    expect((calls[1][1][0] as string).startsWith('<object object')).toBe(true)
    // sys.stderr is the host log, so PythonError.message is empty: check .type
    let type: string | undefined
    try {
      run("msgbox('a', 'nope')")
    } catch (e) {
      type = (e as { type?: string }).type
    }
    expect(type).toBe('ValueError')
    expect(calls.filter(([m]) => m === 'ui.msgbox')).toHaveLength(2)
    handler = () => null
    expect(run("inputbox('p') is None")).toBe(true)
  })

  it('eval_expr asks the host to evaluate an expression', () => {
    handler = () => 5
    expect(run("eval_expr('[a] + 1')")).toBe(5)
    expect(calls[0]).toEqual(['expr.eval', ['[a] + 1']])
  })

  it('eval_cond and eval_text ask the host for the engine boolean and text', () => {
    handler = () => true
    expect(run("eval_cond('[a] > 1')")).toBe(true)
    expect(calls[calls.length - 1]).toEqual(['expr.eval', ['[a] > 1', 'bool']])
    handler = () => ''
    expect(run("eval_text('[a]')")).toBe('')
    expect(calls[calls.length - 1]).toEqual(['expr.eval', ['[a]', 'text']])
  })

  it('modules, nested import and reset', () => {
    mods.A = 'import B\ndef f():\n    return B.g() + 1'
    mods.B = 'def g():\n    return 41'
    const call = "import basecraft.modules as m\nm.call('A','f',[])"
    expect(run(call)).toBe(42)
    mods.B = 'def g():\n    return 1'
    run('import basecraft.modules as m\nm.reset()')
    expect(run(call)).toBe(2)
  })

  it('errors.describe', () => {
    mods.X = 'def f():\n    a = 1\n    return a / 0'
    const d = JSON.parse(
      run(`import json, basecraft.modules as m, basecraft.errors as e
try:
    m.call('X','f',[])
except Exception as ex:
    r = json.dumps(e.describe(ex))
r`)
    )
    expect(d).toMatchObject({ type: 'ZeroDivisionError', module: 'X', line: 3 })
  })

  it('exports.of', () => {
    const r = (src: string) => JSON.parse(run(`import json, basecraft.exports as x\njson.dumps(x.of(${JSON.stringify(src)}))`))
    expect(r('def a(x, y=1): pass\ndef _p(): pass\nclass C: pass\nb = lambda: 0').exports).toEqual([{ name: 'a', params: ['x', 'y'], required: 1 }])
    const bad = r('def f(:\n')
    expect(bad.exports).toEqual([])
    expect(bad.error.line).toBe(1)
  })

  it('flush sends a trailing partial line', () => {
    run("import basecraft\nprint('a', end='')")
    expect(calls.filter(([m]) => m === 'log.write')).toHaveLength(0)
    run('basecraft.flush()')
    expect(calls.filter(([m]) => m === 'log.write')).toEqual([['log.write', ['a']]])
  })

  it('log writer looks like a text stream', () => {
    expect(run('import sys\n[sys.stdout.isatty(), sys.stdout.encoding, sys.stdout.errors, sys.stdout.writable()]').toJs()).toEqual([false, 'utf-8', 'strict', true])
  })

  it('bridge sanitizes nan/inf and non-str keys', () => {
    run("from basecraft._bridge import call\ncall('t', [{'a': float('nan'), 'b': float('inf'), (1, 2): object()}])")
    const d = calls[0][1][0] as Record<string, string>
    expect(d.a).toBe('nan')
    expect(d.b).toBe('inf')
    expect(d['(1, 2)'].startsWith('<object')).toBe(true)
  })

  it('bridge refuses dict keys that collide after conversion', () => {
    let type: string | undefined
    try { run("from basecraft._bridge import call\ncall('t', [{1: 'a', '1': 'b'}])") } catch (e) { type = (e as { type?: string }).type }
    expect(type).toBe('TypeError')
  })

  it('modules.call only reaches public functions of BaseCraft modules', () => {
    mods.Pub = 'import json\nfrom os import getcwd\ndef ok():\n    return 7\ndef _hid():\n    return 1'
    const err = (m: string, f: string) => {
      try { run(`import basecraft.modules as m\nm.call(${JSON.stringify(m)}, ${JSON.stringify(f)}, [])`); return undefined } catch (e) { return (e as { type?: string }).type }
    }
    expect(run("import basecraft.modules as m\nm.call('Pub','ok',[])")).toBe(7)
    expect(err('Pub', '_hid')).toBe('LookupError')
    expect(err('Pub', 'getcwd')).toBe('LookupError')
    expect(err('Pub', 'json')).toBe('LookupError')
    expect(err('json', 'dumps')).toBe('LookupError')
    expect(err('js', 'eval')).toBe('LookupError')
  })

  it('modules.deps collects the imports of user modules, transitively', () => {
    mods.Da = 'import Db, pandas\nfrom numpy import array'
    mods.Db = 'import Da, scipy.stats\nimport json'
    const d = (code: string | null, module: string | null) =>
      run(`import json, basecraft.modules as m\njson.dumps(sorted(m.deps(${code === null ? 'None' : JSON.stringify(code)}, ${module === null ? 'None' : JSON.stringify(module)})))`)
    run('import basecraft.modules as m\nm.reset()')
    expect(JSON.parse(d('import Da', null))).toEqual(expect.arrayContaining(['Da', 'Db', 'pandas', 'numpy', 'scipy']))
    expect(JSON.parse(d('?1+1', 'Db'))).toEqual(expect.arrayContaining(['Da', 'pandas', 'numpy', 'scipy']))
    expect(JSON.parse(d('def (', null))).toEqual([])
  })

  it('traceback shows user module source lines', () => {
    mods.TB = 'def f():\n    return 1 / 0  # boom'
    const d = JSON.parse(
      run(`import json, basecraft.modules as m, basecraft.errors as e
try:
    m.call('TB','f',[])
except Exception as ex:
    r = json.dumps(e.describe(ex))
r`)
    )
    expect(d.traceback).toContain('return 1 / 0')
  })

  it('circular imports work', () => {
    mods.CA = 'import CB\ndef f():\n    return CB.g()\ndef h():\n    return 1'
    mods.CB = 'import CA\ndef g():\n    return CA.h() + 1'
    run('import basecraft.modules as m\nm.reset()')
    expect(run("import basecraft.modules as m\nm.call('CA','f',[])")).toBe(2)
  })

  it('syntax error in ?x = 1 has no module', () => {
    const d = JSON.parse(
      run(`import json, basecraft.immediate as i, basecraft.errors as e
try:
    i.run('?x = 1')
except Exception as ex:
    r = json.dumps(e.describe(ex))
r`)
    )
    expect(d.type).toBe('SyntaxError')
    expect(d.module).toBeNull()
  })
})

describe('bridge values and errors', () => {
  it('encodes and decodes dates, numpy scalars', () => {
    handler = (_m, a) => a[0]
    const r = run(`import datetime, json
from basecraft._bridge import call
r = call('echo', [datetime.datetime(2026,1,31,14,5)])
d = call('echo', [datetime.date(2026,1,31)])
json.dumps([repr(r), repr(d)])`)
    expect(JSON.parse(r)).toEqual(['datetime.datetime(2026, 1, 31, 14, 5)', 'datetime.datetime(2026, 1, 31, 0, 0)'])
    expect(calls[0][1]).toEqual([{ $date: '2026-01-31 14:05:00' }])
    expect(calls[1][1]).toEqual([{ $date: '2026-01-31 00:00:00' }])
  })

  it('numpy scalar is sent as its item()', () => {
    run(`class N:
    __module__ = 'numpy'
    def item(self): return 3
from basecraft._bridge import call
call('t', [N()])`)
    expect(calls[0][1]).toEqual([3])
  })

  it('BridgeCallError becomes BaseCraftError with its code', () => {
    handler = () => { throw Object.assign(new Error('Le formulaire X'), { name: 'BridgeCallError', code: 'notOpen' }) }
    const r = run(`import basecraft
from basecraft._bridge import call
try:
    call('t', [])
except basecraft.BaseCraftError as e:
    r = [e.code, str(e)]
r`).toJs()
    expect(r).toEqual(['notOpen', 'Le formulaire X'])
  })

  it('a failure is an exception of its kind with the Access number and its sentence', () => {
    handler = () => { throw Object.assign(new Error('Pas de contrôle'), { name: 'BridgeCallError', code: 'badArgument', number: 5 }) }
    const r = run(`import basecraft
from basecraft._bridge import call
try:
    call('t', [])
except ValueError as e:
    r = [type(e).__name__, e.number, e.description, isinstance(e, basecraft.BaseCraftError)]
r`).toJs()
    expect(r).toEqual(['InvalidArgumentError', 5, 'Pas de contrôle', true])
  })
})

describe('object library', () => {
  const sent = (m: string) => calls.filter(([x]) => x === m).map(([, a]) => a)
  const table = (t: Record<string, unknown>) => {
    handler = (m, a) => {
      const v = t[m]
      return typeof v === 'function' ? (v as (a: unknown[]) => unknown)(a) : (v ?? null)
    }
  }
  const imp = `from basecraft.objects import forms, reports, me, screen, docmd, tempvars, app
from basecraft.data import db
from basecraft.errors import BaseCraftError
def err(exc, f):
    try:
        f()
    except exc as e:
        return str(e)
`

  it('forms and controls', () => {
    table({ 'form.get': 'v', 'forms.name': (a: unknown[]) => (a[0] === 'Absent' ? null : a[0]), 'forms.list': ['A', 'B'] })
    run(imp + 'forms["Clients"].nom.value; forms.Clients["Nom client"].value = 3; forms.F.Total.fore_color = "#ff0000"; forms.F.Total.visible')
    expect(calls.filter(([m]) => m !== 'forms.name')).toEqual([
      ['form.get', ['Clients', 'nom', 'value']],
      ['form.set', ['Clients', 'Nom client', 'value', 3]],
      ['form.set', ['F', 'Total', 'foreColor', '#ff0000']],
      ['form.get', ['F', 'Total', 'visible']]
    ])
    expect(run(imp + 'err(KeyError, lambda: forms["Absent"]) is not None')).toBe(true)
    expect(run(imp + '("Clients" in forms, "Absent" in forms, len(forms), [f.name for f in forms])').toJs()).toEqual([true, false, 2, ['A', 'B']])
  })

  it('forms and reports are collections: len, in, iteration, index by number and by name', () => {
    table({ 'forms.list': ['A', 'B'], 'reports.list': ['R1'], 'forms.name': (a: unknown[]) => (['A', 'B'].includes(String(a[0])) ? a[0] : null), 'reports.name': (a: unknown[]) => (a[0] === 'R1' ? 'R1' : null) })
    expect(run(imp + '(len(forms), len(reports), forms[1].name, forms[0].name, forms["B"].name, reports[0].name, "R1" in reports, "R2" in reports, [r.name for r in reports], forms.names(), list(reports)[0].name)').toJs())
      .toEqual([2, 1, 'B', 'A', 'B', 'R1', true, false, ['R1'], ['A', 'B'], 'R1'])
    expect(run(imp + 'err(IndexError, lambda: forms[5]) is not None')).toBe(true)
    expect(run(imp + 'err(KeyError, lambda: reports["Nope"]) is not None')).toBe(true)
  })

  it('recordset as DAO: record_count, move, absolute_position, types, get_rows, last_modified, seek and index errors', () => {
    const data = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, n: `n${i + 1}` }))
    table({
      'db.open': (a: unknown[]) => ({ handle: 1, kind: String(a[0]).startsWith('SELECT') ? 'sql' : 'table', fields: [{ name: 'n', type: 'shortText', daoType: 10, size: 20 }], updatable: true, total: data.length }),
      'db.page': (a: unknown[]) => { const [, off, lim] = a as number[]; const r = data.slice(off, off + lim); return { rows: r.map((x) => [x.n]), rowids: r.map((x) => x.id), total: data.length } },
      'db.save': () => { data.push({ id: 99, n: 'z' }); return { rowid: 99 } },
    })
    // a query's recordset counts what it has reached, a table's knows its records, len() is exact
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 'q = db.open_recordset("SELECT * FROM T"); t = db.open_recordset("T"); (q.record_count, t.record_count, len(q), q.type, t.type)').toJs()).toEqual([5, 5, 5, 'dynaset', 'table'])
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 'q.move_last(); (q.record_count, q.absolute_position)').toJs()).toEqual([5, 4])
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 'q.move_first(); q.move(2); a = q["n"]; q.move(-1); b = q["n"]; q.move(50); (a, b, q.eof, q.absolute_position)').toJs()).toEqual(['n3', 'n2', true, -1])
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 'q.move_first(); rows = q.get_rows(2); (rows, q["n"])').toJs()).toEqual([[['n1'], ['n2']], 'n3'])
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + '[(d.name, d.dao_type, d.size) for d in q.field_defs]').toJs()).toEqual([['n', 10, 20]])
    // snapshot and forward only cannot be changed; a type that is no type is an error that lists them
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 's = db.open_recordset("SELECT * FROM T", type="snapshot"); err(ReadOnlyError, s.edit) is not None')).toBe(true)
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 'err(InvalidArgumentError, lambda: db.open_recordset("T", type="bogus")) is not None')).toBe(true)
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 'err(InvalidArgumentError, lambda: db.open_recordset("SELECT * FROM T", type="table")) is not None')).toBe(true)
    // add_new leaves the cursor where it was, last_modified is the new record
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 't.move_first(); t.add_new(); t["n"] = "z"; t.update(); (t["n"], t.last_modified, t.record_count)').toJs()).toEqual(['n1', 99, 6])
    // seek without an index is refused
    expect(run(imp + 'from basecraft.errors import ReadOnlyError, InvalidArgumentError\n' + 'err(InvalidArgumentError, lambda: t.seek("=", 1)) is not None')).toBe(true)
  })

  it('an empty recordset: bof and eof both True, a move or a write without a record is 3021 (3167 on a deleted one); one more step past an end is 3021', () => {
    const data: { id: number; n: string }[] = []
    handler = (m, a) => {
      if (m === 'db.open') return { handle: 1, kind: 'table', fields: [{ name: 'n', type: 'shortText' }], updatable: true, total: data.length }
      if (m === 'db.page') { const [, off, lim] = a as number[]; const r = data.slice(off, off + lim); return { rows: r.map((x) => [x.n]), rowids: r.map((x) => x.id), total: data.length } }
      if (m === 'error.text') return { text: String(a[0]), number: ({ noRecords: 3021, recordDeleted: 3167 } as Record<string, number>)[String(a[0])] }
      if (m === 'db.delete') { data.pop(); return null }
      return null
    }
    const code = `from basecraft.errors import BaseCraftError
def num(f):
    try:
        f()
    except BaseCraftError as e:
        return (e.code, e.number)
rs = db.open_recordset("T")
`
    expect(run(imp + code + '(rs.bof, rs.eof, num(rs.move_first), num(rs.move_next), num(rs.move_last), num(rs.edit), num(rs.delete), num(rs.cancel_update))').toJs())
      .toEqual([true, true, ['noRecords', 3021], ['noRecords', 3021], ['noRecords', 3021], ['noRecords', 3021], ['noRecords', 3021], ['noRecords', 3021]])
    data.push({ id: 1, n: 'a' }, { id: 2, n: 'b' })
    expect(run(imp + code + 'rs.move_last(); rs.move_next(); r = (rs.eof, num(rs.move_next)); rs.move_first(); rs.move_previous(); (r, rs.bof, num(rs.move_previous))').toJs())
      .toEqual([[true, ['noRecords', 3021]], true, ['noRecords', 3021]])
    // the last record deleted: the recordset is at its end; the deleted one is 3167
    expect(run(imp + code + 'rs.move_last(); rs.delete(); (rs["n"], num(rs.edit), num(rs.delete))').toJs()).toEqual([undefined, ['recordDeleted', 3167], ['recordDeleted', 3167]])   // a field of the deleted record reads empty, as DAO
  })

  it('edit() reads the current record again; a row is read again after a write', () => {
    let name = 'old'
    let reads = 0
    handler = (m, a) => {
      if (m === 'db.open') return { handle: 1, kind: 'table', fields: [{ name: 'n', type: 'shortText' }], updatable: true, total: 1 }
      if (m === 'db.page') { reads++; return { rows: [[name]], rowids: [1], total: 1 } }
      if (m === 'db.execute') { name = 'changed'; return 1 }
      if (m === 'db.save') { name = String((a[2] as { n: string }).n); return { rowid: 1 } }
      return null
    }
    expect(run(imp + 'rs = db.open_recordset("T"); a = rs["n"]; db.execute("UPDATE T SET n = 1"); b = rs["n"]; (a, b)').toJs()).toEqual(['old', 'changed'])
    name = 'old'
    run(imp + 'rs = db.open_recordset("T"); rs.move_first(); name_at_read = rs["n"]')
    name = 'other'   // another writer, not through this script: edit() still reads the record again
    expect(run(imp + 'rs.edit(); v = rs["n"]; rs.cancel_update(); v')).toBe('other')
    expect(reads).toBeGreaterThan(2)
  })

  it('form methods and member-named controls', () => {
    table({ 'forms.name': 'F' })
    run(imp + 'forms.F["requery"].value; forms.F.requery(); forms.F.go_to_record("last"); forms.F.apply_filter("a=1")')
    expect(sent('form.get')).toEqual([['F', 'requery', 'value']])
    expect(sent('form.do')).toEqual([['F', 'requery', []], ['F', 'goToRecord', ['last', 1]], ['F', 'applyFilter', ['a=1']]])
  })

  it('me, reports, screen', () => {
    table({ 'event.current': { kind: 'form', name: 'F', control: 'Btn', event: 'OnClick' } })
    run(imp + 'me.Total.value = 5')
    expect(sent('form.set')).toEqual([['F', 'Total', 'value', 5]])
    expect(run(imp + 'err(AttributeError, lambda: setattr(me, "Total", 5))')).toContain('me.<Control>.value')
    table({ 'event.current': { kind: 'report', name: 'R', control: null, event: 'OnFormat' } })
    run(imp + 'me.section.height = 2')
    expect(sent('report.set')).toEqual([['R', '', 'height', 2]])
    table({})
    expect(run(imp + 'err(RuntimeError, lambda: me.X)')).toContain('event')
    table({ 'screen.active': { form: null, control: null } })
    expect(run(imp + 'screen.active_control is None and screen.active_form is None')).toBe(true)
    table({ 'screen.active': { form: 'F', control: 'C' } })
    expect(run(imp + '(screen.active_form.name, screen.active_control.name)').toJs()).toEqual(['F', 'C'])
  })

  it('event: what the running event gives its code', () => {
    table({ 'event.args': { new_data: 'z', response: 1 }, 'event.setArg': (a: unknown[]) => a[0] === 'response' })
    expect(run(imp + 'event.response = 2; (event.new_data, event.response)').toJs()).toEqual(['z', 1])
    expect(sent('event.setArg')).toEqual([['response', 2]])
    expect(run(imp + 'err(AttributeError, lambda: event.key_code)')).toContain('not given by this event')
    expect(run(imp + 'err(AttributeError, lambda: setattr(event, "new_data", "x"))')).toContain('cannot be set')
  })

  it('docmd', () => {
    table({})
    run(imp + 'docmd.open_form("DChoix", window_mode="dialog"); docmd.cancel_event(); docmd.run_macro("M"); app.quit(); docmd.close()')
    expect(sent('docmd.run')).toEqual([['open_form', ['DChoix'], { window_mode: 'dialog' }], ['quit', [], {}], ['close', [], {}]])
    expect(sent('event.cancel')).toEqual([[]])
    expect(sent('docmd.runMacro')).toEqual([['M']])
    expect(run(imp + 'err(AttributeError, lambda: docmd.set_temp_var("a", 1))')).toContain('tempvars')
    expect(run(imp + 'err(AttributeError, lambda: docmd.message_box("a"))')).toContain('msgbox')
    expect(sent('docmd.run')).toHaveLength(3)
  })

  it('tempvars and app', () => {
    table({ 'tempvars.get': 4, 'tempvars.names': ['x', 'y'], 'app.project': { name: 'Base' } })
    run(imp + 'tempvars["x"] = 1; tempvars["x"]; del tempvars["x"]; tempvars.clear()')
    expect(calls.map(([m]) => m)).toEqual(['tempvars.set', 'tempvars.get', 'tempvars.delete', 'tempvars.clear'])
    expect(run(imp + '("x" in tempvars, len(tempvars), app.current_project.name)').toJs()).toEqual([true, 2, 'Base'])
  })

  it('recordset', () => {
    table({
      'db.open': { handle: 1, fields: [{ name: 'Montant', type: 'currency' }], updatable: true, total: 2500 },
      'db.page': (a: unknown[]) => {
        const [, off, lim] = a as number[]
        const n = Math.max(0, Math.min(lim, 2500 - off))
        return { rows: Array.from({ length: n }, () => [1]), rowids: Array.from({ length: n }, (_, i) => off + i), total: 2500 }
      },
      'db.execute': 7,
      'db.save': (a: unknown[]) => ({ rowid: (a as number[])[1] ?? 9 })   // the record's number (a new one: 9)
    })
    expect(run(imp + 'rs = db.open_recordset("Commandes"); sum(r["Montant"] for r in rs)')).toBe(2500)
    expect(sent('db.page')).toEqual([[1, 0, 1000], [1, 1000, 1000], [1, 2000, 1000]])
    expect(run(imp + '(len(rs), rs.fields)').toJs()).toEqual([2500, ['Montant']])
    run(imp + 'rs.add({"Montant": 5}); row = next(iter(rs)); row.update({"Montant": 2}); row.delete()')
    expect(sent('db.save')).toEqual([[1, null, { Montant: 5 }], [1, 0, { Montant: 2 }]])
    expect(sent('db.delete')).toEqual([[1, 0]])
    expect(run(imp + 'err(KeyError, lambda: row["Absent"]) is not None')).toBe(true)
    calls.length = 0
    run(imp + 'row.update({"montant": 3})')
    expect(sent('db.save')).toEqual([[1, 0, { Montant: 3 }]])
    expect(run(imp + 'row["Montant"]')).toBe(3)
    expect(run(imp + 'err(KeyError, lambda: row.update({"Absent": 1})) is not None')).toBe(true)
    expect(sent('db.save')).toHaveLength(1)
    expect(run(imp + 'db.execute("DELETE FROM T", {"p": 1})')).toBe(7)
    expect(sent('db.execute')).toEqual([['DELETE FROM T', { p: 1 }, true]])
    expect(run("import basecraft.modules as m\n'pandas' in m.deps(code='x = rs.to_pandas()')")).toBe(true)
  })

  it('an Attachment field reads as a list of attachments with data and save_to', () => {
    table({
      'db.open': { handle: 3, fields: [{ name: 'Nom', type: 'shortText' }, { name: 'Pieces', type: 'attachment' }], updatable: true, total: 2 },
      'db.page': (a: unknown[]) => { const [, off, lim] = a as number[]; return { rows: [['A', 2], ['B', null]].slice(off, off + lim), rowids: [10, 11].slice(off, off + lim), total: 2 } },
      'db.attachments': [{ id: 5, name: 'a.txt', type: 'txt', bytes: 2 }, { id: 6, name: 'b.png', type: 'png', bytes: 1 }],
      'db.attachmentData': 'QUI=',
      'db.attachmentSave': null
    })
    run(imp + 'rs = db.open_recordset("Clients"); files = rs["pieces"]')
    expect(run(imp + '[(f.name, f.type, f.size) for f in files]').toJs()).toEqual([['a.txt', 'txt', 2], ['b.png', 'png', 1]])
    expect(sent('db.attachments')).toEqual([[3, 10, 'Pieces']])
    expect(run(imp + 'files[0].data == b"AB"')).toBe(true)
    run(imp + 'files[0].data; files[0].data')   // read once
    expect(sent('db.attachmentData')).toEqual([[3, 10, 'Pieces', 5]])
    run(imp + 'files[1].save_to("C:/out/b.png")')
    expect(sent('db.attachmentSave')).toEqual([[3, 10, 'Pieces', 6, 'C:/out/b.png']])
    expect(run(imp + 'rs.move_next(); rs["Pieces"]').toJs()).toEqual([])   // no files: no call
    expect(sent('db.attachments')).toHaveLength(1)
    expect(run(imp + 'next(iter(rs)).to_dict()["Pieces"]')).toBe(2)   // the plain dict keeps the count
  })

  it('a closed recordset refuses every read and move, with no host call', () => {
    handler = (m) => (m === 'db.open' ? { handle: 4, fields: [{ name: 'Nom', type: 'shortText' }], updatable: true, total: 2 }
      : m === 'db.page' ? { rows: [['A']], rowids: [1] } : null)
    const probes = ['len(rs)', 'rs.fields', 'rs.updatable', 'rs.record_count', 'rs["Nom"]', 'rs.eof', 'rs.bof', 'rs.move_next()', 'rs.move_first()',
      'list(rs)', 'rs.edit()', 'rs.add_new()', 'rs.add({"Nom": "x"})', 'rs["Nom"] = "x"', 'rs.to_pandas()']
    run(imp + `rs = db.open_recordset("T")
rs.close()
rs.close()`)
    for (const p of probes) {
      calls = []
      expect(run(imp + `try:
    ${p}
    out = "read"
except BaseCraftError:
    out = "refused"
out`), p).toBe('refused')
      expect(calls.filter(([m]) => m !== 'error.text'), p).toEqual([])
    }
  })
  it('a row read before close is refused after close', () => {
    handler = (m) => (m === 'db.open' ? { handle: 4, fields: [{ name: 'Nom', type: 'shortText' }], updatable: true, total: 2 }
      : m === 'db.page' ? { rows: [['A']], rowids: [1] } : null)
    expect(run(imp + `from basecraft.errors import BaseCraftError
rs = db.open_recordset("T")
r = next(iter(rs))
rs.close()
try:
    r["Nom"]
    out = "read"
except BaseCraftError:
    out = "refused"
out`)).toBe('refused')
  })
  it('an attachment obtained before close refuses data and save_to after close, with no host call', () => {
    table({
      'db.open': { handle: 4, fields: [{ name: 'Nom', type: 'shortText' }, { name: 'Pieces', type: 'attachment' }], updatable: true, total: 1 },
      'db.page': { rows: [['A', 2]], rowids: [1] },
      'db.attachments': [{ id: 5, name: 'a.txt', type: 'txt', bytes: 2 }],
      'db.attachmentData': 'QUI=',
      'db.attachmentSave': null
    })
    run(imp + 'rs = db.open_recordset("T"); files = rs["Pieces"]; rs.close()')
    calls = []
    expect(run(imp + `out = []
for probe in (lambda: files[0].data, lambda: files[0].save_to("C:/out/a.txt")):
    try:
        probe()
        out.append("read")
    except BaseCraftError:
        out.append("refused")
out`).toJs()).toEqual(['refused', 'refused'])
    expect(calls.filter(([m]) => m !== 'error.text')).toEqual([])
  })
  it('a closed-recordset access sets vba.err.number to 91', () => {
    handler = (m) => (m === 'db.open' ? { handle: 4, fields: [{ name: 'Nom', type: 'shortText' }], updatable: true, total: 1 }
      : m === 'db.page' ? { rows: [['A']], rowids: [1] } : null)
    expect(run(imp + `from basecraft import vba
rs = db.open_recordset("T")
rs.close()
with vba.resume_next():
    rs["Nom"]
vba.err.number`)).toBe(91)
  })
  it('DAO-style recordset cursor', () => {
    const data = [{ id: 1, n: 'a' }, { id: 2, n: 'b' }, { id: 3, n: 'c' }]
    table({
      'db.open': () => ({ handle: 1, fields: [{ name: 'n', type: 'text' }], updatable: true, total: data.length }),
      'db.page': (a: unknown[]) => { const [, off, lim] = a as number[]; const r = data.slice(off, off + lim); return { rows: r.map((x) => [x.n]), rowids: r.map((x) => x.id), total: data.length } },
      'db.save': (a: unknown[]) => { const [, id, v] = a as [number, number | null, { n: string }]; if (id === null) data.push({ id: 9, n: v.n }); else data.find((x) => x.id === id)!.n = v.n; return null },
      'db.delete': (a: unknown[]) => { data.splice(data.findIndex((x) => x.id === (a as number[])[1]), 1); return null }
    })
    expect(run(imp + `rs = db.open_recordset("T")
out = []
while not rs.eof:
    out.append(rs["n"])
    rs.move_next()
out + [rs.record_count]`).toJs()).toEqual(['a', 'b', 'c', 3])
    expect(run(imp + `rs.move_first(); rs.edit(); rs["N"] = "A"; mid = rs["n"]; rs.update(); [mid, rs["n"]]`).toJs()).toEqual(['A', 'A'])
    expect(data[0]!.n).toBe('A')
    run(imp + 'rs.add_new(); rs["n"] = "d"; rs.update()')
    expect(data.map((x) => x.n)).toEqual(['A', 'b', 'c', 'd'])
    expect(run(imp + 'rs.record_count')).toBe(4)
    expect(run(imp + 'err(BaseCraftError, lambda: rs.__setitem__("n", 1))')).toBe('updateWithoutEdit')
    expect(run(imp + 'rs.move_first(); rs.edit(); rs["n"] = "x"; rs.cancel_update(); rs["n"]')).toBe('A')
    expect(run(imp + `rs.move_first(); rs.delete(); rs.move_next(); [rs["n"], rs.record_count]`).toJs()).toEqual(['b', 3])
    expect(data.map((x) => x.n)).toEqual(['b', 'c', 'd'])
    expect(run(imp + 'rs.move_last(); rs.move_next(); [rs.eof, rs.bof]').toJs()).toEqual([true, false])
    expect(run(imp + 'rs.move_first(); rs.move_previous(); [rs.bof, rs.eof]').toJs()).toEqual([true, false])
  })

  it('a Row takes the number its record has after a key change, the cursor reloads its record; a frozen list sets the count', () => {
    let total = 2
    table({
      'db.open': () => ({ handle: 1, fields: [{ name: 'n', type: 'text' }, { name: 'k', type: 'number' }], updatable: true, total }),
      'db.page': () => ({ frozen: true, rows: [['a', 10]], rowids: [10], total: 7 }),
      'db.save': (a: unknown[]) => ({ rowid: (a as number[])[1] + 10 })
    })
    run(imp + 'r = next(iter(db.open_recordset("T"))); r.update({"k": 20}); r.update({"n": "B"})')
    expect(sent('db.save').map((x) => (x as number[])[1])).toEqual([10, 20])   // the second write goes to the new number
    expect(run(imp + 'rs = db.open_recordset("T"); rs.move_first(); rs.edit(); rs["k"] = 5; rs.update(); (rs["n"], len(rs))').toJs()).toEqual(['a', 7])
  })

  it('a bookmark is an int that carries its table and the sequence it was read at, sent back as such', () => {
    table({
      'db.open': () => ({ handle: 1, fields: [{ name: 'n', type: 'text' }], updatable: true, total: 1 }),
      'db.page': () => ({ rows: [['a']], rowids: [{ $bm: 1, seq: 3, table: 'T' }], total: 1 }),
      'db.find': () => 0,
      'db.save': () => null
    })
    expect(run(imp + 'rs = db.open_recordset("T"); mark = rs.bookmark; (mark, mark == 1, isinstance(mark, int), str(mark))').toJs()).toEqual([1, true, true, '1'])
    run(imp + 'rs.bookmark = mark; rs.edit(); rs["n"] = "b"; rs.update()')
    expect(sent('db.find').at(-1)).toEqual([1, null, { $bm: 1, seq: 3, table: 'T' }])
    expect(sent('db.save').at(-1)).toEqual([1, { $bm: 1, seq: 3, table: 'T' }, { n: 'b' }, 0])
  })

  describe('recordset iteration with changes', () => {
    // host stub: db.page serves from a list, db.delete removes from it, db.save without rowid appends
    const host = (n: number) => {
      const data = Array.from({ length: n }, (_, i) => ({ id: i }))
      table({
        'db.open': () => ({ handle: 1, fields: [{ name: 'id', type: 'number' }], updatable: true, total: data.length }),
        'db.page': (a: unknown[]) => {
          const [, off, lim] = a as number[]
          const rows = data.slice(off, off + lim)
          return { rows: rows.map((r) => [r.id]), rowids: rows.map((r) => r.id), total: data.length }
        },
        'db.delete': (a: unknown[]) => {
          data.splice(data.findIndex((r) => r.id === (a as number[])[1]), 1)
          return null
        },
        'db.save': (a: unknown[]) => {
          data.push({ id: 100000 + data.length })
          return a && null
        }
      })
      return data
    }

    it('deleting every row while iterating deletes all of them', () => {
      const data = host(2500)
      run(imp + `rs = db.open_recordset("T")
for r in rs:
    r.delete()`)
      expect(data.length).toBe(0)
    })

    it('deleting every other row deletes exactly half', () => {
      const data = host(2500)
      run(imp + `rs = db.open_recordset("T")
for r in rs:
    if r["id"] % 2 == 0:
        r.delete()`)
      expect(data.map((r) => r.id)).toEqual(Array.from({ length: 1250 }, (_, i) => 2 * i + 1))
    })

    it('a table that grows through rs.add during the loop terminates', () => {
      const data = host(1500)
      expect(run(imp + `rs = db.open_recordset("T")
n = 0
for r in rs:
    n += 1
    if n == 1:
        rs.add({})
n`)).toBe(1501)
      expect(data.length).toBe(1501)
    })
  })
})

describe('object model additions for converted VBA (Task 10)', () => {
  const sent = (m: string) => calls.filter(([x]) => x === m).map(([, a]) => a)
  const table = (t: Record<string, unknown>) => {
    handler = (m, a) => { const v = t[m]; return typeof v === 'function' ? (v as (a: unknown[]) => unknown)(a) : (v ?? null) }
  }
  const imp = `from basecraft.objects import forms, me, Form, Control, FORM_RW
from basecraft.data import db, Recordset
from basecraft.errors import BaseCraftError
def err(exc, f):
    try:
        f()
    except exc as e:
        return str(e)
`
  const ev = { 'event.current': { kind: 'form', name: 'F', control: 'Btn', event: 'OnClick' }, 'forms.name': (a: unknown[]) => a[0] }
  const noise = ['forms.name', 'event.current']

  it('every name of members.ts has a Python implementation', () => {
    const names = JSON.stringify({ cp: CONTROL_PROPS, cm: CONTROL_METHODS, fp: FORM_PROPS, fm: FORM_METHODS, rs: RECORDSET_MEMBERS, rt: RUNTIME_CONTROL_PROPS.map(snake) })
    const r = run(imp + `import json, basecraft.objects as o
names = json.loads(${JSON.stringify(names)})
missing = [n for n in names['cp'] if not (n in o._PROPS or hasattr(Control, n) or n in names['rt'])]
missing += [n for n in names['cm'] if not hasattr(Control, n)]
missing += [n for n in names['fp'] + names['fm'] if not hasattr(Form, n)]
missing += [n for n in names['rs'] if not hasattr(Recordset, n)]
missing`).toJs()
    expect(r).toEqual([])
  })

  it('me.<form property> = v goes to the host; other names are refused', () => {
    table(ev)
    run(imp + 'me.record_source = "Q"; me.filter = "Id = 1"; me.filter_on = True; me.order_by = "Id DESC"; me.order_by_on = True; me.caption = "T"; me.data_entry = True; me.data_entry = False; me.dirty = False; me.bookmark = 7')
    expect(sent('form.prop.set')).toEqual([['F', 'record_source', 'Q'], ['F', 'filter', 'Id = 1'], ['F', 'filter_on', true], ['F', 'order_by', 'Id DESC'], ['F', 'order_by_on', true],
      ['F', 'caption', 'T'], ['F', 'data_entry', true], ['F', 'data_entry', false], ['F', 'dirty', false], ['F', 'bookmark', 7]])
    expect(run(imp + 'err(AttributeError, lambda: setattr(me, "zzz", 1))')).toContain('me.<Control>.value')
    expect(run(imp + 'err(AttributeError, lambda: setattr(me, "new_record", True))')).toContain('me.<Control>.value')
  })

  it('the properties of the runtime table of a form and of a control go to the host as typed', () => {
    table(ev)
    run(imp + 'me.timer_interval = 1000; me.key_preview = True; forms.F.recordset_type = 2; me.Lst.list_rows = 20; forms.F.Lst.auto_expand = False; x = forms.F.Lst.style')
    expect(sent('form.prop.set')).toEqual([['F', 'timer_interval', 1000], ['F', 'key_preview', true], ['F', 'recordset_type', 2]])
    expect(sent('form.set')).toEqual([['F', 'Lst', 'list_rows', 20], ['F', 'Lst', 'auto_expand', false]])
    expect(sent('form.get')).toEqual([['F', 'Lst', 'style']])
    expect(run(imp + 'err(AttributeError, lambda: getattr(forms.F.Lst, "_x"))')).toBeTruthy()
  })

  it('form properties read through the host; forms.F.x = v never creates an attribute', () => {
    table({ ...ev, 'form.prop.get': (a: unknown[]) => `${(a as string[])[1]}!` })
    expect(run(imp + '[forms.F.record_source, forms.F.filter, forms.F.filter_on, forms.F.order_by, forms.F.order_by_on, forms.F.caption, forms.F.open_args, forms.F.dirty, forms.F.new_record, forms.F.bookmark, me.dirty]').toJs())
      .toEqual(['record_source!', 'filter!', 'filter_on!', 'order_by!', 'order_by_on!', 'caption!', 'open_args!', 'dirty!', 'new_record!', 'bookmark!', 'dirty!'])
    expect(sent('form.prop.get')[0]).toEqual(['F', 'record_source'])
    run(imp + 'forms.F.caption = "x"; forms.F.dirty = False')
    expect(sent('form.prop.set')).toEqual([['F', 'caption', 'x'], ['F', 'dirty', false]])
    expect(run(imp + 'err(AttributeError, lambda: setattr(forms.F, "zzz", 1))')).toContain('not a form property')
    expect(run(imp + 'err(AttributeError, lambda: setattr(forms.F, "new_record", 1))')).toContain('read-only')
    expect(run(imp + 'err(AttributeError, lambda: setattr(forms.F, "name", "x"))')).toContain('read-only')
    expect(run(imp + 'err(AttributeError, lambda: setattr(forms.F, "recordset", 1))')).toContain('read-only')
    expect(run(imp + 'f = forms.F\ntry:\n    f.zzz = 1\nexcept AttributeError:\n    pass\n"zzz" in vars(f)')).toBe(false)
    expect(run(imp + 'forms.F.name')).toBe('F')
    expect(run(imp + 'err(AttributeError, lambda: setattr(forms.F.Total, "list_count", 3))')).toContain('read-only')
  })

  it('form.refresh, control requery / set_focus / column and the list properties', () => {
    table({ 'forms.name': 'F', 'control.call': 'col', 'form.get': 4 })
    run(imp + 'forms.F.refresh(); forms.F.Combo1.requery(); forms.F.Combo1.set_focus()')
    expect(sent('form.do')).toEqual([['F', 'refresh', []]])
    expect(sent('control.call')).toEqual([['F', 'Combo1', 'requery', []], ['F', 'Combo1', 'setFocus', []]])
    expect(run(imp + '[forms.F.Combo1.column(1), forms.F.Combo1.column(0, 2)]').toJs()).toEqual(['col', 'col'])
    expect(sent('control.call').slice(2)).toEqual([['F', 'Combo1', 'column', [1, null]], ['F', 'Combo1', 'column', [0, 2]]])
    calls.length = 0
    run(imp + 'c = forms.F.Combo1; c.row_source; c.list_count; c.list_index; c.row_source = "SELECT 1"; c.list_index = 2')
    expect(sent('form.get')).toEqual([['F', 'Combo1', 'rowSource'], ['F', 'Combo1', 'listCount'], ['F', 'Combo1', 'listIndex']])
    expect(sent('form.set')).toEqual([['F', 'Combo1', 'rowSource', 'SELECT 1'], ['F', 'Combo1', 'listIndex', 2]])
    expect(run(imp + 'forms.F.Combo1.name')).toBe('Combo1')
  })

  it('a subform control exposes its form: me.Sub.form.C, forms.F.Sub.form.requery()', () => {
    table({ ...ev, 'form.get': 9, 'form.prop.get': 'Lignes' })
    run(imp + 'me.Sub.form.Qte.value; me.Sub.form.Qte.value = 3; forms.F.Sub.form.requery(); forms.F.Sub.form.Total.visible')
    expect(calls.filter(([m]) => !noise.includes(m))).toEqual([
      ['form.get', ['F\x1fSub', 'Qte', 'value']], ['form.set', ['F\x1fSub', 'Qte', 'value', 3]],
      ['form.do', ['F\x1fSub', 'requery', []]], ['form.get', ['F\x1fSub', 'Total', 'visible']]])
    expect(run(imp + 'forms.F.Sub.form.name')).toBe('Lignes')
  })

  it('a form shown in a subform control gives the form that holds it: me.parent', () => {
    table({ ...ev, 'event.current': { kind: 'form', name: 'F\x1fSub', control: null, event: 'OnCurrent' }, 'form.get': 1 })
    run(imp + 'me.Qte.value; me.parent.Total.value = 2; me.parent.requery(); forms.F.Sub.form.parent.Total.value; forms.F.A.form.B.form.parent.C.value')
    expect(calls.filter(([m]) => !noise.includes(m))).toEqual([
      ['form.get', ['F\x1fSub', 'Qte', 'value']], ['form.set', ['F', 'Total', 'value', 2]], ['form.do', ['F', 'requery', []]], ['form.get', ['F', 'Total', 'value']],
      ['form.get', ['F\x1fA', 'C', 'value']]])
    expect(run(imp + 'err(RuntimeError, lambda: forms.F.parent)')).toContain('subform')
    expect(run(imp + 'err(AttributeError, lambda: setattr(forms.F.Sub.form, "parent", 1))')).toContain('read-only')
  })

  it("form.Proc(args) runs that procedure of the form's module, where me is that form (VBA: Me.Parent.Proc, Forms!F.Proc)", () => {
    mods.Form_Fiche = 'def Recalcule(n, plus=0):\n    me.Total.value = n + plus\n    me.requery()\n    return me.name\ndef _cache():\n    pass'
    mods.Form_Lignes = 'def Form_Current():\n    me.Qte.value = 1'
    table({ ...ev, 'event.current': { kind: 'form', name: 'F\x1fSub', control: null, event: 'OnCurrent' }, 'form.module': 'Form_Fiche', 'modules.source': (a: unknown[]) => mods[a[0] as string] ?? null,
      // the requery raises an event of the subform while the procedure runs: the host runs its function, where `me` is the event's form
      'form.do': () => { py.runPython("import basecraft.modules as m\nm.call('Form_Lignes', 'Form_Current', [])"); return null } })
    run('import basecraft.modules as m\nm.reset()')
    expect(run(imp + 'r = me.parent.Recalcule(2, plus=3)\nme.Qte.value\nr')).toBe('F')
    expect(calls.filter(([m]) => !noise.includes(m) && m !== 'modules.source')).toEqual([
      ['form.module', ['F']], ['form.set', ['F', 'Total', 'value', 5]], ['form.do', ['F', 'requery', []]], ['form.set', ['F\x1fSub', 'Qte', 'value', 1]], ['form.get', ['F\x1fSub', 'Qte', 'value']]])
    expect(run(imp + 'err(LookupError, lambda: me.parent.Absent())')).toContain('Form_Fiche.Absent')
    expect(run(imp + 'err(LookupError, lambda: forms.F["_cache"]())')).toContain('Form_Fiche._cache')
    expect(run(imp + 'err(TypeError, lambda: Control("report", "R", "x")())')).toContain('form')
  })

  it('a query definition keeps the values of its parameters: db.query_def', () => {
    table({ 'db.open': { handle: 1, fields: [{ name: 'Total', type: 'number' }], updatable: false, total: 0 } })
    run(imp + 'q = db.query_def("rVentes"); q.parameters["Annee"] = 2020; q.parameters["[Mois]"] = 3; q.parameters["annee"] = 2021\nrs = q.open_recordset()\nplain = db.query_def("rTout").open_recordset()')
    expect(sent('db.open')).toEqual([['rVentes', { Annee: 2021, Mois: 3 }, null], ['rTout', null, null]])
    expect(run(imp + 'q = db.query_def("rVentes"); q.parameters["Annee"] = 1; (q.name, q.parameters["ANNEE"], "[annee]" in q.parameters, len(q.parameters))').toJs()).toEqual(['rVentes', 1, true, 1])
    expect(run(imp + 'err(KeyError, lambda: db.query_def("q").parameters["x"]) is not None')).toBe(true)
  })

  describe("a form's recordset", () => {
    const data = [{ id: 11, n: 'a' }, { id: 12, n: 'b' }, { id: 13, n: 'c' }]
    let mark: number | null
    const setup = () => {
      mark = 12   // the form's current record
      table({
        'forms.name': 'F',
        'form.recordset': () => ({ handle: 3, fields: [{ name: 'n', type: 'text' }], updatable: true, total: data.length }),
        'form.prop.get': () => mark,
        'form.prop.set': (a: unknown[]) => { mark = a[2] as number; return null },
        'db.page': (a: unknown[]) => { const [, off, lim] = a as number[]; const r = data.slice(off, off + lim); return { rows: r.map((x) => [x.n]), rowids: r.map((x) => x.id), total: data.length } },
        'db.find': (a: unknown[]) => {
          const [, crit, m] = a as [number, string | null, number | null]
          const i = data.findIndex((x) => (m !== null ? x.id === m : crit === 'Id = 2' ? x.id === 12 : crit === "[n] = 'c'" && x.id === 13))
          return i < 0 ? null : i
        },
      })
    }
    it('Me.Recordset reads the current record and moves the form; the clone starts there but does not move it', () => {
      setup()
      expect(run(imp + 'rs = forms.F.recordset_clone; (isinstance(rs, Recordset), isinstance(forms.F.recordset, Recordset))').toJs()).toEqual([true, true])
      expect(sent('form.recordset')).toEqual([['F', true], ['F', false]])
      expect(run(imp + 'rs = forms.F.recordset_clone; rs["n"]')).toBe('b')           // the form's current record, not the first
      run(imp + 'rs.move_next()')
      expect(mark).toBe(12)                                                          // the clone is independent
      expect(run(imp + 'rs["n"]')).toBe('c')
      expect(run(imp + 'me = forms.F; me.recordset["n"]')).toBe('b')
      run(imp + 'forms.F.recordset.move_next()')
      expect(mark).toBe(13)                                                          // moving Me.Recordset moves the form
      run(imp + 'rs = forms.F.recordset; rs.move_first()')                           // Set rs = Me.Recordset ... rs.MoveFirst
      expect(mark).toBe(11)
      run(imp + 'rs.move_next(); rs.move_next(); rs.move_next()')                    // past the last record: the form stays on it
      expect(run(imp + 'rs.eof')).toBe(true)
      expect(mark).toBe(13)
      run(imp + 'rs.move_first(); rs.move_previous()')                               // before the first: it stays on the first
      expect(mark).toBe(11)
    })
    it('find_first and the bookmark setter move the form; no_match leaves it', () => {
      setup()
      run(imp + `rs = forms.F.recordset; rs.find_first("[n] = 'c'")`)
      expect(run(imp + '(rs.no_match, rs["n"], rs.bookmark)').toJs()).toEqual([false, 'c', 13])
      expect(mark).toBe(13)
      run(imp + `rs.find_first("[n] = 'zz'")`)
      expect(run(imp + 'rs.no_match')).toBe(true)
      expect(mark).toBe(13)
      run(imp + 'rs.bookmark = 11')
      expect(mark).toBe(11)
      expect(run(imp + 'err(BaseCraftError, lambda: setattr(rs, "bookmark", 99))')).toContain('Bookmark')
    })
    it('a plain recordset (no form): find_first, no_match and bookmark; VBA-shaped criteria go to the host unchanged', () => {
      setup()
      expect(run(imp + 'rs = forms.F.recordset_clone; rs.find_first("Id = 2"); (rs.no_match, rs["n"], rs.bookmark)').toJs()).toEqual([false, 'b', 12])
      expect(sent('db.find').at(-1)).toEqual([3, 'Id = 2', null, 1, 'first'])
      expect(run(imp + 'rs.find_first("Id = 9"); (rs.no_match, rs["n"])').toJs()).toEqual([true, 'b'])
      expect(run(imp + 'rs.bookmark = 13; rs["n"]')).toBe('c')
      expect(run(imp + 'rs.move_first(); m = rs.bookmark; rs.move_last(); rs.bookmark = m; rs["n"]')).toBe('a')
      for (const crit of ["[Nom] = 'x'", '[D] = #1/31/2026#', "[Nom] Like 'A*'"]) {
        run(imp + `rs.find_first(${JSON.stringify(crit)})`)
        expect(sent('db.find').at(-1)!.slice(0, 3)).toEqual([3, crit, null])   // sent as written: the host evaluates it
      }
      table(ev)
      calls.length = 0
      run(imp + 'me.bookmark = 12')
      expect(sent('form.prop.set')).toEqual([['F', 'bookmark', 12]])
    })
  })

  it('msgbox default= picks the button that has the focus, validated against the button count', () => {
    handler = () => 'no'
    run("msgbox('Sure?', 'yes_no', default=2)")
    expect(calls[0]).toEqual(['ui.msgbox', ['Sure?', 'yes_no', 'BaseCraft', null, 2]])
    const bad = (code: string) => { try { run(code) } catch (e) { return (e as { type?: string }).type } }
    expect(bad("msgbox('a', 'ok', default=2)")).toBe('ValueError')
    expect(bad("msgbox('a', 'yes_no_cancel', default=0)")).toBe('ValueError')
    expect(bad("msgbox('a', 'yes_no', default=True)")).toBe('ValueError')
    expect(sent('ui.msgbox')).toHaveLength(1)
  })
})
