// While a script's transaction is open, what the USER does to the data waits and runs after it ends: nothing of the user's may enter the script's
// transaction (and be undone with it). What the script itself does (through the bridge handlers, through the forms it drives) belongs to it.
let open = false
let own = 0                       // bridge handlers of the script under way (the script is one thread: they do not overlap)
let waiters: (() => void)[] = []

export const scriptTransactionOpen = (): boolean => open
export function setScriptTransaction(isOpen: boolean): void {
  open = isOpen
  if (!isOpen) { const w = waiters; waiters = []; for (const f of w) f() }
}
let notifyRun: ((on: boolean) => void) | null = null
/** The main process also holds back every write that is not the script's (script-gate.ts): it is told when a handler of the script is under way, only while the transaction is open. */
export const setRunNotifier = (f: ((on: boolean) => void) | null): void => { notifyRun = f }
/** Runs a bridge handler of the script: its writes are the script's. */
export async function asScript<T>(f: () => Promise<T>): Promise<T> {
  own++
  const say = open ? notifyRun : null   // the notifier of the entry: it answers the end too, whatever happened to it meanwhile
  say?.(true)
  try { return await f() } finally { say?.(false); own-- }   // before own--: the call is still the script's (bridge.ts holds an api call that is not)
}
/** A write that is not the script's (a datasheet edit, an import, a design save, Compact...): it waits for the transaction to end. */
export async function userGesture<T>(f: () => Promise<T>): Promise<T> {
  while (open && own === 0) await new Promise<void>((r) => waiters.push(r))
  return f()
}
