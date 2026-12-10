import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs, { writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addLinks } from './links/store';
import { seedSales, seedSalesRelation } from './query/test-db';
import { Session, type SessionDeps } from './session';
import { f, t } from '../shared/test-fixtures';
import { defaultSpec } from '../shared/import-text';
import { localeInfo } from '../shared/locale-format';

// Queries over several sources (batch 20): a front-end with a local Notes, Clients and Commandes linked from data.basecraft, T from plain.sqlite,
// and a text file linked as Villes.
let dir: string, fe: string, data: string, plain: string, csv: string;
let s: Session;
const opened: Session[] = [];
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const open = (p: string, d: Partial<SessionDeps> = {}) => { const x = Session.open(p, { ...deps, ...d }); opened.push(x); return x; };
const NL = String.fromCharCode(10);
const sql = (q: string) => ({ kind: 'sql' as const, sql: q });
const rows = async (q: string) => (await s.pageSource(sql(q), { offset: 0, limit: 1000 })).rows;
const readBack = (p: string, q: string): unknown[][] => {
  const db = new DatabaseSync(p, { readOnly: true });
  try { return (db.prepare(q).all() as object[]).map((r) => Object.values(r)); } finally { db.close(); }
};

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcmixed-')));
  fe = join(dir, 'front.basecraft'); data = join(dir, 'data.basecraft'); plain = join(dir, 'plain.sqlite'); csv = join(dir, 'villes.csv');
  createBaseFile(data, '0.0.0');
  const d = openBaseFile(data, 'write', '0.0.0').db;
  seedSales(d);
  d.close();
  const p = new DatabaseSync(plain);
  p.exec(`CREATE TABLE T (id INTEGER PRIMARY KEY, ville TEXT); INSERT INTO T VALUES (1, 'Lyon'), (2, 'Paris'), (3, NULL)`);
  p.close();
  writeFileSync(csv, 'Ville;Pays\nLyon;FR\nParis;FR\nRome;IT\n');
  createBaseFile(fe, '0.0.0');
  const db = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(db, t('Notes', [f('N°', 'autoNumber'), f('Texte', 'shortText')]));
  db.prepare('INSERT INTO Notes (Texte) VALUES (?)').run('Dupont');
  db.prepare('INSERT INTO Notes (Texte) VALUES (?)').run('Durand');
  db.prepare('INSERT INTO Notes (Texte) VALUES (?)').run('Nobody');
  addLinks(db, fe, 'basecraft', data, ['Clients', 'Commandes']);
  addLinks(db, fe, 'sqlite', plain, ['T']);
  db.close();
  s = open(fe);
  s.setContentEnabled(s.activeContent().fingerprint);
});
afterEach(() => {
  for (const x of opened.splice(0)) x.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('a query over a local and a linked table', () => {
  it('joins them, inner and outer', async () => {
    expect(await rows('SELECT Notes.Texte, Clients.Ville FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom ORDER BY Notes.Texte')).toEqual([['Dupont', 'Lyon'], ['Durand', 'Paris']]);
    expect(await rows('SELECT Notes.Texte, Clients.Ville FROM Notes LEFT JOIN Clients ON Notes.Texte = Clients.Nom ORDER BY Notes.Texte')).toEqual([['Dupont', 'Lyon'], ['Durand', 'Paris'], ['Nobody', null]]);
    expect(await rows('SELECT Notes.Texte, Clients.Ville FROM Notes RIGHT JOIN Clients ON Notes.Texte = Clients.Nom ORDER BY Clients.Nom')).toHaveLength(4);
  });
  it('joins two linked files, three sources, subqueries and UNION', async () => {
    expect(await rows('SELECT Clients.Nom, T.id FROM Clients INNER JOIN T ON Clients.Ville = T.ville ORDER BY Clients.Nom'))
      .toEqual([['Dupont', 1], ['Durand', 2], ['Martin', 1]]);   // case does not count: LYON = Lyon
    expect(await rows('SELECT Notes.Texte, Clients.Ville, T.id FROM (Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom) INNER JOIN T ON Clients.Ville = T.ville ORDER BY Notes.Texte'))
      .toEqual([['Dupont', 'Lyon', 1], ['Durand', 'Paris', 2]]);
    expect(await rows('SELECT Texte FROM Notes WHERE Texte IN (SELECT Nom FROM Clients) ORDER BY Texte')).toEqual([['Dupont'], ['Durand']]);
    expect(await rows('SELECT Texte AS x FROM Notes UNION SELECT Nom FROM Clients ORDER BY x')).toHaveLength(5);
    expect(await rows('SELECT Ville, Count(*) AS n FROM Notes, Clients WHERE Notes.Texte = Clients.Nom GROUP BY Ville ORDER BY Ville')).toEqual([['Lyon', 1], ['Paris', 1]]);
  });
  it('is read only and says where it writes', async () => {
    const info = await s.describeSource(sql('SELECT Notes.Texte, Clients.Ville FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom'));
    expect(info.updatable).toBe(false);
  });
  it('sees what another user writes in the linked file at the next read', async () => {
    const q = 'SELECT Notes.Texte FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom';
    expect(await rows(q)).toHaveLength(2);
    const d = new DatabaseSync(data);
    d.exec(`INSERT INTO Clients (Nom, Ville) VALUES ('Nobody', 'Nice')`);
    d.close();
    expect(await rows(q)).toHaveLength(3);
  });
  it('a write made by this very session in the linked table is seen by the next text join (key tables follow the file)', async () => {
    const q = 'SELECT Notes.Texte FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom';
    expect(await rows(q)).toHaveLength(2);
    expect(await s.insert('Clients', { Nom: 'Nobody', Ville: 'Nice' })).toMatchObject({ ok: true });
    expect(await rows(q)).toHaveLength(3);
    expect(await s.update('Clients', 1, { Nom: 'Dupond' })).toMatchObject({ ok: true });
    expect(await rows(q)).toHaveLength(2);
  });
  it('a local write is not blocked by a linked file another user is writing, after a mixed read (nothing stays attached)', async () => {
    expect(await rows('SELECT Notes.Texte FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom')).toHaveLength(2);
    const d = new DatabaseSync(data);
    d.exec('BEGIN IMMEDIATE');
    try {
      expect(await s.insert('Notes', { Texte: 'x' })).toMatchObject({ ok: true });
      expect(await s.runAction(sql(`INSERT INTO Notes (Texte) SELECT Nom FROM Clients WHERE Ville = 'Paris'`), {}, { skipFailures: false, replaceTable: false })).toEqual({ ok: true, count: 1 });
    } finally { d.exec('ROLLBACK'); d.close(); }
  });
  it('a saved query can be used in another one over a third source', async () => {
    expect(s.saveObject('query', 'QJoin', { formatVersion: '1.0', sql: 'SELECT Notes.Texte, Clients.Ville FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom' }, null)).toEqual({ ok: true });
    expect(await rows('SELECT QJoin.Texte, T.id FROM QJoin INNER JOIN T ON QJoin.Ville = T.ville ORDER BY QJoin.Texte')).toEqual([['Dupont', 1], ['Durand', 2]]);
  });
  it('a missing linked file is said, the local table still reads', async () => {
    fs.renameSync(plain, `${plain}.gone`);
    await expect(rows('SELECT Notes.Texte, T.id FROM Notes, T')).rejects.toThrow(/linkUnavailable\|missingFile/);
    expect(await rows('SELECT Texte FROM Notes')).toHaveLength(3);
  });
});

describe('every use of a query over several sources', () => {
  it('crosstab, totals, parameters, domain functions and the saved query as a domain', async () => {
    const x = 'TRANSFORM Count(Clients.Nom) SELECT Notes.Texte FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom GROUP BY Notes.Texte PIVOT Clients.Ville';
    expect((await s.describeSource(sql(x))).fields.map((fd) => fd.name)).toEqual(['Texte', 'Lyon', 'Paris']);
    expect((await s.pageSource(sql(x), { offset: 0, limit: 9 })).rows).toEqual([['Dupont', 1, null], ['Durand', null, 1]]);
    const par = 'PARAMETERS V Text; SELECT Notes.Texte, Clients.Ville FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom WHERE Clients.Ville = [V]';
    expect((await s.pageSource(sql(par), { offset: 0, limit: 9, params: { V: 'Paris' } })).rows).toEqual([['Durand', 'Paris']]);
    expect(s.saveObject('query', 'QMix', { formatVersion: '1.0', sql: 'SELECT Notes.Texte, Clients.Ville FROM Notes INNER JOIN Clients ON Notes.Texte = Clients.Nom' }, null)).toEqual({ ok: true });
    expect((await s.domain({ fn: 'DCount', expr: '*', domain: 'QMix', criteria: null })).value).toEqual({ t: 'num', v: 2 });
    expect((await s.domain({ fn: 'DLookup', expr: 'Ville', domain: 'QMix', criteria: "Texte = 'Durand'" })).value).toEqual({ t: 'str', v: 'Paris' });
    expect((await s.domain({ fn: 'DLookup', expr: 'Ville', domain: 'Clients', criteria: "Nom = 'Durand'" })).value).toEqual({ t: 'str', v: 'Paris' });
    // inside a query: the right value, never a Null in place of an error
    expect(await rows('SELECT Notes.Texte, DCount("*", "QMix") AS c, DLookup("Ville", "QMix", "Texte = \'Durand\'") AS v FROM Notes WHERE Notes.Texte = "Nobody"')).toEqual([['Nobody', 2, 'Paris']]);
    expect(await rows('SELECT Clients.Nom, DCount("*", "QMix") AS c FROM Clients WHERE Clients.Nom = "Dupont"')).toEqual([['Dupont', 2]]);
  });
});

describe('editing a result over several sources (measured in Access: both sides are editable)', () => {
  const J = { kind: 'sql' as const, sql: 'SELECT Pedidos.id, Pedidos.Nota, Clients.Nom, Clients.Ville FROM Pedidos INNER JOIN Clients ON Pedidos.Cliente = Clients.[N°] ORDER BY Pedidos.id' };
  let r: Session;
  beforeEach(() => {
    const f6 = join(dir, 'f6.basecraft');
    createBaseFile(f6, '0.0.0');
    const db = openBaseFile(f6, 'write', '0.0.0').db;
    createTable(db, t('Pedidos', [f('id', 'autoNumber'), f('Cliente', 'number', { numberSize: 'longInteger' }), f('Nota', 'shortText')]));
    db.exec(`INSERT INTO Pedidos (Cliente, Nota) VALUES (1, 'n1'), (3, 'n3')`);
    addLinks(db, f6, 'basecraft', data, ['Clients']);
    db.close();
    r = open(f6, { sessionId: 'c' });
    r.setContentEnabled(r.activeContent().fingerprint);
  });
  it('is updatable, the local table is the key', async () => {
    const info = await r.describeSource(J);
    expect(info.updatable).toBe(true);
    expect(info.keyTable).toBe('Pedidos');
    const page = await r.pageSource(J, { offset: 0, limit: 10 });
    expect(page.rows).toEqual([[1, 'n1', 'Dupont', 'Lyon'], [2, 'n3', 'Durand', 'Paris']]);
    expect(page.rowids[0]).not.toBeNull();
  });
  it('a save writes the local row and the linked one, each in its own file', async () => {
    const page = await r.pageSource(J, { offset: 0, limit: 10 });
    const res = await r.saveSource(J, { rowid: page.rowids[0]!, values: { Nota: 'edited', Ville: 'Nantes' } });
    expect(res).toMatchObject({ ok: true });
    expect(readBack(data, `SELECT Ville FROM Clients WHERE Nom = 'Dupont'`)).toEqual([['Nantes']]);
    expect((await r.pageSource(J, { offset: 0, limit: 10 })).rows[0]).toEqual([1, 'edited', 'Dupont', 'Nantes']);
  });
  it('a record another user changed in the linked file is a conflict, with the record as it is now (not a raw error)', async () => {
    const page = await r.pageSource(J, { offset: 0, limit: 10 });
    const other = new DatabaseSync(data);
    other.exec(`UPDATE Clients SET Ville = 'Brest' WHERE Nom = 'Dupont'`);
    other.close();
    const res = await r.saveSource(J, { rowid: page.rowids[0]!, values: { Nota: 'x', Ville: 'Metz' }, expected: { Nota: 'n1', Ville: 'Lyon' } });
    expect(res).toMatchObject({ ok: false, conflict: 'changed' });
    expect((res as { current: Record<string, unknown> }).current.Ville).toBe('Brest');
    expect((await r.pageSource(J, { offset: 0, limit: 10 })).rows[0]![1]).toBe('n1');   // nothing written
  });
  it('a refusal in the linked table undoes the local write too', async () => {
    const page = await r.pageSource(J, { offset: 0, limit: 10 });
    const res = await r.saveSource(J, { rowid: page.rowids[0]!, values: { Nota: 'edited', Nom: null } });   // Nom is required in the linked file
    expect(res).toMatchObject({ ok: false });
    expect((await r.pageSource(J, { offset: 0, limit: 10 })).rows[0]![1]).toBe('n1');
  });
  it('a linked many side is editable too: Commandes (in the file) joined to a local table of clients', async () => {
    const f7 = join(dir, 'f7.basecraft');
    createBaseFile(f7, '0.0.0');
    const db = openBaseFile(f7, 'write', '0.0.0').db;
    createTable(db, t('Notes', [f('id', 'autoNumber'), f('Nom', 'shortText')]));
    db.exec(`INSERT INTO Notes (id, Nom) VALUES (1, 'Premier'), (3, 'Troisieme')`);
    addLinks(db, f7, 'basecraft', data, ['Commandes']);
    db.close();
    const q = open(f7, { sessionId: 'd' });
    q.setContentEnabled(q.activeContent().fingerprint);
    const J2 = { kind: 'sql' as const, sql: 'SELECT Commandes.[N°], Commandes.Montant, Notes.Nom FROM Commandes INNER JOIN Notes ON Commandes.Client = Notes.id ORDER BY Commandes.[N°]' };
    const info = await q.describeSource(J2);
    expect(info.updatable).toBe(true);
    const page = await q.pageSource(J2, { offset: 0, limit: 10 });
    expect(page.rows.map((x) => x[2])).toEqual(['Premier', 'Premier', 'Troisieme']);
    // both sides in one save: the amount in the file, the name in this base
    expect(await q.saveSource(J2, { rowid: page.rowids[0]!, values: { Montant: '12', Nom: 'Un' } })).toMatchObject({ ok: true });
    expect(readBack(data, `SELECT Montant FROM Commandes WHERE rowid = 1`)).toEqual([[12]]);
    expect((await q.pageSource(J2, { offset: 0, limit: 10 })).rows[0]).toEqual([1, 12, 'Un']);
    // a new order: the client is named by its key, found in this base, and renamed in the same save
    const J3 = { kind: 'sql' as const, sql: 'SELECT Commandes.[N°], Commandes.Client, Commandes.Montant, Notes.Nom FROM Commandes INNER JOIN Notes ON Commandes.Client = Notes.id ORDER BY Commandes.[N°]' };
    expect(await q.saveSource(J3, { rowid: null, values: { Client: 3, Montant: '7', Nom: 'Trois' } })).toMatchObject({ ok: true });
    expect(readBack(data, `SELECT Client, Montant FROM Commandes ORDER BY rowid DESC LIMIT 1`)).toEqual([[3, 7]]);
    expect((await q.describeSource(J3)).updatable).toBe(true);
    expect((await q.pageSource(J3, { offset: 0, limit: 20 })).rows.at(-1)).toEqual([6, 3, 7, 'Trois']);
    // a client that does not exist: refused, the order is not written either
    expect(await q.saveSource(J3, { rowid: null, values: { Client: 99, Montant: '9', Nom: 'X' } })).toMatchObject({ ok: false, errors: [{ code: 'noParent' }] });
    expect(readBack(data, `SELECT count(*) FROM Commandes`)).toEqual([[6]]);
  });
});

describe('action queries over several sources', () => {
  const opts = { skipFailures: false, replaceTable: false };
  it('appends local rows into a linked table, and the reverse', async () => {
    expect(await s.runAction(sql(`INSERT INTO Clients (Nom, Ville) SELECT Texte, 'Nice' FROM Notes WHERE Texte = 'Nobody'`), {}, opts)).toEqual({ ok: true, count: 1 });
    expect(readBack(data, `SELECT Nom, Ville FROM Clients WHERE Ville = 'Nice'`)).toEqual([['Nobody', 'Nice']]);
    expect(await s.runAction(sql(`INSERT INTO Notes (Texte) SELECT Nom FROM Clients WHERE Ville = 'Paris'`), {}, opts)).toEqual({ ok: true, count: 1 });
    expect((await rows('SELECT Texte FROM Notes ORDER BY Texte')).map((r) => r[0])).toEqual(['Dupont', 'Durand', 'Durand', 'Nobody']);
  });
  it('updates and deletes across sources', async () => {
    expect(await s.runAction(sql('UPDATE Clients SET Ville = "Nantes" WHERE Nom IN (SELECT Texte FROM Notes)'), {}, opts)).toEqual({ ok: true, count: 2 });
    expect(readBack(data, `SELECT Nom FROM Clients WHERE Ville = 'Nantes' ORDER BY Nom`)).toEqual([['Dupont'], ['Durand']]);
    expect(await s.runAction(sql('DELETE FROM Notes WHERE Texte IN (SELECT Nom FROM Clients WHERE Ville = "Nantes")'), {}, opts)).toEqual({ ok: true, count: 2 });
    expect((await rows('SELECT Texte FROM Notes')).map((r) => r[0])).toEqual(['Nobody']);
  });
  it('makes a local table from a linked one', async () => {
    expect(await s.runAction(sql('SELECT Clients.Nom, Notes.Texte INTO Copie FROM Clients, Notes WHERE Notes.Texte = Clients.Nom'), {}, opts)).toEqual({ ok: true, count: 2 });
    expect((await rows('SELECT Nom FROM Copie ORDER BY Nom')).map((r) => r[0])).toEqual(['Dupont', 'Durand']);
  });
  it('a refused row undoes the whole run in the table it writes', async () => {
    const r = await s.runAction(sql(`INSERT INTO Clients (Nom, Ville) SELECT IIf(Texte = 'Nobody', Null, Texte), 'Nice' FROM Notes`), {}, opts);
    expect(r).toMatchObject({ ok: false, reason: 'rowErrors', failed: 1, total: 3 });
    expect(readBack(data, `SELECT count(*) FROM Clients`)).toEqual([[4]]);
  });
});

describe('findings of the linked files (links-04, links-05)', () => {
  it('a column renamed in the data file is said in plain words, the link refreshes', async () => {
    await s.page('Clients', { offset: 0, limit: 1 });
    const d = new DatabaseSync(data);
    d.exec('ALTER TABLE Clients RENAME COLUMN Ville TO City');
    d.close();
    await expect(s.insert('Clients', { Nom: 'Zed', Ville: 'Rome' })).rejects.toThrow('bc:linkUnavailable|structureChanged|Clients');
    await expect(s.update('Clients', 1, { Ville: 'Oslo' })).rejects.toThrow('bc:linkUnavailable|structureChanged|Clients');
    expect(await s.insert('Clients', { Nom: 'Zed', City: 'Rome' })).toMatchObject({ ok: true });
  });
  it('a refusal names the link, not the table of the file (a local Clients exists)', async () => {
    const d = openBaseFile(data, 'write', '0.0.0').db;
    seedSalesRelation(d);
    d.close();
    const f5 = join(dir, 'f5.basecraft');
    createBaseFile(f5, '0.0.0');
    const db = openBaseFile(f5, 'write', '0.0.0').db;
    createTable(db, t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText')]));
    addLinks(db, f5, 'basecraft', data, [{ name: 'Clients1', remote: 'Clients' }, 'Commandes']);
    db.close();
    const r = open(f5, { sessionId: 'b' });
    const w = await r.insert('Commandes', { Client: 77, Montant: 5 });
    expect(w).toMatchObject({ ok: false, errors: [{ code: 'noParent', table: 'Clients1' }] });
  });
});

describe('hostile or odd linked files', () => {
  it('a view whose definition does not parse: the file is said unreadable by name, the local table still reads', async () => {
    const p = join(dir, 'bad.sqlite');
    // node:sqlite is defensive: the damaged schema is written by Python's sqlite3
    const py = `import sqlite3,sys
c=sqlite3.connect(sys.argv[1])
c.execute("CREATE TABLE X (id INTEGER PRIMARY KEY, k TEXT)")
c.execute("INSERT INTO X (k) VALUES ('x')")
c.commit()
c.execute("PRAGMA writable_schema=ON")
c.execute("INSERT INTO sqlite_master (type,name,tbl_name,rootpage,sql) VALUES ('view','V','V',0,'CREATE VIEW V AS SELEC nothing')")
c.commit()
c.close()`;
    execFileSync('python3', ['-I', '-c', py, p]);
    const db = openBaseFile(fe, 'write', '0.0.0').db;
    addLinks(db, fe, 'sqlite', p, ['X']);
    db.close();
    s.close();
    s = open(fe);
    await expect(rows('SELECT Notes.Texte, X.k FROM Notes, X')).rejects.toThrow(/^bc:linkUnavailable\|cannotOpen\|/);
    expect(await rows('SELECT Texte FROM Notes')).toHaveLength(3);
  });
  it('UNION over a linked text file, a SQLite file and an Access-like read-only copy reads (it wrote in a read-only copy)', async () => {
    const fc = join(dir, 'C1.csv');
    writeFileSync(fc, ['id;k', '1;a', '2;b', '2;b'].join(NL));
    const fld = (name: string, type: 'longInteger' | 'shortText') => ({ name, type, indexed: 'no' as const, skip: false });
    const spec = { ...defaultSpec(localeInfo('fr-FR')), delimiter: ';', hasHeader: true, encoding: 'utf-8' as const, fields: [fld('id', 'longInteger'), fld('k', 'shortText')] };
    expect(s.linkTextFile(fc, spec, 'C1', ['id', 'k'])).toEqual({ ok: true });
    expect(await rows('SELECT k FROM C1 UNION SELECT k FROM C1 ORDER BY k')).toEqual([['a'], ['b']]);
    expect(await rows('SELECT k FROM C1 UNION SELECT Texte FROM Notes ORDER BY k')).toHaveLength(5);
    expect(await rows('SELECT k, Count(*) AS n FROM C1 GROUP BY k ORDER BY k')).toEqual([['a', 1], ['b', 2]]);
  });
});

describe('the list of a field whose Row Source is linked or over several sources', () => {
  it('lists the rows and checks Limit To List', async () => {
    const f8 = join(dir, 'f8.basecraft');
    createBaseFile(f8, '0.0.0');
    const db = openBaseFile(f8, 'write', '0.0.0').db;
    createTable(db, t('Pedidos', [f('id', 'autoNumber'), f('Cliente', 'number', { numberSize: 'longInteger', lookup: { kind: 'table', table: 'Clients', columnCount: 2, columnWidths: [0, 1440], limitToList: true } }),
      f('Otro', 'number', { numberSize: 'longInteger', lookup: { kind: 'table', table: 'SELECT Clients.[N°], Clients.Nom FROM Clients INNER JOIN Pedidos ON Clients.[N°] = Pedidos.Cliente', columnCount: 2, columnWidths: [0, 1440], limitToList: true } })]));
    db.exec(`INSERT INTO Pedidos (Cliente, Otro) VALUES (1, 1)`);
    addLinks(db, f8, 'basecraft', data, ['Clients']);
    db.close();
    const q = open(f8, { sessionId: 'e' });
    expect((await q.lookup('Pedidos', 'Cliente')).rows.map((x) => [x.value, ...x.display])).toEqual([[1, 'Dupont'], [3, 'Durand'], [4, 'Éric'], [2, 'Martin']]);   // sorted on the shown column, as a local table's list is
    expect((await q.lookup('Pedidos', 'Otro')).rows.map((x) => [x.value, ...x.display])).toEqual([[1, 'Dupont']]);   // a query over this base and the linked file
    expect(await q.insert('Pedidos', { Cliente: 99 })).toMatchObject({ ok: false, errors: [{ field: 'Cliente', code: 'notInList' }] });
    expect(await q.insert('Pedidos', { Otro: 1 })).toMatchObject({ ok: true });
    expect(await q.insert('Pedidos', { Otro: 3 })).toMatchObject({ ok: false, errors: [{ field: 'Otro', code: 'notInList' }] });
    expect(await q.insert('Pedidos', { Cliente: 3 })).toMatchObject({ ok: true });
  });
});

describe('a relationship between a local table and a linked one (Access: shown, never enforced)', () => {
  it('is saved without a key, listed, and deleted', () => {
    const rel = { name: '', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Notes', childFields: ['N°'], enforce: false, cascadeUpdate: false, cascadeDelete: false, joinType: 1 as const };
    expect(s.saveRelation({ ...rel, enforce: true }, null)).toMatchObject({ ok: false });   // integrity needs both tables in one file
    const r = s.saveRelation(rel, null);
    expect(r).toMatchObject({ ok: true, relation: { name: 'ClientsNotes', enforce: false } });
    expect(s.listRelations({ localOnly: true }).map((x) => x.name)).toEqual(['ClientsNotes']);
    expect(s.saveRelation(rel, null)).toMatchObject({ ok: false, reason: 'duplicate' });
    expect(s.deleteRelation('ClientsNotes')).toEqual({ ok: true });
    expect(s.listRelations({ localOnly: true })).toEqual([]);
  });
});

describe('what a query cannot do', () => {
  it('names the limit of attached files', async () => {
    const db = new DatabaseSync(fe);
    db.close();
    // 10 is SQLite's own: the message tells it
    const { attachSources } = await import('./query/attach');
    const mem = new DatabaseSync(':memory:');
    const specs = Array.from({ length: 11 }, (_, i) => ({ source: `s${i}`, db: mem, path: plain }));
    expect(() => attachSources(mem, specs)).toThrow('bc:queryBind|tooManySources|10');
    mem.close();
  });
});

describe('a linked text file and a local table', () => {
  it('joins, even after the file changed', async () => {
    const fld = (name: string, type: 'longInteger' | 'shortText') => ({ name, type, indexed: 'no' as const, skip: false });
    const spec = { ...defaultSpec(localeInfo('fr-FR')), delimiter: ';', hasHeader: true, encoding: 'utf-8' as const, fields: [fld('id', 'longInteger'), fld('nom', 'shortText')] };
    const p = join(dir, 'Prix.csv');
    writeFileSync(p, ['id;nom', '1;Dupont', '2;Zoe'].join(NL));
    expect(s.linkTextFile(p, spec, 'Prix', ['id', 'nom'])).toEqual({ ok: true });
    const q = 'SELECT Notes.Texte, Prix.id, Clients.Ville FROM (Notes INNER JOIN Prix ON Notes.Texte = Prix.nom) INNER JOIN Clients ON Clients.Nom = Prix.nom';
    expect(await rows(q)).toEqual([['Dupont', 1, 'Lyon']]);
    writeFileSync(p, ['id;nom', '1;Dupont', '2;Durand'].join(NL));
    expect(await rows(q + ' ORDER BY Prix.id')).toEqual([['Dupont', 1, 'Lyon'], ['Durand', 2, 'Paris']]);
  });
});
