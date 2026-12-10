import { describe, expect, it } from 'vitest';
import type { ExportJob } from '../../shared/exchange';
import { ExportJobs } from './export-jobs';

describe('ExportJobs', () => {
  let clock = 1000;
  const make = () => { clock = 1000; const seen: ExportJob[][] = []; return { seen, jobs: new ExportJobs((l) => seen.push(l), () => clock, 'win32') }; };

  it('lists a running export with its progress and tells the listeners at each change', () => {
    const { jobs, seen } = make();
    const j = jobs.begin('Orders', 'C:\out\orders.csv');
    expect(jobs.size).toBe(1);
    clock += 150;
    jobs.progress(j.id, 5000, 800000);
    expect(jobs.list()[0]).toMatchObject({ object: 'Orders', file: 'C:\out\orders.csv', done: 5000, total: 800000, cancelling: false });
    jobs.end(j.id);
    expect(jobs.size).toBe(0);
    expect(seen.map((l) => l.length)).toEqual([1, 1, 0]);
  });

  it('counts only the jobs that take the window, and idle() waits for the last of them', async () => {
    const { jobs } = make();
    await jobs.idle();
    const bar = jobs.begin('Orders', '', { kind: 'query' });   // a bar of the status bar: never holds a write
    const imp = jobs.begin('Orders', '', { kind: 'import', blocking: true });   // an import has its own dialog
    expect(jobs.size).toBe(0);
    await jobs.idle();
    const x = jobs.begin('Orders', 'C:\out\a.csv');
    const c = jobs.begin('Base', '', { kind: 'compact' });
    expect(jobs.size).toBe(2);
    let free = false;
    void jobs.idle().then(() => { free = true; });
    jobs.end(x.id);
    await Promise.resolve();
    expect(free).toBe(false);
    jobs.end(c.id);
    await Promise.resolve();
    expect(free).toBe(true);
    jobs.end(bar.id); jobs.end(imp.id);
  });

  it('refuses a second export to the same file, whatever the case on Windows, and lets another file run', () => {
    const { jobs } = make();
    jobs.begin('Orders', 'C:\out\orders.csv');
    expect(() => jobs.begin('Orders', 'c:\OUT\Orders.CSV')).toThrow('bc:exportRunning');
    expect(() => jobs.begin('Customers', 'C:\out\orders.csv')).toThrow('bc:exportRunning');
    expect(jobs.begin('Orders', 'C:\out\orders.xlsx').id).not.toBe('');
    expect(jobs.size).toBe(2);
  });

  it('marks a job as cancelling, and forgets an unknown id', () => {
    const { jobs } = make();
    const j = jobs.begin('Orders', 'C:\a.csv');
    expect(jobs.markCancelling(j.id)).toBe(true);
    expect(jobs.list()[0]!.cancelling).toBe(true);
    expect(jobs.markCancelling('nope')).toBe(false);
  });

  it('sends progress at most ten times a second, the last value always follows', async () => {
    const { jobs, seen } = make();
    const j = jobs.begin('Orders', 'C:\a.csv');
    for (let i = 1; i <= 50; i++) { clock += 1; jobs.progress(j.id, i, 100); }
    expect(seen.length).toBe(1);
    await new Promise((r) => setTimeout(r, 150));
    expect(seen.length).toBe(2);
    expect(seen[1]![0]!.done).toBe(50);
  });

  it('other jobs do not count as exports and do not collide on the same file', () => {
    const { jobs } = make();
    const a = jobs.begin('Orders', '', { kind: 'import', cancellable: true, blocking: true });
    jobs.begin('Orders', '', { kind: 'import' });
    expect(jobs.size).toBe(0);
    expect(jobs.count).toBe(2);
    expect(jobs.list()[0]).toMatchObject({ kind: 'import', cancellable: true, blocking: true });
    expect(jobs.kindOf(a.id)).toBe('import');
  });
});
