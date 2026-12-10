// One save at a time for the designers (form, report, macro, table, module, query), as Access's: a second Ctrl+S while one is under way is
// refused (`refused`), and leaving (closing, switching view) waits for it. What each designer writes is the snapshot it took when it began,
// and it is marked saved only if that is still what is shown (a change made during a slow save stays unsaved: never lost, never saved by surprise).
import { useRef, type MutableRefObject } from 'react';

export function useSaveGate<A extends unknown[], T>(saveNow: (...a: A) => Promise<T>, refused: T): {
  busy: MutableRefObject<Promise<T> | null>; save(...a: A): Promise<T>; settled(): Promise<void> } {
  const busy = useRef<Promise<T> | null>(null);
  const save = (...a: A): Promise<T> => busy.current ? Promise.resolve(refused) : (busy.current = saveNow(...a).finally(() => { busy.current = null; }));
  const settled = async () => { while (busy.current) await busy.current; };
  return { busy, save, settled };
}
