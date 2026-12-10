// Values a server connector could not carry into BaseCraft (a date before the year 100, an infinity, a number that is not finite, a
// decimal rounded to its scale): they are counted, and each is remembered with its field, its reason and the cell it was in, so that an
// import can say how many and which.
export type LostReason = 'invalidDate' | 'invalidNumber' | 'rounded';
export interface LostEvent { cell: number; field: string; reason: LostReason; raw: string }
let lost = 0;
let cells = 0;
const events: LostEvent[] = [];
const MAX_EVENTS = 200_000; // beyond: counted, not listed
/** Called by a decoder at the start of each cell: the order of cells tells the row (rows are decoded one after the other, whole). */
export const cell = (): void => { cells++; };
/** The cells decoded so far. */
export const cellsDecoded = (): number => cells;
/** Counts one value taken out or rounded; returns null, the value that stays when it is taken out. */
export function lose(reason: LostReason = 'invalidNumber', field = '', raw: unknown = ''): null {
  lost++;
  if (events.length < MAX_EVENTS) events.push({ cell: cells - 1, field, reason, raw: String(raw).slice(0, 64) });
  return null;
}
/** A server decimal as its field holds it: at the field's scale. A value rounded to that scale is counted (digits are never cut
 *  without a count); one with more integer digits than the field's precision is kept whole. */
export function fitDecimal(raw: string, _precision: number, scale: number, round: (s: string, scale: number) => string, field = ''): string | null {
  const r = round(raw, scale);
  const strip = (s: string) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s).replace(/^-(?=0$)/, '');
  if (strip(r) !== strip(raw)) lose('rounded', field, raw);
  return r;
}
const bySource = new Map<string, number>();
/** The values lost by the last read of a server source's rows, from its first page on (a later read of the same pages does not add up). */
export function noteLost(source: string, firstPage: boolean, since: number): void {
  bySource.set(source, (firstPage ? 0 : bySource.get(source) ?? 0) + (lost - since));
}
export const unreadableOf = (source: string): number => bySource.get(source) ?? 0;
/** The running total: an import reads it before and after its pages. */
export const lostValues = (): number => lost;
/** The values remembered after the first `since` of them (an import's own: it reads the total before its pages). */
export const lostEvents = (since: number): LostEvent[] => events.slice(Math.min(since, events.length));
