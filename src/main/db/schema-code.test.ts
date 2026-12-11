// What a received base's own schema may run. BaseCraft creates no persistent view, trigger or expression index (its indexes are on plain columns, its CHECKs use SQLite's operators), so our SQL functions are
// callable only from a statement BaseCraft compiled (directOnly), and a persistent trigger is code: it counts as active content and no record write runs it while the content is not enabled.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { activeContent } from './active-content';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, tableDesign } from './schema';
import { saveRelation } from './relations';
import { gateTriggers, resyncGate } from './trigger-gate';
import { deleteRowsWithMacros, deleteRows, insertRow, updateRow } from './write-layer';
import { clients, f, t } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';

let dir: string;
let db: DatabaseSync;
const fr = localeInfo('fr-FR');
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcsc-'));
  const p = path.join(dir, 't.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, clients);
});
afterEach(() => { try { db.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true }); });

describe('our functions from the schema of a file', () => {
  it('a view or a trigger calling a user aggregate, a function or the clock is refused, never answered undefined', () => {
    db.exec(`CREATE VIEW v5 AS SELECT bc_list("N°" + bc_tick("N°")) AS x FROM Clients`);
    db.exec(`INSERT INTO Clients (Nom) VALUES ('a')`);
    expect(() => db.prepare('SELECT * FROM v5').all()).toThrow(/unsafe use/i);
    db.exec(`CREATE VIEW v6 AS SELECT bc_okey(Nom) AS k FROM Clients`);
    expect(() => db.prepare('SELECT * FROM v6').all()).toThrow(/unsafe use/i);
    db.exec(`CREATE TRIGGER tg AFTER INSERT ON Clients BEGIN SELECT bc_list(new.Nom); END`);
    expect(() => db.prepare(`INSERT INTO Clients (Nom) VALUES ('b')`).run()).toThrow(/unsafe use/i);
  });
  it('the compiled statements of BaseCraft still call them', () => {
    db.exec(`INSERT INTO Clients (Nom) VALUES ('a')`);
    expect(db.prepare('SELECT bc_okey(Nom) AS k, bc_tick(Nom) AS t FROM Clients').all()).toHaveLength(1);
    expect(db.prepare('SELECT bc_list(Nom) AS l FROM Clients').all()).toHaveLength(1);
  });
});

describe('a persistent trigger of a received base', () => {
  const trigger = () => db.exec(`CREATE TRIGGER tg AFTER INSERT ON Clients BEGIN SELECT count(*) FROM Clients a, Clients b; END`);
  it('is active content: the bar shows and the fingerprint follows it', () => {
    const before = activeContent(db);
    trigger();
    const after = activeContent(db);
    expect(before.present).toBe(false);
    expect(after.present).toBe(true);
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });
  it('no statement that would fire it compiles while the content is not enabled, whatever the path', async () => {
    trigger();
    let on = false;
    gateTriggers(db, () => on);
    await expect(insertRow(db, clients, { Nom: 'a' }, fr)).rejects.toThrow('bc:contentDisabled');
    expect(() => db.prepare(`INSERT INTO Clients (Nom) VALUES ('raw')`)).toThrow('bc:contentDisabled');
    await expect(updateRow(db, clients, 1, { Nom: 'b' }, fr)).resolves.not.toMatchObject({ ok: true });   // no row 1: nothing fires, no trigger on update
    expect(db.prepare('SELECT count(*) AS n FROM Clients').get()).toEqual({ n: 0 });
    on = true; resyncGate(db);   // each use of the connection tells the gate
    expect(await insertRow(db, clients, { Nom: 'a' }, fr)).toMatchObject({ ok: true });
  });
  it('a base with no trigger writes as before, content enabled or not, and TEMP triggers of BaseCraft keep working', async () => {
    gateTriggers(db, () => false);
    db.exec('CREATE TEMP TRIGGER bc_epoch_x AFTER INSERT ON main.Clients BEGIN SELECT 1; END');
    expect(await insertRow(db, clients, { Nom: 'a' }, fr)).toMatchObject({ ok: true });
  });
  it('a persistent trigger named like one of BaseCraft is still refused', () => {
    db.exec('CREATE TRIGGER bc_epoch_bc_fields_insert AFTER INSERT ON Clients BEGIN SELECT 1; END');
    gateTriggers(db, () => false); resyncGate(db);   // the open already put the gate on: the trigger is looked at again at the write
    expect(() => db.prepare(`INSERT INTO Clients (Nom) VALUES ('x')`)).toThrow('bc:contentDisabled');
  });
});

describe('a cascade that would fire the trigger of a child table', () => {
  const setup = (cascade: { cascadeUpdate: boolean; cascadeDelete: boolean }) => {
    createTable(db, t('Contacts', [f('Email', 'shortText')]));
    db.exec(`INSERT INTO Contacts (Email) VALUES ('ana@x')`);
    db.exec(`INSERT INTO Clients (Nom, Email) VALUES ('c', 'ana@x')`);
    expect(saveRelation(db, { name: '', parentTable: 'Clients', parentFields: ['Email'], childTable: 'Contacts', childFields: ['Email'], enforce: true, ...cascade, joinType: 1 }, null, fr)).toBeTruthy();
    db.exec('CREATE TRIGGER tc AFTER UPDATE ON Contacts BEGIN SELECT count(*) FROM Contacts a, Contacts b; END');
    db.exec('CREATE TRIGGER td AFTER DELETE ON Contacts BEGIN SELECT count(*) FROM Contacts a, Contacts b; END');
    gateTriggers(db, () => false);
  };
  it('a parent key update is refused as content disabled, nothing written', async () => {
    setup({ cascadeUpdate: true, cascadeDelete: false });
    await expect(updateRow(db, tableDesign(db, 'Clients'), 1, { Email: 'zed@x' }, fr)).rejects.toThrow('bc:contentDisabled');
    expect(db.prepare('SELECT Email FROM Contacts').all()).toEqual([{ Email: 'ana@x' }]);
  });
  it('a parent delete is refused as content disabled, nothing written', async () => {
    setup({ cascadeUpdate: false, cascadeDelete: true });
    expect(() => deleteRows(db, 'Clients', [1])).toThrow('bc:contentDisabled');
    await expect(deleteRowsWithMacros(db, tableDesign(db, 'Clients'), [1], fr)).rejects.toThrow('bc:contentDisabled');
    expect(db.prepare('SELECT count(*) AS n FROM Clients').get()).toEqual({ n: 1 });
  });
});
