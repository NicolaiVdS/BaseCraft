// A repair runs in a process of its own (Electron utilityProcess, forked by repair-run.ts): the main process never opens SQLite, and a repair of a large
// base is long and blocks whoever runs it. It receives one message { source, opts }, sends its progress, answers one message and ends.
import { describeEntry } from '../../shared/repair';
import { repairBase, type RepairOptions } from './repair';

interface Request { source: string; opts: Omit<RepairOptions, 'describe' | 'tick'> & { texts: { entry: Record<string, string>; kind: Record<string, string> } } }

const port = (process as unknown as { parentPort: { once(e: 'message', cb: (m: { data: Request }) => void): void; postMessage(v: unknown): void } }).parentPort;
port.once('message', async ({ data }) => {
  const { texts, ...opts } = data.opts;
  try {
    const value = await repairBase(data.source, { ...opts, describe: (e) => describeEntry(texts, e), tick: (phase, done, total, label) => port.postMessage({ progress: { phase, done, total, label } }) });
    port.postMessage({ ok: true, value });
  } catch (e) {
    port.postMessage({ ok: false, name: e instanceof Error ? e.name : 'Error', message: e instanceof Error ? e.message : String(e) });
  }
  process.exit(0);
});
