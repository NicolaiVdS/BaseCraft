import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { linkRows } from './links/store';
import { createTable } from './db/schema';
import { f, t } from '../shared/test-fixtures';
import { ReadOnlyError, Session } from './session';
import { MAX_EXCEL_BYTES } from '../shared/exchange';
import { defaultSpec, type ImportField, type ImportSpec } from '../shared/import-text';
import { localeInfo } from '../shared/locale-format';
import { writeXlsx } from '../../tests/e2e/fixtures/xlsx-fixture';
import { createDispatcher } from './db-host/host';
import type { HostReply } from './db-host/protocol';

let dir: string;
let fe: string;
let s: Session;
const opened: Session[] = [];
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const open = (p: string) => { const x = Session.open(p, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' }); opened.push(x); return x; };
const fld = (name: string, type: ImportField['type']): ImportField => ({ name, type, indexed: 'no', skip: false });
const fields = [fld('id', 'longInteger'), fld('nom', 'shortText')];
const spec = (o: Partial<ImportSpec> = {}): ImportSpec => ({ ...defaultSpec(localeInfo('fr-FR')), delimiter: ';', hasHeader: true, encoding: 'utf-8', fields, ...o });
const put = (n: string, data: string | Buffer) => { const p = join(dir, n); fs.writeFileSync(p, data); return p; };
const names = async (name: string) => (await s.page(name, { offset: 0, limit: 50 })).rows.map((r) => r.values[1]);
const rowOf = (name: string) => linkRows((s as unknown as { conn(): import('node:sqlite').DatabaseSync }).conn()).find((l) => l.name === name)!;

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcfile-')));
  fe = join(dir, 'front.basecraft');
  createBaseFile(fe, '0.0.0');
  s = open(fe);
});
afterEach(() => {
  for (const x of opened.splice(0)) x.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('linked text files', () => {
  it('links, reads, read-only', async () => {
    const p = put('Prix.csv', 'id;nom\r\n1;Café\r\n2;Thé');
    expect(s.linkTextFile(p, spec(), 'Prix', ['id', 'nom'])).toEqual({ ok: true });
    expect(s.listTables().find((t) => t.name === 'Prix')!.link).toMatchObject({ kind: 'text' });
    expect(await names('Prix')).toEqual(['Café', 'Thé']);
    expect((await s.describeSource({ kind: 'table', name: 'Prix' } as never)).updatable).toBe(false);
    await expect(s.insert('Prix', { nom: 'X' })).rejects.toThrow(ReadOnlyError);
    await expect(s.update('Prix', 1, { nom: 'X' })).rejects.toThrow(ReadOnlyError);
    await expect(s.delete('Prix', [1])).rejects.toThrow(ReadOnlyError);
    expect(fs.readFileSync(p, 'utf8')).toBe('id;nom\r\n1;Café\r\n2;Thé'); // never written
  });
  it('a domain function reads a linked text file, as a query does', async () => {
    const p = put('Prix.csv', ['id;nom', '1;Café', '2;Thé'].join(String.fromCharCode(13, 10)));
    expect(s.linkTextFile(p, spec(), 'Prix', ['id', 'nom'])).toEqual({ ok: true });
    expect((await s.domain({ fn: 'DLookup', expr: 'nom', domain: 'Prix', criteria: 'id=2' })).value).toEqual({ t: 'str', v: 'Thé' });
    expect((await s.domain({ fn: 'DCount', expr: '*', domain: '[Prix]', criteria: null })).value).toEqual({ t: 'num', v: 2 });
    expect((await s.domain({ fn: 'DSum', expr: 'id', domain: 'Prix', criteria: null })).value).toMatchObject({ t: 'num', v: 3 });
  });
  it('auto encoding is resolved and stored', () => {
    const p = put('l.csv', Buffer.from('id;nom\r\n1;Th\xe9', 'latin1'));
    s.linkTextFile(p, spec({ encoding: 'auto' }), 'L', null);
    const row = rowOf('L');
    expect(row.file && 'text' in row.file ? row.file.text.spec.encoding : 'auto').not.toBe('auto');
    expect(row.remote).toBe('l.csv');
  });
  it('name taken, file too large', () => {
    const p = put('a.csv', 'id;nom\r\n1;A');
    s.linkTextFile(p, spec(), 'Prix', null);
    expect(s.linkTextFile(p, spec(), 'prix', null)).toEqual({ ok: false, reason: 'nameExists', names: ['prix'] });
    const big = join(dir, 'big.csv');
    fs.closeSync(fs.openSync(big, 'w'));
    fs.truncateSync(big, MAX_EXCEL_BYTES + 1);
    expect(() => s.linkTextFile(big, spec(), 'Big', null)).toThrow('bc:fileTooLarge');
    expect(s.listLinks().map((l) => l.name)).toEqual(['Prix']);
  });
  it('relink to another text file; refused for a database', async () => {
    s.linkTextFile(put('a.csv', 'id;nom\r\n1;A'), spec(), 'T', ['id', 'nom']);
    const b = put('b.csv', 'id;nom\r\n1;B');
    expect(await s.relink(['T'], b)).toEqual({ ok: true });
    expect(await names('T')).toEqual(['B']);
    expect(rowOf('T').remote).toBe('b.csv');
    const other = join(dir, 'other.basecraft');
    createBaseFile(other, '0.0.0');
    expect(await s.relink(['T'], other)).toMatchObject({ ok: false, reason: 'unsupportedKind' });
  });
  it('converts to a local table', async () => {
    s.linkTextFile(put('a.csv', 'id;nom\r\n1;A\r\n2;B'), spec(), 'T', ['id', 'nom']);
    expect(s.convertLink('T')).toEqual({ ok: true });
    expect(s.listTables().find((t) => t.name === 'T')!.link).toBeUndefined();
    expect(await names('T')).toEqual(['A', 'B']);
  });
});

describe('linked Excel sheets', () => {
  const book = (p: string, rows: (string | number)[][], sheet = 'Feuil') => writeXlsx(p, [{ name: sheet, rows: [['id', 'nom'], ...rows] }]);
  it('reads, follows the file, Refresh Link rebuilds', async () => {
    const p = join(dir, 'b.xlsx');
    await book(p, [[1, 'A']]);
    expect(await s.linkExcelSheet(p, 'Feuil', true, fields, 'X', ['id', 'nom'])).toEqual({ ok: true });
    expect(await names('X')).toEqual(['A']);
    await expect(s.insert('X', { nom: 'Z' })).rejects.toThrow(ReadOnlyError);
    await book(p, [[1, 'A'], [2, 'B']]);
    fs.utimesSync(p, new Date(), new Date(Date.now() + 5000));
    await s.freshenFileLinks();
    expect(await names('X')).toEqual(['A', 'B']);
    expect((await s.refreshLinks(['X']))[0]!.state).toBe('ok'); // not cannotOpen: rebuilt before the state is read
    expect(await names('X')).toEqual(['A', 'B']);
  });
  it('file deleted: missingFile; back: read again', async () => {
    const p = join(dir, 'b.xlsx');
    await book(p, [[1, 'A']]);
    await s.linkExcelSheet(p, 'Feuil', true, fields, 'X', ['id', 'nom']);
    const keep = fs.readFileSync(p);
    fs.rmSync(p);
    await s.freshenFileLinks();
    expect(s.listLinks()[0]!.state).toBe('missingFile');
    fs.writeFileSync(p, keep);
    await s.freshenFileLinks();
    expect(await names('X')).toEqual(['A']);
  });
  it('relink refused when a sheet is missing or the target is no workbook', async () => {
    const p = join(dir, 'b.xlsx');
    await book(p, [[1, 'A']]);
    await s.linkExcelSheet(p, 'Feuil', true, fields, 'X', ['id', 'nom']);
    const q = join(dir, 'c.xlsx');
    await book(q, [[1, 'A']], 'Autre');
    expect(await s.relink(['X'], q)).toEqual({ ok: false, reason: 'missingTables', names: ['X'] });
    expect(await s.relink(['X'], put('t.csv', 'id;nom'))).toMatchObject({ ok: false, reason: 'unsupportedKind' });
  });
});

describe('host', () => {
  it('freshens before a request, never for open, and never throws', async () => {
    const calls: string[] = [];
    const target = { state: 1, freshenFileLinks: async () => { calls.push('f'); throw new Error('x'); }, ping: () => { calls.push('ping'); return 7; }, close: () => { calls.push('close'); } };
    const out: HostReply[] = [];
    const d = createDispatcher(() => { calls.push('open'); return target; }, (m) => out.push(m as HostReply), new Set(['ping', 'close']));
    await d({ id: 1, method: 'open', args: [{}] } as never);
    await d({ id: 2, method: 'ping', args: [] } as never);
    expect(calls).toEqual(['open', 'f', 'ping']);
    expect(out[1]).toMatchObject({ ok: true, value: 7 });
    await d({ id: 3, method: 'close', args: [] } as never);
    expect(calls).toEqual(['open', 'f', 'ping', 'close']);
  });
});

describe('an UPDATE through a join with a linked file as the child', () => {
  it('adds up every row of the child, as over local tables', async () => {
    const db = (s as unknown as { conn(): import('node:sqlite').DatabaseSync }).conn();
    createTable(db, t('Customers', [f('ID', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Total', 'number', { numberSize: 'double' })]));
    db.exec('INSERT INTO Customers VALUES (1,0),(2,0),(3,0)');
    const o = [fld('cid', 'longInteger'), fld('amount', 'longInteger')];
    expect(s.linkTextFile(put('Orders.csv', ['cid;amount', '1;120', '1;30', '2;80', '1;5'].join(String.fromCharCode(13, 10))), spec({ fields: o }), 'Orders', ['cid', 'amount'])).toEqual({ ok: true });
    s.setContentEnabled(s.activeContent().fingerprint, true);
    const r = await s.runAction({ kind: 'sql', sql: 'UPDATE Customers INNER JOIN Orders ON Customers.ID = Orders.cid SET Customers.Total = Nz(Customers.Total,0) + Nz(Orders.amount,0)' }, {}, { skipFailures: false, replaceTable: false });
    expect(r).toEqual({ ok: true, count: 4 });
    expect(db.prepare('SELECT Total FROM Customers ORDER BY ID').all().map((x) => Object.values(x)[0])).toEqual([155, 80, 0]);
  });
});
