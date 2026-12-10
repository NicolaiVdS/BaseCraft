// Split Access application: the back-ends of a front-end's linked tables are found, listed for the wizard, and migrated by importAccess.
// No file is generated: the back-ends are the committed fixtures (copied to a temporary folder), the front-end is a reader answering for MSysObjects.
// Ventes-complet.accdb (relationship, keys, indexes; untracked) is used when present.
import { afterAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type MDBReader from 'mdb-reader';
import { localeInfo } from '../../shared/locale-format';
import { ACCESS_EXPECTED, ACCESS_PASSWORD } from '../../../tests/fixtures/access/expected';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { listRelations, saveRelation } from '../db/relations';
import { createTable } from '../db/schema';
import { listTables, tableDesign } from '../db/schema';
import { listObjects } from '../db/objects';
import { findLink } from '../links/store';
import { openAccess } from '../links/access';
import type { ExportDesign, ExportQuery } from '../../shared/access-export';
import type { BackEndPlan } from '../../shared/access-import';
import { backEndPlan } from '../ipc-validate';
import { backEndInfo, setBackEndPlan, takeBackEndPlan, withLocated } from './access-backend';
import { resolveBackEnd } from './access-links';
import { accessRelations, importAccess } from './access-import';

const FIX = join(__dirname, '../../../tests/fixtures/access');
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bcabe-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const memoryBase = () => { const db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl); return db; };
const copy = (fixture: string, name = fixture) => { const p = join(tmp, name); fs.copyFileSync(join(FIX, fixture), p); return p; };
const importedFile = join(tmp, 'Front-end.accdb');
fs.writeFileSync(importedFile, '');

type Row = { Name: string; Type: number; Database: string; ForeignName: string };
const link = (Name: string, Database: string, ForeignName: string): Row => ({ Name, Type: 6, Database, ForeignName });
/** A front-end reader that holds only the given linked tables. */
const frontReader = (rows: Row[]): MDBReader => ({ getTable: (n: string) => {
  if (n !== 'MSysObjects') throw new Error('no table');
  return { getData: () => rows };
} }) as unknown as MDBReader;

const migrate = (front: DatabaseSync, rows: Row[], plan: BackEndPlan, o: { open?: (p: string) => MDBReader; passwordOf?: (f: string) => string | undefined; queries?: ExportQuery[]; designs?: ExportDesign[]; modules?: [] } = {}) => {
  setBackEndPlan({ ...plan, ...(o.passwordOf ? { passwordOf: o.passwordOf } : {}) });
  return importAccess({ front, r: frontReader(rows), jet3: false, source: 'Front-end.accdb', tables: [], linked: [], info: localeInfo('fr-FR'), tick: async () => {}, stopped: () => false,
    ...(o.queries ? { queries: o.queries } : {}), ...(o.designs ? { designs: o.designs } : {}),
    relink: { frontEndPath: join(tmp, 'mine.basecraft'), importedFile, open: o.open ?? ((p: string) => openAccess(p)) } });
};
const count = (db: DatabaseSync, t: string) => (db.prepare(`SELECT count(*) AS n FROM "${t}"`).get() as { n: number }).n;

describe('backEndInfo (what the wizard lists)', () => {
  it('lists each back-end once with its linked tables, found or not, and leaves the file itself out', () => {
    const back = copy('Ventes.accdb');
    const rows = [link('Clients', back, 'Clients'), link('Cdes', back, 'Commandes'), link('Gone', 'Z:\\nowhere\\Old.accdb', 'T'), link('Self', importedFile, 'T'),
      { Name: 'Odbc', Type: 4, Database: '', ForeignName: '' }];
    const probed: string[] = [];
    expect(backEndInfo(frontReader(rows), importedFile, (f) => probed.push(f))).toEqual([
      { stored: back, name: 'Ventes.accdb', tables: 2, path: back }, { stored: 'Z:\\nowhere\\Old.accdb', name: 'Old.accdb', tables: 1 }]);
    expect(probed).toEqual([back]); // only a found file is opened
  });
  it('a moved back-end is found beside the front-end', () => {
    const beside = copy('Ventes.accdb', 'Beside.accdb');
    expect(backEndInfo(frontReader([link('A', 'Z:\\elsewhere\\Beside.accdb', 'Clients')]), importedFile, () => {})[0]!.path).toBe(beside);
  });
  it('a password the probe asks for goes up (the password prompt); another failure does not', () => {
    const back = copy('Ventes-mdp.accdb');
    const ask = () => { throw new Error(`bc:linkUnavailable|needsPassword|${back}`); };
    expect(() => backEndInfo(frontReader([link('A', back, 'Clients')]), importedFile, ask)).toThrow(/needsPassword/);
    expect(backEndInfo(frontReader([link('A', back, 'Clients')]), importedFile, () => { throw new Error('bc:linkUnavailable|cannotOpen|x'); })[0]!.path).toBe(back);
  });
});

describe('a back-end the file stores on another computer', () => {
  const unc = '\\\\198.51.100.7\\share\\back.accdb';
  it.skipIf(process.platform !== 'win32')('is not looked up before the user locates it, and the wizard says so', () => {
    const asked: string[] = [];
    const exists = (p: string) => { asked.push(p); return false; };
    const info = backEndInfo(frontReader([link('A', unc, 'Clients')]), importedFile, () => {}, exists);
    expect(info).toEqual([{ stored: unc, name: 'back.accdb', tables: 1, remote: true }]);
    expect(asked).toEqual([join(tmp, 'back.accdb')]); // only the place beside the picked file, never the share
  });
  it.skipIf(process.platform !== 'win32')('is looked up once the user located it (a path the dialog gave)', () => {
    const asked: string[] = [];
    const [t] = withLocated([{ name: 'A', kind: 'access', database: unc, foreign: 'Clients' }], { [unc]: unc });
    expect(t).toMatchObject({ followed: true });
    expect(resolveBackEnd(unc, importedFile, (p) => { asked.push(p); return true; }, true)).toBe(unc);
    expect(asked).toEqual([unc]);
  });
});

describe('withLocated', () => {
  it('replaces the stored path of the Access links the user located, nothing else', () => {
    const linked = [{ name: 'A', kind: 'access' as const, database: 'X:\\a.accdb', foreign: 'T' }, { name: 'B', kind: 'access' as const, database: 'X:\\b.accdb', foreign: 'T' }, { name: 'O', kind: 'other' as const }];
    expect(withLocated(linked, { 'X:\\a.accdb': 'C:\\here\\a.accdb' })).toEqual([{ ...linked[0], database: 'C:\\here\\a.accdb', followed: true }, linked[1], linked[2]]); // followed: the user chose that path
    expect(Object.hasOwn({}, 'toString')).toBe(false); // a stored path such as __proto__ or toString is never a located one
    expect(withLocated([{ name: 'A', kind: 'access' as const, database: 'toString', foreign: 'T' }], {})[0]).toMatchObject({ database: 'toString' });
  });
});

describe('importAccess, back-end migrated', () => {
  it('copies the linked tables under the front-end names, the unlinked ones under their own, and no link is made', async () => {
    const back = copy('Ventes.accdb');
    const front = memoryBase();
    const res = await migrate(front, [link('ClientsLies', back, 'Clients'), link('Cdes', back, 'Commandes')], { mode: 'migrate' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.links).toEqual([]);
    expect(listTables(front).map((t) => t.name).sort()).toEqual(['Cdes', 'ClientsLies', 'Divers']);
    expect(count(front, 'ClientsLies')).toBe(ACCESS_EXPECTED.clients.length);
    expect(count(front, 'Cdes')).toBe(ACCESS_EXPECTED.commandes.length);
    expect(findLink(front, 'ClientsLies')).toBeUndefined();
    expect(res.tables.map((t) => t.name).sort()).toEqual(['Cdes', 'ClientsLies', 'Divers']);
    expect(res.report.lines).toContainEqual({ code: 'backEndMigrated', object: 'Ventes.accdb', n: 3 });
    expect(res.report.lines.some((l) => l.code === 'tableRelinked')).toBe(false);
    expect(tableDesign(front, 'ClientsLies').fields.map((f) => f.name)).toContain('Nom');
  });

  it('the queries and forms bound to a link name find their table', async () => {
    const back = copy('Ventes.accdb');
    const front = memoryBase();
    const query: ExportQuery = { name: 'QClients', sql: 'SELECT * FROM ClientsLies', queryType: 0, connect: '' };
    const text = ['Begin Form', ' RecordSource ="ClientsLies"', ' Begin', '  Begin Section', '   Begin', '   End', '  End', ' End', 'End', ''].join(String.fromCharCode(10));
    const res = await migrate(front, [link('ClientsLies', back, 'Clients')], { mode: 'migrate' }, { queries: [query], designs: [{ kind: 'form', name: 'F', text }] });
    const lines = res.ok ? res.report.lines : [];
    expect(lines).toContainEqual({ code: 'queryImported', object: 'QClients' });
    expect(lines.some((l) => l.code === 'querySourceMissing' || l.code === 'designSourceMissing')).toBe(false);
    expect(listObjects(front, 'query').map((q) => q.name)).toEqual(['QClients']);
  });

  it('a name already used in the base is numbered, as for a table picked in the file', async () => {
    const back = copy('Ventes.accdb');
    const front = memoryBase();
    front.exec('CREATE TABLE "Clients" (a)');
    const res = await migrate(front, [link('Clients', back, 'Clients')], { mode: 'migrate' });
    expect(res.ok).toBe(true);
    expect(listTables(front).map((t) => t.name).sort()).toEqual(['Clients', 'Clients1', 'Commandes', 'Divers']);
    expect(count(front, 'Clients1')).toBe(ACCESS_EXPECTED.clients.length);
  });

  it('a back-end the user located replaces the stored path; one that is gone leaves its tables reported', async () => {
    const back = copy('Ventes.accdb', 'Located.accdb');
    const front = memoryBase();
    const rows = [link('Found', 'Z:\\old\\Ventes.accdb', 'Clients'), link('Lost', 'Z:\\old\\Other.accdb', 'T')];
    const res = await migrate(front, rows, { mode: 'migrate', located: { 'Z:\\old\\Ventes.accdb': back } });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(count(front, 'Found')).toBe(ACCESS_EXPECTED.clients.length);
    expect(res.report.lines).toContainEqual({ code: 'tableLinked', object: 'Lost', reason: 'fileMissing' });
  });

  it('a linked table the back-end no longer holds, and a source that is not Access, are reported; the rest comes', async () => {
    const back = copy('Ventes.accdb');
    const front = memoryBase();
    const res = await migrate(front, [link('Ok', back, 'Clients'), link('Ghost', back, 'Nothing'), { Name: 'Odbc', Type: 4, Database: '', ForeignName: '' } as Row], { mode: 'migrate' });
    const lines = res.ok ? res.report.lines : [];
    expect(lines).toContainEqual({ code: 'tableLinked', object: 'Ghost', reason: 'notInFile' });
    expect(lines).toContainEqual({ code: 'tableLinked', object: 'Odbc', reason: 'otherSource' });
    expect(count(front, 'Ok')).toBe(ACCESS_EXPECTED.clients.length);
  });

  it('a back-end that cannot be opened gives one line per table, and nothing else fails', async () => {
    const back = copy('Ventes.accdb');
    const front = memoryBase();
    const res = await migrate(front, [link('A', back, 'Clients'), link('B', back, 'Commandes')], { mode: 'migrate' }, { open: () => { throw new Error('bc:linkUnavailable|cannotOpen|x'); } });
    expect(res.ok && res.report.lines.filter((l) => l.code === 'tableLinked')).toEqual([{ code: 'tableLinked', object: 'A', reason: 'cannotOpen' }, { code: 'tableLinked', object: 'B', reason: 'cannotOpen' }]);
    expect(listTables(front)).toEqual([]);
  });

  it('several back-ends: each is migrated, a name two of them share is numbered', async () => {
    const a = copy('Ventes.accdb');
    const b = copy('Ventes.mdb');
    const front = memoryBase();
    const res = await migrate(front, [link('Clients', a, 'Clients'), link('Clients', b, 'Clients')], { mode: 'migrate' });
    expect(res.ok && res.report.lines.filter((l) => l.code === 'backEndMigrated').map((l) => l.object)).toEqual(['Ventes.accdb', 'Ventes.mdb']);
    expect(listTables(front).map((t) => t.name)).toEqual(expect.arrayContaining(['Clients', 'Clients1']));
  });

  it('a password-protected back-end is read with the password of the session (rows and structure)', async () => {
    const back = copy('Ventes-mdp.accdb');
    const front = memoryBase();
    const res = await migrate(front, [link('Clients', back, 'Clients')], { mode: 'migrate' }, { open: (p) => openAccess(p, ACCESS_PASSWORD), passwordOf: () => ACCESS_PASSWORD });
    expect(res.ok).toBe(true);
    expect(count(front, 'Clients')).toBe(ACCESS_EXPECTED.clients.length);
    expect(res.ok && res.report.lines.some((l) => l.code === 'structureExact')).toBe(true); // read through the decrypted pages
  });

  it('two links to one back-end table: both names read the table that was copied once', async () => {
    const back = copy('Ventes.accdb');
    const front = memoryBase();
    const qs: ExportQuery[] = ['A', 'B'].map((n) => ({ name: 'Q' + n, sql: 'SELECT * FROM Lien' + n, queryType: 0, connect: '' }));
    const res = await migrate(front, [link('LienA', back, 'Clients'), link('LienB', back, 'Clients')], { mode: 'migrate' }, { queries: qs });
    const lines = res.ok ? res.report.lines : [];
    expect(count(front, 'LienA')).toBe(ACCESS_EXPECTED.clients.length);
    expect(listTables(front).map((t) => t.name)).not.toContain('LienB');
    expect(lines.filter((l) => l.code === 'queryImported').map((l) => l.object).sort()).toEqual(['QA', 'QB']);
    expect(lines.some((l) => l.code === 'querySourceMissing')).toBe(false);
    for (const q of ['QA', 'QB']) expect(JSON.stringify(front.prepare('SELECT definition FROM bc_objects WHERE name = ?').get(q))).toContain('LienA');
  });

  it('a back-end over 2 GB is not read: one line per table, nothing created', async () => {
    const back = copy('Ventes.accdb', 'Huge.accdb');
    const real = fs.statSync;
    const spy = vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, ...a: unknown[]) => (String(p) === back ? { size: 3 * 1024 ** 3 } : (real as (...x: unknown[]) => unknown)(p, ...a))) as typeof fs.statSync);
    try {
      const front = memoryBase();
      const res = await migrate(front, [link('A', back, 'Clients')], { mode: 'migrate' });
      expect(res.ok && res.report.lines).toContainEqual({ code: 'tableLinked', object: 'A', reason: 'tooLarge' });
      expect(listTables(front)).toEqual([]);
      expect(backEndInfo(frontReader([link('A', back, 'Clients')]), importedFile, () => {})[0]).toMatchObject({ large: true });
    } finally { spy.mockRestore(); }
  });

  it('a relationship with cascade update that is not enforced keeps both flags', () => {
    const front = memoryBase();
    for (const [n, k] of [['P', 'Id'], ['C', 'P']] as const) createTable(front, { name: n, fields: [{ name: k, props: { type: 'number', numberSize: 'longInteger', required: false, indexed: 'no', primaryKey: false } }] });
    const { relations } = accessRelations([{ szRelationship: 'R', grbit: 0x102, ccolumn: 1, icolumn: 0, szObject: 'C', szColumn: 'P', szReferencedObject: 'P', szReferencedColumn: 'Id' }], new Map([['P', 'P'], ['C', 'C']]));
    expect(saveRelation(front, relations[0]!.rel, null, localeInfo('fr-FR')).ok).toBe(true);
    expect(listRelations(front)[0]).toMatchObject({ enforce: false, cascadeUpdate: true, cascadeDelete: false });
  });

  it('the plan is taken once: a later import without one links, whatever the earlier call asked', async () => {
    const back = copy('Ventes.accdb');
    await migrate(memoryBase(), [link('Clients', back, 'Clients')], { mode: 'migrate' });
    expect(takeBackEndPlan()).toBeUndefined();
  });

  const complet = join(FIX, 'Ventes-complet.accdb');
  it.skipIf(!fs.existsSync(complet))('two back-ends with a relationship of the same name: both come, the names numbered', async () => {
    const a = copy('Ventes-complet.accdb', 'A.accdb');
    const b = copy('Ventes-complet.accdb', 'B.accdb');
    const front = memoryBase();
    const res = await migrate(front, [link('Clients', a, 'Clients'), link('Commandes', a, 'Commandes'), link('Clients', b, 'Clients'), link('Commandes', b, 'Commandes')], { mode: 'migrate' });
    expect(res.ok && res.report.lines.filter((l) => l.code === 'relationCreated')).toHaveLength(2);
    const names = listRelations(front).map((r) => r.name);
    expect(new Set(names).size).toBe(2);
  });

  it.skipIf(!fs.existsSync(complet))('keys, indexes, properties and the relationship come with the tables, over the front-end names', async () => {
    const back = copy('Ventes-complet.accdb');
    const front = memoryBase();
    const res = await migrate(front, [link('ClientsLies', back, 'Clients'), link('Cdes', back, 'Commandes')], { mode: 'migrate' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.report.lines).toContainEqual({ code: 'structureExact', object: 'ClientsLies' });
    const rel = listRelations(front);
    expect(rel).toHaveLength(1);
    expect(rel[0]).toMatchObject({ parentTable: 'ClientsLies', childTable: 'Cdes', childFields: ['Client'], cascadeDelete: true });
    expect(tableDesign(front, 'ClientsLies').fields.find((f) => f.props.primaryKey)?.name).toBe('N°');
  });
});

describe('backEndPlan (what main accepts from the renderer)', () => {
  const picked = copy('Ventes.accdb', 'Picked.accdb'); // a path links.pick returned: an existing file
  const links = new Set([picked]);
  const split = join(os.tmpdir(), 'a', 'Data.basecraft'); // absolute on every system: a C:\ path is not absolute on Linux or macOS
  const splits = new Set([split]);
  it('a boolean or nothing passes; a plan keeps its mode, located paths and split target', () => {
    expect(backEndPlan(undefined, links, splits)).toBeUndefined();
    expect(backEndPlan(true, links, splits)).toBe(true);
    expect(backEndPlan({ mode: 'migrate', located: { 'Z:\\old.accdb': picked }, split }, links, splits))
      .toEqual({ mode: 'migrate', located: { 'Z:\\old.accdb': picked }, split });
  });
  it('refuses an unknown mode, a path the dialogs did not return, a malformed plan', () => {
    expect(() => backEndPlan({ mode: 'delete' }, links, splits)).toThrow();
    expect(() => backEndPlan({ mode: 'migrate', located: { x: 'C:\\evil.accdb' } }, links, splits)).toThrow();
    expect(() => backEndPlan({ mode: 'migrate', split: 'C:\\evil.basecraft' }, links, splits)).toThrow();
    expect(() => backEndPlan({ mode: 'link', located: [] }, links, splits)).toThrow();
    expect(() => backEndPlan('migrate', links, splits)).toThrow();
    expect(() => backEndPlan(null, links, splits)).toThrow();
  });
});
