// A query on ONE table returns the rows, their order and their values of the table read in its own order (the rowids'), whatever index exists. An index may
// serve a native conjunct only where nothing of the answer depends on the order the rows are read (see `plus` in compile.ts): First / Last, a floating
// sum, the text a Min keeps, the representative of a group, the tied rows of a sort... and an index may not be SCANNED for the rows either, when it holds
// every column the statement reads (see uncoveredColumn). Each query runs on the same data in tables that differ by their indexes (the index order of b is
// not the table's order) and is compared, in order and by value, with T0, the table that has no index at all: the reference is the table's order itself.
// (Until the fix of the covering scan the reference was fastPath false on the SAME indexed table, which scanned a covering index in its own order, as 0.9.2.)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Session } from '../session';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { domainValue } from './domain';
import { runAction } from './action';
import { pageQuerySource } from './source';
import { localeInfo } from '../../shared/locale-format';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect, keepsRowidOrder, rowidField, uncoveredColumn } from './compile';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const run = (sql: string, fastPath: boolean): string[] => {
  const c = compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  stmt.setReadBigInts(true);
  return (stmt.all(...c.params) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
const safe = (sql: string, fastPath: boolean): string[] => { try { return run(sql, fastPath); } catch (e) { return [`error: ${String(e)}`]; } };

// T0: no index; T1: b; T2: b and g; T3: b, txt, dbl, nn (every field a criterion or a key meets); T4: b, and (g, b) together; T5: (g, b) alone (no index of b: a skip-scan of it once ANALYZEd)
// Each again as a copy that has been through ANALYZE (BaseCraft never runs it, another tool may: SQLite then knows how many rows share a value and may skip-scan (g, b) for `b = ?`).
const BASE = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5'];
// And each as a copy whose key is a Long Integer primary key instead of an AutoNumber (T0L..T5L, same ids 1..600): SQLite makes the only INTEGER primary-key column an alias of the
// rowid too, so it is in every index as the AutoNumber is (found by the reviewer: 313 of 2,086 runs out of the table's order with such a key, 0 with an AutoNumber).
const TABLES = [...BASE, ...BASE.map((n) => `${n}A`), ...BASE.map((n) => `${n}L`)];
const ix = (on: boolean) => (on ? { indexed: 'yesDuplicates' as const } : {});
const DATES = ['2025-03-05', '2025-3-5', '2025-03-05 00:00:00', '2025-03-05T00:00:00', '2025-03-06', null];
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcorder-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  let seed = 20261208;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const dbl = (): number => (rnd() - 0.5) * 10 ** int(-3, 9);
  const rowsData = Array.from({ length: 600 }, (_, i) => [
    int(1, 5), pick([null, int(0, 40), int(0, 1000), int(0, 1000)]), int(0, 8), dbl(), Math.fround(dbl()), int(-100000, 100000) / 100,
    pick(['abc', 'ABC', 'Abc', 'abc ', 'xyz', 'XYZ', 'Xyz', null, 'mm']), pick(DATES), i]);
  for (const [i, name] of TABLES.entries()) {
    const k = i % BASE.length;
    const long = name.endsWith('L');
    const design = t(name, [long ? f('id', 'number', { numberSize: 'longInteger', primaryKey: true }) : f('id', 'autoNumber'), f('g', 'number', { numberSize: 'longInteger', ...ix(k === 2) }), f('b', 'number', { numberSize: 'longInteger', ...ix(k >= 1 && k !== 5) }),
      f('nn', 'number', { numberSize: 'longInteger', ...ix(k === 3) }), f('dbl', 'number', { numberSize: 'double', ...ix(k === 3) }), f('sng', 'number', { numberSize: 'single' }),
      f('cur', 'currency'), f('txt', 'shortText', ix(k === 3)), f('d', 'dateTime'), f('seq', 'number', { numberSize: 'longInteger' })]);
    if (k >= 4) design.indexes = [{ name: 'ix_gb', fields: [{ name: 'g', desc: false }, { name: 'b', desc: false }], unique: false }];
    createTable(db, design);
    db.exec('BEGIN');
    const ins = db.prepare(`INSERT INTO "${name}" (${long ? '"id", ' : ''}"g", "b", "nn", "dbl", "sng", "cur", "txt", "d", "seq") VALUES (${long ? '?, ' : ''}?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [n, r] of rowsData.entries()) ins.run(...((long ? [n + 1, ...r] : r) as (string | number | null)[]));
    db.exec('COMMIT');
    if (name.endsWith('A')) db.exec(`ANALYZE "${name}"`);
  }
});
afterAll(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/**
 * sql ({T} = the table) on every table: ONE expected answer, the table's order: T0's (no index at all), in the fast form AND in the plain one (fastPath false), whatever index
 * covers the columns the query reads (T4: (g, b) covers id, g, b; T1, T2: b alone...). This is a DECIDED CHANGE of the reference: it was fastPath false on the same indexed
 * table, which scanned a covering index in the index's own order (0.9.2 too), and a test asserted that more than 20 such cases occur (removed with TABLE_ORDER, the
 * three correlated queries it excused: they all equal T0 now).
 */
const same = (sql: string): void => {
  const ref0 = safe(sql.replaceAll('{T}', 'T0'), false);
  expect(ref0.length, sql).toBeGreaterThan(0);
  expect(safe(sql.replaceAll('{T}', 'T0'), true), sql + ' on T0').toEqual(ref0);
  for (const T of TABLES) {
    const q = sql.replaceAll('{T}', T);
    expect(safe(q, true), q).toEqual(ref0);
    expect(safe(q, false), q + ' (plain)').toEqual(ref0);
  }
};

const W = 'WHERE {T}.b > 3';
it.each([
  // A: First / Last
  `SELECT First({T}.g) AS f, Last({T}.g) AS l FROM {T} ${W}`,
  `SELECT {T}.g, First({T}.id) AS f, Last({T}.id) AS l FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT {T}.g, First({T}.id) AS f, Last({T}.id) AS l FROM {T} WHERE {T}.b BETWEEN 100 AND 700 GROUP BY {T}.g`,
  `SELECT {T}.g, Count(*) AS n FROM {T} ${W} GROUP BY {T}.g HAVING Last({T}.id) > 300`,
  `SELECT {T}.g, Count(*) AS n FROM {T} ${W} GROUP BY {T}.g HAVING First({T}.seq) < 100`,
  `SELECT {T}.g, First({T}.txt) AS f, Last({T}.d) AS l FROM {T} WHERE {T}.b In (5, 9, 40, 100, 500, 700) GROUP BY {T}.g`,
  // B: other aggregates
  `SELECT Sum({T}.dbl) AS s, Avg({T}.dbl) AS a, StDev({T}.dbl) AS sd, Var({T}.dbl) AS v, StDevP({T}.dbl) AS sp, VarP({T}.dbl) AS vp FROM {T} ${W}`,
  `SELECT {T}.g, Sum({T}.dbl) AS s, Avg({T}.dbl) AS a, StDev({T}.dbl) AS sd, Var({T}.dbl) AS v FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT {T}.g, Sum({T}.sng) AS s, Avg({T}.sng) AS a, StDev({T}.sng) AS sd FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT {T}.g, Sum({T}.dbl * {T}.g) AS s, Sum({T}.dbl / 3) AS t, Var({T}.g * 1.1) AS v FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT {T}.g, Sum({T}.cur) AS s, Avg({T}.cur) AS a, Min({T}.cur) AS mn, Max({T}.cur) AS mx FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT {T}.g, Min({T}.txt) AS mn, Max({T}.txt) AS mx FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT {T}.g, Min({T}.d) AS mn, Max({T}.d) AS mx FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT Min({T}.txt) AS mn, Max({T}.txt) AS mx, Min({T}.d) AS dn, Max({T}.d) AS dx FROM {T} ${W}`,
  `SELECT {T}.g, Count(*) AS n, Count({T}.txt) AS c, Sum({T}.b) AS s, Avg({T}.b) AS a, Min({T}.b) AS mn, Max({T}.b) AS mx, Sum({T}.nn) AS sn FROM {T} ${W} GROUP BY {T}.g`,
  `SELECT {T}.g, Sum({T}.b + {T}.nn) AS s, StDev({T}.b) AS sd, Var({T}.b) AS v FROM {T} ${W} GROUP BY {T}.g`,
  // C: the representative of a group / of DISTINCT
  `SELECT {T}.txt, Count(*) AS n FROM {T} ${W} GROUP BY {T}.txt`,
  `SELECT DISTINCT {T}.txt FROM {T} ${W}`,
  `SELECT DISTINCT {T}.txt, {T}.g FROM {T} ${W}`,
  `SELECT DISTINCT {T}.d FROM {T} ${W}`,
  `SELECT {T}.d, Count(*) AS n FROM {T} ${W} GROUP BY {T}.d`,
  `SELECT {T}.dbl * 0 AS z, Count(*) AS n FROM {T} ${W} GROUP BY {T}.dbl * 0`,
  `SELECT Left({T}.txt, 2) AS l, Count(*) AS n FROM {T} ${W} GROUP BY Left({T}.txt, 2)`,
  // D: a sort with ties
  `SELECT {T}.id, {T}.g FROM {T} ${W} ORDER BY {T}.g`,
  `SELECT TOP 40 {T}.id, {T}.g FROM {T} ${W} ORDER BY {T}.g`,
  `SELECT TOP 40 {T}.id, {T}.g FROM {T} ${W} ORDER BY {T}.g DESC`,
  `SELECT TOP 10 PERCENT {T}.id, {T}.g FROM {T} ${W} ORDER BY {T}.g`,
  `SELECT {T}.id, {T}.txt FROM {T} ${W} ORDER BY {T}.txt`,
  `SELECT TOP 25 {T}.id, {T}.txt FROM {T} WHERE {T}.b < 500 ORDER BY {T}.txt`,
  // E: subqueries, derived tables, UNION ALL
  `SELECT {T}.id, (SELECT First(x.seq) FROM {T} AS x WHERE x.b > 3 AND x.g = {T}.g) AS f FROM {T} WHERE {T}.id < 20`,
  `SELECT {T}.id, (SELECT Last(x.seq) FROM {T} AS x WHERE x.g = {T}.g) AS f FROM {T} WHERE {T}.id < 20`,
  `SELECT {T}.id, (SELECT Sum(x.dbl) FROM {T} AS x WHERE x.g = {T}.g AND x.b > 3) AS f FROM {T} WHERE {T}.id < 20`,
  `SELECT {T}.id FROM {T} WHERE {T}.id In (SELECT x.id FROM {T} AS x ${W.replace('{T}.b', 'x.b')}) AND {T}.g = 2`,
  `SELECT q.id, q.g FROM (SELECT {T}.id, {T}.g FROM {T} ${W}) AS q`,
  `SELECT q.id, q.g FROM (SELECT {T}.id, {T}.g FROM {T} ${W}) AS q WHERE q.g = 2`,
  `SELECT q.g, First(q.id) AS f, Last(q.id) AS l FROM (SELECT {T}.id, {T}.g FROM {T} ${W}) AS q GROUP BY q.g`,
  `SELECT {T}.id, {T}.g FROM {T} ${W} UNION ALL SELECT {T}.id, {T}.g FROM {T} WHERE {T}.b < 10`,
  `SELECT {T}.id, {T}.g FROM {T} ${W} UNION SELECT {T}.id, {T}.g FROM {T} WHERE {T}.b < 10`,
  `SELECT TOP 30 {T}.id, {T}.g FROM {T} ${W}`,
  `TRANSFORM Sum({T}.dbl) AS s SELECT {T}.g FROM {T} ${W} GROUP BY {T}.g PIVOT {T}.nn`,
  `TRANSFORM First({T}.id) AS s SELECT {T}.g FROM {T} ${W} GROUP BY {T}.g PIVOT {T}.nn`,
  // a column a multi-field index (g, b) holds but does not start with: after ANALYZE SQLite may skip-scan that index for `b = 6` (rows of one g after the other)
  `SELECT {T}.txt, First({T}.g) AS f, Count(*) AS n FROM {T} WHERE {T}.b = 6 And {T}.txt = "Abc" GROUP BY {T}.txt`,
  `SELECT {T}.txt, First({T}.id) AS f, Last({T}.id) AS l FROM {T} WHERE {T}.b = 6 GROUP BY {T}.txt`,
  `SELECT {T}.id, {T}.g, {T}.b FROM {T} WHERE {T}.b = 6`,
  `SELECT {T}.id, {T}.g, {T}.b FROM {T} WHERE {T}.b Is Null`,
  `SELECT TOP 20 {T}.id, {T}.g, {T}.b FROM {T} WHERE {T}.b = 6`,
])('same rows, order and values as the table read in its own order, whatever the indexes: %s', (sql) => { same(sql); });

// B, one aggregate at a time: which depend on the order the rows are read (each is compared with T0 on every index set)
it.each([
  'Count(*)', 'Count({T}.txt)', 'Sum({T}.g)', 'Sum({T}.b)', 'Avg({T}.b)', 'Sum({T}.cur)', 'Avg({T}.cur)', 'Min({T}.b)', 'Max({T}.b)', 'Min({T}.cur)', 'Max({T}.dbl)', 'Min({T}.dbl)',
  'Sum({T}.dbl)', 'Avg({T}.dbl)', 'Sum({T}.sng)', 'Avg({T}.sng)', 'Sum({T}.dbl * 2)', 'StDev({T}.dbl)', 'Var({T}.dbl)', 'StDevP({T}.b)', 'VarP({T}.g)', 'Min({T}.txt)', 'Max({T}.txt)', 'Min({T}.d)', 'Max({T}.d)',
  'First({T}.g)', 'Last({T}.g)', 'First({T}.dbl)', 'Last({T}.txt)',
])('the aggregate %s is the same on every index set, grouped or not', (agg) => {
  same(`SELECT ${agg} AS v FROM {T} ${W}`);
  same(`SELECT {T}.g, ${agg} AS v FROM {T} WHERE {T}.b BETWEEN 20 AND 900 GROUP BY {T}.g`);
  same(`SELECT {T}.g, Count(*) AS n FROM {T} ${W} GROUP BY {T}.g HAVING ${agg} IS NOT NULL`);
});

// F: the filter of a datasheet, a form, a report or a subform link over a query (pageQuerySource): a native comparison of the filtered field does not walk its
// index, so the rows come in the query's own order; the reference is the same condition as a Where Condition (bc_* only, no index).
const info = localeInfo('fr-FR');
const ctx = { info, writeSeq: () => 0 };
const page = (sql: string, req: { filter?: { field: string; criteria: string }[]; where?: string }): string[] =>
  pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 5000, ...req }, ctx).rows.map((r) => r.map(String).join('|'));
const FILTERS: [string, string, string][] = [
  ['b', '>3', '[b] > 3'], ['b', '<500', '[b] < 500'], ['b', 'Between 10 And 700', '[b] Between 10 And 700'], ['b', 'In (5, 9, 40, 100, 500)', '[b] In (5, 9, 40, 100, 500)'],
  ['b', 'Not Between 10 And 700', '[b] Not Between 10 And 700'], ['b', '<>5', '[b] <> 5'], ['b', 'Is Not Null', '[b] Is Not Null'], ['b', 'Is Null', '[b] Is Null'], ['b', '>3 And <900', '[b] > 3 And [b] < 900'],
  ['b', '=5', '[b] = 5'], ['b', '=5 Or =9', '[b] = 5 Or [b] = 9'], ['g', '=2', '[g] = 2'], ['g', '>1', '[g] > 1'], ['id', '>100', '[id] > 100'], ['id', 'Between 100 And 300', '[id] Between 100 And 300'],
  ['nn', '>3', '[nn] > 3'], ['nn', '=3', '[nn] = 3'],
];
const QUERIES = ['SELECT {T}.id, {T}.g, {T}.b, {T}.nn FROM {T}', 'SELECT {T}.id, {T}.g, {T}.b, {T}.nn FROM {T} WHERE {T}.nn >= 2', 'SELECT {T}.id, {T}.g, {T}.b, {T}.nn FROM {T} WHERE {T}.b < 950 Or {T}.g = 3'];
it.each(QUERIES.flatMap((q) => FILTERS.map(([field, crit, where]) => [q, field, crit, where] as const)))('a filter on a query keeps the query\'s order: %s, %s %s', (q, field, crit, where) => {
  for (const T of TABLES.slice(1)) {
    const sql = q.replaceAll('{T}', T), ref = page(sql, { where });
    expect(ref.length, sql).toBeGreaterThan(0);
    expect(page(sql, { filter: [{ field, criteria: crit }] }), `${sql} ${field} ${crit}`).toEqual(ref);
    expect(page(sql, { filter: [{ field, criteria: crit }], where: '[id] > 0' }), `${sql} ${field} ${crit} + where`).toEqual(ref);   // a form's Filter and Where Condition together
  }
});

// G: the domain functions answer from the table's order whatever index exists (DLookup, DFirst, DLast and the aggregates)
const domain = (fn: string, expr: string, T: string, crit: string): string => { try { return JSON.stringify(domainValue(db, { fn, expr, domain: T, criteria: crit, locale: 'fr-FR' })); } catch (e) { return `error ${String(e)}`; } };
it.each([
  ['DLookup', 'id', 'b > 3'], ['DFirst', 'id', 'b > 3'], ['DLast', 'id', 'b > 3'], ['DLookup', 'txt', 'b Between 100 And 700'], ['DFirst', 'dbl', 'b In (5, 9, 40, 100, 500)'], ['DLast', 'txt', 'b < 500'],
  ['DMin', 'txt', 'b > 3'], ['DMax', 'txt', 'b > 3'], ['DMin', 'd', 'b > 3'], ['DMax', 'd', 'b > 3'], ['DMin', 'b', 'b > 3'], ['DMax', 'dbl', 'b > 3'], ['DSum', 'dbl', 'b > 3'], ['DAvg', 'dbl', 'b > 3'], ['DSum', 'b', 'b > 3'], ['DSum', 'cur', 'b > 3'],
  ['DCount', 'txt', 'b > 3'], ['DCount', '*', 'b > 3'], ['DStDev', 'dbl', 'b > 3'], ['DVar', 'dbl', 'b > 3'], ['DStDevP', 'dbl', 'b > 3'], ['DVarP', 'dbl', 'b > 3'],
])('%s("%s", T, "%s") is the same on every index set', (fn, expr, crit) => {
  const ref = domain(fn, expr, 'T0', crit);
  for (const T of TABLES.slice(1)) expect(domain(fn, expr, T, crit), `${fn} ${T}`).toBe(ref);
});

// F, through the real path of a form, a report and a subform (Session.pageSource): a saved query as the record source, its Filter, Where Condition and link criteria
describe('a saved query as the source of a form, a report and a subform keeps its order under a filter', () => {
  let sdir: string;
  let session: Session;
  beforeAll(() => {
    sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcordses-'));
    session = Session.create(path.join(sdir, 's.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe: { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 }, sessionId: 'a' });
    const sdb = (session as unknown as { db: DatabaseSync }).db;
    createTable(sdb, t('P', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('b', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('yn', 'yesNo', { indexed: 'yesDuplicates' }), f('s', 'number', { numberSize: 'byte' })]));
    let seed = 7;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const ins = sdb.prepare('INSERT INTO "P" ("g", "b", "yn", "s") VALUES (?, ?, ?, ?)');
    for (let i = 0; i < 500; i++) ins.run(1 + Math.floor(rnd() * 5), rnd() < 0.1 ? null : Math.floor(rnd() * 1000), rnd() < 0.5 ? 1 : 0, Math.floor(rnd() * 200));
    expect(session.saveObject('query', 'QP', { formatVersion: '1.0', sql: 'SELECT P.id, P.g, P.b, P.yn, P.s FROM P' }, null)).toEqual({ ok: true });
    expect(session.saveObject('query', 'QW', { formatVersion: '1.0', sql: 'SELECT P.id, P.g, P.b, P.yn, P.s FROM P WHERE P.s > 20' }, null)).toEqual({ ok: true });
  });
  afterAll(() => { session.close(); fs.rmSync(sdir, { recursive: true, force: true }); });
  const read = async (name: string, req: { filter?: { field: string; criteria: string }[]; where?: string }): Promise<string[]> =>
    (await session.pageSource({ kind: 'query', name }, { offset: 0, limit: 5000, ...req })).rows.map((r) => r.map(String).join('|'));
  it.each([
    ['QP', 'b', '>400', '[b] > 400'], ['QP', 'b', 'Between 100 And 600', '[b] Between 100 And 600'], ['QP', 'b', 'In (5, 9, 40, 100, 500)', '[b] In (5, 9, 40, 100, 500)'], ['QP', 'b', '<>5', '[b] <> 5'],
    ['QP', 'g', '=3', '[g] = 3'], ['QP', 'g', '>1', '[g] > 1'], ['QP', 'yn', '=True', '[yn] = True'], ['QP', 'yn', '<>False', '[yn] <> False'], ['QP', 's', '>=100', '[s] >= 100'],
    ['QW', 'b', '>400', '[b] > 400'], ['QW', 'g', '=3', '[g] = 3'], ['QW', 'yn', '=True', '[yn] = True'], ['QW', 's', 'Not Between 30 And 150', '[s] Not Between 30 And 150'],
  ])('%s, %s %s (a datasheet or form Filter; a form or report Where Condition; a subform link): the order of the unfiltered query', async (name, field, crit, where) => {
    const all = await read(name, {});
    const ref = await read(name, { where });   // the Where Condition: bc_* only, no index
    expect(ref.length).toBeGreaterThan(0);
    expect(ref).toEqual(all.filter((r) => ref.includes(r)));   // a subsequence of the query, in its order
    expect(await read(name, { filter: [{ field, criteria: crit }] }), 'datasheet Filter').toEqual(ref);
    expect(await read(name, { filter: [{ field, criteria: crit }], where: '[id] > 0' }), 'form Filter and Where Condition').toEqual(ref);
    expect(await read(name, { filter: [{ field, criteria: crit }, { field: 'id', criteria: '>0' }] }), 'two criteria').toEqual(ref);
  });
});

// ---- A statement that an index could answer alone: the covering scan (uncoveredColumn in compile.ts) ----
// The plus on a criterion stops an index SEARCH, not an index SCAN: when one index holds every column the statement reads (the rowid is in every index) SQLite scans that
// one, in ITS order. T(id, b indexed): `SELECT TOP 8 id WHERE b In (2, 6, 14)` answered the rows of b = 2 first, `First(id)` another row (0.9.2 too). From now on the
// reference for one table is the table's order itself (T0: the same rows, no index), in the fast form and in the plain one.
const COVERED = [
  // the reviewer's cases
  'SELECT TOP 8 {T}.id FROM {T} WHERE {T}.b In (5, 9, 40, 100, 500, 700)',
  'SELECT First({T}.id) AS f FROM {T} WHERE {T}.b In (5, 9, 40, 100, 500, 700)',
  'SELECT First({T}.id) AS f, {T}.nn FROM {T} WHERE {T}.b In (5, 9, 40, 100, 500, 700) GROUP BY {T}.nn',
  // rows, with or without a criterion, TOP n, a range, a negation
  'SELECT {T}.id, {T}.b FROM {T}', 'SELECT {T}.id FROM {T}', 'SELECT {T}.id, {T}.g FROM {T}', 'SELECT {T}.id, {T}.g, {T}.b FROM {T}', 'SELECT {T}.id, {T}.nn FROM {T}', 'SELECT {T}.id, {T}.txt FROM {T}',
  'SELECT {T}.id FROM {T} WHERE {T}.b > 900', 'SELECT TOP 5 {T}.id, {T}.b FROM {T} WHERE {T}.b <> 6', 'SELECT TOP 30 {T}.id, {T}.b FROM {T}', 'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b Between 100 And 300',
  'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b Is Not Null', 'SELECT {T}.id, {T}.g, {T}.b FROM {T} WHERE {T}.g = 2', 'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b = 6', 'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b Is Null',
  'SELECT {T}.id FROM {T} WHERE {T}.id < 100', 'SELECT {T}.id FROM {T} WHERE {T}.b > 3 Or {T}.g = 2',
  // First / Last, grouped or not
  'SELECT First({T}.id) AS f, Last({T}.id) AS l FROM {T} WHERE {T}.b > 3', 'SELECT First({T}.id) AS f, Last({T}.id) AS l FROM {T}', 'SELECT {T}.g, First({T}.id) AS f, Last({T}.id) AS l FROM {T} WHERE {T}.b > 3 GROUP BY {T}.g',
  'SELECT {T}.g, First({T}.b) AS f, Last({T}.b) AS l FROM {T} GROUP BY {T}.g', 'SELECT {T}.nn, First({T}.id) AS f, Last({T}.id) AS l FROM {T} GROUP BY {T}.nn',
  // the tied rows of a sort
  'SELECT {T}.id, {T}.g FROM {T} ORDER BY {T}.g', 'SELECT TOP 10 {T}.id, {T}.g FROM {T} ORDER BY {T}.g', 'SELECT {T}.id, {T}.g FROM {T} WHERE {T}.b > 3 ORDER BY {T}.g DESC', 'SELECT TOP 10 {T}.id, {T}.nn FROM {T} ORDER BY {T}.nn DESC',
  'SELECT {T}.id, {T}.txt FROM {T} ORDER BY {T}.txt', 'SELECT TOP 10 PERCENT {T}.id, {T}.g FROM {T} ORDER BY {T}.g',
  // the variant a DISTINCT or a GROUP BY shows (abc / ABC / Abc)
  'SELECT DISTINCT {T}.txt FROM {T}', 'SELECT {T}.txt, Count(*) AS n FROM {T} GROUP BY {T}.txt', 'SELECT {T}.txt, First({T}.id) AS f FROM {T} GROUP BY {T}.txt', 'SELECT DISTINCT {T}.g FROM {T}', 'SELECT DISTINCT {T}.g, {T}.b FROM {T}',
  // a subquery is a set (free), the outer query shows its rows; a derived table
  'SELECT {T}.id FROM {T} WHERE {T}.id In (SELECT x.id FROM {T} AS x WHERE x.b > 3) AND {T}.g = 2', 'SELECT q.id, q.g FROM (SELECT {T}.id, {T}.g FROM {T} WHERE {T}.b > 3) AS q', 'SELECT q.g, First(q.id) AS f FROM (SELECT {T}.id, {T}.g FROM {T}) AS q GROUP BY q.g',
  'SELECT {T}.id, (SELECT First(x.b) FROM {T} AS x WHERE x.g = {T}.g) AS f FROM {T} WHERE {T}.id < 20', 'SELECT {T}.id, {T}.b FROM {T} UNION ALL SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b < 10',
];
it.each(COVERED)('a covered statement reads the table in its own order, on every index set: %s', (sql) => { same(sql); });

// The plans: the reviewer's statement scans the table (no index scan), where it had SCAN ... USING COVERING INDEX
const planOf = (sql: string, fastPath = true): string => {
  const c = compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
  return (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...c.params) as { detail: string }[]).map((r) => r.detail).join(' ; ');
};
it('the covering scan is gone from the plans: the table is scanned, an exempt = still searches its index, a total keeps its covering index', () => {
  for (const T of ['T1', 'T2', 'T3', 'T4', 'T5', 'T1A', 'T4A', 'T5A']) {
    expect(planOf(`SELECT TOP 8 ${T}.id FROM ${T} WHERE ${T}.b In (2, 6, 14)`), T).toBe('SCAN a0');
    expect(planOf(`SELECT ${T}.id, ${T}.b FROM ${T}`), T).toBe('SCAN a0');
    expect(planOf(`SELECT First(${T}.id) AS f FROM ${T} WHERE ${T}.b > 3`), T).toBe('SCAN a0');
  }
  expect(planOf('SELECT T1.id, T1.b FROM T1 WHERE T1.b = 6')).toMatch(/SEARCH a0 USING (COVERING )?INDEX bcx_T1\.b \(b=\?\)/);   // an exempt = keeps its index: the rows of one value are in rowid order
  expect(planOf('SELECT Count(*) AS c FROM T1 WHERE T1.b > 3')).toMatch(/USING (COVERING )?INDEX bcx_T1\.b/);   // a total of whole numbers does not depend on the order
  expect(planOf('SELECT T1.id FROM T1 WHERE T1.id In (SELECT x.id FROM T1 AS x WHERE x.b > 3)')).toMatch(/USING (COVERING )?INDEX bcx_T1\.b/);   // a subquery is a set
});

// One table that no index covers compiles to the SQL it did before: no typeof, no NOT INDEXED, the same text as on a table with no index
it('a statement no index covers is not changed: the SQL of an indexed table is the one of T0', () => {
  for (const sql of ['SELECT {T}.id, {T}.seq FROM {T} WHERE {T}.b > 3', 'SELECT TOP 5 {T}.id, {T}.d FROM {T} WHERE {T}.b In (5, 9, 40)', 'SELECT First({T}.seq) AS f FROM {T} WHERE {T}.g > 1',
    'SELECT {T}.seq, Count(*) AS n FROM {T} GROUP BY {T}.seq', 'SELECT {T}.id, {T}.cur FROM {T} ORDER BY {T}.cur']) {
    const base = compileSelect(bindQuery(parseSql(sql.replaceAll('{T}', 'T0')), catalog), {}, { locale: 'fr-FR' });
    expect(base.sql).not.toMatch(/typeof|NOT INDEXED/);
    for (const T of TABLES.slice(1)) {
      const c = compileSelect(bindQuery(parseSql(sql.replaceAll('{T}', T)), catalog), {}, { locale: 'fr-FR' });
      expect(c.sql.replaceAll(`"${T}"`, '"T0"'), `${T}: ${sql}`).toBe(base.sql);
      expect(c.params).toEqual(base.params);
    }
  }
  // and a covered one carries the guard and nothing else of the order's rule
  expect(compileSelect(bindQuery(parseSql('SELECT TOP 8 T1.id FROM T1 WHERE T1.b In (2, 6, 14)'), catalog), {}, { locale: 'fr-FR' }).sql).toMatch(/\(\+"a0"\."b" IN \(\?, \?, \?\)\) AND typeof\("a0"\."(g|w|x|nn|dbl|sng|cur|txt|d|seq)"\) IS NOT NULL/);
});

// A table whose every column is in an index (a lookup table: id and an indexed name): no column left to read, so the table is read NOT INDEXED, unless a conjunct kept its index
describe('a table whose every column an index holds', () => {
  beforeAll(() => {
    for (const [name, ixd] of [['U0', false], ['U1', true]] as const) {
      createTable(db, t(name, [f('id', 'autoNumber'), f('k', 'number', { numberSize: 'longInteger', ...ix(ixd) })]));
      db.exec('BEGIN');
      for (let i = 0; i < 300; i++) db.prepare(`INSERT INTO "${name}" ("k") VALUES (?)`).run(i % 37 === 0 ? null : (i * 7919) % 50);
      db.exec('COMMIT');
    }
  });
  it.each([
    'SELECT {T}.id, {T}.k FROM {T}', 'SELECT {T}.id FROM {T}', 'SELECT TOP 10 {T}.id, {T}.k FROM {T} WHERE {T}.k > 3', 'SELECT First({T}.id) AS f FROM {T} WHERE {T}.k In (3, 4, 20)', 'SELECT {T}.id, {T}.k FROM {T} WHERE {T}.k = 7',
    'SELECT {T}.k, First({T}.id) AS f, Last({T}.id) AS l FROM {T} GROUP BY {T}.k', 'SELECT {T}.id, {T}.k FROM {T} ORDER BY {T}.k', 'SELECT {T}.id, {T}.k FROM {T} WHERE {T}.k Is Null',
  ])('is read in its own order: %s', (sql) => {
    const ref = safe(sql.replaceAll('{T}', 'U0'), false);
    expect(ref.length).toBeGreaterThan(0);
    expect(safe(sql.replaceAll('{T}', 'U1'), true)).toEqual(ref);
    expect(safe(sql.replaceAll('{T}', 'U1'), false)).toEqual(ref);
  });
  it('NOT INDEXED where no conjunct needs the index, the search kept where one does', () => {
    expect(planOf('SELECT U1.id, U1.k FROM U1')).toBe('SCAN a0');
    expect(compileSelect(bindQuery(parseSql('SELECT U1.id, U1.k FROM U1 WHERE U1.k > 3'), catalog), {}, { locale: 'fr-FR' }).sql).toMatch(/"U1" AS "a0" NOT INDEXED WHERE \+"a0"\."k" > \?/);
    expect(planOf('SELECT U1.id, U1.k FROM U1 WHERE U1.k = 7')).toMatch(/SEARCH a0 USING (COVERING )?INDEX bcx_U1\.k \(k=\?\)/);
    expect(compileSelect(bindQuery(parseSql('SELECT U1.id, U1.k FROM U1 WHERE U1.k = 7'), catalog), {}, { locale: 'fr-FR' }).sql).not.toMatch(/NOT INDEXED/);
  });
});

let generated: (seed: number) => string[] = () => [];
// Generated statements: the select list is drawn so that about half are covered by some index; each is compared in order and by value with T0 on every index set (ANALYZEd copies too)
{
  // Each statement runs on 18 tables (AutoNumber key, ANALYZEd, Long Integer key) in two forms: 200 a run in the unit suite (500 took 43 to 55 s a run on a busy machine, against
  // a limit of 60), 500 with BASECRAFT_PAGES_LONG_TESTS=1; a timeout of their own either way.
  const GEN = 4, PER = process.env.BASECRAFT_PAGES_LONG_TESTS === '1' ? 500 : 200;
  const gen = (seedStart: number): string[] => {
    let seed = seedStart;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
    const INDEXED = ['id', 'g', 'b', 'nn', 'dbl', 'txt'], OTHER = ['seq', 'cur', 'd', 'sng'];
    // half of the statements (anchor) read only the columns one index set holds; the other half draw any column
    const ANCHORS = [['b'], ['g'], ['g', 'b'], ['nn'], ['dbl'], ['txt'], ['b', 'nn'], ['txt', 'g']];
    const CRIT: Record<string, () => string[]> = {
      id: () => [`{T}.id < ${int(10, 500)}`],
      b: () => [`{T}.b > ${int(0, 900)}`, `{T}.b In (${[int(0, 40), int(0, 1000), int(0, 1000), int(0, 40)].join(', ')})`, `{T}.b Between ${int(0, 400)} And ${int(400, 1000)}`, `{T}.b = ${int(0, 40)}`, '{T}.b Is Null', `{T}.b <> ${int(0, 40)}`],
      g: () => [`{T}.g = ${int(1, 5)}`, `{T}.g > ${int(1, 4)}`],
      nn: () => [`{T}.nn < ${int(1, 8)}`, `{T}.nn In (1, 4, 7)`],
      dbl: () => ['{T}.dbl > 0', '{T}.dbl Is Not Null'],
      txt: () => ['{T}.txt = "abc"', '{T}.txt Is Not Null'],
    };
    const q = (): string => {
      const anchor = rnd() < 0.5 ? ['id', ...pick(ANCHORS)] : null, pool = anchor ?? INDEXED;
      const cs = ((): string[] => {
        const out = new Set<string>(), n = int(1, 3);
        if (anchor || rnd() < 0.5) while (out.size < n && out.size < pool.length) out.add(pick(pool)); else { out.add(pick(OTHER)); if (rnd() < 0.5) out.add(pick(INDEXED)); }
        return [...out];
      })();
      const crit = (): string => Array.from({ length: rnd() < 0.2 ? 2 : 1 }, () => pick(CRIT[pick(pool)]())).join(' And ');
      const c = cs.map((x) => `{T}.${x}`), w = rnd() < 0.75 ? ` WHERE ${crit()}` : '', ob = rnd() < 0.3 ? ` ORDER BY {T}.${pick(pool)}${rnd() < 0.3 ? ' DESC' : ''}` : '';
      const grp = (): string => pick(pool.filter((x) => x !== 'id' && x !== 'dbl').concat(anchor ? [] : ['g']));
      switch (int(0, 6)) {
        case 0: return `SELECT ${c.join(', ')} FROM {T}${w}${ob}`;
        case 1: return `SELECT TOP ${int(1, 60)} ${c.join(', ')} FROM {T}${w}${ob}`;
        case 2: return `SELECT First({T}.${pick(pool)}) AS f, Last({T}.${pick(pool)}) AS l FROM {T}${w}`;
        case 3: { const g = grp(); return `SELECT {T}.${g}, First({T}.${pick(pool)}) AS f, Last({T}.${pick(pool)}) AS l FROM {T}${w} GROUP BY {T}.${g}`; }
        case 4: return `SELECT DISTINCT ${c.join(', ')} FROM {T}${w}`;
        case 5: { const g = grp(); return `SELECT {T}.${g}, Count(*) AS n FROM {T}${w} GROUP BY {T}.${g}`; }
        default: return `SELECT TOP ${int(1, 40)} ${c.join(', ')} FROM {T}${w} ORDER BY {T}.${pick(pool)}`;
      }
    };
    return Array.from({ length: PER }, q);
  };
  generated = gen;
  for (let k = 0; k < GEN; k++) {
    it(`generated statements ${k + 1}/${GEN} (${PER}): in order and by value as T0 on every index set`, () => {
      let guarded = 0;
      for (const sql of gen(1000 + k * 7919)) {
        const ref0 = safe(sql.replaceAll('{T}', 'T0'), false);
        if (ref0.length === 1 && ref0[0].startsWith('error:')) continue;
        for (const T of TABLES.slice(1)) {
          const q = sql.replaceAll('{T}', T);
          expect(safe(q, true), q).toEqual(ref0);
          if (T === 'T4' || T === 'T1A') expect(safe(q, false), q + ' (plain)').toEqual(ref0);
        }
        if (TABLES.some((T) => /typeof\(/.test(compileSelect(bindQuery(parseSql(sql.replaceAll('{T}', T)), catalog), {}, { locale: 'fr-FR' }).sql))) guarded++;
      }
      expect(guarded, 'statements an index covers').toBeGreaterThan(PER * 0.25);
    }, 600_000);
  }
}

// Through the real path: the pages of a covered query, its count, a datasheet filter over it; DLookup / DFirst / DLast
describe('a covered query read through pageQuerySource and the domain functions is the table\'s order on every index set', () => {
  const info2 = localeInfo('fr-FR'), ctx2 = { info: info2, writeSeq: () => 0 };
  const pg = (sql: string, req: { offset?: number; limit?: number; filter?: { field: string; criteria: string }[]; where?: string }): string => {
    const p = pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 5000, ...req }, ctx2);
    return JSON.stringify([p.rows.map((r) => r.map(String).join('|')), p.rowids, p.total]);
  };
  const QS = ['SELECT {T}.id, {T}.b FROM {T}', 'SELECT {T}.id, {T}.g, {T}.b FROM {T}', 'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b In (5, 9, 40, 100, 500, 700)', 'SELECT {T}.id, {T}.txt FROM {T}'];
  it.each(QS)('first page, a later page, the count: %s', (sql) => {
    for (const req of [{ offset: 0, limit: 30 }, { offset: 100, limit: 30 }, { offset: 450, limit: 500 }]) {
      const ref = pg(sql.replaceAll('{T}', 'T0'), req);
      if (req.offset === 0) expect(JSON.parse(ref)[0].length).toBeGreaterThan(0);
      for (const T of TABLES.slice(1)) expect(pg(sql.replaceAll('{T}', T), req), `${T} ${JSON.stringify(req)}`).toBe(ref);
    }
  });
  it.each(QS.slice(0, 3))('a datasheet filter and a Where Condition over it: %s', (sql) => {
    for (const [field, crit, where] of [['b', '>3', '[b] > 3'], ['b', 'In (5, 9, 40, 100, 500)', '[b] In (5, 9, 40, 100, 500)'], ['b', '=6', '[b] = 6'], ['id', '>100', '[id] > 100']]) {
      const ref = pg(sql.replaceAll('{T}', 'T0'), { where });
      for (const T of TABLES.slice(1)) {
        const q = sql.replaceAll('{T}', T);
        expect(pg(q, { filter: [{ field, criteria: crit }], limit: 40 }), `${T} ${field} ${crit}`).toBe(pg(sql.replaceAll('{T}', 'T0'), { filter: [{ field, criteria: crit }], limit: 40 }));
        expect(pg(q, { where }), `${T} where ${where}`).toBe(ref);
      }
    }
  });
  it.each([['DLookup', 'id', 'b In (5, 9, 40, 100, 500, 700)'], ['DFirst', 'id', 'b > 900'], ['DLast', 'id', 'b > 900'], ['DFirst', 'g', 'b > 3'], ['DLast', 'b', 'g = 2'], ['DLookup', 'txt', 'b Between 100 And 700']])('%s("%s", T, "%s")', (fn, expr, crit) => {
    const ref = domain(fn, expr, 'T0', crit);
    for (const T of TABLES.slice(1)) expect(domain(fn, expr, T, crit), `${fn} ${T}`).toBe(ref);
  });
  it('an append query reading through a covered query appends the rows in the table\'s order', async () => {
    const o = { skipFailures: false, replaceTable: false };
    const rowsIn = (name: string): string => JSON.stringify((db.prepare(`SELECT src FROM "${name}" ORDER BY rowid`).all() as { src: number }[]).map((r) => r.src));
    for (const T of TABLES) {
      createTable(db, t(`D_${T}`, [f('id', 'autoNumber'), f('src', 'number', { numberSize: 'longInteger' })]));
      expect(await runAction(db, { kind: 'sql', sql: `INSERT INTO D_${T} (src) SELECT ${T}.id FROM ${T} WHERE ${T}.b In (5, 9, 40, 100, 500, 700)` }, {}, o, { ...ctx2, now: () => new Date(2026, 9, 23) })).toMatchObject({ ok: true });
    }
    const ref = rowsIn('D_T0');
    expect(JSON.parse(ref).length).toBeGreaterThan(10);
    expect(JSON.parse(ref)).toEqual([...JSON.parse(ref)].sort((a, b) => a - b));
    for (const T of TABLES.slice(1)) expect(rowsIn(`D_${T}`), T).toBe(ref);
  });
});

// The count over the query itself does not depend on the order of its rows: the statement it runs is compiled without the covering guard (answerIgnoresOrder), so SQLite
// counts on the narrowest index; the pages, the kept keys and the aggregates keep the guarded statement. Observed through pageQuerySource: the statements it prepares.
describe('the count of a covered query scans the index again, the page still scans the table', () => {
  const info3 = localeInfo('fr-FR');
  let seq = 1000;
  const ctx3 = { info: info3, writeSeq: () => seq };
  type Req = { offset?: number; limit?: number; filter?: { field: string; criteria: string }[]; where?: string; sort?: { field: string; dir: 'asc' | 'desc' }[]; aggregates?: { field: string; fn: 'sum' }[] };
  const seen = (sql: string, req: Req): { rows: string[]; rowids: unknown[]; total: number; counts: string[]; pages: string[] } => {
    const all: string[] = [];
    const orig = db.prepare.bind(db);
    (db as unknown as { prepare: (s: string) => unknown }).prepare = (s: string) => { all.push(s); return orig(s); };
    try {
      seq++;   // a new write sequence: nothing is cached from the previous request
      const p = pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 5000, ...req }, ctx3);
      return { rows: p.rows.map((r) => r.map(String).join('|')), rowids: p.rowids, total: p.total, counts: all.filter((x) => /^SELECT count\(\*\) FROM \(/.test(x)), pages: all.filter((x) => / LIMIT \? OFFSET \?$/.test(x)) };
    } finally { delete (db as unknown as { prepare?: unknown }).prepare; }
  };
  const plan = (sql: string): string => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(' / ');
  const top = (sql: string): string => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { parent: number; detail: string }[]).filter((r) => r.parent === 0).map((r) => r.detail).join(' / ');
  const SHAPES: [string, string][] = [['T1', 'SELECT {T}.id, {T}.b FROM {T}'], ['T2', 'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b > 3'], ['T4', 'SELECT {T}.id, {T}.g, {T}.b FROM {T}'], ['T5', 'SELECT {T}.id, {T}.g, {T}.b FROM {T} WHERE {T}.g > 1'],
    ['T3', 'SELECT {T}.id, {T}.txt FROM {T}'], ['T1A', 'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b In (5, 9, 40, 100, 500, 700)'], ['T4A', 'SELECT TOP 40 {T}.id, {T}.g, {T}.b FROM {T}']];
  it.each(SHAPES)('on %s the count statement scans an index, the page statement the table: %s', (T, tpl) => {
    const sql = tpl.replaceAll('{T}', T);
    // a count only (limit 0)
    const r = seen(sql, { limit: 0 });
    expect(r.counts, 'a count ran').toHaveLength(1);
    expect(r.counts[0]).not.toMatch(/typeof\(|NOT INDEXED/);
    expect(plan(r.counts[0])).toMatch(/USING (COVERING )?INDEX/);
    expect(r.total).toBe(safe(sql, true).length);
    expect(r.total).toBe(safe(tpl.replaceAll('{T}', 'T0'), false).length);
    // a page long enough to leave rows after it: the count runs; the page statement is the guarded one
    const p = seen(sql, { limit: 10 });
    expect(p.total).toBe(r.total);
    expect(p.pages.length).toBeGreaterThan(0);
    // the page's own rows (top level of the plan) are the table's; the list of the probe's keyed form (another level) may use an index
    for (const sqlPage of p.pages) expect(top(sqlPage), 'page plan').not.toMatch(/USING (COVERING )?INDEX/);
    expect(p.rows).toEqual(seen(tpl.replaceAll('{T}', 'T0'), { limit: 10 }).rows);
  });
  it('a lazy count (a page shorter than its limit) runs no count statement', () => {
    const r = seen('SELECT T1.id, T1.b FROM T1 WHERE T1.b > 900', { limit: 5000 });
    expect(r.counts).toHaveLength(0);
    expect(r.total).toBe(r.rows.length);
  });
  const QS3 = ['SELECT {T}.id, {T}.b FROM {T}', 'SELECT {T}.id, {T}.g, {T}.b FROM {T}', 'SELECT {T}.id, {T}.b FROM {T} WHERE {T}.b In (5, 9, 40, 100, 500, 700)', 'SELECT {T}.id, {T}.txt FROM {T}', 'SELECT TOP 25 {T}.id, {T}.g FROM {T} ORDER BY {T}.g',
    'SELECT {T}.id, {T}.b FROM {T} WHERE Len({T}.b) > 1'];
  it.each(QS3)('total = the rows of the guarded statement = T0\'s total, the rows unchanged: first page, later page, filter, sort: %s', (tpl) => {
    const T0q = tpl.replaceAll('{T}', 'T0');
    const reqs: Req[] = [{ limit: 0 }, { limit: 30 }, { offset: 100, limit: 30 }, { limit: 30, filter: [{ field: 'id', criteria: '>50' }] }, { limit: 30, sort: [{ field: 'id', dir: 'desc' }] }, { offset: 120, limit: 30, sort: [{ field: 'id', dir: 'asc' }] }, { limit: 30, where: '[id] > 20' }];
    for (const T of TABLES.slice(1)) {
      const q = tpl.replaceAll('{T}', T);
      for (const req of reqs) {
        const a = seen(q, req), ref = seen(T0q, req);
        expect(a.total, `${T} ${JSON.stringify(req)}`).toBe(ref.total);
        expect({ rows: a.rows, rowids: a.rowids }, `${T} ${JSON.stringify(req)}`).toEqual({ rows: ref.rows, rowids: ref.rowids });
      }
      expect(seen(q, { limit: 0 }).total, T).toBe(safe(q, true).length);
    }
  });
  it('the aggregates row keeps the guarded statement and gives the same sums', () => {
    for (const T of ['T1', 'T4A']) {
      const a = pageQuerySource(db, { kind: 'sql', sql: `SELECT ${T}.id, ${T}.b FROM ${T}` }, { offset: 0, limit: 10, aggregates: [{ field: 'b', fn: 'sum' }] }, { ...ctx3, writeSeq: () => ++seq });
      const z = pageQuerySource(db, { kind: 'sql', sql: 'SELECT T0.id, T0.b FROM T0' }, { offset: 0, limit: 10, aggregates: [{ field: 'b', fn: 'sum' }] }, { ...ctx3, writeSeq: () => ++seq });
      expect(a.aggregates).toEqual(z.aggregates);
    }
  });
  it('the same request twice in one write sequence, then after a write: the cached total and the keys agree with the guarded statement', () => {
    createTable(db, t('W1', [f('id', 'autoNumber'), f('b', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('txt', 'shortText')]));
    db.exec('INSERT INTO "W1" ("b", "txt") VALUES (3, \'x\'), (1, \'y\'), (3, \'z\'), (2, \'x\'), (1, \'w\')');
    for (const sql of ['SELECT W1.id, W1.b FROM W1', 'SELECT W1.id, W1.b FROM W1 WHERE Len(W1.b) > 0']) {
      for (const req of [{ limit: 0 }, { offset: 1, limit: 2 }, { limit: 2, sort: [{ field: 'b', dir: 'asc' as const }] }]) {
        seq++;
        const first = pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, ...req }, ctx3);
        const twice = pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, ...req }, ctx3);
        expect(twice).toEqual(first);
        expect(first.total).toBe(5);
        db.exec('INSERT INTO "W1" ("b", "txt") VALUES (1, \'n\')');
        seq++;
        const after = pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, ...req }, ctx3);
        expect(after.total, `${sql} ${JSON.stringify(req)}`).toBe(first.total + 1);
        db.exec('DELETE FROM "W1" WHERE rowid = (SELECT max(rowid) FROM "W1")');
      }
    }
  });
  it.each([0, 1, 2, 3])('generated statements %d: the total of the count statement equals the guarded statement\'s rows and T0\'s, on every index set', (k) => {
    let counted = 0;
    for (const tpl of generated(5000 + k * 104729).slice(0, 150)) {
      const ref0 = safe(tpl.replaceAll('{T}', 'T0'), false);
      if (ref0.length === 1 && ref0[0].startsWith('error:')) continue;
      for (const T of TABLES.slice(1)) {
        const q = tpl.replaceAll('{T}', T);
        const r = seen(q, { limit: 0 });
        const guarded = /typeof\(/.test(compileSelect(bindQuery(parseSql(q), catalog), {}, { locale: 'fr-FR' }).sql);
        if (guarded && r.counts.length === 1) { expect(r.counts[0], q).not.toMatch(/typeof\(/); counted++; }
        expect(r.total, q).toBe(ref0.length);
      }
    }
    expect(counted, 'counts that dropped the guard').toBeGreaterThan(20);
  });
});
// The field that is the rowid, read from the design (compile.ts rowidField): what keepsRowidOrder and uncoveredColumn leave out of « the columns an index must hold ».
it('the rowid is the AutoNumber or the only whole-number primary key, whatever the case of its name; a Double key is not', () => {
  const indexes = [{ name: 'ix_gb', fields: [{ name: 'g', desc: false }, { name: 'b', desc: false }], unique: false }];
  const cols = [f('g', 'number', { numberSize: 'longInteger' }), f('b', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('p', 'shortText')];
  const auto = { ...t('A', [f('ID', 'autoNumber'), ...cols]), indexes };
  const long = { ...t('L', [f('Key', 'number', { numberSize: 'longInteger', primaryKey: true }), ...cols]), indexes };
  const byte = { ...t('B', [f('Key', 'number', { numberSize: 'byte', primaryKey: true }), ...cols]), indexes };
  const dbl = { ...t('D', [f('Key', 'number', { numberSize: 'double', primaryKey: true }), ...cols]), indexes };
  const two = { ...t('C', [f('Key', 'number', { numberSize: 'longInteger', primaryKey: true }), f('k2', 'number', { numberSize: 'longInteger', primaryKey: true }), ...cols]), indexes };
  expect([auto, long, byte, dbl, two].map(rowidField)).toEqual(['ID', 'Key', 'Key', undefined, undefined]);
  // (g, b) holds all that « SELECT key, g, b ... WHERE b = 6 » reads besides the rowid: the index of b is not sure to be the one SQLite takes
  expect(keepsRowidOrder(auto, 'b', new Set(['id', 'g', 'b']))).toBe(false);   // the name as the query wrote it
  expect(keepsRowidOrder(long, 'b', new Set(['Key', 'g', 'b']))).toBe(false);
  expect(keepsRowidOrder(dbl, 'b', new Set(['Key', 'g', 'b']))).toBe(true);     // a Double key is a column of its own: (g, b) does not hold it
  // « SELECT key, b FROM T »: the index of b holds it all when the key is the rowid; the statement is then made to read p, which no covering index holds
  expect(uncoveredColumn(long, new Set(['Key', 'b']))).toBe('p');
  expect(uncoveredColumn(auto, new Set(['ID', 'b']))).toBe('p');
  expect(uncoveredColumn(dbl, new Set(['Key', 'b']))).toBeUndefined();
});
