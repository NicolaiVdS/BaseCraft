import { describe, expect, it } from 'vitest';
import { cycle } from './shell-keys';

describe('window keys', () => {
  it('cycles forward and back through n places, wrapping', () => {
    expect([cycle(3, 0, 1), cycle(3, 2, 1), cycle(3, 0, -1), cycle(3, 1, -1)]).toEqual([1, 0, 2, 0]);
    expect(cycle(0, 0, 1)).toBe(-1);
  });
});
