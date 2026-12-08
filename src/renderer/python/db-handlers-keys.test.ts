// The recordset's list of records once a script changes a key (a key that is the rowid), over a real base: the handlers of Python's `db`
// with the real write layer, as the bridge notes the renumberings. The loops here are the ones data.py makes (positions, pages of 1,000).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BasecraftApi } from '../../shared/api';
import { saveObject } from '../../main/db/objects';
import type { RiskProbe } from '../../main/db/location-risk';
import { createTable, tableDesign } from '../../main/db/schema';
import { updateRow } from '../../main/db/write-layer';
import { localeInfo } from '../../shared/locale-format';
import { Session } from '../../main/session';
import { f, t } from '../../shared/test-fixtures';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });
const holder = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock('../bridge', () => ({ get api() { return holder.api; } }));
vi.mock('../i18n', () => ({ i18n: { language: 'en', exists: () => false, t: (k: string) => k } }));
import { clearRenumbered, noting } from '../renumbered';
import { dbHandlers } from './db-handlers';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string;
let session: Session;
let db: DatabaseSync;
let h: ReturnType<typeof dbHandlers>;
type Page = { rows: unknown[][]; rowids: { $bm: number }[]; total: number };

beforeEach(() => {
  clearRenumbered();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckeys-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  db.exec('PRAGMA synchronous = OFF');   // a commit per record would be the test's whole time
  createTable(db, t('K', [f('Code', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText')]));
  saveObject(db, 'query', 'QLow', { formatVersion: '1.0', sql: 'SELECT Code, Nom FROM K WHERE Code <= 6 ORDER BY Code DESC;' }, null);
  saveObject(db, 'query', 'QSort', { formatVersion: '1.0', sql: 'SELECT Code, Nom FROM K ORDER BY Nom DESC;' }, null);
  // rows.update is the write layer itself: a Session call costs 15 ms of its own
  const base = {
    tables: { list: async () => session.listTables() }, objects: { list: async (k: never) => session.listObjects(k), get: async () => ({}) },
    sources: { describe: (r: never, p: never) => session.describeSource(r, p), page: (r: never, q: never) => session.pageSource(r, q), save: (r: never, q: never) => session.saveSource(r, q) },
    rows: { insert: (tb: string, v: never) => session.insert(tb, v), update: (tb: string, id: number, c: never) => updateRow(db, tableDesign(db, tb), id, c, localeInfo('en-US')), delete: (tb: string, ids: never) => session.delete(tb, ids) },
    queries: {}, app: { getSettings: async () => ({ region: 'en-US' }) },
  };
  holder.api = { ...base, ...noting(base as unknown as BasecraftApi) };
  h = dbHandlers();
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const fill = (n: number) => { db.exec('BEGIN'); const i = db.prepare('INSERT INTO K VALUES (?, ?)'); for (let k = 1; k <= n; k++) i.run(k, 'k' + k); db.exec('COMMIT'); };
const open = async (src = 'K') => ((await h['db.open']!([src, null])) as { handle: number }).handle;
const page = (handle: number, offset: number, limit: number) => h['db.page']!([handle, offset, limit]) as Promise<Page>;
const save = (handle: number, mark: unknown, values: Record<string, unknown>) => h['db.save']!([handle, mark, values]);
const all = () => db.prepare('SELECT Code, Nom FROM K ORDER BY Nom').all() as { Code: number; Nom: string }[];
const nomNum = (s: string) => Number(s.slice(1));
/** `for row in rs:` as data.py makes it: pages of 1,000 at the position after the records seen. */
async function each(handle: number, body: (values: unknown[], mark: unknown) => Promise<void>) {
  for (let next = 0; ;) {
    const p = await page(handle, next, 1000);
    for (let i = 0; i < p.rows.length; i++) { await body(p.rows[i]!, p.rowids[i]); next++; }
    if (p.rows.length < 1000) return;
  }
}

describe('a recordset that changes keys keeps its records in the order it had', () => {
  it('1,100 records, one formula: the iterator handles each once (pages of 1,000)', async () => {
    fill(1100);
    const seen: string[] = [];
    const handle = await open();
    await each(handle, async (v, mark) => { seen.push(v[1] as string); await save(handle, mark, { Code: (v[0] as number) + 100000 }); });
    expect(seen).toHaveLength(1100);
    expect(new Set(seen).size).toBe(1100);
    expect(all().map((r) => r.Code - 100000)).toEqual(all().map((r) => nomNum(r.Nom)));   // every record moved, each by its own
  });

  it('400 records, the order reversed (1000000 - Code), the cursor reads record by record', async () => {
    fill(400);
    const handle = await open(), seen: string[] = [];
    for (let pos = 0; pos < 400; pos++) {
      const p = await page(handle, pos, 1);
      seen.push(p.rows[0]![1] as string);
      await save(handle, p.rowids[0], { Code: 1000000 - (p.rows[0]![0] as number) });
    }
    expect(new Set(seen).size).toBe(400);
    expect(all().map((r) => 1000000 - r.Code)).toEqual(all().map((r) => nomNum(r.Nom)));
  });

  it('the cursor, with deletes and inserts by other means meanwhile: each record once, a record added not seen', async () => {
    fill(60);
    const handle = await open();
    const seen: string[] = [];
    let total = 60;
    for (let pos = 0; pos < total; pos++) {
      const p = await page(handle, pos, 1);
      if (!p.rows.length) break;
      const nom = p.rows[0]![1] as string, i = nomNum(nom);
      seen.push(nom);
      if (i % 10 === 0) { db.exec(`DELETE FROM K WHERE Nom = 'k${i + 5}'`); db.exec(`INSERT INTO K VALUES (${9000000 + i}, 'new${i}')`); }
      await save(handle, p.rowids[0], { Code: (p.rows[0]![0] as number) + 100000 });
      total = (await page(handle, pos, 1)).total;   // the list's length, records gone passed over
    }
    const deleted = new Set([15, 25, 35, 45, 55].map((i) => 'k' + i));
    expect(seen).toEqual(Array.from({ length: 60 }, (_, j) => 'k' + (j + 1)).filter((x) => !deleted.has(x)));
    expect(all().filter((r) => r.Nom.startsWith('new'))).toHaveLength(6);
  });

  it('a query with a criterion and a sorted query: a record that leaves the criterion stays in place', async () => {
    fill(8);
    const low = await open('QLow'), seen: string[] = [];
    await each(low, async (v, mark) => { seen.push(v[1] as string); await save(low, mark, { Code: (v[0] as number) + 1000 }); });
    expect(seen).toEqual(['k6', 'k5', 'k4', 'k3', 'k2', 'k1']);
    expect(all().map((r) => r.Code).sort((a, b) => a - b)).toEqual([7, 8, 1001, 1002, 1003, 1004, 1005, 1006]);
    const sorted = await open('QSort'), s2: string[] = [];
    await each(sorted, async (v, mark) => { s2.push(v[1] as string); await save(sorted, mark, { Code: 5000 - (v[0] as number) }); });
    expect(s2).toEqual(['k8', 'k7', 'k6', 'k5', 'k4', 'k3', 'k2', 'k1']);
  });

  it('a recordset that never changes a key is not held by a list, another recordset follows its bookmark', async () => {
    fill(5);
    const a = await open(), b = await open();
    const mark = (await page(b, 2, 1)).rowids[0];
    expect(((await page(b, 0, 10)) as Page & { frozen?: boolean }).frozen).toBeUndefined();
    await save(a, (await page(a, 2, 1)).rowids[0], { Code: 50 });       // k3: 3 -> 50
    await save(a, (await page(a, 3, 1)).rowids[0], { Code: 3 });        // k4 takes the number 3
    await save(b, mark, { Nom: 'B3' });                                 // b's bookmark is still k3, not the record that has 3 now
    expect(all().find((r) => r.Nom === 'B3')?.Code).toBe(50);
  });

  it('the numbers alone are asked, in the recordset order, 100,000 at a time', async () => {
    fill(5);
    const spy = vi.spyOn((holder.api as { sources: { page: (r: unknown, q: unknown) => Promise<unknown> } }).sources, 'page');
    const handle = await open();
    await save(handle, (await page(handle, 0, 1)).rowids[0], { Code: 77 });
    const asked = spy.mock.calls.map((c) => c[1] as { keysOnly?: boolean; limit: number }).filter((q) => q.keysOnly);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.limit).toBeGreaterThanOrEqual(100_000);
  });
});
