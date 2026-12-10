// Access's three-valued rule for `x [Not] In (SELECT ...)`, measured on the Access engine with DAO (-1 True, 0 False, Null), and the
// unchanged rule of a LITERAL list `x In (1, Null)`. Every row goes through a real query, as a column and as a WHERE, on each path
// of the subquery's list: native SQLite IN, token (bc_list), BLOB (bc_listb, a correlated list) and the mixed-kinds loop.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { listScope, listScopes } from '../../shared/expr/sql';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { compileSelect } from './compile';
import { run } from './source';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const compiled = (sql: string, fastPath = true) => compileSelect(bindQuery(parseSql(sql), catalog), {}, { locale: 'fr-FR', fastPath });
/** 'T' | 'F' | 'N' of a column value, however the engine returns a Yes/No. */
const word = (v: unknown): string => {
  if (v === null) return 'N';
  if (v instanceof Uint8Array) { const s = JSON.parse(new TextDecoder().decode(v)) as { t: string; v?: boolean }; return s.t === 'bool' ? (s.v ? 'T' : 'F') : s.t; }
  return Number(v) === 0 ? 'F' : 'T';
};
const column = (expr: string): string => { const c = compiled(`SELECT (${expr}) AS r FROM S`); return word(run(db, c.sql, c.params)[0]?.[1]); };
const where = (expr: string): { kept: boolean; sql: string } => { const c = compiled(`SELECT id FROM S WHERE (${expr})`); return { kept: run(db, c.sql, c.params).length > 0, sql: c.sql }; };

// list name -> items, per kind: U holds a Null, P none, E is empty, NN only Nulls (measured with numbers)
const LISTS = { U: [1, 2, null], P: [1, 2], E: [], NN: [null, null] } as const;
const VALUES = {
  num: { miss: '3', hit: '1', col: (v: number | null) => v },
  text: { miss: '"z"', hit: '"A"', col: (v: number | null) => (v === null ? null : ['a', 'B'][v - 1]) },
  date: { miss: '#2025-03-05#', hit: '#2025-03-01#', col: (v: number | null) => (v === null ? null : `2025-03-0${v} 00:00:00`) },
} as const;
type Kind = keyof typeof VALUES;
// [x, list, In, Not In]: the Access table
const TABLE: ['miss' | 'hit' | 'null', keyof typeof LISTS, string, string][] = [
  ['miss', 'U', 'N', 'N'], ['miss', 'P', 'F', 'T'], ['miss', 'E', 'F', 'T'], ['miss', 'NN', 'N', 'N'],
  ['hit', 'U', 'T', 'F'], ['hit', 'P', 'T', 'F'], ['hit', 'E', 'F', 'T'], ['hit', 'NN', 'N', 'N'],
  ['null', 'U', 'N', 'N'], ['null', 'P', 'N', 'N'], ['null', 'E', 'F', 'T'], ['null', 'NN', 'N', 'N'],
];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcinnull-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, t('S', [f('id', 'autoNumber'), f('nx', 'number', { numberSize: 'longInteger' })])); // nx: a Null column, the native form's Null x
  db.exec('INSERT INTO "S" ("id") VALUES (1)');
  const types = { num: f('v', 'number', { numberSize: 'longInteger' }), text: f('v', 'shortText'), date: f('v', 'dateTime') };
  for (const kind of Object.keys(VALUES) as Kind[]) {
    for (const [name, items] of Object.entries(LISTS)) {
      createTable(db, t(`${kind}${name}`, [f('id', 'autoNumber'), types[kind], f('c', 'currency')]));
      for (const v of items) db.prepare(`INSERT INTO "${kind}${name}" ("v", "c") VALUES (?, ?)`).run(VALUES[kind].col(v), v);
    }
  }
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// how each path writes its subquery over the table `tb`: the rows are the same, only the way the list is built changes
const PATHS: Record<string, { kinds: Kind[]; sub: (tb: string, kind: Kind) => string; sql: RegExp }> = {
  native: { kinds: ['num'], sub: (tb) => `SELECT v FROM ${tb}`, sql: /IN \(SELECT "c0" FROM \(/ },
  token: { kinds: ['num', 'text', 'date'], sub: (tb, kind) => `SELECT ${kind === 'num' ? 'v + 0' : 'v'} FROM ${tb}`, sql: /bc_list\(/ },
  blob: { kinds: ['num', 'text', 'date'], sub: (tb, kind) => `SELECT ${kind === 'num' ? 'v + 0' : 'v'} FROM ${tb} WHERE S.id = 1`, sql: /bc_listb\(/ },
  loop: { kinds: ['num'], sub: (tb) => `SELECT c FROM ${tb}`, sql: /bc_list\(/ }, // a Currency column: Decimal items, the loop of inItems
};
for (const [path, spec] of Object.entries(PATHS)) {
  describe(`the list of a subquery, ${path} path`, () => {
    for (const kind of spec.kinds) {
      it.each(TABLE.filter(([, l]) => kind === 'num' || l !== 'NN'))(`${kind}: x %s In/Not In list %s`, (xs, list, inWant, notWant) => {
        const x = xs === 'null' ? (path === 'native' ? 'S.nx' : 'Null') : VALUES[kind][xs];
        for (const [op, want] of [['In', inWant], ['Not In', notWant]] as const) {
          const expr = `${x} ${op} (${spec.sub(`${kind}${list}`, kind)})`;
          expect(column(expr), `column: ${expr}`).toBe(want);
          const w = where(expr);
          expect(w.kept, `where: ${expr}`).toBe(want === 'T');
          expect(spec.sql.test(w.sql), `${expr}: ${w.sql}`).toBe(true);
        }
      });
    }
  });
}

describe('a literal list keeps its own rule (Access, measured with DAO): a Null item is no match', () => {
  it.each([
    ['3 In (1, Null)', 'F'], ['3 Not In (1, Null)', 'T'], ['1 In (1, Null)', 'T'], ['1 Not In (1, Null)', 'F'],
    ['Null In (1, 2)', 'N'], ['Null Not In (1, 2)', 'N'], ['3 In (Null)', 'F'], ['3 Not In (Null)', 'T'],
  ])('%s', (expr, want) => {
    expect(column(expr)).toBe(want);
    expect(where(expr).kept).toBe(want === 'T');
  });
});

describe('a correlated list is never kept in the statement scope (one list a row would pile up)', () => {
  beforeAll(() => {
    createTable(db, t('Oc', [f('id', 'autoNumber'), f('k', 'shortText'), f('g', 'number', { numberSize: 'longInteger' })]));
    createTable(db, t('Ic', [f('id', 'autoNumber'), f('ref', 'number', { numberSize: 'longInteger' }), f('w', 'shortText')]));
    db.exec('BEGIN');
    for (let i = 1; i <= 40; i++) db.prepare('INSERT INTO "Oc" ("k", "g") VALUES (?, ?)').run(`w${i % 7}`, i % 3);
    for (let i = 0; i < 400; i++) db.prepare('INSERT INTO "Ic" ("ref", "w") VALUES (?, ?)').run(1 + (i % 40), `w${i % 9}`);
    db.exec('COMMIT');
  });
  const kept = (sql: string): { lists: number; sql: string } => {
    const c = compiled(sql);
    const stmt = db.prepare(c.sql); // the statement runs here, in a scope of ours, to count what stays
    return listScope(() => { stmt.setReturnArrays(true); stmt.all(...(c.params as never[])); return { lists: listScopes().lists, sql: c.sql }; });
  };
  it.each([
    'SELECT Oc.id FROM Oc WHERE Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = Oc.id)',
    'SELECT Oc.id FROM Oc WHERE Oc.k Not In (SELECT Ic.w FROM Ic WHERE Ic.ref = Oc.id)',
    'SELECT Oc.id, (Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = Oc.id)) AS r FROM Oc',
    'SELECT Oc.id FROM Oc AS O2 INNER JOIN Oc ON O2.id = Oc.g WHERE Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = O2.id)',
    'SELECT Oc.id FROM Oc WHERE Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = Oc.id AND Ic.w In (SELECT I2.w FROM Ic AS I2 WHERE I2.ref = Oc.g))',
    'SELECT Oc.id FROM Oc WHERE Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = [Oc].[id])',
    'SELECT Oc.id FROM Oc WHERE Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = Oc.id + 0)',
    'SELECT Oc.id FROM Oc WHERE Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = (SELECT Max(O3.id) FROM Oc AS O3 WHERE O3.id <= Oc.id))',
    'SELECT Oc.id FROM Oc GROUP BY Oc.id, Oc.k HAVING Oc.k In (SELECT Ic.w FROM Ic WHERE Ic.ref = Oc.id)',
  ])('%s', (sql) => {
    const r = kept(sql);
    expect(r.lists, r.sql).toBe(0);
  });
});
