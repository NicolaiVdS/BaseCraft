import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { CANON } from '../shared/coerce';
import { getObject, listObjects } from '../main/db/objects';
import { registerFunctions } from '../main/db/file-format';
import { newBase } from './new-base';
import { buildQueryDefinition } from './ops';
import { applyScript } from './script';
import { tmp } from './test-tmp';

const clients = { op: 'table.create', name: 'Clients', fields: [{ name: 'ID', type: 'autoNumber' }, { name: 'Nom', type: 'shortText' }] };

describe('buildQueryDefinition', () => {
  it('builds a version 1.0 definition holding the SQL as given', async () => {
    expect(buildQueryDefinition('SELECT * FROM Clients')).toEqual({ formatVersion: '1.0', sql: 'SELECT * FROM Clients' });
  });
  it('refuses a pass-through (2.x) shape: this tranche only builds 1.x queries', async () => {
    expect(() => buildQueryDefinition('x', '2.0')).toThrow(/pass-through/);
  });
});

describe('query.create', () => {
  it('creates a query over a table of the same script', async () => {
    const p = tmp(); newBase(p, '0.3.1');
    const r = await applyScript(p, [clients, { op: 'query.create', name: 'QClients', sql: 'SELECT ID, Nom FROM Clients' }], CANON);
    expect(r).toEqual({ ok: true, applied: 2, activeContent: false });
    const db = new DatabaseSync(p); registerFunctions(db);
    expect(listObjects(db, 'query').map((o) => o.name)).toEqual(['QClients']);
    db.close();
  });
  it('refuses a syntax error with its position, file unchanged', async () => {
    const p = tmp(); newBase(p, '0.3.1'); const before = fs.readFileSync(p);
    const r = await applyScript(p, [{ op: 'query.create', name: 'Q', sql: 'SELECT FROM' }], CANON);
    expect(r).toMatchObject({ ok: false, index: 0, op: 'query.create' });
    expect(r).toMatchObject({ code: expect.stringMatching(/^invalidQuery\.\w+$/), message: expect.stringMatching(/^This query is not valid\. \S/) });
    expect(fs.readFileSync(p).equals(before)).toBe(true);
  });
  it('refuses a query over a missing table, file unchanged', async () => {
    const p = tmp(); newBase(p, '0.3.1'); const before = fs.readFileSync(p);
    const r = await applyScript(p, [{ op: 'query.create', name: 'Q', sql: 'SELECT * FROM Nope' }], CANON);
    expect(r).toMatchObject({ ok: false, index: 0 });
    expect(r).toMatchObject({ code: 'queryBind.unknownSource', message: 'The table or query "Nope" does not exist: it may have been renamed or deleted.' });
    expect(fs.readFileSync(p).equals(before)).toBe(true);
  });
  it('refuses a query named like an existing table', async () => {
    const p = tmp(); newBase(p, '0.3.1');
    const r = await applyScript(p, [clients, { op: 'query.create', name: 'clients', sql: 'SELECT ID FROM Clients' }], CANON);
    expect(r).toMatchObject({ ok: false, index: 1, message: 'query name already used: clients' });
  });
  it('refuses a query that refers to itself', async () => {
    const p = tmp(); newBase(p, '0.3.1');
    const r = await applyScript(p, [clients, { op: 'query.create', name: 'A', sql: 'SELECT * FROM A' }], CANON);
    expect(r).toMatchObject({ ok: false, index: 1, code: expect.stringMatching(/^queryBind\./) });
  });
  it('refuses an action query before validation, file unchanged', async () => {
    const p = tmp(); newBase(p, '0.3.1'); const before = fs.readFileSync(p);
    const r = await applyScript(p, [{ op: 'query.create', name: 'Q', sql: 'UPDATE Nope SET X = 1' }], CANON);
    expect(r).toMatchObject({ ok: false, index: 0, message: 'action and crosstab queries are not supported by basecraft-cli yet' });
    expect(fs.readFileSync(p).equals(before)).toBe(true);
  });
  it('refuses a crosstab query before validation, file unchanged', async () => {
    const p = tmp(); newBase(p, '0.3.1'); const before = fs.readFileSync(p);
    const r = await applyScript(p, [{ op: 'query.create', name: 'Q', sql: 'TRANSFORM Count(ID) SELECT Nom FROM Nope GROUP BY Nom PIVOT Nom' }], CANON);
    expect(r).toMatchObject({ ok: false, index: 0, message: 'action and crosstab queries are not supported by basecraft-cli yet' });
    expect(fs.readFileSync(p).equals(before)).toBe(true);
  });
  it('refuses bad argument shapes', async () => {
    const p = tmp(); newBase(p, '0.3.1');
    expect(await applyScript(p, [{ op: 'query.create', name: 1, sql: 'SELECT 1' }], CANON)).toMatchObject({ ok: false, message: '"name" must be a string, not 1' });
    expect(await applyScript(p, [{ op: 'query.create', name: 'Q', sql: 1 }], CANON)).toMatchObject({ ok: false, message: '"sql" must be a string, not 1' });
    expect(await applyScript(p, [{ op: 'query.create', name: 'Q', sql: 'SELECT 1', description: 2 }], CANON)).toMatchObject({ ok: false, message: '"description" must be a string, not 2' });
  });
  it('stores the description and an NFD name in NFC', async () => {
    const p = tmp(); newBase(p, '0.3.1');
    const r = await applyScript(p, [clients, { op: 'query.create', name: 'ÉtéQ', sql: 'SELECT ID FROM Clients', description: 'Liste' }], CANON);
    expect(r.ok).toBe(true);
    const db = new DatabaseSync(p); registerFunctions(db);
    expect(listObjects(db, 'query')[0]).toMatchObject({ name: 'ÉtéQ', description: 'Liste' });
    db.close();
  });
  it('the saved definition is the one the application reads back', async () => {
    const p = tmp(); newBase(p, '0.3.1');
    await applyScript(p, [clients, { op: 'query.create', name: 'Q', sql: 'SELECT ID FROM Clients' }], CANON);
    const db = new DatabaseSync(p); registerFunctions(db);
    expect(getObject(db, 'query', 'Q')?.definition).toEqual({ formatVersion: '1.0', sql: 'SELECT ID FROM Clients' });
    db.close();
  });
});
