// A script's transaction over every kind of data the base keeps: attachments, a multivalued field, a text key (bc_keys), a relation with cascades, AutoNumber.
// Committed, it leaves exactly what the same work leaves without a transaction; rolled back, exactly what was there before, integrity_check ok. Killed or closed
// meanwhile, nothing of it stays. Seen from another process: the write is refused as busy (bc:busy), never half done.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from './db/location-risk';
import { Session } from './session';
import { createBaseFile, openBaseFile } from './db/file-format';
import { setBusyRetry, inTransaction } from './db/tx';
import { createTable, tableDesign } from './db/schema';
import { insertRow } from './db/write-layer';
import { localeInfo } from '../shared/locale-format';
import { f, t } from '../shared/test-fixtures';
import type { RowRef } from '../shared/api';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps = (id: string) => ({ appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: id });
const conn = (s: Session) => (s as unknown as { conn(): DatabaseSync }).conn();
let dir: string;
const open: Session[] = [];
const fresh = async (name: string): Promise<Session> => {
  const p = join(dir, name);
  const s = Session.create(p, deps(name));
  open.push(s);
  const save = (design: ReturnType<typeof t>) => s.saveTable({ originalName: null, design, mapping: [], allowDataLoss: false });
  await save(t('P', [f('Id', 'autoNumber', { primaryKey: true }), f('Code', 'shortText', { indexed: 'yesNoDuplicates' }), f('Nom', 'shortText'), f('Pieces', 'attachment')]));
  await save(t('C', [f('Id', 'autoNumber'), f('Ref', 'shortText'), f('Info', 'shortText')]));
  await save({ ...t('P_Couleurs', [f('Id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Couleurs', 'shortText', { primaryKey: true })]), extra: { accessMultivalue: { table: 'P', field: 'Couleurs', after: 'Nom' } } });
  expect(s.saveRelation({ name: 'PC', parentTable: 'P', parentFields: ['Code'], childTable: 'C', childFields: ['Ref'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null)).toMatchObject({ ok: true });
  expect(s.saveRelation({ name: 'PM', parentTable: 'P', parentFields: ['Id'], childTable: 'P_Couleurs', childFields: ['Id'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null)).toMatchObject({ ok: true });
  return s;
};
/** Every table of the file (the system ones too: bc_keys, the attachment files...), every row, in a stable order, bytes as hex, dates masked (bc_meta and the key change counter are the file's own). */
const dump = (s: Session): { tables: Record<string, string[]>; integrity: unknown } => {
  const db = conn(s);
  const names = (db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('bc_meta', 'bc_keys_state') ORDER BY name`).all() as { name: string }[]).map((r) => r.name);
  const tables: Record<string, string[]> = {};
  for (const n of names) tables[n] = (db.prepare(`SELECT * FROM "${n}"`).all() as object[]).map((r) => JSON.stringify(r, (_k, v) => (v instanceof Uint8Array ? 'x' + Buffer.from(v).toString('hex') : v)).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T')).sort();
  return { tables, integrity: db.prepare('PRAGMA integrity_check').get() };
};
const id = (r: { ok: boolean; rowid?: RowRef }): RowRef => { expect(r.ok).toBe(true); return r.rowid!; };
/** The work of a script over all the kinds. */
const work = async (s: Session): Promise<void> => {
  const a = id(await s.insert('P', { Code: 'a', Nom: 'x' }) as never);
  const b = id(await s.insert('P', { Code: 'b' }) as never);
  s.attachmentAdd('P', 'Pieces', a, [{ name: 'a.txt', data: Uint8Array.from([1, 2, 3]) }, { name: 'b.png', data: Uint8Array.from([9]) }]);
  s.attachmentAdd('P', 'Pieces', b, [{ name: 'z.txt', data: Uint8Array.from([7]) }]);
  await s.insert('C', { Ref: 'a', Info: '1' }); await s.insert('C', { Ref: 'a', Info: '2' }); await s.insert('C', { Ref: 'b', Info: '3' });
  await s.insert('P_Couleurs', { Id: 1, Couleurs: 'red' }); await s.insert('P_Couleurs', { Id: 1, Couleurs: 'blue' }); await s.insert('P_Couleurs', { Id: 2, Couleurs: 'red' });
  expect((await s.insert('P', { Code: 'a' })).ok).toBe(false);                 // the text key refuses a duplicate, inside as outside
  expect((await s.update('P', a, { Code: 'a2' })).ok).toBe(true);             // cascade update of the text key to the children
  await s.delete('P', [b]);                                                    // cascade delete: children, multivalued values, attachment files
  await s.insert('P', { Code: 'c', Nom: 'last' });                             // AutoNumber goes on
  const att = s.attachmentList('P', 'Pieces', a)[0]!; s.attachmentRemove('P', 'Pieces', a, att.id);
};

beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bctxk-'))); });
afterEach(async () => { setBusyRetry(2, 250); for (const s of open.splice(0)) await s.close().catch(() => undefined); fs.rmSync(dir, { recursive: true, force: true }); });

describe('a script\'s transaction over attachments, multivalued fields, text keys, cascades and AutoNumber', () => {
  it('committed: every table is what the same work leaves without a transaction', async () => {
    const plain = await fresh('plain.basecraft'); await work(plain);
    const tx = await fresh('tx.basecraft'); tx.scriptTransaction('begin'); await work(tx); tx.scriptTransaction('commit');
    const [want, got] = [dump(plain), dump(tx)];
    expect(got.integrity).toEqual({ integrity_check: 'ok' });
    expect(got.tables).toEqual(want.tables);
    expect(Object.keys(got.tables)).toEqual(expect.arrayContaining(['P', 'C', 'P_Couleurs', 'bc_keys']));
    expect(got.tables['P']!.length).toBe(2);
  });
  it('rolled back: every table is as before, the AutoNumber too, integrity_check ok', async () => {
    const s = await fresh('rb.basecraft');
    await s.insert('P', { Code: 'seed', Nom: 's' }); await s.insert('C', { Ref: 'seed' });
    const before = dump(s);
    s.scriptTransaction('begin'); await work(s); s.scriptTransaction('rollback');
    const after = dump(s);
    expect(after.integrity).toEqual({ integrity_check: 'ok' });
    expect(after.tables).toEqual(before.tables);
    const twin = await fresh('twin.basecraft'); await twin.insert('P', { Code: 'seed', Nom: 's' }); await twin.insert('C', { Ref: 'seed' });
    await s.insert('P', { Code: 'n' }); await twin.insert('P', { Code: 'n' });
    expect(dump(s).tables).toEqual(dump(twin).tables);                         // the next AutoNumber is the one it would have been
  });
  it('a nested level rolled back inside a committed one leaves the outer work only', async () => {
    const plain = await fresh('p2.basecraft'); await plain.insert('P', { Code: 'o' });
    const s = await fresh('n2.basecraft');
    s.scriptTransaction('begin'); await s.insert('P', { Code: 'o' });
    s.scriptTransaction('begin'); await work(s); s.scriptTransaction('rollback'); s.scriptTransaction('commit');
    expect(dump(s).tables).toEqual(dump(plain).tables);
  });
  it('Compact asked meanwhile is refused while the transaction is open, and the transaction survives it', async () => {
    const s = await fresh('cp.basecraft');
    s.scriptTransaction('begin'); await work(s);
    await expect(s.compact()).rejects.toThrow();
    s.scriptTransaction('commit');
    expect(dump(s).integrity).toEqual({ integrity_check: 'ok' });
    expect(dump(s).tables['P']!.length).toBe(2);
    await s.compact();
    expect(dump(s).integrity).toEqual({ integrity_check: 'ok' });
    expect(dump(s).tables['P']!.length).toBe(2);
  });
  it('the base closed meanwhile: nothing of the transaction stays', async () => {
    const s = await fresh('cl.basecraft');
    await s.insert('P', { Code: 'seed' });
    const before = dump(s);
    s.scriptTransaction('begin'); await work(s);
    await s.close();
    const again = Session.open(join(dir, 'cl.basecraft'), deps('again')); open.push(again);
    const after = dump(again);
    expect(after.integrity).toEqual({ integrity_check: 'ok' });
    expect(after.tables).toEqual(before.tables);
  });
  it('the app killed meanwhile: the hot journal is played back, nothing of the transaction stays', async () => {
    const s = await fresh('kill.basecraft');
    await work(s);
    const before = dump(s);
    await s.close();
    const p = join(dir, 'kill.basecraft');
    // the child (plain node:sqlite) empties every table inside a transaction whose pages are spilled to the file, then dies
    const c = spawn(process.execPath, ['--no-warnings', '-e', `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]);
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
      db.exec('PRAGMA journal_mode=DELETE; PRAGMA cache_size=1; PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
      for (const n of names) try { db.exec('DELETE FROM "' + n + '"'); } catch {}
      console.log('written'); process.kill(process.pid, 'SIGKILL');`, p], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((r) => c.on('exit', r));
    const again = Session.open(p, deps('after')); open.push(again);
    const after = dump(again);
    expect(after.integrity).toEqual({ integrity_check: 'ok' });
    expect(after.tables).toEqual(before.tables);
  });
  it('another process: its write is refused as busy while the transaction is open, whole, with the clear message; it passes after the commit', async () => {
    const s = await fresh('ot.basecraft');
    const p = join(dir, 'ot.basecraft');
    s.scriptTransaction('begin'); await s.insert('P', { Code: 'mine' });
    const other = openBaseFile(p, 'write', '0.0.0').db; other.exec('PRAGMA busy_timeout=100'); setBusyRetry(2, 100);
    const t0 = Date.now();
    let msg = '';
    try { await insertRowIn(other, { Code: 'theirs' }); } catch (e) { msg = (e as Error).message; }
    expect(msg).toBe('bc:busy');
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(JSON.parse(fs.readFileSync(join(__dirname, '../shared/i18n/en.json'), 'utf8')).dialog.error.busy).toMatch(/busy on another workstation/);
    s.scriptTransaction('commit');
    expect(await insertRowIn(other, { Code: 'theirs' })).toMatchObject({ ok: true });
    other.close();
    expect(dump(s).tables['P']!.length).toBe(2);
  });
});

const insertRowIn = async (db: DatabaseSync, values: Record<string, string>) => {
  const fr = localeInfo('fr-FR');
  return inTransaction(db, () => insertRow(db, tableDesign(db, 'P'), values, fr));
};
void createBaseFile; void createTable;
