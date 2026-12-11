// ONE queue of the user's input, as in Access. While the events of a form run (or the Python veil is up) every gesture waits: keys,
// shortcuts (Ctrl+S, Ctrl+A, Ctrl+Z), text that comes without a key (a pasted text, an emoji, a dead key), clicks (a control, New, a ribbon
// command, the close cross of a tab). They go back, one after the other, when the events have ended, each once what the one before raised is
// over, and act on what is then there: the key on the control that has the focus, the click on the control it was made on (at the same place
// in it, if the layout has moved meanwhile). Nothing acts on a half-typed value. A handler that never ends is stopped with Ctrl+Pause or the
// veil's button; the gestures that wait then go on.
//
// Not held: Ctrl+Pause, what is made in a message box or a dialog or on the veil (the user is answering it), a key of an IME composition
// (the browser cannot hold it), Ctrl+V's key (its paste event is the gesture), the wheel, and the closing of the application itself.
import { api } from '../bridge';
import { flashStatus } from '../shell/StatusBar';
import { pythonHost } from '../python/python-host';
import { eventsOccupied, movesBusy } from './form-events';
import { exportBlocking, onExportBlocking } from '../exchange/job-gate';
import { cancelShown } from '../exchange/jobs-store';
import { countGestures, focusPlanned, nextFrame } from './gesture';

type Mods = { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean };
type Held =
  | { t: 'key'; type: 'keydown' | 'keyup'; init: KeyboardEventInit & { keyCode: number }; target: Element | null }
  | { t: 'mouse'; target: Element | null; scope: Element | null; dx: number; dy: number; x: number; y: number; button: number; detail: number } & Mods
  | { t: 'text'; data: string; target: Element | null; moves: number; settled: boolean }
  | { t: 'paste'; data: string; target: Element | null; moves: number; settled: boolean };
const held: Held[] = [];
/** The focus moves that no replay made (a fill, a script, the user's own, a click that was not held), counted; and the count when the last gesture was held. A handler's moves (SetFocus while events or Python run) and a replay's own moves (a click that gives a box the focus, a frame later) are not counted. */
let focusMoves = 0, lastHeldMoves = 0, replaying = false;
let forced: Element | null = null;   // the box a replayed text gave the focus: while it still has it, the next text of a box that was filled after it is not taken for type-ahead
if (typeof window !== 'undefined') window.addEventListener('focusin', () => { if (!replaying && !closed()) focusMoves++; }, true);   // a handler's SetFocus is not counted: the text typed meanwhile follows the focus, as Access's type-ahead
const hold = (h: Held): void => { lastHeldMoves = focusMoves; held.push(h); };
let pumping = false;
let passing = false;       // a mouse press that was not held: its release and click are not either
let swallowing = false;    // a mouse press that was held: its release and click are part of it
let escForJob = false;     // an Esc went to a job: the repeats of that hold go nowhere else
let ownText = false;       // a printable key let through: its text comes next, it is not a separate gesture

const closed = (): boolean => eventsOccupied() || pythonHost().busy();
// A job that takes the window (export, copy, Compact, Split) comes first: what waited here, typed or clicked before it, is dropped, never played into the window afterwards.
onExportBlocking((on) => { if (on) held.length = 0; });
/** The keys the gate plays back: a grid's own key handlers accept them (they are not trusted events). */
export const gateKeys = new WeakSet<Event>();
/** A datasheet grid says whether it can take a gesture now (no row being saved, its editor opened by a key has its first character, the focus is where Glide puts it
 *  after a click, a move, the opening of its tab). Glide gives no event for these: it is read at every frame, never waited for by a fixed delay. */
const grids = new Map<(click: boolean) => boolean, { owns: (t: Element | null) => boolean; saving: () => boolean }>();
/** `ready(true)`: for a click (which gives the grid its focus: only a row being saved or an editor being committed holds it); `ready(false)`: for a key. */
/** `owns(target)`: the gesture goes to this grid (its canvas, its editor, or no box at all): a gesture made in a dialog, the pane's search or a ribbon box is not held for it. */
export function registerGrid(ready: (click: boolean) => boolean, owns: (t: Element | null) => boolean, saving: () => boolean = () => false): () => void { grids.set(ready, { owns, saving }); return () => { grids.delete(ready); }; }
let stuckSince = 0, lastBusy = 0, savingTold = false;
const valveSeen = new Set<number>(), valveLog: string[] = [];
/** Some grid is not ready. A bound of 2 s guards against a state that never comes (the grid then takes the gestures as they are). */
const gridsBusy = (click = false, target: Element | null = null): boolean => {
  let busy = false, saving = false;
  for (const [g, o] of grids) if (o.owns(target) && !g(click)) { busy = true; if (o.saving()) saving = true; }
  if (!busy) { savingTold = false; stuckSince = 0; return false; }   // a grid that is ready ends the wait: the next one is a new one (the bound counts one state, never a chain of short waits)
  // A row save lasts as long as it lasts: what is typed meanwhile would go into the wrong record. The bound is only for states that never come.
  if (saving) { if (!savingTold) { savingTold = true; flashStatus('form.savingWait'); } stuckSince = 0; return true; }
  const now = performance.now();
  if (!stuckSince || now - lastBusy > 300) stuckSince = now;   // a new wait: it is the same one while the grids are asked within 300 ms of each other
  lastBusy = now;
  const held = now - stuckSince < 2000;
  if (!held && !valveSeen.has(stuckSince)) { valveSeen.add(stuckSince); valveLog.push(String((window as unknown as { __bcWhy?: string }).__bcWhy ?? '?') + ' | ' + log.slice(-14).join(' // ')); }   // test build: each expiry of the bound is counted and told (e2e's end of spec fails on it)
  return held;
};
/** A box that takes over its own typing (a masked editor) cancels beforeinput; execCommand's own beforeinput cannot be cancelled, so the box is asked first. */
const refused = (inputType: string, data: string | null): boolean => {
  const el = document.activeElement;
  if (!el) return false;
  const ev = new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true, composed: true });
  el.dispatchEvent(ev);
  return ev.defaultPrevented;
};
const insertText = (text: string): void => { if (!refused('insertText', text)) document.execCommand('insertText', false, text); };
const answering = (): boolean => !!document.querySelector('[aria-modal="true"]:not(.modal-tab-panel)');
const initOf = (e: KeyboardEvent): Extract<Held, { t: 'key' }>['init'] => ({
  key: e.key, code: e.code, keyCode: e.keyCode, which: e.which, location: e.location, repeat: e.repeat,
  shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true, composed: true,
} as Extract<Held, { t: 'key' }>['init']);
/** The veil's own box (its Interrupt button) is answered at once; the rest of the veil is only a cover over the window: a click on it is a click on what is under it, held like any other. */
const inVeil = (e: Event): boolean => e.target instanceof Element && !!e.target.closest('.python-veil-box');
const isCover = (t: EventTarget | null): boolean => t instanceof Element && t.classList.contains('python-veil');
/** The control a press was made on. Under the veil's cover the window is inert and nothing can be hit: the press is played on what is at its point when its turn comes. */
const pressTarget = (e: MouseEvent): Element | null => isCover(e.target) ? null : e.target instanceof Element ? e.target : null;
/** The element at a point, the veil's cover and box left out (a veil may not have left the page yet). */
const underVeil = (x: number, y: number): Element | null => document.elementsFromPoint(x, y).find((n) => !n.closest('.python-veil')) ?? null;
/** The window of a form (a document, a floating or pop-up form, a dialog form) an element is in: the only place a held click may be played by its point. Never the
 *  ribbon, the banners (Enable Content), the navigation pane, the status bar or a dialog of the shell. */
const formScope = (el: Element | null): Element | null => el?.closest('.doc, .owin, .form-dialog') ?? null;
/** True when this gesture of the user has to wait. */
const inJobLine = (e: Event): boolean => e.target instanceof Element && e.target.closest('.export-jobs') !== null;
const waits = (e: Event, move = false, click = false): boolean => e.isTrusted && !inJobLine(e) && (held.length > 0 || closed() || gridsBusy(click, e.target instanceof Element ? e.target : null) || focusPlanned() || (move && movesBusy())) && !answering() && !inVeil(e);

function onKeyDown(e: KeyboardEvent): void {
  if (!e.isTrusted || e.isComposing || e.keyCode === 229) { ownText = false; return; }
  if (e.key === 'Pause') return;
  if (e.key === 'Escape') {
    // Esc is for the job the status bar names: what waits behind it (a record's save behind a slow query) must not hold it. The rest of that hold, once the job is told to stop, is the job's too: never replayed into the form.
    if (cancelShown()) { escForJob = true; note('pass Escape (a job to cancel)'); return; }
    if (escForJob && e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (!e.repeat) escForJob = false;
  }
  const mod = (e.ctrlKey || e.metaKey) && !e.getModifierState('AltGraph');
  if (mod && e.key.toLowerCase() === 'v' && e.target instanceof HTMLElement && (isText(e.target) || e.target.isContentEditable)) return;   // a box: its paste event is the gesture (held below)
  if (!waits(e, true)) { note('pass ' + e.key); ownText = e.key.length === 1 && !mod && !e.altKey; return; }
  e.preventDefault();
  e.stopImmediatePropagation();
  countGestures(-1);
  note('hold ' + e.key + ' (' + held.length + ')');
  hold({ t: 'key', type: 'keydown', init: initOf(e), target: e.target instanceof Element ? e.target : null });
  void pump();
}
function onKeyUp(e: KeyboardEvent): void {
  if (!e.isTrusted || !held.some((h) => h.t === 'key' && h.type === 'keydown' && h.init.code === e.code)) return;   // the key's keydown waits: its keyup comes after it
  e.stopImmediatePropagation();
  hold({ t: 'key', type: 'keyup', init: initOf(e), target: e.target instanceof Element ? e.target : null });
}
/** A text typed while something waits: its box is the one named by the event only when the focus has moved since the last held gesture (a fill into another box: the text was typed there); otherwise the held gesture (a click, a Tab) has not moved the focus yet and the text takes the focus as it is when its turn comes, unless something else moves the focus meanwhile. */
const typed = (e: Event, data: string, t: 'text' | 'paste'): void => {
  const target = e.target instanceof Element ? e.target : null, prev = held[held.length - 1];
  if ((prev?.t === 'text' || prev?.t === 'paste') && prev.target !== target) prev.settled = true;   // a text typed in another box right after it: the focus was moved (a fill, a script) and that text was typed where it says, whatever moved the focus
  hold({ t, data, target, moves: focusMoves, settled: held.length > 0 && lastHeldMoves < focusMoves });
};
/** Text that comes with no key of its own (an emoji, a dead key's letter): held like a key. */
function onBeforeInput(e: InputEvent): void {
  note('beforeinput ' + e.inputType + ' ' + e.data + ' own=' + ownText + ' comp=' + e.isComposing + ' trusted=' + e.isTrusted);
  if (!e.isTrusted || e.isComposing || e.inputType !== 'insertText' || !e.data) return;
  if (ownText) { ownText = false; return; }
  if (!waits(e, true)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  typed(e, e.data, 'text');
  void pump();
}
function onPaste(e: ClipboardEvent): void {
  if (!waits(e, true) || (e.target instanceof Element && e.target.closest('[data-testid="data-grid-canvas"], #portal'))) return;   // a grid, or the editor of one, reads the clipboard itself (a block of cells, its formats)
  e.preventDefault();
  e.stopImmediatePropagation();
  typed(e, e.clipboardData?.getData('text/plain') ?? '', 'paste');
  void pump();
}
let lastPress = { at: 0, target: null as EventTarget | null };
function onMouse(e: MouseEvent): void {
  if (!e.isTrusted) return;
  if (e.type === 'pointerdown') {   // a new press: held when anything waits (taken here, not at the mouse press: a disabled button gets no mouse events, and may be enabled by the time its turn comes)
    swallowing = passing = false;
    if (!waits(e, true, true)) { passing = true; note('pass pointerdown ' + ((e.target as HTMLElement).getAttribute('data-testid') ?? (e.target as HTMLElement).tagName)); return; }
    swallowing = true;
    countGestures(-1);
    if (e.target instanceof Element) {
      const at = pressTarget(e), r = at?.getBoundingClientRect();
      const double = e.timeStamp - lastPress.at < 400 && at !== null && lastPress.target === at;
      lastPress = { at: e.timeStamp, target: at };
      note('hold pointerdown (' + held.length + ')');
      hold({ t: 'mouse', target: at, scope: formScope(at), dx: r ? e.clientX - r.left : 0, dy: r ? e.clientY - r.top : 0, x: e.clientX, y: e.clientY, button: e.button, detail: double ? 2 : 1,
        shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey });
      void pump();
    }
  } else if (e.type === 'mousedown') {
    if (passing || !swallowing) return;
    countGestures(-1);
  } else if (!((swallowing && !(e.type === 'click' && e.detail === 0)) || (!passing && waits(e, true, true)))) return;   // the release, the click, the double click, the context menu of a held press (a click with no count is a key's: Enter on a button, it is not part of the press, which may be held from long before)
  e.preventDefault();   // (the press is recorded at its pointerdown: nothing of it, the focus change included, happens before its turn)
  e.stopImmediatePropagation();
}

const MOUSE_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu', 'auxclick'] as const;
/** The listeners are put on the window when this module loads (main.tsx imports it first): they come before every other listener of the window in the capture phase,
 *  the shortcuts' included (Ctrl+S would otherwise act at once, before the keys that wait). */
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', onKeyDown, true); window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('beforeinput', onBeforeInput, true); window.addEventListener('paste', onPaste, true);
  for (const t of MOUSE_EVENTS) window.addEventListener(t, onMouse as EventListener, true);
}
/** A form is shown: nothing to install (kept for its callers); what waits is dropped when the last one goes. */
let forms = 0;
export function installTypingGate(): () => void {
  forms++;
  // the last form is gone: the keys and text that waited for it are dropped; a click that waited (the ribbon, the pane, another tab) is still the user's and is played
  return () => { if (--forms === 0) for (let i = held.length - 1; i >= 0; i--) { const h = held[i]!; if (h.t !== 'mouse' || !h.target?.isConnected) held.splice(i, 1); } };
}

/** The keys and text that wait are dropped (a move the user asked for was refused: Access's message box is in front, the keys go nowhere, not into another box); the clicks stay. Returns how many. */
export function dropTypedKeys(): number {
  const n = held.filter((h) => h.t !== 'mouse').length;
  for (let i = held.length - 1; i >= 0; i--) if (held[i]!.t !== 'mouse') held.splice(i, 1);
  return n;
}

// A run stopped by the user (Ctrl+Break, the veil's button): what was made while it ran is dropped and said, never played afterwards into another state.
if (typeof window !== 'undefined') pythonHost().onInterrupt(() => { if (held.length) { held.length = 0; flashStatus('form.typeAheadDropped'); } });

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const frame = () => new Promise<void>((r) => nextFrame(() => r()));

async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    while (held.length) {
      while (closed() || exportBlocking() || movesBusy() || gridsBusy(held[0]?.t === 'mouse', held[0]?.target ?? null) || focusPlanned() || answering()) await wait(3);
      await frame();   // the window is given its focus back (the veil's end) before the gesture
      if (closed() || movesBusy() || gridsBusy(held[0]?.t === 'mouse', held[0]?.target ?? null) || focusPlanned() || answering()) continue;
      const h = held.shift()!;
      replaying = true;
      try {
      await replay(h);
      // what a click, Enter, Tab or Escape plans for a frame later (the focus given back to a box) is done before the next gesture acts
      if (h.t === 'mouse' || (h.t === 'key' && h.type === 'keydown' && h.init.key !== undefined && h.init.key.length > 1)) { await frame(); await frame(); }
      } finally { replaying = false; }
    }
  } finally { pumping = false; forced = null; }   // the queue is empty: a later text follows the focus again
}

const TEXT_INPUTS = new Set(['text', 'search', 'url', 'tel', 'email', 'password', '']);
const isText = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type));
const FOCUSABLE = 'input, textarea, select, button, [tabindex], [contenteditable="true"]';

/** The control that has the focus, or the one the gesture was made in when the focus is nowhere (a box has just closed): given it back. */
function focused(h: Held): Element {
  const a = document.activeElement;
  const target = a && a !== document.body ? a : h.target?.isConnected ? h.target : document.body;
  if (target !== a && target instanceof HTMLElement && target !== document.body) target.focus();
  return target;
}

/** The box last given the focus, while only buttons have had it since: where text without a key goes when a button has the focus. */
let lastEditable: HTMLElement | null = null;
if (typeof window !== 'undefined') window.addEventListener('focusin', (e) => { const el = e.target; if (!(el instanceof HTMLElement)) return; if (isText(el) || el.isContentEditable) lastEditable = el; else if (!(el instanceof HTMLButtonElement)) lastEditable = null; }, true);   // a button keeps the selection of the box it came from; a check box, an option button, a list take it
const log: string[] = [];   // test hook: what the gate did, in order
function note(what: string): void { if (log.length > 600) log.splice(0, 200); log.push(Math.round(performance.now()) + ' ' + what + ' [' + (document.activeElement?.id ?? '') + ':' + ((document.activeElement as HTMLInputElement | null)?.value ?? '') + '@' + ((document.activeElement as HTMLInputElement | null)?.selectionStart ?? '') + ']'); }
async function replay(h: Held): Promise<void> {
  note('replay ' + (h.t === 'key' ? h.type + ' ' + h.init.key : h.t === 'mouse' ? 'click ' + h.button : h.t + ' ' + h.data));
  if (h.t === 'mouse' || (h.t === 'key' && h.type === 'keydown')) countGestures(1);   // it acts now
  if (h.t === 'text' || h.t === 'paste') {
    // text without a key goes where the browser put it: into the box that holds the selection (h.target), even when a button has the focus
    const a = document.activeElement;
    const own = h.target instanceof HTMLElement && h.target.isConnected && (isText(h.target) || h.target.isContentEditable) ? h.target : null;   // the box it was made in, while it is there
    // the box that has the focus when its turn comes (what came before it may have moved the focus); a button leaves the selection in the box it had; a check box, an option button, a list take the focus and the selection with it, and no text goes anywhere
    const el = own && (h.settled || focusMoves > h.moves || (a !== null && a === forced)) ? own : a instanceof HTMLElement && (isText(a) || a.isContentEditable) ? a : a && a !== document.body && !(a instanceof HTMLButtonElement) ? null : own ?? (lastEditable?.isConnected ? lastEditable : focused(h));
    if (el instanceof HTMLElement && (isText(el) || el.isContentEditable)) { if (el !== document.activeElement) { el.focus(); forced = el; } insertText(h.data); revealCaret(el); }
    return;
  }
  if (h.t === 'mouse') { replayMouse(h); return; }
  const target = focused(h);
  const ev = new KeyboardEvent(h.type, h.init);
  gateKeys.add(ev);
  if (!target.dispatchEvent(ev) || h.type === 'keyup') return;   // the code (or the form) took the key
  // copy and cut on what takes no text (a grid): the copy event, its handler reads the selection as it is now; paste is the grid's own key handler
  if ((h.init.ctrlKey || h.init.metaKey) && !(target instanceof HTMLElement && (isText(target) || target.isContentEditable))) {
    const c = (h.init.key ?? '').toLowerCase();
    if (c === 'c' || c === 'x') document.execCommand(c === 'c' ? 'copy' : 'cut');
    if (c === 'v') { const dt = new DataTransfer(); try { dt.setData('text/plain', await api.app.readClipboard()); } catch { /* nothing to paste */ } target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true })); return; }   // the paste event the browser gives a pressed Ctrl+V, with the clipboard as it is now
    if (c === 'c' || c === 'x') return;
  }
  // A held Ctrl+V whose box has opened since (the click before it, held too, opened a grid's cell editor): the browser's own paste does not come for a synthetic key, so
  // the paste event is made here, as for a grid; a box that no handler took the paste from gets the text put in.
  if ((h.init.ctrlKey || h.init.metaKey) && (h.init.key ?? '').toLowerCase() === 'v' && target instanceof HTMLElement && (isText(target) || target.isContentEditable)) {
    const dt = new DataTransfer();
    try { dt.setData('text/plain', await api.app.readClipboard()); } catch { /* nothing to paste */ }
    if (target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true })) && !target.closest('#portal')) { insertText(dt.getData('text/plain')); revealCaret(target); }
    return;
  }
  defaultAction(target, h.init);
  revealCaret(target);
}

/** The width of a text in the font of a box. */
function textWidth(el: HTMLInputElement, text: string): number {
  const cs = getComputedStyle(el), ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 0;
  ctx.font = `${cs.fontStyle} ${cs.fontVariant === 'normal' ? '' : cs.fontVariant} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
  return ctx.measureText(text).width;
}
/** The character boundary of a box nearest to a click at `x`, as a press in it puts the caret. */
function caretAt(el: HTMLInputElement | HTMLTextAreaElement, x: number): number {
  if (el instanceof HTMLTextAreaElement) return el.value.length;
  const cs = getComputedStyle(el);
  const left = el.getBoundingClientRect().left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft) - el.scrollLeft;
  let best = 0, bestD = Infinity;
  for (let i = 0; i <= el.value.length; i++) { const d = Math.abs(left + textWidth(el, el.value.slice(0, i)) - x); if (d < bestD) { best = i; bestD = d; } }
  return best;
}
/** A box scrolls to keep its caret in view as it is typed in; text put in by a program does not, so it is done here. */
function revealCaret(el: Element): void {
  if (!(el instanceof HTMLInputElement) || !isText(el)) return;
  const px = textWidth(el, el.value.slice(0, el.selectionEnd ?? el.value.length)), room = el.clientWidth - 8;
  if (px > el.scrollLeft + room) el.scrollLeft = px - room; else if (px < el.scrollLeft) el.scrollLeft = px;
}

/** A press in a rich text box puts the caret where the point is, as the browser does (a synthetic press does not). */
function placeCaret(el: HTMLElement, x: number, y: number): void {
  const d = document as Document & { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null; caretRangeFromPoint?(x: number, y: number): Range | null };
  const p = d.caretPositionFromPoint?.(x, y), r = document.createRange();
  if (p && el.contains(p.offsetNode)) r.setStart(p.offsetNode, p.offset);
  else { const q = d.caretRangeFromPoint?.(x, y); if (q && el.contains(q.startContainer)) r.setStart(q.startContainer, q.startOffset); else { r.selectNodeContents(el); r.collapse(false); } }
  r.collapse(true);
  const s = getSelection(); s?.removeAllRanges(); s?.addRange(r);
}

/** A click on the control it was made on (still there: where it is now, at the same place in it; gone: what is under the point). */
function replayMouse(h: Extract<Held, { t: 'mouse' }>): void {
  let el: Element | null = h.target?.isConnected ? h.target : null;
  let x = h.x, y = h.y;
  if (el) { const r = el.getBoundingClientRect(); x = r.left + h.dx; y = r.top + h.dy; } else el = underVeil(x, y);
  if (!el) return;
  // the control is gone: what is at its point is clicked only when it belongs to the same form, never the shell. A press that belongs to no form window (a veil's cover; the grid's cell editor,
  // which sits in a portal outside the form) has no form to be kept to: what is under it is clicked only when it is in a form at all.
  if (el !== h.target && !(h.scope ? h.scope.isConnected && h.scope.contains(el) : formScope(el))) return;
  const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: h.button, buttons: h.button === 0 ? 1 : 0, detail: h.detail,
    shiftKey: h.shiftKey, ctrlKey: h.ctrlKey, altKey: h.altKey, metaKey: h.metaKey };
  const fire = (type: string, mouse = true) => el!.dispatchEvent(mouse ? new MouseEvent(type, init) : new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  fire('pointermove', false); fire('mousemove');   // the pointer arrives first (a grid reads where it is from its moves)
  fire('pointerdown', false);
  const kept = fire('mousedown');
  if (kept) {   // the press's own default: the focus goes to the control, the caret to the end of a box
    const f = el.closest<HTMLElement>(FOCUSABLE);
    if (f && !f.hasAttribute('disabled')) {
      if (f !== document.activeElement) f.focus({ preventScroll: true });
      if (isText(f)) { const p = caretAt(f, x); f.setSelectionRange(p, p); }
      else if (f.isContentEditable) placeCaret(f, x, y);
    } else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();   // a press on nothing that takes the focus (a disabled button) leaves the control
  }
  fire('pointerup', false); fire('mouseup');
  if (h.button === 2) { fire('contextmenu'); return; }
  el.dispatchEvent(new MouseEvent('click', init));
  if (h.detail === 2) fire('dblclick');
}

/** What the browser does with a key a form has not taken (a synthetic key does none of it). */
function defaultAction(el: Element, k: Extract<Held, { t: 'key' }>['init']): void {
  const key = k.key ?? '';
  const mod = k.ctrlKey || k.metaKey;
  if (el instanceof HTMLElement && (isText(el) || el.isContentEditable)) {
    if (mod && !k.altKey) {
      const c = key.toLowerCase();
      if (c === 'a') document.execCommand('selectAll');
      else if (c === 'z') document.execCommand(k.shiftKey ? 'redo' : 'undo');
      else if (c === 'y') document.execCommand('redo');
      else if (el.isContentEditable && (c === 'b' || c === 'i' || c === 'u')) document.execCommand(c === 'b' ? 'bold' : c === 'i' ? 'italic' : 'underline');
      else if (c === 'c') document.execCommand('copy');
      else if (c === 'x') document.execCommand('cut');
      return;
    }
    if (key.length === 1) { insertText(key); return; }
    if (key === 'Backspace') { if (!refused('deleteContentBackward', null)) document.execCommand('delete'); return; }
    if (key === 'Delete') { if (!refused('deleteContentForward', null)) document.execCommand('forwardDelete'); return; }
    if (key === 'Enter' && (el instanceof HTMLTextAreaElement || el.isContentEditable)) { document.execCommand('insertText', false, '\n'); return; }
    if (el.isContentEditable) {   // a rich text box: the caret moves as the browser moves it (a synthetic key does not)
      const to: Record<string, [string, string]> = { ArrowLeft: ['backward', 'character'], ArrowRight: ['forward', 'character'], Home: ['backward', 'lineboundary'], End: ['forward', 'lineboundary'] };
      const m = to[key];
      if (m) { (getSelection() as Selection & { modify(a: string, d: string, g: string): void } | null)?.modify(k.shiftKey ? 'extend' : 'move', m[0], m[1]); return; }
    }
    if (isText(el)) {
      const n = el.value.length, a = el.selectionStart ?? 0, b = el.selectionEnd ?? 0;
      const at = key === 'ArrowLeft' ? (a === b ? a - 1 : a) : key === 'ArrowRight' ? (a === b ? b + 1 : b) : key === 'Home' ? 0 : key === 'End' ? n : null;
      if (at !== null) { const p = Math.max(0, Math.min(n, at)); el.setSelectionRange(k.shiftKey ? Math.min(a, p) : p, k.shiftKey ? Math.max(b, p) : p); return; }
    }
  }
  if ((key === ' ' || key === 'Enter') && el instanceof HTMLElement && (el instanceof HTMLButtonElement || (el instanceof HTMLInputElement && /^(checkbox|radio|button)$/.test(el.type)))) { el.click(); return; }
  if (key === 'Tab' && !mod && !k.altKey) {
    const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
      .filter((x) => !x.hasAttribute('disabled') && x.tabIndex >= 0 && !(x instanceof HTMLInputElement && x.type === 'hidden') && x.getClientRects().length > 0 && !x.closest('[inert]'));
    const i = all.indexOf(el as HTMLElement);
    all[(i + (k.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
  }
}
/** A key a form's own key events must see before it acts (On Key Down, On Key Press): taken here (it does nothing now), and given back by
 *  the returned function when the events let it through (`ascii`: the character a On Key Press changed it to). The key goes through
 *  `replay`'s path, so it acts as one the gate held: its default action done here, the form's own handlers (Enter, Esc, Tab) first. */
const given = new WeakSet<Event>();
/** A key that `takeKey` gave back: the form's key events have seen it already. */
export const isGivenKey = (e: Event): boolean => given.has(e);
export function takeKey(e: KeyboardEvent): (through: boolean, ascii?: number) => void {
  e.preventDefault();
  e.stopImmediatePropagation();
  ownText = false;   // its text will come from the replay, not from the browser
  const init = initOf(e);
  const at = e.target instanceof Element ? e.target : null;
  return (through, ascii) => {
    if (!through) return;
    const k = ascii === undefined || ascii === e.key.charCodeAt(0) ? init : { ...init, key: String.fromCharCode(ascii) };
    const target = focused({ t: 'key', type: 'keydown', init: k, target: at });
    const ev = new KeyboardEvent('keydown', k);
    given.add(ev);
    if (!target.dispatchEvent(ev)) return;   // the code (or the form) took the key
    defaultAction(target, k);
    revealCaret(target);
  };
}
/** Test hook (e2e): the gate and what it waits for. */
if (typeof window !== 'undefined') (window as unknown as { __bcGate?: () => unknown }).__bcGate = () => ({ held: held.length, closed: closed() });
if (typeof window !== 'undefined') (window as unknown as { __bcGateLog?: () => string[] }).__bcGateLog = () => log;
if (typeof window !== 'undefined') window.addEventListener('focusin', (e) => note('focusin ' + ((e.target as Element | null)?.id ?? '')), true);
if (typeof window !== 'undefined') (window as unknown as { __bcBusy?: () => boolean }).__bcBusy = () => held.length > 0 || closed() || movesBusy() || focusPlanned() || [...grids.keys()].some((g) => !g(false));   // test hook: anything is still waiting or running
if (typeof window !== 'undefined') (window as unknown as { __bcValve?: () => string[] }).__bcValve = () => valveLog;
