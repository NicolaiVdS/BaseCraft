// VBA class modules (spec 5.8): pass-1 member lists, the type of an object expression (a class instance or a Collection) and the emitters for
// `o.Prop`, `o.Method(a)`, `o.Prop = v`, `New Cls` and `Collection` members. Pure.
import { foldName } from '../field-types'
import { isModuleName } from '../python/module-def'
import type { Arg, Expr, Proc, Stmt, VbaModule } from './ast'
import { walk } from './emit'
import { expr, fail, objExpr, tyOf, wrap, type Ctx, type E } from './emit-expr'
import { pyIdent } from './symbols'

/** Python name of a class member (field, property, method) and of its uses through `self.` / `obj.` (ruling R17): VBA spelling, only a Python keyword
 *  or a character Python does not allow is changed. Attribute access cannot clash with the module's functions, so no library-name escape. */
export function memberIdent(name: string): string {
  let n = name.replace(/[^\p{L}\p{Nd}_]/gu, '_')
  if (!/^[\p{L}_]/u.test(n)) n = `m_${n}`
  return isModuleName(n) ? n : `${n}_`
}

/** `field`: attribute; `prop`: `@property`; `method`: Sub / Function; `getm`: `Property Get X(args)` = method `get_x(args)`. */
export type MemberKind = 'field' | 'prop' | 'method' | 'getm'
/** `type`: declared type of the value (a field's, a property's or a function's), when it names a class or Collection. */
export interface ClassMember {
  name: string; k: MemberKind; type?: string
  /** `Attribute <Member>.VB_UserMemId = n` of the export: 0 = the class's default member, -4 = its `For Each` enumerator (`NewEnum`). */
  userMemId?: number
}
/** A Property of a standard module (`get_x` / `set_x` functions): which of Get and Let / Set exist; `dup`: two setters of the name (Let and Set). */
export interface ModuleProp { name: string; get: boolean; set: boolean; dup?: boolean }

export const isLifecycle = (n: string): boolean => /^class_(initialize|terminate)$/i.test(n)
/** `Class_Initialize` has statements: `Dim o As New Cls` then differs (VBA runs it at the first use of `o`, Python at the Dim). */
export const hasInitCode = (m: VbaModule): boolean => m.procs.some((p) => /^class_initialize$/i.test(p.name) && p.body.some((s) => s.t !== 'comment'))

/** `Attribute <Name>.VB_UserMemId = n` is written by the export on the line after the procedure header: it stays in `Proc.raw`. */
function userMemId(p: Proc): number | undefined {
  for (const l of p.raw) {
    const m = /^\s*Attribute\s+(\S+?)\.VB_UserMemId\s*=\s*(-?\d+)/i.exec(l)
    if (m && foldName(m[1].replace(/[[\]]/g, '')) === foldName(p.name.replace(/[[\]]/g, ''))) return Number(m[2])
  }
  return undefined
}

/** The Property procedures of a standard / form module by name (public ones only unless `all`). */
export function moduleProps(m: VbaModule, all = false): ModuleProp[] {
  const out = new Map<string, ModuleProp>()
  for (const p of m.procs) {
    if (p.kind === 'sub' || p.kind === 'function' || !(all || p.isPublic)) continue
    const k = foldName(p.name)
    const x = out.get(k) ?? { name: p.name, get: false, set: false }
    if (p.kind === 'propGet') x.get = true
    else { if (x.set) x.dup = true; x.set = true }
    out.set(k, x)
  }
  return [...out.values()]
}

/** Members of a class module in declaration order; public ones only unless `all` (the class's own view of itself). */
export function classMembers(m: VbaModule, all = false): ClassMember[] {
  const out = new Map<string, ClassMember>()
  const put = (x: ClassMember): void => { if (!out.has(foldName(x.name))) out.set(foldName(x.name), x) }
  for (const d of m.decls) {
    if (d.kind === 'var' && !d.withEvents && (all || d.scope === 'public' || d.scope === 'global')) d.vars.forEach((v) => put({ name: v.name, k: 'field', type: v.isArray ? undefined : v.type }))
    else if (d.kind === 'const' && (all || d.isPublic)) d.vars.forEach((v) => put({ name: v.name, k: 'field' }))
  }
  const procs = m.procs.filter((p) => (all || p.isPublic) && !isLifecycle(p.name))
  for (const p of procs) if (p.kind === 'propGet') put({ name: p.name, k: p.params.length ? 'getm' : 'prop', type: p.retType })
  for (const p of procs) if (p.kind === 'propLet' || p.kind === 'propSet') put({ name: p.name, k: 'prop' })
  for (const p of procs) if (p.kind === 'sub' || p.kind === 'function') put({ name: p.name, k: 'method', type: p.retType })
  for (const p of procs) {
    const id = userMemId(p)
    const x = out.get(foldName(p.name))
    if (id !== undefined && x) x.userMemId = id
  }
  return [...out.values()]
}

// --- what an expression holds ---
type Ref = { k: 'class'; key: string } | { k: 'coll' }

function classKey(type: string, c: Ctx): string | null {
  const f = foldName(type.trim())
  if (c.kind === 'class' && foldName(c.name) === f) return c.name
  for (const [k, x] of c.env.modules) if (x.kind === 'class' && foldName(k) === f) return k
  return null
}
function asRef(type: string | undefined, c: Ctx): Ref | null {
  if (!type) return null
  const f = foldName(type.trim())
  if (f === 'collection' || f === 'vba.collection') return { k: 'coll' }
  const key = classKey(type, c)
  return key ? { k: 'class', key } : null
}
function findMember(key: string, name: string, c: Ctx): ClassMember | undefined {
  const list = key === c.name && c.kind === 'class' ? [...c.own.values()] : c.env.modules.get(key)?.members ?? []
  return list.find((x) => foldName(x.name) === foldName(name))
}
/** `Set v = New T` in the procedure: what an undeclared / Variant variable holds. */
function inferNew(name: string, c: Ctx): Ref | null {
  const types = new Set<string>()
  if (c.proc) walk(c.proc.body, (st: Stmt) => {
    if (st.t === 'assign' && st.set && st.target.t === 'name' && foldName(st.target.name) === foldName(name) && st.value.t === 'new') types.add(foldName(st.value.type))
  })
  return types.size === 1 ? asRef([...types][0], c) : null // several different `New T`: the variable holds none of them for certain
}

/** The class instance or Collection `e` designates, or null (unknown). `e` null = the object of the innermost With. */
export function refType(e: Expr | null, c: Ctx): Ref | null {
  if (!e) {
    const w = c.withs[c.withs.length - 1]
    return w && !w.failed ? refType(w.expr, c) : null
  }
  switch (e.t) {
    case 'name': {
      const f = foldName(e.name)
      if (f === 'me') return c.kind === 'class' ? { k: 'class', key: c.name } : null
      const r = c.sym.resolve(e.name, c.proc).r
      if (r === 'local' && c.proc && c.proc.kind !== 'sub' && f === foldName(c.proc.name)) return asRef(c.proc.retType, c)
      if (r === 'local') {
        const t = c.types.get(f)?.type
        return asRef(t, c) ?? (!t || /^(variant|object)$/i.test(t) ? inferNew(e.name, c) : null)
      }
      if (r === 'global') return asRef(c.globalTypes.get(f)?.type, c)
      return r === 'proc' ? asRef(c.retTypes.get(f), c) : null
    }
    case 'new': return asRef(e.type, c)
    case 'member': {
      const b = refType(e.obj, c)
      return b?.k === 'class' ? asRef(findMember(b.key, e.name, c)?.type, c) : null
    }
    case 'call': {
      if (e.fn.t === 'member') {
        const b = refType(e.fn.obj, c)
        const m = b?.k === 'class' ? findMember(b.key, e.fn.name, c) : undefined
        return m && (m.k === 'method' || m.k === 'getm') ? asRef(m.type, c) : null
      }
      return e.fn.t === 'name' && c.sym.resolveCall(e.fn.name, c.proc).r === 'proc' ? asRef(c.retTypes.get(foldName(e.fn.name)), c) : null
    }
    default: return null
  }
}

const hasDefault = (key: string, c: Ctx): boolean => (key === c.name && c.kind === 'class' ? [...c.own.values()] : c.env.modules.get(key)?.members ?? []).some((x) => x.userMemId === 0)
/** `e` is an instance of a class that has a default member: used as a value it stands for that member, which is not converted. */
export function defaultInstance(e: Expr, c: Ctx): boolean {
  if (![...c.env.modules.values()].some((m) => m.members?.some((x) => x.userMemId === 0)) && !(c.kind === 'class' && hasDefault(c.name, c))) return false
  const r = refType(e, c)
  return r?.k === 'class' && hasDefault(r.key, c)
}
/** `Dim o As New Cls` where Cls runs code in `Class_Initialize`: VBA creates the object at its first use, Python at the `Dim`. */
export function lateInit(type: string | undefined, c: Ctx): boolean {
  const key = type ? classKey(type, c) : null
  return !!key && (key === c.name && c.kind === 'class' ? [...c.procs.values()].some((p) => /^class_initialize$/i.test(p.name) && p.body.some((s) => s.t !== 'comment')) : !!c.env.modules.get(key)?.initCode)
}

/** A property of a standard module designated by `e` (`X` of this module, `X` or `Mod.X` of another one): Python name of its getter / setter. */
export function modProp(e: Expr, c: Ctx): { fn: (k: 'get' | 'set') => string; retType?: string } | null {
  let list: ModuleProp[] = []
  let mod: { python: string; props?: ModuleProp[] } | null = null
  let name = ''
  if (e.t === 'name') {
    const r = c.sym.resolve(e.name, c.proc)
    name = e.name
    if (r.r === 'proc' && c.kind !== 'class') list = c.props
    else if (r.r === 'otherProc') { mod = c.env.modules.get(r.module)!; list = mod.props ?? [] }
  } else if (e.t === 'member' && e.obj?.t === 'name' && c.sym.resolve(e.obj.name, c.proc).r === 'module') {
    mod = c.env.modules.get((c.sym.resolve(e.obj.name, c.proc) as { module: string }).module)!
    name = e.name
    list = mod.props ?? []
  }
  const p = list.find((x) => foldName(x.name) === foldName(name))
  if (!p) return null
  return {
    retType: mod ? undefined : c.retTypes.get(foldName(name)),
    fn: (k) => {
      if (!p[k] || (k === 'set' && p.dup)) return fail('approx') // no such accessor, or a Let and a Set sharing one name
      if (mod) c.imports.add(mod.python)
      return `${mod ? `${mod.python}.` : ''}${k}_${pyIdent(name).toLowerCase()}`
    },
  }
}

// --- emitters ---
const atom = (s: string, ty: E['ty'] = 'any'): E => ({ s, p: 100, ty })
function argList(a: Arg[], c: Ctx): string {
  return a.map((x) => (!x.value || x.name ? fail('approx') : expr(x.value, c).s)).join(', ') // omitted / named arguments have no certain position
}
function objPy(obj: Expr | null, c: Ctx): string {
  if (obj) return wrap(objExpr(obj, c), 100)
  const w = c.withs[c.withs.length - 1]
  return w && !w.failed ? w.py : fail('unknownMember')
}

function collMember(o: string, name: string, args: Arg[], c: Ctx): E {
  const f = foldName(name)
  if (f === 'count' && !args.length) return atom(`${o}.Count`, 'num')
  const n = args.length
  if ((f === 'item' || f === 'remove') && n === 1) return atom(`${o}.${f === 'item' ? 'Item' : 'Remove'}(${argList(args, c)})`)
  if (f === 'add' && (n === 1 || n === 2)) return atom(`${o}.Add(${argList(args, c)})`)
  return fail(['count', 'item', 'remove', 'add'].includes(f) ? 'approx' : 'unknownMember') // Add with Before / After and the like
}

/** `<o>.<member>(args)` for a known member. */
function onMember(o: string, m: ClassMember, args: Arg[], c: Ctx): E {
  const attr = memberIdent(m.name)
  switch (m.k) {
    case 'field': case 'prop': {
      if (!args.length) return atom(`${o}.${attr}`, tyOf(m.type))
      if (args.length === 1 && asRef(m.type, c)?.k === 'coll') return collMember(`${o}.${attr}`, 'Item', args, c) // `o.Items(1)` = the collection's Item
      return fail('approx')
    }
    case 'method': return atom(`${o}.${attr}(${argList(args, c)})`, tyOf(m.type))
    case 'getm': return args.length ? atom(`${o}.get_${attr.toLowerCase()}(${argList(args, c)})`, tyOf(m.type)) : fail('approx')
  }
}

/** `o.Member` / `o.Member(args)` where `o` is a known class instance or Collection; null when its type is unknown. */
export function memberAccess(e: Extract<Expr, { t: 'member' }>, args: Arg[], c: Ctx): E | null {
  const ref = refType(e.obj, c)
  if (!ref) return null
  const o = objPy(e.obj, c)
  if (ref.k === 'coll') return collMember(o, e.name, args, c)
  const m = findMember(ref.key, e.name, c)
  return m ? onMember(o, m, args, c) : fail('unknownMember')
}

/** A bare name that is a member of the class being converted (`Count`, `Items(1)`, `DoIt a`), as `self.<member>`. */
export function ownMember(name: string, args: Arg[], c: Ctx): E | null {
  if (c.kind !== 'class') return null
  const m = c.own.get(foldName(name))
  return m ? onMember('self', m, args, c) : null
}

/** `col(1)` = `col.Item(1)` on a variable known to be a Collection. */
export function collIndex(fn: Expr, args: Arg[], c: Ctx): E | null {
  if (fn.t !== 'name' || refType(fn, c)?.k !== 'coll') return null
  return collMember(wrap(expr(fn, c), 100), 'Item', args, c)
}

/** `New Cls` of a class module: `Mod.Cls()` and `import Mod` (the class's own module: `Cls()`); null when `type` is not a class module. */
export function classNew(type: string, c: Ctx): E | null {
  const key = classKey(type, c)
  if (!key) return null
  if (c.kind === 'class' && key === c.name) return atom(`${pyIdent(key)}()`)
  const m = c.env.modules.get(key)!
  c.imports.add(m.python)
  return atom(`${m.python}.${pyIdent(key)}()`)
}

/** `o.Prop = v`, `Set o.Prop = v`, `Prop = v` (inside the class) on a known class instance; null when the target is not one. */
export function classAssign(s: Extract<Stmt, { t: 'assign' }>, c: Ctx): string[] | null {
  const t = s.target
  const val = (): string => (s.set ? objExpr(s.value, c) : expr(s.value, c)).s
  const mp = t.t === 'name' || t.t === 'member' ? modProp(t, c) : null
  if (mp) return [`${mp.fn('set')}(${val()})`] // a standard module's Property Let / Set
  if (t.t === 'member') {
    const ref = refType(t.obj, c)
    if (!ref) return null
    const m = ref.k === 'class' ? findMember(ref.key, t.name, c) : undefined
    if (!m) return fail('unknownMember')
    return m.k === 'field' || m.k === 'prop' ? [`${objPy(t.obj, c)}.${memberIdent(m.name)} = ${val()}`] : fail('approx')
  }
  if (t.t === 'name' && c.kind === 'class' && c.sym.resolve(t.name, c.proc).r === 'proc') {
    const m = c.own.get(foldName(t.name))
    return m?.k === 'prop' ? [`self.${memberIdent(m.name)} = ${val()}`] : fail('approx')
  }
  if (t.t === 'name' && !s.set && refType(t, c)?.k === 'class') return fail('approx') // `o = v` sets the default member, it does not rebind `o`
  return null
}
