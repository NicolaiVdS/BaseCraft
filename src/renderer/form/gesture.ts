// One counter of the user's gestures (a key, a click), and the focus asked for in a later frame: it is given only when no gesture has
// come since it was asked for. What the user did (a cell clicked, a key typed, another control entered) always stands over what the form
// planned before; a frame that comes late never moves it.
let count = 0;
if (typeof window !== 'undefined') {
  const note = (e: Event) => { if (e.isTrusted) count++; };   // a key replayed by the typing gate is the consequence of one already counted
  for (const t of ['keydown', 'mousedown', 'pointerdown']) window.addEventListener(t, note, true);
}
/** The gestures so far: the same number later means that the user did nothing in between. */
export const gestures = (): number => count;
/** The typing gate takes back the count of a gesture it holds, and gives it when the gesture is played: a gesture counts when it acts, in its place in the queue. */
export const countGestures = (n: number): void => { count += n; };
/** `fn` after `frames` frames (1 by default), unless a gesture came meanwhile (or `fn` finds the focus has gone elsewhere itself). */
export function focusLater(fn: () => void, frames = 1): void {
  const at = count;
  planned++;
  const step = (left: number): void => { requestAnimationFrame(() => { if (count !== at) { planned--; return; } if (left > 1) step(left - 1); else { planned--; fn(); } }); };
  step(frames);
}
/** `fn` in the next frame, whatever came meanwhile (a focus the form gives to a record it has just reached): the next gesture waits for it, as for focusLater's. */
export function afterFrame(fn: () => void): void { planned++; requestAnimationFrame(() => { planned--; fn(); }); }
let planned = 0;
/** Something asked for a later frame (a focus given back) is still to come: the next gesture waits for it (typing-gate.ts). */
export const focusPlanned = (): boolean => planned > 0;

/** The next frame, or 50 ms later when the page draws none (a window the system does not show): a countdown of frames never stops for that. */
export function nextFrame(fn: () => void): void {
  let done = false;
  const go = () => { if (!done) { done = true; fn(); } };
  requestAnimationFrame(go);
  setTimeout(go, 50);
}
