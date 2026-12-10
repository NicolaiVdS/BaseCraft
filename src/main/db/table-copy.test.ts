import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session, type SessionDeps } from '../session';
import type { RiskProbe } from './location-risk';
import { f, t } from '../../shared/test-fixtures';
import { reconcile } from './schema';

let dir: string;
let s: Session;
const probe: RiskProbe = { platform: 'linux', env: {}, homedir: '/home/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const save = (design: ReturnType<typeof t>) => s.saveTable({ originalName: null, design, mapping: [], allowDataLoss: false });
const count = (n: string) => s.count(n);

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bccopy-')); s = Session.create(path.join(dir, 'b.basecraft'), deps); });
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('table copy modes and append', () => {
  it('structure only: same design, no rows', async () => {
    await save(t('Clients', [f('Nom', 'shortText'), f('Solde', 'currency')]));
    await s.insert('Clients', { Nom: 'A', Solde: 1 });
    expect(s.copyTable('Clients', 'C2', 'structure')).toEqual({ ok: true });
    expect(await count('C2')).toBe(0);
    expect(s.tableDesign('C2').fields).toEqual(s.tableDesign('Clients').fields);
    expect(s.copyTable('Clients', 'C3')).toEqual({ ok: true });
    expect(await count('C3')).toBe(1);
  });

  it('the data macros go with the copy, with or without the rows, and do not run for them (measured in Access)', async () => {
    await save(t('Clients', [f('Nom', 'shortText')]));
    s.saveDataMacros('Clients', { events: { afterInsert: { formatVersion: '1.0', items: [{ k: 'action', action: 'LogEvent', args: { Description: '"x"' } }] } } });
    await s.insert('Clients', { Nom: 'A' });
    expect(s.copyTable('Clients', 'C2')).toEqual({ ok: true });
    expect(s.copyTable('Clients', 'C3', 'structure')).toEqual({ ok: true });
    for (const n of ['C2', 'C3']) expect(s.dataMacros(n)).toEqual(s.dataMacros('Clients'));   // the text as it is (Access: the table names in it are not rewritten, measured)
    expect(await count('C2')).toBe(1);
  });

  it('append maps by name, renumbers AutoNumber and counts refusals', async () => {
    await save(t('Src', [f('Nom', 'shortText'), f('Montant', 'currency'), f('Jour', 'dateTime'), f('Ok', 'yesNo')]));
    await save(t('Dst', [f('N', 'autoNumber'), f('nom', 'shortText'), f('Montant', 'currency', { validationRule: '>0' }), f('Extra', 'shortText'), f('Jour', 'dateTime'), f('Ok', 'yesNo')]));
    await s.insert('Src', { Nom: 'a', Montant: 5, Jour: '2024-03-05', Ok: true });
    await s.insert('Src', { Nom: 'b', Montant: -1 });
    await s.insert('Src', { Nom: 'c', Montant: 7 });
    expect(await s.appendTable('Src', 'Dst')).toEqual({ appended: 2, refused: 1 });
    expect(await count('Dst')).toBe(2);
    const rows = (await s.page('Dst', { offset: 0, limit: 10, filter: [] })).rows.map((r) => r.values);
    expect(rows[0]).toEqual([1, 'a', 5, null, expect.stringContaining('2024-03-05'), 1]);
    expect(rows[1]![0]).toBe(2);
    expect(await s.appendTable('Src', 'Src')).toEqual({ appended: 0, refused: 0 }); // never into itself
  });
  it('append never sees a bigint: node:sqlite (readBigInts off) refuses an integer beyond 2^53 when the source is read', async () => {
    await save(t('Dst', [f('Nb', 'number', { numberSize: 'double' })]));
    const db = (s as unknown as { db: import('node:sqlite').DatabaseSync }).db;
    db.exec('CREATE TABLE "Src" ("Nb" INTEGER)'); // another tool's table: an integer of any size
    reconcile(db);
    db.prepare('INSERT INTO "Src" ("Nb") VALUES (?)').run(9007199254740993n);
    await expect(s.appendTable('Src', 'Dst')).rejects.toMatchObject({ code: 'ERR_OUT_OF_RANGE' });
    expect(await count('Dst')).toBe(0); // read before any insert: nothing appended, never a rounded copy
  });

  it('AutoNumber of a copy: with data it goes on from its own largest number, structure only starts at 1, never a number that exists (table-design-10)', async () => {
    await save(t('Orig', [f('N', 'autoNumber'), f('x', 'shortText')]));
    for (const x of ['a', 'b', 'c', 'd']) await s.insert('Orig', { x });
    await s.delete('Orig', [3, 4]); // the counter of Orig stays at 4
    expect(s.copyTable('Orig', 'CopyData')).toEqual({ ok: true });
    expect(s.copyTable('Orig', 'CopyStruct', 'structure')).toEqual({ ok: true });
    expect((await s.insert('CopyData', { x: 'n' })) as { rowid: number }).toMatchObject({ rowid: 3 }); // its own maximum (2) + 1
    expect((await s.insert('CopyStruct', { x: 'n' })) as { rowid: number }).toMatchObject({ rowid: 1 });
    expect((await s.insert('Orig', { x: 'n' })) as { rowid: number }).toMatchObject({ rowid: 5 }); // the original never reuses a number before a compaction
  });

  it('Compact and Repair gives the numbers of deleted last records again: the next is the largest + 1', async () => {
    await save(t('Orig', [f('N', 'autoNumber'), f('x', 'shortText')]));
    for (const x of ['a', 'b', 'c', 'd']) await s.insert('Orig', { x });
    await s.delete('Orig', [3, 4]);
    expect(((await s.compact()) as { ok: boolean }).ok).toBe(true);
    expect((await s.insert('Orig', { x: 'n' })) as { rowid: number }).toMatchObject({ rowid: 3 });
    await s.delete('Orig', [1]); // a hole before the largest: never filled
    expect(((await s.compact()) as { ok: boolean }).ok).toBe(true);
    expect((await s.insert('Orig', { x: 'm' })) as { rowid: number }).toMatchObject({ rowid: 4 });
  });
});
