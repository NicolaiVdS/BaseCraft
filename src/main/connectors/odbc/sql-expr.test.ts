import { describe, expect, it } from 'vitest';
import { FUNCTIONS } from '../../../shared/expr/catalog';
import { parseCanonical } from '../../../shared/expr/parser';
import type { FieldProps, FieldType } from '../../../shared/field-types';
import { exprType, type BoundQuery } from '../../../shared/query/bind';
import { profileOf } from './dialects';
import type { HelperInfo } from './helper';
import { ODBC_FUNCTIONS, odbcCheck, odbcCondition, odbcIdent, odbcOrderKeys, odbcValue, type OdbcExprCtx } from './sql-expr';

const PERVASIVE = profileOf({ dbms: 'Pervasive.SQL', version: '11.30', quote: '"', txn: true, absolute: true, nullsLow: true, likeEscape: true,
  functions: { string: 0xfd7fff, numeric: 0xffffff, timedate: 0x17ffff, system: 7, convert: 1, add: 0x15e, diff: 0x15e, oj: 127 } } satisfies HelperInfo);
const BARE = profileOf({ dbms: 'SQLite', version: '3', quote: '"', txn: true, absolute: true, nullsLow: false, likeEscape: true, functions: {} });

const TYPES: Record<string, FieldType> = {
  Ville: 'shortText', Nom: 'shortText', Code: 'shortText', OrderDatum: 'shortText', Date: 'dateTime', n: 'number', x: 'number', m: 'currency',
  ID: 'autoNumber', Actif: 'yesNo',
};
const PROPS: Record<string, Partial<FieldProps>> = { n: { numberSize: 'longInteger' }, x: { numberSize: 'double' } };
const stub = { refs: { get: (e: { k: string; name?: string }) => (e.k === 'id' && TYPES[e.name!] ? { kind: 'column', type: TYPES[e.name!] } : undefined) },
  params: [], selects: new Map() } as unknown as BoundQuery;
const ctx = (o: Partial<OdbcExprCtx> = {}): OdbcExprCtx => ({
  resolve: (e) => (e.k === 'id' && e.name === 'P' ? { sql: '?', type: 'shortText', params: [{ value: 'Du*', type: 'text' }], param: true }
    : e.k === 'id' && e.name === 'Z' ? { sql: '?', type: 'shortText', params: [{ value: 'a\u0000b', type: 'text' }], param: true }
    : e.k === 'id' && e.name === 'K' ? { sql: '?', type: 'shortText', params: [{ value: '0042', type: 'text' }], param: true }
      : { sql: odbcIdent(e.k === 'id' ? e.name : e.path.join('.'), PERVASIVE), type: e.k === 'id' ? TYPES[e.name] ?? null : null,
        ...(e.k === 'id' && PROPS[e.name] ? { props: PROPS[e.name] as FieldProps } : {}) }),
  typeOf: (e) => exprType(e, stub),
  now: new Date(2026, 11, 11, 14, 5, 9),
  profile: PERVASIVE,
  ...o,
});
const c = (src: string, o?: Partial<OdbcExprCtx>) => odbcCheck(odbcCondition(parseCanonical(src), ctx(o)));
const v = (src: string, o?: Partial<OdbcExprCtx>) => odbcCheck(odbcValue(parseCanonical(src), ctx(o)));
const sql = (src: string, o?: Partial<OdbcExprCtx>) => v(src, o).sql;
const refused = (name: string) => `bc:serverFunction|${name}|odbc`;

describe('text comparisons', () => {
  it('without case, values as parameters', () => {
    expect(c('[Ville] = "Lyon"')).toEqual({ sql: '{fn UCASE("Ville")} = {fn UCASE(?)}', params: [{ value: 'Lyon', type: 'text' }] });
    expect(c('[Ville] = [Nom]').sql).toBe('{fn UCASE("Ville")} = {fn UCASE("Nom")}');
  });
  it('an equality with values that have no letter compares as is (the server\'s index stays usable)', () => {
    expect(c('[Code] = "0123"').sql).toBe('"Code" = ?');
    expect(c('[Code] = [K]').sql).toBe('"Code" = ?');
    expect(c('[Code] In ("01", "02")').sql).toBe('("Code" = ? OR "Code" = ?)');
    expect(c('[Code] In ("01", "A2")').sql).toBe('("Code" = ? OR {fn UCASE("Code")} = {fn UCASE(?)})');
    expect(c('[n] Not In (1, [x])').sql).toBe('NOT ("n" = 1 OR "n" = "x")'); // In as ORs: Pervasive takes no column in a value list
    expect(c('[Code] > "01"').sql).toBe('{fn UCASE("Code")} > {fn UCASE(?)}'); // an order folds: `_` sorts between `A` and `a`
    expect(c('[Code] Between "1" And "2"').sql).toBe('{fn UCASE("Code")} BETWEEN {fn UCASE(?)} AND {fn UCASE(?)}');
  });
  it('without UCASE a text comparison is refused, a letterless equality is not', () => {
    expect(() => c('[Ville] = "Lyon"', { profile: BARE })).toThrow(refused('='));
    expect(c('[Code] = "0123"', { profile: BARE }).sql).toBe('"Code" = ?');
  });
});

describe('Like', () => {
  it('* and ? as % and _, the pattern in capitals, one parameter', () => {
    expect(c('[Nom] Like "Du*"')).toEqual({ sql: '{fn UCASE("Nom")} LIKE ?', params: [{ value: 'DU%', type: 'text' }] });
    expect(c('[Nom] Like [P]').params).toEqual([{ value: 'DU%', type: 'text' }]);
    expect(c('[Code] Like "12?4*"')).toEqual({ sql: '"Code" LIKE ?', params: [{ value: '12_4%', type: 'text' }] });
    expect(c('[Nom] Not Like "é*"').params[0]!.value).toBe('É%');
  });
  it('#, […], a pattern per row, and a literal % or _ without ESCAPE are refused', () => {
    for (const p of ['"a#"', '"[ab]*"', '[Ville]', '"50%"', '"a_b"']) expect(() => c(`[Nom] Like ${p}`)).toThrow(refused('Like'));
  });
  it('with ESCAPE (a generic driver that has it) a literal % is escaped', () => {
    expect(c('[Code] Like "50%*"', { profile: BARE })).toEqual({ sql: '"Code" LIKE ? {escape \'\\\'}', params: [{ value: '50\\%%', type: 'text' }] });
  });
});

describe('operators', () => {
  it('& joins texts and whole numbers, Null as ""', () => {
    expect(sql('[Nom] & [n]')).toBe('{fn CONCAT(COALESCE("Nom", \'\'), COALESCE({fn CONVERT("n", SQL_VARCHAR)}, \'\'))}');
    expect(sql('[Nom] & Null')).toBe('{fn CONCAT(COALESCE("Nom", \'\'), \'\')}');
    expect(() => sql('[Nom] & [x]')).toThrow(refused('&')); // a double's digits would be the server's
  });
  it('/ in doubles; \\ and Mod of whole numbers only; ^ as POWER', () => {
    expect(sql('[n] / 2')).toBe('{fn CONVERT("n", SQL_DOUBLE)} / 2');
    expect(sql('[n] \\ 2')).toBe('("n" / 2)');
    expect(() => sql('[n] \\ 2', { profile: BARE })).toThrow(refused('\\'));
    expect(() => sql('[x] \\ 2')).toThrow(refused('\\'));
    expect(sql('[n] Mod 3')).toBe('{fn MOD("n", 3)}');
    expect(sql('[n] ^ 2')).toBe('{fn POWER("n", 2)}');
    expect(v('[n] * 2.5')).toEqual({ sql: '"n" * ?', params: [{ value: '2.5', type: 'decimal' }] });
  });
  it('a date plus whole days', () => {
    expect(sql('[Date] + 1')).toBe('{fn TIMESTAMPADD(SQL_TSI_DAY, 1, "Date")}');
    expect(sql('[Date] - [n]')).toBe('{fn TIMESTAMPADD(SQL_TSI_DAY, -"n", "Date")}');
    expect(() => sql('[Date] - [Date]')).toThrow(refused('-'));
  });
  it('a condition as a value is -1/0; Xor is Null when a side is; a Yes/No value is -1/0', () => {
    expect(sql('[n] > 1')).toBe('CASE WHEN "n" > 1 THEN -1 WHEN NOT ("n" > 1) THEN 0 END');
    expect(c('[n] > 1 Xor [n] < 5').sql).toBe('(("n" > 1) AND NOT ("n" < 5)) OR (NOT ("n" > 1) AND ("n" < 5))');
    expect(sql('[Actif]')).toBe('CASE WHEN "Actif" IS NULL THEN NULL WHEN "Actif" <> 0 THEN -1 ELSE 0 END');
  });
});

describe('functions', () => {
  it('a Pervasive date kept as text: its bytes read on the server', () => {
    expect(sql('(Asc(Mid([OrderDatum],4,1))*256+Asc(Mid([OrderDatum],3,1)))*10000+Asc(Mid([OrderDatum],2,1))*100+Asc(Mid([OrderDatum],1,1))'))
      .toBe('(((({fn ASCII({fn SUBSTRING("OrderDatum", 4, 1)})} * 256) + {fn ASCII({fn SUBSTRING("OrderDatum", 3, 1)})}) * 10000) + ({fn ASCII({fn SUBSTRING("OrderDatum", 2, 1)})} * 100)) + {fn ASCII({fn SUBSTRING("OrderDatum", 1, 1)})}');
    expect(() => sql('Asc([Nom])', { profile: BARE })).toThrow(refused('Asc')); // a UTF-8 source's codes are not Access's
  });
  it('texts', () => {
    expect(sql('Len([Nom])')).toBe('{fn CHAR_LENGTH("Nom")}');
    expect(sql('Mid([Nom], 2)')).toBe('{fn SUBSTRING("Nom", 2, {fn CHAR_LENGTH("Nom")})}');
    expect(sql('Left([Nom], [n])')).toBe('{fn LEFT("Nom", "n")}');
    expect(() => sql('Left([Nom], [x])')).toThrow(refused('Left'));
    expect(sql('Trim([Nom])')).toBe('{fn LTRIM({fn RTRIM("Nom")})}');
    expect(sql('InStr([Nom], "a")')).toBe('CASE WHEN {fn CHAR_LENGTH(?)} = 0 THEN (CASE WHEN {fn CHAR_LENGTH("Nom")} = 0 THEN 0 ELSE 1 END) ELSE {fn LOCATE({fn UCASE(?)}, {fn UCASE("Nom")})} END');
    expect(() => sql('InStr(2, [Nom], "a")')).toThrow(refused('InStr'));
    expect(() => sql('String(3, "a")')).toThrow(refused('String'));
  });
  it('IIf, Nz, numbers', () => {
    expect(v('IIf([n] > 1, "a", "b")')).toEqual({ sql: 'CASE WHEN "n" > 1 THEN ? ELSE ? END', params: [{ value: 'a', type: 'text' }, { value: 'b', type: 'text' }] });
    expect(sql('Nz([Nom])')).toBe('COALESCE("Nom", \'\')');
    expect(sql('Nz([n])')).toBe('COALESCE("n", 0)');
    expect(sql('Int([x])')).toBe('{fn FLOOR("x")}');
    expect(sql('Fix([x])')).toBe('{fn TRUNCATE("x", 0)}');
    for (const f of ['Round([x])', 'CInt([x])', 'CLng([x])', 'CCur([x])']) expect(() => sql(f)).toThrow(/^bc:serverFunction\|/); // banker's rounding
  });
  it('dates', () => {
    expect(sql('Year([Date])')).toBe('{fn YEAR("Date")}');
    expect(sql('DatePart("q", [Date])')).toBe('{fn QUARTER("Date")}');
    expect(sql('DatePart("ww", [Date])')).toBe('{fn WEEK("Date")}');
    expect(() => sql('DatePart("ww", [Date])', { profile: { ...PERVASIVE, name: 'generic' } })).toThrow(refused('DatePart'));
    expect(sql('Weekday([Date])')).toBe('{fn DAYOFWEEK("Date")}');
    expect(sql('Weekday([Date], 2)')).toBe('{fn MOD({fn DAYOFWEEK("Date")} + 5, 7)} + 1');
    expect(sql('DateAdd("q", 1, [Date])')).toBe('{fn TIMESTAMPADD(SQL_TSI_MONTH, 1 * 3, "Date")}');
    expect(sql('DateAdd("d", -1, [Date])')).toBe('{fn TIMESTAMPADD(SQL_TSI_DAY, (-1), "Date")}');
    expect(sql('DateAdd("yyyy", [n], [Date])')).toBe('{fn TIMESTAMPADD(SQL_TSI_YEAR, "n", "Date")}');
    expect(sql('DateDiff("m", [Date], #2026-12-11#)')).toBe('({fn YEAR(?)} * 12 + {fn MONTH(?)}) - ({fn YEAR("Date")} * 12 + {fn MONTH("Date")})');
    expect(sql('DateDiff("d", [Date], [Date])')).toBe('{fn TIMESTAMPDIFF(SQL_TSI_DAY, "Date", "Date")}');
    expect(sql('DateDiff("h", [Date], [Date])')).toBe('{fn TIMESTAMPDIFF(SQL_TSI_HOUR, "Date", "Date")}');
    expect(() => sql('DateDiff("ww", [Date], [Date])')).toThrow(refused('DateDiff'));
    expect(v('Date()').params).toEqual([{ value: '2026-12-11 00:00:00', type: 'timestamp' }]);
  });
  it('CDate: a date as it is, a number as its serial (a Pervasive base may keep its dates as numbers), a text refused (regional settings)', () => {
    expect(sql('CDate([Date])')).toBe('"Date"');
    expect(v('CDate([n])')).toEqual({ sql: '{fn TIMESTAMPADD(SQL_TSI_DAY, "n", ?)}', params: [{ value: '1899-12-30 00:00:00', type: 'timestamp' }] });
    expect(sql('CDate([x])')).toBe('{fn TIMESTAMPADD(SQL_TSI_SECOND, {fn CONVERT({fn FLOOR({fn ABS("x" - {fn TRUNCATE("x", 0)})} * 86400 + 0.5)}, SQL_INTEGER)}, '
      + '{fn TIMESTAMPADD(SQL_TSI_DAY, {fn CONVERT({fn TRUNCATE("x", 0)}, SQL_INTEGER)}, ?)})}');
    expect(sql('CDate([x])', { inline: true })).toContain("{ts '1899-12-30 00:00:00'}");
    expect(() => sql('CDate([Nom])')).toThrow(refused('CDate'));
    expect(() => sql('CDate([x])', { profile: BARE })).toThrow(refused('CDate'));
  });
  it('a call the server lacks over no column computed once by BaseCraft, sent as a value: numbers and dates only (a text would meet the locale)', () => {
    expect(c('[n] > CLng(Date())')).toEqual({ sql: '"n" > ?', params: [{ value: 46367, type: 'int' }] });
    expect(c('[Date] >= DateSerial(2025, 7, 1) And [Date] <= DateSerial(2026, 2, 28)')).toEqual({ sql: '("Date" >= ?) AND ("Date" <= ?)',
      params: [{ value: '2025-07-01 00:00:00', type: 'timestamp' }, { value: '2026-02-28 00:00:00', type: 'timestamp' }] });
    expect(() => c('[n] > CLng([x])')).toThrow(refused('CLng'));   // a column: per row, on the front-end
    expect(() => c('[n] > CLng("12")')).toThrow(refused('CLng'));  // a text read as a number: the locale's
    expect(() => c('[x] > Rnd()')).toThrow(refused('Rnd'));
    expect(() => c('[n] > CLng(1E+10)')).toThrow(refused('CLng'));  // an error (overflow) stays the front-end's
  });
  it('a date compared with a number, by its serial as Access: CDate(x) as x, a whole number as its day', () => {
    expect(c('CDate([x]) >= 44536 And CDate([x]) <= 44542')).toEqual({ sql: '("x" >= 44536) AND ("x" <= 44542)', params: [] }); // the server's index on x serves
    expect(c('44536 < CDate([n])').sql).toBe('44536 < "n"');
    expect(c('[Date] >= 44536')).toEqual({ sql: '"Date" >= ?', params: [{ value: '2021-12-06 00:00:00', type: 'timestamp' }] });
    expect(() => c('[Date] >= 44536.5')).toThrow(refused('>='));
    expect(() => c('[Date] >= [x]')).toThrow(refused('>='));
  });
  it('a driver that lists no function: each refused, SQL-92 kept', () => {
    for (const f of ['Len([Nom])', 'UCase([Nom])', 'Year([Date])', 'Int([x])', '[Nom] & [Nom]', 'DateAdd("d", 1, [Date])']) expect(() => sql(f, { profile: BARE })).toThrow(/^bc:serverFunction\|/);
    expect(sql('IIf([n] > 1, [n], Nz([n], 0)) + 1', { profile: BARE })).toBe('CASE WHEN "n" > 1 THEN "n" ELSE COALESCE("n", 0) END + 1');
  });
  it('aggregates: Min and Max of text are the server\'s order: refused; an integer\'s Avg in doubles', () => {
    expect(sql('Avg([n])')).toBe('AVG({fn CONVERT("n", SQL_DOUBLE)})');
    expect(sql('Avg([x])')).toBe('AVG("x")');
    expect(() => sql('Max([Nom])')).toThrow(refused('Max'));
    expect(sql('Count(*)')).toBe('COUNT(*)');
  });
  it('every name sent is a catalog function', () => {
    const names = new Set(FUNCTIONS.map((f) => f.name));
    for (const f of ODBC_FUNCTIONS) expect(names.has(f)).toBe(true);
  });
});

describe('literals (a select list)', () => {
  const lit = (src: string) => v(src, { inline: true });
  it('texts quoted and doubled, numbers as digits, dates as {ts}, parameters written', () => {
    expect(lit('"it\'s"')).toEqual({ sql: "'it''s'", params: [] });
    expect(lit('#2024-01-02#').sql).toBe("{ts '2024-01-02 00:00:00'}");
    expect(lit('[n] * 2.5').sql).toBe('"n" * 2.5');
    expect(lit('[P] & "x"').sql).toBe("{fn CONCAT(COALESCE('Du*', ''), COALESCE('x', ''))}");
    expect(lit('"5 €"').sql).toBe("'5 €'");
  });
  it('a NUL or a character the source\'s charset lacks is refused', () => {
    expect(() => lit('[Z]')).toThrow('bc:serverNotSupported|other|odbc');
    expect(() => lit('"中"')).toThrow('bc:serverNotSupported|other|odbc');
  });
});

describe('order keys and markers', () => {
  it('text in capitals then exact; Null placed first when the source does not sort it lowest', () => {
    expect(odbcOrderKeys({ sql: '"Nom"', params: [] }, 'shortText', 'asc', PERVASIVE).sql).toBe('{fn UCASE("Nom")} ASC, "Nom" ASC');
    expect(odbcOrderKeys({ sql: '"n"', params: [] }, 'number', 'desc', { ...PERVASIVE, nullsLow: false }).sql).toBe('CASE WHEN "n" IS NULL THEN 0 ELSE 1 END DESC, "n" DESC');
    expect(odbcOrderKeys({ sql: 'q."c1"', params: [] }, 'yesNo', 'asc', PERVASIVE).sql).toBe('CASE WHEN q."c1" IS NULL THEN NULL WHEN q."c1" <> 0 THEN -1 ELSE 0 END ASC');
  });
  it('a ? inside a quoted name or literal is no marker', () => {
    expect(odbcCheck({ sql: `"a?" = 'b?' AND x = ?`, params: [{ value: 1, type: 'int' }] }).params).toHaveLength(1);
    expect(() => odbcCheck({ sql: 'x = ?', params: [] })).toThrow('1 markers, 0 parameters');
  });
});
