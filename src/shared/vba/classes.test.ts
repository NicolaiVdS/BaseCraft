import { describe, expect, it } from 'vitest'
import { classMembers } from './classes'
import { convertVba } from './convert'
import { lexVba } from './lexer'
import { parseVba } from './parser'
import type { VbaEnv } from './symbols'

const members = (src: string) => classMembers(parseVba(lexVba(src), 'class'))
const CELL = [
  'Option Explicit', 'Public Name As String', 'Private mValue As Variant', 'Private mItems As New Collection',
  'Public Property Get Value() As Variant', '  Value = mValue', 'End Property',
  'Public Property Let Value(ByVal v As Variant)', '  mValue = v', 'End Property',
  'Public Property Get Count() As Long', '  Count = mItems.Count', 'End Property',
  'Public Sub Add(x As Variant)', '  mItems.Add x', 'End Sub',
  'Public Function First() As Variant', '  First = mItems(1)', 'End Function',
].join('\n')
const env: VbaEnv = {
  modules: new Map([
    ['Cell', { python: 'Cell', kind: 'class', publics: ['Name', 'Value', 'Count', 'Add', 'First'], members: members(CELL) }],
    ['Util', { python: 'Util', kind: 'module', publics: ['Run'] }],
  ]),
}
const cls = (text: string, name = 'Cell') => convertVba(text, { kind: 'class', name, env })
const sub = (vba: string): string[] => {
  const r = convertVba(`Sub T()\n${vba}\nEnd Sub`, { kind: 'module', name: 'M', env })
  const l = r.source.split('\n')
  return l.slice(l.findIndex((x) => x.startsWith('def ')) + 1, -1).map((x) => x.replace(/^ {4}/, ''))
}

describe('class modules', () => {
  it('fields, Class_Initialize, Class_Terminate, properties, methods', () => {
    const r = cls([
      'Public Name As String', 'Private mCount As Long', 'Private mItems As New Collection',
      'Private Sub Class_Initialize()', '  mCount = 5', 'End Sub',
      'Private Sub Class_Terminate()', '  mCount = 0', 'End Sub',
      'Public Property Get Count() As Long', '  Count = mCount', 'End Property',
      'Public Property Let Count(ByVal v As Long)', '  mCount = v', 'End Property',
      'Public Sub Bump()', '  mCount = mCount + 1', '  Count = mCount', 'End Sub',
    ].join('\n'))
    expect(r.source).toBe([
      '# Converted from VBA "Cell" by BaseCraft. Lines marked TODO need your attention.',
      'from basecraft import vba',
      '',
      'class Cell:',
      '    def __init__(self):',
      '        self.Name = ""',
      '        self.mCount = 0',
      '        self.mItems = vba.Collection()',
      '        self.mCount = 5',
      '',
      '    # TODO VBA (line 7, terminate): Private Sub Class_Terminate()',
      '    #   mCount = 0',
      '    # End Sub',
      '',
      '    @property',
      '    def Count(self):', // ruling R17: member names only avoid Python keywords
      '        result = 0',
      '        result = self.mCount',
      '        return result',
      '',
      '    @Count.setter',
      '    def Count(self, v):',
      '        self.mCount = v',
      '',
      '    def Bump(self):',
      '        self.mCount = self.mCount + 1',
      '        self.Count = self.mCount',
      '',
    ].join('\n'))
    expect(r.exports).toEqual([])
    expect(r.notes).toContainEqual({ proc: 'Class_Terminate', line: 7, reason: 'terminate' })
  })
  it('a Get without Let is read-only, a Let without Get is a setter-only property, Let and Set share the setter', () => {
    const r = cls([
      'Public Property Get A() As Long', '  A = 1', 'End Property',
      'Public Property Let B(v As Long)', '  Dim x As Long', '  x = v', 'End Property',
      'Public Property Let C(v As Variant)', '  mC = v', 'End Property',
      'Public Property Set C(v As Variant)', '  Set mC = v', 'End Property',
      'Private mC',
    ].join('\n')).source
    expect(r).toContain('    @property\n    def A(self):')
    expect(r).not.toContain('@A.setter')
    expect(r).toContain('    def _set_B(self, v):\n        x = 0\n        x = v\n    B = property(None, _set_B)')
    expect(r.match(/def _set_C|def C\(/g)).toEqual(['def _set_C']) // the Set says the same thing as the Let: one setter, nothing dropped silently
    expect(r).toContain('C = property(None, _set_C)')
  })
  it('a Property Get with arguments is a method get_x plus a TODO approx', () => {
    const r = cls('Public Property Get Item(i As Long) As Variant\n  Item = i\nEnd Property')
    expect(r.source).toContain('    # TODO VBA (line 1, approx): Public Property Get Item(i As Long) As Variant\n    def get_item(self, i):\n        result = vba.EMPTY\n        result = i\n        return result')
    expect(r.notes).toEqual([{ proc: 'Item', line: 1, reason: 'approx' }])
  })
  it('bare member names are self.<member>, Me is self, Is Nothing, Exit Property', () => {
    const r = cls([
      'Private mNext As Cell', 'Public Name As String',
      'Public Property Get Label() As String', '  If Name = "" Then Exit Property', '  Label = Name & "!"', 'End Property',
      'Public Sub Link(c As Cell)', '  Set mNext = c', '  If mNext Is Nothing Then Exit Sub', '  Set c.mNext = Me', 'End Sub',
    ].join('\n')).source
    expect(r).toContain('        if self.Name == "":\n            return result')
    expect(r).toContain('        self.mNext = c\n        if self.mNext is None:\n            return')
    expect(r).toContain('c.mNext = self')
  })
  it('Dim o As New Cls / Set o = New Cls in another module: Mod.Cls() and import', () => {
    const r = convertVba('Sub T()\n  Dim a As New Cell\n  Dim b As Cell\n  Set b = New Cell\n  a.Name = "x"\n  b.Add 1\n  Debug.Print a.Count\nEnd Sub', { kind: 'module', name: 'M', env })
    expect(r.source).toContain('import Cell\n')
    expect(r.source).toContain('def T():\n    a = Cell.Cell()\n    b = None\n    b = Cell.Cell()\n    a.Name = "x"\n    b.Add(1)\n')
  })
  it('members of a known class: property read / write, method, function result, unknown member is a TODO', () => {
    const l = sub('Dim a As New Cell\nDim n As Long\nn = a.Count\na.Value = 3\nn = a.First()\na.Missing = 1\nn = a.Nope')
    expect(l.slice(2)).toEqual([
      'n = a.Count', 'a.Value = 3', 'n = vba.to_num(a.First(), "long")',
      '# TODO VBA (line 7, unknownMember): a.Missing = 1',
      '# TODO VBA (line 8, unknownMember): n = a.Nope',
    ])
  })
  it('As New then Set to Nothing is flagged (VBA would create the object again)', () => {
    const l = sub('Dim a As New Cell\nSet a = Nothing')
    expect(l[0]).toBe('# TODO VBA (line 2, approx): Dim a As New Cell')
    expect(l[1]).toBe('a = Cell.Cell()')
  })
  it('Collection: Add / Item / Count / Remove keep VBA spelling, col(1) is Item, For Each loops over it', () => {
    const l = sub('Dim col As New Collection\nDim v, n As Long\ncol.Add 5, "k"\nn = col.Count\nv = col(1)\nv = col.Item(2)\ncol.Remove 1\nFor Each v In col\n  n = n + 1\nNext')
    expect(l).toEqual([
      'col = vba.Collection()', 'v = vba.EMPTY', 'n = 0',
      'col.Add(5, "k")', 'n = col.Count', 'v = col.Item(1)', 'v = col.Item(2)', 'col.Remove(1)',
      'for v in col:', '    n = n + 1',
    ])
  })
  it('a class holding a Collection property: o.Items(1) is o.Items.Item(1)', () => {
    const e2: VbaEnv = { modules: new Map([['Tbl', { python: 'Tbl', kind: 'class', publics: ['Rows'], members: [{ name: 'Rows', k: 'prop', type: 'Collection' }] }]]) }
    const r = convertVba('Sub T()\n  Dim t As New Tbl\n  Dim v\n  v = t.Rows(2)\n  v = t.Rows.Count\nEnd Sub', { kind: 'module', name: 'M', env: e2 })
    expect(r.source).toContain('    v = t.Rows.Item(2)\n    v = t.Rows.Count\n')
  })
  it('TypeName and TypeOf ... Is are TODO approx', () => {
    const l = sub('Dim a As New Cell\nDim s As String\ns = TypeName(a)\nIf TypeOf a Is Cell Then s = "x"')
    expect(l.some((x) => x.startsWith('# TODO VBA (line 4, approx)'))).toBe(true)
    expect(l.some((x) => x.startsWith('# TODO VBA (line 5, approx)'))).toBe(true)
  })
  it('the export header makes a module a class even when the import says module', () => {
    const r = convertVba('VERSION 1.0 CLASS\nBEGIN\n  MultiUse = -1\nEND\nAttribute VB_Name = "Cell"\nPublic Name As String', { kind: 'module', name: 'Cell', env })
    expect(r.source).toContain('class Cell:\n    def __init__(self):\n        self.Name = ""\n')
  })
  it('standard module: Property Get / Let are get_x / set_x functions, no TODO at the definition or the call sites (R18)', () => {
    const r = convertVba('Private mV As Long\nPublic Property Get V() As Long\n  V = mV\nEnd Property\nPublic Property Let V(x As Long)\n  mV = x\nEnd Property\nSub T()\n  Dim n As Long\n  n = V\n  V = 5\n  n = V + 1\nEnd Sub', { kind: 'module', name: 'M', env })
    expect(r.source).toContain('def get_v():\n    result = 0\n    result = mV\n    return result')
    expect(r.source).toContain('def set_v(x):\n    global mV\n    mV = x')
    expect(r.source).toContain('def T():\n    n = 0\n    n = get_v()\n    set_v(5)\n    n = get_v() + 1\n')
    expect(r.notes).toEqual([])
  })
  it('standard module property of another module: Mod.X, Mod.X = v and a bare X read (R18)', () => {
    const e2: VbaEnv = { modules: new Map([['Props', { python: 'Props', kind: 'module', publics: ['V', 'Run'], props: [{ name: 'V', get: true, set: true }] }]]) }
    const r = convertVba('Sub T()\n  Dim n As Long\n  n = Props.V\n  Props.V = 3\n  n = V\n  Props.Run\nEnd Sub', { kind: 'module', name: 'M', env: e2 })
    expect(r.source).toContain('def T():\n    n = 0\n    n = vba.to_num(Props.get_v(), \"long\")\n    Props.set_v(3)\n    n = vba.to_num(Props.get_v(), \"long\")\n    Props.Run()\n')
  })
  it('standard module: a Let and a Set of one name, or a setter with other than one parameter, keep the definition TODO approx', () => {
    const r = convertVba('Public Property Let V(x As Long)\nEnd Property\nPublic Property Set V(x As Object)\nEnd Property\nPublic Property Let W(i As Long, x As Long)\nEnd Property', { kind: 'module', name: 'M', env })
    expect(r.notes.map((n) => n.line)).toEqual([1, 3, 5]) // both setters of V: neither has one `set_v` to call
  })
  it('R17: a member named like a library function keeps its VBA spelling', () => {
    const r = cls('Public Count As Long\nPublic Sub Bump()\n  Count = Count + 1\nEnd Sub')
    expect(r.source).toContain('self.Count = 0')
    expect(r.source).toContain('self.Count = self.Count + 1')
  })
  it('classMembers: public only, kinds and types', () => {
    expect(members(CELL).map((m) => `${m.name}:${m.k}`)).toEqual(['Name:field', 'Value:prop', 'Count:prop', 'Add:method', 'First:method'])
    expect(classMembers(parseVba(lexVba(CELL), 'class'), true).map((m) => m.name)).toContain('mValue')
  })
})

const BOX = [
  'Public Property Get Value() As Variant', 'Attribute Value.VB_UserMemId = 0', '  Value = 1', 'End Property',
  'Public Property Let Value(v As Variant)', 'Attribute Value.VB_UserMemId = 0', 'End Property',
  'Public Function NewEnum() As IUnknown', 'Attribute NewEnum.VB_UserMemId = -4', 'End Function',
  'Public Sub Plain()', 'End Sub',
].join('\n')
const PLAIN = 'Public Sub Plain()\nEnd Sub\nPublic Function NewEnum() As IUnknown\nAttribute NewEnum.VB_UserMemId = -4\nEnd Function'
const env2: VbaEnv = {
  modules: new Map([
    ['Box', { python: 'Box', kind: 'class', publics: ['Value', 'NewEnum', 'Plain'], members: members(BOX) }],
    ['Plain', { python: 'Plain', kind: 'class', publics: ['Plain', 'NewEnum'], members: members(PLAIN) }],
    ['Init', { python: 'Init', kind: 'class', publics: ['Go'], members: [{ name: 'Go', k: 'method' }], initCode: true }],
  ]),
}
const sub2 = (vba: string): string[] => {
  const l = convertVba(`Sub T()\n${vba}\nEnd Sub`, { kind: 'module', name: 'M', env: env2 }).source.split('\n')
  return l.slice(l.findIndex((x) => x.startsWith('def ')) + 1, -1).map((x) => x.replace(/^ {4}/, ''))
}

describe('class modules, fix round 1', () => {
  it('classMembers carries VB_UserMemId (0 default member, -4 NewEnum)', () => {
    expect(members(BOX).map((m) => `${m.name}:${m.userMemId ?? '-'}`)).toEqual(['Value:0', 'NewEnum:-4', 'Plain:-'])
  })
  it('o(args) on a class instance is never o[args]', () => {
    expect(sub2('Dim b As New Box\nDim p As New Plain\nDim v\nv = b(1)\nv = p(1)').slice(-2)).toEqual([
      '# TODO VBA (line 5, approx): v = b(1)', '# TODO VBA (line 6, approx): v = p(1)'])
  })
  it('an instance of a class with a default member used as a value, and o = v without Set, are TODO approx; object uses are not', () => {
    const l = sub2('Dim b As New Box\nDim c As Box\nDim v\nv = b\nv = "x" & b\nIf b = 1 Then v = 2\nb = 5\nSet c = b\nIf c Is Nothing Then v = 1\nv = b.Value')
    expect(l.slice(3)).toEqual([
      '# TODO VBA (line 5, approx): v = b', '# TODO VBA (line 6, approx): v = "x" & b', '# TODO VBA (line 7, approx): If b = 1 Then v = 2',
      '# TODO VBA (line 8, approx): b = 5', 'c = b', 'if c is None:', '    v = 1', 'v = b.Value',
    ])
  })
  it('For Each over a class instance is a TODO approx, with or without NewEnum', () => {
    const l = sub2('Dim b As New Box\nDim p As New Plain\nDim v\nFor Each v In b\nNext\nFor Each v In p\nNext')
    expect(l.slice(3)).toEqual(['# TODO VBA (line 5, approx): For Each v In b', '# TODO VBA (line 6, approx): Next', '# TODO VBA (line 7, approx): For Each v In p', '# TODO VBA (line 8, approx): Next'])
  })
  it('Set field = Nothing anywhere in the class flags a module-level As New field', () => {
    const r = convertVba('Private mC As New Box\nPublic Sub Drop()\n  Set mC = Nothing\nEnd Sub', { kind: 'class', name: 'Holder', env: env2 })
    expect(r.source).toContain('    def __init__(self):\n        # TODO VBA (line 1, approx): Private mC As New Box\n        self.mC = Box.Box()\n')
  })
  it('Dim o As New Cls is flagged when Cls has a Class_Initialize with code (VBA creates it at first use)', () => {
    expect(sub2('Dim a As New Init\nDim b As New Plain').slice(0, 3)).toEqual(['# TODO VBA (line 2, approx): Dim a As New Init', 'a = Init.Init()', 'b = Plain.Plain()'])
  })
  it('several distinct Set v = New T for one variable: type unknown, members TODO', () => {
    const l = sub2('Dim v\nSet v = New Box\nSet v = New Plain\nv.Plain')
    expect(l.filter((x) => x.includes('TODO'))).toEqual(['# TODO VBA (line 5, unknownMember): v.Plain'])
  })
})

describe('class modules, fix round 2 (R19)', () => {
  const mk = (b: object, c?: object): VbaEnv => ({ modules: new Map<string, never>([
    ['B', { python: 'B', kind: 'module', publics: [], ...b }], ...(c ? [['C', { python: 'C', kind: 'module', publics: [], ...c }]] : [])] as never) })
  const run = (vba: string, e: VbaEnv): string => convertVba(`Sub T()\n${vba}\nEnd Sub`, { kind: 'module', name: 'A', env: e }).source
  it('an undeclared name that is another module\'s Public variable is that variable, not an implicit local', () => {
    const e = mk({ vars: ['Total'] })
    const s = run('Dim x\nTotal = 5\nx = Total', e)
    expect(s).toContain('import B')
    expect(s).toContain('B.Total = 5\n')
    expect(s).toContain('x = B.Total\n')
    expect(s).not.toContain('global')
  })
  it('a Public Property of another module: set_x / get_x', () => {
    const e = mk({ publics: ['Total'], props: [{ name: 'Total', get: true, set: true }] })
    const s = run('Dim x\nTotal = 5\nx = Total', e)
    expect(s).toContain('B.set_total(5)')
    expect(s).toContain('x = B.get_total()')
  })
  it('the same name public in two other modules is TODO unknownName', () => {
    const e = mk({ vars: ['Total'] }, { vars: ['Total'] })
    expect(run('Total = 5', e)).toContain('# TODO VBA (line 2, unknownName): Total = 5')
  })
  it('a local Dim still wins', () => {
    const s = run('Dim Total\nTotal = 5', mk({ vars: ['Total'] }))
    expect(s).toContain('total = 5'.replace('total', 'Total'))
    expect(s).not.toContain('B.Total')
  })
  it('Set Me.x = Nothing on an As New field is TODO approx above the field', () => {
    const r = convertVba(['Private o As New Cell', 'Public Sub R()', '  Set Me.o = Nothing', 'End Sub'].join('\n'), { kind: 'class', name: 'K', env })
    expect(r.source).toMatch(/# TODO VBA \(line 1, approx\): Private o As New Cell/)
  })
})

describe('class modules, fix round 3 (R20)', () => {
  const mk = (b: object): VbaEnv => ({ modules: new Map<string, never>([['B', { python: 'B', kind: 'module', publics: [], ...b }]] as never) })
  const run = (vba: string, e: VbaEnv): string => convertVba(`Sub T()\n${vba}\nEnd Sub`, { kind: 'module', name: 'A', env: e }).source
  it('qualified read B.Total where Total is another module\'s Public variable', () => {
    const s = run('Dim x\nx = B.Total', mk({ vars: ['Total'] }))
    expect(s).toContain('import B')
    expect(s).toContain('x = B.Total\n')
  })
  it('qualified write B.Total = v to another module\'s Public variable', () => {
    const s = run('B.Total = 5', mk({ vars: ['Total'] }))
    expect(s).toContain('import B')
    expect(s).toContain('B.Total = 5\n')
  })
  it('a Public Const in vars: bare read is B.MAX_ROWS with import B', () => {
    const s = run('Dim x\nx = MAX_ROWS', mk({ vars: ['MAX_ROWS'] }))
    expect(s).toContain('import B')
    expect(s).toContain('x = B.MAX_ROWS\n')
  })
  it('a qualified Public variable read is a read, a Public Function is a call', () => {
    const s = run('Dim x\nx = B.Total + 1\nx = B.Fn', mk({ vars: ['Total'], publics: ['Fn'] }))
    expect(s).toContain('x = vba.add(B.Total, 1)\n')
    expect(s).toContain('x = B.Fn()\n')
  })
  it('a Public Const in vars: qualified read B.MAX_ROWS', () => {
    const s = run('Dim x\nx = B.MAX_ROWS', mk({ vars: ['MAX_ROWS'] }))
    expect(s).toContain('x = B.MAX_ROWS\n')
  })
})
