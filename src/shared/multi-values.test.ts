import { describe, expect, it } from 'vitest';
import { checkLines, isMultiValues, keyOf, shownValues, valueChanges } from './multi-values';

describe('multi-values', () => {
  it('shows the values joined by « ; » in the order given, with the label of each', () => {
    expect(shownValues(['b', 'd'], (v) => String(v))).toBe('b; d');
    expect(shownValues([2, 1], (v) => (v === 1 ? 'Rouge' : 'Bleu'))).toBe('Bleu; Rouge');
    expect(shownValues([], String)).toBe('');
  });

  it('valueChanges: what is added and what is removed, a number and its text being the same value, a value twice once', () => {
    expect(valueChanges(['b', 'd'], ['d', 'e'])).toEqual({ add: ['e'], remove: ['b'] });
    expect(valueChanges([1, 2], ['2', 3, 3])).toEqual({ add: [3], remove: [1] });
    expect(valueChanges(['a'], ['a'])).toEqual({ add: [], remove: [] });
    expect(valueChanges([], [])).toEqual({ add: [], remove: [] });
    expect(valueChanges(['a', 'a'], [])).toEqual({ add: [], remove: ['a'] });
  });

  it('checkLines: the list, then the held values that left it, each once', () => {
    expect(checkLines(['a', 'b', 'c', 'z', 'e'], ['b', 'd'])).toEqual([
      { value: 'a', left: false }, { value: 'b', left: false }, { value: 'c', left: false }, { value: 'z', left: false }, { value: 'e', left: false }, { value: 'd', left: true }]);
    expect(checkLines([1, 2], ['2', 3, 3])).toEqual([{ value: 1, left: false }, { value: 2, left: false }, { value: 3, left: true }]);
    expect(checkLines(['a', 'a'], [])).toEqual([{ value: 'a', left: false }]);
  });

  it('keyOf: the parent key as one string, null when a part of it is empty', () => {
    expect(keyOf([1, 'x'])).toBe('[1,"x"]');
    expect(keyOf([1, null])).toBeNull();
    expect(keyOf([])).toBeNull();
  });

  it('isMultiValues checks the property that a design may carry', () => {
    const ok = { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' };
    expect(isMultiValues(ok)).toBe(true);
    expect(isMultiValues({ ...ok, keys: [] })).toBe(false);
    expect(isMultiValues({ ...ok, value: '' })).toBe(false);
    expect(isMultiValues({ ...ok, keys: [{ parent: 'N°' }] })).toBe(false);
    expect(isMultiValues(null)).toBe(false);
    expect(isMultiValues('x')).toBe(false);
  });
});
