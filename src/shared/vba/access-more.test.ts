import { describe, expect, it } from 'vitest'
import { convertVba } from './convert'
import { standardEntry } from './env'
import type { VbaEnv } from './symbols'

const WRAP = [
  'VERSION 1.0 CLASS', 'Private m_rs As DAO.Recordset2',
  'Public Property Get Recordset() As DAO.Recordset2', '  Set Recordset = m_rs', 'End Property',
  'Public Function Copy(rs As DAO.Recordset) As DAO.Recordset', 'End Function',
  'Public Function Add(a, Optional b, Optional c) As Long', 'End Function',
].join('\n')
const env: VbaEnv = { modules: new Map([['Wrap', standardEntry(WRAP, 'Wrap')!]]) }
const formEnv = (fields: string[]): VbaEnv => ({ ...env, form: { kind: 'form', controls: ['Customer ID', 'Total', 'Sub1'], fields } })
/** Body lines of the procedure `name` of a converted module. */
const body = (text: string, name = 'S', o: { kind?: 'module' | 'form'; env?: VbaEnv } = {}): string[] => {
  const l = convertVba(text, { kind: o.kind ?? 'module', name: 'M', env: o.env ?? env }).source.split('\n')
  const at = l.findIndex((x) => x.startsWith(`def ${name}(`))
  const end = l.findIndex((x, i) => i > at && x !== '' && !x.startsWith(' '))
  return l.slice(at + 1, end < 0 ? undefined : end).filter((x) => x !== '').map((x) => x.replace(/^ {4}/, ''))
}
const sub = (vba: string, o: { kind?: 'module' | 'form'; env?: VbaEnv } = {}): string[] => body(`Sub S()\n${vba}\nEnd Sub`, 'S', o)

describe('a recordset behind a class member or a Function', () => {
  it('With on a property typed DAO.Recordset: its members are the recordset members', () => {
    expect(body([
      'Function F() As Long', '  Dim w As New Wrap', '  With w.Recordset', '    If Not .EOF Then', '      .Edit', '      ![Status ID] = 2', '      .Update', '      F = ![Order ID]', '    End If', '  End With',
      '  F = w.Recordset.RecordCount', 'End Function',
    ].join('\n'), 'F')).toEqual([
      'result = 0', 'w = Wrap.Wrap()', 'w_recordset = w.Recordset', 'if not w_recordset.eof:', '    w_recordset.edit()', '    w_recordset["Status ID"] = 2', '    w_recordset.update()',
      '    result = vba.to_num(w_recordset["Order ID"], "long")', 'result = w.Recordset.record_count', 'return result',
    ])
  })
  it('a method and a Function of the module that return a recordset', () => {
    expect(body([
      'Function Open1() As DAO.Recordset', '  Set Open1 = CurrentDb.OpenRecordset("T")', 'End Function',
      'Sub S()', '  Dim w As New Wrap', '  With w.Copy(Open1())', '    .MoveNext', '  End With', '  Open1().MoveFirst', 'End Sub',
    ].join('\n'))).toEqual(['w = Wrap.Wrap()', 'w_obj = w.Copy(Open1())', 'w_obj.move_next()', 'Open1().move_first()'])
  })
  it('a method called with an omitted Optional argument', () => {
    expect(sub('Dim w As New Wrap\nw.Add 1, , 3\nx = w.Add(1, c:=2)')).toEqual(['w = Wrap.Wrap()', 'w.Add(1, c=3)', 'x = w.Add(1, c=2)'])
  })
})

describe('TempVars', () => {
  it('read, set, Add, Remove, RemoveAll', () => {
    expect(sub('TempVars.Add "Year", 2020\nTempVars!Quarter = 1\nx = TempVars![Group By] & TempVars("Year")\ny = TempVars.Item("Year").Value\nIf IsNull(TempVars!Month) Then TempVars.Remove "Year"\nTempVars.RemoveAll')).toEqual([
      'tempvars["Year"] = 2020', 'tempvars["Quarter"] = 1', 'x = f"{vba.s(tempvars["Group By"])}{vba.s(tempvars["Year"])}"', 'y = tempvars["Year"]',
      'if vba.IsNull(tempvars["Month"]):', '    del tempvars["Year"]', 'tempvars.clear()',
    ])
  })
})

describe('Me in a form module', () => {
  it("a name written with `_` where the control's name has another character", () => {
    expect(sub('Me.Customer_ID.SetFocus\nMe.Customer_ID.Locked = True\nx = Me.Customer_ID\ny = Customer_ID\nCustomer_ID = 4', { kind: 'form', env: formEnv([]) })).toEqual([
      'me["Customer ID"].set_focus()', 'me["Customer ID"].locked = True', 'x = me["Customer ID"].value', 'y = me["Customer ID"].value', 'me["Customer ID"].value = 4',
    ])
  })
  it('a name that is no control: a field of the record source, when its fields are not known', () => {
    expect(sub('x = Me.IDClient\nMe.IDClient = 3\na = Me.Some_Thing\nb = Me.AllowEdits\nMe.Painting = False', { kind: 'form', env: formEnv([]) })).toEqual([
      'x = me.IDClient.value', 'me.IDClient.value = 3', '# TODO VBA (line 4, unknownMember): a = Me.Some_Thing', '# TODO VBA (line 5, unknownMember): b = Me.AllowEdits',
      '# TODO VBA (line 6, unknownMember): Me.Painting = False',
    ])
  })
  it('a name that is no control and no field of the known record source stays a TODO', () => {
    expect(sub('x = Me.IDClient\ny = Me.Amount_Due', { kind: 'form', env: formEnv(['Amount Due']) })).toEqual(['# TODO VBA (line 2, unknownMember): x = Me.IDClient', 'y = me["Amount Due"].value'])
  })
  it("the module's own procedures and properties through Me, Me.Undo", () => {
    expect(body([
      'Public Function Calc(n As Long) As Long', 'End Function', 'Property Get Mode() As String', 'End Property', 'Sub DoIt()', 'End Sub',
      'Sub S()', '  Me.DoIt', '  x = Me.Calc(2)', '  y = Me.Mode', '  Me.Undo', 'End Sub',
    ].join('\n'), 'S', { kind: 'form', env: formEnv([]) })).toEqual(['DoIt()', 'x = Calc(2)', 'y = get_mode()', 'me.undo_record()'])
  })
  it('Screen.ActiveForm and Screen.ActiveControl', () => {
    expect(sub('Dim f As Form\nSet f = Screen.ActiveForm\nf.Requery\nx = Screen.ActiveControl.Value\nScreen.ActiveForm.Total = 1')).toEqual([
      'f = None', 'f = screen.active_form', 'f.requery()', 'x = screen.active_control.value', 'screen.active_form.Total.value = 1',
    ])
  })
})

describe('constants and small statements', () => {
  it('DAO, compare and Access command constants are their numbers', () => {
    const src = 'Function O(Optional t As Long = dbOpenDynaset) As Long\nEnd Function\nSub S()\n  x = StrComp("a", "b", vbBinaryCompare)\n  y = O(dbOpenSnapshot) + acCmdSaveRecord\n  z = acNewRec\nEnd Sub'
    expect(convertVba(src, { kind: 'module', name: 'M', env }).source).toContain('def O(t=2):')
    expect(body(src)).toEqual(['x = vba.StrComp("a", "b", 0)', 'y = O(4) + 97', 'z = 5'])
  })
  it('Beep, Debug.Print', () => {
    expect(sub('Dim n As Long\nBeep\nDebug.Print "a" & n\nDebug.Print n')).toEqual(['n = 0', 'docmd.beep()', 'print(f"a{vba.s(n)}")', 'print(vba.s(n))'])
  })
  it('Quit and Application.Quit stay a TODO: they would close BaseCraft on the word of checks that may not be converted', () => {
    expect(sub('Dim ok As Boolean\nIf Not ok Then Quit\nApplication.Quit')).toEqual([
      'ok = False', 'if not ok:', '    # TODO VBA (line 3, unknownName): If Not ok Then Quit', '    pass', '# TODO VBA (line 4, unknownMember): Application.Quit',
    ])
  })
  it('Split, Join, UBound, LBound, InStrRev, Asc, Chr, Array', () => {
    expect(sub('Dim txt As String\na = Split(txt, ";")\nFor i = LBound(a) To UBound(a)\nNext\nt = Join(a, Chr(10))\nn = InStrRev(t, "x") + Asc(t)\nb = Array(1, "x")')).toEqual([
      'txt = ""', 'a = vba.Split(txt, ";")', 'for i in range(vba.LBound(a), vba.UBound(a) + 1):', '    pass', 't = vba.Join(a, vba.Chr(10))', 'n = vba.InStrRev(t, "x") + vba.Asc(t)', 'b = vba.Array(1, "x")',
    ])
  })
  it('ReDim Preserve of a one-dimension array keeps its elements', () => {
    expect(sub('Dim a() As String\nReDim Preserve a(UBound(a) + 1)\nReDim Preserve a(3)')).toEqual(['a = []', 'a = vba.preserve(a, vba.UBound(a) + 1 + 1, "")', 'a = vba.preserve(a, 4, "")'])
  })
})

describe('Me.Parent', () => {
  it('the controls, fields and methods of the form that holds the subform', () => {
    expect(sub('Me.Parent.Total.Requery\nx = Me.Parent.Form.IDClient\nMe.Parent!Note = "a"\nMe.Parent.Requery\nSet f = Me.Parent\nf.Refresh\ny = Me.Parent.Parent.Total', { kind: 'form', env: formEnv([]) })).toEqual([
      'me.parent.Total.requery()', 'x = me.parent.IDClient.value', 'me.parent.Note.value = "a"', 'me.parent.requery()', 'f = me.parent', 'f.refresh()', 'y = me.parent.parent.Total.value',
    ])
  })
  it('a member of Access forms BaseCraft does not have stays a TODO behind Parent too', () => {
    expect(sub('Me.Parent.AllowEdits = False', { kind: 'form', env: formEnv([]) })).toEqual(['# TODO VBA (line 2, unknownMember): Me.Parent.AllowEdits = False', 'pass'])
  })
})

describe('QueryDefs and their parameters', () => {
  it('a saved query opened with the values of its parameters', () => {
    expect(sub([
      'Dim qdf As DAO.QueryDef', 'Dim rst As DAO.Recordset', 'Set qdf = CurrentDb.QueryDefs("rVentes")',
      'With qdf', '  .Parameters("xAnnee") = 2020', '  .Parameters!xMois = 3', 'End With', 'qdf!xJour = 1', 'qdf.Parameters("xNom").Value = "a"',
      'Set rst = qdf.OpenRecordset()', 'x = rst!Total', 'n = qdf.Name', 'qdf.Close', 'Set qdf = Nothing',
    ].join('\n'))).toEqual([
      'qdf = None', 'rst = None', 'qdf = db.query_def("rVentes")', 'qdf.parameters["xAnnee"] = 2020', 'qdf.parameters["xMois"] = 3', 'qdf.parameters["xJour"] = 1', 'qdf.parameters["xNom"] = "a"',
      'rst = qdf.open_recordset()', 'x = rst["Total"]', 'n = qdf.name', 'qdf = None',
    ])
  })
  it('without a variable, and through a Database variable', () => {
    expect(sub('Dim d As DAO.Database\nSet d = CurrentDb\nSet r1 = CurrentDb.QueryDefs("q").OpenRecordset(dbOpenSnapshot)\nSet q2 = d.QueryDefs("q2")\nq2.Parameters("p") = 1\nSet r2 = q2.OpenRecordset')).toEqual([
      'd = None', 'd = db', 'r1 = db.query_def("q").open_recordset()', 'q2 = d.query_def("q2")', 'q2.parameters["p"] = 1', 'r2 = q2.open_recordset()',
    ])
  })
  it('what a query definition does not carry stays a TODO', () => {
    expect(sub('Dim qdf As DAO.QueryDef\nSet qdf = CurrentDb.QueryDefs("q")\nqdf.SQL = "SELECT 1"\nqdf.Parameters(0) = 1\nqdf.Execute\nSet q3 = CurrentDb.QueryDefs(2)')).toEqual([
      'qdf = None', 'qdf = db.query_def("q")', '# TODO VBA (line 4, unknownMember): qdf.SQL = "SELECT 1"', '# TODO VBA (line 5, approx): qdf.Parameters(0) = 1',
      '# TODO VBA (line 6, unknownMember): qdf.Execute', '# TODO VBA (line 7, approx): Set q3 = CurrentDb.QueryDefs(2)',
    ])
  })
})

describe('a procedure of another form', () => {
  const e: VbaEnv = { ...formEnv([]), modules: new Map([...env.modules, ['Form_Fiche', { python: 'Form_Fiche', kind: 'form', publics: ['Recalcule', 'Total2'] }],
    ['Report_Etat', { python: 'Report_Etat', kind: 'report', publics: ['Imprime'] }]]) }
  it('is no control: Me.Parent.MyProc and Forms!F.MyProc run it through the form (`me` is that form in it), spelled as it is declared', () => {
    expect(sub('Me.Parent.Recalcule\nMe.Parent.recalcule 1, x\nCall Forms!Fiche.Recalcule(2)\nx = Me.Parent.Total2\ny = Forms!Fiche.Total2(1)\nz = Me.Parent.Total', { kind: 'form', env: e })).toEqual([
      'me.parent.Recalcule()', 'me.parent.Recalcule(1, x)', 'forms.Fiche.Recalcule(2)', 'x = me.parent.Total2()', 'y = forms.Fiche.Total2(1)', 'z = me.parent.Total.value',
    ])
  })
  it('stays a TODO with an argument by name, when given a value, and for a procedure of a report', () => {
    expect(sub('Me.Parent.Recalcule n:=1\nMe.Parent.Total2 = 1\nMe.Parent.Imprime', { kind: 'form', env: e })).toEqual([
      '# TODO VBA (line 2, approx): Me.Parent.Recalcule n:=1', '# TODO VBA (line 3, approx): Me.Parent.Total2 = 1', '# TODO VBA (line 4, unknownMember): Me.Parent.Imprime', 'pass',
    ])
  })
})
