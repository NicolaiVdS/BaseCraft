// The probe (compile.ts, cond) where the order shows: a sorted query (ties come in the order read), TOP n, DISTINCT, GROUP BY without or with order-dependent aggregates
// (First, Last, a floating sum, Min / Max of texts), a derived table, a UNION part. The keyed form `rowid IN (SELECT rowid ...)` reads the rows in rowid order, the table's, as
// the plus form does: the rows, their order and their values must be the plus form's (the query compiled with no probe), which must be those of the same query on the table with no index (TN), in the plain form too, covered by an index or not. Several
// index sets on the same rows (none, single-field, a multi-field (g, b), a covering one), texts equal for the engine ('abc' / 'ABC' / 'abc '), Nulls, ties.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect, PROBE, type CompileOptions } from './compile';

let dir: string;
let db: DatabaseSync;
const SAVED: Record<string, string> = { QS: 'SELECT id, g, w, b FROM TB WHERE k < 40' };
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: (n) => SAVED[n] ?? null };
const KEYED = /"a\d+"\.rowid IN \(SELECT rowid FROM "(\w+)" AS "a\d+" WHERE /;
const refOf = (name: string): string => (name.startsWith('TW') ? 'TWN' : 'TN');   // the same rows with no index at all: the table's own order
const saved = PROBE.rows;
afterEach(() => { PROBE.rows = saved; });

const counting: CompileOptions['probe'] = (sel, limit) => Number((db.prepare(`SELECT count(*) AS n FROM (${sel.sql} LIMIT ${limit})`).get(...sel.params) as { n: number }).n);
// the probe of source.ts (probeOf): only through an index
const indexed: CompileOptions['probe'] = (sel, limit) => {
  if ((db.prepare(`EXPLAIN QUERY PLAN ${sel.sql}`).all(...sel.params) as { detail: string }[]).some((r) => r.detail.startsWith('SCAN'))) return undefined;
  return counting(sel, limit);
};
const compiled = (sql: string, opts: Partial<CompileOptions> = {}) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', ...opts });
const run = (c: { sql: string; params: unknown[] }): string[] => {
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...(c.params as never[])) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
const plan = (c: { sql: string; params: unknown[] }): string => (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...(c.params as never[])) as { detail: string }[]).map((r) => r.detail).join('\n');

// TA: k, cur, w indexed, g not; TB: + g; TC: + (g, b); TD: + a covering (k, g, b, w, cur, f); TE: b alone; TN: no index at all
const BASE = ['TA', 'TB', 'TC', 'TD', 'TE', 'TN'] as const;
// each again as an ANALYZEd copy (X: SQLite then knows how many rows share a value: a skip-scan of (g, b) for b = ?) and as a copy whose key is a Long Integer primary key (L, same ids)
const TABLES = [...BASE, ...BASE.map((n) => n + 'X'), ...BASE.map((n) => n + 'L')] as const;
// two columns, the id and an indexed text: one index holds every column (TW; TWX analyzed, TWL Long key, TWN no index)
const WIDE = ['TW', 'TWX', 'TWL', 'TWN'] as const;
const WORDS = ['abc', 'ABC', 'abc ', 'Cœur', 'coeur', 'Zebra', 'zebra', 'zeb', 'apple', 'Apple', 'z1', 'abd', 'Abc'];
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcprobeord-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  const int = { numberSize: 'longInteger' as const };
  const ix = (on: boolean) => (on ? 'yesDuplicates' as const : 'no' as const);
  for (const name of TABLES) {
    const kind = name.replace(/[XL]$/, '');
    const keyed = kind !== 'TN';
    const d = t(name, [name.endsWith('L') ? f('id', 'number', { ...int, primaryKey: true }) : f('id', 'autoNumber'), f('k', 'number', { ...int, indexed: ix(keyed) }), f('g', 'number', { ...int, indexed: ix(kind === 'TB' || kind === 'TD') }), f('b', 'number', { ...int, indexed: ix(kind === 'TE') }),
      f('w', 'shortText', { size: 20, indexed: ix(keyed) }), f('cur', 'currency', { indexed: ix(keyed) }), f('f', 'number', { numberSize: 'double' })]);
    if (kind === 'TC') d.indexes = [{ name: 'ix_gb', fields: [{ name: 'g', desc: false }, { name: 'b', desc: false }], unique: false }];
    if (kind === 'TD') d.indexes = [{ name: 'ix_cov', fields: ['k', 'g', 'b', 'w', 'cur', 'f'].map((n) => ({ name: n, desc: false })), unique: false }];
    createTable(db, d);
  }
  for (const name of WIDE) createTable(db, t(name, [name.endsWith('L') ? f('id', 'number', { ...int, primaryKey: true }) : f('id', 'autoNumber'), f('name', 'shortText', { size: 20, indexed: ix(name !== 'TWN') })]));
  let seed = 4242;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const int_ = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  db.exec('BEGIN');
  const rows: unknown[][] = [];
  for (let i = 0; i < 1500; i++) {
    rows.push([rnd() < 0.04 ? null : int_(0, 99), rnd() < 0.08 ? null : int_(0, 7), rnd() < 0.08 ? null : int_(0, 9), rnd() < 0.08 ? null : WORDS[int_(0, WORDS.length - 1)],
      rnd() < 0.04 ? null : int_(0, 999) / 10, rnd() < 0.05 ? null : rnd() < 0.1 ? 1e16 * (1 + rnd()) : rnd() * 1000]);
  }
  for (const name of TABLES) {
    const long = name.endsWith('L');
    const ins = db.prepare(`INSERT INTO "${name}" (${long ? '"id", ' : ''}"k", "g", "b", "w", "cur", "f") VALUES (${long ? '?, ' : ''}?, ?, ?, ?, ?, ?)`);
    for (const [n, r] of rows.entries()) ins.run(...((long ? [n + 1, ...r] : r) as never[]));
  }
  for (const name of WIDE) {
    const long = name.endsWith('L');
    const ins = db.prepare(`INSERT INTO "${name}" (${long ? '"id", ' : ''}"name") VALUES (${long ? '?, ' : ''}?)`);
    for (const [n, r] of rows.entries()) ins.run(...((long ? [n + 1, r[3]] : [r[3]]) as never[]));
  }
  db.exec('COMMIT');
  for (const name of [...TABLES, ...WIDE]) if (name.endsWith('X')) db.exec(`ANALYZE "${name}"`);
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// The reference of every case is the same query on the table that has no index (TN, TWN) in the plain form (fastPath false): the table's order. Each table, whatever its
// indexes (a covering one, an ANALYZEd copy, a Long Integer key), must give it with no probe, with the probe and in the plain form.
let covered = 0, total = 0;
/** The probing form against the plus form (no probe) against the reference, in order, on every table; returns whether the keyed form was emitted. */
function same(sql: string, tables: readonly string[] = TABLES, label = ''): boolean {
  let keyed = false;
  for (const name of tables) {
    const q = sql.replaceAll('{T}', name);
    let none, probed, ref, plain, want;
    try { none = compiled(q); probed = compiled(q, { probe: counting }); ref = run(compiled(sql.replaceAll('{T}', refOf(name)), { fastPath: false })); plain = run(compiled(q, { fastPath: false })); want = run(none); } catch (e) { throw new Error(`${q}: ${String(e)}`); }
    total++;
    if (/COVERING INDEX/.test(plan(compiled(q, { answerIgnoresOrder: true })))) covered++;   // an index could answer it alone
    expect(want, `${label} no probe vs the table without index: ${q}`).toEqual(ref);
    expect(plain, `${label} fastPath false vs the table without index: ${q}`).toEqual(ref);
    expect(run(probed), `${label} ${q} K=${PROBE.rows}`).toEqual(want);
    if (KEYED.test(probed.sql)) {
      keyed = true;
      // the statement's own rows (the top level of the plan; the list's SELECT is another level) are never an index walk
      const top = (db.prepare(`EXPLAIN QUERY PLAN ${probed.sql}`).all(...(probed.params as never[])) as { parent: number; detail: string }[]).filter((r) => r.parent === 0).map((r) => r.detail);
      expect(top.join('\n'), `${label} ${q}`).not.toMatch(/SCAN \w+ USING (COVERING )?INDEX/);
    } else expect(probed.sql, q).toBe(none.sql);
  }
  return keyed;
}

describe('fixed cases, K = 5000 (the keyed form wherever it is allowed)', () => {
  it.each([
    'SELECT id, g, w, b FROM {T} WHERE k Between 5 And 6 ORDER BY g',
    'SELECT id, g, w, b FROM {T} WHERE k Between 5 And 8 ORDER BY g DESC',
    'SELECT id, g, w, b FROM {T} WHERE k Between 5 And 8 ORDER BY g, b',
    'SELECT id, g, w, b FROM {T} WHERE k < 20 ORDER BY b DESC, g',
    'SELECT id, g, w, b FROM {T} WHERE k < 20 ORDER BY w',
    'SELECT id, g, w, b FROM {T} WHERE k < 20 ORDER BY w DESC',
    'SELECT id, g, w, b FROM {T} WHERE k < 20 ORDER BY cur',
    'SELECT TOP 7 id, g, w, b FROM {T} WHERE k < 20 ORDER BY g',
    'SELECT TOP 40 id, g, w, b FROM {T} WHERE k < 20 ORDER BY w DESC',
    'SELECT TOP 10 PERCENT id, g, w, b FROM {T} WHERE k < 20 ORDER BY g',
    'SELECT TOP 5 id, g, w, b FROM {T} WHERE k < 20',
    'SELECT TOP 10 PERCENT id, g, w, b FROM {T} WHERE k < 20',
    'SELECT DISTINCT w FROM {T} WHERE k < 20',
    'SELECT DISTINCT w FROM {T} WHERE k < 20 ORDER BY w',
    'SELECT DISTINCT g, w FROM {T} WHERE k < 30',
    'SELECT DISTINCT TOP 4 w FROM {T} WHERE k < 30 ORDER BY w',
    'SELECT DISTINCT w FROM {T} WHERE w Like "ab*"',
    'SELECT id, g, w, b FROM {T} WHERE w = "abc" ORDER BY g',
    'SELECT id, g, w, b FROM {T} WHERE w In ("abc", "zeb") ORDER BY w',
    'SELECT id, g, w, b FROM {T} WHERE w Like "z*" ORDER BY w',
    'SELECT id, g, w, b FROM {T} WHERE cur < 8 And Len(w) > 1 ORDER BY g',
    'SELECT w, Count(*) FROM {T} WHERE w Like "c*" GROUP BY w',
    'SELECT w, Count(*) FROM {T} WHERE k < 20 GROUP BY w',
    'SELECT g, First(w), Last(b), Sum(f), Min(w), Max(w) FROM {T} WHERE k < 20 GROUP BY g',
    'SELECT g, Sum(f), Avg(f), StDev(f), Var(f) FROM {T} WHERE k < 20 GROUP BY g ORDER BY g',
    'SELECT Sum(f), Avg(f), Min(w), Max(w), First(id), Last(b), StDev(f), Var(f) FROM {T} WHERE k < 20',
    'SELECT w, Max(w), Min(w), Count(*) FROM {T} WHERE k < 20 GROUP BY w HAVING Count(*) > 1',
    'SELECT * FROM (SELECT id, g, w, b FROM {T} WHERE k < 20) AS q',
    'SELECT * FROM (SELECT id, g, w, b FROM {T} WHERE k < 20) AS q ORDER BY g',
    'SELECT g, w FROM {T} WHERE k < 8 UNION SELECT g, w FROM {T} WHERE k Between 5 And 12',
    'SELECT g, w FROM {T} WHERE k < 8 UNION ALL SELECT g, w FROM {T} WHERE k Between 5 And 12',
    'SELECT id, g, w FROM {T} WHERE id In (SELECT id FROM {T} WHERE k < 10 ORDER BY g)',
    'SELECT id, g, w, b FROM {T} WHERE b = 6 ORDER BY g',
    'SELECT id, g, w, b FROM {T} WHERE b = 6',
    'SELECT id, g, w, b FROM {T} WHERE b Is Null And k < 30 ORDER BY w',
    'SELECT * FROM QS WHERE w Like "a*" ORDER BY g',
    // covered by an index (every column the statement reads is in one): the keyed and the plain form both give the table's order
    'SELECT TOP 8 id FROM {T} WHERE b In (2, 6, 14)',
    'SELECT First(id) FROM {T} WHERE b In (2, 6, 14)',
    'SELECT First(id), Last(id) FROM {T} WHERE b In (2, 6, 14)',
    'SELECT id FROM {T} WHERE b In (2, 6, 14)',
    'SELECT id, b FROM {T} WHERE b In (2, 6, 14)',
    'SELECT id, g, b FROM {T} WHERE g = 3 And b In (2, 6, 14)',
    'SELECT id, k FROM {T} WHERE k < 5',
    'SELECT id FROM {T} WHERE k < 5 ORDER BY id DESC',
    'SELECT DISTINCT w FROM {T} WHERE w In ("abc", "zeb", "Apple")',
    'SELECT DISTINCT w FROM {T} WHERE w Like "a*"',
    'SELECT w, Count(*) FROM {T} WHERE w In ("abc", "zeb") GROUP BY w',
  ])('%s', (sql) => {
    PROBE.rows = 5000;
    same(sql);
    PROBE.rows = 100;
    same(sql);
  });
  it('a sort with many ties and a selective criterion: the keyed form on a table without an index of the sort key', () => {
    PROBE.rows = 5000;
    expect(same('SELECT id, g FROM {T} WHERE k Between 5 And 6 ORDER BY g', ['TA', 'TC'])).toBe(true);
    const c = compiled('SELECT id, g, w FROM TA WHERE k Between 5 And 6 ORDER BY g', { probe: counting });
    expect(plan(c)).toMatch(/LIST SUBQUERY/);
  });
});

describe('two columns, the id and an indexed text (one index holds every column)', () => {
  it.each([
    'SELECT id FROM {T} WHERE name = "abc"',
    'SELECT id, name FROM {T} WHERE name In ("abc", "zeb", "Apple")',
    'SELECT TOP 5 id FROM {T} WHERE name Like "z*"',
    'SELECT TOP 5 id, name FROM {T} WHERE name Like "a*" ORDER BY name',
    'SELECT DISTINCT name FROM {T} WHERE name Like "a*"',
    'SELECT First(id), Last(id), Min(name) FROM {T} WHERE name In ("abc", "zeb")',
    'SELECT name, Count(*), First(id) FROM {T} WHERE name Like "c*" GROUP BY name',
    'SELECT id FROM {T} WHERE name = "abc" And id > 100',
  ])('%s', (sql) => {
    PROBE.rows = 5000;
    same(sql, WIDE);
    PROBE.rows = 20;
    same(sql, WIDE);
  });
  it('is keyed where it selects few rows', () => {
    PROBE.rows = 5000;
    expect(same('SELECT id, name FROM {T} WHERE name In ("abc", "zeb")', WIDE)).toBe(true);
  });
});

// ---- generated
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
  const where = (): string => { const n = int(1, 3); return Array.from({ length: n }, () => tree(1)).join(' And '); };
  const order = (): string => pick(['g', 'g DESC', 'w', 'w DESC', 'g, b', 'b DESC, g', 'cur', 'g DESC, w', 'k', 'id DESC', 'b']);
  const shapes: (() => string)[] = [
    () => `SELECT ${pick(['id', 'id, b', 'id, k', 'id, w', 'id, g, b', 'id, cur'])} FROM {T} WHERE ${where()}`,
    () => `SELECT ${pick(['First(id), Last(id)', 'First(id)', 'Last(b)'])} FROM {T} WHERE ${where()}`,
    () => `SELECT ${pick(['id, g, w, b', '*', 'id, w', 'g, b, f'])} FROM {T} WHERE ${where()}`,
    () => `SELECT id, g, w, b FROM {T} WHERE ${where()} ORDER BY ${order()}`,
    () => `SELECT id, g, w, b, f FROM {T} WHERE ${where()} ORDER BY ${order()}`,
    () => `SELECT TOP ${pick([1, 7, 40])} id, g, w, b FROM {T} WHERE ${where()} ORDER BY ${order()}`,
    () => `SELECT TOP ${pick([5, 10, 50])} PERCENT id, g, w, b FROM {T} WHERE ${where()}${pick(['', ` ORDER BY ${order()}`])}`,
    () => `SELECT TOP ${pick([3, 30])} id, g, w, b FROM {T} WHERE ${where()}`,
    () => `SELECT DISTINCT ${pick(['w', 'g, w', 'g', 'w, b'])} FROM {T} WHERE ${where()}${pick(['', ' ORDER BY w', ' ORDER BY g DESC'])}`,
    () => `SELECT DISTINCT TOP ${pick([2, 5])} ${pick(['w', 'g, w'])} FROM {T} WHERE ${where()} ORDER BY ${pick(['w', 'w DESC'])}`,
    () => `SELECT ${pick(['w', 'g'])}, Count(*) FROM {T} WHERE ${where()} GROUP BY ${pick(['w', 'g'])}`.replace(/SELECT (\w), Count\(\*\) (.*) GROUP BY \w$/, (_m, c, rest) => `SELECT ${c}, Count(*) ${rest} GROUP BY ${c}`),
    () => `SELECT g, ${pick(['First(w)', 'Last(w)', 'First(id)', 'Last(b)', 'Sum(f)', 'Avg(f)', 'StDev(f)', 'Var(f)', 'Min(w)', 'Max(w)'])}, ${pick(['Sum(f)', 'Max(w)', 'Last(id)', 'Count(*)'])} FROM {T} WHERE ${where()} GROUP BY g${pick(['', ' ORDER BY g', ' HAVING Count(*) > 1'])}`,
    () => `SELECT w, ${pick(['First(g)', 'Min(w)', 'Max(w)', 'Sum(f)', 'Last(id)'])}, Count(*) FROM {T} WHERE ${where()} GROUP BY w`,
    () => `SELECT ${pick(['Sum(f)', 'Avg(f)', 'First(id)', 'Last(w)', 'Min(w)', 'Max(w)', 'StDev(f)', 'Count(*)', 'Max(b)'])}, ${pick(['Var(f)', 'Last(b)', 'Min(w)', 'Sum(b)'])} FROM {T} WHERE ${where()}`,
    () => `SELECT * FROM (SELECT id, g, w, b FROM {T} WHERE ${where()}) AS q${pick(['', ' ORDER BY g', ' WHERE g > 2'])}`,
    () => `SELECT g, w FROM {T} WHERE ${where()} ${pick(['UNION', 'UNION ALL'])} SELECT g, w FROM {T} WHERE ${where()}`,
    () => `SELECT id, g, w FROM {T} WHERE ${where()} And id In (SELECT id FROM {T} WHERE ${where()})`,
    () => `SELECT id, g, w, b FROM {T} WHERE ${where()} And g In (SELECT g FROM {T} AS x WHERE ${where().replace(/\b(k|w|cur|b)\b/g, 'x.$1')} ORDER BY g)`,
    () => `SELECT id, g, w, b FROM {T} WHERE ${where()} And Exists (SELECT 1 FROM {T} AS x WHERE x.g = {T}.g And x.k < ${int(0, 20)})`,
  ];
  return { r, int, pick, query: () => pick(shapes)() };
}
const SHAPE = (sql: string): string => (/GROUP BY|Count\(|Sum\(|Avg\(|First\(|Last\(|StDev|Var\(|Max\(|Min\(/.test(sql) ? 'grouped' : /ORDER BY/.test(sql) ? 'sorted' : /DISTINCT/.test(sql) ? 'distinct' : /TOP/.test(sql) ? 'top' : /UNION/.test(sql) ? 'union' : /\) AS q/.test(sql) ? 'derived' : 'plain');

function generated(seed: number, n: number) {
  const g = generator(seed);
  const keyed: Record<string, number> = {}, plus: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const sql = g.query();
    PROBE.rows = g.pick([3, 60, 5000]);
    const shape = SHAPE(sql);
    const tables = [g.pick(TABLES), g.pick(TABLES)];
    const k = same(sql, tables, `#${i}`);
    for (const name of tables) {
      // no probe, one that does not know or throws, one under the ceiling of -1: the SQL is the plus form's, exactly
      const q = sql.replaceAll('{T}', name), none = compiled(q).sql;
      expect(compiled(q, { probe: () => undefined }).sql, q).toBe(none);
      expect(compiled(q, { probe: () => { throw new Error('SQLITE_BUSY'); } }).sql, q).toBe(none);
      PROBE.rows = -1;
      expect(compiled(q, { probe: counting }).sql, q).toBe(none);
      PROBE.rows = 5000;
      const real = compiled(q, { probe: indexed });
      if (!KEYED.test(real.sql)) expect(real.sql, q).toBe(none);
    }
    (k ? keyed : plus)[shape] = ((k ? keyed : plus)[shape] ?? 0) + 1;
  }
  return { keyed, plus };
}
describe('generated queries: the probing form returns the plus form\'s rows in its order and values', () => {
  const long = process.env.BASECRAFT_PROBE_ORDER_LONG === '1';
  it.each(long ? [1, 2, 3, 4, 5, 6] : [1, 2])('seed %i', (seed) => {
    const { keyed, plus } = generated(seed, long ? 600 : 300);
    if (process.env.PO_OUT) fs.appendFileSync(process.env.PO_OUT, `covered ${covered} of ${total} seed ${seed} keyed ${JSON.stringify(keyed)} plus ${JSON.stringify(plus)}
`);
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(keyed)).toBeGreaterThan(30);
    expect(sum(plus)).toBeGreaterThan(30);
  }, 900_000);
});
