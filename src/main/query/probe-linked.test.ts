// The same data in three bases, queried through Session.pageSource (the real path: the probe is wired there): all tables local; both tables in ONE linked BaseCraft back-end
// (a split base); A local and B linked (a mixed base: a join of the two goes through mixedDb). A one-table query returns the same rows IN THE SAME ORDER on the three; a join the
// same SET of rows (its order is not promised: the number of differences is counted and reported). The probe's keyed form is for the tables of the open file only: no statement
// run on a linked connection holds it, nor one of a query over a linked table in a mixed base; A and B have the same designs and the same rows, so a query over B is the query over A.
// Long run: BASECRAFT_PROBE_ORDER_LONG=1 npx vitest run src/main/query/probe-linked.test.ts
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import type { RiskProbe } from '../db/location-risk';
import { addLinks, sourceRows } from '../links/store';
import { createTable } from '../db/schema';
import { Session } from '../session';
import { f, t } from '../../shared/test-fixtures';
import type { QueryConn } from './source';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const KEYED = /\.rowid IN \(SELECT rowid FROM /;
const PREFILTER = /"\w+"\."(?:w|cur)" (?:>= \?|<= \?|BETWEEN \? AND \?)/;
// where ANALYZE runs: none (the real case: BaseCraft never runs it), front (the open file's own tables, local and mixed), back (the linked back-ends), both
const STATS = process.env.PL_STATS ?? 'none';
type Layout ='local' | 'split' | 'mixed';
const LAYOUTS: Layout[] = ['local', 'split', 'mixed'];
const WORDS = ['abc', 'ABC', 'abc ', 'Cœur', 'coeur', 'Zebra', 'zebra', 'zeb', 'apple', 'Apple', 'z1', 'abd', 'Abc'];

function design(name: string) {
  const int = { numberSize: 'longInteger' as const };
  const d = t(name, [f('id', 'autoNumber'), f('k', 'number', { ...int, indexed: 'yesDuplicates' }), f('g', 'number', { ...int, indexed: name === 'B' ? 'yesDuplicates' : 'no' }), f('b', 'number', int),
    f('w', 'shortText', { size: 20, indexed: 'yesDuplicates' }), f('cur', 'currency', { indexed: 'yesDuplicates' }), f('f', 'number', { numberSize: 'double' })]);
  if (name === 'A') d.indexes = [{ name: 'ix_gb', fields: [{ name: 'g', desc: false }, { name: 'b', desc: false }], unique: false }];
  return d;
}
function fill(db: DatabaseSync, name: string): void {
  let seed = 777;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const int_ = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const ins = db.prepare(`INSERT INTO "${name}" ("k", "g", "b", "w", "cur", "f") VALUES (?, ?, ?, ?, ?, ?)`);
  db.exec('BEGIN');
  for (let i = 0; i < 1200; i++) {
    ins.run(rnd() < 0.04 ? null : int_(0, 99), rnd() < 0.08 ? null : int_(0, 7), rnd() < 0.08 ? null : int_(0, 9), rnd() < 0.08 ? null : WORDS[int_(0, WORDS.length - 1)]!,
      rnd() < 0.04 ? null : int_(0, 999) / 10, rnd() < 0.05 ? null : rnd() < 0.1 ? 1e16 * (1 + rnd()) : rnd() * 1000);
  }
  db.exec('COMMIT');
}

let dir: string;
const sessions = {} as Record<Layout, Session>;
const spies: MockInstance[] = [];
const seen: Record<Layout, string[]> = { local: [], split: [], mixed: [] };
const open = (p: string): Session => Session.open(p, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' });
const conns = (s: Session): DatabaseSync[] => {
  const qc = (s as unknown as { qc(): QueryConn }).qc();
  const out = [qc.front];
  for (const src of sourceRows(qc.front)) { try { out.push(qc.dbOf(src.id, false)); } catch { /* not opened */ } }
  return out;
};

beforeAll(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bcprobelk-')));
  const backs: Record<string, string[]> = { split: ['A', 'B'], mixed: ['B'] };
  for (const layout of LAYOUTS) {
    const fe = path.join(dir, `${layout}.basecraft`);
    createBaseFile(fe, '0.0.0');
    const front = openBaseFile(fe, 'write', '0.0.0').db;
    const local = layout === 'local' ? ['A', 'B'] : layout === 'mixed' ? ['A'] : [];
    for (const n of local) { createTable(front, design(n)); fill(front, n); }
    if (STATS === 'front' || STATS === 'both') for (const n of local) front.exec(`ANALYZE "${n}"`);
    if (layout !== 'local') {
      const back = path.join(dir, `${layout}-back.basecraft`);
      createBaseFile(back, '0.0.0');
      const bd = openBaseFile(back, 'write', '0.0.0').db;
      for (const n of backs[layout]!) { createTable(bd, design(n)); fill(bd, n); if (STATS === 'back' || STATS === 'both') bd.exec(`ANALYZE "${n}"`); }
      bd.close();
      addLinks(front, fe, 'basecraft', back, backs[layout]!);
    }
    front.close();
    sessions[layout] = open(fe);
  }
  for (const layout of LAYOUTS) {
    const s = sessions[layout];
    const prep = (db: DatabaseSync) => { const real = db.prepare.bind(db); spies.push(vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => { seen[layout].push(String(sql)); return real(sql); }) as DatabaseSync['prepare'])); };
    for (const db of conns(s)) prep(db);
  }
});
afterAll(() => {
  for (const x of spies) x.mockRestore();
  for (const s of Object.values(sessions)) s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const query = (layout: Layout, sql: string) => sessions[layout].pageSource({ kind: 'sql', sql }, { offset: 0, limit: 100000 });
const show = (rows: unknown[][]): string[] => rows.map((r) => r.map((x) => (typeof x === 'bigint' ? String(x) : JSON.stringify(x))).join('|'));

function rng(seed: number) {
  let s = seed >>> 0;
  const r = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  return { r, int: (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1)), pick: <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]! };
}
function generator(seed: number) {
  const { r, int, pick } = rng(seed);
  const leaf = (): string => {
    switch (int(0, 14)) {
      case 0: return `k ${pick(['<', '<=', '>', '>=', '=', '<>'])} ${pick(['0', '2', '5', '97', '99', '50', '-1'])}`;
      case 1: return `k Between ${int(0, 99)} And ${int(0, 99)}`;
      case 2: return `k ${pick(['', 'Not '])}In (${Array.from({ length: int(1, 4) }, () => int(0, 99)).join(', ')})`;
      case 3: return `cur ${pick(['<', '<=', '>', '='])} ${pick(['0', '5.5', '99.9', '50', '0.3', '8'])}`;
      case 4: return `cur Between ${int(0, 99)} And ${int(0, 99)}.${int(0, 9)}`;
      case 5: return `w = "${pick(WORDS)}"`;
      case 6: return `w In (${Array.from({ length: int(1, 4) }, () => `"${pick(WORDS)}"`).join(', ')})`;
      case 7: return `w Like "${pick(['ab*', 'z*', 'c*', 'zeb*', 'A*', '*c', 'a?c', 'Cœ*'])}"`;
      case 8: return `g ${pick(['=', '<', '>'])} ${int(0, 7)}`;
      case 9: return `Len(w) ${pick(['>', '<'])} ${int(1, 4)}`;
      case 10: return `Nz(b, 0) < ${int(1, 9)}`;
      case 11: return `Left(w, 1) ${pick(['=', '<>'])} "${pick(['a', 'z', 'c'])}"`;
      case 12: return `${pick(['w', 'g', 'k'])} Is ${pick(['', 'Not '])}Null`;
      case 13: return `b ${pick(['=', '=', '<>'])} ${int(0, 9)}`;
      default: return `b ${pick(['<', '>='])} ${int(0, 9)}`;
    }
  };
  const tree = (d: number): string => (d > 0 && r() < 0.45 ? `(${tree(d - 1)} ${pick(['Or', 'And', 'And'])} ${tree(d - 1)})` : leaf());
  const where = (): string => Array.from({ length: int(1, 3) }, () => tree(1)).join(' And ');
  const order = (): string => pick(['g', 'g DESC', 'w', 'w DESC', 'g, b', 'b DESC, g', 'cur', 'g DESC, w', 'k', 'id DESC', 'b']);
  const one: (() => string)[] = [
    () => `SELECT ${pick(['id, g, w, b', '*', 'id, w', 'g, b, f'])} FROM {T} WHERE ${where()}`,
    () => `SELECT id, g, w, b, f FROM {T} WHERE ${where()} ORDER BY ${order()}`,
    () => `SELECT TOP ${pick([1, 7, 40])} id, g, w, b FROM {T} WHERE ${where()} ORDER BY ${order()}`,
    () => `SELECT TOP ${pick([5, 10, 50])} PERCENT id, g, w, b FROM {T} WHERE ${where()}${pick(['', ` ORDER BY ${order()}`])}`,
    () => `SELECT TOP ${pick([3, 30])} id, g, w, b FROM {T} WHERE ${where()}`,
    () => `SELECT DISTINCT ${pick(['w', 'g, w', 'g', 'w, b'])} FROM {T} WHERE ${where()}${pick(['', ' ORDER BY w', ' ORDER BY g DESC'])}`,
    () => { const c = pick(['w', 'g']); return `SELECT ${c}, Count(*) FROM {T} WHERE ${where()} GROUP BY ${c}`; },
    () => `SELECT g, ${pick(['First(w)', 'Last(w)', 'Sum(f)', 'Avg(f)', 'StDev(f)', 'Min(w)', 'Max(w)'])}, ${pick(['Sum(f)', 'Max(w)', 'Last(id)', 'Count(*)'])} FROM {T} WHERE ${where()} GROUP BY g${pick(['', ' ORDER BY g', ' HAVING Count(*) > 1'])}`,
    () => `SELECT ${pick(['Sum(f)', 'Avg(f)', 'First(id)', 'Last(w)', 'Min(w)', 'Max(w)', 'Count(*)', 'Max(b)'])}, ${pick(['Var(f)', 'Last(b)', 'Min(w)', 'Sum(b)'])} FROM {T} WHERE ${where()}`,
    () => `SELECT * FROM (SELECT id, g, w, b FROM {T} WHERE ${where()}) AS q${pick(['', ' ORDER BY g', ' WHERE g > 2'])}`,
    () => `SELECT g, w FROM {T} WHERE ${where()} ${pick(['UNION', 'UNION ALL'])} SELECT g, w FROM {T} WHERE ${where()}`,
    () => `SELECT id, g, w FROM {T} WHERE ${where()} And id In (SELECT id FROM {T} WHERE ${where()})`,
    () => `SELECT id, g, w, b FROM {T} WHERE ${where()} And Exists (SELECT 1 FROM {T} AS x WHERE x.g = {T}.g And x.k < ${int(0, 20)})`,
  ];
  const joins: (() => string)[] = [
    () => `SELECT A.id, B.id, A.w FROM A INNER JOIN B ON A.k = B.k WHERE A.k < ${int(0, 10)} And B.w ${pick(['= "zebra"', 'Like "ab*"', 'Is Not Null'])}`,
    () => `SELECT A.id, B.id, B.w FROM A LEFT JOIN B ON A.id = B.id WHERE A.${pick(['k < 5', 'w = "abc"', 'cur < 3'])}`,
    () => `SELECT A.g, Count(*) FROM A INNER JOIN B ON A.g = B.g WHERE B.k < ${int(0, 6)} GROUP BY A.g`,
    () => `SELECT A.id, A.w FROM A WHERE A.k In (SELECT B.k FROM B WHERE B.w Like "z*") And A.cur < ${int(1, 90)}`,
  ];
  return { query: (): { sql: string; join: boolean; table?: 'A' | 'B' } => {
    if (r() < 0.12) return { sql: pick(joins)(), join: true };
    const table = pick(['A', 'B'] as const);
    return { sql: pick(one)().replaceAll('{T}', table), join: false, table };
  } };
}


describe('three bases, the same data: local, one linked back-end, half and half', () => {
  const long = process.env.BASECRAFT_PROBE_ORDER_LONG === '1';
  it.each(long ? [1, 2, 3, 4] : [1, 2])('seed %i', async (seed) => {
    const g = generator(seed), n = long ? 500 : 150;
    const tot = { oneTable: 0, joins: 0, joinOrderDiff: { split: 0, mixed: 0 }, keyedLocal: 0, keyedMixedA: 0, keyedLinked: 0, preLinked: 0, preLocal: 0, rows: 0 };
    for (let i = 0; i < n; i++) {
      const { sql, join, table } = g.query();
      const res = {} as Record<Layout, { rows: string[]; total: number; sql: string[] }>;
      for (const l of LAYOUTS) {
        seen[l].length = 0;
        const p = await query(l, sql).catch((e: unknown) => { throw new Error(`${l}: ${sql}: ${String(e)}`); });
        res[l] = { rows: show(p.rows as unknown[][]), total: p.total, sql: [...seen[l]] };
      }
      const label = `#${i} ${sql}`;
      tot.rows += res.local.rows.length;
      if (join) {
        tot.joins++;
        for (const l of ['split', 'mixed'] as const) {
          expect([...res[l].rows].sort(), `${l} set ${label}`).toEqual([...res.local.rows].sort());
          expect(res[l].total, `${l} total ${label}`).toBe(res.local.total);
          if (res[l].rows.join('\n') !== res.local.rows.join('\n')) tot.joinOrderDiff[l]++;
        }
      } else {
        tot.oneTable++;
        for (const l of ['split', 'mixed'] as const) {
          expect(res[l].rows, `${l} ${label}`).toEqual(res.local.rows);
          expect(res[l].total, `${l} total ${label}`).toBe(res.local.total);
        }
      }
      // keyed / pre-filtered statements: only on the open file's own tables
      const has = (r: RegExp, l: Layout): boolean => res[l].sql.some((s) => r.test(s));
      if (has(KEYED, 'local')) tot.keyedLocal++;
      if (has(PREFILTER, 'local')) tot.preLocal++;
      expect(has(KEYED, 'split'), `split keyed ${label}`).toBe(false);
      if (join || table === 'B') expect(has(KEYED, 'mixed'), `mixed keyed ${label}`).toBe(false);
      else if (has(KEYED, 'mixed')) tot.keyedMixedA++;
      // the pre-filter is emitted on a linked file's own tables too (one source: no mixed run) but only where the order is free (a totals query of whole numbers), which is
      // where the local base emits it outside its keyed form (a subquery of its own has one in either base): never in a sorted, TOP, DISTINCT or text-grouped query of a linked file
      const freeLocal = res.local.sql.some((s) => PREFILTER.test(s) && !KEYED.test(s));
      for (const [l, on] of [['split', true], ['mixed', !join && table === 'B']] as const) {
        if (on && has(PREFILTER, l)) { tot.preLinked++; if (!sql.includes('(SELECT')) expect(freeLocal, `${l} pre-filter where local has none, outside its keyed form: ${label}`).toBe(true); }
      }
    }
    if (process.env.PL_OUT) fs.appendFileSync(process.env.PL_OUT, `seed ${seed} ${JSON.stringify(tot)}\n`);
    expect(tot.oneTable).toBeGreaterThan(n / 2);
    expect(tot.keyedLocal).toBeGreaterThan(5);
    expect(tot.keyedMixedA).toBeGreaterThan(0);
  }, 900_000);
});

// Which linked files may be pre-filtered. A linked BaseCraft file: its tables are BaseCraft's (the CHECKs hold whole numbers, the fields are not external): a totals query of
// whole numbers gets the pre-filter, as on the local base. A linked plain SQLite file: its fields are `external` (another tool's rows: a REAL in a whole-number column, a text
// that is a number...), no proof holds, so no pre-filter on a currency or a text field.
describe('the link kinds: the pre-filter on a linked BaseCraft file, never on a linked plain SQLite file', () => {
  const QUERIES = ['SELECT Count(*) AS n FROM T WHERE cur < 5.5', 'SELECT Count(*) AS n FROM T WHERE w = "abc"', 'SELECT Count(*) AS n FROM T WHERE w Like "ab*"'];
  const run = async (kind: 'basecraft' | 'sqlite') => {
    const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bclinkkind-')));
    const spy: MockInstance[] = [];
    try {
      const back = path.join(d, kind === 'basecraft' ? 'back.basecraft' : 'back.sqlite');
      if (kind === 'basecraft') {
        createBaseFile(back, '0.0.0');
        const bd = openBaseFile(back, 'write', '0.0.0').db;
        createTable(bd, t('T', [f('id', 'autoNumber'), f('w', 'shortText', { size: 20, indexed: 'yesDuplicates' }), f('cur', 'currency', { indexed: 'yesDuplicates' })]));
        const ins = bd.prepare('INSERT INTO "T" ("w", "cur") VALUES (?, ?)');
        bd.exec('BEGIN');   // one commit: a commit a row is a disk sync a row, seconds on a busy machine
        for (let i = 0; i < 300; i++) ins.run(WORDS[i % WORDS.length]!, (i % 100) / 10);
        bd.exec('COMMIT');
        bd.close();
      } else {
        const bd = new DatabaseSync(back);
        bd.exec('CREATE TABLE T (id INTEGER PRIMARY KEY, w TEXT, cur REAL); CREATE INDEX ix_w ON T (w); CREATE INDEX ix_cur ON T (cur)');
        const ins = bd.prepare('INSERT INTO T (w, cur) VALUES (?, ?)');
        bd.exec('BEGIN');
        for (let i = 0; i < 300; i++) ins.run(WORDS[i % WORDS.length]!, (i % 100) / 10);
        bd.exec('COMMIT');
        bd.close();
      }
      const fe = path.join(d, 'front.basecraft');
      createBaseFile(fe, '0.0.0');
      const front = openBaseFile(fe, 'write', '0.0.0').db;
      addLinks(front, fe, kind, back, ['T']);
      front.close();
      const s = open(fe);
      const out: { sql: string; pre: boolean; n: unknown }[] = [];
      try {
        const seenSql: string[] = [];
        for (const db of conns(s)) { const real = db.prepare.bind(db); spy.push(vi.spyOn(db, 'prepare').mockImplementation(((q: string) => { seenSql.push(String(q)); return real(q); }) as DatabaseSync['prepare'])); }
        for (const sql of QUERIES) {
          seenSql.length = 0;
          const p = await s.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 10 });
          out.push({ sql, pre: seenSql.some((q) => PREFILTER.test(q)), n: p.rows[0]![0] });
        }
      } finally { for (const x of spy) x.mockRestore(); s.close(); }
      return out;
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  };
  it('a linked BaseCraft file: the pre-filter is emitted, the same count', async () => {
    const r = await run('basecraft');
    expect(r.map((x) => x.pre), JSON.stringify(r)).toEqual([true, true, true]);
  });
  it('a linked plain SQLite file: no pre-filter, the same counts', async () => {
    const r = await run('sqlite');
    expect(r.map((x) => x.pre), JSON.stringify(r)).toEqual([false, false, false]);
    expect(r.map((x) => x.n)).toEqual((await run('basecraft')).map((x) => x.n));
  });
});
