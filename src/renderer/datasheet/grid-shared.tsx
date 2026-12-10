// Partagé par les deux grilles Glide : la feuille de données d'une table et celle d'un formulaire (thème, sélection, défilement,
// éditeur ouvert, touches d'Access (Entrée, flèches, F2, comportement en entrée), icônes d'en-tête, largeurs des colonnes, crayon de la ligne modifiée).
import {
  CompactSelection, GridCellKind, interpolateColors, type DataEditorRef, type GridCell, type GridColumn, type GridSelection, type Item, type Theme,
} from '@glideapps/glide-data-grid';
import {
  AlignLeft, ArrowDown, ArrowUp, Calendar, Coins, Funnel, Hash, Link, ListOrdered, Pencil, SquareCheck, Type, type LucideIcon,
  Paperclip,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FieldType } from '../../shared/field-types';
import { currentSettings } from '../settings-store';
import { editKey, nextCell, type EditMove } from './edit-keys';
import { editCellFrom, isDrivenEntry, isNonAsciiChar, openEditorWith, openEntry } from './glide-keyboard';
import { recordKey, type RecordKeyAction } from './record-keys';
import { gateKeys, registerGrid } from '../form/typing-gate';
import { nextFrame } from '../form/gesture';

export const ROW_HEIGHT = 30;
export const HEADER_HEIGHT = 34;
export const NO_SELECTION: GridSelection = { columns: CompactSelection.empty(), rows: CompactSelection.empty() };
export const LOADING: GridCell = { kind: GridCellKind.Loading, allowOverlay: false };
export const cellSelection = (col: number, row: number): GridSelection =>
  ({ ...NO_SELECTION, current: { cell: [col, row], range: { x: col, y: row, width: 1, height: 1 }, rangeStack: [] } });
export const rowOf = (s: GridSelection): number | null => s.current?.cell[1] ?? s.rows.first() ?? null;

const TYPE_ICON: Record<FieldType, LucideIcon> = {
  autoNumber: ListOrdered, shortText: Type, longText: AlignLeft, number: Hash, currency: Coins, dateTime: Calendar, yesNo: SquareCheck, hyperlink: Link, attachment: Paperclip,
};
// Glide draws header icons from SVG strings: lucide icons, in the colour Glide gives for the header's state.
const sprite = (Icon: LucideIcon) => ({ bgColor }: { bgColor: string }) => renderToStaticMarkup(<Icon size={20} color={bgColor} strokeWidth={1.75} />);
export const HEADER_ICONS = Object.fromEntries([
  ...Object.entries(TYPE_ICON).map(([type, Icon]) => [`bc-${type}`, sprite(Icon)]),
  ['bc-asc', sprite(ArrowUp)], ['bc-desc', sprite(ArrowDown)], ['bc-filter', sprite(Funnel)],
]);

/** A column's header icon: the funnel when filtered (the sort arrow over it when sorted too), else the arrow, else the field
 *  type's icon (none without a field); sorted or filtered: in the accent colour. */
export function headerDecor(type: FieldType | null, dir: 'asc' | 'desc' | null, filtered: boolean, accent: string): Partial<GridColumn> {
  const icon = filtered ? 'bc-filter' : dir ? `bc-${dir}` : type ? `bc-${type}` : undefined;
  return {
    ...(icon ? { icon } : {}), ...(filtered && dir ? { overlayIcon: `bc-${dir}` } : {}),
    ...(dir || filtered ? { themeOverride: { bgIconHeader: accent } } : {}),
  };
}

/** Glide's theme from the app's tokens; mixes are opaque (the canvas has nothing below to blend with). */
function readPalette() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(`--bc-${name}`).trim();
  const [surface, surface2, text, muted, border, accent] = ['surface', 'surface-2', 'text', 'text-muted', 'border', 'accent'].map(v);
  const mix = (color: string, over: string, amount: number) => interpolateColors(over, color, amount);
  const theme: Partial<Theme> = {
    accentColor: accent, accentFg: v('accent-contrast'), accentLight: mix(accent, surface, 0.14),
    textDark: text, textMedium: muted, textLight: muted, textBubble: text, textHeader: text, textHeaderSelected: v('accent-contrast'),
    bgIconHeader: muted, fgIconHeader: surface,
    bgCell: surface, bgCellMedium: surface2, bgHeader: surface2, bgHeaderHasFocus: mix(text, surface2, 0.08), bgHeaderHovered: mix(text, surface2, 0.05),
    bgBubble: surface2, bgBubbleSelected: surface, bgSearchResult: mix(accent, surface, 0.14),
    borderColor: mix(border, surface, 0.7), horizontalBorderColor: mix(border, surface, 0.7), headerBottomBorderColor: border, drilldownBorder: border,
    linkColor: accent, fontFamily: v('font'), baseFontStyle: '13px', headerFontStyle: '600 12px', markerFontStyle: '11px', editorFontSize: '13px',
    cellHorizontalPadding: 10, headerIconSize: 16,
  };
  return { theme, pending: mix(v('warning'), surface, 0.12), error: mix(v('danger'), surface, 0.16) };
}

/** Rebuilt when the theme changes (Options, or the system's light/dark when the theme follows it). */
export function usePalette() {
  const [palette, setPalette] = useState(readPalette);
  useEffect(() => {
    const update = () => setPalette(readPalette());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', update);
    return () => { observer.disconnect(); media.removeEventListener('change', update); };
  }, []);
  return palette;
}

/** A cell editor is open (Glide's overlay; one in the window at a time, in the tab shown). */
export const cellEditorOpen = (): boolean => document.querySelector('#portal .gdg-clip-region') !== null;
/** A click on a cell (onCellClicked). Glide does nothing on a click on its current cell: it swallows the mouse press and focuses
 *  nothing, so a grid that has not the focus (a subform's, whose first cell is current from the start; a datasheet left for the
 *  ribbon) would not get it and the keys would go on where they were. The grid takes it, as on any other cell; an editor that this
 *  click opens takes it afterwards. */
export function focusClickedGrid(wrap: HTMLElement | null, editor: { focus(): void } | null): void {
  if (wrap && !wrap.contains(document.activeElement) && !cellEditorOpen()) editor?.focus();
}
/** An open cell editor keeps its text until it closes: a click outside closes it and keeps the text (Glide), so does this. */
export function flushCellEditor(): void {
  if (cellEditorOpen()) document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
}

/** Brings a row into view. ponytail: Glide's scrollTo overshoots to the end for far rows (6.0.3), so its scroller (internal
 *  class name) is moved directly, vertically only. */
export function scrollGridToRow(wrap: HTMLElement | null, row: number, rowHeight = ROW_HEIGHT): void {
  const sc = wrap?.querySelector<HTMLElement>('.dvn-scroller');
  if (!sc) return;
  const top = row * rowHeight, view = sc.clientHeight - HEADER_HEIGHT;
  if (top < sc.scrollTop) sc.scrollTop = top;
  else if (top + rowHeight > sc.scrollTop + view) sc.scrollTop = top + rowHeight - view;
}

/** Page Up / Page Down: the same whole-page step both ways (Glide's depends on the partly shown row, so the Page Up that follows a Page Down
 *  did not come back to where the Page Down started), clamped to the `rows` of the grid. */
export function pageTarget(wrap: HTMLElement | null, row: number, dir: 1 | -1, rows: number, rowHeight = ROW_HEIGHT): number {
  const sc = wrap?.querySelector<HTMLElement>('.dvn-scroller');
  const step = Math.max(1, (sc ? Math.floor((sc.clientHeight - HEADER_HEIGHT) / rowHeight) : 10) - 1);
  return Math.max(0, Math.min(rows - 1, row + dir * step));
}

export interface EditKeysEnv {
  cellAt(item: Item): GridCell; selected(): GridSelection['current'];
  cols(): number; rows(): number;            // rows: the new record's row included when it can be added
  moveTo(item: Item): void;                  // the grid's own selection path (a row change saves the row first)
  pastEnd?(dir: 1 | -1): boolean;            // FormDatasheet in a subform: onTabOut
  listAt?(item: Item): boolean;              // the cell has a list (a list column, the check list of a multivalued one): Alt+Down opens it, as F2 does
  newlineAt?(item: Item): boolean;           // Ctrl+Enter makes a new line in this cell (Short Text and Long Text); any other cell: the key does nothing
  focus?(): void;                            // gives the focus to the selected cell (Glide's DataEditorRef.focus)
  busy?(): boolean;                          // a row is being saved: the cells are read-only, the keys typed meanwhile are kept (the returned `release` sends them)
}
let owner: HTMLElement | null = null; // the grid that had the focus or a click last: its editor's keys are its own (#portal is shared)

/** Access's keys in a Glide grid (O2 R3–R9): Enter, Tab, F2, Left / Right and, with « Début / Fin du champ », typing on the
 *  selected cell; through editKey / nextCell. Glide's selected cell is navigation mode, its open editor edit mode. Not taken:
 *  keys while an IME composes, the lookup editor's but plain Enter and Tab (F2 and its list's), Up / Down (Glide's records), Space (opens the editor). Typing
 *  with « Champ entier » is Glide's; « é » and the like open the editor through openEditorWith (Glide's types ASCII only). */
export function useEditKeys(wrap: RefObject<HTMLElement>, env: RefObject<EditKeysEnv>): void {
  // What the grid is waiting for is state, read by the typing gate (typing-gate.ts) at every frame: nothing here waits by itself. The gate holds
  // every key and click while `ready` says no, and plays them in order, in the editor that is really there, when it says yes.
  /** The focus is due on the selected cell (or on this one) after a click, a move or the opening of the tab: Glide gives it a few frames later. */
  const expect = useRef<{ cell: Item | null; clicks?: boolean; closing?: boolean; was?: string } | null>({ cell: null });   // `clicks`: a click waits for it too (Glide is closing an editor or moving: it ignores a press meanwhile)
  /** An editor a typed key is opening: its first character is not in it yet. */
  const opening = useRef(false);
  const wasVisible = useRef(false);
  const stayed = useRef(0);
  const offCell = useRef(0);
  const bodySince = useRef(0);
  const dbg = useRef('');
  const seen = useRef<object | null>(null);   // the expectation `stayed` and `offCell` count for: a new one starts from nothing (a finished chain of an earlier one must not pass it)
  const hadModal = useRef(false);
  const hadBackstage = useRef(false);
  /** An open editor is being committed before the move a key asked for. */
  const committing = useRef(false);
  /** Nothing has the focus (a page or a tab came and went over this grid, which was never unmounted): the grid that had it last takes it back, as Access gives it back to where it was. */
  const takeFocus = (): boolean => {
    const x = document.activeElement, w = wrap.current;
    if (!w || w.offsetParent === null || owner !== w || (x && x !== document.body) || cellEditorOpen() || !env.current?.focus) return false;
    env.current.focus(); return true;
  };
  const ready = (click = false): boolean => {
    const w = wrap.current;
    const visible = !!w && w.offsetParent !== null;
    if (!visible) { wasVisible.current = false; return true; }   // a grid that is not shown never holds keys
    if (!wasVisible.current) { wasVisible.current = true; expect.current = { cell: null }; if (takeFocus()) expect.current = null; }   // its tab has just opened: the grid takes the focus
    if (document.querySelector('[aria-modal="true"]')) { hadModal.current = true; if (document.querySelector('[data-testid="backstage"]')) hadBackstage.current = true; return true; }
    if (hadModal.current) {
      hadModal.current = false;
      if (hadBackstage.current) { hadBackstage.current = false; expect.current = null; takeFocus(); }   // the File page closed: no editor of Glide's is closing, nothing gives the focus back: the grid takes it
      else expect.current = { cell: null, clicks: true, closing: true };
    }   // a box has just closed (a refused mask): Glide closes its editor and takes the focus back, ignoring a press meanwhile
    const why = (t: string): false => { (window as unknown as { __bcWhy?: string }).__bcWhy = t; return false; };
    if (env.current?.busy?.() || committing.current) return why('busy ' + env.current?.busy?.() + ' commit ' + committing.current);   // a row is being saved or reached, an editor committed
    const a = document.activeElement, o = openEntry();
    if (opening.current) {
      if (o && a === o && o.value !== '' && (o.selectionStart ?? 0) > 0) opening.current = false;
      else if (!o && !(a instanceof Element && w.contains(a) && a.closest('[data-testid="data-grid-canvas"]'))) opening.current = false;   // no editor and the focus is not on a cell: none is coming
      else if (a && a !== document.body && a !== o && !w.contains(a) && !(o && o.contains(a))) opening.current = false;   // the focus went elsewhere: not this grid's
      else return why('opening o=' + !!o + ' a=' + (a as HTMLElement | null)?.tagName + (a as HTMLElement | null)?.id);
    }
    const e = click && !expect.current?.clicks ? null : expect.current;   // a click is what gives the grid its focus: it never waits for it
    if (e) {
      if (seen.current !== e) { seen.current = e; stayed.current = 0; offCell.current = 0; bodySince.current = 0; }
      if (cellEditorOpen() && !e.closing) { expect.current = null; return true; }
      if (a && a !== document.body && !(w.contains(a) && a.closest('[data-testid="data-grid-canvas"]')) && !(e.closing && a.closest('#portal .gdg-clip-region'))) { expect.current = null; return true; }   // a field, a box or the ribbon has it: its own keys
      // Glide gives the cell the focus, takes it for a frame and gives it back: it counts once it has stayed through two frames
      const onCell = (): boolean => {
        const x = document.activeElement, c = e.cell ?? env.current?.selected()?.cell;
        return !!x && w.contains(x) && x.closest('[data-testid="data-grid-canvas"]') !== null && (!c || x.getAttribute('data-testid') === `glide-cell-${c[0] + 1}-${c[1]}`);
      };
      if (!onCell()) {
        stayed.current = 0;
        // Glide left the focus on a cell that is not the selected one (it ignored a press while closing an editor): it will not move by itself, the keys go by the selection
        const x = document.activeElement;
        if (x instanceof Element && w.contains(x) && x.closest('[data-testid="data-grid-canvas"]')) {
          bodySince.current = 0;
          if (!offCell.current) offCell.current = performance.now();
          else if (performance.now() - offCell.current > (e.was !== undefined && JSON.stringify(env.current?.selected()?.cell ?? null) === e.was ? 700 : 150)) {   // (the selection still where the press found it: the press may be being handled on a loaded machine, so it gets longer; a press on the selected cell moves nothing and Glide leaves the focus on its canvas: the 2 s bound was reached)
             offCell.current = 0; expect.current = null; return true; }
        } else {
          offCell.current = 0;
          // nobody has the focus (the user clicked elsewhere before the grid took it, a box closed, a replayed click landed on nothing), or an editor that was to close stays open
          // with the focus (an Escape it did not take): the cell is not coming. After 400 ms none is: the held gestures go on at once, not after the 2 s bound
          if (!a || a === document.body || (e.closing && a.closest('#portal'))) {
            if (!bodySince.current) bodySince.current = performance.now();
            else if (performance.now() - bodySince.current > 400) {
              bodySince.current = 0; expect.current = null;
              // a cell was expected (a move, a click on a cell): the grid takes the focus itself, so the held keys go to the selected cell and are never lost on the page
              if (e.cell !== null && (!a || a === document.body)) w.querySelector<HTMLElement>('[data-testid="data-grid-canvas"]')?.focus();
              return true; }
          } else bodySince.current = 0;
        }
        return why('expect ' + JSON.stringify(e.cell) + ' a=' + (a as HTMLElement | null)?.getAttribute('data-testid') + ' tag=' + (a as HTMLElement | null)?.tagName + ' clicks=' + !!e.clicks + ' closing=' + !!e.closing + ' was=' + e.was + ' sel=' + JSON.stringify(env.current?.selected()?.cell)); }
      if (stayed.current >= 2) { expect.current = null; stayed.current = 0; return true; }
      if (stayed.current === 0) {
        stayed.current = 1;
        // after an editor closed Glide ignores a press for a while longer: the cell has to hold the focus for ten frames
        let n = e.clicks ? 10 : 2;
        const step = () => { if (seen.current !== e) { dbg.current = 'seen'; return; } if (!onCell()) { dbg.current = 'off'; stayed.current = 0; return; } if (--n > 0) { dbg.current = 'n' + n; nextFrame(step); } else { dbg.current = 'done'; stayed.current = 2; } };
        nextFrame(step);
      }
      return why('settling st=' + stayed.current + ' step=' + dbg.current + ' a=' + (a as HTMLElement | null)?.getAttribute('data-testid') + ' sel=' + JSON.stringify(env.current?.selected()?.cell) + ' e=' + JSON.stringify(e.cell) + (e.clicks ? ' clicks' : '') + (e.closing ? ' closing' : ''));
    }
    return true;
  };
  useEffect(() => registerGrid(ready, (t) => !t || t === document.body || t === document.documentElement || !!wrap.current?.contains(t) || !!t.closest('#portal'), () => !!env.current?.busy?.()), []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // the File page closes: the focus comes back to the cell now, not at the next gesture
    let shown = false;
    const look = () => {
      const now = !!document.querySelector('[data-testid="backstage"]');
      if (shown && !now) { hadBackstage.current = false; hadModal.current = false; expect.current = null; requestAnimationFrame(() => { takeFocus(); }); }
      shown = now;
    };
    const mo = new MutationObserver(look);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // a click too: a click on the selected cell opens its editor, the focus going straight to it
    const onFocus = (e: Event) => { if (wrap.current?.contains(e.target as Node)) owner = wrap.current; };
    const onPress = (e: Event) => {
      // a press elsewhere (the pane, a ribbon box) is the user's own choice of focus: what this grid waited for (its tab has just opened) is not coming
      if (!wrap.current?.contains(e.target as Node)) { if (e.isTrusted && !(e.target instanceof Element && e.target.closest('#portal')) && expect.current && !expect.current.closing) expect.current = null; return; }
      owner = wrap.current;
      // the grid takes the focus on the cell the press selects; a press that selects nothing (a column header dragged, a menu) gives it none: after four frames with
      // the selection where it was and no cell focused, nothing is coming
      const was = JSON.stringify(env.current?.selected()?.cell ?? null);
      expect.current = { cell: null, was };
      let n = 0;
      const tick = () => {
        if (!expect.current) return;
        if (++n < 4) { nextFrame(tick); return; }
        const x = document.activeElement;
        if (JSON.stringify(env.current?.selected()?.cell ?? null) === was && !(x instanceof Element && x.closest('[data-testid="data-grid-canvas"]'))) expect.current = null;
      };
      nextFrame(tick);
    };
    const onKey = (e: KeyboardEvent) => {
      const w = wrap.current, g = env.current, target = e.target;
      if (e.key === 'Escape' && (e.isTrusted || gateKeys.has(e)) && w?.offsetParent && (e.target === document.body || (e.target instanceof Element && (w.contains(e.target) || e.target.closest('#portal'))))) expect.current = { cell: null, clicks: true, closing: true };   // Glide closes its editor (Escape is its own) and gives the cell the focus back a few frames later
      // untrusted: our own synthetic keys (openEditorWith, editCellFrom, the commit fix's), and those the typing gate plays back in their turn
      if (!(e.isTrusted || gateKeys.has(e)) || e.defaultPrevented || e.isComposing || e.keyCode === 229 || !w || !g || !(target instanceof Element)) return;
      const stray = owner === w && w.contains(target) && target.closest('[data-testid="data-grid-canvas"]') ? openEntry() : null;
      const t: Element = stray ?? target;
      if (stray) {
        stray.focus();
        if (!isDrivenEntry(t, e)) { typeInto(e); return; }
      }
      const editing = owner === w && isDrivenEntry(t, e);
      if (!editing && !(w.contains(t) && t.closest('[data-testid="data-grid-canvas"]'))) return;
      const sel = g.selected();
      if (!sel) return;
      const at = sel.cell;
      const cell = g.cellAt(at);
      const text = cell.kind === GridCellKind.Text && !cell.readonly ? cell.data : null;
      const entry = editing ? (t as HTMLInputElement | HTMLTextAreaElement) : null;
      if (!editing && e.key === 'ArrowDown' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && g.listAt?.([at[0], at[1]])) {   // Access: Alt+Down opens the list
        e.preventDefault(); e.stopImmediatePropagation(); editCellFrom(t, 'end'); return;
      }
      // Access: Ctrl+Enter is a new line in a text being edited (Enter would save it and move; Shift+Enter saves the record, useRecordKeys)
      if (entry instanceof HTMLTextAreaElement && e.key === 'Enter' && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (g.newlineAt?.([at[0], at[1]])) document.execCommand('insertText', false, '\n');   // a number, a date, a list...: Access beeps, the editor stays as it is
        return;
      }
      const s = currentSettings();
      const m: EditMove = e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey ? { to: 'field', dir: e.shiftKey ? -1 : 1, stopAtEnds: false } // Access's Tab wraps
        : editKey({
          key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, composing: false,
          caret: entry ? { start: entry.selectionStart ?? 0, end: entry.selectionEnd ?? 0, length: entry.value.length }
            : text === null ? null : { start: 0, end: text.length, length: text.length },
          editing, grid: true, continuous: false, multiline: false, newLine: false,
        }, s);
      if (m.to === 'pass') {
        if (stray) typeInto(e);
        if (editing || text === null) return;
        // Alt alone is a shortcut, never typing (Glide would open the editor with the letter, whatever the mode); AltGr is Ctrl+Alt
        if (e.key.length === 1 && e.altKey && !e.ctrlKey) { e.stopImmediatePropagation(); return; }
        const typed = e.key.length === 1 && e.key !== ' ' && !e.metaKey && e.ctrlKey === e.altKey;
        if (s.enterFieldBehavior !== 'selectAll' && text !== '' && (typed || ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
          && sel.range.width * sel.range.height === 1))) { // a range: Glide's onDelete clears it
          e.preventDefault();
          e.stopImmediatePropagation();
          editCellFrom(t, s.enterFieldBehavior, e.key);
          if (typed) opening.current = true;
        } else if (isNonAsciiChar(e)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          openEditorWith(t, e.key);
          opening.current = true;
        } else if (typed) opening.current = true;   // Glide opens its editor on this key: the next ones wait for it (the gate reads `ready`)
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (m.to === 'caret') { if (editing || text !== null || g.listAt?.([at[0], at[1]])) editCellFrom(t, m.at); return; } // a Yes/No cell: F2 does nothing; a list opens even read-only (its boxes are then off)
      const move = (): void => {
        if (m.to === 'field') {
          const n = nextCell([at[0], at[1]], m.dir, g.cols(), g.rows(), m.stopAtEnds);
          if (n) { expect.current = { cell: n, clicks: true }; g.moveTo(n); } else if (!m.stopAtEnds) g.pastEnd?.(m.dir);
        } else if (m.to === 'record') {
          const row = at[1] + m.dir;
          if (row >= 0 && row < g.rows()) { expect.current = { cell: [at[0], row], clicks: true }; g.moveTo([at[0], row]); }
        }
      };
      // an open editor: its text goes to the cell first; the keys typed before this one have all been played (the gate plays them in order)
      // (its commit is Glide's, a task later: the move follows it, and the gate holds what is typed meanwhile)
      if (editing) { committing.current = true; setTimeout(() => { committing.current = false; if (cellEditorOpen()) flushCellEditor(); move(); }, 0); } else move();
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('keydown', onKey, true);
      if (owner === wrap.current) owner = null;
    };
  }, []);
}

/** Access's record keys (record-keys.ts) on a Glide grid: `act` gets the action and whether a cell editor is open; true: taken. F8 (extend mode) is
 *  the grid's own: until Esc or F8 again the arrows extend the selection, as with Shift. */
export function useRecordKeys(wrap: RefObject<HTMLElement>, act: (a: RecordKeyAction, e: KeyboardEvent, editing: boolean) => boolean): void {
  const actRef = useRef(act);
  actRef.current = act;
  const extending = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const w = wrap.current, t = e.target;
      if (!w || !(t instanceof Element) || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const inGrid = w.contains(t) && t.closest('[data-testid="data-grid-canvas"]') !== null;
      const editing = owner === w && t.closest('#portal .gdg-clip-region') !== null;
      if (!inGrid && !editing) { extending.current = false; return; }
      const take = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (extending.current && inGrid) {
        if (e.key === 'Escape') { extending.current = false; take(); return; }
        if (e.key.startsWith('Arrow') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
          take();
          t.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, shiftKey: true, bubbles: true, cancelable: true }));
          return;
        }
      }
      const a = recordKey(e);
      if (!a) return;
      if (a === 'extend') { if (inGrid) { extending.current = !extending.current; take(); } return; }
      if (actRef.current(a, e, editing)) take();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
}

/** A character, Backspace or Delete applied to the focused entry as typed there (execCommand, as editCellFrom); other keys left. */
function typeInto(e: KeyboardEvent): void {
  const ch = e.key.length === 1 && !e.metaKey && e.ctrlKey === e.altKey; // AltGr is Ctrl+Alt
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (!ch && !(plain && (e.key === 'Backspace' || e.key === 'Delete'))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  document.execCommand(ch ? 'insertText' : e.key === 'Backspace' ? 'delete' : 'forwardDelete', false, ch ? e.key : undefined);
}

/** Column widths the user dragged, by column id (others: their default), and Glide's onColumnResize. */
export function useColumnWidths(): [Record<string, number>, (c: GridColumn, w: number) => void] {
  const [widths, setWidths] = useState<Record<string, number>>({});
  return [widths, (c, w) => { const id = c.id; if (id !== undefined) setWidths((x) => ({ ...x, [id]: w })); }];
}

/** The modified row's selector shows a pencil, drawn over the canvas where Glide draws the row number (null: none). */
export function useRowPencil(editor: RefObject<DataEditorRef>, wrap: RefObject<HTMLElement>, row: number | null) {
  const [pencil, setPencil] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const box = wrap.current?.getBoundingClientRect();
    const b = row !== null && box ? editor.current?.getBounds(-1, row) : undefined;
    const next = box && b && b.y >= box.top + HEADER_HEIGHT - 1 && b.y + b.height <= box.bottom + 1
      ? { left: b.x - box.left, top: b.y - box.top, width: b.width, height: b.height } : null;
    setPencil((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
  });
  return pencil;
}

export function RowPencil({ at, background, title }: { at: { left: number; top: number; width: number; height: number }; background: string; title: string }) {
  return (
    <div className="ds-pencil" style={{ ...at, background }} title={title} data-testid="grid-pencil">
      <Pencil className="ic ic-sm" aria-hidden />
    </div>
  );
}
