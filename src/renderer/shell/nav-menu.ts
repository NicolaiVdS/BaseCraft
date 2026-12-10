// Menu contextuel du volet de navigation (règle C6) : registre par type d'objet. Le socle inscrit les éléments génériques
// (nav-menu-items.ts) ; chaque lot inscrit les siens dans son propre module, par un seul appel, sans modifier ce fichier.
import type { LucideIcon } from 'lucide-react';
import { fold } from '../../shared/fold';
import type { TableSummary } from '../../shared/api';
import type { AppAction, DocKind, DocTab } from '../state/app-state';
import type { NavOptions } from '../../shared/nav-view';
import type { ModalApi } from './Modal';
import type { PlannedIn } from './ribbon-model';

/** Access's order: open, transfer (Import / Export), object (Rename, Hide, Delete), clipboard, print, link, properties. */
export type NavMenuGroup = 'open' | 'transfer' | 'object' | 'clipboard' | 'print' | 'link' | 'properties';
export const NAV_MENU_GROUPS: readonly NavMenuGroup[] = ['open', 'transfer', 'object', 'clipboard', 'print', 'link', 'properties'];
/** The shell's dispatch: a change of mode or an open that the document's mode guard decides answers whether it happened. */
export type AppDispatch = (a: AppAction) => void | Promise<boolean>;

/** `reselect`: the pane's selection follows a renamed object (its new name) or a deleted one (null). `link`: a linked table's source (C1). */
export interface NavMenuContext {
  kind: DocKind; name: string; readOnly: boolean; runtime: boolean; modal: ModalApi; dispatch: AppDispatch;
  reselect(name: string | null): void;
  /** The pane edits the name in place (Rename, F2); absent: a dialog asks for it. */
  startRename?(): void;
  link?: TableSummary['link'];
  /** A bc_ table (Show System Objects), or the selection holds one: read-only, no design view, no properties, no copy. */
  system?: true;
  /** The id of this object's open document tab, if any (its view knows its own state better than the saved definition). */
  openTab?: string;
  /** The open tabs (Name AutoCorrect refuses a rename while a dependent has unsaved changes). */
  tabs?: DocTab[];
  /** The group the item was right-clicked in, and the pane's view options (Add to group, Hide in this Group...). */
  nav?: { opts: NavOptions; category: string; group: string; set(patch: Partial<NavOptions>): void };
  /** Several objects are selected and this one is among them: the menu acts on all of them (nav-multi.ts), what is for one object only is greyed. */
  multi?: NavMulti;
}

/** The selection of a menu on several objects: every selected object (in the order shown), those listed in the menu's group, which are open
 *  (their tab id), and how the pane opens one. */
export interface NavMulti {
  items: { kind: DocKind; name: string }[]; here: { kind: DocKind; name: string }[];
  openTab(kind: DocKind, name: string): string | undefined; open(x: { kind: DocKind; name: string }): void;
}

/** Design items a linked table lacks: its structure and name belong to its file (C1 R2, R8; its Design view opens read-only). */
export const designNotLink = (c: NavMenuContext): boolean => !c.runtime && !c.link;

/**
 * labelKey: an i18n label whose `&` marks the access key. enabled false: disabled for a temporary
 * reason (read-only base…). planned: like a ribbon placeholder (ruling C11), shown disabled but focusable, its tooltip naming
 * the batch or stage that delivers it; the batch delivering it replaces the placeholder (same id) by its real item.
 */
export interface NavMenuItem {
  id: string; group: NavMenuGroup; order: number; labelKey: string; icon?: LucideIcon;
  visible?(c: NavMenuContext): boolean; enabled?(c: NavMenuContext): boolean; run?(c: NavMenuContext): void | Promise<void>;
  submenu?: NavMenuItem[]; planned?: PlannedIn;
  /** Shown greyed, with this i18n text as its tooltip (a command Access has and BaseCraft leaves out, and why). */
  titleKey?: string;
  /** A submenu that depends on the context (an object's groups): resolved into `submenu` when the menu is built. */
  children?(c: NavMenuContext): NavMenuItem[];
  /** Pane menus: defined = a check mark (a radio, or a checkbox when `toggle`). `literal`: labelKey is shown as is (an object's name),
   *  `labelValues` interpolate it. `heading`: a non-focusable title row. `sepBefore`: a separator before this submenu item. */
  /** Greyed because it is for one object only while several are selected (its tooltip says so). */
  oneOnly?: boolean;
  checked?(c: NavMenuContext): boolean; toggle?: boolean; /** a submenu arrow on an item that opens something else (a colour palette) */ chevron?: boolean; literal?: boolean; labelValues?: Record<string, string>; heading?: boolean; sepBefore?: boolean;
}

interface Batch { items: NavMenuItem[]; fallback: boolean }
const registry = new Map<DocKind, Batch[]>();

/** Adds `items` to `kind`'s menu; returns the unregistration. A later item with the id of an earlier one replaces it
 *  (a batch delivering a placeholder); when both have a submenu, their children merge the same way, by id.
 *  `fallback: true` (the foundation's generic items) makes the registration lose to any non-fallback one with the same id,
 *  whatever the registration order. A replacing item wins as a whole: when it overrides a parent item (one with a submenu),
 *  it must repeat group, order, labelKey, visible and enabled (only the children merge). */
export function registerNavMenuItems(kind: DocKind, items: NavMenuItem[], options: { fallback?: boolean } = {}): () => void {
  const own: Batch = { items: [...items], fallback: options.fallback === true };
  registry.set(kind, [...(registry.get(kind) ?? []), own]);
  return () => registry.set(kind, (registry.get(kind) ?? []).filter((x) => x !== own));
}

/** Fallbacks first (stable), so that the later-wins merge lets every non-fallback win. */
const ordered = (kind: DocKind): NavMenuItem[] => {
  const all = registry.get(kind) ?? [];
  return [...all.filter((b) => b.fallback), ...all.filter((b) => !b.fallback)].flatMap((b) => b.items);
};

/** What an item does with several objects selected: `true` keeps it as it is, an object replaces the parts it names. An item with no rule is for one object only. */
export type NavMultiRule = true | Pick<NavMenuItem, 'visible' | 'enabled' | 'run' | 'children'>;
const multiRules = new Map<string, NavMultiRule>();
export function registerNavMultiRules(rules: Record<string, NavMultiRule>): void { for (const [id, r] of Object.entries(rules)) multiRules.set(id, r); }

/** `x` as the menu of several selected objects shows it (its submenu's items likewise); unchanged for one object. */
function forMulti(x: NavMenuItem, c: NavMenuContext): NavMenuItem {
  if (!c.multi || x.planned || x.heading) return x;
  const rule = multiRules.get(x.id);
  const submenu = x.submenu?.map((y) => forMulti(y, c));
  if (rule === undefined) return { ...x, ...(submenu ? { submenu } : {}), oneOnly: true, enabled: () => false, run: undefined };
  return { ...x, ...(rule === true ? {} : rule), ...(submenu ? { submenu } : {}) };
}

/** `c.kind`'s menu: its non-empty groups in Access order (a separator between two), items by `order`, hidden ones left out. */
export function navMenuGroups(c: NavMenuContext): NavMenuItem[][] {
  const items = merged(ordered(c.kind)).map((x) => forMulti(x, c)).filter((x) => !x.visible || x.visible(c)).map((x) => (x.children ? { ...x, submenu: x.children(c) } : x));
  return NAV_MENU_GROUPS.map((g) => items.filter((x) => x.group === g)).filter((g) => g.length > 0);
}

/** Later items win by id; two submenus of one id merge their children likewise. Sorted by `order`. */
function merged(list: NavMenuItem[]): NavMenuItem[] {
  const byId = new Map<string, NavMenuItem>();
  for (const x of list) {
    const prev = byId.get(x.id);
    byId.set(x.id, prev?.submenu && x.submenu ? { ...x, submenu: merged([...prev.submenu, ...x.submenu]) } : x);
  }
  return [...byId.values()].sort((a, b) => a.order - b.order);
}

/** Every kind's effective items (placeholders replaced), submenus flattened: what the menus can show. */
export function allNavItems(): NavMenuItem[] {
  const flat = (l: NavMenuItem[]): NavMenuItem[] => l.flatMap((x) => [x, ...flat(x.submenu ?? [])]);
  return [...registry.keys()].flatMap((k) => flat(merged(ordered(k))));
}

/** Runs item `id` of the menu of `c` as a click would (Ctrl+X/C/V on the pane): only when it is shown and enabled. */
export function runNavItem(c: NavMenuContext, id: string): boolean {
  const found = merged(ordered(c.kind)).find((i) => i.id === id);
  const x = found && forMulti(found, c);
  if (!x?.run || (x.visible && !x.visible(c)) || !navItemEnabled(x, c)) return false;
  void x.run(c);
  return true;
}

/** The pane tells the shell how to run Cut / Copy / Paste on its selected item (Home › Clipboard while the pane has the focus). */
let clipboardRunner: ((id: 'cut' | 'copy' | 'paste') => boolean) | null = null;
export function setNavClipboardRunner(fn: typeof clipboardRunner): () => void {
  clipboardRunner = fn;
  return () => { if (clipboardRunner === fn) clipboardRunner = null; };
}
export const runNavClipboard = (id: 'cut' | 'copy' | 'paste'): boolean => clipboardRunner?.(id) ?? false;

export const navItemEnabled = (x: NavMenuItem, c: NavMenuContext): boolean => !x.planned && !x.titleKey && (!x.enabled || x.enabled(c));

/** A label split around its access key (the letter after `&`); key '' when it has none. */
export function accessKey(label: string): { before: string; key: string; after: string } {
  const i = label.indexOf('&');
  if (i < 0 || i === label.length - 1) return { before: label.replace('&', ''), key: '', after: '' };
  return { before: label.slice(0, i), key: label[i + 1]!, after: label.slice(i + 2) };
}

/** Same folding as the pane's search: "É" answers "e". */
export const foldKey = fold;

interface Rect { left: number; right: number; top: number; bottom: number }
const MARGIN = 4;
/** Top-left of a menu: right of `anchor` (a point for the menu, its item for a submenu) and on its top, flipped to its left or
 *  onto its bottom when it would spill out of `view`, then kept inside it. */
export function placeMenu(anchor: Rect, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const axis = (start: number, end: number, len: number, room: number) => {
    const p = start + len > room - MARGIN ? end - len : start;
    return Math.max(MARGIN, Math.min(p, room - len - MARGIN));
  };
  return { left: axis(anchor.right, anchor.left, size.width, view.width), top: axis(anchor.top, anchor.bottom, size.height, view.height) };
}
