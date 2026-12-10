import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { alterTable } from './alter';
import { createTable, tableDesign } from './schema';
import { f, t } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';

// Two real processes on one file. A lock another process holds for less than busy_timeout (5000 ms) is waited for: it must never reach the user as
// « database is locked ». SQLite does not run the busy handler when this connection already holds a read lock and asks for the write lock (it would
// deadlock): so every write of the application starts as BEGIN IMMEDIATE, never as a read that becomes a write.

/** The other process: a write transaction (the write lock held `hold` ms, the commit slowed by `stall` ms of exclusive lock) every `gap` ms. */
const WRITER = `
const { DatabaseSync } = require('node:sqlite');
const [file, ms, hold, gap] = process.argv.slice(1).map((x, i) => (i ? Number(x) : x));
const db = new DatabaseSync(file, { timeout: 5000 });
db.exec('PRAGMA busy_timeout=5000');
db.exec('PRAGMA synchronous=OFF');
const sleep = (t) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, t);
const end = Date.now() + ms;
console.log('ready');
while (Date.now() < end) {
  try { db.exec('BEGIN IMMEDIATE'); db.exec("UPDATE bc_meta SET value = value WHERE key = 'format_major'"); sleep(hold); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} }
  sleep(gap);
}
`;

let dir: string;
let file: string;
let db: DatabaseSync;
let child: ChildProcess | undefined;
beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.BASECRAFT_TEST_SHARE || os.tmpdir(), 'bclock-')));
  file = path.join(dir, 'test.basecraft');
  createBaseFile(file, '0.0.0');
  db = openBaseFile(file, 'write', '0.0.0').db;
  createTable(db, t('T', [f('N°', 'autoNumber'), f('Nom', 'shortText')]));
});
afterEach(async () => {
  if (child && child.exitCode === null) { const c = child; await new Promise<void>((ok) => { c.once('exit', () => ok()); c.kill(); }); }
  child = undefined;
  try { db.close(); } catch { /* closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

async function writer(ms: number, hold: number, gap: number): Promise<void> {
  child = spawn(process.execPath, ['-e', WRITER, file, String(ms), String(hold), String(gap)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((ok) => child!.stdout!.once('data', () => ok()));
}

describe('another process holding the write lock', () => {
  it('a table design saved meanwhile waits for it: no « database is locked »', async () => {
    await writer(20_000, 150, 50);
    const fields = [f('N°', 'autoNumber'), f('Nom', 'shortText')];
    const errors: Record<string, number> = {};
    for (let i = 0; i < 25; i++) {
      fields.push(f(`F${i}`, 'shortText'));
      try {
        const r = await alterTable(db, 'T', t('T', fields), fields.map((x) => ({ name: x.name, sourceName: x.name === `F${i}` ? null : x.name })), { allowDataLoss: true, info: localeInfo('fr-FR') });
        if (!r.ok) throw new Error(JSON.stringify(r));
      } catch (e) { const m = String((e as Error).message); errors[m] = (errors[m] ?? 0) + 1; fields.pop(); }
    }
    expect(errors).toEqual({});
    expect(tableDesign(db, 'T').fields).toHaveLength(2 + 25);
  }, 120_000);
});
