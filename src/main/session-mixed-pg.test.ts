import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addServerLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import { openPg } from './connectors/postgres/driver';
import { liveParams, liveUrl, withSchema } from './connectors/postgres/live';
import { pgKey } from './connectors/postgres/params';
import { f, t } from '../shared/test-fixtures';

// Batch 20 on a live PostgreSQL (BASECRAFT_PG_TEST_URL): a local table joined with a server table gives the rows the same tables give
// all local; dates, decimals, Yes/No and text compare as in a local query.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const KEYS = ['Lyon', 'LYON', 'lyon', 'Zoé', 'Zoe', 'zoe', 'Éric', 'Eric', 'Nice ', 'Nice', '', null];
const NUMS = [1, 2, 2, 3, 4, null];
const DATES = ['2026-01-05 00:00:00', '2026-03-01 00:00:00', '2025-12-31 00:00:00', null];
const MONEY = ['0.1000', '0.2000', '10.5000', '99.9900', null];

describe.skipIf(!liveUrl)('queries over a local and a PostgreSQL table (live)', () => {
  it('give what the same tables give all local', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcmixpg-')));
    const opened: Session[] = [];
    try {
      await withSchema(async (admin) => {
        const r = rng(4242);
        await admin.query(`CREATE TABLE "Px" (id serial PRIMARY KEY, k varchar(40), n int, d timestamp, amt numeric(19,4), ok boolean)`);
        const px: unknown[][] = Array.from({ length: 30 }, () => [pick(r, KEYS), pick(r, NUMS), pick(r, DATES), pick(r, MONEY), pick(r, [true, false])]);
        for (const row of px) await admin.query(`INSERT INTO "Px" (k, n, d, amt, ok) VALUES ($1, $2, $3, $4, $5)`, row);
        const { params, login } = liveParams();
        const conn = await openPg(params, login);
        const schema = (await admin.query('SELECT current_schema() AS s')).rows[0].s as string;
        const tables = (await conn.tables()).filter((x) => x.schema === schema).map((x) => ({ ...x, name: x.remote, design: { ...x.design, name: x.remote } }));
        await conn.close();
        const La = t('La', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' }), f('d', 'dateTime'), f('m', 'currency')]);
        const la = Array.from({ length: 25 }, (_, i) => [i + 1, pick(r, KEYS), pick(r, NUMS), pick(r, DATES), pick(r, [0.1, 0.2, 10.5, null])]);
        const fill = (db: ReturnType<typeof openBaseFile>['db']) => {
          createTable(db, La);
          const ins = db.prepare('INSERT INTO "La" ("id","k","n","d","m") VALUES (?,?,?,?,?)');
          for (const x of la) ins.run(...(x as never[]));
        };
        const fe = join(dir, 'mixed.basecraft');
        createBaseFile(fe, '0.0.0');
        let db = openBaseFile(fe, 'write', '0.0.0').db;
        fill(db);
        addServerLinks(db, 'postgresql', params, tables);
        db.close();
        const mixed = Session.open(fe, deps);
        opened.push(mixed);
        mixed.setCredential(pgKey(params), login.user, login.password);
        // the reference: the server table copied, as the link reads it, into a local one
        const design = mixed.tableDesign('Px');
        const rows = (await mixed.page('Px', { offset: 0, limit: 100 })).rows.map((x) => x.values);
        const fl = join(dir, 'local.basecraft');
        createBaseFile(fl, '0.0.0');
        db = openBaseFile(fl, 'write', '0.0.0').db;
        fill(db);
        createTable(db, design);
        const ins = db.prepare(`INSERT INTO "Px" (${design.fields.map((x) => `"${x.name}"`).join(',')}) VALUES (${design.fields.map(() => '?').join(',')})`);
        for (const v of rows) ins.run(...(v as never[]));
        db.close();
        const local = Session.open(fl, { ...deps, sessionId: 'b' });
        opened.push(local);

        const ON = ['La.k = Px.k', 'La.n = Px.n', 'La.id = Px.n', 'La.m = Px.amt', 'La.d = Px.d'];
        const WHERE = ['La.n > 1', 'Px.k Like "l*"', 'Px.amt > 0.15', 'Px.d >= #2026-03-01#', 'Px.k Is Null', 'Px.ok = True', 'Not Px.ok', 'La.k = "zoe"', 'Px.n In (1, 3)'];
        const q = (): string => {
          const kind = pick(r, ['INNER', 'LEFT', 'RIGHT'] as const);
          const wh = Array.from({ length: Math.floor(r() * 3) }, () => pick(r, WHERE));
          return `SELECT La.id AS a, La.k AS ak, Px.id AS b, Px.k AS bk, Px.d AS bd, Px.amt AS ba, Px.ok AS bo FROM La ${kind} JOIN Px ON ${pick(r, ON)}${wh.length ? ` WHERE ${wh.join(r() < 0.5 ? ' AND ' : ' OR ')}` : ''} ORDER BY La.id, Px.id`;
        };
        let nonEmpty = 0;
        for (let i = 0; i < 100; i++) {
          const sql = q();
          const a = await local.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 5000 });
          const b = await mixed.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 5000 });
          expect(b.rows, sql).toEqual(a.rows);
          if (a.rows.length) nonEmpty++;
        }
        expect(nonEmpty).toBeGreaterThan(40);
      });
    } finally {
      for (const s of opened.splice(0)) await s.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a session still closing */ }
    }
  }, 180_000);

  it('Update and Delete of server rows chosen by a local table, found by key', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcmixpg2-')));
    const opened: Session[] = [];
    try {
      await withSchema(async (admin) => {
        await admin.query(`CREATE TABLE "Px" (id int PRIMARY KEY, k varchar(40))`);
        await admin.query(`INSERT INTO "Px" VALUES (1,'a'),(2,'b'),(3,'c'),(4,'d')`);
        const { params, login } = liveParams();
        const conn = await openPg(params, login);
        const schema = (await admin.query('SELECT current_schema() AS s')).rows[0].s as string;
        const tables = (await conn.tables()).filter((x) => x.schema === schema).map((x) => ({ ...x, name: x.remote, design: { ...x.design, name: x.remote } }));
        await conn.close();
        const fe = join(dir, 'm.basecraft');
        createBaseFile(fe, '0.0.0');
        const db = openBaseFile(fe, 'write', '0.0.0').db;
        createTable(db, t('La', [f('id', 'autoNumber'), f('n', 'number', { numberSize: 'longInteger' })]));
        db.exec('INSERT INTO La (n) VALUES (2), (4), (9)');
        addServerLinks(db, 'postgresql', params, tables);
        db.close();
        const s = Session.open(fe, deps);
        opened.push(s);
        s.setCredential(pgKey(params), login.user, login.password);
        s.setContentEnabled(s.activeContent().fingerprint);
        const opts = { skipFailures: false, replaceTable: false };
        expect(await s.runAction({ kind: 'sql', sql: 'UPDATE Px SET k = k & "!" WHERE id IN (SELECT n FROM La)' }, {}, opts)).toEqual({ ok: true, count: 2 });
        expect((await admin.query('SELECT id, k FROM "Px" ORDER BY id')).rows).toEqual([{ id: 1, k: 'a' }, { id: 2, k: 'b!' }, { id: 3, k: 'c' }, { id: 4, k: 'd!' }]);
        expect(await s.runAction({ kind: 'sql', sql: 'DELETE FROM Px WHERE id IN (SELECT n FROM La)' }, {}, opts)).toEqual({ ok: true, count: 2 });
        expect((await admin.query('SELECT id FROM "Px" ORDER BY id')).rows).toEqual([{ id: 1 }, { id: 3 }]);
      });
    } finally {
      for (const x of opened.splice(0)) await x.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* closing */ }
    }
  }, 120_000);

  it('Update and Delete find each chosen row by its exact key: case, trailing spaces, uuid, bigint, composite', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcmixpg3-')));
    const opened: Session[] = [];
    try {
      await withSchema(async (admin) => {
        await admin.query(`CREATE TABLE "Tk" (k varchar(20) PRIMARY KEY, v int)`);
        await admin.query(`INSERT INTO "Tk" VALUES ('a',1),('A',2),('a ',3),('é',4),('e',5)`);
        await admin.query(`CREATE TABLE "Tu" (u uuid PRIMARY KEY, v int)`);
        await admin.query(`INSERT INTO "Tu" VALUES ('11111111-1111-1111-1111-111111111111',1),('22222222-2222-2222-2222-222222222222',2)`);
        await admin.query(`CREATE TABLE "Tb" (id bigint PRIMARY KEY, v int)`);
        await admin.query(`INSERT INTO "Tb" VALUES (9007199254740992,1),(9007199254740993,2),(9007199254740994,3)`);
        await admin.query(`CREATE TABLE "Tc" (k varchar(20), n int, v int, PRIMARY KEY (k, n))`);
        await admin.query(`INSERT INTO "Tc" VALUES ('a',1,1),('A',1,2),('a',2,3)`);
        const { params, login } = liveParams();
        const conn = await openPg(params, login);
        const schema = (await admin.query('SELECT current_schema() AS s')).rows[0].s as string;
        const tables = (await conn.tables()).filter((x) => x.schema === schema).map((x) => ({ ...x, name: x.remote, design: { ...x.design, name: x.remote } }));
        await conn.close();
        const fe = join(dir, 'm.basecraft');
        createBaseFile(fe, '0.0.0');
        const db = openBaseFile(fe, 'write', '0.0.0').db;
        createTable(db, t('La', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' }), f('u', 'shortText'), f('b', 'number', { numberSize: 'decimal', precision: 19, scale: 0 })]));
        db.exec(`INSERT INTO La (k, n, u, b) VALUES ('A', 1, '11111111-1111-1111-1111-111111111111', '9007199254740993'), ('é', NULL, NULL, NULL)`);
        addServerLinks(db, 'postgresql', params, tables);
        db.close();
        const s = Session.open(fe, deps);
        opened.push(s);
        s.setCredential(pgKey(params), login.user, login.password);
        s.setContentEnabled(s.activeContent().fingerprint);
        const opts = { skipFailures: false, replaceTable: false };
        const dump = async (tbl: string) => (await admin.query(`SELECT * FROM "${tbl}"`)).rows.map((r) => Object.values(r).join('|')).sort();
        expect(await s.runAction({ kind: 'sql', sql: 'UPDATE Tk INNER JOIN La ON Tk.k = La.k SET Tk.v = Tk.v + 100' }, {}, opts)).toEqual({ ok: true, count: 4 });
        expect(await dump('Tk')).toEqual(['A|102', 'a |103', 'a|101', 'e|5', 'é|104']);
        expect(await s.runAction({ kind: 'sql', sql: 'UPDATE Tc INNER JOIN La ON Tc.k = La.k AND Tc.n = La.n SET Tc.v = Tc.v + 100' }, {}, opts)).toEqual({ ok: true, count: 2 });
        expect(await dump('Tc')).toEqual(['A|1|102', 'a|1|101', 'a|2|3']);
        expect(await s.runAction({ kind: 'sql', sql: 'UPDATE Tu INNER JOIN La ON Tu.u = La.u SET Tu.v = Tu.v + 10' }, {}, opts)).toEqual({ ok: true, count: 1 });
        expect(await s.runAction({ kind: 'sql', sql: 'DELETE FROM Tu WHERE u IN (SELECT u FROM La)' }, {}, opts)).toEqual({ ok: true, count: 1 });
        expect(await dump('Tu')).toEqual(['22222222-2222-2222-2222-222222222222|2']);
        expect(await s.runAction({ kind: 'sql', sql: 'DELETE FROM Tb WHERE id IN (SELECT b FROM La)' }, {}, opts)).toEqual({ ok: true, count: 1 });
        expect(await dump('Tb')).toEqual(['9007199254740992|1', '9007199254740994|3']);
        expect(await s.runAction({ kind: 'sql', sql: 'DELETE Tk.* FROM Tk INNER JOIN La ON Tk.k = La.k' }, {}, opts)).toEqual({ ok: true, count: 4 });
        expect(await dump('Tk')).toEqual(['e|5']);
      });
    } finally {
      for (const x of opened.splice(0)) await x.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* closing */ }
    }
  }, 120_000);
});
