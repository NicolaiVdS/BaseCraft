// The Navigation Pane's selection as a pure model, as in Windows lists and Access: a set of object keys, the anchor a Shift range starts
// from, and the cursor (the focused object, which may be outside the selection after Ctrl+arrows). `order` is every object the pane
// shows once (open groups, search applied, an object shown in two groups counted once), in the order shown. `keys` always keeps that order.

export interface NavSel { keys: readonly string[]; anchor: string | null; cursor: string | null }
export const EMPTY_SEL: NavSel = { keys: [], anchor: null, cursor: null };

const inOrder = (order: readonly string[], set: ReadonlySet<string>): string[] => order.filter((k) => set.has(k));
const range = (order: readonly string[], a: string, b: string): string[] => {
  const i = order.indexOf(a), j = order.indexOf(b);
  return i < 0 || j < 0 ? [b] : order.slice(Math.min(i, j), Math.max(i, j) + 1);
};

/** Click: this object alone. */
export const click = (key: string): NavSel => ({ keys: [key], anchor: key, cursor: key });

/** Ctrl+click: adds or removes this object; it becomes the anchor. */
export function ctrlClick(s: NavSel, order: readonly string[], key: string): NavSel {
  const set = new Set(s.keys);
  if (!set.delete(key)) set.add(key);
  return { keys: inOrder(order, set), anchor: key, cursor: key };
}

/** Shift+click: the range from the anchor to this object, in the order shown (the anchor stays). `add` (Ctrl+Shift): kept with the earlier selection. */
export function shiftClick(s: NavSel, order: readonly string[], key: string, add = false): NavSel {
  const anchor = s.anchor !== null && order.includes(s.anchor) ? s.anchor : s.cursor !== null && order.includes(s.cursor) ? s.cursor : key;
  const set = new Set(range(order, anchor, key));
  if (add) s.keys.forEach((k) => set.add(k));
  return { keys: inOrder(order, set), anchor, cursor: key };
}

/** Right click: on a selected object the selection stays (the cursor moves there); on another one it is selected alone. */
export const rightClick = (s: NavSel, key: string): NavSel => (s.keys.includes(key) ? { ...s, cursor: key } : click(key));

/** Click in the empty part of the list: nothing selected (the cursor stays, the keyboard goes on from it). */
export const clear = (s: NavSel): NavSel => ({ keys: [], anchor: null, cursor: s.cursor });

export type Move = 'up' | 'down' | 'home' | 'end';
/** The object a key moves the cursor to (from the cursor, or the first selected one), clamped at both ends. */
export function target(s: NavSel, order: readonly string[], move: Move): string | null {
  if (order.length === 0) return null;
  if (move === 'home') return order[0]!;
  if (move === 'end') return order[order.length - 1]!;
  const from = s.cursor !== null ? order.indexOf(s.cursor) : -1;
  if (from < 0) return move === 'down' ? order[0]! : order[order.length - 1]!;
  return order[Math.min(order.length - 1, Math.max(0, from + (move === 'down' ? 1 : -1)))]!;
}

/** Arrows, Home, End: no modifier selects the target alone; Shift extends from the anchor; Ctrl only moves the cursor. */
export function move(s: NavSel, order: readonly string[], m: Move, mod: { shift?: boolean; ctrl?: boolean } = {}): NavSel {
  const to = target(s, order, m);
  if (to === null) return s;
  if (mod.ctrl && !mod.shift) return { ...s, cursor: to };
  if (mod.shift) return shiftClick(s, order, to, !!mod.ctrl);
  return click(to);
}

/** Ctrl+Space: toggles the object under the cursor. */
export const toggleCursor = (s: NavSel, order: readonly string[]): NavSel => (s.cursor === null ? s : ctrlClick(s, order, s.cursor));

/** Ctrl+A: every object shown. */
export const selectAll = (s: NavSel, order: readonly string[]): NavSel => ({ keys: [...order], anchor: s.anchor ?? order[0] ?? null, cursor: s.cursor ?? order[0] ?? null });

/** Esc: back to one object (the cursor's, else the first selected). */
export function escape(s: NavSel): NavSel {
  if (s.keys.length < 2) return s;
  const one = s.cursor !== null && s.keys.includes(s.cursor) ? s.cursor : s.keys[0]!;
  return click(one);
}

/** The pane's list changed (a delete, a search, a closed group, a change of view): what is no longer shown leaves the selection. */
export function prune(s: NavSel, order: readonly string[]): NavSel {
  const shown = new Set(order);
  const keys = s.keys.filter((k) => shown.has(k));
  const anchor = s.anchor !== null && shown.has(s.anchor) ? s.anchor : null;
  const cursor = s.cursor !== null && shown.has(s.cursor) ? s.cursor : null;
  return keys.length === s.keys.length && anchor === s.anchor && cursor === s.cursor ? s : { keys, anchor, cursor };
}

/** An object renamed: the selection follows it. */
export const renamed = (s: NavSel, from: string, to: string): NavSel => {
  const m = (k: string | null) => (k === from ? to : k);
  return { keys: s.keys.map((k) => (k === from ? to : k)), anchor: m(s.anchor), cursor: m(s.cursor) };
};
