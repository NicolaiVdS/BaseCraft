// Générateur SQLite des expressions, paramétré. Module pur : le SQL produit appelle les fonctions bc_* de SQL_FUNCTIONS,
// enregistrées sur chaque connexion par registerFunctions, qui exécutent la même bibliothèque que l'évaluateur.
//
// Exactitude par construction : chaque nœud devient un appel bc_* qui applique la même fonction que l'évaluateur
// (binary, compare, like, between, truthy, LIBRARY…). Aucun opérateur SQL natif : le type déclaré ne garantit pas la classe
// stockée (table adoptée sans CHECK : texte ou BLOB dans une colonne INT), et même `IS NOT NULL` diffère sur un BLOB, que
// l'évaluateur rejette (typeMismatch). Les index ne servent donc pas ici (performance : A6).
//
// Les fonctions sont enregistrées avec useBigIntArguments : un entier arrive en bigint, au-delà de 2^53 compris.
//
// Encodage des valeurs entre deux appels bc_* : Null = NULL, nombre = REAL, texte = TEXT ; date, booléen, Empty et
// erreur = BLOB contenant le JSON de la valeur ({"t":"date","v":46316}, {"t":"err","code":"typeMismatch"}…).
// Une erreur d'exécution devient une valeur {"t":"err"} qui se propage jusqu'à bc_truth : la ligne entière vaut alors
// Null (exclue, onError 'null', par défaut) ou la requête échoue (onError 'throw'), comme l'évaluateur qui lève.
import { fold } from '../fold';
import { ExprRuntimeError, ExprSyntaxError, type BinOp, type Expr, type ExprRuntimeErrorCode, type Value } from './ast';
import { between, binary, compare, fromStored, like, NAMES, nullOnArithmetic, unary, type EvalEnv } from './evaluate';
import { createAccumulator, exactScale, finite, type Accumulator, type AggregateName } from './aggregate';
import { AGGREGATES, DOMAIN_FUNCTIONS } from './catalog';
import { bool, currentTextKey, date, fail, toText, fromSerial, infoOf, LIBRARY, num, numLiteral, str, textGroupKey, toSerial, truthy, truthyIIf, truthyLogic } from './library';
import type { SqlValue } from '../coerce';
import { defaultProps, quoteIdent, sameName, type FieldDef, type FieldProps, type FieldType, type NumberSize } from '../field-types';
import type { SelectQuery } from '../query/ast';

export interface SqlField { name: string; type: FieldType; numberSize?: NumberSize }
export type SqlParam = string | number | null;
/** A resolved reference: `sql` is a stored value, read through `bc_val(type, …)`; with `type` null, `sql` is already a
 *  bc-encoded value, used as is (Task 4: an output alias compiled in place, an untyped parameter's value). A column of a
 *  saved query or derived table is a stored value with its type: Task 4 projects those columns raw (a field) or through
 *  `bc_out` (a computed value), never encoded. */
export interface SqlRef { sql: string; params: SqlParam[]; type: FieldType | null; /** the size of a number field (Single, Double, Decimal...): the type of its values in an expression */ size?: NumberSize }
/**
 * `locale` : région des données, comme `EvalEnv.locale` (lecture des nombres et des dates dans le texte).
 * A3 additions:
 * - `ref`: resolves a reference (`table` set for `[T].[F]`) before `fields`; a qualified reference it leaves unresolved is
 *   unknownField. It receives the `id` node itself, so a binding keyed by node (`BoundQuery.refs`) resolves it;
 * - `sub`: SQL of a subquery. Mode `scalar`: an encoded value; `exists`: a native 0/1 condition; `in`: the encoded list
 *   read by `bc_insub(locale, not, x, list)` (registered with the subquery compiler, Task 4);
 * - `argType`: an aggregate's argument type (aggregateArgType, C5), passed as JSON to `bc_agg_<Name>` (Task 4);
 * - `aggregate`: SELECT, HAVING and ORDER BY of a Totals query; aggregates are refused (aggregateContext) otherwise.
 */
export interface SqlCompileCtx {
  fields: SqlField[]; subject?: string /* nom de champ du sujet implicite */; locale: string;
  ref?: (r: { name: string; table?: string }) => SqlRef | null;
  /** A query's [Forms]! / [Reports]! / [TempVars]! parameter (B2 R11), else null; absent (a filter, a rule): refused. */
  member?: (m: Extract<Expr, { k: 'member' }>) => SqlRef | null;
  sub?: (q: SelectQuery, mode: 'scalar' | 'exists' | 'in') => SqlFragment;
  argType?: (e: Expr) => { type: FieldType | null; props?: FieldProps };
  /** SQLite's own `count`, `min` or `max` for this aggregate over this argument, when its column is proved native (compile.ts, `native`): the column to give them, else null. */
  native?: (name: string, arg: Expr) => (SqlRef & { as: 'int' | 'currency' | 'double'; /** SQL of a condition true when the column may hold anything but REALs and NULLs (Min, Max, and Sum, Avg of a Double): then today's aggregate runs, else SQLite's own */ guard?: string }) | null;
  aggregate?: boolean;
  /** false: bc_agg_ of a fused tree, as before bc_aggx_ (a test's reference); default true. */
  fusedAggregate?: boolean;
}
export interface SqlFragment { sql: string; params: SqlParam[] }
export interface SqlCompileOptions { onError?: 'null' | 'throw' }

export type SqlOut = number | bigint | string | null | Uint8Array;
type Tagged = { t: 'date'; v: number } | { t: 'bool'; v: boolean } | { t: 'empty' } | { t: 'err'; code: ExprRuntimeErrorCode };

const utf8 = new TextEncoder();
const utf8d = new TextDecoder();
const blob = (x: Tagged): Uint8Array => utf8.encode(JSON.stringify(x));
/** True and False, encoded once: every predicate (comparison, Like, In…) returns one a row, and bc_truth reads it back. */
const TRUE = blob({ t: 'bool', v: true }), FALSE = blob({ t: 'bool', v: false });
/** A Decimal travels as a BLOB `D<decimal text>` (a number would lose its exactness and its type); the tagged values are JSON, starting with `{`. */
const DEC_TAG = 0x44;
const decBlob = (d: string): Uint8Array => utf8.encode(`D${d}`);
const KIND_TAG = 0x4b; // 'K' + 's' or 'c' + the number: a Single and a Currency keep their type from one call to the next
const enc = (v: Value): SqlOut => (v === null ? null : v.t === 'num' ? (v.d !== undefined ? decBlob(v.d) : v.k === 'sng' || v.k === 'cur' ? utf8.encode(`K${v.k === 'sng' ? 's' : 'c'}${v.v}`) : v.v) : v.t === 'str' ? v.v : v.t === 'bool' ? (v.v ? TRUE : FALSE) : blob(v));
/** Valeur reçue d'un autre appel bc_* (ou d'un paramètre littéral) ; une erreur encodée est relancée. */
export function dec(x: unknown): Value {
  if (x === null || x === undefined) return null;
  if (typeof x === 'number') return num(x);
  if (typeof x === 'bigint') return num(Number(x));
  if (typeof x === 'string') return str(x);
  if ((x as Uint8Array)[0] === KIND_TAG) { const s = utf8d.decode((x as Uint8Array).subarray(2)); return { t: 'num', v: Number(s), k: (x as Uint8Array)[1] === 0x73 ? 'sng' : 'cur' }; }
  if ((x as Uint8Array)[0] === DEC_TAG) { const d = utf8d.decode((x as Uint8Array).subarray(1)); return { t: 'num', v: Number(d) + 0, d }; }
  if (sameBytes(x as Uint8Array, TRUE)) return bool(true);
  if (sameBytes(x as Uint8Array, FALSE)) return bool(false);
  const o = JSON.parse(utf8d.decode(x as Uint8Array)) as Tagged;
  return o.t === 'err' ? fail(o.code) : o;
}

/** The right operand of And, Or, Xor, Eqv, Imp: an error in it is a Null, as the engine does. */
const decLenient = (x: unknown): Value => { try { return dec(x); } catch (e) { return nullOnArithmetic(e); } };
const LENIENT_OPS = new Set<string>(['And', 'Or', 'Xor', 'Eqv', 'Imp']);

/** Fonction SQLite : erreur d'exécution -> valeur {"t":"err"} ; toute autre exception est un bogue et remonte. */
export const udf = (fn: (...a: unknown[]) => Value) => (...a: unknown[]): SqlOut => {
  try {
    return enc(fn(...a));
  } catch (e) {
    if (e instanceof ExprRuntimeError) return blob({ t: 'err', code: e.code });
    throw e;
  }
};
const info = (locale: unknown) => infoOf(String(locale));
/** `number:single`: a field type with the size of its numbers (bc_val reads a stored value as that type). */
const typeToken = (f: SqlField): string => (f.type === 'number' && f.numberSize && f.numberSize !== 'longInteger' ? `number:${f.numberSize}` : f.type);
const fields = new Map<string, FieldDef>(); // one per token: bc_val runs once a row
const fieldOf = (token: unknown): FieldDef => {
  const key = String(token);
  let f = fields.get(key);
  if (!f) { const [type, size] = key.split(':'); fields.set(key, f = { name: '', props: { ...defaultProps(type as FieldType), ...(size ? { numberSize: size as NumberSize } : {}) } }); }
  return f;
};
const envs = new Map<string, EvalEnv>();
const env = (locale: unknown): EvalEnv => {
  const k = String(locale);
  let e = envs.get(k);
  if (!e) envs.set(k, e = { field: () => fail('unknownField'), now: () => new Date(), locale: k });
  return e;
};
const det = (fn: (...a: unknown[]) => Value) => ({ deterministic: true, fn: udf(fn) });
const on = (flag: unknown): boolean => Number(flag) === 1; // drapeau lié 0/1, reçu en bigint
export { fold };   // the sort key of a text (`bc_fold`, the table sort), shared/fold.ts
/** Runtime error -> encoded error value; anything else is a bug and is rethrown. */
const caught = (e: unknown): SqlOut => {
  if (e instanceof ExprRuntimeError) return blob({ t: 'err', code: e.code });
  throw e;
};

/** Access's In over `items`, read one by one: stops at the first equal item, the following ones are never read (nor
 *  their errors). Shared by `x In (list)` and `x In (SELECT …)`. */
function inItems(l: unknown, not: unknown, v: unknown, items: (() => Value)[], decoded?: Value, nullItem = false): Value {
  const x = decoded === undefined ? dec(v) : decoded;
  if (x === null) return null;
  let r = false; // a literal list: a Null item is no match, 3 In (1, Null) is False
  for (const item of items) {
    if (compare(x, item(), info(l)) === 0) { r = true; break; }
  }
  return !r && nullItem ? null : bool(r !== on(not)); // a subquery list (nullItem, see inSub): no match with a Null in it is Null
}
/** The tagged value of a BLOB, or undefined for a raw BLOB (an external tool's, read from a stored column). */
const tagOf = (x: Uint8Array): Tagged | undefined => {
  if (x[0] === DEC_TAG || x[0] === KIND_TAG) return undefined;
  try { return JSON.parse(utf8d.decode(x)) as Tagged; } catch { return undefined; }
};
function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
/** An item of a `bc_list`: a Value, or an error kept in place. */
type ListItem = Value | { t: 'err'; code: ExprRuntimeErrorCode };
/** The lists `bc_list` built, by token, one map per running statement (`listScope`). node:sqlite runs a statement synchronously, so a list
 *  is made and used inside one execution and can be dropped with it: nothing is evicted, nothing can be lost. A statement run outside any
 *  scope gets its list as a BLOB (`bc_listb`'s), read on every row: slower, never wrong. Scopes nest: a domain function run by a
 *  statement executes another one, which pushes its own scope above.
 *  Index of a list, built on the first lookup, for a list whose items (Nulls and errors apart) are all plain numbers, all
 *  texts, or all dates: `at` is the position of the first item of each key (a number's value, a text's textGroupKey, which is equal
 *  exactly when compareText gives 0, a date's serial), `err` the position of the first error item. Mixed kinds, or a Single
 *  or a Decimal (compared by other rules), have kind null: the loop of inItems. */
interface SubList { items: ListItem[]; order: unknown; kind: 'num' | 'str' | 'date' | 'none' | null | undefined; at: Map<string | number, number>; err: number; nul?: boolean }
const scopes: Map<number, SubList>[] = [];
let nextToken = 0;
/** Runs `fn` (the complete execution of one compiled statement, every row consumed) with a scope for its lists, dropped at the end. */
export function listScope<T>(fn: () => T): T {
  scopes.push(new Map());
  try { return fn(); } finally { scopes.pop(); }
}
/** For the tests: how many scopes are open, how many lists they hold. */
export const listScopes = (): { open: number; lists: number } => ({ open: scopes.length, lists: scopes.reduce((n, m) => n + m.size, 0) });
/** [kind, key] of a Value for the index, or null: a Single or a Decimal, a boolean, Empty. */
function keyOf(x: Exclude<Value, null>): ['num' | 'str' | 'date', string | number] | null {
  if (x.t === 'num') return x.k === 'sng' || x.d !== undefined ? null : ['num', x.v];
  if (x.t === 'str') return ['str', textGroupKey(x.v)];
  return x.t === 'date' ? ['date', x.v] : null;
}
function index(list: SubList): SubList {
  list.order = currentTextKey(); list.kind = 'none'; list.at = new Map(); list.err = -1; list.nul = false;
  list.items.forEach((item, i) => {
    if (item === null) list.nul = true;
    if (list.kind === null || item === null) return;
    if (item.t === 'err') { if (list.err < 0) list.err = i; return; }
    const k = keyOf(item);
    if (!k || (list.kind !== 'none' && list.kind !== k[0])) { list.kind = null; return; }
    list.kind = k[0];
    if (!list.at.has(k[1])) list.at.set(k[1], i);
  });
  return list;
}
const itemsOf = (blob: Uint8Array | null): ListItem[] => (blob === null ? [] : JSON.parse(utf8d.decode(blob)) as ListItem[]);
/** `bc_insub(locale, not, x, list)`: `list` is a token (a list kept by the running statement's scope) or a BLOB, read by the loop. */
function inSub(l: unknown, not: unknown, v: unknown, token: unknown): Value {
  let list: SubList | undefined;
  if (typeof token === 'number') {
    for (let i = scopes.length - 1; i >= 0 && !list; i--) list = scopes[i]!.get(token);
    if (!list) throw new Error('bc:invalidQuery|subqueryList|'); // a statement stepped outside the listScope that built its list: a bug of the caller, never a user's query
  } else list = { items: itemsOf(token as Uint8Array | null), order: undefined, kind: null, at: new Map(), err: -1 };
  if (list.kind === undefined || (list.kind !== null && list.order !== currentTextKey())) index(list);
  // Access's rule for a subquery list (measured on the Access engine with DAO), SQL's own: an empty list is False (Not In: True) even for a
  // Null x; otherwise a Null x is Null; a match is True (Not In: False); no match with a Null in the list is Null, else False (Not In: True)
  if (!list.items.length) return bool(on(not));
  const x = dec(v);
  if (x === null) return null;
  const k = list.kind === null ? null : keyOf(x);
  if (list.kind === null || (list.kind !== 'none' && k?.[0] !== list.kind)) return inItems(l, not, v, list.items.map((item) => () => (item !== null && item.t === 'err' ? fail(item.code) : item)), x, list.items.includes(null));
  const hit = list.kind === 'none' ? -1 : list.at.get(k![1]) ?? -1;
  // the loop reads the items in order: the first error item raises unless an equal item comes before it
  if (list.err >= 0 && (hit < 0 || list.err < hit)) fail((list.items[list.err] as { code: ExprRuntimeErrorCode }).code);
  return hit < 0 && list.nul ? null : bool((hit >= 0) !== on(not));
}

/** `x = c1 Or x = c2 Or …` (a value-list filter): the equal terms of one subject become ONE call `bc_oreq(locale, json, x)`
 *  instead of a nested bc_op('Or', …) per term. Same three-valued result as the Or chain (any equal: Yes; else any Null: Null;
 *  else No) and, as the chain, no early stop: an error of any term is raised. The answer is kept per text/number tested. */
interface EqList { items: Value[]; keys: Set<string> | null; byKey: Map<string | number, Value> }
const eqLists = new Map<string, EqList>(); // by json, per text order and locale; a few lists (an expression may hold several)
let eqOrder: unknown;
const PRINTABLE_ASCII = /^[ -~]*$/;
function orEq(l: unknown, json: string, v: unknown): Value {
  if (eqOrder !== currentTextKey()) { eqLists.clear(); eqOrder = currentTextKey(); }
  const id = `${String(l)}|${json}`;
  let list = eqLists.get(id);
  if (!list) {
    const items = JSON.parse(json) as Value[];
    // Printable-ASCII texts only: there, compareText equality is exactly equality of textGroupKey (case folded). Any other text
    // (ß/ss, ignorable characters, ligatures…) is the collator's business: no shortcut, the compare loop below.
    const keys = items.every((i) => i !== null && i.t === 'str' && PRINTABLE_ASCII.test(i.v)) ? new Set(items.map((i) => textGroupKey((i as { v: string }).v))) : null;
    if (eqLists.size >= 8) eqLists.delete(eqLists.keys().next().value!);
    eqLists.set(id, list = { items, keys, byKey: new Map() });
  }
  if (list.keys && typeof v === 'string' && PRINTABLE_ASCII.test(v)) return bool(list.keys.has(textGroupKey(v)));
  const key = typeof v === 'string' || typeof v === 'number' ? v : undefined;
  if (key !== undefined) { const known = list.byKey.get(key); if (known !== undefined) return known; }
  const x = dec(v), i = info(l);
  let hit = false, nul = false;
  for (const [at, item] of list.items.entries()) { // a term after the first that cannot be compared (a text with a number) is a Null: the right operand of an Or
    let c: number | null;
    try { c = compare(x, item, i); } catch (e) { if (at === 0) throw e; nullOnArithmetic(e); c = null; }
    if (c === 0) hit = true; else if (c === null) nul = true;
  }
  const r = hit ? Object.freeze(bool(true)) : nul ? null : Object.freeze(bool(false));
  if (key !== undefined) { if (list.byKey.size >= 10_000) list.byKey.clear(); list.byKey.set(key, r); } // ponytail: past 10,000 distinct values it recomputes
  return r;
}

// ---- Fused trees ----
// A tree of plain nodes (literals, fields, operators, library calls) is computed by ONE SQLite call, `bc_fx(id, locale, field…)`,
// instead of one call a node: the values stay JavaScript values between the nodes (no encoding, no decoding), the literals are
// read once, the type of each field is fixed at compile time. Same functions, same order, same errors as the node-by-node SQL.
type Fx = (a: unknown[], l: unknown) => Value;
const FX: { fn: Fx; lean: boolean }[] = [];
const FX_IDS = new Map<string, number>();
const MAX_FX = 20000; // a distinct expression each: past that, the node-by-node SQL
const NOT_DETERMINISTIC = new Set(['Date', 'Now', 'Time', 'Timer', 'Rnd']);
interface FuseLeaf { i: number; type: string | null }
interface FuseState { leaf: (x: Expr) => FuseLeaf | null; nondet: boolean; lean?: boolean }
/** + - * / of the argument of a floating-point aggregate (Sum, Avg, Max... of a Double): the operands as doubles, no Decimal text in between. */
function leanBinary(op: BinOp, l: Value, r: Value, i: ReturnType<typeof info>): Value {
  if ((op === '+' || op === '-' || op === '*' || op === '/') && l !== null && r !== null && l.t === 'num' && r.t === 'num' && (l.d !== undefined || r.d !== undefined) && !(op === '/' && r.v === 0)) {
    const x = op === '+' ? l.v + r.v : op === '-' ? l.v - r.v : op === '*' ? l.v * r.v : l.v / r.v;
    if (Number.isFinite(x)) return num(x, 'dbl');
  }
  return binary(op, l, r, i);
}

function fuseBuild(x: Expr, st: FuseState, depth: number): Fx | null {
  if (depth > MAX_DEPTH) return null;
  const sub = (y: Expr): Fx | null => fuseBuild(y, st, depth + 1);
  switch (x.k) {
    case 'num': { const v = numLiteral(x.v); return () => v; }
    case 'str': { const v = str(x.v); return () => v; }
    case 'date': { const v = date(toSerial(x.v)); return () => v; }
    case 'bool': { const v = bool(x.v); return () => v; }
    case 'null': return () => null;
    case 'id': case 'subject': {
      const f = st.leaf(x);
      if (!f) return null;
      const { i, type } = f;
      if (type === null) return (a) => dec(a[i]);
      const field = fieldOf(type);
      return (a) => fromStored(field, a[i] as SqlValue);
    }
    case 'un': { const e = sub(x.e), op = x.op; return e && ((a, l) => unary(op, e(a, l), info(l))); }
    case 'bin': {
      if (x.op === 'Or' && orEquals(x)) return null;
      const [L, R, op] = [sub(x.l), sub(x.r), x.op];
      if (!L || !R) return null;
      if ((op === '=' || op === '<>') && (x.l.k === 'bool' || x.r.k === 'bool')) {
        const not = op === '<>';
        return (a, l) => { const [p, q] = [truthyLogic(L(a, l), info(l)), truthyLogic(R(a, l), info(l))]; return p === null || q === null ? null : bool((p === q) !== not); };
      }
      if (LENIENT_OPS.has(op)) return (a, l) => { const lv = L(a, l); let rv: Value; try { rv = R(a, l); } catch (e) { rv = nullOnArithmetic(e); } return binary(op, lv, rv, info(l)); };
      if (st.lean) return (a, l) => leanBinary(op, L(a, l), R(a, l), info(l));
      return (a, l) => binary(op, L(a, l), R(a, l), info(l));
    }
    case 'like': { const [e, p, not] = [sub(x.e), sub(x.pattern), x.not]; return e && p && ((a, l) => like(e(a, l), p(a, l), not, info(l))); }
    case 'between': { const [e, lo, hi, not] = [sub(x.e), sub(x.lo), sub(x.hi), x.not]; return e && lo && hi && ((a, l) => between(e(a, l), lo(a, l), hi(a, l), not, info(l))); }
    case 'isnull': { const [e, not] = [sub(x.e), x.not]; return e && ((a, l) => bool((e(a, l) === null) !== not)); }
    case 'in': {
      if (x.list.length > MAX_ARGS) return null;
      const [e, items, not] = [sub(x.e), x.list.map(sub), x.not];
      if (!e || items.some((i) => !i)) return null;
      return (a, l) => {
        const v = e(a, l);
        if (v === null) return null;
        let r = false;
        for (const item of items) if (compare(v, item!(a, l), info(l)) === 0) { r = true; break; }
        return bool(r !== not);
      };
    }
    case 'call': {
      if (AGGREGATES.has(x.name) || !Object.hasOwn(LIBRARY, x.name)) return null;
      const args = x.args.map(sub);
      if (args.some((g) => !g)) return null;
      if (NOT_DETERMINISTIC.has(x.name)) st.nondet = true;
      if (x.name === 'IIf' && args.length === 3) { const [c, p, q] = args as [Fx, Fx, Fx]; return (a, l) => (truthyIIf(c(a, l), info(l)) ? p(a, l) : q(a, l)); }
      const fn = LIBRARY[x.name]!;
      return (a, l) => fn(args.map((g) => g!(a, l)), env(l));
    }
    default: return null; // sub, inSub, member, star
  }
}
/** Worth one call: at least one operator or call (a lone field or literal is cheaper as it was). */
const fusable = (x: Expr): boolean => x.k === 'un' || x.k === 'bin' || x.k === 'like' || x.k === 'between' || x.k === 'isnull' || x.k === 'in' || x.k === 'call';
const fxCall = (id: unknown, l: unknown, ...a: unknown[]): Value => FX[Number(id)]!.fn(a, l);
/** A value as a result column holds it (bc_out). */
const outOf = (v: Value): SqlOut => (v === null || v.t === 'empty' ? null : v.t === 'date' ? fromSerial(v.v) : v.t === 'bool' ? (v.v ? 1 : 0) : v.v);
/** bc_fx and, for the end of a column or a condition, the same call giving the column value (bc_fxo) or 1/0/NULL (bc_fxt); the
 *  variants with n are for the trees that call Now, Rnd… (not deterministic). */
const FX_FUNCTIONS = Object.fromEntries([true, false].flatMap((deterministic) => {
  const n = deterministic ? '' : 'n';
  return [
    [`bc_fx${n}`, { deterministic, fn: udf(fxCall) }],
    [`bc_fx${n}v`, { deterministic, fn: (id: unknown, l: unknown, ...a: unknown[]): SqlOut => { try { const v = fxCall(id, l, ...a); return v !== null && v.t === 'num' ? v.v : enc(v); } catch (e) { return caught(e); } } }],
    [`bc_fx${n}o`, { deterministic, fn: (id: unknown, l: unknown, ...a: unknown[]): SqlOut => { try { return outOf(fxCall(id, l, ...a)); } catch (e) { if (e instanceof ExprRuntimeError) return null; throw e; } } }],
    [`bc_fx${n}t`, { deterministic, fn: (onError: unknown, id: unknown, l: unknown, ...a: unknown[]): SqlOut => {
      try { const b = truthy(fxCall(id, l, ...a), info(l)); return b === null ? null : b ? 1 : 0; } catch (e) { if (e instanceof ExprRuntimeError && onError !== 'throw') return null; throw e; }
    } }],
  ];
}));
/** `bc_out(<value>)`: a fused tree gives the column value itself. */
export function outSql(f: SqlFragment, textLocale?: string, merged?: 'dateTime' | 'number'): SqlFragment {
  if (merged) return { sql: `bc_outt('${merged}', ${f.sql})`, params: f.params }; // IIf, Switch, Choose over dates, numbers and Yes/No: the column's one type
  if (textLocale !== undefined) return { sql: `bc_outs(?, ${f.sql})`, params: [textLocale, ...f.params] }; // a text column holding what IIf, Choose... gave: a date, a number as the engine writes it
  const m = /^bc_fx(n?)\(/.exec(f.sql);
  return m ? { sql: `bc_fx${m[1]}o(${f.sql.slice(m[0].length)}`, params: f.params } : { sql: `bc_out(${f.sql})`, params: f.params };
}

export const SQL_FUNCTIONS: Record<string, { deterministic: boolean; fn: (...a: unknown[]) => SqlOut }> = {
  bc_val: det((type, x) => fromStored(fieldOf(type), x as SqlValue)),
  /**
   * `bc_agg_fin(locale, name, argType, scale, base, count, part, hi, lo)`: the Sum or Avg of a group the SQL split in two (compileValue):
   * SQLite's own sums of the rows it added itself (`hi` * `base` + `lo`, at `scale` decimals: whole numbers, or Currency's integers) and their `count`, and `part`, the state of today's accumulator
   * over the other rows (bc_agg_part; an error value when one of them failed, which is then the group's result as it is today).
   * The accumulator takes both exact sums and gives its own result().
   */
  bc_agg_fin: det((l, name, type, scale, base, count, part, hi, lo) => {
    const t = JSON.parse(String(type)) as ArgType;
    const a = createAccumulator(String(name) as AggregateName, t.type, t.props, info(l));
    const p = part === null ? null : (dec(part) as unknown as { e: string; s: number; n: number }); // an error value is raised here
    if (p) a.merge!({ exact: BigInt(p.e), scale: p.s, n: p.n });
    if (hi !== null) a.merge!({ exact: BigInt(hi as bigint) * BigInt(base as number) + BigInt((lo ?? 0) as bigint), scale: Number(scale), n: Number(count) });
    return a.result();
  }),
  /** `bc_dfin(x, n, avg)`: the Sum (or Avg) of a Double column that SQLite's own sum() gave (`x`, over `n` non-Null values; compileValue): Null for no value, and today's overflow error
   *  when the result is not finite (SQLite gives Infinity, or NULL for a NaN, where the accumulator's finite() is an error, so `n` tells the two Nulls apart). */
  bc_dfin: det((x, n, avg) => (Number(n) === 0 ? null : finite(on(avg) ? Number(x) / Number(n) : Number(x)))),
  /** `bc_cur(x)`: a Currency value of a stored double, as `bc_val` gives it (Min and Max of a Currency column keep the value of a row, which stays a Currency: compileValue). */
  bc_cur: det((x) => (x === null ? null : num(Number(x), 'cur'))),
  /** A fused tree (see fuseBuild): its id, the locale, then the fields it reads. */
  ...FX_FUNCTIONS,
  bc_date: det((serial) => date(Number(serial))),
  /** A Decimal literal (exact text), as the library reads it. */
  bc_dec: det((text) => numLiteral(String(text))),
  bc_un: det((l, op, x) => unary(op as '-' | 'Not', dec(x), info(l))),
  bc_op: det((l, op, a, b) => (LENIENT_OPS.has(String(op)) ? binary(op as BinOp, dec(a), decLenient(b), info(l)) : binary(op as BinOp, dec(a), dec(b), info(l)))),
  /** `x = True`, `x <> False`: whether the other side is true or false (the True and False keywords ask for truth, not for -1 and 0). */
  bc_tv: det((l, not, a, b) => { const [p, q] = [truthyLogic(dec(a), info(l)), truthyLogic(dec(b), info(l))]; return p === null || q === null ? null : bool((p === q) !== on(not)); }),
  bc_like: det((l, not, v, p) => like(dec(v), dec(p), on(not), info(l))),
  bc_between: det((l, not, v, lo, hi) => between(dec(v), dec(lo), dec(hi), on(not), info(l))),
  // Même boucle que l'In de l'évaluateur : arrêt au premier élément égal, les suivants ne sont pas lus (ni leurs erreurs).
  bc_oreq: det((l, json, v) => orEq(l, String(json), v)),
  bc_in: det((l, not, v, ...items) => inItems(l, not, v, items.map((item) => () => dec(item)))),
  /** `x In (SELECT …)`: the same loop over the list built by `bc_list`. The list is the same for every row of an
   *  uncorrelated subquery: decoded once, and the answer kept per text tested (see inSub). */
  bc_insub: det((l, not, v, list) => inSub(l, not, v, list)),
  /** Encoded value -> stored form (a computed column, Task 4): number, text, date 'YYYY-MM-DD HH:MM:SS', Yes/No 1/0, Null.
   *  ponytail: Empty and an error give Null (Access shows #Error); add a marker when SourcePage gets cell flags. */
  /** The value of a text column: a text as it is, any other value as CStr writes it (a date in the region's form). */
  bc_outs: {
    deterministic: true,
    fn: (l, x) => {
      try {
        const v = dec(x);
        return v === null || v.t === 'empty' ? null : v.t === 'str' ? v.v : toText(v, info(l));
      } catch (e) {
        if (e instanceof ExprRuntimeError) return null;
        throw e;
      }
    },
  },
  /** The value of a date or number column whose IIf, Switch or Choose mixes types: a number as the date it counts, a Yes/No as -1 or 0. */
  bc_outt: {
    deterministic: true,
    fn: (type, x) => {
      try {
        const v = dec(x);
        if (v === null || v.t === 'empty' || v.t === 'str') return outOf(v);
        const n = v.t === 'bool' ? (v.v ? -1 : 0) : v.v;
        return type !== 'dateTime' ? n : n < -657434 || n >= 2958466 ? null : fromSerial(n);
      } catch (e) {
        if (e instanceof ExprRuntimeError) return null;
        throw e;
      }
    },
  },
  bc_out: {
    deterministic: true,
    fn: (x) => {
      try {
        const v = dec(x);
        return v === null || v.t === 'empty' ? null : v.t === 'date' ? fromSerial(v.v) : v.t === 'bool' ? (v.v ? 1 : 0) : v.v;
      } catch (e) {
        if (e instanceof ExprRuntimeError) return null;
        throw e;
      }
    },
  },
  /** Grouping key (GROUP BY, DISTINCT, UNION) and sort tie-breaker: two texts compareText finds equal get the same key (case
   *  ignored, accents kept); Empty (Nz without a replacement) is "", as Nz gives in an Access query and as compare finds
   *  them equal (A2-R7: Empty counts as ""); any other value keeps its encoding (so Null stays apart from 0 and ""). */
  bc_gkey: {
    deterministic: true,
    fn: (x) => {
      if (typeof x === 'string') return textGroupKey(x);
      if (x instanceof Uint8Array && (x[0] === DEC_TAG || x[0] === KIND_TAG)) return Number(utf8d.decode(x.subarray(x[0] === DEC_TAG ? 1 : 2))); // a Decimal, Single or Currency: its number (groups in numeric order, 1.50 with 1.5 and a Double 1.5)
      if (!(x instanceof Uint8Array)) return x as SqlOut;
      const t = tagOf(x);
      // every tag: a date is its serial number and Yes/No -1/0 (groups in value order, as bc_skey; a date equal to a number is one group, as compare finds them)
      return t?.t === 'empty' ? textGroupKey('') : t?.t === 'date' ? t.v : t?.t === 'bool' ? (t.v ? -1 : 0) : x as SqlOut;
    },
  },
  /** Sort key of an encoded value, as the table sort: a text folded (bc_fold), a date its serial number, Yes/No -1/0 (Yes
   *  first ascending, as Access), a number itself; Empty and an error Null. `bc_out` of the value breaks the ties. */
  bc_skey: {
    deterministic: true,
    fn: (x) => {
      if (typeof x === 'string') return fold(x);
      if (!(x instanceof Uint8Array)) return x as SqlOut;
      if (x[0] === DEC_TAG) return Number(utf8d.decode(x.subarray(1)));
      if (x[0] === KIND_TAG) return Number(utf8d.decode(x.subarray(2)));
      const t = tagOf(x);
      return t?.t === 'date' ? t.v : t?.t === 'bool' ? (t.v ? -1 : 0) : null;
    },
  },
  bc_isnull: det((not, v) => bool((dec(v) === null) !== (on(not)))),
  /** IIf's condition (compiled as a CASE): 1 when true, 0 when false or Null, NULL when it is an error or no truth value. */
  bc_cond: {
    deterministic: true,
    fn: (l, c) => {
      try {
        return truthyIIf(dec(c), info(l)) ? 1 : 0;
      } catch (e) {
        if (e instanceof ExprRuntimeError) return null;
        throw e;
      }
    },
  },
  /** Condition finale : 1, 0, ou NULL (Null, ou erreur de la ligne avec onError 'null'). */
  bc_truth: {
    deterministic: true,
    fn: (onError, l, x) => {
      try {
        const b = truthy(dec(x), info(l));
        return b === null ? null : b ? 1 : 0;
      } catch (e) {
        if (e instanceof ExprRuntimeError && onError !== 'throw') return null;
        throw e;
      }
    },
  },
  /** `bc_truth(bc_op(op, a, b))` in one call, for a comparison of two simple operands (compileSql): each a stored value read
   *  as its type (bc_val) or, type NULL, an encoded value as is. The same library calls, in the same order: same result. */
  bc_cmp: {
    deterministic: true,
    fn: (onError, l, op, ta, a, tb, b) => {
      try {
        const side = (t: unknown, x: unknown): Value => (t === null ? dec(x) : fromStored(fieldOf(t), x as SqlValue));
        const r = truthy(binary(op as BinOp, side(ta, a), side(tb, b), info(l)), info(l));
        return r === null ? null : r ? 1 : 0;
      } catch (e) {
        if (e instanceof ExprRuntimeError && onError !== 'throw') return null;
        throw e;
      }
    },
  },
  ...Object.fromEntries(Object.entries(LIBRARY).map(([name, fn]) => [`bc_fn_${name}`, {
    deterministic: !['Date', 'Now', 'Time', 'Timer', 'Rnd'].includes(name),
    fn: udf((l, ...args) => fn(args.map(dec), env(l))),
  }])),
  // A domain function reads the connection that runs the statement: registerFunctions (file-format.ts) gives each connection its own; this one is for a connection without
  ...Object.fromEntries([...DOMAIN_FUNCTIONS].map((name) => [`bc_fn_${name}`, { deterministic: false, fn: udf(() => fail('badArgument')) }])),
};

/**
 * SQL aggregates, registered with `db.aggregate` (start, step, result). A step never throws: node:sqlite would end the
 * statement with no error and no rows. An exception is kept in the state; `result` encodes it (a runtime error) or raises
 * it (a bug).
 */
type AggregateUdf = { start: unknown; step: (acc: unknown, ...a: unknown[]) => unknown; result: (acc: unknown) => SqlOut };
type Kept<S> = { s: S } | { e: unknown };
/** A step that keeps its first exception; the group's later rows are then skipped. */
const keep = <S>(step: (s: S | undefined, ...a: unknown[]) => S) => (k: unknown, ...a: unknown[]): Kept<S> => {
  const kept = k as Kept<S> | null;
  if (kept && 'e' in kept) return kept;
  try { const s = step(kept?.s, ...a); if (kept) { kept.s = s; return kept; } return { s }; } catch (e) { return { e }; }
};
const settle = <S>(result: (s: S | undefined) => SqlOut) => (k: unknown): SqlOut => {
  const kept = k as Kept<S> | null;
  try {
    if (kept && 'e' in kept) throw kept.e;
    return result(kept?.s);
  } catch (e) {
    return caught(e);
  }
};
type ArgType = { type: FieldType | null; props?: FieldProps };
const aggStep = (name: AggregateName) => keep<Accumulator>((acc, l, type, x, stored) => {
  const t = acc === undefined && type !== null ? JSON.parse(String(type)) as ArgType : undefined;
  const a = acc ?? createAccumulator(name, t?.type ?? null, t?.props, info(l));
  a.add(stored == null ? dec(x) : fromStored(fieldOf(stored), x as SqlValue)); // `stored`: x is a stored value of that type, read here as bc_val does (one call a row, not two)
  return a;
});

/**
 * What `dec` gives back of the value a fused tree returned through `enc` (through `bc_fxv` when `lean`: a number alone), without the bytes: a Decimal keeps its text, a Single and a
 * Currency their kind and the number as its text (never -0), any other number is a plain number; every other value (text, Yes/No, date, Empty) comes back equal.
 */
function wire(v: Value, lean: boolean): Value {
  if (v === null || v.t !== 'num') return v;
  if (lean) return num(v.v);
  if (v.d !== undefined) return { t: 'num', v: Number(v.d) + 0, d: v.d };
  return v.k === 'sng' || v.k === 'cur' ? { t: 'num', v: v.v + 0, k: v.k } : num(v.v);
}
const aggStepFx = (name: AggregateName) => keep<Accumulator>((acc, l, type, id, fl, ...leaves) => {
  const fx = FX[Number(id)]!;
  const v = wire(fx.fn(leaves, fl), fx.lean); // evaluated before the accumulator is made, as the argument of bc_agg_ was
  const t = acc === undefined && type !== null ? JSON.parse(String(type)) as ArgType : undefined;
  const a = acc ?? createAccumulator(name, t?.type ?? null, t?.props, info(l));
  a.add(v);
  return a;
});

/**
 * `bc_agg_<Name>(locale, argType, x)`: a thin wrapper around the shared accumulator (contract 1.6, C5), so a Totals query
 * and an A5 report give the same totals. `argType` is the JSON of the argument's accumulator type (`boundArgType`), read
 * at the group's first row; `x` is an encoded value, so `add()` takes evaluator Values only (C9); with a fourth argument, the stored type of a column, `x` is the stored value itself (one call a row: the step reads it as bc_val would, same errors). An error in a row makes
 * the group's result an error. Internal: `bc_list` (the values of `x In (SELECT …)`), and `bc_one` (a scalar subquery:
 * Null without a row, the value with one; beyond, the query fails, as Access's error 3354).
 */
const stepList = keep<ListItem[]>((list = [], x) => {
  try {
    list.push(dec(x));
  } catch (e) {
    if (!(e instanceof ExprRuntimeError)) throw e;
    list.push({ t: 'err', code: e.code });
  }
  return list;
});
export const SQL_AGGREGATES: Record<string, AggregateUdf> = {
  ...Object.fromEntries([...AGGREGATES].map((name) => [`bc_agg_${name}`, {
    start: () => null,
    step: aggStep(name as AggregateName),
    result: settle<Accumulator>((acc) => enc((acc ?? createAccumulator(name as AggregateName, null)).result())),
  }])),
  /** `bc_aggx_<Name>(locale, argType, fxId, locale, field…)`: `bc_agg_<Name>(locale, argType, bc_fx(fxId, locale, field…))` in one call a row (compileValue): the step runs the fused tree itself and adds
   *  its value as the step of bc_agg_ would read it back, `wire` (same tree, same functions, same errors; the group's first error is kept and the later rows are not read). */
  ...Object.fromEntries([...AGGREGATES].map((name) => [`bc_aggx_${name}`, {
    start: () => null,
    step: aggStepFx(name as AggregateName),
    result: settle<Accumulator>((acc) => enc((acc ?? createAccumulator(name as AggregateName, null)).result())),
  }])),
  /** `bc_agg_part(locale, argType, x, storedType)`: the Sum accumulator over the rows a FILTER lets through, giving its state (exact sum as
   *  text, scale, count) or its error, for `bc_agg_fin`; Null for no row. */
  bc_agg_part: {
    start: () => null,
    step: aggStep('Sum'),
    result: settle<Accumulator>((acc) => { const s = acc?.state?.(); return s ? utf8.encode(JSON.stringify({ e: s.exact.toString(), s: s.scale, n: s.n })) : null; }),
  },
  /** The values of `x In (SELECT …)`: a token of the list kept by the running statement's listScope, or, with no scope open, the BLOB of bc_listb. */
  bc_list: {
    start: () => null,
    step: stepList,
    result: settle<ListItem[]>((items = []) => {
      const top = scopes[scopes.length - 1];
      if (!top) return utf8.encode(JSON.stringify(items));
      top.set(++nextToken, { items, order: undefined, kind: undefined, at: new Map(), err: -1 });
      return nextToken;
    }),
  },
  /** The same list as a BLOB (JSON), for a correlated subquery: one list a row would pile up in a scope until the statement ends. */
  bc_listb: {
    start: () => null,
    step: stepList,
    result: settle<ListItem[]>((list = []) => utf8.encode(JSON.stringify(list))),
  },
  /** The values of a multivalued field as its cell text, « b; d »: First / Last of the field itself (compile.ts, valuesAgg). The empty text without a value. */
  bc_cell: {
    start: () => null,
    step: keep<string[]>((list = [], x) => { if (x !== null && x !== undefined) list.push(String(x)); return list; }),
    result: settle<string[]>((list = []) => enc({ t: 'str', v: list.join('; ') })),   // a record without a value: the empty text, as the engine
  },
  bc_one: {
    start: () => null,
    step: keep<{ n: number; x: unknown }>((s, x) => ({ n: (s?.n ?? 0) + 1, x })),
    result: (k) => {
      const kept = k as Kept<{ n: number; x: unknown }> | null;
      if (kept && 'e' in kept) throw kept.e;
      if (kept && kept.s.n > 1) throw new Error('bc:invalidQuery|subqueryRows|');
      return kept ? kept.s.x as SqlOut : null;
    },
  },
};

/** Marge sous les limites de SQLite : 1000 arguments par appel ; la pile de son analyseur (SQLite 3.53, Electron 44) est
 *  pleine vers 2 500 entrées et chaque niveau `bc_op(?, ?, …` en prend 5 (496 niveaux). */
const MAX_ARGS = 900;
const MAX_DEPTH = 450;
const MIN_OREQ = 8; // fewer equal terms of one subject: the plain Or chain

/** A literal's value (a number may carry a minus sign), undefined for anything else. */
function literal(x: Expr): Value | undefined {
  switch (x.k) {
    case 'num': return Number.isFinite(Number(x.v)) ? numLiteral(x.v) : undefined; // 1e999 does not survive JSON
    case 'str': return str(x.v);
    case 'date': return date(toSerial(x.v));
    case 'bool': return bool(x.v);
    case 'null': return null;
    case 'un': return x.op === '-' && x.e.k === 'num' && Number.isFinite(Number(x.e.v)) ? num(-Number(x.e.v)) : undefined;
    default: return undefined;
  }
}
const NAME_FN: Record<string, string> = { date: 'Date', now: 'Now', time: 'Time', rnd: 'Rnd', timer: 'Timer' };
const subjectKey = (x: Expr): string | undefined => (x.k === 'subject' ? '$' : x.k === 'id' ? `${x.table ?? ''}.${x.name.toLowerCase()}` : undefined);

/** Splits an Or chain into the `subject = literal` terms of its first subject (if at least MIN_OREQ) and the other terms. */
function orEquals(x: Expr): { subject: Expr; items: Value[]; rest: Expr[] } | null {
  const terms: Expr[] = [];
  let t = x;
  while (t.k === 'bin' && t.op === 'Or') { terms.push(t.r); t = t.l; }
  terms.push(t);
  terms.reverse();
  let key: string | undefined, subject: Expr | undefined;
  const items: Value[] = [], rest: Expr[] = [];
  for (const term of terms) {
    const k = term.k === 'bin' && term.op === '=' && literal(term.r) !== undefined ? subjectKey(term.l) : undefined;
    if (k !== undefined && (key === undefined || k === key)) {
      key = k; subject = (term as { l: Expr }).l;
      items.push(literal((term as { r: Expr }).r)!);
    } else rest.push(term);
  }
  return items.length >= MIN_OREQ ? { subject: subject!, items, rest } : null;
}
/** Levels a subquery adds around its expressions that compileValue does not see: the SELECT node and Task 4's wrappers
 *  (EXISTS, bc_truth, bc_out, bc_one / bc_list). */
const SUB_LEVELS = 3;
const tooComplex = (): never => { throw new ExprSyntaxError('tooComplex', { start: 0, end: 0 }); };

/**
 * SQLite adds expression heights up across subqueries (`Expression tree is too large`): an expression's height includes
 * the subqueries in it, and resolving a subquery's expression adds its height again on top of every enclosing one's.
 * The compileValue calls made by `ctx.sub` report their height and cost here; the outermost call checks the total.
 * Compiling is synchronous: set and restored around each `ctx.sub` call.
 * ponytail: every subquery counts like a direct one (EXISTS), twice; Task 4's scalar and In read theirs from a derived table,
 * which SQLite counts once, so they are refused about halfway early (still hundreds of levels).
 */
let enclosing: { height: number; cost: number } | null = null;

/** Expression -> valeur SQLite paramétrée, encodée comme entre deux appels bc_*. Lève ExprRuntimeError('unknownField') pour un
 *  champ inconnu, ExprRuntimeError('aggregateContext') pour un agrégat hors de `ctx.aggregate` (Sum, Count(*)… : seulement
 *  dans un regroupement, lot A3) ou imbriqué dans un autre, ExprSyntaxError('tooComplex') au-delà des limites de SQLite
 *  (liste In ou imbrication de plus de 900, sous-requêtes comprises). */
export function compileValue(e: Expr, ctx: SqlCompileCtx): SqlFragment {
  const params: SqlParam[] = [];
  const P = (v: SqlParam): string => { params.push(v); return '?'; };
  const splice = (f: SqlFragment): string => { params.push(...f.params); return f.sql; };
  const refToken = (ref: SqlRef): string => (ref.type === 'number' && ref.size && ref.size !== 'longInteger' ? `number:${ref.size}` : ref.type!);
  const bound = (ref: SqlRef): string => (ref.type === null ? splice(ref) : `bc_val(${P(refToken(ref))}, ${splice(ref)})`);
  const column = (r: { name: string; table?: string }): string => {
    const ref = ctx.ref?.(r);
    if (ref) return bound(ref);
    if (r.table !== undefined) return fail('unknownField');
    const f = ctx.fields.find((x) => sameName(x.name, r.name));
    if (!f) { // Yes, No, On, Off, Date, Now, Time, Rnd, Timer read without brackets when no field has that name
      const k = r.name.toLowerCase();
      if (Object.hasOwn(NAMES, k)) return k === 'yes' || k === 'on' ? `bc_val(${P('yesNo')}, ${P(1)})` : k === 'no' || k === 'off' ? `bc_val(${P('yesNo')}, ${P(0)})` : `bc_fn_${NAME_FN[k]}(${L()})`;
      return fail('unknownField');
    }
    return `bc_val(${P(typeToken(f))}, ${quoteIdent(f.name)})`;
  };
  /** A stored column as `<value>, <its type>` (the two trailing arguments of an aggregate), or null when `column` would not read it through bc_val. */
  const rawColumn = (r: { name: string; table?: string }): string | null => {
    const ref = ctx.ref?.(r);
    if (ref) return ref.type === null ? null : `${splice(ref)}, ${P(refToken(ref))}`;
    const f = r.table === undefined ? ctx.fields.find((x) => sameName(x.name, r.name)) : undefined;
    return f ? `${quoteIdent(f.name)}, ${P(typeToken(f))}` : null;
  };
  let inAggregate = false; // aggregates never nest

  let depth = 0;
  let height = 0; // longest path, subqueries included
  let subCost = 0; // highest cost of a subquery's expression
  const deeper = <X>(f: () => X): X => {
    if (++depth > MAX_DEPTH) tooComplex();
    height = Math.max(height, depth);
    try { return f(); } finally { depth--; }
  };
  const sub = (q: SelectQuery, mode: 'scalar' | 'exists' | 'in'): string => {
    const read = ctx.sub ?? fail('badArgument');
    const outer = enclosing;
    const inner = enclosing = { height: 0, cost: 0 };
    let f: SqlFragment;
    try { f = read(q, mode); } finally { enclosing = outer; }
    height = Math.max(height, depth + SUB_LEVELS + inner.height);
    subCost = Math.max(subCost, SUB_LEVELS + inner.cost);
    return splice(f);
  };

  // ---- Valeur encodée, calculée par les fonctions bc_* ----
  const L = (): string => P(ctx.locale);
  let leanArg = false; // the argument of a floating-point aggregate is being compiled
  const fuseLeaves = (x: Expr): string | null => {
    const leaves: { sql: string; params: SqlParam[]; type: string | null }[] = [];
    const at = new Map<string, number>();
    const st: FuseState = {
      nondet: false, lean: leanArg,
      leaf: (y) => {
        const r = y.k === 'subject' ? (ctx.subject === undefined ? null : { name: ctx.subject }) : y.k === 'id' ? y : null;
        if (!r) return null;
        let leaf: { sql: string; params: SqlParam[]; type: string | null };
        const ref = ctx.ref?.(r);
        if (ref) leaf = { sql: ref.sql, params: ref.params, type: ref.type === null ? null : refToken(ref) };
        else {
          if ((r as { table?: string }).table !== undefined) return null;
          const f = ctx.fields.find((z) => sameName(z.name, r.name));
          if (!f) return null;
          leaf = { sql: quoteIdent(f.name), params: [], type: typeToken(f) };
        }
        const key = `${leaf.type}|${leaf.sql}|${JSON.stringify(leaf.params)}`;
        let i = at.get(key);
        if (i === undefined) { i = leaves.length; at.set(key, i); leaves.push(leaf); }
        return { i, type: leaf.type };
      },
    };
    const fx = fuseBuild(x, st, depth);
    if (!fx || leaves.length > MAX_ARGS - 4) return null;
    const key = `${st.nondet ? 'n' : 'd'}${st.lean ? 'l' : ''}${JSON.stringify(x)}|${leaves.map((l) => l.type).join(',')}`;
    let id = FX_IDS.get(key);
    if (id === undefined) {
      if (FX.length >= MAX_FX) return null;
      id = FX.length;
      FX.push({ fn: fx, lean: !!st.lean });
      FX_IDS.set(key, id);
    }
    return `${st.nondet ? 'bc_fxn' : 'bc_fx'}(${[P(id), L(), ...leaves.map((l) => splice(l))].join(', ')})`;
  };
  const val = (x: Expr): string => deeper(() => {
    if (fusable(x)) { const f = fuseLeaves(x); if (f !== null) return f; }
    switch (x.k) {
      case 'num': { const v = numLiteral(x.v); return v !== null && v.t === 'num' && v.d !== undefined ? `bc_dec(${P(x.v)})` : P(Number(x.v)); }
      case 'str': return P(x.v);
      case 'date': return `bc_date(${P(toSerial(x.v))})`;
      case 'bool': return `bc_val(${P('yesNo')}, ${P(x.v ? 1 : 0)})`;
      case 'null': return P(null);
      case 'id': return column(x);
      case 'subject': return column({ name: ctx.subject ?? fail('unknownField') });
      case 'sub': return x.mode === 'exists' ? `bc_val(${P('yesNo')}, ${sub(x.q, 'exists')})` : sub(x.q, 'scalar');
      case 'inSub': {
        return `bc_insub(${L()}, ${P(x.not ? 1 : 0)}, ${val(x.e)}, ${sub(x.q, 'in')})`;
      }
      case 'un': return `bc_un(${L()}, ${P(x.op)}, ${val(x.e)})`;
      case 'bin': {
        const m = x.op === 'Or' ? orEquals(x) : null;
        if (m) { // right-nested, so that the parameters stay in the order of their `?`
          const parts = [() => `bc_oreq(${L()}, ${P(JSON.stringify(m.items))}, ${val(m.subject)})`, ...m.rest.map((r) => () => val(r))];
          const or = (i: number): string => deeper(() => (i === parts.length - 1 ? parts[i]!() : `bc_op(${L()}, ${P('Or')}, ${parts[i]!()}, ${or(i + 1)})`));
          return or(0);
        }
        if ((x.op === '=' || x.op === '<>') && (x.l.k === 'bool' || x.r.k === 'bool')) return `bc_tv(${L()}, ${P(x.op === '<>' ? 1 : 0)}, ${val(x.l)}, ${val(x.r)})`;
        return `bc_op(${L()}, ${P(x.op)}, ${val(x.l)}, ${val(x.r)})`;
      }
      case 'like': return `bc_like(${L()}, ${P(x.not ? 1 : 0)}, ${val(x.e)}, ${val(x.pattern)})`;
      case 'between': return `bc_between(${L()}, ${P(x.not ? 1 : 0)}, ${val(x.e)}, ${val(x.lo)}, ${val(x.hi)})`;
      // Pas de découpage en Or au-delà de MAX_ARGS : Or lit tous les éléments, l'In de l'évaluateur s'arrête au premier égal.
      case 'in': if (x.list.length > MAX_ARGS) tooComplex(); return `bc_in(${[L(), P(x.not ? 1 : 0), val(x.e), ...x.list.map(val)].join(', ')})`;
      case 'isnull': return `bc_isnull(${P(x.not ? 1 : 0)}, ${val(x.e)})`;
      case 'star': return fail('aggregateContext');
      case 'member': { // a query's [Forms]! / [Reports]! / [TempVars]! parameter (B2 R11); refused anywhere else (filter, rule)
        const ref = ctx.member?.(x);
        if (!ref) throw new ExprSyntaxError('memberNotAllowed', { start: 0, end: 0 });
        return bound(ref);
      }
      case 'call': {
        if (AGGREGATES.has(x.name)) {
          if (!ctx.aggregate || inAggregate) fail('aggregateContext');
          const arg = x.args[0]!;
          if (arg.k === 'star') return 'count(*)'; // the parser allows * only in Count(*)
          inAggregate = true;
          try {
            const at = ctx.argType ? ctx.argType(arg) : null;
            const type = at ? JSON.stringify(at) : null;
            const nat = ctx.native?.(x.name, arg);
            if (nat?.guard !== undefined) {
              // Min, Max of a Currency or Double column, Sum, Avg of a Double column (proof at `native`, compile.ts): when the guard (evaluated once, uncorrelated) finds
              // no text or BLOB in the base column, every row is a REAL or NULL and SQLite's own aggregate answers (FILTER rejects every row, so the accumulator is never
              // stepped); else every row goes to today's aggregate, and SQLite's own result is ignored
              const [g, c] = [nat.guard, nat.sql], fin = (avg: number) => `bc_dfin(sum(${c}), count(${c}), ${avg})`;
              const own = x.name === 'Sum' ? fin(0) : x.name === 'Avg' ? fin(1) : (nat.as === 'currency' ? `bc_cur(${x.name.toLowerCase()}(${c}))` : `${x.name.toLowerCase()}(${c})`);
              return `CASE WHEN ${g} THEN bc_agg_${x.name}(${L()}, ${P(type)}, ${rawColumn(arg as { name: string })!}) FILTER (WHERE ${g}) ELSE ${own} END`;
            }
            // SQLite's own aggregate, cast to REAL: the class (and value) the bc_agg_ result has, as every bc_* function returns a double
            if (nat && (x.name === 'Sum' || x.name === 'Avg')) {
              // the group split in two (proof at `native`, compile.ts): SQLite's own sums and count of the rows whose value is an integer (a whole number, or a
              // Currency on the 4-decimal grid: its integer K = value * 10^4, summed as quotient and remainder by 10^6 so that no sum can raise), today's
              // accumulator (bc_agg_part, stepped by no row of an ordinary base) for the others, one bc_agg_fin call a group to merge them
              const c = nat.sql, cur = nat.as === 'currency', k = `CAST(round(${c} * 10000.0) AS INTEGER)`;
              const ok = cur ? `typeof(${c}) = 'real' AND abs(${c}) < 1e11 AND ${k} / 10000.0 = ${c}` : `typeof(${c}) = 'integer' AND ${c} BETWEEN -9007199254740991 AND 9007199254740991`;
              const [v, n] = cur ? [k, 1000000] : [c, 4294967296]; // the integer to add, and the divisor of its two partial sums (compile.ts, `native`)
              const f = `FILTER (WHERE ${ok})`;
              return `bc_agg_fin(${L()}, ${P(x.name)}, ${P(type)}, ${P(cur ? 4 : 0)}, ${P(n)}, count(${c}) ${f}, `
                + `bc_agg_part(${L()}, ${P(type)}, ${rawColumn(arg as { name: string })!}) FILTER (WHERE ${c} IS NOT NULL AND NOT (${ok})), `
                + `sum(${v} / ${n}) ${f}, sum(${v} % ${n}) ${f})`;
            }
            if (nat && nat.as !== 'int') {
              // Count of a Currency or Double column (proof at `native`): the group's BLOBs alone give bc_agg_Count's error, else SQLite's count
              const blob = `FILTER (WHERE typeof(${nat.sql}) = 'blob')`;
              return `CASE WHEN count(*) ${blob} > 0 THEN bc_agg_Count(${L()}, ${P(type)}, ${rawColumn(arg as { name: string })!}) ${blob} ELSE CAST(count(${nat.sql}) AS REAL) END`;
            }
            if (nat) return `CAST(${x.name.toLowerCase()}(${splice(nat)}) AS REAL)`;
            const [lp, tp] = [L(), P(type)]; // the parameters in the order of their ?
            // a plain column: the aggregate reads the stored value itself, as `bc_val(type, column)` would (see bc_agg_*)
            const raw = arg.k === 'id' || arg.k === 'subject' ? rawColumn(arg.k === 'id' ? arg : { name: ctx.subject ?? fail('unknownField') }) : null;
            if (raw) return `bc_agg_${x.name}(${lp}, ${tp}, ${raw})`;
            // a fused tree that does not call Rnd, Now...: the aggregate's step runs it (bc_aggx_, same value: see wire), one call a row instead of two
            const lean = !!at && at.type === 'number' && exactScale(at.type, at.props) === null;
            leanArg = lean;
            let v: string;
            try { v = val(arg); } finally { leanArg = false; }
            // a floating-point aggregate (no exact sum) reads plain numbers: a fused tree gives them without the Decimal text between the calls
            if (ctx.fusedAggregate !== false && v.startsWith('bc_fx(')) return `bc_aggx_${x.name}(${lp}, ${tp}, ${v.slice(6)}`;
            if (lean) v = v.replace(/^bc_fx(n?)\(/, 'bc_fx$1v(');
            return `bc_agg_${x.name}(${lp}, ${tp}, ${v})`;
          } finally { inAggregate = false; }
        }
        if (!Object.hasOwn(LIBRARY, x.name) && !DOMAIN_FUNCTIONS.has(x.name)) fail('badArgument');
        if (x.name === 'IIf' && x.args.length === 3) {
          // only the chosen branch, as the evaluator: bc_cond gives 1 or 0 (Null is false); NULL for a condition that is an
          // error or no truth value, whose error bc_fn_IIf gives again (the condition is computed twice in that case only)
          const [c, a, b] = x.args as [Expr, Expr, Expr];
          // a crosstab's heading test (crosstab.ts `native`): a whole-number column against a whole number, SQLite's own comparison
          if ((x as { native?: true }).native && c.k === 'bin' && c.op === '=' && c.l.k === 'id' && c.r.k === 'num') {
            const ref = ctx.ref?.(c.l);
            if (ref && ref.params.length === 0 && (ref.type === 'number' || ref.type === 'autoNumber')) return `CASE WHEN (${ref.sql}) = ${P(Number(c.r.v))} THEN ${val(a)} ELSE ${val(b)} END`;
          }
          return `CASE bc_cond(${L()}, ${val(c)}) WHEN 1 THEN ${val(a)} WHEN 0 THEN ${val(b)} ELSE bc_fn_IIf(${L()}, ${val(c)}, NULL, NULL) END`;
        }
        return `bc_fn_${x.name}(${[L(), ...x.args.map(val)].join(', ')})`;
      }
    }
  });

  const sql = val(e);
  const cost = height + subCost;
  if (enclosing) { enclosing.height = Math.max(enclosing.height, height); enclosing.cost = Math.max(enclosing.cost, cost); }
  else if (cost > MAX_DEPTH) tooComplex();
  return { sql, params };
}

const COMPARISONS = new Set<BinOp>(['=', '<>', '<', '<=', '>', '>=']);
/** An operand bc_cmp reads itself: `?, <value>` (its type, or NULL for an encoded value) for a column, a parameter or a text
 *  or number literal; null otherwise (compileValue then compiles it, with its errors). */
function simpleOperand(x: Expr, ctx: SqlCompileCtx): SqlFragment | null {
  if (x.k === 'str') return { sql: '?, ?', params: [null, x.v] };
  if (x.k === 'num') { const v = numLiteral(x.v); return v !== null && v.t === 'num' && v.d !== undefined ? null : { sql: '?, ?', params: [null, Number(x.v)] }; } // a Decimal literal goes through compileValue
  if (x.k === 'subject') {
    const f = ctx.subject === undefined ? undefined : ctx.fields.find((y) => sameName(y.name, ctx.subject!));
    return f ? { sql: `?, ${quoteIdent(f.name)}`, params: [f.type] } : null;
  }
  if (x.k !== 'id') return null;
  const ref = ctx.ref?.(x);
  if (ref) return { sql: `?, ${ref.sql}`, params: [ref.type, ...ref.params] };
  if (x.table !== undefined) return null;
  const f = ctx.fields.find((y) => sameName(y.name, x.name));
  return f ? { sql: `?, ${quoteIdent(f.name)}`, params: [f.type] } : null;
}

/** Expression -> condition SQLite paramétrée (1/0/NULL) : `bc_truth(compileValue)`, or `bc_cmp` for a comparison of two
 *  simple operands (one call a row instead of three). Mêmes erreurs que compileValue. */
export function compileSql(e: Expr, ctx: SqlCompileCtx, opts: SqlCompileOptions = {}): SqlFragment {
  if (e.k === 'bin' && COMPARISONS.has(e.op)) {
    const a = simpleOperand(e.l, ctx), b = simpleOperand(e.r, ctx);
    if (a && b) return { sql: `bc_cmp(?, ?, ?, ${a.sql}, ${b.sql})`, params: [opts.onError ?? 'null', ctx.locale, e.op, ...a.params, ...b.params] };
  }
  const v = compileValue(e, ctx);
  const fx = /^bc_fx(n?)\(/.exec(v.sql);
  if (fx) return { sql: `bc_fx${fx[1]}t(?, ${v.sql.slice(fx[0].length)}`, params: [opts.onError ?? 'null', ...v.params] };
  return { sql: `bc_truth(?, ?, ${v.sql})`, params: [opts.onError ?? 'null', ctx.locale, ...v.params] };
}

/** A value read back from an encoded column (A3: an action query's values); an encoded error throws its ExprRuntimeError. */
export const decodeValue = (x: SqlOut): Value => dec(x);
