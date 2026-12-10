// The text pre-filter (compile.ts textPrefilter, shared/text-prefix-ranges.ts) must cost a compile next to nothing, whatever the criterion's size: it is tried on every
// text criterion of an indexed field, and a query text may be a megabyte (an In list of 900 long literals, an Or of many lists, one huge literal). Found by the security
// audit of 0.9.3: every range of every literal was built, with its SQL, at each prefix length, before the count was compared with the budget (2.2 s for a 1 MB query
// against 70 ms), and the trailing spaces of a literal were dropped by a regular expression that is quadratic on a long run of spaces followed by a character.
// Each case compiles the same query on an indexed field (the pre-filter is tried) and on a field without index (it is not): the first must stay close to the second.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { headRanges, rangeHead, textRanges } from '../../shared/text-prefix-ranges';
import { authorizedPrepare } from './authorizer';
import { compileSelect, type CompileOptions } from './compile';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const WORDS = ['alpha', 'Bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliett'];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcpfb-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  // w: indexed (the pre-filter is tried); u: the same texts, no index (never tried)
  createTable(db, t('T', [f('id', 'autoNumber'), f('w', 'shortText', { size: 255, indexed: 'yesDuplicates' }), f('u', 'shortText', { size: 255 })]));
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO "T" ("w", "u") VALUES (?, ?)');
  for (let i = 0; i < 300; i++) ins.run(WORDS[i % WORDS.length]! + (i % 7), WORDS[i % WORDS.length]! + (i % 7));
  db.exec('COMMIT');
});
afterAll(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** The fastest of three compiles of `sql` (parse and bind apart: they are the same for both fields), in ms, and what it compiled. */
const compileMs = (sql: string, opts: Partial<CompileOptions> = {}): { ms: number; sql: string; params: unknown[] } => {
  const bound = bindQuery(parseSql(sql), catalog);
  let ms = Infinity, c = { sql: '', params: [] as unknown[] };
  for (let k = 0; k < 3; k++) { const t0 = performance.now(); c = compileSelect(bound, {}, { locale: 'fr-FR', ...opts }); ms = Math.min(ms, performance.now() - t0); }
  return { ms, ...c };
};
const rows = (c: { sql: string; params: unknown[] }): string[] => {
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  return (stmt.all(...(c.params as never[])) as unknown as unknown[][]).map((r) => r.map(String).join('|'));
};
const lit = (s: string): string => `"${s}"`;
const long = (i: number, n: number): string => `k${i}`.padEnd(n, 'abcdefghij');

// [name, the criterion on the field {F}]: each about a megabyte or the shape that was slow
const CASES: [string, string][] = [
  ['an In list of 900 literals of 1,000 characters', `{F} In (${Array.from({ length: 900 }, (_, i) => lit(long(i, 1000))).join(', ')})`],
  ['an Or of 60 In lists of 900 short literals', Array.from({ length: 60 }, (_, b) => `{F} In (${Array.from({ length: 900 }, (_, i) => lit(`v${b}x${i}`)).join(', ')})`).join(' Or ')],
  ['one literal of 200,000 characters', `{F} = ${lit(long(1, 200_000))}`],
  ['a Like pattern of 200,000 characters', `{F} Like ${lit(long(2, 200_000) + '*')}`],
  ['32,000 spaces then a letter', `{F} = ${lit(' '.repeat(32_000) + 'x')}`],
  ['900 literals of 2,000 spaces then a letter', `{F} In (${Array.from({ length: 900 }, (_, i) => lit(' '.repeat(2000) + i)).join(', ')})`],
];

describe('the compile of a huge text criterion costs no more on an indexed field than on a field without index', () => {
  it.each(CASES)('%s', (_name, crit) => {
    // a Count: the order is free there (plus 0), so the pre-filter is tried with no probe; a plain SELECT only tries it under a probe
    const sql = (field: string): string => `SELECT Count(*) AS n FROM T WHERE ${crit.replaceAll('{F}', `T.${field}`)}`;
    const plain = compileMs(sql('u')), tried = compileMs(sql('w'));
    // generous: three times the same compile without the pre-filter, plus 150 ms (a loaded machine). Measured before the correction, indexed against no index:
    // 503 against 29 ms (the Or of lists), 1,017 against 0 ms (32,000 spaces), 2,873 against 7 ms (900 literals of spaces); after: within a few ms of each other.
    expect(tried.ms, `indexed ${tried.ms.toFixed(0)} ms, no index ${plain.ms.toFixed(0)} ms`).toBeLessThan(3 * plain.ms + 150);
  }, 120_000);

  it('the range builder itself is linear in the literal: a megabyte of spaces then a letter', () => {
    const t0 = performance.now();
    const r = textRanges(' '.repeat(1_000_000) + 'x', false);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(r).not.toBeNull();
    expect(textRanges('abc   ', false)).toEqual(textRanges('abc', false));   // trailing spaces still do not count
    expect(textRanges('   ', false)).toBeNull();                              // nothing but spaces: no plain character left
    // the head is what the ranges depend on: the trailing spaces are not in it, a space INSIDE the literal is, and is not dropped when the ranges are built from it
    expect([rangeHead('abc   ', false, 3), rangeHead('ab  cd', false, 3), rangeHead('ab', false, 3), rangeHead('   ', false, 3), rangeHead('a*c', true, 3)]).toEqual(['abc', 'ab ', 'ab', '', 'a']);
    expect(textRanges('ab  cd', false, 3)).toEqual(headRanges('ab ', false));
    expect(textRanges('ab  cd', false, 3)).not.toEqual(textRanges('ab', false, 3));
  });
});

describe('and the answers do not move', () => {
  it('a list that fits the budget is still pre-filtered, one past it is not, and both give the rows of the plain form', () => {
    const few = `SELECT T.id, T.w FROM T WHERE T.w In ("alpha0", "Bravo1", "nothing") ORDER BY T.id`;
    const many = `SELECT T.id, T.w FROM T WHERE T.w In (${Array.from({ length: 900 }, (_, i) => lit(i < 3 ? ['alpha0', 'BRAVO1', 'charlie2'][i]! : `zz${i}y${i}`)).join(', ')}) ORDER BY T.id`;
    const count = (s: string): string => s.replace('SELECT T.id, T.w FROM', 'SELECT Count(*) AS n FROM').replace(' ORDER BY T.id', '');
    for (const sql of [few, many, count(few), count(many)]) {
      const fast = compileMs(sql), ref = compileMs(sql, { fastPath: false });
      expect(rows(fast), sql.slice(0, 80)).toEqual(rows(ref));
      expect(rows(fast).length).toBeGreaterThan(0);
    }
    // where the order is free (a Count) the pre-filter is emitted as ranges of the indexed field: a short list has them, at any prefix length
    expect(compileMs(count(few)).sql).toMatch(/"w" >= \? AND "a0"\."w" < \?|"w" >= \?/);
  });
});
