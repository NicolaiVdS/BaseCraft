import { expect, it } from 'vitest';
import { isRuntimeBase } from './product';

it('a .basecraftr base is a runtime base, whatever the case; a .basecraft base is not (full build)', () => {
  expect(isRuntimeBase('C:\\a\\Ventes.basecraftr')).toBe(true);
  expect(isRuntimeBase('/a/Ventes.BASECRAFTR')).toBe(true);
  expect(isRuntimeBase('/a/Ventes.basecraft')).toBe(false);
  expect(isRuntimeBase('/a/basecraftr.basecraft')).toBe(false);
  expect(isRuntimeBase(null)).toBe(false);
});
