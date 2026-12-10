// While a job takes the window (an export, a copy of the base, Compact, Split: ExportStatus's line, JobVeil's veil), nothing reaches the window but the status bar's line: keys, shortcuts,
// KeyTips, F11, Ctrl+F4, a dropped file. Registered before every other listener of the window (main.tsx imports it first), in the capture phase.
// Escape, once, is the line's Cancel, wherever the focus is.
let blocking = false;
let escape: (() => void) | null = null;
let early = false; // an Esc that came before the veil had its handler (the first instants of a job): kept, played when the handler arrives
export const exportBlocking = (): boolean => blocking;
const watchers = new Set<(on: boolean) => void>();
/** An Esc this soon before a job arrives is meant for it (the first instants of an export: the job is not yet told to the window). */
const EARLY_ESC_MS = 250;
let lastEsc = -Infinity;
export const setExportBlocking = (on: boolean): void => {
  if (on === blocking) return;
  blocking = on;
  early = on && Date.now() - lastEsc <= EARLY_ESC_MS; // kept: played when the veil's handler arrives
  for (const w of watchers) w(on);
};
/** Told when a job takes the window or gives it back (the typing gate drops what waited for the forms: it is never played into a window that was blocked). */
export const onExportBlocking = (f: (on: boolean) => void): void => { watchers.add(f); };
/** What Esc does while the line shows (Cancel); null when it does not. */
export const onBoxEscape = (f: (() => void) | null): void => {
  escape = f;
  if (f && early && blocking) { early = false; f(); }
};
const cancelNow = (): void => { if (escape) escape(); else early = true; };

const inBox = (e: Event): boolean => e.target instanceof Element && e.target.closest('.export-jobs') !== null;
const stop = (e: Event): void => { e.preventDefault(); e.stopImmediatePropagation(); };
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {   // (a test's partial window has none)
  window.addEventListener('keydown', (e) => {
    if (!blocking) { if (e.key === 'Escape' && !e.repeat) lastEsc = Date.now(); return; }
    if (e.ctrlKey && (e.key === 'Cancel' || e.code === 'Pause')) { cancelNow(); stop(e); return; } // Ctrl+Break is Cancel as well
    if (e.key === 'Escape') { if (!e.repeat) cancelNow(); stop(e); return; }
    if (inBox(e) && !e.ctrlKey && !e.altKey && !e.metaKey && e.key !== 'F11') return; // Tab, Enter and Space on Cancel
    stop(e);
  }, true);
  for (const type of ['keyup', 'keypress', 'dragover', 'drop', 'contextmenu'] as const) {
    window.addEventListener(type, (e) => { if (blocking && !(inBox(e) && type !== 'drop')) stop(e); }, true);
  }
}

/** While a job takes the window: everything of `app` is inert (no focus, no click) but the status bar, whose view buttons are inert too (its line stays alive). */
export function standBack(app: HTMLElement | null, on: boolean): void {
  if (!app) return;
  for (const c of Array.from(app.children)) {
    if (!(c instanceof HTMLElement)) continue;
    if (c.matches('footer.status')) { for (const v of Array.from(c.querySelectorAll<HTMLElement>('.views'))) v.inert = on; c.classList.toggle('is-job', on); }
    else if (on) c.inert = true;
    else if (c.inert && c.dataset.jobInert === '1') c.inert = false;
    if (on && !c.matches('footer.status')) c.dataset.jobInert = '1'; else delete c.dataset.jobInert;
  }
}
