// The strings are those the Access database engine wrote (study 1.4, 2026-12-07).
import { describe, expect, it } from 'vitest';
import { extendedDate } from './access-extended-date';

const slot = (text: string, tail = '') => Buffer.concat([Buffer.from(text, 'latin1'), Buffer.from(tail, 'hex'), Buffer.alloc(42)]).subarray(0, 42);
/** days, seconds (12 digits), ticks (7 digits) */
const at = (days: number, sec = 0, ticks = '0000000') => slot(`${String(days).padStart(19, '0')}:${String(sec).padStart(12, '0')}${ticks}:7`);

describe('Date/Time Extended', () => {
  it('reads the 19-digit layout of Access and the 15-digit one of DAO, whatever follows the text', () => {
    expect(extendedDate(slot('0000000000000739966:0000000000000000000:7', 'ff'.repeat(5)))).toBe('2026-12-17 00:00:00.0000000');
    expect(extendedDate(slot('000000000739966:0000000495301234567:7', '000000000a00'))).toBe('2026-12-17 13:45:30.1234567');
  });
  it('reads the ends of the range and a leap day', () => {
    expect(extendedDate(at(0))).toBe('0001-01-01 00:00:00.0000000');
    expect(extendedDate(at(3652058, 86399, '9999999'))).toBe('9999-12-31 23:59:59.9999999');
    expect(extendedDate(at(738944, 43200, '5000000'))).toBe('2024-02-29 12:00:00.5000000');
    expect(extendedDate(at(739966, 0, '0000001'))).toBe('2026-12-17 00:00:00.0000001');
  });
  it('is null for what is not one', () => {
    expect(extendedDate(at(3652059))).toBeNull();
    expect(extendedDate(slot('0000000000000739966:0000000000000000000'))).toBeNull(); // no scale
    expect(extendedDate(slot('abcdefghijklmnopqrs:0000000000000000000:7'))).toBeNull();
    expect(extendedDate(slot(''))).toBeNull();
    expect(extendedDate(at(5, 86400))).toBeNull(); // a day has 86 400 seconds
  });
  it('does not depend on the time zone', () => {
    const was = process.env.TZ;
    try {
      for (const tz of ['America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
        process.env.TZ = tz;
        expect(extendedDate(at(739966, 0, '0000001'))).toBe('2026-12-17 00:00:00.0000001');
        expect(extendedDate(at(0))).toBe('0001-01-01 00:00:00.0000000');
        expect(extendedDate(at(3652058, 86399, '9999999'))).toBe('9999-12-31 23:59:59.9999999');
      }
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
});
