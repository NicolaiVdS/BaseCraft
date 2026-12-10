import { describe, expect, it } from 'vitest'
import { convertValue, sameStorage } from './convert-value'
import { localeInfo } from './locale-format'
import { defaultProps, type FieldProps } from './field-types'
import { generalDateOf } from './expr/format'
import { toSerial } from './expr/library'

const fr = localeInfo('fr-FR')
const P = (type: FieldProps['type'], extra: Partial<FieldProps> = {}): FieldProps => ({ ...defaultProps(type), ...extra })
const num = (numberSize: FieldProps['numberSize'], extra: Partial<FieldProps> = {}) => P('number', { numberSize, ...extra })
const text = P('shortText', { size: 255 })
const date = P('dateTime')
const yn = P('yesNo')
const cur = P('currency')
const dbl = num('double')
const long = num('longInteger')
const dec = (precision: number, scale: number) => num('decimal', { precision, scale })
const run = (from: FieldProps, to: FieldProps, v: unknown) => { const r = convertValue(from, to, v, fr); return [r.value, r.fate] }

// Each line: measured on the Access engine (DAO ALTER COLUMN, French settings), see the batch notes.
describe('convertValue, as the engine converts', () => {
  it.each([
    // date -> number: the serial number, whole numbers rounded to the nearest even
    [date, dbl, '2024-05-06 00:00:00', [45418, 'exact']],
    [date, dbl, '2024-05-07 13:00:00', [45419.541666666664, 'exact']],
    [date, long, '2024-05-07 13:00:00', [45420, 'changed']],
    [date, long, '2024-05-06 12:00:00', [45418, 'changed']],
    [date, long, '1899-12-29 12:00:00', [-2, 'changed']],
    [date, num('byte'), '2024-05-06 00:00:00', [null, 'lost']],
    [date, long, '1899-12-30 12:30:00', [1, 'changed']],
    [date, cur, '2024-05-07 13:00:00', [45419.5417, 'changed']],
    // date -> text: General Date of the region
    [date, text, '2024-05-06 00:00:00', ['06/05/2024', 'exact']],
    [date, text, '2024-05-07 13:00:00', ['07/05/2024 13:00:00', 'exact']],
    [date, text, '1899-12-30 12:30:00', ['12:30:00', 'exact']],
    [date, P('shortText', { size: 10 }), '2024-05-07 13:00:00', ['07/05/2024', 'changed']],
    // number -> date
    [dbl, date, 45418.5, ['2024-05-06 12:00:00', 'exact']],
    [dbl, date, 0.1, ['1899-12-30 02:24:00', 'exact']],
    [long, date, 40, ['1900-02-08 00:00:00', 'exact']],
    [dbl, date, 1e10, [null, 'lost']],
    [dbl, date, -657435, [null, 'lost']],
    // number -> whole number: nearest even
    [dbl, long, 2.5, [2, 'changed']],
    [dbl, long, 3.5, [4, 'changed']],
    [dbl, long, -0.5, [0, 'changed']],
    [dbl, long, 2147483647.5, [null, 'lost']],
    [dbl, num('byte'), 255.4, [255, 'changed']],
    [dbl, num('byte'), -0.6, [null, 'lost']],
    [cur, long, 1.5, [2, 'changed']],
    [cur, long, 2.5, [2, 'changed']],
    [long, num('byte'), 300, [null, 'lost']],
    [long, num('byte'), 40, [40, 'exact']],
    [long, num('integer'), -70000, [null, 'lost']],
    // number -> currency, decimal, single
    [dbl, cur, 1.23465, [1.2347, 'changed']],
    [dbl, cur, 1e300, [null, 'lost']],
    [dbl, dec(10, 2), 2.345, ['2.34', 'changed']],
    [dbl, dec(10, 2), 2.355, ['2.35', 'changed']],
    [dbl, dec(10, 2), -0.005, ['0.00', 'changed']],
    [dbl, dec(10, 2), 12345678.9, ['12345678.90', 'exact']],
    [dbl, dec(10, 2), 123456789.5, [null, 'lost']],
    [dec(10, 2), long, '123456.78', [123457, 'changed']],
    [dec(10, 2), long, '2.50', [2, 'changed']],
    [dec(10, 2), dec(12, 4), '2.35', ['2.3500', 'exact']],
    [dec(10, 2), text, '2.50', ['2,5', 'exact']],
    [dbl, num('single'), 3.5e38, [null, 'lost']],
    // number -> Yes/No: everything but 0 is Yes
    [dbl, yn, 10.5, [1, 'changed']],
    [dbl, yn, 0.5, [0, 'changed']],
    [dbl, yn, 0.6, [1, 'changed']],
    [long, yn, 1, [1, 'exact']],
    [long, yn, -1, [1, 'exact']],
    [long, yn, 0, [0, 'exact']],
    [cur, yn, 2, [1, 'changed']],
    [date, yn, '2024-05-06 00:00:00', [1, 'changed']],
    // Yes/No -> text, number, date: a Yes is -1
    [yn, text, 1, ['-1', 'exact']],
    [yn, text, 0, ['0', 'exact']],
    [yn, long, 1, [-1, 'exact']],
    [yn, num('byte'), 1, [255, 'exact']],
    [yn, num('integer'), 1, [-1, 'exact']],
    [yn, dbl, 0, [0, 'exact']],
    [yn, date, 1, ['1899-12-29 00:00:00', 'exact']],
    // number -> text
    [dbl, text, 2.5, ['2,5', 'exact']],
    [dbl, text, 1e15, ['1E+15', 'exact']],
    [dbl, text, 0.1, ['0,1', 'exact']],
    [cur, text, 12.3456, ['12,3456', 'exact']],
    [long, text, -5, ['-5', 'exact']],
    [dbl, P('shortText', { size: 10 }), 10000000000, ['1000000000', 'changed']],
    // text -> number: the region's reading
    [text, dbl, '12,5', [12.5, 'exact']],
    [text, dbl, '12.5', [null, 'lost']],
    [text, dbl, ' 12 ', [12, 'exact']],
    [text, dbl, '1 234,5', [1234.5, 'exact']],
    [text, dbl, '(12)', [-12, 'exact']],
    [text, dbl, '12-', [-12, 'exact']],
    [text, dbl, '12 %', [0.12, 'exact']],
    [text, dbl, 'abc', [null, 'lost']],
    [text, long, '12,5', [12, 'changed']],
    [text, long, '3,7', [4, 'changed']],
    [text, num('integer'), '70000', [null, 'lost']],
    [text, num('integer'), '32767,5', [null, 'lost']],
    [text, cur, '1,23465', [1.2346, 'changed']],
    [text, long, '', [null, 'exact']],
    // text -> date: the region's reading
    [text, date, '06/05/2024', ['2024-05-06 00:00:00', 'exact']],
    [text, date, '2024-05-06', ['2024-05-06 00:00:00', 'exact']],
    [text, date, '12/31/2024', ['2024-12-31 00:00:00', 'exact']],
    [text, date, '13:45', ['1899-12-30 13:45:00', 'exact']],
    [text, date, '06/05/2024 13:00', ['2024-05-06 13:00:00', 'exact']],
    [text, date, '31/02/2024', [null, 'lost']],
    [text, date, '0', [null, 'lost']],
    [text, date, 'abc', [null, 'lost']],
    // text -> Yes/No
    [text, yn, '12', [1, 'changed']],
    [text, yn, '0', [0, 'exact']],
    [text, yn, '-1', [1, 'exact']],
    [text, yn, 'Yes', [1, 'exact']],
    [text, yn, 'false', [0, 'exact']],
    [text, yn, 'oui', [0, 'changed']],
    [text, yn, 'abc', [0, 'changed']],
    [text, yn, '0,4', [0, 'changed']],
  ])('%#: %o -> %o', (from, to, v, [value, fate]) => {
    expect(run(from, to, v)).toEqual([value, fate])
  })

  it('cuts a long text to a short one and says so', () => {
    expect(convertValue(P('longText'), P('shortText', { size: 5 }), 'abcdefgh', fr)).toMatchObject({ value: 'abcde', fate: 'changed', why: 'cut' })
    expect(convertValue(text, P('shortText', { size: 5 }), '  ab  ', fr)).toMatchObject({ value: '  ab ', fate: 'changed' })
  })
  it('never turns a Double into text that reads back differently', () => {
    const r = convertValue(dbl, text, 1234567890123456, fr)
    expect(Number(String(r.value).replace(',', '.'))).toBe(1234567890123456)
  })
  it('Rich Text to plain keeps the words, plain to Rich Text reads no markup', () => {
    const rich = P('longText', { textFormat: 'rich' })
    expect(convertValue(rich, P('longText'), '<div>a &amp; b</div><div>c</div>', fr)).toMatchObject({ value: 'a & b\nc', fate: 'changed', why: 'format' })
    expect(convertValue(P('longText'), rich, 'x <b> y', fr)).toMatchObject({ value: '<div>x &lt;b&gt; y</div>', fate: 'exact' })
  })
  it('date to text in every language of the interface gives what General Date gives', () => {
    const isos = ['2024-05-06 00:00:00', '2024-05-07 13:00:01', '1899-12-30 12:30:00', '1899-12-30 00:00:00', '1899-12-29 06:00:00', '0100-01-01 00:00:00', '9999-12-31 23:59:59', '2024-01-02 04:05:06']
    for (const locale of ['fr-FR', 'en-US', 'en-GB', 'de-DE', 'es-ES', 'it-IT', 'pt-BR', 'nl-NL', 'pl-PL', 'ja-JP', 'ko-KR', 'zh-CN']) {
      for (const iso of isos) {
        expect(convertValue(date, P('longText'), iso, localeInfo(locale)).value, `${locale} ${iso}`).toBe(generalDateOf(toSerial(iso), locale))
      }
    }
  })
  it('an empty text stays empty into Long Text or Hyperlink; only an explicit No to Allow Zero Length empties it, and says so', () => {
    expect(convertValue(text, P('longText'), '', fr)).toMatchObject({ value: '', fate: 'exact' })
    expect(convertValue(text, P('hyperlink'), '', fr)).toMatchObject({ value: '', fate: 'exact' })
    expect(convertValue(text, P('shortText', { size: 10, allowZeroLength: false }), '', fr)).toMatchObject({ value: null, fate: 'changed', why: 'zeroLength' })
    expect(sameStorage(text, P('shortText', { size: 255, allowZeroLength: false }))).toBe(false)
  })
  it('an infinite number reads as no number', () => {
    expect(run(text, yn, '1e999')).toEqual([0, 'changed'])
    expect(run(text, dbl, '1e999')).toEqual([null, 'lost'])
  })
  it('sameStorage: same type, nothing narrower', () => {
    expect(sameStorage(text, P('shortText', { size: 300 }))).toBe(true)
    expect(sameStorage(text, P('shortText', { size: 10 }))).toBe(false)
    expect(sameStorage(dbl, long)).toBe(false)
    expect(sameStorage(dec(10, 2), dec(10, 2))).toBe(true)
  })
})
