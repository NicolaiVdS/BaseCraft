import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import { addLinks } from './links/store';
import { seedSales } from './query/test-db';
import { Session, type SessionDeps } from './session';
import type { RiskProbe } from './db/location-risk';

// Two real processes on one file: this one reads and writes through a Session, a child process commits a write every 200 ms.
// "database is locked" must never reach the application while busy_timeout (5000 ms) has not run out.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };

/** The other process: a write transaction on the file every 200 ms, held for `hold` ms (the journal mode `mode`). */
const WRITER = `
const { DatabaseSync } = require('node:sqlite');
const [file, ms, sql, hold, mode] = process.argv.slice(1);
const db = new DatabaseSync(file, { timeout: 5000 });
db.exec('PRAGMA busy_timeout=5000');
if (mode) db.exec('PRAGMA journal_mode=' + mode);
const sleep = (t) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, t);
const end = Date.now() + Number(ms);
console.log('ready');
while (Date.now() < end) {
  try { db.exec('BEGIN IMMEDIATE'); db.exec(sql); sleep(Number(hold)); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} }
  sleep(200);
}
`;

let dir: string;
let child: ChildProcess | undefined;
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) { try { s.close(); } catch { /* closed */ } }
  if (child && child.exitCode === null) { const c = child; await new Promise<void>((ok) => { c.once('exit', () => ok()); c.kill(); }); }
  child = undefined;
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const HOLD = process.env.BC_HOLD ?? '40';
async function writerOn(file: string, ms: number, sql: string, mode = ''): Promise<void> {
  child = spawn(process.execPath, ['-e', WRITER, file, String(ms), sql, HOLD, mode], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((ok) => child!.stdout!.once('data', () => ok()));
}

interface Target { table: string; text: string }
/** Reads and writes through the session for `ms`, as the datasheet and the forms do, and returns what failed, by message. */
async function work(s: Session, t: Target, ms: number): Promise<{ done: number; errors: Record<string, number> }> {
  const errors: Record<string, number> = {};
  let done = 0;
  const end = Date.now() + ms;
  const ops = [
    async () => s.tableDesign(t.table),
    async () => (await s.page(t.table, { offset: 0, limit: 10 })).rows.length,
    async () => (await s.page(t.table, { offset: 0, limit: 5, sort: { field: t.text, dir: 'desc' }, filter: [{ field: t.text, criteria: 'Like "*a*"' }] })).rows.length,
    async () => (await s.pageSource({ kind: 'table', name: t.table }, { offset: 0, limit: 5, keysOnly: true })).total,
    async () => s.update(t.table, 1, { [t.text]: `v${done}` }),
  ];
  const lane = async () => {
    while (Date.now() < end) for (const op of ops) {
      try { await op(); done++; } catch (e) { const m = String((e as Error).message); errors[m] = (errors[m] ?? 0) + 1; }
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.BC_LANES ?? 1) }, lane));
  return { done, errors };
}

const SECONDS = Number(process.env.BC_LOCK_SECONDS ?? 4) * 1000;
const report = (label: string, r: { done: number; errors: Record<string, number> }) => {
  if (process.env.BC_LOCK_LOG) fs.appendFileSync(process.env.BC_LOCK_LOG, `${label} ${JSON.stringify(r)}\n`);
};
// BASECRAFT_TEST_SHARE: a folder reached through a network path (as tests/e2e/links-own-write.spec.ts), the files of the test go there
const tmp = () => (dir = fs.realpathSync.native(fs.mkdtempSync(join(process.env.BASECRAFT_TEST_SHARE || os.tmpdir(), "bc2p-"))));
const plainFile = (p: string, wal: boolean) => {
  const d = new DatabaseSync(p);
  if (wal) d.exec('PRAGMA journal_mode=WAL');
  d.exec(`CREATE TABLE T (id INTEGER PRIMARY KEY, n INTEGER, v TEXT); INSERT INTO T VALUES (1, 1, 'a'), (2, 2, 'ba'), (3, 3, 'c')`);
  d.close();
};
const front = (fe: string, kind: 'basecraft' | 'sqlite', file: string, tables: string[]) => {
  createBaseFile(fe, '0.0.0');
  const f = openBaseFile(fe, 'write', '0.0.0').db; addLinks(f, fe, kind, file, tables); f.close();
};

describe('two processes on one file: no « database is locked » while the busy timeout has not run out', () => {
  it('a linked BaseCraft back end written by another process', async () => {
    const data = join(tmp(), 'data.basecraft'), fe = join(dir, 'front.basecraft');
    createBaseFile(data, '0.0.0');
    const d = openBaseFile(data, 'write', '0.0.0').db; seedSales(d); d.close();
    front(fe, 'basecraft', data, ['Clients']);
    const s = Session.open(fe, deps); sessions.push(s);
    await writerOn(data, SECONDS + 500, 'UPDATE "Clients" SET "Ville" = "Ville"');
    const r = await work(s, { table: 'Clients', text: 'Ville' }, SECONDS);
    report('linked', r);
    expect(r.errors).toEqual({});
  }, 60_000);

  it('a base opened directly by both', async () => {
    const data = join(tmp(), 'data.basecraft');
    createBaseFile(data, '0.0.0');
    const d = openBaseFile(data, 'write', '0.0.0').db; seedSales(d); d.close();
    const s = Session.open(data, deps); sessions.push(s);
    await writerOn(data, SECONDS + 500, 'UPDATE "Clients" SET "Ville" = "Ville"');
    const r = await work(s, { table: 'Clients', text: 'Ville' }, SECONDS);
    report('direct', r);
    expect(r.errors).toEqual({});
  }, 60_000);

  for (const wal of [false, true]) {
    it(`a linked plain SQLite file in ${wal ? 'WAL' : 'rollback-journal'} mode`, async () => {
      const plain = join(tmp(), 'plain.sqlite'), fe = join(dir, 'front.basecraft');
      plainFile(plain, wal);
      front(fe, 'sqlite', plain, ['T']);
      const s = Session.open(fe, deps); sessions.push(s);
      await writerOn(plain, SECONDS + 500, 'UPDATE T SET n = n', wal ? 'WAL' : '');
      const r = await work(s, { table: 'T', text: 'v' }, SECONDS);
      report(wal ? 'plain-wal' : 'plain', r);
      expect(r.errors).toEqual({});
    }, 60_000);
  }
});
