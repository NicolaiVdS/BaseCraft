// Main-process side of the data process (host.ts): starts it, sends the session's calls, keeps its state. Every session
// method becomes asynchronous; an error comes back with its name and message (`bc:<code>` rejections stay as they were).
import { utilityProcess } from 'electron';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import type { SessionState } from '../../shared/api';
import type { Session } from '../session';
import { PARALLEL_METHODS, READ_METHODS, type HostEvent, type HostOpen, type HostReply, type HostRequest } from './protocol';
import { NEVER_WAIT, scriptGate } from '../script-gate';

export type AsyncSession = { [K in keyof Session]: Session[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never };

/** What DbHost needs of a UtilityProcess (a fake one in client.test.ts). */
type Child = { on(e: 'message', f: (m: HostReply | HostEvent) => void): unknown; once(e: 'exit', f: (code: number) => void): unknown; postMessage(m: HostRequest): void; kill(): boolean };
/** An idle data process answers an interrupt in well under a millisecond; one running a local (synchronous) query never
 *  reads it before the query ends, and Stop then kills it as before C4 (an unanswered interrupt only falls back to the kill).
 *  ponytail: every local Stop waits these 250 ms; db-host posting remote-run start/end events would let the main process
 *  interrupt only while a server call runs. */
const INTERRUPT_ANSWER_MS = 250;
type Pending = { method: string; args: unknown[]; resolve: (v: unknown) => void; reject: (e: Error) => void; owner?: string };
/** The work (a job of the status bar) a call is made for: calls made inside `callOwner.run(key, …)` carry it, so that Cancel of that work ends ITS calls and no other. */
export const callOwner = new AsyncLocalStorage<string>();

export class DbHost {
  readonly session: AsyncSession;
  state!: SessionState;
  private next = 1;
  /**
   * The calls in their order of arrival. Only the first one has been sent: the next one leaves when it answers (one call in
   * flight). A reply still in transit therefore means nothing else was sent, so a kill (Stop) can only end the call it
   * targets; the calls behind it never reached the data process and reject bc:cancelled safely. (The data process keeps
   * its own queue as defence in depth.)
   */
  private readonly pending = new Map<number, Pending>();
  private headMoved: (() => void)[] = []; // whenExecuting's and settles' waiters
  /** interrupt()s sent and not answered: outside `pending`, so their reply never calls sendHead() (F20). */
  private readonly interrupts = new Map<number, (v: boolean) => void>();
  /** PARALLEL_METHODS calls in flight: sent at once, outside `pending` (their reply never moves the queue). */
  private readonly parallel = new Map<number, Pending>();
  private rescued: Pending[] = []; // the reads that waited behind a call Stop killed: taken out of the queue, to be sent again to the next process
  private ending = false; // close() or kill(): the exit is expected
  private exitCode: number | null = null;
  private readonly exited: Promise<void>;

  /** Starts the data process and opens the base in it (checked or created first; errors reject as `bc:<code>`). */
  static async start(o: HostOpen, onEvent: (e: HostEvent) => void, onExit: (code: number) => void): Promise<{ host: DbHost; state: SessionState }> {
    // The data process runs code of the base (macros, rules, lookups): its heap is capped so that a runaway ends THIS process (the notice « the database engine stopped », the base is
    // intact: SQLite rolls the write back at the next open) and not the machine's memory. 4 GB: the most the largest honest work reaches (a 1,000,000-row import, export or sort keeps its rows in SQLite, not in the heap).
    const child = utilityProcess.fork(join(__dirname, 'db-host.js'), [], { serviceName: 'BaseCraft data', execArgv: ['--max-old-space-size=4096'] });
    const host = new DbHost(child, o, onEvent, onExit);
    try {
      host.state = (await host.call('open', [o])) as SessionState;
    } catch (e) {
      await host.kill();
      throw e;
    }
    return { host, state: host.state };
  }

  /** Test seam: a DbHost over a given process. */
  static attach(child: Child, o: HostOpen, onEvent: (e: HostEvent) => void, onExit: (code: number) => void): DbHost {
    return new DbHost(child, o, onEvent, onExit);
  }

  private constructor(private readonly child: Child, readonly opened: HostOpen, onEvent: (e: HostEvent) => void, onExit: (code: number) => void) {
    child.on('message', (m: HostReply | HostEvent) => {
      if ('event' in m) {
        // the content state is the main process's (ipc.ts): kept across the data process's own state changes
        if (m.event === 'stateChanged') this.state = { ...m.state, ...(this.state?.content ? { content: this.state.content } : {}) };
        onEvent(m);
        return;
      }
      const par = this.parallel.get(m.id);
      if (par) {
        this.parallel.delete(m.id);
        if (m.ok) par.resolve(m.value); else par.reject(Object.assign(new Error(m.message), { name: m.name }));
        return;
      }
      const stop = this.interrupts.get(m.id);
      if (stop) { stop(m.ok && m.value === true); return; }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.value);
      else p.reject(Object.assign(new Error(m.message), { name: m.name }));
      this.sendHead();
    });
    this.exited = new Promise((resolve) => {
      child.once('exit', (code) => {
        this.exitCode = code;
        const error = this.ending ? 'bc:cancelled' : 'bc:hostCrashed';
        for (const p of this.pending.values()) p.reject(new Error(error));
        this.pending.clear();
        for (const p of this.parallel.values()) p.reject(new Error(error));
        this.parallel.clear();
        for (const stop of [...this.interrupts.values()]) stop(false);
        for (const f of this.headMoved.splice(0)) f();
        if (!this.ending) onExit(code);
        resolve();
      });
    });
    // `then` stays undefined: the proxy must not look like a promise
    this.session = new Proxy({}, {
      get: (_, k) => (typeof k !== 'string' || k === 'then' ? undefined : (...args: unknown[]) => {
        const wait = READ_METHODS.has(k) || NEVER_WAIT.has(k) ? null : scriptGate.pass();
        return wait ? wait.then(() => this.call(k, args)) : this.call(k, args);
      }),   // a write that is not the script's waits for the script's transaction
    }) as AsyncSession;
  }

  private call(method: string, args: unknown[]): Promise<unknown> {
    if (this.exitCode !== null) return Promise.reject(new Error(this.ending ? 'bc:cancelled' : 'bc:hostCrashed'));
    const id = this.next++;
    if (PARALLEL_METHODS.has(method)) {
      return new Promise((resolve, reject) => {
        this.parallel.set(id, { method, args, resolve, reject });
        try { this.child.postMessage({ id, method, args } satisfies HostRequest); } catch (e) { this.parallel.delete(id); reject(e as Error); }
      });
    }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, args, resolve, reject, owner: callOwner.getStore() });
      if (this.pending.size === 1) this.sendHead();
    });
  }

  /** Sends the first pending call (the previous one answered); a message that cannot be sent rejects, and the next goes. */
  private sendHead(): void {
    for (const f of this.headMoved.splice(0)) f();
    const head = this.pending.entries().next().value;
    if (!head) return;
    const [id, p] = head;
    try { this.child.postMessage({ id, method: p.method, args: p.args } satisfies HostRequest); } catch (e) {
      this.pending.delete(id);
      p.reject(e as Error);
      this.sendHead();
    }
  }

  /** The oldest pending call to one of `methods` (the query that Stop ends), or null; of the work `owner` only, when it is given. */
  pendingCall(methods: ReadonlySet<string>, owner?: string): number | null {
    return this.pendingCalls(methods, owner)[0] ?? null;
  }
  /** Every pending call to one of `methods` (of the work `owner` only, when given), oldest first. */
  pendingCalls(methods: ReadonlySet<string>, owner?: string): number[] {
    return [...this.pending].filter(([, p]) => methods.has(p.method) && (owner === undefined || p.owner === owner)).map(([id]) => id);
  }
  /** A call that has not left yet (not the one the data process executes) is taken back: it rejects bc:cancelled and nothing was ever run. False if it is the executing one, or gone. */
  dropQueued(id: number): boolean {
    const p = this.pending.get(id);
    if (!p || this.isExecuting(id)) return false;
    this.pending.delete(id);
    p.reject(new Error('bc:cancelled'));
    return true;
  }
  /** The reads taken out of the queue by the last stop() that killed the process (once). */
  takeRescued(): Pending[] { return this.rescued.splice(0); }
  /** Sends reads that waited behind a killed call to this process: their callers get the answer as if nothing had happened. */
  adopt(calls: Pending[]): void {
    for (const p of calls) (p.owner === undefined ? this.call(p.method, p.args) : callOwner.run(p.owner, () => this.call(p.method, p.args))).then(p.resolve, p.reject);
  }

  /**
   * Out of the one-call-in-flight rule: answered by the data process at once, never touching the session's data (R12). True
   * when a remote statement was running and its cancel was sent. False when nothing remote runs, the process has exited, or
   * it has not answered within INTERRUPT_ANSWER_MS: a data process busy in SQLite (synchronous) cannot read the message.
   */
  interrupt(job?: string): Promise<boolean> {
    if (this.exitCode !== null) return Promise.resolve(false);
    const id = this.next++;
    return new Promise((resolve) => {
      const done = (v: boolean) => { clearTimeout(timer); this.interrupts.delete(id); resolve(v); };
      const timer = setTimeout(() => done(false), INTERRUPT_ANSWER_MS);
      this.interrupts.set(id, done);
      try { this.child.postMessage({ id, method: 'interrupt', args: job === undefined ? [] : [job] } satisfies HostRequest); } catch { done(false); }
    });
  }

  /** The call `id` has answered (either way) within `ms`. */
  settles(id: number, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const check = () => {
        if (this.pending.has(id)) { this.headMoved.push(check); return; }
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.headMoved = this.headMoved.filter((f) => f !== check);
        resolve(!this.pending.has(id));
      }, ms);
      check();
    });
  }

  /**
   * Stop of the executing call `id` (cancelCall, R12): its server statement is cancelled first (interrupt), and the process
   * lives on if the call settles within `waitMs`. Otherwise the kill, unless the call answered meanwhile or `current()` (the
   * caller still holds this host) is false. That check runs in the kill's own tick: once `id` has answered, sendHead() may
   * have sent the next call (a row save), which a kill would end after it committed. Resolves true once killed.
   */
  async stop(id: number, waitMs: number, current: () => boolean = () => true, keep: ReadonlySet<string> = new Set()): Promise<boolean> {
    if (await this.interrupt() && await this.settles(id, waitMs)) return false;
    if (!current() || !this.isExecuting(id)) return false;
    // the calls behind it never reached the data process: the reads among them (`keep`) are not ended with it, they go again to the next one (writes are refused as before)
    for (const [k, p] of [...this.pending]) if (k !== id && keep.has(p.method)) { this.pending.delete(k); this.rescued.push(p); }
    await this.kill();
    return true;
  }

  /** This call is the one sent to the data process (the calls before it have answered). */
  isExecuting(id: number): boolean { return this.pending.keys().next().value === id; }

  /** Resolves true once the call is the one sent (the calls before it finished), false if it ended first. */
  async whenExecuting(id: number): Promise<boolean> {
    while (this.pending.has(id) && !this.isExecuting(id)) await new Promise<void>((r) => this.headMoved.push(r));
    return this.pending.has(id);
  }

  /** Closes the session (database, lock) after the calls already queued, then ends the process; killed after timeoutMs. */
  async close(timeoutMs = 3000): Promise<void> {
    if (this.exitCode !== null) return;
    this.ending = true;
    const timer = setTimeout(() => this.child.kill(), timeoutMs);
    try { await this.call('close', []); } catch (e) { console.error(e); }
    this.child.kill();
    await this.exited;
    clearTimeout(timer);
  }

  /** Ends the process at once: pending calls reject bc:cancelled; SQLite rolls an interrupted write back at the next open.
   *  Resolves once the process has exited (its file handles are released). */
  kill(): Promise<void> {
    this.ending = true;
    if (this.exitCode === null) this.child.kill();
    return this.exited;
  }
}
