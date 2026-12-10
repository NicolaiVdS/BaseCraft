import { fail, type OpOutcome } from './errors';

/** Edit distance counting a swap of two neighbouring letters as one edit (a typing slip: "lnag" for "lang"). */
function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/** The known name nearest to `key`: the same letters in another case, a longer name that starts with it ("desc"), else the closest
 *  within about a third of its length; undefined when none is close. */
export function nearest(key: string, known: readonly string[]): string | undefined {
  const low = key.toLowerCase();
  const same = known.find((k) => k.toLowerCase() === low);
  if (same) return same;
  if (low.length >= 3) { const longer = known.filter((k) => k.toLowerCase().startsWith(low)); if (longer.length === 1) return longer[0]; }
  let best: string | undefined, bestD = Infinity;
  for (const k of known) { const d = distance(low, k.toLowerCase()); if (d < bestD) [best, bestD] = [k, d]; }
  return bestD <= Math.max(1, Math.min(3, Math.floor(Math.max(key.length, 1) / 3))) ? best : undefined;
}

/** A refusal for the first key of `obj` that is not in `known`, naming the key, where it stands (`where`: the path in the script) and the nearest known one. */
export function unknownKey(obj: Record<string, unknown>, known: readonly string[], where: string): OpOutcome | null {
  const key = Object.keys(obj).find((k) => !known.includes(k));
  if (key === undefined) return null;
  const suggestion = nearest(key, known);
  return fail(suggestion === undefined ? 'unknownKey' : 'unknownKeyNear', { key, where, ...(suggestion === undefined ? {} : { suggestion }) });
}
