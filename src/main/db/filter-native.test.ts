// A criterion on a whole-number or Yes/No field is compiled as SQLite's own comparison (filter.ts nativeCriterion): True, False and Null of every row
// must be those of the bc_* path (compileFilter with fast = false), whatever the criterion.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, tableDesign } from './schema';
import { ensureTextKeys } from '../query/text-keys';
import { SORT_ORDERS, type SortOrderId } from '../../shared/sort-orders';
import { compileFilter } from './filter';
import { countRows, readRows } from './rows';
import { f, t } from '../../shared/test-fixtures';

const FR = 'fr-FR';
const T = t('N', [f('Id', 'autoNumber'), f('Big', 'number', { numberSize: 'longInteger' }), f('Small', 'number', { numberSize: 'byte' }), f('Mid', 'number', { numberSize: 'integer', indexed: 'yesDuplicates' }),
  f('Ok', 'yesNo'), f('Dbl', 'number', { numberSize: 'double' })]);
let dir: string;
let db: DatabaseSync;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcnative-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0', 'legacy');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, T);
  const ins = db.prepare('INSERT INTO "N" ("Big", "Small", "Mid", "Ok", "Dbl") VALUES (?, ?, ?, ?, ?)');
  const big = [null, 0, 1, -1, 2, 3, 7, 100, -2147483648, 2147483647, 5, 5];
  for (let i = 0; i < 120; i++) ins.run(big[i % big.length]!, i % 4 === 0 ? null : i % 256, i % 5 === 0 ? null : (i % 40) - 20, i % 2, i % 6 === 0 ? null : i / 4);
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const CRITERIA = [
  '5', '=5', '<>5', '>5', '>=5', '<5', '<=5', '=0', '=-1', '>-1', '<=-2147483648', '>2147483647', '=2.5', '>2.5', '<2.5',
  'Between 1 And 5', 'Not Between 1 And 5', 'Between 5 And 1', 'Between -1 And 0', 'Not Between 5 And 1',
  'In (1, 2, 3)', 'Not In (1, 2, 3)', 'In (5)', 'In (0, -1, 2147483647)', 'In (1.5, 2)',
  'Is Null', 'Is Not Null',
  '>1 And <7', '>=5 And <>5', '1 Or 3 Or 7', '=1 Or >100', '<2 Or Is Null', 'Is Null Or =5', 'Is Not Null And >0', 'Not >5', 'Not =5', 'Not Is Null', 'Not (>2 And <7)',
  'True', '=True', 'False', '=False', '<>True', '<>False', 'Not True', 'Is Null', 'Is Not Null', '=1', '=-1', '>0',
  '"5"', '=#2020-01-01#', '=Null', 'Like "5*"', '>5 Xor <7',
];
const FIELDS = ['Id', 'Big', 'Small', 'Mid', 'Ok', 'Dbl'];

/** The True / False / Null of each row, rowid by rowid. */
const truth = (field: string, criteria: string, fast: boolean): { sql: string; rows: unknown[] } | 'refused' => {
  try {
    const c = compileFilter(tableDesign(db, 'N'), [{ field, criteria }], FR, undefined, { native: fast });
    const stmt = db.prepare(`SELECT rowid, (${c.sql}) AS r FROM "N" ORDER BY rowid`);
    return { sql: c.sql, rows: (stmt.all(...c.params) as { rowid: number; r: number | null }[]).map((x) => x.r) };
  } catch (e) {
    return /^bc:invalidFilter/.test((e as Error).message) ? 'refused' : (() => { throw e; })();
  }
};

describe('native criteria (whole numbers, Yes/No)', () => {
  it('give the True, False and Null of bc_cmp on every row, for every criterion, or are refused as before', () => {
    let native = 0;
    for (const field of FIELDS) for (const criteria of CRITERIA) {
      const a = truth(field, criteria, true), b = truth(field, criteria, false);
      if (a === 'refused' || b === 'refused') { expect(a, `${field} ${criteria}`).toBe(b); continue; }
      expect(a.rows, `${field} ${criteria}`).toEqual(b.rows);
      if (!a.sql.includes('bc_')) native++;
    }
    expect(native).toBeGreaterThan(150); // whole-number fields: the forms above go native (not the text, date or Dbl ones)
  });
  it('a double, a text criterion and a table made by another tool keep the bc_* path', () => {
    expect(truth('Dbl', '>5', true)).toMatchObject({ sql: expect.stringContaining('bc_') });
    expect(truth('Big', '"5"', true)).toMatchObject({ sql: expect.stringContaining('bc_') });
    db.exec('CREATE TABLE "X" (a INTEGER, b INTEGER)');
    const d = tableDesign(db, 'X');
    expect(compileFilter(d, [{ field: 'a', criteria: '>5' }], FR).sql).toContain('bc_');
  });
  it('the index serves an equality, a range and Is Null; the key serves an AutoNumber', () => {
    const plan = (field: string, criteria: string) => {
      const c = compileFilter(tableDesign(db, 'N'), [{ field, criteria }], FR);
      return (db.prepare(`EXPLAIN QUERY PLAN SELECT rowid FROM "N" WHERE ${c.sql}`).all(...c.params) as { detail: string }[]).map((x) => x.detail).join(' | ');
    };
    expect(plan('Mid', '=5')).toMatch(/USING (COVERING )?INDEX/);
    expect(plan('Mid', 'Between 1 And 5')).toMatch(/USING (COVERING )?INDEX/);
    expect(plan('Mid', 'Is Null')).toMatch(/USING (COVERING )?INDEX/);
    expect(plan('Id', '=7')).toMatch(/PRIMARY KEY|rowid/i);
  });
  it('reads and counts the same rows as before through readRows / countRows', () => {
    const d = tableDesign(db, 'N');
    for (const [field, criteria] of [['Mid', '>3'], ['Big', 'In (1, 5)'], ['Ok', 'True'], ['Small', 'Is Null']] as const) {
      const filter = [{ field, criteria }];
      const ref = compileFilter(d, filter, FR, undefined, { native: false });
      const want = (db.prepare(`SELECT rowid AS rid FROM "N" WHERE ${ref.sql} ORDER BY rowid`).all(...ref.params) as { rid: number }[]).map((x) => x.rid);
      expect(readRows(db, d, { offset: 0, limit: 1000, filter }, FR).rows.map((r) => r.rowid)).toEqual(want);
      expect(countRows(db, 'N', filter, FR)).toBe(want.length);
    }
  });
});

// A text equality on a big table reads the field's temp key table (rows.ts KEYED_ROWS, filter.ts keyedEquals) and must keep the rows of bc_cmp.
describe.each(SORT_ORDERS as readonly SortOrderId[])('text equality through the key table (%s order)', (order) => {
  const W = t('W', [f('Id', 'autoNumber'), f('Mot', 'shortText'), f('Long', 'longText')]);
  const WORDS = ['Lyon', 'lyon', 'LYON', 'Lyôn', 'Zoé', 'zoe', 'ZOE', 'straße', 'strasse', 'STRASSE', '', null, 'a b', "O'Brien", '5', '05', 'İstanbul', 'istanbul', 'Æble', 'aeble', 'x%y', 'x_y', 'a*b', 'ǅ', 'ǆ', 'ニホンゴ', 'にほんご', 'ﾆﾎﾝｺﾞ', 'ﬁ', 'fi', 'FI', 'ß', 'ss', 'SS', 'æ', 'ae', 'AE', 'é', 'é', 'e', 'a ', 'a', 'a-b', 'ab', 'l’a', "l'a", 'la', '😀', 'a­', 'a	b', 'ａｂｃ', 'abc', 'ch', 'cz', 'aa', 'å', 'Å'];
  const LITERALS = [...WORDS.filter((x): x is string => x !== null), 'nobody', 'LYÔN', 'Zoe', 'Straße', ' Lyon', 'Lyon ', 'fI', 'Fi', 'A', 'B'];
  let wdb: DatabaseSync;
  beforeEach(() => {
    const p = path.join(dir, 'w.basecraft');
    createBaseFile(p, '0.0.0', order);
    wdb = openBaseFile(p, 'write', '0.0.0').db;
    createTable(wdb, W);
    wdb.exec('BEGIN');
    const ins = wdb.prepare('INSERT INTO "W" ("Mot", "Long") VALUES (?, ?)');
    for (let i = 0; i < 6200; i++) ins.run(WORDS[i % WORDS.length]!, WORDS[(i * 7) % WORDS.length]!);
    wdb.exec('COMMIT');
  });
  afterEach(() => wdb.close());
  const ref = (field: string, lit: string) => {
    const c = compileFilter(tableDesign(wdb, 'W'), [{ field, criteria: `="${lit.replaceAll('"', '""')}"` }], FR, undefined, { native: false });
    return (wdb.prepare(`SELECT rowid AS rid FROM "W" WHERE ${c.sql} ORDER BY rowid`).all(...c.params) as { rid: number }[]).map((x) => x.rid);
  };
  const got = (field: string, lit: string) => readRows(wdb, tableDesign(wdb, 'W'), { offset: 0, limit: 100000, filter: [{ field, criteria: `="${lit.replaceAll('"', '""')}"` }] }, FR).rows.map((r) => r.rowid);

  it.skipIf(!['legacy', 'general', 'spanishTraditional'].includes(order))('keeps the rows bc_cmp keeps, for every text tried (kana, ligatures, ß, accents, ignorable characters…), on a short and a long text field', () => {
    for (const field of order === 'general' ? ['Mot', 'Long'] : ['Mot']) for (const lit of LITERALS) {
      expect(got(field, lit), `${field} ${lit}`).toEqual(ref(field, lit));
      expect(countRows(wdb, 'W', [{ field, criteria: `="${lit}"` }], FR), `${field} ${lit}`).toBe(ref(field, lit).length);
    }
  });
  it('keeps the rows bc_cmp keeps for random printable ASCII texts, punctuation and spaces included', () => {
    let seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const alphabet = 'abcABCchCHllLLaAeEzZsSiIjJ -_\'.,/#0159';
    const text = () => Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join('');
    const mine = Array.from({ length: 25 }, text);
    wdb.exec('BEGIN');
    const ins = wdb.prepare('INSERT INTO "W" ("Mot", "Long") VALUES (?, ?)');
    for (const w of mine) { ins.run(w, w); ins.run(w.toUpperCase(), w); }
    wdb.exec('COMMIT');
    for (const lit of mine) expect(got('Mot', lit), lit).toEqual(ref('Mot', lit));
  });
  it('reads the key table (a table of this size), builds it once, and builds it again after a write', () => {
    const d = tableDesign(wdb, 'W');
    const spy = vi.spyOn(wdb, 'exec');
    const built = () => spy.mock.calls.filter(([sql]) => /INSERT INTO temp\./.test(String(sql))).length;
    readRows(wdb, d, { offset: 0, limit: 10, filter: [{ field: 'Mot', criteria: '="Lyon"' }] }, FR);
    readRows(wdb, d, { offset: 0, limit: 10, filter: [{ field: 'Mot', criteria: '="zoe"' }] }, FR);
    expect(built()).toBe(1);
    wdb.prepare('INSERT INTO "W" ("Mot", "Long") VALUES (?, ?)').run('Lyon', 'x');
    expect(got('Mot', 'LYON')).toEqual(ref('Mot', 'LYON'));
    expect(built()).toBe(2);
    expect(got('Mot', 'LYON').length).toBe(ref('Mot', 'LYON').length);
    spy.mockRestore();
  });
  it('a small table, a table of another tool and a criterion that is not a plain equality use no key table', () => {
    const c = (design: ReturnType<typeof tableDesign>, criteria: string) => compileFilter(design, [{ field: 'Mot', criteria }], FR, undefined, { textKeys: true }).sql;
    expect(c(tableDesign(wdb, 'W'), '="Lyon"')).toContain('bcx_key_');
    expect(c(tableDesign(wdb, 'W'), '<>"Lyon"')).not.toContain('bcx_key_');
    expect(c(tableDesign(wdb, 'W'), '="Lyon" Or ="Zoé"')).not.toContain('bcx_key_');
    expect(c(tableDesign(wdb, 'W'), 'Like "Ly*"')).not.toContain('bcx_key_');
    wdb.exec('CREATE TABLE "X" (Mot TEXT)');
    expect(c(tableDesign(wdb, 'X'), '="Lyon"')).not.toContain('bcx_key_');
    expect(ensureTextKeys).toBeTypeOf('function');
  });
});
