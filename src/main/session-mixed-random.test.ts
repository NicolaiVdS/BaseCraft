import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

// 200 random joins over two and three sources must give the rows the same tables give all in one file: the rules of a query do
// not depend on where a table lives (batch 20). A is local, B and C are linked files; the reference holds A, B and C locally.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const KEYS = ['Lyon', 'LYON', 'lyon', 'Zoé', 'Zoe', 'zoe', 'Éric', 'Eric', 'Nice ', 'Nice', 'ß', 'ss', '', null, null];
const NUMS = [1, 2, 2, 3, 4, null];
const DATES = ['2026-01-05 00:00:00', '2026-03-01 00:00:00', '2026-03-01 00:00:00', '2025-12-31 00:00:00', null];
const MONEY = [0.1, 0.2, 0.3, 10.5, 10.5, 99.99, null];

function seed(db: DatabaseSync, name: string, r: () => number): void {
  createTable(db, t(name, [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' }), f('d', 'dateTime'), f('m', 'currency')]));
  const ins = db.prepare(`INSERT INTO "${name}" ("k", "n", "d", "m") VALUES (?, ?, ?, ?)`);
  for (let i = 0; i < 22; i++) ins.run(pick(r, KEYS), pick(r, NUMS), pick(r, DATES), pick(r, MONEY));
}

let dir: string, mixed: Session, local: Session;
beforeAll(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcrand-')));
  const r = rng(20261208);
  const files = { fa: join(dir, 'a.basecraft'), fb: join(dir, 'b.basecraft'), fc: join(dir, 'c.basecraft'), mixed: join(dir, 'm.basecraft'), local: join(dir, 'l.basecraft') };
  // the same rows in both layouts: seeded once, copied
  const rows: Record<string, unknown[][]> = {};
  const mk = (file: string, names: string[], fill: boolean) => {
    createBaseFile(file, '0.0.0');
    const db = openBaseFile(file, 'write', '0.0.0').db;
    for (const n of names) {
      if (fill) seed(db, n, r);
      else {
        createTable(db, t(n, [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' }), f('d', 'dateTime'), f('m', 'currency')]));
        const ins = db.prepare(`INSERT INTO "${n}" ("id", "k", "n", "d", "m") VALUES (?, ?, ?, ?, ?)`);
        for (const x of rows[n]!) ins.run(...(x as never[]));
      }
    }
    return db;
  };
  const a = mk(files.fa, ['A'], true), b = mk(files.fb, ['B'], true), c = mk(files.fc, ['C'], true);
  for (const [n, db] of [['A', a], ['B', b], ['C', c]] as const) rows[n] = db.prepare(`SELECT id, k, n, d, m FROM "${n}"`).all().map((x) => Object.values(x as object));
  a.close(); b.close(); c.close();
  mk(files.local, ['A', 'B', 'C'], false).close();
  createBaseFile(files.mixed, '0.0.0');
  const m = openBaseFile(files.mixed, 'write', '0.0.0').db;
  createTable(m, t('A', [f('id', 'autoNumber'), f('k', 'shortText'), f('n', 'number', { numberSize: 'longInteger' }), f('d', 'dateTime'), f('m', 'currency')]));
  const ins = m.prepare('INSERT INTO "A" ("id", "k", "n", "d", "m") VALUES (?, ?, ?, ?, ?)');
  for (const x of rows.A!) ins.run(...(x as never[]));
  addLinks(m, files.mixed, 'basecraft', files.fb, ['B']);
  addLinks(m, files.mixed, 'basecraft', files.fc, ['C']);
  m.close();
  mixed = Session.open(files.mixed, deps);
  local = Session.open(files.local, { ...deps, sessionId: 'b' });
});
afterAll(() => { mixed.close(); local.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const JOIN = { inner: 'INNER JOIN', left: 'LEFT JOIN', right: 'RIGHT JOIN' } as const;
const ON = ['{x}.k = {y}.k', '{x}.n = {y}.n', '{x}.id = {y}.n', '{x}.m = {y}.m', '{x}.d = {y}.d'];
const WHERE = ['{x}.n > 1', '{x}.k Like "l*"', '{x}.m > 0.15', '{x}.d >= #2026-03-01#', '{x}.k Is Null', '{x}.n In (1, 3)', '{x}.k = "zoe"', 'Not {x}.n = 2'];

function query(r: () => number): string {
  const three = r() < 0.4;
  const names = three ? ['A', 'B', 'C'] : pick(r, [['A', 'B'], ['B', 'A'], ['A', 'C'], ['B', 'C']]);
  let from = names[0]!;
  for (let i = 1; i < names.length; i++) from = `(${from} ${JOIN[pick(r, ['inner', 'left', 'right'] as const)]} ${names[i]} ON ${pick(r, ON).replaceAll('{x}', pick(r, names.slice(0, i))).replaceAll('{y}', names[i]!)})`;
  const wheres = Array.from({ length: Math.floor(r() * 3) }, () => pick(r, WHERE).replaceAll('{x}', pick(r, names)));
  const cols = names.flatMap((n) => [`${n}.id AS ${n}_id`, `${n}.k AS ${n}_k`, `${n}.n AS ${n}_n`, `${n}.d AS ${n}_d`, `${n}.m AS ${n}_m`]);
  const order = names.flatMap((n) => [`${n}.id`, `${n}.k`, `${n}.n`]).join(', ');
  return `SELECT ${cols.join(', ')} FROM ${from}${wheres.length ? ` WHERE ${wheres.join(r() < 0.5 ? ' AND ' : ' OR ')}` : ''} ORDER BY ${order}`;
}

describe('200 random queries over several sources', () => {
  const r = rng(77);
  const queries = Array.from({ length: 200 }, () => query(r));
  it('give what the same tables give all local', async () => {
    let nonEmpty = 0;
    for (const sql of queries) {
      const ref = { kind: 'sql' as const, sql };
      const a = await local.pageSource(ref, { offset: 0, limit: 5000 });
      const b = await mixed.pageSource(ref, { offset: 0, limit: 5000 });
      expect(b.rows, sql).toEqual(a.rows);
      expect(b.total, sql).toBe(a.total);
      if (a.rows.length) nonEmpty++;
    }
    expect(nonEmpty).toBeGreaterThan(100);
  }, 120_000);
});
