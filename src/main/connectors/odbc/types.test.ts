import { describe, expect, it } from 'vitest';
import { chooseKey, odbcField, odbcRemoteTable, type OdbcColumnInfo } from './types';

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
});
