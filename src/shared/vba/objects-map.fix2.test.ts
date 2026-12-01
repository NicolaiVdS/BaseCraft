import { describe, expect, it } from 'vitest'
import { convertVba } from './convert'
import type { VbaEnv } from './symbols'

const env: VbaEnv = { modules: new Map(), form: { kind: 'form', controls: [], fields: [] }, objects: { tables: ['Clients', 'Both'], queries: ['QVentes', 'Both'] } }
const body = (vba: string, e: VbaEnv = env): string[] => {
  const lines = convertVba(`Private Sub Helper(x, y)\n${vba}\nEnd Sub`, { kind: 'form', name: 'M', env: e }).source.split('\n')
  return lines.slice(lines.findIndex((l) => l.startsWith('def ')) + 1, -1).map((l) => l.replace(/^ {4}/, ''))
}

describe('Task 6 fix round 2', () => {
  it('R16: acExport to a table and to a query', () => {
    expect(body('DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, "Clients", "out/a.xlsx", True\nDoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, "qventes", "out/b.xlsx", -1')).toEqual([
      'docmd.export_with_formatting(object_type="table", object_name="Clients", output_format="excel", output_file="out/a.xlsx")',
      'docmd.export_with_formatting(object_type="query", object_name="qventes", output_format="excel", output_file="out/b.xlsx")'])
  })
  it('R16: concatenated file name and continuation lines', () => {
    expect(body('DoCmd.TransferSpreadsheet acExport, , "Clients", _\n  "out/" & x & ".xlsx"')).toEqual([
      'docmd.export_with_formatting(object_type="table", object_name="Clients", output_format="excel", output_file=f"out/{vba.s(x)}.xlsx")'])
  })
  it('R16: what cannot be carried is a TODO', () => {
    const todo = (n: number, v: string): string => `# TODO VBA (line ${n}, approx): ${v}`
    const l = ['DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel9, "Clients", "a.xls"', 'DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, "Clients", "a.xlsx", False',
      'DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, "Nope", "a.xlsx"', 'DoCmd.TransferSpreadsheet acImport, acSpreadsheetTypeExcel12Xml, "Clients", "a.xlsx"',
      'DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, "Both", "a.xlsx"', 'DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, x, "a.xlsx"',
      'DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, "Clients", "a.xlsx", True, "A1:B2"']
    expect(body(l.join('\n'))).toEqual([...l.map((v, i) => todo(i + 2, v)), 'pass'])
    expect(body(l[1].replace(', False', ''), { modules: new Map() })).toEqual([todo(2, 'DoCmd.TransferSpreadsheet acExport, acSpreadsheetTypeExcel12Xml, "Clients", "a.xlsx"'), 'pass'])
  })
  it('answer compared with a number under an order operator is a TODO; = and <> still map', () => {
    expect(body('r = MsgBox("a", vbYesNo)\nIf r > 5 Then x = 1\nIf r = 6 Then x = 2\nIf r <> 7 Then x = 3')).toEqual([
      `r = msgbox("a", buttons='yes_no')`, '# TODO VBA (line 3, approx): If r > 5 Then x = 1', "if vba.true(vba.eq(r, 'yes', binary=True)):", '    x = 2', "if vba.true(vba.ne(r, 'no', binary=True)):", '    x = 3'])
  })
})
