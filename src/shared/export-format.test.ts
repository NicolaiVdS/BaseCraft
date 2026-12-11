import { describe, expect, it } from 'vitest';
import { NO_TOKENS, YES_TOKENS } from './coerce';
import { defaultExportSpec, type ExportTextSpec } from './exchange';
import { csvRecord, encodeText, excelCurrencyFormat, excelDateFormat, exportCell, guardText, sheetName } from './export-format';
import { defaultProps, type FieldProps, type FieldType } from './field-types';
import { localeInfo } from './locale-format';
import type { SourceField } from './record-source';

const fr = localeInfo('fr-FR');
const t = { info: fr, yes: 'Vrai', no: 'Faux' };
const sf = (name: string, type: FieldType, props: Partial<FieldProps> = {}): SourceField => ({ name, type, props: { ...defaultProps(type), ...props } as FieldProps });
const spec = (delimiter: ExportTextSpec['delimiter'], qualifier: ExportTextSpec['qualifier']): ExportTextSpec => ({ ...defaultExportSpec(fr), delimiter, qualifier });

describe('exportCell', () => {
  it('numbers use the region separator, no grouping', () => {
    expect(exportCell(1234.5, sf('n', 'number', { numberSize: 'double' }), t)).toBe('1234,5');
    expect(exportCell(12.5, sf('c', 'currency'), t)).toBe('12,5');
    expect(exportCell(1234.5, sf('n', 'number', { numberSize: 'double' }), { ...t, info: localeInfo('en-US') })).toBe('1234.5');
  });
  it('dates: time only when not midnight', () => {
    expect(exportCell('2026-10-23T00:00:00', sf('d', 'dateTime'), t)).toBe('23/10/2026');
    expect(exportCell('2026-10-23T09:05:00', sf('d', 'dateTime'), t)).toBe('23/10/2026 09:05:00');
    expect(exportCell('2026-10-23 09:05:00', sf('d', 'dateTime'), { ...t, info: localeInfo('en-US') })).toBe('10/23/2026 09:05:00');
  });
  it('yes/no words read back by the importer', () => {
    expect(YES_TOKENS).toContain('vrai'); expect(NO_TOKENS).toContain('false');
    for (const [y, n] of [['Vrai', 'Faux'], ['True', 'False']]) {
      expect(YES_TOKENS).toContain(y!.toLowerCase()); expect(NO_TOKENS).toContain(n!.toLowerCase());
    }
    expect(exportCell(1, sf('b', 'yesNo'), t)).toBe('Vrai');
    expect(exportCell(0, sf('b', 'yesNo'), t)).toBe('Faux');
  });
  it('text as stored, null empty', () => {
    expect(exportCell(' a;b ', sf('s', 'shortText'), t)).toBe(' a;b ');
    expect(exportCell(null, sf('s', 'shortText'), t)).toBeNull();
  });
});

describe('csvRecord', () => {
  it('quotes text and doubles the qualifier', () => expect(csvRecord(['Il a dit "oui"', '3'], [true, false], spec(';', '"')).line).toBe('"Il a dit ""oui""";3'));
  it('empty text vs null', () => expect(csvRecord(['', null, 'x'], [true, true, true], spec(';', '"')).line).toBe('"";;"x"'));
  it('ambiguous without qualifier', () => expect(csvRecord(['a;b'], [true], spec(';', '')).ambiguous).toBe(true));
  it('a number holding the delimiter is written as is and reported', () => {
    expect(csvRecord(['1,5'], [false], spec(',', '"'))).toEqual({ line: '1,5', ambiguous: true });
  });
});

describe('encodeText', () => {
  it('cp1252', () => {
    const r = encodeText('€é😀', 'windows-1252');
    expect([...r.bytes]).toEqual([0x80, 0xe9, 0x3f]);
    expect(r.unmappable).toBe(1);
  });
  it('utf-8 with and without BOM', () => {
    expect([...encodeText('é', 'utf-8-bom').bytes]).toEqual([0xef, 0xbb, 0xbf, 0xc3, 0xa9]);
    expect([...encodeText('é', 'utf-8').bytes]).toEqual([0xc3, 0xa9]);
  });
});

it('default spec follows the region', () => {
  expect(defaultExportSpec(fr).delimiter).toBe(';');
  expect(defaultExportSpec(localeInfo('en-US')).delimiter).toBe(',');
});

describe('Excel formats', () => {
  it('sheet names', () => {
    expect(sheetName('Ventes [2026]: T1/T2?')).toBe('Ventes 2026 T1T2');
    expect(sheetName('x'.repeat(40))).toHaveLength(31);
    expect(sheetName('[]')).toBe('Sheet1');
  });
  it('formats', () => {
    expect(excelCurrencyFormat(localeInfo('fr-FR'))).toBe('#,##0.00\\ "€"');
    expect(excelCurrencyFormat(localeInfo('en-US'))).toBe('"$"#,##0.00');
    expect(excelDateFormat(localeInfo('fr-FR'), false)).toBe('dd/mm/yyyy');
    expect(excelDateFormat(localeInfo('fr-FR'), true)).toBe('dd/mm/yyyy hh:mm:ss');
    expect(excelDateFormat(localeInfo('en-US'), false)).toBe('m/d/yyyy');
    expect(excelDateFormat(localeInfo('en-US'), true)).toBe('m/d/yyyy h:mm:ss');
  });
});

describe('exportCell, neutralise (the web)', () => {
  const safe = { ...t, neutralise: true };
  it('a text a spreadsheet would read as a formula gets an apostrophe; numbers, dates and other texts are untouched', () => {
    for (const v of ['=1+1', '+1', '-1', '@a', '\tx', '\rx']) expect(exportCell(v, sf('a', 'shortText'), safe)).toBe(`'${v}`);
    expect(exportCell(-5, sf('n', 'number', { numberSize: 'double' }), safe)).toBe('-5');
    expect(exportCell('2026-01-02 00:00:00', sf('d', 'dateTime'), safe)).toBe('02/01/2026');
    expect(exportCell('plain = ok', sf('a', 'shortText'), safe)).toBe('plain = ok');
    expect(exportCell('=1+1', sf('a', 'shortText'), t)).toBe('=1+1'); // desktop: as stored
  });
});

describe('the protection holds whatever the type of the field', () => {
  const on = { ...t, neutralise: true, keepNumbers: true };
  const P = `=cmd|' /C calc'!A0`;
  it('a Number, Currency, AutoNumber or Date/Time field that holds text, and the Yes/No words', () => {
    for (const type of ['number', 'currency', 'autoNumber', 'dateTime'] as const) expect(exportCell(P, sf('a', type), on), type).toBe(`'${P}`);
    expect(exportCell(1, sf('b', 'yesNo'), { ...on, yes: P })).toBe(`'${P}`);
    expect(exportCell(0, sf('b', 'yesNo'), { ...on, no: '@SUM(1+1)' })).toBe(`'@SUM(1+1)`);
    expect(exportCell(-5, sf('n', 'number', { numberSize: 'double' }), on)).toBe('-5');   // a real number is untouched
    expect(exportCell(P, sf('a', 'number'), t)).toBe(P);   // protection off: as stored
  });
  it('a cell that is not wrapped protects each piece that starts a new cell or a new line', () => {
    const none = spec(';', '');
    expect(csvRecord([`safe;${P}`], [true], none, on).line).toBe(`safe;'${P}`);
    expect(csvRecord([`safe\r\n${P}`], [true], none, on).line).toBe(`safe\r\n'${P}`);
    expect(csvRecord([`a\n=b;c`], [true], none, on).line).toBe(`a\n'=b;c`);
    expect(csvRecord([`safe;${P}`], [true], none).line).toBe(`safe;${P}`);   // off: as before
    expect(csvRecord([`a|=b`], [true], spec('|', ''), on).line).toBe(`a|'=b`);
    expect(csvRecord([`a.=b`], [true], { ...none, delimiter: '.' as never }, on).line).toBe(`a.'=b`);   // a delimiter that is a regex character
  });
});

describe('the protection sees a formula behind leading double quotes or blanks', () => {
  const on = { ...t, neutralise: true, keepNumbers: true };
  const F = `"=cmd|' /C calc'!A0"`;
  it('every field type, the header and the pieces after a delimiter or a line end', () => {
    for (const type of ['number', 'currency', 'autoNumber', 'dateTime', 'shortText', 'longText'] as const) expect(exportCell(F, sf('a', type), on), type).toBe(`'${F}`);
    for (const lead of [' ', '  ', '"', '""', '" ', ' "', ' ', '\u0001']) expect(exportCell(`${lead}=1+1`, sf('a', 'number'), on), JSON.stringify(lead)).toBe(`'${lead}=1+1`);
    expect(exportCell('"+SUM(A1)"', sf('a', 'shortText'), on)).toBe(`'"+SUM(A1)"`);
    expect(exportCell('"@x"', sf('a', 'shortText'), on)).toBe(`'"@x"`);
    const semi = spec(';', '');
    expect(csvRecord([`1;${F}`, 'x'], [false, false], semi, on).line).toBe(`1;'${F};x`);
    expect(csvRecord([`1\n${F}`], [false], semi, on).line).toBe(`1\n'${F}`);
    expect(guardText(F, on)).toBe(`'${F}`);   // a header or an alias
  });
  it('text that is no formula, and the protection off, are untouched', () => {
    for (const s of ['"quoted"', ' padded', '"+33 6 12"', 'a "=" b', '"1"']) expect(exportCell(s, sf('a', 'shortText'), on), s).toBe(s);
    expect(exportCell(F, sf('a', 'number'), t)).toBe(F);
  });
});
