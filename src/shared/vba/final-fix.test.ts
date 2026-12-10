import { describe, expect, it } from 'vitest'
import { convertVba } from './convert'
import type { VbaEnv } from './symbols'

const env: VbaEnv = { modules: new Map(), form: { kind: 'form', controls: ['Nom', 'Montant'], fields: ['Nom', 'Montant'] }, objects: { tables: ['T'], queries: [] } }
const lines = (src: string, kind: 'form' | 'module' = 'form'): string[] => {
  const l = convertVba(src, { kind, name: 'M', env }).source.split('\n')
  return l.slice(l.findIndex((x) => x.startsWith('def ')))
}

describe('final fix wave', () => {
  it('C1 (R24): a Null-able value given to a typed variable or Function result is coerced', () => {
    expect(lines('Sub T()\n  Dim s As String\n  s = Nz(Me!Nom)\n  s = s & "!"\nEnd Sub')).toContain('    s = vba.to_str(vba.Nz(me.Nom.value))')
    expect(lines('Sub T()\n  Dim n As Long\n  n = Nz(Me!Montant)\n  If n = 0 Then Exit Sub\nEnd Sub')).toContain('    n = vba.to_num(vba.Nz(me.Montant.value), "long")')
    expect(lines('Function F() As String\n  F = Nz(Me!Nom)\nEnd Function')).toContain('    result = vba.to_str(vba.Nz(me.Nom.value))')
    expect(lines('Sub T()\n  Dim d As Double, b As Boolean, v\n  d = Me!Montant\n  b = Me!Montant\n  v = Me!Montant\nEnd Sub').filter((x) => /^    [dbv] =/.test(x) && !x.includes('= 0') && !x.includes('False') && !x.includes('EMPTY'))).toEqual([
      '    d = vba.to_num(me.Montant.value)', '    b = vba.to_bool(me.Montant.value)', '    v = me.Montant.value'])
  })
  it('I2: rs.Close releases the handle, db.Close stays a no-op', () => {
    const l = lines('Sub T()\n  Dim db As Database, rs As Recordset\n  Set db = CurrentDb\n  Set rs = db.OpenRecordset("T")\n  rs.Close\n  db.Close\nEnd Sub')
    expect(l).toContain('    rs.close()')
    expect(l.some((x) => /db\.close|# TODO/.test(x))).toBe(false)
  })
  it('I4: CurrentDb() is CurrentDb', () => {
    const l = lines('Sub T()\n  Dim db As Database, rs As Recordset\n  Set db = CurrentDb()\n  CurrentDb().Execute "DELETE FROM T"\n  Set rs = CurrentDb().OpenRecordset("T")\nEnd Sub')
    expect(l.filter((x) => x.includes('TODO'))).toEqual([])
    expect(l).toContain('    db_ = db')
    expect(l).toContain('    db.execute("DELETE FROM T", fail_on_error=False)')
    expect(l).toContain('    rs = db.open_recordset("T")')
  })
  it('I5: classic handler converts with On Error Resume Next before the GoTo, and Resume Next / GoTo 0 in the handler', () => {
    const a = lines('Sub T()\n  On Error Resume Next\n  Debug.Print 1\n  On Error GoTo H\n  DoCmd.Beep\n  Exit Sub\nH:\n  MsgBox "x"\nEnd Sub')
    expect(a.some((x) => x.includes('TODO VBA') && x.includes('onErrorGoto'))).toBe(false)
    expect(a.join(' ')).toContain('except Exception as _e:')
    const b = lines('Sub T()\n  On Error GoTo H\n  DoCmd.Beep\n  Exit Sub\nH:\n  On Error Resume Next\n  MsgBox "x"\n  MsgBox "y"\nEnd Sub')
    expect(b.join(' ')).toContain('except Exception as _e:')
    expect(b.some((x) => x.includes('with vba.resume_next():'))).toBe(true)
    const c = lines('Sub T()\n  On Error GoTo H\n  DoCmd.Beep\n  Exit Sub\nH:\n  On Error GoTo 0\n  MsgBox "x"\nEnd Sub')
    expect(c.join(' ')).toContain('except Exception as _e:')
    expect(c.some((x) => x.includes('TODO'))).toBe(false)
  })
})
