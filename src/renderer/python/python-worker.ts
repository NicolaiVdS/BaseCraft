import type { PyodideInterface } from 'pyodide'
import { SyncCaller, type HostRequest, type HostToWorker, type PyError, type WorkerToHost } from '../../shared/python/bridge'
import { installBasecraftLib } from './install-lib'

const ctx = self as unknown as { postMessage(m: WorkerToHost): void; onmessage: ((e: MessageEvent<HostToWorker>) => void) | null }
const post = (m: WorkerToHost): void => ctx.postMessage(m)

// One run: JSON in, JSON out ({ok, value} | {ok: false, error}); the Python exception is described inside Python (empty PythonError.message).
const RUNNER = `
import json, basecraft
def _bc_run(op, payload):
    try:
        p = json.loads(payload)
        if op == 'immediate': v = basecraft.immediate.run(p['line'])
        elif op == 'exec': exec(compile(p['code'], '<exec>', 'exec'), basecraft.immediate._ns); v = None
        elif op == 'exports': v = basecraft.exports.of(p['source'])
        elif op == 'deps': v = basecraft.modules.deps(p.get('code'), p.get('module'))
        elif op == 'complete': v = basecraft.complete.of(p['source'], p['line'], p['column'])
        elif op == 'call': v = basecraft.modules.call(p['module'], p['fn'], p['args'])
        else: basecraft.modules.reset(); v = None
        try: out = json.dumps({'ok': True, 'value': v}, default=str, allow_nan=False)
        except ValueError: out = json.dumps({'ok': True, 'value': str(v)})
        return out
    except BaseException as e:
        return json.dumps({'ok': False, 'error': basecraft.errors.describe(e)})
    finally:
        basecraft.flush()
`

let py: PyodideInterface
let run: (op: string, payload: string) => string
let interrupt: Int32Array

const payload = (r: HostRequest): string => { const { op: _, ...rest } = r; return JSON.stringify(rest) }
const failure = (e: unknown): PyError => ({ type: 'WorkerError', message: String((e as Error)?.message ?? e), module: null, line: null, traceback: String((e as Error)?.stack ?? e) })

// The bridge answers only while the host drives a run (a request is in flight): background work Python leaves behind (an asyncio loop, requestAnimationFrame, a timer armed from a microtask,
// a chain of setTimeout) reports idle to the host, so Stop could not end it and a transaction it began would hold the user's writes. Every call of such work is refused with an error in Python.
let inFlight = 0
let guarded = false // armed once the worker is ready: the loading of the library may call the bridge
const NO_RUN = 'The database is not available outside a run: code left running in the background (a timer, an asyncio loop, requestAnimationFrame) can no longer call it.'
// The refusal reaching a background callback (requestAnimationFrame, a promise) is an uncaught error of the worker, which the host would take for a crash and restart: it is ours, so it stays here.
self.addEventListener('error', (e) => { if (String(e.message).includes('outside a run')) e.preventDefault() })
let depth = 0 // nested runs (an event during a msgbox): only the outermost one owns the interrupt cell

// Timers a run arms with js.setTimeout / js.setInterval end with the run (and so does what their callbacks arm in turn): the host reports idle once a run ends, so Stop could not end
// background work, and a transaction begun from a timer would hold the user's writes. Timers armed outside a run (Pyodide's own) are left alone.
let generation = 0 // the run's: a timer of an earlier one never fires again
let firing: number | null = null // the generation of the timer callback now running
const armed = new Set<{ clear: () => void }>()
for (const kind of ['Timeout', 'Interval'] as const) {
  const real = (self as unknown as Record<string, (...a: unknown[]) => number>)['set' + kind]!.bind(self)
  const clear = (self as unknown as Record<string, (id: number) => void>)['clear' + kind]!.bind(self)
  ;(self as unknown as Record<string, unknown>)['set' + kind] = (cb: unknown, ms?: number, ...args: unknown[]): number => {
    const mine = firing ?? (depth > 0 ? generation : null)
    if (mine === null || typeof cb !== 'function') return real(cb, ms, ...args)
    const entry = { clear: () => clear(id) }
    const id: number = real((...a: unknown[]) => {
      if (mine !== generation) { clear(id); armed.delete(entry); return }
      if (kind === 'Timeout') armed.delete(entry)
      const was = firing
      firing = mine
      try { return (cb as (...x: unknown[]) => unknown)(...a) } finally { firing = was }
    }, ms, ...args)
    armed.add(entry)
    return id
  }
}
const endTimers = (): void => { generation++; for (const t of armed) t.clear(); armed.clear() }

function runSync(r: HostRequest): { ok: true; value: unknown } | { ok: false; error: PyError } {
  depth++
  try {
    return JSON.parse(run(r.op, payload(r)))
  } catch (e) {
    return { ok: false, error: failure(e) }
  } finally {
    if (--depth === 0) { Atomics.store(interrupt, 0, 0); endTimers() } // a handled interrupt must not hit the next run; the run's timers end with it
  }
}

const finish = (id: number, r: ReturnType<typeof runSync>): void => post(r.ok ? { t: 'done', id, ok: true, value: r.value } : { t: 'done', id, ok: false, error: r.error })

async function init(m: Extract<HostToWorker, { t: 'init' }>): Promise<void> {
  try {
    const { loadPyodide } = (await import(/* @vite-ignore */ m.baseUrl + 'pyodide.mjs')) as typeof import('pyodide')
    py = await loadPyodide({ indexURL: m.baseUrl, lockFileURL: m.baseUrl + 'pyodide-lock.json', stdout: (text) => post({ t: 'stdout', text }), stderr: (text) => post({ t: 'stdout', text }) })
    interrupt = new Int32Array(m.interrupt)
    py.setInterruptBuffer(interrupt)
    // A nested request cannot await: no package loading there (a top-level run loads them first).
    const caller = new SyncCaller(m.memory, post, (id, req) => finish(id, runSync(req)))
    py.registerJsModule('_bc_bridge', { call: (method: string, args: unknown[]) => { if (guarded && inFlight === 0) throw new Error(NO_RUN); return caller.call(method, args) } })
    installBasecraftLib(py, m.lib)
    py.runPython(RUNNER)
    run = py.globals.get('_bc_run') as typeof run
    guarded = true
    post({ t: 'ready' })
  } catch (e) {
    post({ t: 'loadError', message: String((e as Error)?.message ?? e) })
  }
}

async function request(id: number, req: HostRequest): Promise<void> {
  inFlight++
  try { await requestIn(id, req) } finally { inFlight-- }
}

async function requestIn(id: number, req: HostRequest): Promise<void> {
  try {
    // Packages load asynchronously, so before the run: a synchronous pre-pass lists what the code and the user modules it reaches import.
    if (req.op === 'exec' || req.op === 'immediate' || req.op === 'call') {
      // The pre-pass watches a dummy cell, ours keeps the 2 for the check below: the deps run (which waits on the bridge for module
      // sources) would swallow the interrupt in its except, and Pyodide's loader would consume it and fail half-way.
      py.setInterruptBuffer(new Int32Array(new SharedArrayBuffer(4)))
      try {
        const d = JSON.parse(run('deps', JSON.stringify(req.op === 'call' ? { module: req.module } : { code: req.op === 'exec' ? req.code : req.line })))
        if (d.ok && d.value.length) await py.loadPackagesFromImports('import ' + (d.value as string[]).join(', '))
      } finally { py.setInterruptBuffer(interrupt) }
    }
    if (req.op === 'complete') await py.loadPackage('jedi') // parso comes with it
    if (Atomics.load(interrupt, 0) === 2) throw { type: 'KeyboardInterrupt' } // pressed during the pre-pass: report it, do not run
  } catch (e) {
    // An interrupt landing while packages load is consumed there: report it instead of running the code unstoppable.
    if ((e as { type?: string })?.type === 'KeyboardInterrupt') {
      Atomics.store(interrupt, 0, 0)
      return finish(id, { ok: false, error: { type: 'KeyboardInterrupt', message: '', module: null, line: null, traceback: 'KeyboardInterrupt' } })
    }
    // otherwise the run reports the failed import itself
  }
  finish(id, runSync(req))
}

ctx.onmessage = (e) => {
  const m = e.data
  if (m.t === 'init') void init(m)
  else void request(m.id, m.req)
}
