// What may wait in the server's memory to be sent to browsers: one budget for the whole server and a share per account. A call that would fill them waits BEFORE it is computed (`acquire`), the bytes are held from the moment an answer is queued until the socket has taken each slice (`Outbox`), and a connection that takes no slice for a minute is closed (`Stall`). An account with nothing held is always let through (one large answer is allowed).

export const MB = 1024 ** 2;
export const DEFAULT_BUDGET = { total: 96 * MB, account: 32 * MB, reserve: 16 * MB };
/** An answer under this size does not wait behind large ones for the server's total (it still counts in its account's share). */
export const SMALL = 256 * 1024;
/** Large calls of one account computed at the same time, whatever their expected size says. */
export const MAX_RUNNING = 4;
/** And in the whole server: what is computed at the same time is bounded whatever the estimates are worth; a slot is given back when the answer is computed, not when it has been sent. */
export const MAX_RUNNING_ALL = 6;
/** What an account with nothing waiting is always let through for. */
export const ENTITLED = 8 * MB;
/** What the accounts let in that way may hold all together: past it they wait as the others. */
export const ENTITLED_POOL = 64 * MB;

interface Waiter { account: string; n: number; since: number; go: () => void }

export class Budget {
  private total = 0;
  private by = new Map<string, number>();
  private queue: Waiter[] = [];
  private runningAll = 0;
  private entitled = new Set<string>(); // accounts let in by that rule, until what they hold is gone
  private entitledHeld(): number { let n = 0; for (const a of this.entitled) n += this.held(a); return n; }
  private running = new Map<string, number>(); // large calls of an account that hold room and have not given it back
  constructor(readonly max = DEFAULT_BUDGET, private readonly now: () => number = Date.now) {}
  held(account: string): number { return this.by.get(account) ?? 0; }
  all(): number { return this.total; }
  queued(account?: string): number { return account === undefined ? this.queue.length : this.queue.filter((w) => w.account === account).length; }
  private fits(account: string, n: number): boolean {
    const h = this.held(account);
    if (n >= SMALL && (this.runningAll >= MAX_RUNNING_ALL || (this.running.get(account) ?? 0) >= MAX_RUNNING)) return false; // an estimate that is too low cannot start a crowd of large calls
    if (h === 0 && n <= ENTITLED && this.entitledHeld() + n <= ENTITLED_POOL) return true; // an account with nothing waiting gets a page of ordinary size, whoever else fills the server
    return (h === 0 || h + n <= this.max.account) && (n < SMALL || this.total === 0 || this.total + n <= this.max.total);
  }
  private begin(account: string, n: number): void { if (this.held(account) === 0 && n <= ENTITLED && !(this.total + n <= this.max.total || this.total === 0)) this.entitled.add(account); this.hold(account, n); if (n >= SMALL) { this.runningAll++; this.running.set(account, (this.running.get(account) ?? 0) + 1); } }
  private end(account: string, n: number): void { if (n >= SMALL) { this.runningAll--; const r = (this.running.get(account) ?? 1) - 1; if (r > 0) this.running.set(account, r); else this.running.delete(account); } this.free(account, n); }
  hold(account: string, n: number): void { if (n > 0) { this.total += n; this.by.set(account, this.held(account) + n); } }
  free(account: string, n: number): void {
    if (n <= 0) return;
    this.total = Math.max(0, this.total - n);
    const h = this.held(account) - n;
    if (h > 0) this.by.set(account, h); else { this.by.delete(account); this.entitled.delete(account); }
    this.admit();
  }
  private admit(): void {
    for (const w of [...this.queue]) if (this.fits(w.account, w.n)) { this.queue.splice(this.queue.indexOf(w), 1); this.begin(w.account, w.n); w.go(); }
  }
  /** Waits for room for `n` bytes (a call about to be computed). Resolves with the function that gives them back, or null after `timeoutMs` or when `signal` ends (nothing is held then). */
  acquire(account: string, n: number, timeoutMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
    return new Promise((resolve) => {
      let done = false;
      const release = () => { if (!done) return; done = false; this.end(account, n); };
      if (signal?.aborted) return resolve(null);
      if (this.fits(account, n)) { this.begin(account, n); done = true; return resolve(release); }
      const w: Waiter = { account, n, since: this.now(), go: () => { clearTimeout(timer); signal?.removeEventListener('abort', leave); done = true; resolve(release); } };
      const leave = () => { clearTimeout(timer); signal?.removeEventListener('abort', leave); const i = this.queue.indexOf(w); if (i >= 0) this.queue.splice(i, 1); resolve(null); };
      const timer = setTimeout(leave, timeoutMs);
      signal?.addEventListener('abort', leave, { once: true });
      this.queue.push(w);
    });
  }
}

/** Bytes handed to the socket at a time: one slice is one write, its callback is true progress and true back pressure. */
export const SLICE = 32 * 1024;
/** A connection to which no slice has been taken for this long while some wait is closed: it reads nothing at all. */
export const STALL_MS = 60_000;

/** Something that waits to be taken by a browser: whether it does, when the last slice went, how to cut it. */
export interface Watched { waiting(): boolean; progress: number; cut(): void }
/** Closes the connections that read nothing: the one reason a connection is closed. Called every second. */
export class Stall {
  private list = new Set<Watched>();
  constructor(private readonly now: () => number = Date.now, private readonly after = STALL_MS) {}
  add(w: Watched): () => void { this.list.add(w); return () => { this.list.delete(w); }; }
  sweep(): void { for (const w of [...this.list]) if (w.waiting() && this.now() - w.progress > this.after) { this.list.delete(w); w.cut(); } }
}

/** The end of the slice of `text` that starts at `from` (a pair of surrogates is never cut in two). */
const cutAt = (text: string, from: number): number => {
  let end = Math.min(text.length, from + SLICE);
  if (end < text.length && (text.charCodeAt(end - 1) & 0xfc00) === 0xd800) end--;
  return end;
};

/** The sending side of one WebSocket: messages go out one after the other, a large one in fragments of one slice, the next slice given to the socket when the socket took the last. What is not
 *  given yet waits here and is counted in the budget exactly (a push comes after the message in progress: the protocol allows nothing between two fragments). */
export class Outbox {
  private q: { text: string; at: number; left: number }[] = [];
  progress: number;
  constructor(private readonly ws: { readyState: number; send(data: string, cb?: (e?: Error) => void): void; send(data: string, o: { fin: boolean }, cb?: (e?: Error) => void): void },
    private readonly account: string, private readonly budget: Budget, private readonly now: () => number = Date.now) { this.progress = now(); }
  waiting(): boolean { return this.q.length > 0; }
  send(text: string): void {
    const m = { text, at: 0, left: Buffer.byteLength(text) };
    this.budget.hold(this.account, m.left);
    if (this.q.push(m) === 1) { this.progress = this.now(); this.pump(); }
  }
  private pump(): void {
    const m = this.q[0];
    if (!m) return;
    if (this.ws.readyState !== 1) return this.close();
    const from = m.at, end = cutAt(m.text, from), last = end >= m.text.length, piece = from === 0 && last ? m.text : m.text.slice(from, end);
    m.at = end;
    const done = (err?: Error) => {
      this.progress = this.now();
      const give = Math.min(m.left, last ? m.left : Buffer.byteLength(piece)); // after a close nothing is left to give back
      m.left -= give; this.budget.free(this.account, give);
      if (err) return this.close();
      if (last) this.q.shift();
      this.pump();
    };
    if (from === 0 && last) this.ws.send(piece, done); else this.ws.send(piece, { fin: last }, done);
  }
  /** The socket is gone: what waited is given back. */
  close(): void { for (const m of this.q) { this.budget.free(this.account, m.left); m.left = 0; } this.q = []; }
}
