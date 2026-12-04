// A join ON text = text compares keys (bc_gkey) SQLite finds through an index (a table's temp key table, a query's key column):
// same rows as Access's text equality (case ignored, accents kept, Null and nothing else never equal, "" = ""), and no table
// scanned once per row of another (public issue #4).
import { afterAll, beforeAll, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile, registerFunctions } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect } from './compile';

let dir: string;
let db: DatabaseSync;
const QUERIES: Record<string, string> = {
  QB: 'SELECT B.code, B.lib FROM B WHERE B.keep = "y";',
  Q10: 'SELECT W.Word, W.First5, W.Last5, Left([Word], 5) AS FnFirst5, Right([Word], 5) AS FnLast5 FROM W WHERE W.WordLen = 10;',
};
const catalog: QueryCatalog = { table: (n) => (isTableName(db, n) ? tableDesign(db, n) : null), query: (n) => QUERIES[n] ?? null };
const compiled = (sql: string, fastPath = true) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
const run = (sql: string, fastPath = true, keyed = fastPath): string[] => {
  const c = compiled(sql, fastPath);
  expect(/bcx_k\d/.test(c.sql)).toBe(keyed);
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  return (stmt.all(...c.params) as unknown as unknown[][]).map((r) => r.map(String).join('|')).sort();
};
const A = ['zoe', 'ZOE', 'Zoé', 'zoé', 'Zoe', '', null, 'x'];
const B: [string | null, string, string][] = [['Zoe', 'L1', 'y'], ['zoé', 'L2', 'y'], ['', 'L3', 'y'], [null, 'L4', 'y'], ['x', 'L5', 'n'], ['y', 'L6', 'y']];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bctj-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, t('A', [f('id', 'autoNumber'), f('nom', 'shortText')]));
  createTable(db, t('B', [f('id', 'autoNumber'), f('code', 'shortText'), f('lib', 'shortText'), f('keep', 'shortText')]));
  for (const n of A) db.prepare('INSERT INTO "A" ("nom") VALUES (?)').run(n);
  for (const [c, l, k] of B) db.prepare('INSERT INTO "B" ("code", "lib", "keep") VALUES (?, ?, ?)').run(c, l, k);
  // the shape of issue #4: words, and the 10-letter ones whose halves are words too
  createTable(db, t('W', [f('ID', 'autoNumber'), f('Word', 'shortText', { indexed: 'yesNoDuplicates' }), f('WordLen', 'number', { indexed: 'yesDuplicates' }),
    f('First5', 'shortText'), f('Last5', 'shortText'), f('Tag', 'shortText')]));
  for (const w of ['apple', 'Bread', 'crumb', 'ÉTUDE', 'applebread', 'BREADcrumb', 'crumbapple', 'étudeapple', 'applesauce', 'zzzzzzzzzz', 'pie']) {
    db.prepare('INSERT INTO "W" ("Word", "WordLen", "First5", "Last5", "Tag") VALUES (?, ?, ?, ?, ?)').run(w, w.length, w.slice(0, 5), w.slice(-5), `t-${w}`);
  }
});
afterAll(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const same = (a: string | null, b: string | null) => a !== null && b !== null && a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
const kept = B.filter((b) => b[2] === 'y');

it('INNER JOIN a table to a query on text: case ignored, accents kept, "" = "", Null never', () => {
  const expected = A.flatMap((a) => kept.filter((b) => same(a, b[0])).map((b) => `${a}|${b[1]}`)).sort();
  expect(expected.length).toBeGreaterThan(3);
  expect(run('SELECT A.nom, QB.lib FROM A INNER JOIN QB ON QB.code = A.nom;')).toEqual(expected);
  expect(run('SELECT A.nom, QB.lib FROM QB INNER JOIN A ON A.nom = QB.code;')).toEqual(expected);
});

it('LEFT JOIN keeps the unmatched rows of the table', () => {
  const expected = A.flatMap((a) => { const m = kept.filter((b) => same(a, b[0])); return m.length ? m.map((b) => `${a}|${b[1]}`) : [`${a}|null`]; }).sort();
  expect(run('SELECT A.nom, QB.lib FROM A LEFT JOIN QB ON QB.code = A.nom;')).toEqual(expected);
});

it('two tables on text: the same rows', () => {
  const expected = A.flatMap((a) => B.filter((b) => same(a, b[0])).map((b) => `${a}|${b[1]}`)).sort();
  expect(run('SELECT A.nom, B.lib FROM A INNER JOIN B ON B.code = A.nom;')).toEqual(expected);
  expect(run('SELECT A.nom, B.lib FROM B INNER JOIN A ON A.nom = B.code;')).toEqual(expected);
});

it('ON with several conditions: the first text = text keyed, the rest as it was; the slow path agrees', () => {
  for (const sql of [
    'SELECT A.nom, B.lib FROM A INNER JOIN B ON B.code = A.nom AND B.keep = "y";',
    'SELECT A.nom, B.lib FROM A LEFT JOIN B ON B.keep = "y" AND B.code = A.nom AND B.lib <> "L2";',
    'SELECT A.nom, QB.lib FROM A INNER JOIN QB ON QB.lib Like "L*" AND QB.code = A.nom;',
  ]) {
    const fast = run(sql);
    expect(fast.length).toBeGreaterThan(2);
    expect(fast).toEqual(run(sql, false));
  }
});

it('a correlated subquery on text (Exists, scalar, In with a WHERE): keyed, the same rows as the slow path', () => {
  for (const sql of [
    'SELECT A.nom FROM A WHERE Exists (SELECT * FROM QB WHERE QB.code = A.nom);',
    'SELECT A.nom FROM A WHERE Not Exists (SELECT * FROM B WHERE A.nom = B.code AND B.keep = "y");',
    'SELECT A.nom, (SELECT First(QB.lib) FROM QB WHERE QB.code = A.nom) FROM A;',
    'SELECT A.nom FROM A WHERE A.nom In (SELECT B.code FROM B WHERE B.code = A.nom);',
  ]) {
    const fast = run(sql);
    expect(fast.length).toBeGreaterThan(1);
    expect(fast).toEqual(run(sql, false));
  }
});

it('an expression that gives a text on one side (Left, &): keyed, the same rows as the slow path', () => {
  for (const sql of [
    'SELECT A.nom, B.lib FROM A INNER JOIN B ON Left(A.nom, 3) = B.code;',
    'SELECT A.nom, B.lib FROM A LEFT JOIN B ON B.code = A.nom & "";', // Null & "" is "": it finds the "" of B
    'SELECT A.nom, QB.lib FROM A INNER JOIN QB ON UCase(QB.code) = A.nom;',
    'SELECT A.nom, B.lib FROM A INNER JOIN B ON B.keep = "y" AND LCase(A.nom) = B.code;', // the join, not the criterion
  ]) {
    const fast = run(sql);
    expect(fast.length).toBeGreaterThan(2);
    expect(fast).toEqual(run(sql, false));
  }
  // an expression on both sides, a constant: no side to look up, the comparison stays as it was
  for (const sql of ['SELECT A.nom, B.lib FROM A INNER JOIN B ON Left(A.nom, 1) = Left(B.code, 1);', 'SELECT A.nom, B.lib FROM A INNER JOIN B ON B.code = UCase("zoe");']) {
    expect(run(sql, true, false)).toEqual(run(sql, false));
  }
});

it('outer joins of two tables on text, either side kept: the same rows as the slow path', () => {
  for (const sql of [
    'SELECT A.nom, B.lib FROM A LEFT JOIN B ON A.nom = B.code;',
    'SELECT A.nom, B.lib FROM A RIGHT JOIN B ON A.nom = B.code;',
    'SELECT A.nom, B.lib, QB.lib FROM (A LEFT JOIN B ON A.nom = B.code) LEFT JOIN QB ON B.code = QB.code;',
    'SELECT A.nom, B.lib FROM A RIGHT JOIN B ON A.nom = B.code AND B.keep = "y";',
  ]) {
    const fast = run(sql);
    expect(fast.length).toBeGreaterThan(5);
    expect(fast).toEqual(run(sql, false));
  }
});

/** The plan's full scans that run inside a loop, once per row of an outer source: each makes the statement quadratic. */
const innerScans = (sql: string, params: unknown[]): string[] => {
  const loops = new Map<number, number>(); // by parent: the loops met so far
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as { parent: number; detail: string }[]).filter((r) => {
    if (!/^(SCAN|SEARCH)\b/.test(r.detail)) return false;
    const n = loops.get(r.parent) ?? 0;
    loops.set(r.parent, n + 1);
    return n > 0 && r.detail.startsWith('SCAN');
  }).map((r) => r.detail);
};

it('issue #4: one or two joins on text, tables or a saved query, a field or Left() of it: no source scanned once per row of another', () => {
  const tags = 'A.Tag AS FirstTag', tags2 = `${tags}, B.Tag AS LastTag`;
  const shapes = [
    `SELECT Q.Word, ${tags} FROM W AS Q INNER JOIN W AS A ON Q.First5 = A.Word WHERE Q.WordLen = 10;`,
    `SELECT Q.Word, ${tags} FROM W AS A INNER JOIN W AS Q ON Q.First5 = A.Word WHERE Q.WordLen = 10;`,
    `SELECT Q.Word, ${tags} FROM W AS Q INNER JOIN W AS A ON Left(Q.Word, 5) = A.Word WHERE Q.WordLen = 10;`,
    `SELECT Q10.Word, ${tags} FROM Q10 INNER JOIN W AS A ON Q10.First5 = A.Word;`,
    `SELECT Q10.Word, ${tags} FROM Q10 INNER JOIN W AS A ON Q10.FnFirst5 = A.Word;`,
    `SELECT Q.Word, ${tags2} FROM W AS Q INNER JOIN W AS A ON Q.First5 = A.Word INNER JOIN W AS B ON Q.Last5 = B.Word WHERE Q.WordLen = 10;`,
    `SELECT Q.Word, ${tags2} FROM W AS Q INNER JOIN W AS A ON Left(Q.Word, 5) = A.Word INNER JOIN W AS B ON Right(Q.Word, 5) = B.Word WHERE Q.WordLen = 10;`,
    `SELECT Q10.Word, ${tags2} FROM Q10 INNER JOIN W AS A ON Q10.First5 = A.Word INNER JOIN W AS B ON Q10.Last5 = B.Word;`,
    `SELECT Q10.Word, ${tags2} FROM Q10 INNER JOIN W AS A ON Q10.FnFirst5 = A.Word INNER JOIN W AS B ON Q10.FnLast5 = B.Word;`,
  ];
  for (const sql of shapes) {
    const rows = run(sql);
    expect(rows.length).toBeGreaterThan(2);
    expect(rows).toEqual(run(sql, false));
    const c = compiled(sql);
    // a table's keys come from its key table, never computed row by row for the statement
    expect(c.sql).toContain('temp."bcx_key_');
    expect(c.sql).not.toMatch(/bc_gkey\("\w+"\) AS "bcx_k\d+" FROM "W"/);
    expect(innerScans(`SELECT * FROM (${c.sql}) AS "bcx_q" LIMIT 200 OFFSET 0`, c.params), sql).toEqual([]);
    expect(innerScans(`SELECT count(*) FROM (${c.sql})`, c.params), sql).toEqual([]);
  }
});

it('a key table follows the writes: this connection\'s, another one\'s, a rolled back one', () => {
  const sql = 'SELECT A.nom, B.lib FROM A INNER JOIN B ON A.nom = B.code;';
  const fresh = () => { const rows = run(sql); expect(rows).toEqual(run(sql, false)); return rows; };
  const before = fresh();
  db.prepare('INSERT INTO "B" ("code", "lib", "keep") VALUES (?, ?, ?)').run('X', 'L7', 'y');
  expect(fresh()).toEqual([...before, 'x|L7'].sort());
  db.prepare('UPDATE "A" SET "nom" = ? WHERE "nom" = ?').run('Y', 'x');
  expect(fresh()).toEqual([...before.filter((r) => !r.startsWith('x|')), 'Y|L6'].sort());
  db.prepare('UPDATE "A" SET "nom" = ? WHERE "nom" = ?').run('x', 'Y');
  db.exec('BEGIN');
  db.prepare('DELETE FROM "B" WHERE "lib" = ?').run('L7');
  expect(fresh()).toEqual(before); // built inside the transaction, and gone with it
  db.exec('ROLLBACK');
  expect(fresh()).toEqual([...before, 'x|L7'].sort());
  const other = new DatabaseSync(path.join(dir, 'test.basecraft'));
  other.prepare('DELETE FROM "B" WHERE "lib" = ?').run('L7');
  other.close();
  expect(fresh()).toEqual(before);
});

it('a query_only connection (the in-memory copy of a link) builds its key tables, and stays query_only', () => {
  const copy = new DatabaseSync(':memory:');
  try {
    copy.exec('CREATE TABLE "A" ("id" INTEGER PRIMARY KEY, "nom" TEXT); CREATE TABLE "B" ("id" INTEGER PRIMARY KEY, "code" TEXT, "lib" TEXT)');
    copy.exec(`INSERT INTO "A" ("nom") VALUES ('zoe'), ('Zoé'); INSERT INTO "B" ("code", "lib") VALUES ('ZOE', 'L1'), ('x', 'L2')`);
    registerFunctions(copy);
    copy.exec('PRAGMA query_only=ON');
    const c = compiled('SELECT A.nom, B.lib FROM A INNER JOIN B ON A.nom = B.code;');
    expect(authorizedPrepare(copy, c.sql).all(...c.params)).toEqual([{ c0: 'zoe', c1: 'L1' }]);
    expect(copy.prepare('PRAGMA query_only').get()).toEqual({ query_only: 1 });
  } finally { copy.close(); }
});

it('another tool\'s table (no rowid of its own): joined on text as before, the same rows as the slow path', () => {
  db.exec('CREATE TABLE "E" ("code" TEXT PRIMARY KEY, "lib" TEXT) WITHOUT ROWID');
  db.exec(`INSERT INTO "E" VALUES ('ZOE', 'E1'), ('zoé', 'E2'), ('', 'E3'), ('q', 'E4')`);
  try {
    for (const sql of ['SELECT A.nom, E.lib FROM E INNER JOIN A ON A.nom = E.code;', 'SELECT A.nom, E.lib FROM E LEFT JOIN QB ON QB.code = E.code INNER JOIN A ON A.nom = E.code;']) {
      const fast = run(sql);
      expect(fast.length).toBeGreaterThan(3);
      expect(fast).toEqual(run(sql, false));
    }
    // facing an expression: neither side has an index of its own, the comparison stays as it was
    const sql = 'SELECT A.nom, E.lib FROM A INNER JOIN E ON E.code = UCase(A.nom);';
    expect(run(sql, true, false)).toEqual(run(sql, false));
  } finally { db.exec('DROP TABLE "E"'); }
});
