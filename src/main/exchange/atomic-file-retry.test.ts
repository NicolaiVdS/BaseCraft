import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A rename that is refused as a busy file (what Windows says while a program holds the target): the real rename is replaced by one that always fails so.
const renames: string[] = [];
vi.mock('node:fs/promises', async (orig) => ({
  ...(await orig<typeof import('node:fs/promises')>()),
  rename: async (from: string) => { renames.push(from); throw Object.assign(new Error('busy'), { code: 'EBUSY' }); },
}));
const { viaTemp, stoppedOf } = await import('./atomic-file');

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcafr-')); renames.length = 0; });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('a busy target is waited for, about a second, then bc:writeFailed', async () => {
  const target = path.join(dir, 'o.csv');
  fs.writeFileSync(target, 'old');
  await expect(viaTemp(target, async (tmp) => { fs.writeFileSync(tmp, 'new'); })).rejects.toThrow('bc:writeFailed');
  expect(renames.length).toBe(11);
  expect(fs.readFileSync(target, 'utf8')).toBe('old');
  expect(fs.readdirSync(dir)).toEqual(['o.csv']);
});

it('a Cancel stops the wait: no more tries, bc:exportCancelled, the temporary file removed, the target as it was', async () => {
  const target = path.join(dir, 'o.csv');
  fs.writeFileSync(target, 'old');
  let cancelled = false;
  const tick = Object.assign(async () => {}, { stopped: () => { if (cancelled) throw new Error('bc:exportCancelled'); } });
  const t = performance.now();
  await expect(viaTemp(target, async (tmp) => { fs.writeFileSync(tmp, 'new'); setTimeout(() => { cancelled = true; }, 150); }, stoppedOf(tick))).rejects.toThrow('bc:exportCancelled');
  expect(performance.now() - t).toBeLessThan(600);
  expect(renames.length).toBeLessThan(5);
  expect(fs.readFileSync(target, 'utf8')).toBe('old');
  expect(fs.readdirSync(dir)).toEqual(['o.csv']);
});

it('a Cancel before the first try never reaches the rename', async () => {
  const target = path.join(dir, 'o.csv');
  const tick = Object.assign(async () => {}, { stopped: () => { throw new Error('bc:exportCancelled'); } });
  await expect(viaTemp(target, async (tmp) => { fs.writeFileSync(tmp, 'new'); }, stoppedOf(tick))).rejects.toThrow('bc:exportCancelled');
  expect(renames.length).toBe(0);
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('a SQLite database (a base closed meanwhile) or a folder is not waited for and not replaced', async () => {
  const base = path.join(dir, 'base.csv');
  fs.writeFileSync(base, Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(100)]));
  await expect(viaTemp(base, async (tmp) => { fs.writeFileSync(tmp, 'x'); })).rejects.toThrow('bc:writeFailed');
  expect(renames.length).toBe(1);
  expect(fs.readFileSync(base).subarray(0, 6).toString()).toBe('SQLite');
  renames.length = 0;
  const folder = path.join(dir, 'd.csv');
  fs.mkdirSync(folder);
  await expect(viaTemp(folder, async (tmp) => { fs.writeFileSync(tmp, 'x'); })).rejects.toThrow('bc:writeFailed');
  expect(renames.length).toBe(1);
});
