// Menu flottant du concepteur : sous un bouton du ruban (RibbonPopup), ou au point d'un clic droit (PopupMenu).
// Échap, Tab ou un clic dehors ferme ; un clic sur le bouton qui l'a ouvert le referme ; Haut/Bas/Début/Fin parcourent les éléments.
// Le focus va au premier élément actif (à défaut au premier champ ou bouton), puis revient où il était.
import { ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { placeMenu } from '../shell/nav-menu';
import { commandAnchor, openPopupOf, setOpenPopup, type CommandId } from '../shell/ribbon-model';

const ITEMS = '[role^="menuitem"]:not([disabled])';

/** Up, Down, Home, End among the menu items of `root`. */
function moveFocus(root: HTMLElement | null, key: string): void {
  const items = [...(root?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
  const i = items.indexOf(document.activeElement as HTMLElement);
  items[key === 'Home' ? 0 : key === 'End' ? items.length - 1 : (i + (key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
}

/** role="dialog": content that is no menu items (a field, colour choices), named by labelKey; its own keys (no Up/Down here). */
export function PopupMenu(p: { x: number; y: number; testId: string; labelKey: string; onClose(): void; children: ReactNode; anchor?: CommandId; role?: 'menu' | 'dialog'; onOver?(): void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const { anchor } = p;
  useLayoutEffect(() => {   // moved back inside the window when its point is too near an edge
    const el = ref.current!;
    el.style.left = `${Math.max(4, Math.min(p.x, innerWidth - el.offsetWidth - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(p.y, innerHeight - el.offsetHeight - 4))}px`;
  }, [p.x, p.y]);
  const close = useRef(p.onClose);
  close.current = p.onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // sans élément de menu : l'arrêt de tabulation d'un groupe (la couleur actuelle), sinon le premier champ ou bouton
    const q = (sel: string) => ref.current?.querySelector<HTMLElement>(sel);
    (q(ITEMS) ?? q('[tabindex="0"]') ?? q('input, button:not([disabled])'))?.focus();
    const onAnchor = (e: Event) => !!anchor && !!commandAnchor(anchor)?.contains(e.target as Node);
    // la liste d'un ComboBox du menu est posée dans <body> : un clic dedans n'est pas un clic dehors
    const ownList = (n: Node) => { const list = n instanceof Element ? n.closest('[role="listbox"]') : null;
      return !!list?.id && !!ref.current?.querySelector(`[aria-controls="${CSS.escape(list.id)}"]`); };
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node) && !onAnchor(e) && !ownList(e.target as Node)) close.current(); };
    // le bouton d'origine referme le menu, sans relancer sa commande (capture sur window : avant le gestionnaire de React)
    const toggle = (e: MouseEvent) => { if (onAnchor(e)) { e.stopPropagation(); e.preventDefault(); close.current(); } };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('click', toggle, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('click', toggle, true);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [anchor]);
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); p.onClose(); return; }
    if (p.role === 'dialog' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    moveFocus(ref.current, e.key);
  };
  return (
    <div ref={ref} className="ctxmenu card" role={p.role ?? 'menu'} aria-label={t(p.labelKey)} data-testid={p.testId} style={{ left: p.x, top: p.y }} onKeyDown={keys} onMouseOver={p.onOver}>
      {p.children}
    </div>
  );
}

const HOVER_MS = 250;
/** Which side list of a popup is open. A click or a key opens it at once, the pointer after a moment: crossing another entry on the way to the list
 *  does not change it. `over(null)` goes on what surrounds the entries. */
export function useSideList<K extends string>() {
  const [open, setOpen] = useState<K | null>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { open,
    set: (k: K | null) => { window.clearTimeout(timer.current); setOpen(k); },
    over: (k: K | null) => { window.clearTimeout(timer.current); if (k !== open) timer.current = window.setTimeout(() => setOpen(k), HOVER_MS); } };
}

/** An entry ending with « › » and its list, opened beside it (the other side when there is no room): the popup stays in view, as in Access.
 *  Right opens, Left (in a menu) and Escape go back to the entry. dialog: content that is no menu items, with its own arrow keys. */
export function SideList<K extends string>(p: { k: K; list: ReturnType<typeof useSideList<K>>; testId: string; label: string; icon?: ReactNode; dialog?: boolean; inMenu?: boolean; children: ReactNode }) {
  const { k, list } = p;
  const open = list.open === k;
  const entry = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const at = placeMenu(entry.current!.getBoundingClientRect(), { width: el.offsetWidth, height: el.offsetHeight }, { width: innerWidth, height: innerHeight });
    el.style.left = `${at.left}px`;
    el.style.top = `${at.top}px`;
    (el.querySelector<HTMLElement>('[aria-checked="true"]') ?? el.querySelector<HTMLElement>(ITEMS) ?? el.querySelector<HTMLElement>('[tabindex="0"]'))?.focus({ preventScroll: true });
    const back = entry.current;
    return () => { if (back?.isConnected) back.focus({ preventScroll: true }); };
  }, [open]);
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Tab') return;   // closes the whole popup
    e.stopPropagation();
    if (e.key === 'Escape' || (!p.dialog && e.key === 'ArrowLeft')) { e.preventDefault(); list.set(null); return; }
    if (p.dialog || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    moveFocus(ref.current, e.key);
  };
  return <>
    <button ref={entry} type="button" role={p.inMenu ? 'menuitem' : undefined} aria-haspopup={p.dialog ? 'dialog' : 'menu'} aria-expanded={open} data-key={k} data-testid={p.testId}
      tabIndex={p.inMenu ? undefined : -1} onClick={() => list.set(k)} onMouseOver={(e) => { e.stopPropagation(); list.over(k); }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); list.set(k); } }}>
      {p.icon}{p.label}<ChevronRight className="dz-cp-more" size={14} aria-hidden />
    </button>
    {open && <div ref={ref} className="ctxmenu card" role={p.dialog ? 'dialog' : 'menu'} aria-label={p.label} data-testid={`${p.testId}-list`} onKeyDown={keys}
      onMouseOver={(e) => { e.stopPropagation(); list.over(k); }}>{p.children}</div>}
  </>;
}

/** Sous le bouton `cmd-<anchor>`, comme le menu de filtre de la feuille de données. */
export function RibbonPopup(p: { anchor: CommandId; testId: string; labelKey: string; onClose(): void; children: ReactNode; role?: 'menu' | 'dialog'; onOver?(): void }) {
  const { anchor } = p;
  useEffect(() => { setOpenPopup(anchor); return () => { if (openPopupOf() === anchor) setOpenPopup(null); }; }, [anchor]);   // aria-expanded du bouton
  const r = commandAnchor(p.anchor)?.getBoundingClientRect();
  return <PopupMenu x={r?.left ?? 0} y={r?.bottom ?? 0} testId={p.testId} labelKey={p.labelKey} onClose={p.onClose} anchor={p.anchor} role={p.role} onOver={p.onOver}>{p.children}</PopupMenu>;
}
