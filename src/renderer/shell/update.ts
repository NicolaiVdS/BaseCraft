// The update notice's state in the window (batch 30): read from the main process, which decides everything (what is due, what is
// shown); the window only remembers what the user closed or put off in this run.
import { useEffect, useState } from 'react';
import type { UpdateState } from '../../shared/api';
import { api } from '../bridge';

const NONE: UpdateState = { available: false, choice: 'no', ask: false, lastCheck: null, newer: null };

let closedQuestion = false;       // closed without an answer: not shown again in this run
let later: string | null = null;  // « Later »: the version whose notice is hidden until the next start
const listeners = new Set<() => void>();
export const closeQuestion = (): void => { closedQuestion = true; listeners.forEach((f) => f()); };
export const putOff = (version: string): void => { later = version; listeners.forEach((f) => f()); };

/** `key` changes when the open base does (a runtime base turns the notice off in the main process). */
export function useUpdate(key: string): { state: UpdateState; questionClosed: boolean; laterVersion: string | null } {
  const [state, setState] = useState<UpdateState>(NONE);
  const [, bump] = useState(0);
  useEffect(() => {
    let live = true;
    void api.app.updateState().then((s) => { if (live) setState(s); }, () => undefined);
    const off = api.app.onUpdateChanged((s) => { if (live) setState(s); });
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => { live = false; off(); listeners.delete(f); };
  }, [key]);
  return { state, questionClosed: closedQuestion, laterVersion: later };
}
