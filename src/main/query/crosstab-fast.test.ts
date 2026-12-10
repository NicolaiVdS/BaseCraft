// The fast form of a crosstab (an inner SELECT computes the pivot and the arguments once per row) must give what the plain form gives, column names included:
// every crosstab here runs both ways on the same data and the answers are compared. A shape that cannot take the fast form keeps the plain one (`FAST` counts the others).
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { crosstabFast } from '../../shared/query/crosstab';
import { f, t } from '../../shared/test-fixtures';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { createTable } from '../db/schema';
import { expandCrosstab } from './crosstab';
import { compile, pageQuerySource, resolve } from './source';

const info = localeInfo('fr-FR');
const ctx = { info, writeSeq: () => 0, now: () => new Date(2026, 5, 15) };
function base(rows: number): DatabaseSync {
  const db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl);
  createTable(db, t('Clients', [f('N', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Ville', 'shortText')]));
  createTable(db, t('Orders', [f('Id', 'autoNumber', { primaryKey: true }), f('Client', 'number', { numberSize: 'longInteger' }), f('Cat', 'shortText'), f('Prix', 'currency'), f('Qte', 'number', { numberSize: 'double' }), f('Le', 'dateTime'), f('Ok', 'yesNo')]));
  db.exec('BEGIN');
  const c = db.prepare('INSERT INTO Clients VALUES (?, ?)');
  for (let i = 0; i < 20; i++) c.run(i, i % 5 === 4 ? null : `Ville${i % 6}`);
  const o = db.prepare('INSERT INTO Orders (Client, Cat, Prix, Qte, Le, Ok) VALUES (?, ?, ?, ?, ?, ?)');
  const cats = ['Café', 'cafe', 'CAFÉ', 'Thé', null, 'Ecole', 'école'];
  for (let i = 0; i < rows; i++) o.run(i % 20, cats[i % 7] ?? null, i % 11 === 0 ? null : ((i * 37) % 1000) / 100, i % 13 === 0 ? null : i % 9, `${2024 + (i % 3)}-0${1 + (i % 9)}-1${i % 10} 00:00:00`, i % 2);
  db.exec('COMMIT');
  return db;
}

const AGGS = ['Sum(Prix)', 'Avg(Prix)', 'Count(Qte)', 'Count(*)', 'Min(Le)', 'Max(Qte)', 'First(Prix)', 'Last(Prix)', 'StDev(Qte)', 'Sum(Prix * Qte)', 'Sum(IIf(Ok, Prix, 0))'];
const PIVOTS = ['Year(Le)', 'Cat', 'Ok', "Format(Le, 'mm')", 'IIf(Qte > 5, "big", "small")', 'Month(Le) Mod 4'];
const FROM = 'FROM Clients INNER JOIN Orders ON Clients.N = Orders.Client';
const queries: { sql: string; params?: Record<string, unknown> }[] = [];
AGGS.forEach((a, i) => queries.push({ sql: `TRANSFORM ${a} SELECT Clients.Ville ${FROM} GROUP BY Clients.Ville PIVOT ${PIVOTS[i % PIVOTS.length]}` }));
PIVOTS.forEach((p) => queries.push({ sql: `TRANSFORM Sum(Orders.Prix) AS S SELECT Clients.Ville, Count(Orders.Prix) AS Total ${FROM} GROUP BY Clients.Ville PIVOT ${p}` }));
PIVOTS.forEach((p) => queries.push({ sql: `TRANSFORM Count(Orders.Id) SELECT Clients.Ville, Orders.Ok ${FROM} WHERE Orders.Prix > 3 GROUP BY Clients.Ville, Orders.Ok PIVOT ${p}` }));
queries.push(
  { sql: `TRANSFORM Sum(Prix) SELECT Clients.Ville ${FROM} GROUP BY Clients.Ville PIVOT Year(Le) IN (2024, 2025, 2027)` },
  { sql: `TRANSFORM Count(Prix) SELECT Clients.Ville ${FROM} GROUP BY Clients.Ville PIVOT Ok IN (True, False, Null)` },
  { sql: `TRANSFORM Sum(Prix) SELECT Clients.Ville ${FROM} GROUP BY Clients.Ville HAVING Count(*) > 2 PIVOT Year(Le)` },
  { sql: `TRANSFORM Sum(Prix) SELECT Clients.Ville ${FROM} GROUP BY Clients.Ville ORDER BY Clients.Ville DESC PIVOT Year(Le)` },
  { sql: `PARAMETERS p Currency; TRANSFORM Sum(Prix) SELECT Clients.Ville ${FROM} WHERE Prix > [p] GROUP BY Clients.Ville PIVOT Year(Le)`, params: { p: 5 } },
  { sql: `TRANSFORM Sum(Prix) AS S SELECT Clients.Ville AS V ${FROM} GROUP BY Clients.Ville PIVOT Cat` },
  { sql: `TRANSFORM Sum(Prix) SELECT UCase(Clients.Ville) AS V ${FROM} GROUP BY UCase(Clients.Ville) PIVOT Year(Le)` },
  { sql: 'TRANSFORM Sum(Prix) SELECT Client FROM Orders GROUP BY Client PIVOT Year(Le)' },
  { sql: 'TRANSFORM Sum(Prix) SELECT Client, Format(Le, "yyyy") AS Y FROM Orders GROUP BY Client, Format(Le, "yyyy") PIVOT Cat' },
  { sql: `TRANSFORM Sum(Prix) + 1 SELECT Clients.Ville ${FROM} GROUP BY Clients.Ville PIVOT Year(Le)` },
  { sql: `TRANSFORM Max(Prix) - Min(Prix) SELECT Clients.Ville ${FROM} GROUP BY Clients.Ville PIVOT Year(Le)` },
);

describe('the fast form of a crosstab answers as the plain one', () => {
  const db = base(3000);
  const run = (q: (typeof queries)[number], fast: boolean) => {
    crosstabFast.on = fast;
    try {
      const r = pageQuerySource(db, { kind: 'sql', sql: q.sql }, { offset: 0, limit: 500, ...(q.params && { params: q.params as never }) }, ctx);
      const sql = compile(expandCrosstab(db, resolve(db, { kind: 'sql', sql: q.sql }), (q.params ?? {}) as never, info), (q.params ?? {}) as never, info).sql;
      if (process.env.SHOW) console.log(sql);
      return { rows: r.rows, total: r.total, columns: (r as { columns?: string[] }).columns, fastUsed: /FROM \(SELECT/.test(sql) };
    } finally { crosstabFast.on = true; }
  };
  let used = 0;
  it.each(queries.map((q, i) => [i, q.sql, q] as const))('%i %s', (_i, _s, q) => {
    const a = run(q, false), b = run(q, true);
    expect(b.rows).toEqual(a.rows);
    expect(b.total).toBe(a.total);
    expect(b.columns).toEqual(a.columns);
    if (b.fastUsed) used++;
  });
  it('most shapes take the fast form', () => { expect(used).toBeGreaterThan(queries.length * 0.7); });
});
