// The ODBC connector over the real helper and BASECRAFT_ODBC_TEST_DRIVER (SQLite's ODBC driver in CI); skipped without either.
// SQLite's driver lists no scalar function: text sorts and comparisons are refused there, before anything is sent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseCanonical } from '../../../shared/expr/parser';
import { sameName } from '../../../shared/field-types';
import { bindQuery } from '../../../shared/query/bind';
import { parseSql } from '../../../shared/query/sql-parser';
import { liveDriver } from '../../import/odbc.live';
import type { Connection, ReadRequest, RemoteTable } from '../connector';
import { parseRowToken } from '../token';
import { openOdbc } from './driver';
import { openHelper } from './helper';

const exe = path.resolve(__dirname, '../../../../build/odbc-helper', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'bc-odbc.exe' : 'bc-odbc');
const driver = liveDriver();
const NOBODY = { user: '', password: '' };

describe.skipIf(!driver || !fs.existsSync(exe))('ODBC connector, live', () => {
  let dir: string; let c: Connection; let tables: RemoteTable[];
  const params = () => ({ connection: `Driver={${driver}};Database=${path.join(dir, 'c.db')}`, user: '', label: 'test' });
  const req = (src: string, o: Partial<ReadRequest> = {}): ReadRequest => ({
    query: bindQuery(parseSql(src), { table: (n) => tables.find((t) => sameName(t.name, n))?.design ?? null, query: () => null, sourceOf: () => 'srv' }),
    values: {}, filter: [], sort: [], refs: false, tables: (n) => tables.find((t) => sameName(t.name, n))!, now: new Date(), ...o,
  });
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcodbc-'));
    const h = await openHelper([exe], Buffer.from(params().connection));
    const run = (sql: string) => h.call('exec', { sql });
    await run('CREATE TABLE Clients (id INTEGER NOT NULL, Nom VARCHAR(30), Ville VARCHAR(30), Solde DOUBLE, Vu TIMESTAMP)');
    await run('CREATE UNIQUE INDEX clients_id ON Clients (id)');
    await run('CREATE TABLE Big (n INTEGER)');
    await run("INSERT INTO Clients VALUES (1, 'Dupont', 'Lyon', 12.5, '2024-01-02 10:11:12'), (2, 'Martin', 'Paris', NULL, NULL),"
      + " (3, 'durand', 'Lyon', -3.25, '2025-06-30 00:00:00'), (4, 'Petit', NULL, 0, NULL), (5, 'Roux', 'Nice', 7, NULL)");
    await run('WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 300) INSERT INTO Big SELECT n FROM s');
    h.kill();
    c = await openOdbc([exe], params(), NOBODY);
    tables = await c.tables();
  });
  afterAll(async () => { await c?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('lists tables with their designs and keys; finds one by its name', async () => {
    const t = tables.find((x) => x.remote === 'Clients')!;
    expect(t.key).toEqual(['id']);
    expect(t.design.fields.map((f) => [f.name, f.props.type])).toEqual([['id', 'number'], ['Nom', 'shortText'], ['Ville', 'shortText'], ['Solde', 'number'], ['Vu', 'dateTime']]);
    expect((await c.table({ remote: 'Clients', name: 'Cli' }))?.name).toBe('Cli');
    expect(await c.table({ remote: 'Nope', name: 'Nope' })).toBeNull();
  });
  it('counts and pages: read on from the cursor, a page back runs the statement again; values in stored form, tokens', async () => {
    const p = c.plan(req('SELECT id, Nom, Solde, Vu FROM Clients', { refs: true, filter: [{ column: 0, criteria: parseCanonical('> 1', { criteria: true }) }], sort: [{ column: 0, dir: 'desc' }] }));
    expect(await c.count(p)).toBe(4);
    const a = await c.rows(p, 0, 2), b = await c.rows(p, 2, 2), again = await c.rows(p, 1, 2);
    expect(a.rows).toEqual([[5, 'Roux', 7, null], [4, 'Petit', 0, null]]);
    expect(b.rows).toEqual([[3, 'durand', -3.25, '2025-06-30 00:00:00'], [2, 'Martin', null, null]]);
    expect(again.rows.map((r) => r[0])).toEqual([4, 3]);
    expect(parseRowToken(a.refs[0]!, ['id'])).toEqual({ keys: ['5'], version: '' });
    expect((await c.rows(p, 4, 2)).rows).toEqual([]);
  });
  it('a page continued past a skip; a plan that ends is read again from the start', async () => {
    const p = c.plan(req('SELECT n FROM Big'));
    expect((await c.rows(p, 290, 5)).rows.flat()).toEqual([291, 292, 293, 294, 295]);
    expect((await c.rows(p, 298, 5)).rows.flat()).toEqual([299, 300]);
    expect((await c.rows(p, 0, 1)).rows.flat()).toEqual([1]);
  });
  it('refuses before sending what the driver lacks: a text sort, a text criterion; numbers and Null go', async () => {
    expect(() => c.plan(req('SELECT Nom FROM Clients', { sort: [{ column: 0, dir: 'asc' }] }))).toThrow('bc:serverFunction|ORDER BY|odbc');
    expect(() => c.plan(req('SELECT Nom FROM Clients WHERE Ville = "Lyon"'))).toThrow('bc:serverFunction|=|odbc');
    const p = c.plan(req('SELECT id FROM Clients WHERE Ville Is Null Or Solde Between -5 And 0.5 ORDER BY id'));
    expect((await c.rows(p, 0, 10)).rows.flat()).toEqual([3, 4]);
  });
  it('find: by a key, exact or not', async () => {
    const t = tables.find((x) => x.remote === 'Clients')!;
    const [r] = await c.find(t, { id: 3 }, 5, false);
    expect(r).toEqual({ values: [3, 'durand', 'Lyon', -3.25, '2025-06-30 00:00:00'], ref: expect.any(String) });
    expect(await c.find(t, { id: '3' }, 5, false, true)).toHaveLength(1);
    expect(await c.find(t, { id: 9 }, 5, false)).toEqual([]);
  });
  it('a transaction gives its result; ODBC sources are read-only', async () => {
    expect(await c.transaction(async () => 7)).toBe(7);
    await expect(c.insert(tables[0]!, {})).rejects.toThrow('bc:invalidArgument');
  });
  it('Stop: the statement running ends bc:cancelled, the next call is lost and unsent (RemoteSources reconnects)', async () => {
    const d = await openOdbc([exe], params(), NOBODY);
    expect(await d.cancel()).toBe(false);
    const slow = d.count(d.plan(req('SELECT A.n FROM Big AS A, Big AS B, Big AS C, Big AS D WHERE A.n + B.n + C.n + D.n = 7')));
    await new Promise((r) => setTimeout(r, 200));
    expect(await d.cancel()).toBe(true);
    await expect(slow).rejects.toThrow('bc:cancelled');
    await expect(d.count(d.plan(req('SELECT n FROM Big')))).rejects.toMatchObject({ lost: true, unsent: true });
  });
  it('a missing helper and a failing driver say so', async () => {
    await expect(openOdbc([path.join(dir, 'none')], params(), NOBODY)).rejects.toThrow(`bc:linkUnavailable|odbcHelper|${path.join(dir, 'none')}`);
    await expect(openOdbc([exe], { connection: 'DSN=bc-no-such-dsn', user: '', label: 'x' }, NOBODY)).rejects.toThrow(/^bc:odbc\|failed\|x: /);
  });
});
