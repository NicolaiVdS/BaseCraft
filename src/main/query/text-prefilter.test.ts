// The text pre-filter (compile.ts, textPrefilter; the ranges and their proof: shared/text-prefix-ranges.ts): `x = "a"`, `x In (...)`, `x Like "ab*"` and their Or on an indexed Short Text
// column give the rows of the bc_* condition alone (fastPath: false), in the same order, on a column that holds the special texts (ß, æ, NUL, case, trailing spaces...), a BLOB and NULL.
// Under the order rule the pre-filter (P) AND J is emitted only where no part of the answer depends on the order the rows are read: a totals query of whole numbers
// (Count(*), the free form below). A plain SELECT, a sort, TOP n, DISTINCT, GROUP BY on a text get none (the tied rows, the variant a group shows: 'Cœur' for 'coeur'),
// and an index serves them through the probe's keyed form only (rows in the table's order), compared strictly with fastPath false.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable, isTableName, tableDesign } from '../db/schema';
import type { SqlValue } from '../../shared/coerce';
import { bindQuery, type QueryCatalog } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { f, t } from '../../shared/test-fixtures';
import { authorizedPrepare } from './authorizer';
import { compileSelect, PROBE, type CompileOptions } from './compile';

let dir: string;
let db: DatabaseSync;
const catalog: QueryCatalog = { table: (name) => (isTableName(db, name) ? tableDesign(db, name) : null), query: () => null };
const counting: CompileOptions['probe'] = (sel, limit) => Number((db.prepare(`SELECT count(*) AS n FROM (${sel.sql} LIMIT ${limit})`).get(...sel.params) as { n: number }).n);
const compiled = (sql: string, opts: Partial<CompileOptions> = {}, values: Record<string, SqlValue> = {}) => compileSelect(bindQuery(parseSql(sql), catalog), values, { locale: 'fr-FR', ...opts });
const run = (c: { sql: string; params: unknown[] }): string[] => {
  const stmt = authorizedPrepare(db, c.sql);
  stmt.setReturnArrays(true);
  return (stmt.all(...(c.params as SqlValue[])) as unknown as unknown[][]).map((r) => r.map((x) => (x instanceof Uint8Array ? `blob${x.length}` : String(x))).join('|'));
};
const plan = (sql: string, opts: Partial<CompileOptions> = {}, values: Record<string, SqlValue> = {}): string => {
  const c = compiled(sql, opts, values);
  return (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...(c.params as SqlValue[])) as { detail: string }[]).map((r) => r.detail).join('\n');
};
/** The pre-filter's ranges in the statement: `"a0"."w" >= ?`. */
const PRE = /"a0"\."w" >= \?/;
const MULTI = /MULTI-INDEX OR/;
/** The query in its order-free form (a Count of the same rows): where the pre-filter is emitted. */
const free = (sql: string): string => sql.replace(/^SELECT .*? FROM /, 'SELECT Count(*) AS n FROM ');
let saved = PROBE.rows;
beforeEach(() => { saved = PROBE.rows; });
afterEach(() => { PROBE.rows = saved; });

const SPECIAL = ['zebra', 'Zebra', 'ZEBRA', 'zeBra', 'zebra ', 'zebra  ', 'zebra\0', 'zeb\0ra', '\0zebra', 'z\0e\0b\0r\0a', 'zebraـ', 'zeـbra', 'ـzebra', 'zébra', 'zébra', 'ｚｅｂｒａ', 'zebrá', ' zebra', 'zebras', 'zebr', 'zeb', 'ze', 'z', 'Z', '',
  ' ', '  ', 'strasse', 'straße', 'STRASSE', 'Straße', 'Strasse ', 'ſtrasse', 'strße', 'ß', 'ss', 'SS', 'ẞ', 'aether', 'æther', 'Æther', 'aether ', 'AEther', 'coeur', 'cœur', 'Cœur', 'thorn', 'þorn', 'Þorn', 'THORN', 'ﬁsh', 'fish', 'ﬁsh ', 'FISH', 'ijsvogel', 'ĳsvogel', 'Ĳsvogel',
  'Kelvin', 'Kelvin', 'kelvin', 'KELVIN', 'Istanbul', 'istanbul', 'İstanbul', 'ıstanbul', 'ISTANBUL', 'ÅNGSTRÖM', 'Ångström', 'angstrom', 'Kngstrom', 'x²', 'x2', 'x²', 'X２', '²', '2', '12', '1e3', '0x10', '123',
  'ア', 'ｱ', 'あ', 'ぁ', '😀', '😀a', 'a😀', 'a b', 'a  b', 'ab', 'AB', 'aB', 'a', 'A', 'abc', 'abd', "O'Brien", 'ö', 'ö', 'oe', 'Ö', 'o', 'sigma', 'ΣΊΓΜΑ', 'σίγμα', 'ς', 'a\0', '\0', '\0\0a', 'aa', 'å', 'Å', 'å', 'zz', 'zebrá', 'zebra️', 'zebra︎', '😀zebra',
  'monkey', 'Monkey', 'mon', 'mo', 'quick', 'queue', 'quiz', 'Lyon', 'lyon', 'LYON', 'Paris', 'paris'];
let seed = 20261209;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const BLOB = new Uint8Array([122, 101, 98]);

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bctxt-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  // w: indexed; wm: first field of a multi-field index; w2: second field of it; v: no index; lt: Long Text; k, amt: native criteria to combine
  createTable(db, { ...t('T', [f('id', 'autoNumber'), f('w', 'shortText', { indexed: 'yesDuplicates' }), f('wm', 'shortText'), f('w2', 'shortText'), f('v', 'shortText'), f('lt', 'longText'),
    f('k', 'number', { numberSize: 'longInteger', indexed: 'yesDuplicates' }), f('amt', 'currency', { indexed: 'yesDuplicates' })]), indexes: [{ name: 'm', fields: [{ name: 'wm', desc: false }, { name: 'w2', desc: false }], unique: false }] });
  const ins = db.prepare('INSERT INTO "T" ("w", "wm", "w2", "v", "lt", "k", "amt") VALUES (?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  for (const s of SPECIAL) { const o = pick(SPECIAL); ins.run(s, s, o, s, s, pick([null, 1, 7, 50]), pick([1, 5.5, 7, 100])); }
  ins.run(BLOB, BLOB, BLOB, BLOB, BLOB, 7, 5.5); ins.run(null, null, null, null, null, 7, 5.5); ins.run(5, 5, 5, 5, 5, 7, 5.5); ins.run(2.5, 2.5, 2.5, 2.5, 2.5, 1, 1);
  for (let i = 0; i < 1500; i++) { const s = pick(SPECIAL), o = pick(SPECIAL); ins.run(rnd() < 0.05 ? null : s, s, o, s, s, pick([null, 1, 7, 50, i % 90]), pick([1, 5.5, 7, 100, i % 120])); }
  db.exec('COMMIT');
  // a table adopted from outside: a column of a declared type that keeps a number as a number
  db.exec('CREATE TABLE "X" ("id" INTEGER PRIMARY KEY, "w" VARCHAR(20), "v" TEXT)');
  db.exec('CREATE INDEX "ix_w" ON "X" ("w")');
  const x = db.prepare('INSERT INTO "X" ("w", "v") VALUES (?, ?)');
  for (const w of [123, '123', 'zebra', 'Zebra ', 7.5, null]) x.run(w, 'q');
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The rows IN ORDER, three ways: the whole path with a probe that sends a few rows to the keyed form and many to the plus form (PROBE.rows 30, then huge), without a probe, and fastPath false. */
const same = (sql: string, values?: Record<string, SqlValue>): void => {
  const ref = run(compiled(sql, { fastPath: false }, values));
  for (const rows of [30, 100000]) { PROBE.rows = rows; expect(run(compiled(sql, { probe: counting }, values)), `${sql} probe ${rows}`).toEqual(ref); }
  expect(run(compiled(sql, {}, values)), `${sql} no probe`).toEqual(ref);
};

it('=, In, Like and Or on the special texts: the rows of the bc_* path, in order, sorted or not', () => {
  const LITS = ['zebra', 'Zebra ', 'zeb', 'z', 'ze', 'ZEBRA', 'strasse', 'straße', 'Strasse', 'aether', 'æther', 'coeur', 'thorn', 'fish', 'ijsvogel', 'kelvin', 'istanbul', 'Istanbul', 'angstrom', 'x2', '2', '12', 'a', 'ab', 'a b', 'ss', 'monkey', 'q', 'o', 'oe', 'Lyon'];
  for (const lit of LITS) for (const tail of ['', ' ORDER BY id', ' ORDER BY w, id', ' ORDER BY id DESC']) {
    same(`SELECT id, v, w FROM T WHERE w = "${lit}"${tail}`);
    same(`SELECT id, v FROM T WHERE "${lit}" = w${tail}`);
    same(`SELECT id, v FROM T WHERE w In ("${lit}", "zebra", "Lyon")${tail}`);
    same(`SELECT id, v FROM T WHERE w Like "${lit}*"${tail}`);
    same(`SELECT id, v FROM T WHERE w Like "${lit.slice(0, 2)}*" Or w = "${lit}"${tail}`);
    same(`SELECT id, v FROM T WHERE wm = "${lit}"${tail}`);
  }
}, 600000);

it('parameters with NUL, ignored characters, marks, ligatures, wide forms, and the stored BLOB and NULL', () => {
  for (const s of SPECIAL) for (const tail of ['', ' ORDER BY id']) {
    same(`SELECT id, v FROM T WHERE w = [p]${tail}`, { p: s });
    same(`SELECT id, v FROM T WHERE w In ([p], "zebra")${tail}`, { p: s });
    same(`SELECT id, v FROM T WHERE w Like [p]${tail}`, { p: s.replace(/[[]/g, '') });
    same(`SELECT id, v FROM T WHERE w Like [p]${tail}`, { p: `${s}*` });
    same(`SELECT id, v FROM T WHERE w = [p] And k = 7${tail}`, { p: s });
    same(`SELECT TOP 5 id, v FROM T WHERE w = [p]${tail}`, { p: s });
  }
}, 600000);

it('the equal rows are really found: a pre-filter that kept nothing would pass the tests above', () => {
  for (const [sql, min] of [['SELECT id FROM T WHERE w = "zebra" ORDER BY id', 20], ['SELECT id FROM T WHERE w = "strasse" ORDER BY id', 20], ['SELECT id FROM T WHERE w Like "ze*" ORDER BY id', 50],
    ['SELECT id FROM T WHERE w = "kelvin" ORDER BY id', 20], ['SELECT id FROM T WHERE w In ("fish", "aether", "coeur") ORDER BY id', 40]] as [string, number][]) {
    const c = compiled(free(sql.replace(' ORDER BY id', '')));
    expect(PRE.test(c.sql), sql).toBe(true);
    expect(Number(run(c)[0]), sql).toBeGreaterThanOrEqual(min);
    expect(run(compiled(sql)).length, sql).toBe(Number(run(c)[0]));
    expect(PRE.test(compiled(sql).sql), sql).toBe(false); // sorted: none
  }
});

it('a sweep of generated criteria: And with native conjuncts and other bc_* conjuncts, Or, TOP, DISTINCTROW, HAVING-free grouping', () => {
  const lit = (): string => pick(['zebra', 'Zebra', 'zeb', 'z', 'strasse', 'æth', 'ae', 'th', 'fi', 'ijs', 'kel', 'ist', 'Ist', 'x2', 'a', 'ab', 'AB', '1', 'q', 'mon', 'Lyon', 'ss', 'oe', 'co', 'ΣΊ']);
  const leaf = (c: string): string => {
    const l = lit();
    switch (Math.floor(rnd() * 6)) {
      case 0: return `${c} = "${l}"`;
      case 1: return `${c} In (${Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => `"${lit()}"`).join(', ')})`;
      case 2: return `${c} Like "${l}*"`;
      case 3: return `${c} Like "${l}${pick(['?', '#*', '*e*', '[a-z]*', ''])}"`;
      case 4: return `${c} = [p]`;
      default: return `"${l}" = ${c}`;
    }
  };
  const crit = (): string => {
    const c = pick(['w', 'w', 'w', 'wm']);
    switch (Math.floor(rnd() * 7)) {
      case 0: return `${leaf(c)} And k = ${pick(['1', '7', '50'])}`;
      case 1: return `${leaf(c)} And amt > ${pick(['5', '50'])}`;
      case 2: return `${leaf(c)} Or ${leaf(c)}`;
      case 3: return `(${leaf(c)} Or ${leaf(c)}) And ${leaf('v')}`;
      case 4: return `${leaf(c)} And Len(v) > 3`;
      case 5: return `${leaf(c)} Or k = 7`; // a branch that is not a text criterion: no pre-filter
      default: return leaf(c);
    }
  };
  let pre = 0;
  const PV = SPECIAL.map((p) => ({ p }));
  for (let i = 0; i < 2000; i++) {
    // strictly: rows tied on the sort key (ORDER BY w), the variant a group or a DISTINCT shows (Cœur / coeur) and First all follow the order read: the table's
    const head = pick(['SELECT id, v FROM T', 'SELECT id, v FROM T', 'SELECT TOP 7 id, v FROM T', 'SELECT DISTINCT w FROM T', 'SELECT w, Count(*) AS n, First(v) AS fv, Last(id) AS li FROM T', 'SELECT Count(*) AS n, Max(id) AS m FROM T',
      'SELECT Count(*) AS n, Max(id) AS m FROM T']);
    const grouped = head.includes('Count(*) AS n, First'), distinct = head.includes('DISTINCT'), totals = head.includes('Max(id)');
    const sql = `${head} WHERE ${crit()}${grouped ? ' GROUP BY w' : ''}${pick(['', ' ORDER BY ' + (grouped || distinct ? 'w' : totals ? 'n' : 'w'), grouped ? ' ORDER BY n' : distinct ? ' ORDER BY w DESC' : totals ? '' : ' ORDER BY w DESC, id'])}`;
    const values = pick(PV);
    same(sql, values);
    const has = PRE.test(compiled(sql, {}, values).sql);
    if (totals && !/ORDER BY/.test(sql)) { if (has) pre++; } else expect(has, sql).toBe(false);
  }
  expect(pre).toBeGreaterThan(100);
}, 600000);

it('the index serves it: MULTI-INDEX OR where the order does not show, the keyed form (LIST SUBQUERY) through the probe where it does', () => {
  for (const sql of ['SELECT id, v FROM T WHERE w = "zebra"', 'SELECT id, v FROM T WHERE w In ("zebra", "q", "Lyon")', 'SELECT id, v FROM T WHERE w Like "zeb*"',
    'SELECT id, v FROM T WHERE w Like "z*" Or w Like "q*"', 'SELECT id, v FROM T WHERE w = "zebra" Or w = "Lyon"', 'SELECT id, v FROM T WHERE wm = "zebra"', 'SELECT id, v FROM T WHERE w = [p]'].map(free)) {
    const pl = plan(sql, {}, { p: 'zebra' });
    expect(pl, sql).toMatch(MULTI);
    expect(pl, sql).toMatch(/USING (?:COVERING )?INDEX bcx(?:i)?_T\.(?:w|m)/);
  }
  PROBE.rows = 100000; // few rows: the keyed form, sorted or not (ties, TOP, DISTINCT: the rows come in the table's order, the index serves)
  for (const sql of ['SELECT id, v FROM T WHERE w = "ZEBRA"', 'SELECT id, v FROM T WHERE w = "ZEBRA" ORDER BY w', 'SELECT TOP 5 id, v FROM T WHERE w Like "zeb*" ORDER BY w DESC', 'SELECT DISTINCT w, v FROM T WHERE w In ("zebra", "q")']) {
    const keyed = plan(sql, { probe: counting });
    expect(keyed, sql).toMatch(/LIST SUBQUERY/);
    expect(keyed, sql).toMatch(/INDEX bcx_T\.w/);
    expect(PRE.test(compiled(sql, { probe: counting }).sql), sql).toBe(true); // inside the keyed form's list only
    same(sql);
  }
  PROBE.rows = 0; // none: the plus form, the table's order, no pre-filter
  expect(PRE.test(compiled('SELECT id, v FROM T WHERE w = "zebra"', { probe: counting }).sql)).toBe(false);
  expect(PRE.test(compiled('SELECT id, v FROM T WHERE w = "zebra"').sql)).toBe(false); // no probe: nothing where the order shows
  // the two defects of the rule's absence: the tied rows of a sort and the variant a GROUP BY shows follow the table's order, never an index walk
  for (const sql of ['SELECT id, w FROM T WHERE w Like "z*" ORDER BY w', 'SELECT w, Count(*) AS n FROM T WHERE w Like "c*" GROUP BY w', 'SELECT w, Count(*) AS n FROM T WHERE w = "coeur" GROUP BY w']) {
    expect(PRE.test(compiled(sql).sql), sql).toBe(false);
    same(sql);
  }
});

it('no pre-filter: a field without index, the second field of a multi-field index, a Long Text, an adopted table, other operators, a non-plain start, a bad branch', () => {
  const none = (sql: string, values?: Record<string, SqlValue>): void => {
    const q = free(sql);
    expect(/"a0"\."\w+" >= \?/.test(compiled(q, {}, values).sql), sql).toBe(false);
    expect(run(compiled(q, {}, values)), sql).toEqual(run(compiled(q, { fastPath: false }, values)));
    same(`${sql} ORDER BY id`, values);
  };
  for (const sql of ['SELECT id FROM T WHERE v = "zebra"', 'SELECT id FROM T WHERE v Like "ze*"', 'SELECT id FROM T WHERE w2 = "zebra"', 'SELECT id FROM T WHERE lt = "zebra"', 'SELECT id FROM T WHERE lt Like "ze*"',
    'SELECT id FROM X WHERE w = "zebra"', 'SELECT id FROM X WHERE w = "123"', 'SELECT id FROM X WHERE w Like "12*"', 'SELECT id FROM X WHERE w In ("123", "zebra")',
    'SELECT id FROM T WHERE w <> "zebra"', 'SELECT id FROM T WHERE w Not In ("zebra", "q")', 'SELECT id FROM T WHERE w Not Like "ze*"', 'SELECT id FROM T WHERE w >= "zebra"', 'SELECT id FROM T WHERE w Between "a" And "c"',
    'SELECT id FROM T WHERE w < "m"', 'SELECT id FROM T WHERE w = ""', 'SELECT id FROM T WHERE w = " "', 'SELECT id FROM T WHERE w Like "*ebra"', 'SELECT id FROM T WHERE w Like "?ebra"', 'SELECT id FROM T WHERE w Like "[a-z]ebra"',
    'SELECT id FROM T WHERE w = "éa"', 'SELECT id FROM T WHERE w = "ßa"', 'SELECT id FROM T WHERE w = "ａb"', 'SELECT id FROM T WHERE w = 5', 'SELECT id FROM T WHERE w = k', 'SELECT id FROM T WHERE w = v', 'SELECT id FROM T WHERE w = Null',
    'SELECT id FROM T WHERE w In ("zebra", 5)', 'SELECT id FROM T WHERE w = "zebra" Or v = "zebra"', 'SELECT id FROM T WHERE w = "zebra" Or k = 7', 'SELECT id FROM T WHERE UCase(w) = "ZEBRA"', 'SELECT id FROM T WHERE w & "x" = "zebrax"']) none(sql);
  none('SELECT id FROM T WHERE w = [p]', { p: 'éa' });
  none('SELECT id FROM T WHERE w = [p]', { p: 7 });
  none('SELECT id FROM T WHERE w = [p]', { p: '' });
  // a HAVING never gets one
  expect(PRE.test(compiled('SELECT Count(*) AS n FROM T GROUP BY w HAVING w = "zebra"').sql)).toBe(false);
  expect(PRE.test(compiled('SELECT Count(*) AS n FROM T WHERE w = "zebra"').sql)).toBe(true);
  expect(PRE.test(compiled('SELECT Count(*) AS n FROM T WHERE w = "zebra" GROUP BY w').sql)).toBe(false); // a text key: the variant shows
  expect(PRE.test(compiled('SELECT Count(*) AS n FROM T WHERE w = "zebra" GROUP BY k').sql)).toBe(true);
});

it('ranges are capped (MAX_TEXT_RANGES): a long In looks at fewer characters, then none', () => {
  const words = Array.from({ length: 60 }, (_, i) => `"${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i * 7) % 26))}${String.fromCharCode(97 + ((i * 11) % 26))}x"`);
  const sql = `SELECT id, v FROM T WHERE w In (${words.join(', ')})`;
  const c = compiled(free(sql));
  expect(PRE.test(c.sql)).toBe(true);
  expect(c.params.filter((x) => typeof x === 'string').length).toBeLessThanOrEqual(2 * 100 + 2 * words.length); // the ranges, at most 100, two bounds each
  same(sql);
  const many = Array.from({ length: 300 }, (_, i) => `"${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i * 5) % 26))}${i}"`);
  const big = `SELECT id, v FROM T WHERE w In (${many.join(', ')})`;
  same(big);
  expect(plan(`${big} ORDER BY id`)).not.toMatch(/MULTI-INDEX OR.*MULTI-INDEX OR/s);
});
