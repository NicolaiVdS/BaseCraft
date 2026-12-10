// Undo / Redo of a query's design (tables added, removed or moved, joins, columns, sorts, criteria; SQL view back to the grid): the model before each edit, as the form
// designer keeps its document (designer-model.ts). A drag of a table is one step; a save, or a freshly opened query, starts the history over. Pure module.
export interface HModel { design: unknown; positions: unknown; invalid: Record<string, string>; dirty: boolean; epoch: number }
export interface History<M extends HModel> { cur: M; past: M[]; future: M[]; /** the model before the drag in progress */ anchor?: M }
export const HISTORY = 100;
export const initHistory = <M extends HModel>(cur: M): History<M> => ({ cur, past: [], future: [] });
/** Actions that are no edit of the design (the checks of the cells, a place for a new box, the text outside the grid). */
const NOT_EDITS = ['invalid', 'place', 'clean', 'touch'];

export function stepHistory<M extends HModel, A extends { type: string }>(h: History<M>, a: A, step: (m: M, a: A) => M): History<M> {
  if (a.type === 'undo' || a.type === 'redo') {
    const undo = a.type === 'undo';
    const to = undo ? h.past[h.past.length - 1] : h.future[0];
    if (!to) return h;
    // the grid remounts (its cells hold no stale text); the checks of the cells are redone as they are read again
    const cur: M = { ...to, invalid: {}, dirty: true, epoch: h.cur.epoch + 1 };
    return undo ? { cur, past: h.past.slice(0, -1), future: [h.cur, ...h.future] } : { cur, past: [...h.past, h.cur].slice(-HISTORY), future: h.future.slice(1) };
  }
  const cur = step(h.cur, a);
  const x = a as unknown as { fresh?: boolean; dirty?: boolean };
  if (a.type === 'load') return x.fresh ? initHistory(cur) : { cur, past: [...h.past, h.cur].slice(-HISTORY), future: [] };
  if (a.type === 'clean') return cur.dirty ? { ...h, cur } : initHistory(cur);   // changed while it was being written: still to be saved, history kept
  if (a.type === 'move' && !x.dirty) return { ...h, cur, anchor: h.anchor ?? h.cur };   // a drag in progress: the step is its end
  const before = a.type === 'move' ? h.anchor ?? h.cur : h.cur;
  if (NOT_EDITS.includes(a.type) || (cur.design === before.design && JSON.stringify(cur.positions) === JSON.stringify(before.positions))) return { cur, past: h.past, future: h.future };
  return { cur, past: [...h.past, before].slice(-HISTORY), future: [] };
}
