import type { RowPage } from '../../shared/api';
import { MAX_LOADED_ROWS, PageCache } from './page-cache';

const flush = () => new Promise((r) => setTimeout(r, 0));
const rows = (offset: number, n: number, tag = '') =>
  ({ rows: Array.from({ length: n }, (_, i) => ({ rowid: offset + i + 1, values: [`${tag}${offset + i}`] })) });

describe('PageCache', () => {
  it('page cache fetches each page once and refetches after invalidate', async () => {
    const fetch = vi.fn().mockResolvedValue({ rows: [] }); const c = new PageCache(fetch);
    c.get(0); c.get(150); await flush(); expect(fetch).toHaveBeenCalledTimes(1); expect(fetch).toHaveBeenCalledWith(0, 200);
    c.invalidate(); c.get(0); await flush(); expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('serves loaded rows and tells when a page arrives', async () => {
    const fetch = vi.fn((o: number, n: number) => Promise.resolve(rows(o, n)));
    const c = new PageCache(fetch, 10);
    const loaded = vi.fn();
    c.onLoaded(loaded);
    expect(c.get(12)).toBeUndefined();
    await flush();
    expect(fetch).toHaveBeenCalledWith(10, 10);
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(c.get(12)).toEqual({ rowid: 13, values: ['12'] });
  });

  it('ensure loads the pages of a range, four at a time, without reading a page twice', async () => {
    let running = 0, peak = 0;
    const fetch = vi.fn(async (o: number, n: number) => { peak = Math.max(peak, ++running); await flush(); running--; return rows(o, n); });
    const c = new PageCache(fetch, 10);
    c.get(0); // page 0 already in flight
    await c.ensure(0, 119);
    expect(fetch).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(5); // four of ensure + the page read by get
    expect(c.get(115)).toEqual({ rowid: 116, values: ['115'] });
    await c.ensure(0, 119);
    expect(fetch).toHaveBeenCalledTimes(12);
  });

  it('ensure (Find, Select All) loads at most MAX_LOADED_ROWS rows and tells when it stopped there', async () => {
    expect(MAX_LOADED_ROWS).toBe(100_000);
    let end = 0;
    const fetch = vi.fn(async (o: number, n: number) => { end = Math.max(end, o + n); return { rows: [] }; });
    const c = new PageCache(fetch, 1000);
    expect(await c.ensure(0, 99_999)).toBe(false);
    expect(await c.ensure(0, 249_999)).toBe(true);
    expect(end).toBe(MAX_LOADED_ROWS);
    expect(fetch).toHaveBeenCalledTimes(100);
    expect(await c.ensure(150_000, 160_000)).toBe(true); // wholly beyond: nothing read
    expect(fetch).toHaveBeenCalledTimes(100);
  });

  it('ensure ends when a page fails', async () => {
    const c = new PageCache(() => Promise.reject(new Error('x')), 10);
    c.onError(() => {});
    await c.ensure(0, 25);
    expect(c.get(5)).toBeUndefined();
  });

  it('keeps showing the previous rows while it reloads', async () => {
    let tag = 'a';
    const c = new PageCache((o, n) => Promise.resolve(rows(o, n, tag)), 10);
    c.get(0); await flush();
    tag = 'b';
    expect(c.fresh(3)).toBe(true);
    c.invalidate();
    expect(c.get(3)).toEqual({ rowid: 4, values: ['a3'] });
    expect(c.fresh(3)).toBe(false); // shown, but not to be edited: the index may now hold another record
    await flush();
    expect(c.get(3)).toEqual({ rowid: 4, values: ['b3'] });
    expect(c.fresh(3)).toBe(true);
  });

  it('a reply to a request made before invalidate is dropped', async () => {
    let resolve!: (p: RowPage) => void;
    const fetch = vi.fn().mockImplementationOnce(() => new Promise((r) => { resolve = r; })).mockResolvedValue(rows(0, 5, 'new'));
    const c = new PageCache(fetch, 10);
    c.get(0);
    c.invalidate();
    c.get(0);
    await flush();
    resolve(rows(0, 5, 'old'));
    await flush();
    expect(c.get(0)?.values).toEqual(['new0']);
  });

  it('set patches a row; a page still loading is read again', async () => {
    const replies: ((p: RowPage) => void)[] = [];
    const fetch = vi.fn(() => new Promise<RowPage>((r) => replies.push(r)));
    const c = new PageCache(fetch, 10);
    c.set(2, { rowid: 3, values: ['patched'] }); // not loaded: shown until the page arrives
    expect(c.get(2)).toEqual({ rowid: 3, values: ['patched'] });
    expect(fetch).toHaveBeenCalledTimes(1);
    c.set(2, { rowid: 3, values: ['again'] }); // the request in flight may predate the write
    replies[0](rows(0, 5, 'stale'));
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    replies[1](rows(0, 5, 'fresh'));
    await flush();
    expect(c.get(2)?.values).toEqual(['fresh2']);
    c.set(2, { rowid: 3, values: ['x'] });
    expect(c.get(2)?.values).toEqual(['x']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('a failed page is reported once and not retried until invalidate', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('bc:unsupportedTable')).mockResolvedValue(rows(0, 1));
    const c = new PageCache(fetch, 10);
    const err = vi.fn();
    c.onError(err);
    c.get(0); await flush();
    c.get(0); await flush();
    expect(err).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    c.invalidate(); c.get(0); await flush();
    expect(c.get(0)).toEqual({ rowid: 1, values: ['0'] });
  });

  it('reread: the loaded pages stay fresh (editable) while read again, then are swapped in at once', async () => {
    let tag = '';
    const fetch = vi.fn((o: number, n: number) => Promise.resolve(rows(o, n, tag)));
    const c = new PageCache(fetch, 10);
    c.get(0); c.get(12); await flush();
    tag = 'new';
    const reading = c.rereadPages();
    expect(c.fresh(3)).toBe(true);
    expect(c.get(3)).toEqual({ rowid: 4, values: ['3'] });
    const swap = await reading;
    expect(c.get(3)?.values).toEqual(['3']); // nothing changes before the swap
    expect(swap!()).toBe(true);
    expect(c.fresh(3)).toBe(true);
    expect(c.get(3)?.values).toEqual(['new3']);
    expect(c.get(12)?.values).toEqual(['new12']);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('reread gives no swap when a row was written or the cache invalidated meanwhile', async () => {
    const fetch = vi.fn((o: number, n: number) => Promise.resolve(rows(o, n)));
    const c = new PageCache(fetch, 10);
    c.get(0); await flush();
    const written = c.rereadPages();
    c.set(2, { rowid: 3, values: ['mine'] });
    expect(await written).toBeNull();
    const dropped = c.rereadPages();
    c.invalidate();
    expect(await dropped).toBeNull();
  });

  it('reread: a page loading when it starts is read again with it, a page asked meanwhile stays: both fresh after the swap', async () => {
    let tag = '';
    const replies: (() => void)[] = [];
    const fetch = vi.fn((o: number, n: number) => { const t = tag; return new Promise<RowPage>((r) => replies.push(() => r(rows(o, n, t)))); });
    const c = new PageCache(fetch, 10);
    c.get(0); // loading (a save's invalidate), its reply may predate the refresh
    tag = 'new';
    const reading = c.rereadPages();
    c.get(12); // asked after the refresh began: a newer read
    replies.splice(0).forEach((r) => r());
    await flush();
    expect(c.fresh(3) && c.fresh(12)).toBe(true);
    expect(c.get(3)?.values).toEqual(['3']);
    const swap = await reading;
    expect(swap!()).toBe(true);
    expect(c.fresh(3)).toBe(true); // a key typed now goes into the row (never a read-only row until read again)
    expect(c.get(3)?.values).toEqual(['new3']);
    expect(c.fresh(12)).toBe(true);
    expect(c.get(12)?.values).toEqual(['new12']);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('reread of more pages than one screen leaves it to invalidate', async () => {
    const fetch = vi.fn((o: number, n: number) => Promise.resolve(rows(o, n)));
    const c = new PageCache(fetch, 10);
    for (let p = 0; p < 5; p++) c.get(p * 10);
    await flush();
    expect(await c.rereadPages()).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  describe('scroll mode', () => {
    const slow = (ms: number) => { const calls: number[] = []; const f = vi.fn(async (o: number, n: number) => { calls.push(o); await new Promise((r) => setTimeout(r, ms)); return rows(o, n); }); return { f, calls }; };

    it('reads one page at a time and never reads the pages the view moved past', async () => {
      vi.useFakeTimers();
      try {
        const { f, calls } = slow(300);
        const c = new PageCache(f, 10, true);
        c.get(0); // first page: sent at once
        await vi.advanceTimersByTimeAsync(0);
        for (let p = 1; p <= 20; p++) { c.get(p * 10); await vi.advanceTimersByTimeAsync(100); } // a wheel: a step each 100 ms, a read lasts 300 ms
        c.get(200); c.get(210); // the last paint: two pages on screen
        await vi.advanceTimersByTimeAsync(2000);
        expect(calls.length).toBeLessThan(12);
        expect(calls).toContain(200);
        expect(calls).toContain(210);
        expect(calls[calls.length - 1]).toBeGreaterThanOrEqual(200);
      } finally { vi.useRealTimers(); }
    });

    it('ensure sends and waits for its pages, whatever the view does', async () => {
      const { f, calls } = slow(5);
      const c = new PageCache(f, 10, true);
      c.get(50); // queued, then asked by ensure
      await c.ensure(0, 59);
      expect([...calls].sort((a, b) => a - b)).toEqual([0, 10, 20, 30, 40, 50]);
      expect(c.get(55)).toEqual({ rowid: 56, values: ['55'] });
    });

    it('dispose sends no queued read and settles the waiters', async () => {
      const { f, calls } = slow(20);
      const c = new PageCache(f, 10, true);
      c.get(0); await flush();
      c.get(10); c.get(20);
      c.dispose();
      await new Promise((r) => setTimeout(r, 80));
      expect(calls).toEqual([0]);
      c.get(30);
      await flush();
      expect(calls).toEqual([0]);
    });
  });
});
