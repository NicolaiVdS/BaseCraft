// What pageQuerySource keeps once per write sequence (the rows of a totals / GROUP BY / DISTINCT query, the keys of a filtered or sorted one) is kept over a linked BaseCraft or
// SQLite file too, on the link's own connection, and answers as the plain path does. Not over the in-memory copies (text, Excel, Access, ODBC), nor over several sources.
// The long run (6 seeds x 400 queries per kind): BASECRAFT_PAGES_LONG_TESTS=1 npx vitest run src/main/query/source-linked.test.ts
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import type { RiskProbe } from '../db/location-risk';
import { addLinks, sourceRows } from '../links/store';
import { createTable, tableDesign } from '../db/schema';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import type { SourcePageRequest } from '../../shared/record-source';
import { defaultSpec, type ImportField, type ImportSpec } from '../../shared/import-text';
import { f, t } from '../../shared/test-fixtures';
import { KEY_LIMITS, pageQuerySource, type QueryConn, type QueryRef } from './source';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const info = localeInfo('fr-FR');
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });
const PLAIN = 'Now() Is Not Null';   // an always true condition that calls Now(): volatile, the plain path answers (the oracle)
const long = process.env.BASECRAFT_PAGES_LONG_TESTS === '1';

function rng(seed: number) {
  let s = seed >>> 0;
  const r = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  return { r, int: (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1)), pick: <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]! };
}

type Kind = 'basecraft' | 'sqlite';
/** A front-end linked to a back-end of `kind` holding T(id, txt, l, m, tx2) and U(id, tid, v), seeded from `seed`. */
class Env {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bclk-')));
  back: string;
  session: Session;
  seq = 0;
  constructor(readonly kind: Kind, seed = 1, rows = 70, opts: { readOnlyBack?: boolean } = {}) {
    const { r, int } = rng(seed);
    this.back = path.join(this.dir, kind === 'basecraft' ? 'back.basecraft' : 'back.sqlite');
    const idx = () => (r() < 0.5 ? 'yesDuplicates' as const : 'no' as const);
    const data = (ins: (sql: string, ...a: (string | number | null)[]) => void) => {
      for (let k = 0; k < rows; k++) {
        ins('INSERT INTO T(txt,l,m,tx2) VALUES (?,?,?,?)', r() < 0.1 ? null : 't' + int(0, 12), r() < 0.1 ? null : int(0, 9), r() < 0.1 ? null : int(0, 4), 'q' + int(0, 3));
        if (r() < 0.8) ins('INSERT INTO U(tid,v) VALUES (?,?)', r() < 0.1 ? null : int(1, rows + 3), r() < 0.1 ? null : int(0, 5));
      }
    };
    if (kind === 'basecraft') {
      createBaseFile(this.back, '0.0.0');
      const d = openBaseFile(this.back, 'write', '0.0.0').db;
      createTable(d, t('T', [f('id', 'autoNumber'), f('txt', 'shortText', { size: 20, indexed: idx() }), f('l', 'number', { numberSize: 'longInteger', indexed: idx() }), f('m', 'number', { numberSize: 'longInteger', indexed: idx() }), f('tx2', 'shortText', { size: 10, indexed: idx() })]));
      createTable(d, t('U', [f('id', 'autoNumber'), f('tid', 'number', { numberSize: 'longInteger', indexed: idx() }), f('v', 'number', { numberSize: 'double', indexed: idx() })]));
      d.exec('BEGIN'); data((sql, ...a) => d.prepare(sql).run(...a)); d.exec('COMMIT');
      d.close();
    } else {
      const d = new DatabaseSync(this.back);
      d.exec('CREATE TABLE T (id INTEGER PRIMARY KEY, txt TEXT, l INTEGER, m INTEGER, tx2 TEXT); CREATE TABLE U (id INTEGER PRIMARY KEY, tid INTEGER, v REAL)');
      if (r() < 0.5) d.exec('CREATE INDEX t_l ON T(l); CREATE INDEX u_tid ON U(tid)');
      d.exec('BEGIN'); data((sql, ...a) => d.prepare(sql).run(...a)); d.exec('COMMIT');
      d.close();
    }
    if (opts.readOnlyBack) fs.chmodSync(this.back, 0o444);
    const fe = path.join(this.dir, 'front.basecraft');
    createBaseFile(fe, '0.0.0');
    const fd = openBaseFile(fe, 'write', '0.0.0').db;
    addLinks(fd, fe, kind, this.back, ['T', 'U']);
    fd.close();
    this.session = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' });
  }
  get front(): DatabaseSync { return (this.session as unknown as { conn(): DatabaseSync }).conn(); }
  get qc(): QueryConn { return (this.session as unknown as { qc(): QueryConn }).qc(); }
  get sourceId(): string { return sourceRows(this.front).find((s) => s.kind === this.kind)!.id; }
  /** The link's connection, opened. */
  get link(): DatabaseSync { return this.qc.dbOf(this.sourceId, false); }
  ctx = () => ({ info, writeSeq: () => this.seq });
  /** The pages of one write sequence, one after the other, as a datasheet reads them. */
  sequence(ref: QueryRef, limit: number, extra: Partial<SourcePageRequest>, qc: QueryConn = this.qc): { rowids: unknown[]; rows: unknown[][]; total: number } {
    const out = { rowids: [] as unknown[], rows: [] as unknown[][], total: 0 };
    for (let offset = 0; ; offset += limit) {
      const p = pageQuerySource(qc, ref, { ...extra, offset, limit }, this.ctx());
      out.rowids.push(...p.rowids); out.rows.push(...p.rows); out.total = p.total;
      if (p.rows.length < limit) return out;
    }
  }
  close(): void {
    this.session.close();
    try { fs.chmodSync(this.back, 0o666); } catch { /* already gone */ }
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}
/** The temp tables a kept result lives in. */
const kept = (db: DatabaseSync): number => (db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type = 'table' AND name LIKE 'bcx_snapshot%'").get() as { n: number }).n;
let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const shapes: { sql: (c: string, order: string) => string; cols: string[]; orders: string[]; groups?: true }[] = [
  { sql: (c, o) => `SELECT id, txt, l, m FROM T WHERE ${c}${o}`, cols: ['id', 'txt', 'l', 'm'], orders: ['', ' ORDER BY m', ' ORDER BY txt DESC', ' ORDER BY l, m DESC'] },
  { sql: (c, o) => `SELECT T.id, T.txt, U.v, U.id AS uid FROM T LEFT JOIN U ON T.id = U.tid WHERE ${c}${o}`, cols: ['id', 'txt', 'v', 'uid'], orders: ['', ' ORDER BY U.v'] },
  { sql: (c, o) => `SELECT U.id, U.v, T.txt FROM U INNER JOIN T ON U.tid = T.id WHERE ${c}${o}`, cols: ['id', 'v', 'txt'], orders: ['', ' ORDER BY T.txt'] },
  { sql: (c, o) => `SELECT m, Count(*) AS n, Sum(l) AS s FROM T WHERE ${c} GROUP BY m${o && ' ORDER BY m DESC'}`, cols: ['m', 'n', 's'], orders: ['', ' x'], groups: true },
  { sql: (c) => `SELECT Count(*) AS n, Max(l) AS mx, Min(txt) AS lo FROM T WHERE ${c}`, cols: ['n', 'mx', 'lo'], orders: [''], groups: true },
  { sql: (c) => `SELECT DISTINCT txt, tx2 FROM T WHERE ${c}`, cols: ['txt', 'tx2'], orders: [''], groups: true },
  { sql: (c) => `SELECT txt FROM T WHERE ${c} UNION SELECT tx2 FROM T WHERE ${c}`, cols: ['txt'], orders: [''], groups: true },
];
const conds = ['Len(txt) > 1', 'Abs(l) > 3', 'Nz(l, 0) > 2', 'Left(txt, 2) = "t1"', 'l > 3', 'Len(txt) > 1 Or m = 2', 'Nz(m, 0) + Nz(l, 0) > 6'];

describe.each(['basecraft', 'sqlite'] as const)('a linked %s file: the pages of a sequence are the pages of the plain path', (kind) => {
  function run(seed: number, queries: number, mode: 'early' | 'default'): { cases: number; keptCases: number } {
    const was = { ...KEY_LIMITS };
    if (mode === 'early') { KEY_LIMITS.sortedKeysOffset = 0; KEY_LIMITS.sortedKeysPages = 2; }
    env = new Env(kind, seed, 40 + (seed % 50));
    const e = env, { r, int, pick } = rng(seed);
    let cases = 0, keptCases = 0;
    try {
      for (let k = 0; k < queries; k++) {
        const shape = pick(shapes), cond = pick(conds), order = pick(shape.orders);
        const extra: Partial<SourcePageRequest> = {};
        if (r() < 0.5) extra.sort = [{ field: pick(shape.cols), dir: pick(['asc', 'desc'] as const) }];
        if (r() < 0.2) extra.where = `[${shape.cols[0]}] > ${int(0, 20)}`;
        const limit = pick([9, 20, 40]);
        e.seq++;
        const label = `${kind} seed ${seed} #${k} limit ${limit} ${shape.sql(cond, order)} ${JSON.stringify(extra)}`;
        let want: ReturnType<Env['sequence']>;
        try { want = e.sequence(sqlRef(shape.sql(`${cond} AND ${PLAIN}`, order)), limit, extra); } catch { expect(() => e.sequence(sqlRef(shape.sql(cond, order)), limit, extra), label).toThrow(); continue; }
        const before = kept(e.link);
        const got = e.sequence(sqlRef(shape.sql(cond, order)), limit, extra);
        cases++;
        if (kept(e.link) > before || (before > 0 && kept(e.link) > 0)) keptCases++;
        expect(got.rowids, label).toEqual(want.rowids);
        expect(got.rows, label).toEqual(want.rows);
        expect(got.total, label).toBe(want.total);
        expect(kept(e.front), `${label}: nothing kept on the front-end for a link's rows`).toBe(0);
      }
    } finally { Object.assign(KEY_LIMITS, was); }
    return { cases, keptCases };
  }
  const runs: [number, number, 'early' | 'default'][] = long ? [101, 202, 303, 404, 505, 606].map((x, i) => [x, 400, i % 2 ? 'default' : 'early']) : [[101, 40, 'early'], [202, 25, 'early'], [101, 40, 'default']];
  it.each(runs)('seed %i, %i generated queries, %s keys', (seed, queries, mode) => {
    const { cases, keptCases } = run(seed, queries, mode);
    expect(cases, 'queries that ran on both paths').toBeGreaterThan(queries / 2);
    expect(keptCases, 'the kept tables are really exercised on the link').toBeGreaterThan(cases / 8);
  }, 600_000);
});

describe.each(['basecraft', 'sqlite'] as const)('a linked %s file: what is kept, where, and when it is thrown away', (kind) => {
  const totals = 'SELECT m, Count(*) AS n, Sum(l) AS s FROM T WHERE Len(txt) > 1 GROUP BY m';
  const totalsPlain = totals.replace('Len(txt) > 1', `Len(txt) > 1 AND ${PLAIN}`);
  const filtered = 'SELECT id, txt, l FROM T WHERE Len(txt) > 1';
  const filteredPlain = filtered + ` AND ${PLAIN}`;
  const seen = async (e: Env, sql: string, req: SourcePageRequest) => e.session.pageSource(sqlRef(sql), req);

  it('a totals query and the keys of a filtered one are tables of the link\'s connection, once per sequence', () => {
    env = new Env(kind);
    const e = env;
    e.seq = 1;
    const link = e.link;
    e.sequence(sqlRef(totals), 5, {});
    expect(kept(link)).toBe(1);
    const tables = (db: DatabaseSync) => (db.prepare("SELECT name FROM temp.sqlite_schema WHERE name LIKE 'bcx_snapshot%'").all() as { name: string }[]).map((x) => x.name);
    const first = tables(link);
    e.sequence(sqlRef(totals), 5, {});
    expect(tables(link), 'a second request reads it').toEqual(first);
    e.sequence(sqlRef(filtered), 7, { sort: [{ field: 'l', dir: 'asc' }] });
    expect(kept(link)).toBe(2);
    expect(kept(e.front)).toBe(0);
    e.seq++;
    e.sequence(sqlRef(totals), 5, {});
    expect(tables(link).filter((n) => first.includes(n)), 'the next sequence drops it and builds again').toEqual([]);
    expect(tables(link)).toHaveLength(1);
  });

  it('a write through this session into the link, then another connection\'s, between the pages of a sequence', async () => {
    env = new Env(kind);
    const e = env;
    const same = async (when: string) => {
      for (const [sql, plain, req] of [[totals, totalsPlain, { offset: 0, limit: 50 }], [filtered, filteredPlain, { offset: 3, limit: 8, sort: [{ field: 'l', dir: 'asc' as const }] }], [filtered, filteredPlain, { offset: 0, limit: 0 }]] as [string, string, SourcePageRequest][]) {
        expect(await seen(e, sql, req), when).toEqual(await seen(e, plain, req));
      }
    };
    await same('warm'); await same('warm again');
    expect(kept(e.link)).toBeGreaterThan(0);
    await e.session.insert('T', { txt: 'own', l: 9, m: 1 });
    await same('after an insert by this session');
    await e.session.update('T', 2, { txt: 'own2', l: 8 });
    await same('after an update by this session');
    const other = new DatabaseSync(e.back);
    try {
      other.exec(`INSERT INTO T(txt,l,m) VALUES ('other', 7, 2)`);
      await same('after another connection\'s insert');
      other.exec(`UPDATE T SET l = 1, txt = 'oth2' WHERE id = 5; DELETE FROM T WHERE id = 6`);
      const p1 = await seen(e, filtered, { offset: 0, limit: 5, sort: [{ field: 'l', dir: 'asc' }] });
      other.exec(`UPDATE T SET l = 1000 WHERE id = 7; INSERT INTO T(txt,l,m) VALUES ('later', 999, 2)`);   // between two pages
      const p2 = await seen(e, filtered, { offset: 5, limit: 5, sort: [{ field: 'l', dir: 'asc' }] });
      expect(p2).toEqual(await seen(e, filteredPlain, { offset: 5, limit: 5, sort: [{ field: 'l', dir: 'asc' }] }));
      expect(p1.rows).toHaveLength(5);
      await same('after the commits between the pages');
    } finally { other.close(); }
  });

  it('a link dropped and made again closes the connection: what it kept goes with it', async () => {
    env = new Env(kind);
    const e = env;
    await seen(e, totals, { offset: 0, limit: 50 });
    await seen(e, totals, { offset: 0, limit: 50 });
    const old = e.link;
    expect(kept(old)).toBe(1);
    (e.session as unknown as { links: { drop(id: string): void } }).links.drop(e.sourceId);
    expect(() => kept(old), 'the connection is closed').toThrow();
    expect(await seen(e, totals, { offset: 0, limit: 50 })).toEqual(await seen(e, totalsPlain, { offset: 0, limit: 50 }));
    expect(kept(e.link)).toBe(1);
    expect(e.link === old, 'a new connection').toBe(false);
  });

  it('a kept table that cannot be built: the plain path answers, nothing is left', () => {
    env = new Env(kind, 3, 400);
    const e = env;
    e.seq = 1;
    const link = e.link;
    // no room to grow in temp storage (its own pages, a plain SQLite file's temporary bc_* catalog, are already there)
    link.exec(`PRAGMA temp.max_page_count = ${Math.max(1, (link.prepare('PRAGMA temp.page_count').get() as { page_count: number }).page_count)}`);
    try {
      for (const [sql, plain, req] of [[totals, totalsPlain, { offset: 0, limit: 5 }], [filtered, filteredPlain, { offset: 5, limit: 5 }], [filtered, filteredPlain, { offset: 0, limit: 0 }]] as [string, string, SourcePageRequest][]) {
        const want = pageQuerySource(e.qc, sqlRef(plain), req, e.ctx());
        expect(pageQuerySource(e.qc, sqlRef(sql), req, e.ctx())).toEqual(want);
        expect(kept(link)).toBe(0);
      }
    } finally { link.exec('PRAGMA temp.max_page_count = 1073741823'); }
  });

  it('a back-end opened read-only keeps and answers the same', async () => {
    env = new Env(kind, 1, 70, { readOnlyBack: true });
    const e = env;
    expect(e.qc.writable?.(e.sourceId)).toBe(false);
    const req = { offset: 3, limit: 8, sort: [{ field: 'l', dir: 'asc' as const }] };
    expect(await seen(e, filtered, req)).toEqual(await seen(e, filteredPlain, req));
    expect(await seen(e, filtered, { ...req, offset: 11 })).toEqual(await seen(e, filteredPlain, { ...req, offset: 11 }));
    expect(await seen(e, totals, { offset: 0, limit: 50 })).toEqual(await seen(e, totalsPlain, { offset: 0, limit: 50 }));
    expect(kept(e.link)).toBeGreaterThan(0);
  });
});

describe('what is not kept, as before', () => {
  const totals = 'SELECT m, Count(*) AS n FROM T GROUP BY m';
  it('the tables of this file are kept on the front-end', () => {
    env = new Env('basecraft');
    const e = env;
    createTable(e.front, t('L', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'longInteger' })]));
    e.front.exec('INSERT INTO L(g) VALUES (1), (2), (2), (3)');
    e.seq = 1;
    e.sequence(sqlRef('SELECT g, Count(*) AS n FROM L GROUP BY g'), 2, {});
    expect(kept(e.front)).toBe(1);
    expect(kept(e.link)).toBe(0);
  });
  it('a query over local and linked tables (several sources) keeps nothing, on either', () => {
    env = new Env('basecraft');
    const e = env;
    createTable(e.front, t('L', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'longInteger' })]));
    e.front.exec('INSERT INTO L(g) VALUES (1), (2), (2), (3)');
    e.seq = 1;
    const link = e.link;
    for (const [sql, extra] of [['SELECT L.g, Count(*) AS n FROM L INNER JOIN T ON L.g = T.m GROUP BY L.g', {}], ['SELECT L.id, T.txt FROM L INNER JOIN T ON L.g = T.m WHERE Len(T.txt) > 1', { sort: [{ field: 'id', dir: 'desc' as const }] }]] as [string, Partial<SourcePageRequest>][]) {
      const got = e.sequence(sqlRef(sql), 4, extra);
      expect(got.total, sql).toBeGreaterThan(0);
      expect(kept(e.front), sql).toBe(0);
      expect(kept(link), sql).toBe(0);
    }
  });
  it('a linked text file (an in-memory copy) keeps nothing, and no source but a BaseCraft or SQLite file counts as a file', () => {
    env = new Env('basecraft');
    const e = env;
    const csv = path.join(e.dir, 'Prix.csv');
    fs.writeFileSync(csv, ['id;nom;q', '1;Caf;1', '2;The;2', '3;The;3'].join('\r\n'));
    const fld = (name: string, type: ImportField['type']): ImportField => ({ name, type, indexed: 'no', skip: false });
    const spec: ImportSpec = { ...defaultSpec(info), delimiter: ';', hasHeader: true, encoding: 'utf-8', fields: [fld('id', 'longInteger'), fld('nom', 'shortText'), fld('q', 'longInteger')] };
    expect(e.session.linkTextFile(csv, spec, 'Prix', ['id', 'nom', 'q'])).toEqual({ ok: true });
    const id = sourceRows(e.front).find((s) => s.kind === 'text')!.id;
    e.seq = 1;
    const sql = 'SELECT nom, Count(*) AS n, Sum(q) AS s FROM Prix GROUP BY nom';
    expect(e.sequence(sqlRef(sql), 5, {}).total).toBe(2);
    expect(e.qc.linkedFile?.(id)).toBe(false);
    expect(kept(e.qc.dbOf(id, false)), 'as before: nothing kept for the copy').toBe(0);
    void e.link;   // opened by a read, as pageQuerySource opens it before it asks
    expect(e.qc.linkedFile?.(e.sourceId)).toBe(true);
    expect(e.qc.linkedFile?.('local')).toBe(false);
    expect(e.qc.linkedFile?.('no-such-source')).toBe(false);
  });
});

// The table designs kept per connection (db/schema.ts, what Python and the forms read) follow the link's own connection: a counter moved by a TEMP trigger of that connection on every
// write to bc_fields / bc_tables, its PRAGMA data_version and schema_version. Not the session's write sequence: the question of a design stale in the middle of a write does not arise.
describe('the design kept for the connection of a link', () => {
  const required = (db: DatabaseSync) => tableDesign(db, 'T').fields.find((x) => x.name === 'txt')!.props.required;
  it('follows a write made on that connection in the middle of its transaction, and another connection commit', () => {
    env = new Env('basecraft');
    const ldb = env.link;
    expect(required(ldb)).toBeFalsy();
    ldb.exec('BEGIN');
    ldb.exec(`UPDATE bc_fields SET props = json_set(props, '$.required', json('true')) WHERE table_name = 'T' AND field_name = 'txt'`);
    expect(required(ldb), 'inside the transaction').toBe(true);
    ldb.exec('COMMIT');
    expect(required(ldb)).toBe(true);
    const other = new DatabaseSync(env.back);
    try {
      other.exec(`UPDATE bc_fields SET props = json_set(props, '$.required', json('false')) WHERE table_name = 'T' AND field_name = 'txt'`);
      expect(required(ldb), 'another connection commit').toBe(false);
    } finally { other.close(); }
  });
});
