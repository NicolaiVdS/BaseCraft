// Runs a repair in its own process (repair-host.ts) and gives its answer; the process is stopped when the answer comes or the caller cancels (a cancelled
// repair leaves nothing: its work folder goes with it, and the new file is only put in place at the very end).
import { utilityProcess } from 'electron';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RepairResult } from '../../shared/repair';
import { bcError } from '../ipc-validate';

export interface RepairRequest { source: string; target?: string; appVersion: string; errorsTable: string; texts: { entry: Record<string, string>; kind: Record<string, string> } }
export interface RepairProgress { phase: string; done: number; total: number; label?: string }
export interface RepairRun { result: Promise<RepairResult>; cancel(): void }

export function repairInProcess(req: RepairRequest, onProgress: (p: RepairProgress) => void = () => undefined): RepairRun {
  const workDir = fs.mkdtempSync(join(tmpdir(), 'bcrepair-'));
  const child = utilityProcess.fork(join(__dirname, 'repair-host.js'), [], { serviceName: 'BaseCraft repair' });
  let finish: (r: { ok: true; v: RepairResult } | { ok: false; e: Error }) => void = () => undefined;
  const result = new Promise<RepairResult>((resolve, reject) => {
    finish = (r) => { child.kill(); fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); if (r.ok) resolve(r.v); else reject(r.e); };
  });
  child.on('message', (m: { progress: RepairProgress } | { ok: true; value: RepairResult } | { ok: false; name: string; message: string }) => {
    if ('progress' in m) onProgress(m.progress);
    else if (m.ok) finish({ ok: true, v: m.value });
    else finish({ ok: false, e: m.message.startsWith('bc:') ? new Error(m.message) : bcError(new Error(m.message)) });
  });
  child.once('exit', () => finish({ ok: false, e: new Error('bc:repairFailed|process|the repair stopped') }));
  const { source, ...opts } = req;
  child.postMessage({ source, opts: { ...opts, workDir } });
  return { result, cancel: () => finish({ ok: false, e: new Error('bc:cancelled') }) };
}
