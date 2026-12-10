// An UPDATE through a join applies every pass (each child adds up), whether the tables are local, linked to one back end, or one of each (measured with DAO: 155 and 4 rows).
import { it, expect } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import { join } from 'node:path'; import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable } from '../db/schema';
import { addLinks } from '../links/store';
import { Session } from '../session';
import { f, t } from '../../shared/test-fixtures';
const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 } as never;
const cust = t('Customers', [f('ID', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Total', 'number', { numberSize: 'double' })]);
const ord = t('Orders', [f('OrderID', 'number', { numberSize: 'longInteger', primaryKey: true }), f('CID', 'number', { numberSize: 'longInteger' }), f('Amount', 'number', { numberSize: 'double' })]);
const C = 'INSERT INTO Customers VALUES (1,0),(2,0),(3,0)', O = 'INSERT INTO Orders VALUES (10,1,120),(11,1,30),(12,2,80),(13,1,5)';
it.each([['both local', 'l', 'l'], ['both linked', 'k', 'k'], ['parent linked, child local', 'k', 'l'], ['parent local, child linked', 'l', 'k']])('%s', async (name, a, b) => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bczz-')), fe = join(dir, 'fe.basecraft'), be = join(dir, 'be.basecraft');
  createBaseFile(fe, '0.0.0'); createBaseFile(be, '0.0.0');
  const d = openBaseFile(be, 'write', '0.0.0').db, l = openBaseFile(fe, 'write', '0.0.0').db;
  const A = a === 'k' ? d : l, B = b === 'k' ? d : l;
  createTable(A, cust); A.exec(C); createTable(B, ord); B.exec(O);
  const names = [...(a === 'k' ? ['Customers'] : []), ...(b === 'k' ? ['Orders'] : [])];
  if (names.length) addLinks(l, fe, 'basecraft', be, names);
  d.close(); l.close();
  const s = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' } as never);
  s.setContentEnabled(s.activeContent().fingerprint, true);
  const out: unknown[] = [];
  const want = [['INNER', 4, [155, 80, 0]], ['LEFT', 5, [310, 160, 0]]];
  for (const j of ['INNER', 'LEFT']) {
    const r = await s.runAction({ kind: 'sql', sql: `UPDATE Customers ${j} JOIN Orders ON Customers.ID = Orders.CID SET Customers.Total = Nz(Customers.Total,0) + Nz(Orders.Amount,0)` }, {}, { skipFailures: false, replaceTable: false });
    const x = new DatabaseSync(a === 'k' ? be : fe, { readOnly: true });
    out.push([j, (r as { ok: boolean }).ok ? (r as { count?: number }).count : JSON.stringify(r).slice(0, 120), x.prepare('SELECT Total FROM Customers ORDER BY ID').all().map((v) => Object.values(v)[0])]); x.close();
  }
  s.close(); fs.rmSync(dir, { recursive: true, force: true });
  expect(out, name).toEqual(want);
});

// The copied table of a run over several sources has its own key: the rowid and an INTEGER PRIMARY KEY (an AutoNumber) have one name in a row read as an object, a text key does not.
const cu = t('Cust', [f('ID', 'autoNumber', { primaryKey: true }), f('Region', 'shortText', { size: 20 })]);
const od = t('Ord', [f('OrderID', 'autoNumber', { primaryKey: true }), f('CID', 'number', { numberSize: 'longInteger' }), f('Region', 'shortText', { size: 20 })]);
const cd = t('Codes', [f('Code', 'shortText', { size: 10, primaryKey: true }), f('Label', 'shortText', { size: 20 })]);
const it2 = t('Items', [f('N', 'autoNumber', { primaryKey: true }), f('Code', 'shortText', { size: 10 }), f('Label', 'shortText', { size: 20 })]);
const rows = (d: DatabaseSync, sql: string) => d.prepare(sql).all().map((r) => Object.values(r));
it.each([['Cust local, Ord linked', 'l', 'k'], ['Cust linked, Ord local', 'k', 'l']])('the copied table has its own key (%s)', async (_n, a, b) => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bczz-')), fe = join(dir, 'fe.basecraft'), be = join(dir, 'be.basecraft');
  createBaseFile(fe, '0.0.0'); createBaseFile(be, '0.0.0');
  const d = openBaseFile(be, 'write', '0.0.0').db, l = openBaseFile(fe, 'write', '0.0.0').db;
  const at = (x: string) => (x === 'k' ? d : l);
  createTable(at(a), cu); createTable(at(a), cd); createTable(at(b), od); createTable(at(b), it2);
  at(a).exec("INSERT INTO Cust (ID, Region) VALUES (1,'North'),(2,'South'),(3,'East'); INSERT INTO Codes VALUES ('x','Ex'),('y','Why')");
  at(b).exec("INSERT INTO Ord (OrderID, CID, Region) VALUES (10,1,''),(11,1,''),(12,2,''),(13,9,''); INSERT INTO Items (N, Code, Label) VALUES (1,'x',''),(2,'y',''),(3,'x',''),(4,'z','')");
  addLinks(l, fe, 'basecraft', be, [...(a === 'k' ? ['Cust', 'Codes'] : []), ...(b === 'k' ? ['Ord', 'Items'] : [])]);
  d.close(); l.close();
  const s = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' } as never);
  s.setContentEnabled(s.activeContent().fingerprint, true);
  const o = { skipFailures: false, replaceTable: false };
  expect(await s.runAction({ kind: 'sql', sql: 'UPDATE Ord INNER JOIN Cust ON Ord.CID = Cust.ID SET Ord.Region = Cust.Region' }, {}, o)).toEqual({ ok: true, count: 3 });
  expect(await s.runAction({ kind: 'sql', sql: 'UPDATE Items INNER JOIN Codes ON Items.Code = Codes.Code SET Items.Label = Codes.Label' }, {}, o)).toEqual({ ok: true, count: 3 });
  expect(await s.runAction({ kind: 'sql', sql: "UPDATE Cust INNER JOIN Ord ON Cust.ID = Ord.CID SET Cust.Region = Cust.Region & '/' & Ord.OrderID" }, {}, o)).toEqual({ ok: true, count: 3 });
  s.close();
  const rd = (x: string, sql: string) => { const db = new DatabaseSync(x === 'k' ? be : fe, { readOnly: true }); try { return rows(db, sql); } finally { db.close(); } };
  expect(rd(b, 'SELECT Region FROM Ord ORDER BY OrderID')).toEqual([['North'], ['North'], ['South'], ['']]);
  expect(rd(b, 'SELECT Label FROM Items ORDER BY N')).toEqual([['Ex'], ['Why'], ['Ex'], ['']]);
  expect(rd(a, 'SELECT Region FROM Cust ORDER BY ID')).toEqual([['North/10/11'], ['South/12'], ['East']]);
  fs.rmSync(dir, { recursive: true, force: true });
});

// One UPDATE that writes two tables of two files is refused whole (two connections cannot read every value before writing): nothing is written, in either file.
it.each([['parent linked, child local', 'k', 'l'], ['parent local, child linked', 'l', 'k']])('a write to two files is refused, nothing written (%s)', async (_n, a, b) => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bczz-')), fe = join(dir, 'fe.basecraft'), be = join(dir, 'be.basecraft');
  createBaseFile(fe, '0.0.0'); createBaseFile(be, '0.0.0');
  const d = openBaseFile(be, 'write', '0.0.0').db, l = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(a === 'k' ? d : l, cust); (a === 'k' ? d : l).exec(C); createTable(b === 'k' ? d : l, ord); (b === 'k' ? d : l).exec(O);
  addLinks(l, fe, 'basecraft', be, [...(a === 'k' ? ['Customers'] : []), ...(b === 'k' ? ['Orders'] : [])]);
  d.close(); l.close();
  const s = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' } as never);
  s.setContentEnabled(s.activeContent().fingerprint, true);
  const r = await s.runAction({ kind: 'sql', sql: 'UPDATE Customers INNER JOIN Orders ON Customers.ID = Orders.CID SET Customers.Total = 1, Orders.Amount = Orders.Amount * 10' }, {}, { skipFailures: false, replaceTable: false }).catch((e: Error) => ({ ok: false, error: String(e.message) }));
  s.close();
  expect(JSON.stringify(r)).toContain('serverNotSupported|updateTwoFiles');
  const rd = (x: string, sql: string) => { const db = new DatabaseSync(x === 'k' ? be : fe, { readOnly: true }); try { return rows(db, sql); } finally { db.close(); } };
  expect(rd(a, 'SELECT Total FROM Customers ORDER BY ID')).toEqual([[0], [0], [0]]);
  expect(rd(b, 'SELECT Amount FROM Orders ORDER BY OrderID')).toEqual([[120], [30], [80], [5]]);
  fs.rmSync(dir, { recursive: true, force: true });
});
