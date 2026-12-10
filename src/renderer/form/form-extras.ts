// The events of a running form that Access raises from the window rather than from the data: the timer, the size, the mouse, the wheel and the
// keys (On Timer, On Resize, On Mouse Down / Up / Move / Wheel, On Key Down / Press / Up with Key Preview). Every one goes through the form's own
// queue (form-events.ts), so it never runs inside another event; a form without these events listens to nothing.
import { useEffect, useState } from 'react';
import type { ControlDef } from '../../shared/design/model';
import { pxToTwips } from '../designer/units';
import type { FormEvents } from './form-events';
import { contentDisabled } from '../macro/macro-shell';
import { onUserFunctionsChanged } from '../python/user-function-names';
import { isGivenKey, takeKey } from './typing-gate';

const modalOpen = (): boolean => !!document.querySelector('[aria-modal="true"]:not(.modal-tab-panel)');
/** Shift 1, Ctrl 2, Alt 4: Access's `Shift` argument. */
const shiftOf = (e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean }): number => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0);
/** Access's KeyAscii of a key that makes a character: the character, or Enter, Escape, Backspace and Tab; null for the other keys. */
export function asciiOf(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; getModifierState?: (k: string) => boolean }): number | null {
  const altGr = e.getModifierState?.('AltGraph') === true;
  if ((e.ctrlKey || e.metaKey || e.altKey) && !altGr) return null;
  if (e.key.length === 1) return e.key.charCodeAt(0);
  return e.key === 'Enter' ? 13 : e.key === 'Escape' ? 27 : e.key === 'Backspace' ? 8 : e.key === 'Tab' ? 9 : null;
}
const MOUSE: Record<string, 'OnMouseDown' | 'OnMouseUp' | 'OnMouseMove'> = { mousedown: 'OnMouseDown', mouseup: 'OnMouseUp', mousemove: 'OnMouseMove' };

export function useFormExtras(p: { hub: FormEvents; all: ControlDef[]; root: { current: HTMLElement | null }; own: (el: Element | null) => boolean; version: number; top: boolean }): void {
  const { hub, all, root, own, version, top } = p;
  const byName = new Map(all.map((c) => [c.name, c]));
  const ms = hub.timer;
  const [enabledTick, setEnabledTick] = useState(0);
  useEffect(() => onUserFunctionsChanged(() => setEnabledTick((n) => n + 1)), []);   // the content was enabled (or a function changed): the timer is looked at again
  // On Timer: every Timer Interval ms; a tick that finds an event running, a box open or its own previous tick still going is dropped
  useEffect(() => {
    if (!ms || !hub.has('OnTimer') || contentDisabled()) return undefined;   // content not enabled: the timer is not started
    const id = setInterval(() => {
      if (hub.occupied || hub.pendingKey('timer') || modalOpen()) return;
      hub.coalesced('timer', () => hub.raise('OnTimer'));
    }, ms);
    return () => clearInterval(id);
  }, [hub, ms, version, enabledTick]);   // eslint-disable-line react-hooks/exhaustive-deps -- `has` is read from the definition, which does not change while the form runs
  // On Resize (after the first size, which On Load's own comes before), On Mouse Wheel and the mouse events
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const offs: (() => void)[] = [];
    if (top && hub.has('OnResize') && typeof ResizeObserver !== 'undefined') {
      let first = true;
      const ro = new ResizeObserver(() => { if (first) { first = false; return; } hub.coalesced('resize', () => hub.raise('OnResize')); });
      ro.observe(el);
      offs.push(() => ro.disconnect());
    }
    if (hub.has('OnMouseWheel')) {
      const onWheel = (e: WheelEvent) => { hub.coalesced('wheel', () => hub.raise('OnMouseWheel', undefined, { page: e.shiftKey ? 1 : 0, count: e.deltaY === 0 ? 0 : e.deltaY < 0 ? 1 : -1 })); };
      el.addEventListener('wheel', onWheel, { passive: true });
      offs.push(() => el.removeEventListener('wheel', onWheel));
    }
    for (const [type, ev] of Object.entries(MOUSE)) {
      if (!hub.has(ev) && !all.some((c) => hub.has(ev, c))) continue;
      const onMouse = (e: MouseEvent) => {
        const at = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-ctl]') : null;
        const c = at && own(at) ? byName.get(at.dataset.ctl ?? '') : undefined;
        const target = c && hub.has(ev, c) ? c : !c && hub.has(ev) ? undefined : null;
        if (target === null) return;
        const r = (at ?? el).getBoundingClientRect();
        const x = c && r.width ? Math.round((e.clientX - r.left) / r.width * c.width) : pxToTwips(e.clientX - r.left);
        const y = c && r.height ? Math.round((e.clientY - r.top) / r.height * c.height) : pxToTwips(e.clientY - r.top);
        const button = e.type === 'mousemove' ? (e.buttons & 1 ? 1 : 0) | (e.buttons & 2 ? 2 : 0) | (e.buttons & 4 ? 4 : 0) : e.button === 0 ? 1 : e.button === 2 ? 2 : 4;
        const args = { button, shift: shiftOf(e), x, y };
        if (ev === 'OnMouseMove') hub.coalesced(`move:${c?.name ?? ''}`, () => hub.raise(ev, target, args)); else void hub.serial(() => hub.raise(ev, target, args));
      };
      el.addEventListener(type, onMouse as EventListener, true);
      offs.push(() => el.removeEventListener(type, onMouse as EventListener, true));
    }
    return () => offs.forEach((o) => o());
  }, [hub, all, root, own, top, version]);   // eslint-disable-line react-hooks/exhaustive-deps -- byName follows all
  // The keys. The key waits for its events (On Key Down, then On Key Press, the form's first with Key Preview): KeyCode = 0 or KeyAscii = 0
  // swallows it, KeyAscii another code types that character. A form without key events never takes a key.
  useEffect(() => {
    const el = root.current;
    if (!el || !hub.keyEvents) return undefined;
    const targetOf = (e: KeyboardEvent): ControlDef | undefined => {
      const at = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-ctl]') : null;
      return at && own(at) ? byName.get(at.dataset.ctl ?? '') : undefined;
    };
    const onDown = (e: KeyboardEvent) => {
      if (isGivenKey(e) || e.isComposing || e.keyCode === 229 || e.key === 'Pause') return;   // (a key the typing gate held and sends again is taken here, as one that just came)
      const c = targetOf(e), pre = hub.keysPreviewed;
      const form = (ev: 'OnKeyDown' | 'OnKeyPress') => pre && hub.has(ev), ctl = (ev: 'OnKeyDown' | 'OnKeyPress') => (c && hub.has(ev, c) ? c : undefined);
      const ascii = asciiOf(e);
      const press = ascii !== null && (form('OnKeyPress') || !!ctl('OnKeyPress'));
      // The key waits for its events only when they can swallow it: On Key Press, or the form's own On Key Down (Key Preview). A control's On Key Down
      // alone is raised once the key has acted (as the typing queue has always done), and cannot swallow it.
      if (!form('OnKeyDown') && !press) {
        if (ctl('OnKeyDown')) void hub.keyDown(ctl('OnKeyDown')!, { key_code: e.keyCode, shift: shiftOf(e) });
        return;
      }
      const give = takeKey(e);
      const done = hub.keyRun(async () => {
        let through = true, out: number | undefined;
        const args = { key_code: e.keyCode, shift: shiftOf(e) };
        if (form('OnKeyDown')) { await hub.raise('OnKeyDown', undefined, args); through = args.key_code !== 0; }
        if (through && ctl('OnKeyDown')) { await hub.raise('OnKeyDown', ctl('OnKeyDown'), args); through = args.key_code !== 0; }
        if (through && press) {
          const a = { key_ascii: ascii! };
          if (form('OnKeyPress')) await hub.raise('OnKeyPress', undefined, a);
          if (a.key_ascii !== 0 && ctl('OnKeyPress')) await hub.raise('OnKeyPress', ctl('OnKeyPress'), a);
          through = a.key_ascii !== 0;
          out = a.key_ascii;
        }
        give(through, out);
      });
      downs.set(e.code, done.then(() => undefined));
    };
    const downs = new Map<string, Promise<void>>();   // each key's On Key Down and Press, still running: its On Key Up comes after them
    const onUp = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const c = targetOf(e);
      const run = (t: ControlDef | undefined) => { void (downs.get(e.code) ?? Promise.resolve()).then(() => hub.serial(() => hub.raise('OnKeyUp', t, { key_code: e.keyCode, shift: shiftOf(e) }))); };
      if (hub.keysPreviewed && hub.has('OnKeyUp')) run(undefined);
      if (c && hub.has('OnKeyUp', c)) run(c);
    };
    el.addEventListener('keydown', onDown, true);
    el.addEventListener('keyup', onUp, true);
    return () => { el.removeEventListener('keydown', onDown, true); el.removeEventListener('keyup', onUp, true); };
  }, [hub, all, root, own]);   // eslint-disable-line react-hooks/exhaustive-deps -- byName follows all
}
