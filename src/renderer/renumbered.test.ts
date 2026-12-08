import { beforeEach, expect, it } from 'vitest';
import { clearRenumbered, followNumber, noteRenumbered, noteRenumberedUnknown, renumberedSeq } from './renumbered';

beforeEach(() => clearRenumbered());

it('a number goes through the renumberings that came after it was read, in order, of its table only', () => {
  const at = renumberedSeq();                // 1 read now
  noteRenumbered('K', 1, 10);                // a: 1 -> 10
  noteRenumbered('K', 2, 1);                 // b: 2 -> 1
  noteRenumbered('Other', 10, 99);
  expect(followNumber('k', 1, at)).toBe(10);      // not b
  expect(followNumber('K', 2, at)).toBe(1);
  expect(followNumber('K', 1, renumberedSeq())).toBe(1);   // read after: as it is
  noteRenumbered('K', 10, 11);
  expect(followNumber('K', 1, at)).toBe(11);
});

it('an unknown renumbering refuses the numbers of its table only, a closed base all', () => {
  const at = renumberedSeq();
  noteRenumberedUnknown('Other');
  expect(followNumber('K', 5, at)).toBe(5);
  noteRenumberedUnknown('k');
  expect(followNumber('K', 5, at)).toBeNull();
  expect(followNumber('K', 5, renumberedSeq())).toBe(5);
  clearRenumbered();
  expect(followNumber('K', 5, at)).toBeNull();
});
