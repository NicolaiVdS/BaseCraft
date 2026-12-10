// Bibliothèque de fonctions des expressions, avec la sémantique d'Access. Module pur : chaque fonction ne dépend que de
// ses arguments et de `env`, si bien que la même bibliothèque sert aussi de fonctions SQLite.
import { engineKey } from '../text-equality';
import { ExprRuntimeError, type ExprRuntimeErrorCode, type NumKind, type Value } from './ast';
import { KEYWORDS } from './catalog';
import { formatNumberFn, formatStrict, textValue, type NamedFormat } from './format';
import type { EvalEnv } from './evaluate';
import { sortKey, type SortOrderId } from '../sort-orders';
import { numberToText, toDecimal } from '../coerce';
import { decFloor, decFromDouble, decNumber, decOf, decRound, decString, decTrunc, type Dec } from './decimal';
import { formatDateTime, fullYear, localeInfo, parseDateTime, parseDecimal, roundDecimalString, type LocaleInfo } from '../locale-format';
import { trimEndOf, trimStartOf } from '../trim-end';

// Synchrone : chaque fonction sert aussi de fonction SQLite (tâche 5), qui ne peut pas attendre une promesse.
export type LibFn = (args: Value[], env: EvalEnv) => Value;
type V = Exclude<Value, null>;

export const num = (v: number, k?: NumKind): { t: 'num'; v: number; d?: string; k?: NumKind } => (k ? { t: 'num', v: v + 0, k } : { t: 'num', v: v + 0 }); // + 0 : jamais de -0
/** The type of a number for the arithmetic: a Decimal, or by `k`; a plain integer is a Long, any other plain number a Double. */
export const numKind = (v: { v: number; d?: string; k?: NumKind }): NumKind | 'long' | 'dec' => (v.d !== undefined ? 'dec' : v.k ?? (Number.isInteger(v.v) && Math.abs(v.v) <= 2147483647 ? 'long' : 'dbl'));
/** A Decimal as a value (`d` is its exact text). */
export const decValue = (d: Dec): Value => ({ t: 'num', v: decNumber(d) + 0, d: decString(d) });
/** A number as CStr shows it: a Decimal with all its digits, a Double with 15. */
export const numberToTextOf = (v: { v: number; d?: string; k?: NumKind }, info: { decimalSep: string } & LocaleInfo): string => (v.d !== undefined ? v.d.replace('.', info.decimalSep) : numberToText(v.v, info, v.k === 'sng'));
/** A numeric literal: an integer within Long is a Long, any other number that fits is a Decimal (exact), beyond that a Double. */
const literals = new Map<string, Value>(); // a query reads the same literal on every row: parsed once (values are never changed in place)
export function numLiteral(text: string): Value {
  const known = literals.get(text);
  if (known) return known;
  const v = Number(text);
  const d = /^-?\d+$/.test(text) && Math.abs(v) <= 2147483647 ? null : decOf(text, true);
  const r: Value = d ? { t: 'num', v: decNumber(d) + 0, d: decString(d) } : num(v);
  if (literals.size < 5000) literals.set(text, r);
  return r;
}
export const str = (v: string): { t: 'str'; v: string } => ({ t: 'str', v });
export const date = (v: number): { t: 'date'; v: number } => ({ t: 'date', v: v + 0 });
export const bool = (v: boolean): { t: 'bool'; v: boolean } => ({ t: 'bool', v });
export const EMPTY: Value = { t: 'empty' };

export const fail = (code: ExprRuntimeErrorCode): never => { throw new ExprRuntimeError(code); };

/** Space and String repeat at most 65535 times (VBA). */
export const MAX_TEXT = 65535;
/** Longest text & + Replace may build (UTF-16 units): past it, an overflow, never out of memory. High enough to append to
 *  a stored Long Text (an import reads fields up to 1 MiB); stored values themselves are never capped. */
export const MAX_BUILT_TEXT = 1 << 20;
/** str() for text that grows (& + Replace). */
export const built = (v: string): { t: 'str'; v: string } => (v.length > MAX_BUILT_TEXT ? fail('overflow') : str(v));

/** Point décimal, sans séparateur de milliers. */
const POINT: LocaleInfo = { locale: 'en-US', decimalSep: '.', groupSep: '', dateOrder: 'MDY', dateSep: '/' };
const infos = new Map<string, LocaleInfo>();
/** `localeInfo` mémorisé (simple cache, sans effet sur les résultats). */
export function infoOf(locale: string): LocaleInfo {
  let i = infos.get(locale);
  if (!i) infos.set(locale, (i = localeInfo(locale)));
  return i;
}

// ---- Conversions ----

const symbols = new Map<string, string>();
/** The currency symbol of a region ("€"), which a number text may carry (IsNumeric("5 €") is true in France). */
function currencySymbol(locale: string): string {
  let s = symbols.get(locale);
  if (s === undefined) {
    try { s = new Intl.NumberFormat(locale, { style: 'currency', currency: formatCurrencyOf(locale) }).formatToParts(1).find((p) => p.type === 'currency')?.value ?? ''; } catch { s = ''; }
    symbols.set(locale, s);
  }
  return s;
}
const formatCurrencyOf = (locale: string): string => {
  const loc = new Intl.Locale(locale);
  return ({ FR: 'EUR', BE: 'EUR', LU: 'EUR', DE: 'EUR', AT: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', PT: 'EUR', IE: 'EUR', FI: 'EUR', GR: 'EUR', CH: 'CHF', CA: 'CAD', US: 'USD', GB: 'GBP' } as Record<string, string>)[loc.region ?? loc.maximize().region ?? ''] ?? 'USD';
};

/** The number a text stands for, as Access reads it (CDbl, Val aside): the region's decimal separator only ("1.5" is no number in French),
 *  spaces and the region's grouping ignored, a sign before or after, parentheses for a negative, &H and &O numbers, an exponent with E or D;
 *  null when it is not a number. */
export function textToNumber(s: string, info: LocaleInfo): number | null {
  let t = trimEndOf(trimStartOf(s, ' \t\r\n\u00a0\u3000'), ' \t\r\n\u00a0\u3000');
  if (t === '') return null;
  const h = /^&([hHoO])([0-9a-fA-F]+)&?$/.exec(t);
  if (h) {
    const oct = h[1]!.toLowerCase() === 'o';
    if (!(oct ? /^[0-7]+$/ : /^[0-9a-fA-F]+$/).test(h[2]!)) return null;
    const n = parseInt(h[2]!, oct ? 8 : 16);
    const bits = t.endsWith('&') || h[2]!.length > (oct ? 6 : 4) ? 32 : 16;
    return n >= 2 ** (bits - 1) && n < 2 ** bits ? n - 2 ** bits : n;
  }
  let neg = false;
  if (t.startsWith('(') && t.endsWith(')')) { neg = true; t = t.slice(1, -1).trim(); }
  if (t.endsWith('-')) { neg = !neg; t = t.slice(0, -1).trim(); }
  if (/^[+-]/.test(t)) { if (t[0] === '-') neg = !neg; t = t.slice(1).trim(); }
  if (info.groupSep && info.groupSep !== info.decimalSep) t = t.split(info.groupSep).join('');
  const cur = currencySymbol(info.locale);
  if (cur) t = t.startsWith(cur) ? t.slice(cur.length).trim() : t.endsWith(cur) ? t.slice(0, -cur.length).trim() : t;
  if (info.decimalSep !== '.' && t.includes('.')) return null; // "1.5" is no number where the decimal is a comma
  t = t.replace(/[   ]/g, '').replace(info.decimalSep, '.');
  const m = /^(\d*)(?:\.(\d*))?(?:[eEdD]([+-]?\d+))?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return null;
  const n = Number(`${m[1] || '0'}.${m[2] || '0'}e${m[3] ?? '0'}`);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/** Chaîne décimale exacte du double (forme la plus courte qui le relit), pour les arrondis bancaires. */
const dec = (n: number): string => toDecimal(n, POINT) ?? fail('overflow');
/** Arrondi bancaire à l'entier (opérandes de \ et Mod, CInt, CLng…). */
export const roundInt = (n: number): number => Number(roundDecimalString(dec(n), 0));

export function toNum(v: V, info: LocaleInfo): number {
  switch (v.t) {
    case 'num': case 'date': return v.v;
    case 'bool': return v.v ? -1 : 0;
    case 'empty': return 0;
    case 'str': return textToNumber(v.v, info) ?? fail('typeMismatch');
  }
}

/** A text that is a date (and/or a time) as a serial number; anything else is a type mismatch. */
export function dateOfText(s: string, info: LocaleInfo): number {
  const iso = parseDateTime(s, info, true);
  return iso === null ? fail('typeMismatch') : toSerial(iso);
}
export function toDate(v: V, info: LocaleInfo): number {
  if (v.t !== 'str') return toNum(v, info);
  const iso = parseDateTime(v.v, info, true);
  if (iso !== null) return toSerial(iso);
  const n = textToNumber(v.v, info); // CDate("5") is the serial 5
  return n === null ? fail('typeMismatch') : n;
}

/** CStr d'Access : nombre avec le séparateur décimal régional, date courte régionale (heure seule si la date est nulle). */
export function toText(v: V, info: LocaleInfo): string {
  switch (v.t) {
    case 'str': return v.v;
    case 'num': return numberToTextOf(v, info);
    case 'bool': return v.v ? '-1' : '0'; // a Yes/No is the integer -1 / 0 in Access's expression service: CStr(True) = "-1
    case 'empty': return '';
    case 'date': {
      const p = parts(v.v);
      if (p.day !== 0) return formatDateTime(fromSerial(v.v), info.locale);
      // Heure seule, 00:00:00 compris, comme VBA ; heure sur deux chiffres en horloge de 24 h.
      const t = new Intl.DateTimeFormat(info.locale, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).formatToParts(p.date);
      const h24 = !t.some((x) => x.type === 'dayPeriod');
      return t.map((x) => (x.type === 'hour' && h24 ? x.value.padStart(2, '0') : x.value)).join('');
    }
  }
}

/** Truth of a value in And / Or / Not / Xor / Eqv / Imp, Switch and a query's condition, as the engine reads it: Null is Null; a number is true
 *  when it is not 0; a text is true, unless it reads as the number 0 ("0" is false, "abc" and "" are true). */
export function truthyLogic(v: Value, info: LocaleInfo = POINT): boolean | null {
  if (v === null) return null;
  switch (v.t) {
    case 'bool': return v.v;
    case 'empty': return false;
    case 'str': { const n = textToNumber(v.v, info); return n === null ? true : n !== 0; }
    default: return v.v !== 0;
  }
}
/** IIf's condition: a number is rounded to a whole number first (0.5 is false, 0.6 true), as the engine does. */
export function truthyIIf(v: Value, info: LocaleInfo): boolean {
  if (v === null) return false;
  if (v.t === 'num' || v.t === 'date') return toLong(v.v) !== 0;
  if (v.t === 'str') { const n = textToNumber(v.v, info); return n === null ? true : toLong(n) !== 0; }
  return truthyLogic(v, info) === true;
}
const WORDS = new Map([['true', true], ['false', false], [KEYWORDS.True.fr.toLowerCase(), true], [KEYWORDS.False.fr.toLowerCase(), false]]);
/** Valeur de vérité d'un contrôle, d'une règle, d'une condition de macro : null pour Null ; nombre ≠ 0 vrai ; "True"/"False" (ou Vrai/Faux) ; texte numérique selon la région ; sinon typeMismatch. */
export function truthy(v: Value, info: LocaleInfo = POINT): boolean | null {
  if (v === null) return null;
  if (v.t === 'bool') return v.v;
  const word = v.t === 'str' ? WORDS.get(v.v.trim().toLowerCase()) : undefined;
  return word ?? toNum(v, info) !== 0;
}
const CBOOL_WORDS = new Map([['true', true], ['false', false], ['#true#', true], ['#false#', false]]);
/** CBool: the words True / False (any case, no spaces around), a number (not 0 is true) or a text that reads as one; otherwise an error. */
export function cbool(v: V, info: LocaleInfo): boolean {
  if (v.t === 'str') { const w = CBOOL_WORDS.get(v.v.toLowerCase()); if (w !== undefined) return w; }
  return toNum(v, info) !== 0;
}

/** Entier long de VBA (CLng) : arrondi bancaire, dépassement hors de l'intervalle. */
export function toLong(x: number): number {
  const n = roundInt(x);
  return n < -2147483648 || n > 2147483647 ? fail('overflow') : n;
}
const long = (v: V, info: LocaleInfo): number => toLong(toNum(v, info));
const nonNeg = (n: number): number => (n < 0 ? fail('badArgument') : n);
/** Nombre de répétitions de Space et String (limite des chaînes de VBA courantes). */
const count = (n: number): number => (n > MAX_BUILT_TEXT ? fail('overflow') : nonNeg(n));

// ---- Texte ----

const collator = new Intl.Collator('und', { sensitivity: 'accent' });
/** What Access's text comparison ignores or expands: spaces at the end, and ß = ss, æ = ae, œ = oe, ﬁ = fi (measured). */
const LIGATURES: Record<string, string> = { 'ß': 'ss' }; // æ, œ, ﬁ are equal to ae, oe, fi in Access too (measured) but the sort orders keep them apart: left out
const ligatures = (s: string): string => (s.includes('ß') ? s.replace(/ß/g, (c) => LIGATURES[c]!) : s); // includes first: most texts have none
export const textFix = (s: string): string => ligatures(s.charCodeAt(s.length - 1) === 32 ? trimEndOf(s, ' ') : s);
/** Comparaison de texte d'Access : insensible à la casse, sensible aux accents. Renvoie -1, 0 ou 1. */
/** The base's text order (C7b): the sort key of its order, or null (legacy order, and no base): the collator alone. A module state
 *  because every comparison funnels through compareText; the SQL functions of a connection set it around each call (withTextOrder),
 *  the renderer sets it when a base opens. */
let textKey: ((s: string) => string) | null = null;
let textOrder: SortOrderId = 'legacy';
export const setTextOrder = (order: SortOrderId): void => { textKey = order === 'legacy' ? null : sortKey(order); textOrder = order; };
/** Runs `fn` with `order`'s key as the text order (a SQLite function: a connection's own order, whatever ran before). */
export function withTextOrder<A extends unknown[], R>(order: SortOrderId, fn: (...a: A) => R): (...a: A) => R {
  const key = order === 'legacy' ? null : sortKey(order);
  return (...a) => { const prev = textKey, prevOrder = textOrder; textKey = key; textOrder = order; try { return fn(...a); } finally { textKey = prev; textOrder = prevOrder; } };
}
/** Grouping key of a text, as compareText equates: equal keys exactly when compareText gives 0 (the order's key, then the text with
 *  case folded and accents kept). */
/** The key function in force (a cache of answers by text must not outlive the order). */
export const currentTextKey = (): unknown => textKey;
export const textGroupKey = (s: string): string => engineKey(s, textOrder === 'legacy' ? 'general' : textOrder); // the engine's equality (text-equality.ts): the one rule
/** Comparison of texts: the order's key first (letters of the language, case and accents ignored), then the collator (accents significant). */
/** What compareText derives from one operand. A query compares the same literal with every row, so each operand slot remembers its last
 *  text: the result depends on the text, keepSpaces and the text order (module state, switched by setTextOrder / withTextOrder), all
 *  three are checked on each use. */
interface Derived { s: string | null; keep: boolean; order: SortOrderId; fixed: string; ek: string; sk: string | null }
const slotA: Derived = { s: null, keep: false, order: 'legacy', fixed: '', ek: '', sk: null };
const slotB: Derived = { s: null, keep: false, order: 'legacy', fixed: '', ek: '', sk: null };
const derive = (d: Derived, s: string, keep: boolean): Derived => {
  if (d.s === s && d.keep === keep && d.order === textOrder) return d;
  d.fixed = keep ? ligatures(s) : textFix(s);
  d.ek = engineKey(d.fixed, textOrder === 'legacy' ? 'general' : textOrder, keep);
  d.sk = null; d.s = s; d.keep = keep; d.order = textOrder;
  return d;
};
export const compareText = (a: string, b: string, keepSpaces = false): number => {
  if (a === b) return 0; // same text, same key
  const da = derive(slotA, a, keepSpaces), db = derive(slotB, b, keepSpaces);
  if (da.ek === db.ek) return 0; // equal as the engine says, whatever the collator thinks
  if (textKey) {
    const x = da.sk ??= textKey(da.fixed), y = db.sk ??= textKey(db.fixed);
    if (x !== y) return x < y ? -1 : 1;
  }
  return Math.sign(collator.compare(da.fixed, db.fixed)) || (da.ek < db.ek ? -1 : 1);
};

const escapeRe = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
// Même pliage que compareText : casse ignorée (drapeau i), accents conservés.
const textRe = (s: string, flags = ''): RegExp => new RegExp(escapeRe(s), `iu${flags}`);
const nfc = (s: string): string => s.normalize('NFC');

type LikeToken = '*' | '?' | '#' | { lit: string } | { ranges: [number, number][]; negate: boolean };

function tokenMatch(t: Exclude<LikeToken, '*'>, c: string): boolean {
  if (t === '?') return true;
  if (t === '#') return c >= '0' && c <= '9';
  if ('lit' in t) return t.lit === c || t.lit.toLowerCase() === c.toLowerCase();
  const hit = [c, c.toLowerCase(), c.toUpperCase()].some((x) => {
    const cp = x.codePointAt(0)!;
    return x.length === String.fromCodePoint(cp).length && t.ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
  });
  return hit !== t.negate;
}

/** Step budget of one Like (5 million steps, about 50 ms, or 64 per character of the texts if more): a pathological
 *  pattern on a long text is an overflow, not a frozen process. */
const likeSteps = (value: string, pattern: string): number => Math.max(5e6, 64 * (value.length + pattern.length));

/** Like d'Access sur la chaîne entière : * ? # [liste] [!liste] [a-z] ; [*] [?] [#] [[] sont littéraux.
 *  Casse ignorée, accents conservés (comme compareText), textes normalisés en NFC. */
export function likeMatch(value: string, pattern: string): boolean {
  const p = [...pattern.normalize('NFC')];
  const toks: LikeToken[] = [];
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*' || c === '?' || c === '#') toks.push(c);
    else if (c !== '[') toks.push({ lit: c });
    else {
      const close = p.indexOf(']', i + 1);
      if (close < 0) fail('badArgument');
      let body = p.slice(i + 1, close);
      i = close;
      const negate = body[0] === '!' && body.length > 1;
      if (negate) body = body.slice(1);
      if (!body.length) continue; // [] : chaîne vide, comme Access
      const ranges: [number, number][] = [];
      for (let k = 0; k < body.length; k++) {
        const lo = body[k].codePointAt(0)!;
        if (body[k + 1] === '-' && k + 2 < body.length) {
          const hi = body[k + 2].codePointAt(0)!;
          if (hi < lo) fail('badArgument'); // intervalle inversé [z-a]
          ranges.push([lo, hi]);
          k += 2;
        } else ranges.push([lo, lo]);
      }
      toks.push({ ranges, negate });
    }
  }
  // Glob classique : chaque jeton consomme un caractère ; seule la dernière étoile sert de point de reprise -> O(n·m) au pire.
  const v = [...value.normalize('NFC')];
  let ti = 0, vi = 0, star = -1, mark = 0, steps = 0;
  const budget = likeSteps(value, pattern);
  while (vi < v.length) {
    if (++steps > budget) fail('overflow');
    const t = toks[ti];
    if (t === '*') { star = ti++; mark = vi; }
    else if (t !== undefined && tokenMatch(t, v[vi])) { ti++; vi++; }
    else if (star >= 0) { ti = star + 1; vi = ++mark; }
    else return false;
  }
  while (toks[ti] === '*') ti++;
  return ti === toks.length;
}

// ---- Dates : numéro de série (jours depuis 1899-12-30, fraction = heure) ----

const DAY_MS = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
const ISO = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** Instant UTC, sans la conversion des années 0 à 99 de Date.UTC ; les valeurs hors limites débordent (mois 13…). */
function utc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);
  t.setUTCHours(h, mi, s, 0);
  return t.getTime();
}

function isoOf(ms: number): string {
  const t = new Date(ms);
  const y = t.getUTCFullYear();
  if (!(y >= 100 && y <= 9999)) fail('overflow');
  return `${pad(y, 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`;
}

/** 'YYYY-MM-DD HH:MM:SS' -> numéro de série. Avant 1899-12-30, la partie entière est le jour et la fraction l'heure (-1,25 = 29/12/1899 06:00). */
export function toSerial(stored: string): number {
  const m = ISO.exec(stored) ?? fail('badArgument');
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const day = (utc(y, mo, d) - EPOCH) / DAY_MS;
  const time = (h * 3600 + mi * 60 + s) / 86400;
  return day < 0 ? day - time : day + time;
}

/** Jour chronologique et seconde du jour, arrondie à la seconde la plus proche. */
function split(serial: number): { day: number; sec: number } {
  if (!Number.isFinite(serial)) fail('overflow');
  let day = Math.trunc(serial) + 0;
  let sec = Math.round(Math.abs(serial - day) * 86400);
  if (sec >= 86400) { day += 1; sec -= 86400; }
  return { day, sec };
}
const msOf = (serial: number): number => { const { day, sec } = split(serial); return EPOCH + day * DAY_MS + sec * 1000; };

/** Numéro de série -> 'YYYY-MM-DD HH:MM:SS', exact à la seconde. */
export const fromSerial = (n: number): string => isoOf(msOf(n));

function parts(serial: number) {
  const { day, sec } = split(serial);
  const date = new Date(msOf(serial));
  isoOf(date.getTime()); // contrôle des limites
  return {
    date, day, sec, abs: day * 86400 + sec, dow: date.getUTCDay() /* 0 = dimanche */,
    y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate(),
    h: date.getUTCHours(), mi: date.getUTCMinutes(), s: date.getUTCSeconds(),
  };
}

const serialFrom = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number => toSerial(isoOf(utc(y, mo, d, h, mi, s)));
const daysIn = (y: number, mo: number): number => new Date(utc(y, mo + 1, 0)).getUTCDate();
const dayOfYear = (p: ReturnType<typeof parts>): number => (utc(p.y, p.mo, p.d) - utc(p.y, 1, 1)) / DAY_MS + 1;
const quarter = (mo: number): number => Math.ceil(mo / 3);

const INTERVALS = ['yyyy', 'q', 'm', 'y', 'd', 'w', 'ww', 'h', 'n', 's'] as const;
type Interval = (typeof INTERVALS)[number];
function interval(v: V, info: LocaleInfo): Interval {
  const s = toText(v, info).toLowerCase() as Interval;
  return INTERVALS.includes(s) ? s : fail('badArgument');
}

/** The first day of the week of a region in VBA's numbering (1 = Sunday … 7 = Saturday) and its first-week rule (1 first of January, 2 four days, 3 full week). */
/** Regions where the first week of the year has at least four days (ISO 8601 / CLDR): the others count the week of 1 January. */
const FOUR_DAY_WEEKS = new Set('AT BE BG BY CH CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MC MT NL NO PL PT RO RS RU SE SI SK UA'.split(' '));
function weekInfoOf(locale: string): { first: number; rule: number } {
  try {
    const l = new Intl.Locale(locale);
    const w = l as unknown as { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const i = w.getWeekInfo?.() ?? w.weekInfo;
    const region = l.region ?? l.maximize().region ?? '';
    return { first: i ? (i.firstDay % 7) + 1 : 1, rule: FOUR_DAY_WEEKS.has(region) ? 2 : 1 };
  } catch { return { first: 1, rule: 1 }; }
}
/** firstdayofweek 0 is the region's. */
const firstDay = (first: number, locale: string): number => {
  if (first < 0 || first > 7) return fail('badArgument');
  return first === 0 ? weekInfoOf(locale).first : first;
};

/** Jour de la semaine, 1 = premier jour (`first` : 1 = dimanche … 7 = samedi). */
export function weekdayOf(dow: number, first: number): number {
  return ((dow + 1 - first + 7) % 7) + 1;
}

/** The week of the year of a date (DatePart "ww", Format "ww"): the first day of the week, and the rule that tells which week is the first
 *  (1 the week with 1 January, 2 the first week with at least four days, 3 the first full week). */
export function weekNumber(y: number, mo: number, d: number, first: number, rule: number): number {
  const day = Math.floor(utc(y, mo, d) / DAY_MS);
  const startOf = (year: number): number => {
    const jan1 = Math.floor(utc(year, 1, 1) / DAY_MS);
    const offset = (new Date(jan1 * DAY_MS).getUTCDay() + 1 - first + 7) % 7; // days from the start of the week to 1 January
    const weekStart = jan1 - offset;
    if (rule === 2) return 7 - offset >= 4 ? weekStart : weekStart + 7;
    if (rule === 3) return offset === 0 ? weekStart : weekStart + 7;
    return weekStart;
  };
  if (rule !== 1 && day >= startOf(y + 1)) return 1; // the last days of the year belong to week 1 of the next
  const s = startOf(y);
  return day >= s ? Math.floor((day - s) / 7) + 1 : weekNumber(y - 1, 12, 31, first, rule); // before week 1: the last week of the year before
}

function dateAdd(iv: Interval, k: number, serial: number): number {
  const p = parts(serial);
  if (iv === 'yyyy' || iv === 'q' || iv === 'm') {
    const months = p.y * 12 + p.mo - 1 + k * (iv === 'yyyy' ? 12 : iv === 'q' ? 3 : 1);
    const y = Math.floor(months / 12), mo = months - y * 12 + 1;
    if (y < 100 || y > 9999) fail('overflow');
    return serialFrom(y, mo, Math.min(p.d, daysIn(y, mo)), p.h, p.mi, p.s);
  }
  const add = { y: [k, 0], d: [k, 0], w: [k, 0], ww: [7 * k, 0], h: [0, 3600 * k], n: [0, 60 * k], s: [0, k] }[iv];
  return serialFrom(p.y, p.mo, p.d + add[0], p.h, p.mi, p.s + add[1]);
}

/** DateDiff compte les limites franchies, comme Access ("m" du 31/01 au 01/02 = 1) ; "ww" compte les premiers jours de semaine. */
function dateDiff(iv: Interval, a: number, b: number, first: number): number {
  const p = parts(a), q = parts(b);
  switch (iv) {
    case 'yyyy': return q.y - p.y;
    case 'q': return q.y * 4 + quarter(q.mo) - (p.y * 4 + quarter(p.mo));
    case 'm': return q.y * 12 + q.mo - (p.y * 12 + p.mo);
    case 'y': case 'd': return q.day - p.day;
    case 'w': return Math.trunc((q.day - p.day) / 7);
    case 'ww': return Math.floor((q.day - first) / 7) - Math.floor((p.day - first) / 7); // day 1 (31/12/1899) is a Sunday = first 1
    case 'h': return Math.floor(q.abs / 3600) - Math.floor(p.abs / 3600);
    case 'n': return Math.floor(q.abs / 60) - Math.floor(p.abs / 60);
    case 's': return q.abs - p.abs;
  }
}

function datePart(iv: Interval, serial: number, first: number, rule: number): number {
  const p = parts(serial);
  switch (iv) {
    case 'yyyy': return p.y;
    case 'q': return quarter(p.mo);
    case 'm': return p.mo;
    case 'y': return dayOfYear(p);
    case 'd': return p.d;
    case 'w': return weekdayOf(p.dow, first);
    case 'ww': return weekNumber(p.y, p.mo, p.d, first, rule);
    case 'h': return p.h;
    case 'n': return p.mi;
    case 's': return p.s;
  }
}

// ---- Bibliothèque ----

/** Un argument Null donne Null (cas général des fonctions d'Access). */
const strict = (fn: (a: V[], info: LocaleInfo, env: EvalEnv) => Value): LibFn =>
  (args, env) => (args.includes(null) ? null : fn(args as V[], infoOf(env.locale), env));
const text = (fn: (s: string) => string): LibFn => strict(([a], i) => str(fn(toText(a, i))));
const part = (key: 'y' | 'mo' | 'd' | 'h' | 'mi' | 's'): LibFn => strict(([a], i) => num(parts(toDate(a, i))[key], 'int'));

/** A function with typed parameters, as the engine reads them. One letter a parameter, then `|` and the optional ones:
 *  S text, L whole number (rounded), N number, T date, B truth value, A the value as it is, V the same but Null goes through, W the same but Null gives Null; a capital letter makes a Null argument an error,
 *  a lower case one makes the result Null (the engine's rule, measured per function). A missing optional argument is undefined. */
type Spec = string;
type Typed = (a: any[], i: LocaleInfo, env: EvalEnv) => Value; // eslint-disable-line @typescript-eslint/no-explicit-any
const argOf = (k: string, v: V, i: LocaleInfo): unknown => {
  switch (k) {
    case 's': case 'S': return toText(v, i);
    case 'l': case 'L': return toLong(toNum(v, i));
    case 'n': case 'N': return toNum(v, i);
    case 't': case 'T': return toDate(v, i);
    case 'b': case 'B': return cbool(v, i);
    default: return v; // V, W

  }
};
const NULL_PROPAGATES = new Set(['S', 'l', 'n', 't', 'b', 'W']); // letters whose Null gives Null; the others raise
function typed(spec: Spec, fn: Typed): LibFn {
  const [req = '', opt = ''] = spec.split('|');
  const kinds = req + opt;
  return (args, env) => {
    const i = infoOf(env.locale);
    const a: unknown[] = [];
    for (let k = 0; k < args.length; k++) {
      const kind = kinds[k] ?? 'V', v = args[k]!;
      if (v === null && kind !== 'V') { if (NULL_PROPAGATES.has(kind)) return null; fail('typeMismatch'); }
      a.push(v === null ? v : argOf(kind, v, i));
    }
    return fn(a, i, env);
  };
}

// VBA's text comparison modes: 0 binary, 1 text (case ignored), 2 database (the base's: text here); anything else is an error
function compareMode(m: unknown, dflt = 1, allowDatabase = false): 0 | 1 {
  const c = m === undefined ? dflt : (m as number);
  return c === 0 ? 0 : c === 1 || (c === 2 && allowDatabase) ? 1 : fail('badArgument');
}
const same = (a: string, b: string, mode: 0 | 1): boolean => (mode === 0 ? a === b : compareText(a, b) === 0);

/** InStr / InStrRev search: the position (1-based) of `find` in `s` at or after/before `from`, or 0. */
function search(s: string, find: string, from: number, mode: 0 | 1, backwards: boolean): number {
  if (find === '') return backwards ? Math.min(from, s.length) : from <= s.length ? from : 0;
  const hay = nfc(s), pat = nfc(find);
  if (!backwards && from > hay.length) return 0;
  if (mode === 0) return backwards ? hay.lastIndexOf(pat, from - 1) + 1 : hay.indexOf(pat, from - 1) + 1;
  // text compare: case ignored, accents kept, ß = ss (the text is expanded, positions are mapped back)
  const at: number[] = [];
  let exp = '';
  for (let k = 0; k < hay.length; k++) { const x = LIGATURES[hay[k]!] ?? hay[k]!; for (let j = 0; j < Math.max(x.length, 1); j++) at.push(k); exp += x; }
  const needle = [...pat].map((c) => LIGATURES[c] ?? c).join('');
  const re = new RegExp(escapeRe(needle), 'iuy');
  const first = at.indexOf(from - 1);
  if (backwards) {
    for (let p = exp.length - needle.length; p >= 0; p--) { if (at[p]! + 1 > from) continue; re.lastIndex = p; if (re.test(exp)) return at[p]! + 1; }
    return 0;
  }
  for (let p = Math.max(first, 0); p <= exp.length - needle.length; p++) { re.lastIndex = p; if (re.test(exp)) return at[p]! + 1; }
  return 0;
}

const CP1252 = new TextDecoder('windows-1252');
const chr = (n: number): string => CP1252.decode(Uint8Array.of(n));
/** Asc: the first character's code in the ANSI table (a character outside it is `?`, 63). */
function asc(s: string): number {
  if (s === '') fail('badArgument');
  const c = [...s][0]!;
  for (let b = 0; b < 256; b++) if (chr(b) === c) return b;
  return c.codePointAt(0)! < 128 ? c.codePointAt(0)! : 63;
}
const upper = (s: string): string => [...s].map((c) => { const u = c.toUpperCase(); return u.length === c.length && c !== 'ı' ? u : c; }).join('');
const lower = (s: string): string => [...s].map((c) => { const u = c.toLowerCase(); return u.length === c.length ? u : c; }).join('');

function monthName(locale: string, m: number, abbreviate: boolean): string {
  const at = new Date(Date.UTC(2000, m - 1, 1));
  const s = new Intl.DateTimeFormat(locale, { month: abbreviate ? 'short' : 'long', timeZone: 'UTC' }).format(at);
  return abbreviate ? s.replace(/\.$/, '') : s;
}
function weekdayName(locale: string, n: number, abbreviate: boolean, first: number): string {
  const dow = (n - 1 + first - 1) % 7; // 0 = Sunday
  const at = new Date(Date.UTC(2000, 0, 2 + dow)); // 2 January 2000 is a Sunday
  return new Intl.DateTimeFormat(locale, { weekday: abbreviate ? 'short' : 'long', timeZone: 'UTC' }).format(at);
}

/** Decimal digits of a rounding by decimal text (Round on a Decimal), banker's. */
function roundDouble(x: number, digits: number): number {
  const k = 10 ** digits;
  const y = x * k;
  const f = Math.floor(y), d = y - f;
  const r = d < 0.5 ? f : d > 0.5 ? f + 1 : f % 2 === 0 ? f : f + 1;
  return r / k;
}

const hexOf = (n: number, radix: 16 | 8, small: boolean): string => {
  let v = roundInt(n);
  if (v < 0) v += small ? 65536 : 4294967296;
  if (v < 0 || v > 4294967295) fail('overflow');
  return v.toString(radix).toUpperCase();
};

/** Hex and Oct: a whole number (a Yes/No is a 16-bit Integer), negatives as two's complement; Null gives Null. */
const radix = (r: 16 | 8): LibFn => ([a], env) => (a === null || a === undefined ? null : str(hexOf(toNum(a, infoOf(env.locale)), r, a.t === 'bool')));

/** Int and Fix: a Decimal stays a Decimal, a date a date. */
function intFix(x: V, info: LocaleInfo, mode: 'floor' | 'trunc'): Value {
  if (x.t === 'num' && x.d !== undefined) return decValue(mode === 'floor' ? decFloor(decOf(x.d)!) : decTrunc(decOf(x.d)!));
  const n = toNum(x, info);
  return x.t === 'date' ? date(mode === 'floor' ? Math.floor(n) : Math.trunc(n)) : num(mode === 'floor' ? Math.floor(n) : Math.trunc(n), x.t === 'num' && x.k ? x.k : Number.isInteger(n) ? undefined : 'dbl');
}

/** Val: the number at the start of a text, spaces ignored, &H / &O numbers, an exponent with E or D; 0 when there is none. */
function valOf(s: string): number {
  const t = s.replace(/[ \t\r\n\u00a0\u3000]/g, '');
  const h = /^&([hHoO])([0-9a-fA-F]*)(&?)/.exec(t);
  if (h) {
    const oct = h[1]!.toLowerCase() === 'o';
    const digits = h[2]!.replace(oct ? /[^0-7].*$/ : /[^0-9a-fA-F].*$/, '');
    if (!digits) return 0;
    const n = parseInt(digits, oct ? 8 : 16);
    const bits = h[3] || digits.length > (oct ? 6 : 4) ? 32 : 16; // 16-bit Integer unless long or marked &
    const limit = 2 ** bits;
    return n >= limit / 2 && n < limit ? n - limit : n;
  }
  const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?/.exec(t);
  if (!m) return 0;
  const n = Number(m[0].replace(/[dD]/, 'e'));
  return Number.isFinite(n) ? n : fail('overflow');
}

/** FormatNumber, FormatCurrency, FormatPercent (value, digits after the point, leading zero, parentheses, grouping). */
function formatFn(kind: 'number' | 'currency' | 'percent'): LibFn {
  return (args, env) => {
    const i = infoOf(env.locale);
    const [a, ...rest] = args;
    if (a === null || a === undefined) return str('');
    const opt = (v: Value | undefined, dflt: number): number => (v === undefined ? dflt : v === null ? fail('typeMismatch') : toLong(toNum(v, i)));
    const [digits, lead, parens, group] = [opt(rest[0], -1), opt(rest[1], -2), opt(rest[2], -2), opt(rest[3], -2)];
    if (digits < -1 || digits > 1000) fail('badArgument');
    const ctx = { locale: env.locale, lang: 'en' as const };
    const tv = a.t === 'str' ? textValue(a.v, i) : null;
    if (a.t === 'str' && !tv) fail('typeMismatch');
    return str(formatNumberFn(kind, { v: tv ? tv.real : toNum(a, i), d: a.t === 'num' ? a.d : undefined }, digits, lead, parens, group, ctx));
  };
}

/** Rnd as Visual Basic computes it (a 24-bit linear generator): Rnd() the next number, Rnd(0) the last, Rnd(-x) the same number for the same x
 *  and a new sequence from it. */
let rndSeed = 327680;
const rndNext = (s: number): number => Number((BigInt(s) * 1140671485n + 12820163n) & 0xFFFFFFn);
function rnd(x?: number): number {
  if (x === undefined || x > 0) rndSeed = rndNext(rndSeed);
  else if (x < 0) {
    const v = new DataView(new ArrayBuffer(4));
    v.setFloat32(0, x);
    const bits = v.getUint32(0);
    rndSeed = rndNext((bits & 0xFFFFFF) + ((bits >>> 24) & 0xFF));
  }
  return rndSeed / 16777216;
}

// ---- Finance (Visual Basic's formulas): rate per period, number of periods, payment, present and future value, type 0 end / 1 start ----
const pw = (r: number, n: number): number => (1 + r) ** n;
function fvOf(rate: number, nper: number, pmt: number, pv: number, type: number): number {
  if (rate === 0) return -(pv + pmt * nper);
  return -(pv * pw(rate, nper) + (pmt * (1 + rate * type) * (pw(rate, nper) - 1)) / rate);
}
function pmtOf(rate: number, nper: number, pv: number, fv: number, type: number): number {
  if (nper === 0) fail('badArgument');
  if (rate === 0) return -(pv + fv) / nper;
  return (-(fv + pv * pw(rate, nper)) * rate) / ((1 + rate * type) * (pw(rate, nper) - 1));
}
function ipmtOf(rate: number, per: number, nper: number, pv: number, fv: number, type: number): number {
  if (per < 1 || per > nper) fail('badArgument');
  const pmt = pmtOf(rate, nper, pv, fv, type);
  if (type === 1) return per === 1 ? 0 : (fvOf(rate, per - 2, pmt, pv, 1) - pmt) * rate;
  return fvOf(rate, per - 1, pmt, pv, 0) * rate;
}
const finite = (x: number): Value => (Number.isFinite(x) ? num(x, 'dbl') : fail('overflow'));
/** Periods up to which DDB runs its loop (bit-identical results); past it, the closed form. */
const DDB_LOOP = 100_000;
const finance: Record<string, LibFn> = {
  Pmt: typed('NNN|NN', ([rate, nper, pv, fv = 0, type = 0]) => finite(pmtOf(rate, nper, pv, fv, type))),
  IPmt: typed('NNNN|NN', ([rate, per, nper, pv, fv = 0, type = 0]) => finite(ipmtOf(rate, per, nper, pv, fv, type))),
  PPmt: typed('NNNN|NN', ([rate, per, nper, pv, fv = 0, type = 0]) => finite(pmtOf(rate, nper, pv, fv, type) - ipmtOf(rate, per, nper, pv, fv, type))),
  FV: typed('NNN|NN', ([rate, nper, pmt, pv = 0, type = 0]) => finite(fvOf(rate, nper, pmt, pv, type))),
  PV: typed('NNN|NN', ([rate, nper, pmt, fv = 0, type = 0]) => finite(rate === 0 ? -(fv + pmt * nper) : -(fv + (pmt * (1 + rate * type) * (pw(rate, nper) - 1)) / rate) / pw(rate, nper))),
  NPer: typed('NNN|NN', ([rate, pmt, pv, fv = 0, type = 0]) => {
    if (rate === 0) return pmt === 0 ? fail('badArgument') : finite(-(pv + fv) / pmt);
    const [a, b] = [pmt * (1 + rate * type) - fv * rate, pmt * (1 + rate * type) + pv * rate];
    return a / b > 0 ? finite(Math.log(a / b) / Math.log(1 + rate)) : fail('badArgument');
  }),
  Rate: typed('NNN|NNN', ([nper, pmt, pv, fv = 0, type = 0, guess = 0.1]) => { // Newton's method, 20 steps, 1e-7
    let r = guess;
    for (let k = 0; k < 20; k++) {
      const f = (x: number): number => (x === 0 ? pv + pmt * nper + fv : pv * pw(x, nper) + (pmt * (1 + x * type) * (pw(x, nper) - 1)) / x + fv);
      const h = 1e-7;
      const d = (f(r + h) - f(r - h)) / (2 * h);
      if (d === 0 || !Number.isFinite(d)) fail('badArgument');
      const next = r - f(r) / d;
      if (Math.abs(next - r) < 1e-7) return finite(next);
      r = next;
    }
    return fail('badArgument');
  }),
  SLN: typed('NNN', ([cost, salvage, life]) => (life === 0 ? fail('badArgument') : finite((cost - salvage) / life))),
  SYD: typed('NNNN', ([cost, salvage, life, period]) => (life <= 0 || period < 1 || period > life ? fail('badArgument') : finite(((cost - salvage) * (life - period + 1) * 2) / (life * (life + 1))))),
  DDB: typed('NNNN|N', ([cost, salvage, life, period, factor = 2]) => {
    if (life <= 0 || period < 1 || period > life || cost < 0 || salvage < 0) return fail('badArgument');
    // The period-by-period loop, bit for bit, up to DDB_LOOP periods (under a millisecond); beyond, its closed form (a loop per period let one expression run for days).
    if (Math.ceil(period) <= DDB_LOOP) {
      let total = 0, d = 0;
      for (let p = 1; p <= Math.ceil(period); p++) { d = Math.min(((cost - total) * factor) / life, Math.max(0, cost - salvage - total)); total += d; }
      return finite(d);
    }
    const r = Math.min(factor / life, 1), n = Math.ceil(period) - 1;
    const keep = r >= 1 ? 0 : Math.exp(n * Math.log1p(-r));   // (1 - r) ** n, and the part already written off is -expm1: exact where 1 - r would lose digits
    const total = Math.min(r >= 1 ? cost : -cost * Math.expm1(n * Math.log1p(-r)), cost - salvage);
    return finite(Math.min(cost * keep * r, Math.max(0, cost - salvage - total)));
  }),
};

/** QBColor's sixteen colours as RGB numbers. */
const QB = [0, 8388608, 32768, 8421376, 128, 8388736, 32896, 12632256, 8421504, 16711680, 65280, 16776960, 255, 16711935, 65535, 16777215];

export const LIBRARY: Record<string, LibFn> = {
  ...finance,
  // Logique : Null n'est pas propagé.
  IIf: ([c, a, b], env) => (truthyIIf(c ?? null, infoOf(env.locale)) ? a ?? null : b ?? null),
  Nz: (args) => (args[0] !== null ? args[0] : args.length > 1 ? args[1] : EMPTY), // Empty de VBA (A2-R7)
  IsNull: ([a]) => bool(a === null),
  IsNumeric: ([a], env) => bool(a !== null && a !== undefined && a.t !== 'date' && (a.t !== 'str' || textToNumber(a.v, infoOf(env.locale)) !== null)),
  IsDate: ([a], env) => bool(a !== null && (a.t === 'date' || (a.t === 'str' && parseDateTime(a.v, infoOf(env.locale), true) !== null))),
  IsEmpty: ([a]) => bool(a !== null && a.t === 'empty'),
  IsError: () => bool(false), // an error is Null in a query and #Error elsewhere: never a value a function can read
  IsObject: () => bool(false),
  Switch: (args, env) => { // pairs (condition, value): the value of the first true condition; no pair is true: Null; an odd count is an error
    if (args.length % 2 !== 0) fail('badArgument');
    const i = infoOf(env.locale);
    for (let k = 0; k < args.length; k += 2) {
      const c = args[k]!;
      if (c !== null && c.t === 'str' && textToNumber(c.v, i) === null) fail('typeMismatch');
      if (truthyLogic(c, i) === true) return args[k + 1]!;
    }
    return null;
  },
  Choose: typed('N|V', ([n, ...list], i) => { // the index is read as a whole number, rounded; outside the list is Null
    const k = Math.trunc(n as number);
    return k >= 1 && k <= list.length ? list[k - 1] as Value : null;
  }),

  // Texte (positions en unités UTF-16, comme VBA).
  Len: typed('S', ([s]) => num((s as string).length)),
  LenB: typed('S', ([s]) => num((s as string).length * 2)),
  Left: typed('SL', ([s, n]) => str((s as string).slice(0, nonNeg(n as number)))),
  Right: typed('SL', ([s, n]) => str((s as string).slice(Math.max(0, (s as string).length - nonNeg(n as number))))),
  Mid: typed('SL|L', ([s, start, len]) => {
    if ((start as number) < 1) fail('badArgument');
    const l = len === undefined ? Infinity : nonNeg(len as number);
    return str((s as string).slice((start as number) - 1, (start as number) - 1 + l));
  }),
  Trim: text((s) => trimEndOf(trimStartOf(s, ' '), ' ')),
  LTrim: text((s) => s.replace(/^ +/, '')),
  RTrim: text((s) => trimEndOf(s, ' ')),
  UCase: text(upper),
  LCase: text(lower),
  InStr: (args, env) => { // InStr([start,] s1, s2 [, compare]): a first argument that is not a number is s1
    const i = infoOf(env.locale);
    const startGiven = args.length === 4 || (args.length === 3 && !(args[0] !== null && args[0]!.t === 'str' && textToNumber(args[0]!.v, i) === null));
    const at = startGiven ? 1 : 0;
    const [s1, s2] = [args[at]!, args[at + 1]!];
    if (startGiven && args[0] === null) fail('typeMismatch');
    const start = startGiven ? toLong(toNum(args[0]!, i)) : 1;
    if (start < 1) fail('badArgument');
    const mode = args.length === at + 3 ? (args[at + 2] === null ? fail('typeMismatch') : compareMode(toLong(toNum(args[at + 2]!, i)))) : 1;
    if (s1 === null || s2 === null) return null;
    const [a, b] = [toText(s1, i), toText(s2, i)];
    if (b === '') return num(a === '' ? 0 : start);
    return num(search(a, b, start, mode, false));
  },
  InStrRev: typed('ss|LL', ([s, find, start, cmp]) => {
    if (s === '') return num(0);
    const st = start === undefined || start === -1 ? (s as string).length : (start as number);
    if (st < -1 || st === 0) fail('badArgument');
    const mode = compareMode(cmp, 1, true);
    if (st > (s as string).length) return num(0);
    return num(search(s as string, find as string, st, mode, true));
  }),
  Replace: typed('sss|LLL', ([s, find, by, start, count, cmp]) => {
    const st = start === undefined ? 1 : (start as number);
    if (st < 1) fail('badArgument');
    const n = count === undefined ? -1 : (count as number);
    const mode = compareMode(cmp, 1, true);
    const src = nfc(s as string);
    if (st > src.length) return str(''); // the text from `start` on is what comes back
    const rest = src.slice(st - 1);
    if ((find as string) === '' || n === 0) return str(rest);
    let len = rest.length;
    let done = 0;
    const re = mode === 0 ? new RegExp(escapeRe(nfc(find as string)), 'g') : textRe(nfc(find as string), 'g');
    return built(rest.replace(re, (m) => (n >= 0 && done >= n ? m : (done++, (len += (by as string).length - m.length) > MAX_BUILT_TEXT ? fail('overflow') : (by as string)))));
  }),
  Space: typed('L', ([n]) => str(' '.repeat(count(n as number)))),
  String: typed('LW', ([n, c]) => { // the character, or the code of one; a text is its first character
    const v = c as V;
    const ch = v.t === 'str' ? ([...v.v][0] ?? fail('badArgument')) : chr(((toLong(toNum(v, POINT)) % 256) + 256) % 256);
    return str(ch.repeat(count(n as number)));
  }),
  StrComp: typed('SS|L', ([a, b, mode]) => {
    const m = compareMode(mode, 1);
    const [x, y] = [a as string, b as string];
    return num(m === 0 ? (x < y ? -1 : x > y ? 1 : 0) : compareText(x, y, true));
  }),
  StrReverse: typed('s', ([s]) => str((s as string).split('').reverse().join(''))),
  StrConv: typed('SL|L', ([s, conv]) => {
    const c = conv as number, t = s as string;
    if (c === 0) return str(t);
    if (c === 1) return str(upper(t));
    if (c === 2) return str(lower(t));
    if (c === 3) return str(lower(t).replace(/(^|[ \t\r\n])(\p{L})/gu, (_m, a: string, b: string) => a + upper(b)));
    if (c === 4) return str([...t].map((ch) => (ch === ' ' ? '　' : ch >= '!' && ch <= '~' ? String.fromCharCode(ch.charCodeAt(0) + 0xfee0) : ch)).join(''));
    if (c === 8) return str([...t].map((ch) => (ch === '　' ? ' ' : ch >= '！' && ch <= '～' ? String.fromCharCode(ch.charCodeAt(0) - 0xfee0) : ch)).join(''));
    if (c === 16) return str([...t].map((ch) => (ch >= 'ぁ' && ch <= 'ゖ' ? String.fromCharCode(ch.charCodeAt(0) + 0x60) : ch)).join(''));
    if (c === 32) return str([...t].map((ch) => (ch >= 'ァ' && ch <= 'ヶ' ? String.fromCharCode(ch.charCodeAt(0) - 0x60) : ch)).join(''));
    return fail('badArgument'); // 64 / 128 (Unicode <-> byte strings) have no text result
  }),
  Chr: typed('L', ([n]) => { const k = n as number; return k >= 0 && k <= 255 ? str(chr(k)) : fail('badArgument'); }),
  ChrW: typed('L', ([n]) => { const k = n as number; return k >= -32768 && k <= 65535 ? str(String.fromCharCode(k < 0 ? k + 65536 : k)) : fail('badArgument'); }),
  Asc: typed('s', ([s]) => num(asc(s as string), 'int')),
  AscB: typed('s', ([s]) => num(((s as string).charCodeAt(0) & 255) || fail('badArgument'))),
  AscW: typed('s', ([s]) => { if (s === '') fail('badArgument'); const c = (s as string).charCodeAt(0); return num(c > 32767 ? c - 65536 : c); }),
  Hex: radix(16), Oct: radix(8),
  // Format(v) : CStr(v). Format(v, f) : formats nommés (id canonique) ou personnalisés ; langue des libellés déduite de la région.
  Format: (args, env) => {
    const i = infoOf(env.locale);
    const [a, f, fd, fw] = args;
    const week = fw === undefined ? undefined : toLong(toNum(fw ?? fail('typeMismatch'), i));
    if (week !== undefined && (week < 0 || week > 3)) fail('badArgument');
    const ctx = { locale: env.locale, lang: env.lang ?? (env.locale.toLowerCase().startsWith('fr') ? 'fr' as const : 'en' as const),
      firstDay: fd === undefined ? undefined : firstDay(toLong(toNum(fd ?? fail('typeMismatch'), i)), env.locale), firstWeek: week === 0 ? weekInfoOf(env.locale).rule : week };
    if (a === null && f === undefined) return str('');
    if (f === null) fail('typeMismatch');
    return str(formatStrict(a ?? null, f === undefined ? undefined : toText(f!, i), ctx));
  },
  FormatNumber: formatFn('number'), FormatCurrency: formatFn('currency'), FormatPercent: formatFn('percent'),
  FormatDateTime: (args, env) => {
    const [a, f] = args;
    if (a === null) return str('');
    const i = infoOf(env.locale);
    const which = f === undefined ? 0 : toLong(toNum(f ?? fail('typeMismatch'), i));
    const ctx = { locale: env.locale, lang: 'en' as const, ids: true };
    const serial = toDate(a!, i);
    const named = ['generalDate', 'longDate', 'shortDate', 'longTime', 'shortTime'][which] as NamedFormat | undefined;
    return named === undefined ? null : str(formatStrict(date(serial), named, ctx));
  },
  Partition: typed('llll', ([n, start, stop, interval]) => {
    const [a, lo, hi, step] = [n, start, stop, interval] as number[];
    if (lo === undefined) return null;
    if (step! < 1 || lo! < 0 || hi! <= lo!) fail('badArgument');
    const w = String(hi).length;
    const p = (x: number | string): string => String(x).padStart(w, ' ');
    if (a! < lo!) return str(`${p('')}:${p(lo! - 1)}`);
    if (a! > hi!) return str(`${p(hi! + 1)}:${p('')}`);
    const from = lo! + Math.floor((a! - lo!) / step!) * step!;
    return str(`${p(from)}:${p(Math.min(from + step! - 1, hi!))}`);
  }),

  // Nombres
  Round: (args, env) => { // a Decimal rounds exactly (half to even), a Double through its scaled value; no negative digits
    const i = infoOf(env.locale);
    const [x, n] = args;
    if (x === null || x === undefined) return null;
    if (n === null) return fail('typeMismatch');
    const digits = n === undefined ? 0 : toLong(toNum(n, i));
    if (digits < 0) fail('badArgument');
    if (x.t === 'num' && x.d !== undefined) return decValue(decRound(decOf(x.d)!, digits));
    const v = toNum(x, i);
    if (Number.isInteger(v)) return num(v);
    if (digits > 27) fail('badArgument');
    if (x.t === 'num' && x.k === 'cur') { const c = decFromDouble(v); if (c) return num(decNumber(decRound(c, digits)), 'dbl'); } // a Currency is exact (2.345 is a tie), the answer a Double
    return num(roundDouble(v, digits), 'dbl');
  },
  Int: (args, env) => { const [x] = args; return x === null ? null : intFix(x!, infoOf(env.locale), 'floor'); },
  Fix: (args, env) => { const [x] = args; return x === null ? null : intFix(x!, infoOf(env.locale), 'trunc'); },
  Abs: (args, env) => { const [x] = args; if (x === null) return null; if (x!.t === 'num' && x!.d !== undefined) return { t: 'num', v: Math.abs(x!.v), d: x!.d.replace('-', '') }; return num(Math.abs(toNum(x!, infoOf(env.locale))), x!.t === 'num' ? x!.k : undefined); },
  Sgn: strict(([x], i) => num(Math.sign(toNum(x, i)), 'int')),
  Sqr: typed('N', ([x]) => num(Math.sqrt(nonNeg(x as number)), 'dbl')),
  Exp: typed('N', ([x]) => { const r = Math.exp(x as number); return Number.isFinite(r) ? num(r, 'dbl') : fail('overflow'); }),
  Log: typed('N', ([x]) => ((x as number) > 0 ? num(Math.log(x as number), 'dbl') : fail('badArgument'))),
  Sin: typed('N', ([x]) => num(Math.sin(x as number), 'dbl')), Cos: typed('N', ([x]) => num(Math.cos(x as number), 'dbl')),
  Tan: typed('N', ([x]) => num(Math.tan(x as number), 'dbl')), Atn: typed('N', ([x]) => num(Math.atan(x as number), 'dbl')),

  // Conversions
  Val: typed('s', ([s]) => num(valOf(s as string), 'dbl')),
  CStr: typed('A', ([a], i) => str(toText(a as V, i))),
  Str: strict(([a], i) => { // a space for the sign, a point, no zero before it; a date is its text
    if (a.t === 'date') return str(toText(a, i));
    const n = toNum(a, i);
    const t = (a.t === 'num' && a.d !== undefined ? a.d : numberToText(n, POINT)).replace(/^(-?)0\./, '$1.');
    return str((n >= 0 ? ' ' : '') + t);
  }),
  CInt: typed('L', ([n]) => ((n as number) < -32768 || (n as number) > 32767 ? fail('overflow') : num(n as number, 'int'))),
  CLng: typed('L', ([n]) => num(n as number)),
  CDbl: typed('N', ([n]) => num(n as number, 'dbl')),
  CSng: typed('N', ([n]) => { const r = Math.fround(n as number); return Number.isFinite(r) ? num(r, 'sng') : fail('overflow'); }),
  CByte: typed('L', ([n]) => ((n as number) < 0 || (n as number) > 255 ? fail('overflow') : num(n as number, 'int'))),
  CCur: typed('N', ([n]) => {
    const r = Number(roundDecimalString(dec(n as number), 4));
    return Math.abs(r) > 922337203685477.5807 ? fail('overflow') : num(r, 'cur');
  }),
  CVar: (args) => args[0] ?? null,
  RGB: typed('LLL', ([r, g, b]) => ([r, g, b].some((x) => (x as number) < 0) ? fail('badArgument') : num([r, g, b].reduce<number>((c, x, k) => c + Math.min(255, x as number) * 256 ** k, 0)))),
  QBColor: typed('L', ([n]) => ((n as number) >= 0 && (n as number) <= 15 ? num(QB[n as number]!) : fail('badArgument'))),
  CDate: typed('T', ([n]) => ((n as number) < -657434 || (n as number) >= 2958466 ? fail('overflow') : date(n as number))),
  CBool: typed('A', ([a], i) => bool(cbool(a as V, i))),
  VarType: ([a]) => num(a === null ? 1 : a.t === 'str' ? 8 : a.t === 'date' ? 7 : a.t === 'bool' ? 2 : a.t === 'empty' ? 0 : ({ dec: 14, int: 2, sng: 4, cur: 6, dbl: 5, long: 3 })[numKind(a)], 'int'),
  TypeName: ([a]) => str(a === null ? 'Null' : a.t === 'str' ? 'String' : a.t === 'date' ? 'Date' : a.t === 'bool' ? 'Integer' : a.t === 'empty' ? 'Empty' : ({ dec: 'Decimal', int: 'Integer', sng: 'Single', cur: 'Currency', dbl: 'Double', long: 'Long' })[numKind(a)]),

  // Dates
  Date: (_, env) => { const n = env.now(); return date(serialFrom(n.getFullYear(), n.getMonth() + 1, n.getDate())); },
  Time: (_, env) => { const n = env.now(); return date(serialFrom(1899, 12, 30, n.getHours(), n.getMinutes(), n.getSeconds())); },
  Now: (_, env) => {
    const n = env.now();
    return date(serialFrom(n.getFullYear(), n.getMonth() + 1, n.getDate(), n.getHours(), n.getMinutes(), n.getSeconds()));
  },
  Timer: (_, env) => { const n = env.now(); return num(Math.fround(n.getHours() * 3600 + n.getMinutes() * 60 + n.getSeconds() + n.getMilliseconds() / 1000), 'sng'); },
  Year: part('y'), Month: part('mo'), Day: part('d'), Hour: part('h'), Minute: part('mi'), Second: part('s'),
  Weekday: typed('t|l', ([d, first], i, env) => num(weekdayOf(parts(d as number).dow, first === undefined ? 1 : firstDay(first as number, env.locale)), 'int')),
  DateAdd: typed('Snt', ([iv, k, d], i) => date(dateAdd(interval(str(iv as string), i), Math.trunc(k as number), d as number))),
  DateDiff: typed('Stt|ll', ([iv, a, b, fd], i, env) => { const unit = interval(str(iv as string), i); return num(dateDiff(unit, a as number, b as number, unit === 'ww' && fd !== undefined ? firstDay(fd as number, env.locale) : 1)); }),
  DatePart: (args, env) => { // a day-of-week or week rule that is not valid gives Null
    const i = infoOf(env.locale);
    if (args[0] === null || args[1] === null) return null;
    const iv = interval(args[0]!, i);
    const d = toDate(args[1]!, i);
    if (args[2] === null || args[3] === null) return null;
    const fd = args[2] === undefined ? 1 : toLong(toNum(args[2]!, i));
    const fw = args[3] === undefined ? 1 : toLong(toNum(args[3]!, i));
    if (fd < 0 || fd > 7 || fw < 0 || fw > 3) return null;
    const sys = weekInfoOf(env.locale);
    return num(datePart(iv, d, fd === 0 ? sys.first : fd, fw === 0 ? sys.rule : fw));
  },
  DateSerial: typed('LLL', ([y, m, d]) => {
    if ([y, m, d].some((n) => Math.abs(n as number) > 32767)) fail('overflow'); // the arguments are 16-bit Integers
    let year = y as number;
    if (year >= 0 && year <= 99) year = fullYear(year); // two-digit years, the limit of Windows (2049)
    return date(serialFrom(year, m as number, d as number));
  }),
  TimeSerial: typed('LLL', ([h, m, s]) => [h, m, s].some((n) => Math.abs(n as number) > 32767) ? fail('overflow') : date(serialFrom(1899, 12, 30, h as number, m as number, s as number))),
  DateValue: typed('A', ([a], i) => { // the value as text, read as a date (a number alone is no date): its date part
    const v = a as V;
    return date(Math.trunc(v.t === 'date' ? v.v : dateOfText(toText(v, i), i)));
  }),
  TimeValue: typed('A', ([a], i) => {
    const v = a as V;
    const serial = v.t === 'date' ? v.v : dateOfText(toText(v, i), i);
    return date(Math.abs(serial - Math.trunc(serial)));
  }),
  MonthName: typed('L|B', ([m, abbr], i, env) => ((m as number) >= 1 && (m as number) <= 12 ? str(monthName(env.locale, m as number, abbr === undefined ? false : (abbr as boolean))) : fail('badArgument'))),
  WeekdayName: typed('L|BL', ([n, abbr, fd], i, env) => {
    const k = n as number;
    if (k < 1 || k > 7) fail('badArgument');
    return str(weekdayName(env.locale, k, abbr === undefined ? false : (abbr as boolean), fd === undefined ? firstDay(0, env.locale) : firstDay(fd as number, env.locale)));
  }),
  Rnd: typed('N', ([x]) => num(rnd(x as number | undefined), 'sng')),
  IsMissing: () => bool(false),
};
