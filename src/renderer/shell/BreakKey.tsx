// Ctrl+Break stops what runs, as in Access: the work the status bar's line names (with the jobs of its kind), the same as Cancel and Esc.
// useJobLine: true while the status bar shows a job (the bar shows itself then, even when the base hides it, so that Cancel stays reachable).
import { useEffect, useState } from 'react';
import { isBoxed } from '../../shared/exchange';
import { SHOW_AFTER_MS, cancelJob, useJobs } from '../exchange/ExportStatus';
import { line } from '../exchange/jobs-store';

export function useJobLine(): boolean {
  const jobs = useJobs();
  const [, setNow] = useState(0);
  useEffect(() => {
    const waits = jobs.map((j) => SHOW_AFTER_MS - (Date.now() - j.started)).filter((w) => w > 0);
    if (!waits.length) return;
    const id = setTimeout(() => setNow(Date.now()), Math.min(...waits) + 5);
    return () => clearTimeout(id);
  }, [jobs]);
  return jobs.some((j) => j.blocking !== true && (isBoxed(j) || Date.now() - j.started >= SHOW_AFTER_MS)); // a job that takes the window shows its line at once
}

export function BreakKey(): null {
  const jobs = useJobs();
  useEffect(() => {
    // key Cancel (Windows), code Pause; only for the jobs on show (a quick read is never stopped)
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || (e.key !== 'Cancel' && e.code !== 'Pause')) return;
      const head = jobs.find((j) => j.id === line.head); // what the line names, and only it
      if (!head) return;
      e.preventDefault();
      cancelJob(head);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [jobs]);
  return null;
}
