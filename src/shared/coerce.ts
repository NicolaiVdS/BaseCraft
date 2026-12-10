// Conversion d'une saisie (ou d'une valeur convertie lors d'une modification de table) vers la valeur stockée.
// Module pur. Arrondis et intervalles passent par des chaînes décimales, jamais par de l'arithmétique flottante.
import type { FieldDef, FieldType, NumberSize } from './field-types'
import { currencySymbol, parseDateAccess, parseDateTime, parseDecimal, roundDecimalString, type LocaleInfo } from './locale-format'
import { sanitizeRich } from './rich-text'

export type SqlValue = string | number | null
export type CellInput = string | number | boolean | null
export type FieldErrorCode = 'invalidNumber' | 'outOfRange' | 'invalidDate' | 'tooLong' | 'required' | 'zeroLength' | 'duplicate' | 'readOnly'
  | 'validation' | 'expressionError' | 'noParent' | 'notInList' | 'mask' | 'related' | 'macroRunaway'
export type CoerceResult = { ok: true; value: SqlValue } | { ok: false; error: FieldErrorCode }

export const RANGES: Partial<Record<NumberSize, [number, number]>> = {
  byte: [0, 255], integer: [-32768, 32767], longInteger: [-2147483648, 2147483647]
}
const SINGLE_MAX = 3.4028235e38
/** ±922 337 203 685 477.5807 (Access Currency), in 1/10 000. */
const CURRENCY_MAX_UNITS = 9223372036854775807n
/** Jetons Oui/Non acceptés (saisie, import, inférence des types d'un fichier), casse ignorée. */
export const YES_TOKENS = ['true', 'vrai', 'oui', 'yes', '1', '-1']
export const NO_TOKENS = ['false', 'faux', 'non', 'no', '0']

const ok = (value: SqlValue): CoerceResult => ({ ok: true, value })
const fail = (error: FieldErrorCode): CoerceResult => ({ ok: false, error })

/** Développe la notation exponentielle de String(n) en chaîne décimale exacte (sans perte). */
function numberToDecimal(n: number): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n))!
  const [, sign, int, frac = '', exp = '0'] = m
  const shift = Number(exp)
  const digits = int + frac
  const point = int.length + shift
  const body = point <= 0 ? `0.${'0'.repeat(-point)}${digits}`
    : point >= digits.length ? digits + '0'.repeat(point - digits.length)
    : `${digits.slice(0, point)}.${digits.slice(point)}`
  return `${sign}${body}`
}

/** Chaîne décimale canonique, ou null si illisible ou non finie. */
export function toDecimal(input: string | number, info: LocaleInfo): string | null {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null
    // String(n) without an exponent is the canonical text already (no leading or trailing zero, -0 is "0"): an export formats
    // 100 million numbers, and reading each one back as a text took 40 % of its time
    const s = String(input)
    return s.includes('e') ? parseDecimal(numberToDecimal(input), { ...info, decimalSep: '.', groupSep: '' }) : s
  }
  const d = parseDecimal(input, info)
  return d !== null && Number.isFinite(Number(d)) ? d : null
}

/** The decimal point of a canonical decimal string moved `n` places (n > 0 to the right). */
function shiftDecimal(d: string, n: number): string {
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(d)!
  const digits = m[2] + (m[3] ?? ''), point = m[2].length + n
  const body = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`
  return parseDecimal(`${m[1]}${body}`, { locale: 'en-US', decimalSep: '.', groupSep: '', dateOrder: 'MDY', dateSep: '/' }) ?? d
}

/** What a text box takes as a number (measured in Access, French region): the plain number, and also the region's currency symbol before or
 *  after it (« 12,5 € »), (5) and 5- for a negative, a % that divides by 100 (« 10 % »), an exponent (1e3), a sign apart (« - 5 »).
 *  Another currency's symbol (« $12 ») and a code (« 12,5 EUR ») are refused. */
export function typedDecimal(text: string, info: LocaleInfo): string | null {
  const plain = toDecimal(text, info)
  if (plain !== null) return plain
  let s = text.trim(), neg = false, pct = false
  const paren = /^\(\s*(.*?)\s*\)$/.exec(s)
  if (paren) { neg = true; s = paren[1] }
  const sym = currencySymbol(info.locale)
  if (sym) s = s.startsWith(sym) ? s.slice(sym.length).trim() : s.endsWith(sym) ? s.slice(0, -sym.length).trim() : s
  if (s.endsWith('%')) { pct = true; s = s.slice(0, -1).trim() }
  if (s.endsWith('-') && !neg) { neg = true; s = s.slice(0, -1).trim() }
  s = s.replace(/^([+-])\s+/, '$1')
  const e = /^(.*?\d)[eE]([+-]?\d{1,3})$/.exec(s)
  let d = parseDecimal(e ? e[1] : s, info)
  if (d === null) return null
  if (e) d = shiftDecimal(d, Number(e[2]))
  if (pct) d = shiftDecimal(d, -2)
  if (neg) { if (d.startsWith('-')) return null; d = d === '0' ? d : `-${d}` }
  return Number.isFinite(Number(d)) ? d : null
}

/** The date a text box takes: what the datasheet's cell takes, then what Access's expressions read (month names, no year, two-digit years),
 *  and the two forms a text box adds to those (measured): 05.03.2026 with points, 14h30 for a time. */
export function typedDate(text: string, info: LocaleInfo): string | null {
  const strict = parseDateTime(text, info)
  if (strict !== null) return strict
  const s = text.trim().replace(/^(\d{1,4})\.(\d{1,2})\.(\d{1,4})(?=\s|$)/, '$1/$2/$3').replace(/(^|\s)(\d{1,2})h(\d{2})?(?=\s|$)/i, (_, b: string, h: string, m?: string) => `${b}${h}:${m ?? '00'}`)
  return parseDateAccess(s, info)
}

/** A number as text with every digit it holds (the shortest text that reads back as the same double), decimal separator of the
 *  region, no grouping: what is STORED or edited, never rounded. */
export function numberToStored(n: number, info: LocaleInfo): string {
  const d = toDecimal(n, info)
  return d === null ? String(n) : d.replace('.', info.decimalSep)
}

/** A Double as text as Access shows it (CStr, &, General Number, the datasheet): 15 significant digits, so 0.1+0.2 is 0,3 and 1/3
 *  is 0,333333333333333. Scientific (1,23456789012346E+17, 3,33333333333333E-02) when the number is 1E15 or more, or when its
 *  fixed form would need more than 15 decimals; measured on the Access database engine. */
export function numberToText(n: number, info: LocaleInfo, single = false): string {
  if (!Number.isFinite(n)) return String(n)
  if (n === 0) return '0'
  if (!single && Number.isInteger(n) && Math.abs(n) < 1e15) return String(n) // a whole number: all its digits
  const [m, e] = n.toExponential(single ? 6 : 14).split('e') // a Single shows 7 significant digits
  const exp = Number(e)
  const sign = m.startsWith('-') ? '-' : ''
  const digits = m.replace(/^-/, '').replace('.', '').replace(/0+$/, '') || '0'
  const point = info.decimalSep
  const sci = exp >= 15 || (exp < 0 && -exp - 1 + digits.length > 15)
  if (sci) {
    const mant = digits.length > 1 ? `${digits[0]}${point}${digits.slice(1)}` : digits
    return `${sign}${mant}E${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`
  }
  if (exp < 0) return `${sign}0${point}${'0'.repeat(-exp - 1)}${digits}`
  if (digits.length <= exp + 1) return sign + digits + '0'.repeat(exp + 1 - digits.length)
  return `${sign}${digits.slice(0, exp + 1)}${point}${digits.slice(exp + 1)}`
}

/**
 * `keepSpaces` (text fields only; without it a text is trimmed at both ends, as before): the text as Access keeps it.
 * 'leading': what is typed in a datasheet or a form (and what a text file import reads): spaces before are kept, spaces after cut;
 * nothing left (or only spaces) is Null, and `""` typed is the empty text, refused when the field does not Allow Zero Length.
 * 'all': what the engine stores (an update query, a default value, Python, the command line, Excel and XML imports): not a space
 * touched, an empty text is the empty text (refused without Allow Zero Length), Null stays Null.
 */
export function coerce(field: FieldDef, input: CellInput, info: LocaleInfo, keepSpaces?: 'leading' | 'all'): CoerceResult {
  const p = field.props
  if (p.type === 'autoNumber' || p.type === 'attachment') return fail('readOnly') // an attachment's cell is set by the attachment operations only
  if (p.type === 'yesNo') {
    if (input === null) return ok(0)
    const s = String(input).trim().toLowerCase()
    return YES_TOKENS.includes(s) ? ok(1) : s === '' || NO_TOKENS.includes(s) ? ok(0) : fail('invalidNumber')
  }

  const isText = p.type === 'shortText' || p.type === 'longText' || p.type === 'hyperlink'
  if (keepSpaces && isText && typeof input === 'string') {
    const v = keepSpaces === 'all' ? input : input.trimEnd()
    if (v === '' && keepSpaces === 'all') return p.allowZeroLength === false ? fail('zeroLength') : ok('')
    if (v === '' || (keepSpaces === 'leading' && v === '""')) {
      if (v === '') return p.required ? fail('required') : ok(null)
      return p.allowZeroLength === false ? fail('zeroLength') : ok('')
    }
    return textValue(p, v, input, info)
  }
  const text = input === null ? '' : String(input).trim()
  // keepSpaces (imports, as Access): 'leading' (a quoted text file field) keeps the spaces before a text, 'all' (Excel, XML) every space
  const kept = keepSpaces && typeof input === 'string' && (p.type === 'shortText' || p.type === 'longText') && text !== '' ? (keepSpaces === 'all' ? input : input.trimEnd()) : text
  if (text === '') return p.required ? fail('required') : ok(null)

  switch (p.type) {
    case 'shortText':
    case 'longText':
    case 'hyperlink': return textValue(p, text, input, info)
    case 'dateTime': {
      const d = typeof input === 'string' ? typedDate(text, info) : null
      return d === null ? fail('invalidDate') : ok(d)
    }
    case 'currency': {
      const d = typeof input === 'boolean' ? null : typeof input === 'string' ? typedDecimal(input, info) : toDecimal(input as number, info)
      if (d === null) return fail('invalidNumber')
      const r = roundDecimalString(d, 4)
      const units = BigInt(r.replace('.', '')) // Access Currency: a 64-bit count of 1/10 000
      return units > CURRENCY_MAX_UNITS || units < -CURRENCY_MAX_UNITS - 1n ? fail('outOfRange') : ok(Number(r))
    }
    case 'number': {
      const d = typeof input === 'boolean' ? null : typeof input === 'string' ? typedDecimal(input, info) : toDecimal(input as number, info)
      if (d === null) return fail('invalidNumber')
      const size = p.numberSize ?? 'longInteger'
      // Un nombre JS fini est conservé tel quel (aucune perte de chiffres lors d'une reconstruction de table).
      const v = typeof input === 'number' ? input : Number(d)
      if (size === 'double') return ok(v)
      if (size === 'single') return Math.abs(v) > SINGLE_MAX ? fail('outOfRange') : ok(v)
      if (size === 'decimal') {
        const scale = p.scale ?? 0
        const r = roundDecimalString(d, scale)
        const intDigits = r.replace(/^-/, '').split('.')[0].replace(/^0+/, '').length
        return intDigits > (p.precision ?? 18) - scale ? fail('outOfRange') : ok(r)
      }
      const n = Number(roundDecimalString(d, 0))
      const [lo, hi] = RANGES[size]!
      return n < lo || n > hi ? fail('outOfRange') : ok(n)
    }
  }
}

/** A text field's value from the text `s` (already cut as the caller's rule says); a number given as a number is its full text. */
function textValue(p: FieldDef['props'], s: string, input: CellInput, info: LocaleInfo): CoerceResult {
  const v = typeof input === 'number' ? numberToStored(input, info) : s
  if (p.type === 'longText' && p.textFormat === 'rich') return ok(sanitizeRich(v)) // every write of a Rich Text value is sanitized (a trust boundary)
  return p.type === 'shortText' && [...v].length > (p.size ?? 255) ? fail('tooLong') : ok(v)
}

/** Value list items (Lookup) are stored as typed, except a Number's: in canonical form ('.' decimal, no grouping), so the
 *  list means the same in every region. As typed when it does not convert. */
export const CANON: LocaleInfo = { locale: 'en-US', decimalSep: '.', groupSep: '', dateOrder: 'YMD', dateSep: '-' }
export const listItemStored = (type: FieldType, text: string, info: LocaleInfo): string => (type === 'number' && toDecimal(text, info)) || text
/** A stored item as shown and typed in the region. */
export const listItemText = (type: FieldType, item: string, info: LocaleInfo): string =>
  type === 'number' && toDecimal(item, CANON) !== null ? item.replace('.', info.decimalSep) : item
/** A stored item's value, as the field stores it (whatever the region); as typed when it does not convert. */
export function listItemValue(field: FieldDef, item: string): SqlValue {
  const r = coerce(field, item, CANON)
  return r.ok ? r.value : item
}
