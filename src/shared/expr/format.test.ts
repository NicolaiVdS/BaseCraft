import { describe, expect, it } from 'vitest';
import type { Value } from './ast';
import { FORMATS_BY_TYPE, formatNumberFn, formatStrict, formatValue, namedFormatId } from './format';
import { bool, date, EMPTY, num, str, toSerial } from './library';

const NBSP = String.fromCharCode(0xa0); // the group separator and the percent sign's neighbour in Windows' French
const d = (iso: string): Value => date(toSerial(iso));
const ctxOf = (locale: string, decimalPlaces?: 'auto' | number) => ({ locale, lang: locale.startsWith('fr') ? 'fr' as const : 'en' as const, decimalPlaces });
// the Format property of a field or a control (named ids, « Euro » allowed)
const fmt = (v: Value, f: string | undefined, locale: string, decimalPlaces?: 'auto' | number): string => formatValue(v, f, ctxOf(locale, decimalPlaces));
// the Format function (Access's own words, an unreadable format is an error)
const fn = (v: Value, f: string | undefined, locale = 'fr-FR'): string => formatStrict(v, f, ctxOf(locale));

describe('formatValue: the Format property', () => {
  it.each<[Value, string, string, string]>([
    [num(1234.5), 'fixed', 'fr-FR', '1234,50'],
    [num(1234.5), 'standard', 'fr-FR', `1${NBSP}234,50`],
    [num(0.125), 'percent', 'fr-FR', '12,50%'],
    [num(1234.5), 'euro', 'en-US', '€1,234.50'],
    [num(1234.5), 'currency', 'fr-FR', `1${NBSP}234,50 €`],
    [num(-3), '0.0;(0.0);"zéro"', 'fr-FR', '(3,0)'],
    [num(0), '0.0;(0.0);"zéro"', 'fr-FR', 'zéro'],
    [d('2026-10-21 14:05:00'), 'dddd d mmmm yyyy', 'fr-FR', 'mercredi 21 octobre 2026'],
    [d('2026-10-21 14:05:00'), 'hh:nn', 'fr-FR', '14:05'],
    [d('2026-10-21 00:00:00'), 'shortDate', 'fr-FR', '21/10/2026'],
    [bool(true), 'yesNo', 'fr-FR', 'Oui'],
    [str('Dupont'), '>', 'fr-FR', 'DUPONT'],
    [null, '0;0;0;"(vide)"', 'fr-FR', '(vide)'],
  ])('%#', (v, f, loc, out) => expect(fmt(v, f, loc)).toBe(out));

  it('number sections, groups, literals', () => {
    expect(fmt(num(1234567.891), '#,##0.00', 'en-US')).toBe('1,234,567.89');
    expect(fmt(num(0.5), '#.##', 'en-US')).toBe('.5');
    expect(fmt(num(5), '000', 'fr-FR')).toBe('005');
    expect(fmt(num(0.125), '0.0%', 'fr-FR')).toBe('12,5%');
    expect(fmt(num(12), '0" kg"', 'fr-FR')).toBe('12 kg');
    expect(fmt(num(12), '0\\€', 'fr-FR')).toBe('12€');
    expect(fmt(num(-5), '0', 'fr-FR')).toBe('-5');
    expect(fmt(EMPTY, '0.0', 'fr-FR')).toBe('0,0');
    expect(fmt(EMPTY, '@', 'fr-FR')).toBe('');
    expect(fmt(null, '0.0', 'fr-FR')).toBe('');
  });

  it('named numbers, decimalPlaces override, scientific', () => {
    expect(fmt(num(1234.5), 'fixed', 'fr-FR', 0)).toBe('1235');
    expect(fmt(num(1234.5), 'fixed', 'fr-FR', 'auto')).toBe('1234,50');
    expect(fmt(num(1234.5), 'generalNumber', 'de-DE')).toBe('1234,5');
    expect(fmt(num(1234.5), 'scientific', 'en-US')).toBe('1.23E+03');
  });

  it('named dates and times', () => {
    const v = d('2026-10-21 14:05:09');
    expect(fmt(v, 'generalDate', 'fr-FR')).toBe('21/10/2026 14:05:09');
    expect(fmt(v, 'longDate', 'fr-FR')).toBe('mercredi 21 octobre 2026');
    expect(fmt(v, 'mediumDate', 'en-US')).toBe('21-Oct-26'); // dd-mmm-yy, as Access
    expect(fmt(v, 'shortDate', 'en-US')).toBe('10/21/2026');
    expect(fmt(v, 'longTime', 'fr-FR')).toBe('14:05:09');
    expect(fmt(v, 'shortTime', 'fr-FR')).toBe('14:05');
    expect(fmt(v, 'mediumTime', 'en-US')).toMatch(/^02:05 PM$/);
    expect(fmt(v, 'yyyy-mm-dd hh:nn:ss', 'fr-FR')).toBe('2026-10-21 14:05:09');
    expect(fmt(v, 'd/m/yy "à" h', 'fr-FR')).toBe('21/10/26 à 14');
  });

  it('yes/no labels follow the language', () => {
    expect(fmt(bool(false), 'trueFalse', 'fr-FR')).toBe('Faux');
    expect(fmt(bool(true), 'onOff', 'en-US')).toBe('On');
    expect(fmt(num(0), 'yesNo', 'en-US')).toBe('No');
    expect(fmt(bool(true), 'yesNo', 'en-US')).toBe('Yes');
  });

  it('text', () => {
    expect(fmt(str('Dupont'), '<', 'fr-FR')).toBe('dupont');
    expect(fmt(str('Dupont'), '"M. "@', 'fr-FR')).toBe('M. Dupont');
  });

  it('a format that cannot be read shows the plain value in a cell (the Format function says why)', () => {
    expect(fmt(num(1.5), '"unterminated', 'fr-FR')).toBe('1,5');
    expect(fmt(num(1.5), undefined, 'fr-FR')).toBe('1,5');
    expect(fmt(str('abc'), 'fixed', 'fr-FR')).toBe('abc');
    expect(fmt(num(Infinity), 'fixed', 'fr-FR')).toBe('Infinity');
    expect(() => fn(num(1.5), '"unterminated')).toThrow(expect.objectContaining({ code: 'badArgument' }));
  });

  it('lists named formats by type', () => {
    expect(FORMATS_BY_TYPE.dateTime).toContain('longDate');
    expect(FORMATS_BY_TYPE.shortText).toEqual([]);
    expect(FORMATS_BY_TYPE.yesNo).toEqual(['yesNo', 'trueFalse', 'onOff']);
  });

  it("accepts Access's English names, case and spaces ignored", () => {
    expect(fmt(num(1234.5), 'Fixed', 'fr-FR')).toBe('1234,50');
    expect(fmt(num(1234.5), 'general number', 'fr-FR')).toBe('1234,5');
    expect(fmt(d('2026-10-21 14:05:09'), 'Short Date', 'fr-FR')).toBe('21/10/2026');
    expect(fmt(bool(true), 'Yes/No', 'en-US')).toBe('Yes');
    expect(fmt(bool(false), 'ON/off', 'en-US')).toBe('Off');
    expect(namedFormatId('True/False')).toBe('trueFalse');
    expect(namedFormatId('fixed')).toBe('fixed');
    expect(namedFormatId('0.00')).toBeUndefined();
  });
});

describe('Format function (measured on the Access database engine, see reference.test.ts)', () => {
  const v = d('2026-03-15 14:30:45');
  it('text: one character a placeholder, @ pads, & does not, ! fills from the left, < and > change the case', () => {
    expect(fn(str('abcdef'), '@@@-@@@')).toBe('abc-def');
    expect(fn(str('abc'), '@@@-@@@')).toBe('   -abc');
    expect(fn(num(465043799), '@@@-@@-@@@@')).toBe('465-04-3799');
    expect(fn(str('ab'), '(&&)')).toBe('(ab)');
    expect(fn(str('abcdef'), '!@@@')).toBe('def');
    expect(fn(str('ab'), '!@@@')).toBe('ab ');
    expect(fn(str('abc'), '>@')).toBe('ABC');
    expect(fn(str('Hello World'), '@@@-@@@')).toBe('Hel-lo World');
    expect(fn(str(''), '@;"vide"')).toBe('vide');
    expect(fn(null, '@;"vide"')).toBe('vide');
  });

  it('numbers: placeholders, scaling, scientific, sections and zero', () => {
    expect(fn(num(1234567.891), '000-000')).toBe('1234-568');
    expect(fn(num(1234.5678), '0.00E+00')).toBe('1,23E+03');
    expect(fn(num(0.00012), '00.0E+0')).toBe('12,0E-5');
    expect(fn(num(1234567.891), '0,')).toBe('1235');
    expect(fn(num(1234.5678), '.00')).toBe('1234,57');
    expect(fn(num(0.5), '0%')).toBe('50%');
    expect(fn(num(1234.5678), '% 0')).toBe('% 1235'); // a % before the digits does not scale
    expect(fn(num(-0.4), '0')).toBe('0'); // no "-0"
    expect(fn(num(0.4), '0;(0);zero')).toBe('zero'); // a number that rounds to zero is zero
    expect(fn(num(-1234), ';0')).toBe('1234');
    expect(fn(num(-1234), '0;')).toBe('-1234');
    expect(fn(num(1234), '[Red]0')).toBe('1234');
    expect(fn(num(2.5), '0')).toBe('3'); // half up, not banker's
    expect(fn(num(-2.5), '0')).toBe('-3');
    expect(fn(num(1234.5), '0.0-0')).toBe('1234,5-0');
    expect(fn(num(0.1 + 0.2), '0.00000000000000000')).toBe('0,30000000000000000'); // 15 significant digits
  });

  it('a letter that is a date token makes it a date format, whatever the value (Format(1234, "d0") is 180)', () => {
    expect(fn(num(1234), 'd0')).toBe('180');
    expect(fn(num(1234), 'x0y')).toBe('x1234y');
    expect(fn(num(1234), '0 a')).toBe('1234 a');
  });

  it('dates: every token', () => {
    expect(fn(v, 'q')).toBe('1');
    expect(fn(v, 'w')).toBe('1');
    expect(fn(v, 'ww')).toBe('12');
    expect(fn(v, 'y')).toBe('74');
    expect(fn(v, 'ddddd')).toBe('15/03/2026');
    expect(fn(v, 'dddddd')).toBe('dimanche 15 mars 2026');
    expect(fn(v, 'ttttt')).toBe('14:30:45');
    expect(fn(v, 'c')).toBe('15/03/2026 14:30:45');
    expect(fn(v, 'h:nn AM/PM', 'en-US')).toBe('2:30 PM');
    expect(fn(v, 'a/p', 'en-US')).toBe('p');
    expect(fn(v, 'mm:ss')).toBe('03:45'); // mm after nothing is the month
    expect(fn(v, 'hh:mm')).toBe('14:30');
    expect(fn(v, 'mmm')).toBe('mars');
    expect(fn(d('2027-01-05 09:05:03'), 'dd mmm')).toBe('05 janv');
    expect(fn(v, 'ww', 'fr-FR')).toBe('12');
    expect(formatStrict(v, 'ww', { ...ctxOf('fr-FR'), firstDay: 2, firstWeek: 2 })).toBe('11'); // Monday, first week with four days: ISO 8601
  });

  it('named formats are the words of Access', () => {
    expect(fn(num(1234.5), 'Currency')).toBe(`1${NBSP}234,50 €`);
    expect(fn(num(1234.5), 'Euro')).toBe('Euro'); // not a name of the function (only of the Format property)
    expect(fn(v, 'Short  Date')).toBe('4514ort  15ate'); // a space makes it a custom format, as in Access
    expect(fn(d('2026-03-15 00:00:00'), 'General Date')).toBe('15/03/2026');
    expect(fn(d('1899-12-30 14:30:00'), 'General Date')).toBe('14:30:00'); // a time alone has no date
    expect(fn(num(0.5), 'Percent')).toBe('50,00%');
    expect(fn(bool(true), 'Yes/No')).toBe('Oui');
  });

  it('a text that is a number or a date is formatted as one', () => {
    expect(fn(str('5'), '0.00')).toBe('5,00');
    expect(fn(str('abc'), '0.00')).toBe('abc');
    expect(fn(str('(5)'), '0.00')).toBe('-5,00');
    expect(fn(str('5%'), '0.00')).toBe('0,05');
    expect(fn(str('15/03/2026'), 'yyyy')).toBe('2026');
  });

  it('FormatNumber and its cousins', () => {
    const c = ctxOf('fr-FR');
    expect(formatNumberFn('number', { v: 1234.5678 }, -1, -2, -2, -2, c)).toBe(`1${NBSP}234,57`);
    expect(formatNumberFn('number', { v: 0.5 }, 2, 0, -2, -2, c)).toBe(',50');
    expect(formatNumberFn('number', { v: -1234.5678 }, 2, -2, -1, -2, c)).toBe(`(1${NBSP}234,57)`);
    expect(formatNumberFn('percent', { v: 0.5 }, -1, -2, -2, -2, c)).toBe('50,00%');
    expect(formatNumberFn('currency', { v: -1234.5 }, -1, -2, -2, -2, c)).toBe(`-1${NBSP}234,50 €`);
  });
});

describe('four-digit year (O2 R11)', () => {
  const ctx = { locale: 'fr-FR', lang: 'fr' as const };
  const y4 = { ...ctx, fourDigitYear: true };
  const v = d('2026-03-05 00:00:00');
  it('overrides yy in a custom date format only', () => {
    expect(formatValue(v, 'dd/mm/yy', ctx)).toBe('05/03/26');
    expect(formatValue(v, 'dd/mm/yy', y4)).toBe('05/03/2026');
    expect(formatValue(v, 'dd/mm/yyyy', y4)).toBe('05/03/2026');
    expect(formatValue(v, 'dd/mm/yy "yy"', y4)).toBe('05/03/2026 yy');
    expect(formatValue(v, 'dd/mm/yy\\y', y4)).toBe('05/03/2026y');
    for (const f of ['shortDate', 'mediumDate', 'longDate', 'generalDate']) expect(formatValue(v, f, y4)).toBe(formatValue(v, f, ctx));
    expect(formatValue(num(26), '00', y4)).toBe('26');
  });
});
