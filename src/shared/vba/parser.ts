// VBA parser: second stage of the VBA -> Python converter. Pure; never throws (a statement it cannot read becomes `unparsed`).
import type { Arg, BinOp, CaseTest, Decl, DimRange, DimVar, Expr, Param, Proc, SelectCase, Stmt, VbaModule } from './ast'
import type { LogicalLine, Tok } from './lexer'

class PErr extends Error {}

const SFX_TYPE: Record<string, string> = { $: 'String', '%': 'Integer', '&': 'Long', '!': 'Single', '#': 'Double', '@': 'Currency' }
const CMP = ['=', '<>', '<', '>', '<=', '>=']
const MODS = new Set(['Public', 'Private', 'Global', 'Friend', 'Static'])

const isK = (t: Tok | undefined, v: string) => t?.k === 'kw' && t.v === v
const isOp = (t: Tok | undefined, v: string) => t?.k === 'op' && t.v === v
const isEnd = (l: LogicalLine, what: string) => isK(l.toks[0], 'End') && isK(l.toks[1], what)
const isProcEnd = (l: LogicalLine) => isEnd(l, 'Sub') || isEnd(l, 'Function') || isEnd(l, 'Property')
const isWend = (l: LogicalLine) => isK(l.toks[0], 'Wend')
function isProcHeader(l: LogicalLine): boolean {
  let i = 0
  while (l.toks[i]?.k === 'kw' && MODS.has(l.toks[i].v)) i++
  const t = l.toks[i]
  return isK(t, 'Sub') || isK(t, 'Function') || (isK(t, 'Property') && ['Get', 'Let', 'Set'].some((w) => isK(l.toks[i + 1], w)))
}
const isBoundary = (l: LogicalLine) => isProcHeader(l) || isProcEnd(l)

type IfStmt = Extract<Stmt, { t: 'if' }>

const MAX_BLOCK_DEPTH = 200 // nested blocks; deeper is unparsed
const MAX_EXPR_DEPTH = 600 // nested expression levels (each parenthesis costs about three)
type BlockKind = 'If' | 'For' | 'Do' | 'While' | 'With' | 'Select'
const sig = (l: LogicalLine) => l.toks.filter((t) => t.k !== 'eol' && t.k !== 'comment')
/** Kind of block a line opens (block `If` only: `If c Then` alone on the line; `For` and `For Each` are both 'For'), else null. */
function blockKind(l: LogicalLine): BlockKind | null {
  const s = sig(l)
  const f = s[0]
  if (f?.k !== 'kw') return null
  if (f.v === 'If') return isK(s[s.length - 1], 'Then') ? 'If' : null
  return f.v === 'For' || f.v === 'Do' || f.v === 'While' || f.v === 'With' || f.v === 'Select' ? f.v : null
}
/** How many blocks of `kind` the line closes (0 = not a closer); `Next i, j` closes two. */
function closes(l: LogicalLine, kind: BlockKind): number {
  switch (kind) {
    case 'If': return isEnd(l, 'If') ? 1 : 0
    case 'With': return isEnd(l, 'With') ? 1 : 0
    case 'Select': return isEnd(l, 'Select') ? 1 : 0
    case 'Do': return isK(l.toks[0], 'Loop') ? 1 : 0
    case 'While': return isWend(l) ? 1 : 0
    case 'For': return isK(l.toks[0], 'Next') ? Math.max(1, sig(l).filter((t) => t.k === 'comma').length + 1) : 0
  }
}
const isBlank = (l: LogicalLine) => l.toks.every((t) => t.k === 'eol')

export function parseVba(lines: LogicalLine[], kind: 'module' | 'class'): VbaModule {
  const n = lines.length
  const comments = new Map<number, string>()
  let li = 0 // current logical line; after a statement parser returns, the LAST line it consumed
  let toks: Tok[] = []
  let p = 0
  let inl = 0 // > 0 while reading a single-line If branch
  let trail: Stmt | null = null // comment that ended the statement just read
  let depth = 0 // expression nesting
  const ctx: string[] = [] // open blocks, innermost last: lower-case loop variable for For / For Each, '' for the others
  let nextSkip = 0 // names of the current `Next a, b` line already used by inner loops

  // a hand-built LogicalLine may have no tokens or no closing eol: always give the parser an eol to stop on
  const load = (i: number) => {
    li = i
    const t = lines[i].toks
    toks = t.length > 0 && t[t.length - 1].k === 'eol' ? t : [...t, { k: 'eol', v: '', line: lines[i].line }]
    p = 0
  }
  const peek = () => toks[Math.min(p, toks.length - 1)]
  const next = () => toks[p < toks.length - 1 ? p++ : p]
  const fail = (): never => { throw new PErr() }
  const need = (k: Tok['k']) => { const t = next(); return t.k === k ? t : fail() }
  const needKw = (v: string) => { if (!isK(peek(), v)) fail(); p++ }
  const curLine = () => lines[li].line
  const atEnd = () => { const t = peek(); return t.k === 'eol' || t.k === 'comment' || isK(t, 'Else') }
  const physText = (a: number, b: number) => {
    const seen = new Set<string[]>()
    for (let i = a; i <= b; i++) seen.add(lines[i].physical)
    return [...seen].flat().join('\n')
  }
  const takeTrail = () => { const t = trail; trail = null; return t }

  /** End of a statement: keeps a trailing comment, accepts eol (or `Else` inside a single-line If). */
  function end() {
    if (peek().k === 'comment') { trail = { t: 'comment', text: peek().v, line: curLine() }; p++ }
    if (peek().k !== 'eol' && !(inl > 0 && isK(peek(), 'Else'))) fail()
  }
  /** Closer line at `li`, `from` tokens already known: only a comment may follow (kept), else the block is unparsed. */
  function closeAt(from: number) {
    load(li)
    p = from
    end()
  }
  /** Comment kept after a module-level declaration. */
  function flushTrail() {
    if (trail && trail.t === 'comment') comments.set(trail.line, trail.text)
    trail = null
  }
  const guard = <T,>(f: () => T, max: number): T => {
    if (depth >= max) fail()
    depth++
    try { return f() } finally { depth-- }
  }
  /** Last line of the block opened at `start`: its closer, or the line before a procedure boundary. */
  function scanClose(start: number, kind: BlockKind): number {
    let d = 1
    for (let j = start + 1; j < n; j++) {
      const l = lines[j]
      if (isBoundary(l)) return j - 1
      if (blockKind(l) === kind) d++
      else {
        const c = closes(l, kind)
        if (c) { d -= c; if (d <= 0) return j }
      }
    }
    return n - 1
  }
  /** Last line of the `Case` starting at `from`: before the next `Case` / `End Select` of the same Select. */
  function caseEnd(from: number): number {
    let d = 0
    let j = from + 1
    for (; j < n; j++) {
      const l = lines[j]
      if (isBoundary(l)) break
      if (blockKind(l) === 'Select') d++
      else if (isEnd(l, 'Select')) { if (d === 0) break; d-- }
      else if (d === 0 && isK(l.toks[0], 'Case')) break
    }
    return j - 1
  }

  // ---------- expressions ----------
  const mk = (e: object, line: number) => ({ ...e, line }) as Expr

  function binLevel(sub: () => Expr, match: (t: Tok) => BinOp | null): () => Expr {
    return () => {
      let l = sub()
      for (;;) {
        const op = match(peek())
        if (!op) return l
        const line = peek().line
        p++
        l = mk({ t: 'binary', op, l, r: sub() }, line)
      }
    }
  }
  const kwOp = (...ws: string[]) => (t: Tok) => (t.k === 'kw' && ws.includes(t.v) ? (t.v as BinOp) : null)
  const opOp = (...ws: string[]) => (t: Tok) => (t.k === 'op' && ws.includes(t.v) ? (t.v as BinOp) : null)

  function primary(): Expr {
    const t = next()
    switch (t.k) {
      case 'num': return mk({ t: 'num', v: t.v, ...(t.sfx ? { sfx: t.sfx } : {}) }, t.line)
      case 'str': return mk({ t: 'str', v: t.v }, t.line)
      case 'date': return mk({ t: 'date', v: t.v }, t.line)
      case 'lp': { const e = expr(); need('rp'); return e }
      case 'dot': return mk({ t: 'member', obj: null, name: need('id').v }, t.line)
      case 'bang': return mk({ t: 'bang', obj: null, name: need('id').v }, t.line)
      case 'kw':
        if (t.v === 'New') return mk({ t: 'new', type: typeName() }, t.line)
        return fail()
      case 'id':
        if (t.v.toLowerCase() === 'typeof' && !t.sfx && peek().k === 'id') {
          const e = concat()
          needKw('Is')
          return mk({ t: 'typeOf', e, type: typeName() }, t.line)
        }
        return mk({ t: 'name', name: t.v, ...(t.sfx ? { sfx: t.sfx } : {}) }, t.line)
      default: return fail()
    }
  }
  function postfix(): Expr {
    let e = primary()
    for (;;) {
      const t = peek()
      if (t.sp) return e // `Foo .Name`: the next argument, a member of the With object
      if (t.k === 'dot') { p++; e = mk({ t: 'member', obj: e, name: need('id').v }, t.line) }
      else if (t.k === 'bang') { p++; e = mk({ t: 'bang', obj: e, name: need('id').v }, t.line) }
      else if (t.k === 'lp') { p++; const args = argList(true); need('rp'); e = mk({ t: 'call', fn: e, args }, t.line) }
      else return e
    }
  }
  function argList(paren: boolean): Arg[] {
    const out: Arg[] = []
    const stop = () => (paren ? peek().k === 'rp' : atEnd())
    if (stop()) return out
    for (;;) {
      if (peek().k === 'comma') out.push({ value: null })
      else if (stop()) { out.push({ value: null }); break }
      else {
        let name: string | undefined
        if (peek().k === 'id' && isOp(toks[p + 1], ':=')) { name = peek().v; p += 2 }
        out.push({ ...(name ? { name } : {}), value: expr() })
      }
      if (peek().k === 'comma') { p++; continue }
      break
    }
    return out
  }
  function pow(): Expr {
    let l = postfix()
    while (isOp(peek(), '^')) { const line = next().line; l = mk({ t: 'binary', op: '^', l, r: unary() }, line) }
    return l
  }
  function unary(): Expr {
    return guard(() => {
      const t = peek()
      if (t.k === 'op' && (t.v === '-' || t.v === '+')) { p++; return mk({ t: 'unary', op: t.v, e: unary() }, t.line) }
      return pow()
    }, MAX_EXPR_DEPTH)
  }
  const mul = binLevel(unary, opOp('*', '/'))
  const idiv = binLevel(mul, opOp('\\'))
  const mod = binLevel(idiv, kwOp('Mod'))
  const add = binLevel(mod, opOp('+', '-'))
  const concat = binLevel(add, opOp('&'))
  const cmp = binLevel(concat, (t) => (t.k === 'op' && CMP.includes(t.v)) || isK(t, 'Is') || isK(t, 'Like') ? (t.v as BinOp) : null)
  function not(): Expr {
    return guard(() => {
      const t = peek()
      if (isK(t, 'Not')) { p++; return mk({ t: 'unary', op: 'Not', e: not() }, t.line) }
      return cmp()
    }, MAX_EXPR_DEPTH)
  }
  const and = binLevel(not, kwOp('And'))
  const or = binLevel(and, kwOp('Or'))
  const xor = binLevel(or, kwOp('Xor'))
  const eqv = binLevel(xor, kwOp('Eqv'))
  const exprTop = binLevel(eqv, kwOp('Imp'))
  const expr = (): Expr => guard(exprTop, MAX_EXPR_DEPTH)

  function typeName(): string {
    let s = need('id').v
    while (peek().k === 'dot') { p++; s += '.' + need('id').v }
    return s
  }

  // ---------- declarations shared by Dim / Const / ReDim / module variables / Type ----------
  function dimVars(isConst: boolean): DimVar[] {
    const vars: DimVar[] = []
    do {
      const t = need('id')
      const v: DimVar = { name: t.v, isNew: false, isArray: false, dims: [], line: t.line }
      if (t.sfx) v.type = SFX_TYPE[t.sfx]
      if (peek().k === 'lp') {
        p++
        v.isArray = true
        if (peek().k !== 'rp') {
          do {
            const a = expr()
            const r: DimRange = isK(peek(), 'To') ? (p++, { lo: a, hi: expr() }) : { lo: null, hi: a }
            v.dims.push(r)
          } while (peek().k === 'comma' && (p++, true))
        }
        need('rp')
      }
      if (isK(peek(), 'As')) {
        p++
        if (isK(peek(), 'New')) { p++; v.isNew = true }
        v.type = typeName()
        if (isOp(peek(), '*')) { p++; next() } // fixed-length String * n: length ignored
      }
      if (isConst && isOp(peek(), '=')) { p++; v.value = expr() }
      vars.push(v)
    } while (peek().k === 'comma' && (p++, true))
    return vars
  }

  // ---------- statements ----------
  function parseBlock(stop: (l: LogicalLine) => boolean): Stmt[] {
    const out: Stmt[] = []
    li++
    while (li < n && !stop(lines[li]) && !isBoundary(lines[li])) {
      if (isBlank(lines[li])) { li++; continue }
      load(li)
      out.push(stmtSafe())
      const t = takeTrail()
      if (t) out.push(t)
      li++
    }
    return out
  }
  function stmtSafe(): Stmt {
    const start = li
    const inl0 = inl
    const depth0 = depth
    try {
      return stmt()
    } catch (e) {
      if (!(e instanceof PErr) && !(e instanceof RangeError)) throw e
      inl = inl0
      trail = null
      nextSkip = 0
      depth = depth0
      // a block whose header (or closer) cannot be read is unparsed as a whole: its body must not run flat at this level
      const kind = blockKind(lines[start])
      let last = start
      if (kind) last = scanClose(start, kind)
      else if (isK(lines[start].toks[0], 'If')) while (last + 1 < n && lines[last + 1].line === lines[start].line) last++ // `If c Then a : b ??`
      li = last
      return { t: 'unparsed', line: lines[start].line, text: physText(start, last) }
    }
  }
  /** Body of a block: `head` (a statement written after the header), the header's trailing comment, then lines up to `stop`. */
  function blockBody(stop: (l: LogicalLine) => boolean, head: Stmt[] = [], tag = ''): Stmt[] {
    if (ctx.length >= MAX_BLOCK_DEPTH) fail()
    const t = takeTrail()
    ctx.push(tag)
    try { return [...head, ...(t ? [t] : []), ...parseBlock(stop)] } finally { ctx.pop() }
  }
  /** After a block's body: consume its closing line (`from` tokens long) if it is one, else step back so the caller sees the line. */
  function close(closer: (l: LogicalLine) => boolean, from: number) {
    if (li < n && closer(lines[li])) closeAt(from)
    else fail() // no closer: the block is unparsed whole (stmtSafe)
  }
  /** `Next`, `Next i`, `Next j, i`: closes this loop (`own` = its lower-case variable) and, when more names follow, the enclosing loops. */
  function closeNext(own: string) {
    if (!(li < n && isK(lines[li].toks[0], 'Next'))) fail()
    load(li)
    p = 1
    const names: string[] = []
    if (peek().k === 'id') {
      names.push(next().v)
      while (peek().k === 'comma') { p++; names.push(need('id').v) }
    }
    const skip = nextSkip
    if (names.length) {
      if (names[skip].toLowerCase() !== own) fail()
      for (let j = skip + 1; j < names.length; j++) if (ctx[ctx.length - (j - skip)] !== names[j].toLowerCase()) fail()
      if (skip + 1 < names.length) { nextSkip = skip + 1; li--; return } // the enclosing loop closes on this same line
    }
    nextSkip = 0
    end()
  }

  function stmt(): Stmt {
    const line = curLine()
    const t = peek()
    const S = (s: object) => ({ ...s, line }) as Stmt
    if (t.k === 'comment') { p++; end(); return S({ t: 'comment', text: t.v }) }
    if (t.k === 'id' && toks[p + 1]?.k === 'colon' && toks[p + 2]?.k === 'eol') { p = toks.length - 1; return S({ t: 'label', name: t.v }) }
    if (t.k === 'kw') {
      switch (t.v) {
        case 'Dim': case 'Static': case 'Const': {
          p++
          const vars = dimVars(t.v === 'Const')
          end()
          return S({ t: 'dim', kind: t.v.toLowerCase(), vars })
        }
        case 'ReDim': {
          p++
          const preserve = isK(peek(), 'Preserve')
          if (preserve) p++
          const vars = dimVars(false)
          end()
          return S({ t: 'redim', preserve, vars })
        }
        case 'If': return ifStmt(line)
        case 'Select': return selectStmt(line)
        case 'For': return forStmt(line)
        case 'Do': return doStmt(line)
        case 'While': {
          p++
          const cond = expr()
          end()
          const body = blockBody(isWend)
          close(isWend, 1)
          return S({ t: 'while', cond, body })
        }
        case 'With': {
          p++
          const obj = expr()
          end()
          const stop = (l: LogicalLine) => isEnd(l, 'With')
          const body = blockBody(stop)
          close(stop, 2)
          return S({ t: 'with', obj, body })
        }
        case 'Exit': {
          p++
          const w = next()
          if (w.k !== 'kw' || !['Sub', 'Function', 'Property', 'For', 'Do'].includes(w.v)) fail()
          end()
          return S({ t: 'exit', what: w.v.toLowerCase() })
        }
        case 'On': {
          p++
          needKw('Error')
          if (isK(peek(), 'Resume')) { p++; needKw('Next'); end(); return S({ t: 'onError', mode: 'resumeNext' }) }
          needKw('GoTo')
          const l = next()
          if (l.k !== 'id' && l.k !== 'num') fail()
          end()
          return l.k === 'num' && l.v === '0' ? S({ t: 'onError', mode: 'goto0' }) : S({ t: 'onError', mode: 'goto', label: l.v })
        }
        case 'Resume': {
          p++
          const l = peek()
          if (isK(l, 'Next')) { p++; end(); return S({ t: 'resume', target: 'next' }) }
          if (l.k === 'id' || (l.k === 'num' && l.v !== '0')) { p++; end(); return S({ t: 'resume', target: 'label', label: l.v }) }
          if (l.k === 'num') p++
          end()
          return S({ t: 'resume', target: null })
        }
        case 'GoTo': {
          p++
          const l = next()
          if (l.k !== 'id' && l.k !== 'num') fail()
          end()
          return S({ t: 'goto', label: l.v })
        }
        case 'Set': case 'Let': {
          p++
          const target = postfix()
          if (!isOp(next(), '=')) fail()
          const value = expr()
          end()
          return S({ t: 'assign', set: t.v === 'Set', target, value })
        }
        case 'Call': {
          p++
          const e = postfix()
          end()
          return e.t === 'call' ? S({ t: 'call', callee: e.fn, args: e.args, keyword: true }) : S({ t: 'call', callee: e, args: [], keyword: true })
        }
      }
      return fail()
    }
    if (t.k !== 'id' && t.k !== 'dot' && t.k !== 'bang') fail()
    const target = postfix()
    if (isOp(peek(), '=')) {
      p++
      const value = expr()
      end()
      return S({ t: 'assign', set: false, target, value })
    }
    if (target.t === 'call' && atEnd()) { end(); return S({ t: 'call', callee: target.fn, args: target.args, keyword: false }) }
    const args = argList(false)
    end()
    return S({ t: 'call', callee: target, args, keyword: false })
  }

  const ifStop = (l: LogicalLine) => isK(l.toks[0], 'ElseIf') || isK(l.toks[0], 'Else') || isEnd(l, 'If')

  function ifStmt(line: number): Stmt {
    p++
    const cond = expr()
    needKw('Then')
    const node: IfStmt = { t: 'if', line, cond, then: [], elifs: [], else: null, inline: false }
    if (!atEnd() || isK(peek(), 'Else')) { // single-line form
      node.inline = true
      inl++
      let cur = node.then
      let inElse = false
      for (;;) {
        if (isK(peek(), 'Else') && !inElse) { p++; inElse = true; cur = node.else = []; continue }
        if (peek().k !== 'eol') {
          cur.push(stmt())
          const t = takeTrail()
          if (t) cur.push(t)
          continue
        }
        if (li + 1 < n && lines[li + 1].line === line) { load(li + 1); continue } // `If c Then a : b Else d`: the lexer split the line at `:`
        break
      }
      inl--
      return node
    }
    end()
    node.then = blockBody(ifStop)
    for (;;) {
      if (li >= n) fail()
      const l = lines[li]
      if (isEnd(l, 'If')) { closeAt(2); break }
      const first = l.toks[0]
      if (isK(first, 'ElseIf') || isK(first, 'Else')) {
        load(li)
        p++
        const isElif = isK(first, 'ElseIf')
        const c = isElif ? expr() : null
        if (isElif) needKw('Then')
        const head: Stmt[] = []
        if (atEnd() && !isK(peek(), 'Else')) end()
        else head.push(stmt())
        const body = blockBody(ifStop, head)
        if (c) node.elifs.push({ cond: c, body, line: l.line })
        else node.else = body
        continue
      }
      fail() // procedure boundary: the If has no End If
    }
    return node
  }

  function selectStmt(line: number): Stmt {
    p++
    needKw('Case')
    const e = expr()
    end()
    const lead: Stmt[] = [] // comments between the Select line and the first `Case`
    const t0 = takeTrail()
    if (t0) lead.push(t0)
    const cases: SelectCase[] = []
    const caseStop = (l: LogicalLine) => isK(l.toks[0], 'Case') || isEnd(l, 'Select')
    li++
    for (;;) {
      if (li >= n || isBoundary(lines[li])) fail()
      const l = lines[li]
      if (isEnd(l, 'Select')) { closeAt(2); break }
      if (isBlank(l)) { li++; continue }
      load(li)
      if (isK(l.toks[0], 'Case')) {
        let tests: CaseTest[] | null
        try {
          p++
          tests = caseTests()
          end()
        } catch (er) {
          if (!(er instanceof PErr) && !(er instanceof RangeError)) throw er
          trail = null
          // the failed case owns its body: nothing of it may run under another case
          const last = caseEnd(li)
          cases.push({ tests: [], body: [], line: l.line, unparsed: physText(li, last) })
          li = last + 1
          continue
        }
        const body = blockBody(caseStop)
        cases.push({ tests, body: [...lead.splice(0), ...body], line: l.line })
        continue
      }
      if (l.toks[0]?.k !== 'comment') fail() // a statement outside any Case: the whole Select is unparsed
      lead.push(stmtSafe())
      li++
    }
    if (lead.length) {
      const last = cases[cases.length - 1]
      if (!last) cases.push({ tests: null, body: lead, line })
      else if (!last.unparsed) last.body.push(...lead)
    }
    return { t: 'select', line, expr: e, cases }
  }
  function caseTests(): CaseTest[] | null {
    if (isK(peek(), 'Else')) { p++; return null }
    const tests: CaseTest[] = []
    do {
      if (isK(peek(), 'Is')) {
        p++
        const o = next()
        if (o.k !== 'op' || !CMP.includes(o.v)) fail()
        tests.push({ k: 'is', op: o.v as '=', e: expr() })
      } else {
        const lo = expr()
        if (isK(peek(), 'To')) { p++; tests.push({ k: 'range', lo, hi: expr() }) } else tests.push({ k: 'value', e: lo })
      }
    } while (peek().k === 'comma' && (p++, true))
    return tests
  }

  function forStmt(line: number): Stmt {
    p++
    const each = isK(peek(), 'Each')
    if (each) p++
    const v = postfix()
    const nextStop = (l: LogicalLine) => isK(l.toks[0], 'Next')
    const own = v.t === 'name' ? v.name.toLowerCase() : ''
    if (each) {
      needKw('In')
      const coll = expr()
      end()
      const body = blockBody(nextStop, [], own)
      closeNext(own)
      return { t: 'forEach', line, v, coll, body }
    }
    if (!isOp(next(), '=')) fail()
    const from = expr()
    needKw('To')
    const to = expr()
    let step: Expr | null = null
    if (isK(peek(), 'Step')) { p++; step = expr() }
    end()
    const body = blockBody(nextStop, [], own)
    closeNext(own)
    return { t: 'for', line, v, from, to, step, body }
  }

  function doStmt(line: number): Stmt {
    p++
    let test: 'while' | 'until' | null = null
    let at: 'top' | 'bottom' | null = null
    let cond: Expr | null = null
    if (isK(peek(), 'While') || isK(peek(), 'Until')) { test = next().v === 'While' ? 'while' : 'until'; at = 'top'; cond = expr() }
    end()
    const loopStop = (l: LogicalLine) => isK(l.toks[0], 'Loop')
    const body = blockBody(loopStop)
    if (li < n && loopStop(lines[li])) {
      load(li)
      p++
      if (!at && (isK(peek(), 'While') || isK(peek(), 'Until'))) { test = next().v === 'While' ? 'while' : 'until'; at = 'bottom'; cond = expr() }
      end()
    } else fail()
    return { t: 'do', line, test, at, cond, body }
  }

  // ---------- procedures ----------
  function params(): Param[] {
    const out: Param[] = []
    need('lp')
    if (peek().k === 'rp') { p++; return out }
    do {
      const pr: Param = { name: '', byRef: true, optional: false, paramArray: false }
      for (;;) {
        if (isK(peek(), 'Optional')) pr.optional = true
        else if (isK(peek(), 'ByVal')) pr.byRef = false
        else if (isK(peek(), 'ByRef')) pr.byRef = true
        else if (isK(peek(), 'ParamArray')) pr.paramArray = true
        else break
        p++
      }
      const nm = need('id')
      pr.name = nm.v
      if (nm.sfx) pr.type = SFX_TYPE[nm.sfx]
      let arr = false
      if (peek().k === 'lp') { p++; need('rp'); arr = true }
      if (isK(peek(), 'As')) { p++; pr.type = typeName() }
      if (arr) pr.type = (pr.type ?? 'Variant') + '()'
      if (isOp(peek(), '=')) { p++; pr.def = expr() }
      out.push(pr)
    } while (peek().k === 'comma' && (p++, true))
    need('rp')
    return out
  }

  /** Reads the procedure starting at line `li`; leaves li on the last line it consumed. */
  function proc(): Proc {
    const start = li
    load(li)
    const line = curLine()
    let isPublic = true
    let isStatic = false
    for (;;) {
      const t = peek()
      if (isK(t, 'Private')) isPublic = false
      else if (isK(t, 'Static')) isStatic = true
      else if (!(isK(t, 'Public') || isK(t, 'Global') || isK(t, 'Friend'))) break
      p++
    }
    const k = next()
    let pk: Proc['kind']
    if (k.v === 'Sub') pk = 'sub'
    else if (k.v === 'Function') pk = 'function'
    else { const a = next().v; pk = a === 'Get' ? 'propGet' : a === 'Let' ? 'propLet' : 'propSet' }
    const nm = need('id')
    const pr: Proc = { kind: pk, name: nm.v, isPublic, isStatic, params: [], body: [], line, endLine: line, raw: [] }
    if (nm.sfx) pr.retType = SFX_TYPE[nm.sfx]
    if (peek().k === 'lp') pr.params = params()
    if (isK(peek(), 'As')) { p++; pr.retType = typeName() }
    end()
    pr.body = blockBody(() => false)
    let last: number
    if (li < n && isProcEnd(lines[li])) last = li
    else last = li - 1
    const ll = lines[last]
    pr.endLine = ll.line + ll.physical.length - 1
    pr.raw = [...new Set(lines.slice(start, last + 1).map((l) => l.physical))].flat()
    trail = null // a comment after `End Sub` belongs to no body
    li = last
    return pr
  }

  // ---------- module level ----------
  function decl(): Decl {
    const start = li
    load(li)
    const line = curLine()
    let block: 'Enum' | 'Type' | null = null
    try {
      let scope: 'dim' | 'private' | 'public' | 'global' | 'static' | null = null
      for (;;) {
        const t = peek()
        if (t.k !== 'kw') break
        if (t.v === 'Public') scope = 'public'
        else if (t.v === 'Private') scope = 'private'
        else if (t.v === 'Global') scope = 'global'
        else if (t.v === 'Dim') scope = 'dim'
        else if (t.v === 'Static') scope = 'static'
        else if (t.v !== 'Friend') break
        p++
      }
      const isPub = scope === 'public' || scope === 'global'
      const t = peek()
      if (isK(t, 'Const')) { p++; const vars = dimVars(true); end(); return { kind: 'const', isPublic: isPub, vars, line } }
      if (isK(t, 'Enum') || isK(t, 'Type')) {
        const bk: 'Enum' | 'Type' = t.v === 'Enum' ? 'Enum' : 'Type'
        block = bk
        p++
        const name = need('id').v
        end()
        flushTrail()
        const members: { name: string; value?: Expr; line: number }[] = []
        const fields: DimVar[] = []
        for (let j = start + 1; j < n; j++) {
          if (isEnd(lines[j], bk)) {
            li = j
            const pub = scope !== 'private' // an Enum or a Type without a scope word is Public (a Const is Private)
            return bk === 'Enum' ? { kind: 'enum', name, isPublic: pub, members, line } : { kind: 'type', name, isPublic: pub, fields, line }
          }
          load(j)
          if (peek().k === 'comment') { comments.set(lines[j].line, peek().v); continue }
          if (bk === 'Enum') {
            const m = need('id')
            const e: { name: string; value?: Expr; line: number } = { name: m.v, line: m.line }
            if (isOp(peek(), '=')) { p++; e.value = expr() }
            members.push(e)
          } else fields.push(...dimVars(false))
          end()
          flushTrail()
        }
        return fail() // never closed
      }
      if (isK(t, 'WithEvents')) { p++; const vars = dimVars(false); end(); return { kind: 'var', scope: scope ?? 'dim', withEvents: true, vars, line } }
      if (scope && t.k === 'id') { const vars = dimVars(false); end(); return { kind: 'var', scope, withEvents: false, vars, line } }
      return fail()
    } catch (e) {
      if (!(e instanceof PErr)) throw e
      trail = null
      let last = start
      if (block) {
        let j = start
        while (j < n && !isEnd(lines[j], block)) j++
        last = Math.min(j, n - 1)
      }
      li = last
      return { kind: 'unparsed', line, text: physText(start, last) }
    }
  }

  const procs: Proc[] = []
  const decls: Decl[] = []
  while (li < n) {
    const l = lines[li]
    const first = l.toks[0]
    if (!first || isBlank(l)) { /* nothing */ }
    else if (first.k === 'comment') comments.set(l.line, first.v)
    else if (/^\s*Attribute\s+VB_/i.test(l.physical[0])) { /* export metadata, not code */ }
    else if (isProcHeader(l)) {
      trail = null
      const start = li
      try {
        procs.push(proc())
      } catch (e) {
        if (!(e instanceof PErr)) throw e
        // unreadable header: one unparsed decl for it and the body up to the next End / header
        let j = start + 1
        while (j < n && !isBoundary(lines[j])) j++
        const last = j < n && isProcEnd(lines[j]) ? j : j - 1
        decls.push({ kind: 'unparsed', line: l.line, text: physText(start, last) })
        li = last
      }
    } else { decls.push(decl()); flushTrail() }
    li++
  }
  return { kind, decls, procs, comments }
}
