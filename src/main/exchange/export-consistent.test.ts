// An export is ONE state of the data: when another connection commits while its pages are read, it starts again (batch 33).
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable } from '../db/schema';
import { Session } from '../session';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const spec = { delimiter: ';', qualifier: '"', hasHeader: false, encoding: 'utf8' } as never;
const texts = { yes: 'Oui', no: 'Non' };
let dir: string;
let session: Session;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcconsist-'));
  file = path.join(dir, 'test.basecraft');
  session = Session.create(file, { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  const db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('T', [f('N', 'number')]));
  for (let i = 1; i <= 3; i++) db.prepare('INSERT INTO "T" ("N") VALUES (?)').run(i);
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const lines = (p: string) => fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean);
const src = { ref: { kind: 'table', name: 'T' } } as never;

it('a commit of another connection while the pages are read: it is never refused nor kept waiting, and the result says the file may mix states', async () => {
  const other = new DatabaseSync(file);
  let ticks = 0, slowest = 0;
  const out = path.join(dir, 'o.csv');
  const r = await session.exportText(src, spec, out, texts, async () => {
    if (++ticks === 1) { const t0 = Date.now(); other.prepare('INSERT INTO "T" ("N") VALUES (99)').run(); slowest = Date.now() - t0; }
  });
  other.close();
  expect(r).toMatchObject({ ok: true, warnings: { changed: true } });
  expect(ticks).toBe(1); // no automatic retry
  expect(slowest).toBeLessThan(1000);
});

it('a second process that saves every 100 ms during the export: not one save fails or waits a second, the message shows at the end', async () => {
  const writer = spawn(process.execPath, ['-e', `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA busy_timeout = 5000'); // as the application's own connections
    let worst = 0, n = 0, failed = 0;
    const t = setInterval(() => { const t0 = Date.now(); try { db.prepare('INSERT INTO "T" ("N") VALUES (7)').run(); n++; } catch { failed++; } worst = Math.max(worst, Date.now() - t0); }, 100);
    process.on('message', () => { clearInterval(t); process.send({ worst, n, failed }); process.exit(0); });
    process.send('ready');
  `, file], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  await new Promise((ok) => writer.once('message', ok));
  const out = path.join(dir, 'p.csv');
  const r = await session.exportText(src, spec, out, texts, async () => { await new Promise((ok) => setTimeout(ok, 700)); });
  const seen = await new Promise<{ worst: number; n: number; failed: number }>((ok) => { writer.once('message', (m) => ok(m as never)); writer.send('stop'); });
  await new Promise((ok) => writer.once('exit', ok));
  expect(seen.n).toBeGreaterThan(3);
  expect(seen.failed).toBe(0);
  expect(seen.worst).toBeLessThan(1000);
  expect(r).toMatchObject({ ok: true, warnings: { changed: true } });
});

it('nobody else writes: no message', async () => {
  let ticks = 0;
  const r = await session.exportText(src, spec, path.join(dir, 'o3.csv'), texts, async () => { ticks++; });
  expect(r).toMatchObject({ ok: true, rows: 3 });
  expect(r.ok && r.warnings.changed).toBeUndefined();
  expect(ticks).toBe(1);
});
