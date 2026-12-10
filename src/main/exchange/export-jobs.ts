// The long operations that run (the status bar's box): one entry per export, import, copy, compact… from the moment it starts to its end.
// Exports keep their rule: the same file is never written by two exports at once (they would share its temporary file).
// Progress goes out at most TEN times a second (the last value always follows), so that following a job costs nothing.
import { isBoxed, type ExportJob, type JobKind } from '../../shared/exchange';

export const PROGRESS_EVERY_MS = 100;
export interface JobOptions {
  kind?: JobKind;
  /** Cancel undoes the operation (an export, or an import rolled back); absent: a job that cannot be undone shows no Cancel. */
  cancellable?: boolean;
  /** The operation has its own dialog with the same bar and numbers. */
  blocking?: boolean;
  /** What Cancel does (absent: an export, interrupted by its id in the data process). */
  cancel?: () => void | Promise<void>;
  /** The job began before it was registered (a late job): the delay before it shows counts from there. */
  since?: number;
  /** The work's own identity, when the object's name does not tell works apart (two ad-hoc SQL queries have no name): Cancel of one never touches the other. Default: kind and object. */
  key?: string;
}

export class ExportJobs {
  private readonly map = new Map<string, ExportJob>();
  private readonly cancels = new Map<string, () => void | Promise<void>>();
  private n = 0;
  private sentAt = -Infinity;
  private pending: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly notify: (jobs: ExportJob[]) => void, private readonly now: () => number = Date.now, private readonly platform: NodeJS.Platform = process.platform) {}
  private key(file: string): string { return this.platform === 'win32' || this.platform === 'darwin' ? file.toLowerCase() : file; }
  private isExport(j: ExportJob): boolean { return j.kind === undefined || j.kind === 'export'; }
  /** The jobs that take the window (exports, copies of the base, Compact, Split: the other jobs never stop the application from closing a document or starting an export). */
  get size(): number { let n = 0; for (const j of this.map.values()) if (isBoxed(j)) n++; return n; }
  private readonly idlers: (() => void)[] = [];
  /** Resolves when no boxed job runs (at once when none does): a write of a script of the window waits for the export in progress, so the file is one state. */
  idle(): Promise<void> { return this.size === 0 ? Promise.resolve() : new Promise((ok) => { this.idlers.push(ok); }); }
  /** Every job. */
  get count(): number { return this.map.size; }
  list(): ExportJob[] { return [...this.map.values()].map((j) => ({ ...j })); }
  /** The jobs that were running when a page loaded: their own page is gone (reloaded), the end of an export, a Save As, a backup, Compact, Split is told to the new one. */
  private readonly lost = new Set<string>();
  adoptRunning(): ExportJob[] { for (const j of this.map.values()) if (isBoxed(j)) this.lost.add(j.id); return this.list(); }
  isLost(id: string): boolean { return this.lost.has(id); }
  private send(): void {
    clearTimeout(this.pending); this.pending = undefined;
    this.sentAt = this.now();
    this.notify(this.list());
  }
  /** Registers a job on `object`; for an export, `file` is where it writes (bc:exportRunning when an export to that file already runs). */
  begin(object: string, file: string, o: JobOptions = {}): ExportJob {
    const kind = o.kind ?? 'export';
    if (kind === 'export') for (const j of this.map.values()) if (this.isExport(j) && this.key(j.file) === this.key(file)) throw new Error('bc:exportRunning');
    const job: ExportJob = { id: `x${++this.n}`, object, file, done: 0, total: null, cancelling: false, started: o.since ?? this.now(),
      ...(kind === 'export' ? {} : { kind, cancellable: o.cancellable === true }), ...(o.blocking ? { blocking: true } : {}) };
    this.map.set(job.id, job);
    if (o.cancel) this.cancels.set(job.id, o.cancel);
    this.send();
    return { ...job };
  }
  progress(id: string, done: number, total: number): void {
    const j = this.map.get(id);
    if (!j) return;
    j.done = done; j.total = total;
    const wait = PROGRESS_EVERY_MS - (this.now() - this.sentAt);
    if (wait <= 0) this.send();
    else if (this.pending === undefined) this.pending = setTimeout(() => { this.pending = undefined; this.send(); }, wait);
  }
  markCancelling(id: string): boolean {
    const j = this.map.get(id);
    if (!j) return false;
    j.cancelling = true;
    this.send();
    return true;
  }
  /** What Cancel does for this job when it is not an export's interrupt. */
  cancelOf(id: string): (() => void | Promise<void>) | undefined { return this.cancels.get(id); }
  kindOf(id: string): JobKind | undefined { const j = this.map.get(id); return j ? j.kind ?? 'export' : undefined; }
  end(id: string): void {
    this.cancels.delete(id); this.lost.delete(id);
    if (this.map.delete(id)) { this.send(); if (this.size === 0) for (const ok of this.idlers.splice(0)) ok(); }
  }
}
