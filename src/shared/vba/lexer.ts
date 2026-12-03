// VBA lexer: first stage of the VBA -> Python converter. Pure (no Node imports): the renderer and Runtime import src/shared.

export type Tok = {
  k: 'id' | 'kw' | 'num' | 'str' | 'date' | 'op' | 'bang' | 'dot' | 'lp' | 'rp' | 'comma' | 'colon' | 'eol' | 'comment'
  v: string
  line: number
  /** Type-declaration suffix stripped from an id or num (`$ % & ! # @`); absent when none. */
  sfx?: string
  /** A `dot` or `bang` written after a space (or first on its line): a member of the With object. */
  sp?: boolean
}
/** One statement. `line` = first physical line (1-based); statements split by `:` share it. */
export interface LogicalLine { line: number; physical: string[]; toks: Tok[] }

const KEYWORDS = new Map(
  ('If Then Else ElseIf End For To Step Next Each In Do While Until Loop Wend Select Case Sub Function Property Get Let Set ' +
    'Dim ReDim Preserve Static Public Private Friend Global Const Option Explicit Call Exit With As ByVal ByRef Optional ' +
    'ParamArray On Error Resume GoTo GoSub Return And Or Not Xor Eqv Imp Mod Is Like New Type Enum Declare Lib Alias ' +
    'Event Implements WithEvents RaiseEvent')
    .split(' ')
    .map((w) => [w.toLowerCase(), w]),
)

// ª, µ and º are letters below À; ° is accepted inside a name (`N°`, a usual control name)
const isIdStart = (c: string) => /[A-Za-z_ªµºÀ-￿]/.test(c)
const isIdChar = (c: string) => /[A-Za-z0-9_ª°µºÀ-￿]/.test(c)
const isDigit = (c: string) => c >= '0' && c <= '9'
const PUNCT: Record<string, Tok['k']> = { '(': 'lp', ')': 'rp', ',': 'comma', '.': 'dot', '!': 'bang' }

/** Drops the `VERSION … / BEGIN … END` block an Access code-behind export may start with. */
function skipHeader(lines: string[]): number {
  let i = 0
  while (i < lines.length && lines[i].trim() === '') i++
  if (!/^\s*(VERSION\b|BEGIN\b)/i.test(lines[i] ?? '')) return 0
  let depth = 0
  for (; i < lines.length; i++) {
    const t = lines[i].trim()
    if (/^BEGIN\b/i.test(t)) depth++
    else if (/^END$/i.test(t) && depth > 0) {
      depth--
      if (depth === 0) return i + 1
    } else if (depth === 0 && !/^VERSION\b/i.test(t) && t !== '') return i
  }
  return depth > 0 ? 0 : i // BEGIN never closed: not a header, keep the module
}

/** The export starts like a class module's: the `VERSION 1.0 CLASS` header (the VBE's export), or, as Access's own export writes it (measured on
 *  real databases), the `Attribute VB_Creatable / VB_PredeclaredId / VB_Exposed / VB_GlobalNameSpace` lines (a standard module has none; its
 *  `Attribute VB_Name` alone does not count). */
export const hasClassHeader = (text: string): boolean => /^\s*(?:VERSION\s+[\d.]+\s+CLASS\b|Attribute\s+VB_(?:GlobalNameSpace|Creatable|PredeclaredId|Exposed)\b)/i.test(text)

export function lexVba(text: string): LogicalLine[] {
  const lines = text.split(/\r\n|\r|\n/)
  const out: LogicalLine[] = []
  let n = skipHeader(lines)

  while (n < lines.length) {
    const first = n + 1
    const physical: string[] = []
    const stmts: Tok[][] = [[]]
    let atStart = true // at the start of a statement (Rem / Option are recognised there)
    let prev: Tok | undefined

    const push = (t: Tok) => {
      stmts[stmts.length - 1].push(t)
      prev = t
      atStart = false
    }

    // read physical lines until one does not end with a continuation
    for (;;) {
      const s = lines[n]
      const ln = n + 1
      n++
      physical.push(s)
      if (/^\s*Attribute\s+VB_/i.test(s)) break
      let cont = false
      let i = 0
      while (i < s.length) {
        const c = s[i]
        if (c === ' ' || c === '\t') { i++; continue }
        if (c === '_' && (i === 0 || /\s/.test(s[i - 1])) && s.slice(i + 1).trim() === '') { cont = true; break }
        if (c === "'") { push({ k: 'comment', v: s.slice(i + 1).trim(), line: ln }); break }
        if (c === '"') {
          let v = ''
          i++
          while (i < s.length) {
            if (s[i] === '"') {
              if (s[i + 1] === '"') { v += '"'; i += 2; continue }
              break
            }
            v += s[i++]
          }
          i++ // closing quote (absent when unterminated)
          push({ k: 'str', v, line: ln })
          continue
        }
        if (c === '#') {
          const end = s.indexOf('#', i + 1)
          const body = end > 0 ? s.slice(i + 1, end) : ''
          if (/^[\d\s/:.\-APMapm]+$/.test(body) && /\d/.test(body)) {
            push({ k: 'date', v: body.trim(), line: ln })
            i = end + 1
            continue
          }
          push({ k: 'op', v: '#', line: ln })
          i++
          continue
        }
        const radix = c === '&' ? /^&([Hh][0-9A-Fa-f]+|[Oo][0-7]+)(?![A-Za-z0-9_])/.exec(s.slice(i)) : null
        if (radix) {
          i += radix[0].length
          const sfx = /[&%^]/.test(s[i] ?? '') ? s[i++] : undefined
          push({ k: 'num', v: radix[0], line: ln, ...(sfx ? { sfx } : {}) })
          continue
        }
        if (isDigit(c) || (c === '.' && isDigit(s[i + 1] ?? ''))) {
          const m = /^(\d*\.?\d*)([eE][+-]?\d+)?/.exec(s.slice(i))!
          i += m[0].length
          const sfx = /[&%#!@]/.test(s[i] ?? '') ? s[i++] : undefined
          push({ k: 'num', v: m[0], line: ln, ...(sfx ? { sfx } : {}) })
          continue
        }
        if (c === '[') {
          const end = s.indexOf(']', i)
          const stop = end < 0 ? s.length : end
          push({ k: 'id', v: s.slice(i + 1, stop), line: ln })
          i = stop + 1
          continue
        }
        if (isIdStart(c)) {
          let j = i + 1
          while (j < s.length && isIdChar(s[j])) j++
          const word = s.slice(i, j)
          // `Rem` comment / `Option` line, at the start of a statement
          if (atStart && /^rem$/i.test(word) && (j >= s.length || /\s/.test(s[j]))) {
            push({ k: 'comment', v: s.slice(j).trim(), line: ln })
            break
          }
          if (atStart && /^option$/i.test(word)) {
            push({ k: 'comment', v: s.slice(i).trim(), line: ln })
            break
          }
          const ch = s[j] ?? ''
          const nx = s[j + 1] ?? ''
          let sfx: string | undefined
          if (ch === '$' || ch === '%' || ch === '#' || ch === '@') sfx = ch
          else if (ch === '&' && !/[A-Za-z0-9_"(\[.]/.test(nx)) sfx = ch
          else if (ch === '!' && !/[A-Za-z_\[]/.test(nx)) sfx = ch
          const member = prev?.k === 'dot' || prev?.k === 'bang'
          const kw = !sfx && !member ? KEYWORDS.get(word.toLowerCase()) : undefined
          push(kw ? { k: 'kw', v: kw, line: ln } : { k: 'id', v: word, line: ln, ...(sfx ? { sfx } : {}) })
          i = j + (sfx ? 1 : 0)
          continue
        }
        if (c === ':' && s[i + 1] !== '=') {
          // `Name:` alone at the start of a logical line is a label: keep the colon for the parser
          const cur = stmts[stmts.length - 1]
          if (stmts.length === 1 && cur.length === 1 && cur[0].k === 'id') push({ k: 'colon', v: ':', line: ln })
          stmts.push([])
          atStart = true
          prev = undefined
          i++
          continue
        }
        const two = s.slice(i, i + 2)
        if (two === ':=' || two === '<>' || two === '<=' || two === '>=') { push({ k: 'op', v: two, line: ln }); i += 2; continue }
        // a `.` or `!` after a space starts a member of the With object (`Foo .Name`), it does not continue what stands before
        const spaced = (c === '.' || c === '!') && (i === 0 || /\s/.test(s[i - 1]))
        push({ k: PUNCT[c] ?? 'op', v: c, line: ln, ...(spaced ? { sp: true } : {}) })
        i++
      }
      if (!cont || n >= lines.length) break
    }

    for (const toks of stmts) {
      if (toks.length === 0) continue
      toks.push({ k: 'eol', v: '', line: toks[toks.length - 1].line })
      out.push({ line: first, physical, toks })
    }
  }
  return out
}
