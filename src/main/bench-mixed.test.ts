import { describe, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import { f, t } from '../shared/test-fixtures';

// Not part of the suite: measures (BENCH_OUT=<log file> BENCH_N=100000). Run alone.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const N = Number(process.env.BENCH_N ?? 100000);
const log = (s: string) => { console.log(s); if (process.env.BENCH_OUT) fs.appendFileSync(process.env.BENCH_OUT, s + '\n'); };

describe.skipIf(!process.env.BENCH_OUT)('bench', () => {
  it('local 1000 rows joined with N rows', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcbench-')));
    const design = t('R', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' }), f('v', 'shortText')]);
    const fill = (db: DatabaseSync) => {
      const ins = db.prepare('INSERT INTO "R" ("id", "k", "n", "v") VALUES (?, ?, ?, ?)');
      db.exec('BEGIN');
      for (let i = 1; i <= N; i++) ins.run(i, `k${i}`, i, `v${i}`);
      db.exec('COMMIT');
    };
    const L = (db: DatabaseSync) => {
      createTable(db, t('L', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' })]));
      const ins = db.prepare('INSERT INTO "L" ("id", "k", "n") VALUES (?, ?, ?)');
      for (let i = 1; i <= 1000; i++) { const x = 1 + ((i * 7919) % N); ins.run(i, `k${x}`, x); }
    };
    // all local
    const pl = join(dir, 'local.basecraft'); createBaseFile(pl, '0.0.0');
    let db = openBaseFile(pl, 'write', '0.0.0').db; createTable(db, design); fill(db); L(db); db.close();
    // linked file
    const pd = join(dir, 'data.basecraft'); createBaseFile(pd, '0.0.0');
    db = openBaseFile(pd, 'write', '0.0.0').db; createTable(db, design); fill(db); db.close();
    const pm = join(dir, 'mixed.basecraft'); createBaseFile(pm, '0.0.0');
    db = openBaseFile(pm, 'write', '0.0.0').db; L(db); addLinks(db, pm, 'basecraft', pd, ['R']); db.close();
    const sl = Session.open(pl, deps), sm = Session.open(pm, { ...deps, sessionId: 'b' });
    const time = async (s: Session, sql: string) => {
      const t0 = performance.now();
      const p = await s.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 1000 });
      return { ms: Math.round(performance.now() - t0), rows: p.rows.length };
    };
    for (const [name, sql] of [['number key', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.n = R.n'], ['text key', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.k = R.k'], ['left + criterion', 'SELECT L.id, R.v FROM L LEFT JOIN R ON L.n = R.n WHERE R.id > 10']] as const) {
      for (const [label, s] of [['all local', sl], ['local+linked file', sm]] as const) {
        const a = await time(s, sql), b = await time(s, sql);
        log(`N=${N} ${name} ${label}: first ${a.ms} ms, second ${b.ms} ms (${a.rows} rows)`);
      }
    }
    sl.close(); sm.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 600_000);
});

// the same on a server table (BASECRAFT_PG_TEST_URL)
describe.skipIf(!process.env.BENCH_OUT || !process.env.BASECRAFT_PG_TEST_URL)('bench PostgreSQL', () => {
  it('local 1000 rows joined with N rows of a server table', async () => {
    const { openPg } = await import('./connectors/postgres/driver');
    const { liveParams, withSchema } = await import('./connectors/postgres/live');
    const { pgKey } = await import('./connectors/postgres/params');
    const { addServerLinks } = await import('./links/store');
    const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcbenchpg-')));
    await withSchema(async (admin, schema) => {
      await admin.query(`CREATE TABLE "R" (id int PRIMARY KEY, k varchar(20), n int, v varchar(20))`);
      await admin.query(`INSERT INTO "R" SELECT g, 'k' || g, g, 'v' || g FROM generate_series(1, ${N}) g`);
      const { params, login } = liveParams();
      const conn = await openPg(params, login);
      const tables = (await conn.tables()).filter((x) => x.schema === schema).map((x) => ({ ...x, name: x.remote, design: { ...x.design, name: x.remote } }));
      await conn.close();
      const fe = join(dir, 'm.basecraft'); createBaseFile(fe, '0.0.0');
      const db = openBaseFile(fe, 'write', '0.0.0').db;
      createTable(db, t('L', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' })]));
      const ins = db.prepare('INSERT INTO "L" ("id", "k", "n") VALUES (?, ?, ?)');
      for (let i = 1; i <= 1000; i++) { const x = 1 + ((i * 7919) % N); ins.run(i, `k${x}`, x); }
      addServerLinks(db, 'postgresql', params, tables);
      db.close();
      const s = Session.open(fe, deps);
      s.setCredential(pgKey(params), login.user, login.password);
      for (const [name, sql] of [['number key', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.n = R.n'], ['number key again', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.n = R.n'], ['id key', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.n = R.id'], ['id key again', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.n = R.id'], ['text key', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.k = R.k']] as const) {
        const t0 = performance.now();
        try {
          const p = await s.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 1000 });
          log(`N=${N} PostgreSQL ${name}: ${Math.round(performance.now() - t0)} ms (${p.rows.length} rows)`);
        } catch (e) { log(`N=${N} PostgreSQL ${name}: ${(e as Error).message} after ${Math.round(performance.now() - t0)} ms`); }
      }
      await s.close();
    });
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* closing */ }
  }, 600_000);
});
