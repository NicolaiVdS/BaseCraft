import { expect, it } from 'vitest';
import { evaluate, recordFields } from './evaluate';
import { parseCanonical } from './parser';

const ev = async (src: string): Promise<number> => { const v = await evaluate(parseCanonical(src), { field: recordFields({}), now: () => new Date(2026, 0, 1), locale: 'en-US' }); return (v as { v: number }).v; };
/** DDB as it was before the closed form (5b6d841d): the reference. */
const old = (cost: number, salvage: number, life: number, period: number, factor = 2): number => {
  let total = 0, d = 0;
  for (let p = 1; p <= Math.ceil(period); p++) { d = Math.min(((cost - total) * factor) / life, Math.max(0, cost - salvage - total)); total += d; }
  return d;
};
/** The closed form on its own (what runs past the threshold), as the library writes it. */
const closed = (cost: number, salvage: number, life: number, period: number, factor = 2): number => {
  const r = Math.min(factor / life, 1), n = Math.ceil(period) - 1;
  const keep = r >= 1 ? 0 : Math.exp(n * Math.log1p(-r));
  const total = Math.min(r >= 1 ? cost : -cost * Math.expm1(n * Math.log1p(-r)), cost - salvage);
  return Math.min(cost * keep * r, Math.max(0, cost - salvage - total));
};

it('DDB keeps the old results bit for bit on ordinary arguments', async () => {
  expect(await ev('DDB(2400, 300, 10, 3)')).toBe(307.2);
  expect(await ev('DDB(2400, 300, 10, 3, 1.5)')).toBe(260.1);
  for (const [c, s, l, p, f] of [[2400, 300, 10, 1, 2], [2400, 300, 10, 10, 2], [1000, 0, 5, 5, 2], [1000, 100, 7, 4, 3]] as number[][]) expect(await ev(`DDB(${c}, ${s}, ${l}, ${p}, ${f})`)).toBe(old(c, s, l, p, f));
});

it('DDB answers at once for a huge life and period; the two regimes agree around the threshold', async () => {
  const t = Date.now();
  expect(Number.isFinite(await ev('DDB(1000, 0, 1E15, 1E15)'))).toBe(true);
  expect(Date.now() - t).toBeLessThan(500);
  for (const [life, period] of [[100_000, 99_999], [100_000, 100_000], [200_000, 100_000], [300_000, 150_000], [2e5, 2e5]]) {
    const a = old(2400, 300, life, period), b = closed(2400, 300, life, period);
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.abs(a) + 1e-300);
  }
});

it('a grid and random ordinary cases equal the old loop exactly', async () => {
  const cases: number[][] = [];
  for (const life of [3, 5, 7, 10, 20]) for (const period of [1, 2, 3, life]) for (const factor of [2, 1.5, 3]) for (const [cost, salvage] of [[2400, 300], [1000, 0], [50000, 5000]]) cases.push([cost, salvage, life, period, factor]);
  for (let i = 0; i < 3000; i++) { const cost = Math.round(Math.random() * 1e5) / 100, life = 1 + Math.floor(Math.random() * 40); cases.push([cost, Math.round(Math.random() * cost * 50) / 100, life, 1 + Math.random() * (life - 1), [2, 1.5, 3, 1][i % 4]!]); }
  for (const [c, s, l, p, f] of cases) expect(await ev(`DDB(${c}, ${s}, ${l}, ${p}, ${f})`)).toBe(old(c!, s!, l!, p!, f));
});
