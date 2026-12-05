import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

// Worktrees and agent folders hold other branches' copies of the tests: never scanned.
const exclude = [...configDefaults.exclude, '.worktrees/**', '.claude/**'];

// access-file-structure.ts reads the pages of an encrypted .accdb through mdb-reader's Database class, which its exports map hides (pinned 3.2.0).
const mdbDatabase = join(dirname(createRequire(import.meta.url).resolve('mdb-reader/package.json')), 'lib/node/Database.js');

export default defineConfig({
  resolve: { alias: { 'mdb-reader-database': mdbDatabase } },
  define: { __BC_RUNTIME__: 'false' }, // src/shared/product.ts: the tests run the full build's code; a Runtime branch takes `runtime` as a parameter
  test: {
    environment: 'node', include: ['src/**/*.test.ts', 'tests/bench/**/*.test.ts', 'tests/spike/**/*.test.ts'], exclude, globals: true,
    // Many tests open real base files (lock, journal, synchronous=FULL; src/main, src/shared/expr/sql): under a full parallel run,
    // disk contention (and the Windows scan of new temp files), not a race, can push one past vitest's 5 s default.
    // GitHub's Windows runner (Defender scanning each new temp file) runs some files 2–4× slower: CI gets more room.
    // Local runs too: a loaded machine (other sessions' test runs) pushed 15 s hooks past their limit with the suite passing alone.
    testTimeout: 60_000, hookTimeout: 60_000,
    benchmark: { include: ['tests/bench/**/*.bench.ts'], exclude },
  },
});
