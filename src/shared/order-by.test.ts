import { describe, expect, it } from 'vitest';
import { orderByOf, sortOfOrderBy } from './order-by';

describe('Order By text', () => {
  const names = ['Name', 'City', 'A, B'];
  it('writes as Access does and reads it back', () => {
    const text = orderByOf([{ field: 'Name', dir: 'desc' }, { field: 'City', dir: 'asc' }], 'T');
    expect(text).toBe('[T].[Name] DESC, [T].[City]');
    expect(sortOfOrderBy(text, names)).toEqual([{ field: 'Name', dir: 'desc' }, { field: 'City', dir: 'asc' }]);
  });
  it('leaves out a field that is gone and never throws', () => {
    expect(sortOfOrderBy('[T].[Gone] DESC, city desc, ???, [A, B]', names)).toEqual([{ field: 'City', dir: 'desc' }, { field: 'A, B', dir: 'asc' }]);
    expect(sortOfOrderBy('', names)).toEqual([]);
  });
});
