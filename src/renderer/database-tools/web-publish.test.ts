import { describe, expect, it } from 'vitest';
import { closure, defaultApp, readiness, type WebWorld } from './web-publish';
import { parseWebApp } from '../../shared/web-app';

const form = (recordSource: unknown, controls: Record<string, unknown>[] = []) => ({ formatVersion: '1.0', recordSource, props: {},
  sections: [{ kind: 'detail', height: 100, props: {}, controls: controls.map((props, i) => ({ kind: 'subform', name: `c${i}`, left: 0, top: 0, width: 1, height: 1, props })) }] });
const world: WebWorld = {
  tables: ['Clients', 'Commandes', 'Villes'],
  objects: [
    { kind: 'query', name: 'QTotaux', definition: { formatVersion: '1.0', sql: 'SELECT * FROM Commandes' } },
    { kind: 'query', name: 'QPurge', definition: { formatVersion: '1.0', sql: 'DELETE FROM Commandes' } },
    { kind: 'form', name: 'FClients', definition: form({ kind: 'table', name: 'Clients' }, [{ SourceObject: 'FCommandes' }, { RowSource: 'Villes', RowSourceType: 'tableQuery' }]) },
    { kind: 'form', name: 'FCommandes', definition: form({ kind: 'query', name: 'QTotaux' }) },
    { kind: 'form', name: 'FSql', definition: form({ kind: 'sql', sql: 'SELECT * FROM Clients' }) },
    { kind: 'report', name: 'RClients', definition: form({ kind: 'table', name: 'Clients' }) },
    { kind: 'macro', name: 'MOuvrir', definition: { formatVersion: '1.0', items: [{ k: 'action', action: 'OpenReport', args: { ReportName: 'RClients' } },
      { k: 'action', action: 'RunSQL', args: { SQLStatement: 'DELETE FROM Clients' } }] } },
  ],
  modules: [{ name: 'Util', source: 'def f():\n    return 1\n' }, { name: 'Bad', source: 'import os\ndef g():\n    db.execute("DELETE FROM Clients")\n    return open("x.txt")\n' }],
};
const names = (r: { kind: string; name: string }[]) => r.map((x) => `${x.kind}:${x.name}`);

describe('closure', () => {
  it('takes subforms and row sources, follows macros, does not go through a query', () => {
    expect(names(closure(world, [{ kind: 'form', name: 'fclients' }]))).toEqual(['form:FClients', 'table:Clients', 'form:FCommandes', 'table:Villes', 'query:QTotaux']);
    expect(names(closure(world, [{ kind: 'macro', name: 'MOuvrir' }]))).toEqual(['macro:MOuvrir', 'report:RClients', 'table:Clients']);
    expect(names(closure(world, [{ kind: 'query', name: 'QTotaux' }]))).toEqual(['query:QTotaux']);
  });
});

describe('defaultApp', () => {
  const app = defaultApp(world);
  it('publishes every form, report, macro and module, and the tables and queries they need, read-only', () => {
    expect(app.forms.map((f) => f.name)).toEqual(['FClients', 'FCommandes', 'FSql']);
    expect(app.forms.every((f) => f.roles[0] === '*' && !f.rights.edit)).toBe(true);
    expect(app.modules.map((m) => m.name)).toEqual(['Util', 'Bad']);
    expect(app.tables.map((t) => t.name).sort()).toEqual(['Clients', 'Villes']);   // Commandes is only inside the published query
    expect(app.queries).toEqual([{ name: 'QTotaux', roles: ['*'], kind: 'select' }]);
    expect(() => parseWebApp(app)).not.toThrow();
  });
  it('never proposes a query that changes data to every account: the check names it, until the user publishes it', () => {
    const w: WebWorld = { ...world, objects: [...world.objects, { kind: 'macro', name: 'MPurge', definition: { formatVersion: '1.0', items: [{ k: 'action', action: 'OpenQuery', args: { QueryName: 'QPurge' } }] } }] };
    const first = defaultApp(w);
    expect(first.macros.map((m) => m.name)).toContain('MPurge');
    expect(first.queries.map((q) => q.name)).toEqual(['QTotaux']);
    const issues = (a: typeof first) => readiness(w, a).filter((i) => i.object.name === 'MPurge').map((i) => `${i.level} ${i.code} ${i.detail}`);
    expect(issues(first)).toEqual(['error needsAction QPurge']);
    expect(issues({ ...first, queries: [...first.queries, { name: 'QPurge', roles: ['boss'], kind: 'action' }] })).toEqual([]);
    expect(issues({ ...first, queries: [] }).filter((x) => x.includes('QTotaux'))).toEqual([]); // the macro does not run that one
  });
});

describe('action queries keep the power of their designer: roles wider than the write roles of the tables warn (G3 M2)', () => {
  const app = (roles: string[], write: string[], extra: object = {}) => parseWebApp({ version: 1, tables: [{ name: 'Commandes', read: ['*'], insert: write, update: write, delete: write }],
    queries: [{ name: 'QPurge', roles, kind: 'action' }], ...extra });
  const codes = (a: ReturnType<typeof parseWebApp>, w: WebWorld = world) => readiness(w, a).filter((i) => i.code.startsWith('action')).map((i) => `${i.code}:${i.detail}`);
  it('warns when a role of the query cannot write the table it targets, or the table is not published', () => {
    expect(codes(app(['*'], []))).toEqual(['actionRoles:Commandes']);
    expect(codes(app(['clerk'], ['boss']))).toEqual(['actionRoles:Commandes']);
    expect(codes(app(['clerk'], ['Clerk', 'boss']))).toEqual([]);
    expect(codes(app(['boss'], ['*']))).toEqual([]);
    expect(codes(app(['clerk'], []))).toEqual(['actionRoles:Commandes']);
    expect(codes(parseWebApp({ version: 1, queries: [{ name: 'QPurge', roles: ['clerk'], kind: 'action' }] }))).toEqual(['actionRoles:Commandes']);
    expect(codes(app([], []))).toEqual([]); // nobody runs it
  });
  it('0.9.3: the right it uses is the one that counts (a delete query needs Delete), and a table with a column list is acted on beyond that list', () => {
    const t = (o: object) => parseWebApp({ version: 1, tables: [{ name: 'Commandes', read: ['*'], insert: [], update: ['clerk'], delete: [], ...o }], queries: [{ name: 'QPurge', roles: ['clerk'], kind: 'action' }] });
    expect(codes(t({}))).toEqual(['actionRoles:Commandes']);   // QPurge deletes; clerk may only change
    expect(codes(t({ delete: ['clerk'] }))).toEqual([]);
    expect(codes(t({ delete: ['clerk'], writeColumns: ['Id'] }))).toEqual(['actionColumns:Commandes']);
    expect(codes(t({ delete: ['clerk'], updateColumns: ['Id'] }))).toEqual(['actionColumns:Commandes']);
  });
  it('a pass-through action query always warns', () => {
    const pt = { ...world, objects: [...world.objects, { kind: 'query' as const, name: 'QNative', definition: { formatVersion: '2.0', sql: 'DELETE FROM commandes', passThrough: { kind: 'postgresql', params: {}, returnsRecords: false } } }] };
    expect(codes(parseWebApp({ version: 1, queries: [{ name: 'QNative', roles: ['boss'], kind: 'action' }], tables: [{ name: 'Commandes', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }] }), pt)).toEqual(['actionPassThrough:']);
  });
});

describe('readiness', () => {
  const full = defaultApp(world);
  const codes = (a = full) => readiness(world, a).map((i) => `${i.level}:${i.code}:${i.object.name}`);
  it('the default whitelist of this base has no structural issue (constructs are in the web-ready report)', () => {
    expect(codes()).toEqual([]);
  });
  it('a leak is an error, a macro opening an unpublished report a warning', () => {
    expect(codes({ ...full, tables: full.tables.filter((t) => t.name !== 'Villes') })).toContain('error:needs:FClients');
    expect(codes({ ...full, reports: [] })).toContain('warning:macroReport:MOuvrir');
  });
  it('start form and missing objects', () => {
    expect(codes({ ...full, startForm: 'FNope' })).toContain('error:startForm:FNope');
    expect(codes({ ...full, macros: [...full.macros, { name: 'Gone', roles: [] }] })).toContain('error:missing:Gone');
  });
});

describe('system tables (bc_*) are never read by a published query', () => {
  const w: WebWorld = { ...world, objects: [...world.objects,
    { kind: 'query', name: 'QSys', definition: { formatVersion: '1.0', sql: 'SELECT name, definition FROM bc_objects' } },
    { kind: 'query', name: 'QOuter', definition: { formatVersion: '1.0', sql: 'SELECT * FROM QSys' } }] };
  const sys = (qs: string[]) => readiness(w, parseWebApp({ version: 1, queries: qs.map((name) => ({ name, roles: ['*'], kind: 'select' })) })).filter((i) => i.code === 'systemTable').map((i) => `${i.object.name}:${i.detail}`);
  it('is an error on the query that reads one, directly or through another query', () => {
    expect(sys(['QSys'])).toEqual(['QSys:bc_objects']);
    expect(sys(['QOuter', 'QSys'])).toEqual(['QOuter:bc_objects', 'QSys:bc_objects']);
    expect(sys(['QTotaux'])).toEqual([]);
  });
});

describe('linked files are not read by the separate web server', () => {
  const w: WebWorld = { ...world, fileTables: ['Villes'], objects: [...world.objects,
    { kind: 'query', name: 'QVilles', definition: { formatVersion: '1.0', sql: 'SELECT * FROM Villes' } },
    { kind: 'query', name: 'QOuter', definition: { formatVersion: '1.0', sql: 'SELECT * FROM QVilles' } },
    { kind: 'form', name: 'FQ', definition: form({ kind: 'query', name: 'QOuter' }) }] };
  const files = (app: Parameters<typeof readiness>[1], serve = false) => readiness(w, app, serve).filter((i) => i.code === 'fileLink').map((i) => `${i.level}:${i.object.kind}:${i.object.name}:${i.detail}`);
  const all = defaultApp(w);
  it('is an error on the table, on the queries, forms and macros that read it, whichever way', () => {
    const app = { ...all, queries: [...all.queries, { name: 'QVilles', roles: ['*'], kind: 'select' as const }] };
    expect(files(app).sort()).toEqual(['error:form:FClients:Villes', 'error:form:FQ:Villes', 'error:query:QOuter:Villes', 'error:query:QVilles:Villes', 'error:table:Villes:Villes']);
  });
  it('names nothing that does not read a linked file, and nothing that is not published', () => {
    const other = { ...all, tables: [], forms: all.forms.filter((f) => f.name === 'FCommandes'), reports: [], macros: [], queries: all.queries.filter((q) => q.name === 'QTotaux') };
    expect(files(other)).toEqual([]);
  });
  it('is no error for Serve on the network, whose own files are the owner\'s', () => {
    expect(files(all, true)).toEqual([]);
    expect(readiness({ ...w, fileTables: undefined }, all).filter((i) => i.code === 'fileLink')).toEqual([]);
  });
});

describe('a BaseCraft data file on the separate web server', () => {
  const w: WebWorld = { ...world, dataFileTables: ['Villes'] };
  const app = defaultApp(w);
  const codes = (x: WebWorld, serve = false) => readiness(x, app, serve).filter((i) => i.code === 'dataFile' || i.code === 'dataFileOutside').map((i) => `${i.level}:${i.code}:${i.object.name}`);
  it('the dialog warns (it cannot know where the base will be put); the server checks the real place and makes it an error outside the folder', () => {
    expect(codes(w)).toContain('warning:dataFile:Villes');
    expect(codes({ ...w, outsideDataTables: [] })).toEqual([]);
    expect(codes({ ...w, outsideDataTables: ['Villes'] })).toContain('error:dataFileOutside:Villes');
    expect(codes({ ...w, outsideDataTables: ['Villes'] }, true)).toEqual([]);
  });
});
