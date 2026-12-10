// The events whose Python function is running (D2 R3): `me`, `screen`, `event` and `cancel_event` read the top. Nested calls are LIFO.
// One event call runs at a time (run-function waits its turn), so the top is the event whose code is running; an entry leaves the stack by
// itself, never taking the entries above it along.
import type { EventContext } from '../macro/engine'

const stack: EventContext[] = []

/** Pushes `ctx`; the returned function removes that entry only. */
export function pushEvent(ctx: EventContext): () => void {
  stack.push(ctx)
  return () => { const i = stack.lastIndexOf(ctx); if (i >= 0) stack.splice(i, 1) }
}

export const topEvent = (): EventContext | null => stack[stack.length - 1] ?? null
/** An event call is running (its code, or what it waits for). */
export const eventRunning = (): boolean => stack.length > 0
