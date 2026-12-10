// `x In (SELECT …)`: the lookup of inSub gives what the reference loop gives, Access's three-valued rule (the evaluator's compare over the items in order, stopping at
// the first equal one, an error item or a failing compare raising when reached), on random lists, with a fixed seed and three text orders.
import { describe, expect, it } from 'vitest';
import { ExprRuntimeError } from './ast';
import { compare } from './evaluate';
import { infoOf, withTextOrder } from './library';
import { dec, listScope, listScopes, SQL_AGGREGATES, SQL_FUNCTIONS, type SqlOut } from './sql';

const enc = new TextEncoder(), dc = new TextDecoder();
const tag = (o: object): Uint8Array => enc.encode(JSON.stringify(o));
const POOL: SqlOut[] = [
  null, 0, -0, 1, 2, 7, 7.5, 1e300, 2 ** 53, 2 ** 53 + 2, -3, 1.5,
  'a', 'A', 'a ', 'ä', 'Ä', 'ss', 'ß', 'Straße', 'STRASSE', 'strasse', '', ' ', '7', '1,5', 'abc', 'é', 'é', 'Lyon', 'LYON', 'Lyôn',
  tag({ t: 'date', v: 46316 }), tag({ t: 'date', v: 46316.5 }), tag({ t: 'date', v: 0 }), tag({ t: 'bool', v: true }), tag({ t: 'bool', v: false }), tag({ t: 'empty' }),
  enc.encode('Ks1.5'), enc.encode('Kc7'), enc.encode('D7'), enc.encode('D1.5'),
  tag({ t: 'err', code: 'typeMismatch' }), tag({ t: 'err', code: 'overflow' }),
];
const KINDS: Record<string, (v: SqlOut) => boolean> = {
  nums: (v) => typeof v === 'number', texts: (v) => typeof v === 'string', dates: (v) => v instanceof Uint8Array && v[1] === 0x22 && dc.decode(v).includes('"date"'),
};

/** The reference, written from the Access table (measured with DAO): an empty list is False (Not In: True) even for a Null x; a Null x
 *  is Null; the items are compared in order, stopping at the first equal one (an error item raises when reached); no match with a Null
 *  item in the list is Null. */
function loop(l: string, not: boolean, v: SqlOut, items: SqlOut[]): string {
  try {
    if (!items.length) return String(not);
    const x = dec(v);
    if (x === null) return 'null';
    let r = false;
    for (const item of items) {
      let y;
      try { y = dec(item); } catch (e) { throw e; }
      if (compare(x, y, infoOf(l)) === 0) { r = true; break; }
    }
    return !r && items.includes(null) ? 'null' : String(r !== not);
  } catch (e) {
    if (e instanceof ExprRuntimeError) return `err:${e.code}`;
    throw e;
  }
}
const show = (o: SqlOut): string => {
  if (o === null) return 'null';
  const t = JSON.parse(dc.decode(o as Uint8Array)) as { t: string; v?: boolean; code?: string };
  return t.t === 'bool' ? String(t.v) : `err:${t.code}`;
};

let seed = 20261208;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

for (const order of ['legacy', 'general', 'swedish'] as const) {
  describe(`under the ${order} order`, () => {
    const L = 'fr-FR';
    const list = (items: SqlOut[]): SqlOut => {
      const a = SQL_AGGREGATES.bc_list!;
      const step = withTextOrder(order, a.step), result = withTextOrder(order, a.result);
      let k: unknown = (a.start as () => unknown)();
      for (const it of items) k = step(k, it);
      return result(k) as SqlOut;
    };
    const insub = withTextOrder(order, SQL_FUNCTIONS.bc_insub!.fn);
    const check = (items: SqlOut[], xs: SqlOut[]): void => listScope(() => {
      const token = list(items);
      for (const not of [false, true]) {
        for (const x of xs) {
          const got = show(insub(L, not ? 1n : 0n, x, token));
          const want = withTextOrder(order, loop)(L, not, x, items);
          if (got !== want) expect(got, `${JSON.stringify(items.slice(0, 12))} x=${String(x)} not=${not}`).toBe(want);
        }
      }
    });
    it('random lists of one kind, mixed kinds, with Nulls and error items, and every value of the pool tested', () => {
      for (let i = 0; i < 400; i++) {
        const n = pick([0, 1, 1, 2, 3, 5, 8, 20]);
        const kind = pick(['nums', 'texts', 'dates', 'any', 'any']);
        const pool = POOL.filter((v) => v === null || (v instanceof Uint8Array && dc.decode(v).includes('err')) || kind === 'any' || KINDS[kind]!(v));
        check(Array.from({ length: n }, () => pick(pool)), POOL);
      }
    });
    it('an empty list, one item, and 10,000 items', () => {
      check([], POOL);
      check(['a'], POOL);
      check([7], POOL);
      const big: SqlOut[] = Array.from({ length: 10_000 }, (_, i) => (i === 7000 ? tag({ t: 'err', code: 'overflow' }) : i % 3 === 0 ? `T${i}` : i % 3 === 1 ? i : null));
      check(big.filter((v) => typeof v !== 'number'), [...POOL, 'T9000', 't9000', 'T6999 ']);
      check(big.filter((v) => typeof v !== 'string'), [...POOL, 9998, 9999, 7000]);
      check(big.slice(0, 6999), [...POOL, 'T9000', 6998, 7000]);
    });
    it('the BLOB of a correlated list (bc_listb), or of bc_list with no scope open, gives the same answers as a token; a token with no scope that holds it raises', () => {
      const a = SQL_AGGREGATES.bc_listb!;
      const blobOf = (items: SqlOut[]): SqlOut => { let k: unknown = (a.start as () => unknown)(); for (const it of items) k = withTextOrder(order, a.step)(k, it); return withTextOrder(order, a.result)(k); };
      for (let i = 0; i < 100; i++) {
        const items = Array.from({ length: pick([0, 1, 3, 8]) }, () => pick(POOL));
        const blob = blobOf(items), unscoped = list(items);
        expect(unscoped instanceof Uint8Array, 'no scope: a BLOB').toBe(true);
        listScope(() => {
          const token = list(items);
          expect(typeof token).toBe('number');
          for (const x of POOL) {
            const want = withTextOrder(order, loop)(L, false, x, items);
            expect(show(insub(L, 0n, x, blob)), 'blob').toBe(want);
            expect(show(insub(L, 0n, x, unscoped)), 'unscoped').toBe(want);
            expect(show(insub(L, 0n, x, token)), 'token').toBe(want);
          }
        });
        expect(listScopes()).toEqual({ open: 0, lists: 0 });
      }
      const gone = listScope(() => list([1]));
      expect(gone instanceof Uint8Array).toBe(false);
      expect(() => insub(L, 0n, 1, gone)).toThrow('subqueryList');
    });
    it('an error item raises only when no equal item comes before it', () => {
      const err = tag({ t: 'err', code: 'overflow' });
      check([1, 2, err, 3], [1, 2, 3, 4, null]);
      check(['a', 'b', err], ['A', 'B', 'c']);
    });
  });
}
