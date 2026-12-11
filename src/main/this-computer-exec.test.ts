import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
vi.mock('node:child_process', () => ({ execFileSync: (file: string) => { calls.push(file); return ''; }, spawn: vi.fn(), spawnSync: vi.fn() }));

describe('the table of shares', () => {
  beforeEach(() => { calls.length = 0; });
  it('is read with the PowerShell of System32 by its full path, never by its bare name', async () => {
    const old = process.env.SystemRoot;
    process.env.SystemRoot = 'D:\\Win';
    try {
      const { runShares } = await import('./this-computer');
      runShares();
      expect(calls).toEqual(['D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']);
      process.env.SystemRoot = '..\\planted';
      calls.length = 0;
      runShares();
      expect(calls).toEqual(['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']);
    } finally { if (old === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = old; }
  });
});
