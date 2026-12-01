// A form text box with an Input Mask: typing goes slot by slot, as in the datasheet's masked editor (same engine). The box stays
// controlled: each edit is given to `onText` as the masked text (placeholders in the empty slots, '' when every slot is empty).
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { maskFills, renderMask, typeInto, type Mask } from '../../../shared/expr/input-mask';

/** `mask`: null when the box has none or is not being edited (then nothing is listened to). `shown`: the text the box shows now. */
export function useMaskedInput(el: RefObject<HTMLInputElement | null>, mask: Mask | null, shown: string, onText: (text: string) => void): void {
  const caret = useRef<number | null>(null);   // where the caret goes once the typed text is shown
  const write = useRef(onText);
  write.current = onText;
  useLayoutEffect(() => {
    if (caret.current !== null && el.current === document.activeElement) el.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [shown]);
  useEffect(() => {
    const e = el.current;
    if (!mask || !e) return;
    const at = mask.slots.flatMap((s, i) => (s.kind === 'input' ? [i] : []));   // caret position of each input slot
    const slotAt = (pos: number) => { const k = at.findIndex((p) => p >= pos); return k < 0 ? at.length : k; };
    /** Input slots of the selection: [first, after last). */
    const range = (): [number, number] => { const s = e.selectionStart ?? 0, k = slotAt(s); return [k, Math.max(k, slotAt(e.selectionEnd ?? s))]; };
    let fills = maskFills(mask, e.value);
    const type = ([k, end]: [number, number], text: string) => {
      const r = typeInto(mask, fills, k, end, text);
      fills = r.fills;
      caret.current = r.k < at.length ? at[r.k]! : mask.slots.length;
      const next = fills.every((c) => c === '') ? '' : renderMask(mask, fills);
      if (next === e.value) { e.setSelectionRange(caret.current, caret.current); caret.current = null; } else write.current(next);
    };
    let composing: [number, number] | null = null;   // the selection when an IME composition started
    const onBeforeInput = (ev: InputEvent) => {
      if (composing || ev.inputType.includes('Composition')) return;   // not cancelable: compositionend types the result
      ev.preventDefault();
      fills = maskFills(mask, e.value);   // what the box shows: the record may have changed under it
      const [k, end] = range();
      if (ev.inputType.startsWith('delete')) type(end > k ? [k, end] : ev.inputType.endsWith('Forward') ? [k, Math.min(k + 1, at.length)] : [Math.max(0, k - 1), k], '');
      else if (ev.inputType.startsWith('insert')) type([k, end], ev.data ?? ev.dataTransfer?.getData('text/plain') ?? '');
    };
    const onStart = () => { fills = maskFills(mask, e.value); composing = range(); };
    const onEnd = (ev: CompositionEvent) => { const r = composing ?? range(); composing = null; type(r, ev.data); };
    e.addEventListener('beforeinput', onBeforeInput);
    e.addEventListener('compositionstart', onStart);
    e.addEventListener('compositionend', onEnd);
    return () => {
      e.removeEventListener('beforeinput', onBeforeInput);
      e.removeEventListener('compositionstart', onStart);
      e.removeEventListener('compositionend', onEnd);
    };
  }, [mask]);
}
