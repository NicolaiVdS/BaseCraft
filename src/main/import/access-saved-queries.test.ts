import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import { readSavedQueries, savedQuerySql, type QueryRow } from './access-saved-queries';

// The rows are those Access wrote for each query, and the expected text is what Access gives for it (QueryDef.SQL), read on a PC
// with Access. Only spaces, line ends and the brackets around names differ: Access brackets a name when it must, this code always.
const row = (Attribute: number, Flag: number | null, Name1: string | null = null, Name2: string | null = null, Expression: string | null = null, LvExtra?: number): QueryRow =>
  ({ Attribute, Flag, Name1, Name2, Expression, ...(LvExtra === undefined ? {} : { LvExtra }) });
const flat = (s: string | null): string | null => s && s.replace(/[\s[\]]/g, '');
const same = (rows: QueryRow[], access: string): void => { expect(flat(savedQuerySql(rows))).toBe(flat(access)); };

describe('savedQuerySql', () => {
  it('select: predicates, alias, descending order', () => {
    same([row(6, 0, null, null, 'a'), row(6, 0, 'x', null, 'b'), row(5, null, 'T'), row(11, null, 'd', null, 'a'), row(11, null, null, null, 'b'), row(3, 18, '5')],
      'SELECT DISTINCT TOP 5 a, b AS x\r\nFROM T\r\nORDER BY a DESC, b;\r\n');
    same([row(5, null, 'T'), row(3, 49, '10')], 'SELECT TOP 10 PERCENT *\r\nFROM T;\r\n');
    same([row(6, 0, null, null, 'a'), row(5, null, 'T'), row(3, 4)], 'SELECT a\r\nFROM T\r\nWITH OWNERACCESS OPTION;\r\n');
    same([row(6, 0, 'one', null, '1')], 'SELECT 1 AS one;\r\n');
  });
  it('joins: several fields, nesting as Access nests, a source left alone', () => {
    same([row(6, 0, null, null, 'T.*'), row(7, 1, 'T', 'U', 'T.id = U.tid'), row(7, 1, 'T', 'U', 'T.a = U.a'), row(5, null, 'T'), row(5, null, 'U'), row(3, 8)],
      'SELECT DISTINCTROW T.*\r\nFROM T INNER JOIN U ON (T.a = U.a) AND (T.id = U.tid);\r\n');
    same([row(6, 0, null, null, 'T.a'), row(7, 1, 'T', 'U', 'T.id = U.tid'), row(7, 2, 'U', 'Third Table', 'U.tid = [Third Table].uid'), row(5, null, 'T'), row(5, null, 'U'), row(5, null, 'Third Table')],
      'SELECT T.a\r\nFROM (T INNER JOIN U ON T.id = U.tid) LEFT JOIN [Third Table] ON U.tid = [Third Table].uid;\r\n');
    // Northwind's « Order Summary »: the right join takes the joined pair as its right side
    same([row(5, null, 'Orders Status'), row(5, null, 'Orders'), row(5, null, 'Order Price Totals'), row(6, 0, null, null, 'Orders.[Order ID]'),
      row(7, 2, 'Orders', 'Order Price Totals', 'Orders.[Order ID]=[Order Price Totals].OrderID'), row(7, 3, 'Orders Status', 'Orders', '[Orders Status].[Status ID]=Orders.[Status ID]')],
    'SELECT Orders.[Order ID]\r\nFROM [Orders Status] RIGHT JOIN (Orders LEFT JOIN [Order Price Totals] ON Orders.[Order ID]=[Order Price Totals].OrderID) ON [Orders Status].[Status ID]=Orders.[Status ID];\r\n');
    same([row(6, 0, null, null, 'T.a'), row(5, null, 'Third Table'), row(7, 1, 'T', 'U', 'T.id = U.tid'), row(5, null, 'T'), row(5, null, 'U')],
      'SELECT T.a\r\nFROM [Third Table], T INNER JOIN U ON T.id = U.tid;\r\n');
    same([row(6, 0, null, null, 'x.a'), row(6, 0, 'ya', null, 'y.a'), row(7, 2, 'x', 'y', 'x.id = y.id'), row(5, null, 'T', 'x'), row(5, null, 'T', 'y')],
      'SELECT x.a, y.a AS ya\r\nFROM T AS x LEFT JOIN T AS y ON x.id = y.id;\r\n');
  });
  it('sources: a subquery, another database', () => {
    same([row(6, 0, null, null, 's.a'), row(5, null, null, 's', 'SELECT a FROM T WHERE id > 1')], 'SELECT s.a\r\nFROM (SELECT a FROM T WHERE id > 1) AS s;\r\n');
    same([row(5, null, 'T'), row(4, null, 'C:\\other.mdb'), row(3, 1)], "SELECT *\r\nFROM T IN 'C:\\other.mdb';\r\n");
    same([row(5, null, 'T'), row(4, null, null, null, 'dBASE IV;DATABASE=C:\\data;'), row(3, 1)], "SELECT *\r\nFROM T IN '' [dBASE IV;DATABASE=C:\\data;];\r\n");
    same([row(5, null, 'T'), row(4, null), row(3, 1)], 'SELECT *\r\nFROM T;\r\n'); // Access's interface writes an empty row
  });
  it('totals, parameters', () => {
    same([row(6, 0, null, null, 'a'), row(6, 0, 'n', null, 'Count(*)'), row(5, null, 'T'), row(9, 0, null, null, 'a'), row(10, null, null, null, 'Count(*)>1')],
      'SELECT a, Count(*) AS n\r\nFROM T\r\nGROUP BY a\r\nHAVING Count(*)>1;\r\n');
    same([row(2, 8, '[From Date]'), row(2, 10, '[Name]', null, null, 255), row(2, 4, 'n'), row(2, 0, 'v'), row(2, 10, 't'), row(2, 12, 'lt'), row(5, null, 'T'), row(8, null, null, null, 'd >= [From Date]'), row(3, 1)],
      'PARAMETERS [From Date] DateTime, [Name] Text ( 255 ), n Long, v Value, t Text ( 255 ), lt LongText;\r\nSELECT *\r\nFROM T\r\nWHERE d >= [From Date];\r\n');
  });
  it('crosstab', () => {
    same([row(1, 6), row(6, 0, null, null, 'Sum(q)'), row(6, 2, null, null, 'a'), row(5, null, 'T'), row(8, null, null, null, 'id > 0'), row(9, 2, null, null, 'a'),
      row(11, null, null, null, 'a'), row(9, 1, null, null, 'b'), row(6, 1, null, null, "b IN ('x','y')")],
    "TRANSFORM Sum(q)\r\nSELECT a\r\nFROM T\r\nWHERE id > 0\r\nGROUP BY a\r\nORDER BY a\r\nPIVOT b IN ('x','y');\r\n");
    same([row(1, 6), row(6, 0, 'total', null, 'Sum(q)'), row(6, 2, null, null, 'a'), row(6, 2, 'n', null, 'Count(id)'), row(5, null, 'T'), row(9, 2, null, null, 'a'), row(9, 1, null, null, 'b'), row(6, 1, null, null, 'b')],
      'TRANSFORM Sum(q) AS total\r\nSELECT a, Count(id) AS n\r\nFROM T\r\nGROUP BY a\r\nPIVOT b;\r\n');
  });
  it('action queries', () => {
    same([row(1, 3, 'U'), row(6, 0, null, 'tid', 'id'), row(6, 0, null, 'a', 'a'), row(5, null, 'T'), row(8, null, null, null, 'id > 3')],
      'INSERT INTO U ( tid, a )\r\nSELECT id, a\r\nFROM T\r\nWHERE id > 3;\r\n');
    same([row(1, 3, 'U'), row(6, -32768, null, 'tid', '1'), row(6, -32768, null, 'my col', "'y'")], "INSERT INTO U ( tid, [my col] )\r\nVALUES (1, 'y');\r\n");
    same([row(1, 3, 'T'), row(5, null, 'T', 't2'), row(3, 1)], 'INSERT INTO T\r\nSELECT *\r\nFROM T AS t2;\r\n');
    same([row(1, 3, 'U', 'C:other.mdb'), row(6, 0, null, 'tid', 'id'), row(5, null, 'T')], "INSERT INTO U ( tid ) IN 'C:other.mdb'\r\nSELECT id\r\nFROM T;\r\n");
    same([row(1, 4), row(5, null, 'T'), row(6, 0, null, 'a', "'z'"), row(6, 0, null, 'q', 'q+1'), row(8, null, null, null, 'id=1')], "UPDATE T SET a = 'z', q = q+1\r\nWHERE id=1;\r\n");
    same([row(1, 4), row(7, 1, 'T', 'U', 'T.id = U.tid'), row(5, null, 'T'), row(5, null, 'U'), row(6, 0, null, 'T.a', 'U.a'), row(6, 0, null, 'U.my col', 'T.b')],
      'UPDATE T INNER JOIN U ON T.id = U.tid SET T.a = U.a, U.[my col] = T.b;\r\n');
    same([row(1, 5), row(5, null, 'T'), row(8, null, null, null, 'id=1'), row(3, 1)], 'DELETE *\r\nFROM T\r\nWHERE id=1;\r\n');
    same([row(1, 5), row(6, 0, null, null, 'T.*'), row(7, 1, 'T', 'U', 'T.id = U.tid'), row(5, null, 'T'), row(5, null, 'U'), row(8, null, null, null, 'U.a = "k"')],
      'DELETE T.*\r\nFROM T INNER JOIN U ON T.id = U.tid\r\nWHERE U.a = "k";\r\n');
    same([row(6, 0, null, null, 'a'), row(1, 2, 'V', 'C:\\other.mdb'), row(5, null, 'T')], "SELECT a INTO V IN 'C:\\other.mdb'\r\nFROM T;\r\n");
  });
  it('names stored with their brackets (the query designer) or without (DAO) give the same text, never a doubled bracket', () => {
    for (const target of ['BT.[AO nb]', 'BT.AO nb', '[BT].[AO nb]']) {
      expect(savedQuerySql([row(1, 4), row(5, null, 'BT'), row(6, 0, null, target, '0')])).toBe('UPDATE [BT] SET [BT].[AO nb] = 0;\r\n');
    }
    expect(savedQuerySql([row(1, 3, 'BT'), row(6, 0, null, '[AO nb]', 'x'), row(6, 0, null, 'Café', 'y'), row(5, null, 'P')])).toContain('INSERT INTO [BT] ( [AO nb], [Café] )');
  });
  it('a delete without any column is `DELETE *`, an append of a row without a source is a VALUES row', () => {
    expect(savedQuerySql([row(1, 5), row(5, null, 'Plain'), row(8, null, null, null, 'A = 1')])).toBe('DELETE *\r\nFROM [Plain]\r\nWHERE A = 1;\r\n');
    expect(savedQuerySql([row(1, 5), row(6, 0, null, null, '[Tab A].[Vál ue]'), row(6, 0, null, null, '[Tab A].Val'), row(5, null, 'Tab A')])).toBe('DELETE [Tab A].[Vál ue], [Tab A].Val\r\nFROM [Tab A];\r\n');
    expect(savedQuerySql([row(1, 3, 'Tab A'), row(6, 0, 'Expr1', 'AO nb', '99'), row(6, 0, 'Expr2', 'Vál ue', "'vv'")])).toBe("INSERT INTO [Tab A] ( [AO nb], [Vál ue] )\r\nVALUES (99, 'vv');\r\n");
  });
  it('union, data definition, pass-through: the text Access kept', () => {
    same([row(5, null, null, 'X7YZ_____1', 'SELECT a FROM T UNION SELECT a FROM U '), row(1, 9), row(5, null, null, 'X7YZ_____2', 'SELECT b FROM T'), row(11, null, null, null, 'a'), row(3, 1)],
      'SELECT a FROM T UNION SELECT a FROM U UNION ALL SELECT b FROM T\r\nORDER BY a;\r\n');
    same([row(5, null, null, 'X7YZ_____1', 'TABLE U '), row(1, 9), row(5, null, null, 'X7YZ_____2', 'SELECT id, a, b FROM T'), row(3, 3)], 'TABLE U UNION SELECT id, a, b FROM T;\r\n');
    expect(savedQuerySql([row(1, 7, null, null, 'CREATE TABLE W (id LONG)')])).toBe('CREATE TABLE W (id LONG)');
    expect(savedQuerySql([row(1, 8, 'ODBC;DSN=x;PWD=secret;', null, 'select 1 -- raw')])).toBe('select 1 -- raw');
  });
  it('rows it does not understand give null, never a guess', () => {
    expect(savedQuerySql([])).toBeNull();
    expect(savedQuerySql([row(1, 99), row(5, null, 'T'), row(3, 1)])).toBeNull(); // an unknown kind of query
    expect(savedQuerySql([row(6, 0, null, null, 'a'), row(7, 4, 'T', 'U', 'T.id = U.tid'), row(5, null, 'T'), row(5, null, 'U')])).toBeNull(); // an unknown join
    expect(savedQuerySql([row(6, 0, null, null, 'a'), row(7, 1, 'T', 'Z', 'T.id = Z.id'), row(5, null, 'T')])).toBeNull(); // a join on a source the query does not have
    expect(savedQuerySql([row(2, 99, 'p'), row(5, null, 'T'), row(3, 1)])).toBeNull(); // an unknown parameter type
    // a table made in another kind of database: Access's own text for it is not SQL
    expect(savedQuerySql([row(6, 0, null, null, 'a'), row(1, 2, 'V', null, 'dBASE IV;DATABASE=C:\\data;'), row(5, null, 'T')])).toBeNull();
  });
});

describe('readSavedQueries', () => {
  const read = (file: string) => readSavedQueries(new MDBReader(readFileSync(join(__dirname, '../../../tests/fixtures/access', file))));
  const QTOTAUX = 'SELECT Commandes.Client, Sum(Commandes.Montant) AS SommeDeMontant, Count(Commandes.N°) AS CompteDeN°\r\nFROM Commandes\r\nGROUP BY Commandes.Client;\r\n';
  it.each(['Ventes.accdb', 'Ventes.mdb'])('%s: the saved query, not the hidden ones of the forms', (file) => {
    const queries = read(file);
    expect(queries.map((q) => [q.name, q.queryType, q.connect])).toEqual([['QTotaux', 0, '']]);
    expect(flat(queries[0]!.sql)).toBe(flat(QTOTAUX));
  });
  it('a text over the limit is not kept', () => {
    expect(readSavedQueries(new MDBReader(readFileSync(join(__dirname, '../../../tests/fixtures/access/Ventes.accdb'))), 10)[0]!.sql).toBeNull();
  });
});
