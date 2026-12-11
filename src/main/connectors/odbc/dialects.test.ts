import { describe, expect, it } from 'vitest';
import { has, profileOf } from './dialects';
import type { HelperInfo } from './helper';

// As a Pervasive v11 server and SQLite's driver report themselves (helper `open`, 2026-12-11).
const PERVASIVE: HelperInfo = { dbms: 'Pervasive.SQL', version: '11.30.0051 000', quote: '"', txn: true, absolute: true, nullsLow: true, likeEscape: true,
  functions: { string: 0xfd7fff, numeric: 0xffffff, timedate: 0x17ffff, system: 7, convert: 1, add: 0x15e, diff: 0x15e, oj: 127 } };
const SQLITE: HelperInfo = { dbms: 'SQLite', version: '3.46.1', quote: '"', txn: true, absolute: true, nullsLow: false, likeEscape: false,
  functions: { string: 0, numeric: 0, timedate: 0, system: 0, convert: 0, add: 0, diff: 0, oj: 1 } };

describe('ODBC dialect profiles', () => {
  it('Pervasive: Windows-1252, TOP, integer division, DateDiff by boundaries; what it lists but refuses taken out', () => {
    const p = profileOf(PERVASIVE);
    expect(p).toMatchObject({ name: 'pervasive', charset: 'windows-1252', top: true, intDivision: true, diffBoundaries: true, likeEscape: false, nullsLow: true, quote: '"' });
    expect(has(p, 'UCASE')).toBe(true);
    expect(has(p, 'CHAR_LENGTH')).toBe(true);
    expect(has(p, 'REPEAT')).toBe(false);
    expect(has(p, 'INSERT')).toBe(false);
    expect(has(p, 'TIMESTAMPDIFF')).toBe(true);
    expect(p.functions.add & 0x80).toBe(0); // no SQL_TSI_QUARTER
  });
  it('Actian Zen is Pervasive', () => {
    expect(profileOf({ ...PERVASIVE, dbms: 'Actian Zen' }).name).toBe('pervasive');
  });
  it('anything else is generic: UTF-8, the driver\'s word, no TOP unless the product is known to have it', () => {
    const p = profileOf(SQLITE);
    expect(p).toMatchObject({ name: 'generic', charset: 'utf-8', top: false, intDivision: false, diffBoundaries: false, likeEscape: false, nullsLow: false });
    expect(has(p, 'UCASE')).toBe(false);
    expect(profileOf({ ...SQLITE, dbms: 'Microsoft SQL Server' }).top).toBe(true);
  });
  it('a source\'s dialect and charset props win', () => {
    expect(profileOf(PERVASIVE, { dialect: 'generic' })).toMatchObject({ name: 'generic', charset: 'utf-8', likeEscape: true });
    expect(profileOf(SQLITE, { dialect: 'pervasive' }).name).toBe('pervasive');
    expect(profileOf(SQLITE, { charset: 'windows-1252' }).charset).toBe('windows-1252');
  });
  it('the last generated key: @@IDENTITY on Pervasive and SQL Server, the product\'s own elsewhere, none when unknown', () => {
    expect(profileOf(PERVASIVE).identity).toBe('SELECT @@IDENTITY');
    expect(profileOf({ ...SQLITE, dbms: 'Microsoft SQL Server' }).identity).toBe('SELECT @@IDENTITY');
    expect(profileOf(SQLITE).identity).toBe('SELECT last_insert_rowid()');
    expect(profileOf({ ...SQLITE, dbms: 'MySQL' }).identity).toBe('SELECT LAST_INSERT_ID()');
    expect(profileOf({ ...SQLITE, dbms: 'Informix' }).identity).toBeNull();
  });
  it('a quote character of a space means none: identifiers cannot be quoted, a plan is refused', () => {
    expect(profileOf({ ...SQLITE, quote: ' ' }).quote).toBe('');
  });
});
