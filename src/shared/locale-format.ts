// Lecture et affichage des nombres et dates selon les paramètres régionaux.
// Module pur (Intl standard uniquement) : utilisable dans le processus principal et le rendu.
import { trimEndOf } from './trim-end';

export interface LocaleInfo {
  locale: string;
  decimalSep: string;
  groupSep: string;
  dateOrder: 'DMY' | 'MDY' | 'YMD';
  dateSep: string;
}

/** The system locale as a tag Intl accepts: Linux gives POSIX forms (`en-US@posix` under LANG=C, `de-DE@euro`) that it rejects. */
export function regionTag(tag: string): string {
  try {
    return Intl.getCanonicalLocales(tag.split('@')[0])[0] ?? 'en-US';
  } catch {
    return 'en-US';
  }
}

export function localeInfo(locale: string): LocaleInfo {
  const num = new Intl.NumberFormat(locale).formatToParts(123456.7);
  const decimalSep = num.find((p) => p.type === 'decimal')?.value ?? '.';
  const groupSep = num.find((p) => p.type === 'group')?.value ?? '';
  const date = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' })
    .formatToParts(new Date(Date.UTC(2026, 9, 21)));
  const letters = { day: 'D', month: 'M', year: 'Y' } as Record<string, string>;
  const order = date.map((p) => letters[p.type] ?? '').join('');
  const dateOrder = order === 'MDY' || order === 'YMD' ? order : 'DMY';
  const dateSep = date.find((p) => p.type === 'literal')?.value.trim() || '/';
  return { locale, decimalSep, groupSep, dateOrder, dateSep };
}

const GROUP_SPACES = /[   ]/g;

/** Forme canonique : '-' facultatif, chiffres, '.' facultatif ; sans zéro superflu. */
export function parseDecimal(text: string, info: LocaleInfo): string | null {
  let s = text.trim().replace(GROUP_SPACES, '');
  if (info.groupSep) s = s.split(info.groupSep).join('');
  s = s.split(info.decimalSep).join('.');
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || !(m[2] || m[3])) return null;
  const int = m[2].replace(/^0+/, '') || '0';
  const frac = trimEndOf(m[3] ?? '', '0');
  const body = frac ? `${int}.${frac}` : int;
  return m[1] === '-' && body !== '0' ? `-${body}` : body;
}

export function parseNumber(text: string, info: LocaleInfo): number | null {
  const d = parseDecimal(text, info);
  return d === null ? null : Number(d);
}

/** Arrondi bancaire sur la chaîne décimale ; le résultat a exactement `digits` décimales. */
export function roundDecimalString(s: string, digits: number): string {
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(s.trim());
  if (!m) return s;
  const frac = m[3] ?? '';
  let kept = BigInt(m[2] + frac.slice(0, digits).padEnd(digits, '0'));
  const rest = frac.slice(digits);
  if (rest) {
    const first = rest.charCodeAt(0) - 48;
    const tail = /[1-9]/.test(rest.slice(1));
    if (first > 5 || (first === 5 && (tail || kept % 2n === 1n))) kept += 1n;
  }
  const str = kept.toString().padStart(digits + 1, '0');
  const body = digits ? `${str.slice(0, -digits)}.${str.slice(-digits)}` : str;
  return m[1] && kept !== 0n ? `-${body}` : body;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

function validDate(y: number, mo: number, d: number): boolean {
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  return d <= days;
}

function parseTime(text: string): [number, number, number] | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2]), se = Number(m[3] ?? 0);
  if (m[4]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[4].toLowerCase() === 'pm' ? 12 : 0);
  }
  return h > 23 || mi > 59 || se > 59 ? null : [h, mi, se];
}


// ---- Dates as Access reads a text (CDate, IsDate, a #date# literal, Format on a text) ----

const foldWord = (w: string): string => w.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\.$/, '');
const monthWords = new Map<string, Map<string, number>>();
/** Month names (long and short, the region's and English) -> month number. */
function monthNames(locale: string): Map<string, number> {
  let m = monthWords.get(locale);
  if (!m) {
    m = new Map();
    const longs: string[] = [];
    for (const style of ['long', 'short'] as const) {
      const f = new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' });
      for (let i = 0; i < 12; i++) { const w = foldWord(f.format(new Date(Date.UTC(2000, i, 1)))); m.set(w, i + 1); if (style === 'long') longs[i] = w; }
    }
    // three letters or more of one long name: jan, mar, sept (not when two names begin so: jui is juin or juillet)
    for (let len = 3; len <= 9; len++) {
      const seen = new Map<string, number | null>();
      longs.forEach((w, i) => { const p = w.slice(0, len); if (p.length === len) seen.set(p, seen.has(p) ? null : i + 1); });
      for (const [p, mo] of seen) if (mo !== null && !m.has(p)) m.set(p, mo);
    }
    monthWords.set(locale, m);
  }
  return m;
}
/** The last year a two-digit year can mean: 00-49 are 2000-2049, 50-99 are 1950-1999 (Windows' limit, measured with DateSerial, CDate and date texts). One place. */
export const TWO_DIGIT_YEAR_LAST = 49;
export const fullYear = (y: number): number => (y <= TWO_DIGIT_YEAR_LAST ? 2000 + y : 1900 + y);
const yearOf = (digits: string): number => {
  const y = Number(digits);
  return digits.length <= 2 ? fullYear(y) : y;
};
const isYear = (digits: string): boolean => digits.length >= 3 || Number(digits) > 31;

/** A text as Access reads a date: a date and/or a time, the region's order (the other when it cannot be), month names, two-digit years, no
 *  year (this one), no ISO "T". 'YYYY-MM-DD HH:MM:SS' or null. */
export function parseDateAccess(text: string, info: LocaleInfo, now: Date = new Date()): string | null {
  let s = text.trim();
  if (!s) return null;
  // time: h:mm[:ss] [AM|PM] at the end (or the start), or h.m alone
  let time: [number, number, number] | null = null;
  const tm = /(?:^|\s)(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\s*([AaPp][Mm]?)?$/.exec(s) ?? /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\s*([AaPp][Mm]?)?(?:\s+|$)/.exec(s);
  if (tm) {
    let h = Number(tm[1]);
    const mi = Number(tm[2]), se = Number(tm[3] ?? 0);
    if (tm[4]) { if (h < 1 || h > 24) return null; if (h <= 12) h = (h % 12) + (tm[4].toLowerCase().startsWith('p') ? 12 : 0); }
    if (h > 23 || mi > 59 || se > 59) return null;
    time = [h, mi, se];
    s = s.replace(tm[0], ' ').trim();
  } else if (/^\d{1,2}\.\d{1,2}$/.test(s) && info.dateSep !== '.') {
    const [h, mi] = s.split('.').map(Number) as [number, number];
    return h > 23 || mi > 59 ? null : `1899-12-30 ${pad(h)}:${pad(mi)}:00`;
  }
  const stamp = (y: number, mo: number, d: number): string | null =>
    y >= 100 && y <= 9999 && validDate(y, mo, d) ? `${pad(y, 4)}-${pad(mo)}-${pad(d)} ${pad(time?.[0] ?? 0)}:${pad(time?.[1] ?? 0)}:${pad(time?.[2] ?? 0)}` : null;
  if (s === '') return time ? stamp(1899, 12, 30) : null;
  if (/^[-+]/.test(s) || (/[.]/.test(s.replace(/[\p{L}]+\./gu, '')) && info.dateSep !== '.')) return null; // 15.03.2026 is no date in France, nor is -1,5
  const month = monthNames(info.locale);
  const words = s.match(/\p{L}+\.?|\d+/gu);
  if (!words || words.join('').length < s.replace(/[\s/\-.,]/g, '').length) return null; // anything else in the text
  if (!/^[\p{L}\d\s/\-.,]+$/u.test(s)) return null;
  const year = now.getFullYear();
  const nums = words.filter((w) => /^\d/.test(w));
  const names = words.filter((w) => !/^\d/.test(w));
  if (names.length > 1) return null;
  if (names.length === 1) {
    const mo = month.get(foldWord(names[0]!));
    if (!mo || s.includes(',')) return null; // "March 15, 2026" is no date
    if (nums.length === 1) return isYear(nums[0]!) ? stamp(yearOf(nums[0]!), mo, 1) : stamp(year, mo, Number(nums[0]));
    if (nums.length !== 2) return null;
    const [a, b] = nums as [string, string];
    return isYear(a) && !isYear(b) ? stamp(yearOf(a), mo, Number(b)) : stamp(yearOf(b), mo, Number(a));
  }
  if (nums.length === 2) {
    const [a, b] = nums as [string, string];
    if (isYear(a)) return stamp(yearOf(a), Number(b), 1); // 2026-03
    if (isYear(b)) return stamp(yearOf(b), Number(a), 1); // 03/2026
    const [dayFirst, mo, d] = info.dateOrder === 'MDY' ? [false, Number(a), Number(b)] : [true, Number(b), Number(a)];
    void dayFirst;
    return mo > 12 && d <= 12 ? stamp(year, d, mo) : stamp(year, mo, d);
  }
  if (nums.length !== 3) return null;
  const [a, b, c] = nums as [string, string, string];
  if (isYear(a) && a.length >= 3) return stamp(yearOf(a), Number(b), Number(c)); // 2026/03/15, 2026-3-5
  const [d, mo] = info.dateOrder === 'MDY' ? [Number(b), Number(a)] : info.dateOrder === 'YMD' ? [Number(c), Number(b)] : [Number(a), Number(b)];
  const y = info.dateOrder === 'YMD' ? yearOf(a) : yearOf(c);
  if (info.dateOrder === 'YMD') return mo > 12 && d <= 12 ? stamp(y, d, mo) : stamp(y, mo, d);
  return mo > 12 && d <= 12 ? stamp(y, d, mo) : stamp(y, mo, d);
}

/** Renvoie 'YYYY-MM-DD HH:MM:SS' ou null. `access`: as Access's expressions read a text (parseDateAccess), not as a cell or an import does. */
export function parseDateTime(text: string, info: LocaleInfo, access = false): string | null {
  if (access) return parseDateAccess(text, info);
  const s = text.trim();
  // Years 100 to 9999, as in Access (0050 would be shown as 50 and read back as 1950).
  const out = (y: number, mo: number, d: number, t: [number, number, number]): string | null =>
    y >= 100 && y <= 9999 && validDate(y, mo, d) ? `${pad(y, 4)}-${pad(mo)}-${pad(d)} ${pad(t[0])}:${pad(t[1])}:${pad(t[2])}` : null;

  const timeOnly = parseTime(s);
  if (timeOnly) return out(1899, 12, 30, timeOnly);

  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](.+))?$/.exec(s);
  let y: number, mo: number, d: number, timeText: string | undefined;
  if (iso) {
    [y, mo, d, timeText] = [Number(iso[1]), Number(iso[2]), Number(iso[3]), iso[4]];
  } else {
    const m = /^(\d{1,4})[./-](\d{1,4})[./-](\d{1,4})(?:\s+(.+))?$/.exec(s)
      ?? (info.dateSep.length === 1 && !/[\d\s]/.test(info.dateSep)
        ? new RegExp(`^(\\d{1,4})\\${info.dateSep}(\\d{1,4})\\${info.dateSep}(\\d{1,4})(?:\\s+(.+))?$`).exec(s)
        : null);
    if (!m) return null;
    const part = { D: m[1], M: m[2], Y: m[3] } as Record<string, string>;
    const o = info.dateOrder;
    const raw = [m[1], m[2], m[3]];
    [part.D, part.M, part.Y] = [raw[o.indexOf('D')], raw[o.indexOf('M')], raw[o.indexOf('Y')]];
    if (part.Y.length === 3) return null;
    d = Number(part.D); mo = Number(part.M); y = Number(part.Y);
    if (part.Y.length <= 2) y = fullYear(y);
    timeText = m[4];
  }
  const t = timeText === undefined ? ([0, 0, 0] as [number, number, number]) : parseTime(timeText.trim());
  return t ? out(y, mo, d, t) : null;
}

// Intl formatters cost ~70 µs to build and are pure: one per locale and options (a few dozen at most in practice).
const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function cached<F extends Intl.NumberFormat | Intl.DateTimeFormat>(kind: string, locale: string, o: object, make: () => F): F {
  const key = `${kind}|${locale}|${JSON.stringify(o)}`;
  let f = formatters.get(key) as F | undefined;
  if (!f) formatters.set(key, (f = make()));
  return f;
}
export const numberFormat = (locale: string, o: Intl.NumberFormatOptions = {}): Intl.NumberFormat =>
  cached('n', locale, o, () => new Intl.NumberFormat(locale, o));
export const dateTimeFormat = (locale: string, o: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat =>
  cached('d', locale, o, () => new Intl.DateTimeFormat(locale, o));

/** `n` may be a canonical decimal string (Décimal fields): Intl formats it exactly, without going through a double. */
export function formatNumber(n: number | string, locale: string, decimals?: number): string {
  // a Double shows 15 significant digits, as Access (0.1+0.2 is 0,3); a Decimal's canonical text keeps every digit
  return numberFormat(locale, decimals === undefined
    ? typeof n === 'number' ? { maximumSignificantDigits: 15 } : { maximumFractionDigits: 20 }
    : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n as Intl.StringNumericLiteral);
}

/** An ISO 8601 instant (bc_objects created / modified) as a stored date-time in local time, for formatDateTime. */
export function isoToStored(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).padStart(4, '0')}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function formatDateTime(stored: string, locale: string, keepDate = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(stored);
  if (!m) return stored;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  date.setUTCFullYear(y);
  if (!keepDate && y === 1899 && mo === 12 && d === 30) { // a time alone has no date (Access shows 14:30:00, not 30/12/1899 14:30:00)
    const t = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).formatToParts(date);
    const h24 = !t.some((x) => x.type === 'dayPeriod');
    return t.map((x) => (x.type === 'hour' && h24 ? x.value.padStart(2, '0') : x.value)).join('');
  }
  const dateOpts: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' };
  const dateOnly = h === 0 && mi === 0 && s === 0;
  const parts = dateTimeFormat(locale, dateOnly ? dateOpts
    : { ...dateOpts, hour: 'numeric', minute: '2-digit', second: '2-digit' }).formatToParts(date);
  const h24 = !parts.some((p) => p.type === 'dayPeriod');
  return parts.map((p) => (p.type === 'year' ? p.value.padStart(4, '0') : p.type === 'hour' && h24 ? p.value.padStart(2, '0') : p.value)).join(''); // year 150 shown as 0150: read back as is; 08:05:00, as Access
}

const CURRENCY_BY_REGION: Record<string, string> = {
  FR: 'EUR', BE: 'EUR', LU: 'EUR', DE: 'EUR', AT: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', PT: 'EUR', IE: 'EUR',
  FI: 'EUR', GR: 'EUR', CH: 'CHF', CA: 'CAD', US: 'USD', GB: 'GBP'
};

/** The region's currency symbol (« € », « $ »), or null for a region the table does not know. */
export function currencySymbol(locale: string): string | null {
  const loc = new Intl.Locale(locale);
  const currency = CURRENCY_BY_REGION[loc.region ?? loc.maximize().region ?? ''];
  return currency ? numberFormat(locale, { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? null : null;
}

/** `decimals` (when given) replaces the two decimals of the currency. */
export function formatCurrency(n: number, locale: string, decimals?: number): string {
  const loc = new Intl.Locale(locale);
  const currency = CURRENCY_BY_REGION[loc.region ?? loc.maximize().region ?? ''];
  const digits = decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  return currency
    ? numberFormat(locale, { style: 'currency', currency, ...digits }).format(n)
    : formatNumber(n, locale, decimals ?? 2);
}
