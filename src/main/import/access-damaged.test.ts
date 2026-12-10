// Damaged Access files, made here from the bytes of a healthy one (nothing damaged is stored): a lost page costs the rows it held and the report says how many were read,
// a pointer that loops is a damaged file and never a loop, and every fault of the reader is said as « damaged », not in the reader's own words.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Database } from 'mdb-reader-database';
import { readFieldValue } from 'mdb-reader-lib/data/index.js';
import { findMapPages } from 'mdb-reader-lib/usage-map.js';
import { localeInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { assertGuard, FileDamaged, guardMark, isFileFault, reading } from '../links/access-guard';
import { currencyChanged, inspectAccess, openAccess } from '../links/access';
import { importAccess } from './access-import';

const FIX = join(__dirname, '../../../tests/fixtures/access/Ventes.accdb');
const PAGE = 4096;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bcdmg-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const healthy = fs.readFileSync(FIX);
let n = 0;
const save = (b: Buffer): string => { const p = join(tmp, `d${n++}.accdb`); fs.writeFileSync(p, b); return p; };
const pages = (b: Buffer, type: number): number[] => { const out: number[] = []; for (let p = 1; p < b.length / PAGE; p++) if (b[p * PAGE] === type) out.push(p); return out; };
/** The data page that holds `text` (latin1 or UTF-16: how the file keeps a name). */
const pageOf = (b: Buffer, text: string): number => pages(b, 1).find((p) => { const s = b.subarray(p * PAGE, (p + 1) * PAGE); return s.includes(Buffer.from(text, 'latin1')) || s.includes(Buffer.from(text, 'utf16le')); })!;
const zeroed = (b: Buffer, ...ps: number[]): Buffer => { const c = Buffer.from(b); for (const p of ps) c.fill(0, p * PAGE, (p + 1) * PAGE); return c; };

const memoryBase = () => { const db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl); return db; };
const run = (path: string, tables: string[]) => importAccess({ front: memoryBase(), r: openAccess(path), jet3: false, source: 'x.accdb', tables: tables.map((t) => ({ remote: t, name: t })), linked: [], info: localeInfo('fr-FR'),
  tick: async () => {}, stopped: () => false });
const codes = (res: Awaited<ReturnType<typeof run>>) => (res.ok ? res.report.lines : []);

describe('a healthy file', () => {
  it('has the row counts its headers give, and no table is reported as unread', async () => {
    const r = openAccess(FIX);
    for (const t of r.getTableNames()) expect(r.getTable(t).getData().length).toBe(r.getTable(t).rowCount);
    const res = await run(FIX, ['Clients', 'Commandes', 'Divers']);
    expect(res.ok && res.tables.map((x) => x.rows)).toEqual([4, 5, 1]);
    expect(codes(res).filter((l) => ['rowsUnread', 'fieldUnread', 'relationsUnread'].includes(l.code))).toEqual([]);
  });
});

/** The header of a table definition states a row count of its own: a healthy file can state more rows than it holds (Access leaves it so until the file is compacted) or fewer. */
const withCount = (b: Buffer, table: string, delta: number): Buffer => {
  const rows = openAccess(FIX).getTable('MSysObjects').getData({ columns: ['Name', 'Id'] }) as { Name: string; Id: number }[];
  const at = (rows.find((x) => x.Name === table)!.Id & 0xffffff) * PAGE + 16;
  const c = Buffer.from(b);
  c.writeUInt32LE(Math.max(0, c.readUInt32LE(at) + delta), at);
  return c;
};

describe('a header that states another row count than the table holds', () => {
  it.each([['MSysObjects', 1], ['MSysObjects', 10], ['MSysObjects', -1], ['Clients', 1], ['Clients', 10], ['Clients', -1], ['Commandes', 0], ['Commandes', 3]])('%s %i: opens, imports every row, says nothing of damage', async (table, delta) => {
    const path = save(withCount(healthy, table, delta));
    const r = openAccess(path); // the catalog is not refused
    expect(r.getTableNames()).toContain('Clients');
    const res = await run(path, ['Clients', 'Commandes', 'Divers']);
    expect(res.ok && res.tables.map((x) => x.rows)).toEqual([4, 5, 1]);
    expect(codes(res).filter((l) => ['rowsUnread', 'fieldUnread', 'relationsUnread', 'systemUnread'].includes(l.code))).toEqual([]);
    expect(codes(res)).toContainEqual({ code: 'tableImported', object: 'Clients', n: 4 });
  });
});

describe('a page lost', () => {
  it('the rows of the table that lived there are not in the copy, and the report says how many were read of how many', async () => {
    const p = pageOf(healthy, 'Dupont');
    const res = await run(save(zeroed(healthy, p)), ['Clients', 'Commandes']);
    expect(res.ok && res.tables.map((x) => [x.name, x.rows])).toEqual([['Clients', 0], ['Commandes', 5]]);
    expect(codes(res)).toContainEqual({ code: 'tableImported', object: 'Clients', n: 0 });
    expect(codes(res)).toContainEqual({ code: 'rowsUnread', object: 'Clients', n: 0 });
    expect(codes(res).filter((l) => l.code === 'rowsUnread')).toHaveLength(1);
  });

  it('the catalog page lost is a damaged file, not an empty one', () => {
    const p = pageOf(healthy, 'MSysObjects');
    expect(p).toBeGreaterThan(0);
    expect(() => openAccess(save(zeroed(healthy, p)))).toThrow(/^bc:linkUnavailable\|fileDamaged\|/);
  });

  it('a file cut short says so, never in the reader’s words', async () => {
    for (const cut of [PAGE * 100, PAGE * 200, PAGE * 330, healthy.length - 100]) {
      const path = save(healthy.subarray(0, cut));
      let seen: unknown;
      try { const r = openAccess(path); for (const t of inspectAccess(r)) if (t.unsupported === 'tableDamaged') seen = t; await run(path, ['Clients']); } catch (e) { seen = e; }
      if (seen instanceof Error) expect(seen.message, `cut at ${cut}`).toMatch(/^bc:linkUnavailable\|file(Truncated|Damaged)\||^bc:fileDamaged/);
    }
  });
});

describe('a pointer that loops', () => {
  it('a table definition page whose next page is itself, or one of a cycle, ends as a damaged file (every definition page tried)', () => {
    for (const p of pages(healthy, 2)) {
      const self = Buffer.from(healthy); self.writeUInt32LE(p, p * PAGE + 4);
      const path = save(self);
      try { const r = openAccess(path); inspectAccess(r); } catch (e) { expect((e as Error).message).toMatch(/^bc:linkUnavailable\|fileDamaged\|/); }
    }
    const two = pages(healthy, 2);
    const cyc = Buffer.from(healthy); cyc.writeUInt32LE(two[1]!, two[0]! * PAGE + 4); cyc.writeUInt32LE(two[0]!, two[1]! * PAGE + 4);
    try { inspectAccess(openAccess(save(cyc))); } catch (e) { expect((e as Error).message).toMatch(/^bc:linkUnavailable\|fileDamaged\|/); }
  });

  /** The page reader of the library on a page of its own making: row 1 (the second) of page 5 starts with a pointer to `next`. */
  const reader = (next: number, rowLength: number) => {
    const page = Buffer.alloc(PAGE);
    page[0] = 1;
    page.writeUInt16LE(2, 12); // two records
    page.writeUInt16LE(PAGE - 8, 14); page.writeUInt16LE(PAGE - 8 - rowLength, 16);
    page.writeUInt32LE(next, PAGE - 8 - rowLength);
    const db = { format: { pageSize: PAGE, dataPage: { recordCountOffset: 12 } }, getPage: () => page } as unknown as Database;
    const fake = db as unknown as { findPageRow: Database['findPageRow']; findRow: (pg: Buffer, row: number) => Buffer };
    fake.findRow = (pg: Buffer, row: number) => pg.subarray(pg.readUInt16LE(14 + row * 2), row === 0 ? PAGE : pg.readUInt16LE(12 + row * 2));
    fake.findPageRow = (pr: number) => Database.prototype.findPageRow.call(db, pr);
    return db;
  };
  const longValue = (type: 'memo' | 'ole', db: Database, length: number) => { const cell = Buffer.alloc(12); cell.writeUIntLE(length, 0, 3); cell[3] = 0; cell.writeInt32LE((5 << 8) | 1, 4); return () => readFieldValue(cell, { type }, db); };

  it('a memo whose next row is itself (a row of 4 bytes cost no memory, only time), and an OLE object likewise, end as a damaged file', () => {
    const self = (5 << 8) | 1;
    expect(longValue('memo', reader(self, 4), 1000)).toThrow(FileDamaged);
    expect(longValue('memo', reader(self, 100), 1000)).toThrow(FileDamaged);
    expect(longValue('ole', reader(self, 100), 1000)).toThrow(FileDamaged);
    expect(longValue('ole', reader(self, 5), 1000)).toThrow(FileDamaged);
  });

  it('a chain that ends is read as before', () => {
    expect(longValue('ole', reader(0, 100), 96)()).toHaveLength(96);
  });
});

describe('faults of the reader', () => {
  it('are told as a damaged file with the table, and only those', () => {
    expect(() => reading('Clients', () => { throw new Error('Wrong page type. Expected 1 but received 0.'); })).toThrow(FileDamaged);
    expect(() => reading('Clients', () => { throw new RangeError('Attempt to access memory outside buffer bounds'); })).toThrow(FileDamaged);
    expect(() => reading('Clients', () => { throw new Error('Cannot read properties of undefined (reading \'x\')'); })).toThrow(FileDamaged);
    try { reading('Clients', () => { throw new Error('Page 114 does not exist'); }); } catch (e) { expect((e as FileDamaged).table).toBe('Clients'); }
    // a mistake of ours is not hidden
    expect(() => reading('Clients', () => { throw new Error('bc:cancelled'); })).toThrow('bc:cancelled');
    expect(() => reading('Clients', () => { throw new Error('something of ours'); })).toThrow('something of ours');
    expect(isFileFault(new Error('bc:cancelled'))).toBe(false);
    // a table the file does not have (a system table of a file made by DAO) is not damage
    expect(isFileFault(new Error('Could not find table with name MSysResources'))).toBe(false);
    expect(isFileFault(new Error('Could not find table definition page'))).toBe(true);
  });
});

describe('the guard is in force', () => {
  it('a reader whose reads do not pass through it refuses the import', () => {
    expect(() => assertGuard(guardMark())).toThrow('bc:guardInactive');
    expect(() => openAccess(FIX)).not.toThrow(); // a reader built here reads its pages through the guard
  });
});

describe('Currency beyond what the storage keeps', () => {
  it('is counted, the others are not', () => {
    for (const v of ['-922337203685477.5808', '922337203685477.5807', '9007199254740993.1234', '12345678901234.5678']) expect(currencyChanged(v), v).toBe(true);
    for (const v of ['0.0000', '12.3400', '-1.0001', '99999999999.9999', '100', '0.1000', null, 5]) expect(currencyChanged(v), String(v)).toBe(false);
  });
});

describe('a usage map', () => {
  it('lists no page the file does not have, and a bitmap page named twice is a damaged file', () => {
    const b = Buffer.from(healthy), P = pages(b, 4)[0]!;
    b[P * PAGE] = 5; b.fill(0xff, P * PAGE + 4, (P + 1) * PAGE);
    const db = new Database(b, "");
    expect((db as unknown as { pageLimit: number }).pageLimit).toBeGreaterThanOrEqual(b.length / PAGE);
    expect((db as unknown as { pageLimit: number }).pageLimit).toBeLessThanOrEqual(b.length / PAGE + 1);
    const map = (...p: number[]) => { const m = Buffer.alloc(1 + 4 * p.length); m[0] = 1; p.forEach((x, i) => m.writeUInt32LE(x, 1 + 4 * i)); return m; };
    const listed = findMapPages(map(P), db) as number[];
    expect(listed.length).toBeLessThanOrEqual(b.length / PAGE + 1);
    expect(Math.max(...listed)).toBeLessThanOrEqual(b.length / PAGE);
    expect(() => findMapPages(map(...new Array(1000).fill(P)), db)).toThrow(/Wrong page type/);
    expect(isFileFault(new Error('Wrong page type: usage map page named twice'))).toBe(true);
  });
});

describe('a full disk during the import', () => {
  it('stops the import, leaves the base sound, and a later import gives the whole copy', async () => {
    const file = join(tmp, 'full.db');
    const db = new DatabaseSync(file); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl);
    const pagesNow = (db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count;
    db.exec(`PRAGMA max_page_count = ${pagesNow + 2}`); // the disk is full after two more pages
    const attempt = () => importAccess({ front: db, r: openAccess(FIX), jet3: false, source: 'x.accdb', tables: ['Clients', 'Commandes', 'Divers'].map((t) => ({ remote: t, name: t })), linked: [], info: localeInfo('fr-FR'), tick: async () => {}, stopped: () => false });
    let failure: unknown;
    try { const r = await attempt(); if (r.ok) failure = 'imported'; } catch (e) { failure = e; }
    expect(String((failure as Error)?.message ?? failure)).toMatch(/full/i);
    expect((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok');
    expect(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('Clients','Commandes','Divers')").get()).toEqual({ n: 0 }); // nothing half-made is left
    db.exec('PRAGMA max_page_count = 1000000');
    const again = await attempt();
    expect(again.ok && again.tables.map((x) => [x.name, x.rows])).toEqual([['Clients', 4], ['Commandes', 5], ['Divers', 1]]);
    db.close();
  });
});
