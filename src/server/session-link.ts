// The data process of one browser session: the dispatcher of src/main/db-host/host.ts (the one Electron's utility process runs), reached in a worker
// thread (production: a slow query of one user never blocks another) or in this thread (tests). Replies and events come back through `post`.
import { Worker } from 'node:worker_threads';
import { createDispatcher, openSession } from '../main/db-host/host';
import type { HostEvent, HostReply, HostRequest } from '../main/db-host/protocol';
import type { Link } from './served';

export interface SessionHost extends Link { close(): Promise<void> }
/** Starts the data process; `onEvent`: state changes; `onExit`: it ended unasked (crash, memory limit, watchdog). Every call then fails. */
export type HostFactory = (onEvent: (e: HostEvent) => void, onExit: (code: number) => void) => SessionHost;

export interface LinkLimits {
  /** A call that has not answered after this long ends the data process (`bc:serverError|timeout`). 0: none. */
  callTimeoutMs?: number;
}

/** Calls matched to answers by id; a watchdog per call; `fail` rejects every call in flight and every later one. */
export function hostOver(send: (r: HostRequest) => void, stop: () => Promise<void>, limits: LinkLimits = {}, onTimeout: () => void = () => {}):
  { host: SessionHost; receive: (m: HostReply | HostEvent, onEvent: (e: HostEvent) => void) => void; fail: (e: Error) => void } {
  let seq = 0;
  let dead: Error | null = null;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> }>();
  const settle = (id: number) => { const p = pending.get(id); pending.delete(id); clearTimeout(p?.timer); return p; };
  const fail = (e: Error) => { dead ??= e; for (const id of [...pending.keys()]) settle(id)!.reject(e); };
  const host: SessionHost = {
    call: (method, args) => new Promise((resolve, reject) => {
      if (dead) return reject(dead);
      const id = ++seq;
      const p: { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> } = { resolve, reject };
      if (limits.callTimeoutMs && method !== 'close') {
        p.timer = setTimeout(() => { fail(new Error('bc:serverError|timeout|The server took too long to answer')); onTimeout(); }, limits.callTimeoutMs);
        p.timer.unref();
      }
      pending.set(id, p);
      send({ id, method, args });
    }),
    close: async () => { try { await host.call('close', []); } catch { /* already gone */ } fail(new Error('bc:serverError|connection|Session closed')); await stop(); },
  };
  return {
    host, fail,
    receive: (m, onEvent) => {
      if ('event' in m) { onEvent(m); return; }
      const p = settle(m.id);
      if (!p) return;
      if (m.ok) p.resolve(m.value); else p.reject(Object.assign(new Error(m.message), { name: m.name }));
    },
  };
}

/** Same thread: tests, and a server that asks for no isolation. */
export const inProcess = (open: typeof openSession = openSession, limits: LinkLimits = {}): HostFactory => (onEvent) => {
  let dispatch: (r: HostRequest) => Promise<void>;
  const h = hostOver((r) => { void dispatch(r); }, async () => {}, limits);
  dispatch = createDispatcher(open, (m) => h.receive(m, onEvent));
  return h.host;
};

export interface WorkerLimits extends LinkLimits {
  /** V8 old-generation ceiling of the worker, in MB: a session that outgrows it ends alone, not the server. */
  maxOldGenerationSizeMb?: number;
}

/** One worker thread per browser session; `file` is the built worker (out-web/server/worker.mjs). */
export const inWorker = (file: string | URL, limits: WorkerLimits = {}): HostFactory => (onEvent, onExit) => {
  const w = new Worker(file, { resourceLimits: limits.maxOldGenerationSizeMb ? { maxOldGenerationSizeMb: limits.maxOldGenerationSizeMb } : {} });
  let closing = false;
  const h = hostOver((r) => w.postMessage(r), async () => { closing = true; await w.terminate(); }, limits, () => { void w.terminate(); });
  w.on('message', (m: HostReply | HostEvent) => h.receive(m, onEvent));
  w.on('error', (e) => console.error('session worker', e));
  w.on('exit', (code) => {
    h.fail(new Error('bc:serverError|connection|The session ended'));
    if (!closing) onExit(code);
  });
  return h.host;
};

/** G8: every browser session of the desktop's server talks to the desktop's own data process (`call` is its dispatcher): the one writer. What would end or alter that process for the
 *  desktop's user is not forwarded: closing it is a no-op, and a browser's Stop (`interrupt`) cancels nothing (it would cancel the desktop's own query). */
export const sharedHost = (call: (method: string, args: unknown[]) => Promise<unknown>): HostFactory => () => ({
  call: (method, args) => (method === 'interrupt' ? Promise.resolve(false) : method === 'close' || method === 'open' ? Promise.resolve(null) : call(method, args)),
  close: async () => undefined,
});
