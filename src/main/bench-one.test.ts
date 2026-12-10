import { describe, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import { f, t } from '../shared/test-fixtures';

// One-source queries before and after batch 20 (BENCH_OUT=<log> BENCH_N=<rows>); the same file runs on both trees.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: String.raw`C:\Users\x`, windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const N = Number(process.env.BENCH_N ?? 100000);
const log = (s: string) => { if (process.env.BENCH_OUT) fs.appendFileSync(process.env.BENCH_OUT, s + '\n'); };

describe.skipIf(!process.env.BENCH_OUT)('bench one source', () => {
  it('local and linked one-source queries', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcbench1-')));
    const design = t('R', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' }), f('v', 'shortText')]);
    const fill = (db: DatabaseSync) => { createTable(db, design); const ins = db.prepare('INSERT INTO "R" ("id","k","n","v") VALUES (?,?,?,?)'); db.exec('BEGIN'); for (let i = 1; i <= N; i++) ins.run(i, `k${i}`, i % 1000, `v${i}`); db.exec('COMMIT'); };
    const L = (db: DatabaseSync) => { createTable(db, t('L', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' })])); const ins = db.prepare('INSERT INTO "L" ("id","k","n") VALUES (?,?,?)'); for (let i = 1; i <= 1000; i++) ins.run(i, `k${1 + ((i * 7919) % N)}`, i % 1000); };
    const pl = join(dir, 'local.basecraft'); createBaseFile(pl, '0.0.0');
    let db = openBaseFile(pl, 'write', '0.0.0').db; fill(db); L(db); db.close();
    const pd = join(dir, 'data.basecraft'); createBaseFile(pd, '0.0.0');
    db = openBaseFile(pd, 'write', '0.0.0').db; fill(db); db.close();
    const pk = join(dir, 'linked.basecraft'); createBaseFile(pk, '0.0.0');
    db = openBaseFile(pk, 'write', '0.0.0').db; addLinks(db, pk, 'basecraft', pd, ['R']); db.close();
    const sl = Session.open(pl, deps), sk = Session.open(pk, { ...deps, sessionId: 'b' });
    const Q = [['join text key', 'SELECT L.id, R.v FROM L INNER JOIN R ON L.k = R.k'], ['group', 'SELECT n, Count(*) AS c, Sum(id) AS s FROM R GROUP BY n'], ['filter+sort', 'SELECT id, v FROM R WHERE n = 5 ORDER BY v'], ['count', 'SELECT Count(*) FROM R WHERE v Like "v1*"']] as const;
    for (const [label, s, qs] of [['local', sl, Q], ['linked', sk, Q.slice(1)]] as const) {
      for (const [name, sql] of qs) {
        const times: number[] = [];
        for (let i = 0; i < 4; i++) { const t0 = performance.now(); await s.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 1000 }); times.push(Math.round(performance.now() - t0)); }
        log(`N=${N} ${label} ${name}: ${times.join(' ')} ms`);
      }
    }
    sl.close(); sk.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* closing */ }
  }, 900_000);
});
