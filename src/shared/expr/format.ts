// Format: Access's Format function, for numbers, dates and text, named and custom formats, measured against the Access database
// engine on a French PC (reference/access-reference.json). The Format property of a field or a control goes through the same
// code (formatValue). Module pur.
//
// How Access reads a format (all measured):
// - a format with a date or time letter (c d w m q y h n s ttttt AM/PM A/P) is a date format whatever the value is: a number
//   is read as a serial date, and the 0 and # in it are plain characters (Format(1234,"d0") = "180");
// - a format with @ & < > ! and no digit placeholder is a text format: the value is shown as text;
// - otherwise it is a number format (0 # . , % E+ E-); any other character is shown as it is, \x and "..." too.
import { ExprRuntimeError, type Value } from './ast';
// library.ts imports this module as well: these imports are only used when a function runs, never at load, the cycle is harmless.
import { fromSerial, infoOf, numberToTextOf, textToNumber, toSerial, weekNumber, weekdayOf } from './library';
import type { FieldType } from '../field-types';
import { formatCurrency, numberFormat, parseDateTime, type LocaleInfo } from '../locale-format';

export type NamedFormat = 'generalNumber' | 'currency' | 'euro' | 'fixed' | 'standard' | 'percent' | 'scientific'
  | 'generalDate' | 'longDate' | 'mediumDate' | 'shortDate' | 'longTime' | 'mediumTime' | 'shortTime' | 'yesNo' | 'trueFalse' | 'onOff';

const NUMBERS: NamedFormat[] = ['generalNumber', 'currency', 'euro', 'fixed', 'standard', 'percent', 'scientific'];
const DATES: NamedFormat[] = ['generalDate', 'longDate', 'mediumDate', 'shortDate', 'longTime', 'mediumTime', 'shortTime'];
const BOOLS: NamedFormat[] = ['yesNo', 'trueFalse', 'onOff'];
export const FORMATS_BY_TYPE: Record<FieldType, NamedFormat[]> = {
  autoNumber: NUMBERS, number: NUMBERS, currency: NUMBERS, dateTime: DATES, yesNo: BOOLS, shortText: [], longText: [], hyperlink: [], attachment: [],
};

// Valeurs affichées (comme les mots-clés du catalogue), pas des libellés d'interface.
const LABELS: Record<string, Record<'fr' | 'en', [string, string]>> = {
  yesNo: { fr: ['Oui', 'Non'], en: ['Yes', 'No'] },
  trueFalse: { fr: ['Vrai', 'Faux'], en: ['True', 'False'] },
  onOff: { fr: ['Actif', 'Inactif'], en: ['On', 'Off'] },
};

/** Id canonique d'un nom de format nommé, saisi tel quel ou à l'anglaise d'Access (« Short Date », « Yes/No »), casse et espaces ignorés. */
export function namedFormatId(f: string): NamedFormat | undefined {
  const key = f.toLowerCase().replace(/[\s/]/g, '');
  return [...NUMBERS, ...DATES, ...BOOLS].find((n) => n.toLowerCase() === key);
}
const WORDS: Partial<Record<NamedFormat, string>> = {
  generalNumber: 'general number', currency: 'currency', fixed: 'fixed', standard: 'standard', percent: 'percent', scientific: 'scientific',
  generalDate: 'general date', longDate: 'long date', mediumDate: 'medium date', shortDate: 'short date', longTime: 'long time',
  mediumTime: 'medium time', shortTime: 'short time', yesNo: 'yes/no', trueFalse: 'true/false', onOff: 'on/off',
};
/** The Format function's own names: the words exactly (any case; "Short  Date" is a custom format) or an id of the properties. « Euro » is only
 *  a choice of the Format property. */
function functionFormatId(f: string, ids: boolean): NamedFormat | undefined {
  const k = f.toLowerCase();
  return (Object.keys(WORDS) as NamedFormat[]).find((n) => WORDS[n] === k) ?? (ids ? ([...NUMBERS, ...DATES, ...BOOLS].find((n) => n.toLowerCase() === k && n !== 'euro')) : undefined);
}

export interface FormatCtx {
  locale: string; lang: 'fr' | 'en'; decimalPlaces?: 'auto' | number; fourDigitYear?: boolean;
  /** The Format property of a field or a control: « Euro » is a choice there. */
  property?: boolean;
  /** The named formats are asked by id (generalDate…), not by Access's words. */
  ids?: boolean;
  /** Format(d, f, firstDayOfWeek, firstWeekOfYear) (1 = Sunday, 1 = the week of 1 January by default). */
  firstDay?: number; firstWeek?: number;
}

const bad = (): never => { throw new ExprRuntimeError('badArgument'); };
const NBSP = ' ';
const fixSpaces = (s: string): string => s.replace(/ /g, NBSP); // Windows groups with a no-break space (Intl: a narrow one)
const groupSep = (info: LocaleInfo): string => fixSpaces(info.groupSep) || NBSP;

// ---- A number as decimal text: sign, integer digits, decimals (exact, no exponent) ----

interface Dnum { neg: boolean; int: string; frac: string }
const trimInt = (s: string): string => s.replace(/^0+(?=\d)/, '') || '0';
/** The value of a number as decimal text: a Decimal exactly, a Double with its 15 significant digits (as Access). */
export function dnum(x: number, exact?: string): Dnum {
  let t = exact;
  if (t === undefined) {
    if (x === 0) return { neg: false, int: '0', frac: '' };
    const [m, e] = Math.abs(x).toExponential(14).split('e');
    const digits = m!.replace('.', ''), point = 1 + Number(e);
    t = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
    if (x < 0) t = `-${t}`;
  }
  const [i = '0', f = ''] = t.replace('-', '').split('.');
  return { neg: t.startsWith('-'), int: trimInt(i), frac: f.replace(/0+$/, '') };
}
const isZero = (n: Dnum): boolean => n.int === '0' && /^0*$/.test(n.frac);
/** Moves the decimal point `k` places to the right (negative: left). */
function shift(n: Dnum, k: number): Dnum {
  if (k === 0) return n;
  const digits = n.int + n.frac;
  const point = n.int.length + k;
  const t = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
  const [i = '0', f = ''] = t.split('.');
  return { neg: n.neg, int: trimInt(i), frac: f.replace(/0+$/, '') };
}
/** Rounded half away from zero to `k` decimals; the decimals are padded to exactly k. */
function roundTo(n: Dnum, k: number): Dnum {
  let digits = BigInt(n.int + n.frac.slice(0, k).padEnd(k, '0'));
  if (n.frac.length > k && n.frac.charCodeAt(k) >= 53) digits += 1n;
  const s = digits.toString().padStart(k + 1, '0');
  return { neg: n.neg, int: k ? s.slice(0, -k) : s, frac: k ? s.slice(-k) : '' };
}
/** The decimal exponent of the first significant digit (0 for 1.2, -3 for 0.0012, 3 for 1234). */
function magnitude(n: Dnum): number {
  if (n.int !== '0') return n.int.length - 1;
  return -(n.frac.length - n.frac.replace(/^0+/, '').length) - 1;
}
const toReal = (n: Dnum): number => Number(`${n.neg ? '-' : ''}${n.int}.${n.frac || '0'}`);

// ---- Custom format sections ----

type Tok = { lit: string } | { ch: string };
/** Splits on ';' outside quotes and escapes; "..." and \x become literals, [..] (color, condition) and *x (fill) are dropped. */
function sections(format: string): Tok[][] {
  const out: Tok[][] = [[]];
  for (let i = 0; i < format.length; i++) {
    const c = format[i]!;
    const cur = out[out.length - 1]!;
    if (c === '"') {
      const end = format.indexOf('"', i + 1);
      if (end < 0) bad();
      cur.push({ lit: format.slice(i + 1, end) });
      i = end;
    } else if (c === '\\') { if (i + 1 >= format.length) bad(); cur.push({ lit: format[++i]! }); }
    else if (c === ';') out.push([]);
    else if (c === '[') { const end = format.indexOf(']', i + 1); i = end < 0 ? format.length : end; }
    else if (c === '*') i++;
    else cur.push({ ch: c });
  }
  return out;
}
const isCh = (t: Tok | undefined, re: RegExp): t is { ch: string } => t !== undefined && 'ch' in t && re.test(t.ch);
const lit = (t: Tok): string => ('lit' in t ? t.lit : t.ch);
const literals = (s: Tok[]): string => s.map(lit).join('');
const hasDigits = (s: Tok[]): boolean => s.some((t) => isCh(t, /[0#]/));
const hasTextTokens = (s: Tok[]): boolean => s.some((t) => isCh(t, /[@&<>!]/));
const chars = (s: Tok[]): string => s.map((x) => ('ch' in x ? x.ch : '\0')).join('');
/** A date or time letter outside quotes (c d w m q y h n s), or a complete AM/PM, A/P, AMPM, ttttt. */
function hasDateTokens(s: Tok[]): boolean {
  return s.some((t, i) => {
    if (!('ch' in t)) return false;
    if (/[cdwmqyhns]/i.test(t.ch)) return true;
    const rest = chars(s.slice(i, i + 5));
    return /^(am\/pm|a\/p|ampm|ttttt)/i.test(rest);
  });
}

// ---- Numbers ----

/** Digits to the placeholders of the integer part: right to left, the leftmost placeholder also takes the extra digits; a 0 without a digit
 *  shows 0. A comma between placeholders groups the digits; one before them is a plain comma. */
function placeInt(toks: Tok[], digits: string, grouping: boolean, sep: string): string {
  const holders = toks.map((t, i) => (isCh(t, /[0#]/) ? i : -1)).filter((i) => i >= 0);
  if (holders.length === 0) return literals(toks.filter((t) => !isCh(t, /,/))) + digits; // no placeholder: the digits come before the point
  const given = new Map<number, string>();
  let rest = digits;
  holders.slice().reverse().forEach((at, k) => {
    const leftmost = k === holders.length - 1;
    given.set(at, leftmost ? rest : rest.slice(-1));
    rest = leftmost ? '' : rest.slice(0, -1);
  });
  const first = holders[0]!, last = holders[holders.length - 1]!;
  const pieces = toks.map((t, i) => {
    if (given.has(i)) { const d = given.get(i)!; return { d: d === '' && (t as { ch: string }).ch === '0' ? '0' : d }; }
    if (isCh(t, /,/)) return { text: i < first ? ',' : '' }; // a comma before the first placeholder is shown; between them it groups, after the last it scales
    return { text: isCh(t, /%/) ? '%' : lit(t) };
  });
  const between = pieces.some((p, i) => 'text' in p && p.text !== '' && i > first && i < last);
  if (!grouping || between) return pieces.map((p) => ('d' in p ? p.d : p.text)).join('');
  const all = pieces.map((p) => ('d' in p ? p.d : '')).join('');
  const lead = pieces.slice(0, first).map((p) => ('text' in p ? p.text : '')).join('');
  const trail = pieces.slice(last + 1).map((p) => ('text' in p ? p.text : '')).join('');
  return lead + all.replace(/\B(?=(\d{3})+$)/g, sep) + trail;
}

/** The scaling of a number section: each % after the first placeholder multiplies by 100, each comma right after the last integer placeholder divides by 1000. */
function scaling(sec: Tok[]): { pct: number; commas: number; firstHolder: number } {
  const firstHolder = sec.findIndex((t) => isCh(t, /[0#]/));
  const pct = sec.filter((t, i) => isCh(t, /%/) && firstHolder >= 0 && i > firstHolder).length;
  const dot = sec.findIndex((t) => isCh(t, /\./));
  let lastInt = -1;
  sec.forEach((t, i) => { if (isCh(t, /[0#]/) && (dot < 0 || i < dot)) lastInt = i; });
  let commas = 0;
  for (let i = lastInt + 1; lastInt >= 0 && i < sec.length && isCh(sec[i], /,/); i++) commas++;
  return { pct, commas, firstHolder };
}
const decimalsOf = (sec: Tok[]): number => { const dot = sec.findIndex((t) => isCh(t, /\./)); return dot < 0 ? 0 : sec.slice(dot + 1).filter((t) => isCh(t, /[0#]/)).length; };

/** A number through a custom number section (digit placeholders). */
function customNumber(value: Dnum, sec: Tok[], info: LocaleInfo, minus: boolean): string {
  const sc = scaling(sec);
  let n = shift(value, 2 * sc.pct - 3 * sc.commas);
  const eAt = sec.findIndex((t, i) => isCh(t, /[eE]/) && isCh(sec[i + 1], /[+-]/) && sec.slice(0, i).some((x) => isCh(x, /[0#]/)));
  const bareE = sec.findIndex((t, i) => isCh(t, /[eE]/) && !isCh(sec[i + 1], /[+-]/) && sec.slice(0, i).some((x) => isCh(x, /[0#]/)));
  const main = eAt < 0 ? sec : sec.slice(0, eAt);
  const dot = main.findIndex((t) => isCh(t, /\./));
  const intToks = (dot < 0 ? main : main.slice(0, dot)).filter((_t, i) => i !== bareE);
  const fracToks = dot < 0 ? [] : main.slice(dot + 1);
  const intHolders = intToks.filter((t) => isCh(t, /[0#]/)).length;
  const fracHolders = fracToks.filter((t) => isCh(t, /[0#]/)).length;
  const zeroInt = intToks.filter((t) => isCh(t, /0/)).length;
  const holderAt = intToks.map((t, i) => (isCh(t, /[0#]/) ? i : -1)).filter((i) => i >= 0);
  const grouping = holderAt.length > 1 && intToks.some((t, i) => isCh(t, /,/) && i > holderAt[0]! && i < holderAt[holderAt.length - 1]!);
  let expText = '';
  let r: Dnum;
  if (eAt >= 0) { // mantissa with one digit before the point per integer placeholder (at least one)
    const m = Math.max(intHolders, 1);
    let e = isZero(n) ? 0 : magnitude(n) + 1 - m;
    r = roundTo(shift(n, -e), fracHolders);
    if (!isZero(n) && r.int.length > m) { e += 1; r = roundTo(shift(n, -e), fracHolders); } // 9.99 -> 10.0
    const sign = (sec[eAt + 1] as { ch: string }).ch;
    let width = 0;
    while (isCh(sec[eAt + 2 + width], /0/)) width++;
    expText = `${(sec[eAt] as { ch: string }).ch}${e < 0 ? '-' : sign === '+' ? '+' : ''}${String(Math.abs(e)).padStart(width, '0')}`;
  } else r = roundTo(n, fracHolders);
  // the integer digits; a zero is a digit only when the format has a 0 placeholder (or in a scientific mantissa)
  let digits = r.int === '0' && zeroInt === 0 && eAt < 0 ? '' : r.int;
  if (eAt >= 0 && isZero(n)) digits = '0'.repeat(Math.max(intHolders, 1));
  const intText = placeInt(intToks, digits, grouping, groupSep(info));
  // the fraction: digits left to right; a '#' beyond the last non-zero digit shows nothing
  const zeroFrac = fracToks.filter((t) => isCh(t, /0/)).length;
  let fd = r.frac;
  while (fd.length > zeroFrac && fd.endsWith('0')) fd = fd.slice(0, -1);
  let fracText = '';
  let k = 0;
  for (const t of fracToks) {
    if (isCh(t, /[0#]/)) { fracText += k < fd.length ? fd[k] : t.ch === '0' ? '0' : ''; k++; }
    else if (isCh(t, /,/)) continue;
    else if (isCh(t, /%/)) fracText += '%';
    else fracText += lit(t);
  }
  const tail = eAt >= 0 ? expText + literals(sec.slice(eAt + 2).filter((t) => !isCh(t, /0/))) : '';
  return (minus ? '-' : '') + intText + (dot >= 0 ? info.decimalSep + fracText : '') + tail;
}

/** The currency symbol of a region and where it goes: a space before the symbol after the digits (France), none before it. */
function currencyPattern(locale: string, code?: string): { symbol: string; before: boolean; gap: string } {
  const sample = new Intl.NumberFormat(locale, { style: 'currency', currency: code && code !== 'currency' ? code : regionCurrency(locale), currencyDisplay: 'symbol' }).formatToParts(1234.5);
  const at = sample.findIndex((p) => p.type === 'currency');
  const symbol = sample[at]!.value;
  const first = sample.findIndex((p) => p.type === 'integer');
  const before = at < first;
  const gapPart = before ? sample[at + 1] : sample[at - 1];
  return { symbol, before, gap: gapPart?.type === 'literal' ? ' ' : '' };
}
const regionCurrency = (locale: string): string => {
  const loc = new Intl.Locale(locale);
  return ({ FR: 'EUR', BE: 'EUR', LU: 'EUR', DE: 'EUR', AT: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', PT: 'EUR', IE: 'EUR', FI: 'EUR', GR: 'EUR', CH: 'CHF', CA: 'CAD', US: 'USD', GB: 'GBP' } as Record<string, string>)[loc.region ?? loc.maximize().region ?? ''] ?? 'USD';
};
/** A number as a currency amount: grouped digits and decimals from the exact value, the sign in front, the symbol where the region puts it. */
function currencyText(n: Dnum, dp: number, ctx: FormatCtx, info: LocaleInfo, code: string, group: boolean, lead: boolean, parens: boolean): string {
  const pat = currencyPattern(ctx.locale, code);
  const r = roundTo(n, dp);
  const neg = n.neg && !isZero(r);
  let digits = (group ? r.int.replace(/\B(?=(\d{3})+$)/g, groupSep(info)) : r.int) + (dp ? info.decimalSep + r.frac : '');
  if (!lead && r.int === '0' && dp) digits = digits.slice(1); // no zero before the point
  const body = pat.before ? `${pat.symbol}${pat.gap}${digits}` : `${digits}${pat.gap}${pat.symbol}`;
  return neg ? (parens ? `(${body})` : `-${body}`) : body;
}

function namedNumber(n: Dnum, f: NamedFormat, ctx: FormatCtx, info: LocaleInfo, plainText: string): string {
  const dp = typeof ctx.decimalPlaces === 'number' ? ctx.decimalPlaces : 2;
  const body = (d: Dnum, k: number, group: boolean): string => {
    const r = roundTo(d, k);
    return (group ? r.int.replace(/\B(?=(\d{3})+$)/g, groupSep(info)) : r.int) + (k ? info.decimalSep + r.frac : '');
  };
  const sign = (d: Dnum, k: number): string => (d.neg && !isZero(roundTo(d, k)) ? '-' : '');
  switch (f) {
    case 'generalNumber': return plainText;
    case 'fixed': return sign(n, dp) + body(n, dp, false);
    case 'standard': return sign(n, dp) + body(n, dp, true);
    case 'percent': { const p = shift(n, 2); return `${sign(p, dp)}${body(p, dp, false)}%`; }
    case 'currency': return currencyText(n, dp, ctx, info, 'currency', true, true, false);
    case 'euro': return currencyText(n, dp, ctx, info, 'EUR', true, true, false);
    default: { // scientific: 1,23E+03
      if (isZero(n)) return `0${dp ? info.decimalSep + '0'.repeat(dp) : ''}E+00`;
      let e = magnitude(n);
      let r = roundTo(shift(n, -e), dp);
      if (r.int.length > 1) { e += 1; r = roundTo(shift(n, -e), dp); }
      return `${n.neg ? '-' : ''}${r.int}${dp ? info.decimalSep + r.frac : ''}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
    }
  }
}

// ---- Dates ----

interface DateParts { y: number; mo: number; d: number; h: number; mi: number; s: number; dow: number; at: Date }
function dateParts(serial: number): DateParts {
  const [y, mo, d, h, mi, s] = fromSerial(serial).split(/[- :]/).map(Number) as [number, number, number, number, number, number];
  const at = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  at.setUTCFullYear(y);
  return { y, mo, d, h, mi, s, dow: at.getUTCDay(), at };
}
const dayOfYear = (p: DateParts): number => Math.round((Date.UTC(p.y, p.mo - 1, p.d) - Date.UTC(p.y, 0, 1)) / 86400000) + 1;
const two = (n: number): string => String(n).padStart(2, '0');
const dtf = (locale: string, o: Intl.DateTimeFormatOptions, at: Date): string => new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' }).format(at);
/** A month's short name without Windows' trailing point (janv, févr). */
const monthShort = (locale: string, at: Date): string => dtf(locale, { month: 'short' }, at).replace(/\.$/, '');
/** AM / PM of the region (French Windows has none: empty). */
const designator = (locale: string, h: number): string => (locale.toLowerCase().startsWith('fr') ? ''
  : new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2000, 0, 1, h))).find((x) => x.type === 'dayPeriod')?.value ?? (h < 12 ? 'AM' : 'PM'));
const shortDate = (p: DateParts, locale: string): string => new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).formatToParts(p.at).map((x) => (x.type === 'year' ? x.value.padStart(4, '0') : x.value)).join('');
const longDate = (p: DateParts, locale: string): string => new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).formatToParts(p.at).map((x) => (x.type === 'year' ? x.value.padStart(4, '0') : x.value)).join('');
function longTime(p: DateParts, locale: string): string {
  const t = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).formatToParts(p.at);
  const h24 = !t.some((x) => x.type === 'dayPeriod');
  return t.map((x) => (x.type === 'hour' && h24 ? x.value.padStart(2, '0') : x.value)).join('');
}
/** General Date: the date and the time; the date alone at midnight; the time alone when the date part is zero (CStr of a date). */
export function generalDateOf(serial: number, locale: string): string {
  const p = dateParts(serial);
  if (serial > -1 && serial < 1) return longTime(p, locale);
  return p.h || p.mi || p.s ? `${shortDate(p, locale)} ${longTime(p, locale)}` : shortDate(p, locale);
}

function namedDate(serial: number, f: NamedFormat, ctx: FormatCtx): string {
  const p = dateParts(serial);
  const loc = ctx.locale;
  switch (f) {
    case 'longDate': return longDate(p, loc);
    case 'mediumDate': return `${two(p.d)}-${monthShort(loc, p.at)}-${two(p.y % 100)}`;
    case 'shortDate': return shortDate(p, loc);
    case 'longTime': return longTime(p, loc);
    case 'mediumTime': return `${two(p.h % 12 || 12)}:${two(p.mi)} ${designator(loc, p.h)}`;
    case 'shortTime': return `${two(p.h)}:${two(p.mi)}`;
    default: return generalDateOf(serial, loc);
  }
}

/** A custom date format: letters are tokens (greedy, as Access), the rest is shown as it is. */
function customDate(serial: number, sec: Tok[], ctx: FormatCtx): string {
  const p = dateParts(serial);
  const loc = ctx.locale;
  const info = infoOf(loc);
  const items: ({ tok: string } | { text: string })[] = [];
  for (let i = 0; i < sec.length;) {
    const t = sec[i]!;
    if (!('ch' in t)) { items.push({ text: t.lit }); i++; continue; }
    const rest = chars(sec.slice(i));
    let m = /^(am\/pm|a\/p|ampm|ttttt)/i.exec(rest);
    if (m) { items.push({ tok: m[0] }); i += m[0].length; continue; }
    m = /^(d{1,6}|m{1,4}|y{1,4}|h{1,2}|n{1,2}|s{1,2}|w{1,2}|[cq])/i.exec(rest);
    if (m) {
      let tok = m[0];
      if (/^y{3}$/i.test(tok)) tok = tok.slice(0, 2); // yyy is yy then y
      items.push({ tok }); i += tok.length; continue;
    }
    items.push({ text: t.ch === '/' ? info.dateSep : t.ch }); i++;
  }
  const twelve = items.some((z) => 'tok' in z && /^(am\/pm|a\/p|ampm)$/i.test(z.tok));
  const toks = items.map((x) => ('tok' in x ? x.tok.toLowerCase() : null));
  const h12 = p.h % 12 || 12;
  return items.map((x, idx) => {
    if (!('tok' in x)) return x.text;
    let t = x.tok.toLowerCase();
    if (t === 'm' || t === 'mm') { // minutes only right after h / hh (so mm:ss is month:second, as Access)
      const prev = toks.slice(0, idx).reverse().find((k) => k !== null);
      if (prev && /^h{1,2}$/.test(prev)) t = t === 'm' ? 'n' : 'nn';
    }
    switch (t) {
      case 'c': return generalDateOf(serial, loc);
      case 'd': return String(p.d); case 'dd': return two(p.d);
      case 'ddd': return dtf(loc, { weekday: 'short' }, p.at); case 'dddd': return dtf(loc, { weekday: 'long' }, p.at);
      case 'ddddd': return shortDate(p, loc); case 'dddddd': return longDate(p, loc);
      case 'w': return String(weekdayOf(p.dow, ctx.firstDay ?? 1)); case 'ww': return String(weekNumber(p.y, p.mo, p.d, ctx.firstDay ?? 1, ctx.firstWeek ?? 1));
      case 'm': return String(p.mo); case 'mm': return two(p.mo); case 'mmm': return monthShort(loc, p.at); case 'mmmm': return dtf(loc, { month: 'long' }, p.at);
      case 'q': return String(Math.ceil(p.mo / 3)); case 'y': return String(dayOfYear(p));
      case 'yy': return ctx.fourDigitYear ? String(p.y).padStart(4, '0') : two(p.y % 100); case 'yyyy': return String(p.y).padStart(4, '0');
      case 'h': return String(twelve ? h12 : p.h); case 'hh': return two(twelve ? h12 : p.h);
      case 'n': return String(p.mi); case 'nn': return two(p.mi); case 's': return String(p.s); case 'ss': return two(p.s);
      case 'ttttt': return longTime(p, loc);
      case 'am/pm': return x.tok === 'AM/PM' ? (p.h < 12 ? 'AM' : 'PM') : x.tok === 'am/pm' ? (p.h < 12 ? 'am' : 'pm') : (p.h < 12 ? 'Am' : 'Pm');
      case 'a/p': return x.tok === 'A/P' ? (p.h < 12 ? 'A' : 'P') : (p.h < 12 ? 'a' : 'p');
      case 'ampm': return designator(loc, p.h);
      default: return x.tok;
    }
  }).join('');
}

// ---- Text ----

/** A text through a text section (@ & < > !): the characters fill the placeholders, as Access. */
function customText(s: string, sec: Tok[]): string {
  const upper = sec.some((t) => isCh(t, />/)), lower = sec.some((t) => isCh(t, /</));
  const forceLeft = sec.some((t) => isCh(t, /!/));
  const cs = [...(upper ? s.toUpperCase() : lower ? s.toLowerCase() : s)];
  const slots = sec.filter((t) => isCh(t, /[@&]/)).length;
  const n = cs.length;
  if (slots === 0) return literals(sec.filter((t) => !isCh(t, /[<>!]/))) + (forceLeft ? '' : cs.join('')); // a format of < or > alone changes the case; of ! alone shows nothing
  // left to right when the text fills every placeholder (or with '!'); otherwise right aligned, the first placeholders empty
  const offset = forceLeft ? 0 : Math.max(0, slots - n);
  const skip = forceLeft && n > slots ? n - slots : 0; // '!' keeps the last characters that fit
  let seen = 0, used = 0;
  let out = '';
  for (const t of sec) {
    if (isCh(t, /[<>!]/)) continue;
    if (isCh(t, /[@&]/)) {
      const at = seen - offset + skip;
      seen++;
      if (at >= 0 && at < n) { out += cs[at]; used = at + 1; } else out += t.ch === '@' ? ' ' : '';
    } else out += lit(t);
  }
  if (!forceLeft && n > slots) out += cs.slice(used).join(''); // the characters left over come after the last placeholder and its literals
  return out;
}

// ---- Entry points ----

const asNumber = (v: Value): number | null => (v === null || v.t === 'str' ? null : v.t === 'empty' ? 0 : v.t === 'bool' ? (v.v ? -1 : 0) : v.v);

/** What Format(v) gives without a format: a number as General Number, a date as General Date, a text as it is, a Yes/No as -1 / 0. */
function plain(v: Value, ctx: FormatCtx): string {
  if (v === null || v.t === 'empty') return '';
  switch (v.t) {
    case 'str': return v.v;
    case 'num': return numberToTextOf(v, infoOf(ctx.locale));
    case 'bool': return ctx.property ? LABELS.trueFalse![ctx.lang][v.v ? 0 : 1]! : v.v ? '-1' : '0'; // a control shows Vrai / Faux in the user's language, the Format function gives -1 / 0
    case 'date': return generalDateOf(v.v, ctx.locale);
  }
}

/** The number a text stands for when a number format is applied to it: the region's number, with % (÷100), parentheses and a trailing minus. */
function textNumber(s: string, info: LocaleInfo): Dnum | null {
  const m = /^(\()?([+-]?[\d\s  .,]*\d[\d.,]*|[+-]?[.,]\d+)(\))?([-%])?$/.exec(s.trim());
  if (!m || !!m[1] !== !!m[3]) return null;
  let body = m[2]!.replace(/[\s  ]/g, '');
  if (info.groupSep) body = body.split(info.groupSep.replace(/ /g, NBSP)).join('').split(info.groupSep).join('');
  if (info.decimalSep !== '.' && body.includes('.')) return null;
  body = body.replace(info.decimalSep, '.');
  const neg = body.startsWith('-') !== (!!m[1] || m[4] === '-');
  body = body.replace(/^[+-]/, '');
  if (!/^\d*\.?\d*$/.test(body) || !/\d/.test(body)) return null;
  const d = dnum(0, `${neg ? '-' : ''}${body}`);
  return m[4] === '%' ? shift(d, -2) : d;
}

/** A number through a number section chosen by its sign (second: negative, third: zero; an empty one stands for the first). */
function numberSection(n: Dnum, secs: Tok[][], info: LocaleInfo): string {
  const first = secs[0]!;
  const pick = (which: 1 | 2): Tok[] | undefined => (secs[which]?.length ? secs[which] : undefined);
  let sec = first;
  let own = false; // the section is the negative one: the minus sign is not added
  let zero = isZero(n);
  const choose = (kind: 'pos' | 'neg' | 'zero'): void => {
    const s = kind === 'neg' ? pick(1) : kind === 'zero' ? pick(2) : undefined;
    [sec, own] = s ? [s, kind === 'neg'] : [first, false];
  };
  choose(zero ? 'zero' : n.neg ? 'neg' : 'pos');
  if (!zero && hasDigits(sec)) { // a value that rounds to zero in the digits shown is zero
    const sc = scaling(sec);
    if (isZero(roundTo(shift(n, 2 * sc.pct - 3 * sc.commas), decimalsOf(sec)))) { zero = true; choose('zero'); }
  }
  const number = hasDigits(sec) || sec.some((t) => isCh(t, /\./));
  if (!number) { const text = literals(sec.filter((t) => !isCh(t, /[<>!@&]/))); return text === '' ? '' : (n.neg && !zero && !own ? '-' : '') + text; } // a text only: -x for a negative number
  return customNumber(n, sec, info, n.neg && !zero && !own);
}

type Mode = 'number' | 'date' | 'text';
/** What a format is for: the first placeholder or letter decides (Format(1234,"d0") is a date, "x0y" a number), the date and time separators
 *  / and : count as a date; a format with none is a number format of its literals. */
function modeOf(sec: Tok[]): Mode {
  for (let i = 0; i < sec.length; i++) {
    const t = sec[i]!;
    if (!('ch' in t)) continue;
    if (/[0#]/.test(t.ch)) return 'number';
    if (/[@&<>!]/.test(t.ch)) return 'text';
    if (/[cdwmqyhns/:]/i.test(t.ch) || /^(am\/pm|a\/p|ampm|ttttt)/i.test(chars(sec.slice(i, i + 5)))) return 'date';
  }
  return 'number';
}

function formatNumeric(n: Dnum, real: number, secs: Tok[][], ctx: FormatCtx): string {
  return modeOf(secs[0]!) === 'date' ? customDate(real, secs[0]!, ctx) : numberSection(n, secs, infoOf(ctx.locale));
}

/** A text as the number or the date it stands for (a number format on "5", on "15/03/2026"); null when it is neither. */
export function textValue(s: string, info: LocaleInfo): { n: Dnum; real: number } | null {
  const tn = textNumber(s, info);
  if (tn) return { n: tn, real: toReal(tn) };
  const n = textToNumber(s, info);
  if (n !== null) return { n: dnum(n), real: n };
  const iso = parseDateTime(s, info, true);
  return iso === null ? null : { n: dnum(toSerial(iso)), real: toSerial(iso) };
}

function format(v: Value, f: string | undefined, ctx: FormatCtx): string {
  const info = infoOf(ctx.locale);
  if (f === undefined || f === '') return plain(v, ctx);
  const named = ctx.property ? namedFormatId(f) : functionFormatId(f, ctx.ids === true);
  if (named) {
    if (v === null) return '';
    let nv: { v: number; d?: string; k?: string } | undefined = v.t === 'num' ? v : undefined;
    if (v.t === 'str') {
      const tv = v.v === '' ? null : textValue(v.v, info);
      if (!tv) return v.v;
      nv = { v: tv.real };
      v = { t: 'num', v: tv.real };
    }
    const n = asNumber(v);
    if (n === null || !Number.isFinite(n)) return plain(v, ctx);
    if (BOOLS.includes(named)) return LABELS[named]![ctx.lang][n !== 0 ? 0 : 1]!;
    if (NUMBERS.includes(named)) return namedNumber(nv ? dnum(nv.v, nv.d) : dnum(n), named, ctx, info, plain(v.t === 'bool' ? v : { t: 'num', v: n, ...(nv?.d !== undefined ? { d: nv.d } : {}), ...(nv?.k === 'sng' ? { k: 'sng' as const } : {}) }, ctx));
    return v.t === 'empty' ? '' : namedDate(n, named, ctx);
  }
  const secs = sections(f);
  const first = secs[0]!;
  if (secs.length === 1 && first.length === 0) return /^\s*\[[^\]]*\]\s*$/.test(f) ? plain(v, ctx) : ''; // nothing but a colour: no format
  const mode = modeOf(first);
  if (v === null || (v.t === 'str' && v.v === '') || (v.t === 'empty' && mode === 'text')) {
    if (mode === 'text') return secs[1] ? customText('', secs[1]) : '';
    if (v !== null) return '';
    return secs[3] ? (hasDigits(secs[3]) ? customNumber(dnum(0), secs[3], info, false) : literals(secs[3])) : ''; // Null: the fourth section, as a zero
  }
  if (mode === 'text') return customText(plain(v, ctx), first);
  if (v.t === 'str') {
    const tv = textValue(v.v, info);
    return tv ? formatNumeric(tv.n, tv.real, secs, ctx) : v.v; // a text that is no number and no date stays as it is
  }
  const n = asNumber(v)!;
  if (!Number.isFinite(n)) return plain(v, ctx);
  return formatNumeric(v.t === 'num' ? dnum(v.v, v.d) : dnum(n), n, secs, ctx);
}

/** Format for display (a datasheet cell, a control's Format property): a format that cannot be read shows the plain value. */
export function formatValue(v: Value, f: string | undefined, ctx: FormatCtx): string {
  try { return format(v, f, { ...ctx, property: true }); } catch (e) {
    if (!(e instanceof ExprRuntimeError)) throw e;
    return plain(v, ctx);
  }
}
/** The Format function: a format that cannot be read is an error, as in Access. */
export function formatStrict(v: Value, f: string | undefined, ctx: FormatCtx): string { return format(v, f, ctx); }

/** FormatNumber, FormatCurrency, FormatPercent: digits after the point (-1: the region's, 2), leading digit, parentheses for negatives, grouping (-1 yes, 0 no, -2 the region's). */
export function formatNumberFn(kind: 'number' | 'currency' | 'percent', v: { v: number; d?: string }, digits: number, leading: number, parens: number, group: number, ctx: FormatCtx): string {
  const info = infoOf(ctx.locale);
  const k = digits < 0 ? 2 : digits;
  let n = dnum(v.v, v.d);
  if (kind === 'percent') n = shift(n, 2);
  const r = roundTo(n, k);
  const neg = n.neg && !isZero(r);
  const int = group === 0 ? r.int : r.int.replace(/\B(?=(\d{3})+$)/g, groupSep(info));
  let body = int + (k ? info.decimalSep + r.frac : '');
  if (leading === 0 && r.int === '0' && k) body = body.slice(1);
  let text = kind === 'percent' ? `${body}%` : body;
  if (kind === 'currency') return currencyText(n, k, ctx, info, 'currency', group !== 0, leading !== 0, parens === -1);
  return neg ? (parens === -1 ? `(${text})` : `-${text}`) : text;
}
