// Rendu du menu contextuel du volet de navigation depuis le registre (nav-menu.ts) : groupes séparés, sous-menus, clavier
// complet (flèches, Origine/Fin, Entrée, Échap, touches d'accès soulignées), emplacements prévus atteignables avec leur info-bulle.
import { Check, ChevronRight } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useErrorDialog } from './Modal';
import { accessKey, foldKey, navItemEnabled, navMenuGroups, placeMenu, type NavMenuContext, type NavMenuItem } from './nav-menu';

type Anchor = () => { left: number; right: number; top: number; bottom: number };

/** `groups`: another menu than the object's (the pane's header and background menus); `testId`: its test id prefix. */
interface Props { ctx: NavMenuContext; x: number; y: number; onClose(): void; groups?: NavMenuItem[][]; testId?: string }

export function NavMenu({ ctx, x, y, onClose, groups, testId = 'nav-menu' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const showError = useErrorDialog();
  const [before] = useState(() => document.activeElement as HTMLElement | null); // read before the menu takes the focus
  useEffect(() => () => before?.focus?.(), [before]); // the pane's item, focused again when the menu goes
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [onClose]);
  const run = (item: NavMenuItem) => {
    onClose();
    void Promise.resolve().then(() => item.run?.(ctx)).catch(showError);
  };
  return (
    <div ref={ref} style={{ display: 'contents' }}>
      <MenuLevel testId={testId} groups={groups ?? navMenuGroups(ctx)} ctx={ctx} onRun={run} onExit={onClose} autoFocus
        anchor={() => ({ left: x, right: x, top: y, bottom: y })} />
    </div>
  );
}

const focusables = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]:not([disabled]), :scope > .ctxmenu-entry > [role^="menuitem"]:not([disabled])')];

/** An item's label split around its access key; a literal one has none. */
const itemLabel = (t: TFunction, x: NavMenuItem) =>
  x.literal ? { before: x.labelKey, key: '', after: '' } : accessKey(t(x.labelKey, x.labelValues));

/** A submenu's groups: cut where an item says `sepBefore`. */
const splitSub = (items: NavMenuItem[]): NavMenuItem[][] =>
  items.reduce<NavMenuItem[][]>((gs, x) => (x.sepBefore || !gs.length ? [...gs, [x]] : [...gs.slice(0, -1), [...gs[gs.length - 1]!, x]]), []);

/** anchor: the point the menu opens at, or the item a submenu belongs to; the menu is placed inside the window (placeMenu). */
function MenuLevel({ testId, groups, ctx, onRun, onExit, autoFocus, sub, anchor, id }: {
  testId: string; groups: NavMenuItem[][]; ctx: NavMenuContext; onRun(i: NavMenuItem): void; onExit(): void; autoFocus?: boolean; sub?: boolean;
  anchor: Anchor; id?: string;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  useLayoutEffect(() => { // before paint: measured, then moved
    const el = ref.current!;
    const p = placeMenu(anchor(), { width: el.offsetWidth, height: el.offsetHeight }, { width: innerWidth, height: innerHeight });
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
  }, []); // placed once, when it opens
  useEffect(() => { if (autoFocus && ref.current) focusables(ref.current)[0]?.focus(); }, [autoFocus]);

  const activate = (item: NavMenuItem) => {
    if (!navItemEnabled(item, ctx)) return; // a placeholder: nothing, as in the ribbon
    if (item.submenu) setOpen(item.id);
    else onRun(item);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // a submenu's keys do not reach its parent
    const els = ref.current ? focusables(ref.current) : [];
    const i = els.indexOf(document.activeElement as HTMLElement);
    const focus = (n: number) => els[(n + els.length) % els.length]?.focus();
    const current = groups.flat().find((x) => `${testId}-${x.id}` === (document.activeElement as HTMLElement | null)?.dataset.testid);
    if (e.key === 'ArrowDown') focus(i + 1);
    else if (e.key === 'ArrowUp') focus(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') focus(0);
    else if (e.key === 'End') focus(-1);
    else if (e.key === 'ArrowRight' && current?.submenu) activate(current);
    else if (e.key === 'Escape' || (sub && e.key === 'ArrowLeft')) onExit();
    else if (e.key === 'Tab') onExit();
    else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const hits = groups.flat().filter((x) => navItemEnabled(x, ctx) && !x.heading && foldKey(itemLabel(t, x).key) === foldKey(e.key));
      if (!hits.length) return;
      const focusItem = (x: NavMenuItem) => ref.current?.querySelector<HTMLElement>(`[data-testid="${testId}-${x.id}"]`)?.focus();
      if (hits.length > 1) { // Windows: several items share the key, each press moves to the next without activating
        focusItem(hits[(hits.findIndex((x) => x === current) + 1) % hits.length]!);
        e.preventDefault();
        return;
      }
      const hit = hits[0]!;
      if (hit.submenu) focusItem(hit);
      activate(hit);
    } else return;
    e.preventDefault();
  };

  return (
    <div ref={ref} className="ctxmenu card" role="menu" id={id} data-testid={sub ? `${testId}-menu` : testId} onKeyDown={onKeyDown}
>
      {groups.map((g, gi) => [
        gi > 0 && <div key={`sep-${gi}`} className="ctxmenu-sep" role="separator" />,
        ...g.map((item) => {
          const label = itemLabel(t, item);
          if (item.heading) return <div key={item.id} className="ctxmenu-heading" role="presentation" data-testid={`${testId}-${item.id}`}>{label.before}</div>;
          const checked = item.checked?.(ctx);
          const Icon = item.icon;
          const enabled = navItemEnabled(item, ctx);
          const tid = `${testId}-${item.id}`;
          const subId = `${uid}-${item.id}`;
          const button = (
            <button key={item.id} data-testid={tid} tabIndex={-1}
              disabled={!item.planned && !item.titleKey && !item.oneOnly && !enabled} aria-disabled={item.planned || item.titleKey || item.oneOnly ? true : undefined} data-planned={item.planned}
              title={item.planned ? t(`ribbon.planned.${item.planned}`) : item.titleKey ? t(item.titleKey) : item.oneOnly ? t('nav.menu.oneOnly') : undefined}
              role={checked === undefined ? 'menuitem' : item.toggle ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={checked}
              aria-haspopup={item.submenu ? 'menu' : undefined} aria-expanded={item.submenu ? open === item.id : undefined}
              aria-controls={item.submenu && open === item.id ? subId : undefined}
              onClick={() => activate(item)} onMouseEnter={() => setOpen(item.submenu && enabled ? item.id : null)}>
              {Icon ? <Icon className={`ic ic-sm${checked ? " ctxmenu-ic-on" : ""}`} aria-hidden /> : checked ? <Check className="ic ic-sm" aria-hidden /> : <span className="ic ic-sm" aria-hidden />}
              <span>{label.before}{label.key && <u>{label.key}</u>}{label.after}</span>
              {(item.submenu || item.chevron) && <ChevronRight className="ic ic-sm ctxmenu-chev" aria-hidden />}
            </button>
          );
          if (!item.submenu) return button;
          return (
            <div key={item.id} className="ctxmenu-entry" role="none">
              {button}
              {open === item.id && (
                <MenuLevel testId={tid} id={subId} groups={splitSub(item.submenu)} ctx={ctx} onRun={onRun} autoFocus sub
                  anchor={() => ref.current!.querySelector(`[data-testid="${tid}"]`)!.getBoundingClientRect()}
                  onExit={() => { setOpen(null); ref.current?.querySelector<HTMLElement>(`[data-testid="${tid}"]`)?.focus(); }} />
              )}
            </div>
          );
        }),
      ])}
    </div>
  );
}
