import { describe, expect, it } from 'vitest';
import * as S from './nav-selection';
import type { NavSel } from './nav-selection';

// a, b, c, d, e shown in this order (two groups: a b | c d e; "b" also appears in the second group, counted once)
const order = ['a', 'b', 'c', 'd', 'e'];
const sel = (keys: string[], anchor: string | null = keys[0] ?? null, cursor: string | null = keys[keys.length - 1] ?? null): NavSel => ({ keys, anchor, cursor });
const keys = (s: NavSel) => s.keys.join('');

describe('navigation pane selection: a table of gestures', () => {
  it.each([
    ['click', () => S.click('c'), 'c'],
    ['ctrl+click adds', () => S.ctrlClick(sel(['a']), order, 'd'), 'ad'],
    ['ctrl+click adds in the order shown', () => S.ctrlClick(sel(['d']), order, 'b'), 'bd'],
    ['ctrl+click removes', () => S.ctrlClick(sel(['a', 'd']), order, 'a'), 'd'],
    ['ctrl+click on the last one leaves nothing', () => S.ctrlClick(sel(['a']), order, 'a'), ''],
    ['shift+click: the range from the anchor, across groups', () => S.shiftClick(sel(['b']), order, 'd'), 'bcd'],
    ['shift+click backwards', () => S.shiftClick(sel(['d']), order, 'a'), 'abcd'],
    ['shift+click replaces the earlier range, keeping the anchor', () => S.shiftClick(S.shiftClick(sel(['b']), order, 'e'), order, 'c'), 'bc'],
    ['shift+click with no selection: the cursor is the anchor', () => S.shiftClick({ keys: [], anchor: null, cursor: 'c' }, order, 'e'), 'cde'],
    ['shift+click with nothing at all: that object', () => S.shiftClick(S.EMPTY_SEL, order, 'c'), 'c'],
    ['ctrl+shift+click keeps the earlier selection', () => S.shiftClick(sel(['a']), order, 'c', true), 'abc'],
    ['right click on a selected object keeps the selection', () => S.rightClick(sel(['a', 'c']), 'c'), 'ac'],
    ['right click on another object selects it alone', () => S.rightClick(sel(['a', 'c']), 'e'), 'e'],
    ['empty part: nothing selected', () => S.clear(sel(['a', 'c'])), ''],
    ['arrow down moves and selects one', () => S.move(sel(['a', 'b'], 'a', 'b'), order, 'down'), 'c'],
    ['arrow up at the top stays', () => S.move(sel(['a']), order, 'up'), 'a'],
    ['arrow down at the end stays', () => S.move(sel(['e']), order, 'down'), 'e'],
    ['arrow down with nothing: the first', () => S.move(S.EMPTY_SEL, order, 'down'), 'a'],
    ['arrow up with nothing: the last', () => S.move(S.EMPTY_SEL, order, 'up'), 'e'],
    ['shift+down extends', () => S.move(sel(['b']), order, 'down', { shift: true }), 'bc'],
    ['shift+down twice then shift+up shrinks', () => S.move(S.move(S.move(sel(['b']), order, 'down', { shift: true }), order, 'down', { shift: true }), order, 'up', { shift: true }), 'bc'],
    ['shift+up past the anchor goes the other way', () => S.move(sel(['c']), order, 'up', { shift: true }), 'bc'],
    ['shift+end', () => S.move(sel(['b']), order, 'end', { shift: true }), 'bcde'],
    ['shift+home', () => S.move(sel(['c']), order, 'home', { shift: true }), 'abc'],
    ['home', () => S.move(sel(['d', 'e']), order, 'home'), 'a'],
    ['end', () => S.move(sel(['a']), order, 'end'), 'e'],
    ['ctrl+arrow moves the focus only', () => S.move(sel(['a']), order, 'down', { ctrl: true }), 'a'],
    ['ctrl+space on the focus adds it', () => S.toggleCursor(S.move(sel(['a']), order, 'down', { ctrl: true }), order), 'ab'],
    ['ctrl+space again removes it', () => S.toggleCursor(S.toggleCursor({ keys: ['a'], anchor: 'a', cursor: 'b' }, order), order), 'a'],
    ['ctrl+a takes everything shown', () => S.selectAll(sel(['b']), order), 'abcde'],
    ['esc goes back to the focused one', () => S.escape(sel(['a', 'b', 'c'], 'a', 'b')), 'b'],
    ['esc with the cursor outside goes back to the first', () => S.escape(sel(['b', 'c'], 'b', 'e')), 'b'],
    ['esc on one object changes nothing', () => S.escape(sel(['b'])), 'b'],
    ['a search leaves out what is not shown', () => S.prune(sel(['a', 'c', 'e']), ['c', 'd', 'e']), 'ce'],
    ['a delete', () => S.prune(sel(['a', 'b']), ['a', 'c']), 'a'],
    ['a rename is followed', () => S.renamed(sel(['a', 'b']), 'b', 'z'), 'az'],
  ])('%s', (_name, run, expected) => { expect(keys(run())).toBe(expected); });

  it('the shift anchor survives a shift range, and ctrl+click moves it', () => {
    const a = S.shiftClick(sel(['b']), order, 'd');
    expect(a.anchor).toBe('b');
    expect(S.ctrlClick(a, order, 'e').anchor).toBe('e');
    expect(keys(S.shiftClick(S.ctrlClick(a, order, 'e'), order, 'c'))).toBe('cde');
  });

  it('a pruned cursor and anchor are dropped, an unchanged selection is returned as is', () => {
    const s = sel(['a', 'b'], 'a', 'b');
    expect(S.prune(s, order)).toBe(s);
    expect(S.prune(s, ['b'])).toEqual({ keys: ['b'], anchor: null, cursor: 'b' });
  });

  it('an object missing from the order is a plain click for a range', () => {
    expect(keys(S.shiftClick(sel(['zz']), order, 'c'))).toBe('c');
  });
});
