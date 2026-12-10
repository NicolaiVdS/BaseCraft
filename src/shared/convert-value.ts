// A value of one field type turned into another field type's (a change of type in the table design), as Access does it.
// Measured on the Access database engine (DAO ALTER TABLE ... ALTER COLUMN, French settings): whole numbers round to the nearest
// even, a number out of the target's range is emptied, a date is its serial number (and General Date text), a text is read by the
// region, a Yes is -1, a number other than 0 is Yes. Pure: the caller decides what to do with what could not be kept.
import { numberToText, toDecimal, type SqlValue } from './coerce'
import { textToNumber, fromSerial, toSerial } from './expr/library'
import { generalDateOf } from './expr/format'
import type { FieldProps } from './field-types'
import { parseDateTime, roundDecimalString, type LocaleInfo } from './locale-format'
import { richToPlain, sanitizeRich } from './rich-text'
import { trimEndOf } from './trim-end';

/** exact: the value is kept as it was (or its natural form); changed: kept, but not what it was (rounded, cut, formatting gone,
 *  a number that became Yes); lost: emptied (unreadable, out of the target's range). */
export type Fate = 'exact' | 'changed' | 'lost'
export type Why = 'unreadable' | 'range' | 'rounded' | 'cut' | 'yesNo' | 'format' | 'zeroLength'
export interface Converted { value: SqlValue; fate: Fate; why?: Why }

const SINGLE_MAX = 3.4028235e38
const CURRENCY_MAX_UNITS = 9223372036854775807n
const INT_RANGES = { byte: [0, 255], integer: [-32768, 32767], longInteger: [-2147483648, 2147483647] } as const
const DATE_MIN = -657434
const DATE_END = 2958466 // the serial of 10000-01-01: out
const same = (value: SqlValue): Converted => ({ value, fate: 'exact' })
const lost = (why: Why): Converted => ({ value: null, fate: 'lost', why })
const TEXT = ['shortText', 'longText', 'hyperlink']
export const isTextType = (p: FieldProps): boolean => TEXT.includes(p.type)
const isRich = (p: FieldProps): boolean => p.type === 'longText' && p.textFormat === 'rich'

/** What a column holds: the number of an integer or a float, the canonical text of a decimal, the ISO text of a date. */
interface Num { n: number; dec: string | null }

/** The decimal text of a double, cut (not rounded) to `scale` digits: Access's conversion to a Decimal. */
function truncateDecimal(s: string, scale: number): { text: string; cut: boolean } {
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(s)!
  const frac = m[3] ?? ''
  const kept = frac.slice(0, scale).padEnd(scale, '0')
  const text = `${m[1]}${m[2]}${scale ? `.${kept}` : ''}`
  return { text: /^-?0*\.?0*$/.test(text) ? text.replace('-', '') : text, cut: /[1-9]/.test(frac.slice(scale)) }
}

function toNumberTarget(x: Num, to: FieldProps): Converted {
  const { n } = x
  if (!Number.isFinite(n)) return lost('range')
  if (to.type === 'currency') {
    // a double is rounded as its binary value says (toFixed), a decimal text to the nearest even
    const r = x.dec !== null ? roundDecimalString(x.dec, 4) : Math.abs(n) < 1e18 ? n.toFixed(4) : null
    if (r === null) return lost('range')
    const units = BigInt(r.replace('.', ''))
    if (units > CURRENCY_MAX_UNITS || units < -CURRENCY_MAX_UNITS - 1n) return lost('range')
    const v = Number(r)
    return v === n || (x.dec !== null && Number(x.dec) === v) ? same(v) : { value: v, fate: 'changed', why: 'rounded' }
  }
  const size = to.numberSize ?? 'longInteger'
  if (size === 'double') return same(n)
  if (size === 'single') return Math.abs(n) > SINGLE_MAX ? lost('range') : same(n)
  if (size === 'decimal') {
    const scale = to.scale ?? 0
    const full = x.dec ?? toDecimal(n, { locale: 'en-US', decimalSep: '.', groupSep: '', dateOrder: 'YMD', dateSep: '-' })
    if (full === null) return lost('range')
    const { text, cut } = truncateDecimal(full, scale)
    const intDigits = text.replace(/^-/, '').split('.')[0]!.replace(/^0+/, '').length
    if (intDigits > (to.precision ?? 18) - scale) return lost('range')
    return cut ? { value: text, fate: 'changed', why: 'cut' } : same(text)
  }
  const r = whole(x)
  const [lo, hi] = INT_RANGES[size]
  if (r < lo || r > hi) return lost('range')
  return r === n ? same(r) : { value: r, fate: 'changed', why: 'rounded' }
}
/** The nearest whole number, halves to the even one (CLng: 2.5 is 2, 3.5 is 4). */
function whole(x: Num): number {
  const dec = x.dec ?? (/e/i.test(String(x.n)) ? x.n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : String(x.n))
  return Number(roundDecimalString(dec, 0))
}

function toDateTarget(n: number): Converted {
  if (!(n >= DATE_MIN && n < DATE_END)) return lost('range')
  try {
    const iso = fromSerial(n)
    return Math.abs(toSerial(iso) - n) > 1e-7 ? { value: iso, fate: 'changed', why: 'rounded' } : same(iso)
  } catch { return lost('range') }
}

/** Yes for a number other than 0 once rounded (0.4 is No, 0.6 Yes); every value but 0, 1 and -1 is changed. */
function toYesNo(x: Num): Converted {
  const yes = whole(x) !== 0
  return x.n === 0 || x.n === 1 || x.n === -1 ? same(yes ? 1 : 0) : { value: yes ? 1 : 0, fate: 'changed', why: 'yesNo' }
}

const YES = new Set(['true', 'yes', 'on'])
const NO = new Set(['false', 'no', 'off'])

/** A number as text with the region's separator; a Double through CStr (15 digits) unless that loses digits. */
function numberText(x: Num, from: FieldProps, info: LocaleInfo): string {
  if (x.dec !== null) return x.dec.includes('.') ? trimEndOf(x.dec, '0').replace(/\.$/, '').replace('.', info.decimalSep) : x.dec
  if (from.type === 'number' && from.numberSize === 'single') return numberToText(x.n, info, true)
  const t = numberToText(x.n, info)
  return textToNumber(t, info) === x.n ? t : toDecimal(x.n, info)?.replace('.', info.decimalSep) ?? String(x.n)
}

/** General Date of a stored date, fast: the pattern of the region read once (generalDateOf builds its formatters on every call, 200 µs a value).
 *  Null for a region the pattern does not cover (a 12-hour clock): generalDateOf then. Same text as generalDateOf (convert-value.test.ts). */
const patterns = new Map<string, ((iso: string) => string) | null>()
function dateTextOf(locale: string): ((iso: string) => string) | null {
  if (patterns.has(locale)) return patterns.get(locale)!
  let make: ((iso: string) => string) | null = null
  try {
    const at = new Date(Date.UTC(2001, 1, 3, 4, 5, 6))
    const date = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).formatToParts(at)
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).formatToParts(at)
    const known = new Set(['day', 'month', 'year', 'hour', 'minute', 'second', 'literal'])
    if (date.every((p) => known.has(p.type)) && time.every((p) => known.has(p.type))) { // no day period: a 24-hour clock, the hour on two digits
      const render = (parts: Intl.DateTimeFormatPart[], v: Record<string, string>): string => parts.map((p) => v[p.type] ?? p.value).join('')
      const pad = (n: string, w: number): string => n.padStart(w, '0')
      make = (iso) => {
        const [y, mo, d, h, mi, s] = [iso.slice(0, 4), iso.slice(5, 7), iso.slice(8, 10), iso.slice(11, 13), iso.slice(14, 16), iso.slice(17, 19)]
        const t = render(time, { hour: h, minute: mi, second: s })
        if (iso.startsWith('1899-12-30')) return t
        const dt = render(date, { day: d, month: mo, year: pad(String(Number(y)), 4) })
        return h === '00' && mi === '00' && s === '00' ? dt : `${dt} ${t}`
      }
    }
  } catch { make = null }
  patterns.set(locale, make)
  return make
}

/** The text a plain value becomes in a Rich Text field: a block per line, nothing read as markup. */
const plainToRich = (s: string): string => sanitizeRich(s.split(/\r\n|\r|\n/).map((l) => `<div>${l === '' ? '<br>' : l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`).join(''))

function toTextTarget(s: string, from: FieldProps, to: FieldProps): Converted {
  let v = s
  let fate: Fate = 'exact'
  let why: Why | undefined
  if (isRich(from) && !isRich(to)) { v = richToPlain(v); if (v !== s) [fate, why] = ['changed', 'format'] }
  else if (!isRich(from) && isRich(to) && v !== '') v = plainToRich(v)
  if (to.type === 'shortText') {
    const chars = [...v]
    const size = to.size ?? 255
    if (chars.length > size) { v = chars.slice(0, size).join(''); [fate, why] = ['changed', 'cut'] }
  }
  // An empty text where the target does not Allow Zero Length (only an explicit No does) cannot be kept: emptied, and told.
  if (v === '' && s !== '' ) return fate === 'exact' ? same(null) : { value: null, fate, why }
  if (v === '' && to.allowZeroLength === false) return { value: null, fate: 'changed', why: 'zeroLength' }
  return fate === 'exact' ? same(v) : { value: v, fate, why }
}

/**
 * `src` as stored under `from`, turned into what `to` stores. `info` is the region (text of numbers and dates is read and written
 * with it). The caller handles AutoNumber and Attachment (their cells are numbers and set ids) and what a column's constraints say.
 */
export function convertValue(from: FieldProps, to: FieldProps, src: unknown, info: LocaleInfo): Converted {
  if (src === null || src === undefined) return same(to.type === 'yesNo' ? 0 : null)
  if (src instanceof Uint8Array || typeof src === 'bigint') return lost('unreadable')
  // The source as a number, when it is one.
  let num: Num | null = null
  let text: string | null = null
  switch (from.type) {
    case 'shortText': case 'longText': case 'hyperlink': text = String(src); break
    case 'yesNo': num = { n: Number(src) !== 0 ? -1 : 0, dec: null }; break
    case 'dateTime': {
      try { num = { n: toSerial(String(src)), dec: null } } catch { return lost('unreadable') }
      break
    }
    case 'number':
      num = from.numberSize === 'decimal' && typeof src === 'string' ? { n: Number(src), dec: src } : { n: Number(src), dec: null }
      break
    default: num = { n: Number(src), dec: null } // currency, autoNumber
  }
  if (num !== null && !Number.isFinite(num.n)) return lost('unreadable')

  if (isTextType(to)) {
    if (text !== null) return toTextTarget(text, from, to)
    if (from.type === 'yesNo') return toTextTarget(String(num!.n), from, to)
    if (from.type === 'dateTime') return toTextTarget(dateTextOf(info.locale)?.(String(src)) ?? generalDateOf(num!.n, info.locale), from, to)
    return toTextTarget(numberText(num!, from, info), from, to)
  }

  if (text !== null) {
    const t = text.trim()
    if (t === '') return same(to.type === 'yesNo' ? 0 : null)
    if (to.type === 'dateTime') {
      const iso = parseDateTime(t, info, true)
      return iso === null ? lost('unreadable') : same(iso)
    }
    let n = textToNumber(t, info)
    if (n === null && /%$/.test(t)) { const p = textToNumber(t.slice(0, -1), info); if (p !== null) n = p / 100 }
    if (n !== null && !Number.isFinite(n)) return lost('range')
    if (to.type === 'yesNo') {
      if (n !== null) return toYesNo({ n, dec: null })
      const w = t.toLowerCase()
      return YES.has(w) ? same(1) : NO.has(w) ? same(0) : { value: 0, fate: 'changed', why: 'yesNo' }
    }
    if (n === null) return lost('unreadable')
    // a plain number text keeps every digit for a Decimal or a Currency
    const plain = !/[%&()]|[-+]$/.test(t) ? toDecimal(t, info) : null
    return toNumberTarget({ n, dec: to.type === 'currency' || to.numberSize === 'decimal' ? plain : null }, to)
  }

  const x = num!
  switch (to.type) {
    case 'yesNo': return from.type === 'yesNo' ? same(Number(src) !== 0 ? 1 : 0) : toYesNo(x)
    case 'dateTime': return from.type === 'dateTime' ? same(String(src)) : toDateTarget(x.n)
    case 'number': case 'currency': {
      if (from.type === 'yesNo' && to.type === 'number' && to.numberSize === 'byte') return same(x.n === 0 ? 0 : 255) // True is 255 in a Byte
      return toNumberTarget(x, to)
    }
    default: return lost('unreadable') // autoNumber, attachment: the caller's
  }
}

/** The column keeps its values as they are: no conversion needed (same type, nothing narrower). */
export function sameStorage(from: FieldProps, to: FieldProps): boolean {
  if (from.type !== to.type) return false
  if (isTextType(to) && to.allowZeroLength === false && from.allowZeroLength !== false) return false // empty texts the column held can no longer stay
  switch (to.type) {
    case 'number': return (from.numberSize ?? 'longInteger') === (to.numberSize ?? 'longInteger') && (to.numberSize !== 'decimal' || (from.scale === to.scale && from.precision === to.precision))
    case 'shortText': return (to.size ?? 255) >= (from.size ?? 255)
    case 'longText': return (from.textFormat === 'rich') === (to.textFormat === 'rich')
    default: return true
  }
}
