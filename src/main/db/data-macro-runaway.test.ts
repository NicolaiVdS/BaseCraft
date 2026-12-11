// A single statement of a data macro (a loop or a lookup over a saved query that makes a huge product) is cut by the write's time, like any step: the write is refused and undone.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, setDataMacros } from './schema';
import { insertRow } from './write-layer';
import { saveObject } from './objects';
import { rowBytes } from './data-macro-run';
import { f, t, clients } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';
import { RUNAWAY, type DataMacros } from '../../shared/macro/data-macro';
import type { MacroDef, MacroItem } from '../../shared/macro/model';

let dir: string;
let db: DatabaseSync;
const fr = localeInfo('fr-FR');
const def = (...items: MacroItem[]): MacroDef => ({ formatVersion: '1.0', items });
const act = (action: string, args: Record<string, string> = {}, items?: MacroItem[]): MacroItem => ({ k: 'action', action, args, ...(items && { items }) });
const journal = t('Journal', [f('Id', 'autoNumber'), f('Texte', 'shortText', { size: 100 })]);
const use = (dm: DataMacros) => expect(setDataMacros(db, 'Clients', dm)).toBe(true);
const seed = (n: number) => { db.exec('BEGIN'); const p = db.prepare('INSERT INTO Journal (Texte) VALUES (?)'); for (let i = 0; i < n; i++) p.run('a'); db.exec('COMMIT'); };
const query = (name: string, sql: string) => expect(saveObject(db, 'query', name, { formatVersion: '1.0', sql }, null)).toEqual({ ok: true });
const CUBE = 'SELECT A.Id AS X, B.Id AS Y, C.Id AS Z FROM Journal AS A, Journal AS B, Journal AS C;';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-runaway-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, clients);
  createTable(db, journal);
});
afterEach(() => {
  try { db.close(); } catch { /* already closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Writes one client with the guard at 200 ms: the answer, and how long it took. */
async function insertGuarded(): Promise<{ r: unknown; ms: number }> {
  const was = RUNAWAY.ms; RUNAWAY.ms = 200;
  const t0 = Date.now();
  try { const r = await insertRow(db, clients, { Nom: 'a' }, fr); return { r, ms: Date.now() - t0 }; } finally { RUNAWAY.ms = was; }
}
const refused = { ok: false, errors: [{ code: 'macroRunaway' }] };
const clientCount = () => (db.prepare('SELECT count(*) AS n FROM Clients').get() as { n: number }).n;

describe('a data macro statement is bounded by the write\'s time', () => {
  it('a lookup that scans a huge product and never matches refuses the write', async () => {
    seed(300);   // 27,000,000 rows of product: seconds without the guard
    query('Big', CUBE);
    use({ events: { afterInsert: def(act('LookUpRecord', { TableName: 'Big', WhereCondition: '[X] + [Y] + [Z] < 0' }, [act('SetLocalVar', { Name: 'v', Expression: '1' })])) } });
    const { r, ms } = await insertGuarded();
    expect(r).toMatchObject(refused);
    expect(ms).toBeLessThan(1500);
    expect(clientCount()).toBe(0);
  });

  it('a writing loop over a huge product refuses the write', async () => {
    seed(300);
    query('Big', CUBE);
    use({ events: { afterInsert: def(act('ForEachRecord', { TableName: 'Big' }, [act('LogEvent', { Description: 'x' })])) } });
    const { r, ms } = await insertGuarded();
    expect(r).toMatchObject(refused);
    expect(ms).toBeLessThan(1500);
    expect(clientCount()).toBe(0);
  });

  it('a lookup over a query that calls a domain function for each row of a product is cut too', async () => {
    seed(300);
    query('Dom', 'SELECT A.Id AS X, B.Id AS Y, C.Id AS Z, DLookup("Id", "Journal", "Id < 0") AS D FROM Journal AS A, Journal AS B, Journal AS C;');
    use({ events: { afterInsert: def(act('LookUpRecord', { TableName: 'Dom', WhereCondition: '[X] + [Y] + [Z] < 0' }, [act('SetLocalVar', { Name: 'v', Expression: '1' })])) } });
    const { r, ms } = await insertGuarded();
    expect(r).toMatchObject(refused);
    expect(ms).toBeLessThan(1500);
  });

  it('a join written with JOIN and ON is cut too', async () => {
    seed(300);
    query('Joined', 'SELECT A.Id AS X, B.Id AS Y, C.Id AS Z FROM (Journal AS A INNER JOIN Journal AS B ON B.Id > 0) INNER JOIN Journal AS C ON C.Id > 0;');
    use({ events: { afterInsert: def(act('LookUpRecord', { TableName: 'Joined', WhereCondition: '[X] + [Y] + [Z] < 0' }, [act('SetLocalVar', { Name: 'v', Expression: '1' })])) } });
    const { r, ms } = await insertGuarded();
    expect(r).toMatchObject(refused);
    expect(ms).toBeLessThan(1500);
  });

  it('an honest lookup by key is not refused', async () => {
    seed(1000);
    use({ events: { afterInsert: def(act('LookUpRecord', { TableName: 'Journal', WhereCondition: '[Id] = 5' }, [act('SetLocalVar', { Name: 'v', Expression: '1' })])) } });
    expect(await insertRow(db, clients, { Nom: 'a' }, fr)).toMatchObject({ ok: true });
  });
});

describe('a statement with a JS aggregate and no GROUP BY', () => {
  it('a lookup whose time runs out inside it refuses the write: nothing of the macro stays', async () => {
    seed(300);
    query('Big', 'SELECT Sum(A.Id * B.Id * C.Id) AS X, 1 AS Y, 1 AS Z FROM Journal AS A, Journal AS B, Journal AS C;');
    use({ events: { afterInsert: def(act('CreateRecord', { TableName: 'Journal' }, [act('SetField', { Name: 'Texte', Value: '"step1"' })]), act('LookUpRecord', { TableName: 'Big', WhereCondition: '[X] + [Y] + [Z] < 0' }, [act('SetLocalVar', { Name: 'v', Expression: '1' })]), act('CreateRecord', { TableName: 'Journal' }, [act('SetField', { Name: 'Texte', Value: '"step3"' })])) } });
    const { r } = await insertGuarded();
    expect(r).toMatchObject(refused);
    expect(clientCount()).toBe(0);
    expect((db.prepare("SELECT count(*) AS n FROM Journal WHERE Texte LIKE 'step%'").get() as { n: number }).n).toBe(0);
  });
});

describe('a loop that writes over a query with no record numbers', () => {
  it('is refused by the size of what it keeps, long before the heap', async () => {
    seed(100);   // 1,000,000 groups of three numbers: about 440 bytes estimated each, over the 256 MB budget
    query('Groups', 'SELECT A.Id AS X, B.Id AS Y, Sum(C.Id) AS Z FROM Journal AS A, Journal AS B, Journal AS C GROUP BY A.Id, B.Id, C.Id;');
    use({ events: { afterInsert: def(act('ForEachRecord', { TableName: 'Groups' }, [act('LogEvent', { Description: 'x' })])) } });
    const before = process.memoryUsage().heapUsed;
    const was = RUNAWAY.ms; RUNAWAY.ms = 60_000;
    let r: unknown, peak = 0;
    const iv = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 20);
    try { r = await insertRow(db, clients, { Nom: 'a' }, fr); } finally { RUNAWAY.ms = was; clearInterval(iv); }
    expect(r).toMatchObject(refused);
    expect(Math.max(peak, process.memoryUsage().heapUsed) - before).toBeLessThan(700 * 1024 * 1024);
    expect(clientCount()).toBe(0);
  }, 120_000);
});

it('the estimate of a kept row counts a BLOB at its size, not as a flat value', () => {
  expect(rowBytes([1, 'ab', null])).toBe(200 + 3 * 80 + 4);
  expect(rowBytes([new Uint8Array(1_000_000)])).toBe(200 + 80 + 1_000_000);
});
