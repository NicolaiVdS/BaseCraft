import { describe, expect, it } from 'vitest'
import { FORM_METHODS as FORM_METHODS_REEXPORT } from '../python/docmd-names'
import { CONTROL_METHODS, CONTROL_PROPS, FORM_METHODS, FORM_PROPS, RECORDSET_MEMBERS, vbaMember } from '../python/members'
import { convertVba } from './convert'
import { isValidPythonShape } from './emit'
import type { VbaEnv } from './symbols'

const env: VbaEnv = {
  modules: new Map([['Utils', { python: 'Utils', kind: 'module', publics: ['Helper'] }]]),
  form: { kind: 'form', controls: ['Customer', 'Total', 'cboCity', 'Sub1', 'Name'], fields: ['Customer', 'Amount', 'Note'] },
}
/** The lines inside the one def of the converted Sub (4 leading spaces removed). */
const body = (vba: string, kind: 'form' | 'module' = 'form', head = 'Private Sub Helper(x, y)', opt = ''): string[] => {
  const r = convertVba(`${opt}${head}\n${vba}\nEnd Sub`, { kind, name: 'M', env })
  const lines = r.source.split('\n')
  const at = lines.findIndex((l) => l.startsWith('def '))
  return lines.slice(at + 1, -1).map((l) => l.replace(/^ {4}/, ''))
}
const full = (vba: string, head: string): string => convertVba(`${head}\n${vba}\nEnd Sub`, { kind: 'form', name: 'M', env }).source

describe('members table', () => {
  it('vbaMember', () => {
    expect(['RecordSource', 'EOF', 'BOF', 'ForeColor', 'NoMatch', 'RecordsetClone', 'OrderByOn', 'ListIndex', 'MoveFirst', 'Value'].map(vbaMember)).toEqual([
      'record_source', 'eof', 'bof', 'fore_color', 'no_match', 'recordset_clone', 'order_by_on', 'list_index', 'move_first', 'value'])
  })
  it('lists', () => {
    expect(CONTROL_PROPS).toContain('list_count')
    expect(CONTROL_METHODS).toEqual(['requery', 'set_focus', 'column', 'selected'])
    expect(FORM_PROPS).toContain('recordset_clone')
    expect(FORM_METHODS).toContain('refresh')
    expect(FORM_METHODS_REEXPORT).toBe(FORM_METHODS)
    expect(RECORDSET_MEMBERS).toContain('find_first')
  })
})

describe('Me and controls', () => {
  it('Me!X, Me.X, Me("X"), Me.Controls("X") read the control value', () => {
    expect(body('x = Me!Total\nx = Me.Total\nx = Me("Total")\nx = Me.Controls("Total")')).toEqual([
      'x = me.Total.value', 'x = me.Total.value', 'x = me.Total.value', 'x = me.Total.value'])
  })
  it('a field that is not a control, a control that is also a field: never a TODO (Review Focus 3)', () => {
    expect(body('x = Me!Amount\nx = Me!Customer')).toEqual(['x = me.Amount.value', 'x = me.Customer.value'])
  })
  it('a name that Python hides, or that is not an identifier, is indexed', () => {
    expect(body('x = Me!Name\nMe![Order Date] = 1')).toEqual(['x = me["Name"].value', 'me["Order Date"].value = 1'])
  })
  it('a name given at run time', () => {
    expect(body('x = Me.Controls(y)')).toEqual(['x = me[y].value'])
  })
  it('assignment goes to the value, props map through the member table', () => {
    expect(body('Me!Total = 5\nMe.Total.Visible = False\nMe!Total.Value = Null\nMe.Total.ForeColor = 255\nMe.Total = 3')).toEqual([
      'me.Total.value = 5', 'me.Total.visible = False', 'me.Total.value = None', 'me.Total.fore_color = 255', 'me.Total.value = 3'])
  })
  it('Me.Form is me; form properties and methods', () => {
    expect(body('Me.RecordSource = "SELECT * FROM T WHERE a = " & x\nMe.Form.Requery\nMe.Refresh\nIf Me.Dirty Then Me.Caption = "x"')).toEqual([
      'me.record_source = f"SELECT * FROM T WHERE a = {vba.s(x)}"', 'me.requery()', 'me.refresh()', 'if me.dirty:', '    me.caption = "x"'])
  })
  it('Me.RecordSource = "SELECT…" from the brief', () => {
    expect(body('Me.RecordSource = "SELECT * FROM T"')).toEqual(['me.record_source = "SELECT * FROM T"'])
  })
  it('control methods and list members', () => {
    expect(body('Me.cboCity.Requery\nMe!cboCity.SetFocus\nx = Me.cboCity.Column(1)\nx = Me.cboCity.ListCount\nMe.cboCity.RowSource = "SELECT 1"')).toEqual([
      'me.cboCity.requery()', 'me.cboCity.set_focus()', 'x = me.cboCity.column(1)', 'x = me.cboCity.list_count', 'me.cboCity.row_source = "SELECT 1"'])
  })
  it('a bare control name in a form module', () => {
    expect(body('x = Total\nTotal.Visible = False')).toEqual(['x = me.Total.value', 'me.Total.visible = False'])
  })
  it('a member outside the tables is a TODO unknownMember, never code that raises', () => {
    expect(body('Me.Total.Tag = "a"\nMe.Total.Undo\nx = Me.Total.SelStart\nMe.Section(0).Visible = False')).toEqual([
      '# TODO VBA (line 2, unknownMember): Me.Total.Tag = "a"', '# TODO VBA (line 3, unknownMember): Me.Total.Undo',
      '# TODO VBA (line 4, unknownMember): x = Me.Total.SelStart', '# TODO VBA (line 5, unknownMember): Me.Section(0).Visible = False', 'pass'])
  })
  it('.Text is the text the box holds: me.Total.text', () => {
    expect(body('x = Me.Total.Text')).toEqual(['x = me.Total.text'])
  })
  it('With on a control keeps the control, not its value', () => {
    expect(body('With Me!Total\n .Visible = False\n .Value = 3\nEnd With')).toEqual(['w_total = me.Total', 'w_total.visible = False', 'w_total.value = 3'])
  })
  it('Set to a control keeps the control', () => {
    expect(body('Dim c As Control\nSet c = Me!Total\nc.Visible = False\nc.Value = 1')).toEqual(['c = None', 'c = me.Total', 'c.visible = False', 'c.value = 1'])
  })
})

describe('Forms', () => {
  it('Forms!F!C, Forms("F")("C"), Forms!F.Form!C', () => {
    expect(body('x = Forms!Orders!Total\nx = Forms("Orders")("Total")\nx = Forms!Orders.Form!Total\nForms![Order Form]!Total = 1\nForms!Orders!Total.Visible = False')).toEqual([
      'x = forms.Orders.Total.value', 'x = forms.Orders.Total.value', 'x = forms.Orders.Total.value', 'forms["Order Form"].Total.value = 1',
      'forms.Orders.Total.visible = False'])
  })
  it('in a standard module there is no env.form, Forms still maps', () => {
    expect(body('x = Forms!Orders!Total\nForms("Orders").Requery', 'module', 'Sub T()')).toEqual(['x = forms.Orders.Total.value', 'forms.Orders.requery()'])
  })
  it('a form held in a variable', () => {
    expect(body('Dim f As Form\nSet f = Forms!Orders\nf.Caption = "a"\nx = f!Total')).toEqual(['f = None', 'f = forms.Orders', 'f.caption = "a"', 'x = f.Total.value'])
  })
})

describe('DoCmd', () => {
  it('OpenForm with the catalog order and keyword names, constants mapped, defaults left out', () => {
    expect(body('DoCmd.OpenForm "Orders"\nDoCmd.OpenForm "Orders", acNormal, , "ID = " & x, acFormEdit, acDialog\nDoCmd.OpenForm FormName:="O", View:=acFormDS')).toEqual([
      'docmd.open_form(form_name="Orders")',
      'docmd.open_form(form_name="Orders", where_condition=f"ID = {vba.s(x)}", data_mode="edit", window_mode="dialog")',
      'docmd.open_form(form_name="O", view="datasheet")'])
  })
  it('numbers work as the constants', () => {
    expect(body('DoCmd.OpenForm "O", 3\nDoCmd.GoToRecord , , 5')).toEqual(['docmd.open_form(form_name="O", view="datasheet")', 'docmd.go_to_record(record="new")'])
  })
  it('OpenReport, Close, GoToRecord, FindRecord, SetWarnings, Requery, Beep', () => {
    expect(body('DoCmd.OpenReport "R", acViewPreview, , "a=1"\nDoCmd.OpenReport "R", acViewNormal\nDoCmd.Close acForm, "F", acSaveNo\nDoCmd.Close\n'
      + 'DoCmd.GoToRecord acForm, "F", acLast\nDoCmd.FindRecord "x", acEntire, True, acSearchAll, , acCurrent, True\nDoCmd.SetWarnings False\nDoCmd.Requery "C"\nDoCmd.Beep')).toEqual([
      'docmd.open_report(report_name="R", where_condition="a=1")', 'docmd.open_report(report_name="R", view="print")',
      'docmd.close(object_type="form", object_name="F")', 'docmd.close()', 'docmd.go_to_record(object_type="form", object_name="F", record="last")',
      'docmd.find_record(find_what="x", match_case=True, only_current_field=True, find_first=True)', 'docmd.set_warnings(warnings_on=False)',
      'docmd.requery(control_name="C")', 'docmd.beep()'])
  })
  it('RunSQL is db.execute, RunMacro and CancelEvent', () => {
    expect(body('DoCmd.RunSQL "DELETE FROM T"\nDoCmd.RunMacro "M"\nDoCmd.CancelEvent')).toEqual(['db.execute("DELETE FROM T")', 'docmd.run_macro("M")', 'docmd.cancel_event()'])
  })
  it('something BaseCraft cannot carry is a TODO, not a dropped argument', () => {
    expect(body('DoCmd.OpenForm "F", , , , , , "args"\nDoCmd.OpenForm "F", x\nDoCmd.Close acForm, "F", acSaveYes\nDoCmd.TransferSpreadsheet 0, 8, "T", "f.xlsx"')).toEqual([
      '# TODO VBA (line 2, approx): DoCmd.OpenForm "F", , , , , , "args"', '# TODO VBA (line 3, approx): DoCmd.OpenForm "F", x',
      '# TODO VBA (line 4, approx): DoCmd.Close acForm, "F", acSaveYes', '# TODO VBA (line 5, approx): DoCmd.TransferSpreadsheet 0, 8, "T", "f.xlsx"', 'pass'])
  })
  it('OutputTo and SendObject use the catalog actions', () => {
    expect(body('DoCmd.OutputTo acOutputQuery, "Q", acFormatXLSX, "c:\\a.xlsx"\nDoCmd.SendObject acSendReport, "R", acFormatPDF, "a@b.c", , , "S"')).toEqual([
      'docmd.export_with_formatting(object_type="query", object_name="Q", output_file="c:\\\\a.xlsx")',
      'docmd.e_mail_database_object(object_name="R", to="a@b.c", subject="S")'])
  })
})

describe('CurrentDb and recordsets', () => {
  it('Execute, OpenRecordset, the cursor and fields', () => {
    expect(body('Dim rs As DAO.Recordset\nCurrentDb.Execute "DELETE FROM T", dbFailOnError\nSet rs = CurrentDb.OpenRecordset("SELECT * FROM T", dbOpenSnapshot)\n'
      + 'Do While Not rs.EOF\n x = rs!Name\n y = rs("Amount")\n z = rs.Fields("Note")\n rs.MoveNext\nLoop\nrs.Close\nSet rs = Nothing')).toEqual([
      'rs = None', 'db.execute("DELETE FROM T")', 'rs = db.open_recordset("SELECT * FROM T", type=\'snapshot\')', 'while not rs.eof:', '    x = rs["Name"]', '    y = rs["Amount"]',
      '    z = rs["Note"]', '    rs.move_next()', 'rs.close()', 'rs = None'])
  })
  it('edit cycle and find', () => {
    expect(body('Dim rs As Recordset\nSet rs = Me.RecordsetClone\nrs.FindFirst "ID = " & 3\nIf Not rs.NoMatch Then\n rs.Edit\n rs!Amount = 4\n rs.Update\n rs.Bookmark = rs.Bookmark\nEnd If\nx = rs.RecordCount')).toEqual([
      'rs = None', 'rs = me.recordset_clone', 'rs.find_first(f"ID = {vba.s(3)}")', 'if not rs.no_match:', '    rs.edit()', '    rs["Amount"] = 4', '    rs.update()',
      '    rs.bookmark = rs.bookmark', 'x = rs.record_count'])
  })
  it('a Database variable, With on a recordset', () => {
    expect(body('Dim db As DAO.Database\nSet db = CurrentDb\ndb.Execute "x"\nWith db.OpenRecordset("T")\n .AddNew\n !Amount = 1\n .Update\n .Close\nEnd With\nSet db = Nothing')).toEqual([
      'db_ = None', 'db_ = db', 'db_.execute("x", fail_on_error=False)', 'w_obj = db_.open_recordset("T")', 'w_obj.add_new()', 'w_obj["Amount"] = 1',
      'w_obj.update()', 'w_obj.close()', 'db_ = None'])
  })
  it('an index that is not a name is a TODO', () => {
    expect(body('Dim rs As Recordset\nx = rs.Fields(0)')).toEqual(['rs = None', '# TODO VBA (line 3, approx): x = rs.Fields(0)'])
  })
})

describe('MsgBox and InputBox', () => {
  it('the brief example', () => {
    expect(body('If MsgBox("Sure?", vbYesNo) = vbYes Then x = 1')).toEqual(["if msgbox(\"Sure?\", buttons='yes_no') == 'yes':", '    x = 1'])
  })
  it('statement, buttons plus icon, title, every answer', () => {
    expect(body('MsgBox "Hi"\nMsgBox "Hi", vbExclamation, "T"\nr = MsgBox("Q?", vbYesNoCancel + vbQuestion, "T")\nSelect Case r\nCase vbYes\n x = 1\nCase vbCancel\n x = 2\nEnd Select')).toEqual([
      'msgbox("Hi")', "msgbox(\"Hi\", title=\"T\", icon='warning')", "r = msgbox(\"Q?\", buttons='yes_no_cancel', title=\"T\", icon='question')",
      "if vba.true(vba.eq(r, 'yes', binary=True)):", '    x = 1', "elif vba.true(vba.eq(r, 'cancel', binary=True)):", '    x = 2'])
  })
  it('a button that is not a constant is not guessed', () => {
    expect(body('MsgBox "x", b\nMsgBox "x", vbYesNo + vbDefaultButton4')).toEqual([
      '# TODO VBA (line 2, approx): MsgBox "x", b', '# TODO VBA (line 3, approx): MsgBox "x", vbYesNo + vbDefaultButton4', 'pass'])
  })
  it('a number is turned into text', () => {
    expect(body('MsgBox Me!Total & " EUR"\nMsgBox Me!Total')).toEqual(['msgbox(f"{vba.s(me.Total.value)} EUR")', 'msgbox(vba.s(me.Total.value))'])
  })
  it('answers compare with == whatever Option Compare says', () => {
    expect(body('If MsgBox("a", vbYesNo) = vbNo Then Exit Sub', 'form', 'Private Sub cmd_Click()', 'Option Compare Database\n')).toEqual([
      "if msgbox(\"a\", buttons='yes_no') == 'no':", '    return'])
  })
  it('InputBox: Cancel gives an empty text as in VBA', () => {
    expect(body('s = InputBox("Name?", "T", "d")')).toEqual(['s = (inputbox("Name?", title="T", default="d") or "")'])
  })
})

describe('event arguments', () => {
  it('Cancel is dropped from the signature and Cancel = True cancels', () => {
    const vba = 'If Me.Dirty Then Cancel = True\nCancel = False\nCancel = (Me!Total > 3)\nExit Sub'
    expect(full(vba, 'Private Sub Form_BeforeUpdate(Cancel As Integer)')).toContain('def Form_BeforeUpdate():')
    expect(body(vba, 'form', 'Private Sub Form_BeforeUpdate(Cancel As Integer)')).toEqual([
      'if me.dirty:', '    docmd.cancel_event()', 'if vba.true(vba.gt(me.Total.value, 3)):', '    docmd.cancel_event()', 'return'])
  })
  it('the arguments BaseCraft gives are read from event, by their place; a key cannot be changed', () => {
    const src = full('If KeyCode = vbKeyReturn And Shift = acShiftMask Then x = 1\nKeyCode = 0', 'Private Sub Total_KeyDown(KeyCode As Integer, Shift As Integer)')
    expect(src).toContain('def Total_KeyDown():')
    expect(src).toContain('event.key_code == 13')
    expect(src).toContain('event.shift == 1')
    expect(src).toContain('# TODO VBA (line 3, eventArg): KeyCode = 0')
    expect(body('x = Texte\nRep = acDataErrAdded', 'form', 'Private Sub Total_NotInList(Texte As String, Rep As Integer)')).toEqual(['x = event.new_data', 'event.response = 2'])
  })
  it('Response of Before Del Confirm, Status of After Del Confirm', () => {
    expect(body('If Me!Total > 3 Then Cancel = True\nResponse = acDataErrContinue', 'form', 'Private Sub Form_BeforeDelConfirm(Cancel As Integer, Response As Integer)')).toEqual([
      'if vba.true(vba.gt(me.Total.value, 3)):', '    docmd.cancel_event()', 'event.response = 0'])
    expect(body('If Status = acDeleteOK Then x = 1', 'form', 'Private Sub Form_AfterDelConfirm(Status As Integer)')).toEqual(['if event.status == 0:', '    x = 1'])
  })
  it('the arguments of the other events: dropped, their uses are TODO eventArg', () => {
    const src = full('x = Button\ny = Shift', 'Private Sub Total_MouseDown(Button As Integer, Shift As Integer, X As Single, Y As Single)')
    expect(src).toContain('def Total_MouseDown():')
    expect(src).toContain('# TODO VBA (line 2, eventArg): x = Button')
    expect(src).toContain('# TODO VBA (line 3, eventArg): y = Shift')
  })
  it('a Sub whose name is not an event keeps its parameters', () => {
    expect(full('x = Cancel', 'Private Sub Helper_Do(Cancel As Integer)')).toContain('def Helper_Do(Cancel):')
  })
})

describe('out of scope objects', () => {
  it('each gives its reason', () => {
    expect(body('Set o = CreateObject("Excel.Application")\nSet w = New Word.Application\nx = Shell("calc")\nx = Environ("PATH")\nKill "a.txt"\nx = Dir("*.*")\nMkDir "d"\n'
      + 'Open "a.txt" For Input As #1\nSet f = CreateObject("Scripting.FileSystemObject")\nf.GetFile "x"\no.Visible = True')).toEqual([
      '# TODO VBA (line 2, createObject): Set o = CreateObject("Excel.Application")', '# TODO VBA (line 3, office): Set w = New Word.Application',
      '# TODO VBA (line 4, shell): x = Shell("calc")', '# TODO VBA (line 5, shell): x = Environ("PATH")', '# TODO VBA (line 6, files): Kill "a.txt"',
      '# TODO VBA (line 7, files): x = Dir("*.*")', '# TODO VBA (line 8, files): MkDir "d"', '# TODO VBA (line 9, files): Open "a.txt" For Input As #1',
      '# TODO VBA (line 10, createObject): Set f = CreateObject("Scripting.FileSystemObject")', '# TODO VBA (line 11, files): f.GetFile "x"',
      '# TODO VBA (line 12, office): o.Visible = True', 'pass'])
  })
  it('a converted body is valid Python in shape, with no note', () => {
    const r = convertVba('Private Sub cmd_Click()\nDoCmd.OpenForm "F", , , "a=" & Me!Total\nMe.cboCity.Requery\nEnd Sub', { kind: 'form', name: 'M', env })
    expect(isValidPythonShape(r.source.split('\n'))).toBe(true)
    expect(r.notes).toEqual([])
  })
})

describe('what Python now has: transactions, find, clone, types (python-09)', () => {
  it('a workspace\'s transactions (DBEngine, Workspaces(0), a Workspace variable)', () => {
    expect(body('Dim ws As DAO.Workspace\nSet ws = DBEngine.Workspaces(0)\nws.BeginTrans\nCurrentDb.Execute "DELETE FROM T", dbFailOnError\nws.CommitTrans\nws.BeginTrans\nws.Rollback\nDBEngine.BeginTrans\nDBEngine.CommitTrans dbForceOSFlush')).toEqual([
      'ws = None', 'ws = db', 'ws.begin_trans()', 'db.execute("DELETE FROM T")', 'ws.commit_trans()', 'ws.begin_trans()', 'ws.rollback()', 'db.begin_trans()', 'db.commit_trans()'])
  })
  it('Find first / next / previous / last, Move, Seek, Clone, Filter and Sort with OpenRecordset', () => {
    expect(body('Dim rs As DAO.Recordset, r2 As DAO.Recordset\nSet rs = CurrentDb.OpenRecordset("T", dbOpenTable)\nrs.Index = "PrimaryKey"\nrs.Seek "=", 4\nIf rs.NoMatch Then Exit Sub\nrs.FindNext "A = 1"\nrs.FindPrevious "A = 1"\nrs.FindLast "A = 1"\nrs.Move 3\nSet r2 = rs.Clone\nrs.Filter = "A > 1"\nrs.Sort = "A DESC"\nSet r2 = rs.OpenRecordset\nx = rs.AbsolutePosition\nrs.Bookmark = rs.LastModified')).toEqual([
      'rs = None', 'r2 = None', 'rs = db.open_recordset("T", type=\'table\')', 'rs.index = "PrimaryKey"', 'rs.seek("=", 4)', 'if rs.no_match:', '    return', 'rs.find_next("A = 1")', 'rs.find_previous("A = 1")',
      'rs.find_last("A = 1")', 'rs.move(3)', 'r2 = rs.clone()', 'rs.filter = "A > 1"', 'rs.sort = "A DESC"', 'r2 = rs.open_recordset()', 'x = rs.absolute_position', 'rs.bookmark = rs.last_modified'])
  })
  it('Execute without dbFailOnError skips the failing records, as DAO; RecordsAffected', () => {
    expect(body('CurrentDb.Execute "UPDATE T SET A = 1"\nx = CurrentDb.RecordsAffected')).toEqual(['db.execute("UPDATE T SET A = 1", fail_on_error=False)', 'x = db.records_affected'])
  })
})
