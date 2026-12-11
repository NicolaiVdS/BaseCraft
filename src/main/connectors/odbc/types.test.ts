import { describe, expect, it } from 'vitest';
import { odbcDecode, chooseKey, odbcField, odbcRemoteTable, type OdbcColumnInfo } from './types';

const col = (name: string, type: number, size = 0, digits = 0, nullable = true): OdbcColumnInfo => ({ name, type, size, digits, nullable });

describe('ODBC column types', () => {
  it('as BaseCraft fields, as the ODBC import maps them, more exactly', () => {
    const p = (c: OdbcColumnInfo) => odbcField(c)?.props;
    expect(p(col('a', 4))).toMatchObject({ type: 'number', numberSize: 'longInteger' });
    expect(p(col('a', 5))).toMatchObject({ type: 'number', numberSize: 'integer' });
    expect(p(col('a', -6))).toMatchObject({ type: 'number', numberSize: 'byte' });
    expect(p(col('a', -5))).toMatchObject({ type: 'number', numberSize: 'decimal', precision: 19, scale: 0 });
    expect(p(col('a', 3, 10, 2))).toMatchObject({ type: 'number', numberSize: 'decimal', precision: 10, scale: 2 });
    expect(p(col('a', 2, 40, 2))).toMatchObject({ type: 'number', numberSize: 'decimal', precision: 28, scale: 2 });
    expect(p(col('a', 7))).toMatchObject({ type: 'number', numberSize: 'single' });
    expect(p(col('a', 8))).toMatchObject({ type: 'number', numberSize: 'double' });
    expect(p(col('a', -7))).toMatchObject({ type: 'yesNo' });
    expect(p(col('a', 93))).toMatchObject({ type: 'dateTime' });
    expect(p(col('a', 1, 4))).toMatchObject({ type: 'shortText', size: 4 });
    expect(p(col('a', -9, 300))).toMatchObject({ type: 'longText' });
    expect(p(col('a', -1))).toMatchObject({ type: 'longText' });
    expect(p(col('a', 4, 0, 0, false))).toMatchObject({ required: true });
    expect(odbcField(col('a', -2, 16))).toBeNull(); // binary: skipped, as the ODBC import skips it
  });
  it('a column the server numbers: AutoNumber when it is the whole key, else a number never required (the server fills it)', () => {
    const id = { ...col('ID', 4, 10, 0, false), typeName: 'IDENTITY' }, tot = { ...col('TotTijd', 4, 10, 0, false), typeName: 'IDENTITY' };
    const own = odbcRemoteTable('', 'ProductionMachine', [id, col('Number', 4, 10, 0, false)], ['ID'], []);
    expect(own.design.fields[0]!.props).toMatchObject({ type: 'autoNumber', required: false, primaryKey: true, external: true });
    expect(own.unsupported).toBeUndefined();
    const other = odbcRemoteTable('', 'OrdHis', [col('Nr', 4, 10, 0, false), tot], [], [['Nr']]);
    expect(other.design.fields[1]!.props).toMatchObject({ type: 'number', numberSize: 'longInteger', required: false, primaryKey: false });
    expect(other.unsupported).toBeUndefined();
    expect(odbcRemoteTable('', 'T', [{ ...col('n', 4), typeName: 'INTEGER' }], ['n'], []).design.fields[0]!.props.type).toBe('number');
  });
  it('the key: the primary key, else the narrowest unique index (ties: the first listed), else none', () => {
    const names = ['OrdReg', 'OrderNummer', 'RegelNummer', 'Status', 'ChargeNummer'];
    expect(chooseKey(names, ['OrderNummer'], [['OrdReg']])).toEqual(['OrderNummer']);
    expect(chooseKey(names, [], [['Status', 'ChargeNummer'], ['ChargeNummer']])).toEqual(['ChargeNummer']);
    expect(chooseKey(names, [], [['OrderNummer', 'RegelNummer'], ['Status', 'ChargeNummer']])).toEqual(['OrderNummer', 'RegelNummer']);
    expect(chooseKey(names, [], [['Gone'], ['OrdReg']])).toEqual(['OrdReg']); // a column BaseCraft skipped is no key
    expect(chooseKey(names, [], [])).toEqual([]);
  });
  it('a RemoteTable: fields in order, skipped columns named, key fields marked', () => {
    const t = odbcRemoteTable('', 'Pok', [col('Partij', 4, 10, 0, false), col('Blob', -4), col('Omschrijving', 1, 30)], [], [['Partij']]);
    expect(t).toMatchObject({ name: 'Pok', remote: 'Pok', key: ['Partij'], skipped: ['Blob'] });
    expect(t.schema).toBeUndefined();
    expect(t.design.fields.map((f) => [f.name, f.props.primaryKey])).toEqual([['Partij', true], ['Omschrijving', false]]);
    expect(odbcRemoteTable('dbo', 'X', [col('a', 4)], [], []).schema).toBe('dbo');
  });
  it('a column named RowID is linked as it is (as a Pervasive table has one); rowid, oid and _rowid_ all taken are refused', () => {
    expect(odbcRemoteTable('', 'UcBestData', [col('UCID', 4), col('RowID', 4), col('StringValue', 1, 100)], [], []).unsupported).toBeUndefined();
    expect(odbcRemoteTable('', 'X', [col('rowid', 4), col('OID', 4), col('_rowid_', 4)], [], []).unsupported).toBe('reservedFieldName');
  });
});

describe('ODBC values in stored form', () => {
  const fd = (props: Record<string, unknown>) => ({ name: 'x', props: { required: false, indexed: 'no', primaryKey: false, ...props } }) as never;
  const latin = (b: number[]) => Buffer.from(b).toString('latin1'); // a text column's bytes as the helper sends them
  it('texts: UTF-8 when the bytes are, else Windows-1252 (every byte kept: the Reflex dates\' Asc)', () => {
    expect(odbcDecode(fd({ type: 'shortText' }), latin([0xc3, 0xa9, 0x20]))).toBe('é ');
    expect(odbcDecode(fd({ type: 'shortText' }), latin([0x0f, 0x0a, 0xe8, 0x07]))).toBe('\x0f\nè\x07');
    expect(odbcDecode(fd({ type: 'shortText' }), latin([0x80]))).toBe('€');
  });
  it('numbers: whole, single widened back, decimals exact at their scale, a leading . completed', () => {
    expect(odbcDecode(fd({ type: 'number', numberSize: 'longInteger' }), '21118')).toBe(21118);
    expect(odbcDecode(fd({ type: 'number', numberSize: 'single' }), '0.100000001490116')).toBe(0.1);
    expect(odbcDecode(fd({ type: 'number', numberSize: 'decimal', precision: 9, scale: 2 }), '-.5')).toBe('-0.50');
    expect(odbcDecode(fd({ type: 'number', numberSize: 'decimal', precision: 19, scale: 0 }), '9007199254740993')).toBe('9007199254740993');
    expect(odbcDecode(fd({ type: 'currency' }), '12.34567')).toBe(12.3457);
    expect(odbcDecode(fd({ type: 'number', numberSize: 'double' }), 'abc')).toBeNull();
  });
  it('dates without fraction, a DATE at midnight, a TIME on 1899-12-30; Yes/No 1/0; Null', () => {
    expect(odbcDecode(fd({ type: 'dateTime' }), '2024-01-02 10:11:12.000')).toBe('2024-01-02 10:11:12');
    expect(odbcDecode(fd({ type: 'dateTime' }), '2024-01-02')).toBe('2024-01-02 00:00:00');
    expect(odbcDecode(fd({ type: 'dateTime' }), '10:11:12')).toBe('1899-12-30 10:11:12');
    expect(odbcDecode(fd({ type: 'dateTime' }), '0000-00-00')).toBeNull();
    expect([odbcDecode(fd({ type: 'yesNo' }), '1'), odbcDecode(fd({ type: 'yesNo' }), '-1'), odbcDecode(fd({ type: 'yesNo' }), '0')]).toEqual([1, 1, 0]);
    expect(odbcDecode(fd({ type: 'shortText' }), null)).toBeNull();
  });
});
