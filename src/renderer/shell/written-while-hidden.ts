import { useEffect, useRef } from 'react';
import { api } from '../bridge';

/**
 * Batch 35: back on a tab, nothing is read unless something was written while it was hidden (Access keeps the records of an open
 * datasheet). The data process's write sequence is taken as the view is left; `changed()` (called when it comes back) says whether
 * it moved since. True when unsure (never left, the answer failed). A write from this very view just before it is left is in the
 * sequence taken then (the call is queued behind it).
 * ponytail: a view left while its first read is still under way compares to a sequence taken after that read began; a write in
 * that gap is missed until the next one.
 */
export function useWrittenWhileHidden(active: boolean): () => Promise<boolean> {
  const left = useRef<Promise<string | null> | null>(null);
  const was = useRef(active);
  useEffect(() => {
    if (was.current && !active) left.current = api.base.dataSequence().catch(() => null);
    was.current = active;
  }, [active]);
  return async () => {
    const before = await left.current;
    left.current = null;
    if (before === null || before === undefined) return true;
    try { return (await api.base.dataSequence()) !== before; } catch { return true; }
  };
}
