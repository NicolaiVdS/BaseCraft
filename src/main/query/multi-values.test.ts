// Multivalued fields in queries (an imported Access field: its values are rows of a table of their own). What the Access engine answers was measured with DAO
// (multi-values.access.test.ts runs the same questions against the engine itself); here, the same answers from the SQLite file, and the refusals.
import { beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { SqlValue } from '../../shared/coerce';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { saveObject } from '../db/objects';
import { saveRelation } from '../db/relations';
import { createTable } from '../db/schema';
import { authorizedPrepare } from './authorizer';
import { saveSourceRow } from './join-write';
import { runAction } from './action';
import { compile, describeQuerySource, pageQuerySource, resolve, type QueryRef } from './source';

let db: DatabaseSync;
const info = localeInfo('en-US');
const ctx = { info, writeSeq: () => 0 };
const sql = (text: string): QueryRef => ({ kind: 'sql', sql: text });
const page = (text: string, req: Partial<Parameters<typeof pageQuerySource>[2]> = {}) => pageQuerySource(db, sql(text), { offset: 0, limit: 100, ...req }, ctx);
const rows = (text: string, req?: Parameters<typeof page>[1]): SqlValue[][] => page(text, req).rows;
/** The rows, sorted (the engine and SQLite do not give the values of a record in the same order without an ORDER BY). */
const sorted = (text: string): string[] => rows(text).map((r) => r.map((v) => (v === null ? '∅' : String(v))).join('|')).sort();
const refused = (text: string): string => {
  try { resolve(db, sql(text)); } catch (e) {
    if (!(e instanceof Error) || e.message !== 'bc:notSelectQuery') return String((e as Error).message);
    try { resolve(db, sql(text), true); } catch (x) { return String((x as Error).message); }
  }
  return 'not refused';
};

function relate(parent: string, child: string, keys: string[]) {
  const r = saveRelation(db, { name: '', parentTable: parent, parentFields: keys, childTable: child, childFields: keys, enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, info);
  expect(r.ok).toBe(true);
}
const valuesTable = (name: string, keyFields: ReturnType<typeof f>[], value: ReturnType<typeof f>, parent: string, field: string, after: string | null) =>
  createTable(db, { ...t(name, [...keyFields, { ...value, props: { ...value.props, primaryKey: true } }]), extra: { accessMultivalue: { table: parent, field, after } } });

beforeEach(() => {
  db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl);
  // Clients(Num, Nom, Couleurs*): one {b, d}, two {}, three {a}, four {e, a, c}: what tests/helpers/make-multivalue-accdb.ps1 makes
  createTable(db, t('Clients', [f('Num', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText')]));
  valuesTable('Clients_Couleurs', [f('Num', 'number', { numberSize: 'longInteger', primaryKey: true })],
    f('Couleurs', 'shortText', { lookup: { kind: 'values', values: ['a', 'b', 'c', 'd', 'e'], limitToList: true } }), 'Clients', 'Couleurs', 'Nom');
  relate('Clients', 'Clients_Couleurs', ['Num']);
  db.exec(`INSERT INTO Clients (Nom) VALUES ('one'), ('two'), ('three'), ('four');
    INSERT INTO Clients_Couleurs VALUES (1, 'b'), (1, 'd'), (3, 'a'), (4, 'e'), (4, 'a'), (4, 'c')`);
  // Items(Ref text key, Tags*: numbers shown through Colors, Poids*): two multivalued fields in one table
  createTable(db, t('Colors', [f('ColorId', 'autoNumber', { primaryKey: true }), f('ColorName', 'shortText')]));
  createTable(db, t('Items', [f('Ref', 'shortText', { primaryKey: true, size: 20 })]));
  valuesTable('Items_Tags', [f('Ref', 'shortText', { primaryKey: true, size: 20 })], f('Tags', 'number', { numberSize: 'longInteger' }), 'Items', 'Tags', 'Ref');
  valuesTable('Items_Poids', [f('Ref', 'shortText', { primaryKey: true, size: 20 })], f('Poids', 'number', { numberSize: 'decimal', precision: 18, scale: 2 }), 'Items', 'Poids', 'Tags');
  relate('Items', 'Items_Tags', ['Ref']); relate('Items', 'Items_Poids', ['Ref']);
  db.exec(`INSERT INTO Colors (ColorName) VALUES ('red'), ('green'), ('blue');
    INSERT INTO Items VALUES ('a1'), ('b2'), ('c3');
    INSERT INTO Items_Tags VALUES ('a1', 1), ('a1', 3), ('b2', 2);
    INSERT INTO Items_Poids VALUES ('a1', 15), ('a1', 22)`);
  // a key of two fields
  createTable(db, t('Pair', [f('A', 'number', { numberSize: 'longInteger', primaryKey: true }), f('B', 'shortText', { primaryKey: true, size: 10 })]));
  valuesTable('Pair_Vals', [f('A', 'number', { numberSize: 'longInteger', primaryKey: true }), f('B', 'shortText', { primaryKey: true, size: 10 })], f('Vals', 'shortText'), 'Pair', 'Vals', 'B');
  relate('Pair', 'Pair_Vals', ['A', 'B']);
  db.exec("INSERT INTO Pair VALUES (1, 'p'), (1, 'q'); INSERT INTO Pair_Vals VALUES (1, 'p', 'u'), (1, 'p', 'v'), (1, 'q', 'w')");
});

describe('the field itself', () => {
  it('SELECT * and Clients.* give it as one column at its place, one row a record: the values as « b; d »', () => {
    const p = page('SELECT * FROM Clients');
    expect(describeQuerySource(db, sql('SELECT * FROM Clients'), info).fields.map((x) => x.name)).toEqual(['Num', 'Nom', 'Couleurs']);
    expect(p.rows).toEqual([[1, 'one', 'b; d'], [2, 'two', ''], [3, 'three', 'a'], [4, 'four', 'a; c; e']]);
    expect(rows('SELECT Clients.* FROM Clients')).toEqual(p.rows);
    expect(rows('SELECT Nom, Couleurs FROM Clients')).toEqual([['one', 'b; d'], ['two', ''], ['three', 'a'], ['four', 'a; c; e']]);
  });
  it('under another name, from an aliased table, from a saved query and from a subquery in FROM', () => {
    expect(rows('SELECT Couleurs AS K, Nom FROM Clients')[3]).toEqual(['a; c; e', 'four']);
    expect(rows('SELECT C.Couleurs FROM Clients AS C')[0]).toEqual(['b; d']);
    saveObject(db, 'query', 'QMulti', { formatVersion: '1.0', sql: 'SELECT Nom, Couleurs FROM Clients' }, null);
    expect(rows('SELECT Couleurs FROM QMulti')).toEqual([['b; d'], [''], ['a'], ['a; c; e']]);
    expect(rows('SELECT Q.Couleurs FROM (SELECT Nom, Couleurs FROM Clients) AS Q')).toEqual([['b; d'], [''], ['a'], ['a; c; e']]);
    expect(rows('SELECT * FROM QMulti')[3]).toEqual(['four', 'a; c; e']);
  });
  it('says where its values are and where the parent’s key is in a row; the key is added unseen when the query does not select it', () => {
    const i = describeQuerySource(db, sql('SELECT Nom, Couleurs FROM Clients'), info);
    const m = i.fields[1]!;
    expect(m).toMatchObject({ name: 'Couleurs', origin: { table: 'Clients', field: 'Couleurs' }, multi: { values: { table: 'Clients_Couleurs', value: 'Couleurs', keys: [{ parent: 'Num', child: 'Num' }] }, keyAt: [2] } });
    expect(i.fields).toHaveLength(2);   // the hidden key is no field
    const p = page('SELECT Nom, Couleurs FROM Clients', { multiKeys: true });
    expect(p.rows.map((r) => [r[1], r[2]])).toEqual([['["b","d"]', 1], ['[]', 2], ['["a"]', 3], ['["e","a","c"]', 4]]);
    // selected already: no hidden column
    const j = describeQuerySource(db, sql('SELECT Num, Couleurs FROM Clients'), info);
    expect(j.fields[1]!.multi!.keyAt).toEqual([0]);
  });
  it('a key of several fields, a text key, a join that repeats the parent, a sort and a filter: each row carries its own parent’s key', () => {
    const p = page('SELECT B, Vals FROM Pair', { multiKeys: true });
    expect(p.rows).toEqual([['p', '["u","v"]', 1], ['q', '["w"]', 1]]);   // A is added unseen, B is selected
    expect(describeQuerySource(db, sql('SELECT B, Vals FROM Pair'), info).fields[1]!.multi!.keyAt).toEqual([2, 0]);
    // a text key, sorted by another column, filtered
    const q = page('SELECT Ref, Tags FROM Items', { multiKeys: true, sort: [{ field: 'Ref', dir: 'desc' }] });
    expect(q.rows.map((r) => [r[0], r[1]])).toEqual([['c3', '[]'], ['b2', '[2]'], ['a1', '[1,3]']]);
    // a join that repeats the parent: Clients once a row of Items: the key follows each row
    const j = page('SELECT Clients.Nom, Clients.Couleurs, Items.Ref FROM Clients, Items WHERE Items.Ref = "a1" OR Items.Ref = "b2"', { multiKeys: true });
    expect(j.rows.map((r) => [r[0], r[1], r[2], r[3]]).sort((a, b) => String(a[3] as number).localeCompare(String(b[3] as number)) || String(a[2]).localeCompare(String(b[2])))).toEqual([
      ['one', '["b","d"]', 'a1', 1], ['one', '["b","d"]', 'b2', 1], ['two', '[]', 'a1', 2], ['two', '[]', 'b2', 2],
      ['three', '["a"]', 'a1', 3], ['three', '["a"]', 'b2', 3], ['four', '["e","a","c"]', 'a1', 4], ['four', '["e","a","c"]', 'b2', 4]]);
  });
  it('a filter on the column keeps the rows that hold a value; sorting or totalling it is refused (the engine offers no order)', () => {
    const crit = (v: string) => `In ("${v}")`;
    expect(rows('SELECT Nom, Couleurs FROM Clients', { filter: [{ field: 'Couleurs', criteria: crit('a') }] }).map((r) => r[0])).toEqual(['three', 'four']);
    expect(rows('SELECT Nom, Couleurs FROM Clients', { filter: [{ field: 'Couleurs', criteria: '"a"' }] }).map((r) => r[0])).toEqual(['three', 'four']);   // as a datasheet writes a plain value
    expect(rows('SELECT Nom, Couleurs FROM Clients', { filter: [{ field: 'Couleurs', criteria: 'Is Null' }] }).map((r) => r[0])).toEqual(['two']);
    // the key selected under its own name: the table of values has a column of that name too
    expect(rows('SELECT Num, Nom, Couleurs FROM Clients', { filter: [{ field: 'Couleurs', criteria: '"b"' }] }).map((r) => r[1])).toEqual(['one']);
    expect(rows('SELECT Num AS K, Nom, Couleurs FROM Clients', { filter: [{ field: 'Couleurs', criteria: '"e"' }] }).map((r) => r[1])).toEqual(['four']);
    expect(rows('SELECT Nom, Couleurs FROM Clients', { filter: [{ field: 'Couleurs', criteria: 'Is Not Null' }, { field: 'Nom', criteria: '"four"' }] }).map((r) => r[0])).toEqual(['four']);
    expect(() => page('SELECT Nom, Couleurs FROM Clients', { sort: [{ field: 'Couleurs', dir: 'asc' }] })).toThrow('bc:notFound');
    expect(() => page('SELECT Nom, Couleurs FROM Clients', { aggregates: [{ field: 'Couleurs', fn: 'count' }] })).toThrow('bc:notFound');
    expect(() => page('SELECT Nom FROM Clients', { filter: [{ field: 'Couleurs', criteria: crit('a') }] })).toThrow('bc:notFound');   // a column the query does not have
  });
  it('is updatable as its query is: the field is written through the table of values, so its origin is the parent', () => {
    expect(describeQuerySource(db, sql('SELECT Num, Nom, Couleurs FROM Clients'), info)).toMatchObject({ updatable: true, keyTable: 'Clients' });
    expect(describeQuerySource(db, sql('SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value = "a" GROUP BY Nom'), info).updatable).toBe(false);
  });
});

describe('the engine refuses the field where it cannot be one value, naming it', () => {
  it.each([
    ["SELECT Nom FROM Clients WHERE Couleurs = 'a'", 'multiWhere'],
    ["SELECT Nom FROM Clients WHERE Couleurs Is Null", 'multiWhere'],
    ["SELECT Nom FROM Clients WHERE Couleurs LIKE 'a*'", 'multiWhere'],
    ['SELECT Nom, Count(*) AS N FROM Clients GROUP BY Nom HAVING Couleurs = "a"', 'multiWhere'],
    ['SELECT Nom, Couleurs FROM Clients ORDER BY Couleurs', 'multiOrder'],
    ['SELECT Nom FROM Clients ORDER BY Couleurs.Value', 'multiOrder'],   // the engine: it must be in the select list too
    ['SELECT Couleurs, Count(*) AS N FROM Clients GROUP BY Couleurs', 'multiGroup'],
    ['SELECT DISTINCT Couleurs FROM Clients', 'multiDistinct'],
    ['SELECT Nom, Couleurs FROM Clients UNION ALL SELECT Nom, Couleurs FROM Clients', 'multiUnion'],
    ['SELECT Nom, Couleurs INTO Copy1 FROM Clients', 'multiInto'],
    ['SELECT * INTO Copy1 FROM Clients', 'multiInto'],
    ['SELECT Nom & Couleurs AS X FROM Clients', 'multiExpression'],
    ['SELECT Len(Couleurs) AS X FROM Clients', 'multiExpression'],
  ])('%s -> %s', (text, code) => {
    expect(refused(text)).toBe(`bc:queryBind|${code}|Couleurs`);
  });
  it('INSERT … SELECT * from a table that holds such a field, and a field named in an action query', () => {
    createTable(db, t('Copy2', [f('Num', 'number', { numberSize: 'longInteger' }), f('Nom', 'shortText')]));
    const err = (text: string) => { try { describeQuerySource(db, sql(text), info); } catch (e) { return String((e as Error).message); } return 'ok'; };
    expect(() => pageQuerySource(db, sql('INSERT INTO Copy2 SELECT * FROM Clients'), { offset: 0, limit: 1 }, ctx)).toThrow();
    for (const text of ['INSERT INTO Copy2 SELECT * FROM Clients', "UPDATE Clients SET Nom = 'q' WHERE Couleurs.Value = 'zzz'", "DELETE FROM Clients WHERE Couleurs.Value = 'e'"]) {
      expect(err(text)).not.toBe('ok');
    }
  });
});

describe('Field.Value', () => {
  it('in the select list: a row a value, a record without values keeps one row with Null; named as written', () => {
    expect(sorted('SELECT Nom, Couleurs.Value FROM Clients')).toEqual(['four|a', 'four|c', 'four|e', 'one|b', 'one|d', 'three|a', 'two|∅']);
    expect(describeQuerySource(db, sql('SELECT Nom, Couleurs.Value FROM Clients'), info).fields.map((x) => x.name)).toEqual(['Nom', 'Couleurs.Value']);
    expect(describeQuerySource(db, sql('SELECT Nom, Clients.Couleurs.Value FROM Clients'), info).fields[1]!.name).toBe('Clients.Couleurs.Value');
    expect(sorted('SELECT Nom, Clients.Couleurs.Value AS V FROM Clients')).toEqual(sorted('SELECT Nom, Couleurs.Value AS V FROM Clients'));
  });
  it('with the field and the key beside it, twice, in an expression, in WHERE, ORDER BY and GROUP BY', () => {
    expect(sorted('SELECT Clients.*, Couleurs.Value FROM Clients')).toEqual(['1|one|b; d|b', '1|one|b; d|d', '2|two||∅', '3|three|a|a', '4|four|a; c; e|a', '4|four|a; c; e|c', '4|four|a; c; e|e']);
    expect(sorted('SELECT Couleurs.Value, Couleurs.Value AS W FROM Clients')).toEqual(['a|a', 'a|a', 'b|b', 'c|c', 'd|d', 'e|e', '∅|∅']);
    expect(sorted("SELECT Nom, Len(Couleurs.Value) AS L FROM Clients WHERE Couleurs.Value <> 'a'")).toEqual(['four|1', 'four|1', 'one|1', 'one|1']);   // per row once the select list names it
    expect(rows("SELECT Nom, Couleurs.Value FROM Clients WHERE Nom = 'one' ORDER BY Couleurs.Value DESC")).toEqual([['one', 'd'], ['one', 'b']]);
    expect(sorted('SELECT Couleurs.Value, Count(*) AS N FROM Clients GROUP BY Couleurs.Value')).toEqual(['a|2', 'b|1', 'c|1', 'd|1', 'e|1', '∅|1']);
    expect(sorted("SELECT Nom, IIf(Couleurs.Value = 'a', 1, 0) AS X FROM Clients")).toEqual(['four|0', 'four|0', 'four|1', 'one|0', 'one|0', 'three|1', 'two|0']);
  });
  it('Count(field) and Max(field) read the values, as Count(field.Value) does (engine: 6 and e)', () => {
    expect(rows('SELECT Count(Couleurs) AS N FROM Clients')).toEqual([[6]]);
    expect(rows('SELECT Count(Couleurs.Value) AS N FROM Clients')).toEqual([[6]]);
    expect(rows('SELECT Max(Couleurs) AS M FROM Clients')).toEqual([['e']]);
  });
  it('in a join: Items.Tags.Value = Colors.ColorId', () => {
    expect(sorted('SELECT Items.Ref, Colors.ColorName FROM Items INNER JOIN Colors ON Items.Tags.Value = Colors.ColorId')).toEqual(['a1|blue', 'a1|red', 'b2|green']);
    expect(describeQuerySource(db, sql('SELECT Items.Ref, Colors.ColorName FROM Items INNER JOIN Colors ON Items.Tags.Value = Colors.ColorId'), info).updatable).toBe(false);   // the engine: a value in a join condition, two tables shown
    expect(sorted('SELECT Items.Ref FROM Items INNER JOIN Colors ON Items.Tags.Value = Colors.ColorId')).toEqual(['a1', 'b2']);   // a record once (DISTINCTROW), not once a colour
  });
  it('two multivalued fields of one table, both with .Value: a row for each pair (the engine: read-only); each alone is not', () => {
    expect(sorted('SELECT Ref, Tags.Value, Poids.Value FROM Items')).toEqual(['a1|1|15', 'a1|1|22', 'a1|3|15', 'a1|3|22', 'b2|2|∅', 'c3|∅|∅']);
    expect(describeQuerySource(db, sql('SELECT Ref, Tags.Value, Poids.Value FROM Items'), info).updatable).toBe(false);
    expect(describeQuerySource(db, sql('SELECT Ref, Tags, Poids, Tags.Value FROM Items'), info).updatable).toBe(true);
    expect(sorted('SELECT Ref, Tags, Poids, Tags.Value FROM Items')).toEqual(['a1|1; 3|15; 22|1', 'a1|1; 3|15; 22|3', 'b2|2||2', 'c3|||∅']);
  });
  it('the value keeps the type, the list and the name of its field; a key of two fields', () => {
    const i = describeQuerySource(db, sql('SELECT Nom, Couleurs.Value, Couleurs FROM Clients'), info);
    expect(i.fields[1]).toMatchObject({ type: 'shortText', props: { lookup: { kind: 'values' } } });
    expect(i.fields[1]!.origin).toBeUndefined();   // computed: never written as a column
    expect(sorted('SELECT A, B, Vals, Vals.Value FROM Pair')).toEqual(['1|p|u; v|u', '1|p|u; v|v', '1|q|w|w']);
    expect(describeQuerySource(db, sql('SELECT Ref, Tags.Value FROM Items'), info).fields[1]).toMatchObject({ type: 'number', props: { numberSize: 'longInteger' } });
  });
  it('in a subquery, and a correlated one', () => {
    expect(rows("SELECT Nom FROM Clients WHERE Num IN (SELECT Num FROM Clients WHERE Couleurs.Value = 'a')")).toEqual([['three'], ['four']]);
    expect(rows("SELECT Nom FROM Clients WHERE Nom IN (SELECT Nom FROM Clients AS K WHERE K.Couleurs.Value = 'e')")).toEqual([['four']]);
    expect(sorted("SELECT Nom, (SELECT Count(*) FROM Clients_Couleurs AS V WHERE V.Num = Clients.Num) AS N FROM Clients")).toEqual(['four|3', 'one|2', 'three|1', 'two|0']);
  });
  it('through a saved query and a derived table: the table the query reads, as a table', () => {
    saveObject(db, 'query', 'QVal', { formatVersion: '1.0', sql: 'SELECT Nom, Couleurs.Value AS V FROM Clients' }, null);
    expect(sorted('SELECT * FROM QVal WHERE V = "a"')).toEqual(['four|a', 'three|a']);
    expect(sorted("SELECT Q.Nom FROM (SELECT Nom, Couleurs.Value AS V FROM Clients) AS Q WHERE Q.V = 'e'")).toEqual(['four']);
  });
});

describe('Field.Value only in WHERE: each comparison asks « has this record such a value »', () => {
  const names = (where: string, select = 'Nom') => rows(`SELECT ${select} FROM Clients WHERE ${where}`).map((r) => r[0]);
  it('each record once, whatever the number of its values that meet it', () => {
    expect(names("Couleurs.Value = 'a'")).toEqual(['three', 'four']);
    expect(names("Couleurs.Value IN ('a','c')")).toEqual(['three', 'four']);
    expect(names("Couleurs.Value IN ('a','c','e')", '*')).toEqual([3, 4]);
    expect(rows("SELECT Count(*) AS N FROM Clients WHERE Couleurs.Value = 'a'")).toEqual([[1 + 1]]);
    expect(rows("SELECT * FROM Clients WHERE Couleurs.Value IN ('a','c','e')").map((r) => r[2])).toEqual(['a', 'a; c; e']);
  });
  it('AND of two values: the records that hold both; OR; Not; <>; Is Null; Is Not Null; Like; Between; a function of the value', () => {
    expect(names("Couleurs.Value = 'a' AND Couleurs.Value = 'c'")).toEqual(['four']);
    expect(names("Couleurs.Value = 'a' OR Nom = 'one'")).toEqual(['one', 'three', 'four']);
    expect(names("NOT Couleurs.Value = 'a'")).toEqual(['one', 'two']);
    expect(names("Couleurs.Value <> 'a'")).toEqual(['one', 'two']);   // the engine: the records that hold no « a »
    expect(names('Couleurs.Value Is Null')).toEqual(['two']);
    expect(names('Couleurs.Value Is Not Null')).toEqual(['one', 'three', 'four']);
    expect(names('NOT Couleurs.Value Is Null')).toEqual(['one', 'three', 'four']);
    expect(names("Couleurs.Value LIKE 'a*' OR Couleurs.Value = 'b'")).toEqual(['one', 'three', 'four']);
    expect(names("Couleurs.Value BETWEEN 'b' AND 'c'")).toEqual(['one', 'four']);
    expect(names("Len(Couleurs.Value) = 1 AND Couleurs.Value > 'c'")).toEqual(['one', 'four']);
    expect(names('Couleurs.Value = Nom')).toEqual([]);
  });
  it('through DISTINCT, in a totals query it counts the rows a value instead, and the select list joining it makes it per row', () => {
    expect(rows("SELECT DISTINCT Nom FROM Clients WHERE Couleurs.Value IN ('a','c') ORDER BY Nom").map((r) => r[0])).toEqual(['four', 'three']);
    expect(rows("SELECT Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c')")).toEqual([[3]]);
    expect(sorted("SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c') GROUP BY Nom")).toEqual(['four|2', 'three|1']);
    expect(sorted("SELECT Nom, Couleurs.Value FROM Clients WHERE Couleurs.Value <> 'a'")).toEqual(['four|c', 'four|e', 'one|b', 'one|d']);
  });
  it('two fields of one table: each asks its own table of values; and the plain query keeps working beside it', () => {
    expect(rows('SELECT Ref FROM Items WHERE Tags.Value = 1 AND Poids.Value = 15')).toEqual([['a1']]);
    expect(rows('SELECT Ref FROM Items WHERE Tags.Value = 1 AND Poids.Value = 16')).toEqual([]);
    expect(rows('SELECT Ref FROM Items WHERE Tags.Value = 2 OR Poids.Value = 22').map((r) => r[0])).toEqual(['a1', 'b2']);
  });
  it('a parameter in the comparison; a key of two fields', () => {
    expect(page('SELECT Nom FROM Clients WHERE Couleurs.Value = [Which]', { params: { Which: 'e' } }).rows).toEqual([['four']]);
    expect(rows("SELECT B FROM Pair WHERE Vals.Value = 'w'")).toEqual([['q']]);
    expect(rows("SELECT B FROM Pair WHERE Vals.Value = 'u' AND Vals.Value = 'v'")).toEqual([['p']]);
  });
});

describe('a table without the field is untouched', () => {
  it('a query that names no multivalued field compiles and runs as before', () => {
    expect(rows('SELECT Nom FROM Clients WHERE Num > 2 ORDER BY Nom')).toEqual([['four'], ['three']]);
    expect(rows('SELECT Colors.ColorName, Items.Ref FROM Colors, Items WHERE Colors.ColorId = 1')).toHaveLength(3);
  });
});

describe('the table of values is read through its index, never scanned (100,000 records: tens of ms a page, a join on the value in tens of ms)', () => {
  const plan = (text: string): string => {
    const c = compile(resolve(db, sql(text)), {}, info);
    authorizedPrepare(db, c.sql);
    return (db.prepare(`EXPLAIN QUERY PLAN ${c.sql}`).all(...c.params) as { detail: string }[]).map((x) => x.detail).join(' | ');
  };
  it('a row a value: a search by the parent key; a comparison in WHERE: one indexed search a record; joins on the value', () => {
    expect(plan('SELECT Nom, Couleurs.Value FROM Clients')).toMatch(/SEARCH \w+ USING COVERING INDEX sqlite_autoindex_Clients_Couleurs_1 \(Num=\?\) LEFT-JOIN/);
    expect(plan("SELECT Nom FROM Clients WHERE Couleurs.Value = 'a'")).toMatch(/CORRELATED SCALAR SUBQUERY.*SEARCH \w+ USING COVERING INDEX sqlite_autoindex_Clients_Couleurs_1 \(Num=\?\)/);
    expect(plan("SELECT Nom FROM Clients WHERE Couleurs.Value = 'a'")).not.toMatch(/SCAN a[1-9]/);
    expect((plan('SELECT Items.Ref, Colors.ColorName FROM Items INNER JOIN Colors ON Items.Tags.Value = Colors.ColorId').match(/SCAN/g) ?? []).length).toBeLessThanOrEqual(1);   // one table is read in full, the others are searched
    // a text value joined to a table: the other side's key index, not a scan of that table for every value
    expect(plan('SELECT Clients.Nom, Colors.ColorName FROM Clients INNER JOIN Colors ON Clients.Couleurs.Value = Colors.ColorName')).toMatch(/SEARCH k\d USING (COVERING )?INDEX/);
  });
});

describe('a save through the query never writes the multivalued column as a field', () => {
  const save = (text: string, req: Parameters<typeof saveSourceRow>[2]) => saveSourceRow(db, resolve(db, sql(text)), req, info);
  it('its values are refused as a read-only column (the datasheet writes them by their own table), the other columns are saved, the cell read as expected is ignored', async () => {
    expect(await save('SELECT Num, Nom, Couleurs FROM Clients', { rowid: 1, values: { Couleurs: 'x' } })).toEqual({ ok: false, errors: [{ field: 'Couleurs', code: 'readOnly' }] });
    expect(await save('SELECT Num, Nom, Couleurs FROM Clients', { rowid: 1, values: { Nom: 'uno' }, expected: { Nom: 'one', Couleurs: 'b; d' } })).toMatchObject({ ok: true, rowid: 1 });
    expect(rows('SELECT Nom, Couleurs FROM Clients')[0]).toEqual(['uno', 'b; d']);
    expect(db.prepare('SELECT count(*) AS n FROM Clients_Couleurs').get()).toEqual({ n: 6 });
  });
});

describe('what the engine answers when the values are only in WHERE of an aggregate query, in a join condition, inside an aggregate or in a subquery (measured with DAO)', () => {
  const r = (text: string) => sorted(text);
  it('a negation asks the record (Count 2, Sum 3), whatever the query; a comparison that is not one counts a record once a value (Count 3 for IN), AND-ed ones on an instance each', () => {
    expect(r("SELECT Count(*) AS N FROM Clients WHERE Couleurs.Value <> 'a'")).toEqual(['2']);
    expect(r("SELECT Sum(Num) AS N FROM Clients WHERE Couleurs.Value <> 'a'")).toEqual(['3']);
    expect(r("SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value Not In ('a') GROUP BY Nom")).toEqual(['one|1', 'two|1']);
    expect(r("SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c','e') GROUP BY Nom")).toEqual(['four|3', 'three|1']);
    expect(r("SELECT Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c')")).toEqual(['3']);
    expect(r("SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c') AND Couleurs.Value IN ('a','e') GROUP BY Nom")).toEqual(['four|4', 'three|1']);
    expect(r("SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value = 'a' AND Couleurs.Value IN ('c','e') GROUP BY Nom")).toEqual(['four|2']);
    expect(r("SELECT Sum(Num) AS S, Max(Nom) AS M, Count(*) AS N FROM Clients WHERE Couleurs.Value = 'a' AND Couleurs.Value = 'c'")).toEqual(['4|four|1']);
    expect(r("SELECT Sum(Num) AS N FROM Clients WHERE Couleurs.Value = 'a' OR Couleurs.Value = 'e'")).toEqual(['11']);   // an OR shares its instance: four twice (a, e), three once
    expect(r('SELECT Sum(Num) AS N FROM Clients WHERE Couleurs.Value Is Null')).toEqual(['2']);
  });
  it('a HAVING with an aggregate, or an aggregate of a value, makes each comparison ask the record (Count(*) 1)', () => {
    expect(r("SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c','e') GROUP BY Nom HAVING Count(*) > 0")).toEqual(['four|1', 'three|1']);
    expect(r("SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c','e') GROUP BY Nom HAVING Nom <> 'zz'")).toEqual(['four|3', 'three|1']);
    expect(r("SELECT Nom, Count(*) AS C, Max(Couleurs.Value) AS M FROM Clients WHERE Couleurs.Value IN ('a','c','e') GROUP BY Nom")).toEqual(['four|1|e', 'three|1|a']);
  });
  it('an aggregate of a value runs per record: no other aggregate counts a record once a value', () => {
    expect(r('SELECT Nom, Count(*) AS N, Count(Couleurs.Value) AS V FROM Clients GROUP BY Nom')).toEqual(['four|1|3', 'one|1|2', 'three|1|1', 'two|1|0']);
    expect(r('SELECT Sum(Num) AS S, Count(Couleurs.Value) AS V FROM Clients')).toEqual(['10|6']);
    expect(r('SELECT Sum(Num) AS S, Max(Couleurs.Value) AS M FROM Clients')).toEqual(['10|e']);
    expect(r('SELECT Nom, Min(Couleurs.Value) AS M, Sum(Num) AS S FROM Clients GROUP BY Nom')).toEqual(['four|a|4', 'one|b|1', 'three|a|3', 'two|∅|2']);
  });
  it('a value of the outer record inside a correlated subquery asks the values of that record', () => {
    expect(r("SELECT Nom FROM Clients WHERE Num IN (SELECT Num FROM Clients AS K WHERE Clients.Couleurs.Value = 'e')")).toEqual(['four']);
  });
  it('UPDATE and DELETE with a value in WHERE run as a comparison on the record; one on the value itself is refused and named', async () => {
    const act = (text: string) => resolve(db, sql(text), true);
    expect(() => act("UPDATE Clients SET Nom = 'q' WHERE Couleurs.Value = 'a'")).not.toThrow();
    expect(() => act("DELETE FROM Clients WHERE Couleurs.Value = 'e'")).not.toThrow();
    const run = (text: string) => runAction(db, sql(text), {}, { skipFailures: false, replaceTable: false }, { ...ctx, now: () => new Date(2026, 0, 1) });
    expect(await run("UPDATE Clients SET Nom = Nom & '!' WHERE Couleurs.Value = 'a'")).toMatchObject({ ok: true, count: 2 });   // the engine: affected 2
    expect(rows('SELECT Nom FROM Clients').map((x) => x[0])).toEqual(['one', 'two', 'three!', 'four!']);
    expect(await run("DELETE FROM Clients WHERE Couleurs.Value = 'e'")).toMatchObject({ ok: true, count: 1 });
    expect(rows('SELECT Nom FROM Clients').map((x) => x[0])).toEqual(['one', 'two', 'three!']);
    expect(() => act("UPDATE Clients SET Couleurs.Value = 'z' WHERE Num = 1")).toThrow('bc:queryBind|multiAction|');
    expect(() => act("DELETE FROM Clients WHERE Couleurs = 'a'")).toThrow('bc:queryBind|multiWhere|Couleurs');
  });
});

describe('First and Last of the values: the order of entry (engine)', () => {
  it('whole table b|c, per record four e', () => {
    expect(sorted('SELECT First(Couleurs.Value) AS F, Last(Couleurs.Value) AS L FROM Clients')).toEqual(['b|c']);
    expect(sorted('SELECT Nom, First(Couleurs.Value) AS F, Last(Couleurs.Value) AS L FROM Clients GROUP BY Nom')).toEqual(['four|e|c', 'one|b|d', 'three|a|a', 'two|∅|∅']);
  });
});

describe('First and Last of the field itself, a crosstab over the values with a WHERE on them (all measured with DAO, multi-values.access.test.ts)', () => {
  it('the cell as text; the crosstab reads the values as rows', () => {
    expect(sorted('SELECT Nom, First(Couleurs) AS F, Last(Couleurs) AS L FROM Clients GROUP BY Nom')).toEqual(['four|a; c; e|a; c; e', 'one|b; d|b; d', 'three|a|a', 'two||']);
    expect(sorted('SELECT First(Couleurs) AS F, Last(Couleurs) AS L FROM Clients')).toEqual(['b; d|a; c; e']);
    expect(sorted("TRANSFORM Count(Num) SELECT Nom FROM Clients WHERE Couleurs.Value <> 'a' GROUP BY Nom PIVOT Couleurs.Value")).toEqual(['four|∅|1|∅|1', 'one|1|∅|1|∅']);
  });
});

describe('a crosstab pivoting a multivalued field (engine: the record without value is under the Null heading)', () => {
  it('Count, Sum, First over PIVOT Couleurs.Value, with row totals', () => {
    const r = (text: string) => sorted(text);
    expect(r('TRANSFORM Count(Num) SELECT Nom FROM Clients GROUP BY Nom PIVOT Couleurs.Value')).toEqual(
      ['four|∅|1|∅|1|∅|1', 'one|∅|∅|1|∅|1|∅', 'three|∅|1|∅|∅|∅|∅', 'two|1|∅|∅|∅|∅|∅']);
    expect(r('TRANSFORM Sum(Num) SELECT Nom FROM Clients GROUP BY Nom PIVOT Couleurs.Value')).toEqual(
      ['four|∅|4|∅|4|∅|4', 'one|∅|∅|1|∅|1|∅', 'three|∅|3|∅|∅|∅|∅', 'two|2|∅|∅|∅|∅|∅']);
  });
});

describe('two multivalued columns of a join, of a self-join: each carries the key of its own parent', () => {
  it('Clients and Items: both columns, each read by its own key, hidden after the columns', () => {
    const q = 'SELECT Clients.Nom, Clients.Couleurs, Items.Ref, Items.Tags FROM Clients, Items WHERE Clients.Num = 1 AND Items.Ref = "a1"';
    const i = describeQuerySource(db, sql(q), info);
    expect(i.fields.map((f) => [f.name, f.multi?.keyAt])).toEqual([['Nom', undefined], ['Couleurs', [4]], ['Ref', undefined], ['Tags', [2]]]);
    expect(page(q, { multiKeys: true }).rows).toEqual([['one', '["b","d"]', 'a1', '[1,3]', 1]]);
  });
  it('a self-join: A.Couleurs and B.Couleurs are read by the keys of A and of B', () => {
    const q = 'SELECT A.Nom, A.Couleurs, B.Couleurs FROM Clients AS A INNER JOIN Clients AS B ON A.Num = B.Num + 1';
    const p = page(q, { multiKeys: true });
    expect(p.rows.map((r) => [r[0], r[1], r[2]])).toEqual([['two', '[]', '["b","d"]'], ['three', '["a"]', '[]'], ['four', '["e","a","c"]', '["a"]']]);
    expect(p.rows.map((r) => [r[3], r[4]])).toEqual([[2, 1], [3, 2], [4, 3]]);   // A's key, B's key
  });
  it('a parameter in the comparison and the same query read twice give the same rows', () => {
    expect(page('SELECT Nom FROM Clients WHERE Couleurs.Value = [Which]', { params: { Which: 'a' } }).rows).toEqual([['three'], ['four']]);
  });
});
