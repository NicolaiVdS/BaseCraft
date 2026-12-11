// Le concepteur de macros, sans React : la définition modifiée, la sélection, les blocs réduits. Un chemin (ItemPath) suit les
// index à travers items / branches[b].items / else : dans un Si, le segment qui suit son index est la branche b (-1 : Sinon).
// Le concepteur ne peut pas créer de problème submacroPlace / submacroOrder ; les clés inconnues d'un élément sont gardées.
import { ACTIONS, type ActionDef } from '../../shared/macro/catalog';
import { isDataAction, type DataEvent } from '../../shared/macro/data-macro';
import type { MacroDef, MacroItem } from '../../shared/macro/model';
import { i18n } from '../i18n';

export type ItemPath = number[];
/** data (T2): a table's data macro, for this event ('named': a named one) - only the data actions are offered, [Old].[Field] is read; null: a UI macro. */
export type DataScope = DataEvent | 'named' | null;
export interface MacroEditState {
  def: MacroDef; selected: ItemPath | null; collapsed: Set<string>; dirty: boolean; showAll: boolean; catalog: boolean; data: DataScope;
  /** macros-04: the definitions before and after this one (undo, redo), and the one last saved (the macro is clean again when undo gets back to it). */
  past: MacroDef[]; future: MacroDef[]; saved: MacroDef;
}
export const MAX_HISTORY = 200;
export type MacroEditAction =
  | { type: 'add'; at: ItemPath; item: MacroItem }
  | { type: 'remove'; path: ItemPath } | { type: 'move'; path: ItemPath; dir: -1 | 1 }
  | { type: 'setArg'; path: ItemPath; name: string; value: string | undefined }
  | { type: 'setCondition'; path: ItemPath; branch: number; cond: string }
  | { type: 'addElseIf'; path: ItemPath } | { type: 'addElse'; path: ItemPath }
  | { type: 'setText'; path: ItemPath; text: string }
  | { type: 'select'; path: ItemPath | null } | { type: 'collapse'; path: ItemPath; on: boolean } | { type: 'collapseAll'; on: boolean }
  | { type: 'toggleCatalog' } | { type: 'toggleShowAll' }
  | { type: 'undo' } | { type: 'redo' }
  | { type: 'duplicate'; path: ItemPath }
  | { type: 'paste'; at: ItemPath; items: MacroItem[] }   // the blocks of the clipboard, after `at` (an item) or at the end of the branch `at` names
  | { type: 'moveTo'; from: ItemPath; to: ItemPath }   // a drag: the item goes before the item at `to` (or to the end of the list when `to` is past it)
  | { type: 'saved'; def: MacroDef };   // saved: the definition that was written

export const pathKey = (p: ItemPath): string => (p.length ? p.join('.') : 'root');
export const initialEdit = (def: MacroDef, data: DataScope = null): MacroEditState => ({ def, selected: null, collapsed: new Set(), dirty: false, showAll: false, catalog: false, data, past: [], future: [], saved: def });

/** The actions « Ajouter une nouvelle action » and the Action Catalog offer, by label: the unsafe ones only with Show All Actions
 *  (Access). Whether the base's content is enabled does not change the list: a disabled base refuses unsafe actions when they run. */
export function addableActions(showAll: boolean, data: DataScope = null): ActionDef[] {
  const label = (a: ActionDef) => i18n.t(`macro.action.${a.name}`);
  // a data macro: its own actions for this event (no unsafe one); a UI macro: none of the data actions
  return ACTIONS.filter((a) => (data ? isDataAction(a.name, data === 'named' ? undefined : data) : a.category !== 'dataMacro') && (showAll || !a.unsafe || a.name === 'RunDataMacro')).sort((a, b) => label(a).localeCompare(label(b), i18n.language));
}

/** The list a block holds at `lp` (the path of the list: an item's path without its last index), or undefined. */
function listAt(items: MacroItem[], lp: ItemPath): MacroItem[] | undefined {
  if (!lp.length) return items;
  const it = items[lp[0]];
  if (!it) return undefined;
  if (it.k === 'if') {
    const list = lp[1] === -1 ? it.else : it.branches[lp[1]]?.items;
    return list && listAt(list, lp.slice(2));
  }
  if (it.k === 'action' && it.items) return listAt(it.items, lp.slice(1));   // a data macro's block
  return it.k === 'group' || it.k === 'submacro' ? listAt(it.items, lp.slice(1)) : undefined;
}

/** The item at `path` (not a branch), or undefined. */
export const itemAt = (items: MacroItem[], path: ItemPath): MacroItem | undefined => (branchOf(items, path) ? undefined : listAt(items, path.slice(0, -1))?.[path.at(-1)!]);

/** `items` with the list at `lp` replaced by fn(list); the same array when there is no such list. */
function mapList(items: MacroItem[], lp: ItemPath, fn: (l: MacroItem[]) => MacroItem[]): MacroItem[] {
  if (!lp.length) return fn(items);
  const [i, ...rest] = lp, it = items[i];
  let next: MacroItem;
  if (it?.k === 'if') {
    const [b, ...r2] = rest;
    if (b === -1) { if (!it.else) return items; next = { ...it, else: mapList(it.else, r2, fn) }; }
    else { if (!it.branches[b]) return items; next = { ...it, branches: it.branches.map((x, j) => (j === b ? { ...x, items: mapList(x.items, r2, fn) } : x)) }; }
  } else if (it?.k === 'group' || it?.k === 'submacro') next = { ...it, items: mapList(it.items, rest, fn) };
  else if (it?.k === 'action' && it.items) next = { ...it, items: mapList(it.items, rest, fn) };
  else return items;
  return items.map((x, j) => (j === i ? next : x));
}

/** `items` with the item at `path` replaced by fn(item). */
const mapItem = (items: MacroItem[], path: ItemPath, fn: (it: MacroItem) => MacroItem): MacroItem[] =>
  mapList(items, path.slice(0, -1), (l) => (l[path.at(-1)!] ? l.map((x, j) => (j === path.at(-1) ? fn(x) : x)) : l));

/** A path that ends on a branch of an If (its index then b), rather than on an item. */
function branchOf(items: MacroItem[], path: ItemPath): { ifPath: ItemPath; b: number } | null {
  const ifPath = path.slice(0, -1);
  if (!ifPath.length) return null;
  const parent = listAt(items, ifPath.slice(0, -1))?.[ifPath.at(-1)!];
  return parent?.k === 'if' ? { ifPath, b: path.at(-1)! } : null;
}

/** Where the Action Catalog adds: after the selected item, at the end of a selected If branch, else at the end of the main body. */
export function addPoint({ def, selected }: MacroEditState): ItemPath {
  if (!selected) return [def.items.length];   // 'add' keeps it before the submacros
  if (branchOf(def.items, selected)) return [...selected, Number.MAX_SAFE_INTEGER];   // 'add' clamps it to the branch's length
  return [...selected.slice(0, -1), selected.at(-1)! + 1];
}

function keys(items: MacroItem[], prefix: ItemPath, out: string[]): string[] {
  items.forEach((it, i) => {
    const p = [...prefix, i];
    out.push(pathKey(p));
    if (it.k === 'group' || it.k === 'submacro') keys(it.items, p, out);
    else if (it.k === 'action' && it.items) keys(it.items, p, out);
    else if (it.k === 'if') { it.branches.forEach((b, j) => keys(b.items, [...p, j], out)); if (it.else) keys(it.else, [...p, -1], out); }
  });
  return out;
}

/** A submacro name not taken yet: `name`, else `name2`, `name3`… */
function freeName(items: MacroItem[], name: string): string {
  const taken = (n: string) => items.some((x) => x.k === 'submacro' && x.name.toLowerCase() === n.toLowerCase());
  let n = name, i = 1;
  while (taken(n)) n = `${name}${++i}`;
  return n;
}

export function macroEdit(s: MacroEditState, a: MacroEditAction): MacroEditState {
  // ponytail: collapsed blocks are keyed by path, so a change of structure expands them all; key by item identity if users mind
  const edit = (items: MacroItem[], selected = s.selected, structural = false): MacroEditState =>
    items === s.def.items ? s : { ...s, def: { ...s.def, items }, selected, dirty: true, past: [...s.past, s.def].slice(-MAX_HISTORY), future: [], ...(structural ? { collapsed: new Set<string>() } : {}) };
  const items = s.def.items;
  switch (a.type) {
    case 'add': {
      if (a.item.k === 'submacro') return edit([...items, a.item], [items.length], true);   // always last, at the top level
      const lp = a.at.slice(0, -1), list = listAt(items, lp);
      if (!list) return s;
      let at = Math.max(0, Math.min(a.at.at(-1)!, list.length));
      if (!lp.length) { const firstSub = list.findIndex((x) => x.k === 'submacro'); if (firstSub >= 0) at = Math.min(at, firstSub); }
      return edit(mapList(items, lp, (l) => [...l.slice(0, at), a.item, ...l.slice(at)]), [...lp, at], true);
    }
    case 'remove': {
      const br = branchOf(items, a.path);
      if (br) {
        return edit(mapList(items, br.ifPath.slice(0, -1), (l) => l.flatMap((x, j) => {
          if (j !== br.ifPath.at(-1) || x.k !== 'if') return [x];
          if (br.b === -1) { const { else: _gone, ...rest } = x; return [rest as MacroItem]; }
          const branches = x.branches.filter((_, k) => k !== br.b);
          return branches.length ? [{ ...x, branches }] : [];   // the last branch takes the If with it
        })), null, true);
      }
      const lp = a.path.slice(0, -1), i = a.path.at(-1)!;
      if (!listAt(items, lp)?.[i]) return s;
      return edit(mapList(items, lp, (l) => l.filter((_, j) => j !== i)), null, true);
    }
    case 'move': {
      const lp = a.path.slice(0, -1), i = a.path.at(-1)!, j = i + a.dir, list = listAt(items, lp);
      if (!list?.[i] || !list[j]) return s;   // never out of its block
      if ((list[i].k === 'submacro') !== (list[j].k === 'submacro')) return s;   // submacros stay after the main body
      return edit(mapList(items, lp, (l) => l.map((x, k) => (k === i ? l[j] : k === j ? l[i] : x))), [...lp, j], true);
    }
    case 'setArg':
      return edit(mapItem(items, a.path, (it) => {
        if (it.k !== 'action') return it;
        const args = { ...it.args };
        if (a.value === undefined) delete args[a.name]; else args[a.name] = a.value;
        return { ...it, args };
      }));
    case 'setCondition':
      return edit(mapItem(items, a.path, (it) => (it.k === 'if' && it.branches[a.branch]
        ? { ...it, branches: it.branches.map((b, j) => (j === a.branch ? { ...b, cond: a.cond } : b)) } : it)));
    case 'addElseIf':
      return edit(mapItem(items, a.path, (it) => (it.k === 'if' ? { ...it, branches: [...it.branches, { cond: '', items: [] }] } : it)));
    case 'addElse':
      return edit(mapItem(items, a.path, (it) => (it.k === 'if' && !it.else ? { ...it, else: [] } : it)));
    case 'setText':
      return edit(mapItem(items, a.path, (it) => (it.k === 'comment' ? { ...it, text: a.text }
        : it.k === 'group' || it.k === 'submacro' ? { ...it, name: a.text } : it)));
    case 'select': return { ...s, selected: a.path };
    case 'collapse': {
      const collapsed = new Set(s.collapsed);
      if (a.on) collapsed.add(pathKey(a.path)); else collapsed.delete(pathKey(a.path));
      return { ...s, collapsed };
    }
    case 'collapseAll': return { ...s, collapsed: new Set(a.on ? keys(items, [], []) : []) };
    case 'toggleCatalog': return { ...s, catalog: !s.catalog };
    case 'toggleShowAll': return { ...s, showAll: !s.showAll };
    case 'saved': return { ...s, saved: a.def, dirty: a.def !== s.def };   // changed while it was being written: still to be saved
    case 'undo': case 'redo': {
      const from = a.type === 'undo' ? s.past : s.future, to = a.type === 'undo' ? s.future : s.past;
      if (!from.length) return s;
      const def = from[from.length - 1]!, other = [...to, s.def].slice(-MAX_HISTORY);
      return { ...s, def, selected: null, collapsed: new Set(), dirty: def !== s.saved, ...(a.type === 'undo' ? { past: from.slice(0, -1), future: other } : { future: from.slice(0, -1), past: other }) };
    }
    case 'duplicate': {
      const lp = a.path.slice(0, -1), i = a.path.at(-1)!, it = listAt(items, lp)?.[i];
      if (!it || branchOf(items, a.path)) return s;
      const copy = structuredClone(it);
      if (copy.k === 'submacro') copy.name = freeName(items, copy.name);
      return edit(mapList(items, lp, (l) => [...l.slice(0, i + 1), copy, ...l.slice(i + 1)]), [...lp, i + 1], true);
    }
    case 'paste': {
      if (!a.items.length) return s;
      const subs = a.items.filter((x) => x.k === 'submacro').map((x) => (x.k === 'submacro' ? { ...x, name: freeName(items, x.name) } : x));
      const body = a.items.filter((x) => x.k !== 'submacro');
      let next = items, selected: ItemPath | null = s.selected;
      if (body.length) {
        const br = branchOf(items, a.at);
        const lp = br ? a.at : a.at.slice(0, -1), list = listAt(items, lp);
        if (!list) return s;
        let at = br ? list.length : Math.min(a.at.at(-1)! + 1, list.length);
        if (!lp.length) { const firstSub = list.findIndex((x) => x.k === 'submacro'); if (firstSub >= 0) at = Math.min(at, firstSub); }
        next = mapList(next, lp, (l) => [...l.slice(0, at), ...body, ...l.slice(at)]);
        selected = [...lp, at + body.length - 1];
      }
      if (subs.length) { next = [...next, ...subs]; selected = [next.length - 1]; }
      return edit(next, selected, true);
    }
    case 'moveTo': {
      const fl = a.from.slice(0, -1), fi = a.from.at(-1)!, it = listAt(items, fl)?.[fi];
      if (!it || branchOf(items, a.from)) return s;
      let to = [...a.to];
      const tl = to.slice(0, -1);
      if (tl.length >= a.from.length && a.from.every((x, k) => tl[k] === x)) return s;   // into itself
      if (it.k === 'submacro' && tl.length) return s;   // submacros stay at the top level
      // the removal shifts the later indices of the same list on the way to the target
      if (fl.length <= tl.length && fl.every((x, k) => tl[k] === x) && fi < to[fl.length]!) to = to.map((x, k) => (k === fl.length ? x - 1 : x));
      const without = mapList(items, fl, (l) => l.filter((_, j) => j !== fi));
      const dl = to.slice(0, -1), list = listAt(without, dl);
      if (!list) return s;
      let at = Math.max(0, Math.min(to.at(-1)!, list.length));
      if (it.k === 'submacro') { if (dl.length) return s; at = Math.max(at, list.findIndex((x) => x.k === 'submacro') < 0 ? list.length : list.findIndex((x) => x.k === 'submacro')); }
      else if (!dl.length) { const firstSub = list.findIndex((x) => x.k === 'submacro'); if (firstSub >= 0) at = Math.min(at, firstSub); }
      return edit(mapList(without, dl, (l) => [...l.slice(0, at), it, ...l.slice(at)]), [...dl, at], true);
    }
  }
}
