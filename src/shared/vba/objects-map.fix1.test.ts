import { describe, expect, it } from 'vitest'
import { convertMacro } from '../macro/to-python'
import { convertVba } from './convert'
import type { VbaEnv } from './symbols'

const env: VbaEnv = { modules: new Map(), form: { kind: 'form', controls: ['Total', 'Sub1'], fields: [] } }
const full = (vba: string, head = 'Private Sub Helper(x, y)'): string => convertVba(`${head}\n${vba}\nEnd Sub`, { kind: 'form', name: 'M', env }).source
const body = (vba: string, head?: string): string[] => {
  const lines = full(vba, head).split('\n')
  return lines.slice(lines.findIndex((l) => l.startsWith('def ')) + 1, -1).map((l) => l.replace(/^ {4}/, ''))
}

describe('Task 6 fix round 1', () => {
  it('1: yes/no arguments take True/False, bool expressions, numbers; else a TODO', () => {
    expect(body('DoCmd.SetWarnings 0\nDoCmd.SetWarnings -1\nDoCmd.SetWarnings (1 = 1)\nDoCmd.SetWarnings x\nDoCmd.FindRecord "a", , 1, , , , 0')).toEqual([
      'docmd.set_warnings(warnings_on=False)', 'docmd.set_warnings(warnings_on=True)', 'docmd.set_warnings(warnings_on=1 == 1)',
      '# TODO VBA (line 5, approx): DoCmd.SetWarnings x', 'docmd.find_record(find_what="a", match_case=True, find_first=False)'])
  })
  it('2: omitted arguments whose Access default differs from the catalog default', () => {
    expect(body('DoCmd.OpenReport "R"\nDoCmd.OpenReport "R", , , "a=1"\nDoCmd.GoToRecord\nDoCmd.SetWarnings\nDoCmd.OpenQuery "Q"\nDoCmd.OpenTable "T"')).toEqual([
      'docmd.open_report(report_name="R", view="print")', 'docmd.open_report(report_name="R", view="print", where_condition="a=1")',
      'docmd.go_to_record(record="goTo")', 'docmd.set_warnings(warnings_on=True)', 'docmd.open_query(query_name="Q", data_mode="edit")',
      'docmd.open_table(table_name="T", data_mode="edit")'])
  })
  it('2: OutputTo / SendObject without the object type or format are not guessed', () => {
    expect(body('DoCmd.OutputTo , "Q"\nDoCmd.SendObject acSendReport, "R"')).toEqual([
      '# TODO VBA (line 2, approx): DoCmd.OutputTo , "Q"', '# TODO VBA (line 3, approx): DoCmd.SendObject acSendReport, "R"', 'pass'])
  })
  it('3: a text variable that may be empty means none', () => {
    expect(body('DoCmd.OpenForm "F", , , x\nDoCmd.OpenReport "R", acViewPreview, , "a=" & x\nDoCmd.Close acForm, y\nDoCmd.OpenForm "F", , , ""\nDoCmd.Requery y')).toEqual([
      'docmd.open_form(form_name="F", where_condition=(vba.s(x)) or None)',
      'docmd.open_report(report_name="R", where_condition=f"a={vba.s(x)}")', 'docmd.close(object_type="form", object_name=(vba.s(y)) or None)',
      'docmd.open_form(form_name="F")', 'docmd.requery(control_name=(vba.s(y)) or None)'])
  })
  it('4: a MsgBox answer compared with its number', () => {
    expect(body('If MsgBox("a", vbYesNo) = 6 Then x = 1\nr = MsgBox("a", vbYesNo)\nIf r = 7 Then x = 2\nIf 6 = r Then x = 3\nIf r = 9 Then x = 4\nSelect Case r\nCase 6\n x = 5\nEnd Select')).toEqual([
      "if msgbox(\"a\", buttons='yes_no') == 'yes':", '    x = 1', "r = msgbox(\"a\", buttons='yes_no')", "if vba.true(vba.eq(r, 'no', binary=True)):", '    x = 2',
      "if vba.true(vba.eq('yes', r, binary=True)):", '    x = 3', '# TODO VBA (line 6, approx): If r = 9 Then x = 4',
      "if vba.true(vba.eq(r, 'yes', binary=True)):", '    x = 5'])
  })
  it('5: every catalog action with a DoCmd method, RunCommand through the catalog', () => {
    expect(body('DoCmd.DeleteRecord\nDoCmd.CloseDatabase\nDoCmd.RunCommand acCmdSaveRecord\nDoCmd.RunCommand acCmdUndo\nDoCmd.RunCommand acCmdDeleteRecord\n'
      + 'DoCmd.RunCommand acCmdSelectRecord\nDoCmd.RunCommand acCmdPrint\nDoCmd.RunCommand acCmdRecordsGoToNew\nDoCmd.RunCommand acCmdRecordsGoToNext\nDoCmd.RunCommand 97\nDoCmd.RunCommand acCmdFind\nDoCmd.ShowAllRecords\nDoCmd.ApplyFilter , "a=1"\nDoCmd.GoToControl "C"')).toEqual([
      'docmd.delete_record()', 'docmd.close_database()', 'docmd.save_record()', 'docmd.undo_record()', 'docmd.delete_record()',
      'docmd.run_menu_command(command="selectRecord")', 'docmd.run_menu_command(command="print")', 'docmd.go_to_record(record="new")', 'docmd.go_to_record(record="next")',
      'docmd.save_record()', '# TODO VBA (line 12, approx): DoCmd.RunCommand acCmdFind', 'docmd.show_all_records()', 'docmd.apply_filter(where_condition="a=1")', 'docmd.go_to_control(control_name="C")'])
  })
  it('6: a helper whose name only looks like an event keeps its parameters', () => {
    expect(full('x = Cancel', 'Private Sub Calc_Click(Cancel As Integer)')).toContain('def Calc_Click(Cancel):')
    expect(full('x = 1', 'Private Sub Total_Click(Cancel As Integer)')).toContain('def Total_Click():')
    expect(full('x = 1', 'Private Sub Detail_Format(Cancel As Integer)')).toContain('def Detail_Format():')
  })
  it('6: Set rs = Nothing, Name, acWindowNormal, .Value of a field', () => {
    expect(body('Dim rs As Recordset\nSet rs = Nothing\nx = Me.Name\nx = Me.Total.Name\nDoCmd.OpenReport "R", acViewPreview, , , acWindowNormal\nx = rs.Fields("F").Value\ny = rs!F.Value')).toEqual([
      'rs = None', 'rs = None', 'x = me.name', 'x = me.Total.name', 'docmd.open_report(report_name="R")', 'x = rs["F"]', 'y = rs["F"]'])
  })
  it('7: R12 subform chain, R13 default button and system modal', () => {
    expect(body('x = Me!Sub1.Form!Total\nForms!Orders!Sub1.Form!Total = 1\nMe!Sub1.Form.Requery')).toEqual(
      ['x = me.Sub1.form.Total.value', 'forms.Orders.Sub1.form.Total.value = 1', 'me.Sub1.form.requery()'])
    expect(body('If MsgBox("x", vbYesNo + vbQuestion + vbDefaultButton2 + vbSystemModal) = vbYes Then x = 1\nMsgBox "x", vbOKCancel + vbDefaultButton3\nMsgBox "x", vbSystemModal')).toEqual([
      "if msgbox(\"x\", buttons='yes_no', icon='question', default=2) == 'yes':", '    x = 1', "msgbox(\"x\", buttons='ok_cancel')", 'msgbox("x")'])
  })
  it('8: R15 parity with to-python.ts keyword names for OpenForm, OpenReport and Close', () => {
    const A = (action: string, args: Record<string, string>) => ({ k: 'action' as const, action, args })
    const m = convertMacro('M', { formatVersion: '1.0', items: [
      A('OpenForm', { FormName: 'F', View: 'datasheet', WhereCondition: 'a=1', DataMode: 'edit', WindowMode: 'dialog' }),
      A('OpenReport', { ReportName: 'R', View: 'print', WhereCondition: 'a=1' }),
      A('CloseWindow', { ObjectType: 'form', ObjectName: 'F' })] }, { errorHandling: false, comments: false }, { moduleOf: () => null })
    const theirs = m.source.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('docmd.'))
    const mine = body('DoCmd.OpenForm "F", acFormDS, , "a=1", acFormEdit, acDialog\nDoCmd.OpenReport "R", acViewNormal, , "a=1"\nDoCmd.Close acForm, "F"')
    const shape = (l: string): string => l.replace(/"[^"]*"/g, '_').replace('close_window(', 'close(') // `close` is the documented alias of CloseWindow
    expect(mine.map(shape)).toEqual(theirs.map(shape))
  })
})
