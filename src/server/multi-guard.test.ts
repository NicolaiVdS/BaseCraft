// A criterion on a multivalued column the datasheet draws reads the table of its values: an account that may not read that table must get what it
// gets for a field that does not exist, on every path that carries a criterion (authorize.ts guardColumns).
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { localeInfo } from '../shared/locale-format';
import { f, t } from '../shared/test-fixtures';
import { createTable } from '../main/db/schema';
import { saveRelation } from '../main/db/relations';
import { openBaseFile } from '../main/db/file-format';
import { saveObject } from '../main/db/objects';
import { emptyWebApp, type WebApp } from '../shared/web-app';
import { guardColumns, touched, type Principal } from './authorize';
import { BrowserSession } from './browser-session';
import { publishedBase } from './fixture';
import { inProcess } from './session-link';
import type { Link } from './served';

const QUERIES = {
  Q_Tout: 'SELECT N, Nom, Couleurs FROM Personnes', Q_Value: 'SELECT Nom, Couleurs.Value AS V FROM Personnes', Q_Where: "SELECT Nom FROM Personnes WHERE Couleurs.Value = 'd'", Q_Plain: 'SELECT N, Nom FROM Personnes', Q_NoKey: 'SELECT Nom, Couleurs FROM Personnes',
  Q_Raw: 'SELECT Nom FROM Personnes WHERE Couleurs = "d"',
};
const design = { fields: [{ name: 'id' }, { name: 'Nom' }], extra: { multiColumns: [{ field: 'Couleurs', after: 'Nom', values: { table: 'Clients_Couleurs', keys: [], value: 'Couleurs' } }] } };
const link: Link = { call: async (m, a) => { if (m === 'tableDesign' && String(a[0]).toLowerCase() === 'clients') return design; if (m === 'tableDesign') return { fields: [{ name: 'x' }] }; throw new Error(`unexpected ${m}`); } };
const app: WebApp = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Clients_Couleurs', read: ['hr'], insert: [], update: [], delete: [] }] };
const staff: Principal = { user: 'ana', roles: [] }, hr: Principal = { user: 'h', roles: ['hr'] };
const crit = [{ field: 'Couleurs', criteria: '"d"' }];
const refuses = async (who: Principal, ch: string, ...a: unknown[]): Promise<boolean> => {
  try { await guardColumns(app, who, link, ch, a); return false; } catch (e) { expect((e as Error).message).toBe('bc:notFound'); return true; }
};

describe('guardColumns: one decision for every path that carries a criterion, a sort or a total', () => {
  const calls: [string, unknown[]][] = [
    ['rowsCount', ['Clients', crit]],
    ['rowsPage', ['Clients', { offset: 0, limit: 5, filter: crit }]],
    ['rowsPage', ['clients', { offset: 0, limit: 5, filter: [{ field: 'couleurs', criteria: 'Is Null' }] }]],
    ['rowsPage', ['Clients', { offset: 0, limit: 5, sort: { field: 'Couleurs', dir: 'asc' } }]],
    ['sourcesPage', [{ kind: 'table', name: 'Clients' }, { offset: 0, limit: 5, filter: crit }]],
    ['sourcesPage', [{ kind: 'table', name: 'Clients' }, { offset: 0, limit: 5, sort: [{ field: 'Couleurs', dir: 'asc' }] }]],
    ['sourcesPage', [{ kind: 'table', name: 'Clients' }, { offset: 0, limit: 5, aggregates: [{ field: 'Couleurs', fn: 'count' }] }]],
    ['export', [{ ref: { kind: 'table', name: 'Clients' }, filter: crit }]],
    ['export', [{ ref: { kind: 'table', name: 'Clients' }, sort: [{ field: 'Couleurs', dir: 'asc' }] }]],
    ['chartsData', [{ source: { kind: 'table', name: 'Clients' }, spec: { source: null, axis: ['Couleurs'], legend: '', values: [] }, link: { fields: ['Couleurs'], values: ['d'] } }]],
    ['chartsData', [{ source: { kind: 'table', name: 'Clients' }, spec: { source: { kind: 'table', name: 'Clients' }, axis: [], legend: 'Couleurs', values: [] } }]],
    ['chartsData', [{ source: { kind: 'table', name: 'Clients' }, spec: { source: null, axis: [], legend: '', values: [{ field: 'Couleurs', agg: 'count' }] } }]],
  ];
  it.each(calls)('%s on the drawn column is refused as an unknown field for an account that may not read the values table, allowed for one that may', async (ch, a) => {
    expect(await refuses(staff, ch, ...a)).toBe(true);
    expect(await refuses(hr, ch, ...a)).toBe(false);
  });
  it('leaves alone what is no business of the guard: real fields, another table, a query, no criterion at all', async () => {
    for (const [ch, a] of [
      ['rowsCount', ['Clients', [{ field: 'Nom', criteria: '"d"' }]]], ['rowsCount', ['Clients']], ['rowsPage', ['Clients', { offset: 0, limit: 5 }]],
      ['rowsCount', ['Other', crit]], ['sourcesPage', [{ kind: 'query', name: 'Q' }, { offset: 0, limit: 5, filter: crit }]],
      ['export', [{ ref: { kind: 'query', name: 'Q' }, filter: crit }]], ['rowsLookup', ['Clients', 'Nom']],
    ] as [string, unknown[]][]) expect(await refuses(staff, ch, ...a), `${ch} ${JSON.stringify(a)}`).toBe(false);
  });
  it('a real field wins over a drawn column of the same name (as in the datasheet)', async () => {
    const same: Link = { call: async () => ({ fields: [{ name: 'Couleurs' }], extra: design.extra }) };
    await expect(guardColumns(app, staff, same, 'rowsCount', ['Clients', crit])).resolves.toBeUndefined();
  });
  it('no whitelist (--dev only): nothing to decide', async () => {
    await expect(guardColumns(null, staff, link, 'rowsCount', ['Clients', crit])).resolves.toBeUndefined();
  });
  it('names the table and the fields each channel touches', () => {
    expect(touched('rowsCount', ['Clients', crit])).toEqual({ table: 'Clients', fields: ['Couleurs'] });
    expect(touched('rowsPage', ['Clients', { filter: crit, sort: { field: 'Nom', dir: 'asc' } }])).toEqual({ table: 'Clients', fields: ['Couleurs', 'Nom'] });
    expect(touched('sourcesPage', [{ kind: 'query', name: 'Q' }, { filter: crit }])).toBeUndefined();
    expect(touched('baseTheme', [])).toBeUndefined();
  });
});

describe('through a served base', () => {
  const open: BrowserSession[] = [], dirs: string[] = [];
  afterEach(async () => { for (const s of open.splice(0)) await s.close(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const serve = async (who: Principal) => {
    const { dir, base } = publishedBase();
    dirs.push(dir);
    const db = openBaseFile(base, 'write', '0.0.0').db;
    createTable(db, t('Personnes', [f('N', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText')]));
    createTable(db, { ...t('Personnes_Couleurs', [f('N', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Couleurs', 'shortText', { primaryKey: true })]), extra: { accessMultivalue: { table: 'Personnes', field: 'Couleurs', after: 'Nom' } } });
    saveRelation(db, { name: '', parentTable: 'Personnes', parentFields: ['N'], childTable: 'Personnes_Couleurs', childFields: ['N'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, localeInfo('en-US'));
    db.exec("INSERT INTO Personnes VALUES (1, 'A'), (2, 'B'); INSERT INTO Personnes_Couleurs VALUES (1, 'b'), (1, 'd'), (2, 'a')");
    db.close();
    const a: WebApp = { ...emptyWebApp(), tables: [{ name: 'Personnes', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Personnes_Couleurs', read: ['hr'], insert: [], update: [], delete: [] }] };
    const s = await BrowserSession.open({ base, appVersion: '0.0.0', region: 'en-US', refreshSeconds: 60, factory: inProcess(), fakeServer: true, app: a, principal: who }, 's', { user: 'ana', password: 'secret' });
    open.push(s);
    return s;
  };
  const yes = [{ field: 'Couleurs', criteria: '"d"' }], no = [{ field: 'Couleurs', criteria: '"zz"' }], unknown = [{ field: 'Nope', criteria: '"d"' }];
  const answer = (p: Promise<unknown>) => p.then((v) => ({ ok: v }), (e: Error) => ({ err: e.message }));
  it('an account that may not read the values table gets the answer of an unknown field, not one yes or no per criterion', async () => {
    const s = await serve({ user: 'ana', roles: [] });
    const page = (filter: unknown[]) => ({ offset: 0, limit: 5, filter });
    for (const f of [yes, no]) {
      const w = await answer(s.call('rowsCount', ['Personnes', f]));
      expect(w).toEqual(await answer(s.call('rowsCount', ['Personnes', unknown])));
      expect(w).toEqual({ err: 'bc:notFound' });
      expect(await answer(s.call('rowsPage', ['Personnes', page(f)]))).toEqual({ err: 'bc:notFound' });
      expect(await answer(s.call('sourcesPage', [{ kind: 'table', name: 'Personnes' }, page(f)]))).toEqual({ err: 'bc:notFound' });
    }
    // a Where Condition reads the table's own columns only: the drawn column is not one, for anybody
    expect(await answer(s.call('sourcesPage', [{ kind: 'table', name: 'Personnes' }, { offset: 0, limit: 5, where: '[Couleurs] = "d"' }]))).toHaveProperty('err');
    expect(await s.call('rowsCount', ['Personnes'])).toBe(2);
  });
  it('an account that may read it filters by value', async () => {
    const s = await serve({ user: 'h', roles: ['hr'] });
    expect(await s.call('rowsCount', ['Personnes', yes])).toBe(1);
    expect(await s.call('rowsCount', ['Personnes', no])).toBe(0);
  });
});

describe('through a published query: the query’s own power, as for any table it reads; the table of values is no table the browser may name', () => {
  const open: BrowserSession[] = [], dirs: string[] = [];
  afterEach(async () => { for (const s of open.splice(0)) await s.close(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const serve = async (who: Principal) => {
    const { dir, base } = publishedBase();
    dirs.push(dir);
    const db = openBaseFile(base, 'write', '0.0.0').db;
    createTable(db, t('Personnes', [f('N', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText')]));
    createTable(db, { ...t('Personnes_Couleurs', [f('N', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Couleurs', 'shortText', { primaryKey: true })]), extra: { accessMultivalue: { table: 'Personnes', field: 'Couleurs', after: 'Nom' } } });
    saveRelation(db, { name: '', parentTable: 'Personnes', parentFields: ['N'], childTable: 'Personnes_Couleurs', childFields: ['N'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, localeInfo('en-US'));
    db.exec("INSERT INTO Personnes VALUES (1, 'A'), (2, 'B'); INSERT INTO Personnes_Couleurs VALUES (1, 'b'), (1, 'd'), (2, 'a')");
    for (const [name, q] of Object.entries(QUERIES)) saveObject(db, 'query', name, { formatVersion: '1.0', sql: q }, null);
    db.close();
    const a: WebApp = { ...emptyWebApp(), tables: [{ name: 'Personnes', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Personnes_Couleurs', read: ['hr'], insert: ['hr'], update: [], delete: ['hr'] }],
      queries: ['Q_Tout', 'Q_Value', 'Q_Where', 'Q_Plain', 'Q_NoKey'].map((name) => ({ name, roles: ['*'], kind: 'select' as const })) };
    const s = await BrowserSession.open({ base, appVersion: '0.0.0', region: 'en-US', refreshSeconds: 60, factory: inProcess(), fakeServer: true, app: a, principal: who }, 's', { user: 'ana', password: 'secret' });
    open.push(s);
    return s;
  };
  const q = (name: string) => ({ kind: 'query' as const, name });
  const answer = (p: Promise<unknown>) => p.then((v) => ({ ok: v }), (e: Error) => ({ err: e.message }));
  it('an account that may not read the table of values gets the values a published query shows, never the table’s name, and no way to ask the table', async () => {
    const s = await serve({ user: 'ana', roles: [] });
    const page = (await s.call('sourcesPage', [q('Q_Tout'), { offset: 0, limit: 5 }])) as { rows: unknown[][] };
    expect(page.rows).toEqual([[1, 'A', 'b; d'], [2, 'B', 'a']]);   // the query's own power: the column shows its values
    expect(((await s.call('sourcesPage', [q('Q_Value'), { offset: 0, limit: 5 }])) as { rows: unknown[][] }).rows.map((r) => r.join('|')).sort()).toEqual(['A|b', 'A|d', 'B|a']);
    expect(((await s.call('sourcesPage', [q('Q_Where'), { offset: 0, limit: 5 }])) as { rows: unknown[][] }).rows).toEqual([['A']]);
    const info = (await s.call('sourcesDescribe', [q('Q_Tout')])) as { fields: { name: string; multi?: { values: { table: string } } }[] };
    expect(info.fields[2]!.multi!.values.table).toBe('t1');   // the table the account may not read keeps its columns, not its name
    expect(JSON.stringify(info)).not.toContain('Personnes_Couleurs');
    // a browser is never given the keys a column was read by (columns the query does not select), nor the names of the values table's columns when it may not read it
    const keyed = (await s.call('sourcesPage', [q('Q_Tout'), { offset: 0, limit: 5, multiKeys: true }])) as { rows: unknown[][] };
    expect(keyed.rows).toEqual([[1, 'A', '["b","d"]'], [2, 'B', '["a"]']]);
    const keyless = (await s.call('sourcesPage', [q('Q_NoKey'), { offset: 0, limit: 5, multiKeys: true }])) as { rows: unknown[][] };
    expect(keyless.rows).toEqual([['A', '["b","d"]'], ['B', '["a"]']]);   // no N after the columns
    const m = (info.fields[2] as unknown as { multi: { values: { keys: unknown[]; value: string }; keyAt: number[] } }).multi;
    expect(m.values.keys).toEqual([]); expect(m.values.value).toBe(''); expect(m.keyAt).toEqual([]);
    // the column is the query's: a criterion on it is a criterion on its output, as on any column of a query; another name is an unknown field
    expect(((await s.call('sourcesPage', [q('Q_Tout'), { offset: 0, limit: 5, filter: [{ field: 'Couleurs', criteria: '"d"' }] }])) as { rows: unknown[][] }).rows).toEqual([[1, 'A', 'b; d']]);
    expect(await answer(s.call('sourcesPage', [q('Q_Plain'), { offset: 0, limit: 5, filter: [{ field: 'Couleurs', criteria: '"d"' }] }]))).toEqual({ err: 'bc:notFound' });
    // the table of values itself, by every path: as for any table the account may not read
    for (const call of [['sourcesPage', [{ kind: 'table', name: 'Personnes_Couleurs' }, { offset: 0, limit: 5 }]], ['rowsPage', ['Personnes_Couleurs', { offset: 0, limit: 5 }]],
      ['sourcesPage', [{ kind: 'table', name: 'Personnes_Couleurs' }, { offset: 0, limit: 5, byKey: { fields: ['N'], keys: [[1]] } }]], ['rowsInsert', ['Personnes_Couleurs', { N: 1, Couleurs: 'z' }]],
      ['rowsLookup', ['Personnes_Couleurs', 'Couleurs']]] as [string, unknown[]][]) {
      expect(await answer(s.call(call[0] as never, call[1])), call[0]).toEqual({ err: 'bc:notFound' });
    }
    // a query the whitelist does not name, and free SQL, stay out
    expect(await answer(s.call('sourcesPage', [q('Q_Raw'), { offset: 0, limit: 5 }]))).toEqual({ err: 'bc:notFound' });
    expect(await answer(s.call('sourcesPage', [{ kind: 'sql', sql: "SELECT Couleurs.Value FROM Personnes" }, { offset: 0, limit: 5 }]))).toHaveProperty('err');
    // sorting or totalling the column is no option: an unknown field
    expect(await answer(s.call('sourcesPage', [q('Q_Tout'), { offset: 0, limit: 5, sort: [{ field: 'Couleurs', dir: 'asc' }] }]))).toEqual({ err: 'bc:notFound' });
  });
  it('an account that may read it sees its name, and reaches the ordinary calls on it (its table rights)', async () => {
    const s = await serve({ user: 'h', roles: ['hr'] });
    const info = (await s.call('sourcesDescribe', [q('Q_Tout')])) as { fields: { multi?: { values: { table: string } } }[] };
    expect(info.fields[2]!.multi!.values.table).toBe('Personnes_Couleurs');
    // past the guard (a local table is never written from the browser: the data process says so), where the other account is told the table is unknown
    expect(await answer(s.call('rowsInsert', ['Personnes_Couleurs', { N: 2, Couleurs: 'z' }]))).toEqual({ err: 'bc:readOnly' });
  });
});
