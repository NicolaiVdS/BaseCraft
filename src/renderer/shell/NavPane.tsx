// Volet de navigation : groupes Tables, Requêtes, Formulaires, États, Macros ; recherche, double-clic, menu contextuel tiré du
// registre nav-menu.ts (éléments du socle : nav-menu-items.ts).
import { ChevronDown, ChevronRight, Link2, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from 'react';
import { useTranslation } from 'react-i18next';
import type { ObjectSummary, TableSummary } from '../../shared/api';
import { formatDateTime, isoToStored } from '../../shared/locale-format';
import { fold, groupObjects, isReadOnlySystemTable, SYSTEM_TABLE_OBJECTS, weekStartOf, type NavGroup, type NavObject, type NavOptions } from '../../shared/nav-view';
import { activeDesign } from '../design/active';
import { canPasteObjects } from '../exchange/object-clipboard';
import { pasteClip } from '../exchange/paste';
import type { AppAction, DocTab } from '../state/app-state';
import { DOC_ICONS } from './DocumentTabs';
import { useModal } from './Modal';
import { hasDocumentView } from './document-views';
import { NavMenu } from './NavMenu';
import { runNavItem, setNavClipboardRunner, type NavMenuContext, type NavMenuItem, type NavMulti } from './nav-menu';
import './nav-multi'; // the menu items that act on a multiple selection
import * as Sel from './nav-selection';
import { backgroundMenu, headerMenu } from './nav-pane-menu';
import './nav-menu-items';
import { startNavDrag } from './nav-drag';
import '../links/nav-menu-links'; // C1: Refresh Link, Convert to Local Table (run items)
import { RenameBox } from './RenameBox';
import { renameTo } from './nav-menu-items';
export { nameErrorKey } from './nav-menu-items';

type NavKind = 'table' | 'query' | 'form' | 'report' | 'macro' | 'module';
interface Item extends NavObject { link?: TableSummary['link'] }
const itemKey = (x: Item) => `${x.kind}:${x.name}`;
/** Tables keep their test id; objects carry their kind (a form may share a table's name). */
const itemTestId = (x: Item) => (x.kind === 'table' ? `nav-item-${x.name}` : `nav-item-${x.kind}-${x.name}`);

interface Props {
  tables: TableSummary[]; objects: ObjectSummary[]; readOnly: boolean;
  /** The pane's view options (category, filter, sort, View By...) and their change (merged, kept in the base by the shell). */
  navOptions: NavOptions; onNavOptions(patch: Partial<NavOptions>): void;
  /** Navigation Options... (the dialog is the shell's). */
  onOpenOptions?(): void;
  /** The region the dates are shown in (week start, created and modified columns). */
  region: string;
  visible: boolean; onToggle(): void; dispatch: Dispatch<AppAction>;
  /** Run mode (B3 R10): the menus are a runtime base's. */
  runtime: boolean;
  /** Default shortcut menus (O1 R5); false: right-click and Shift+F10 open nothing. */
  shortcutMenus: boolean;
  /** Hidden, the pane leaves its « Afficher » strip (false: hidden by the startup options, R14). */
  strip: boolean;
  /** The selected item (the source picker preselects it when no table or query document is active). */
  onSelect?(item: { kind: string; name: string } | null, count?: number): void;   // count: how many objects are selected (the item is only given for one)
  /** The tab id of an object's open document (not an embedded macro), if any. */
  openTabOf?(kind: NavKind, name: string): string | undefined;
  tabs?: DocTab[];
  /** A macro's SelectObject (In Navigation Pane): this item becomes the selected one, as a click (n tells one request from the next). */
  selectRequest?: { kind: string; name: string; n: number } | null;
}

export function NavPane({ tables, objects, readOnly, navOptions, onNavOptions, onOpenOptions, region, visible, onToggle, dispatch, onSelect, runtime, shortcutMenus, strip, openTabOf, tabs, selectRequest }: Props) {
  const design = activeDesign();   // null for a runtime base (.basecraftr)
  const { t } = useTranslation();
  const modal = useModal();
  const [query, setQuery] = useState('');
  const [sel, setSelState] = useState<Sel.NavSel>(Sel.EMPTY_SEL);   // the objects selected (several with Ctrl and Shift), by key
  const selRef = useRef(sel);   // the model as the last key left it: the keys act on it, not on a render that may be behind or on where the DOM focus is
  const setSel = (f: Sel.NavSel | ((s: Sel.NavSel) => Sel.NavSel)) => { selRef.current = typeof f === 'function' ? f(selRef.current) : f; setSelState(selRef.current); };
  const setSelected = (x: Item) => setSel(Sel.click(itemKey(x)));
  const asked = useRef(0);
  useEffect(() => { if (selectRequest && selectRequest.n !== asked.current) { asked.current = selectRequest.n; setSelected(selectRequest as Item); } });   // eslint-disable-line react-hooks/exhaustive-deps
  const [focusOn, setFocusOn] = useState<string | null>(null);   // the item the keyboard goes on from once the list shows it (after a rename)
  useEffect(() => {
    const el = focusOn === null ? undefined : [...document.querySelectorAll<HTMLElement>('button.nitem')].find((x) => x.dataset.testid === focusOn);
    if (el) { setFocusOn(null); el.focus(); }
  });   // after each render: the list comes back a moment after the rename
  const [renaming, setRenaming] = useState<{ key: string; group?: string } | null>(null);   // its name is being edited in place (in the group it was asked from)
  const [menu, setMenu] = useState<{ item: Item; group: string; x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [paneMenu, setPaneMenu] = useState<{ kind: 'header' | 'background'; x: number; y: number } | null>(null);
  const closePaneMenu = useCallback(() => setPaneMenu(null), []);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set()); // collapsed groups, by category and group id

  const q = navOptions.searchBar ? fold(query.trim()) : '';
  const items = useMemo<Item[]>(() => [
    ...tables.map((x) => ({ ...x, kind: 'table' as const })),
    ...(navOptions.showSystem ? SYSTEM_TABLE_OBJECTS.map((x) => ({ kind: 'table' as const, name: x.name })) : []),
    ...objects.flatMap((o) => (o.kind === 'query' || o.kind === 'form' || o.kind === 'report' || o.kind === 'macro' || o.kind === 'module' ? [{ ...o, kind: o.kind }] : [])),
  ], [tables, objects, navOptions.showSystem]);

  // Tables and Related Views reads every definition: loaded once per change of the objects, and only for that category (the
  // Runtime has no designers, its pane then groups by type)
  const related = navOptions.category === 'related' && !!design;
  const [relate, setRelate] = useState<((objs: NavObject[]) => NavGroup[]) | null>(null);
  const namesKey = items.map(itemKey).join('|'); // the definitions are read again when the set of objects changes, not on every refresh
  useEffect(() => {
    if (!related) return;
    let live = true;
    void design!.loadRelated().then((f) => { if (live) setRelate(() => f); }, (e) => console.error(e)); // until it loads (or if it fails) the pane groups by type
    return () => { live = false; };
  }, [related, namesKey]);
  const relatedList = useMemo(() => (related && relate ? relate(items) : undefined), [related, relate, items]);
  const viewOptions = useMemo(() => ({ ...navOptions, filterGroup: null, ...(navOptions.category === 'related' && !design ? { category: 'type' } : {}) }), [navOptions]);
  const allGroups = useMemo(
    () => groupObjects(items, viewOptions, { now: new Date(), weekStart: weekStartOf(region), related: relatedList }),
    [items, viewOptions, relatedList, region],
  );
  const groups: NavGroup[] = navOptions.filterGroup && allGroups.some((g) => g.id === navOptions.filterGroup)
    ? allGroups.filter((g) => g.id === navOptions.filterGroup) : allGroups;
  const labelOf = (l: NavGroup['label']) => (typeof l === 'string' ? l : t(l.key, l.values));
  const shown = (g: NavGroup) => (q ? g.items.filter((x) => fold(x.name).includes(q)) : g.items) as Item[];
  const visibleGroups = groups.filter((g) => !q || navOptions.category === 'type' || shown(g).length > 0);
  const total = visibleGroups.reduce((n, g) => n + shown(g).length, 0);
  const categoryName = navOptions.categories.find((c) => c.id === navOptions.category)?.name
    || t(`nav.category.${['type', 'related', 'created', 'modified'].includes(navOptions.category) ? navOptions.category : 'custom'}`);
  const headLabel = navOptions.filterGroup && groups.length === 1 && groups[0]!.id === navOptions.filterGroup ? labelOf(groups[0]!.label) : categoryName;
  const date = (iso?: string) => (iso ? formatDateTime(isoToStored(iso), region) : '');

  // The objects the pane shows, once each (one in two groups is one object), in the order shown: closed groups and what the search leaves out are not in it.
  const order = [...new Set(visibleGroups.filter((g) => !closed.has(`${navOptions.category}/${g.id}`)).flatMap((g) => shown(g).map(itemKey)))];
  const orderKey = order.join('\n');
  const byKey = new Map(items.map((i) => [itemKey(i), i]));
  useEffect(() => setSel((s) => Sel.prune(s, order)), [orderKey]);   // eslint-disable-line react-hooks/exhaustive-deps -- a delete, a search, a closed group, a change of view
  const refOf = (k: string) => ({ kind: k.slice(0, k.indexOf(':')), name: k.slice(k.indexOf(':') + 1) });
  const only = sel.keys.length === 1 ? sel.keys[0]! : null;   // the single selected object (what the rest of the application knows as the selection)
  useEffect(() => { onSelect?.(only === null ? null : refOf(only), sel.keys.length); }, [only, sel.keys.length]);   // eslint-disable-line react-hooks/exhaustive-deps
  const many = sel.keys.length > 1;
  const orderRef = useRef(order);
  orderRef.current = order;
  /** The selection as a menu on several objects sees it; `group`: the group the menu belongs to (Hide in this Group acts on what it lists). */
  const multiOf = (group?: string): NavMulti => {
    const refs = selRef.current.keys.flatMap((k) => { const i = byKey.get(k); return i ? [{ kind: i.kind, name: i.name }] : []; });
    const g = group === undefined ? undefined : visibleGroups.find((v) => v.id === group);
    const listed = new Set(g ? shown(g).map(itemKey) : []);
    return { items: refs, here: refs.filter((r) => listed.has(`${r.kind}:${r.name}`)), openTab: (k, n) => openTabOf?.(k as NavKind, n), open: (r) => { const i = byKey.get(`${r.kind}:${r.name}`); if (i) open(i); } };
  };

  /** The menu's context for `x`: `reselect` makes the selection follow a renamed object or leave a deleted one. Several selected: the menu is for all of them. */
  /** A system table, or (several selected) a selection holding one: what changes or copies objects is refused. */
  const isSys = (i: NavObject | undefined) => i?.kind === 'table' && isReadOnlySystemTable(i.name);
  const sysSel = (x: Item) => isSys(x) || (selRef.current.keys.length > 1 && selRef.current.keys.some((k) => isSys(byKey.get(k))));
  const ctxOf = (x: Item, group?: string): NavMenuContext => ({
    startRename: () => setRenaming({ key: itemKey(x), group }),
    ...(group ? { nav: { opts: viewOptions, category: viewOptions.category, group, set: onNavOptions } } : {}),
    ...(selRef.current.keys.length > 1 ? { multi: multiOf(group) } : {}),
    kind: x.kind, name: x.name, readOnly: readOnly || !!sysSel(x), ...(sysSel(x) ? { system: true as const } : {}), runtime, modal, dispatch, ...(x.link ? { link: x.link } : {}), openTab: openTabOf?.(x.kind, x.name), tabs: tabs ?? [],
    reselect: (to) => {
      const k = itemKey(x);
      if (!sel.keys.includes(k)) return;
      if (to === null) setSel((s) => Sel.prune(s, order.filter((o) => o !== k))); else setSel((s) => Sel.renamed(s, k, `${x.kind}:${to}`));
    },
  });
  // Home › Clipboard while the pane has the focus acts on the selected items, like Ctrl+X / C / V on them
  const runner = useRef<(id: 'cut' | 'copy' | 'paste') => boolean>(() => false);
  runner.current = (id) => { const c = selRef.current; const x = byKey.get(c.cursor !== null && c.keys.includes(c.cursor) ? c.cursor : c.keys[0] ?? ''); return !!x && runNavItem(ctxOf(x), id); };
  useEffect(() => setNavClipboardRunner((id) => runner.current(id)), []);

  /** The pane's own menus (header, background): the menu context is a stub, none of their items needs an object. */
  const paneCtx: NavMenuContext = { kind: 'table', name: '', readOnly, runtime, modal, dispatch, reselect: () => undefined, tabs: tabs ?? [] };
  const paneMenuGroups = (kind: 'header' | 'background'): NavMenuItem[][] => {
    const env = {
      opts: navOptions, groups: allGroups, customCategories: navOptions.categories.map((c) => ({ id: c.id, name: c.name })), relatedAvailable: !!design, runtime,
      canPaste: !readOnly && canPasteObjects(), set: onNavOptions, showAllGroups: () => setClosed(new Set()),
      paste: () => void pasteClip({ modal, dispatch }), openOptions: () => onOpenOptions?.(),
    };
    return kind === 'header' ? headerMenu(env) : backgroundMenu(env);
  };

  if (!visible) {
    if (!strip) return null;
    return (
      <aside className="nav-rail" aria-label={t('nav.title')}>
        <button className="iconbtn" data-testid="nav-show" title={t('nav.show')} aria-label={t('nav.show')} onClick={onToggle}>
          <PanelLeftOpen className="ic" aria-hidden />
        </button>
        <span>{t('nav.title')}</span>
      </aside>
    );
  }

  /** A table runs as a datasheet; a query, form or report in its Run view; a macro is run (its menu's Run). */
  const open = (x: Item) => x.kind === 'module' && !hasDocumentView('module', 'design') ? undefined // a runtime base lists modules without an editor
    : x.kind === 'macro' ? runNavItem({ ...ctxOf(x), multi: undefined } as NavMenuContext /* this one alone: the selection's own Open calls this */, 'open') : dispatch({ type: 'open', kind: x.kind, name: x.name, mode: x.kind === 'table' ? 'datasheet' : x.kind === 'module' ? 'design' : 'run' });

  return (
    <aside className="nav" data-testid="nav-pane" data-view={navOptions.viewBy} aria-label={t('nav.title')}>
      <div className="nav-head" onContextMenu={(e) => { // Access: right-click on the pane's header gives the background menu
        e.preventDefault();
        if (!shortcutMenus) return;
        const r = e.currentTarget.getBoundingClientRect();
        setPaneMenu({ kind: 'background', x: e.clientX || r.left + 24, y: e.clientY || r.bottom });
      }}>
        <button className="nav-filter" data-testid="nav-head-menu" aria-haspopup="menu" onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPaneMenu({ kind: 'header', x: r.left, y: r.bottom });
        }}>{headLabel}<ChevronDown className="ic ic-sm" aria-hidden /></button>
        <button className="iconbtn" data-testid="nav-hide" title={t('nav.hide')} aria-label={t('nav.hide')} onClick={onToggle}>
          <PanelLeftClose className="ic" aria-hidden />
        </button>
      </div>
      {navOptions.searchBar && (
        <label className="search">
          <Search className="ic" aria-hidden />
          <input data-testid="nav-search" type="search" placeholder={t('nav.search')} aria-label={t('nav.search')}
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      )}
      <span className="sr-only" role="status" data-testid="nav-selected-count">{many ? t('nav.multi.selected', { count: sel.keys.length }) : ''}</span>
      <div className="nav-list" role="listbox" aria-multiselectable="true" aria-label={t('nav.title')} tabIndex={0}
        onClick={(e) => { if (!(e.target as HTMLElement).closest('.nitem, summary')) setSel(Sel.clear); }} // the empty part: nothing selected
        onKeyDown={(e) => { if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !(e.target as HTMLElement).closest('input, textarea')) { e.preventDefault(); setSel((s) => Sel.selectAll(s, order)); } }}
        onContextMenu={(e) => { // Shift+F10 on the list itself gives 0,0
        if ((e.target as HTMLElement).closest('.nitem')) return;
        e.preventDefault();
        if (!shortcutMenus) return;
        const r = e.currentTarget.getBoundingClientRect();
        setPaneMenu({ kind: 'background', x: e.clientX || r.left + 24, y: e.clientY || r.top + 24 });
      }}>
        {visibleGroups.map((g) => {
          const list = shown(g);
          const key = `${navOptions.category}/${g.id}`;
          return (
            <details key={g.id} className="ngroup" role="group" open={!closed.has(key)} data-testid={`nav-group-${g.id}`}
              onToggle={(e) => { const o = e.currentTarget.open; setClosed((c) => (o === !c.has(key) ? c : new Set([...c].filter((k) => k !== key).concat(o ? [] : [key])))); }}>
              <summary>
                <ChevronRight className="ic ic-sm chev" aria-hidden />{labelOf(g.label)}
                <span className="count" data-testid={`nav-count-${g.id}`}>{list.length}</span>
              </summary>
              {list.map((x) => {
                const Icon = DOC_ICONS[x.kind];
                if (renaming?.key === itemKey(x) && (renaming.group === undefined || renaming.group === g.id)) return (
                  <div key={itemKey(x)} className="nitem is-selected nitem-rename">
                    {x.link ? <Link2 className="ic" aria-hidden /> : <Icon className="ic" aria-hidden />}
                    <RenameBox name={x.name} label={t('nav.renameLabel')} modal={modal} onDone={(to, byKey) => {
                      setRenaming(null);
                      void (to === null ? Promise.resolve(x.name) : renameTo(ctxOf(x), to)).then((name) => { if (byKey) setFocusOn(itemTestId({ ...x, name })); });
                    }} />
                  </div>
                );
                return (
                <button key={itemKey(x)} data-testid={itemTestId(x)} title={x.description || x.name} draggable onDragStart={(e) => startNavDrag(e, x, many ? multiOf().items : undefined)}
                  role="option" aria-selected={sel.keys.includes(itemKey(x))} className={`nitem${sel.keys.includes(itemKey(x)) ? ' is-selected' : ''}${x.hidden ? ' is-hidden' : ''}${x.system ? ' is-system' : ''}`}
                  onFocus={() => { const k = itemKey(x); if (selRef.current.cursor !== k) setSel({ ...selRef.current, cursor: k }); }}   // reached with Tab or by an assistive tool: Enter and Delete are for it, not for the object left
                  onClick={(e) => { // Ctrl adds or removes it, Shift takes the range: neither opens it (single-click mode)
                    const k = itemKey(x), ctrl = e.ctrlKey || e.metaKey;
                    setSel(e.shiftKey ? Sel.shiftClick(sel, order, k, ctrl) : ctrl ? Sel.ctrlClick(sel, order, k) : Sel.click(k));
                    if (navOptions.singleClick && e.detail < 2 && !e.shiftKey && !ctrl) open(x);
                  }} // detail 2: a double-click's second click, the first one opened it
                  onDoubleClick={() => { if (!navOptions.singleClick) open(x); }} // single-click mode: the click already opened it
                  onKeyDown={(e) => {
                    const s = selRef.current, ctrl = e.ctrlKey || e.metaKey;
                    const k = s.cursor !== null && orderRef.current.includes(s.cursor) ? s.cursor : itemKey(x);   // the model's active item, whatever the DOM focus is
                    const act = byKey.get(k) ?? x, many = s.keys.length > 1;
                    if (e.key === 'Enter' && ctrl) { e.preventDefault(); runNavItem(ctxOf(act), 'design'); return; } // Access: Ctrl+Enter opens it in Design view (greyed with several selected)
                    if (e.key === 'Enter') { e.preventDefault(); if (many) runNavItem(ctxOf(act), 'open'); else open(act); return; }
                    if (e.key === 'Delete' && !ctrl && !e.altKey && !e.shiftKey) { e.preventDefault(); runNavItem(ctxOf(act), 'delete'); return; } // refused while it is open
                    const mv = ({ ArrowDown: 'down', ArrowUp: 'up', Home: 'home', End: 'end' } as const)[e.key as 'Home'];
                    if (mv && !e.altKey) { // the next object up or down the pane: selected alone, extended with Shift, only focused with Ctrl
                      e.preventDefault();
                      const next = Sel.move({ ...s, cursor: k }, orderRef.current, mv, { shift: e.shiftKey, ctrl });
                      setSel(next);
                      const to = next.cursor === null ? undefined : byKey.get(next.cursor);
                      if (to) [...document.querySelectorAll<HTMLElement>('.nitem')].find((el) => el.dataset.testid === itemTestId(to))?.focus();   // at once: the items are already there
                      return;
                    }
                    if (e.key === ' ' && ctrl) { e.preventDefault(); setSel(Sel.toggleCursor({ ...s, cursor: k }, orderRef.current)); return; } // Ctrl+Space: adds or removes the focused object
                    if (e.key === 'Escape' && many) { e.preventDefault(); setSel(Sel.escape({ ...s, cursor: k })); return; } // back to one object
                    if (e.key === 'F2') { e.preventDefault(); runNavItem({ ...ctxOf(act), startRename: () => setRenaming({ key: itemKey(act), group: g.id }) }, 'rename'); return; } // refused while the object is open; greyed with several selected
                    const id = ctrl && !e.altKey && !e.shiftKey ? ({ x: 'cut', c: 'copy', v: 'paste' } as const)[e.key.toLowerCase() as 'x'] : undefined;
                    if (id) { e.preventDefault(); if (!many) setSelected(act); runNavItem(ctxOf(act), id); }
                  }}
                  onKeyUp={(e) => { if (e.key === ' ' && (e.ctrlKey || e.metaKey)) e.preventDefault(); }} // Ctrl+Space is not a click
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!shortcutMenus) return;
                    e.currentTarget.focus(); // the menu gives the focus back to the item when it closes
                    setSel(Sel.rightClick(sel, itemKey(x))); // on a selected object the selection stays, on another one it is selected alone
                    const r = e.currentTarget.getBoundingClientRect(); // keyboard (Shift+F10) gives 0,0
                    setMenu({ item: x, group: g.id, x: e.clientX || r.left + 24, y: e.clientY || r.bottom });
                  }}>
                  {x.link ? <Link2 className="ic" aria-hidden data-testid={`nav-item-link-${x.name}`} /> : <Icon className="ic" aria-hidden />}<span>{x.name}</span>
                  {navOptions.viewBy === 'details' && (<>
                    <span className="nitem-created">{date(x.created)}</span><span className="nitem-modified">{date(x.modified)}</span>
                    <span className="nitem-desc">{x.description}</span>
                  </>)}
                </button>
                );
              })}
            </details>
          );
        })}
        {q && total === 0 && <p className="nav-empty muted">{t('nav.noMatch')}</p>}
      </div>
      {menu && (
        <NavMenu x={menu.x} y={menu.y} onClose={closeMenu} ctx={ctxOf(menu.item, menu.group)} />
      )}
      {paneMenu && (
        <NavMenu x={paneMenu.x} y={paneMenu.y} onClose={closePaneMenu} ctx={paneCtx} testId="nav-pane-menu" groups={paneMenuGroups(paneMenu.kind)} />
      )}
    </aside>
  );
}
