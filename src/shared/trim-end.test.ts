import { expect, it } from 'vitest';
import { trimEndOf, trimStartOf } from './trim-end';
import { LIBRARY, textFix } from './expr/library';
import { engineKey } from './text-equality';

it('trims like the regular expressions it replaces', () => {
  expect(trimEndOf('ab  ', ' ')).toBe('ab');
  expect(trimEndOf('  ', ' ')).toBe('');
  expect(trimEndOf(' a b', ' ')).toBe(' a b');
  expect(trimStartOf('  a ', ' ')).toBe('a ');
  expect(textFix('a  ')).toBe('a');
  expect(engineKey('Ab é  ')).toBe(engineKey('ab é'));
});

/** Time of `f` on a run of n spaces followed by a letter, best of 3. */
const time = (f: (s: string) => unknown, n: number): number => {
  const s = ' '.repeat(n) + 'x'; let best = Infinity;
  for (let k = 0; k < 3; k++) { const t = performance.now(); f(s); best = Math.min(best, performance.now() - t); }
  return best;
};

it.each([
  ['trimEndOf', (s: string) => trimEndOf(s, ' ')],
  ['textFix', (s: string) => textFix(s + ' ')],
  ['engineKey (non ASCII)', (s: string) => engineKey('é' + s + ' ')],
  ['Val-like trim of numbers', (s: string) => trimEndOf(trimStartOf(s, ' '), ' ')],
])('%s is linear on a long run of spaces inside the text', (_n, f) => {
  const small = time(f, 100_000), big = time(f, 400_000);
  expect(big).toBeLessThan(Math.max(small * 12, 50));   // quadratic would be 16 times; the floor keeps a loaded PC out of it
});
void LIBRARY;
