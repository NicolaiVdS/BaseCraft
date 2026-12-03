import { describe, expect, it } from 'vitest'
import { convertVba } from './convert'
import { standardEntry } from './env'
import type { VbaEnv } from './symbols'

const INV = [
  'Public Enum TxKind', '  kPurchase = 1', '  kSale', 'End Enum',
  'Public Type Tx', '  ProductID As Long', '  Kind As TxKind', '  Comments As String', 'End Type',
  'Public Current As Tx',
].join('\n')
const env: VbaEnv = { modules: new Map([['Inv', standardEntry(INV, 'Inv')!]]) }
const mod = (text: string, kind: 'module' | 'class' = 'module', name = 'M') => convertVba(text, { kind, name, env })
/** Body lines of the procedure `name` of a converted module. */
const body = (src: string, name: string): string[] => {
  const l = src.split('\n')
  const at = l.findIndex((x) => x.startsWith(`def ${name}(`))
  const end = l.findIndex((x, i) => i > at && x !== '' && !x.startsWith(' '))
  return l.slice(at + 1, end < 0 ? undefined : end).filter((x) => x !== '').map((x) => x.replace(/^ {4}/, ''))
}
const TX = ['Type Tx', '  ProductID As Long', '  Comments As String', 'End Type'].join('\n')

describe('user-defined types', () => {
  it('a Type is a Python class, a variable of it an instance, its fields attributes', () => {
    const r = mod([
      'Enum Kind', '  kA = 1', '  kB', 'End Enum',
      'Type Tx', "  ProductID As Long   ' the product", '  What As Kind', "  ' free text", '  Comments As String', '  Ok As Boolean', '  Extra', 'End Type',
      'Function F(n As Long) As Long', '  Dim t As Tx', '  t.ProductID = n', '  t.Comments = "x"', '  F = t.ProductID', 'End Function',
    ].join('\n'))
    expect(r.source).toBe([
      '# Converted from VBA "M" by BaseCraft. Lines marked TODO need your attention.',
      'from basecraft import vba',
      '',
      'kA = 1',
      'kB = kA + 1',
      '',
      '',
      'class Tx:',
      '    def __init__(self):',
      '        self.ProductID = 0  # the product',
      '        self.What = 0',
      '        # free text',
      '        self.Comments = ""',
      '        self.Ok = False',
      '        self.Extra = vba.EMPTY',
      '',
      '',
      'def F(n):',
      '    result = 0',
      '    t = Tx()',
      '    t.ProductID = n',
      '    t.Comments = "x"',
      '    result = t.ProductID',
      '    return result',
      '',
    ].join('\n'))
    expect(r.notes).toEqual([])
  })

  it('a value that may be Null is converted to the field type, as VBA does on assignment', () => {
    const r = mod(`${TX}\nSub S(v)\n  Dim t As Tx\n  t.ProductID = v\n  t.Comments = v\nEnd Sub`)
    expect(body(r.source, 'S')).toEqual(['t = Tx()', 't.ProductID = vba.to_num(v, "long")', 't.Comments = vba.to_str(v)'])
  })

  it('a field of an Enum type and a negative constant are numbers', () => {
    const r = mod('Enum Kind\n  kA = 1\nEnd Enum\nConst cNew = -1\nType Tx\n  What As Kind\n  ID As Long\nEnd Type\nFunction F(t As Tx) As Boolean\n  F = t.What <= 0 Or t.ID = cNew\nEnd Function')
    expect(body(r.source, 'F')).toEqual(['result = False', 'result = (t.What <= 0) | (t.ID == cNew)', 'return result']) // `|`: VBA's Or reads both sides
  })

  it('a variable of an Enum type is a number', () => {
    const r = mod('Enum Kind\n  kA = 1\nEnd Enum\nFunction F() As Boolean\n  Dim k As Kind\n  F = (k = kA)\nEnd Function')
    expect(body(r.source, 'F')).toEqual(['result = False', 'k = 0', 'result = k == kA', 'return result'])
  })

  it('a Public Type of another module, with and without the module name', () => {
    const r = mod('Sub S()\n  Dim t As Tx\n  Dim u As Inv.Tx\n  t.ProductID = 1\n  t.Kind = kSale\n  u.Comments = "a"\nEnd Sub')
    expect(r.source).toContain('import Inv\n')
    expect(body(r.source, 'S')).toEqual(['t = Inv.Tx()', 'u = Inv.Tx()', 't.ProductID = 1', 't.Kind = Inv.kSale', 'u.Comments = "a"'])
    expect(r.notes).toEqual([])
  })

  it("another module's Public variable of a Type", () => {
    const r = mod('Function F() As Long\n  Inv.Current.ProductID = 2\n  F = Current.ProductID\nEnd Function')
    expect(body(r.source, 'F')).toEqual(['result = 0', 'Inv.Current.ProductID = 2', 'result = Inv.Current.ProductID', 'return result'])
  })

  it('passed to a procedure, the fields the procedure sets are seen by the caller', () => {
    const r = mod(`${TX}\nSub Fill(t As Tx)\n  t.ProductID = 5\nEnd Sub\nFunction G() As Long\n  Dim t As Tx\n  Fill t\n  G = t.ProductID\nEnd Function`)
    expect(body(r.source, 'Fill')).toEqual(['t.ProductID = 5'])
    expect(body(r.source, 'G')).toEqual(['result = 0', 't = Tx()', 'Fill(t)', 'result = t.ProductID', 'return result'])
    expect(r.notes).toEqual([])
  })

  it('assigning a Type copies it', () => {
    const r = mod(`${TX}\nSub S()\n  Dim a As Tx, b As Tx\n  a = b\nEnd Sub`)
    expect(r.source).toContain('import copy\n')
    expect(body(r.source, 'S')).toEqual(['a = Tx()', 'b = Tx()', 'a = copy.deepcopy(b)'])
  })

  it('a Type holding an object is not copied with certainty', () => {
    const r = mod('Type Box\n  Items As Collection\nEnd Type\nSub S()\n  Dim a As Box, b As Box\n  a = b\nEnd Sub')
    expect(body(r.source, 'S')).toEqual(['a = Box()', 'b = Box()', '# TODO VBA (line 6, approx): a = b'])
  })

  it('a Function that returns a Type', () => {
    const r = mod(`${TX}\nFunction Make() As Tx\n  Make.ProductID = 3\nEnd Function\nSub S()\n  Dim t As Tx\n  t = Make()\nEnd Sub`)
    expect(body(r.source, 'Make')).toEqual(['result = Tx()', 'result.ProductID = 3', 'return result'])
    expect(body(r.source, 'S')).toEqual(['t = Tx()', 't = Make()'])
  })

  it('arrays of a Type, a Type inside a Type, With', () => {
    const r = mod([
      TX, 'Type Order', '  Head As Tx', '  Lines(2) As Tx', '  Qty(3) As Long', 'End Type',
      'Sub S()', '  Dim a(2) As Tx', '  Dim o As Order', '  a(1).ProductID = 4', '  o.Head.Comments = "h"', '  o.Lines(0).ProductID = a(1).ProductID', '  o.Qty(1) = 7',
      '  With o.Head', '    .ProductID = 1', '  End With', 'End Sub',
    ].join('\n'))
    expect(r.source).toContain(['class Order:', '    def __init__(self):', '        self.Head = Tx()', '        self.Lines = [Tx() for _ in range(3)]', '        self.Qty = [0] * 4'].join('\n'))
    expect(body(r.source, 'S')).toEqual(['a = [Tx() for _ in range(3)]', 'o = Order()', 'a[1].ProductID = 4', 'o.Head.Comments = "h"', 'o.Lines[0].ProductID = a[1].ProductID', 'o.Qty[1] = 7',
      'w_head = o.Head', 'w_head.ProductID = 1'])
    expect(r.notes).toEqual([])
  })

  it('an unknown field is a TODO', () => {
    const r = mod(`${TX}\nSub S()\n  Dim t As Tx\n  t.Nope = 1\nEnd Sub`)
    expect(body(r.source, 'S')).toEqual(['t = Tx()', '# TODO VBA (line 7, unknownMember): t.Nope = 1'])
  })

  it('a Type whose field has no certain initial value stays a TODO', () => {
    const r = mod('Type Grid\n  Cells(1 To 3) As Long\nEnd Type\nSub S()\n  Dim g As Grid\n  g.Cells(1) = 2\nEnd Sub')
    expect(r.source).toContain('# TODO VBA (line 1, userType): Type Grid')
    expect(r.source).toContain('# TODO VBA (line 6, unknownMember): g.Cells(1) = 2')
  })

  it('a Private Type of a class module is a class of its own, before the class', () => {
    const r = mod(`Private Type Pt\n  X As Long\nEnd Type\nPrivate mP As Pt\nPublic Sub Move()\n  mP.X = mP.X + 1\nEnd Sub`, 'class', 'Shape')
    expect(r.source).toBe([
      '# Converted from VBA "Shape" by BaseCraft. Lines marked TODO need your attention.',
      'class Pt:',
      '    def __init__(self):',
      '        self.X = 0',
      '',
      '',
      'class Shape:',
      '    def __init__(self):',
      '        self.mP = Pt()',
      '',
      '    def Move(self):',
      '        self.mP.X = self.mP.X + 1',
      '',
    ].join('\n'))
  })
})

describe('omitted arguments', () => {
  const F = 'Function Edit(a As Long, Optional b, Optional c As Long = 2, Optional d) As Boolean\nEnd Function\n'
  it('the arguments after an omitted Optional one are passed by name', () => {
    const r = mod(`${F}Sub S()\n  If Edit(1, , 3) Then Edit 1, , , 4\n  Edit 1, , d:=5\nEnd Sub`)
    expect(body(r.source, 'S')).toEqual(['if Edit(1, c=3):', '    Edit(1, d=4)', 'Edit(1, d=5)'])
    expect(r.notes).toEqual([])
  })
  it('an omitted argument that is not Optional stays a TODO', () => {
    const r = mod(`${F}Sub S()\n  Edit , 2\nEnd Sub`)
    expect(body(r.source, 'S')).toEqual(['# TODO VBA (line 4, approx): Edit , 2', 'pass'])
  })
  it("another module's procedure", () => {
    const e: VbaEnv = { modules: new Map([['Tools', standardEntry(`Public ${F}`, 'Tools')!]]) }
    const r = convertVba('Sub S()\n  Edit 1, , 3\n  Tools.Edit 1, , , 4\n  Edit A:=1, D:=2\nEnd Sub', { kind: 'module', name: 'M', env: e })
    expect(body(r.source, 'S')).toEqual(['Tools.Edit(1, c=3)', 'Tools.Edit(1, d=4)', 'Tools.Edit(a=1, d=2)'])
  })
})
