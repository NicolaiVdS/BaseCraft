// ODBC generator of expressions, on postgres/sql-expr.ts's shape. Pure: no import of the helper. The bound tree becomes ODBC's
// canonical SQL (SQL-92 with the `{fn …}` and `{ts …}` escapes every driver translates) over a closed list of operators and
// functions with Access's semantics; a function the source's profile lacks, or one whose result would differ from Access's, refuses
// bc:serverFunction|<name>|odbc before a statement is sent (the query is then computed by BaseCraft over the rows it reads).
//
// Values: each one a `?` parameter, its type given (OdbcParam); in a select list (`inline`: Pervasive takes no parameter there) a
// literal. A whole number of the query's text (Left's count, Mid's start) is written as digits. Yes/No: a condition is a SQL
// condition, a Yes/No *value* -1/0, as Access. Text compares as Access does, without case: UCASE on both sides — unless the known
// value has no letter (the server's index stays usable; the result is the same).
import type { SqlValue } from '../../../shared/coerce';
import type { Expr, Value } from '../../../shared/expr/ast';
import type { FieldProps, FieldType } from '../../../shared/field-types';
import type { SelectQuery } from '../../../shared/query/ast';
import { fromSerial, LIBRARY, numLiteral, toSerial } from '../../../shared/expr/library';
import { encodable, upper } from './charset';
import { has, TSI, type OdbcFn, type OdbcProfile, type Tsi } from './dialects';

/** How a parameter is bound (driver.ts gives its SQL type and size): text in the profile's charset, a whole number, a double, an
 *  exact decimal, a timestamp `YYYY-MM-DD hh:mm:ss`. */
export type OdbcParamType = 'text' | 'int' | 'double' | 'decimal' | 'timestamp';
export interface OdbcParam { value: SqlValue; type: OdbcParamType }
export interface OdbcFrag { sql: string; params: OdbcParam[] } // params in the order of their `?`
export interface OdbcExprCtx {
  /** A column, already quoted (props: its field's, when it is one); a query parameter: sql `?`, its value in `params`, `param: true`. */
  resolve(e: Extract<Expr, { k: 'id' | 'member' }>): { sql: string; type: FieldType | null; params?: OdbcParam[]; param?: true; props?: FieldProps };
  subject?: { sql: string; type: FieldType }; // criteria mode
  typeOf(e: Expr): FieldType | null;
  subquery?(q: SelectQuery): OdbcFrag;
  now: Date;
  profile: OdbcProfile;
  /** Values as literals (a select list). */
  inline?: boolean;
}

const refuse = (name: string): never => { throw new Error(`bc:serverFunction|${name}|odbc`); };
const unsupported = (): never => { throw new Error('bc:serverNotSupported|other|odbc'); };

/** An identifier in the profile's quotes; without quotes only a plain name. */
export function odbcIdent(name: string, profile: OdbcProfile): string {
  const q = profile.quote;
  if (!q) return /^[A-Za-z_]\w*$/.test(name) ? name : unsupported();
  return `${q}${name.split(q).join(q + q)}${q}`;
}

// ---- Fragments: `atom` = needs no parentheses as an operand ----
type F = OdbcFrag & { atom?: boolean };
type Part = F | string; // a string part is generator text, never a value
function S(strs: TemplateStringsArray, ...xs: Part[]): F {
  const params: OdbcParam[] = [];
  let sql = strs[0]!;
  xs.forEach((x, i) => {
    if (typeof x === 'string') sql += x;
    else { sql += x.sql; params.push(...x.params); }
    sql += strs[i + 1]!;
  });
  return { sql, params };
}
const atom = (f: F): F => ({ ...f, atom: true });
const A = (strs: TemplateStringsArray, ...xs: Part[]): F => atom(S(strs, ...xs));
const ATOMIC = /^(?:(?:\w+\.)?(?:"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|\w+)|\?|\{fn [^{}]*\}|'(?:[^']|'')*'|\d+)$/;
const w = (x: F): F => (x.atom || ATOMIC.test(x.sql) ? x : A`(${x})`);
const join = (xs: F[], sep = ', '): F => xs.reduce<F>((acc, x, i) => (i ? S`${acc}${sep}${x}` : x), { sql: '', params: [] });
const raw = (sql: string): F => ({ sql, params: [], atom: true }); // generator constants only

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');
const intLiteral = (e: Expr): e is Extract<Expr, { k: 'num' }> => e.k === 'num' && /^\d{1,9}$/.test(e.v);
const TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/** A value as a SQL literal (the select list): a text the profile's charset cannot write, or holding NUL, is refused. */
function literal(v: SqlValue, type: OdbcParamType, profile: OdbcProfile): string {
  if (v === null) return 'NULL';
  switch (type) {
    case 'text': {
      const s = String(v);
      return s.includes('\u0000') || !encodable(s, profile.charset) ? unsupported() : `'${s.split("'").join("''")}'`;
    }
    case 'timestamp': return TIMESTAMP.test(String(v)) ? `{ts '${String(v)}'}` : unsupported();
    default: {
      const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : unsupported()) : String(v);
      if (!DECIMAL.test(s)) return unsupported(); // an exponent, NaN: computed by BaseCraft
      return s.startsWith('-') ? `(${s})` : s;
    }
  }
}

/** The `?` markers of `f` outside quoted text and literals, which must be as many as its parameters. */
export function odbcCheck(f: OdbcFrag): OdbcFrag {
  let n = 0;
  f.sql.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|`(?:[^`]|``)*`|\?/g, (m) => { if (m === '?') n++; return m; });
  if (n !== f.params.length) throw new Error(`odbcCheck: ${n} markers, ${f.params.length} parameters`);
  return { sql: f.sql, params: f.params };
}

// ---- Types ----
type Cls = 'text' | 'num' | 'date' | 'null';
const CLASS: Record<FieldType, Cls> = {
  shortText: 'text', longText: 'text', hyperlink: 'text', number: 'num', currency: 'num', autoNumber: 'num', yesNo: 'num', dateTime: 'date', attachment: 'num',
};
const TEXT: ReadonlySet<FieldType> = new Set(['shortText', 'longText', 'hyperlink']);
const COMPARE = new Set(['=', '<>', '<', '<=', '>', '>=']);
const WHOLE = new Set(['byte', 'integer', 'longInteger']);
/** The binding type of a value of `type` (a whole number's when the field says so). */
export const paramTypeOf = (type: FieldType | null | undefined, props?: Partial<FieldProps>): OdbcParamType => {
  switch (type) {
    case 'autoNumber': case 'yesNo': return 'int';
    case 'number': return WHOLE.has(props?.numberSize ?? 'longInteger') ? 'int' : props?.numberSize === 'decimal' ? 'decimal' : 'double';
    case 'currency': return 'decimal';
    case 'dateTime': return 'timestamp';
    default: return 'text';
  }
};

type Call = Extract<Expr, { k: 'call' }>;
type Gen = ReturnType<typeof generator>;

function generator(ctx: OdbcExprCtx) {
  const pr = ctx.profile;
  const cls = (e: Expr): Cls => (e.k === 'null' ? 'null' : CLASS[ctx.typeOf(e) ?? 'shortText']);
  /** A value: a `?` parameter, or a literal in a select list. */
  const p = (value: SqlValue, type: OdbcParamType): F => (ctx.inline ? raw(literal(value, type, pr)) : { sql: '?', params: [{ value, type }], atom: true });
  /** `{fn NAME(args)}` when the profile has it, else refused as `as`. */
  const fn = (name: OdbcFn, as: string, ...args: F[]): F => (has(pr, name) ? A`{fn ${name}(${join(args)})}` : refuse(as));
  const upperOf = (x: F, as: string): F => fn('UCASE', as, x);
  /** The one class of `es` (Null goes with any), else refused as `name`. */
  const common = (es: Expr[], name: string): Cls => {
    const cs = new Set(es.map(cls).filter((x) => x !== 'null'));
    return cs.size > 1 ? refuse(name) : ([...cs][0] ?? 'null');
  };
  const typed = (c: Cls, e: Expr, name: string): F => {
    const k = cls(e);
    if (k === 'null') return raw('NULL');
    return k === c ? val(e) : refuse(name);
  };
  const num = (e: Expr, name: string): F => typed('num', e, name);
  const txt = (e: Expr, name: string): F => typed('text', e, name);
  const dat = (e: Expr, name: string): F => typed('date', e, name);
  /** A whole number for sure: a literal, an AutoNumber, a field of a whole-number size. */
  const whole = (e: Expr): boolean => {
    if (intLiteral(e)) return true;
    const t = ctx.typeOf(e);
    if (t === 'autoNumber') return true;
    if (t !== 'number' || (e.k !== 'id' && e.k !== 'member')) return false;
    const r = ctx.resolve(e);
    return !r.param && WHOLE.has(r.props?.numberSize ?? '');
  };
  /** A whole-number argument: digits of the query's text, else a whole-number value (another number is refused: Access rounds it
   *  to even, which the server would not). */
  const int = (e: Expr, name: string): F => (intLiteral(e) ? raw(e.v) : e.k === 'un' && e.op === '-' && intLiteral(e.e) ? raw(`(-${e.e.v})`)
    : whole(e) ? num(e, name) : refuse(name));

  const ref = (r: { sql: string; type: FieldType | null; params?: OdbcParam[]; param?: true }): F => {
    if (ctx.inline && r.param && r.params?.length === 1) return raw(literal(r.params[0]!.value, r.params[0]!.type, pr));
    const x: F = { sql: r.sql, params: r.params ?? [] };
    return r.type === 'yesNo' ? A`CASE WHEN ${w(x)} IS NULL THEN NULL WHEN ${w(x)} <> 0 THEN -1 ELSE 0 END` : x;
  };
  /** The text value `e` holds when it is known now (a literal or a query parameter), else undefined. */
  const known = (e: Expr): string | null | undefined => {
    if (e.k === 'str') return e.v;
    if (e.k !== 'id' && e.k !== 'member') return undefined;
    const r = ctx.resolve(e);
    return r.param && r.params?.length === 1 ? (r.params[0]!.value === null ? null : String(r.params[0]!.value)) : undefined;
  };
  /** A known value without letters: case cannot change the comparison. */
  const caseless = (e: Expr): boolean => { const v = known(e); return v === null || (v !== undefined && v.toUpperCase() === v.toLowerCase()); };

  function isCond(e: Expr): boolean {
    switch (e.k) {
      case 'bin': return COMPARE.has(e.op) || e.op === 'And' || e.op === 'Or' || e.op === 'Xor';
      case 'un': return e.op === 'Not';
      case 'like': case 'between': case 'in': case 'inSub': case 'isnull': return true;
      case 'sub': return e.mode === 'exists';
      case 'call': return e.name === 'IsNull' || e.name === 'CBool';
      default: return false;
    }
  }

  /** Each operand of a text comparison, in capitals — but an equality (=, <>) of one column or expression with values known to
   *  have no letter compares as is: case cannot change it, and the server's index stays usable. An order (<, Between) always folds:
   *  `_` sorts between `A` and `a`. */
  const folded = (es: Expr[], c: Cls, name: string, equality = false): F[] => {
    if (c !== 'text') return es.map((x) => w(val(x)));
    const values = es.filter((x) => known(x) !== undefined);
    const fold = !equality || es.length - values.length !== 1 || !values.every(caseless);
    return es.map((x) => (fold ? upperOf(txt(x, name), name) : w(txt(x, name))));
  };
  /** x of `CDate(x)`, x a number: the serial of that date (Access keeps a date as its serial). */
  const serialOf = (e: Expr): Expr | undefined => (e.k === 'call' && e.name === 'CDate' && e.args.length === 1 && cls(e.args[0]!) === 'num' ? e.args[0] : undefined);
  /** A whole number known now (a literal or a parameter), as the date it is the serial of; else undefined. */
  const dayOf = (e: Expr): F | undefined => {
    const v = e.k === 'num' ? e.v : e.k === 'un' && e.op === '-' && e.e.k === 'num' ? `-${e.e.v}` : known(e);
    const n = v === undefined || v === null ? NaN : Number(v);
    return Number.isSafeInteger(n) && n >= -657434 && n < 2958466 ? p(fromSerial(n), 'timestamp') : undefined;
  };
  /** `e` computed now by BaseCraft's own library, when it reads no column, parameter or form and nothing in it or out of it is a text (the locale
   *  never meets it): CLng(Date()), DateSerial(2025, 7, 1). Undefined otherwise, Rnd, or an error (the front-end's, row by row, as before). */
  const now = (e: Expr): Value | undefined => {
    if (e.k === 'num') return numLiteral(e.v);
    if (e.k === 'date') return { t: 'date', v: toSerial(e.v) };
    if (e.k !== 'call' || e.name === 'Rnd' || !Object.hasOwn(LIBRARY, e.name)) return undefined;
    const args = e.args.map(now);
    if (!args.every((a) => a?.t === 'num' || a?.t === 'date')) return undefined;
    try {
      const r = LIBRARY[e.name]!(args as Value[], { field: () => { throw new Error('bc:invalidArgument'); }, now: () => ctx.now, locale: 'en-US' });
      return r?.t === 'num' && r.d === undefined && Number.isFinite(r.v) || r?.t === 'date' ? r : undefined;
    } catch { return undefined; }
  };
  const constant = (e: Expr): F | undefined => {
    const r = now(e);
    return r?.t === 'date' ? p(fromSerial(r.v), 'timestamp') : r?.t === 'num' ? p(r.v, Number.isInteger(r.v) && Math.abs(r.v) < 2 ** 31 ? 'int' : 'double') : undefined;
  };
  function compare(op: string, l: Expr, r: Expr): F {
    // a date and a number: Access compares the date's serial. CDate(x) of a number is x; a date with a whole number, that day
    const [cl, cr] = [cls(l), cls(r)];
    if ((cl === 'date' && cr === 'num') || (cl === 'num' && cr === 'date')) {
      const [d, n] = cl === 'date' ? [l, r] : [r, l];
      const x = serialOf(d);
      if (x) return cl === 'date' ? compare(op, x, n) : compare(op, n, x);
      const day = dayOf(n) ?? refuse(op);
      return cl === 'date' ? S`${dat(d, op)} ${op} ${day}` : S`${day} ${op} ${dat(d, op)}`;
    }
    const [a, b] = folded([l, r], common([l, r], op), op, op === '=' || op === '<>');
    return S`${a!} ${op} ${b!}`;
  }
  const sub = (q: SelectQuery): F => (ctx.subquery ?? unsupported)(q);

  function like(e: Extract<Expr, { k: 'like' }>): F {
    if (cls(e.e) !== 'text' && cls(e.e) !== 'null') refuse('Like');
    const value = known(e.pattern);
    if (value === undefined) return refuse('Like'); // a pattern computed per row: LIKE takes a literal or a parameter only (Pervasive)
    const pattern = value === null ? null : likePattern(value, pr);
    const plain = pattern === null || pattern.text.toUpperCase() === pattern.text.toLowerCase();
    const subject = plain ? w(val(e.e)) : upperOf(txt(e.e, 'Like'), 'Like');
    const m = S`${subject} LIKE ${p(pattern === null ? null : plain ? pattern.text : upper(pattern.text, pr.charset), 'text')}${pattern?.escaped ? " {escape '\\'}" : ''}`;
    return e.not ? S`NOT ${w(m)}` : m;
  }

  function cond(e: Expr): F {
    switch (e.k) {
      case 'bin':
        if (COMPARE.has(e.op)) return compare(e.op, e.l, e.r);
        if (e.op === 'And' || e.op === 'Or') return S`${w(cond(e.l))} ${e.op.toUpperCase()} ${w(cond(e.r))}`;
        if (e.op === 'Xor') { // no boolean values in SQL-92; Null when either side is, as Access
          const [a, b] = [w(cond(e.l)), w(cond(e.r))];
          return S`(${a} AND NOT ${b}) OR (NOT ${a} AND ${b})`;
        }
        break;
      case 'un': if (e.op === 'Not') return S`NOT ${w(cond(e.e))}`; break;
      case 'like': return like(e);
      case 'between': {
        const [x, lo, hi] = folded([e.e, e.lo, e.hi], common([e.e, e.lo, e.hi], 'Between'), 'Between');
        return S`${x!} ${e.not ? 'NOT ' : ''}BETWEEN ${lo!} AND ${hi!}`;
      }
      case 'in': { // as ORs of =: Pervasive takes no column or function in a value list, and compares its parameters there unpadded
        if (!e.list.length) return refuse('In');
        const m = join(e.list.map((x) => compare('=', e.e, x)), ' OR ');
        return e.not ? S`NOT (${m})` : e.list.length > 1 ? A`(${m})` : m;
      }
      case 'inSub': {
        const c = common([e.e, { k: 'sub', mode: 'scalar', q: e.q }], 'In');
        const v = odbcIdent('c0', pr);
        const list = c === 'text' ? S`SELECT ${upperOf(raw(`s.${v}`), 'In')} FROM (${sub(e.q)}) AS s` : sub(e.q);
        return S`${c === 'text' ? upperOf(txt(e.e, 'In'), 'In') : w(val(e.e))} ${e.not ? 'NOT ' : ''}IN (${list})`;
      }
      case 'isnull': return S`${w(val(e.e))} IS ${e.not ? 'NOT ' : ''}NULL`;
      case 'sub': if (e.mode === 'exists') return S`EXISTS (${sub(e.q)})`; break;
      case 'call':
        if (e.name === 'IsNull') return S`${w(val(e.args[0]!))} IS NULL`;
        if (e.name === 'CBool') return cond(e.args[0]!);
        break;
    }
    // a value as a condition: a number is true when not 0 (Yes/No values are -1/0); text and dates are refused
    const c = cls(e);
    return c === 'num' || c === 'null' ? S`${w(val(e))} <> 0` : refuse('CBool');
  }

  function arith(e: Extract<Expr, { k: 'bin' }>): F {
    const { op, l, r } = e;
    const cs = new Set([cls(l), cls(r)].filter((x) => x !== 'null'));
    const only = (c: Cls): boolean => [...cs].every((x) => x === c);
    if (op === '&') { // Null & "a" is "a"; a whole number as its digits
      const part = (x: Expr): F => (x.k === 'null' ? raw("''")
        : cls(x) === 'text' ? A`COALESCE(${val(x)}, '')` : whole(x) ? A`COALESCE(${fn('CONVERT', '&', val(x), raw('SQL_VARCHAR'))}, '')` : refuse('&'));
      return fn('CONCAT', '&', part(l), part(r));
    }
    if (op === '+' && cs.size && only('text')) return fn('CONCAT', '+', txt(l, op), txt(r, op));
    if ((op === '+' || op === '-') && cs.has('date')) {
      const [d, n] = cls(l) === 'date' && cls(r) !== 'date' ? [l, r] : op === '+' && cls(r) === 'date' && cls(l) !== 'date' ? [r, l] : refuse(op);
      if (!(TSI.SQL_TSI_DAY & pr.functions.add)) refuse(op);
      const k = int(n, op);
      return fn('TIMESTAMPADD', op, raw('SQL_TSI_DAY'), op === '-' ? A`-${w(k)}` : k, dat(d, op));
    }
    if (!only('num')) refuse(op);
    const [a, b] = [num(l, op), num(r, op)];
    switch (op) {
      case '/': return S`${fn('CONVERT', '/', a, raw('SQL_DOUBLE'))} / ${w(b)}`;
      case '^': return fn('POWER', '^', a, b);
      case '\\': return pr.intDivision && whole(l) && whole(r) ? A`(${w(a)} / ${w(b)})` : refuse('\\');
      case 'Mod': return whole(l) && whole(r) ? fn('MOD', 'Mod', a, b) : refuse('Mod');
      default: return S`${w(a)} ${op} ${w(b)}`; // + - *
    }
  }

  function val(e: Expr): F {
    if (isCond(e)) { const c = cond(e); return A`CASE WHEN ${c} THEN -1 WHEN NOT ${w(c)} THEN 0 END`; }
    switch (e.k) {
      case 'num': return /^\d{1,9}$/.test(e.v) ? raw(e.v) : p(e.v, 'decimal');
      case 'str': return p(e.v, 'text');
      case 'date': return p(e.v, 'timestamp');
      case 'bool': return raw(e.v ? '-1' : '0');
      case 'null': return raw('NULL');
      case 'id': case 'member': return ref(ctx.resolve(e));
      case 'subject': if (!ctx.subject) throw new Error('subject without criteria mode'); return ref(ctx.subject);
      case 'un': return cls(e.e) === 'date' ? refuse('-') : S`-${w(num(e.e, '-'))}`;
      case 'bin': return arith(e);
      case 'sub': return A`(${sub(e.q)})`;
      case 'call':
        try { return (CALLS[e.name] ?? (() => refuse(e.name)))(e, gen); } catch (x) { const k = constant(e); if (k) return k; throw x; }   // one the server lacks: computed here when it can be
      default: return refuse(e.k);
    }
  }

  const gen = { val, cond, common, num, txt, dat, int, whole, fn, p, cls, ctx };
  return gen;
}

// ---- Like: `*` `?` as `%` `_`; `#` and `[…]` have no SQL form ----
function likePattern(s: string, profile: OdbcProfile): { text: string; escaped: boolean } {
  let text = '';
  let escaped = false;
  for (const ch of s) {
    if (ch === '*') text += '%';
    else if (ch === '?') text += '_';
    else if (ch === '#' || ch === '[') return refuse('Like');
    else if (ch === '%' || ch === '_' || (ch === '\\' && profile.likeEscape)) {
      if (!profile.likeEscape) return refuse('Like'); // Pervasive: no ESCAPE, a literal % or _ cannot be said
      text += `\\${ch}`;
      escaped = true;
    } else text += ch;
  }
  return { text, escaped };
}

// ---- Functions ----
const intervalOf = (e: Expr | undefined): string => (e?.k === 'str' ? e.v.toLowerCase() : '');
const clock = (d: Date, date: boolean, time: boolean): string => `${date ? `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '1899-12-30'} `
  + `${time ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '00:00:00'}`;
const PARTS: Record<string, OdbcFn> = { yyyy: 'YEAR', q: 'QUARTER', m: 'MONTH', y: 'DAYOFYEAR', d: 'DAYOFMONTH', w: 'DAYOFWEEK', h: 'HOUR', n: 'MINUTE', s: 'SECOND' };
const ADD: Record<string, [Tsi, number]> = { yyyy: ['SQL_TSI_YEAR', 1], q: ['SQL_TSI_MONTH', 3], m: ['SQL_TSI_MONTH', 1], y: ['SQL_TSI_DAY', 1], d: ['SQL_TSI_DAY', 1],
  w: ['SQL_TSI_DAY', 1], ww: ['SQL_TSI_DAY', 7], h: ['SQL_TSI_HOUR', 1], n: ['SQL_TSI_MINUTE', 1], s: ['SQL_TSI_SECOND', 1] };
const DIFF: Record<string, Tsi> = { d: 'SQL_TSI_DAY', y: 'SQL_TSI_DAY', h: 'SQL_TSI_HOUR', n: 'SQL_TSI_MINUTE', s: 'SQL_TSI_SECOND' };

const CALLS: Record<string, (e: Call, g: Gen) => F> = {
  IIf: ({ args: [c, a, b] }, g) => {
    g.common([a!, b!], 'IIf');
    return A`CASE WHEN ${g.cond(c!)} THEN ${g.val(a!)} ELSE ${g.val(b!)} END`;
  },
  Nz: ({ args: [x, d] }, g) => {
    const k = g.common(d ? [x!, d] : [x!], 'Nz');
    if (d) return A`COALESCE(${g.val(x!)}, ${g.val(d)})`;
    return k === 'date' ? refuse('Nz') : A`COALESCE(${g.val(x!)}, ${raw(k === 'num' ? '0' : "''")})`;
  },
  Len: ({ args: [s] }, g) => g.fn('CHAR_LENGTH', 'Len', g.txt(s!, 'Len')), // LENGTH leaves out trailing blanks: Len counts them
  Left: ({ args: [s, n] }, g) => g.fn('LEFT', 'Left', g.txt(s!, 'Left'), g.int(n!, 'Left')),
  Right: ({ args: [s, n] }, g) => g.fn('RIGHT', 'Right', g.txt(s!, 'Right'), g.int(n!, 'Right')),
  Mid: ({ args: [s, a, n] }, g) => {
    const t = g.txt(s!, 'Mid');
    return g.fn('SUBSTRING', 'Mid', t, g.int(a!, 'Mid'), n ? g.int(n, 'Mid') : g.fn('CHAR_LENGTH', 'Mid', t));
  },
  Trim: ({ args: [s] }, g) => g.fn('LTRIM', 'Trim', g.fn('RTRIM', 'Trim', g.txt(s!, 'Trim'))),
  LTrim: ({ args: [s] }, g) => g.fn('LTRIM', 'LTrim', g.txt(s!, 'LTrim')),
  RTrim: ({ args: [s] }, g) => g.fn('RTRIM', 'RTrim', g.txt(s!, 'RTrim')),
  UCase: ({ args: [s] }, g) => g.fn('UCASE', 'UCase', g.txt(s!, 'UCase')),
  LCase: ({ args: [s] }, g) => g.fn('LCASE', 'LCase', g.txt(s!, 'LCase')),
  // without case, as the evaluator: InStr("", "") = 0, InStr("abc", "") = 1; a start position: computed by BaseCraft
  InStr: ({ args }, g) => {
    if (args.length !== 2) return refuse('InStr');
    const [s, f] = [g.txt(args[0]!, 'InStr'), g.txt(args[1]!, 'InStr')];
    const len = (x: F) => g.fn('CHAR_LENGTH', 'InStr', x);
    return A`CASE WHEN ${len(f)} = 0 THEN (CASE WHEN ${len(s)} = 0 THEN 0 ELSE 1 END) ELSE ${g.fn('LOCATE', 'InStr', g.fn('UCASE', 'InStr', f), g.fn('UCASE', 'InStr', s))} END`;
  },
  Replace: ({ args: [s, f, r] }, g) => g.fn('REPLACE', 'Replace', g.txt(s!, 'Replace'), g.txt(f!, 'Replace'), g.txt(r!, 'Replace')),
  Space: ({ args: [n] }, g) => g.fn('SPACE', 'Space', g.int(n!, 'Space')),
  Int: ({ args: [x] }, g) => g.fn('FLOOR', 'Int', g.num(x!, 'Int')),
  Fix: ({ args: [x] }, g) => g.fn('TRUNCATE', 'Fix', g.num(x!, 'Fix'), raw('0')),
  Abs: ({ args: [x] }, g) => g.fn('ABS', 'Abs', g.num(x!, 'Abs')),
  Sgn: ({ args: [x] }, g) => g.fn('SIGN', 'Sgn', g.num(x!, 'Sgn')),
  Sqr: ({ args: [x] }, g) => g.fn('SQRT', 'Sqr', g.num(x!, 'Sqr')),
  CDbl: ({ args: [x] }, g) => g.fn('CONVERT', 'CDbl', g.num(x!, 'CDbl'), raw('SQL_DOUBLE')),
  // a character's code: the source's own when it writes Windows-1252, as Access's Asc (BaseCraft's too)
  Asc: ({ args: [s] }, g) => (g.ctx.profile.charset === 'windows-1252' ? g.fn('ASCII', 'Asc', g.txt(s!, 'Asc')) : refuse('Asc')),
  Chr: ({ args: [n] }, g) => (g.ctx.profile.charset === 'windows-1252' ? g.fn('CHAR', 'Chr', g.int(n!, 'Chr')) : refuse('Chr')),
  Date: (_, g) => g.p(clock(g.ctx.now, true, false), 'timestamp'),
  Time: (_, g) => g.p(clock(g.ctx.now, false, true), 'timestamp'),
  Now: (_, g) => g.p(clock(g.ctx.now, true, true), 'timestamp'),
  ...Object.fromEntries(([['Year', 'YEAR'], ['Month', 'MONTH'], ['Day', 'DAYOFMONTH'], ['Hour', 'HOUR'], ['Minute', 'MINUTE'], ['Second', 'SECOND']] as const)
    .map(([name, f]) => [name, ({ args: [d] }: Call, g: Gen) => g.fn(f, name, g.dat(d!, name))])),
  Weekday: ({ args: [d, first] }, g) => {
    const f = first === undefined ? 1 : intLiteral(first) ? Number(first.v) || 1 : refuse('Weekday'); // 0 (vbUseSystem): Sunday
    if (f > 7) refuse('Weekday');
    const dow = g.fn('DAYOFWEEK', 'Weekday', g.dat(d!, 'Weekday')); // Sunday = 1
    return f === 1 ? dow : S`${g.fn('MOD', 'Weekday', S`${dow} + ${raw(String(7 - f))}`, raw('7'))} + 1`;
  },
  DatePart: ({ args: [iv, d, first] }, g) => {
    const i = intervalOf(iv);
    if (first !== undefined) return refuse('DatePart');
    const f = i === 'ww' && g.ctx.profile.name === 'pervasive' ? 'WEEK' : PARTS[i]; // WEEK as Access counts it: Pervasive's, probed
    return f ? g.fn(f, 'DatePart', g.dat(d!, 'DatePart')) : refuse('DatePart');
  },
  // a date as it is; a number as Access's serial, as fromSerial reads it: its whole days from 1899-12-30, the rest the time of day
  // (its absolute value: -1.25 is 1899-12-29 06:00) to the nearest second. A text is read by the PC's regional settings: refused.
  CDate: ({ args: [x] }, g) => {
    const k = g.cls(x!);
    if (k === 'null' || k === 'date') return g.val(x!);
    if (k !== 'num' || !(g.ctx.profile.functions.add & TSI.SQL_TSI_DAY)) return refuse('CDate');
    const base = g.p('1899-12-30 00:00:00', 'timestamp');
    if (g.whole(x!)) return g.fn('TIMESTAMPADD', 'CDate', raw('SQL_TSI_DAY'), g.val(x!), base);
    if (!(g.ctx.profile.functions.add & TSI.SQL_TSI_SECOND)) return refuse('CDate');
    const n = g.val(x!), day = g.fn('TRUNCATE', 'CDate', n, raw('0'));
    const int = (f: F) => g.fn('CONVERT', 'CDate', f, raw('SQL_INTEGER'));
    const sec = int(g.fn('FLOOR', 'CDate', S`${g.fn('ABS', 'CDate', S`${w(n)} - ${day}`)} * 86400 + 0.5`));
    return g.fn('TIMESTAMPADD', 'CDate', raw('SQL_TSI_SECOND'), sec, g.fn('TIMESTAMPADD', 'CDate', raw('SQL_TSI_DAY'), int(day), base));
  },
  DateAdd: ({ args: [iv, n, d] }, g) => {
    const a = ADD[intervalOf(iv)];
    if (!a) return refuse('DateAdd');
    let [unit, times] = a;
    if (unit === 'SQL_TSI_YEAR' && !(g.ctx.profile.functions.add & TSI.SQL_TSI_YEAR)) [unit, times] = ['SQL_TSI_MONTH', 12];
    if (!(g.ctx.profile.functions.add & TSI[unit])) return refuse('DateAdd');
    const k = g.int(n!, 'DateAdd');
    return g.fn('TIMESTAMPADD', 'DateAdd', raw(unit), times === 1 ? k : S`${w(k)} * ${raw(String(times))}`, g.dat(d!, 'DateAdd'));
  },
  DateDiff: ({ args: [iv, d1, d2, first] }, g) => {
    if (first !== undefined) return refuse('DateDiff');
    const i = intervalOf(iv), pr = g.ctx.profile;
    const [a, b] = [g.dat(d1!, 'DateDiff'), g.dat(d2!, 'DateDiff')];
    const part = (f: OdbcFn, x: F) => g.fn(f, 'DateDiff', x);
    switch (i) {
      case 'yyyy': return S`${part('YEAR', b)} - ${part('YEAR', a)}`;
      case 'q': return S`(${part('YEAR', b)} * 4 + ${part('QUARTER', b)}) - (${part('YEAR', a)} * 4 + ${part('QUARTER', a)})`;
      case 'm': return S`(${part('YEAR', b)} * 12 + ${part('MONTH', b)}) - (${part('YEAR', a)} * 12 + ${part('MONTH', a)})`;
      default: {
        const unit = DIFF[i];
        if (!unit || !(pr.functions.diff & TSI[unit])) return refuse('DateDiff');
        // days counted between midnights everywhere; hours and less only where the server counts boundaries crossed (Pervasive)
        if (unit === 'SQL_TSI_DAY' && !pr.diffBoundaries) {
          const day = (x: F) => g.fn('CONVERT', 'DateDiff', x, raw('SQL_DATE'));
          return g.fn('TIMESTAMPDIFF', 'DateDiff', raw(unit), day(a), day(b));
        }
        return unit === 'SQL_TSI_DAY' || pr.diffBoundaries ? g.fn('TIMESTAMPDIFF', 'DateDiff', raw(unit), a, b) : refuse('DateDiff');
      }
    }
  },
  // Aggregates (the binding has checked where they stand); Min and Max of text would take the server's order, not Access's
  Count: ({ args: [x] }, g) => (x!.k === 'star' ? raw('COUNT(*)') : A`COUNT(${g.val(x!)})`),
  Min: ({ args: [x] }, g) => (g.cls(x!) === 'text' ? refuse('Min') : A`MIN(${g.val(x!)})`),
  Max: ({ args: [x] }, g) => (g.cls(x!) === 'text' ? refuse('Max') : A`MAX(${g.val(x!)})`),
  Sum: ({ args: [x] }, g) => A`SUM(${g.num(x!, 'Sum')})`,
  // a whole number's average as a double (a server may average integers as an integer)
  Avg: ({ args: [x] }, g) => A`AVG(${g.whole(x!) ? g.fn('CONVERT', 'Avg', g.num(x!, 'Avg'), raw('SQL_DOUBLE')) : g.num(x!, 'Avg')})`,
};

/** The catalog functions this generator may send (each still subject to the source's profile), for docs/odbc.md. */
export const ODBC_FUNCTIONS: ReadonlySet<string> = new Set([...Object.keys(CALLS), 'IsNull', 'CBool']);

const plain = (f: F): OdbcFrag => ({ sql: f.sql, params: f.params });
/** A value; refusals: bc:serverFunction|<name>|odbc, bc:serverNotSupported|other|odbc. */
export function odbcValue(e: Expr, ctx: OdbcExprCtx): OdbcFrag { return plain(generator(ctx).val(e)); }
/** A condition (WHERE, ON, HAVING): Null and False exclude the row. */
export function odbcCondition(e: Expr, ctx: OdbcExprCtx): OdbcFrag { return plain(generator(ctx).cond(e)); }

export interface OdbcSortKey { x: OdbcFrag; d: 'ASC' | 'DESC' }
/** The ORDER BY keys of a value of type `type`, as Access sorts: `keys` — Null first ascending (a key before it when the source
 *  does not sort Null lowest), text in capitals (refused without UCASE), a Yes/No value as -1/0 so Yes sorts first; `exact`: the
 *  text itself, which only breaks the ties every key of an ORDER BY leaves (`ORDER BY Nom, id` orders "Dupont" and "dupont" by id). */
export function odbcSortKeys(x: OdbcFrag, type: FieldType, dir: 'asc' | 'desc', profile: OdbcProfile): { keys: OdbcSortKey[]; exact?: OdbcSortKey } {
  const d: OdbcSortKey['d'] = dir === 'asc' ? 'ASC' : 'DESC';
  const v: F = type === 'yesNo' ? A`CASE WHEN ${w(x)} IS NULL THEN NULL WHEN ${w(x)} <> 0 THEN -1 ELSE 0 END` : x;
  const nulls = profile.nullsLow ? [] : [{ x: plain(S`CASE WHEN ${w(v)} IS NULL THEN 0 ELSE 1 END`), d }];
  if (!TEXT.has(type)) return { keys: [...nulls, { x: plain(v), d }] };
  return { keys: [...nulls, { x: plain(has(profile, 'UCASE') ? A`{fn UCASE(${x})}` : refuse('ORDER BY')), d }], exact: { x: plain(x), d } };
}
/** One value's ORDER BY text (a page's sort). */
export function odbcOrderKeys(x: OdbcFrag, type: FieldType, dir: 'asc' | 'desc', profile: OdbcProfile): OdbcFrag {
  const { keys, exact } = odbcSortKeys(x, type, dir, profile);
  return plain(join([...keys, ...(exact ? [exact] : [])].map((k) => S`${k.x} ${k.d}`)));
}
