// ODBC write refusals as field errors: Pervasive v11's messages as BELKITEST gave them (2026-12-11), SQLite's driver's, the SQLSTATEs.
import { describe, expect, it } from 'vitest';
import type { RemoteTable } from '../connector';
import { refusalOf } from './driver';
import { odbcRemoteTable } from './types';

const t: RemoteTable = odbcRemoteTable('', 'Probe', [
  { name: 'ID', type: 4, typeName: 'IDENTITY', size: 10, digits: 0, nullable: false },
  { name: 'Code', type: 1, size: 5, digits: 0, nullable: false },
  { name: 'Naam', type: 12, size: 10, digits: 0, nullable: true },
], ['ID'], [['Code']]);
const [, code, naam] = t.design.fields as [never, (typeof t.design.fields)[number], (typeof t.design.fields)[number]];
const err = (state: string, message: string) => new Error(`bc:serverError|${state}|${message}`);
const PV = '[Pervasive][ODBC Client Interface][LNA][Pervasive][ODBC Engine Interface]';

describe('ODBC refusals', () => {
  it('Pervasive: a duplicate (Btrieve 5, no column named: the one field written, else none), a Null, a missing value, a date', () => {
    const dup = err('S1000', `${PV}[Data Record Manager]The record has a key field containing a duplicate value(Btrieve Error 5)`);
    expect(refusalOf(dup, t, [code, naam])).toEqual({ field: '', code: 'duplicate' });
    expect(refusalOf(dup, t, [code])).toEqual({ field: 'Code', code: 'duplicate' });
    expect(refusalOf(err('23000', `${PV}Column <Code> not nullable.`), t, [code, naam])).toEqual({ field: 'Code', code: 'required' });
    expect(refusalOf(err('23000', `${PV}No default value assigned for column <Code>.`), t, [])).toEqual({ field: 'Code', code: 'required' });
    expect(refusalOf(err('22008', `${PV}'2024-02-30' is an invalid date value.`), t, [naam])).toEqual({ field: 'Naam', code: 'invalidDate' });
  });
  it('SQLite: the field after "failed:"; a foreign key is noParent, or related on a delete; a check keeps the server\'s words', () => {
    expect(refusalOf(err('23000', 'UNIQUE constraint failed: Probe.Code'), t, [code, naam])).toEqual({ field: 'Code', code: 'duplicate' });
    expect(refusalOf(err('HY000', 'NOT NULL constraint failed: Probe.Naam'), t, [code, naam])).toEqual({ field: 'Naam', code: 'required' });
    expect(refusalOf(err('23000', 'FOREIGN KEY constraint failed'), t, [code, naam])).toEqual({ field: '', code: 'noParent' });
    expect(refusalOf(err('23000', 'FOREIGN KEY constraint failed'), t, [], true)).toEqual({ field: '', code: 'related' });
    expect(refusalOf(err('23000', 'CHECK constraint failed: Naam <> \'x\''), t, [naam])).toEqual({ field: 'Naam', code: 'validation', message: 'CHECK constraint failed: Naam <> \'x\'' });
  });
  it('the SQLSTATEs of a value the column cannot hold', () => {
    expect(refusalOf(err('22001', 'String data, right truncation'), t, [naam])?.code).toBe('tooLong');
    expect(refusalOf(err('22003', 'Numeric value out of range'), t, [naam])?.code).toBe('outOfRange');
    expect(refusalOf(err('22007', 'Invalid datetime format'), t, [naam])?.code).toBe('invalidDate');
    expect(refusalOf(err('22018', 'Invalid character value for cast'), t, [naam])?.code).toBe('invalidNumber');
  });
  it('anything else is no refusal: a lock, a lost connection, Stop', () => {
    expect(refusalOf(err('HY000', `${PV}[Data Record Manager]The record or page is locked(Btrieve Error 84)`), t, [naam])).toBeNull();
    expect(refusalOf(err('08S01', 'Communication link failure'), t, [naam])).toBeNull();
    expect(refusalOf(new Error('bc:cancelled'), t, [naam])).toBeNull();
  });
});
