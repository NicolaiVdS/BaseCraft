// Per-item edits of the pane's groups (Add to group, Hide / Unhide in this Group, Delete in a custom group, Hidden attribute):
// each returns the NavOptions patch to apply (or null when there is nothing to do), so the menu items stay thin.
import { refKey, type NavOptions } from '../../shared/nav-view';

export interface NavCtx { opts: NavOptions; category: string; group: string; set(patch: Partial<NavOptions>): void }
const BUILTIN = ['type', 'related', 'created', 'modified'];
type Ref = { kind: string; name: string };

const hiddenKey = (n: NavCtx, x: Ref) => `${n.category}|${n.group}|${refKey(x)}`;
export const customOf = (n: NavCtx) => (BUILTIN.includes(n.category) ? undefined : n.opts.categories.find((c) => c.id === n.category));
/** The group the item is listed in, when it is a real group of a custom category (not "unassigned"). */
const groupOf = (n: NavCtx) => customOf(n)?.groups.find((g) => g.id === n.group);

export const isHiddenHere = (n: NavCtx, x: Ref) => n.opts.hiddenIn.includes(hiddenKey(n, x));
/** The custom groups an item can be added to: the current category's, minus those that already hold it. */
export const addTargets = (n: NavCtx, x: Ref) => (customOf(n)?.groups ?? []).filter((g) => !g.items.includes(refKey(x)));
export const inCustomGroup = (n: NavCtx, x: Ref) => !!groupOf(n)?.items.includes(refKey(x));

export const hideInGroup = (n: NavCtx, x: Ref): Partial<NavOptions> | null =>
  isHiddenHere(n, x) ? null : { hiddenIn: [...n.opts.hiddenIn, hiddenKey(n, x)] };
export const unhideInGroup = (n: NavCtx, x: Ref): Partial<NavOptions> | null =>
  isHiddenHere(n, x) ? { hiddenIn: n.opts.hiddenIn.filter((k) => k !== hiddenKey(n, x)) } : null;

const editGroup = (n: NavCtx, groupId: string, f: (items: string[]) => string[]): Partial<NavOptions> => ({
  categories: n.opts.categories.map((c) => (c.id !== n.category ? c : { ...c, groups: c.groups.map((g) => (g.id === groupId ? { ...g, items: f(g.items) } : g)) })),
});
export const addToGroup = (n: NavCtx, x: Ref, groupId: string): Partial<NavOptions> | null =>
  addTargets(n, x).some((g) => g.id === groupId) ? editGroup(n, groupId, (i) => [...i, refKey(x)]) : null;
/** Delete on a shortcut: the item leaves this group only, the object stays. */
export const removeFromGroup = (n: NavCtx, x: Ref): Partial<NavOptions> | null =>
  inCustomGroup(n, x) ? editGroup(n, n.group, (i) => i.filter((k) => k !== refKey(x))) : null;

/** The Hidden attribute (hidden in every category). */
export const setHidden = (opts: NavOptions, x: Ref, on: boolean): Partial<NavOptions> => ({
  hidden: [...opts.hidden.filter((k) => k !== refKey(x)), ...(on ? [refKey(x)] : [])],
});

// Several objects at once (the menu of a multiple selection): the same edits, merged in one patch.
const hiddenKeys = (n: NavCtx, xs: Ref[]) => xs.map((x) => hiddenKey(n, x));
export const hideMany = (n: NavCtx, xs: Ref[]): Partial<NavOptions> | null => {
  const add = hiddenKeys(n, xs).filter((k) => !n.opts.hiddenIn.includes(k));
  return add.length ? { hiddenIn: [...n.opts.hiddenIn, ...add] } : null;
};
export const unhideMany = (n: NavCtx, xs: Ref[]): Partial<NavOptions> | null => {
  const gone = new Set(hiddenKeys(n, xs));
  return n.opts.hiddenIn.some((k) => gone.has(k)) ? { hiddenIn: n.opts.hiddenIn.filter((k) => !gone.has(k)) } : null;
};
/** The custom groups some of `xs` is not in yet. */
export const addManyTargets = (n: NavCtx, xs: Ref[]) => (customOf(n)?.groups ?? []).filter((g) => xs.some((x) => !g.items.includes(refKey(x))));
export const addManyToGroup = (n: NavCtx, xs: Ref[], groupId: string): Partial<NavOptions> | null =>
  addManyTargets(n, xs).some((g) => g.id === groupId) ? editGroup(n, groupId, (i) => [...i, ...xs.map(refKey).filter((k) => !i.includes(k))]) : null;
/** Those of `xs` that are shortcuts: listed in a group of the custom category (an object of "unassigned" is a real one). */
export const shortcutsAmong = (n: NavCtx, xs: Ref[]) => xs.filter((x) => customOf(n)?.groups.some((g) => g.items.includes(refKey(x))));
/** Delete on shortcuts: they leave every group of the category, the objects stay. */
export const removeShortcuts = (n: NavCtx, xs: Ref[]): Partial<NavOptions> | null => {
  const gone = new Set(xs.map(refKey));
  const cat = customOf(n);
  return cat && xs.length ? { categories: n.opts.categories.map((c) => (c.id !== cat.id ? c : { ...c, groups: c.groups.map((g) => ({ ...g, items: g.items.filter((k) => !gone.has(k)) })) })) } : null;
};
