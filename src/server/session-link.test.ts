import { describe, expect, it, vi } from 'vitest';
import { hostOver } from './session-link';

describe('the data process link', () => {
  it('ends a call that never answers: the watchdog rejects it, stops the process, and every later call fails', async () => {
    const stop = vi.fn();
    const h = hostOver(() => undefined, async () => undefined, { callTimeoutMs: 30 }, stop);
    await expect(h.host.call('page', [])).rejects.toThrow('bc:serverError|timeout');
    expect(stop).toHaveBeenCalledOnce();
    await expect(h.host.call('count', [])).rejects.toThrow('bc:serverError|timeout');
  });
  it('rejects every pending call when the process ends (M2), and matches answers by id otherwise', async () => {
    const sent: { id: number }[] = [];
    const h = hostOver((r) => sent.push(r), async () => undefined);
    const a = h.host.call('count', []), b = h.host.call('page', []);
    h.receive({ id: sent[0]!.id, ok: true, value: 3 }, () => undefined);
    expect(await a).toBe(3);
    h.fail(new Error('bc:serverError|connection|The session ended'));
    await expect(b).rejects.toThrow('The session ended');
    await expect(h.host.call('count', [])).rejects.toThrow('The session ended');
  });
});
