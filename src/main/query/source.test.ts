import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { printSql } from '../../shared/query/print';
import { parseSql } from '../../shared/query/sql-parser';
import { checkQueryDefinition, describeQuerySource, pageQuerySource, rowSourceRef, sourceHasValue, sourceLookupRows, type QueryRef } from './source';
import { seedSales, seedSalesRelation } from './test-db';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { saveObject } from '../db/objects';
import { postgresql } from '../connectors/postgres';

const P = { host: 'db.example.com', port: 5432, database: 'compta', user: 'bob', tls: 'verify-full', timeout: 60 };
const PT = { formatVersion: '2.0', sql: "SELECT string_agg(nom, ', ') FROM clients;", passThrough: { kind: 'postgresql', params: P, returnsRecords: true } };

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string;
let file: string;
let session: Session;
let db: DatabaseSync;
let seq = 0;
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => seq };
const saveQ = (name: string, sql: string) => expect(session.saveObject('query', name, { formatVersion: '1.0', sql }, null)).toEqual({ ok: true });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcsrc-'));
  file = path.join(dir, 'test.basecraft');
  session = Session.create(file, { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  seedSales(db);
  seq = 0;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('describe a parameter query', () => {
  saveQ('QDepuis', 'SELECT [N°], Montant, Le FROM Commandes WHERE Le >= [Date début :]');
  expect(describeQuerySource(db, { kind: 'query', name: 'QDepuis' }, ctx.info))
    .toMatchObject({ updatable: true, keyTable: 'Commandes', parameters: [{ name: 'Date début :', type: 'dateTime' }] });
});

it('page converts the parameter in the region', () => {
  saveQ('QDepuis', 'SELECT [N°], Montant, Le FROM Commandes WHERE Le >= [Date début :]');
  const p = pageQuerySource(db, { kind: 'query', name: 'QDepuis' }, { offset: 0, limit: 10, params: { 'date début :': '05/10/2026' } }, ctx);
  expect(p).toMatchObject({ total: 3, rowids: [2, 3, 5] });
  expect(p.rows.map((r) => r[0])).toEqual([2, 3, 5]);
});

it('missing / invalid parameter', () => {
  saveQ('QDepuis', 'SELECT [N°], Montant, Le FROM Commandes WHERE Le >= [Date début :]');
  expect(() => pageQuerySource(db, { kind: 'query', name: 'QDepuis' }, { offset: 0, limit: 10 }, ctx)).toThrow(/bc:missingParameter/);
  expect(() => pageQuerySource(db, { kind: 'query', name: 'QDepuis' }, { offset: 0, limit: 10, params: { 'Date début :': '31/02/2026' } }, ctx))
    .toThrow(/^bc:invalidParameter\|invalidDate\|Date début :$/);
});

it('sql source, sort, multi-table read-only: a many-to-many join (R7)', () => {
  // Ville is unique on neither side: no "one" side, read-only (B4 R1)
  createTable(db, t('Tarifs', [f('Ville', 'shortText'), f('Montant', 'currency')]));
  db.exec(`INSERT INTO "Tarifs" VALUES ('Paris', 9), ('Paris', 8), ('Lyon', 1)`);
  const ref = { kind: 'sql', sql: 'SELECT Nom, Montant FROM Clients INNER JOIN Tarifs ON Clients.Ville = Tarifs.Ville' } as const;
  expect(describeQuerySource(db, ref, ctx.info)).toMatchObject({ updatable: false });
  expect(pageQuerySource(db, ref, { offset: 0, limit: 2, sort: [{ field: 'Montant', dir: 'desc' }] }, ctx))
    .toEqual({ rows: [['Durand', 9], ['Durand', 8]], rowids: [null, null], total: 4 }); // Lyon = LYON (Access comparison)
  expect(() => pageQuerySource(db, ref, { offset: 0, limit: 2, sort: [{ field: 'Zzz', dir: 'asc' }] }, ctx)).toThrow(/^bc:notFound$/); // contract 1.2
  // count: false, the rows only (a datasheet counts once idle); once counted, the cached total comes back
  const other = { kind: 'sql', sql: 'SELECT Nom FROM Clients INNER JOIN Tarifs ON Clients.Ville = Tarifs.Ville' } as const;
  expect(pageQuerySource(db, other, { offset: 0, limit: 1, count: false }, ctx)).toMatchObject({ rows: [['Dupont']], total: -1 });
  expect(pageQuerySource(db, other, { offset: 0, limit: 0 }, ctx).total).toBe(4);
  expect(pageQuerySource(db, other, { offset: 0, limit: 0, count: false }, ctx).total).toBe(4);
});

it('a UNION dedups once per write: its pages, count, sort and filter read a snapshot, its values as they are', () => {
  const ref = { kind: 'sql', sql: 'SELECT Ville FROM Clients UNION SELECT [N°] FROM Clients' } as const;
  const snaps = () => (db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type = 'table'").get() as { n: number }).n;
  const p = pageQuerySource(db, ref, { offset: 0, limit: 10 }, ctx);
  expect(p.total).toBe(7); // Lyon = LYON, plus 1…4
  expect(p.rows.flat().filter((v) => typeof v === 'number').sort()).toEqual([1, 2, 3, 4]); // not '1' in a text column
  expect(snaps()).toBe(1);
  expect(pageQuerySource(db, ref, { offset: 0, limit: 1, sort: [{ field: 'Ville', dir: 'desc' }] }, ctx).rows).toEqual([['Paris']]);
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, filter: [{ field: 'Ville', criteria: '"Paris"' }] }, ctx).total).toBe(1);
  expect(snaps()).toBe(1); // reused
  db.exec(`INSERT INTO "Clients" ("Nom", "Ville") VALUES ('X', 'Nice')`);
  seq++;
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10 }, ctx).total).toBe(9);
  expect(snaps()).toBe(1); // the old one dropped
});

it('a totals query without GROUP BY is computed once per write: its count and pages read a snapshot', () => {
  saveQ('QAll', 'SELECT Montant FROM Commandes UNION ALL SELECT Montant FROM Commandes');
  const snaps = () => (db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type = 'table'").get() as { n: number }).n;
  const sum = { kind: 'sql', sql: 'SELECT Sum(Montant) AS S FROM QAll' } as const;
  expect(pageQuerySource(db, sum, { offset: 0, limit: 1 }, ctx)).toMatchObject({ rows: [[220.98]], total: 1 });
  expect(snaps()).toBe(1);
  db.exec(`INSERT INTO "Commandes" ("Client", "Montant") VALUES (1, 1000)`);   // behind the session's back: the sequence did not move
  expect(pageQuerySource(db, sum, { offset: 0, limit: 1 }, ctx)).toMatchObject({ rows: [[220.98]], total: 1 });
  expect(pageQuerySource(db, sum, { offset: 0, limit: 0 }, ctx).total).toBe(1);
  expect(pageQuerySource(db, sum, { offset: 0, limit: 5 }, ctx).rows).toEqual([[220.98]]);
  expect(snaps()).toBe(1);
  seq++;
  expect(pageQuerySource(db, sum, { offset: 0, limit: 1 }, ctx).rows[0]![0]).toBeCloseTo(2220.98, 6);
  expect(snaps()).toBe(1);   // the old one dropped
  // a HAVING without GROUP BY is a group context too
  const having = { kind: 'sql', sql: 'SELECT Sum(Montant) AS S FROM Commandes HAVING Sum(Montant) > 1' } as const;
  pageQuerySource(db, having, { offset: 0, limit: 1 }, ctx);
  expect(snaps()).toBe(2);
});

it("an updatable join's rowids are the key table's, also through a saved query (P2); a row without its key record has none (R5)", () => {
  const QV = 'SELECT Commandes.[N°], Clients.Nom, Commandes.Montant FROM Clients INNER JOIN Commandes ON Clients.[N°] = Commandes.Client';
  saveQ('QV', QV);
  for (const sql of [QV, 'SELECT * FROM QV', 'SELECT Nom, Montant FROM QV']) {
    const p = pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 10, sort: [{ field: 'Nom', dir: 'asc' }] }, ctx);
    if (sql !== 'SELECT Nom, Montant FROM QV') expect(p.rowids).toEqual(p.rows.map((r) => r[0])); // Commandes.N°
    expect(p.rowids).toEqual([1, 2, 4, 3, 5]); // Dupont, Durand, Martin
  }
  const left = { kind: 'sql', sql: 'SELECT Nom, Commandes.[N°] FROM Clients LEFT JOIN Commandes ON Clients.[N°] = Commandes.Client' } as const;
  expect(pageQuerySource(db, left, { offset: 0, limit: 10, filter: [{ field: 'Nom', criteria: '"Éric"' }] }, ctx))
    .toEqual({ rows: [['Éric', null]], rowids: ['~1:4'], total: 1 });   // no key record: the first record it has, Clients 4 (a datasheet edit of it writes that record)
});

it('a joined table without a real rowid makes the join read-only', () => {
  db.exec('CREATE TABLE Villes (Ville TEXT PRIMARY KEY, Pays TEXT) WITHOUT ROWID');
  expect(describeQuerySource(db, { kind: 'sql', sql: 'SELECT Nom, Pays FROM Villes INNER JOIN Clients ON Villes.Ville = Clients.Ville' }, ctx.info))
    .toMatchObject({ updatable: false });
});

it("a page keeps the query's own order, which also breaks ties of the page sort; offset pages", () => {
  const ref = { kind: 'sql', sql: 'SELECT [N°], Client FROM Commandes ORDER BY Montant DESC' } as const;
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10 }, ctx).rows.map((r) => r[0])).toEqual([4, 1, 3, 2, 5]);
  expect(pageQuerySource(db, ref, { offset: 1, limit: 2 }, ctx).rows.map((r) => r[0])).toEqual([1, 3]);
  // Client 1: 1, 2; client 2: 3, 5; client 3: 4 — within a client, the query's order (Montant DESC)
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, sort: [{ field: 'client', dir: 'asc' }] }, ctx).rows.map((r) => r[0])).toEqual([1, 2, 3, 5, 4]);
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, sort: [{ field: 'Client', dir: 'desc' }] }, ctx).rows.map((r) => r[0])).toEqual([4, 3, 5, 1, 2]);
});

it('text sorts as Access: accents order, case ties (then the query order)', () => {
  const ref = { kind: 'sql', sql: 'SELECT Ville, [N°] FROM Clients ORDER BY [N°] DESC' } as const;
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, sort: [{ field: 'Ville', dir: 'asc' }] }, ctx).rows)
    .toEqual([['LYON', 2], ['Lyon', 1], ['Lyôn', 4], ['Paris', 3]]);
});

it('an updatable query, also through a saved query, gives the key table rowids', () => {
  saveQ('QLyon', 'SELECT Nom AS Client, Ville FROM Clients WHERE Ville = "Lyon"');
  const ref = { kind: 'sql', sql: 'SELECT * FROM QLyon' } as const;
  expect(describeQuerySource(db, ref, ctx.info)).toMatchObject({ updatable: true, keyTable: 'Clients', fields: [{ name: 'Client', origin: { table: 'Clients', field: 'Nom' } }, { name: 'Ville' }] });
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, sort: [{ field: 'Client', dir: 'desc' }] }, ctx))
    .toEqual({ rows: [['Martin', 'LYON'], ['Dupont', 'Lyon']], rowids: [2, 1], total: 2 });
  expect(pageQuerySource(db, { kind: 'sql', sql: 'SELECT Ville FROM Clients UNION SELECT Ville FROM QLyon' }, { offset: 0, limit: 10 }, ctx).rowids)
    .toEqual([null, null, null]);
});

it('filter on a sql source: criteria on the output columns, total of the kept rows', () => {
  const ref = { kind: 'sql', sql: 'SELECT Nom, Montant FROM Clients INNER JOIN Commandes ON Clients.[N°] = Commandes.Client' } as const;
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, sort: [{ field: 'Montant', dir: 'desc' }], filter: [{ field: 'Nom', criteria: '"martin"' }] }, ctx))
    .toEqual({ rows: [['Martin', 0.2], ['Martin', 0.1]], rowids: [3, 5], total: 2 }); // updatable join (R7): Commandes rowids
  // a criterion naming another output column, a page past the first, limit 0
  const f = [{ field: 'montant', criteria: '<11 And >[Montant]-1 And >0.15' }];
  expect(pageQuerySource(db, ref, { offset: 1, limit: 10, sort: [{ field: 'Montant', dir: 'asc' }], filter: f }, ctx))
    .toEqual({ rows: [['Dupont', 10.1]], rowids: [1], total: 2 });
  expect(() => pageQuerySource(db, ref, { offset: 0, limit: 1, filter: [{ field: 'Nom', criteria: '>>' }] }, ctx)).toThrow(/^bc:invalidArgument$/);
  expect(() => pageQuerySource(db, ref, { offset: 0, limit: 1, filter: [{ field: 'Nom', criteria: '[Zzz]' }] }, ctx)).toThrow(/^bc:invalidArgument$/);
  expect(() => pageQuerySource(db, ref, { offset: 0, limit: 1, filter: [{ field: 'Ville', criteria: '"x"' }] }, ctx)).toThrow(/^bc:notFound$/);
});

it('filter on an updatable query keeps its rowids; output names that look like internal ones stay apart', () => {
  saveQ('QLyon', 'SELECT [N°] AS c1, Nom AS bcx_rowid, Ville FROM Clients WHERE Ville Like "ly*"');
  const ref = { kind: 'query', name: 'QLyon' } as const;
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, filter: [{ field: 'bcx_rowid', criteria: 'Like "*r*"' }] }, ctx))
    .toEqual({ rows: [[2, 'Martin', 'LYON'], [4, 'Éric', 'Lyôn']], rowids: [2, 4], total: 2 });
  expect(pageQuerySource(db, ref, { offset: 0, limit: 10, sort: [{ field: 'c1', dir: 'desc' }], filter: [{ field: 'c1', criteria: '<4' }] }, ctx))
    .toEqual({ rows: [[2, 'Martin', 'LYON'], [1, 'Dupont', 'Lyon']], rowids: [2, 1], total: 2 });
  // a bracketed alias may hold a '.': even the rowid's inner name
  for (const alias of ['bcx.rowid', 'BCX.ROWID']) {
    const r = { kind: 'sql', sql: `SELECT Nom AS [${alias}], [N°] AS [bcx.rowid_], Ville FROM Clients` } as const;
    expect(pageQuerySource(db, r, { offset: 0, limit: 10, filter: [{ field: alias, criteria: '"Durand"' }] }, ctx))
      .toEqual({ rows: [['Durand', 3, 'Paris']], rowids: [3], total: 1 });
  }
});

it('pages a query and a table with where and filter', async () => {
  saveQ('QClientsLyon', 'SELECT Nom, Ville FROM Clients WHERE Ville = "Lyon"');
  const q = { kind: 'query', name: 'QClientsLyon' } as const;
  expect(pageQuerySource(db, q, { offset: 0, limit: 10 }, ctx).total).toBe(2);
  expect(pageQuerySource(db, q, { offset: 0, limit: 10, where: '[Nom] Like "M*"' }, ctx)).toEqual({ rows: [['Martin', 'LYON']], rowids: [2], total: 1 });
  expect(pageQuerySource(db, q, { offset: 0, limit: 10, where: '[Nom] Like "*"', filter: [{ field: 'Nom', criteria: '"dupont"' }] }, ctx))
    .toEqual({ rows: [['Dupont', 'Lyon']], rowids: [1], total: 1 });
  expect(pageQuerySource(db, q, { offset: 0, limit: 10, where: '[Nom] Like "Z*"' }, ctx).total).toBe(0); // part of the totals key
  const t = { kind: 'table', name: 'Clients' } as const;
  expect(await session.pageSource(t, { offset: 0, limit: 10, where: '[Nom] Like "M*"' })).toEqual({ rows: [[2, 'Martin', 'LYON']], rowids: [2], total: 1 });
  expect((await session.pageSource(t, { offset: 0, limit: 10, where: '[Ville] = "Lyon"', filter: [{ field: 'Nom', criteria: 'Like "M*"' }] })).total).toBe(1);
  for (const where of ['[TempVars]![v] = 1', '[Absent] = 1', '[Nom] =']) {
    expect(() => pageQuerySource(db, q, { offset: 0, limit: 1, where }, ctx)).toThrow(/^bc:invalidArgument$/);
    await expect(session.pageSource(t, { offset: 0, limit: 1, where })).rejects.toThrow(/^bc:invalidArgument$/);
  }
});

it('a table without a real rowid (WITHOUT ROWID, or a field named rowid) gives a read-only source', () => {
  db.exec("CREATE TABLE Ext (k INTEGER PRIMARY KEY, v TEXT) WITHOUT ROWID; INSERT INTO Ext VALUES (1, 'a');");
  db.exec("CREATE TABLE Shadow (rowid INTEGER, v TEXT); INSERT INTO Shadow VALUES (7, 'b');");
  for (const [sql, row] of [['SELECT * FROM Ext', [1, 'a']], ['SELECT v FROM Shadow', ['b']]] as const) {
    expect(describeQuerySource(db, { kind: 'sql', sql }, ctx.info)).toMatchObject({ updatable: false });
    expect(describeQuerySource(db, { kind: 'sql', sql }, ctx.info).keyTable).toBeUndefined();
    expect(pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 10 }, ctx)).toEqual({ rows: [row], rowids: [null], total: 1 });
  }
});

it('a query using Date(), Now() or Time() (or a filter that does) counts again on each page', () => {
  const spy = vi.spyOn(db, 'prepare');
  const counts = () => spy.mock.calls.filter(([sql]) => sql.startsWith('SELECT count(*)')).length;
  const ref = { kind: 'sql', sql: 'SELECT Le FROM Commandes WHERE Le <= Now()' } as const;
  pageQuerySource(db, ref, { offset: 0, limit: 1 }, ctx);
  pageQuerySource(db, ref, { offset: 0, limit: 1 }, ctx);
  expect(counts()).toBe(2);
  const plain = { kind: 'sql', sql: 'SELECT Le FROM Commandes' } as const;
  const f = [{ field: 'Le', criteria: '<=Date()' }];
  pageQuerySource(db, plain, { offset: 0, limit: 1, filter: f }, ctx);
  pageQuerySource(db, plain, { offset: 0, limit: 1, filter: f }, ctx);
  expect(counts()).toBe(4);
  pageQuerySource(db, { kind: 'sql', sql: 'SELECT DateAdd("d", 1, Le) FROM Commandes' }, { offset: 0, limit: 1 }, ctx);
  pageQuerySource(db, { kind: 'sql', sql: 'SELECT DateAdd("d", 1, Le) FROM Commandes' }, { offset: 0, limit: 1 }, ctx);
  expect(counts()).toBe(5); // DateAdd is not volatile
});

it('total is cached until a write', () => {
  const spy = vi.spyOn(db, 'prepare');
  const counts = () => spy.mock.calls.filter(([sql]) => sql.startsWith('SELECT count(*)')).length;
  const ref = { kind: 'sql', sql: 'SELECT * FROM Clients WHERE Ville = [V]' } as const;
  const page = (v: string) => pageQuerySource(db, ref, { offset: 0, limit: 1, params: { V: v } }, ctx).total;
  expect(page('Lyon')).toBe(2);
  expect(page('lyon')).toBe(2); // another parameter value: another key
  expect(counts()).toBe(2);
  expect(page('Lyon')).toBe(2);
  expect(counts()).toBe(2);
  db.prepare(`INSERT INTO "Clients" ("Nom", "Ville") VALUES ('Petit', 'Lyon')`).run();
  seq++;
  expect(page('Lyon')).toBe(3);
  expect(counts()).toBe(3);
});

it("the session's sequence moves on each write, and on another connection's commit", async () => {
  const info = { kind: 'sql', sql: 'SELECT * FROM Clients' } as const;
  const total = async () => (await session.pageSource(info, { offset: 0, limit: 0 })).total;
  expect(await total()).toBe(4);
  await session.insert('Clients', { Nom: 'Petit' });
  expect(await total()).toBe(5);
  const other = new DatabaseSync(file);
  other.prepare(`INSERT INTO "Clients" ("Nom") VALUES ('Grand')`).run();
  other.close();
  expect(await total()).toBe(6);
});

it('limit 0 returns only the total', () =>
  expect(pageQuerySource(db, { kind: 'sql', sql: 'SELECT * FROM Clients' }, { offset: 0, limit: 0 }, ctx)).toEqual({ rows: [], rowids: [], total: 4 }));

it.each([
  [{ kind: 'sql', sql: 'DELETE FROM Clients' }, /^bc:notSelectQuery$/],
  [{ kind: 'sql', sql: 'SELECT * INTO Copie FROM Clients' }, /^bc:notSelectQuery$/],
  [{ kind: 'sql', sql: 'SELECT * FROM bc_resources' }, /^bc:invalidQuery\|reservedName\|14$/],
  [{ kind: 'sql', sql: 'SELECT * FROM' }, /^bc:invalidQuery\|unexpectedEnd\|13$/],
  [{ kind: 'query', name: 'Nope' }, /^bc:notFound$/],
  [{ kind: 'sql', sql: 'SELECT * FROM Zzz' }, /^bc:notFound\|unknownSource\|Zzz$/], // contract 1.2: a missing table
])('errors %#', (ref, re) => expect(() => describeQuerySource(db, ref as QueryRef, ctx.info)).toThrow(re));

it('broken after a table rename (Name AutoCorrect off, O4)', async () => {
  saveQ('QC', 'SELECT * FROM Clients');
  session.saveStartup({ ...session.startup(), trackNameAutoCorrect: false });
  expect(await session.renameTable('Clients', 'Contacts')).toEqual({ ok: true });
  expect(() => describeQuerySource(db, { kind: 'query', name: 'QC' }, ctx.info)).toThrow(/^bc:notFound\|unknownSource\|Clients$/);
  await expect(session.describeSource({ kind: 'sql', sql: 'SELECT * FROM QC' })).rejects.toThrow(/^bc:notFound\|unknownSource\|Clients$/);
  await expect(session.pageSource({ kind: 'query', name: 'QC' }, { offset: 0, limit: 1 })).rejects.toThrow(/^bc:notFound\|unknownSource\|Clients$/);
});

it('a stored query whose definition no longer reads is named', () => {
  db.prepare(`INSERT INTO bc_objects (kind, name, definition, created, modified) VALUES ('query', 'QBad', ?, '', '')`)
    .run(JSON.stringify({ formatVersion: '1.0', sql: 'SELECT * FROM' }));
  expect(() => describeQuerySource(db, { kind: 'query', name: 'qbad' }, ctx.info)).toThrow(/^bc:invalidQuery\|storedQuery\|QBad$/);
  expect(() => describeQuerySource(db, { kind: 'sql', sql: 'SELECT * FROM Clients WHERE Exists (SELECT * FROM QBad)' }, ctx.info))
    .toThrow(/^bc:invalidQuery\|storedQuery\|QBad$/);
});

it('a scalar subquery with several rows is a typed error at run time', () =>
  expect(() => pageQuerySource(db, { kind: 'sql', sql: 'SELECT Nom, (SELECT Montant FROM Commandes) AS M FROM Clients' }, { offset: 0, limit: 10 }, ctx))
    .toThrow(/^bc:invalidQuery\|subqueryRows\|/));

it('save refuses invalid SQL and cycles', () => {
  expect(() => session.saveObject('query', 'QX', { formatVersion: '1.0', sql: 'SELECT * FROM QY' }, null)).toThrow(/bc:queryBind\|unknownSource/);
  expect(() => session.saveObject('query', 'QX', { formatVersion: '1.0', sql: 'SELECT * FROM' }, null)).toThrow(/^bc:invalidQuery\|unexpectedEnd\|13$/);
  expect(() => session.saveObject('query', 'QX', { formatVersion: '1.0' }, null)).toThrow(/^bc:invalidQuery$/);
  saveQ('QA', 'SELECT * FROM Clients');
  saveQ('QB', 'SELECT * FROM QA');
  expect(() => session.saveObject('query', 'QA', { formatVersion: '1.0', sql: 'SELECT * FROM QB' }, 'QA')).toThrow(/^bc:queryBind\|circular\|QA → QB → QA$/);
  expect(() => session.saveObject('query', 'QC', { formatVersion: '1.0', sql: 'SELECT * FROM QC' }, null)).toThrow(/^bc:queryBind\|circular\|QC → QC$/);
  expect(session.getObject('query', 'QA').definition).toEqual({ formatVersion: '1.0', sql: 'SELECT * FROM Clients' }); // nothing written
  expect(session.listObjects('query').map((o) => o.name)).toEqual(['QA', 'QB']);
  expect(session.saveObject('query', 'CLIENTS', { formatVersion: '1.0', sql: 'SELECT * FROM [Clients];' }, null)).toEqual({ ok: false, reason: 'nameExists' });
  // an action query is saved (it runs with Task 10)
  saveQ('QDel', 'DELETE FROM Clients WHERE Ville = [V]');
});

it('save checks what printSql writes: a tree the parser refuses is not stored', () => {
  const q = parseSql('SELECT Nom FROM Clients');
  if (q.body.k === 'select') q.body.from = [];
  expect(() => session.saveObject('query', 'QP', { formatVersion: '1.0', sql: printSql(q) }, null)).toThrow(/^bc:invalidQuery\|/);
});

it('lookup Row Source (A2-R18): a table, a saved query or SQL text; the bound column holds a value', () => {
  saveQ('QVilles', 'SELECT DISTINCT Ville FROM Clients');
  expect(rowSourceRef(db, 'clients')).toEqual({ kind: 'table', name: 'Clients' });
  expect(rowSourceRef(db, 'qvilles')).toEqual({ kind: 'query', name: 'QVilles' });
  expect(rowSourceRef(db, '  select Nom FROM Clients')).toEqual({ kind: 'sql', sql: '  select Nom FROM Clients' });
  expect(rowSourceRef(db, 'PARAMETERS [x] Text; SELECT 1')).toMatchObject({ kind: 'sql' });
  expect(rowSourceRef(db, 'Absente')).toBeNull();
  expect(sourceHasValue(db, { kind: 'query', name: 'QVilles' }, 0, 'Paris', ctx.info)).toBe(true);
  expect(sourceHasValue(db, { kind: 'query', name: 'QVilles' }, 0, 'Rome', ctx.info)).toBe(false);
  expect(sourceHasValue(db, { kind: 'sql', sql: 'SELECT [N°], Nom FROM Clients' }, 1, 'Durand', ctx.info)).toBe(true);
  expect(sourceHasValue(db, { kind: 'sql', sql: 'SELECT [N°], Nom FROM Clients' }, 0, 3, ctx.info)).toBe(true);
  expect(() => sourceHasValue(db, { kind: 'sql', sql: 'SELECT Nom FROM Clients' }, 1, 'x', ctx.info)).toThrow(/^bc:invalidArgument$/);
});

it('seedSalesRelation: the ClientsCommandes relation of the test base', () => {
  seedSalesRelation(db);
  expect(session.listRelations()).toMatchObject([{ name: 'ClientsCommandes', parentTable: 'Clients', childTable: 'Commandes', enforce: true, joinType: 1 }]);
});

it('the cached total is per region: a criterion reads text in the region', () => {
  const ref = { kind: 'sql', sql: 'SELECT "1,5" AS T FROM Clients' } as const;
  const req = { offset: 0, limit: 0, filter: [{ field: 'T', criteria: '=1.5' }] };
  expect(pageQuerySource(db, ref, req, ctx).total).toBe(4);
  expect(pageQuerySource(db, ref, req, { ...ctx, info: localeInfo('en-US') }).total).toBe(0);
});

it('a virtual table of another tool parses and binds, but the authorizer refuses to read it (its own bc:invalidQuery)', () => {
  db.exec('CREATE VIRTUAL TABLE "Notes" USING fts5("Texte")');
  const r = { kind: 'sql', sql: 'SELECT * FROM Notes' } as const;
  expect(describeQuerySource(db, r, ctx.info).fields.map((x) => x.name)).toEqual(['Texte']);
  expect(() => pageQuerySource(db, r, { offset: 0, limit: 10 }, ctx)).toThrow(/^bc:invalidQuery$/);
});

it('a pass-through is no source of another query', () => {
  saveObject(db, 'query', 'P', PT, null);
  expect(() => checkQueryDefinition(db, 'Q', { formatVersion: '1.0', sql: 'SELECT * FROM P' })).toThrow('bc:queryBind|passThroughAsSource|P');
  expect(() => sourceLookupRows(db, { kind: 'query', name: 'P' }, 10, ctx.info)).toThrow('bc:queryBind|passThroughAsSource|P');
});
it('saving a pass-through checks its connector and params, binds nothing', () => {
  expect(() => checkQueryDefinition(db, 'P', PT)).not.toThrow();
  expect(() => checkQueryDefinition(db, 'P', { ...PT, passThrough: { ...PT.passThrough, params: { host: '' } } })).toThrow('bc:invalidArgument');
  expect(() => checkQueryDefinition(db, 'P', PT, { postgresql: { ...postgresql, capabilities: { ...postgresql.capabilities, passThrough: false } } }))
    .toThrow('bc:serverNotSupported|passThrough|postgresql');
});

it('aggregates: totals over every row the filter keeps, for a table, a saved query and a sql source (STDEV and VAR from sums)', async () => {
  const aggregates = [{ field: 'Montant', fn: 'sum' }, { field: 'Montant', fn: 'count' }, { field: 'Montant', fn: 'max' }, { field: 'Montant', fn: 'min' }, { field: 'Montant', fn: 'var' }, { field: 'Montant', fn: 'stdev' }, { field: 'Le', fn: 'max' }] as const;
  const want = (xs: number[], date: string) => {
    const sum = xs.reduce((a, b) => a + b, 0), mean = sum / xs.length, v = xs.length > 1 ? xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1) : null;
    return [sum, xs.length, Math.max(...xs), Math.min(...xs), v, v === null ? null : Math.sqrt(v), date];
  };
  const check = (got: unknown[] | undefined, exp: (number | string | null)[]) => {
    expect(got).toHaveLength(exp.length);
    exp.forEach((e, i) => (typeof e === 'number' ? expect(got![i]).toBeCloseTo(e, 9) : expect(got![i]).toBe(e)));
  };
  saveQ('QMontants', 'SELECT Client, Montant, Le FROM Commandes');
  for (const ref of [{ kind: 'table', name: 'Commandes' }, { kind: 'query', name: 'QMontants' }, { kind: 'sql', sql: 'SELECT Client, Montant, Le FROM Commandes' }] as const) {
    check((await session.pageSource(ref, { offset: 0, limit: 0, aggregates: [...aggregates] })).aggregates, want([10.1, 0.1, 0.2, 99.99, 0.1], '2026-10-21 00:00:00'));
    check((await session.pageSource(ref, { offset: 0, limit: 0, filter: [{ field: 'Client', criteria: '=2' }], aggregates: [...aggregates] })).aggregates, want([0.2, 0.1], '2026-10-21 00:00:00'));
    check((await session.pageSource(ref, { offset: 0, limit: 5, filter: [{ field: 'Client', criteria: '=3' }], aggregates: [...aggregates] })).aggregates, want([99.99], '2026-09-30 00:00:00'));
    await expect(session.pageSource(ref, { offset: 0, limit: 0, aggregates: [{ field: 'Zzz', fn: 'sum' }] })).rejects.toThrow(/^bc:notFound$/);
  }
  expect((await session.pageSource({ kind: 'table', name: 'Commandes' }, { offset: 0, limit: 0 })).aggregates).toBeUndefined();
});

// Readable system tables: a SELECT reads the metadata, nothing writes it (parser, binder and authorizer each hold).
it.each(['bc_meta', 'bc_tables', 'bc_fields', 'bc_relations', 'bc_objects', 'bc_sources', 'bc_links'])('SELECT * FROM %s is read, never updatable', (n) => {
  const ref = { kind: 'sql', sql: `SELECT * FROM ${n}` } as QueryRef;
  const d = describeQuerySource(db, ref, ctx.info);
  expect(d.updatable).toBe(false);
  const n0 = (db.prepare(`SELECT count(*) AS c FROM ${n}`).get() as { c: number }).c;
  expect(pageQuerySource(db, ref, { offset: 0, limit: 100 }, ctx).total).toBe(n0);
});

it('queries bc_objects, bc_tables and bc_fields', () => {
  saveQ('QA', 'SELECT * FROM Clients');
  const rows = (sql: string) => pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 100 }, ctx).rows;
  expect(rows("SELECT name FROM bc_objects WHERE kind = 'query'")).toEqual([['QA']]);
  expect(rows('SELECT Count(*) FROM bc_objects AS o INNER JOIN bc_objects AS p ON o.name = p.name')).toEqual([[1]]);
  expect(rows("SELECT field_name FROM BC_FIELDS WHERE table_name = 'Clients' ORDER BY position")).toEqual(
    (db.prepare("SELECT field_name FROM bc_fields WHERE table_name = 'Clients' ORDER BY position").all() as { field_name: string }[]).map((r) => [r.field_name]));
  expect(rows("SELECT Count(*) FROM bc_tables WHERE name = 'Clients'")).toEqual([[1]]);
  expect(rows('SELECT Count(*) FROM Clients WHERE Ville In (SELECT name FROM bc_tables)')).toEqual([[0]]);
});

it.each([
  'INSERT INTO bc_objects (kind, name, definition, created, modified) VALUES (\'query\', \'x\', \'{}\', \'\', \'\')', 'UPDATE bc_objects SET name = \'x\'', 'DELETE FROM bc_objects',
  'DELETE FROM bc_meta', 'SELECT * INTO bc_copy FROM Clients', 'SELECT * INTO Copie FROM bc_objects',
])('writes on system tables refused: %s', (sql) => {
  expect(() => describeQuerySource(db, { kind: 'sql', sql }, ctx.info)).toThrow();
  expect(() => pageQuerySource(db, { kind: 'sql', sql }, { offset: 0, limit: 10 }, ctx)).toThrow();
});

it('the authorizer alone refuses a write and the blob tables', async () => {
  const { authorizedPrepare } = await import('./authorizer');
  expect(() => authorizedPrepare(db, 'SELECT * FROM bc_objects')).not.toThrow();
  for (const sql of ['DELETE FROM bc_objects', "UPDATE bc_meta SET value = ''", 'SELECT * FROM bc_resources', 'SELECT * FROM bc_attachments', 'SELECT * FROM sqlite_master'])
    expect(() => authorizedPrepare(db, sql), sql).toThrow(/^bc:invalidQuery$/);
});
