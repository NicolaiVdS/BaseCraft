import { describe, expect, it } from 'vitest'
import { hasClassHeader, lexVba } from './lexer'

const kv = (src: string) => lexVba(src).map((l) => l.toks.map((t) => `${t.k}:${t.v}`))

describe('lexVba', () => {
  it('joins continuation lines into one logical line', () => {
    const ls = lexVba('x = "SELECT a" & _\n  " FROM t" & _\n  " WHERE b" & _\n  " ORDER BY c"\ny = 1')
    expect(ls).toHaveLength(2)
    expect(ls[0].line).toBe(1)
    expect(ls[0].physical).toHaveLength(4)
    expect(ls[0].toks.filter((t) => t.k === 'str').map((t) => t.v)).toEqual(['SELECT a', ' FROM t', ' WHERE b', ' ORDER BY c'])
    expect(ls[1].line).toBe(5)
  })
  it('keeps comments, not in strings', () => {
    expect(kv(`s = "it's" ' note\nRem old\nx = 1 : Rem tail`)).toEqual([
      ['id:s', 'op:=', "str:it's", 'comment:note', 'eol:'],
      ['comment:old', 'eol:'],
      ['id:x', 'op:=', 'num:1', 'eol:'],
      ['comment:tail', 'eol:'],
    ])
  })
  it('keeps a comment at the end of a continued line', () => {
    const ls = lexVba('x = a + _\n  b \' why')
    expect(ls).toHaveLength(1)
    expect(ls[0].toks.map((t) => t.k)).toEqual(['id', 'op', 'id', 'op', 'id', 'comment', 'eol'])
  })
  it('lexes dates and numbers', () => {
    const t = lexVba('a = #1/31/2026# + #2026-01-31 10:00# + &H1F + 1.5E3 + .5 + 10&')[0].toks
    expect(t.filter((x) => x.k === 'date').map((x) => x.v)).toEqual(['1/31/2026', '2026-01-31 10:00'])
    expect(t.filter((x) => x.k === 'num').map((x) => x.v)).toEqual(['&H1F', '1.5E3', '.5', '10'])
    expect(t.at(-2)?.sfx).toBe('&')
  })
  it('unescapes doubled quotes', () => {
    expect(lexVba('x = "say ""hi"""')[0].toks[2]).toMatchObject({ k: 'str', v: 'say "hi"' })
  })
  it('splits statements on colon, keeps labels', () => {
    const ls = lexVba('a = 1: b = 2\nErrHandler:\nf x:=3')
    expect(ls.map((l) => [l.line, l.toks[0].v])).toEqual([[1, 'a'], [1, 'b'], [2, 'ErrHandler'], [3, 'f']])
    expect(ls[2].toks.map((t) => t.k)).toEqual(['id', 'colon', 'eol'])
    expect(ls[3].toks.some((t) => t.v === ':=')).toBe(true)
  })
  it('strips type suffixes and normalises keywords', () => {
    expect(lexVba('Left$(x)')[0].toks[0]).toMatchObject({ k: 'id', v: 'Left', sfx: '$' })
    expect(kv('if X then\nEND IF\nbyref')).toEqual([['kw:If', 'id:X', 'kw:Then', 'eol:'], ['kw:End', 'kw:If', 'eol:'], ['kw:ByRef', 'eol:']])
  })
  it('bang, member words and bracket ids', () => {
    expect(kv('Me!Total')[0].slice(0, 3)).toEqual(['id:Me', 'bang:!', 'id:Total'])
    expect(kv('rs.End = [My Field]')[0]).toEqual(['id:rs', 'dot:.', 'id:End', 'op:=', 'id:My Field', 'eol:'])
    expect(lexVba('x! = 1')[0].toks[0].sfx).toBe('!')
  })
  it('drops Attribute lines and the export header, keeps Option as comment', () => {
    const src = 'VERSION 1.0 CLASS\nBEGIN\n  MultiUse = -1\nEND\nAttribute VB_Name = "Form_X"\nOption Compare Database\nOption Explicit\nSub A()\nEnd Sub'
    const ls = lexVba(src)
    expect(ls.map((l) => l.toks[0].v)).toEqual(['Option Compare Database', 'Option Explicit', 'Sub', 'End'])
    expect(ls[0].line).toBe(6)
  })
  it('lexes &H/&O literals only when not followed by an identifier char', () => {
    expect(kv('x = &Hex(1)')[0]).toEqual(['id:x', 'op:=', 'op:&', 'id:Hex', 'lp:(', 'num:1', 'rp:)', 'eol:'])
    expect(kv('s &Header')[0]).toEqual(['id:s', 'op:&', 'id:Header', 'eol:'])
    expect(kv('x = &H1F')[0]).toContain('num:&H1F')
    const t = lexVba('x = &H1F&')[0].toks.find((t) => t.k === 'num')!
    expect([t.v, t.sfx]).toEqual(['&H1F', '&'])
    expect(kv('x = &O17')[0]).toContain('num:&O17')
  })
  it('keeps the module when a header BEGIN is never closed', () => {
    expect(lexVba('VERSION 1.0 CLASS\nBEGIN\n  x = 1\n').length).toBeGreaterThan(0)
  })
  it('never throws on odd input', () => {
    for (const src of ['x = "abc', 'x = • 1', '[', '#', '', '   \n\n  ']) expect(() => lexVba(src)).not.toThrow()
  })
})

describe('hasClassHeader', () => {
  it('the VBE header, and the Attribute lines Access writes for a class module; a standard module has neither', () => {
    expect(hasClassHeader('VERSION 1.0 CLASS\nBEGIN\nEND\nOption Explicit')).toBe(true)
    expect(hasClassHeader('Attribute VB_GlobalNameSpace = False\nAttribute VB_Creatable = False\nOption Explicit')).toBe(true)
    expect(hasClassHeader('\n  attribute vb_exposed = False\nOption Explicit')).toBe(true)
    expect(hasClassHeader('Option Compare Database\nAttribute VB_Creatable = False')).toBe(false)
    expect(hasClassHeader('Attribute VB_Name = "Module1"\nOption Explicit')).toBe(false)
  })
})
