// The exact accumulator adds a double of a 4-decimal grid as an integer without going through its decimal text (aggregate.ts, addExact):
// differential test against the text path, on millions of random values, fixed seed.
import { describe, expect, it } from 'vitest';
import { createAccumulator } from './aggregate';
import { num } from './library';
import { toDecimal } from '../coerce';
import { roundDecimalString, localeInfo } from '../locale-format';

const info = localeInfo('en-US');
let seed = 20261208;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const int = (n: number): number => Math.floor(rnd() * n);
/** The k of the text path: the shortest decimal text of x, rounded to 4 decimals (banker's), times 10^4. */
const textK = (x: number): bigint => BigInt(roundDecimalString(toDecimal(x, info)!, 4).replace('.', ''));

/** One random double of the kind the grid test must separate: on the grid, off it, halves, huge, tiny, negative, -0, integers. */
function sample(): number {
  const sign = rnd() < 0.4 ? -1 : 1;
  switch (int(12)) {
    case 0: return sign * int(1e6) / 10000; // a price
    case 1: return sign * Math.round(rnd() * 1e15) / 10000; // anywhere on the grid up to 1e11
    case 2: return sign * (Math.round(rnd() * 1e15) / 10000 + 0.00005); // a half, near the grid
    case 3: return sign * rnd() * 1000; // many decimals
    case 4: return sign * (int(1e5) + int(10000) / 10000 + (int(3) - 1) * Number.EPSILON * 1e5); // the grid, a few ulps away
    case 5: return sign * int(1e9); // an integer
    case 6: return sign * rnd() * 10 ** (8 + int(5)); // around and beyond 1e11
    case 7: return sign * rnd() * 10 ** -int(12); // tiny
    case 8: return sign * (1e11 + (int(5) - 2) * 1e-5 + (int(3) - 1) * 1e-4); // at the bound
    case 9: return sign * (int(20000) + 0.5) / 10000; // k + 0.5 on the grid scale (half-even decides)
    case 10: return [0, -0, 1e11, -1e11, 0.00005, -0.00005, 0.00015, 0.30000000000000004, 922337203685477.5807, 4.9e-324, 1e300, 123456789.12345][int(12)]!;
    default: return sign * int(1e8) / 100; // two decimals
  }
}

describe('addExact of a double at scale 4', () => {
  it('gives the k of the text path, one value at a time, on 2 million random doubles', () => {
    for (let i = 0; i < 2_000_000; i++) {
      const x = sample();
      const a = createAccumulator('Sum', 'currency');
      a.add(num(x, 'cur'));
      if (a.state!().exact !== textK(x)) { expect(a.state!().exact, String(x)).toBe(textK(x)); return; }
    }
  }, 120_000);

  it('sums a group the same: Currency, a Decimal of scale 4, and integers once they hold 4 decimals', () => {
    for (let g = 0; g < 2000; g++) {
      const xs = Array.from({ length: 1 + int(40) }, sample);
      for (const [type, props] of [['currency', undefined], ['number', { numberSize: 'decimal' as const, scale: 4 }], ['number', { numberSize: 'longInteger' as const }]] as const) {
        const a = createAccumulator('Sum', type, props as never);
        let exact = 0n, scale = type === 'number' && props.numberSize === 'longInteger' ? 0 : 4;
        for (const x of xs) {
          a.add(num(x));
          // the old algorithm, on the text: integers grow their scale to the decimals of the text, the others keep theirs
          const d = toDecimal(x, info)!;
          if (type === 'number' && props.numberSize === 'longInteger') {
            if (scale === 0 && Number.isSafeInteger(x)) { exact += BigInt(x); continue; }
            const decimals = Math.min((d.split('.')[1] ?? '').length, 40);
            if (decimals > scale) { exact *= 10n ** BigInt(decimals - scale); scale = decimals; }
          }
          exact += BigInt(roundDecimalString(d, scale).replace('.', ''));
        }
        expect(a.state!(), `${type} ${xs.join(' ')}`).toEqual({ exact, scale, n: xs.length });
      }
    }
  });

  it('keeps the errors: a non-finite double is an overflow', () => {
    for (const x of [NaN, Infinity, -Infinity]) expect(() => createAccumulator('Sum', 'currency').add({ t: 'num', v: x, k: 'cur' })).toThrow();
  });
});
