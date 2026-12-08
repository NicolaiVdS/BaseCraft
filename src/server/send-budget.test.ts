import { describe, expect, it } from 'vitest';
import { Budget, MB, Outbox, SLICE, Stall } from './send-budget';

const tick = () => new Promise((r) => setTimeout(r, 5));
describe('the send budget', () => {
  it('lets an account with nothing held through whatever it asks, and holds the others to their share and to the total', async () => {
    const b = new Budget({ total: 100 * MB, account: 40 * MB, reserve: 8 * MB });
    const big = await b.acquire('a', 60 * MB, 100); // one large answer is allowed
    expect(big).not.toBeNull();
    expect(await b.acquire('a', 8 * MB, 30)).toBeNull(); // over its share: waits, then gives up
    const other = await b.acquire('b', 30 * MB, 100);
    expect(other).not.toBeNull();
    expect(await b.acquire('c', 20 * MB, 30)).toBeNull(); // over the total
    big!();
    expect(b.all()).toBe(30 * MB);
    expect(await b.acquire('c', 20 * MB, 100)).not.toBeNull();
  });
  it('a waiting call goes on when room is given back, in its turn, and a closed connection leaves the queue', async () => {
    const b = new Budget({ total: 20 * MB, account: 10 * MB, reserve: 8 * MB });
    const first = (await b.acquire('a', 8 * MB, 1000))!;
    const waiting = b.acquire('a', 8 * MB, 1000);
    const gone = new AbortController();
    const left = b.acquire('a', 8 * MB, 1000, gone.signal);
    expect(b.queued('a')).toBe(2);
    gone.abort();
    expect(await left).toBeNull();
    expect(b.queued('a')).toBe(1);
    first();
    const second = await waiting;
    expect(second).not.toBeNull();
    second!(); second!(); // giving back twice counts once
    expect(b.all()).toBe(0);
    await tick();
  });
  it('held bytes are counted from the write to the moment the socket has taken them', () => {
    const b = new Budget({ total: 10 * MB, account: 5 * MB, reserve: MB });
    b.hold('a', 3 * MB); b.hold('b', MB);
    expect([b.held('a'), b.all()]).toEqual([3 * MB, 4 * MB]);
    b.free('a', 3 * MB);
    expect(b.held('a')).toBe(0);
  });
  it('the server computes at most six large calls at once, of whatever accounts', async () => {
    const b = new Budget({ total: 1000 * MB, account: 1000 * MB, reserve: MB });
    const held = await Promise.all(['a', 'a', 'b', 'b', 'c', 'c'].map((a) => b.acquire(a, MB, 50)));
    expect(held.every(Boolean)).toBe(true);
    expect(await b.acquire('d', MB, 30)).toBeNull();
    held[0]!();
    expect(await b.acquire('d', MB, 30)).not.toBeNull();
  });
  it('an account computes at most four large calls at once, whatever they are counted for', async () => {
    const b = new Budget({ total: 1000 * MB, account: 1000 * MB, reserve: MB });
    const held = await Promise.all([1, 2, 3, 4].map(() => b.acquire('a', MB, 50)));
    expect(held.every(Boolean)).toBe(true);
    expect(await b.acquire('a', MB, 30)).toBeNull();
    held[0]!();
    expect(await b.acquire('a', MB, 30)).not.toBeNull();
    expect(await b.acquire('a', 1024, 30)).not.toBeNull(); // a small one is never held back by the count
  });
  it('a small answer does not wait behind large ones for the total, only for its own share', async () => {
    const b = new Budget({ total: 40 * MB, account: 32 * MB, reserve: 16 * MB });
    for (const a of ['a', 'b']) expect(await b.acquire(a, 20 * MB, 50)).not.toBeNull();
    expect(await b.acquire('c', 12 * MB, 30)).toBeNull(); // large: waits
    expect(await b.acquire('d', 8 * MB, 30)).not.toBeNull(); // an account with nothing waiting is let in for an ordinary page
    expect(await b.acquire('c', 64 * 1024, 30)).not.toBeNull(); // small: goes
  });
});

/** A WebSocket whose socket takes one write each time `take()` is called. */
function fakeSocket() {
  const sent: { data: string; fin: boolean }[] = [], cbs: ((e?: Error) => void)[] = [];
  const ws = { readyState: 1, send(data: string, a?: unknown, b?: unknown) { const o = typeof a === 'object' ? (a as { fin: boolean }) : { fin: true }; sent.push({ data, fin: o.fin }); cbs.push((typeof a === 'function' ? a : b) as (e?: Error) => void); } };
  return { ws, sent, take: () => cbs.shift()!() };
}
describe('the outbox', () => {
  it('gives a large message to the socket one slice at a time, the next when the last was taken, and counts what waits', () => {
    const b = new Budget(), f = fakeSocket(), o = new Outbox(f.ws, 'a', b);
    const text = 'x'.repeat(SLICE * 3 + 5);
    o.send(text);
    expect(f.sent.map((x) => x.data.length)).toEqual([SLICE]);
    expect(b.held('a')).toBe(text.length);
    f.take(); f.take();
    expect(f.sent.map((x) => [x.data.length, x.fin])).toEqual([[SLICE, false], [SLICE, false], [SLICE, false]]);
    expect(b.held('a')).toBe(SLICE + 5);
    f.take();
    expect(f.sent[3]).toEqual({ data: 'xxxxx', fin: true });
    f.take();
    expect(b.held('a')).toBe(0);
    expect(o.waiting()).toBe(false);
  });
  it('a push comes after the message in progress, never between its fragments', () => {
    const b = new Budget(), f = fakeSocket(), o = new Outbox(f.ws, 'a', b);
    o.send('y'.repeat(SLICE * 2)); o.send('push');
    expect(f.sent).toHaveLength(1);
    f.take(); f.take();
    expect(f.sent.map((x) => x.data.length)).toEqual([SLICE, SLICE, 4]);
    expect(f.sent.map((x) => x.fin)).toEqual([false, true, true]);
  });
  it('a pair of surrogates is not cut in two, and a closed socket gives everything back', () => {
    const b = new Budget(), f = fakeSocket(), o = new Outbox(f.ws, 'a', b);
    o.send('a'.repeat(SLICE - 1) + String.fromCodePoint(0x1f600) + 'b');
    expect(f.sent[0]!.data.length).toBe(SLICE - 1);
    o.send('more');
    o.close();
    expect(b.held('a')).toBe(0);
  });
});

describe('the stall rule', () => {
  it('closes a connection only when it has waited a minute for a slice, and never one with nothing waiting', () => {
    const clock = { t: 0 }, stall = new Stall(() => clock.t);
    const slow = { waiting: () => true, progress: 0, c: false, cut: () => { slow.c = true; } }, idle = { waiting: () => false, progress: 0, c: false, cut: () => { idle.c = true; } };
    stall.add(slow); stall.add(idle);
    clock.t = 59_000; stall.sweep();
    expect([slow.c, idle.c]).toEqual([false, false]);
    slow.progress = 50_000; clock.t = 100_000; stall.sweep(); // a slice went at 50 s
    expect(slow.c).toBe(false);
    clock.t = 111_000; stall.sweep();
    expect([slow.c, idle.c]).toEqual([true, false]);
  });
});

describe('what is given back twice, and what the accounts let in may hold', () => {
  it('a callback that comes after the close frees nothing: 200 late callbacks, the budget is back to 0', () => {
    const b = new Budget(), cbs: ((e?: Error) => void)[] = [];
    const ws = { readyState: 1, send(_d: string, a?: unknown, c?: unknown) { cbs.push((typeof a === 'function' ? a : c) as (e?: Error) => void); } };
    const o = new Outbox(ws, 'a', b);
    for (let i = 0; i < 200; i++) o.send('z'.repeat(SLICE * 2));
    b.hold('a', 5); // something else held by the account stays counted
    o.close();
    expect(b.held('a')).toBe(5);
    for (const cb of cbs) cb();
    for (const cb of cbs) cb(new Error('closed'));
    expect(b.held('a')).toBe(5);
  });
  it('the accounts let in with nothing waiting hold 64 MB all together, then they wait as the others', async () => {
    const b = new Budget({ total: 10 * MB, account: 32 * MB, reserve: 8 * MB });
    b.hold('full', 10 * MB); // the server is full
    for (let i = 0; i < 9; i++) { const r = await b.acquire(`a${i}`, 7 * MB, 30); expect(r, `a${i}`).not.toBeNull(); b.hold(`a${i}`, 7 * MB); r!(); } // 63 MB held in all
    expect(await b.acquire('a9', 7 * MB, 30)).toBeNull();
    b.free('a0', 7 * MB); // one of them has sent its page
    expect(await b.acquire('a9', 7 * MB, 30)).not.toBeNull();
  });
});
