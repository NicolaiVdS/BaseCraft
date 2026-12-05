import { describe, expect, it } from 'vitest';
import { parseObject } from './props';

describe('parseObject', () => {
  it('reads an object and turns anything else into {}', () => {
    expect(parseObject('{"a":1}')).toEqual({ a: 1 });
    for (const s of ['[1]', '3', 'null', 'not json', undefined]) expect(parseObject(s)).toEqual({});
  });
});
