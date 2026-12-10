// The jobs that run, as ONE list for the whole page: pushed by the main process on each change, and read once when the page loads (a page that was reloaded during
// an export gets its veil and its line back; a component that mounts later, the status bar shown again, sees the present list at once).
import { useEffect, useState } from 'react';
import { isBoxed, type ExportJob } from '../../shared/exchange';
import { api } from '../bridge';
import { setExportBlocking } from './job-gate';

let list: ExportJob[] = [];
let pushed = false;
const subs = new Set<(l: ExportJob[]) => void>();
const set = (l: ExportJob[]): void => { list = l; setExportBlocking(l.some(isBoxed)); for (const s of subs) s(l); };
if (typeof window !== 'undefined' && (window as unknown as { basecraft?: { exchange?: { onJobs?: unknown } } }).basecraft?.exchange?.onJobs) {   // (a test's partial bridge has none)
  api.exchange.onJobs((l) => { pushed = true; set(l); });
  void api.exchange.jobsBoot().then((l) => { if (!pushed) set(l); }).catch(() => {}); // a push that came first is newer
}
/** The job the status bar's line names now (set by the line): what Esc, Ctrl+Break and Cancel stop, with the jobs of its kind. */
export const line: { head: string | null } = { head: null };
export const presentJobs = (): ExportJob[] => list;
/** Cancel does something for this job (an export always; the others when they declared it). */
export const canCancel = (j: ExportJob): boolean => (j.kind === undefined || j.kind === 'export') ? true : j.cancellable === true;
/** The status bar shows a job that Cancel (and Esc, Ctrl+Break) can stop now: the typing gate lets those gestures through, whatever else it holds. */
export const cancelShown = (): boolean => { const j = list.find((x) => x.id === line.head); return j !== undefined && canCancel(j) && !j.cancelling; };
export function useJobs(): ExportJob[] {
  const [jobs, setJobs] = useState(list);
  useEffect(() => { subs.add(setJobs); setJobs(list); return () => { subs.delete(setJobs); }; }, []);
  return jobs;
}
