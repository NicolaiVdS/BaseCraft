import { describe, expect, it } from 'vitest';
import { initHistory, stepHistory, type HModel } from './query-history';

interface M extends HModel { design: string[]; positions: Record<string, number> }
type A = { type: 'add'; v: string } | { type: 'move'; v: number; dirty: boolean } | { type: 'undo' } | { type: 'redo' } | { type: 'clean' } | { type: 'load'; fresh?: true; model: M } | { type: 'touch' };
const base: M = { design: [], positions: {}, invalid: { 'a': 'x' }, dirty: false, epoch: 0 };
const step = (m: M, a: A): M => (a.type === 'add' ? { ...m, design: [...m.design, a.v], dirty: true } : a.type === 'move' ? { ...m, positions: { t: a.v }, dirty: m.dirty || a.dirty }
  : a.type === 'clean' ? { ...m, dirty: false } : a.type === 'touch' ? { ...m, dirty: true } : a.type === 'load' ? a.model : m);
const run = (...as: A[]) => as.reduce((h, a) => stepHistory(h, a, step), initHistory(base));

describe('the history of a query design', () => {
  it('an edit is a step: undo and redo bring the design back, the grid remounts', () => {
    const h = run({ type: 'add', v: 'a' }, { type: 'add', v: 'b' }, { type: 'undo' });
    expect(h.cur.design).toEqual(['a']);
    expect(h.cur.epoch).toBe(1);
    expect(h.cur.invalid).toEqual({});
    expect(stepHistory(h, { type: 'redo' }, step).cur.design).toEqual(['a', 'b']);
  });
  it('a new edit drops the redo; nothing to undo or redo changes nothing', () => {
    const h = run({ type: 'add', v: 'a' }, { type: 'undo' }, { type: 'add', v: 'c' });
    expect(h.future).toEqual([]);
    expect(run({ type: 'undo' }).cur).toBe(base);
    expect(run({ type: 'redo' }).cur).toBe(base);
  });
  it('a drag is one step, undone to where the box was', () => {
    const h = run({ type: 'move', v: 5, dirty: false }, { type: 'move', v: 9, dirty: false }, { type: 'move', v: 9, dirty: true });
    expect(h.past).toHaveLength(1);
    expect(stepHistory(h, { type: 'undo' }, step).cur.positions).toEqual({});
  });
  it('a click on a box without moving it is no step; the text outside the grid is none either', () => {
    expect([{ type: 'move', v: 0, dirty: true } as A].reduce((h, a) => stepHistory(h, a, step), initHistory({ ...base, positions: { t: 0 } })).past).toHaveLength(0);
    expect(run({ type: 'touch' }).past).toHaveLength(0);
  });
  it('a save or a freshly opened query starts over; SQL view back to the grid is a step', () => {
    expect(run({ type: 'add', v: 'a' }, { type: 'clean' }).past).toHaveLength(0);
    expect(run({ type: 'add', v: 'a' }, { type: 'load', fresh: true, model: base }).past).toHaveLength(0);
    expect(run({ type: 'load', model: { ...base, design: ['sql'] } }).past).toHaveLength(1);
  });
});
