import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session, type SessionDeps } from '../session';
import { stats } from './text-keys';
import type { RiskProbe } from './location-risk';
import { f, t } from '../../shared/test-fixtures';

let dir: string;
let s: Session;
const probe: RiskProbe = { platform: 'linux', env: {}, homedir: '/home/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const save = (design: ReturnType<typeof t>) => s.saveTable({ originalName: null, design, mapping: [], allowDataLoss: false });
const keys = (table: string) => (s as unknown as { db: import('node:sqlite').DatabaseSync }).db.prepare(`SELECT count(*) AS n FROM bc_keys WHERE tbl = ?`).get(table) as { n: number };
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckS-')); s = Session.create(path.join(dir, 'b.basecraft'), deps); });
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const dup = { ok: false, errors: [{ field: 'Code', code: 'duplicate' }] };

describe('text keys through the session: every way of writing, and the life of the table', () => {
  beforeEach(async () => { await save(t('K', [f('Code', 'shortText', { primaryKey: true, indexed: 'yesNoDuplicates' }), f('Nom', 'shortText')])); });
  it('a datasheet entry, Python (exact) and an append query are all refused as duplicates', async () => {
    expect(await s.insert('K', { Code: 'abc', Nom: 'x' })).toMatchObject({ ok: true });
    expect(await s.insert('K', { Code: 'ABC ' })).toMatchObject(dup);
    expect(await s.insert('K', { Code: 'Abc' }, true)).toMatchObject(dup);
    await save(t('Src', [f('Code', 'shortText'), f('Nom', 'shortText')]));
    await s.insert('Src', { Code: 'ABC' }); await s.insert('Src', { Code: 'new' });
    expect(await s.appendTable('Src', 'K')).toEqual({ appended: 1, refused: 1 });
  });
  it('a copy has its own keys; a rename carries them; a drop and an emptied table leave none', async () => {
    await s.insert('K', { Code: 'abc' });
    expect(s.copyTable('K', 'K2')).toEqual({ ok: true });
    expect(await s.insert('K2', { Code: 'ABC' })).toMatchObject({ ok: false });
    expect(keys('K2').n).toBe(1);
    await s.renameTable('K2', 'K3');
    expect(await s.insert('K3', { Code: 'Abc' })).toMatchObject({ ok: false });
    expect(s.dropTable('K3')).toEqual({ ok: true });
    expect(keys('K3').n).toBe(0);
    const id = ((await s.page('K', { offset: 0, limit: 1 })).rows[0]!.rowid) as number;
    await s.delete('K', [id]);
    expect(keys('K').n).toBe(0);
    expect(await s.insert('K', { Code: 'ABC' })).toMatchObject({ ok: true });
  });
  it('a change of the type of the key field takes the keys off, and back to text puts them again', async () => {
    await s.insert('K', { Code: 'abc' });
    const d = s.tableDesign('K');
    const asNumber = d.fields.map((x) => (x.name === 'Code' ? { ...x, props: { ...x.props, type: 'number' as const, numberSize: 'longInteger' as const, primaryKey: false, indexed: 'yesNoDuplicates' as const } } : x));
    expect(await s.saveTable({ originalName: 'K', allowDataLoss: true, design: { ...d, fields: asNumber }, mapping: d.fields.map((x) => ({ name: x.name, sourceName: x.name })) })).toMatchObject({ ok: true });
    expect(keys('K').n).toBe(0);
    const d2 = s.tableDesign('K');
    const asText = d2.fields.map((x) => (x.name === 'Code' ? { ...x, props: { ...x.props, type: 'shortText' as const, size: 50 } } : x));
    expect(await s.saveTable({ originalName: 'K', allowDataLoss: true, design: { ...d2, fields: asText }, mapping: d2.fields.map((x) => ({ name: x.name, sourceName: x.name })) })).toMatchObject({ ok: true });
    await s.insert('K', { Code: 'XYZ' });
    expect(await s.insert('K', { Code: 'xyz' })).toMatchObject({ ok: false });
  });
  it('a session only BaseCraft wrote never rebuilds the keys at the next one (every commit of a session is accounted for)', async () => {
    const p = path.join(dir, 'b.basecraft');
    await s.insert('K', { Code: 'abc' });
    s.saveColumnWidths('K', { Code: 2000 } as never);       // layouts and options: autocommit writes outside tx.ts
    await s.compact();                                         // a new file under the same connection
    await s.insert('K', { Code: 'def' });
    const before = stats.rebuilds;
    s.close();
    s = Session.open(p, deps);
    expect(await s.insert('K', { Code: 'ghi' })).toMatchObject({ ok: true });
    expect(await s.insert('K', { Code: 'ABC' })).toMatchObject({ ok: false });
    s.close();
    s = Session.open(p, deps);                                 // a session that only reads, then closes
    s.close();
    s = Session.open(p, deps);
    expect(await s.insert('K', { Code: 'jkl' })).toMatchObject({ ok: true });
    expect(stats.rebuilds).toBe(before);
  });
  it('another program wrote: the next session rebuilds once, and a duplicate it made is refused', async () => {
    const p = path.join(dir, 'b.basecraft');
    await s.insert('K', { Code: 'abc' });
    s.close();
    const other = new (await import('node:sqlite')).DatabaseSync(p);
    other.exec(`INSERT INTO "K" ("Code") VALUES ('XYZ')`); other.close();
    const before = stats.rebuilds;
    s = Session.open(p, deps);
    expect(await s.insert('K', { Code: 'xyz' })).toMatchObject({ ok: false });
    expect(stats.rebuilds).toBe(before + 1);
  });
  it('another program wrote near-duplicates: the table leaves the rule, the first write says so once, and the web log and the command line say it too', async () => {
    const p = path.join(dir, 'b.basecraft');
    await s.insert('K', { Code: 'abc' });
    s.close();
    const other = new (await import('node:sqlite')).DatabaseSync(p);
    other.exec(`INSERT INTO "K" ("Code") VALUES ('ABC')`); other.close();
    s = Session.open(p, deps);
    const r = await s.insert('K', { Code: 'new' });
    expect(r).toMatchObject({ ok: true, keyNotices: [{ table: 'K', field: 'Code' }] });
    expect([...(r as { keyNotices: { values: string[] }[] }).keyNotices[0]!.values].sort()).toEqual(['ABC', 'abc']);
    expect(await s.insert('K', { Code: 'newer' })).not.toHaveProperty('keyNotices'); // once
    expect(await s.insert('K', { Code: 'Abc' })).toMatchObject({ ok: true }); // the key compares exactly until the values are corrected
    const { ENTRY_HANDLERS } = await import('../../server/served');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = await ENTRY_HANDLERS.rowsInsert({ call: async () => ({ ok: true, rowid: 1, values: [], keyNotices: [{ table: 'K', field: 'Code', values: ['abc', 'ABC'] }] }) }, ['K', {}]) as Record<string, unknown>;
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('K.Code')); expect(out).not.toHaveProperty('keyNotices');
    warn.mockRestore();
  });
  it('a paste then its undo (rows entered, then deleted) frees the keys; a data macro that creates a duplicate record is refused by the key', async () => {
    const ids: number[] = [];
    for (const c of ['p1', 'p2', 'p3']) ids.push(((await s.insert('K', { Code: c })) as { rowid: number }).rowid);
    await s.delete('K', ids);
    for (const c of ['P1', 'P2', 'P3']) expect(await s.insert('K', { Code: c })).toMatchObject({ ok: true });
    await save(t('Src', [f('Nom', 'shortText')]));
    s.saveDataMacros('Src', { events: { afterInsert: { formatVersion: '1.0', items: [{ k: 'action', action: 'CreateRecord', args: { TableName: 'K', Values: 'Code = "p1"' } }] } } } as never);
    await s.insert('Src', { Nom: 'x' });
    expect(await s.count('K')).toBe(3); // the macro's record would have been « P1 » again: refused
  });
  it('a multivalued table (a table of values of a field) keeps its keys apart from the parent table', async () => {
    await save(t('Parent', [f('Code', 'shortText', { primaryKey: true, indexed: 'yesNoDuplicates' })]));
    await save(t('Parent_Values', [f('Parent', 'shortText'), f('Value', 'shortText')]));
    await s.insert('Parent', { Code: 'abc' });
    expect(await s.insert('Parent_Values', { Parent: 'abc', Value: 'x' })).toMatchObject({ ok: true });
    expect(await s.insert('Parent_Values', { Parent: 'ABC', Value: 'x' })).toMatchObject({ ok: true }); // no key on its own fields
    expect(await s.insert('Parent', { Code: 'ABC' })).toMatchObject({ ok: false });
  });
});
