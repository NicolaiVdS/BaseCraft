import { describe, expect, it } from 'vitest';
import { emptyWebApp, type WebApp } from '../../shared/web-app';
import { formUse, neededRoles, proposeRights, widerThanNeeded } from './web-rights';
import { defaultApp } from './web-publish';
import type { ReadyWorld } from './web-ready';

const ctl = (name: string, kind: string, props: Record<string, unknown> = {}) => ({ kind, name, props });
const form = (recordSource: unknown, controls: unknown[], props: Record<string, unknown> = {}) => ({ formatVersion: '1.0', recordSource, props, sections: [{ kind: 'detail', height: 100, props: {}, controls }] });
const world: ReadyWorld = { tables: ['Customers', 'Orders', 'Notes'], modules: [], columns: { Customers: ['Id', 'Name', 'Phone', 'Active'], Orders: ['Id', 'CustId', 'Total'] }, objects: [
  { kind: 'form', name: 'FCust', definition: form({ kind: 'table', name: 'Customers' }, [ctl('t1', 'textBox', { ControlSource: 'Name' }), ctl('t2', 'textBox', { ControlSource: 'Phone', Locked: true }), ctl('sub', 'subform', { SourceObject: 'FOrders', LinkChildFields: 'CustId', LinkMasterFields: 'Id' })]) },
  { kind: 'form', name: 'FOrders', definition: form({ kind: 'table', name: 'Orders' }, [ctl('t3', 'textBox', { ControlSource: 'Total' })], { AllowDeletions: false }) },
  { kind: 'form', name: 'FView', definition: form({ kind: 'table', name: 'Notes' }, [ctl('t4', 'textBox', { ControlSource: 'Txt', Locked: true })]) },
  { kind: 'form', name: 'FBoss', definition: form({ kind: 'table', name: 'Notes' }, [ctl('t5', 'textBox', { ControlSource: 'Txt' })]) },
  { kind: 'form', name: 'FNone', definition: form(null, [ctl('u', 'textBox')]) },
] };
const app = (): WebApp => ({ ...defaultApp(world), forms: [
  { name: 'FCust', roles: ['sales'], rights: { edit: false, add: false, delete: false } }, { name: 'FOrders', roles: ['sales'], rights: { edit: false, add: false, delete: false } },
  { name: 'FView', roles: ['*'], rights: { edit: false, add: false, delete: false } }, { name: 'FBoss', roles: ['boss'], rights: { edit: false, add: false, delete: false } }, { name: 'FNone', roles: ['*'], rights: { edit: false, add: false, delete: false } }] });

describe('M25: what a form really uses', () => {
  it('reads Allow Additions / Edits / Deletions, and edit needs a bound control that is not locked', () => {
    expect(formUse(world.objects[0]!.definition).rights).toEqual({ add: true, edit: true, delete: true });
    expect(formUse(world.objects[1]!.definition).rights).toEqual({ add: true, edit: true, delete: false });
    expect(formUse(world.objects[2]!.definition).rights).toEqual({ add: true, edit: false, delete: true });   // every control locked: nothing to edit
    expect(formUse(world.objects[4]!.definition).rights).toEqual({ add: false, edit: false, delete: false });  // no record source
    expect(formUse(world.objects[0]!.definition).columns).toEqual(['Name']);   // Phone is locked
    expect(formUse(world.objects[0]!.definition).subforms).toEqual([{ form: 'FOrders', link: ['CustId'] }]);
  });
});

describe('M25: the proposal shown before it is accepted', () => {
  it('proposes the roles of the forms that use each right, and the columns they write (the link field of a subform too)', () => {
    const p = proposeRights({ ...world, defaults: { Customers: ['Active'] } } as ReadyWorld, app());
    expect(p.forms.find((f) => f.name === 'FOrders')!.rights).toEqual({ add: true, edit: true, delete: false });
    const t = (n: string) => p.tables.find((x) => x.name === n)!;
    expect(t('Customers')).toMatchObject({ insert: ['sales'], update: ['sales'], delete: ['sales'], publish: false });
    expect(t('Customers').insertColumns).toEqual(['Name']);   // a column with a default value is not added: the data process gives it
    expect(t('Customers').updateColumns).toEqual(['Name']);
    expect(t('Orders')).toMatchObject({ insert: ['sales'], update: ['sales'], delete: [] });
    expect(t('Orders').insertColumns.sort()).toEqual(['CustId', 'Total']);   // the link field is set by a new record only
    expect(t('Orders').updateColumns).toEqual(['Total']);
    expect(t('Notes')).toMatchObject({ insert: ['*'], update: ['boss'], delete: ['*'] });   // FView adds and deletes for everybody, only FBoss edits
  });
  it('a table the forms never write gets no write right', () => {
    expect(proposeRights({ ...world, objects: world.objects.filter((o) => o.name === 'FNone') }, app()).tables).toEqual([]);
  });
});

describe('0.9.3 pt1: a form on a query over several tables', () => {
  const qworld: ReadyWorld = { tables: ['Customers', 'Orders'], modules: [], columns: { Customers: ['Id', 'Name', 'Salary'], Orders: ['Id', 'CustId', 'Total'] },
    sources: { qj: { updatable: true, keyTable: 'Orders', tables: [{ table: 'Orders', role: 'key', readOnly: [], lookupBy: [] }, { table: 'Customers', role: 'one', readOnly: [], lookupBy: [] }],
      fields: [{ name: 'Id', origin: { table: 'Orders', field: 'Id' } }, { name: 'Total', origin: { table: 'Orders', field: 'Total' } }, { name: 'Name', origin: { table: 'Customers', field: 'Name' } }, { name: 'Calc' }] },
      qro: { updatable: false, fields: [{ name: 'Total', origin: { table: 'Orders', field: 'Total' } }] } },
    objects: [
      { kind: 'query', name: 'QJ', definition: { formatVersion: '1.0', sql: 'SELECT Orders.Id, Orders.Total, Customers.Name FROM Orders INNER JOIN Customers ON Orders.CustId = Customers.Id' } },
      { kind: 'form', name: 'FJ', definition: form({ kind: 'query', name: 'QJ' }, [ctl('a', 'textBox', { ControlSource: 'Total' }), ctl('b', 'textBox', { ControlSource: 'Name', Locked: true }), ctl('c', 'textBox', { ControlSource: 'Calc' })]) },
      { kind: 'form', name: 'FJ2', definition: form({ kind: 'query', name: 'QJ' }, [ctl('a', 'textBox', { ControlSource: 'Name' })], { AllowDeletions: false, AllowAdditions: false }) },
      { kind: 'form', name: 'FRO', definition: form({ kind: 'query', name: 'QRO' }, [ctl('a', 'textBox', { ControlSource: 'Total' })]) },
    ] };
  const qapp = (names: string[]): WebApp => ({ ...defaultApp(qworld), forms: names.map((n) => ({ name: n, roles: ['clerk'], rights: { edit: false, add: false, delete: false } })) });
  it('only the tables that own a bound control get Change, with those columns; Add and Delete only on the key table', () => {
    const p = proposeRights(qworld, qapp(['FJ']));
    const t = (n: string) => p.tables.find((x) => x.name === n);
    expect(t('Orders')).toMatchObject({ insert: ['clerk'], update: ['clerk'], delete: ['clerk'], insertColumns: ['Total'], updateColumns: ['Total'] });
    expect(t('Customers')).toBeUndefined();   // its only control is locked: nothing is written there
  });
  it('a one table is only changed, also when the form adds', () => {
    const t = proposeRights(qworld, qapp(['FJ2'])).tables;
    expect(t.map((x) => x.name)).toEqual(['Customers']);
    expect(t[0]).toMatchObject({ insert: [], update: ['clerk'], delete: [], updateColumns: ['Name'] });
  });
  it('a query the application does not write through, or does not know, gives nothing and is named', () => {
    const p = proposeRights(qworld, qapp(['FRO']));
    expect(p.tables).toEqual([]);
    expect(p.skipped).toEqual([{ form: 'FRO', why: 'query' }]);
    expect(p.forms[0]!.rights).toEqual({ add: false, edit: false, delete: false });
    expect(proposeRights({ ...qworld, sources: undefined }, qapp(['FJ'])).tables).toEqual([]);
  });
});

describe('0.9.3 pt2: what a person cannot use through the form is not proposed', () => {
  const w = (def: unknown, extra: ReadyWorld['objects'] = [], modules: ReadyWorld['modules'] = []): ReadyWorld => ({ tables: ['Notes'], modules, columns: { Notes: ['Id', 'Txt', 'Memo'] }, objects: [{ kind: 'form', name: 'F', definition: def }, ...extra] });
  const one = (extra: Partial<WebApp> = {}): WebApp => ({ ...defaultApp(w(null)), forms: [{ name: 'F', roles: ['*'], rights: { edit: false, add: false, delete: false } }], ...extra });
  const src = { kind: 'table', name: 'Notes' };
  it('a Data Entry form proposes Add only', () => {
    const p = proposeRights(w(form(src, [ctl('a', 'textBox', { ControlSource: 'Txt' })], { DataEntry: true })), one());
    expect(p.forms[0]!.rights).toEqual({ add: true, edit: false, delete: false });
    expect(p.tables[0]).toMatchObject({ insert: ['*'], update: [], delete: [], insertColumns: ['Txt'], updateColumns: [] });
  });
  it('hidden controls (their own Visible, a hidden section or page) and disabled ones give no column', () => {
    const def = { formatVersion: '1.0', recordSource: src, props: {}, sections: [
      { kind: 'detail', height: 1, props: {}, controls: [ctl('a', 'textBox', { ControlSource: 'Txt' }), ctl('b', 'textBox', { ControlSource: 'Memo', Visible: false }), { kind: 'tab', name: 't', props: {}, children: [
        { kind: 'page', name: 'p1', props: { Visible: false }, children: [ctl('c', 'textBox', { ControlSource: 'Id' })] }] }] },
      { kind: 'formFooter', height: 1, props: { Visible: false }, controls: [ctl('d', 'textBox', { ControlSource: 'Id' })] }] };
    expect(formUse(def).columns).toEqual(['Txt']);
    expect(formUse(form(src, [ctl('a', 'textBox', { ControlSource: 'Txt', Enabled: false })])).rights.edit).toBe(false);
  });
  const macro = (modes: string[]) => ({ kind: 'macro' as const, name: 'M', definition: { items: modes.map((m) => ({ k: 'action', action: 'OpenForm', args: { FormName: 'F', DataMode: m } })) } });
  it('a form that macros open read only each time proposes nothing; any other way to open it, or a mix, leaves it as it is', () => {
    const def = form(src, [ctl('a', 'textBox', { ControlSource: 'Txt' })]);
    const p = proposeRights(w(def, [macro(['readOnly', 'readOnly'])]), one());
    expect(p.tables).toEqual([]);
    expect(p.skipped).toEqual([{ form: 'F', why: 'readOnlyMacros' }]);
    expect(proposeRights(w(def, [macro(['readOnly', ''])]), one()).tables).toHaveLength(1);
    expect(proposeRights(w(def, [macro(['readOnly'])], [{ name: 'm', source: 'DoCmd.OpenForm("f")' }]), one()).tables).toHaveLength(1);
    expect(proposeRights(w(def, [macro(['readOnly'])]), one({ startForm: 'F' })).tables).toHaveLength(1);
  });
});

describe('0.9.3 pt3 and pt4: what Accept leaves, and the lists it never widens', () => {
  const nworld: ReadyWorld = { tables: ['A', 'B'], modules: [], columns: { A: ['Id', 'X', 'Y', 'Z'], B: ['Id'] }, objects: [
    { kind: 'form', name: 'FAdd', definition: form({ kind: 'table', name: 'A' }, [ctl('a', 'textBox', { ControlSource: 'X' }), ctl('b', 'textBox', { ControlSource: 'Y' })], { AllowEdits: false, AllowDeletions: false }) },
    { kind: 'form', name: 'FChg', definition: form({ kind: 'table', name: 'A' }, [ctl('a', 'textBox', { ControlSource: 'Z' })], { AllowAdditions: false, AllowDeletions: false }) }] };
  const napp = (t: WebApp['tables']): WebApp => ({ ...defaultApp(nworld), forms: [{ name: 'FAdd', roles: ['*'], rights: { edit: false, add: false, delete: false } }, { name: 'FChg', roles: ['*'], rights: { edit: false, add: false, delete: false } }], tables: t });
  it('Add and Change keep their own columns: a column only the adding form shows is not opened to Change', () => {
    const p = proposeRights(nworld, napp([{ name: 'A', read: ['*'], insert: [], update: [], delete: [] }]));
    expect(p.tables[0]).toMatchObject({ insertColumns: ['X', 'Y'], updateColumns: ['Z'] });
  });
  it('a table with write rights that no form uses is listed; a narrower list is not widened and says what it kept out', () => {
    const p = proposeRights(nworld, napp([{ name: 'A', read: ['*'], insert: [], update: [], delete: [], writeColumns: ['X', 'Z'] }, { name: 'B', read: ['*'], insert: ['*'], update: [], delete: ['boss'] }]));
    expect(p.unused).toEqual([{ name: 'B', insert: ['*'], update: [], delete: ['boss'] }]);
    expect(p.tables[0]).toMatchObject({ insertColumns: ['X'], updateColumns: ['Z'], kept: ['Y'] });
  });
});

describe('web-V01: the roles a required object needs', () => {
  const a = { ...app(), tables: [{ name: 'Customers', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Orders', read: ['sales'], insert: [], update: [], delete: [] }, { name: 'Notes', read: ['*'], insert: [], update: [], delete: [] }] };
  it('the roles are those of the objects that reach it, along the chain', () => {
    const n = neededRoles(world, a);
    expect(n.get('table:customers')).toEqual(['sales']);
    expect(n.get('form:forders')).toEqual(['sales']);
    expect(n.get('table:orders')).toEqual(['sales']);                      // through FCust > FOrders, and FOrders itself
    expect(n.get('table:notes')).toEqual(['*']);                           // FView is for everybody
  });
  it('a table wider than the objects that need it is listed, a table nothing needs is the owner\'s own', () => {
    expect(widerThanNeeded(world, a).map((w) => [w.table, w.needed])).toEqual([['Customers', ['sales']]]);
    expect(widerThanNeeded(world, { ...a, tables: [...a.tables, { name: 'Lonely', read: ['*'], insert: [], update: [], delete: [] }] }).map((w) => w.table)).toEqual(['Customers']);
    expect(widerThanNeeded(world, emptyWebApp())).toEqual([]);
  });
});

describe('M25: rights that do not add up are warned', () => {
  it('a form that offers a write the table refuses to its roles, a write role the read roles do not cover, a column not listed', async () => {
    const { rightsIssues } = await import('./web-rights');
    const a: WebApp = { ...app(), forms: [{ name: 'FCust', roles: ['sales'], rights: { edit: true, add: true, delete: false } }],
      tables: [{ name: 'Customers', read: ['sales'], insert: [], update: ['sales'], delete: ['*'], writeColumns: ['Phone'] }] };
    const r = rightsIssues(world, a).map((i) => `${i.code}:${i.object.name}:${i.detail}`);
    expect(r).toContain('formNeedsAdd:FCust:Customers');
    expect(r).not.toContain('formNeedsEdit:FCust:Customers');
    expect(r).toContain('writeBeyondRead:Customers:');
    expect(r).toContain('columnNotWritable:FCust:Customers: Name');
  });
  it('the default publication (read only) has nothing to warn about', async () => {
    const { rightsIssues } = await import('./web-rights');
    expect(rightsIssues(world, defaultApp(world))).toEqual([]);
  });
});
