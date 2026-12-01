import { describe, expect, it } from 'vitest'
import { vbaAsPython } from '../../main/import/access-modules'
import { commentedVbaName, isCommentedVba } from './commented'

describe('isCommentedVba', () => {
  const vba = 'Option Explicit\n\n  Sub A()\n    MsgBox "x"\n  End Sub'
  const src = vbaAsPython('Mod1', vba)
  it('gives back the VBA of E5 output, blank and indented lines included', () => {
    expect(isCommentedVba(src)).toBe(vba)
    expect(isCommentedVba(`${src}\n`)).toBe(vba)
    expect(commentedVbaName(src)).toBe('Mod1')
  })
  it('is null once edited: code, a changed header, a comment without a space', () => {
    expect(isCommentedVba(`${src}\nprint(1)`)).toBeNull()
    expect(isCommentedVba(src.replace('imported', 'copied'))).toBeNull()
    expect(isCommentedVba(`${src}\n#x`)).toBeNull()
    expect(isCommentedVba('def f(): pass')).toBeNull()
    expect(isCommentedVba('')).toBeNull()
  })
})
