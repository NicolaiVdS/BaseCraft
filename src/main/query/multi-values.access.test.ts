// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: the queries of docs/superpowers/specs/2026-12-07-access-field-types-design.md section 5
// ("Queries") are put to the engine itself (DAO alone, no Access window) on a file made for the purpose, and to BaseCraft on the same file imported; the answers must be the same.
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { importAccess } from '../import/access-import';
import { readFileStructure } from '../import/access-file-structure';
import { openAccess } from '../links/access';
import { describeQuerySource, pageQuerySource, resolve } from './source';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bcmq-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const helpers = join(__dirname, '../../../tests/helpers');
const ps = (file: string, ...args: string[]) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(helpers, file), ...args], { encoding: 'utf8', windowsHide: true });

interface Answer { sql: string; error: string | null; updatable: boolean; fields: { name: string; multi: boolean }[]; rows: (string | string[] | null)[][] }

/** Queries both sides answer alike. */
const SAME = [
  'SELECT A.Id FROM Emp AS A INNER JOIN Emp AS B ON A.Skills.Value = B.Skills.Value',
  'SELECT A.Id, B.Id FROM Emp AS A INNER JOIN Emp AS B ON A.Skills.Value = B.Skills.Value',
  'SELECT Count(*) AS N FROM Emp AS A INNER JOIN Emp AS B ON A.Skills.Value = B.Skills.Value',
  'SELECT A.Id, Count(*) AS N FROM Emp AS A INNER JOIN Emp AS B ON A.Skills.Value = B.Skills.Value GROUP BY A.Id',
  'SELECT A.Id, A.Skills.Value FROM Emp AS A INNER JOIN Emp AS B ON A.Skills.Value = B.Skills.Value',
  'SELECT A.Id, B.Id FROM Emp AS A LEFT JOIN Emp AS B ON A.Skills.Value = B.Skills.Value',
  "SELECT Orders.ClientNum, Count(*) AS N, Sum(Amount) AS S FROM Orders INNER JOIN Clients ON Orders.ClientNum = Clients.Num WHERE Clients.Couleurs.Value IN ('a','b') GROUP BY Orders.ClientNum",
  'SELECT Sum(O.Amount) AS S, Count(*) AS N FROM Clients AS C INNER JOIN Orders AS O ON C.Num = O.ClientNum WHERE C.Couleurs.Value Is Not Null',
  "SELECT Orders.Amount FROM Clients INNER JOIN Orders ON Clients.Num = Orders.ClientNum WHERE Couleurs.Value IN ('b','d')",
  "SELECT 1 AS One FROM Orders INNER JOIN Clients ON Clients.Num = Orders.ClientNum WHERE Couleurs.Value IN ('b','d')",
  "SELECT Nom, (SELECT Count(*) FROM Orders WHERE ClientNum = Clients.Num AND Clients.Couleurs.Value = 'e') AS N FROM Clients",
  "SELECT Nom FROM Clients WHERE (SELECT Count(*) FROM Orders WHERE Clients.Couleurs.Value = 'b') > 0",
  'TRANSFORM Count(Num) SELECT Nom FROM Clients GROUP BY Nom PIVOT Couleurs.Value',
  'TRANSFORM Sum(Num) SELECT Nom FROM Clients GROUP BY Nom PIVOT Couleurs.Value',
  'TRANSFORM Avg(Num) SELECT Nom FROM Clients GROUP BY Nom PIVOT Couleurs.Value',
  'TRANSFORM First(Num) SELECT Nom FROM Clients GROUP BY Nom PIVOT Couleurs.Value',
  'TRANSFORM Max(Num) SELECT Nom FROM Clients GROUP BY Nom PIVOT Couleurs.Value',
  "TRANSFORM Sum(Num) SELECT Nom FROM Clients WHERE Couleurs.Value IN ('a','e') GROUP BY Nom PIVOT Couleurs.Value",
  "TRANSFORM Count(Num) SELECT Nom FROM Clients WHERE Couleurs.Value <> 'a' GROUP BY Nom PIVOT Couleurs.Value",
  'TRANSFORM Sum(Num) SELECT Nom, Count(Num) AS Total FROM Clients GROUP BY Nom PIVOT Couleurs.Value',
  'SELECT First(Couleurs.Value) AS F, Last(Couleurs.Value) AS L FROM Clients',
  'SELECT Nom, First(Couleurs.Value) AS F, Last(Couleurs.Value) AS L FROM Clients GROUP BY Nom',
  'SELECT First(Couleurs) AS F FROM Clients',
  'SELECT Last(Couleurs) AS F FROM Clients',
  'SELECT Nom, First(Couleurs) AS F, Last(Couleurs) AS L FROM Clients GROUP BY Nom',
  'SELECT Sum(Num) AS S, Max(Couleurs.Value) AS M FROM Clients',
  "SELECT Nom, Count(*) AS N FROM Clients GROUP BY Nom HAVING Max(Couleurs.Value) = 'e'",
  "SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c','e') GROUP BY Nom HAVING Count(*) > 0",
  "SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c','e') GROUP BY Nom",
  "SELECT Count(*) AS N FROM Clients WHERE Couleurs.Value <> 'a'",
  "SELECT Sum(Num) AS N FROM Clients WHERE Couleurs.Value <> 'a'",
  "SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value Not In ('a') GROUP BY Nom",
  "SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value Not Like 'a*' GROUP BY Nom",
  "SELECT Nom, Max(Num) AS N FROM Clients WHERE Couleurs.Value = 'a' AND Couleurs.Value = 'c' GROUP BY Nom",
  "SELECT Sum(Num) AS N, Max(Nom) AS M FROM Clients WHERE Couleurs.Value = 'a' AND Couleurs.Value = 'c'",
  "SELECT Count(*) AS N FROM Clients WHERE Couleurs.Value = 'a' AND Couleurs.Value = 'c'",
  "SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value = 'a' AND Couleurs.Value IN ('c','e') GROUP BY Nom",
  "SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c') AND Couleurs.Value IN ('a','e') GROUP BY Nom",
  "SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN ('a','c') AND NOT Couleurs.Value = 'e' GROUP BY Nom",
  "SELECT Sum(Num) AS N FROM Clients WHERE Couleurs.Value = 'a' OR Couleurs.Value = 'e'",
  'SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IS NOT NULL GROUP BY Nom HAVING Count(*) > 0',
  'SELECT Nom, Count(*) AS N, Count(Couleurs.Value) AS V FROM Clients GROUP BY Nom',
  'SELECT Sum(Num) AS S, Count(Couleurs.Value) AS V FROM Clients',
  'SELECT Nom, Min(Couleurs.Value) AS M, Sum(Num) AS S FROM Clients GROUP BY Nom',
  "SELECT Nom, Count(*) AS C, Max(Couleurs.Value) AS M FROM Clients WHERE Couleurs.Value IN ('a','c','e') GROUP BY Nom",
  "SELECT Nom FROM Clients WHERE EXISTS (SELECT 1 FROM Orders WHERE ClientNum = Clients.Num AND Clients.Couleurs.Value = 'a')",
  'SELECT Items.Ref FROM Items INNER JOIN Colors ON Items.Tags.Value = Colors.ColorId',
  'SELECT Colors.ColorName FROM Colors INNER JOIN Items ON Colors.ColorId = Items.Tags.Value',
  'SELECT Items.Ref, Colors.ColorName FROM Items LEFT JOIN Colors ON Items.Tags.Value = Colors.ColorId',
  'SELECT Items.Ref FROM Items INNER JOIN Colors ON Items.Tags.Value <> Colors.ColorId',
  'SELECT 1 AS One FROM Items INNER JOIN Colors ON Items.Tags.Value = Colors.ColorId',
  "SELECT 1 AS One FROM Clients WHERE Couleurs.Value IN ('a','b')",
  "TRANSFORM Count(Num) SELECT Nom FROM Clients WHERE Couleurs.Value <> 'a' GROUP BY Nom PIVOT Nom",
  'SELECT * FROM Clients',
  'SELECT Nom, Couleurs FROM Clients',
  'SELECT Couleurs FROM Clients',
  'SELECT Couleurs AS K, Nom FROM Clients',
  'SELECT C.Couleurs FROM Clients AS C',
  'SELECT Q.Couleurs FROM (SELECT Nom, Couleurs FROM Clients) AS Q',
  'SELECT Ref, Tags, Poids FROM Items',
  'SELECT Nom, Couleurs.Value FROM Clients',
  'SELECT Nom, Clients.Couleurs.Value AS V FROM Clients',
  'SELECT Clients.*, Couleurs.Value FROM Clients',
  'SELECT Nom, Couleurs FROM Clients WHERE Couleurs.Value = \'a\'',
  'SELECT Nom, Couleurs FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\')',
  'SELECT DISTINCT Nom FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\')',
  'SELECT Nom, Couleurs.Value FROM Clients WHERE Couleurs.Value <> \'a\'',
  'SELECT Nom FROM Clients WHERE Couleurs.Value Is Null',
  'SELECT Nom, Couleurs.Value FROM Clients ORDER BY Couleurs.Value',
  'SELECT Couleurs.Value, Count(*) AS N FROM Clients GROUP BY Couleurs.Value',
  'SELECT Count(Couleurs) AS N FROM Clients',
  'SELECT Count(Couleurs.Value) AS N FROM Clients',
  'SELECT Max(Couleurs) AS M FROM Clients',
  'SELECT C.Couleurs, C.Couleurs.Value FROM Clients AS C',
  'SELECT Ref, Tags, Tags.Value FROM Items',
  'SELECT Items.Ref, Colors.ColorName FROM Items INNER JOIN Colors ON Items.Tags.Value = Colors.ColorId',
  'SELECT Nom FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\')',
  'SELECT Num, Nom FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\')',
  'SELECT * FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\',\'e\')',
  'SELECT Nom, Couleurs.Value FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\')',
  'SELECT Count(*) AS N FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\')',
  'SELECT Nom FROM Clients WHERE Couleurs.Value = \'a\' AND Couleurs.Value = \'c\'',
  'SELECT Nom FROM Clients WHERE NOT Couleurs.Value = \'a\'',
  'SELECT Nom, Len(Couleurs.Value) AS L FROM Clients',
  'SELECT Nom & \'-\' & Couleurs.Value AS X FROM Clients',
  'SELECT Count(Couleurs.Value) AS N FROM Clients',
  'SELECT Nom FROM Clients WHERE Couleurs.Value <> \'a\'',
  'SELECT Nom FROM Clients WHERE Couleurs.Value = \'a\' OR Nom = \'one\'',
  'SELECT Nom FROM Clients WHERE Couleurs.Value Is Not Null',
  'SELECT Nom FROM Clients WHERE NOT Couleurs.Value Is Null',
  'SELECT Nom FROM Clients WHERE Couleurs.Value LIKE \'a*\' OR Couleurs.Value = \'b\'',
  'SELECT Nom FROM Clients WHERE Len(Couleurs.Value) = 1 AND Couleurs.Value > \'c\'',
  'SELECT Nom FROM Clients WHERE Couleurs.Value BETWEEN \'b\' AND \'c\'',
  'SELECT Nom, Couleurs.Value, Couleurs.Value AS W FROM Clients',
  'SELECT Nom, Couleurs.Value FROM Clients WHERE Couleurs.Value = \'a\' OR Couleurs.Value = \'c\'',
  'SELECT Ref, Tags.Value, Poids.Value FROM Items',
  'SELECT Ref, Tags, Poids, Tags.Value FROM Items',
  'SELECT Ref FROM Items WHERE Tags.Value = 1 AND Poids.Value = 15',
  'SELECT Nom, Count(*) AS N FROM Clients WHERE Couleurs.Value IN (\'a\',\'c\') GROUP BY Nom',
  "SELECT Nom FROM Clients WHERE Nom NOT IN ('one') AND Couleurs.Value NOT IN ('a')",
  "SELECT Nom FROM Clients WHERE Couleurs.Value NOT LIKE 'a*'",
  "SELECT Nom FROM Clients WHERE Couleurs.Value NOT BETWEEN 'a' AND 'b'",
  "SELECT Nom FROM Clients WHERE NOT (Couleurs.Value = 'a' OR Couleurs.Value = 'b')",
  "SELECT Nom FROM Clients WHERE (Couleurs.Value = 'a') = False",
  "SELECT Nom FROM Clients WHERE IIf(Couleurs.Value = 'a', True, False)",
  "SELECT Nom FROM Clients WHERE Couleurs.Value & Couleurs.Value = 'aa'",
  "SELECT Nom FROM Clients WHERE Couleurs.Value <> 'a' AND Couleurs.Value <> 'b'",
  "SELECT Nom, Couleurs.Value FROM Clients WHERE Nom = 'four' AND Couleurs.Value <> 'a'",
  'SELECT Nom FROM Clients WHERE Couleurs.Value = Nom',
  'SELECT Nom FROM Clients WHERE Num IN (SELECT Num FROM Clients WHERE Couleurs.Value = \'a\')',
  'SELECT A, B, Vals, Vals.Value FROM Pair',
  'SELECT Nom FROM Clients WHERE Nom IN (SELECT Nom FROM Clients AS K WHERE K.Couleurs.Value = \'e\')',
  'SELECT Nom, Couleurs.Value FROM Clients WHERE Nom = \'one\' ORDER BY Couleurs.Value DESC',
  'SELECT Nom, IIf(Couleurs.Value = \'a\', 1, 0) AS X FROM Clients',
];
/** What the engine refuses: BaseCraft refuses it too. */
const REFUSED = [
  'SELECT Nom, Couleurs FROM Clients WHERE Couleurs = \'a\'',
  'SELECT Nom, Couleurs FROM Clients WHERE Couleurs = \'a; c; e\'',
  'SELECT Nom FROM Clients WHERE Couleurs Is Null',
  'SELECT Nom FROM Clients WHERE Couleurs LIKE \'a*\'',
  'SELECT Nom, Couleurs FROM Clients ORDER BY Couleurs',
  'SELECT Couleurs, Count(*) AS N FROM Clients GROUP BY Couleurs',
  'SELECT DISTINCT Couleurs FROM Clients',
  'SELECT Nom & Couleurs AS X FROM Clients',
  'SELECT Len(Couleurs) AS X FROM Clients',
  'SELECT Nom, Couleurs FROM Clients UNION ALL SELECT Nom, Couleurs FROM Clients',
  'SELECT Nom FROM Clients ORDER BY Couleurs.Value',
  'SELECT Nom, Couleurs FROM Clients WHERE Nom = Couleurs',
];
/** Where BaseCraft does not answer as the engine: the engine's answer and BaseCraft's, both pinned (the report says why). */
const DIFFERENT: { sql: string; why: string }[] = [
  { sql: 'SELECT Nom, Couleurs.Value FROM Clients WHERE Couleurs.Value = \'a\' AND Couleurs.Value = \'c\'', why: 'two comparisons of one value that the select list also shows: the engine asks the record for both and shows the rows of either, a row here is one value' },
];

/** A cell as text, the values of a multivalued one sorted (the engine and SQLite order the values of a record alike only when sorted). */
const cell = (v: unknown): string => (v === null || v === undefined ? '∅' : Array.isArray(v) ? [...v].map(String).sort().join('; ') : String(v));
const lines = (rows: unknown[][]) => rows.map((r) => r.map(cell).join('|')).sort();

describe.skipIf(!installed)('queries on a multivalued field: the answers of the Access engine (BASECRAFT_ACCESS_TESTS=1)', () => {
  it('the same answers, and the same refusals', async () => {
    const file = join(tmp, 'mvq.accdb');
    const made = ps('make-multivalue-accdb.ps1', '-Path', file);
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    const all = [...SAME, ...REFUSED, ...DIFFERENT.map((d) => d.sql)];
    fs.writeFileSync(join(tmp, 'q.json'), JSON.stringify(all));
    const ran = ps('query-accdb.ps1', '-Path', file, '-Queries', join(tmp, 'q.json'), '-Out', join(tmp, 'a.json'));
    expect(ran.stdout.trim(), ran.stderr).toBe('ok');
    const engine = new Map((JSON.parse(fs.readFileSync(join(tmp, 'a.json'), 'utf8')) as Answer[]).map((a) => [a.sql, a]));

    const r = openAccess(file);
    const front = new DatabaseSync(':memory:');
    registerFunctions(front); for (const ddl of SYSTEM_DDL) front.exec(ddl);
    const structure = { tables: readFileStructure(r, fs.readFileSync(file), undefined)! };
    const res = await importAccess({ front, r, jet3: false, source: 'mvq.accdb', tables: ['Colors', 'Clients', 'Items', 'Pair', 'Orders', 'Emp'].map((t) => ({ remote: t, name: t })), linked: [], info: localeInfo('en-US'),
      tick: async () => {}, stopped: () => false, structure: structure as never });
    expect(res.ok).toBe(true);
    const info = localeInfo('en-US');
    const ctx = { info, writeSeq: () => 0 };
    const mine = (sql: string) => {
      const ref = { kind: 'sql' as const, sql };
      const d = describeQuerySource(front, ref, info);
      const p = pageQuerySource(front, ref, { offset: 0, limit: 1000 }, ctx);
      return { fields: d.fields.map((f) => f.name), updatable: d.updatable, rows: lines(p.rows) };
    };
    const diffs: string[] = [];
    for (const sql of SAME) {
      const a = engine.get(sql)!;
      expect(a.error, sql).toBeNull();
      const m = mine(sql);
      // (a join on a `.Value` makes the engine name every column as it was written, Items.Ref: only the rows are compared there)
      const named = / JOIN .*\.Value/.test(sql) ? m.fields.map((n) => n) : a.fields.map((f) => f.name);
      expect({ sql, fields: m.fields, rows: m.rows }, sql).toEqual({ sql, fields: named, rows: lines(a.rows) });
      if (m.updatable !== a.updatable) diffs.push(`${sql}: updatable ${a.updatable} in the engine, ${m.updatable} here`);
    }
    for (const sql of REFUSED) {
      expect(engine.get(sql)!.error, sql).not.toBeNull();
      expect(() => resolve(front, { kind: 'sql', sql }), sql).toThrow(/^bc:queryBind\|multi/);
    }
    for (const d of DIFFERENT) {
      const a = engine.get(d.sql)!, m = mine(d.sql);
      expect(lines(a.rows), d.why).not.toEqual(m.rows);
    }
    // what is said, not asserted: the queries whose read-only state differs
    fs.writeFileSync(join(tmp, 'diffs.txt'), diffs.join('\n'));
    if (process.env.BASECRAFT_MVQ_REPORT) fs.writeFileSync(process.env.BASECRAFT_MVQ_REPORT, diffs.join('\n'));
  }, 240_000);
});
