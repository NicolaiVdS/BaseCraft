import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Every temporary folder of a vitest run goes under one folder, removed at the end (as playwright.config.ts does for the e2e).
    Runs before the workers start: they inherit the variables. */
export default function setup(): () => void {
  // realpath: Windows runners' TEMP is 8.3 (RUNNER~1)
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'basecraft-unit-')));
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = dir;
  return () => {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a file still held: left behind, the run's result stands */ }
  };
}
