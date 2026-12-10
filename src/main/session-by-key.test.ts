// The values of a page of records read by the parent's key (SourcePageRequest.byKey), on the three kinds of table the values can live in: local, a linked BaseCraft
// file, a server table. Indexed and exact where the table is joined to its parent by a foreign key; by criteria (a superset the caller narrows) where it cannot be.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { saveRelation } from './db/relations';
import { createTable } from './db/schema';
import { addLinks, addServerLinks } from './links/store';
import { testConnector } from './connectors/test-connector';
import type { RemoteTable } from './connectors/connector';
import { Session, type SessionDeps } from './session';
import { localeInfo } from '../shared/locale-format';
import { f, t } from '../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const opened: Session[] = [];
let dir: string;
beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bckey-'))); });
afterEach(async () => { for (const s of opened.splice(0)) await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** `db` gets Clients (text key Code) and Clients_V (the key and a value), joined by a relationship `enforce`d or not. */
function seed(db: DatabaseSync, enforce: boolean): void {
  createTable(db, t('Clients', [f('Code', 'shortText', { primaryKey: true }), f('Nom', 'shortText')]));
  createTable(db, { ...t('Clients_V', [f('Code', 'shortText', { primaryKey: true }), f('V', 'shortText', { primaryKey: true })]), extra: { accessMultivalue: { table: 'Clients', field: 'Tags', after: 'Nom' } } });
  const r = saveRelation(db, { name: '', parentTable: 'Clients', parentFields: ['Code'], childTable: 'Clients_V', childFields: ['Code'], enforce, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, localeInfo('fr-FR'));
  expect(r.ok).toBe(true);
}
const rows = (p: { rows: unknown[][] }) => p.rows.map((r) => r.join('='));
const BY = (...keys: string[]) => ({ fields: ['Code'], keys: keys.map((k) => [k]) });

describe('pageSource byKey', () => {
  it('a local table joined by a foreign key: the rows of these keys, exact (accents and capitals as stored), not counted', async () => {
    const fe = join(dir, 'a.basecraft');
    createBaseFile(fe, '0.0.0');
    const db = openBaseFile(fe, 'write', '0.0.0').db;
    seed(db, true);
    db.exec("INSERT INTO Clients VALUES ('Été','a'),('ete','b'),('ÉTÉ','c'); INSERT INTO Clients_V VALUES ('Été','x'),('ete','y'),('ÉTÉ','z'),('Été','w')");
    db.close();
    const s = Session.open(fe, deps); opened.push(s);
    const p = await s.pageSource({ kind: 'table', name: 'Clients_V' }, { offset: 0, limit: 100, byKey: BY('Été', 'ÉTÉ'), count: false });
    expect(rows(p)).toEqual(['Été=x', 'ÉTÉ=z', 'Été=w']);
    expect(p.rowids).toEqual([1, 3, 4]);
    expect(p.total).toBe(-1);
    expect((await s.pageSource({ kind: 'table', name: 'Clients_V' }, { offset: 0, limit: 5, byKey: BY() })).rows).toEqual([]);   // no key, no row, no read
    await expect(s.pageSource({ kind: 'table', name: 'Clients_V' }, { offset: 0, limit: 5, byKey: { fields: ['Nope'], keys: [['x']] } })).rejects.toThrow();
    await expect(s.pageSource({ kind: 'query', name: 'Q' }, { offset: 0, limit: 5, byKey: BY('x') })).rejects.toThrow('bc:invalidArgument');
  });
  it('a relationship that is not enforced: by criteria, a text found whatever its case and accents, as before', async () => {
    const fe = join(dir, 'b.basecraft');
    createBaseFile(fe, '0.0.0');
    const db = openBaseFile(fe, 'write', '0.0.0').db;
    seed(db, false);
    db.exec("INSERT INTO Clients VALUES ('ABC','a'); INSERT INTO Clients_V VALUES ('abc','x'),('zzz','y')");
    db.close();
    const s = Session.open(fe, deps); opened.push(s);
    expect(rows(await s.pageSource({ kind: 'table', name: 'Clients_V' }, { offset: 0, limit: 100, byKey: BY('ABC') }))).toEqual(['abc=x']);
  });
  it('a table linked from another BaseCraft file', async () => {
    const data = join(dir, 'data.basecraft'), fe = join(dir, 'front.basecraft');
    createBaseFile(data, '0.0.0');
    const d = openBaseFile(data, 'write', '0.0.0').db;
    seed(d, true);
    d.exec("INSERT INTO Clients VALUES ('A','a'),('B','b'); INSERT INTO Clients_V VALUES ('A','x'),('B','y'),('A','z')");
    d.close();
    createBaseFile(fe, '0.0.0');
    const db = openBaseFile(fe, 'write', '0.0.0').db;
    addLinks(db, fe, 'basecraft', data, ['Clients', 'Clients_V']);
    db.close();
    const s = Session.open(fe, deps); opened.push(s);
    expect(rows(await s.pageSource({ kind: 'table', name: 'Clients_V' }, { offset: 0, limit: 100, byKey: BY('A') }))).toEqual(['A=x', 'A=z']);
  });
  it('a server table: asked by criteria on each field of the key (the server searches it by its own index); the caller keeps the exact keys', async () => {
    const values: RemoteTable = { name: 'Clients_V', remote: 'clients_v', schema: 'public', key: ['Code', 'V'], skipped: [], design: t('Clients_V', [f('Code', 'shortText', { primaryKey: true }), f('V', 'shortText', { primaryKey: true })]) };
    const fe = join(dir, 'srv.basecraft');
    createBaseFile(fe, '0.0.0');
    const db = openBaseFile(fe, 'write', '0.0.0').db;
    addServerLinks(db, 'postgresql', { host: 'db.example', port: 5432, database: 'ventes', user: 'ana', tls: 'verify-full', timeout: 60 }, [values]);
    db.close();
    const fake = testConnector({ tables: [values], rows: { Clients_V: [['A', 'x'], ['B', 'y']] } });
    const s = Session.open(fe, { ...deps, connectors: { postgresql: fake } }); opened.push(s);
    s.setCredential('postgresql://db.example:5432/ventes?tls=verify-full', 'ana', 'secret');
    const p = await s.pageSource({ kind: 'table', name: 'Clients_V' }, { offset: 0, limit: 100, byKey: BY('A', 'B') });
    expect(p.rows).toHaveLength(2);   // the fake serves its rows unfiltered
    expect(fake.lastRequest?.filter).toHaveLength(1);
    expect(fake.lastRequest?.filter[0]).toMatchObject({ column: 0, criteria: { k: 'in', list: [{ k: 'str', v: 'A' }, { k: 'str', v: 'B' }] } });
  });
});
