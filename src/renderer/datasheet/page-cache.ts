// Lignes lues par pages, à la demande de la grille. Après invalidate, les anciennes lignes restent affichées
// jusqu'à l'arrivée des nouvelles (pas de clignotement) ; une nouvelle structure de table demande un nouveau cache.
import type { RowPage } from '../../shared/api';

type Row = RowPage['rows'][number];

// ponytail: Find and copy (Select All) read their rows here, in the renderer, and pages are never evicted: past this many
// rows they stop (the first ones of the current order). Upgrade path: a server-side search (and copy) in the data process.
export const MAX_LOADED_ROWS = 100_000;

/** A queued page not asked again within this many ms of the newest ask (one paint asks for all its pages within a few ms) is one the view moved past. */
const STALE_MS = 50;

export class PageCache {
  private pages = new Map<number, Row[]>();
  private stale = new Map<number, Row[]>(); // shown while a page is (re)loaded
  private loading = new Map<number, number>(); // page → request number; a failed page stays here until invalidate
  private reread = new Set<number>(); // written while loading: the reply may predate the write
  private settled = new Map<number, Promise<void>>(); // page → resolves when its load ended (loaded, failed or dropped)
  private requests = 0;
  private writes = 0; // set() and invalidate() count: a reread that saw one is dropped
  private loaded: (() => void)[] = [];
  private failed: ((e: unknown) => void)[] = [];

  /** Pages the grid asked for and no read was sent for yet (scroll mode only): the newest ask goes first, the ones the view
   *  moved past are dropped, never read. */
  private queued = new Map<number, { id: number; stamp: number; done: () => void }>();
  private inFlight = 0; // scroll reads sent and not answered: one at a time, so the data process never holds a pile of them
  private pumping = false;
  private closed = false;

  /** `scroll`: the cache of a datasheet read by scrolling. A page is read one at a time, the latest asked first, and a page
   *  the view moved past before its turn is never read (get asks again for every page on screen at each paint). ensure() is
   *  never dropped: Find, Replace All, copy and exports wait for their pages. */
  constructor(private readonly fetch: (offset: number, limit: number) => Promise<RowPage>, private readonly pageSize = 200, private readonly scroll = false) {}

  /** The view is closed: no queued read is sent any more (the one in flight ends alone). */
  dispose(): void {
    this.closed = true;
    for (const q of this.queued.values()) q.done();
    this.queued.clear();
  }

  /** The row, or undefined while its page loads (the load starts here). */
  get(rowIndex: number): Row | undefined {
    const p = Math.floor(rowIndex / this.pageSize);
    const i = rowIndex % this.pageSize;
    const page = this.pages.get(p);
    if (page) return page[i];
    const q = this.queued.get(p);
    if (q) q.stamp = performance.now();
    else if (!this.loading.has(p)) this.load(p);
    return this.stale.get(p)?.[i];
  }

  /** False while the row comes from before an invalidate (sort, delete): its index may now hold another record. */
  fresh(rowIndex: number): boolean {
    return this.pages.has(Math.floor(rowIndex / this.pageSize));
  }

  /** A row just written: shown at once, without reloading its page. */
  set(rowIndex: number, row: Row): void {
    const p = Math.floor(rowIndex / this.pageSize);
    let page = this.pages.get(p) ?? this.stale.get(p);
    if (!page) this.stale.set(p, (page = []));
    page[rowIndex % this.pageSize] = row;
    if (this.loading.has(p)) this.reread.add(p);
    this.writes++;
  }

  onLoaded(cb: () => void): void { this.loaded.push(cb); }
  onError(cb: (e: unknown) => void): void { this.failed.push(cb); }

  invalidate(): void {
    for (const [p, rows] of this.pages) this.stale.set(p, rows);
    this.pages.clear();
    this.loading.clear(); // replies to earlier requests are dropped
    for (const q of this.queued.values()) q.done();
    this.queued.clear();
    this.reread.clear();
    this.writes++;
  }

  /** A refresh (another workstation wrote): unlike invalidate, the loaded pages stay fresh, so editable (a key typed meanwhile is
   *  not lost on a read-only row), while they are read again. Resolves the swap that puts the new rows in at once; null when a
   *  row was written or the cache invalidated meanwhile (the reply may predate it: read again later); undefined past one
   *  screen of pages (invalidate then). The swap itself does nothing and returns false after such a write. */
  async rereadPages(): Promise<(() => boolean) | null | undefined> {
    // A page still loading is read again too: its reply may predate the refresh. One asked meanwhile is newer: left as it is.
    const ps = [...new Set([...this.pages.keys(), ...this.loading.keys()])];
    // ponytail: past 4 pages (Find or Select All read them) the old way, which locks the rows until reread; upgrade path: the visible pages only
    if (ps.length > 4) return undefined;
    const writes = this.writes;
    const got = await Promise.all(ps.map((p) => this.fetch(p * this.pageSize, this.pageSize)));
    if (this.writes !== writes) return null;
    return () => {
      if (this.writes !== writes) return false;
      // Not invalidate: it would make a page loaded meanwhile read-only again (a key typed then was lost).
      ps.forEach((p, i) => { this.pages.set(p, got[i]!.rows); this.stale.delete(p); this.loading.delete(p); this.reread.delete(p); });
      this.writes++;
      this.loaded.forEach((cb) => cb());
      return true;
    };
  }

  /** Resolves once the pages of rows first..last are loaded (a failed or dropped load ends the wait, the rows stay absent).
   *  Pages are read four at a time, never all at once; a page already loading is waited for, not read again. Rows from
   *  MAX_LOADED_ROWS on are not read: resolves true when the range reached them. */
  async ensure(first: number, last: number, aborted: () => boolean = () => false): Promise<boolean> {
    const capped = last >= MAX_LOADED_ROWS;
    last = Math.min(last, MAX_LOADED_ROWS - 1);
    const todo: number[] = [];
    for (let p = Math.floor(first / this.pageSize); p <= Math.floor(last / this.pageSize); p++) if (!this.pages.has(p)) todo.push(p);
    for (let i = 0; i < todo.length && !aborted(); i += 4) {
      await Promise.all(todo.slice(i, i + 4).map((p) => {
        const q = this.queued.get(p);
        if (q) { this.queued.delete(p); this.send(p, q.id, false, q.done); } // waited for: sent now, never dropped
        else if (!this.loading.has(p)) this.load(p, true);
        return this.settled.get(p);
      }));
    }
    return capped;
  }

  private load(p: number, now = false): void {
    const id = ++this.requests;
    this.loading.set(p, id);
    let done!: () => void;
    this.settled.set(p, new Promise<void>((r) => { done = r; }));
    if (this.scroll && !now) {
      if (this.closed) { this.loading.delete(p); done(); return; }
      this.queued.set(p, { id, stamp: performance.now(), done });
      if (!this.pumping) { this.pumping = true; queueMicrotask(() => { this.pumping = false; this.pump(); }); }
      return;
    }
    this.send(p, id, false, done);
  }

  /** Sends the newest asked page when no scroll read is in flight; drops the ones asked before the view's last paint. */
  private pump(): void {
    if (this.inFlight > 0 || this.closed) return;
    let newest = -1;
    let pick = -1;
    for (const [p, q] of this.queued) if (q.stamp >= newest) { newest = q.stamp; pick = p; }
    if (pick < 0) return;
    let dropped = false;
    for (const [p, q] of this.queued) {
      if (p === pick || q.stamp >= newest - STALE_MS) continue;
      this.queued.delete(p);
      if (this.loading.get(p) === q.id) this.loading.delete(p);
      q.done();
      dropped = true;
    }
    const q = this.queued.get(pick)!;
    this.queued.delete(pick);
    this.inFlight++;
    this.send(pick, q.id, true, q.done);
    if (dropped) this.loaded.forEach((cb) => cb()); // a repaint asks again for what is still on screen
  }

  private send(p: number, id: number, counted: boolean, done: () => void): void {
    const end = () => { if (counted) { this.inFlight--; queueMicrotask(() => this.pump()); } };
    this.fetch(p * this.pageSize, this.pageSize).then(
      (r) => {
        end();
        if (this.loading.get(p) !== id) { done(); return; }
        this.loading.delete(p);
        if (this.reread.delete(p)) { done(); this.load(p); return; }
        this.pages.set(p, r.rows);
        this.stale.delete(p);
        this.loaded.forEach((cb) => cb());
        done();
      },
      (e) => { end(); if (this.loading.get(p) === id) this.failed.forEach((cb) => cb(e)); done(); },
    );
  }
}
