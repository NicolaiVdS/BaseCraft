// ODBC writes over the real helper, on SQLite's driver (BASECRAFT_ODBC_TEST_DRIVER, a file of its own: CI) and on a server of
// BASECRAFT_ODBC_TEST_CONNECTION (a full connection string, e.g. a local Pervasive: `Driver=Pervasive ODBC;ServerName=127.0.0.1;
// DBQ=BELKITEST`), whose bc_w_* tables are made and dropped here. Never a production database: these tests write.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { liveDriver } from '../../import/odbc.live';
import type { Connection, RemoteTable } from '../connector';
import { parseRowToken } from '../token';
import { openOdbc } from './driver';
import { openHelper, type Helper } from './helper';

const exe = path.resolve(__dirname, '../../../../build/odbc-helper', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'bc-odbc.exe' : 'bc-odbc');
const driver = liveDriver(), server = process.env.BASECRAFT_ODBC_TEST_CONNECTION ?? '';
const NOBODY = { user: '', password: '' };
const backends = [
  ...(driver ? [{ name: 'SQLite', connection: (dir: string) => `Driver={${driver}};Database=${path.join(dir, 'w.db')};Timeout=300` }] : []),
  ...(server ? [{ name: 'server', connection: () => server }] : []),
];
const TABLES = ['bc_w_items', 'bc_w_auto', 'bc_w_lines'];

describe.skipIf(!backends.length || !fs.existsSync(exe)).each(backends)('ODBC writes, live: $name', (b) => {
  let dir: string; let h: Helper; let c: Connection; let pervasive = false;
  const params = () => ({ connection: b.connection(dir), user: '', label: 'test', writable: true });
  const table = async (name: string) => (await c.table({ remote: name, name }))!;
  const run = (sql: string) => h.call('exec', { sql });
  const char5 = (s: string) => (pervasive ? s.padEnd(5) : s); // a CHAR(5) as read: Pervasive pads it (as Access shows it), SQLite does not
  const drop = async () => { for (const t of TABLES) await run(`DROP TABLE ${t}`).catch(() => undefined); };
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcodbcw-'));
    h = await openHelper([exe], Buffer.from(params().connection));
    pervasive = /pervasive|actian/i.test(h.info.dbms);
    await drop();
    await run('CREATE TABLE bc_w_items (Code CHAR(5) NOT NULL, Naam VARCHAR(20), Bedrag DECIMAL(10,2), Ja BIT NOT NULL, Dag DATE, Ts TIMESTAMP, Aantal REAL, PRIMARY KEY (Code))');
    await run(pervasive ? 'CREATE TABLE bc_w_auto (ID IDENTITY, Naam VARCHAR(20), PRIMARY KEY (ID))' : 'CREATE TABLE bc_w_auto (ID INTEGER PRIMARY KEY AUTOINCREMENT, Naam VARCHAR(20))');
    await run('CREATE TABLE bc_w_lines (OrderNr INTEGER NOT NULL, Regel SMALLINT NOT NULL, Naam VARCHAR(20), PRIMARY KEY (OrderNr, Regel))');
    c = await openOdbc([exe], params(), NOBODY);
  });
  afterAll(async () => {
    await c?.close();
    if (h) { await drop(); h.kill(); }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('insert: the row read back as stored, its token by key; a refusal is a field error', async () => {
    const t = await table('bc_w_items');
    expect(t.key).toEqual(['Code']);
    const r = await c.insert(t, { Code: 'A1', Naam: 'één', Bedrag: '12.50', Ja: 1, Ts: '2024-01-02 10:11:12', Aantal: 2.5 });
    expect(r).toMatchObject({ ok: true, values: [char5('A1'), 'één', expect.stringMatching(/^12\.50?$/), 1, null, '2024-01-02 10:11:12', 2.5] }); // SQLite keeps no scale
    expect(parseRowToken((r as { ref: string }).ref, ['Code'])?.keys.map((k) => k.trim())).toEqual(['A1']);
    expect(await c.insert(t, { Code: 'A1', Ja: 0 })).toEqual({ ok: false, errors: [{ field: pervasive ? '' : 'Code', code: 'duplicate' }] });
    expect(await c.insert(t, { Code: 'A2', Naam: 'x' })).toEqual({ ok: false, errors: [{ field: 'Ja', code: 'required' }] });
  });
  it('insert of a key the server numbers: AutoNumber on Pervasive (IDENTITY), the row found by the generated key', async () => {
    const t = await table('bc_w_auto');
    const r = await c.insert(t, { Naam: 'eerste' });
    if (pervasive) {
      expect(t.design.fields[0]!.props.type).toBe('autoNumber');
      expect(r).toMatchObject({ ok: true, values: [expect.any(Number), 'eerste'] });
      expect(parseRowToken((r as { ref: string }).ref, ['ID'])?.keys).toEqual([String((r as { values: number[] }).values[0])]);
    } else {
      expect(r).toMatchObject({ ok: true }); // SQLite's driver names the type INTEGER: no AutoNumber, the row as sent, no reference
    }
  });
  it('update: compared with the values as read; changed (with the row as it is), deleted; a key changed reads under the new key', async () => {
    const t = await table('bc_w_items');
    const r = await c.insert(t, { Code: 'U1', Naam: 'oud', Ja: 0, Dag: '2024-03-04 00:00:00' }) as { ok: true; ref: string; values: unknown[] };
    const asRead = Object.fromEntries(t.design.fields.map((fd, i) => [fd.name, r.values[i]!])) as Record<string, never>;
    const ok = await c.update(t, r.ref, { Naam: 'nieuw' }, asRead);
    expect(ok).toMatchObject({ ok: true, values: [char5('U1'), 'nieuw', null, 0, '2024-03-04 00:00:00', null, null] });
    const late = await c.update(t, r.ref, { Naam: 'te laat' }, asRead); // asRead still says 'oud'
    expect(late).toMatchObject({ ok: false, conflict: 'changed', current: [char5('U1'), 'nieuw', null, 0, '2024-03-04 00:00:00', null, null] });
    expect(await c.update(t, r.ref, {}, { ...asRead, Naam: 'nieuw' } as never)).toMatchObject({ ok: true }); // checked only
    const moved = await c.update(t, r.ref, { Code: 'U2' }) as { ok: true; ref: string };
    expect(parseRowToken(moved.ref, ['Code'])?.keys.map((k) => k.trim())).toEqual(['U2']);
    expect(await c.update(t, r.ref, { Naam: 'weg' })).toEqual({ ok: false, conflict: 'deleted' });
  });
  it('delete: by token, counted; over 100 rows in one transaction; a composite key', async () => {
    const t = await table('bc_w_lines');
    expect(t.key).toEqual(['OrderNr', 'Regel']);
    const refs: string[] = [];
    for (let i = 1; i <= 130; i++) refs.push(((await c.insert(t, { OrderNr: 7, Regel: i, Naam: `r${i}` })) as { ref: string }).ref);
    expect(await c.delete(t, refs.slice(0, 2))).toEqual({ ok: true, count: 2 });
    expect(await c.delete(t, refs)).toEqual({ ok: true, count: 128 });
    expect(await c.find(t, { OrderNr: 7 }, 5, false)).toEqual([]);
  });
  it('a transaction rolls back what it wrote; find with lock inside one keeps another writer out until it ends', async () => {
    const t = await table('bc_w_items');
    await expect(c.transaction(async () => { await c.insert(t, { Code: 'T1', Ja: 0 }); throw new Error('stop'); })).rejects.toThrow('stop');
    expect(await c.find(t, { Code: 'T1' }, 2, false, true)).toEqual([]); // exact: SQLite's driver has no UCASE
    const ins = await c.insert(t, { Code: 'L1', Ja: 0 }) as { ref: string };
    const other = await openOdbc([exe], params(), NOBODY);
    try {
      await c.transaction(async () => {
        expect(await c.find(t, { Code: 'L1' }, 2, true, true)).toHaveLength(1);
        await expect(other.update(t, ins.ref, { Naam: 'ander' })).rejects.toThrow(/^bc:serverError\|/); // Pervasive: Btrieve 84 (~8 s); SQLite: locked
      });
      expect(await other.update(t, ins.ref, { Naam: 'ander' })).toMatchObject({ ok: true });
    } finally { await other.close(); }
  }, 30_000);
  it('a text the source\'s character set cannot hold is refused before it is sent (Pervasive: Windows-1252)', async () => {
    const t = await table('bc_w_items');
    const r = c.insert(t, { Code: 'C1', Naam: 'łódź', Ja: 0 });
    if (pervasive) await expect(r).rejects.toThrow('bc:odbc|charset|ł');
    else expect(await r).toMatchObject({ ok: true, values: [char5('C1'), 'łódź', null, 0, null, null, null] });
  });
});
