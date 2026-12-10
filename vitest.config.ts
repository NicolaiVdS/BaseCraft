import { configDefaults, defineConfig } from 'vitest/config';
// @ts-expect-error plain .mjs script
import { mdbReaderAlias } from './scripts/mdb-reader.mjs';

// Worktrees and agent folders hold other branches' copies of the tests: never scanned.
const exclude = [...configDefaults.exclude, '.worktrees/**', '.claude/**'];

export default defineConfig({
  resolve: { alias: mdbReaderAlias },
  test: {
    globalSetup: './tests/vitest-global-setup.ts', // the run's temporary folder, removed at the end
    setupFiles: ['./tests/vitest-sync-off.ts'], // synchronous=OFF for the bases the tests write (file-format.ts setTestSynchronous)
    environment: 'node', include: ['src/**/*.test.ts', 'tests/bench/**/*.test.ts', 'tests/spike/**/*.test.ts'], exclude, globals: true,
    // Many tests open real base files (lock, journal, synchronous=FULL; src/main, src/shared/expr/sql): under a full parallel run,
    // disk contention (and the Windows scan of new temp files), not a race, can push one past vitest's 5 s default.
    // GitHub's Windows runner (Defender scanning each new temp file) runs some files 2–4× slower: CI gets more room.
    // Local runs too: a loaded machine (other sessions' test runs) pushed 15 s hooks past their limit with the suite passing alone.
    testTimeout: 60_000, hookTimeout: 60_000,
    benchmark: { include: ['tests/bench/**/*.bench.ts'], exclude },
  },
});
