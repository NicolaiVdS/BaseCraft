// VBA syntax tree: output of parser.ts, input of the symbol pass and the emitter. Pure types.
// Every node carries `line` (1-based physical line of the logical line it starts on).

export type Arg = { name?: string; value: Expr | null } // `value: null` = omitted argument (`f(, 2)`); `name` = `x:=`

export type Expr = (
  | { t: 'num'; v: string; sfx?: string } // text as written (`&H1F`, `1.5E3`), type suffix apart
  | { t: 'str'; v: string } // unescaped
  | { t: 'date'; v: string } // text between the `#`
  | { t: 'name'; name: string; sfx?: string } // identifier; `Me`, `True`, `False`, `Nothing`, `Null`, `Empty`, `Err` are names too
  | { t: 'member'; obj: Expr | null; name: string } // `obj.name`; obj null = `.name` inside With
  | { t: 'bang'; obj: Expr | null; name: string } // `obj!name`; obj null = `!name` inside With
  | { t: 'call'; fn: Expr; args: Arg[] } // `f(a, b)`: call or index, the symbol pass tells which
  | { t: 'unary'; op: '-' | '+' | 'Not'; e: Expr }
  | { t: 'binary'; op: BinOp; l: Expr; r: Expr } // parentheses are not kept: the tree shape carries precedence
  | { t: 'new'; type: string } // `New Collection`, `New Access.Application`
  | { t: 'typeOf'; e: Expr; type: string } // `TypeOf x Is T`
) & { line: number }

export type BinOp =
  | '^' | '*' | '/' | '\\' | 'Mod' | '+' | '-' | '&'
  | '=' | '<>' | '<' | '>' | '<=' | '>=' | 'Is' | 'Like'
  | 'And' | 'Or' | 'Xor' | 'Eqv' | 'Imp'

/** `lo To hi`; lo null when only the upper bound is written. */
export interface DimRange { lo: Expr | null; hi: Expr }

/** One declared variable (`Dim`, `Static`, `Const`, `ReDim`, module variable, `Type` field). */
export interface DimVar {
  name: string
  /** `As` type as written (`Long`, `Access.Form`); a name suffix (`$`, `%`...) gives String, Integer... ; undefined when none. */
  type?: string
  isNew: boolean // `As New T`
  isArray: boolean // `a(…)` or `a()`
  dims: DimRange[] // empty for a dynamic array
  value?: Expr // `Const` only
  line: number
}

export type CaseTest =
  | { k: 'value'; e: Expr }
  | { k: 'range'; lo: Expr; hi: Expr }
  | { k: 'is'; op: '=' | '<>' | '<' | '>' | '<=' | '>='; e: Expr } // `Case Is > 5`

/**
 * `tests` null = `Case Else`. A `Case` line the parser cannot read gives `{ tests: [], body: [], unparsed }`: `unparsed` is the physical
 * text of that Case line and of its whole body (up to the next `Case` / `End Select`), kept in order among the cases. The emitter must
 * turn it into a TODO and never run or drop its body; since the later cases are only reachable if this one did not match, it should
 * make the whole `Select` a TODO when any case has `unparsed`.
 */
export interface SelectCase { tests: CaseTest[] | null; body: Stmt[]; line: number; unparsed?: string }

export type Stmt = (
  | { t: 'unparsed'; text: string } // physical text unchanged: one logical line, or a whole block (header to closer) whose header could not be read
  | { t: 'dim'; kind: 'dim' | 'static' | 'const'; vars: DimVar[] }
  | { t: 'assign'; set: boolean; target: Expr; value: Expr } // `x = v`, `Set x = v`, `Mid(s, 1) = v` (target a call)
  | { t: 'call'; callee: Expr; args: Arg[]; keyword: boolean } // `Foo a, b`, `Foo(a)`, `Obj.M a`, `Call Foo(a)` (keyword true)
  | { t: 'if'; cond: Expr; then: Stmt[]; elifs: { cond: Expr; body: Stmt[]; line: number }[]; else: Stmt[] | null; inline: boolean }
  | { t: 'select'; expr: Expr; cases: SelectCase[] }
  | { t: 'for'; v: Expr; from: Expr; to: Expr; step: Expr | null; body: Stmt[] }
  | { t: 'forEach'; v: Expr; coll: Expr; body: Stmt[] }
  | { t: 'do'; test: 'while' | 'until' | null; at: 'top' | 'bottom' | null; cond: Expr | null; body: Stmt[] }
  | { t: 'while'; cond: Expr; body: Stmt[] } // `While … Wend`
  | { t: 'with'; obj: Expr; body: Stmt[] }
  | { t: 'exit'; what: 'sub' | 'function' | 'property' | 'for' | 'do' }
  | { t: 'onError'; mode: 'resumeNext' | 'goto0' | 'goto'; label?: string }
  | { t: 'resume'; target: 'next' | 'label' | null; label?: string }
  | { t: 'label'; name: string }
  | { t: 'goto'; label: string }
  | { t: 'comment'; text: string } // `'` / `Rem` comment; one after a statement on the same line follows it with the same `line`
  | { t: 'redim'; preserve: boolean; vars: DimVar[] }
) & { line: number }

export interface Param {
  name: string
  byRef: boolean // VBA default true; false for ByVal
  optional: boolean
  def?: Expr
  type?: string // `x() As T` gives `T()`; `x()` alone gives `Variant()`
  paramArray: boolean
}

export interface Proc {
  kind: 'sub' | 'function' | 'propGet' | 'propLet' | 'propSet'
  name: string
  isPublic: boolean // default true; Private false; Friend / Global true
  isStatic: boolean
  params: Param[]
  /** Return type of a Function / Property Get (`As T` or name suffix); added to the brief's shape, optional. */
  retType?: string
  body: Stmt[]
  line: number
  endLine: number // last physical line (the `End Sub` line, or the last line read when it is missing)
  raw: string[] // the procedure's physical lines, header to End
}

export type Decl = (
  | { kind: 'var'; scope: 'dim' | 'private' | 'public' | 'global' | 'static'; withEvents: boolean; vars: DimVar[] }
  | { kind: 'const'; isPublic: boolean; vars: DimVar[] }
  | { kind: 'enum'; name: string; isPublic: boolean; members: { name: string; value?: Expr; line: number }[] }
  | { kind: 'type'; name: string; isPublic: boolean; fields: DimVar[] }
  | { kind: 'unparsed'; text: string } // Declare, Event, Implements, or anything else not modelled
) & { line: number }

export interface VbaModule {
  kind: 'module' | 'class'
  decls: Decl[]
  procs: Proc[]
  /** Comment-only lines outside procedures (and inside Enum / Type), by physical line. `Option …` lines are kept here too. */
  comments: Map<number, string>
}
