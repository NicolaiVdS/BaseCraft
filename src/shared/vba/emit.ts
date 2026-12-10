// VBA -> Python emitter, statements, procedures and module assembly (spec 5.2, 5.7). Pure.
import { foldName } from '../field-types'
import type { ModuleExport } from '../python/bridge'
import type { Arg, Decl, DimVar, Expr, Proc, Stmt, VbaModule } from './ast'
import {
  callE, coerceAssign, cond, condText, compare, defaultFor, expr, fail, moduleMemberRef, normType, notText, objExpr, otherVarRef, procRef, returnsValue, TodoErr, tyOf, varRef, wrap,
  type Ctx, type E, type Ty, type TodoReason, type VarInfo, type VbaNote, type WithFrame,
} from './emit-expr'
import { classAssign, classMembers, classNew, isLifecycle, lateInit, memberIdent, moduleProps, refType, udtField, udtNew, udtOf, udtOk, udtValue, type Udt } from './classes'
import { eventParams, mapStmt, meOwn, objectE } from './objects-map'
import { pyIdent, scanModule, symbols, type VbaEnv } from './symbols'

const IND = '    '
const ind = (ls: string[]): string[] => ls.map((l) => (l ? IND + l : l))
const isCode = (l: string): boolean => !!l.trim() && !l.trim().startsWith('#')

// --- TODO lines ---
const OPEN = /^(?:If\b.*\bThen|Select\s+Case\b|For\b|Do\b|While\b|With\b)/i
const CLOSE = /^(?:End\s+If|Next|Loop|Wend|End\s+With|End\s+Select)\b/i
const stripLine = (l: string): string => l.replace(/"[^"]*"/g, '""').replace(/'.*$/, '').trim()

/** Last physical line (1-based) of the statement that starts at `line`: its whole block (header to closer) when it opens one, else its own
 *  span (` _` continuations joined; a single-line If, a simple statement). `:`-joined statements are read one by one. */
function blockEnd(src: string[], line: number): number {
  let depth = 0
  let i = line
  while (i <= src.length) {
    let j = i
    const parts = [stripLine(src[i - 1].replace(/\s_\s*$/, ''))]
    while (j < src.length && /\s_\s*$/.test(src[j - 1])) { j++; parts.push(stripLine(src[j - 1].replace(/\s_\s*$/, ''))) }
    for (const seg of parts.join(' ').split(':').map((x) => x.trim())) {
      if (OPEN.test(seg) && (!/^If\b/i.test(seg) || /\bThen$/i.test(seg))) depth++
      if (CLOSE.test(seg)) depth--
    }
    if (depth <= 0) return j
    i = j + 1
  }
  return src.length
}

/** `# TODO VBA` lines for physical lines `from..to` of the source, each once per module. */
function todoLines(c: Ctx, from: number, to: number, reason: TodoReason, text?: string[]): string[] {
  const out: string[] = []
  for (let n = from; n <= to; n++) {
    if (c.done.has(n) || (!text && !(c.src[n - 1] ?? '').trim())) continue
    c.done.add(n)
    out.push(`# TODO VBA (line ${n}, ${reason}): ${(text ? text[n - from] : c.src[n - 1] ?? '').trim()}`)
  }
  if (out.length) c.notes.push({ proc: c.proc?.name ?? null, line: from, reason })
  return out
}
/** A statement may span physical lines through ` _` continuations. */
function simpleEnd(src: string[], line: number): number {
  let n = line
  while (n < src.length && /\s_\s*$/.test(src[n - 1])) n++
  return n
}

// --- statements ---
const WHOLE = new Set(['if', 'select', 'for', 'forEach', 'do', 'while'])

/** Hook for Task 6-8: a statement (member calls, DoCmd, assignments to members, error handling…) the default conversion would not know.
 *  Return the Python lines, or null to use the default. May throw TodoErr. */
export function stmtHook(s: Stmt, c: Ctx): string[] | null {
  return errStmt(s, c) ?? (s.t === 'assign' ? classAssign(s, c) : null) ?? mapStmt(s, c)
}

const isErrObj = (e: Expr): boolean => e.t === 'name' && foldName(e.name) === 'err'
/** `Err.Clear` and `Err.Raise n, source, description` (Task 7). */
function errStmt(s: Stmt, c: Ctx): string[] | null {
  if (s.t !== 'call' || s.callee.t !== 'member' || !s.callee.obj || !isErrObj(s.callee.obj)) return null
  const m = foldName(s.callee.name)
  if (m === 'clear' && !s.args.length) return ['vba.err.clear()']
  if (m !== 'raise') return fail('approx')
  const given = new Map<string, Expr>()
  const order = ['number', 'source', 'description']
  s.args.forEach((a, i) => {
    const k = a.name ? foldName(a.name) : order[i]
    if (!k || !order.includes(k) || !a.value || given.has(k)) fail('approx') // helpfile / helpcontext, omitted or repeated arguments
    given.set(k, a.value!)
  })
  const num = given.get('number')
  if (!num) return fail('approx')
  const out = [expr(num, c).s]
  const src = given.get('source')
  const desc = given.get('description')
  if (desc || src) out.push(desc ? expr(desc, c).s : '""')
  if (src) out.push(expr(src, c).s)
  return [`raise vba.VbaError(${out.join(', ')})`]
}

// --- error handling (spec 5.2) ---
/** The expression may raise in Python. Only literals, a plain variable or constant, `Err.x` and a unary of those cannot: any operator (`x / y`),
 *  call, index or member access may fail. */
function mayFail(e: Expr | null, c: Ctx): boolean {
  if (!e) return false
  switch (e.t) {
    case 'num': case 'str': case 'date': return false
    case 'name': { const r = c.sym.resolve(e.name, c.proc).r; return !(r === 'local' || r === 'global' || r === 'const') && !isErrObj(e) }
    case 'member': return !(e.obj && isErrObj(e.obj))
    case 'unary': return mayFail(e.e, c)
    default: return true
  }
}
/** A compound statement's header may fail inside a Resume Next region where no exact form exists: one TODO above it (the header is kept unwrapped). */
const resumeLead = (s: Stmt, es: (Expr | null)[], c: Ctx): string[] => (c.resume && es.some((e) => mayFail(e, c)) ? todoLines(c, s.line, s.line, 'approx') : [])
const SIMPLE = new Set(['assign', 'call', 'redim'])

/** Folded names of the ByRef parameters `p` assigns as a whole (an element of an array parameter is shared with the caller anyway). */
function byRefAssigned(p: Proc): Set<string> {
  const refs = new Set(p.params.filter((x) => x.byRef && !x.paramArray).map((x) => foldName(x.name)))
  const out = new Set<string>()
  const hit = (n: string): void => { if (refs.has(foldName(n))) out.add(foldName(n)) }
  walk(p.body, (s) => {
    if (s.t === 'assign' && s.target.t === 'name') hit(s.target.name)
    else if ((s.t === 'for' || s.t === 'forEach') && s.v.t === 'name') hit(s.v.name)
    else if (s.t === 'redim') s.vars.forEach((v) => hit(v.name))
  })
  return out
}
/** A call to a procedure of this module that passes a variable, array element or member where the callee assigns its ByRef parameter. */
function byRefHit(fn: Expr, args: Arg[], c: Ctx): boolean {
  if (fn.t !== 'name') return false
  const key = foldName(fn.name)
  const p = c.procs.get(key)
  const set = c.byRef.get(key)
  if (!p || !set || c.sym.resolveCall(fn.name, c.proc).r !== 'proc') return false
  return args.some((a, i) => {
    const prm = a.name ? p.params.find((x) => foldName(x.name) === foldName(a.name!)) : p.params[i]
    const v = a.value
    if (!prm || !set.has(foldName(prm.name)) || !v) return false
    if (v.t === 'member' || v.t === 'bang') return true // a field / property the callee would assign
    if (v.t === 'call' && v.fn.t === 'name') { const r = c.sym.resolveCall(v.fn.name, c.proc).r; return r === 'local' || r === 'global' } // array element
    if (v.t !== 'name') return false
    const r = c.sym.resolve(v.name, c.proc).r
    return r === 'local' || r === 'global'
  })
}
function byRefIn(e: Expr | null, c: Ctx): boolean {
  if (!e) return false
  switch (e.t) {
    case 'call': return byRefHit(e.fn, e.args, c) || byRefIn(e.fn, c) || e.args.some((a) => byRefIn(a.value, c))
    case 'member': case 'bang': return byRefIn(e.obj, c)
    case 'unary': case 'typeOf': return byRefIn(e.e, c)
    case 'binary': return byRefIn(e.l, c) || byRefIn(e.r, c)
    default: return false
  }
}
const byRefCall = (s: Stmt, c: Ctx): boolean => (s.t === 'call' && byRefHit(s.callee, s.args, c)) || readsOf(s).some((e) => byRefIn(e, c))

export function stmt(s: Stmt, c: Ctx): string[] {
  const snapshot = WHOLE.has(s.t) ? { done: new Set(c.done), notes: c.notes.length } : null
  try {
    let ls = stmtInner(s, c)
    if (c.resume && SIMPLE.has(s.t) && ls.some(isCode) && !(ls.length === 1 && ls[0] === 'vba.err.clear()')) ls = ['with vba.resume_next():', ...ind(ls)]
    // spec 5.7: a call site passing a variable to a ByRef parameter the callee assigns: TODO above the (kept) statement
    return byRefCall(s, c) ? [...todoLines(c, s.line, simpleEnd(c.src, s.line), 'byRef'), ...ls] : ls
  } catch (e) {
    if (!(e instanceof TodoErr)) throw e
    // a block TODO covers every line of the block once: forget the TODOs its inner statements gave
    if (snapshot) { c.done = snapshot.done; c.notes.length = snapshot.notes }
    const end = WHOLE.has(s.t) ? blockEnd(c.src, s.line) : simpleEnd(c.src, s.line)
    return todoLines(c, s.line, end, e.reason)
  }
}

export function stmts(body: Stmt[], c: Ctx): string[] {
  const out: string[] = []
  let prevLine = -1
  let prevLen = 0
  for (const s of body) {
    const ls = stmt(s, c)
    if (s.t === 'comment' && s.line === prevLine && prevLen === 1 && out.length && isCode(out[out.length - 1])) {
      out[out.length - 1] += `  ${ls[0]}`
      prevLen = 0
      continue
    }
    out.push(...ls)
    prevLine = s.line
    prevLen = ls.length
  }
  return out
}

function block(body: Stmt[], c: Ctx): string[] {
  const out = stmts(body, c)
  if (!out.some(isCode)) out.push('pass')
  return ind(out)
}

/** Initial value of a declared variable (`Dim`, `ReDim`, module variable). */
function initFor(v: DimVar, c: Ctx): string {
  const udt = v.isNew ? null : udtNew(v.type, c) // a variable of a user type holds a value of its own from the start
  if (v.isArray) {
    if (v.dims.length === 0) return '[]'
    if (v.dims.length > 1) return fail('approx')
    const d = v.dims[0]
    if (d.lo && !(d.lo.t === 'num' && Number(d.lo.v) === 0)) return fail('approx')
    const n = d.hi.t === 'num' && /^\d+$/.test(d.hi.v) ? String(Number(d.hi.v) + 1) : `${wrap(expr(d.hi, c), 9)} + 1`
    if (udt) return `[${udt} for _ in range(${n})]` // one value per element, not one shared by all
    return `[${defaultFor(v.type)}] * ${/^\d+$/.test(n) ? n : `(${n})`}`
  }
  if (v.isNew) return foldName(v.type ?? '') === 'collection' ? 'vba.Collection()' : classNew(v.type ?? '', c)?.s ?? fail('approx')
  return udt ?? defaultFor(v.type)
}
const varName = (v: DimVar, c: Ctx): string => varRef(v.name, c)

function valueTarget(t: Extract<Stmt, { t: 'assign' }>['target'], c: Ctx): string {
  if (t.t === 'name') {
    const r = c.sym.resolve(t.name, c.proc)
    if (r.r === 'local' && returnsValue(c.proc) && foldName(t.name) === foldName(c.proc!.name)) return 'result'
    if (r.r === 'local' || r.r === 'global') return varRef(t.name, c)
    if (r.r === 'otherVar') return otherVarRef(t.name, r.module, c)
    return fail(r.r === 'unknown' ? 'unknownName' : 'approx')
  }
  if (t.t === 'call' && t.fn.t === 'name') {
    const r = c.sym.resolveCall(t.fn.name, c.proc).r
    return r === 'local' || r === 'global' ? callE(t.fn, t.args, c).s : fail('approx') // array element `a[i]`; `f(1) = x` / `Mid(s, 1) = x` have no Python form
  }
  if (t.t === 'call' && t.fn.t === 'member' && refType(t.fn.obj, c)?.k === 'type') return callE(t.fn, t.args, c).s // element of an array field of a user type
  if (t.t === 'member') return moduleMemberRef(t, c, true)?.ref ?? fail('unknownMember') // `Mod.X = v` for another module's Public variable
  return fail('unknownMember')
}

/** `ReDim Preserve a(n)`: the same list, cut or filled up to `n + 1` elements. */
function preserveStmt(v: DimVar, c: Ctx): string {
  const type = v.type ?? (c.types.get(foldName(v.name)) ?? c.globalTypes.get(foldName(v.name)))?.type
  const d = v.dims[0]
  if (v.dims.length !== 1 || (d.lo && !(d.lo.t === 'num' && Number(d.lo.v) === 0)) || udtOf(type, c)) return fail('approx')
  const n = d.hi.t === 'num' && /^\d+$/.test(d.hi.v) ? String(Number(d.hi.v) + 1) : `${wrap(expr(d.hi, c), 9)} + 1`
  return `${varName(v, c)} = vba.preserve(${varName(v, c)}, ${n}, ${defaultFor(type)})`
}

function stmtInner(s0: Stmt, c: Ctx): string[] {
  const own = s0.t === 'assign' ? meOwn(s0.target, c) : null // `Me.X = v` where X is a property or variable of the form's own module
  const s: Stmt = own && s0.t === 'assign' ? { ...s0, target: own } : s0
  const h = stmtHook(s, c)
  if (h) return h
  switch (s.t) {
    case 'unparsed': {
      const text = s.text.split(/\r\n|\r|\n/)
      return todoLines(c, s.line, s.line + text.length - 1, 'unparsed', text)
    }
    case 'comment': return [s.text ? `# ${s.text}` : '#']
    case 'dim': {
      if (s.kind === 'static') return fail('approx') // would reset on every call
      // local Const and Dim values are set once at the top of the procedure (fix round 2, ruling R11)
      return []
    }
    case 'redim': {
      if (s.preserve) return s.vars.map((v) => preserveStmt(v, c))
      return s.vars.map((v) => `${varName(v, c)} = ${initFor({ ...v, type: v.type ?? (c.types.get(foldName(v.name)) ?? c.globalTypes.get(foldName(v.name)))?.type }, c)}`)
    }
    case 'assign': {
      const tgt = valueTarget(s.target, c)
      return [`${tgt} = ${s.set ? objExpr(s.value, c).s : udtValue(s.value, coerceAssign(s.target, expr(s.value, c), c), c)}`]
    }
    case 'call': {
      if (s.callee.t !== 'name' && s.callee.t !== 'member' && s.callee.t !== 'bang') return fail('approx')
      return [callE(s.callee, s.args, c, true).s]
    }
    case 'if': {
      if (c.resume && [s.cond, ...s.elifs.map((e) => e.cond)].some((e) => mayFail(e, c))) return ifResume(s, c)
      const out = [`if ${cond(s.cond, c)}:`, ...block(s.then, c)]
      for (const e of s.elifs) out.push(`elif ${cond(e.cond, c)}:`, ...block(e.body, c))
      if (s.else) out.push('else:', ...block(s.else, c))
      return out
    }
    case 'select': { const r = selectStmt(s, c); return [...resumeLead(s, [s.expr], c), ...r] }
    case 'for': return forStmt(s, c)
    case 'forEach': {
      if (s.v.t !== 'name' || refType(s.coll, c)?.k === 'class') return fail('approx') // a class instance enumerates through its NewEnum, not converted
      const coll = expr(s.coll, c).s
      return [...resumeLead(s, [s.coll], c), `for ${valueTarget(s.v, c)} in ${coll}:`, ...loopBlock('for', s.body, c)]
    }
    case 'do': return doStmt(s, c)
    case 'while': return c.resume && mayFail(s.cond, c) ? loopHead(s.cond, 'while', s.body, c) : [`while ${cond(s.cond, c)}:`, ...loopBlock('do', s.body, c)]
    case 'with': { const r = withStmt(s, c); return [...resumeLead(s, [s.obj], c), ...r] }
    case 'exit': {
      if (s.what === 'sub') return ['return']
      if (s.what === 'function' || s.what === 'property') return [returnsValue(c.proc) ? 'return result' : 'return']
      return c.loops[c.loops.length - 1] === s.what ? ['break'] : fail('approx') // Exit For inside a Do (or the reverse) would leave the wrong loop
    }
    case 'label': return c.exitLabels.has(foldName(s.name)) ? [] : fail('goto')
    case 'goto': return c.exitLabels.has(foldName(s.label)) ? [exitLine(c)] : fail('goto')
    case 'onError': {
      if (c.nestedOn.has(s)) return fail('onErrorGoto') // the error mode is procedure-wide and dynamic: not exact inside a block (see procBody)
      if (s.mode === 'goto') { c.resume = false; return fail('onErrorGoto') } // the classic shape is taken before, by procBody
      c.resume = s.mode === 'resumeNext'
      return ['vba.err.clear()'] // every On Error statement resets Err
    }
    case 'resume':
      if (s.target === 'label' && s.label && c.exitLabels.has(foldName(s.label))) return [exitLine(c)]
      return fail(s.target === 'next' ? 'onErrorGoto' : 'goto')
  }
}

const exitLine = (c: Ctx): string => (returnsValue(c.proc) ? 'return result' : 'return')

/** `If` whose condition(s) may fail inside a Resume Next region: VBA resumes with the statement after the failed test, which is the first one of
 *  that branch; the condition is computed into a temp that starts True, inside its own `with`. */
function ifResume(s: Extract<Stmt, { t: 'if' }>, c: Ctx): string[] {
  const branches = [{ cond: s.cond, body: s.then }, ...s.elifs]
  const chain = (from: number): string[] => {
    const out: string[] = []
    for (let k = from; k < branches.length; k++) {
      const b = branches[k]
      const first = k === from
      let test: string
      if (mayFail(b.cond, c)) {
        if (!first) { out.push('else:', ...ind(chain(k))); return out }
        const t = `_c${++c.tmp}`
        out.push(`${t} = True`, 'with vba.resume_next():', `${IND}${t} = ${cond(b.cond, c)}`)
        test = t
      } else test = cond(b.cond, c)
      out.push(`${first ? 'if' : 'elif'} ${test}:`, ...block(b.body, c))
    }
    if (s.else) out.push('else:', ...block(s.else, c))
    return out
  }
  return chain(0)
}

/** `Do While/Until c` / `While c` at the top, condition may fail: evaluated each pass into a temp (True on failure: VBA enters the body). */
function loopHead(cnd: Expr, test: 'while' | 'until', body: Stmt[], c: Ctx): string[] {
  const e = expr(cnd, c)
  const t = `_c${++c.tmp}`
  return ['while True:', ...ind([`${t} = True`, 'with vba.resume_next():', `${IND}${t} = ${test === 'while' ? condText(e) : notText(e)}`, `if not ${t}:`, `${IND}break`]), ...loopBlock('do', body, c)]
}

/** Folded labels whose statements to the next label / the end are only `Exit Sub|Function` (or nothing): jumping there is a return. */
function exitLabelsOf(p: Proc): Set<string> {
  const want = p.kind === 'function' ? 'function' : p.kind === 'sub' ? 'sub' : 'property'
  const out = new Set<string>()
  p.body.forEach((s, k) => {
    if (s.t !== 'label') return
    const rest = p.body.slice(k + 1).filter((x) => x.t !== 'comment' && x.t !== 'label')
    if (rest.length === 0 || (rest[0].t === 'exit' && rest[0].what === want)) out.add(foldName(s.name))
  })
  return out
}

/** Procedure body: the classic `On Error GoTo H … Exit Sub … H: handler` shape becomes `try / except Exception as e: vba.err.set(e)`; anything else
 *  is converted statement by statement (a lone `On Error GoTo` is a TODO). */
function procBody(p: Proc, c: Ctx): string[] {
  // The region of a Resume Next is lexical here, but VBA's error mode is dynamic: exact only for `On Error` statements at the top level. One nested in a block
  // (If / Select / With / loop) keeps its TODO, and one approx TODO heads the procedure since the statements it governs may be wrapped or not.
  c.nestedOn = new Set()
  const top0 = new Set<Stmt>(p.body)
  let firstNested = 0
  walk(p.body, (s) => { if (s.t === 'onError' && !top0.has(s)) { c.nestedOn.add(s); firstNested ||= s.line } })
  if (!c.nestedOn.size) return procBody2(p, c)
  c.notes.push({ proc: p.name, line: p.line, reason: 'approx' })
  return [`# TODO VBA (line ${p.line}, approx): error mode set inside a block (line ${firstNested}); check which statements ignore errors`, ...procBody2(p, c)]
}
function procBody2(p: Proc, c: Ctx): string[] {
  c.resume = false
  c.tmp = 0
  c.exitLabels = exitLabelsOf(p)
  const top = p.body
  const noComment = (xs: Stmt[]): Stmt[] => xs.filter((x) => x.t !== 'comment')
  const i = top.findIndex((s) => s.t === 'onError' && s.mode === 'goto')
  const on = top[i]
  if (i < 0 || on.t !== 'onError') return stmts(top, c)
  const j = top.findIndex((s, k) => k > i && s.t === 'label' && foldName(s.name) === foldName(on.label ?? ''))
  if (j < 0 || (p.kind !== 'sub' && p.kind !== 'function')) return stmts(top, c)
  const protectedPart = top.slice(i + 1, j)
  const handler = top.slice(j + 1)
  const last = noComment(protectedPart).at(-1)
  let anyOn = false
  walk(protectedPart, (s) => { if (s.t === 'onError') anyOn = true })
  walk(handler, (s) => { if (s.t === 'onError' && s.mode === 'goto') anyOn = true })
  // the handler is only reached by an error: the protected part must end with the procedure's exit
  if (anyOn || !last || last.t !== 'exit' || last.what !== (p.kind === 'function' ? 'function' : 'sub')) return stmts(top, c)
  const pre = stmts(top.slice(0, i), c)
  c.resume = false
  const body = stmts(protectedPart, c)
  if (!body.some(isCode)) body.push('pass')
  c.resume = false
  // a final `Resume <exit label>` is the end of the procedure
  const tail = noComment(handler).at(-1)
  const hs = tail && tail.t === 'resume' && tail.target === 'label' && tail.label && c.exitLabels.has(foldName(tail.label)) ? handler.slice(0, handler.lastIndexOf(tail)) : handler
  return [...pre, 'try:', ...ind(['vba.err.clear()', ...body]), 'except Exception as _e:', ...ind(['vba.err.set(_e)', ...stmts(hs, c)])]
}

function loopBlock(kind: 'for' | 'do', body: Stmt[], c: Ctx, tail: string[] = []): string[] {
  c.loops.push(kind)
  try {
    const out = stmts(body, c)
    out.push(...tail)
    if (!out.some(isCode)) out.push('pass')
    return ind(out)
  } finally {
    c.loops.pop()
  }
}

const intLit = (e: Expr): number | null => {
  if (e.t === 'num' && /^\d+$/.test(e.v) && !e.sfx) return Number(e.v)
  if (e.t === 'unary' && e.op === '-') { const n = intLit(e.e); return n === null ? null : -n }
  return null
}

/** Expressions a statement reads (a bare assignment target is a write, not a read). */
function readsOf(s: Stmt): (Expr | null)[] {
  switch (s.t) {
    case 'assign': return [s.value, ...(s.target.t === 'call' ? s.target.args.map((a) => a.value) : s.target.t === 'name' ? [] : [s.target])]
    case 'call': return [s.callee, ...s.args.map((a) => a.value)]
    case 'if': return [s.cond, ...s.elifs.map((e) => e.cond)]
    case 'select': return [s.expr, ...s.cases.flatMap((k) => (k.tests ?? []).flatMap((t) => (t.k === 'range' ? [t.lo, t.hi] : [t.e])))]
    case 'for': return [s.from, s.to, s.step]
    case 'forEach': return [s.coll]
    case 'do': case 'while': return [s.cond]
    case 'with': return [s.obj]
    case 'dim': case 'redim': return s.vars.flatMap((v) => [v.value ?? null, ...v.dims.flatMap((d) => [d.lo, d.hi])])
    default: return []
  }
}
function exprHasName(e: Expr | null, f: string, after: number): boolean {
  if (!e) return false
  switch (e.t) {
    case 'name': return e.line > after && foldName(e.name) === f
    case 'member': case 'bang': return exprHasName(e.obj, f, after)
    case 'call': return exprHasName(e.fn, f, after) || e.args.some((a) => exprHasName(a.value, f, after))
    case 'unary': case 'typeOf': return exprHasName(e.e, f, after)
    case 'binary': return exprHasName(e.l, f, after) || exprHasName(e.r, f, after)
    default: return false
  }
}
/** The variable `name` is read on a physical line after `after` in the procedure body. */
function readAfter(body: Stmt[], name: string, after: number): boolean {
  let found = false
  walk(body, (st) => { if (!found && readsOf(st).some((e) => exprHasName(e, foldName(name), after))) found = true })
  return found
}

function forStmt(s: Extract<Stmt, { t: 'for' }>, c: Ctx): string[] {
  if (s.v.t !== 'name') return fail('approx')
  const step = s.step ? intLit(s.step) : 1
  if (step === null || step === 0) return fail('approx') // sign of the step unknown: range cannot be chosen
  const a = expr(s.from, c)
  const to = intLit(s.to)
  const d = step > 0 ? 1 : -1
  const stop = to !== null ? String(to + d) : `${wrap(expr(s.to, c), 9)} ${d > 0 ? '+' : '-'} 1`
  const v = valueTarget(s.v, c)
  // ruling R10: after the loop VBA's variable is `to + step`, Python's is `to`
  const lead = c.proc && readAfter(c.proc.body, s.v.name, blockEnd(c.src, s.line)) ? todoLines(c, s.line, s.line, 'approx') : []
  return [...lead, ...resumeLead(s, [s.from, s.to, s.step], c), `for ${v} in range(${a.s}, ${stop}${step === 1 ? '' : `, ${step}`}):`, ...loopBlock('for', s.body, c)]
}

function doStmt(s: Extract<Stmt, { t: 'do' }>, c: Ctx): string[] {
  if (!s.test || !s.cond) return ['while True:', ...loopBlock('do', s.body, c)]
  if (s.at === 'top' && c.resume && mayFail(s.cond, c)) return loopHead(s.cond, s.test, s.body, c)
  const e = expr(s.cond, c)
  const stay = s.test === 'while' ? condText(e) : notText(e)
  if (s.at === 'top') return [`while ${stay}:`, ...loopBlock('do', s.body, c)]
  const leave = s.test === 'while' ? notText(e) : condText(e)
  return [...resumeLead(s, [s.cond], c), 'while True:', ...loopBlock('do', s.body, c, [`if ${leave}:`, `${IND}break`])]
}

function withStmt(s: Extract<Stmt, { t: 'with' }>, c: Ctx): string[] {
  const out: string[] = []
  let frame: WithFrame
  try {
    const o = objectE(s.obj, c) ?? objExpr(s.obj, c) // an object stays the object (a control is not its value)
    if (s.obj.t === 'name' && /^[\w]+$/.test(o.s)) frame = { py: o.s, expr: s.obj, failed: false }
    else {
      const base = s.obj.t === 'member' || s.obj.t === 'bang' ? s.obj.name : s.obj.t === 'name' ? s.obj.name : 'obj'
      let nm = `w_${pyIdent(base).toLowerCase()}`
      while (c.withs.some((w) => w.py === nm)) nm += '_'
      out.push(`${nm} = ${o.s}`)
      frame = { py: nm, expr: s.obj, failed: false }
    }
  } catch (e) {
    if (!(e instanceof TodoErr)) throw e
    out.push(...todoLines(c, s.line, simpleEnd(c.src, s.line), e.reason))
    frame = { py: '', expr: s.obj, failed: true } // the body's `.x` lines each become a TODO
  }
  c.withs.push(frame)
  try {
    out.push(...stmts(s.body, c))
  } finally {
    c.withs.pop()
  }
  return out
}

function selectStmt(s: Extract<Stmt, { t: 'select' }>, c: Ctx): string[] {
  if (s.cases.some((k) => k.unparsed !== undefined)) return fail('unparsed') // WHOLE: the statement loop turns it into one TODO per physical line
  if (!s.cases.some((k) => k.tests !== null)) return fail('approx')
  const elseAt = s.cases.findIndex((k) => k.tests === null)
  if (elseAt >= 0 && elseAt !== s.cases.length - 1) return fail('approx')
  const sel = expr(s.expr, c)
  const out: string[] = []
  let e: E = sel
  if (!/^[\w.]+$/.test(sel.s)) {
    const nm = `_sel${c.selDepth ? c.selDepth + 1 : ''}`
    out.push(`${nm} = ${sel.s}`)
    e = { ...sel, s: nm, p: 100 }
  }
  c.selDepth++
  try {
    let first = true
    for (const k of s.cases) {
      if (k.tests === null) { out.push('else:', ...block(k.body, c)); continue }
      const parts = k.tests.map((t): E => {
        if (t.k === 'value') return compare('=', e, expr(t.e, c), c)
        if (t.k === 'is') return compare(t.op, e, expr(t.e, c), c)
        const lo = compare('>=', e, expr(t.lo, c), c)
        const hi = compare('<=', e, expr(t.hi, c), c)
        return { s: `${wrap(lo, 3)} and ${wrap(hi, 3)}`, p: 2, ty: lo.ty === 'any' || hi.ty === 'any' ? 'any' : 'bool' }
      })
      const any = parts.some((x) => x.ty === 'any')
      const text = parts.length === 1 ? parts[0].s : parts.map((x) => wrap(x, 2)).join(' or ')
      out.push(`${first ? 'if' : 'elif'} ${any ? `vba.true(${text})` : text}:`, ...block(k.body, c))
      first = false
    }
  } finally {
    c.selDepth--
  }
  return out
}

// --- procedures ---
type Walker = (s: Stmt) => void
export function walk(body: Stmt[], f: Walker): void {
  for (const s of body) {
    f(s)
    switch (s.t) {
      case 'if': walk(s.then, f); s.elifs.forEach((e) => walk(e.body, f)); if (s.else) walk(s.else, f); break
      case 'select': s.cases.forEach((k) => walk(k.body, f)); break
      case 'for': case 'forEach': case 'do': case 'while': case 'with': walk(s.body, f); break
      default: break
    }
  }
}

function setToNothing(p: Proc, name: string): boolean {
  let hit = false
  walk(p.body, (s) => {
    if (s.t === 'assign' && s.set && s.target.t === 'name' && foldName(s.target.name) === foldName(name) && s.value.t === 'name' && foldName(s.value.name) === 'nothing') hit = true
  })
  return hit
}

function paramText(p: Proc['params'][number], c: Ctx): string {
  const id = pyIdent(c.sym.canonical(p.name, c.proc))
  if (p.paramArray) return `*${id}`
  if (p.def) return `${id}=${expr(p.def, c).s}`
  // ruling R6: a typed Optional gets its type's initial value, a Variant one `vba.MISSING`
  if (!p.optional) return id
  const t = (p.type ?? '').toLowerCase()
  return `${id}=${t === '' || t === 'variant' ? 'vba.MISSING' : defaultFor(p.type)}`
}

/** Python text of a Sub / Function; throws TodoErr when the header cannot be written. */
interface ProcOpts { name?: string; decorator?: string }
const isProp = (p: Proc): boolean => p.kind !== 'sub' && p.kind !== 'function'
/** Python name of a procedure: a class property is the attribute, a Property Get with arguments `get_x`; in a module without properties `get_x` / `set_x`. */
function defName(p: Proc, c: Ctx): string {
  if (c.kind === 'class') {
    const attr = memberIdent(c.sym.canonical(p.name, null))
    return p.kind === 'propGet' && p.params.length ? `get_${attr.toLowerCase()}` : attr
  }
  if (!isProp(p)) return procRef(p.name, c)
  const base = pyIdent(c.sym.canonical(p.name, null))
  return `${p.kind === 'propGet' ? 'get' : 'set'}_${base.toLowerCase()}`
}
function procLines(p: Proc, c: Ctx, o: ProcOpts = {}): { lines: string[]; name: string; params: string[] } {
  c.proc = p
  c.withs = []
  c.loops = []
  c.types = new Map()
  for (const x of p.params) c.types.set(foldName(x.name), { t: tyOf(x.type), type: x.type, arr: /\(\)$/.test(x.type ?? '') })
  walk(p.body, (s) => {
    if (s.t !== 'dim' && s.t !== 'redim') return
    for (const v of s.vars) {
      const k = foldName(v.name)
      const type = v.type ?? (s.t === 'redim' ? c.types.get(k)?.type : undefined) // a ReDim without `As` keeps the type of the Dim
      c.types.set(k, { t: tyOf(type, undefined), arr: v.isArray, type })
    }
  })
  const dropped = eventParams(p, c) // event arguments are not passed by BaseCraft (spec 5.7)
  const params = p.params.filter((x) => !dropped.has(foldName(x.name))).map((x) => paramText(x, c))
  const name = o.name ?? defName(p, c)
  // Python modules have no properties; a class has no property with arguments: a function, flagged
  // a class: `Property Get X(args)` is a method; a standard module: only a setter that has no `set_x(v)` call form (several parameters, Let and Set)
  const propLead = isProp(p) && (c.kind === 'class' ? p.kind === 'propGet' && p.params.length > 0 : p.kind !== 'propGet' && (p.params.length !== 1 || c.props.find((x) => foldName(x.name) === foldName(p.name))?.dup))
    ? todoLines(c, p.line, simpleEnd(c.src, p.line), 'approx') : []
  const globals: string[] = []
  const addGlobal = (n: string): void => {
    if (c.kind !== 'class' && c.sym.resolve(n, p).r === 'global') { const id = pyIdent(c.sym.canonical(n, p)); if (!globals.includes(id)) globals.push(id) }
  }
  walk(p.body, (s) => {
    if (s.t === 'assign') { const t = s.target.t === 'call' ? s.target.fn : s.target; if (t.t === 'name') addGlobal(t.name) }
    else if ((s.t === 'for' || s.t === 'forEach') && s.v.t === 'name') addGlobal(s.v.name)
    else if (s.t === 'redim') s.vars.forEach((v) => addGlobal(v.name))
  })
  // a global modified through an element (`a(i) = v`) needs no `global`; the loop above only adds plain assignments
  // fix round 2: local `Const` first (compile-time in VBA, may be an array bound of a Dim below), each in VBA order
  // ruling R11: `Dim` initial values once, at the top (a Dim inside a loop or branch must not re-initialise)
  const consts: string[] = []
  const dims: string[] = []
  walk(p.body, (st) => {
    if (st.t !== 'dim' || st.kind === 'static') return
    const out = st.kind === 'const' ? consts : dims
    for (const v of st.vars) {
      try {
        // `As New` makes VBA create the object again on the next use after `Set x = Nothing`; Python does not
        if (st.kind === 'dim' && v.isNew && foldName(v.type ?? '') !== 'collection' && (setToNothing(p, v.name) || lateInit(v.type, c))) out.push(...todoLines(c, st.line, simpleEnd(c.src, st.line), 'approx'))
        out.push(st.kind === 'const' ? `${varName(v, c)} = ${expr(v.value ?? fail('approx'), c).s}` : `${varName(v, c)} = ${initFor(v, c)}`)
      } catch (e) {
        if (!(e instanceof TodoErr)) throw e
        out.push(...todoLines(c, st.line, simpleEnd(c.src, st.line), e.reason))
      }
    }
  })
  const body = procBody(p, c)
  // spec 5.7: the procedure assigns a ByRef parameter
  const refs = c.byRef.get(foldName(p.name)) ?? new Set<string>()
  const byRefTodo = p.params.some((x) => refs.has(foldName(x.name)) && !dropped.has(foldName(x.name))) ? todoLines(c, p.line, simpleEnd(c.src, p.line), 'byRef') : []
  const head = [...propLead, ...byRefTodo, ...(o.decorator ? [o.decorator] : []), `def ${name}(${(c.kind === 'class' ? ['self', ...params] : params).join(', ')}):`]
  const inner: string[] = []
  if (globals.length) inner.push(`global ${globals.join(', ')}`)
  if (returnsValue(p)) inner.push(`result = ${udtNew(p.retType, c) ?? defaultFor(p.retType)}`)
  inner.push(...consts, ...dims)
  inner.push(...body)
  if (returnsValue(p)) inner.push('return result')
  if (!inner.some(isCode)) inner.push('pass')
  return { lines: [...head, ...ind(inner)], name, params: params.map((x) => x.replace(/^\*/, '').replace(/=.*$/, '')) }
}

/** Structural check on emitted Python (safety net; the real `ast.parse` check is Task 11's): balanced brackets outside strings, every block
 *  header followed by a deeper-indented line, no tab / space mix. */
export function isValidPythonShape(lines: string[]): boolean {
  const text = lines.join('\n')
  const stack: string[] = []
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' }
  // scan(i, inBraces): returns the index after the scanned region; false on a structural error
  let bad = false
  const scanString = (i: number, f: boolean): number => {
    const q = text[i]
    i++
    while (i < text.length && text[i] !== q) {
      if (text[i] === '\n') { bad = true; return i }
      if (text[i] === '\\') { i += 2; continue }
      if (f && text[i] === '{') {
        if (text[i + 1] === '{') { i += 2; continue }
        i = scanCode(i + 1, true)
        if (text[i] !== '}') { bad = true; return i }
        i++
        continue
      }
      if (f && text[i] === '}' && text[i + 1] === '}') { i += 2; continue }
      i++
    }
    if (i >= text.length) bad = true
    return i + 1
  }
  const scanCode = (i: number, inField: boolean): number => {
    const base = stack.length
    while (i < text.length && !bad) {
      const ch = text[i]
      if (ch === '#') { while (i < text.length && text[i] !== '\n') i++; continue }
      if (ch === '"' || ch === "'") { i = scanString(i, /[fF]/.test(text[i - 1] ?? '') && !/[A-Za-z0-9_]/.test(text[i - 2] ?? '')); continue }
      if (inField && stack.length === base && ch === '}') return i
      if ('([{'.includes(ch)) stack.push(ch)
      else if (')]}'.includes(ch)) { if (stack.pop() !== pairs[ch]) { bad = true; return i } }
      i++
    }
    return i
  }
  scanCode(0, false)
  if (bad || stack.length) return false
  const code = lines.filter((l) => l.trim() && !l.trim().startsWith('#'))
  for (let i = 0; i < code.length; i++) {
    const l = code[i]
    const lead = /^[ \t]*/.exec(l)![0]
    if (lead.includes('\t') && lead.includes(' ')) return false
    const noComment = stripTrailingComment(l)
    if (/^\s*(def|if|elif|else|for|while|with|try|except|finally|class)\b.*:$/.test(noComment)) {
      const next = code[i + 1]
      if (next === undefined || /^[ \t]*/.exec(next)![0].length <= lead.length) return false
    }
  }
  return true
}

/** `line.replace(/\s+#.*$/, '').trimEnd()` in linear time (the regular expression is quadratic on a long run of spaces): cuts from the start of
 *  the first whitespace run that is followed by a `#` with no line end after it. */
export function stripTrailingComment(line: string): string {
  let lastEnd = -1
  for (let k = line.length - 1; k >= 0; k--) { const c = line.charCodeAt(k); if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) { lastEnd = k; break } }
  let cut = -1
  for (let p = line.indexOf('#', lastEnd + 1); p >= 0 && cut < 0; p = line.indexOf('#', p + 1)) {
    let k = p
    while (k > 0 && /\s/.test(line[k - 1]!)) k--
    if (k < p) cut = k
  }
  return (cut < 0 ? line : line.slice(0, cut)).trimEnd()
}

// --- module ---
export interface Emitted { body: string[]; imports: string[]; exports: ModuleExport[]; notes: VbaNote[] }

function declLines(d: Decl, c: Ctx): string[] {
  switch (d.kind) {
    case 'unparsed': {
      const text = d.text.split(/\r\n|\r|\n/)
      const first = text[0] ?? ''
      const reason: TodoReason = /^\s*(?:(?:Public|Private)\s+)?Declare\b/i.test(first) ? 'declare' : /^\s*Implements\b/i.test(first) ? 'implements' : 'unparsed'
      return todoLines(c, d.line, d.line + text.length - 1, reason, text)
    }
    case 'type': return todoLines(c, d.line, simpleToEnd(c.src, d.line, /^\s*End\s+Type\b/i), 'userType')
    case 'var': {
      if (d.withEvents) return todoLines(c, d.line, simpleEnd(c.src, d.line), 'withEvents')
      try {
        // `As New` field: VBA creates it again after `Set x = Nothing` (anywhere in the module) and at its first use; Python once, now
        const lazy = d.vars.some((v) => v.isNew && foldName(v.type ?? '') !== 'collection' && (c.nothing.has(foldName(v.name)) || lateInit(v.type, c)))
        const lead = lazy ? todoLines(c, d.line, simpleEnd(c.src, d.line), 'approx') : []
        return [...lead, ...d.vars.map((v) => `${varName(v, c)} = ${initFor(v, c)}`)]
      } catch (e) {
        if (!(e instanceof TodoErr)) throw e
        return todoLines(c, d.line, simpleEnd(c.src, d.line), e.reason)
      }
    }
    case 'const': {
      try {
        return d.vars.map((v) => `${varName(v, c)} = ${expr(v.value ?? fail('approx'), c).s}`)
      } catch (e) {
        if (!(e instanceof TodoErr)) throw e
        return todoLines(c, d.line, simpleEnd(c.src, d.line), e.reason)
      }
    }
    case 'enum': {
      const out: string[] = []
      let prev: string | null = null
      for (const m of d.members) {
        const id = varRef(m.name, c)
        let v: string
        try {
          v = m.value ? expr(m.value, c).s : prev === null ? '0' : `${prev} + 1`
        } catch (e) {
          if (!(e instanceof TodoErr)) throw e
          out.push(...todoLines(c, m.line, m.line, e.reason))
          prev = null
          continue
        }
        out.push(`${id} = ${v}`)
        prev = id
      }
      return out
    }
  }
}
function simpleToEnd(src: string[], from: number, closer: RegExp): number {
  for (let i = from; i <= src.length; i++) if (closer.test(src[i - 1])) return i
  return from
}

/** A `Type` as a Python class: one attribute per field, set to the field's initial value; the comments of the block stay with their fields. */
function typeClass(d: Extract<Decl, { kind: 'type' }>, c: Ctx, comments: Map<number, string>): string[] {
  const end = simpleToEnd(c.src, d.line, /^\s*End\s+Type\b/i)
  const out: string[] = []
  for (let n = d.line + 1; n <= end; n++) {
    const fields = d.fields.filter((f) => f.line === n)
    const cm = comments.get(n)
    if (!fields.length) { if (cm !== undefined) out.push(cm ? `# ${cm}` : '#') }
    else fields.forEach((f, k) => out.push(`self.${memberIdent(f.name)} = ${initFor(f, c)}${cm && k === fields.length - 1 ? `  # ${cm}` : ''}`))
  }
  if (!out.some(isCode)) out.push('pass')
  return [`class ${pyIdent(d.name)}:`, ...ind(['def __init__(self):', ...ind(out)])]
}
/** The Enum type names and the user types `m` sees: its own, and the Public ones of the other standard modules (`Mod.T`; `T` alone when one module has it). */
function typesInSight(m: VbaModule, o: { name: string; env: VbaEnv }): { enums: Set<string>; udts: Map<string, Udt> } {
  const self = foldName(o.name)
  const others = [...o.env.modules].filter(([k, x]) => x.kind === 'module' && foldName(k) !== self)
  const enums = new Set([...m.decls.flatMap((d) => (d.kind === 'enum' ? [d.name] : [])), ...others.flatMap(([, x]) => x.enums ?? [])].map(foldName))
  const udts = new Map<string, Udt>()
  const owners = new Map<string, number>()
  for (const [, x] of others) for (const t of x.types ?? []) owners.set(foldName(t.name), (owners.get(foldName(t.name)) ?? 0) + 1)
  for (const [k, x] of others) {
    for (const t of x.types ?? []) {
      const u: Udt = { name: t.name, py: `${x.python}.${pyIdent(t.name)}()`, module: x.python, fields: t.fields.map((f) => ({ ...f, type: normType(f.type, { enums }) })) }
      udts.set(`${foldName(k)}.${foldName(t.name)}`, u)
      if (owners.get(foldName(t.name)) === 1) udts.set(foldName(t.name), u)
    }
  }
  for (const d of m.decls) {
    if (d.kind !== 'type' || !udtOk(d.fields)) continue
    const u: Udt = { name: d.name, py: `${pyIdent(d.name)}()`, fields: d.fields.map((f) => ({ ...udtField(f), type: normType(f.type, { enums }) })) }
    udts.set(foldName(d.name), u)
    udts.set(`${self}.${foldName(d.name)}`, u)
  }
  return { enums, udts }
}
/** Every declared type of the module that names an Enum becomes `Long` (variables, fields, parameters, results). */
function enumTypesAsLong(m: VbaModule, enums: Set<string>): void {
  const fix = (v: { type?: string }): void => { v.type = normType(v.type, { enums }) }
  for (const d of m.decls) (d.kind === 'var' || d.kind === 'const' ? d.vars : d.kind === 'type' ? d.fields : []).forEach(fix)
  for (const p of m.procs) {
    p.params.forEach(fix)
    p.retType = normType(p.retType, { enums })
    walk(p.body, (s) => { if (s.t === 'dim' || s.t === 'redim') s.vars.forEach(fix) })
  }
}

/** A procedure as Python; the whole procedure as comments with one TODO when it cannot be written (never an exception out of the converter). */
function procBlock(p: Proc, c: Ctx, o: ProcOpts = {}, reason0?: TodoReason): { lines: string[]; ok: boolean; name: string; params: string[] } {
  c.proc = p
  const n0 = c.notes.length
  const done0 = new Set(c.done)
  try {
    if (reason0) throw new TodoErr(reason0)
    const r = procLines(p, c, o)
    if (!isValidPythonShape(r.lines)) throw new TodoErr('unparsed')
    return { ...r, ok: true }
  } catch (e) {
    const reason: TodoReason = e instanceof TodoErr ? e.reason : 'unparsed'
    c.notes.length = n0
    c.done = done0
    c.notes.push({ proc: p.name, line: p.line, reason })
    return { lines: [`# TODO VBA (line ${p.line}, ${reason}): ${p.raw[0].trim()}`, ...p.raw.slice(1).map((l) => `# ${l}`.trimEnd())], ok: false, name: '', params: [] }
  }
}

type Item = { line: number; lines: string[]; proc: boolean }

/** Spec 5.8: one Python class. Module-level variables and constants are set in `__init__` (then the `Class_Initialize` body), `Class_Terminate` is a
 *  TODO, `Property Get/Let/Set` of a name are one `@property` and its setter. */
function emitClass(m: VbaModule, c: Ctx, items: Item[], typeRanges: [number, number][]): Emitted {
  const decls = items.filter((i) => !i.proc)
  const init = decls.flatMap((i) => i.lines)
  const methods: Item[] = []
  const grouped = new Set<Proc>()
  for (const p of m.procs) {
    if (grouped.has(p)) continue
    if (/^class_initialize$/i.test(p.name)) {
      const r = p.kind === 'sub' && !p.params.length ? procBlock(p, c) : procBlock(p, c, {}, 'approx')
      const at = r.lines.findIndex((l) => l.startsWith('def '))
      init.push(...(r.ok ? r.lines.slice(at + 1).map((l) => l.slice(IND.length)) : r.lines))
    } else if (isLifecycle(p.name)) {
      methods.push({ line: p.line, lines: procBlock(p, c, {}, 'terminate').lines, proc: true })
    } else if (isProp(p)) {
      const group = m.procs.filter((x) => isProp(x) && foldName(x.name) === foldName(p.name))
      group.forEach((x) => grouped.add(x))
      methods.push({ line: p.line, lines: propGroup(group, c), proc: true })
    } else methods.push({ line: p.line, lines: procBlock(p, c).lines, proc: true })
  }
  c.proc = null
  const first = Math.min(...[...decls.map((d) => d.line), ...m.procs.map((p) => p.line)])
  const head: string[] = []
  const inside: Item[] = [...methods]
  for (const [line, text] of m.comments) {
    if (typeRanges.some(([a, b]) => line > a && line <= b)) continue
    const it = { line, lines: [text ? `# ${text}` : '#'], proc: false }
    if (line < first) head.push(...it.lines)
    else inside.push(it)
  }
  inside.sort((a, b) => a.line - b.line)
  const cls: string[] = [`class ${pyIdent(c.name)}:`]
  const initBody = init.some(isCode) ? init : [...init, 'pass']
  const parts: string[][] = [['def __init__(self):', ...ind(initBody)], ...inside.map((i) => i.lines)]
  parts.forEach((ls, k) => { if (k) cls.push(''); cls.push(...ind(ls)) })
  const types = items.filter((i) => i.proc).flatMap((i) => [...i.lines, '', '']) // the class module's own `Type`s: classes before it
  return { body: [...head, ...(head.length ? ['', ''] : []), ...types, ...cls], imports: [...c.imports].sort(), exports: [], notes: c.notes }
}

/** The procedures of one property name: getter `@property`, setter `@x.setter`; a setter alone is `x = property(None, _set_x)`. */
function propGroup(group: Proc[], c: Ctx): string[] {
  const base = memberIdent(c.sym.canonical(group[0].name, null))
  const gets = group.filter((x) => x.kind === 'propGet')
  const sets = group.filter((x) => x.kind !== 'propGet')
  const out: string[] = []
  const withArgs = gets.some((g) => g.params.length > 0)
  let getterOk = false
  gets.forEach((g, k) => {
    const r: ReturnType<typeof procBlock> = k === 0 && !withArgs ? procBlock(g, c, { decorator: '@property' }) : withArgs && k === 0 ? procBlock(g, c) : procBlock(g, c, {}, 'approx')
    getterOk = getterOk || (k === 0 && r.ok && !withArgs)
    out.push(...(out.length ? ['', ...r.lines] : r.lines))
  })
  let setter: string[] | null = null
  for (const sx of sets) {
    const bad = withArgs || sx.params.length !== 1
    const n0 = c.notes.length
    const done0 = new Set(c.done)
    const r: ReturnType<typeof procBlock> = bad ? procBlock(sx, c, {}, 'approx') : setter ? procBlock(sx, c, { name: `${base}_` }) : procBlock(sx, c, getterOk ? { decorator: `@${base}.setter` } : { name: `_set_${base}` })
    if (!bad && !setter && r.ok) {
      setter = r.lines
      out.push(...(out.length ? ['', ...r.lines] : r.lines))
      if (!getterOk) out.push(`${base} = property(None, _set_${base})`)
    } else if (!bad && setter && r.ok) {
      // a Let and a Set of one name share the setter: the second one is only dropped when it says the same thing
      const body = (ls: string[]): string => ls.filter((l) => l.startsWith(' ')).join('|')
      if (body(r.lines) !== body(setter)) { c.notes.length = n0; c.done = done0; out.push('', ...procBlock(sx, c, {}, 'approx').lines) } // not dropped: only its own TODO
      else { c.notes.length = n0; c.done = done0 } // dropped: its notes would repeat the first one's
    } else out.push(...(out.length ? ['', ...r.lines] : r.lines))
  }
  return out
}

export function emitModule(m: VbaModule, text: string, o: { kind: 'module' | 'class' | 'form' | 'report'; name: string; env: VbaEnv }): Emitted {
  const { enums, udts } = typesInSight(m, o)
  enumTypesAsLong(m, enums)
  const scan = scanModule(m)
  const sym = symbols(m, o.env, o.name)
  const c: Ctx = {
    udts, enums,
    sym, env: o.env, kind: o.kind, name: o.name, proc: null,
    privates: new Set(o.kind === 'module' ? scan.privates.map(foldName) : []),
    retTypes: new Map(m.procs.filter((p) => p.retType).map((p) => [foldName(p.name), p.retType!])),
    globalTypes: new Map<string, VarInfo>(), types: new Map(), imports: new Set(), withs: [], loops: [], selDepth: 0,
    binary: ![...m.comments.values()].some((t) => /^Option\s+Compare\s+(?:Database|Text)\b/i.test(t.trim())),
    procs: new Map(m.procs.map((p) => [foldName(p.name), p])),
    src: text.split(/\r\n|\r|\n/), done: new Set(), notes: [], resume: false, tmp: 0, exitLabels: new Set(), nestedOn: new Set(),
    byRef: new Map(m.procs.map((p): [string, Set<string>] => [foldName(p.name), byRefAssigned(p)]).filter(([, v]) => v.size)),
    own: new Map(o.kind === 'class' ? classMembers(m, true).map((x) => [foldName(x.name), x]) : []),
    props: o.kind === 'class' ? [] : moduleProps(m, true), objOk: null, nothing: new Set(),
  }
  for (const p of m.procs) {
    walk(p.body, (s) => { if (s.t === 'assign' && s.set && s.value.t === 'name' && foldName(s.value.name) === 'nothing') {
      const t = s.target // `Set x = Nothing`, `Set Me.x = Nothing`, `Set Me!x = Nothing`
      if (t.t === 'name') c.nothing.add(foldName(t.name))
      else if ((t.t === 'member' || t.t === 'bang') && t.obj?.t === 'name' && foldName(t.obj.name) === 'me') c.nothing.add(foldName(t.name))
    } })
  }
  for (const d of m.decls) {
    if (d.kind === 'var' || d.kind === 'const') {
      for (const v of d.vars) {
        const lit = v.value?.t === 'unary' && v.value.op === '-' ? v.value.e : v.value // `Const X = -1` is a number too
        const t: Ty = v.type ? tyOf(v.type) : d.kind === 'const' && lit ? (lit.t === 'str' && lit === v.value ? 'str' : lit.t === 'num' ? 'num' : 'any') : tyOf(undefined, undefined)
        c.globalTypes.set(foldName(v.name), { t, arr: v.isArray, type: v.type })
      }
    } else if (d.kind === 'enum') for (const x of d.members) c.globalTypes.set(foldName(x.name), { t: 'num', arr: false })
  }
  const items: Item[] = []
  const typeRanges: [number, number][] = []
  for (const d of m.decls) {
    if (d.kind === 'type') typeRanges.push([d.line, simpleToEnd(c.src, d.line, /^\s*End\s+Type\b/i)])
    const asClass = d.kind === 'type' && udts.get(foldName(d.name))?.fields.length === d.fields.length && udtOk(d.fields)
    let lines: string[]
    try {
      lines = asClass ? typeClass(d, c, m.comments) : declLines(d, c)
    } catch {
      lines = todoLines(c, d.line, d.line, 'unparsed')
    }
    items.push({ line: d.line, lines, proc: asClass }) // a class stands apart like a procedure
  }
  const exports: ModuleExport[] = []
  if (o.kind === 'class') return emitClass(m, c, items, typeRanges)
  for (const p of m.procs) {
    const r = procBlock(p, c)
    if (r.ok && !r.name.startsWith('_')) exports.push({ name: r.name, params: r.params })
    items.push({ line: p.line, lines: r.lines, proc: true })
  }
  c.proc = null
  for (const [line, text2] of m.comments) {
    if (typeRanges.some(([a, b]) => line > a && line <= b)) continue
    items.push({ line, lines: [text2 ? `# ${text2}` : '#'], proc: false })
  }
  items.sort((a, b) => a.line - b.line)
  const body: string[] = []
  let prevProc = false
  for (const it of items) {
    if (!it.lines.length) continue
    if (body.length && (it.proc || prevProc)) body.push('', '')
    body.push(...it.lines)
    prevProc = it.proc
  }
  return { body, imports: [...c.imports].sort(), exports, notes: c.notes }
}
