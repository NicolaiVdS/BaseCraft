// The keys of an updatable query's rows, kept once per write (source.ts, pageQuerySource): same answers as the plain LIMIT / OFFSET path, used only when a full pass happens anyway.
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import type { SourcePageRequest } from '../../shared/record-source';
import { pageQuerySource, type QueryRef } from './source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { beforeEach as beforeEachKeys, afterEach as afterEachKeys } from 'vitest';
import { KEY_LIMITS as SORT_KEYS } from './source';

// These tests are about what the keys do once built: here a sorted page builds them from its second distinct offset (or at any offset past 0). The defaults, which wait
// for the fourth page or an offset above 2,000, are tested in source-sorted-keys.test.ts.
const SORT_KEYS_DEFAULTS = { ...SORT_KEYS };
beforeEachKeys(() => { SORT_KEYS.sortedKeysOffset = 0; SORT_KEYS.sortedKeysPages = 2; });
afterEachKeys(() => { Object.assign(SORT_KEYS, SORT_KEYS_DEFAULTS); });

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string, file: string, session: Session, db: DatabaseSync, seq = 0;
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => seq };
const snaps = () => (db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type = 'table'").get() as { n: number }).n;
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });
const ids = (ref: QueryRef, req: Partial<SourcePageRequest> = {}) => pageQuerySource(db, ref, { offset: 0, limit: 1000, count: false, ...req }, ctx).rowids;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckeys-'));
  file = path.join(dir, 'test.basecraft');
  session = Session.create(file, { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('Mots', [f('Id', 'autoNumber'), f('Mot', 'shortText'), f('N', 'number', { numberSize: 'longInteger' })]));
  createTable(db, t('Notes', [f('Id', 'autoNumber'), f('Mot', 'number', { numberSize: 'longInteger' }), f('Note', 'shortText')]));
  // a few hundred rows from a fixed seed: Nulls, equal values, equal lengths
  let x = 12345;
  const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
  const ins = db.prepare('INSERT INTO "Mots" ("Mot", "N") VALUES (?, ?)');
  for (let i = 0; i < 300; i++) ins.run(rnd(9) === 0 ? null : 'abcdefghij'.slice(0, 1 + rnd(8)) + (rnd(3) ? '' : 'Z'), rnd(7) === 0 ? null : rnd(12));
  const note = db.prepare('INSERT INTO "Notes" ("Mot", "Note") VALUES (?, ?)');
  for (let i = 1; i <= 300; i += 3) note.run(i, `n${i % 5}`);
  seq = 0;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// An always true condition that calls Now(): the query is volatile, so the plain LIMIT / OFFSET path answers (the oracle).
const PLAIN = 'Now() Is Not Null';

const cases: [string, QueryRef, Partial<SourcePageRequest>][] = [
  ['function filter', sqlRef('SELECT Id, Mot, N FROM Mots WHERE Len(Mot) = 3'), {}],
  ['Left', sqlRef('SELECT Id, Mot FROM Mots WHERE Left(Mot, 1) = "a"'), {}],
  ['datasheet filter', sqlRef('SELECT Id, Mot, N FROM Mots'), { filter: [{ field: 'Mot', criteria: 'Like "*b*"' }] }],
  ['where', sqlRef('SELECT Id, Mot, N FROM Mots'), { where: '[N] > 4 Or [Mot] Is Null' }],
  ['sort asc (ties, Nulls)', sqlRef('SELECT Id, Mot, N FROM Mots'), { sort: [{ field: 'N', dir: 'asc' }] }],
  ['sort desc (ties, Nulls)', sqlRef('SELECT Id, Mot, N FROM Mots'), { sort: [{ field: 'Mot', dir: 'desc' }, { field: 'N', dir: 'asc' }] }],
  ['own ORDER BY', sqlRef('SELECT Id, Mot, N FROM Mots WHERE Len(Mot) > 2 ORDER BY N DESC'), {}],
  ['own ORDER BY, native', sqlRef('SELECT Id, Mot, N FROM Mots ORDER BY N DESC'), {}],
  ['own ORDER BY and sort', sqlRef('SELECT Id, Mot, N FROM Mots ORDER BY N DESC'), { sort: [{ field: 'Mot', dir: 'asc' }] }],
  ['join (one side)', sqlRef('SELECT Notes.Id, Mots.Mot, Note FROM Mots INNER JOIN Notes ON Mots.Id = Notes.Mot WHERE Len(Mots.Mot) > 1'), { sort: [{ field: 'Note', dir: 'asc' }] }],
  ['parameter', sqlRef('SELECT Id, Mot, N FROM Mots WHERE N >= [Min]'), { params: { Min: '6' }, sort: [{ field: 'N', dir: 'desc' }] }],
];
// no sort and no condition run through JavaScript: the plain LIMIT / OFFSET path serves, both sides of the comparison
const PLAIN_ONLY = new Set(['own ORDER BY, native']);
const offsets = [0, 1, 7, 100, 199, 299, 300, 1000];

it.each(cases)('same rows, rowids and total as the plain path: %s', (_name, ref, extra) => {
  for (const limit of [1, 100, 1000]) for (const offset of offsets) {
    seq++;   // each page from a clean state: the count first, as a datasheet does, then the page
    const req = { offset, limit, ...extra };
    const want = pageQuerySource(db, ref, { ...req, where: extra.where ? `(${extra.where}) And ${PLAIN}` : PLAIN }, ctx);
    const got = pageQuerySource(db, ref, req, ctx);
    expect(got, `offset ${offset} limit ${limit}`).toEqual(want);
    if (offset > 0) expect(snaps(), `keys kept (offset ${offset})`)[PLAIN_ONLY.has(_name) ? 'toBe' : 'toBeGreaterThan'](0);
  }
});

it('an empty result, and a limit larger than the result', () => {
  const none = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) > 99');
  expect(pageQuerySource(db, none, { offset: 5, limit: 10 }, ctx)).toEqual({ rows: [], rowids: [], total: 0 });
  expect(pageQuerySource(db, none, { offset: 0, limit: 10, sort: [{ field: 'Mot', dir: 'asc' }] }, ctx)).toEqual({ rows: [], rowids: [], total: 0 });
  const some = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) = 8');
  const p = pageQuerySource(db, some, { offset: 2, limit: 100000 }, ctx);
  expect(p.total).toBe(p.rows.length + 2);
});

it('the first page of an unsorted query waits for nothing: no keys, no full pass', () => {
  const ref = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) = 3');
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, count: false }, ctx).total).toBe(-1);
  expect(snaps()).toBe(0);
  pageQuerySource(db, ref, { offset: 0, limit: 10 }, ctx);   // the count is asked after the page: now the keys are built
  expect(snaps()).toBe(1);
});

it('the keys are really used: a row inserted behind the session does not appear before the sequence moves', () => {
  const ref = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) = 3');
  const total = pageQuerySource(db, ref, { offset: 0, limit: 0 }, ctx).total;   // the count builds the keys
  expect(snaps()).toBe(1);
  db.exec(`INSERT INTO "Mots" ("Mot", "N") VALUES ('xyz', 1)`);
  db.exec(`UPDATE "Mots" SET "Mot" = 'zzzz' WHERE Id = (SELECT Id FROM Mots WHERE length("Mot") = 3 ORDER BY Id LIMIT 1 OFFSET 1)`);   // the second key's row no longer matches: absent from the page
  const page = pageQuerySource(db, ref, { offset: 1, limit: 1000 }, ctx);
  expect(page.total).toBe(total);
  expect(page.rows.map((r) => r[1])).not.toContain('xyz');
  expect(page.rows).toHaveLength(total - 1 - 1);   // from offset 1, minus the key whose row went
  seq++;
  const fresh = pageQuerySource(db, ref, { offset: 1, limit: 1000 }, ctx);
  expect(fresh.total).toBe(total);   // one in, one out
  expect(fresh.rows.map((r) => r[1])).toContain('xyz');
  expect(snaps()).toBe(1);
});

it('a join that fans out, an outer join with a missing key record: no keys, the plain answers', () => {
  createTable(db, t('Enf', [f('G', 'number', { numberSize: 'longInteger' }), f('X', 'shortText')]));
  createTable(db, t('Dup', [f('G', 'number', { numberSize: 'longInteger' }), f('Y', 'shortText')]));
  db.exec(`INSERT INTO "Dup"("G", "Y") VALUES (1, 'p'), (1, 'q'); INSERT INTO "Enf"("G", "X") VALUES (1, 'a'), (1, 'b'), (2, 'c')`);
  const fan = sqlRef('SELECT X, Y FROM Enf INNER JOIN Dup ON Enf.G = Dup.G');   // the key table's first two records appear twice each
  const outer = sqlRef('SELECT Mots.Mot, Notes.Id AS NId FROM Mots LEFT JOIN Notes ON Mots.Id = Notes.Mot');   // a word without a note has no key record
  for (const [ref, offset, sort] of [[fan, 1, undefined], [fan, 0, 'X'], [outer, 50, undefined], [outer, 0, 'Mot']] as const) {
    seq++;
    const req = { offset, limit: 40, ...(sort ? { sort: [{ field: sort, dir: 'asc' as const }] } : {}) };
    const want = pageQuerySource(db, ref, { ...req, where: PLAIN }, ctx);
    expect(pageQuerySource(db, ref, req, ctx)).toEqual(want);
    expect(pageQuerySource(db, ref, { offset: 0, limit: 0 }, ctx).total).toBe(want.total);
    expect(snaps()).toBe(0);   // dropped at the build, remembered as unusable for this write
  }
  expect(pageQuerySource(db, fan, { offset: 0, limit: 10 }, ctx).total).toBe(4);
});

it('req.rowids, aggregates, a UNION and a totals query leave the keys alone', () => {
  const ref = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) = 3');
  pageQuerySource(db, ref, { offset: 0, limit: 5, rowids: [3, 4, 5] }, ctx);
  pageQuerySource(db, ref, { offset: 4, limit: 5, rowids: [3, 4, 5] }, ctx);
  expect(snaps()).toBe(0);
  expect(pageQuerySource(db, ref, { offset: 0, limit: 0, aggregates: [{ field: 'Id', fn: 'count' }] }, ctx).aggregates).toBeDefined();
  expect(snaps()).toBe(1);   // its count asked the keys: a full pass anyway
  pageQuerySource(db, sqlRef('SELECT Mot FROM Mots UNION SELECT Note FROM Notes'), { offset: 3, limit: 5 }, ctx);
  expect(snaps()).toBe(2);   // the union's snapshot, no keys of its own
  pageQuerySource(db, sqlRef('SELECT Sum(N) AS S FROM Mots'), { offset: 0, limit: 1 }, ctx);
  expect(snaps()).toBe(3);
});

it('a volatile query keeps no keys', () => {
  const ref = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) = 3 And Now() Is Not Null');
  pageQuerySource(db, ref, { offset: 5, limit: 5 }, ctx);
  pageQuerySource(db, ref, { offset: 0, limit: 5, sort: [{ field: 'Mot', dir: 'asc' }] }, ctx);
  expect(snaps()).toBe(0);
});

it('rule 3: keys built inside a transaction that is rolled back leave the next page right', () => {
  const ref = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) = 3');
  const want = pageQuerySource(db, ref, { offset: 4, limit: 8, where: PLAIN }, ctx);
  seq++;
  db.exec('BEGIN');
  db.exec(`INSERT INTO "Mots" ("Mot") VALUES ('abc')`);
  seq++;
  pageQuerySource(db, ref, { offset: 0, limit: 0 }, ctx);   // the keys are built inside the transaction
  expect(snaps()).toBe(1);
  db.exec('ROLLBACK');
  expect(snaps()).toBe(0);   // the temp table went with it, the bookkeeping still names it
  const got = pageQuerySource(db, ref, { offset: 4, limit: 8 }, ctx);
  expect(got.rows).toEqual(want.rows);
  expect(got.rowids).toEqual(want.rowids);
  // (the total is the count cache's, kept at this sequence from inside the transaction: today's rule, unchanged by the keys)
});

it('rules 1 and 2 through the session: an edited row leaves the filter at the next request, another connection\'s commit is seen', async () => {
  const ref = sqlRef('SELECT Id, Mot FROM Mots WHERE Len(Mot) = 3');
  const page = () => session.pageSource(ref, { offset: 1, limit: 1000, sort: [{ field: 'Id', dir: 'asc' }] });
  const before = await page();
  expect(snaps()).toBe(1);
  const first = before.rowids[1]!;
  await session.update('Mots', first, { Mot: 'longer' });   // no longer matches: gone at the next request, as the plain path says
  const after = await page();
  expect(after.rowids).toEqual(before.rowids.filter((r) => r !== first));
  expect(after.total).toBe(before.total - 1);
  const other = new DatabaseSync(file);
  other.prepare(`INSERT INTO "Mots" ("Mot") VALUES ('new')`).run();
  other.close();
  const seen = await page();
  expect(seen.total).toBe(after.total + 1);
  expect(seen.rows.map((r) => r[1])).toContain('new');
  expect(snaps()).toBe(1);
});

it('the keys are built only when a pass is expensive: a sort or a condition run through JavaScript', () => {
  const req = (offset: number, extra: Partial<SourcePageRequest> = {}) => ({ offset, limit: 20, ...extra });
  for (const sql of ['SELECT Id, Mot, N FROM Mots', 'SELECT Id, Mot, N FROM Mots WHERE Id = 5', 'SELECT Id, Len(Mot) AS L FROM Mots']) {
    seq++;
    pageQuerySource(db, sqlRef(sql), { offset: 0, limit: 0 }, ctx);
    pageQuerySource(db, sqlRef(sql), req(200), ctx);
    expect(snaps(), sql).toBe(0);
  }
  seq++;
  pageQuerySource(db, sqlRef('SELECT Id, Mot, N FROM Mots'), req(200, { sort: [{ field: 'N', dir: 'asc' }] }), ctx);
  expect(snaps()).toBe(1);
  seq++;
  pageQuerySource(db, sqlRef('SELECT Id, Mot, N FROM Mots WHERE Len(Mot) = 3'), req(2), ctx);
  expect(snaps()).toBe(1);
});

it('the first page of a sort, and its count, build no keys: the plain bounded sort answers; the first page past it builds them, and the first page then reads them', () => {
  const ref = sqlRef('SELECT Id, Mot, N FROM Mots WHERE Len(Mot) > 1');
  const sort = [{ field: 'N', dir: 'desc' as const }];
  const want = pageQuerySource(db, ref, { offset: 0, limit: 20, sort, where: PLAIN }, ctx);
  seq++;
  expect(pageQuerySource(db, ref, { offset: 0, limit: 20, sort }, ctx)).toEqual(want);   // the count asked with it
  expect(snaps(), 'first sorted page and its count').toBe(0);
  expect(pageQuerySource(db, ref, { offset: 0, limit: 0, sort }, ctx).total).toBe(want.total);   // the count alone
  expect(snaps()).toBe(0);
  pageQuerySource(db, ref, { offset: 20, limit: 20, sort }, ctx);
  expect(snaps(), 'second sorted page').toBe(1);
  const spy = db.prepare.bind(db);
  const sqls: string[] = [];
  (db as { prepare: unknown }).prepare = (sql: string) => { sqls.push(sql); return spy(sql); };
  try { expect(pageQuerySource(db, ref, { offset: 0, limit: 20, sort }, ctx)).toEqual(want); } finally { delete (db as { prepare?: unknown }).prepare; }
  expect(sqls.some((x) => /FROM temp\."bcx_snapshot\d+" WHERE rowid/.test(x)), 'back to the first page: read by the keys').toBe(true);
  expect(snaps()).toBe(1);
});
