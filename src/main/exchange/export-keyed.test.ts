// An export of a table read in its own order takes each page after the last record of the page before it (by key), not at
// an offset: an offset re-reads the table from its start for every page (1,000,000 records of 200 fields: 100 passes), and a
// record deleted meanwhile (exports run beside the other calls) would shift the next page past a record never written.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { readRows } from '../db/rows';
import { createTable, tableDesign } from '../db/schema';
import { Session } from '../session';
import { defaultExportSpec } from '../../shared/exchange';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { EXPORT_PAGE } from './export-text';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const ROWS = EXPORT_PAGE * 2 + 2000; // three pages
const spec = { ...defaultExportSpec(localeInfo('fr-FR')), hasHeader: false, encoding: 'utf-8' as const };
const words = { yes: 'Vrai', no: 'Faux' };

let dir = '', session: Session, db: DatabaseSync, out = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckeyed-'));
  session = Session.create(path.join(dir, 'k.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('T', [f('N', 'number')]));
  const ins = db.prepare('INSERT INTO "T" ("N") VALUES (?)');
  db.exec('BEGIN');
  for (let i = 1; i <= ROWS; i++) ins.run(i);
  db.exec('COMMIT');
  out = path.join(dir, 'out.csv');
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const written = () => fs.readFileSync(out, 'utf8').split('\r\n').filter(Boolean).map(Number);

describe('export of a table, page after page', () => {
  it('writes every record once, in the order of the table', async () => {
    const r = await session.exportText({ ref: { kind: 'table', name: 'T' } }, spec, out, words);
    expect(r).toMatchObject({ ok: true, rows: ROWS });
    expect(written()).toEqual(Array.from({ length: ROWS }, (_, i) => i + 1));
  });

  it('a record deleted while the export runs takes no other record out of the file', async () => {
    let deleted = false;
    const r = await session.exportText({ ref: { kind: 'table', name: 'T' } }, spec, out, words, async () => {
      if (!deleted) { deleted = true; await session.delete('T', [1]); } // after the first page: record 1 is already written
    });
    expect(r).toMatchObject({ ok: true, rows: ROWS });
    expect(written()).toEqual(Array.from({ length: ROWS }, (_, i) => i + 1));
  });

  it('a record added after the last one written is exported in its turn', async () => {
    let added = false;
    const r = await session.exportText({ ref: { kind: 'table', name: 'T' } }, spec, out, words, async () => {
      if (!added) { added = true; db.prepare('INSERT INTO "T" ("N") VALUES (?)').run(ROWS + 1); }
    });
    expect(r).toMatchObject({ ok: true, rows: ROWS + 1 });
    expect(written()).toEqual(Array.from({ length: ROWS + 1 }, (_, i) => i + 1));
  });

  it('ends on a table whose records fill its pages exactly', async () => {
    db.exec(`DELETE FROM "T" WHERE rowid > ${EXPORT_PAGE * 2}`);
    const r = await session.exportText({ ref: { kind: 'table', name: 'T' } }, spec, out, words);
    expect(r).toMatchObject({ ok: true, rows: EXPORT_PAGE * 2 });
    expect(written()).toEqual(Array.from({ length: EXPORT_PAGE * 2 }, (_, i) => i + 1));
  });

  it('a filter with Or keeps its meaning on the pages read after a key', async () => {
    // without its parentheses, « N <= 10 Or N > 6000 And rowid > ? » would write the first ten records again on the second page
    const r = await session.exportText({ ref: { kind: 'table', name: 'T' }, filter: [{ field: 'N', criteria: '<=10 Or >6000' }] }, spec, out, words);
    expect(r).toMatchObject({ ok: true, rows: 10 + ROWS - 6000 });
    expect(written()).toEqual([...Array.from({ length: 10 }, (_, i) => i + 1), ...Array.from({ length: ROWS - 6000 }, (_, i) => i + 6001)]);
  });

  it('keeps the filter of the datasheet on every page', async () => {
    const r = await session.exportText({ ref: { kind: 'table', name: 'T' }, filter: [{ field: 'N', criteria: '>100' }] }, spec, out, words);
    expect(r).toMatchObject({ ok: true, rows: ROWS - 100 });
    expect(written()).toEqual(Array.from({ length: ROWS - 100 }, (_, i) => i + 101));
  });

  it('a sorted export still follows its sort', async () => {
    const r = await session.exportText({ ref: { kind: 'table', name: 'T' }, sort: [{ field: 'N', dir: 'desc' }] }, spec, out, words);
    expect(r).toMatchObject({ ok: true, rows: ROWS });
    expect(written()).toEqual(Array.from({ length: ROWS }, (_, i) => ROWS - i));
  });
});

describe('readRows after a key', () => {
  it('gives the records that follow it, in the order of the table', () => {
    const page = readRows(db, tableDesign(db, 'T'), { offset: 0, limit: 3, after: 5000 });
    expect(page.rows.map((x) => x.rowid)).toEqual([5001, 5002, 5003]);
  });
  it('goes with a filter', () => {
    const page = readRows(db, tableDesign(db, 'T'), { offset: 0, limit: 2, after: 10, filter: [{ field: 'N', criteria: '>100' }] });
    expect(page.rows.map((x) => x.rowid)).toEqual([101, 102]);
  });
  it('is refused with a sort or an offset: the key follows the order of the table only', () => {
    expect(() => readRows(db, tableDesign(db, 'T'), { offset: 0, limit: 2, after: 10 }, 'fr-FR', [{ field: 'N', dir: 'desc' }])).toThrow('bc:invalidArgument');
    expect(() => readRows(db, tableDesign(db, 'T'), { offset: 5, limit: 2, after: 10 })).toThrow('bc:invalidArgument');
  });
});
