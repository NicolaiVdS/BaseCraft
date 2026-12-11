import { describe, expect, it } from 'vitest';
import type { SqlValue } from '../../../shared/coerce';
import { parseCanonical } from '../../../shared/expr/parser';
import { sameName } from '../../../shared/field-types';
import type { SelectQuery } from '../../../shared/query/ast';
import { bindQuery, type QueryCatalog } from '../../../shared/query/bind';
import { parseSql } from '../../../shared/query/sql-parser';
import { f, t } from '../../../shared/test-fixtures';
import type { ReadRequest, RemoteTable } from '../connector';
import { profileOf } from './dialects';
import { odbcPlan } from './sql-query';

const PERVASIVE = profileOf({ dbms: 'Pervasive.SQL', version: '11.30', quote: '"', txn: true, absolute: true, nullsLow: true, likeEscape: true,
  functions: { string: 0xfd7fff, numeric: 0xffffff, timedate: 0x17ffff, system: 7, convert: 1, add: 0x15e, diff: 0x15e, oj: 127 } });
const BARE = profileOf({ dbms: 'SQLite', version: '3', quote: '"', txn: true, absolute: true, nullsLow: false, likeEscape: false, functions: {} });

const TABLES: RemoteTable[] = [
  { name: 'Clients', remote: 'Clients', key: ['id'], skipped: [],
    design: t('Clients', [f('id', 'number', { primaryKey: true }), f('Nom', 'shortText'), f('Ville', 'shortText')]) },
  { name: 'Commandes', remote: 'Commandes', key: ['n'], skipped: [],
    design: t('Commandes', [f('n', 'number', { primaryKey: true }), f('Client', 'number'), f('Montant', 'currency'), f('Date', 'dateTime')]) },
  { name: 'Flags', remote: 'flags', key: ['k'], skipped: [],
    design: t('Flags', [f('k', 'number'), f('Actif', 'yesNo')]) },
  { name: 'Lignes', remote: 'Lignes', key: ['n', 'l'], skipped: [],
    design: t('Lignes', [f('n', 'number', { primaryKey: true }), f('l', 'number', { primaryKey: true }), f('Qte', 'number')]) },
  { name: 'SSCC', remote: 'SSCC', key: [], skipped: [], design: t('SSCC', [f('Code', 'shortText'), f('Qte', 'number')]) },
];
const QUERIES: Record<string, string> = { QLyon: 'SELECT * FROM Clients WHERE Ville = "Lyon";', QTop: 'SELECT TOP 3 Ville FROM Clients;' };
const table = (name: string) => TABLES.find((x) => sameName(x.name, name));
const catalog: QueryCatalog = {
  table: (name) => table(name)?.design ?? null,
  query: (name) => Object.entries(QUERIES).find(([n]) => sameName(n, name))?.[1] ?? null,
  sourceOf: () => 'srv',
};
const crit = (text: string) => parseCanonical(text, { criteria: true });
const req = (src: string, o: Partial<ReadRequest> & { values?: Record<string, SqlValue> } = {}): ReadRequest => ({
  query: bindQuery(parseSql(src), catalog), values: {}, filter: [], sort: [], refs: false,
  tables: (n) => table(n)!, now: new Date(2026, 11, 11, 14, 5, 9), ...o,
});
const plan = (src: string, o?: Partial<ReadRequest>) => odbcPlan(req(src, o), PERVASIVE);
const sql = (src: string, o?: Partial<ReadRequest>) => plan(src, o).rows;
const CLIENTS = 'SELECT a0."id" AS "c0", a0."Nom" AS "c1", a0."Ville" AS "c2", a0."id" AS "k0" FROM "Clients" AS a0';

describe('pages', () => {
  it('a table page: inner select with keys, outer filter and sort, then the keys; no paging in the text', () => {
    const p = plan('SELECT * FROM Clients', { refs: true, sort: [{ column: 2, dir: 'asc' }], filter: [{ column: 2, criteria: crit('"Lyon"') }] });
    expect(p.rows).toBe(`SELECT q."c0", q."c1", q."c2", q."k0" FROM (${CLIENTS}) AS q WHERE ({fn UCASE(q."c2")} = {fn UCASE(?)}) ORDER BY {fn UCASE(q."c2")} ASC, q."c2" ASC, q."k0"`);
    expect(p.count).toBe(`SELECT COUNT(*) FROM (${CLIENTS}) AS q WHERE ({fn UCASE(q."c2")} = {fn UCASE(?)})`);
    expect(p).toMatchObject({ params: [{ value: 'Lyon', type: 'text' }], columns: 3, keys: ['id'] });
  });
  it('keys are output only with refs; a composite key orders by each column', () => {
    expect(plan('SELECT * FROM Clients')).toMatchObject({ rows: `SELECT q."c0", q."c1", q."c2" FROM (${CLIENTS}) AS q ORDER BY q."k0"`, keys: [] });
    expect(sql('SELECT * FROM Lignes', { refs: true })).toBe('SELECT q."c0", q."c1", q."c2", q."k0", q."k1" FROM (SELECT a0."n" AS "c0", a0."l" AS "c1", a0."Qte" AS "c2",'
      + ' a0."n" AS "k0", a0."l" AS "k1" FROM "Lignes" AS a0) AS q ORDER BY q."k0", q."k1"');
  });
  it('a table without a key keeps the server\'s order: no sort of every column', () => {
    expect(sql('SELECT * FROM SSCC')).toBe('SELECT q."c0", q."c1" FROM (SELECT a0."Code" AS "c0", a0."Qte" AS "c1" FROM "SSCC" AS a0) AS q');
    expect(sql('SELECT * FROM SSCC', { sort: [{ column: 1, dir: 'desc' }] })).toMatch(/\) AS q ORDER BY q\."c1" DESC$/);
  });
  it('parameters in the order of their markers: the query\'s, then the page\'s', () => {
    const p = plan('PARAMETERS [V] Text, [D] DateTime; SELECT Nom FROM Clients INNER JOIN Commandes ON Clients.id = Commandes.Client WHERE Ville = [V] And Date > [D]',
      { values: { V: 'Lyon', D: '2026-01-02' }, where: parseCanonical('[Nom] Like "D*"') });
    expect(p.params).toEqual([{ value: 'Lyon', type: 'text' }, { value: '2026-01-02 00:00:00', type: 'timestamp' }, { value: 'D%', type: 'text' }]);
    expect(() => plan('PARAMETERS [V] Text; SELECT Nom FROM Clients WHERE Ville = [V]')).toThrow('bc:missingParameter||V');
  });
  it('the select list and GROUP BY write literals (Pervasive takes no parameter there), WHERE and HAVING parameters', () => {
    const p = plan('SELECT Left(Nom, 1) & "-" AS I, Count(*) AS N FROM Clients WHERE Ville <> "Paris" GROUP BY Left(Nom, 1) & "-" HAVING Count(*) > 2');
    expect(p.count).toBe('SELECT COUNT(*) FROM (SELECT {fn CONCAT(COALESCE({fn LEFT(a0."Nom", 1)}, \'\'), COALESCE(\'-\', \'\'))} AS "c0", COUNT(*) AS "c1" FROM "Clients" AS a0'
      + ' WHERE {fn UCASE(a0."Ville")} <> {fn UCASE(?)} GROUP BY {fn CONCAT(COALESCE({fn LEFT(a0."Nom", 1)}, \'\'), COALESCE(\'-\', \'\'))} HAVING COUNT(*) > 2) AS q');
    expect(p.params).toEqual([{ value: 'Paris', type: 'text' }]);
  });
  it('a subquery in the select list writes literals throughout', () => {
    expect(sql('SELECT Nom, (SELECT Count(*) FROM Commandes WHERE Commandes.Client = Clients.id And Montant > 10.5) AS N FROM Clients'))
      .toContain('(SELECT COUNT(*) AS "c0" FROM "Commandes" AS a1 WHERE (a1."Client" = a0."id") AND (a1."Montant" > 10.5)) AS "c1"');
  });
});

describe('the query\'s own clauses', () => {
  it('its order survives the outer select as hidden keys', () => {
    expect(sql('SELECT Nom FROM Clients ORDER BY Ville DESC, id')).toBe('SELECT q."c0" FROM (SELECT a0."Nom" AS "c0", {fn UCASE(a0."Ville")} AS "o0", a0."id" AS "o1",'
      + ' a0."Ville" AS "o2", a0."id" AS "k0" FROM "Clients" AS a0) AS q ORDER BY q."o0" DESC, q."o1" ASC, q."o2" DESC, q."k0"');
  });
  it('TOP without ORDER BY; TOP with ORDER BY refused (Access keeps the ties); a driver without TOP refuses it', () => {
    expect(sql('SELECT TOP 3 Nom FROM Clients')).toContain('SELECT TOP 3 a0."Nom" AS "c0", a0."id" AS "k0" FROM "Clients" AS a0');
    expect(sql('SELECT Ville FROM QTop')).toContain('FROM (SELECT TOP 3 a1."Ville" AS "c0", a1."id" AS "k0" FROM "Clients" AS a1) AS a0');
    expect(() => plan('SELECT TOP 2 Nom FROM Clients ORDER BY Nom')).toThrow('bc:serverNotSupported|other|odbc');
    expect(() => odbcPlan(req('SELECT TOP 2 Nom FROM Clients'), BARE)).toThrow('bc:serverNotSupported|other|odbc');
    expect(() => plan('SELECT TOP 10 PERCENT Nom FROM Clients')).toThrow('bc:serverNotSupported|topPercent|odbc');
  });
  it('UNION parts without parentheses; its ORDER BY over the output columns', () => {
    expect(sql('SELECT Ville FROM Clients UNION ALL SELECT Nom FROM Clients ORDER BY Ville')).toBe('SELECT q."c0" FROM (SELECT u.*, {fn UCASE(u."c0")} AS "o0", u."c0" AS "o1" FROM'
      + ' (SELECT a0."Ville" AS "c0" FROM "Clients" AS a0 UNION ALL SELECT a1."Nom" AS "c0" FROM "Clients" AS a1) AS u) AS q ORDER BY q."o0" ASC, q."o1" ASC');
  });
  it('a LEFT JOIN: keys, then every output column', () => {
    expect(sql('SELECT Clients.Nom, Commandes.Montant FROM Clients LEFT JOIN Commandes ON Clients.id = Commandes.Client'))
      .toMatch(/FROM "Clients" AS a0 LEFT JOIN "Commandes" AS a1 ON a0\."id" = a1\."Client"\) AS q ORDER BY q\."k0", q\."c0", q\."c1"$/);
  });
  it('correlated Exists and an In subquery name the enclosing source', () => {
    expect(sql('SELECT Nom FROM Clients AS C WHERE Exists (SELECT * FROM Commandes WHERE Commandes.Client = C.id)'))
      .toContain('WHERE EXISTS (SELECT a1."n" AS "c0", a1."Client" AS "c1", a1."Montant" AS "c2", a1."Date" AS "c3" FROM "Commandes" AS a1 WHERE a1."Client" = a0."id")');
    expect(sql('SELECT Nom FROM Clients WHERE Nom In (SELECT Ville FROM Clients)'))
      .toContain('WHERE {fn UCASE(a0."Nom")} IN (SELECT {fn UCASE(s."c0")} FROM (SELECT a1."Ville" AS "c0" FROM "Clients" AS a1) AS s)');
  });
  it('a saved query as a source carries its key up', () => {
    expect(plan('SELECT Nom FROM QLyon', { refs: true })).toMatchObject({ keys: ['id'], rows: 'SELECT q."c0", q."k0" FROM (SELECT a0."c1" AS "c0", a0."k0" AS "k0" FROM (SELECT a1."id" AS "c0",'
      + ' a1."Nom" AS "c1", a1."Ville" AS "c2", a1."id" AS "k0" FROM "Clients" AS a1 WHERE {fn UCASE(a1."Ville")} = {fn UCASE(?)}) AS a0) AS q ORDER BY q."k0"' });
  });
  it('crosstabs and action queries refuse', () => {
    expect(() => plan('TRANSFORM Sum(Montant) SELECT Client FROM Commandes GROUP BY Client PIVOT Year(Date)')).toThrow('bc:serverNotSupported|crosstab|odbc');
    expect(() => plan('DELETE FROM Clients WHERE id = 1')).toThrow('bc:serverNotSupported|actionQuery|odbc');
  });
  it.each([-1, 2.5, NaN, 2 ** 53])('TOP %s refuses as an invalid argument', (n) => {
    const r = req('SELECT TOP 2 Nom FROM Clients');
    (r.query.query.body as SelectQuery).top!.n = n;
    expect(() => odbcPlan(r, PERVASIVE)).toThrow('bc:invalidArgument');
  });
});

describe('sorts and Null', () => {
  it('Yes/No read as stored, sorted and filtered as -1/0', () => {
    const p = plan('SELECT k, Actif FROM Flags', { sort: [{ column: 1, dir: 'asc' }], filter: [{ column: 1, criteria: crit('True') }] });
    expect(p.rows).toContain('SELECT a0."k" AS "c0", a0."Actif" AS "c1"');
    expect(p.rows).toContain('WHERE (CASE WHEN q."c1" IS NULL THEN NULL WHEN q."c1" <> 0 THEN -1 ELSE 0 END = -1) ORDER BY CASE WHEN q."c1" IS NULL THEN NULL WHEN q."c1" <> 0 THEN -1 ELSE 0 END ASC, q."k0"');
  });
  it('a source that sorts Null high gets a key before each (Access puts Null first ascending)', () => {
    expect(odbcPlan(req('SELECT n, Qte FROM Lignes ORDER BY Qte', { sort: [{ column: 0, dir: 'desc' }] }), BARE).rows)
      .toBe('SELECT q."c0", q."c1" FROM (SELECT a0."n" AS "c0", a0."Qte" AS "c1", CASE WHEN a0."Qte" IS NULL THEN 0 ELSE 1 END AS "o0", a0."Qte" AS "o1", a0."n" AS "k0", a0."l" AS "k1"'
        + ' FROM "Lignes" AS a0) AS q ORDER BY CASE WHEN q."c0" IS NULL THEN 0 ELSE 1 END DESC, q."c0" DESC, q."o0" ASC, q."o1" ASC, q."k0", q."k1"');
  });
  it('page criteria and where name output columns; an unknown name refuses', () => {
    expect(sql('SELECT Nom AS Client, Ville FROM Clients', { where: parseCanonical('[Client] Like "D*" And [Ville] = "Lyon"') }))
      .toContain('WHERE (({fn UCASE(q."c0")} LIKE ?) AND ({fn UCASE(q."c1")} = {fn UCASE(?)}))');
    expect(() => sql('SELECT Nom FROM Clients', { where: parseCanonical('[Ville] = "Lyon"') })).toThrow('bc:invalidArgument');
  });
});
