import { describe, expect, it } from 'vitest';
import { fieldNames } from './import-text';

describe('fieldNames on a very wide sheet', () => {
  it('names 16,384 columns at once (not quadratic: it took 100 s)', () => {
    const t0 = Date.now();
    const names = fieldNames(null, 16384, 'Champ');
    expect(names).toHaveLength(16384);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(16384);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(fieldNames(['a', 'A', 'a'], 3, 'C')).toEqual(['a', 'A1', 'a2']);
  });
});
