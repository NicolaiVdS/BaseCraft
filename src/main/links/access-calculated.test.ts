// The bytes are those the Access database engine wrote (2026-12-07); the whole path on a real file: access-calculated.access.test.ts.
import { describe, expect, it } from 'vitest';
import type { Column, Table } from 'mdb-reader';
import { calculatedValue } from './access-calculated';
import { calculatedTable } from './access-columns';
import { accessDesign, stored } from './access';

const raw = (len: string, data: string) => Buffer.from(`${'00'.repeat(16)}${len}${data}000000`.replace(/ /g, ''), 'hex');
const ace = { format: { textEncoding: 'ucs-2' } };
const of = (kind: number, len: string, data: string) => calculatedValue(kind, raw(len, data), ace);

describe('a calculated value as an .accdb stores it', () => {
  it('reads each result type', () => {
    expect(of(10, '07000000', 'ff fe 61 62 63 2d 31')).toBe('abc-1');
    expect(of(10, '0c000000', 'ff fe 00 e5 65 2c 67 00 20 e9 2d 32')).toBe('日本 é-2'); // compressed and plain parts
    expect(of(10, '04000000', '2d 00 33 00')).toBe('-3');
    expect(of(12, '0c000000', '73 00 68 00 6f 00 72 00 74 00 21 00')).toBe('short!');
    expect(of(2, '01000000', 'c8')).toBe(200);
    expect(of(3, '02000000', '2e fb')).toBe(-1234);
    expect(of(4, '04000000', 'a0 86 01 00')).toBe(100000);
    expect(of(6, '04000000', 'cd cc 8c 3f')).toBeCloseTo(1.1, 6);
    expect(of(7, '08000000', '00 00 00 00 00 00 0c 40')).toBe(3.5);
    expect(Number(of(5, '08000000', '40 e2 01 00 00 00 00 00'))).toBe(12.3456);
    expect(of(8, '08000000', '4a 9f f4 c9 8d a3 e6 40')).toEqual(new Date('2026-12-08T10:20:30.000Z'));
    expect([of(1, '01000000', '00'), of(1, '01000000', 'ff')]).toEqual([false, true]);
    expect(String(of(15, '10000000', '11 11 11 11 22 22 33 33 44 44 55 55 55 55 55 55'))).toContain('11111111-2222-3333-4444-555555555555');
    expect(of(19, '08000000', '01 00 00 00 00 00 20 00')).toBe(9007199254740993n);
  });
  it('reads a Decimal exactly, its scale in the value', () => {
    expect(of(16, '10000000', '00 00 03 00 00 00 00 00 87 d6 12 00 00 00 00 00')).toBe('1234.567');
    expect(of(16, '10000000', '00 00 03 80 00 00 00 00 f4 01 00 00 00 00 00 00')).toBe('-0.500');
    expect(of(16, '10000000', '00 00 03 00 00 00 00 00 83 1a 99 be 1c 00 00 00')).toBe('123456789.123');
    expect(of(16, '10000000', '00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00')).toBe('18446744073709551616');
  });
  it('is null without a value, and never what follows a length that lies', () => {
    expect(calculatedValue(7, null, ace)).toBeNull();
    expect(of(7, '00000000', '')).toBeNull();
    expect(of(7, 'ffffff7f', '00 00 00 00 00 00 0c 40')).toBeNull();
    expect(of(7, '02000000', '00 00')).toBeNull(); // too short for a Double
    expect(calculatedValue(7, Buffer.alloc(8), ace)).toBeNull();
  });
});

describe('a table with calculated columns', () => {
  const col = (name: string, type: Column['type'], size = 4) => ({ name, type, size, fixedLength: false, nullable: true, autoLong: false, autoUUID: false }) as Column;
  const base = { name: 'T', rowCount: 1, columnCount: 4, getColumns: () => [col('Id', 'long'), col('Total', 'integer'), col('Label', 'text', 509), col('Odd', 'long')],
    getData: () => [{ Id: 1, Total: 0, Label: '\0\0', Odd: 0 }] } as unknown as Table;
  const bytes = { getData: ({ columns }: { columns?: string[] } = {}) => [Object.fromEntries(Object.entries({ Id: 1, Total: raw('08000000', '00 00 00 00 00 00 0c 40'), Label: raw('07000000', 'ff fe 61 62 63 2d 31'), Odd: raw('01000000', '00') })
    .filter(([k]) => !columns || columns.includes(k)))] };
  const kinds = new Map([['total', 7], ['label', 10], ['odd', 99]]);

  it('has the type of the result, not the one its column declares, and its values', () => {
    const t = calculatedTable(base, bytes, kinds, ace);
    const { design, skipped } = accessDesign(t);
    expect(design.fields.map((f) => [f.name, f.props.type, f.props.numberSize ?? f.props.size])).toEqual([['Id', 'number', 'longInteger'], ['Total', 'number', 'double'], ['Label', 'shortText', 255]]);
    expect(skipped).toEqual(['Odd']); // a result type BaseCraft does not know: left out and named, never misread
    const row = t.getData({ columns: design.fields.map((f) => f.name) })[0]!;
    expect(design.fields.map((f) => stored(f, row[f.name]))).toEqual([1, 3.5, 'abc-1']);
  });
  it('leaves its calculated columns out when their bytes cannot be reached', () => {
    expect(accessDesign(calculatedTable(base, undefined, kinds, ace)).skipped).toEqual(['Total', 'Label', 'Odd']);
  });
});
