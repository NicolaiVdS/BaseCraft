import { describe, expect, it } from 'vitest'
import { coerce, listItemStored, listItemText, listItemValue, toDecimal } from './coerce'
import { localeInfo, parseDecimal } from './locale-format'
import { f } from './test-fixtures'

const fr = localeInfo('fr-FR')

describe('coerce', () => {
  it.each([
    [f('Nom', 'shortText', { size: 5 }), 'Dupont', { ok: false, error: 'tooLong' }],
    [f('Nom', 'shortText', { size: 6 }), ' Dupont ', { ok: true, value: 'Dupont' }],
    [f('Nom', 'shortText', { required: true }), '', { ok: false, error: 'required' }],
    [f('Nom', 'shortText'), '', { ok: true, value: null }],
    [f('Q', 'number', { numberSize: 'integer' }), '2,5', { ok: true, value: 2 }],
    [f('Q', 'number', { numberSize: 'integer' }), '3,5', { ok: true, value: 4 }],
    [f('Q', 'number', { numberSize: 'byte' }), '256', { ok: false, error: 'outOfRange' }],
    [f('S', 'currency'), '922337203685477,5807', { ok: true, value: 922337203685477.5807 }],
    [f('S', 'currency'), '-922337203685477,5808', { ok: true, value: -922337203685477.5808 }],
    [f('S', 'currency'), '922337203685477,5808', { ok: false, error: 'outOfRange' }],
    [f('S', 'currency'), '-922337203685477,5809', { ok: false, error: 'outOfRange' }],
    [f('S', 'currency'), 1e16, { ok: false, error: 'outOfRange' }],
    [f('Q', 'number', { numberSize: 'integer' }), 'abc', { ok: false, error: 'invalidNumber' }],
    [f('Q', 'number', { numberSize: 'double' }), 12.5, { ok: true, value: 12.5 }],
    [f('S', 'currency'), '1 234,56785', { ok: true, value: 1234.5678 }],
    [f('D', 'number', { numberSize: 'decimal', precision: 5, scale: 2 }), '123,456', { ok: true, value: '123.46' }],
    [f('D', 'number', { numberSize: 'decimal', precision: 5, scale: 2 }), '1', { ok: true, value: '1.00' }],
    [f('D', 'number', { numberSize: 'decimal', precision: 5, scale: 2 }), '1234,5', { ok: false, error: 'outOfRange' }],
    [f('Le', 'dateTime'), '31/02/2026', { ok: false, error: 'invalidDate' }],
    [f('Le', 'dateTime'), '2026-10-21 00:00:00', { ok: true, value: '2026-10-21 00:00:00' }],
    [f('A', 'yesNo'), true, { ok: true, value: 1 }],
    [f('A', 'yesNo'), null, { ok: true, value: 0 }],
    [f('N°', 'autoNumber'), '5', { ok: false, error: 'readOnly' }],
    // décision contrôleur : non fini = invalidNumber, jamais stocké
    [f('Q', 'number', { numberSize: 'double' }), '9'.repeat(400), { ok: false, error: 'invalidNumber' }],
    [f('Q', 'number', { numberSize: 'integer' }), Infinity, { ok: false, error: 'invalidNumber' }],
    [f('S', 'currency'), '9'.repeat(400), { ok: false, error: 'invalidNumber' }],
    [f('D', 'number', { numberSize: 'decimal', precision: 5, scale: 2 }), '9'.repeat(400), { ok: false, error: 'invalidNumber' }],
    [f('Le', 'dateTime'), 5, { ok: false, error: 'invalidDate' }],
    [f('A', 'yesNo'), 'Oui', { ok: true, value: 1 }],
    [f('A', 'yesNo'), -1, { ok: true, value: 1 }],
    [f('A', 'yesNo'), 'non', { ok: true, value: 0 }],
    [f('Q', 'number', { numberSize: 'double' }), 0.1234567890123456789, { ok: true, value: 0.1234567890123456789 }],
    [f('Q', 'number', { numberSize: 'double' }), 1e-25, { ok: true, value: 1e-25 }],
    [f('Q', 'number', { numberSize: 'double' }), 123456789012.34567, { ok: true, value: 123456789012.34567 }],
    [f('S', 'currency'), 123456789012.3456, { ok: true, value: 123456789012.3456 }],
    [f('S', 'currency'), 0.1 + 0.2, { ok: true, value: 0.3 }],
    [f('Q', 'number', { numberSize: 'integer' }), 1e21, { ok: false, error: 'outOfRange' }],
    [f('Q', 'number', { numberSize: 'longInteger' }), -2.5, { ok: true, value: -2 }],
    [f('Q', 'number', { numberSize: 'integer' }), '-2,5', { ok: true, value: -2 }],
    [f('Q', 'number', { numberSize: 'byte' }), '0', { ok: true, value: 0 }],
    [f('Q', 'number', { numberSize: 'byte' }), '255', { ok: true, value: 255 }],
    [f('Q', 'number', { numberSize: 'byte' }), '-1', { ok: false, error: 'outOfRange' }],
    [f('Q', 'number', { numberSize: 'integer' }), '-32768', { ok: true, value: -32768 }],
    [f('Q', 'number', { numberSize: 'integer' }), '32768', { ok: false, error: 'outOfRange' }],
    [f('D', 'number', { numberSize: 'decimal', precision: 5, scale: 2 }), '999,995', { ok: false, error: 'outOfRange' }],
    [f('D', 'number', { numberSize: 'decimal', precision: 5, scale: 2 }), '-12,345', { ok: true, value: '-12.34' }],
    [f('D', 'number', { numberSize: 'decimal', precision: 28, scale: 25 }), -1.5e-25, { ok: true, value: '-0.0000000000000000000000002' }],
    [f('D', 'number', { numberSize: 'decimal', precision: 28, scale: 0 }), 1e21, { ok: true, value: '1000000000000000000000' }],
    [f('Q', 'number', { required: true }), '', { ok: false, error: 'required' }]
  ] as const)('coerce %#', (field, input, expected) => expect(coerce(field, input, fr)).toEqual(expected))

  it('a number becomes text with the regional decimal separator, no grouping, every digit (R16)', () => {
    const de = localeInfo('de-DE'), en = localeInfo('en-US')
    expect(coerce(f('T', 'shortText'), 12.5, de)).toEqual({ ok: true, value: '12,5' })
    expect(coerce(f('T', 'shortText'), 12.5, fr)).toEqual({ ok: true, value: '12,5' })
    expect(coerce(f('T', 'shortText'), 12.5, en)).toEqual({ ok: true, value: '12.5' })
    expect(coerce(f('T', 'longText'), 1234567.25, de)).toEqual({ ok: true, value: '1234567,25' })
    expect(coerce(f('T', 'hyperlink'), 1e21, en)).toEqual({ ok: true, value: '1000000000000000000000' })
    expect(coerce(f('T', 'shortText'), -1e-7, fr)).toEqual({ ok: true, value: '-0,0000001' })
    expect(coerce(f('T', 'shortText', { size: 3 }), 12.5, de)).toEqual({ ok: false, error: 'tooLong' })
  })
})

describe('value list items (Lookup): a Number\'s stored in canonical form, so the list means the same in every region', () => {
  const en = localeInfo('en-US')
  const qte = f('Q', 'number', { numberSize: 'double' })
  it('typed in the region, stored canonical; as typed when it does not convert, or for another type', () => {
    expect(['1,5', '1 234', 'abc'].map((x) => listItemStored('number', x, fr))).toEqual(['1.5', '1234', 'abc'])
    expect(['1.5', '1,234'].map((x) => listItemStored('number', x, en))).toEqual(['1.5', '1234'])
    expect(listItemStored('shortText', '1,5', fr)).toBe('1,5')
  })
  it('shown in the region', () => {
    expect(['1.5', 'abc'].map((x) => listItemText('number', x, fr))).toEqual(['1,5', 'abc'])
    expect(listItemText('number', '1.5', en)).toBe('1.5')
    expect(listItemText('shortText', '1.5', fr)).toBe('1.5')
  })
  it('read as stored whatever the region', () => {
    expect(['1.5', '2', 'abc'].map((x) => listItemValue(qte, x))).toEqual([1.5, 2, 'abc'])
    expect(listItemValue(f('O', 'yesNo'), 'Oui')).toBe(1)
  })
})

// What a text box takes, measured in Access (French region): a form's text property set, then the record saved
describe('what a text box accepts, as Access does', () => {
  const dbl = f('D', 'number', { numberSize: 'double' }), cur = f('C', 'currency'), lng = f('L', 'number', { numberSize: 'longInteger' }), dt = f('T', 'dateTime')
  const value = (fld: ReturnType<typeof f>, text: string) => { const r = coerce(fld, text, fr); return r.ok ? r.value : r.error }
  it.each([
    [dbl, '12,5 €', 12.5], [dbl, '€12,5', 12.5], [dbl, '(5)', -5], [dbl, '5-', -5], [dbl, '10 %', 0.1], [dbl, '0,5%', 0.005], [dbl, '1e3', 1000], [dbl, '- 5', -5], [dbl, '1 234,50', 1234.5],
    [cur, '12,5 €', 12.5], [cur, '(5)', -5], [cur, '10 %', 0.1], [lng, '12 €', 12], [lng, '10 %', 0], [lng, '(5)', -5],
    [dbl, '$12', 'invalidNumber'], [cur, '12,5 EUR', 'invalidNumber'], [dbl, 'abc', 'invalidNumber'],
  ])('%j %j gives %j', (fld, text, want) => expect(value(fld, text)).toBe(want))
  const year = String(new Date().getFullYear())
  it.each([
    ['5 mars 2026', '2026-03-05 00:00:00'], ['5-mars-2026', '2026-03-05 00:00:00'], ['5 mar 2026', '2026-03-05 00:00:00'], ['mars 2026', '2026-03-01 00:00:00'],
    ['1/2', `${year}-02-01 00:00:00`], ['5 mars', `${year}-03-05 00:00:00`], ['mar 5', `${year}-03-05 00:00:00`], ['05.03.2026', '2026-03-05 00:00:00'],
    ['14h30', '1899-12-30 14:30:00'], ['1/2/29', '2029-02-01 00:00:00'], ['1/2/49', '2049-02-01 00:00:00'], ['1/2/50', '1950-02-01 00:00:00'], ['mars', 'invalidDate'], ['lundi', 'invalidDate'],
  ])('a date typed as %j', (text, want) => expect(value(dt, text)).toBe(want))
})

describe('toDecimal of a number', () => {
  // The short way (String(n), when it has no exponent) against the long one it stands for: the same text read as a decimal.
  // With an exponent the long way is kept; its result must still be canonical and read back as the very same number.
  it('gives the canonical decimal text of every finite number', () => {
    const canon = { ...fr, decimalSep: '.', groupSep: '' }
    let seed = 20261208
    const rand = () => { seed = (seed + 0x6D2B79F5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const cases = [0, -0, 1, -1, 0.1, -0.1, 0.5, 12.5, 100, 999999.99, 0.1 + 0.2, 1 / 3, 2 ** 53, -(2 ** 53), 1e20, 123456789012345680000, 1e21, 1e-6, 1e-7, 5e-324, 1.7976931348623157e308, -2.5e-10]
    for (let i = 0; i < 200_000; i++) {
      const r = rand(), sign = rand() < 0.3 ? -1 : 1
      cases.push(sign * (r < 0.25 ? Math.floor(rand() * 1e9) : r < 0.5 ? Math.floor(rand() * 1e7) / 100 : r < 0.75 ? rand() * 1e6 : r < 0.9 ? rand() * 10 ** Math.floor(rand() * 40 - 20) : rand() * 10 ** Math.floor(rand() * 600 - 300)))
    }
    const wrong: string[] = []
    let plain = 0
    for (const n of cases) {
      const d = toDecimal(n, fr), s = String(n)
      const ok = d !== null && /^-?(0|[1-9]\d*)(\.\d*[1-9])?$/.test(d) && d !== '-0' && Object.is(Number(d), n === 0 ? 0 : n)
        && (s.includes('e') || (++plain, d === parseDecimal(s, canon)))
      if (!ok && wrong.length < 10) wrong.push(`${s} -> ${d}`)
    }
    expect(wrong).toEqual([])
    expect(plain).toBeGreaterThan(150_000) // most of the numbers above take the short way
  })
  it('has no text for a number that is not finite', () => {
    for (const n of [NaN, Infinity, -Infinity]) expect(toDecimal(n, fr)).toBeNull()
  })
})
