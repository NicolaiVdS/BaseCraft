// mdb-reader (pinned 3.2.0), for every configuration that loads it (electron.vite.config.ts, vite.server.config.ts, vitest.config.ts, run-ts.mjs):
// its inner modules under two aliases (its exports map hides them), and three faults of its installed files corrected, which gave wrong values
// without a word. Corrected when a configuration loads, not by an install script: the Docker build installs with --ignore-scripts.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const lib = join(dirname(createRequire(import.meta.url).resolve('mdb-reader/package.json')), 'lib/node');

const FIXES = [
  // A row written before a column was added has no bit for it in its null mask: the bit was read from the bytes of the next row, then the value
  // from bytes that are not its own (-805303809 for an empty cell). Such a column is Null in that row.
  ['Table.js', 'if (!getBitmapValue(nullMask, column.index)) {', 'if (column.index >= rowColumnCount || !getBitmapValue(nullMask, column.index)) {'],
  // Two types were turned round in the page itself, so a second read of the table (an import that starts a table again) gave other values:
  // a negative Currency came out positive, a Replication ID with its digits swapped.
  ['data/currency.js', 'const bytes = buffer.slice(0, bytesCount);', 'const bytes = Buffer.from(buffer.slice(0, bytesCount));'],
  ['data/repid.js', 'export function readRepID(buffer) {\n', 'export function readRepID(buffer) {\n    buffer = Buffer.from(buffer);\n'],
];
for (const [file, from, to] of FIXES) {
  const path = join(lib, file);
  const code = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  if (code.includes(to)) continue;
  if (code.split(from).length !== 2) throw new Error(`mdb-reader's ${file} no longer has the expected code: see scripts/mdb-reader.mjs`);
  const tmp = `${path}.${process.pid}`; // renamed into place: another process may be reading it
  writeFileSync(tmp, code.replace(from, () => to));
  for (let tries = 20; ; tries--) {
    try { renameSync(tmp, path); break; } catch (e) { // Windows refuses while the file is held open (an antivirus, right after npm ci)
      if (!tries) { rmSync(tmp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

export const mdbReaderAlias = { 'mdb-reader-database': join(lib, 'Database.js'), 'mdb-reader-lib': lib };
