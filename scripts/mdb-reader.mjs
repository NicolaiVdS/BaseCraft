// mdb-reader (pinned 3.2.0), for every configuration that loads it (electron.vite.config.ts, vite.server.config.ts, vitest.config.ts, run-ts.mjs):
// its inner modules under two aliases (its exports map hides them), four faults of its installed files corrected, which gave wrong values
// without a word, and one speed-up (Currency, a third of an import's time). Corrected when a configuration loads, not by an install script: the Docker build installs with --ignore-scripts.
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
  // A Date/Time is a double: the whole part is the day (negative before 1899-12-30), the fraction the time of that day, always forward
  // (-1.25 is 1899-12-29 06:00, not 1899-12-28 18:00). The library took the double as a plain offset, so a date before 1899-12-30 with a time came out wrong.
  // Access shows a time to the nearest second (44000.999999 is 00:00:00 of the next day): the library cut the milliseconds, then BaseCraft the seconds.
  // Measured against DAO's Format() on 700 values, ties at half a second included: every value that is not within 20 microseconds of a tie is the same;
  // a tie is decided by the last bit of the double, in Access as in this multiplication.
  ['data/datetime.js', 'return new Date(Math.round((td - daysDiff) * 86400 * 1000));', 'const whole = Math.trunc(td);\n    return new Date((Math.round((whole - daysDiff) * 86400) + Math.round(Math.abs(td - whole) * 86400)) * 1000);',
    ['const whole = Math.trunc(td);\n    return new Date(Math.round((whole - daysDiff + Math.abs(td - whole)) * 86400 * 1000));']],
  // Speed, not a fault: a Currency is a signed 64-bit integer of ten-thousandths, which the library added up digit by digit in arrays (a third of an Access
  // import's time). The same text from a BigInt, for every value (src/main/links/mdb-reader.test.ts compares them, the extremes and the negatives included); the
  // library's own code stays under it, unreached. A new version of the library that moves this code stops here, as for the faults above.
  ['data/currency.js', 'export function readCurrency(buffer) {\n', `export function readCurrency(buffer) {
    const cents = new DataView(buffer.buffer, buffer.byteOffset, 8).getBigInt64(0, true); // ten-thousandths
    const abs = cents < 0n ? -cents : cents;
    return (cents < 0n ? "-" : "") + (abs / 10000n).toString() + "." + (abs % 10000n).toString().padStart(4, "0");
`],
  // A damaged file's usage map: a bitmap page named again and again, or a bitmap with every bit set, listed up to 33 million pages (a quarter of a GB). The pages
  // are those the file has (`pageLimit`, src/main/links/access-guard.ts), and a bitmap page counts once.
  ['usage-map.js', 'return findMapPages0(buffer);', 'return findMapPages0(buffer, database);'],
  ['usage-map.js', 'function findMapPages0(buffer) {', 'function findMapPages0(buffer, database) {'],
  ['usage-map.js', 'return getPagesFromBitmap(bitmap, pageStart);', 'return getPagesFromBitmap(bitmap, pageStart, database.pageLimit);'],
  ['usage-map.js', 'pages.push(...getPagesFromBitmap(bitmap, mapIndex * bitmapLength));', 'pages.push(...getPagesFromBitmap(bitmap, mapIndex * bitmapLength, database.pageLimit));'],
  ['usage-map.js', 'const pageBuffer = database.getPage(page);', 'if (seenMaps.has(page)) {\n            throw new Error("Wrong page type: usage map page named twice");\n        }\n        seenMaps.add(page);\n        const pageBuffer = database.getPage(page);'],
  ['usage-map.js', 'const pages = [];\n    for (let mapIndex', 'const pages = [], seenMaps = new Set();\n    for (let mapIndex'],
  ['usage-map.js', 'function getPagesFromBitmap(bitmap, pageStart) {', 'function getPagesFromBitmap(bitmap, pageStart, limit = Infinity) {'],
  ['usage-map.js', 'pages.push(pageStart + i);', 'if (pageStart + i < limit) {\n                pages.push(pageStart + i);\n            }'],
];
for (const [file, from, to, older = []] of FIXES) { // `older`: what an earlier version of this script put in place of `from`
  const path = join(lib, file);
  let code = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  if (code.includes(to)) continue;
  for (const o of older) code = code.replace(o, () => from);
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
