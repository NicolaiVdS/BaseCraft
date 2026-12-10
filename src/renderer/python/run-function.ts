// Calls a Python function by name (D2): RunCode and, in Task 7, `=fn()` events. Its own module so macro-shell can use it without a cycle.
import type { Value } from '../../shared/expr/ast'
import { valueToWire } from '../../shared/python/values'
import type { EventContext } from '../macro/engine'
import { sectionName, type EventName } from '../../shared/design/events'
import { eventRunning, pushEvent } from './event-stack'
import { codeBehindModule, procedureName } from '../../shared/python/code-behind'
import { findProcedure, resolveFunction } from './function-index'
import { pythonHost } from './python-host'

/** Events raised by the key being typed: their code does not veil the window (the keys typed meanwhile wait: typing-gate.ts) unless it
 *  runs 2 s, as an expression's call. */
const TYPING: ReadonlySet<EventName> = new Set<EventName>(['OnKeyDown', 'OnKeyUp', 'OnKeyPress', 'OnMouseDown', 'OnMouseUp', 'OnMouseMove', 'OnMouseWheel', 'OnTimer', 'OnDirty', 'OnChange', 'BeforeInsert'])
const quietFor = (event?: EventContext): { quiet: boolean } => ({ quiet: !!event && TYPING.has(event.event) })

/** One event's code at a time, in the order the events were raised (Access runs one procedure at a time): what two quick keys raise
 *  never overlaps, each handler has its own `event` and `me` until it ends, and a cancel is the cancel of the event whose code asks for it.
 *  A call made while the running one waits for the window (a message box, a dialog's button, a macro or a form action it started) is
 *  part of that work: nested, it goes at once. */
let tail: Promise<void> = Promise.resolve()
async function turn(): Promise<() => void> {
  if (eventRunning() && pythonHost().parked()) return () => {}
  const before = tail
  let done!: () => void
  tail = new Promise<void>((r) => { done = r })
  await before
  return done
}

/** Resolves `name` among the saved exports and runs it; `event` is the top of the event stack for the call. A PythonError propagates. */
export async function runPythonFunction(name: string, args: Value[], event?: EventContext): Promise<void> {
  const { module, fn } = await resolveFunction(name)
  const end = event ? await turn() : () => {}
  const pop = event ? pushEvent(event) : null
  try { await pythonHost().call(module, fn, args.map(valueToWire), quietFor(event)) } finally { pop?.(); end() }
}

/** B6: runs the event procedure of the object's code-behind module; false when the module has none (Access does nothing then). A PythonError propagates. */
export async function runProcedure(ctx: EventContext): Promise<boolean> {
  const { kind, name } = ctx.object
  const ref = await findProcedure(codeBehindModule(kind, name), procedureName(kind, ctx.event, ctx.control ?? (ctx.report ? sectionName(ctx.report.section, ctx.report.groupLevel) : undefined)))
  if (!ref) return false
  const end = await turn()
  const pop = pushEvent(ctx)
  try { await pythonHost().call(ref.module, ref.fn, [], quietFor(ctx)) } finally { pop(); end() }
  return true
}
