// An object's name edited in its place in the Navigation Pane, as in Access: Enter or leaving the box renames, Escape gives up. A name that cannot be
// one is explained, and the box stays open on it.
import { useEffect, useRef } from 'react';
import type { ModalApi } from './Modal';
import { nameErrorKey } from './name-error';

/** onDone: the new name, or null (given up, or unchanged); byKey: the keyboard ended it, so it goes on from the item. */
export function RenameBox(p: { name: string; label: string; modal: ModalApi; onDone(to: string | null, byKey: boolean): void }) {
  const ref = useRef<HTMLInputElement>(null);
  const busy = useRef(false);   // finished, or a message is shown: the blur that follows says nothing more
  useEffect(() => { ref.current!.focus(); ref.current!.select(); }, []);
  const finish = (to: string | null, byKey: boolean) => { busy.current = true; p.onDone(to, byKey); };
  const commit = async (byKey: boolean) => {
    if (busy.current) return;
    const to = ref.current!.value.trim();
    if (to === p.name) { finish(null, byKey); return; }
    const wrong = nameErrorKey(to);
    if (!wrong) { finish(to, byKey); return; }
    busy.current = true;
    await p.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: wrong, buttons: ['ok'] });
    busy.current = false;
    ref.current?.focus();
  };
  return <input ref={ref} data-testid="nav-rename" aria-label={p.label} defaultValue={p.name} spellCheck={false} onBlur={() => void commit(false)}
    onKeyDown={(e) => {
      e.stopPropagation();   // the pane's and the window's keys are not for a name being typed
      if (e.key === 'Enter') { e.preventDefault(); void commit(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(null, true); }
    }} />;
}
