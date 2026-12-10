import type { BasecraftApi } from '../shared/api';
// The record numbers (rowids) that changed because a key that is the rowid was changed, in the order they happened. A number
// kept by a script (a bookmark, a Row) alone cannot tell its record from the one that now has that number; with the sequence at
// which it was read it can: its number goes through the renumberings that came after, in order.
// An action query and a cascade report their renumberings in their results; a table with too many of them is `unknown` (its held numbers are refused).
type Entry = { seq: number; table: string; old: number; to: number | null /* null: unknown, every table */ };

const MAX = 5000;
let seq = 0;
let floor = 0;   // the sequence of the last entry dropped: a number read before it cannot be followed
let log: Entry[] = [];
const fold = (t: string) => t.toLowerCase();

/** The sequence now: what a number read now remembers. */
export const renumberedSeq = (): number => seq;

export function noteRenumbered(table: string, old: number, to: number): void { push({ seq: ++seq, table: fold(table), old, to }); }
/** A write that renumbered records unknown to the renderer: the numbers of `table` (of every table without it) read before are refused. */
export function noteRenumberedUnknown(table = ''): void { push({ seq: ++seq, table: fold(table), old: 0, to: null }); }
/** The base closed: nothing from before is followed. */
export function clearRenumbered(): void { floor = ++seq; log = []; }

function push(e: Entry): void {
  log.push(e);
  if (log.length > MAX) { floor = log[0]!.seq; log = log.slice(1); }
}

/** `n`, a number of `table` read at sequence `since`, as it is now; null when it cannot be known (the record is not followed). */
export function followNumber(table: string, n: number, since: number): number | null {
  if (since < floor) return null;
  const t = fold(table);
  for (const e of log) {
    if (e.seq <= since) continue;
    if (e.to === null) { if (e.table === '' || e.table === t) return null; continue; }
    if (e.table === t && e.old === n) n = e.to;
  }
  return n;
}

/** A number as a script keeps it: the number, the table it belongs to and the sequence it was read at (a Python Bookmark). */
export type Mark = { $bm: number; seq: number; table: string };
export const markOf = (table: string, n: number): Mark => ({ $bm: n, seq: seq, table });
export const isMark = (x: unknown): x is Mark => typeof x === 'object' && x !== null && typeof (x as Mark).$bm === 'number' && typeof (x as Mark).table === 'string';
/** The number a script's value stands for now: a Mark followed through the renumberings since (null: not known), anything else as it is. */
export const unmark = (x: unknown): unknown => (isMark(x) ? followNumber(x.table, x.$bm, x.seq) : x);

/** Collisions another program left in a key: the window that shows Compact's end tells the user (App.tsx listens). */
export const KEY_NOTICES_EVENT = 'bc-key-notices';
function announceKeyNotices(list: { table: string; field: string; values: string[] }[]): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(KEY_NOTICES_EVENT, { detail: list }));
}

/** The writes that renumber a record (a key that is the rowid changed) are noted in order (renumbered.ts), for the numbers scripts keep. */
export function noting(a: BasecraftApi): Pick<BasecraftApi, 'rows' | 'sources' | 'queries'> {
  return {
    rows: { ...a.rows,
      insert: async (t, v, x) => { const r = await a.rows.insert(t, v, x); if (r.ok && r.keyNotices) announceKeyNotices(r.keyNotices); return r; },
      update: async (t, id, c, x, e) => {
      const r = await a.rows.update(t, id, c, x, e);
      if (r.ok && r.keyNotices) announceKeyNotices(r.keyNotices);
      if (r.ok && typeof id === 'number' && typeof r.rowid === 'number' && r.rowid !== id) noteRenumbered(t, id, r.rowid);
      if (r.ok) r.renumbered?.forEach((e) => noteRenumbered(e.table, e.old, e.to));
      return r;
    } },
    sources: { ...a.sources, save: async (ref, req) => {
      const r = await a.sources.save(ref, req);
      if (r.ok && typeof req.rowid === 'number' && typeof r.rowid === 'number' && r.rowid !== req.rowid) {
        if (r.table) noteRenumbered(r.table, req.rowid, r.rowid); else noteRenumberedUnknown();
      }
      if (r.ok) r.renumbered?.forEach((e) => noteRenumbered(e.table, e.old, e.to));
      return r;
    } },
    queries: { ...a.queries, runAction: async (ref, p, o) => { const r = await a.queries.runAction(ref, p, o); if (r.ok) { r.renumbered?.forEach((e) => noteRenumbered(e.table, e.old, e.to)); r.unknown?.forEach((t) => noteRenumberedUnknown(t)); } return r; } },
  };
}

