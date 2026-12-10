// While a script's transaction is open, every write that is not the script's waits here, in order, and runs after the commit or the rollback: nothing of the
// user's (a datasheet edit, an import, a Compact, a design save, a browser of the web server...) can enter the transaction and be undone with it.
// The session funnel (db-host/client.ts) calls pass() before each write call; the renderer says by scriptRun() that a handler of the script is under
// way, and the calls it makes then (IPC handlers, run in tag()) belong to the script, as do the forms it drives and the data macros they start.
import { AsyncLocalStorage } from 'node:async_hooks';
import { SCRIPT_TRANSACTION_LIMIT_MS } from '../shared/api';

const own = new AsyncLocalStorage<true>();
export const NOTICE_AFTER_MS = 1000;                          // a wait longer than this is told to the status bar
export const REFUSE_AFTER_MS = SCRIPT_TRANSACTION_LIMIT_MS + 3000; // the transaction's own limit (rolled back, lost) plus a margin: a wait that would never end

type Waiter = { go: () => void; stop: (e: Error) => void };
export class ScriptGate {
  private depth = 0;
  private active = 0;
  private lostTx = false;
  private waiters: Waiter[] = [];
  /** Told when a wait passes NOTICE_AFTER_MS (true) and when no write waits any more (false). */
  onWaiting: ((waiting: boolean) => void) | null = null;
  constructor(private readonly noticeMs = NOTICE_AFTER_MS, private readonly refuseMs = REFUSE_AFTER_MS) {}

  /** The levels of the script's transaction, as the session says them. */
  setDepth(depth: number): void {
    this.depth = depth;
    if (depth === 0) this.release();
  }
  /** A handler of the script begins (true) or ends (false) in the renderer. */
  run(on: boolean): void { this.active = Math.max(0, this.active + (on ? 1 : -1)); }
  /** Runs `fn` (a call coming from the renderer) as the script's when a handler of the script is under way. */
  tag<T>(fn: () => T): T { return this.active > 0 ? own.run(true, fn) : fn(); }
  /** The base was closed or its process lost: its transaction is gone. */
  reset(): void { this.depth = 0; this.active = 0; this.lostTx = false; this.release(); }
  /** The data process was restarted by a Cancel: a transaction that was open is rolled back with the old one. The script goes on (its handlers still run), but
   *  every call it makes in that transaction is refused (bc:transactionLost) until its rollback or end: the new process would otherwise write them outside any transaction. */
  restarted(): void { this.lostTx = this.depth > 0 || this.lostTx; this.depth = 0; this.release(); }
  /** True from a restart that rolled the script's transaction back, until the script says rollback or end. */
  get lost(): boolean { return this.lostTx; }
  clearLost(): void { this.lostTx = false; }

  /** Null for the script's own writes or when no transaction is open; else a promise that resolves when the transaction ends (rejects bc:transactionWait after the limit). */
  pass(): Promise<void> | null {   // null: nothing to wait for (the caller goes on at once, so the order of the calls stays as issued)
    if (this.lostTx && own.getStore()) return Promise.reject(new Error('bc:transactionLost'));   // the script's transaction is gone: nothing it writes is written on its own
    if (this.depth === 0 || own.getStore()) return null;
    return new Promise<void>((resolve, reject) => {
      let told = false;
      const notice = setTimeout(() => { told = true; this.onWaiting?.(true); }, this.noticeMs);
      const refuse = setTimeout(() => { fin(); reject(new Error(`bc:transactionWait||${Math.round(this.refuseMs / 1000)}`)); }, this.refuseMs);
      const w: Waiter = { go: () => { fin(); resolve(); }, stop: (e) => { fin(); reject(e); } };
      const fin = () => {
        clearTimeout(notice); clearTimeout(refuse);
        this.waiters = this.waiters.filter((x) => x !== w);
        if (told && this.waiters.length === 0) this.onWaiting?.(false);
      };
      this.waiters.push(w);
    });
  }
  private release(): void { for (const w of [...this.waiters]) w.go(); }
}

export const scriptGate = new ScriptGate();

/** The session methods that do not write (or are the script's own control): they never wait. Every other method of the host waits for a script's transaction. */
export const NEVER_WAIT: ReadonlySet<string> = new Set([
  'scriptTransaction', 'takeOverLock', 'tick', 'dataStamp', 'close', 'interrupt', 'open',
  'exportText', 'exportRowCount', 'exportExcel', 'exportMarkup', 'inspectLinkFile', 'inspectAccessImport', 'inspectServer', 'serverKeys', 'odbcDsns', 'inspectOdbc',
  'loginDefaults', 'login', 'setCredential', 'unlockAccess', 'listLinks', 'importPreview', 'importExcelPreview',
]);
