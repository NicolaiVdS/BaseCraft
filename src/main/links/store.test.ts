import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { renameObject, saveObject } from '../db/objects';
import { createTable, NameExistsError, renameTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { addFileLinks, relinkFileRows, addLinks, addServerLinks, findLink, isLinkName, linkRows, relinkRows, relinkServerRows, removeLink, resolveSourcePath, setLinkDescription, setServerDesign, sourceRows } from './store';

// A 1.3 front-end in a temp folder, its data files beside it.
let dir: string;
let fe: string;
let db: DatabaseSync;
let data: string;
let data2: string;
let sqliteFile: string;
beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bclink-')));
  fe = join(dir, 'Ventes.basecraft');
  data = join(dir, 'Ventes-donnees.basecraft');
  data2 = join(dir, 'Archives.basecraft');
  sqliteFile = join(dir, 'notes.sqlite');
  for (const p of [fe, data, data2]) createBaseFile(p, '0.0.0');
  fs.writeFileSync(sqliteFile, '');
  db = openBaseFile(fe, 'write', '0.0.0').db;
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const def = (sql: string) => ({ formatVersion: '1.0', sql });

describe('sources and links', () => {
  it('addLinks stores absolute and relative paths and reuses the source', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients']);
    addLinks(db, fe, 'basecraft', data, ['Commandes']);
    expect(sourceRows(db)).toHaveLength(1);
    expect(sourceRows(db)[0]).toMatchObject({ kind: 'basecraft', path: data, relative: 'Ventes-donnees.basecraft' });
    expect(sourceRows(db)[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(linkRows(db)).toEqual([
      { name: 'Clients', sourceId: sourceRows(db)[0]!.id, remote: 'Clients' },
      { name: 'Commandes', sourceId: sourceRows(db)[0]!.id, remote: 'Commandes' },
    ]);
  });

  it.runIf(process.platform === 'win32')('a path differing only by case is the same source on Windows', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients']);
    addLinks(db, fe, 'basecraft', data.toUpperCase(), ['Commandes']);
    expect(sourceRows(db)).toHaveLength(1);
    expect(sourceRows(db)[0]).toMatchObject({ kind: 'basecraft', path: data, relative: 'Ventes-donnees.basecraft' });
  });

  it('two files are two sources; a relative path keeps its folders with forward slashes', () => {
    fs.mkdirSync(join(dir, 'sub'));
    const inSub = join(dir, 'sub', 'd.basecraft');
    createBaseFile(inSub, '0.0.0');
    addLinks(db, fe, 'basecraft', data, ['Clients']);
    addLinks(db, fe, 'basecraft', inSub, ['Notes']);
    expect(sourceRows(db).map((s) => s.relative)).toEqual(['Ventes-donnees.basecraft', 'sub/d.basecraft']);
    expect(resolveSourcePath(sourceRows(db)[1]!, fe)).toBe(inSub);
  });

  it('the relative path wins when the pair moved together', () => {   // R5
    const s = { id: 'x', kind: 'basecraft', path: '/old/d.basecraft', relative: 'd.basecraft' };
    expect(resolveSourcePath(s, '/new/fe.basecraft', (p) => p === join('/new', 'd.basecraft'))).toBe(join('/new', 'd.basecraft'));
    expect(resolveSourcePath(s, '/new/fe.basecraft', () => false)).toBe('/old/d.basecraft');
    expect(resolveSourcePath({ ...s, relative: undefined }, '/new/fe.basecraft', () => true)).toBe('/old/d.basecraft');
  });

  it('a pair moved together reuses its source when one more table is linked', () => { // final review I1
    addLinks(db, fe, 'basecraft', data, ['Clients']);
    db.close();
    const sub = join(dir, 'moved');
    fs.mkdirSync(sub);
    const fe2 = join(sub, 'Ventes.basecraft');
    fs.renameSync(fe, fe2);
    fs.renameSync(data, join(sub, 'Ventes-donnees.basecraft'));
    db = openBaseFile(fe2, 'write', '0.0.0').db;
    addLinks(db, fe2, 'basecraft', join(sub, 'Ventes-donnees.basecraft'), ['Commandes']);
    expect(sourceRows(db)).toHaveLength(1);
    expect(new Set(linkRows(db).map((l) => l.sourceId)).size).toBe(1);
  });

  it('relinkRows moves links and drops an empty source', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients', 'Commandes']);
    relinkRows(db, fe, ['clients', 'Commandes'], 'basecraft', data2);
    expect(sourceRows(db)).toHaveLength(1);
    expect(sourceRows(db)[0]).toMatchObject({ path: data2, relative: 'Archives.basecraft' });
    expect(linkRows(db).map((l) => [l.name, l.sourceId])).toEqual([['Clients', sourceRows(db)[0]!.id], ['Commandes', sourceRows(db)[0]!.id]]);
  });

  it('relinkRows of one link keeps the source the other still uses, and relinking onto the same file changes nothing', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients', 'Commandes']);
    relinkRows(db, fe, ['Commandes'], 'basecraft', data2);
    expect(sourceRows(db).map((s) => s.path)).toEqual([data, data2]);
    const before = [sourceRows(db), linkRows(db)];
    relinkRows(db, fe, ['Commandes'], 'basecraft', data2);
    expect([sourceRows(db), linkRows(db)]).toEqual(before);
  });

  it('relinkRows is atomic: an unknown name changes nothing', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients']);
    const before = [sourceRows(db), linkRows(db)];
    expect(() => relinkRows(db, fe, ['Clients', 'Zzz'], 'basecraft', data2)).toThrow('bc:notFound');
    expect([sourceRows(db), linkRows(db)]).toEqual(before);
  });

  it('removeLink drops its source only when it was the last link', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients', 'Commandes']);
    removeLink(db, 'CLIENTS');
    expect(linkRows(db).map((l) => l.name)).toEqual(['Commandes']);
    expect(sourceRows(db)).toHaveLength(1);
    removeLink(db, 'Commandes');
    expect([linkRows(db), sourceRows(db)]).toEqual([[], []]);
    expect(() => removeLink(db, 'Commandes')).toThrow('bc:notFound');
  });

  it('findLink and isLinkName compare with sameName; a name stored as a BLOB is skipped', () => {
    addLinks(db, fe, 'sqlite', sqliteFile, ['Été']);
    expect(findLink(db, 'ÉTÉ')).toMatchObject({ name: 'Été', remote: 'Été' });
    expect(findLink(db, 'Autre')).toBeUndefined();
    expect(isLinkName(db, 'été')).toBe(true);
    expect(isLinkName(db, 'Autre')).toBe(false);
    db.prepare("INSERT INTO bc_links (name, source_id, remote_name) VALUES (?, 's', 'x')").run(new Uint8Array([1, 2]));
    expect(linkRows(db).map((l) => l.name)).toEqual(['Été']);
  });

  it('setLinkDescription sets and clears the description, keeping the other props', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients']);
    db.exec(`UPDATE bc_links SET props = '{"x":1}'`);
    setLinkDescription(db, 'clients', 'Fichier des ventes');
    expect(findLink(db, 'Clients')).toMatchObject({ description: 'Fichier des ventes' });
    expect(db.prepare('SELECT props FROM bc_links').get()).toEqual({ props: '{"x":1,"description":"Fichier des ventes"}' });
    setLinkDescription(db, 'Clients', '');
    expect(findLink(db, 'Clients')!.description).toBeUndefined();
    expect(db.prepare('SELECT props FROM bc_links').get()).toEqual({ props: '{"x":1}' });
    setLinkDescription(db, 'Clients', 'd');
    setLinkDescription(db, 'Clients', null);
    expect(db.prepare('SELECT props FROM bc_links').get()).toEqual({ props: '{"x":1}' });
  });

  it('unknown kinds and props keys are kept', () => {
    db.exec(`INSERT INTO bc_sources VALUES ('pg', 'postgresql', '{"path":"db.example/ventes","x":1}');
      INSERT INTO bc_links VALUES ('Factures', 'pg', 'factures', '{"y":2}')`);
    const pg = () => [db.prepare("SELECT * FROM bc_sources WHERE id = 'pg'").get(), db.prepare("SELECT * FROM bc_links WHERE name = 'Factures'").get()];
    const before = pg();
    addLinks(db, fe, 'basecraft', data, ['Clients', 'Commandes']);
    relinkRows(db, fe, ['Clients'], 'basecraft', data2);
    removeLink(db, 'Commandes');
    expect(pg()).toEqual(before);
    expect(sourceRows(db).find((s) => s.id === 'pg')).toMatchObject({ kind: 'postgresql', path: 'db.example/ventes' });
    expect(findLink(db, 'Factures')).toMatchObject({ sourceId: 'pg', remote: 'factures' });
    removeLink(db, 'Clients');
    expect(sourceRows(db).map((s) => s.id)).toEqual(['pg']); // an unrelated source with no link of its own is not ours to delete
  });

  it('a damaged row (props not an object, path missing) reads as an empty path, never throws', () => {
    db.exec(`INSERT INTO bc_sources VALUES ('a', 'basecraft', 'nope'), ('b', 'sqlite', '[1]'), ('c', 'sqlite', '{"path":3,"relative":4}')`);
    expect(sourceRows(db)).toEqual([{ id: 'a', kind: 'basecraft', path: '' }, { id: 'b', kind: 'sqlite', path: '' }, { id: 'c', kind: 'sqlite', path: '' }]);
  });
});

describe('server links (C4 R6)', () => {
  const P = { host: 'db.example', port: 5432, database: 'ventes', user: 'ana', tls: 'verify-full', timeout: 60 };
  const remote = (name: string, fields = [f('id', 'number')]) => ({ name, remote: name, schema: 'public', design: t(name, fields), key: ['id'], skipped: [] });
  const props = (name: string) => JSON.parse((db.prepare('SELECT props FROM bc_links WHERE name = ?').get(name) as { props: string }).props);

  it('relinkServerRows moves links to another server, with their new design, and drops the empty source', () => {
    addServerLinks(db, 'postgresql', P, [remote('Clients'), remote('Commandes')]);
    setLinkDescription(db, 'Clients', 'd');
    const moved = { ...remote('Clients', [f('id', 'number'), f('Nom', 'shortText')]), remote: 'clients', schema: 'ventes', key: [] };
    relinkServerRows(db, ['clients'], 'postgresql', { ...P, host: 'autre' }, [moved]);
    expect(sourceRows(db).map((s) => s.params)).toEqual([P, { ...P, host: 'autre' }]);
    expect(findLink(db, 'Clients')).toMatchObject({ sourceId: sourceRows(db)[1]!.id, remote: 'clients', description: 'd', server: { schema: 'ventes', key: [], fields: moved.design.fields } });
    relinkServerRows(db, ['Commandes'], 'postgresql', { ...P, host: 'autre' }, [remote('Commandes')]);
    expect(sourceRows(db)).toHaveLength(1);
  });

  it('relinkServerRows is atomic: a name without its table changes nothing', () => {
    addServerLinks(db, 'postgresql', P, [remote('Clients')]);
    const before = [sourceRows(db), linkRows(db)];
    expect(() => relinkServerRows(db, ['Clients'], 'postgresql', { ...P, host: 'autre' }, [remote('Autre')])).toThrow('bc:notFound');
    expect([sourceRows(db), linkRows(db)]).toEqual(before);
  });

  it('setServerDesign replaces the cached design, keeping the other props', () => {
    addServerLinks(db, 'postgresql', P, [remote('Clients')]);
    setLinkDescription(db, 'Clients', 'd');
    setServerDesign(db, 'CLIENTS', { ...remote('Clients', [f('id', 'number'), f('Ville', 'shortText')]), skipped: ['geo'] });
    expect(props('Clients')).toEqual({ description: 'd', schema: 'public', key: ['id'], fields: [f('id', 'number'), f('Ville', 'shortText')], skipped: ['geo'] });
  });

  it('a server link keeps its rowversion column', () => {
    addServerLinks(db, 'sqlserver', P, [{ ...remote('Clients'), version: 'rv' }]);
    expect(linkRows(db)[0]!.server).toMatchObject({ key: ['id'], version: 'rv' });
    expect(sourceRows(db)[0]).toMatchObject({ kind: 'sqlserver' });
  });

  it('a version naming a field reads as none', () => {
    addServerLinks(db, 'sqlserver', P, [{ ...remote('Clients'), version: 'id' }]);
    expect(linkRows(db)[0]!.server!.version).toBeUndefined();
  });

  it('a refresh without a rowversion drops the cached one', () => {
    addServerLinks(db, 'sqlserver', P, [{ ...remote('Clients'), version: 'rv' }]);
    setServerDesign(db, 'Clients', remote('Clients'));
    expect(linkRows(db)[0]!.server!.version).toBeUndefined();
  });

  it('meta survives setServerDesign and relinkServerRows; a damaged meta reads as none', () => { // C7 R11
    const meta = { table: { validationRule: '[id] > 0' }, fields: { id: { props: { caption: 'N°' }, from: { type: 'number' as const } } } };
    addServerLinks(db, 'postgresql', P, [remote('Clients'), remote('Commandes')], [meta]);
    expect(findLink(db, 'Clients')!.server!.meta).toEqual(meta);
    expect(findLink(db, 'Commandes')!.server!.meta).toBeUndefined(); // a link without its own: none
    setServerDesign(db, 'Clients', remote('Clients', [f('id', 'number'), f('Ville', 'shortText')]));
    relinkServerRows(db, ['Clients'], 'postgresql', { ...P, host: 'autre' }, [remote('Clients')]);
    expect(findLink(db, 'Clients')!.server!.meta).toEqual(meta);
    for (const bad of [3, [], { fields: [] }, { fields: { id: { props: {} } } }, { fields: { id: { props: 1, from: {} } } }, { fields: {}, table: 'x' }]) {
      db.prepare('UPDATE bc_links SET props = ? WHERE name = ?').run(JSON.stringify({ ...props('Clients'), meta: bad }), 'Clients');
      expect(findLink(db, 'Clients')!.server).toMatchObject({ key: ['id'] });
      expect(findLink(db, 'Clients')!.server!.meta).toBeUndefined();
    }
    db.prepare('UPDATE bc_links SET props = ? WHERE name = ?').run(JSON.stringify({ ...props('Clients'), meta: { fields: {}, table: { validationRule: 3, description: 'd' } } }), 'Clients');
    expect(findLink(db, 'Clients')!.server!.meta).toEqual({ fields: {}, table: { description: 'd' } }); // only its texts
  });

  it('a file link never reads as a server link', () => {
    addLinks(db, fe, 'basecraft', data, ['Clients']);
    db.exec(`UPDATE bc_links SET props = '${JSON.stringify({ key: [], fields: [f('id', 'number')], skipped: [] })}'`);
    expect(findLink(db, 'Clients')!.server).toBeUndefined();
    expect(sourceRows(db)[0]!.params).toBeUndefined();
  });
});

describe('the tables namespace', () => {
  it('a link takes a name in the tables namespace', () => {
    addLinks(db, fe, 'sqlite', sqliteFile, ['Notes']);
    expect(() => createTable(db, t('Notes', [f('x', 'shortText')]))).toThrow(NameExistsError);
    expect(() => createTable(db, t('NOTES', [f('x', 'shortText')]))).toThrow(NameExistsError);
    expect(saveObject(db, 'query', 'notes', def('SELECT 1'), null)).toEqual({ ok: false, reason: 'nameExists' });
  });

  it('renaming a table or a query onto a link name is refused', () => {
    addLinks(db, fe, 'sqlite', sqliteFile, ['Notes']);
    createTable(db, t('Autre', [f('x', 'shortText')]));
    expect(() => renameTable(db, 'Autre', 'notes')).toThrow(NameExistsError);
    expect(saveObject(db, 'query', 'Q', def('SELECT 1'), null)).toEqual({ ok: true });
    expect(renameObject(db, 'query', 'Q', 'NOTES')).toEqual({ ok: false, reason: 'nameExists' });
    expect(saveObject(db, 'query', 'Q', def('SELECT 2'), 'Q')).toEqual({ ok: true });
    expect(saveObject(db, 'form', 'Notes', def('x'), null)).toEqual({ ok: true }); // forms have their own namespace
  });
});

describe('file links', () => {
  const spec = { format: 'delimited', delimiter: ';', qualifier: '"', hasHeader: true, encoding: 'utf8', dateOrder: 'DMY', dateSep: '/', timeSep: ':', fourDigitYears: true,
    leadingZeros: false, decimalSep: ',', thousandsSep: '', breaks: [], fields: [] } as unknown as import('../../shared/import-text').ImportSpec;
  it('stores a text link and reads it back', () => {
    const csv = join(dir, 'prix.csv');
    fs.writeFileSync(csv, 'a');
    addFileLinks(db, fe, 'text', csv, [{ name: 'Prix', remote: 'prix.csv', props: { spec } }]);
    expect(sourceRows(db)).toHaveLength(1);
    expect(sourceRows(db)[0]!.kind).toBe('text');
    expect(linkRows(db)[0]).toEqual({ name: 'Prix', sourceId: sourceRows(db)[0]!.id, remote: 'prix.csv', file: { text: { spec } } });
  });
  it('two sheets of one workbook share a source', () => {
    const xl = join(dir, 'b.xlsx');
    fs.writeFileSync(xl, 'a');
    addFileLinks(db, fe, 'excel', xl, [{ name: 'Feuil1', remote: 'Feuil1', props: { hasHeader: true, fields: [] } }, { name: 'Feuil2', remote: 'Feuil2', props: { hasHeader: false, fields: [] } }]);
    expect(sourceRows(db)).toHaveLength(1);
    expect(linkRows(db).map((l) => l.file)).toEqual([{ excel: { hasHeader: true, fields: [] } }, { excel: { hasHeader: false, fields: [] } }]);
  });
  it('malformed props read as no file, without throwing', () => {
    const csv = join(dir, 'prix.csv');
    fs.writeFileSync(csv, 'a');
    addFileLinks(db, fe, 'text', csv, [{ name: 'Prix', remote: 'prix.csv', props: { spec } }]);
    db.prepare('UPDATE bc_links SET props = ?').run('{"spec": 3}');
    expect(linkRows(db)[0]!.file).toBeUndefined();
  });
  it('relinkFileRows moves the source and the remote name', () => {
    const csv = join(dir, 'prix.csv');
    const other = join(dir, 'other.csv');
    fs.writeFileSync(csv, 'a');
    fs.writeFileSync(other, 'a');
    addFileLinks(db, fe, 'text', csv, [{ name: 'Prix', remote: 'prix.csv', props: { spec } }]);
    relinkFileRows(db, fe, ['Prix'], 'text', other, 'other.csv');
    expect(sourceRows(db)).toHaveLength(1);
    expect(sourceRows(db)[0]!.path).toBe(other);
    expect(linkRows(db)[0]).toMatchObject({ remote: 'other.csv', file: { text: { spec } } });
  });
});
