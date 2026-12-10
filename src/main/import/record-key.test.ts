import { describe, expect, it } from 'vitest';
import { recordKey } from './record-key';

describe('recordKey: the part of an imported file name that tells its record', () => {
  it('joins the key fields, whatever their type', () => {
    expect(recordKey({ A: 12 }, ['A'], 5)).toBe('12');
    expect(recordKey({ A: 'FR', B: 7 }, ['A', 'B'], 5)).toBe('FR-7');
    expect(recordKey({ A: 123n }, ['A'], 5)).toBe('123');
  });
  it('writes a date as YYYY-MM-DD', () => {
    expect(recordKey({ D: new Date(Date.UTC(2026, 11, 7, 13, 45)) }, ['D'], 5)).toBe('2026-12-07');
    expect(recordKey({ D: '2026-12-07 13:45:30' }, ['D'], 5)).toBe('2026-12-07');
  });
  it('is the row number without a key, with a Null part, or with a value that is no text', () => {
    expect(recordKey({ A: 1 }, [], 5)).toBe('5');
    expect(recordKey({ A: null }, ['A'], 5)).toBe('5');
    expect(recordKey({ A: Buffer.from('x') }, ['A'], 5)).toBe('5');
    expect(recordKey({ A: '' }, ['A'], 5)).toBe('5');
  });
  it('cleans what a file name cannot hold and keeps at most 60 characters', () => {
    expect(recordKey({ A: 'a/b\\c:d*e' }, ['A'], 5)).toBe('a_b_c_d_e');
    expect(recordKey({ A: 'x'.repeat(100) }, ['A'], 5)).toBe('x'.repeat(60));
    expect(recordKey({ A: 'CON' }, ['A'], 5)).toBe('_CON');
  });
});
