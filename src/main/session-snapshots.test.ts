// A sorted page comes from a snapshot of the sorted rowids until something is written (rows.ts): whatever writes, the next sorted page must be the sorted table as it is now.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { Session } from './session';
import { defaultSpec, type ImportField } from '../shared/import-text';
import { localeInfo } from '../shared/locale-format';
import { f, t } from '../shared/test-fixtures';

let dir: string;
let fe: string;
let s: Session;
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const T = 'Items';
const design = t(T, [f('Id', 'autoNumber'), f('Qte', 'number'), f('Le', 'dateTime'), f('Px', 'currency'), f('Nom', 'shortText')]);

beforeEach(async () => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcsnap-')));
  fe = join(dir, 'front.basecraft');
  createBaseFile(fe, '0.0.0');
  s = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' });
  expect(await s.saveTable({ originalName: null, design, mapping: [], allowDataLoss: false })).toEqual({ ok: true });
  for (let i = 0; i < 12; i++) await s.insert(T, { Qte: (i * 7) % 10, Le: `2024-0${1 + (i % 9)}-1${i % 9}`, Px: i / 4, Nom: `n${i % 4}` });
});
afterEach(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const SORTS = [{ field: 'Qte', dir: 'asc' as const }, { field: 'Le', dir: 'desc' as const }, { field: 'Px', dir: 'asc' as const }, { field: 'Nom', dir: 'asc' as const }];
/** The sorted rowids of the table as one session read, against the same read after a fresh look at the data (the unsorted rows sorted here, ties by rowid). */
async function check(label: string, table = T): Promise<void> {
  const all = (await s.pageSource({ kind: 'table', name: table }, { offset: 0, limit: 500 }));
  const fields = (await s.describeSource({ kind: 'table', name: table })).fields.map((x) => x.name);
  for (const sort of SORTS) {
    const col = fields.indexOf(sort.field);
    if (col < 0) continue;
    const sorted = await s.pageSource({ kind: 'table', name: table }, { offset: 0, limit: 500, sort: [sort] });
    const rows = all.rows.map((r, i) => ({ v: r[col] as number | string | null, id: all.rowids![i] as number }));
    const k = (v: number | string | null) => (v === null ? '' : typeof v === 'number' ? v : String(v).toLowerCase());
    rows.sort((a, b) => {
      const x = k(a.v), y = k(b.v);
      const c = x === y ? 0 : x === '' ? -1 : y === '' ? 1 : x < y ? -1 : 1;
      return (sort.dir === 'desc' ? -c : c) || (sort.dir === 'desc' ? b.id - a.id : a.id - b.id);
    });
    expect(sorted.rowids, `${label}: ${sort.field} ${sort.dir}`).toEqual(rows.map((r) => r.id));
  }
}

describe('sorted pages after every kind of write', () => {
  it('this session: insert, update, delete, undo of an edit, append from another table', async () => {
    await check('first');
    await s.insert(T, { Qte: 5, Le: '2023-05-05', Px: 9, Nom: 'z' });
    await check('insert');
    await s.update(T, 3, { Qte: 99, Px: -1 });
    await check('update');
    await s.delete(T, [2, 4]);
    await check('delete');
    await s.update(T, 3, { Qte: 3, Px: 0.5 }); // the edit undone by writing the old values back
    await check('undo');
    expect(await s.saveTable({ originalName: null, design: t('Copy', [f('Id', 'autoNumber'), f('Qte', 'number'), f('Le', 'dateTime'), f('Px', 'currency'), f('Nom', 'shortText')]), mapping: [], allowDataLoss: false })).toEqual({ ok: true });
    await s.insert('Copy', { Qte: 1, Nom: 'c' });
    await check('copy', 'Copy');
    await s.appendTable('Copy', T);
    await check('append');
  });
  it('a cascade delete and a table design change', async () => {
    expect(await s.saveTable({ originalName: null, design: t('Kids', [f('Id', 'autoNumber'), f('Item', 'number', { numberSize: 'longInteger' }), f('Qte', 'number')]), mapping: [], allowDataLoss: false })).toEqual({ ok: true });
    for (let i = 0; i < 6; i++) await s.insert('Kids', { Item: 1 + (i % 3), Qte: 6 - i });
    await check('kids', 'Kids');
    await s.delete(T, [1]);
    await check('main after delete');
    await check('kids again', 'Kids');
  });
  it('another connection to the file (another window or computer) writes', async () => {
    await check('before');
    const other = new DatabaseSync(fe);
    other.exec(`UPDATE "${T}" SET "Qte" = 100 - rowid, "Px" = rowid * 3 WHERE rowid % 2 = 0`);
    other.exec(`INSERT INTO "${T}" ("Qte") VALUES (42)`);
    other.close();
    await check('after the other connection');
  });
  it('a linked CSV that changes, and a table reached through a link', async () => {
    const csv = join(dir, 'l.csv');
    fs.writeFileSync(csv, 'id;qte\n1;5\n2;3\n3;9\n');
    const fld = (name: string, type: ImportField['type']): ImportField => ({ name, type, indexed: 'no', skip: false });
    expect(s.linkTextFile(csv, { ...defaultSpec(localeInfo('fr-FR')), delimiter: ';', hasHeader: true, encoding: 'utf-8', fields: [fld('id', 'longInteger'), fld('qte', 'longInteger')] }, 'L', ['id', 'qte'])).toEqual({ ok: true });
    const rowids = async () => (await s.pageSource({ kind: 'table', name: 'L' }, { offset: 0, limit: 50, sort: [{ field: 'qte', dir: 'asc' }] })).rows.map((r) => r[1]);
    expect(await rowids()).toEqual([3, 5, 9]);
    fs.writeFileSync(csv, 'id;qte\n1;50\n2;30\n3;9\n4;1\n');
    fs.utimesSync(csv, new Date(), new Date(Date.now() + 5000));
    await s.refreshLinks(['L']);
    expect(await rowids()).toEqual([1, 9, 30, 50]);
  });
  it('a filter with Date() or Now() is read again at each page (never a snapshot)', async () => {
    const sort = [{ field: 'Qte', dir: 'asc' as const }];
    const page = async (criteria: string) => (await s.pageSource({ kind: 'table', name: T }, { offset: 0, limit: 50, sort, filter: [{ field: 'Le', criteria }] })).rows.length;
    await s.insert(T, { Qte: 1, Le: '2000-01-01' });
    const before = await page('<Date()');
    expect(before).toBeGreaterThan(0);
    // the clock moves between two pages with no write: only the rows kept by the criterion at that moment may come back
    const real = Date;
    const later = new real('2024-02-20T00:00:00Z').getTime();
    const fake = class extends real { constructor(...a: unknown[]) { super(...((a.length ? a : [later]) as [number])); } static now() { return later; } } as unknown as DateConstructor;
    globalThis.Date = fake;
    try { expect(await page('<Date()')).toBeLessThan(before); }
    finally { globalThis.Date = real; }
    expect(await page('<Date()')).toBe(before);
  });
});
