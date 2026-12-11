import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import type { Value } from '../../shared/expr/ast';
import { domainAnswer, domainValue, keptCount } from './domain';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { pageQuerySource } from './source';
import { runAction } from './action';
import { localeInfo } from '../../shared/locale-format';
import { seedSales } from './test-db';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string;
let session: Session;
let db: DatabaseSync;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdom-'));
  session = Session.create(path.join(dir, 't.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  seedSales(db);
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const call = (fn: string, expr: string, domain: string, criteria: string | null = null): Value => { try { return domainValue(db, { fn, expr, domain, criteria, locale: 'fr-FR' }); } catch (e) { throw new Error(String((e as { detail?: string }).detail)); } };
const n = (v: number) => expect.objectContaining({ t: 'num', v });

it('answers the twelve functions over a table', () => {
  expect(call('DLookup', '[Nom]', 'Clients', '[N°]=2')).toEqual({ t: 'str', v: 'Martin' });
  expect(call('DCount', '*', 'Commandes')).toEqual(n(5));
  expect(call('DCount', '[Client]', '[Commandes]', '[Client]=1')).toEqual(n(2));
  expect(call('DSum', '[Montant]', 'Commandes', '[Client]=2')).toEqual(n(0.3));
  expect(call('DMax', '[Montant]', 'Commandes')).toEqual(n(99.99));
  expect(call('DMin', '[Montant]', 'Commandes')).toEqual(n(0.1));
  expect(call('DFirst', '[Nom]', 'Clients')).toEqual({ t: 'str', v: 'Dupont' });
  expect(call('DLast', '[Nom]', 'Clients')).toEqual({ t: 'str', v: 'Éric' });
  expect(call('DAvg', '[Client]', 'Commandes', '[Client]<3')).toEqual(n(1.5));
  expect(call('DVarP', '[Client]', 'Commandes', '[Client]<3')).toEqual(n(0.25));
});

it('no row: Null, and 0 for DCount', () => {
  expect(call('DLookup', '[Nom]', 'Clients', '[N°]=99')).toBeNull();
  expect(call('DCount', '*', 'Clients', '[N°]=99')).toEqual(n(0));
  expect(call('DSum', '[Montant]', 'Commandes', '[Client]=99')).toBeNull();
});

it('a date criterion in US order, a text criterion', () => {
  expect(call('DCount', '*', 'Commandes', '[Le]=#10/21/2026#')).toEqual(n(2));
  expect(call('DLookup', '[N°]', 'Clients', "[Nom]='Durand'")).toEqual(n(3));
  expect(call('DLookup', '[N°]', 'Clients', '[Nom]="Durand" And [Ville]="Paris"')).toEqual(n(3));
});

it('a saved query is a domain, with or without brackets', () => {
  session.saveObject('query', 'QLyon', { formatVersion: '1.0', sql: "SELECT [N°], Nom FROM Clients WHERE Ville = 'Lyon'" }, null);
  expect(call('DCount', '*', 'QLyon')).toEqual(n(2));
  expect(call('DCount', '*', '[QLyon]')).toEqual(n(2));
});

it('an unknown table, an unknown field, a function the library does not have, a star for a lookup: an error', () => {
  expect(() => call('DLookup', '[Nom]', 'Nope')).toThrow();
  expect(() => call('DLookup', '[Nope]', 'Clients')).toThrow();
  expect(() => call('DLookup', '[Nom]', 'Clients', 'MyPythonFn([N°])=1')).toThrow();
  expect(() => call('DLookup', '*', 'Clients')).toThrow();
  expect(() => call('DLookup', '[Nom]', 'Clients', '[N°]=')).toThrow();
  expect(() => call('DSum', '[Nom]', 'Clients')).toThrow();   // Access sums no text
});

it('a subquery or another domain function in the criterion, as Access reads them', () => {
  expect(call('DLookup', '[Nom]', 'Clients', '[N°] In (SELECT [Client] FROM Commandes WHERE [Montant]>50)')).toEqual({ t: 'str', v: 'Durand' });
  expect(call('DLookup', '[Nom]', 'Clients', '[N°]=DMax("Client","Commandes")')).toEqual({ t: 'str', v: 'Durand' });
});

it('a saved query with a parameter: the parameters named, then given', () => {
  session.saveObject('query', 'QDep', { formatVersion: '1.0', sql: 'SELECT [N°], Nom FROM Clients WHERE [N°] >= [TempVars]![mini]' }, null);
  expect(() => call('DCount', '*', 'QDep')).toThrow();
  expect(domainValue(db, { fn: 'DCount', expr: '*', domain: 'QDep', criteria: null, locale: 'fr-FR', params: { '[TempVars]![mini]': 3 } }, { '[TempVars]![mini]': 3 })).toEqual(n(2));
});

it('an update and an append query read a domain', async () => {
  const ctx = { info: localeInfo('fr-FR'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
  const opts = { skipFailures: false, replaceTable: false };
  const rows = () => (db.prepare('SELECT "Client", "Montant" FROM "Commandes" ORDER BY rowid').all() as { Client: number; Montant: number }[]);
  await runAction(db, { kind: 'sql', sql: 'UPDATE Commandes SET Montant = DLookup("Montant","Commandes","[N°]=1") + 1 WHERE [N°] = 2' }, {}, opts, ctx);
  expect(rows()[1]!.Montant).toBeCloseTo(11.1);
  await runAction(db, { kind: 'sql', sql: 'INSERT INTO Commandes (Client, Montant) SELECT [N°], DCount("*","Commandes") FROM Clients WHERE [N°] = 4' }, {}, opts, ctx);
  expect(rows().at(-1)).toEqual({ Client: 4, Montant: 5 });
});

it('kept answers follow the writes', () => {
  expect(call('DCount', '*', 'Clients')).toEqual(n(4));
  db.exec(`INSERT INTO "Clients" ("Nom") VALUES ('Nouveau')`);
  expect(call('DCount', '*', 'Clients')).toEqual(n(5));
  db.exec(`DELETE FROM "Clients" WHERE "Nom" = 'Nouveau'`);
  expect(call('DCount', '*', 'Clients')).toEqual(n(4));
});

it('in a query: a calculated column, a criterion, a sort', () => {
  session.saveObject('query', 'QNoms', { formatVersion: '1.0', sql: 'SELECT [N°], DLookup("Nom","Clients","[N°]=" & [Client]) AS Qui, DCount("*","Commandes","[Client]=" & [Client]) AS Combien FROM Commandes WHERE DLookup("Ville","Clients","[N°]=" & [Client]) = "Paris"' }, null);
  const page = pageQuerySource(db, { kind: 'query', name: 'QNoms' }, { offset: 0, limit: 50 }, { info: localeInfo('fr-FR'), writeSeq: () => 0 });
  expect(page.rows).toEqual([[4, 'Durand', 1]]);
});

it('a query reading itself ends with an error, not a loop', () => {
  session.saveObject('query', 'QSelf', { formatVersion: '1.0', sql: 'SELECT [N°], DCount("*","QSelf") AS C FROM Clients' }, null);
  const page = pageQuerySource(db, { kind: 'query', name: 'QSelf' }, { offset: 0, limit: 5 }, { info: localeInfo('fr-FR'), writeSeq: () => 0 });
  expect(page.rows.length).toBeGreaterThan(0);   // the cells are errors (Null), the query itself runs
});

const seedT = (): void => {
  createTable(db, t('T', [f('N', 'autoNumber'), f('V', 'number', { numberSize: 'longInteger' }), f('P', 'currency'), f('D', 'dateTime'), f('M', 'longText')]));
  db.exec(`INSERT INTO "T" ("V","P","D","M") VALUES (NULL, 1.5, '2026-01-01 00:00:00', 'a'), (7, NULL, NULL, ''), (NULL, 2.25, '2026-03-01 00:00:00', NULL)`);
};

it('DFirst and DLast give the first and the last record\'s own value, Null included; an empty memo is Null', () => {
  seedT();
  expect(call('DFirst', 'V', 'T')).toBeNull();
  expect(call('DLast', 'V', 'T')).toBeNull();
  expect(call('DLast', 'V', 'T', 'N<=2')).toEqual(n(7));
  expect(call('DLast', 'M', 'T', 'N=2')).toBeNull();
  expect(call('DLast', 'P', 'T')).toEqual(expect.objectContaining({ v: 2.25 }));
});

it('a criterion as Access reads it: <> Null, a text as the whole condition, a text against a number', () => {
  seedT();
  expect(call('DCount', '*', 'T', 'V<>Null')).toEqual(n(1));
  expect(call('DCount', '*', 'T', '"x"')).toEqual(n(3));
  expect(() => call('DCount', '*', 'T', "V>'5'")).toThrow();
  expect(() => call('DCount', '*', 'T', "D='2026-01-01'")).toThrow();
});

it('a rolled-back write leaves nothing kept: not in a transaction, not to a savepoint', () => {
  seedT();
  expect(call('DMax', 'V', 'T')).toEqual(n(7));
  db.exec('BEGIN');
  db.exec('INSERT INTO "T" ("V") VALUES (99)');
  expect(call('DMax', 'V', 'T')).toEqual(n(99));
  expect(domainAnswer(db, { fn: 'DMax', expr: 'V', domain: 'T', criteria: 'N>0', locale: 'fr-FR' }).keep).toBe(false);
  db.exec('ROLLBACK');
  expect(call('DMax', 'V', 'T')).toEqual(n(7));
  expect(call('DMax', 'V', 'T', 'N>0')).toEqual(n(7));
  db.exec('BEGIN; SAVEPOINT a; INSERT INTO "T" ("V") VALUES (50);');
  expect(call('DMax', 'V', 'T', 'N>0')).toEqual(n(50));
  db.exec('ROLLBACK TO a; RELEASE a;');
  expect(call('DMax', 'V', 'T', 'N>0')).toEqual(n(7));
  db.exec('COMMIT');
  expect(call('DMax', 'V', 'T')).toEqual(n(7));
});

it('nothing is kept for the clock, chance or a nested domain call, at any depth', () => {
  seedT();
  const keep = (e: string, d: string, c: string | null) => domainAnswer(db, { fn: 'DCount', expr: e, domain: d, criteria: c, locale: 'fr-FR' }).keep;
  expect(keep('*', 'T', 'N>0')).toBe(true);
  expect(keep('*', 'T', 'D<Now()')).toBe(false);
  expect(keep('*', 'T', 'D<Date()')).toBe(false);
  expect(keep('*', 'T', 'Rnd()<2')).toBe(false);
  expect(keep('*', 'T', 'V<DMax("V","T")')).toBe(false);
  session.saveObject('query', 'QNow', { formatVersion: '1.0', sql: 'SELECT N FROM T WHERE D < Now()' }, null);
  session.saveObject('query', 'QOver', { formatVersion: '1.0', sql: 'SELECT N FROM QNow' }, null);
  expect(keep('*', 'QOver', null)).toBe(false);
  session.saveObject('query', 'QPlain', { formatVersion: '1.0', sql: 'SELECT N FROM T' }, null);
  expect(keep('*', 'QPlain', null)).toBe(true);
});

it('another connection\'s commit is seen by the next call that asks fresh', () => {
  seedT();
  const file = (session as unknown as { file?: string }).file ?? path.join(os.tmpdir(), 'unused');
  void file;
  // `call` is domainValue (not fresh: another connection's commit is looked for at most every 5 ms, so a fast machine answers from the kept value); this test asks fresh, as a form or a macro does.
  const fresh = (e: string, c: string | null) => domainAnswer(db, { fn: 'DMax', expr: e, domain: 'T', criteria: c, locale: 'fr-FR' }).value;
  expect(fresh('V', 'N>0')).toEqual(n(7));
  const other = new DatabaseSync((db.prepare('PRAGMA database_list').get() as { file: string }).file);
  for (let i = 0; i < 30; i++) {
    other.exec(`INSERT INTO "T" ("V") VALUES (${1000 + i})`);
    expect(fresh('V', 'N>0')).toEqual(n(1000 + i));
    expect(fresh('V', null)).toEqual(n(1000 + i));
  }
  other.close();
});

it('SQLite\'s own aggregate gives the answers of the exact ones, on random data with Nulls', () => {
  createTable(db, t('R', [f('N', 'autoNumber'), f('V', 'number', { numberSize: 'longInteger' }), f('P', 'currency'), f('D', 'dateTime'), f('S', 'number', { numberSize: 'double' })]));
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const ins = db.prepare('INSERT INTO "R" ("V","P","D","S") VALUES (?,?,?,?)');
  for (let i = 0; i < 400; i++) ins.run(rnd() < 0.2 ? null : Math.floor(rnd() * 100000) - 50000, rnd() < 0.2 ? null : Math.round(rnd() * 1e6) / 100, rnd() < 0.2 ? null : `20${10 + Math.floor(rnd() * 15)}-0${1 + Math.floor(rnd() * 9)}-1${Math.floor(rnd() * 9)} 00:00:00`, rnd() < 0.2 ? null : rnd() * 100);
  for (const fn of ['DMax', 'DMin', 'DSum', 'DCount']) for (const col of ['V', 'P', 'D', 'S', 'N']) {
    const native = call(fn, col, 'R');          // no criterion: SQLite's aggregate
    const exact = call(fn, col, 'R', 'N>0');    // a criterion: the exact accumulators
    expect(native, `${fn}(${col})`).toEqual(exact);
  }
  expect(call('DCount', '*', 'R')).toEqual(call('DCount', '*', 'R', 'N>0'));
});

it('an action query that fails in the middle leaves no answer behind (through the write layer)', async () => {
  const ctx = { info: localeInfo('fr-FR'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
  expect(call('DMax', '[N°]', 'Commandes')).toEqual(n(5));
  expect(call('DMax', '[N°]', 'Commandes', '[N°]>0')).toEqual(n(5));
  // the rule Montant > 0 refuses the third new row: the whole query is undone
  const r = await runAction(db, { kind: 'sql', sql: 'INSERT INTO Commandes (Client, Montant) SELECT [N°], DMax("[N°]","Commandes") - 4 + [N°] * 0 - ([N°] - 1) * 5 FROM Clients' }, {}, { skipFailures: false, replaceTable: false }, ctx);
  expect(r.ok).toBe(false);
  expect(call('DMax', '[N°]', 'Commandes')).toEqual(n(5));
  expect(call('DMax', '[N°]', 'Commandes', '[N°]>0')).toEqual(n(5));
  expect(call('DCount', '*', 'Commandes', '[N°]>0')).toEqual(n(5));
});

it('a saved query redefined is read again', () => {
  seedT();
  session.saveObject('query', 'QV', { formatVersion: '1.0', sql: 'SELECT N FROM T WHERE V IS NOT NULL' }, null);
  expect(call('DCount', '*', 'QV')).toEqual(n(1));
  session.saveObject('query', 'QV', { formatVersion: '1.0', sql: 'SELECT N FROM T' }, 'QV');
  expect(call('DCount', '*', 'QV')).toEqual(n(3));
});

it('the answers kept are bounded by their size, values included: a long text under many criteria does not pile up', () => {
  createTable(db, t('Notes', [f('N°', 'autoNumber'), f('Nom', 'shortText'), f('Memo', 'longText')]));
  db.prepare('INSERT INTO "Notes" ("Nom", "Memo") VALUES (?, ?)').run('n', 'x'.repeat(3_000_000));
  for (let i = 0; i < 12; i++) expect((call('DLookup', 'Memo', 'Notes', `[N°]=1 AND Nom<>"a${i}"`) as { v: string }).v.length).toBe(3_000_000);
  expect(keptCount(db)).toBeLessThanOrEqual(5);   // 16,000,000 characters hold five of these answers
  db.prepare('UPDATE "Notes" SET "Memo" = ?').run('y'.repeat(17_000_000));
  call('DLookup', 'Memo', 'Notes', '[N°]=1');
  expect(keptCount(db)).toBe(0);   // an answer above the whole budget is not kept (the write that changed the text emptied the rest)
});
