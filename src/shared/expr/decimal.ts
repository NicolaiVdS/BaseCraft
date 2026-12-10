// Access's Decimal type: an integer of at most 96 bits over a power of ten (scale 0 to 28), exact. Literals with a decimal
// point (and integers beyond Long) are Decimals in Access's expression service, so 0.1+0.2 is exactly 0.3 and
// Int(19.99*100) is 1999. Module pur.
import { trimEndOf } from '../trim-end';

export interface Dec { n: bigint; s: number }
const LIMIT = 1n << 96n; // |n| < 2^96
const MAX_SCALE = 28;
const pow10 = (k: number): bigint => 10n ** BigInt(k);
const abs = (n: bigint): bigint => (n < 0n ? -n : n);

/** The exact value of a canonical decimal text ('-12.50', '0.001', '5'); null when unreadable or beyond Decimal. `strict` (a literal): a
 *  text that does not fit exactly (more than 28 decimals, more than 96 bits) is no Decimal, Access reads it as a Double. */
export function decOf(text: string, strict = false): Dec | null {
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!m) return null;
  const frac = trimEndOf(m[3] ?? '', '0');
  const d = { n: BigInt(`${m[1]}${m[2]}${frac}`), s: frac.length };
  if (strict && (d.s > MAX_SCALE || abs(d.n) >= LIMIT)) return null;
  return fit(d);
}

/** Brings a value into the Decimal range, dropping the last digits (rounded half away from zero) while it is too large or too fine. */
function fit(d: Dec): Dec | null {
  let { n, s } = d;
  while (s > 0 && (s > MAX_SCALE || abs(n) >= LIMIT)) { n = divRound(n, 10n); s--; }
  if (abs(n) >= LIMIT) return null;
  while (s > 0 && n % 10n === 0n) { n /= 10n; s--; }
  return { n, s };
}
/** a / b rounded half away from zero. */
function divRound(a: bigint, b: bigint): bigint {
  const q = a / b, r = a % b;
  return abs(r) * 2n >= abs(b) ? q + (a < 0n !== b < 0n ? -1n : 1n) : q;
}

/** CDec of a Double: 15 significant digits, as VarDecFromR8. Null beyond Decimal. */
export function decFromDouble(x: number): Dec | null {
  if (!Number.isFinite(x)) return null;
  if (Number.isInteger(x) && Math.abs(x) <= Number.MAX_SAFE_INTEGER) return { n: BigInt(x), s: 0 };
  const fixed = x.toPrecision(15); // 15 significant digits, in plain form unless the number is very large or small
  if (!fixed.includes('e')) return decOf(fixed);
  const t = x.toExponential(14); // 1.23456789012346e+17 (15 significant digits)
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(t);
  const [sign, d1, rest = '', exp] = m ? [m[1], m[2], m[3], Number(m[4])] : [x < 0 ? '-' : '', '', '', 0];
  if (!m) return decOf(t);
  const digits = d1 + rest;
  const point = 1 + exp; // digits before the point
  const text = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return decOf(`${sign}${text}`);
}

export function decString(d: Dec): string {
  const neg = d.n < 0n;
  const digits = abs(d.n).toString().padStart(d.s + 1, '0');
  const body = d.s ? `${digits.slice(0, -d.s)}.${digits.slice(-d.s)}` : digits;
  return neg ? `-${body}` : body;
}
export const decNumber = (d: Dec): number => Number(decString(d));

const align = (a: Dec, b: Dec): [bigint, bigint, number] => {
  const s = Math.max(a.s, b.s);
  return [a.n * pow10(s - a.s), b.n * pow10(s - b.s), s];
};
export const decAdd = (a: Dec, b: Dec): Dec | null => { const [x, y, s] = align(a, b); return fit({ n: x + y, s }); };
export const decSub = (a: Dec, b: Dec): Dec | null => { const [x, y, s] = align(a, b); return fit({ n: x - y, s }); };
export const decMul = (a: Dec, b: Dec): Dec | null => fit({ n: a.n * b.n, s: a.s + b.s });
export const decNeg = (a: Dec): Dec => ({ n: -a.n, s: a.s });
/** a / b with as many digits as fit in 96 bits (at most 28 decimals); null for b = 0. */
export function decDiv(a: Dec, b: Dec): Dec | null {
  if (b.n === 0n) return null;
  if (a.n === 0n) return { n: 0n, s: 0 };
  for (let t = MAX_SCALE; t >= 0; t--) {
    // quotient with t decimals: a.n / 10^a.s / (b.n / 10^b.s) * 10^t
    const shift = t + b.s - a.s;
    const num = shift >= 0 ? a.n * pow10(shift) : a.n, den = shift >= 0 ? b.n : b.n * pow10(-shift);
    const q = divRound(num, den);
    if (abs(q) < LIMIT) return fit({ n: q, s: t });
  }
  return null;
}
export function decCompare(a: Dec, b: Dec): number {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}
/** Rounded half to even to `digits` decimals (Round); digits may exceed the scale. */
export function decRound(a: Dec, digits: number): Dec {
  if (digits >= a.s) return a;
  const k = pow10(a.s - digits);
  let q = a.n / k;
  const r = abs(a.n % k), twice = r * 2n;
  if (twice > k || (twice === k && q % 2n !== 0n)) q += a.n < 0n ? -1n : 1n;
  return fit({ n: q, s: digits }) as Dec;
}
/** Int (floor) and Fix (toward zero) to an integer. */
export function decFloor(a: Dec): Dec {
  if (a.s === 0) return a;
  const k = pow10(a.s);
  let q = a.n / k;
  if (a.n < 0n && a.n % k !== 0n) q -= 1n;
  return { n: q, s: 0 };
}
export const decTrunc = (a: Dec): Dec => (a.s === 0 ? a : { n: a.n / pow10(a.s), s: 0 });

// Fast path of + - * on values small enough for exact Number arithmetic (at most 15 digits, results below 2^53): most columns
// and literals. Same results as the bigint code, without the allocations. Null when a value or the result is too large: the
// caller then uses decAdd & co.
const P10 = Array.from({ length: 31 }, (_, i) => Number(`1e${i}`));
/** [digits as a whole number, scale] of a canonical decimal text, null beyond 15 digits. */
function smallOf(text: string): [number, number] | null {
  const p = text.indexOf('.');
  if (p < 0) return text.length > 15 ? null : [Number(text), 0];
  if (text.length > (text.charCodeAt(0) === 45 ? 17 : 16)) return null;
  return [Number(text.slice(0, p) + text.slice(p + 1)), text.length - p - 1];
}
/** The value's exact text as a Decimal takes part in arithmetic: its own, or the double rounded to 15 digits; null when it needs the bigint code. */
function fastText(v: { v: number; d?: string }): string | null {
  if (v.d !== undefined) return v.d;
  const x = v.v;
  if (Number.isInteger(x)) return Math.abs(x) <= 999999999999999 ? String(x) : null;
  if (!Number.isFinite(x)) return null;
  let t = x.toPrecision(15);
  if (t.includes('e')) return null;
  let e = t.length;
  while (t.charCodeAt(e - 1) === 48) e--; // the fraction's trailing zeros (a double has a point here)
  if (t.charCodeAt(e - 1) === 46) e--;
  return t.slice(0, e);
}
export function decFastOp(op: '+' | '-' | '*', l: { v: number; d?: string }, r: { v: number; d?: string }): { v: number; d: string } | null {
  const [ta, tb] = [fastText(l), fastText(r)];
  if (ta === null || tb === null) return null;
  const [a, b] = [smallOf(ta), smallOf(tb)];
  if (!a || !b) return null;
  let n: number, s: number;
  if (op === '*') { n = a[0] * b[0]; s = a[1] + b[1]; }
  else {
    s = Math.max(a[1], b[1]);
    const [x, y] = [a[0] * P10[s - a[1]], b[0] * P10[s - b[1]]];
    if (Math.abs(x) > Number.MAX_SAFE_INTEGER || Math.abs(y) > Number.MAX_SAFE_INTEGER) return null;
    n = op === '+' ? x + y : x - y;
  }
  if (Math.abs(n) > Number.MAX_SAFE_INTEGER || s > 28) return null;
  while (s > 0 && n % 10 === 0) { n /= 10; s--; }
  let text = String(Math.abs(n));
  if (s > 0) { text = text.padStart(s + 1, '0'); text = `${text.slice(0, -s)}.${text.slice(-s)}`; }
  if (n < 0) text = `-${text}`;
  return { v: Number(text) + 0, d: text };
}
/** Magnitude order of two canonical decimal texts without sign (no leading zeros, none trailing after the point). */
function cmpMagnitude(a: string, b: string): number {
  const [pa, pb] = [a.indexOf('.'), b.indexOf('.')];
  const [ia, ib] = [pa < 0 ? a : a.slice(0, pa), pb < 0 ? b : b.slice(0, pb)];
  if (ia.length !== ib.length) return ia.length < ib.length ? -1 : 1;
  if (ia !== ib) return ia < ib ? -1 : 1;
  const [fa, fb] = [pa < 0 ? '' : a.slice(pa + 1), pb < 0 ? '' : b.slice(pb + 1)];
  const n = Math.max(fa.length, fb.length);
  const [ga, gb] = [fa.padEnd(n, '0'), fb.padEnd(n, '0')];
  return ga < gb ? -1 : ga > gb ? 1 : 0;
}
/** Comparison of two values as Decimals (a Double rounded to 15 digits) without bigint; null when a value is beyond 15 digits as a Double. */
export function decFastCompare(l: { v: number; d?: string }, r: { v: number; d?: string }): number | null {
  const [ta, tb] = [fastText(l), fastText(r)];
  if (ta === null || tb === null) return null;
  const [na, nb] = [ta.charCodeAt(0) === 45, tb.charCodeAt(0) === 45];
  if (na !== nb) return na ? -1 : 1;
  const c = cmpMagnitude(na ? ta.slice(1) : ta, nb ? tb.slice(1) : tb);
  return na ? -c : c;
}
