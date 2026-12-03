// VBA symbol pass (spec 5.7, pass 1 + name resolution). Pure: the emitter calls `resolver` for every bare name and `pyIdent` for every identifier.
import { FUNCTION_TABLE } from '../expr/catalog'
import { foldName } from '../field-types'
import { pyName } from '../macro/to-python'
import type { Expr, Proc, Stmt, VbaModule } from './ast'
import type { ClassMember, ModuleProp, UdtField } from './classes'

export type ModuleEntry = NonNullable<ReturnType<VbaEnv['modules']['get']>>

export interface VbaEnv {
  modules: Map<string, { python: string; kind: 'module' | 'class' | 'form' | 'report'; publics: string[]
    /** Class modules: public members with their kind and declared type (built by `classMembers`); other modules resolve `o.Member` through it. */
    members?: ClassMember[]
    /** Class modules: `Class_Initialize` has statements (built by `hasInitCode`): `Dim o As New Cls` runs it at the first use in VBA, at the Dim in Python. */
    initCode?: boolean
    /** Standard modules: their Property Get / Let / Set (built by `moduleProps`); call sites become `Mod.get_x()` / `Mod.set_x(v)`. */
    props?: ModuleProp[]
    /** Standard modules: names of their Public variables and Public Const names (never in `publics`); another module's bare use of one is `Mod.X`, a write `Mod.X = v` (constants are read-only in VBA). */
    vars?: string[]
    /** Standard modules: declared type of their Public variables and typed constants by folded name (`Long` for an Enum member); another module reads `Mod.X.Member` through it. */
    varTypes?: Record<string, string>
    /** Standard modules: their Public `Type`s that become a Python class (see `udtOk`), with their fields. */
    types?: { name: string; fields: UdtField[] }[]
    /** Standard modules: names of their Public `Enum`s (a variable of one is a Long). */
    enums?: string[]
    /** Standard modules: parameters of their Public procedures by folded name (arguments passed by name, or after an omitted one). */
    sigs?: Record<string, { name: string; optional: boolean; paramArray: boolean; type?: string }[]> }> // key: Access name
  form?: { kind: 'form' | 'report'; controls: string[]; fields: string[] }
  /** Names of the database's tables and queries (built by the import): picks table or query for DoCmd.TransferSpreadsheet. */
  objects?: { tables: string[]; queries: string[] }
}
export type Resolved = { r: 'local' } | { r: 'global' } | { r: 'member' } | { r: 'proc' } | { r: 'otherProc'; module: string } | { r: 'otherVar'; module: string }
  | { r: 'class'; module: string } | { r: 'module'; module: string } | { r: 'builtin'; py: string } | { r: 'const'; py: string } | { r: 'unknown' }

// --- tables (one place) ---
/** VBA-only built-ins the converter maps (the expression library's functions come from FUNCTION_TABLE). */
const VBA_ONLY = ['MsgBox', 'InputBox', 'IsEmpty', 'IsMissing', 'DLookup', 'DCount', 'DSum', 'DMax', 'DMin', 'DAvg', 'DFirst', 'DLast', 'Err',
  'IsNull', 'CStr', 'CInt', 'CLng', 'CDbl', 'CDate', 'CBool', 'Now', 'Date', 'Time', 'Split', 'Join', 'UBound', 'LBound', 'InStrRev', 'Asc', 'Chr', 'Array']
const SPECIAL_PY: Record<string, string> = { MsgBox: 'msgbox', InputBox: 'inputbox', Err: 'vba.err' }
/** Built-in functions by folded name, with the VBA spelling. */
const BUILTINS = new Map([...Object.keys(FUNCTION_TABLE), ...VBA_ONLY].map((n) => [foldName(n), n]))
/** Constants with a Python value (source text). */
const CONSTS = new Map(Object.entries({
  vbCrLf: '"\\r\\n"', vbNewLine: '"\\r\\n"', vbCr: '"\\r"', vbLf: '"\\n"', vbTab: '"\\t"', vbNullString: '""',
  True: 'True', False: 'False', Nothing: 'None', Null: 'None', Empty: 'vba.EMPTY',
}).map(([k, v]) => [foldName(k), v]))
/** MsgBox buttons, icons and results: py is the VBA name, Task 6 maps them in context. */
const MSGBOX_CONSTS = new Map(('vbOKOnly vbOKCancel vbAbortRetryIgnore vbYesNoCancel vbYesNo vbRetryCancel vbCritical vbQuestion vbExclamation '
  + 'vbInformation vbDefaultButton1 vbDefaultButton2 vbDefaultButton3 vbDefaultButton4 vbApplicationModal vbSystemModal '
  + 'vbOK vbCancel vbAbort vbRetry vbIgnore vbYes vbNo').split(' ').map((n) => [foldName(n), n]))
/** Names the generated code uses itself, on top of pyName's rules (`result` = the emitter's Function return local). */
const EXTRA_RESERVED = new Set(['vba', 'print', 'type', 'id', 'self', 'result'])

/** Python identifier for a VBA name: pyName's rules plus the extra reserved words. */
export function pyIdent(name: string): string {
  const n = pyName(name)
  return EXTRA_RESERVED.has(foldName(n)) ? `${n}_` : n
}

/** The identifier Access gives VBA for a control or field name: every character that is no letter, digit or `_` becomes `_`. */
export const accessIdent = (name: string): string => name.replace(/[^\p{L}\p{Nd}_]/gu, '_')
/** The one name of `names` that VBA writes as the folded identifier `id`; undefined when none or several do (`A B` and `A-B`). */
export function byAccessIdent(names: string[], id: string): string | undefined {
  const hits = [...new Map(names.filter((x) => foldName(accessIdent(x)) === id).map((x) => [foldName(x), x])).values()]
  return hits.length === 1 ? hits[0] : undefined
}

// --- pass 1 ---
const uniq = (xs: string[]): string[] => [...new Map(xs.map((x) => [foldName(x), x])).values()]

export function scanModule(m: VbaModule): { publics: string[]; privates: string[]; globals: string[]; consts: string[] } {
  const globals: string[] = []
  const consts: string[] = []
  for (const d of m.decls) {
    if (d.kind === 'var') globals.push(...d.vars.map((v) => v.name))
    else if (d.kind === 'const') consts.push(...d.vars.map((v) => v.name))
    else if (d.kind === 'enum') consts.push(...d.members.map((x) => x.name)) // enum members are module constants
  }
  return {
    publics: uniq(m.procs.filter((p) => p.isPublic).map((p) => p.name)),
    privates: uniq(m.procs.filter((p) => !p.isPublic).map((p) => p.name)),
    globals: uniq(globals),
    consts: uniq(consts),
  }
}

/** Declared names (Dim / Static / Const / ReDim) and bare names assigned (assignment, For variable) in a procedure body. */
function walk(body: Stmt[], declared: Map<string, string>, assigned: Map<string, string>): void {
  for (const s of body) {
    switch (s.t) {
      case 'dim': case 'redim': for (const v of s.vars) declared.has(foldName(v.name)) || declared.set(foldName(v.name), v.name); break
      case 'assign': if (s.target.t === 'name' && !assigned.has(foldName(s.target.name))) assigned.set(foldName(s.target.name), s.target.name); break
      case 'for': case 'forEach':
        if (s.v.t === 'name' && !assigned.has(foldName(s.v.name))) assigned.set(foldName(s.v.name), s.v.name)
        walk(s.body, declared, assigned)
        break
      case 'if':
        walk(s.then, declared, assigned)
        for (const e of s.elifs) walk(e.body, declared, assigned)
        if (s.else) walk(s.else, declared, assigned)
        break
      case 'select': for (const c of s.cases) walk(c.body, declared, assigned); break
      case 'do': case 'while': case 'with': walk(s.body, declared, assigned); break
      default: break
    }
  }
}

/** Folded name a member chain starts from (`a` of `a.b.c`), when it has one. */
const rootName = (e: Expr): string | null => (e.t === 'name' ? foldName(e.name) : (e.t === 'member' || e.t === 'bang') && e.obj ? rootName(e.obj) : null)
function ownWalk(body: Stmt[], f: (s: Stmt) => void): void {
  for (const s of body) {
    f(s)
    if (s.t === 'if') { ownWalk(s.then, f); s.elifs.forEach((e) => ownWalk(e.body, f)); if (s.else) ownWalk(s.else, f) }
    else if (s.t === 'select') s.cases.forEach((k) => ownWalk(k.body, f))
    else if (s.t === 'for' || s.t === 'forEach' || s.t === 'do' || s.t === 'while' || s.t === 'with') ownWalk(s.body, f)
  }
}

type Lookup = (name: string, proc: Proc | null) => Resolved
const spellings = (xs: string[]): Map<string, string> => new Map(xs.map((x) => [foldName(x), x]))

/** Order (spec 5.7): local / parameter → module global → class member → own procedure → other module's public → module / class name → built-in / constant → unknown.
 *  `resolve` sees a bare name; `resolveCall` is for call / index nodes (a Function's own name used with arguments is a recursive call);
 *  `canonical` gives one spelling per folded name (declaration, else first occurrence) for the emitter to pass to pyIdent. */
export function symbols(m: VbaModule, env: VbaEnv, self: string): { resolve: Lookup; resolveCall: Lookup; canonical: (name: string, proc: Proc | null) => string } {
  const scan = scanModule(m)
  const globalSp = spellings([...scan.globals, ...scan.consts])
  const procSp = spellings([...scan.publics, ...scan.privates])
  const members = m.kind === 'class' && env.form ? [...env.form.controls, ...env.form.fields] : []
  const memberSp = spellings(members)
  // the name VBA code writes for a control or field whose name is no identifier (`Customer ID` -> `Customer_ID`)
  for (const x of members) { const id = foldName(accessIdent(x)); const hit = byAccessIdent(members, id); if (!memberSp.has(id) && hit) memberSp.set(id, hit) }
  const selfKey = foldName(self)
  // a property name assigned inside the class is the property (`self.x = …`), not an implicit local
  const propSp = new Set(m.procs.filter((p) => p.kind.startsWith('prop')).map((p) => foldName(p.name)))
  // R19: Public variables and Properties of other standard modules: an undeclared name assigned here is theirs, not an implicit local
  const otherPub = new Set([...env.modules].filter(([k, x]) => x.kind === 'module' && foldName(k) !== selfKey)
    .flatMap(([, x]) => [...(x.vars ?? []), ...(x.props ?? []).map((q) => q.name)].map(foldName)))
  interface Locals { declared: Map<string, string>; all: Map<string, string> }
  const locals = new Map<Proc, Locals>()
  const localsOf = (p: Proc): Locals => {
    let s = locals.get(p)
    if (!s) {
      const declared = new Map<string, string>()
      for (const x of p.params) if (!declared.has(foldName(x.name))) declared.set(foldName(x.name), x.name)
      const assigned = new Map<string, string>()
      walk(p.body, declared, assigned)
      // `F.Field = v` inside Function F sets a field of its return value (a user type): the bare name is that value there too
      if (p.kind === 'function' || p.kind === 'propGet') ownWalk(p.body, (s) => { if (s.t === 'assign' && rootName(s.target) === foldName(p.name)) assigned.set(foldName(p.name), p.name) })
      const all = new Map(declared)
      // implicit local: assigned, undeclared, and not a global / member (VBA then assigns that one); a Function's own name is its return value
      for (const [n, sp] of assigned) if (!globalSp.has(n) && !memberSp.has(n) && !otherPub.has(n) && !all.has(n) && !(propSp.has(n) && n !== foldName(p.name))) all.set(n, sp)
      s = { declared, all }
      locals.set(p, s)
    }
    return s
  }
  const resolve: Lookup = (name, proc) => {
    const f = foldName(name)
    if (proc && localsOf(proc).all.has(f)) return { r: 'local' }
    if (globalSp.has(f)) return { r: 'global' }
    if (memberSp.has(f)) return { r: 'member' }
    if (procSp.has(f)) return { r: 'proc' }
    const owners = [...env.modules].filter(([k, x]) => x.kind === 'module' && foldName(k) !== selfKey && (x.publics.some((p) => foldName(p) === f) || x.vars?.some((p) => foldName(p) === f)))
    if (owners.length === 1) return owners[0][1].vars?.some((p) => foldName(p) === f) ? { r: 'otherVar', module: owners[0][0] } : { r: 'otherProc', module: owners[0][0] }
    if (owners.length > 1) return { r: 'unknown' } // ambiguous: no guess
    const std = [...env.modules].find(([k, x]) => x.kind === 'module' && foldName(k) === f)
    if (std) return { r: 'module', module: std[0] }
    const cls = [...env.modules].find(([k, x]) => x.kind === 'class' && foldName(k) === f)
    if (cls) return { r: 'class', module: cls[0] }
    const b = BUILTINS.get(f)
    if (b) return { r: 'builtin', py: SPECIAL_PY[b] ?? `vba.${b}` }
    const c = CONSTS.get(f)
    if (c) return { r: 'const', py: c }
    const mb = MSGBOX_CONSTS.get(f)
    if (mb) return { r: 'const', py: mb }
    return { r: 'unknown' }
  }
  // the procedure's own name, not declared as a variable or parameter there
  const isOwnName = (f: string, proc: Proc | null): proc is Proc => !!proc && f === foldName(proc.name) && !localsOf(proc).declared.has(f)
  const resolveCall: Lookup = (name, proc) => (isOwnName(foldName(name), proc) ? { r: 'proc' } : resolve(name, proc))
  const canonical = (name: string, proc: Proc | null): string => {
    const f = foldName(name)
    if (isOwnName(f, proc)) return proc.name
    return (proc && localsOf(proc).all.get(f)) || globalSp.get(f) || memberSp.get(f) || procSp.get(f) || name
  }
  return { resolve, resolveCall, canonical }
}

export function resolver(m: VbaModule, env: VbaEnv, self: string): (name: string, proc: Proc) => Resolved {
  return symbols(m, env, self).resolve
}
