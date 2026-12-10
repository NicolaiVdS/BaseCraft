// Évaluateur asynchrone des expressions (sémantique d'Access). Module pur.
import { ExprRuntimeError, type BinOp, type Expr, type Value } from './ast';
import { AGGREGATES, DOMAIN_FUNCTIONS } from './catalog';
import { callDomain } from './domain';
import {
  bool, built, compareText, date, decValue, numKind, fail, fromSerial, infoOf, LIBRARY, likeMatch, num, numLiteral, str, toDate, toLong, toNum, toSerial, toText, truthyIIf, truthyLogic,
} from './library';
import type { CellInput, SqlValue } from '../coerce';
import { sameName, type FieldDef } from '../field-types';
import { parseDateTime, roundDecimalString, type LocaleInfo } from '../locale-format';
import { toDecimal } from '../coerce';
const POINT_INFO: LocaleInfo = { locale: 'en-US', decimalSep: '.', groupSep: '', dateOrder: 'MDY', dateSep: '/' };
import { parseCanonical } from './parser';
import { decAdd, decCompare, decFastCompare, decFastOp, decDiv, decFromDouble, decMul, decNeg, decOf, decSub, type Dec } from './decimal';

export { truthy } from './library';

/** `field(name, table)`: `table` is set for a qualified reference `[T].[F]` (A3). */
/** `member(path)`: a member reference `[TempVars]![x]`… (absent, or throws: unknownField). */
export interface EvalEnv {
  field(name: string, table?: string): Value | Promise<Value>; subject?: Value; now(): Date; locale: string; lang?: 'fr' | 'en';
  member?(path: string[]): Value | Promise<Value>;
  /** D3: a function the library does not have is a Python function of a module (absent: badArgument). */
  callUser?(name: string, args: Value[]): Promise<Value>;
}

/** `field` d'un environnement sur un objet : nom résolu comme Access (casse ignorée), champ inconnu -> unknownField. */
export function recordFields(values: Record<string, Value>): (name: string) => Value {
  return (name) => {
    const key = Object.keys(values).find((k) => sameName(k, name));
    return key === undefined ? fail('unknownField') : values[key];
  };
}

const tri = (b: boolean | null): Value => (b === null ? null : bool(b));

/** Names Access reads without brackets when no field has them: the constants Yes, No, On, Off and the functions Date, Now, Time, Rnd, Timer. */
export const NAMES: Record<string, (env: EvalEnv) => Value> = {
  yes: () => bool(true), on: () => bool(true), no: () => bool(false), off: () => bool(false),
  date: (env) => LIBRARY.Date!([], env), now: (env) => LIBRARY.Now!([], env), time: (env) => LIBRARY.Time!([], env),
  rnd: (env) => LIBRARY.Rnd!([], env), timer: (env) => LIBRARY.Timer!([], env),
};

function checked(n: number): number {
  if (Number.isNaN(n)) fail('badArgument');
  return Number.isFinite(n) ? n : fail('overflow');
}

/** The exact value of a number when it takes part in Decimal arithmetic: a Decimal itself, an integer, or (a Double meeting a
 *  Decimal) the double rounded to 15 digits, as Access converts it. Null beyond Decimal. */
export function asDec(v: { v: number; d?: string }): Dec | null {
  return v.d !== undefined ? decOf(v.d) : decFromDouble(v.v);
}

/** -1, 0, 1, ou null si un opérande est Null. Texte avec compareText ; une date se compare par son numéro de série. */
export function compare(a: Value, b: Value, info: LocaleInfo): number | null {
  if (a === null || b === null) return null;
  // Empty vaut "" face à un texte, 0 sinon.
  if (a.t === 'empty') a = b.t === 'str' ? str('') : num(0);
  if (b.t === 'empty') b = a.t === 'str' ? str('') : num(0);
  if (a.t === 'str' && b.t === 'str') return compareText(a.v, b.v);
  if (a.t === 'num' && b.t === 'num' && (a.k === 'sng' || b.k === 'sng') && a.k !== 'dbl' && b.k !== 'dbl') return Math.sign(Math.fround(a.v) - Math.fround(b.v)); // a Single is compared as a Single
  if (a.t === 'num' && b.t === 'num' && (a.d !== undefined || b.d !== undefined)) { // a Decimal against a number: exact, the Double rounded to 15 digits
    const fast = decFastCompare(a, b);
    if (fast !== null) return fast;
    const [x, y] = [asDec(a), asDec(b)];
    const unsafe = [a, b].some((v) => v.d === undefined && Math.abs(v.v) >= 2 ** 53); // a double that big is no exact whole number
    if (x && y && !unsafe) return decCompare(x, y);
  }
  let [x, y] = a.t === 'date' || b.t === 'date' ? [toDate(a, info), toDate(b, info)] : [toNum(a, info), toNum(b, info)];
  if ((a.t === 'num' && a.k === 'sng') || (b.t === 'num' && b.k === 'sng')) [x, y] = [Math.fround(x), Math.fround(y)]; // a Single is compared as a Single
  return x < y ? -1 : x > y ? 1 : 0;
}

const TESTS: Partial<Record<BinOp, (c: number) => boolean>> = {
  '=': (c) => c === 0, '<>': (c) => c !== 0, '<': (c) => c < 0, '<=': (c) => c <= 0, '>': (c) => c > 0, '>=': (c) => c >= 0,
};

/** A result rounded to 4 decimals, half away from zero on its shortest text; the common case (no tie in sight) without building texts. */
function toCurrency(r: number): number {
  const x = r * 10000, k = Math.round(x);
  if (Math.abs(x) < 1e9 && Math.abs(x - k) < 0.499999) return k / 10000;
  return Number(roundDecimalString(toDecimal(r, POINT_INFO) ?? String(r), 4));
}
/** The result of + - * on two numbers with the type Access gives it: Double with a Double, Single with two Singles, Currency (rounded to 4 decimals)
 *  with a Currency and a whole number, Integer with two Integers, a Long unless it overflows. */
function typedResult(op: '+' | '-' | '*', r: number, l: V, rr: V): Value {
  // measured on the engine (every pair of Long/Integer/Byte, Single, Double, Currency, Decimal): a Single or a Double gives a
  // Double, except that a Currency beside them stays a Currency in + and -; in * a Currency keeps its type with a Currency or a
  // whole number only; Integer and Byte arithmetic gives a Long
  const [a, b] = [l.t === 'num' ? numKind(l) : 'long', rr.t === 'num' ? numKind(rr) : 'long'];
  const whole = (k: string): boolean => k === 'long' || k === 'int';
  const cur = op === '*' ? (a === 'cur' && (b === 'cur' || whole(b))) || (b === 'cur' && whole(a)) : (a === 'cur' || b === 'cur') && a !== 'dec' && b !== 'dec';
  if (cur) return num(toCurrency(r), 'cur');
  if (a === 'sng' && b === 'sng') return num(Math.fround(r), 'sng'); // Single and Single stay Single
  if (a === 'int' && b === 'int') return num(r, 'int');
  if (!whole(a) || !whole(b)) return num(r, 'dbl');
  return Math.abs(r) > 2147483647 ? num(r, 'dbl') : num(r);
}
type V = Exclude<Value, null>;
/** Whether an operation with a Decimal stays Decimal (exact): with a Decimal or a whole number, and a Currency in + and -; a Single, a Double,
 *  and a Currency in * and /, make it a Double computed as such (measured). */
function exactWith(op: string, a: string, b: string): boolean {
  const ok = (k: string): boolean => k === 'dec' || k === 'long' || k === 'int' || k === 'dbl' /* rounded to 15 digits: 0.1+0.2 = 0.3 */ || (k === 'cur' && (op === '+' || op === '-'));
  return ok(a) && ok(b);
}
export function binary(op: BinOp, l: Value, r: Value, info: LocaleInfo): Value {
  if (op === '&') return l === null && r === null ? null : built((l === null ? '' : toText(l, info)) + (r === null ? '' : toText(r, info)));
  if (op === 'And' || op === 'Or' || op === 'Xor' || op === 'Eqv' || op === 'Imp') {
    const [a, b] = [truthyLogic(l, info), truthyLogic(r, info)];
    if (op === 'Xor') return a === null || b === null ? null : bool(a !== b);
    if (op === 'Eqv') return a === null || b === null ? null : bool(a === b);
    if (op === 'Imp') return a === false || b === true ? bool(true) : a === null || b === null ? null : bool(false); // False Imp x and x Imp True are True; a Null otherwise
    const decisive = op === 'Or'; // Null And False = False ; Null Or True = True
    return a === decisive || b === decisive ? bool(decisive) : a === null || b === null ? null : bool(!decisive);
  }
  const test = TESTS[op];
  if (test) { const c = compare(l, r, info); return c === null ? null : bool(test(c)); }

  if (l === null || r === null) return null;
  if (op === '+' && l.t === 'str' && r.t === 'str') return built(l.v + r.v);
  // A Decimal on either side makes the operation a Decimal one (a Double is rounded to 15 digits first): 0.1+0.2 is exactly 0.3.
  if (l.t === 'num' && r.t === 'num' && (l.d !== undefined || r.d !== undefined) && (op === '+' || op === '-' || op === '*' || op === '/') && exactWith(op, numKind(l), numKind(r))) {
    if (op !== '/') { const f = decFastOp(op, l, r); if (f) return { t: 'num', v: f.v, d: f.d }; }
    const [a, b] = [asDec(l), asDec(r)];
    if (a && b) {
      if (op === '/' && b.n === 0n) fail('divByZero');
      const z = op === '+' ? decAdd(a, b) : op === '-' ? decSub(a, b) : op === '*' ? decMul(a, b) : decDiv(a, b);
      return z ? decValue(z) : fail('overflow');
    }
  }
  const [x, y] = [toNum(l, info), toNum(r, info)];
  // a Date and a Decimal (D+0.5) make a number, not a date
  const dates = (l.t === 'date' && !(r.t === 'num' && r.d !== undefined) ? 1 : 0) + (r.t === 'date' && !(l.t === 'num' && l.d !== undefined) ? 1 : 0);
  switch (op) {
    case '+': return dates ? date(checked(x + y)) : typedResult('+', checked(x + y), l, r);
    case '-': return dates === 1 ? date(checked(x - y)) : dates ? num(checked(x - y)) : typedResult('-', checked(x - y), l, r); // date - date = days
    case '*': return typedResult('*', checked(x * y), l, r);
    case '/': return y === 0 ? fail('divByZero') : num(checked(x / y), 'dbl');
    case '^': return num(checked(x ** y), 'dbl');
    default: { // '\' et 'Mod' : opérandes convertis en entiers longs (arrondi bancaire, dépassement hors ±2^31)
      const [a, b] = [toLong(x), toLong(y)];
      if (b === 0) fail('divByZero');
      return num(op === 'Mod' ? a % b : Math.trunc(a / b));
    }
  }
}

// Opérations synchrones sur des valeurs déjà calculées, partagées avec les fonctions SQLite (sql.ts).

export function unary(op: '-' | 'Not', v: Value, info: LocaleInfo): Value {
  if (op === 'Not') { const b = truthyLogic(v, info); return b === null ? null : bool(!b); }
  if (v !== null && v.t === 'num' && v.d !== undefined) { const d = decOf(v.d); if (d) return decValue(decNeg(d)); }
  if (v !== null && v.t === 'num') return num(-v.v, v.k);
  return v === null ? null : (v.t === 'date' ? date : num)(-toNum(v, info));
}

export function like(v: Value, p: Value, not: boolean, info: LocaleInfo): Value {
  return v === null || p === null ? null : bool(likeMatch(toText(v, info), toText(p, info)) !== not);
}

/** Between: the bounds in either order (5 Between 10 And 1 is True, as in Access), and a Null anywhere makes the answer Null. */
export function between(v: Value, lo: Value, hi: Value, not: boolean, info: LocaleInfo): Value {
  const [a, b] = [compare(v, lo, info), compare(v, hi, info)];
  if (a === null || b === null || compare(lo, hi, info) === null) return null;
  const swapped = (compare(lo, hi, info) as number) > 0;
  const inside = swapped ? a <= 0 && b >= 0 : a >= 0 && b <= 0;
  return bool(inside !== not);
}

/** An error in the right operand of And, Or, Xor, Eqv, Imp is a Null, as the engine does: True Or 1/0 is True. An error on the left, or anywhere else, stays an error. */
export const nullOnArithmetic = (e: unknown): null => {
  if (e instanceof ExprRuntimeError && (e.code === 'divByZero' || e.code === 'overflow' || e.code === 'typeMismatch' || e.code === 'badArgument')) return null;
  throw e;
};
const LENIENT = new Set<string>(['And', 'Or', 'Xor', 'Eqv', 'Imp']);

export async function evaluate(e: Expr, env: EvalEnv): Promise<Value> {
  const ev = (x: Expr): Promise<Value> => evaluate(x, env);
  const info = infoOf(env.locale);
  switch (e.k) {
    case 'num': return numLiteral(e.v);
    case 'str': return str(e.v);
    case 'date': return date(toSerial(e.v));
    case 'bool': return bool(e.v);
    case 'null': return null;
    case 'id': {
      if (e.table === undefined && Object.hasOwn(NAMES, e.name.toLowerCase())) { // Yes, No, On, Off, Date, Now, Time, Rnd: a field of that name wins
        try { return await env.field(e.name, e.table); } catch (x) { if (!(x instanceof ExprRuntimeError && x.code === 'unknownField')) throw x; }
        return NAMES[e.name.toLowerCase()]!(env);
      }
      return env.field(e.name, e.table);
    }
    case 'subject': return env.subject === undefined ? fail('unknownField') : env.subject;
    case 'member': return env.member ? env.member(e.path) : fail('unknownField');
    case 'un': return unary(e.op, await ev(e.e), info);
    case 'bin': {
      // a comparison with the True or False keyword asks whether the other side is true or false
      if ((e.op === '=' || e.op === '<>') && (e.l.k === 'bool' || e.r.k === 'bool')) {
        const [a, b] = [truthyLogic(await ev(e.l), info), truthyLogic(await ev(e.r), info)];
        return a === null || b === null ? null : bool((a === b) === (e.op === '='));
      }
      // an arithmetic error in an operand of And, Or, Xor, Eqv, Imp is Null: 1<2 Or 1/0=1 is True
      if (LENIENT.has(e.op)) return binary(e.op, await ev(e.l), await ev(e.r).catch(nullOnArithmetic), info); // only the right operand: an error on the left is the result
      return binary(e.op, await ev(e.l), await ev(e.r), info);
    }
    case 'like': return like(await ev(e.e), await ev(e.pattern), e.not, info);
    case 'between': return between(await ev(e.e), await ev(e.lo), await ev(e.hi), e.not, info);
    case 'in': {
      const v = await ev(e.e);
      if (v === null) return null;
      let r = false; // a Null in the list is no match: 3 In (1, Null) is False
      for (const item of e.list) {
        if (compare(v, await ev(item), info) === 0) { r = true; break; }
      }
      return bool(r !== e.not);
    }
    case 'isnull': return bool((await ev(e.e) === null) !== e.not);
    case 'star': return fail('aggregateContext');
    case 'sub': case 'inSub': return fail('badArgument'); // only SQL runs a subquery (A3)
    case 'call': {
      if (AGGREGATES.has(e.name)) fail('aggregateContext'); // A3 and A5 evaluate them over a group's rows
      // IIf: only the chosen branch, as Access queries and controls (VBA's IIf evaluates both); a Null condition is false
      if (e.name === 'IIf' && e.args.length === 3) return truthyIIf(await ev(e.args[0]!), infoOf(env.locale)) ? ev(e.args[1]!) : ev(e.args[2]!);
      const args: Value[] = [];
      for (const a of e.args) args.push(await ev(a));
      if (DOMAIN_FUNCTIONS.has(e.name)) return callDomain(e.name, args, env);
      const fn = LIBRARY[e.name];
      if (fn && Object.hasOwn(LIBRARY, e.name)) return fn(args, env);
      return env.callUser ? env.callUser(e.name, args) : fail('badArgument');
    }
  }
}

const POINT: LocaleInfo = { locale: 'en-US', decimalSep: '.', groupSep: '', dateOrder: 'MDY', dateSep: '/' };

/** Valeur stockée -> Value. Une valeur mal formée (texte dans une colonne numérique…) reste du texte, jamais num(NaN).
 *  Un entier au-delà de 2^53 (bigint) est lu au double le plus proche ; un BLOB, écrit par un outil externe, est une erreur. */
export function fromStored(field: FieldDef, v: SqlValue | bigint | Uint8Array): Value {
  if (v === null) return null;
  if (typeof v === 'object') return fail('typeMismatch');
  const type = field.props.type;
  if (type === 'shortText' || type === 'longText' || type === 'hyperlink') return str(String(v));
  if (type === 'dateTime') {
    const iso = parseDateTime(String(v), POINT); // forme stockée ; une date ISO sans heure est aussi acceptée
    return iso === null ? str(String(v)) : date(toSerial(iso));
  }
  if (type === 'number' && field.props.numberSize === 'decimal' && typeof v === 'string') { const d = decOf(v.trim()); if (d) return decValue(d); } // a Decimal field: exact
  const n = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : v.trim() === '' ? NaN : Number(v);
  if (!Number.isFinite(n)) return str(String(v));
  if (type === 'yesNo') return bool(n !== 0);
  const size = field.props.numberSize;
  return num(n, type === 'currency' ? 'cur' : type === 'number' ? (size === 'integer' ? 'int' : size === 'single' ? 'sng' : size === 'double' ? 'dbl' : undefined) : undefined); // autoNumber, number, currency
}

/** Valeur à passer à `coerce`. Un texte est transmis tel quel : coerce le lit selon la région et signale l'erreur du champ. */
export function toStored(field: FieldDef, v: Value, info: LocaleInfo): CellInput {
  if (v === null) return null;
  const type = field.props.type;
  if (type === 'shortText' || type === 'longText' || type === 'hyperlink') return toText(v, info);
  if (v.t === 'empty') return null;
  if (v.t === 'str') return v.v;
  if (v.t === 'bool') return type === 'yesNo' || type === 'dateTime' ? v.v : v.v ? -1 : 0;
  if (v.t === 'num' && v.d !== undefined && type === 'number') return v.d.replace('.', info.decimalSep); // a Decimal keeps every digit
  if (type === 'dateTime') return fromSerial(v.v);
  return type === 'yesNo' ? v.v !== 0 : v.v;
}

/** Valeur par défaut d'un champ (expression canonique sans champ), prête pour `coerce` ; les erreurs d'analyse ou de calcul
 *  sont levées. Partagée par la couche d'écriture et la ligne d'ajout de la feuille de données. */
export async function defaultInput(field: FieldDef, info: LocaleInfo, now: () => Date): Promise<CellInput> {
  const e = parseCanonical(field.props.defaultValue ?? '');
  return toStored(field, await evaluate(e, { field: () => fail('unknownField'), now, locale: info.locale }), info);
}
