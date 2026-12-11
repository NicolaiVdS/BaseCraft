// The real helper (npm run build:odbc-helper) against BASECRAFT_ODBC_TEST_DRIVER (SQLite's ODBC driver in CI); skipped without
// either. SQLite's driver takes every byte it is sent as ISO-8859-1 and stores it as UTF-8 (reading returns the stored bytes):
// bytes written are checked in ASCII, bytes read past ASCII with a value SQLite stores itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { liveDriver } from '../../import/odbc.live';
import { readTable, readTables } from './catalog';
import { fromWire, toWire } from './charset';
import { openHelper, type Helper } from './helper';

const exe = path.resolve(__dirname, '../../../../build/odbc-helper', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'bc-odbc.exe' : 'bc-odbc');
const driver = liveDriver();
type Exec = { cursor?: number; columns?: [string, number, number, number, boolean][]; affected?: number };
type Fetch = { rows: (string | null)[][]; done: boolean };

describe.skipIf(!driver || !fs.existsSync(exe))('ODBC helper, live', () => {
  let dir: string; let h: Helper; let conn: Buffer;
  const exec = (sql: string, params: unknown[] = [], on = h) => on.call<Exec>('exec', { sql, params });
  const all = async (sql: string) => (await h.call<Fetch>('fetch', { cursor: (await exec(sql)).cursor, n: 100 })).rows;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bchelper-'));
    conn = Buffer.from(`Driver={${driver}};Database=${path.join(dir, 'h.db')}`);
    h = await openHelper([exe], conn);
    await exec('CREATE TABLE Pok (Partij INTEGER NOT NULL, Naam VARCHAR(30), Datum CHAR(4), Bedrag DOUBLE)');
    await exec('CREATE UNIQUE INDEX pok_partij ON Pok (Partij)');
  });
  afterAll(() => { h.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('reports the driver', () => {
    expect(h.info.dbms).toMatch(/SQLite/i);
    expect(h.info.txn).toBe(true);
  });
  it('parameters keep every byte; values come back as stored, raw; NULL stays NULL', async () => {
    const r = await exec('INSERT INTO Pok VALUES (?, ?, CAST(X\'0F0AE507\' AS TEXT), ?)', [
      { type: 4, value: '1' }, { type: 12, value: toWire(Buffer.from('a\nb\x0f\x1f"\\')) }, { type: 8, value: null }]);
    expect(r.affected).toBe(1);
    const c = await exec('SELECT Partij, Naam, Datum, Bedrag FROM Pok WHERE Partij = ?', [{ type: 4, value: '1' }]);
    expect(c.columns!.map((x) => x[0])).toEqual(['Partij', 'Naam', 'Datum', 'Bedrag']);
    const f = await h.call<Fetch>('fetch', { cursor: c.cursor, n: 10 });
    expect(f.done).toBe(true);
    expect(f.rows[0]![0]).toBe('1');
    expect(fromWire(f.rows[0]![1]!).toString('latin1')).toBe('a\nb\x0f\x1f"\\');
    expect(fromWire(f.rows[0]![2]!)).toEqual(Buffer.from([0x0f, 0x0a, 0xe5, 0x07]));
    expect(f.rows[0]![3]).toBeNull();
  });
  it('a cursor is read in pages', async () => {
    for (let i = 2; i <= 6; i++) await exec('INSERT INTO Pok (Partij) VALUES (?)', [{ type: 4, value: String(i) }]);
    const c = await exec('SELECT Partij FROM Pok ORDER BY Partij');
    const a = await h.call<Fetch>('fetch', { cursor: c.cursor, n: 4 });
    const b = await h.call<Fetch>('fetch', { cursor: c.cursor, n: 4 });
    expect([a.rows.flat(), a.done, b.rows.flat(), b.done]).toEqual([['1', '2', '3', '4'], false, ['5', '6'], true]);
    await expect(h.call('fetch', { cursor: c.cursor, n: 1 })).rejects.toThrow('bc:serverError|BC001|no such cursor');
  });
  it('a cursor skips rows without reading them', async () => {
    const c = await exec('SELECT Partij FROM Pok ORDER BY Partij');
    const a = await h.call<Fetch>('fetch', { cursor: c.cursor, n: 2, skip: 3 });
    expect(a.rows.flat()).toEqual(['4', '5']);
    const b = await h.call<Fetch>('fetch', { cursor: c.cursor, n: 2, skip: 5 });
    expect([b.rows, b.done]).toEqual([[], true]);
  });
  it('reports how the driver says Null sorts', () => {
    expect(h.info.nullsLow).toBe(false); // SQLite sorts Null lowest, its driver says SQL_NC_HIGH: the generator orders Null itself then
  });
  it('the affected count tells a hit from a miss', async () => {
    expect((await exec('UPDATE Pok SET Naam = ? WHERE Partij = ?', [{ type: 12, value: 'x' }, { type: 4, value: '2' }])).affected).toBe(1);
    expect((await exec('UPDATE Pok SET Naam = ? WHERE Partij = ?', [{ type: 12, value: 'x' }, { type: 4, value: '99' }])).affected).toBe(0);
  });
  it('a transaction commits or rolls back; a killed helper leaves nothing half done', async () => {
    await h.call('begin'); await exec('DELETE FROM Pok WHERE Partij = 3'); await h.call('rollback');
    await h.call('begin'); await exec('DELETE FROM Pok WHERE Partij = 4'); await h.call('commit');
    const k = await openHelper([exe], conn);
    await k.call('begin'); await exec('DELETE FROM Pok WHERE Partij = 5', [], k);
    k.kill();
    await new Promise((r) => setTimeout(r, 300));
    expect((await all('SELECT Partij FROM Pok ORDER BY Partij')).flat()).toEqual(['1', '2', '3', '5', '6']);
  });
  it('a SQL error is the driver\'s', async () => {
    await expect(exec('SELECT * FROM nope')).rejects.toThrow(/^bc:serverError\|/);
  });
  it('the catalog: tables, then one table as a RemoteTable with its key (a unique index: no primary key declared)', async () => {
    expect((await readTables(h)).map((t) => t.name)).toContain('Pok');
    const t = await readTable(h, { schema: '', remote: 'Pok' });
    expect(t).toMatchObject({ remote: 'Pok', key: ['Partij'] });
    expect(t!.design.fields.map((f) => f.name)).toEqual(['Partij', 'Naam', 'Datum', 'Bedrag']);
    expect(await readTable(h, { schema: '', remote: 'Nope' })).toBeNull();
  });
});
