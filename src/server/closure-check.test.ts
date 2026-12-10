import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { openBaseFile } from '../main/db/file-format';
import { saveObject } from '../main/db/objects';
import { addResource } from '../main/db/resources';
import { publishedBase } from './fixture';
import { boundForms, checkWhitelist, readyOfFile } from './closure-check';
import { UNRESOLVED } from './authorize';
import { emptyWebApp } from '../shared/web-app';
import { join } from 'node:path';
import { addFileLinks, addLinks } from '../main/links/store';
import { createBaseFile } from '../main/db/file-format';
import { createTable } from '../main/db/schema';
import { f, t } from '../shared/test-fixtures';
import os from 'node:os';
import { defaultSpec } from '../shared/import-text';
import { localeInfo } from '../shared/locale-format';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const form = (src: string, extra: object = {}) => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: src }, sections: [{ id: 'detail', controls: [] }], ...extra });

describe('forms bound to a query govern the tables of the query too (G3 M1)', () => {
  it('registers a query-bound form under the query and under every table the query names', () => {
    const objects = [{ kind: 'query' as const, name: 'Q', definition: { formatVersion: '1.0', sql: 'SELECT * FROM A INNER JOIN B ON A.x = B.x' } }, { kind: 'query' as const, name: 'Q2', definition: { formatVersion: '1.0', sql: 'SELECT * FROM Q' } },
      { kind: 'form' as const, name: 'FQ', definition: { recordSource: { kind: 'query', name: 'Q' } } }, { kind: 'form' as const, name: 'FQ2', definition: { recordSource: { kind: 'query', name: 'Q2' } } },
      { kind: 'form' as const, name: 'FT', definition: { recordSource: { kind: 'table', name: 'A' } } }, { kind: 'form' as const, name: 'FSql', definition: { recordSource: { kind: 'sql', sql: 'SELECT 1' } } }];
    const app = { ...emptyWebApp(), forms: ['FQ', 'FQ2', 'FT', 'FSql'].map((name) => ({ name, roles: ['*'], rights: { edit: false, add: false, delete: false } })) };
    const b = boundForms({ tables: ['A', 'B', 'C'], objects }, app);
    expect(Object.fromEntries(b)).toEqual({ 'query:q': ['FQ'], 'table:a': ['FQ', 'FQ2', 'FT'], 'table:b': ['FQ', 'FQ2'], 'query:q2': ['FQ2'] });
  });
});

describe('forms with a multivalued control govern the table of its values too', () => {
  it('registers the form under that table: its rights (add, delete) bound the writes of the values, and the web closure names the table', () => {
    const mv = { table: 'A_V', keys: [{ parent: 'Id', child: 'Id' }], value: 'V' };
    const f = { recordSource: { kind: 'table', name: 'A' }, sections: [{ kind: 'detail', controls: [{ kind: 'comboBox', name: 'C', props: { MultiValues: mv } }, { kind: 'comboBox', name: 'D', props: { MultiValues: 'x' } }] }] };
    const objects = [{ kind: 'form' as const, name: 'F', definition: f }];
    const app = { ...emptyWebApp(), forms: [{ name: 'F', roles: ['*'], rights: { edit: true, add: false, delete: false } }] };
    expect(Object.fromEntries(boundForms({ tables: ['A', 'A_V'], objects }, app))).toEqual({ 'table:a': ['F'], 'values:a_v': ['F'] });
  });
});

describe('forms on a query whose tables cannot be resolved (G3 leftover)', () => {
  const rights = { edit: false, add: false, delete: false };
  it('a Query Design 2.x query or a missing one registers its form as unresolved, and the start warns', () => {
    const objects = [{ kind: 'query' as const, name: 'Q2x', definition: { formatVersion: '2.0', sql: 'SELECT * FROM A' } }, { kind: 'form' as const, name: 'F2x', definition: { recordSource: { kind: 'query', name: 'Q2x' } } },
      { kind: 'form' as const, name: 'FGhost', definition: { recordSource: { kind: 'query', name: 'Ghost' } } }];
    const app = { ...emptyWebApp(), forms: [{ name: 'F2x', roles: ['*'], rights }, { name: 'FGhost', roles: ['*'], rights }] };
    expect(Object.fromEntries(boundForms({ tables: ['A'], objects }, app))).toMatchObject({ [UNRESOLVED]: ['F2x', 'FGhost'] });
  });
  it('checkWhitelist warns about it', () => {
    const { dir, base } = publishedBase(); dirs.push(dir);
    const db = openBaseFile(base, 'write', '0.0.0').db;
    saveObject(db, 'query', 'Q2x', { formatVersion: '2.0', sql: 'SELECT * FROM Clients' } as never, null);
    saveObject(db, 'form', 'F2x', { formatVersion: '1.0', recordSource: { kind: 'query', name: 'Q2x' }, sections: [{ id: 'detail', controls: [] }] } as never, null);
    db.close();
    const app = { ...emptyWebApp(), forms: [{ name: 'F2x', roles: ['*'], rights }], queries: [{ name: 'Q2x', roles: ['*'], kind: 'select' as const }], tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }] };
    const r = checkWhitelist(base, app);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join('|')).toMatch(/form F2x: its record source query names no table/);
    expect(r.bound.get(UNRESOLVED)).toEqual(['F2x']);
  });
});

describe('the whitelist is checked against the base at start', () => {
  it('stops on a published name that does not exist, and on a form that needs an unpublished table', () => {
    const { dir, base } = publishedBase(); dirs.push(dir);
    const db = openBaseFile(base, 'write', '0.0.0').db;
    saveObject(db, 'form', 'F1', form('Clients') as never, null);
    db.close();
    const open = { ...emptyWebApp(), forms: [{ name: 'F1', roles: ['*'], rights: { edit: false, add: false, delete: false } }] };
    expect(checkWhitelist(base, open).errors.join('|')).toMatch(/table:Clients/);
    const ok = { ...open, tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }] };
    expect(checkWhitelist(base, ok).errors).toEqual([]);
    expect(checkWhitelist(base, { ...ok, reports: [{ name: 'Ghost', roles: ['*'], export: [] }] }).errors.join('|')).toMatch(/report Ghost: missing/);
  });
  it('lists the pictures a published form names', () => {
    const { dir, base } = publishedBase(); dirs.push(dir);
    const db = openBaseFile(base, 'write', '0.0.0').db;
    saveObject(db, 'form', 'F1', form('Clients', { picture: 'logo' }) as never, null);
    addResource(db, 'logo', PNG);
    addResource(db, 'secret', PNG);
    db.close();
    const app = { ...emptyWebApp(), forms: [{ name: 'F1', roles: ['*'], rights: { edit: false, add: false, delete: false } }], tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }] };
    expect([...checkWhitelist(base, app).resources]).toEqual(['logo']);
  });
});

describe('web readiness report of a file (G6)', () => {
  it('reads the code and objects of the file: Python, macro, SQL text, local tables, attachments, with and without a whitelist', () => {
    const { dir, base } = publishedBase(); dirs.push(dir);
    const db = openBaseFile(base, 'write', '0.0.0').db;
    saveObject(db, 'module', 'Util', { formatVersion: '1.0', source: 'import os\ndef f():\n    db.execute("DELETE FROM Docs WHERE Nom = \'A\'")\n', exports: [] } as never, null);
    saveObject(db, 'macro', 'M1', { formatVersion: '1.0', items: [{ k: 'action', action: 'RunSQL', args: { SQLStatement: 'DELETE FROM Docs' } }] } as never, null);
    db.close();
    expect(readyOfFile(base).text).toEqual(['module Util line 1: files (import os)', 'module Util line 3: sqlText (db.execute("DELETE FROM Docs WHERE Nom = \'A\'"))', 'macro M1 #1 RunSQL: sqlText (DELETE FROM Docs)']);
    const app = { ...emptyWebApp(), modules: [{ name: 'Util', roles: ['*'] }], tables: [{ name: 'Docs', read: ['*'], insert: ['*'], update: [], delete: [] }, { name: 'Clients', read: ['*'], insert: ['*'], update: [], delete: [] }] };
    const codes = readyOfFile(base, app).items.map((i) => `${i.object.name}:${i.code}`);
    expect(codes).toContain('Docs:localWrite');
    expect(codes).toContain('Docs:attachUpload');
    expect(codes).not.toContain('Clients:localWrite');   // a server table
    expect(checkWhitelist(base, app).warnings.join('|')).toMatch(/table Docs: localWrite/);
  });
});

describe('serverLinkedNames', () => {
  it('lists the tables linked to a server, not the local ones', async () => {
    const { serverLinkedNames } = await import('./closure-check');
    const { publishedBase } = await import('./fixture');
    const { dir, base } = publishedBase();
    try { expect(serverLinkedNames(base)).toEqual(['Clients']); } finally { (await import('node:fs')).rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('a published table linked to a file (the separate server reads no file)', () => {
  it('stops the start with an error that names the table and says what to do; Serve on the network accepts it', () => {
    const { dir, base } = publishedBase(); dirs.push(dir);
    const csv = join(dir, 'liste.csv');
    fs.writeFileSync(csv, 'id;nom\r\n1;A');
    const db = openBaseFile(base, 'write', '0.0.0').db;
    addFileLinks(db, base, 'text', csv, [{ name: 'Liste', remote: 'liste', props: { spec: { ...defaultSpec(localeInfo('en-US')), delimiter: ';', hasHeader: true, fields: [{ name: 'id', type: 'longInteger', indexed: 'no', skip: false }] }, columns: ['id'] } }]);
    saveObject(db, 'query', 'QListe', { formatVersion: '1.0', sql: 'SELECT * FROM Liste' } as never, null);
    db.close();
    const app = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Liste', read: ['*'], insert: [], update: [], delete: [] }], queries: [{ name: 'QListe', roles: ['*'], kind: 'select' as const }] };
    const r = checkWhitelist(base, app);
    expect(r.errors).toEqual([expect.stringMatching(/^table Liste: fileLink \(Liste\) - .*convert the table to a local table/), expect.stringMatching(/^query QListe: fileLink \(Liste\)/)]);
    expect(checkWhitelist(base, app, true).errors).toEqual([]);
    expect(checkWhitelist(base, { ...app, tables: app.tables.slice(0, 1), queries: [] }).errors).toEqual([]); // not published: the server never reaches it
  });
});

describe('a published table linked to a BaseCraft data file', () => {
  it('is served when the file is beside the base or below it, refused at the start with the way out when it is anywhere else', () => {
    const { dir, base } = publishedBase(); dirs.push(dir);
    const out = fs.mkdtempSync(join(os.tmpdir(), 'bcdata-')); dirs.push(out);
    const make = (file: string, table: string) => { createBaseFile(file, '0.0.0'); const d = openBaseFile(file, 'write', '0.0.0').db; createTable(d, t(table, [f('Nom', 'shortText')])); d.close(); };
    fs.mkdirSync(join(dir, 'data'));
    make(join(dir, 'data', 'in.basecraft'), 'Inner'); make(join(out, 'out.basecraft'), 'Outer');
    const db = openBaseFile(base, 'write', '0.0.0').db;
    addLinks(db, base, 'basecraft', join(dir, 'data', 'in.basecraft'), ['Inner']); addLinks(db, base, 'basecraft', join(out, 'out.basecraft'), ['Outer']);
    db.close();
    const pub = (n: string) => ({ name: n, read: ['*'], insert: [], update: [], delete: [] });
    expect(checkWhitelist(base, { ...emptyWebApp(), tables: [pub('Inner')] }).errors).toEqual([]);
    expect(checkWhitelist(base, { ...emptyWebApp(), tables: [pub('Outer')] }).errors).toEqual([expect.stringMatching(/^table Outer: dataFileOutside \(Outer\) - put the data file beside the base/)]);
    expect(checkWhitelist(base, { ...emptyWebApp(), tables: [pub('Outer')] }, true).errors).toEqual([]);
  });
});
