// VBA -> Python emitter, expressions (spec 5.2, 5.3, 5.7). Pure. Any construct without a certain translation throws TodoErr: the statement
// loop in emit.ts turns it into a `# TODO VBA (line n, reason)` line.
import { foldName } from '../field-types'
import type { Arg, Expr, Proc } from './ast'
import { classNew, collIndex, defaultInstance, memberAccess, memberIdent, modProp, ownMember, refType, type ClassMember, type ModuleProp, type Udt } from './classes'
import { constNumberOf, isAnswerVar, mapAccess, meOwn, newReason } from './objects-map'
import { pyIdent, type symbols, type VbaEnv } from './symbols'

export type TodoReason = 'unparsed' | 'unknownName' | 'unknownMember' | 'office' | 'createObject' | 'shell' | 'files' | 'declare'
  | 'byRef' | 'onErrorGoto' | 'goto' | 'eventArg' | 'implements' | 'withEvents' | 'userType' | 'terminate' | 'approx'
export interface VbaNote { proc: string | null; line: number; reason: TodoReason }

export class TodoErr extends Error {
  constructor(public reason: TodoReason) { super(reason) }
}
export const fail = (reason: TodoReason): never => { throw new TodoErr(reason) }

/** Static type of an expression: `any` = may be Null (field, control, Variant, unknown). */
export type Ty = 'str' | 'num' | 'bool' | 'date' | 'any'
/** Python text, its precedence level (100 = atom) and static type. */
/** `exact`: a text BaseCraft writes in one fixed lower-case spelling (a MsgBox answer): compared with `==` whatever the module's Option Compare. */
/** `answer`: the result of a MsgBox (or a variable only ever given one): a number written next to it is turned back into the answer's name. */
export interface E { s: string; p: number; ty: Ty; exact?: boolean; answer?: boolean }
export interface VarInfo { t: Ty; arr: boolean; type?: string }
export interface WithFrame { py: string; expr: Expr; failed: boolean }

export interface Ctx {
  sym: ReturnType<typeof symbols>
  env: VbaEnv
  kind: 'module' | 'class' | 'form' | 'report'
  name: string
  proc: Proc | null
  /** Folded names of standard-module Private procedures (emitted `_<name>`, ruling R1); empty outside standard modules. */
  privates: Set<string>
  retTypes: Map<string, string>
  globalTypes: Map<string, VarInfo>
  types: Map<string, VarInfo>
  /** Python module names to `import` (datetime, other modules). */
  imports: Set<string>
  withs: WithFrame[]
  loops: ('for' | 'do')[]
  selDepth: number
  /** `Option Compare Binary` (or no Option Compare line): text compares with Python operators (ruling R7). */
  binary: boolean
  /** Own procedures by folded name (named arguments take the declared parameter spelling). */
  procs: Map<string, Proc>
  /** Physical lines of the module text (index = line - 1). */
  src: string[]
  /** Physical lines already given a TODO (a line is never TODO'd twice). */
  done: Set<number>
  notes: VbaNote[]
  /** Inside an `On Error Resume Next` region (Task 7): each simple statement is wrapped in `with vba.resume_next():`. */
  resume: boolean
  /** Counter of the temporaries (`_c1`…) a Resume Next region computes a header condition into; per procedure. */
  tmp: number
  /** Folded labels whose only statement left is `Exit Sub/Function` (or the procedure end): `GoTo` / `Resume` them is a `return`. */
  exitLabels: Set<string>
  /** `On Error` statements nested in a block (not at the procedure's top level): never exact, TODO. */
  nestedOn: Set<unknown>
  /** Folded procedure name -> folded names of its ByRef parameters it assigns (spec 5.7). */
  byRef: Map<string, Set<string>>
  /** Class module being converted: all its members (public and private) by folded name; empty otherwise. */
  own: Map<string, ClassMember>
  /** Standard / form module being converted: its Property procedures (`get_x` / `set_x` functions, ruling R18); empty otherwise. */
  props: ModuleProp[]
  /** Folded names set to Nothing (`Set x = Nothing`) in any procedure of the module. */
  nothing: Set<string>
  /** The expression that may be an object (class instance) rather than its default value: see `objExpr`. */
  objOk: Expr | null
  /** User types (`Type … End Type`) that are a Python class, by folded name (`tx`, and `mod.tx` for another module's). */
  udts: Map<string, Udt>
  /** Folded names of the Enum types in sight: a declared type naming one is a Long. */
  enums: Set<string>
}

// precedence levels of the Python operators we emit
const P = { or: 1, and: 2, not: 3, cmp: 4, bor: 5, bxor: 6, band: 7, add: 9, mul: 10, unary: 11, pow: 12, atom: 100 }
const atom = (s: string, ty: Ty = 'any'): E => ({ s, p: P.atom, ty })
export const wrap = (e: E, min: number): string => (e.p >= min ? e.s : `(${e.s})`)
export const pyStr = (s: string): string => JSON.stringify(s)

const NUM_TYPES = new Set(['integer', 'long', 'longlong', 'byte', 'single', 'double', 'currency', 'decimal'])
export function tyOf(type?: string, sfx?: string): Ty {
  const t = (type ?? '').toLowerCase().replace(/\s*\*.*$/, '').replace(/\(\)$/, '')
  if (t === 'string') return 'str'
  if (NUM_TYPES.has(t)) return 'num'
  if (t === 'boolean') return 'bool'
  if (t === 'date') return 'date'
  if (t === '' && sfx) return sfx === '$' ? 'str' : '%&!#@'.includes(sfx) ? 'num' : 'any'
  return 'any'
}
/** A declared type as the emitter reads it: the name of an Enum (`Kind`, `Mod.Kind`) is a Long. */
export const normType = (type: string | undefined, c: { enums: Set<string> }): string | undefined =>
  (type && c.enums.has(foldName(type.trim().replace(/\(\)$/, '').replace(/^.*\./, ''))) ? (/\(\)$/.test(type) ? 'Long()' : 'Long') : type)
/** Initial value of a variable of that VBA type (spec 5.7, Declared types). */
export function defaultFor(type?: string): string {
  const t = (type ?? '').toLowerCase().replace(/\s*\*.*$/, '')
  if (t === '' || t === 'variant') return 'vba.EMPTY'
  if (t === 'string') return '""'
  if (NUM_TYPES.has(t)) return '0'
  if (t === 'boolean') return 'False'
  if (t === 'date') return 'vba.EMPTY_DATE'
  return 'None'
}

const BOOL_FNS = new Set(['isnull', 'isempty', 'ismissing', 'isnumeric', 'isdate', 'isarray', 'isobject', 'cbool'])
const STR_FNS = new Set(['cstr', 'chr', 'space', 'str', 'hex', 'oct', 'join'])
const NUM_FNS = new Set(['cint', 'clng', 'cdbl', 'csng', 'ccur', 'cbyte', 'ubound', 'lbound', 'instrrev', 'asc'])

const CMP: Record<string, [string, string]> = {
  '=': ['==', 'eq'], '<>': ['!=', 'ne'], '<': ['<', 'lt'], '<=': ['<=', 'le'], '>': ['>', 'gt'], '>=': ['>=', 'ge'],
}

/** Comparison: Python operator when both sides have the same known non-Null type, else the Null-propagating helper. */
const ANSWER_NAMES = ['ok', 'cancel', 'abort', 'retry', 'ignore', 'yes', 'no']
/** MsgBox gives text here, VBA a number: `answer = 6` is read as `answer = vbYes`; another number, or a non-literal one, is not guessed. */
function answerSide(x: E, other: E, op: string): E {
  if (!x.answer || other.answer || other.exact) return other
  if (op !== '=' && op !== '<>') return other.ty === 'num' ? fail('approx') : other // an order compare of the answer text with a number has no meaning here
  const n = /^\d+$/.test(other.s) ? Number(other.s) : null
  if (n !== null && n >= 1 && n <= 7) return { s: `'${ANSWER_NAMES[n - 1]}'`, p: 100, ty: 'str', exact: true }
  return other.ty === 'num' ? fail('approx') : other
}
export function compare(op: string, a0: E, b0: E, c: Ctx): E {
  const [py, fn] = CMP[op]
  const a = answerSide(b0, a0, op), b = answerSide(a0, b0, op)
  // ruling R7: text compares case-insensitively unless the module is `Option Compare Binary`
  if (a.ty === b.ty && a.ty !== 'any' && (a.ty !== 'str' || c.binary || a.exact || b.exact)) return { s: `${wrap(a, P.cmp + 1)} ${py} ${wrap(b, P.cmp + 1)}`, p: P.cmp, ty: 'bool' }
  const maybeText = (x: E): boolean => x.ty === 'any' || x.ty === 'str' // a number on one side makes the compare numeric
  const text = maybeText(a) && maybeText(b)
  return { s: `vba.${fn}(${a.s}, ${b.s}${c.binary && text ? ', binary=True' : ''})`, p: P.atom, ty: a.ty !== 'any' && b.ty !== 'any' ? 'bool' : 'any' }
}

/** Condition text: a possibly-Null value goes through vba.true (Null is false). */
export function condText(e: E): string {
  return e.ty === 'any' ? `vba.true(${e.s})` : e.s
}
export const cond = (e: Expr, c: Ctx): string => condText(expr(e, c))

/** Negated condition text. */
export function notText(e: E): string {
  return e.ty === 'any' ? `not vba.true(${e.s})` : `not ${wrap(e, P.cmp)}`
}

// --- extension points (Task 6 fills these) ---
/** Member / bang chains and `Me`, `Forms`, `DoCmd`, `CurrentDb`…: return the Python for a `name`, `member`, `bang` or `call` node, or null to fall through
 *  to the default (which gives a TODO for anything with an unknown owner). `c.withs` holds the enclosing With frames (innermost last): a member with
 *  `obj: null` belongs to `c.withs.at(-1)`; its `py` is the Python variable, its `expr` the VBA object expression. */
export function accessHook(e: Expr, c: Ctx): E | null {
  return errAccess(e, c) ?? mapAccess(e, c)
}

/** `Err.Number` / `.Description` / `.Source` (Task 7): the `vba.err` object of `basecraft.vba`. (`Error(n)` is a keyword the parser leaves `unparsed`.) */
function errAccess(e: Expr, _c: Ctx): E | null {
  if (e.t === 'member' && e.obj?.t === 'name' && foldName(e.obj.name) === 'err') {
    const n = foldName(e.name)
    if (n === 'number') return atom('vba.err.number', 'num')
    if (n === 'description' || n === 'source') return atom(`vba.err.${n}`, 'str')
    return fail('approx')
  }
  return null
}

const typeInfo = (name: string, sfx: string | undefined, c: Ctx): VarInfo => c.types.get(foldName(name)) ?? c.globalTypes.get(foldName(name)) ?? { t: tyOf(undefined, sfx), arr: false }

/** Python name of a procedure of this module (`_` prefix for standard-module Private ones, ruling R1). */
export function procRef(name: string, c: Ctx): string {
  const id = pyIdent(c.sym.canonical(name, null))
  return c.privates.has(foldName(name)) ? `_${id}` : id
}
/** A Function / Property Get gives its value back through `result`. */
export const returnsValue = (p: Proc | null): boolean => p?.kind === 'function' || p?.kind === 'propGet'
/** Python name of a variable; a module-level variable of a class module is an attribute (`self.x`, spec 5.8). */
export function varRef(name: string, c: Ctx): string {
  const id = pyIdent(c.sym.canonical(name, c.proc))
  return c.kind === 'class' && c.sym.resolve(name, c.proc).r === 'global' ? `self.${memberIdent(c.sym.canonical(name, c.proc))}` : id
}
const isOwnResult = (name: string, c: Ctx): boolean => returnsValue(c.proc) && foldName(name) === foldName(c.proc!.name)

function retTy(name: string, c: Ctx): Ty {
  return tyOf(c.retTypes.get(foldName(name)))
}

/** `Mod.Fn` (a bare standard-module name, or a public of another module): Python `Module.fn`, adds the import. Null when `e` is neither. */
/** `Mod.X` for a standard module's Public procedure, Public variable or Public Const; a write target (`write`) is only a variable. */
export function moduleMemberRef(e: Expr, c: Ctx, write = false): { ref: string; proc: boolean; module: string } | null {
  if (e.t !== 'member' || !e.obj || e.obj.t !== 'name') return null
  const r = c.sym.resolve(e.obj.name, c.proc)
  if (r.r !== 'module') return null
  const m = c.env.modules.get(r.module)!
  const f = foldName(e.name)
  const proc = write ? undefined : m.publics.find((p) => foldName(p) === f)
  const pub = proc ?? m.vars?.find((p) => foldName(p) === f)
  if (!pub) return write ? null : fail('unknownName')
  c.imports.add(m.python)
  return { ref: `${m.python}.${pyIdent(pub)}`, proc: proc !== undefined, module: r.module }
}

/** Ruling R24: a value of unknown (Null-able / Variant) type given to a scalar-typed variable or Function result is converted as VBA does. */
export function coerceAssign(target: Expr, v: E, c: Ctx): string {
  if (v.ty !== 'any' || target.t !== 'name') return v.s
  const r = c.sym.resolve(target.name, c.proc).r
  let type: string | undefined
  const sfx = target.sfx
  if (r === 'local' && isOwnResult(target.name, c)) type = c.proc!.retType
  else if (r === 'local' || r === 'global') { const vi = typeInfo(target.name, target.sfx, c); if (vi.arr) return v.s; type = vi.type }
  else return v.s
  return coerceTo(type, sfx, v)
}
/** `v` given to a variable or field declared `type` (or with the name suffix `sfx`). */
export function coerceTo(type: string | undefined, sfx: string | undefined, v: E): string {
  if (v.ty !== 'any') return v.s
  const ty = tyOf(type, sfx)
  const ik = type ? type.toLowerCase() : sfx === '%' ? 'integer' : sfx === '&' ? 'long' : ''
  if (ty === 'str') return `vba.to_str(${v.s})`
  if (ty === 'num') return ['byte', 'integer', 'long', 'longlong'].includes(ik) ? `vba.to_num(${v.s}, "${ik}")` : `vba.to_num(${v.s})`
  if (ty === 'bool') return `vba.to_bool(${v.s})`
  if (ty === 'date') return `vba.to_date(${v.s})`
  return v.s
}

/** `Mod.X` for another standard module's Public variable. */
export function otherVarRef(name: string, module: string, c: Ctx): string {
  const m = c.env.modules.get(module)!
  c.imports.add(m.python)
  return `${m.python}.${pyIdent(m.vars?.find((p) => foldName(p) === foldName(name)) ?? name)}`
}

function otherProcRef(name: string, module: string, c: Ctx): string {
  const m = c.env.modules.get(module)!
  const pub = m.publics.find((p) => foldName(p) === foldName(name)) ?? name
  c.imports.add(m.python)
  return `${m.python}.${pyIdent(pub)}`
}

export type Prm = { name: string; optional: boolean; paramArray: boolean; type?: string }
/** `prms`: the parameters of the procedure called, when it is known (its declared spellings are the Python names). */
export function argText(a: Arg[], c: Ctx, named: boolean, prms?: Prm[]): string {
  let byName = false // after an omitted Optional argument, the following ones are passed by name
  const out: string[] = []
  a.forEach((x, i) => {
    const prm = prms && (x.name ? prms.find((q) => foldName(q.name) === foldName(x.name!)) : prms[i])
    if (!x.value) { // omitted argument: the parameter keeps its default
      if (!named || x.name || !prm?.optional || prm.paramArray) fail('approx')
      byName = true
      return
    }
    const val = (v: Expr): E => (prm && isObjectType(prm.type, c) ? objExpr(v, c) : expr(v, c)) // an instance passed to an object parameter is not its default member
    if (x.name) { if (!named) fail('approx'); out.push(`${pyIdent(prm?.name ?? x.name)}=${val(x.value).s}`) }
    else if (byName) out.push(`${pyIdent(!prm || prm.paramArray ? fail('approx') : prm.name)}=${val(x.value).s}`)
    else out.push(val(x.value).s)
  })
  return out.join(', ')
}
/** Parameters of a Public procedure of another standard module (an Access name). */
const sigOf = (module: string, name: string, c: Ctx): Prm[] | undefined => c.env.modules.get(module)?.sigs?.[foldName(name)]

/** A call or index: `fn(args)`. `asStmt`: a variable followed by arguments is not a statement. */
export function callE(fn: Expr, args: Arg[], c: Ctx, asStmt = false): E {
  const own = meOwn(fn, c) // `Me.Proc args` in a form module is the module's own procedure
  if (own) return callE(own, args, c, asStmt)
  if (fn.t === 'name') {
    const r = c.sym.resolveCall(fn.name, c.proc)
    switch (r.r) {
      case 'proc': {
        const k = ownMember(fn.name, args, c)
        if (k) return k
        const mp = modProp(fn, c)
        if (mp) return asStmt ? fail('approx') : atom(`${mp.fn('get')}(${argText(args, c, false)})`, tyOf(mp.retType))
        return { s: `${procRef(fn.name, c)}(${argText(args, c, true, c.procs.get(foldName(fn.name))?.params)})`, p: P.atom, ty: retTy(fn.name, c) }
      }
      case 'otherProc': {
        const mp = modProp(fn, c)
        if (mp) return asStmt ? fail('approx') : atom(`${mp.fn('get')}(${argText(args, c, false)})`)
        return atom(`${otherProcRef(fn.name, r.module, c)}(${argText(args, c, true, sigOf(r.module, fn.name, c))})`)
      }
      case 'builtin': {
        const f = foldName(fn.name)
        if (f === 'typename' || f === 'vartype') return fail('approx') // VBA's types are not the expression library's (Integer / Long / Double…): no certain Python form
        if (f === 'ismissing') { // ruling R6
          const a0 = args[0]?.value
          if (args.length !== 1 || !a0 || args[0].name || a0.t !== 'name' || c.sym.resolve(a0.name, c.proc).r !== 'local') return fail('approx')
          return { s: `${varRef(a0.name, c)} is vba.MISSING`, p: P.cmp, ty: 'bool' }
        }
        const ty: Ty = fn.sfx === '$' || STR_FNS.has(f) ? 'str' : BOOL_FNS.has(f) ? 'bool' : NUM_FNS.has(f) ? 'num' : f === 'cdate' ? 'date' : 'any'
        return { s: `${r.py}(${argText(args, c, false)})`, p: P.atom, ty }
      }
      case 'local': case 'global': {
        const ci = collIndex(fn, args, c)
        if (ci) return ci
        if (refType(fn, c)?.k === 'class') return fail('approx') // `o(args)` is the default member (or an error), never an index
        if (asStmt || args.length !== 1 || !args[0].value || args[0].name) return fail('approx')
        const vi = typeInfo(fn.name, fn.sfx, c)
        return { s: `${varRef(fn.name, c)}[${expr(args[0].value, c).s}]`, p: P.atom, ty: vi.arr ? vi.t : 'any' }
      }
      case 'unknown': return fail(foldName(fn.name) === 'typename' ? 'approx' : 'unknownName') // TypeName on an object: no certain Python form
      default: return fail('approx')
    }
  }
  if (fn.t === 'member') {
    const mp = modProp(fn, c)
    if (mp) return atom(`${mp.fn('get')}(${argText(args, c, false)})`)
    const k = memberAccess(fn, args, c)
    if (k) return k
  }
  if (fn.t === 'member' || fn.t === 'bang') {
    const mm = moduleMemberRef(fn, c)
    if (mm) return atom(`${mm.ref}(${argText(args, c, true, mm.proc ? sigOf(mm.module, fn.name, c) : undefined)})`)
    return fail('unknownMember')
  }
  return fail('approx')
}

function numE(e: Extract<Expr, { t: 'num' }>): E {
  const v = e.v
  const radix = /^&([HhOo])([0-9A-Fa-f]+)$/.exec(v)
  if (radix) {
    const hex = radix[1].toLowerCase() === 'h'
    let n = parseInt(radix[2], hex ? 16 : 8)
    // a VBA Integer / Long literal without suffix wraps negative (&HFFFF = -1)
    if (!e.sfx && hex && radix[2].length <= 4 && n >= 0x8000) n -= 0x10000
    else if (!e.sfx && hex && radix[2].length <= 8 && n >= 0x80000000) n -= 2 ** 32
    else if (!e.sfx && !hex && n > 0xffff) { /* octal Long: keep */ }
    const s = n < 0 ? String(n) : `${hex ? '0x' : '0o'}${radix[2]}`
    return { s, p: n < 0 ? P.unary : P.atom, ty: 'num' }
  }
  return atom(/^\d+$/.test(v) ? String(Number(v)) : v, 'num')
}

function dateE(v: string, c: Ctx): E {
  const m = /^(?:(\d{1,2})\/(\d{1,2})\/(\d{4})|(\d{4})-(\d{2})-(\d{2}))(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/.exec(v.trim())
  if (!m) return fail('approx') // a time alone, a two-digit year…
  const [y, mo, d] = m[3] ? [m[3], m[1], m[2]] : [m[4], m[5], m[6]]
  const parts = [y, mo, d].map((x) => String(Number(x)))
  if (m[7] !== undefined) {
    let h = Number(m[7])
    if (m[10]) h = (h % 12) + (m[10].toLowerCase() === 'pm' ? 12 : 0)
    parts.push(String(h), String(Number(m[8])), String(Number(m[9] ?? '0')))
  }
  c.imports.add('datetime')
  return atom(`datetime.datetime(${parts.join(', ')})`, 'date')
}

/** Operands of a `&` chain, left to right. */
function concatParts(e: Expr, out: Expr[]): void {
  if (e.t === 'binary' && e.op === '&') { concatParts(e.l, out); concatParts(e.r, out) } else out.push(e)
}

type Piece = { lit: string } | { ex: string }
/** `a & b & c` as one f-string; a literal an f-string cannot carry (backslash, quote, control character) stays a plain string joined with `+`. */
function concatE(e: Expr, c: Ctx): E {
  const ops: Expr[] = []
  concatParts(e, ops)
  const pieces: Piece[] = ops.map((o): Piece => {
    if (o.t === 'str') return { lit: o.v }
    if (o.t === 'name') {
      const r = c.sym.resolve(o.name, c.proc)
      if (r.r === 'const' && r.py.startsWith('"')) return { lit: JSON.parse(r.py) as string }
    }
    const x = expr(o, c)
    return { ex: x.ty === 'str' ? x.s : `vba.s(${x.s})` }
  })
  const clean = (t: string): boolean => !/[\\"\u0000-\u001f]/.test(t)
  type Seg = { raw?: string; s: string }
  const segs: Seg[] = []
  let run: Piece[] = []
  const flush = (): void => {
    if (!run.length) return
    if (run.every((x) => 'lit' in x)) {
      const raw = run.map((x) => (x as { lit: string }).lit).join('')
      segs.push({ raw, s: pyStr(raw) })
    } else {
      segs.push({ s: `f"${run.map((x) => ('lit' in x ? x.lit.replace(/[{}]/g, (ch) => ch + ch) : `{${x.ex}}`)).join('')}"` })
    }
    run = []
  }
  for (const p of pieces) {
    if ('lit' in p && !clean(p.lit)) { flush(); segs.push({ raw: p.lit, s: pyStr(p.lit) }) } else run.push(p)
  }
  flush()
  const merged: Seg[] = []
  for (const sg of segs) {
    const last = merged[merged.length - 1]
    if (last?.raw !== undefined && sg.raw !== undefined) { last.raw += sg.raw; last.s = pyStr(last.raw) } else merged.push({ ...sg })
  }
  return merged.length === 1 ? atom(merged[0].s, 'str') : { s: merged.map((x) => x.s).join(' + '), p: P.add, ty: 'str' }
}

/** `expr` for a place that takes the object itself (`Set x = o`, `o Is p`, `o.Member`, an object argument), not its default member. */
export function objExpr(e: Expr, c: Ctx): E {
  const o = c.objOk
  c.objOk = e
  try { return expr(e, c) } finally { c.objOk = o }
}
/** `type` can hold an object as such: no type, Variant, Object, a class module or a Collection. */
const isObjectType = (type: string | undefined, c: Ctx): boolean => !type || /^(variant|object)$/i.test(type) || refType({ t: 'new', type, line: 0 }, c) !== null

export function expr(e: Expr, c: Ctx): E {
  const own = meOwn(e, c)
  if (own) return expr(own, c)
  // an instance of a class with a default member stands for that member's value here: not converted (the object uses go through objExpr)
  if ((e.t === 'name' || e.t === 'member' || e.t === 'call') && c.objOk !== e && defaultInstance(e, c)) return fail('approx')
  switch (e.t) {
    case 'num': return numE(e)
    case 'str': return atom(pyStr(e.v), 'str')
    case 'date': return dateE(e.v, c)
    case 'name': case 'member': case 'bang': {
      const h = accessHook(e, c)
      if (h) return h
      if (e.t === 'name') { const v = nameE(e, c); return isAnswerVar(e.name, c) ? { ...v, answer: true } : v }
      return memberE(e, c)
    }
    case 'call': {
      const h = accessHook(e, c)
      return h ?? callE(e.fn, e.args, c)
    }
    case 'unary': return unaryE(e, c)
    case 'binary': return binaryE(e, c)
    case 'new': {
      if (foldName(e.type) === 'collection') return atom('vba.Collection()')
      const k = classNew(e.type, c)
      if (k) return k
      return fail(newReason(e.type) ?? 'approx')
    }
    default: return fail('approx') // TypeOf
  }
}

function memberE(e: Extract<Expr, { t: 'member' | 'bang' }>, c: Ctx): E {
  const mp = e.t === 'member' ? modProp(e, c) : null
  if (mp) return atom(`${mp.fn('get')}()`)
  const mm = moduleMemberRef(e, c)
  if (mm) return atom(mm.proc ? `${mm.ref}()` : mm.ref)
  const k = e.t === 'member' ? memberAccess(e, [], c) : null
  return k ?? fail('unknownMember')
}

function varE(e: Extract<Expr, { t: 'name' }>, c: Ctx): E {
  const vi = typeInfo(e.name, e.sfx, c)
  return atom(varRef(e.name, c), vi.arr ? 'any' : vi.t)
}

function nameE(e: Extract<Expr, { t: 'name' }>, c: Ctx): E {
  if (c.kind === 'class' && foldName(e.name) === 'me') return atom('self')
  const r = c.sym.resolve(e.name, c.proc)
  switch (r.r) {
    case 'local':
      if (isOwnResult(e.name, c)) return atom('result', tyOf(c.proc!.retType))
      return varE(e, c)
    case 'global': return varE(e, c)
    case 'proc': {
      const mp = modProp(e, c)
      return ownMember(e.name, [], c) ?? (mp ? atom(`${mp.fn('get')}()`, tyOf(mp.retType)) : { s: `${procRef(e.name, c)}()`, p: P.atom, ty: retTy(e.name, c) })
    }
    case 'otherVar': return atom(otherVarRef(e.name, r.module, c), tyOf(normType(c.env.modules.get(r.module)?.varTypes?.[foldName(e.name)], c)))
    case 'otherProc': return modProp(e, c) ? atom(`${modProp(e, c)!.fn('get')}()`) : atom(`${otherProcRef(e.name, r.module, c)}()`)
    case 'builtin': return r.py === 'vba.err' ? atom('vba.err') : atom(`${r.py}()`)
    case 'const': {
      if (/^vb/i.test(r.py)) return fail('approx') // MsgBox buttons: Task 6 maps them in context
      const ty: Ty = r.py.startsWith('"') ? 'str' : r.py === 'True' || r.py === 'False' ? 'bool' : 'any'
      return atom(r.py, ty)
    }
    case 'unknown': { // a DAO, compare or Access constant is its number
      const n = constNumberOf(e.name)
      return n === null ? fail('unknownName') : { s: String(n), p: n < 0 ? P.unary : P.atom, ty: 'num' }
    }
    default: return fail('approx') // member (control name), module, class: Task 6 / 8
  }
}

function unaryE(e: Extract<Expr, { t: 'unary' }>, c: Ctx): E {
  if (e.op === 'Not' && e.e.t === 'binary' && e.e.op === 'Is') {
    return isE(e.e, true, c)
  }
  const x = expr(e.e, c)
  if (e.op === '+') return x
  if (e.op === '-') return x.ty === 'num' ? { s: `-${wrap(x, P.unary)}`, p: P.unary, ty: 'num' } : atom(`vba.sub(0, ${x.s})`)
  if (x.ty === 'bool') return { s: `not ${wrap(x, P.cmp)}`, p: P.not, ty: 'bool' }
  if (x.ty === 'num') return { s: `~${wrap(x, P.unary)}`, p: P.unary, ty: 'num' }
  return atom(`vba.not_(${x.s})`) // ruling R5: Null stays Null, bool -> not, integer -> bitwise
}

function isE(e: Extract<Expr, { t: 'binary' }>, negate: boolean, c: Ctx): E {
  const a = objExpr(e.l, c)
  const nothing = e.r.t === 'name' && foldName(e.r.name) === 'nothing'
  return { s: `${wrap(a, P.cmp + 1)} is${negate ? ' not' : ''} ${nothing ? 'None' : wrap(objExpr(e.r, c), P.cmp + 1)}`, p: P.cmp, ty: 'bool' }
}

/** True when evaluating `e` can have no side effect and cannot fail: literals, variables, constants and operators over them (ruling R9). */
function plain(e: Expr, c: Ctx): boolean {
  switch (e.t) {
    case 'num': case 'str': case 'date': return true
    case 'name': { const r = c.sym.resolve(e.name, c.proc).r; return r === 'local' || r === 'global' || r === 'const' }
    case 'unary': return plain(e.e, c)
    case 'binary': return plain(e.l, c) && plain(e.r, c)
    default: return false
  }
}

const ARITH: Record<string, [string, string, number]> = { '-': ['-', 'sub', P.add], '*': ['*', 'mul', P.mul], '/': ['/', 'div', P.mul] }

function binaryE(e: Extract<Expr, { t: 'binary' }>, c: Ctx): E {
  const op = e.op
  if (op === '&') return concatE(e, c)
  if (op === 'Is') return isE(e, false, c)
  if (op === 'Like' || op === 'Eqv' || op === 'Imp') return fail('approx')
  const a = expr(e.l, c)
  const b = expr(e.r, c)
  if (op in CMP) return compare(op, a, b, c)
  const bothNum = a.ty === 'num' && b.ty === 'num'
  switch (op) {
    case '+': {
      if (bothNum || (a.ty === 'str' && b.ty === 'str')) return { s: `${wrap(a, P.add)} + ${wrap(b, P.add + 1)}`, p: P.add, ty: a.ty }
      return atom(`vba.add(${a.s}, ${b.s})`)
    }
    case '-': case '*': case '/': {
      const [py, fn, p] = ARITH[op]
      if (bothNum) return { s: `${wrap(a, p)} ${py} ${wrap(b, p + 1)}`, p, ty: 'num' }
      return atom(`vba.${fn}(${a.s}, ${b.s})`)
    }
    case '\\': return atom(`vba.idiv(${a.s}, ${b.s})`, bothNum ? 'num' : 'any') // ruling R8: operands rounded, quotient truncated toward zero
    case 'Mod': return atom(`vba.mod(${a.s}, ${b.s})`, bothNum ? 'num' : 'any')
    case '^':
      if (bothNum) return { s: `${wrap(a, P.pow + 1)} ** ${wrap(b, P.unary)}`, p: P.pow, ty: 'num' }
      return fail('approx')
    case 'And': case 'Or': case 'Xor': {
      // ruling R9: only bool/bool may use Python's operators; anything else is VBA's bitwise / Null logic
      if (a.ty !== 'bool' || b.ty !== 'bool') return atom(`vba.${op.toLowerCase()}_(${a.s}, ${b.s})`, bothNum ? 'num' : 'any')
      if (op === 'Xor') return { s: `${wrap(a, P.cmp + 1)} != ${wrap(b, P.cmp + 1)}`, p: P.cmp, ty: 'bool' }
      if (!plain(e.r, c)) { // the right side must still run: bitwise on bools
        const p = op === 'And' ? P.band : P.bor
        return { s: `${wrap(a, p + 1)} ${op === 'And' ? '&' : '|'} ${wrap(b, p + 1)}`, p, ty: 'bool' }
      }
      const [py, p] = op === 'And' ? ['and', P.and] : ['or', P.or]
      return { s: `${wrap(a, p)} ${py} ${wrap(b, p + 1)}`, p, ty: 'bool' }
    }
    default: return fail('approx')
  }
}
