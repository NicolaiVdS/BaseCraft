// Texts of a chart (pure, no ECharts): values as the field or the property formats them, in the user's regional settings (charts-03, 05),
// percent of a slice (charts-09), and the way category names fit under an axis (charts-02). The Format engine is called, never copied.
import type { SqlValue } from '../coerce';
import { formatValue, namedFormatId } from '../expr/format';
import { date, num, toSerial } from '../expr/library';
import type { ColumnFormat } from './query';

/** Region and language of the user (the datasheet's), explicit: a chart prints the same on every machine. */
export interface TextCtx { locale: string; lang: 'fr' | 'en'; fourDigitYear?: boolean }

const STORED_DATE = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/;
const ctxOf = (c: TextCtx, decimalPlaces?: 'auto' | number) => ({ locale: c.locale, lang: c.lang, ...(decimalPlaces !== undefined ? { decimalPlaces } : {}), ...(c.fourDigitYear ? { fourDigitYear: true } : {}) });
/** The format of a number nobody formatted: grouped, at most two decimals (a sum of cents never prints 2077480.3267). */

/** A format the engine can use as a number format: a named one (Currency, Percent...) or a pattern with a digit place (0 or #); a word or a typo is none. */
const usable = (f: string | undefined): f is string => !!f && (namedFormatId(f) !== undefined || /[0#]/.test(f));
/** n with at most `max` decimals, no decimal point left over (the engine keeps the point of `#,##0.##` on a whole number, as Access does). */
function grouped(n: number, max: number, c: TextCtx): string {
  const r = Math.round(n * 10 ** max) / 10 ** max;
  return formatValue(num(r), Number.isInteger(r) ? '#,##0' : `#,##0.${'#'.repeat(max)}`, ctxOf(c));
}

/** A number shown by `format` (a Format string, Access's names included) or, without one, as the column's field does. */
export function numberText(n: number, format: string | undefined, fmt: ColumnFormat | undefined, c: TextCtx): string {
  if (!Number.isFinite(n)) return '';
  const f = [format, fmt?.format].find(usable) ?? (fmt?.type === 'currency' ? 'Currency' : undefined);
  if (f) return formatValue(num(n), f, ctxOf(c, fmt?.decimalPlaces));
  if (typeof fmt?.decimalPlaces === 'number') return formatValue(num(n), `#,##0${fmt.decimalPlaces > 0 ? `.${'0'.repeat(fmt.decimalPlaces)}` : ''}`, ctxOf(c));
  // a value that is not zero never reads 0: a small one gets the digits it needs
  return grouped(n, n !== 0 && Math.abs(n) < 0.5 ? Math.min(10, Math.max(2, Math.ceil(-Math.log10(Math.abs(n))) + 1)) : 2, c);
}

/** The text of a stored value of a column: a date as the Format property says, else a short date with the time only when there is one (General Date). */
export function valueText(v: SqlValue | undefined, fmt: ColumnFormat | undefined, c: TextCtx, format?: string): string {
  if (v === null || v === undefined) return '';
  if (fmt?.type === 'dateTime' && typeof v === 'string' && STORED_DATE.test(v)) return formatValue(date(toSerial(v.length === 10 ? `${v} 00:00:00` : v)), fmt.format || 'General Date', ctxOf(c));
  if (typeof v === 'number') return numberText(v, format, fmt, c);
  return String(v);
}

/** A tick of a value axis: `div` is the display unit; without a format, grouped in the region with the decimals the tick needs. */
export function tickText(n: number, div: number, format: string, c: TextCtx): string {
  const v = Math.round((n / div) * 1e9) / 1e9;
  return usable(format) ? formatValue(num(v), format, ctxOf(c)) : grouped(v, 6, c);   // a word or a typo is no format: the ticks stay readable
}

/** A share in percent (0 to 100): whole when it reads as such, with the decimals a small slice needs; 0 only for a true zero. */
export function percentText(p: number, c: TextCtx): string {
  const abs = Math.abs(p);
  const d = abs === 0 || abs >= 0.5 ? 0 : abs >= 0.05 ? 1 : 2;
  if (d === 2 && abs < 0.005) return `<${formatValue(num(0.0001), '0.00%', ctxOf(c))}`;
  return formatValue(num(p / 100), d === 0 ? '0%' : `0.${'0'.repeat(d)}%`, ctxOf(c));
}

/** Width in px of a text in the chart's font (Arial-like metrics, a little generous): narrow letters, wide capitals, full-width East Asian characters. */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) {
    const k = ch.codePointAt(0)!;
    w += k >= 0x2e80 ? 1 : /[il.,:;'|!]/.test(ch) ? 0.28 : ch === ' ' ? 0.3 : /[mwMW@%]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.64 : /[jtfrI()\-/]/.test(ch) ? 0.36 : 0.54;
  }
  return Math.ceil(w * size * 1.07) + 2;   // a little wide: Inter, the default body font, is wider than Arial
}

/** `text` cut at spaces (a word longer than `width` is cut anywhere) into at most `max` lines of `width` px; the rest ends in an ellipsis. */
export function wrapText(text: string, width: number, size: number, max = 3): string[] {
  const lines: string[] = [];
  let cur = '';
  const push = (s: string) => { lines.push(s); cur = ''; };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let w = word;
    while (textWidth(w, size) > width && w.length > 1) {   // a word that does not fit alone: cut by characters
      let k = w.length - 1;
      while (k > 1 && textWidth(w.slice(0, k), size) > width) k--;
      if (cur) push(cur);
      push(w.slice(0, k));
      w = w.slice(k);
    }
    if (cur === '') cur = w;
    else if (textWidth(`${cur} ${w}`, size) <= width) cur += ` ${w}`;
    else { push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > max) { const kept = lines.slice(0, max); kept[max - 1] = `${kept[max - 1]!.replace(/.$/, '')}…`; return kept; }
  return lines.length ? lines : [''];
}

/** `text` shortened to `width` px with an ellipsis. */
export function clipText(text: string, width: number, size: number): string {
  if (textWidth(text, size) <= width) return text;
  let k = text.length;
  while (k > 1 && textWidth(`${text.slice(0, k)}…`, size) > width) k--;
  return `${text.slice(0, k)}…`;
}

/** Names shortened to `w` px, kept distinct: a shortened name that tells two categories no longer apart is worse than none, so a shared beginning is dropped (`…-01`), and when that is not enough the whole names stay. */
export function shortenDistinct(names: string[], w: number, size: number, step = 1): string[] | null {
  const shown = (xs: string[]) => new Set(xs.filter((_, i) => i % step === 0)).size;   // only the names that are written have to stay apart
  const distinct = shown(names);
  const clip = (xs: string[]) => xs.map((s) => clipText(s, w, size));
  let out = clip(names);
  if (shown(out) >= distinct) return out;
  let k = 0;
  while (names.every((s) => s.length > k + 1 && s[k] === names[0]![k])) k++;
  if (k > 1) { out = clip(names.map((s) => `…${s.slice(k)}`)); if (shown(out) >= distinct) return out; }
  return null;
}

export interface LabelFit {
  rotate: 0 | 45 | 90;
  /** ECharts' `interval`: 0 = every name, k = one in k+1. */
  interval: number;
  /** The text of each name as drawn (wrapped or shortened); the tooltip keeps the whole name. */
  texts: string[];
  /** The depth the names take across the axis (px), for the room of the axis title. */
  depth: number;
}

/**
 * How the category names go under (or beside) an axis so that none is hidden without a word: all of them when they fit, in order, by
 * wrapping at spaces, then by turning (45 or 90 degrees); else one name in k, regularly, the others in the tooltip.
 * `room`: the length of the axis (px); `across`: the room perpendicular to it. Names beside a vertical axis (bars) are never turned.
 */
export function fitCategoryLabels(names: string[], o: { size: number; room: number; across: number; vertical: boolean }): LabelFit {
  const n = Math.max(1, names.length), lh = Math.ceil(o.size * 1.25);
  const band = Math.max(o.room, 24) / n;   // never a negative room (a tiny control): that would turn `interval` into a negative number
  const widths = names.map((s) => textWidth(s, o.size));
  const maxW = Math.max(0, ...widths);
  if (o.vertical) {
    const cap = Math.max(o.size * 6, o.across * 0.4);
    const texts = maxW > cap ? names.map((s) => wrapText(s, cap, o.size, 2).join('\n')) : names;
    const lines = Math.max(1, ...texts.map((s) => s.split('\n').length));
    return { rotate: 0, interval: band >= lh * lines ? 0 : Math.ceil((lh * lines * 1.05) / band) - 1, texts, depth: Math.min(maxW, cap) };
  }
  if (maxW <= band * 0.92) return { rotate: 0, interval: 0, texts: names, depth: lh };
  if (names.some((s) => /\s/.test(s))) {
    const w = band * 0.92, wrapped = names.map((s) => wrapText(s, w, o.size, 4));   // 4: a fourth line proves three do not suffice
    const fits = wrapped.every((l) => l.length <= 3 && l.every((x) => textWidth(x, o.size) <= w));
    const depth = Math.max(...wrapped.map((l) => l.length)) * lh;
    if (fits && depth <= o.across * 0.5) return { rotate: 0, interval: 0, texts: wrapped.map((l) => l.join('\n')), depth };
  }
  const depthOf = (deg: 45 | 90, w: number) => Math.ceil(w * Math.sin((deg * Math.PI) / 180) + lh * Math.cos((deg * Math.PI) / 180));
  const limit = Math.max(lh * 2, o.across * 0.5);
  for (const [deg, need] of [[45, 1.45], [90, 1.15]] as const) {
    if (band >= lh * need && depthOf(deg, maxW) <= limit) return { rotate: deg, interval: 0, texts: names, depth: depthOf(deg, maxW) };
  }
  // not every name fits: one in k, regularly. Level (short names), or turned by 45 degrees (long ones), whichever shows more of them.
  const kLevel = Math.ceil((1.1 * maxW) / band), kTurned = Math.ceil((1.45 * lh) / band);
  const w0 = Math.max(lh * 2, (limit - lh) / Math.sin(Math.PI / 4));
  // turned and cut to a few letters tells nothing: fewer names, whole, level, are better than every name cut to "202…"
  if (kLevel <= kTurned || w0 < maxW) { const cap = Math.max(lh * 2, Math.min(maxW, kLevel * band * 0.95, o.room * 0.7)); return { rotate: 0, interval: kLevel - 1, texts: maxW > cap ? (shortenDistinct(names, cap, o.size, kLevel) ?? names.map((x) => clipText(x, cap, o.size))) : names, depth: lh }; }
  const w = Math.max(lh * 2, (limit - lh) / Math.sin(Math.PI / 4));
  const short = maxW > w ? shortenDistinct(names, w, o.size, kTurned) : names;
  // names that cannot be shortened without becoming alike stay whole, one in k with k made for their length
  if (short === null) { const cap = Math.max(lh * 2, o.room * 0.4); return { rotate: 0, interval: kLevel - 1, texts: names.map((s) => clipText(s, cap, o.size)), depth: lh }; }
  return { rotate: 45, interval: kTurned - 1, texts: short, depth: depthOf(45, Math.min(maxW, w)) };
}
