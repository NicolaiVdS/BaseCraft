import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScriptGate } from './script-gate';

afterEach(() => { vi.useRealTimers(); });

describe('ScriptGate', () => {
  it('lets everything through when no transaction is open', () => {
    expect(new ScriptGate().pass()).toBeNull();
  });

  it('holds a write that is not the script\'s until the transaction ends, in order', async () => {
    const g = new ScriptGate();
    g.setDepth(1);
    const order: number[] = [];
    const a = g.pass()!.then(() => order.push(1));
    const b = g.pass()!.then(() => order.push(2));
    await Promise.resolve();
    expect(order).toEqual([]);
    g.setDepth(0);
    await Promise.all([a, b]);
    expect(order).toEqual([1, 2]);
  });

  it('does not hold the script\'s own calls (tagged while a handler runs)', () => {
    const g = new ScriptGate();
    g.setDepth(1);
    g.run(true);
    expect(g.tag(() => g.pass())).toBeNull();
    g.run(false);
    expect(g.tag(() => g.pass())).not.toBeNull();
    g.reset();
  });

  it('tells a wait over the notice delay, then that nothing waits any more', async () => {
    vi.useFakeTimers();
    const g = new ScriptGate(1000, 63000);
    const told: boolean[] = [];
    g.onWaiting = (w) => told.push(w);
    g.setDepth(1);
    const p = g.pass()!;
    await vi.advanceTimersByTimeAsync(999);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(told).toEqual([true]);
    g.setDepth(0);
    await p;
    expect(told).toEqual([true, false]);
  });

  it('refuses a wait that would never end, with the clear message', async () => {
    vi.useFakeTimers();
    const g = new ScriptGate(1000, 63000);
    g.setDepth(1);
    const p = g.pass()!;
    const seen = p.then(() => 'ok', (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(63001);
    expect(await seen).toBe('bc:transactionWait||63');
  });

  it('a lost base frees the waiters', async () => {
    const g = new ScriptGate();
    g.setDepth(2);
    const p = g.pass()!;
    g.reset();
    await p;
    expect(g.pass()).toBeNull();
  });

  it('a restart under an open transaction: the calls of the script fail at once until its rollback, the others go through', async () => {
    const g = new ScriptGate();
    g.setDepth(1);
    g.run(true);
    const other = g.pass()!;   // a user's write that waited for the transaction
    g.restarted();             // a Cancel restarted the data process: the transaction went with it
    await other;               // the user's write is freed and runs
    expect(g.lost).toBe(true);
    expect(g.pass()).toBeNull();   // not the script's: no transaction, no wait
    await expect(g.tag(() => g.pass())!).rejects.toThrow('bc:transactionLost');
    await expect(g.tag(() => g.pass())!).rejects.toThrow('bc:transactionLost');   // every call, not only the first
    g.clearLost();
    expect(g.tag(() => g.pass())).toBeNull();   // after the script's rollback or end it writes again
    g.restarted();   // a restart with no transaction open loses nothing
    expect(g.lost).toBe(false);
  });
});
