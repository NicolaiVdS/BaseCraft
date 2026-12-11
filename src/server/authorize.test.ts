import { describe, expect, it } from 'vitest';
import type { WebApp } from '../shared/web-app';
import { emptyWebApp } from '../shared/web-app';
import { PERIODS, partCriteria, periodCriteria } from '../renderer/datasheet/date-period';
import { boundKey, valuesKey, UNRESOLVED, guard, guardLookup, guardSave, Refused, screenText, type Principal, type Served } from './authorize';
import { ENTRY, SERVED } from './channels';

const app: WebApp = { ...emptyWebApp(), title: 'Shop', startForm: 'Home',
  forms: [{ name: 'Home', roles: ['*'], rights: { edit: false, add: false, delete: false } }, { name: 'Admin', roles: ['boss'], rights: { edit: true, add: true, delete: true } }],
  reports: [{ name: 'Sales', roles: ['boss'], export: ['pdf'] }], macros: [{ name: 'M', roles: ['*'] }], modules: [{ name: 'Code', roles: [] }],
  tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Salaries', read: ['hr'], insert: [], update: [], delete: [] }],
  queries: [{ name: 'Q_Open', roles: ['*'], kind: 'select' }, { name: 'Q_Hr', roles: ['hr'], kind: 'select' }] };
const staff: Principal = { user: 'ana', roles: [] }, hr: Principal = { user: 'hr1', roles: ['HR'] }, boss: Principal = { user: 'b', roles: ['boss'] };
const t = (name: string) => ({ kind: 'table', name }), q = (name: string) => ({ kind: 'query', name });
const refused = (w: Principal, ch: Served, ...a: unknown[]) => { try { guard(app, w, ch, a); return false; } catch (e) { expect(e).toBeInstanceOf(Refused); return (e as Refused).message; } };

describe('authorization matrix', () => {
  it('decides every served channel (a new one breaks this until it is decided)', () => {
    const decided = new Set<string>(['tablesList', 'tablesDesign', 'tablesTestRules', 'rowsCount', 'rowsPage', 'rowsLookup', 'attList', 'attPreview', 'attFaces', 'relationsList', 'relationsLayout', 'relationsCascadeChildren',
      'objectsList', 'objectsGet', 'sourcesDescribe', 'sourcesPage', 'sourcesAutoLookup', 'chartsData', 'domainRun', 'queriesCancel', 'baseStartup', 'baseSortOrder', 'baseNavOptions', 'baseDataSequence', 'baseTheme', 'resourcesList', 'resourcesGet']);
    expect([...SERVED].sort()).toEqual([...decided].sort());
    for (const ch of SERVED) expect(() => guard(app, staff, ch, [])).not.toThrow(/TypeError/); // garbage arguments are refused by name, never crash
  });
  it('table calls need the table and the role; the answer is notFound either way', () => {
    for (const ch of ['tablesDesign', 'tablesTestRules', 'rowsLookup', 'attList', 'attFaces', 'rowsCount', 'rowsPage', 'relationsCascadeChildren'] as Served[]) {
      expect(refused(staff, ch, 'Clients', 'x', []), ch).toBe(false);
      expect(refused(staff, ch, 'Salaries', 'x', []), ch).toBe('bc:notFound');
      expect(refused(staff, ch, 'Secret', 'x', []), ch).toBe('bc:notFound');
      expect(refused(hr, ch, 'salaries', 'x', []), ch).toBe(false);
      expect(refused(staff, ch, 42), ch).toBe('bc:notFound');
    }
  });
  it('sources: a whitelisted table or query only, never free SQL, a table named as a query is not a query', () => {
    for (const ch of ['sourcesDescribe', 'sourcesPage', 'sourcesAutoLookup'] as Served[]) {
      expect(refused(staff, ch, t('Clients'), {})).toBe(false);
      expect(refused(staff, ch, q('Q_Open'), {})).toBe(false);
      expect(refused(staff, ch, q('Q_Hr'), {})).toBe('bc:notFound');
      expect(refused(hr, ch, q('Q_Hr'), {})).toBe(false);
      expect(refused(staff, ch, t('Q_Open'), {})).toBe('bc:notFound');
      expect(refused(staff, ch, q('Clients'), {})).toBe('bc:notFound');
      expect(refused(boss, ch, { kind: 'sql', sql: 'SELECT 1' }, {})).toBe('bc:notFound');
      expect(refused(boss, ch, null, {})).toBe('bc:notFound');
    }
  });
  it('charts check the chart source and the data source', () => {
    const spec = (s: unknown) => ({ spec: { source: s }, source: t('Clients') });
    expect(refused(staff, 'chartsData', spec(null))).toBe(false);
    expect(refused(staff, 'chartsData', spec(t('Salaries')))).toBe('bc:notFound');
    expect(refused(staff, 'chartsData', { spec: { source: null }, source: t('Salaries') })).toBe('bc:notFound');
    expect(refused(hr, 'chartsData', { spec: { source: null }, source: t('Salaries') })).toBe(false);
  });
  it('a domain function reads a table or query the account may read; its texts hold no subquery nor another domain function', () => {
    const dom = (domain: string, expr = 'Nom', criteria: string | null = null) => ({ fn: 'DLookup', expr, domain, criteria });
    expect(refused(staff, 'domainRun', dom('Clients'))).toBe(false);
    expect(refused(staff, 'domainRun', dom('[Clients]'))).toBe(false);
    expect(refused(staff, 'domainRun', dom('Q_Open'))).toBe(false);
    expect(refused(staff, 'domainRun', dom('Salaries'))).toBe('bc:notFound');   // the answer of a name that does not exist
    expect(refused(staff, 'domainRun', dom('[Salaries]'))).toBe('bc:notFound');
    expect(refused(staff, 'domainRun', dom('Q_Hr'))).toBe('bc:notFound');
    expect(refused(hr, 'domainRun', dom('Salaries'))).toBe(false);
    expect(refused(staff, 'domainRun', dom('Clients', 'Nom', 'Id In (SELECT Id FROM Salaries)'))).toBe('bc:invalidArgument');
    expect(refused(staff, 'domainRun', dom('Clients', 'Nom', 'DCount("*","Salaries")>0'))).toBe('bc:invalidArgument');
    expect(refused(staff, 'domainRun', dom('Clients', 'DLookup("Nom","Salaries")'))).toBe('bc:invalidArgument');
    expect(refused(staff, 'domainRun', null)).toBe('bc:notFound');
  });
  it('objects: get by kind and role, list filtered', () => {
    expect(refused(staff, 'objectsGet', 'form', 'Home')).toBe(false);
    expect(refused(staff, 'objectsGet', 'form', 'Admin')).toBe('bc:notFound');
    expect(refused(boss, 'objectsGet', 'form', 'admin')).toBe(false);
    expect(refused(staff, 'objectsGet', 'report', 'Sales')).toBe('bc:notFound');
    expect(refused(staff, 'objectsGet', 'macro', 'M')).toBe(false);
    expect(refused(boss, 'objectsGet', 'module', 'Code')).toBe('bc:notFound'); // roles [] = nobody
    expect(refused(staff, 'objectsGet', 'table', 'Clients')).toBe('bc:notFound');
    expect(refused(staff, 'objectsGet', 'form', 'Absent')).toBe('bc:notFound'); // same answer as a hidden one
    const all = ['Home', 'Admin', 'Other'].map((name) => ({ kind: 'form', name }));
    expect((guard(app, staff, 'objectsList', ['form'])!(all) as { name: string }[]).map((o) => o.name)).toEqual(['Home']);
    expect((guard(app, boss, 'objectsList', ['form'])!(all) as { name: string }[]).map((o) => o.name)).toEqual(['Home', 'Admin']);
  });
  it('lists are filtered: tables, relations, cascade children, layout, startup, navigation', () => {
    const names = (v: unknown) => (v as { name: string }[]).map((x) => x.name);
    expect(names(guard(app, staff, 'tablesList', [])!([{ name: 'Clients' }, { name: 'Salaries' }, { name: 'X' }]))).toEqual(['Clients']);
    const rel = (p: string, c: string) => ({ parentTable: p, childTable: c });
    expect((guard(app, staff, 'relationsList', [])!([rel('Clients', 'Clients'), rel('Clients', 'Salaries')]) as unknown[]).length).toBe(1);
    expect(guard(app, staff, 'relationsLayout', [])!({ tables: { Salaries: { x: 1, y: 2 } } })).toEqual({ tables: {} });
    expect(guard(app, staff, 'relationsCascadeChildren', ['Clients'])!([{ table: 'Clients' }, { table: 'Salaries' }])).toEqual([{ table: 'Clients' }]);
    expect(guard(app, staff, 'baseStartup', [])!({ appTitle: 'Mine', startupForm: 'Admin', x: 1 })).toEqual({ appTitle: 'Shop', startupForm: 'Home', x: 1 });
    expect((guard(app, staff, 'baseStartup', [])!({ appTitle: '', startupForm: '' }) as { startupForm: string }).startupForm).toBe('Home');
    // none chosen for the web: the base's own startup form (Options > Current Database), when this account may open it
    const own = (form: string) => (guard({ ...app, startForm: null }, staff, 'baseStartup', [])!({ appTitle: '', startupForm: form }) as { startupForm: string }).startupForm;
    expect(own('home')).toBe('home');
    expect(own('Admin')).toBe('');
    expect(own('')).toBe('');
    const nav = { categories: [{ groups: [{ items: ['table:Clients', 'table:Salaries', 'form:Admin', 'form:Home'] }] }], hidden: ['report:Sales', 'form:Home'], hiddenIn: ['c|g|form:Admin', 'c|g|form:Home'] };
    expect(guard(app, staff, 'baseNavOptions', [])!(nav)).toEqual({ categories: [{ groups: [{ items: ['table:Clients', 'form:Home'] }] }], hidden: ['form:Home'], hiddenIn: ['c|g|form:Home'] });
  });
  it('without a role an account has only what is open to every account', () => {
    expect(refused({ user: 'x', roles: [] }, 'rowsPage', 'Salaries', {})).toBe('bc:notFound');
  });
  it('screens a where condition and filter criteria: no subquery, no domain function, quoted text is fine', () => {
    for (const bad of ['(SELECT 1) = 1', 'Exists (select 1 from Salaries)', 'DLookup("a","Salaries") > 1', 'x In (Select a From b)', 'a=1 UNION SELECT 1', `DLooKup("a","Salaries") > 1`, '[a]]"] & (SELECT 1) & ""']) expect(() => screenText(bad), bad).toThrow();
    for (const good of ['"Select" & [Update]', "Nom Like 'Select*'", '[Nom] = "x" And Age > 3', '#1/2/2024# < d', '']) expect(() => screenText(good), good).not.toThrow();
    expect(refused(staff, 'sourcesPage', t('Clients'), { where: '(SELECT 1)=1' })).toBe('bc:invalidArgument');
    expect(refused(staff, 'rowsPage', 'Clients', { filter: [{ field: 'a', criteria: 'DCount("*","Salaries")>0' }] })).toBe('bc:invalidArgument');
    expect(refused(staff, 'rowsCount', 'Clients', [{ field: 'a', criteria: '(SELECT 1) = 1' }])).toBe('bc:invalidArgument');
    expect(refused(staff, 'rowsCount', 'Clients', [{ field: 'a', criteria: 'Select' }])).toBe(false);   // a word is text in a criterion
  });
  it('accepts the date-period criteria of the right-click menu (Date, DateAdd, DateSerial, DatePart, Weekday), and rowids only on a source the account may read', () => {
    for (const p of PERIODS) expect(() => screenText(periodCriteria(p, 2), undefined, 'criteria'), p).not.toThrow();
    for (const part of [{ q: 2 as const }, { m: 5 }]) expect(() => screenText(partCriteria(part, 'Created'), undefined, 'criteria'), JSON.stringify(part)).not.toThrow();
    expect(refused(staff, 'rowsPage', 'Clients', { filter: [{ field: 'a', criteria: periodCriteria('thisWeek', 2) }] })).toBe(false);
    expect(refused(staff, 'sourcesPage', t('Clients'), { rowids: [1, 2] })).toBe(false);
    expect(refused(staff, 'sourcesPage', t('Salaries'), { rowids: [1, 2] })).toBe('bc:notFound');
  });
  it('no whitelist (dev only) leaves served calls open', () => { expect(guard(null, staff, 'rowsPage', ['Anything', {}])).toBeUndefined(); });
});

describe('data entry: the write matrix (G3)', () => {
  const wapp: WebApp = { ...emptyWebApp(), title: 'Shop',
    forms: [{ name: 'Home', roles: ['*'], rights: { edit: true, add: false, delete: false } }, { name: 'Admin', roles: ['boss'], rights: { edit: true, add: true, delete: true } }],
    tables: [{ name: 'Clients', read: ['*'], insert: ['clerk', 'boss'], update: ['clerk', 'boss'], delete: ['boss'] }, { name: 'Salaries', read: ['hr'], insert: ['hr'], update: ['hr'], delete: ['hr'] },
      { name: 'Open', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }, { name: 'ReadOnly', read: ['*'], insert: [], update: [], delete: [] }],
    queries: [{ name: 'Q_Clients', roles: ['*'], kind: 'select' }, { name: 'Q_Fix', roles: ['clerk'], kind: 'action' }, { name: 'Q_Pick', roles: ['*'], kind: 'select' }] };
  const clerk: Principal = { user: 'c', roles: ['Clerk'] };
  const bound = new Map([[boundKey('table', 'Clients'), ['Home', 'Admin']], [boundKey('query', 'Q_Clients'), ['Home']]]);
  const ask = (w: Principal, ch: (typeof ENTRY)[number], ...a: unknown[]) => { try { guard(wapp, w, ch, a, null, bound); return false; } catch (e) { expect(e).toBeInstanceOf(Refused); return (e as Refused).message; } };
  const rights = (n: string) => `bc:webRefused|rights|${n}`;
  it('decides every entry channel', () => {
    expect([...ENTRY].sort()).toEqual(['attRemove', 'queriesActionCount', 'queriesRunAction', 'rowsDelete', 'rowsInsert', 'rowsUpdate', 'rowsUpdateMany', 'sourcesSave']);
    for (const ch of ENTRY) expect(() => guard(wapp, clerk, ch, [], null, bound)).not.toThrow(TypeError); // garbage arguments are refused by name
    for (const ch of ENTRY) expect(ask(clerk, ch)).toBe('bc:notFound');
  });
  it('rows: the role list of the table, case-insensitive; an unlisted or unreadable table is notFound, a readable one without the right is a refusal', () => {
    expect(ask(clerk, 'rowsUpdate', 'clients', 1, { a: 1 })).toBe(false);
    expect(ask(clerk, 'rowsUpdate', 'Open', 1, {})).toBe(false);
    expect(ask(clerk, 'rowsDelete', 'Open', [1])).toBe(false);
    expect(ask(clerk, 'rowsInsert', 'ReadOnly', {})).toBe(rights('ReadOnly'));
    expect(ask(clerk, 'rowsUpdate', 'ReadOnly', 1, {})).toBe(rights('ReadOnly'));
    expect(ask(clerk, 'rowsDelete', 'ReadOnly', [1])).toBe(rights('ReadOnly'));
    expect(ask(clerk, 'rowsInsert', 'Salaries', {})).toBe('bc:notFound');
    expect(ask({ user: 'h', roles: ['hr'] }, 'rowsInsert', 'Salaries', {})).toBe(false);
    expect(ask(clerk, 'rowsInsert', 'Nothing', {})).toBe('bc:notFound');
    expect(ask(clerk, 'rowsInsert', 42)).toBe('bc:notFound');
  });
  it('the rights of the forms bound to a table bound its writes: one form the account may open with the right is enough', () => {
    // Clients is bound to Home (edit only, for all) and Admin (everything, boss): a clerk may update, not insert; the table roles keep delete from a clerk anyway
    expect(ask(clerk, 'rowsUpdate', 'Clients', 1, {})).toBe(false);
    expect(ask(clerk, 'rowsInsert', 'Clients', {})).toBe(rights('Clients'));
    expect(ask(clerk, 'rowsDelete', 'Clients', [1])).toBe(rights('Clients'));
    const boss: Principal = { user: 'b', roles: ['boss'] };
    for (const ch of ['rowsInsert', 'rowsDelete'] as const) expect(ask(boss, ch, 'Clients', ch === 'rowsDelete' ? [1] : {}), ch).toBe(false);
    expect(ask(boss, 'attRemove', 'Clients', 'f', 1, 1)).toBe(false);
    expect(ask(clerk, 'attRemove', 'Clients', 'f', 1, 1)).toBe(false); // Edit allowed by Home, role clerk
    expect(ask(clerk, 'attRemove', 'ReadOnly', 'f', 1, 1)).toBe(rights('ReadOnly'));
  });
  it('a record through a query: its roles and the forms bound to it, then the plan\'s tables', async () => {
    expect(ask(clerk, 'sourcesSave', { kind: 'query', name: 'Q_Clients' }, { rowid: 1, values: {} })).toBe(false);
    expect(ask(clerk, 'sourcesSave', { kind: 'query', name: 'Q_Clients' }, { rowid: null, values: {} })).toBe(rights('Q_Clients')); // Home has no Add
    expect(ask(clerk, 'sourcesSave', { kind: 'query', name: 'Q_Pick' }, { rowid: null, values: {} })).toBe(false); // no form bound: the tables decide (guardSave)
    expect(ask(clerk, 'sourcesSave', { kind: 'query', name: 'Q_Fix' }, {})).toBe(false); // roles are the query's; kind is not checked here (the Session refuses what is not updatable)
    expect(ask(clerk, 'sourcesSave', { kind: 'sql', sql: 'SELECT 1' }, {})).toBe('bc:webRefused|sql');
    expect(ask(clerk, 'sourcesSave', { kind: 'table', name: 'Clients' }, {})).toBe('bc:notFound');
    expect(ask(clerk, 'sourcesSave', { kind: 'query', name: 'Absent' }, {})).toBe('bc:notFound');
    const plan = (tables: string[] | undefined) => ({ call: async () => ({ tables: tables?.map((table) => ({ table })), keyTable: tables?.[0] }) });
    const save = (w: Principal, tables: string[] | undefined, rowid: number | null) => guardSave(wapp, w, plan(tables), [{ kind: 'query', name: 'Q_Pick' }, { rowid, values: {} }], bound);
    await expect(save(clerk, ['Clients'], 1)).resolves.toBeUndefined();
    await expect(save(clerk, ['Clients', 'Open'], null)).rejects.toThrow(rights('Clients')); // a new record: the forms bound to Clients (no Add for a clerk) bound it too
    await expect(save(clerk, ['Open'], null)).resolves.toBeUndefined();
    await expect(save(clerk, ['Clients', 'Open'], 1)).resolves.toBeUndefined(); // an update: Home allows Edit
    await expect(save(clerk, ['Clients', 'ReadOnly'], 1)).rejects.toThrow(rights('ReadOnly'));
    await expect(save(clerk, ['Clients', 'Salaries'], 1)).rejects.toThrow('bc:notFound');
    await expect(save(clerk, [], 1)).rejects.toThrow(rights('Q_Pick'));
    await expect(save(clerk, undefined, null)).rejects.toThrow(rights('Q_Pick'));
    await expect(guardSave(null, clerk, plan([]), [])).resolves.toBeUndefined(); // --dev only
  });
  it('a plan of two tables needs the right on each: one table without it refuses the whole save', async () => {
    const plan = { call: async () => ({ tables: [{ table: 'Open' }, { table: 'ReadOnly' }], keyTable: 'Open' }) };
    const save = (w: Principal, rowid: number | null) => guardSave(wapp, w, plan, [{ kind: 'query', name: 'Q_Pick' }, { rowid, values: {} }], bound);
    await expect(save(clerk, 1)).rejects.toThrow(rights('ReadOnly'));
    await expect(save(clerk, null)).rejects.toThrow(rights('ReadOnly'));
  });
  it('M1: a read-only form on a query over a table bounds that table\'s writes by every channel', async () => {
    const b = new Map([[boundKey('query', 'Q_Clients'), ['Home']], [boundKey('table', 'Open'), ['RO']]]);
    const w2: WebApp = { ...wapp, forms: [...wapp.forms, { name: 'RO', roles: ['*'], rights: { edit: false, add: false, delete: false } }] };
    const ask2 = (ch: (typeof ENTRY)[number], ...a: unknown[]) => { try { guard(w2, clerk, ch, a, null, b); return false; } catch (e) { return (e as Refused).message; } };
    expect(ask2('rowsUpdate', 'Open', 1, {})).toBe(rights('Open'));
    expect(ask2('rowsDelete', 'Open', [1])).toBe(rights('Open'));
    expect(ask2('rowsInsert', 'Open', {})).toBe(rights('Open'));
    const via = { call: async () => ({ tables: [{ table: 'Open' }] }) };
    await expect(guardSave(w2, clerk, via, [{ kind: 'query', name: 'Q_Pick' }, { rowid: 1, values: {} }], b)).rejects.toThrow(rights('Open')); // another query over the same table
  });
  it('G3 leftover: a form on a query the start could not resolve only restricts, for the accounts that may open it, the tables no resolved form governs', async () => {
    const b = new Map([[boundKey('table', 'Clients'), ['Home', 'Admin']], [UNRESOLVED, ['RO']]]);
    const w2: WebApp = { ...wapp, forms: [...wapp.forms, { name: 'RO', roles: ['clerk'], rights: { edit: false, add: false, delete: false } }] };
    const ask2 = (who: Principal, ch: (typeof ENTRY)[number], ...a: unknown[]) => { try { guard(w2, who, ch, a, null, b); return false; } catch (e) { return (e as Refused).message; } };
    expect(ask2(clerk, 'rowsUpdate', 'Open', 1, {})).toBe(rights('Open')); // no resolved form governs Open: the unresolved one may, so refused
    expect(ask2(clerk, 'rowsInsert', 'Open', {})).toBe(rights('Open'));
    expect(ask2(clerk, 'rowsUpdate', 'Clients', 1, {})).toBe(false); // a resolved form (Home) governs Clients and allows
    expect(ask2({ user: 'x', roles: ['other'] }, 'rowsUpdate', 'Open', 1, {})).toBe(false); // an account that cannot open RO is not restricted by it
    const via = { call: async () => ({ tables: [{ table: 'Open' }] }) };
    await expect(guardSave(w2, clerk, via, [{ kind: 'query', name: 'Q_Pick' }, { rowid: 1, values: {} }], b)).rejects.toThrow(rights('Open'));
    // an unresolved form that allows the write restricts nothing
    const w3: WebApp = { ...w2, forms: w2.forms.map((f) => (f.name === 'RO' ? { ...f, rights: { edit: true, add: true, delete: true } } : f)) };
    expect(() => guard(w3, clerk, 'rowsUpdate', ['Open', 1, {}], null, b)).not.toThrow();
  });
  it('the values of a multivalued control are part of the record: an Edit or Add right of the form inserts them, its Edit right deletes them, nothing else widens', () => {
    const tables = [...wapp.tables, { name: 'Open_V', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }, { name: 'RO_V', read: ['*'], insert: [], update: [], delete: [] }];
    const r = (edit: boolean, add: boolean, del: boolean) => ({ edit, add, delete: del });
    // [form rights, insert, update, delete] on the values table: true = allowed
    const cases: [ReturnType<typeof r>, boolean, boolean, boolean][] = [
      [r(true, false, false), true, false, true], [r(false, true, false), true, false, false], [r(false, false, true), false, false, false],
      [r(false, false, false), false, false, false], [r(true, true, true), true, false, true]];
    for (const [rights_, ins, upd, del] of cases) {
      const w2: WebApp = { ...wapp, tables, forms: [{ name: 'V', roles: ['*'], rights: rights_ }, { name: 'Boss', roles: ['boss'], rights: r(true, true, true) }] };
      const b = new Map([[boundKey('table', 'Clients'), ['V']], [valuesKey('Open_V'), ['V']], [valuesKey('RO_V'), ['V']]]);
      const ok = (ch: (typeof ENTRY)[number], ...a: unknown[]) => { try { guard(w2, clerk, ch, a, null, b); return true; } catch (e) { expect(e).toBeInstanceOf(Refused); return false; } };
      const label = JSON.stringify(rights_);
      expect(ok('rowsInsert', 'open_v', {}), label + ' insert').toBe(ins);
      expect(ok('rowsUpdate', 'Open_V', 1, {}), label + ' update').toBe(upd);
      expect(ok('rowsDelete', 'Open_V', [1]), label + ' delete').toBe(del);
      expect(ok('rowsInsert', 'RO_V', {}), label + ' the table roles still decide').toBe(false);
      // nothing else becomes wider: the form's rights on its own record source stay what they were
      expect(ok('rowsInsert', 'Clients', {}), label + ' Clients insert (a clerk has the role)').toBe(rights_.add);
      expect(ok('rowsDelete', 'Open', [1]), label + ' a table no form names').toBe(true);
    }
    // a form the account may not open grants nothing; the form a boss may open does
    const w3: WebApp = { ...wapp, tables, forms: [{ name: 'Boss', roles: ['boss'], rights: r(true, true, true) }] };
    const b3 = new Map([[valuesKey('Open_V'), ['Boss']]]);
    expect(() => guard(w3, clerk, 'rowsInsert', ['Open_V', {}], null, b3)).toThrow();
    expect(() => guard(w3, { user: 'b', roles: ['boss'] }, 'rowsInsert', ['Open_V', {}], null, b3)).not.toThrow();
    // a values table that is also the record source of a form with Add: either rule is enough
    const w4: WebApp = { ...wapp, tables, forms: [{ name: 'V', roles: ['*'], rights: r(false, false, false) }, { name: 'Own', roles: ['*'], rights: r(false, true, false) }] };
    const b4 = new Map([[boundKey('table', 'Open_V'), ['Own']], [valuesKey('Open_V'), ['V']]]);
    expect(() => guard(w4, clerk, 'rowsInsert', ['Open_V', {}], null, b4)).not.toThrow();
  });
  it('a multivalued column is drawn only for an account that may read its table of values', () => {
    const w2: WebApp = { ...wapp, tables: [...wapp.tables, { name: 'Clients_V', read: ['hr'], insert: [], update: [], delete: [] }] };
    const design = { name: 'Clients', fields: [], extra: { other: 1, multiColumns: [{ field: 'Couleurs', after: null, values: { table: 'Clients_V', keys: [], value: 'V' } }, { field: 'Open', after: null, values: { table: 'Open', keys: [], value: 'V' } }] } };
    const shown = (who: Principal) => (guard(w2, who, 'tablesDesign', ['Clients'])!(design) as typeof design).extra;
    expect(shown(clerk).multiColumns.map((c) => c.field)).toEqual(['Open']);
    expect(shown(clerk).other).toBe(1);
    expect(shown({ user: 'h', roles: ['hr'] }).multiColumns.map((c) => c.field)).toEqual(['Couleurs', 'Open']);
  });
  it('a form with neither the Edit nor the Add right gets its multivalued controls locked (their list opens read-only); one with either is left as it is', () => {
    const mv = { table: 'Open_V', keys: [{ parent: 'Id', child: 'Id' }], value: 'V' };
    const def = { sections: [{ kind: 'detail', controls: [{ kind: 'comboBox', name: 'C', props: { MultiValues: mv } }, { kind: 'tabControl', name: 'T', props: {}, children: [{ kind: 'listBox', name: 'L', props: { MultiValues: mv } }] }, { kind: 'comboBox', name: 'D', props: {} }] }] };
    const forms = ['None', 'Edit', 'Add'].map((name) => ({ name, roles: ['*'], rights: { edit: name === 'Edit', add: name === 'Add', delete: false } }));
    const w2: WebApp = { ...wapp, forms };
    const got = (f: string) => guard(w2, clerk, 'objectsGet', ['form', f], null, null)?.({ name: f, definition: def }) as { definition: typeof def } | undefined;
    const locked = (r: { definition: typeof def } | undefined) => JSON.stringify(r?.definition ?? def).match(/"Locked":true/g)?.length ?? 0;
    expect(locked(got('None'))).toBe(2);   // the combo box and the list box inside the tab
    expect(got('None')!.definition.sections[0]!.controls[2]!.props).toEqual({});   // another control is not touched
    expect(def.sections[0]!.controls[0]!.props).toEqual({ MultiValues: mv });   // the stored design is not changed
    expect(locked(got('Edit'))).toBe(0);
    expect(locked(got('Add'))).toBe(0);
  });
  it('action queries: kind action, roles; a select query, an unlisted one, a table are notFound, SQL text is said to be refused', () => {
    for (const ch of ['queriesRunAction', 'queriesActionCount'] as const) {
      expect(ask(clerk, ch, { kind: 'query', name: 'Q_Fix' }, {})).toBe(false);
      expect(ask({ user: 'x', roles: [] }, ch, { kind: 'query', name: 'Q_Fix' }, {})).toBe('bc:notFound');
      expect(ask(clerk, ch, { kind: 'query', name: 'Q_Pick' }, {})).toBe('bc:notFound'); // select
      expect(ask(clerk, ch, { kind: 'query', name: 'Nope' }, {})).toBe('bc:notFound');
      expect(ask(clerk, ch, { kind: 'sql', sql: 'DELETE FROM Clients' }, {})).toBe('bc:webRefused|sql');
      expect(ask(clerk, ch, { kind: 'table', name: 'Clients' }, {})).toBe('bc:notFound');
    }
  });
  it('no whitelist (dev only) leaves writes open', () => { expect(guard(null, clerk, 'rowsInsert', ['Anything', {}])).toBeUndefined(); });
});

describe('lookups and pictures', () => {
  const fd = (lookup: unknown) => ({ name: 'f', props: { lookup } });
  const design = (...lookups: unknown[]) => ({ name: 'Clients', fields: lookups.map(fd) });
  it('a lookup reading a table or query the account may not read is not shown in the design', () => {
    const post = guard(app, staff, 'tablesDesign', ['Clients'])!;
    const out = post(design({ kind: 'table', table: 'Salaries' }, { kind: 'table', table: 'Clients' }, { kind: 'table', table: 'Q_Hr' }, { kind: 'table', table: 'Q_Open' }, { kind: 'values', values: ['a'] },
      { kind: 'fieldList', table: 'Salaries' }, { kind: 'table', table: 'SELECT * FROM Salaries' }, undefined)) as { fields: { props: { lookup?: { kind: string } } }[] };
    expect(out.fields.map((f) => f.props.lookup?.kind ?? null)).toEqual([null, 'table', null, 'table', 'values', null, null, null]);
  });
  it('rowsLookup is served only when the field\'s Row Source is readable', async () => {
    const link = (lookup: unknown) => ({ call: async () => design(lookup) });
    const ok = (l: unknown, w = staff) => guardLookup(app, w, link(l), ['Clients', 'f']);
    await expect(ok({ kind: 'table', table: 'Clients' })).resolves.toBeUndefined();
    await expect(ok({ kind: 'values', values: [] })).resolves.toBeUndefined();
    await expect(ok({ kind: 'table', table: 'Salaries' })).rejects.toBeInstanceOf(Refused);
    await expect(ok({ kind: 'table', table: 'Salaries' }, hr)).resolves.toBeUndefined();
    await expect(ok({ kind: 'table', table: 'SELECT 1' })).rejects.toBeInstanceOf(Refused);
    await expect(ok({ kind: 'fieldList', table: 'Salaries' })).rejects.toBeInstanceOf(Refused);
  });
  it('only the pictures published objects name are listed or read', () => {
    const res = new Set(['logo']);
    expect(guard(app, staff, 'resourcesList', [], res)!([{ name: 'Logo' }, { name: 'Other' }])).toEqual([{ name: 'Logo' }]);
    expect(() => guard(app, staff, 'resourcesGet', [['Logo', 'Other']], res)).toThrow('bc:notFound');
    expect(guard(app, staff, 'resourcesGet', [['LOGO']], res)).toBeUndefined();
  });
  it('a query on a link renamed Clients1 (file table Clients) shows its own name, not the published local Clients', () => {
    // the session names the link; the whitelisted Clients is another table, so the link's name is hidden
    const post = guard(app, staff, 'sourcesDescribe', [q('Q_Open')])!;
    const info = { fields: [{ name: 'Nom', origin: { table: 'Clients1', field: 'Nom' } }, { name: 'Id', origin: { table: 'Clients', field: 'Id' } }], keyTable: 'Clients1', tables: [{ table: 'Clients1' }] };
    const out = post(info) as typeof info;
    expect(out.keyTable).toBe('t1');
    expect(out.fields.map((f) => f.origin.table)).toEqual(['t1', 'Clients']);
    expect(out.tables).toEqual([{ table: 't1' }]);
  });
});

describe('0.9.3: Add and Change have their own column lists; a "one" table of a query is only changed', () => {
  const w: WebApp = { ...emptyWebApp(), version: 2, tables: [
    { name: 'Ord', read: ['*'], insert: ['*'], update: ['*'], delete: [], insertColumns: ['Qty', 'Note'], updateColumns: ['Qty'] },
    { name: 'Cust', read: ['*'], insert: [], update: ['*'], delete: [], updateColumns: ['Label'] }] };
  const anyone: Principal = { user: 'a', roles: [] };
  const ask = (ch: (typeof ENTRY)[number], ...a: unknown[]) => { try { guard(w, anyone, ch, a, null, null); return false; } catch (e) { return (e as Refused).message; } };
  it('a column that only the adding form shows is not opened to Change', () => {
    expect(ask('rowsInsert', 'Ord', { Note: 'x', Qty: 1 })).toBe(false);
    expect(ask('rowsUpdate', 'Ord', 1, { Qty: 2 })).toBe(false);
    expect(ask('rowsUpdate', 'Ord', 1, { Note: 'x' })).toBe('bc:webRefused|rights|Ord.Note');
    expect(ask('attRemove', 'Ord', 'Note', 1, 1)).toBe('bc:webRefused|rights|Ord.Note');
  });
  it('a new record through a join writes the key table by insert and a one table only by change, and only if it sets a column there', async () => {
    const plan = { call: async () => ({ tables: [{ table: 'Ord', role: 'key' }, { table: 'Cust', role: 'one' }], fields: [{ name: 'Q', origin: { table: 'Ord', field: 'Qty' } }, { name: 'L', origin: { table: 'Cust', field: 'Label' } }, { name: 'S', origin: { table: 'Cust', field: 'Secret' } }] }) };
    const save = (rowid: number | null, values: object) => guardSave(w, anyone, plan, [{ kind: 'query', name: 'Q' }, { rowid, values }], null);
    await expect(save(null, { Q: 1 })).resolves.toBeUndefined();            // Cust has no insert right, and none is needed
    await expect(save(null, { Q: 1, L: 'x' })).resolves.toBeUndefined();
    await expect(save(null, { Q: 1, S: 'x' })).rejects.toThrow('bc:webRefused|rights|Cust.Secret');
    await expect(save(1, { Q: 1, L: 'x' })).resolves.toBeUndefined();
  });
});

describe('rowsUpdateMany (Replace All in groups) has the rights of rowsUpdate, by role, by column and for every record', () => {
  const w: WebApp = { ...emptyWebApp(), version: 2, tables: [
    { name: 'Cust', read: ['*'], insert: ['*'], update: ['sales'], delete: [], updateColumns: ['Phone', 'City'] },
    { name: 'Ro', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Free', read: ['*'], insert: ['*'], update: ['*'], delete: [] }] };
  const sales: Principal = { user: 's', roles: ['sales'] }, anyone: Principal = { user: 'a', roles: [] };
  const ask = (who: Principal, ch: (typeof ENTRY)[number], ...a: unknown[]) => { try { guard(w, who, ch, a, null, null); return false; } catch (e) { return (e as Refused).message; } };
  const many = (table: string, ...changes: object[]) => [table, changes.map((c, i) => ({ rowid: i + 1, changes: c }))];
  it('answers as rowsUpdate for the same role and the same columns', () => {
    for (const [who, table, cols] of [[sales, 'Cust', { Phone: '1' }], [anyone, 'Cust', { Phone: '1' }], [sales, 'Cust', { City: 'x', Salary: 5 }], [sales, 'Ro', {}], [anyone, 'Free', { Any: 1 }], [sales, 'Nothing', {}]] as const)
      expect(ask(who, 'rowsUpdateMany', ...many(table, cols)), `${who.user} ${table} ${Object.keys(cols)}`).toBe(ask(who, 'rowsUpdate', table, 1, cols));
  });
  it('one record that sets a column outside the list refuses the whole call, naming it', () => {
    expect(ask(sales, 'rowsUpdateMany', ...many('Cust', { Phone: '1' }, { City: 'x' }, { phone: '2' }))).toBe(false);
    expect(ask(sales, 'rowsUpdateMany', ...many('Cust', { Phone: '1' }, { City: 'x' }, { Salary: 9 }))).toBe('bc:webRefused|rights|Cust.Salary');
    expect(ask(anyone, 'rowsUpdateMany', ...many('Cust', { Phone: '1' }))).toBe('bc:webRefused|rights|Cust');
  });
});

describe('M25: the rights the owner ticks are the rights the server enforces', () => {
  const w: WebApp = { ...emptyWebApp(), forms: [{ name: 'F', roles: ['*'], rights: { edit: true, add: true, delete: true } }],
    tables: [{ name: 'Cust', read: ['*'], insert: ['sales'], update: ['*'], delete: ['boss'], writeColumns: ['Phone', 'City'] }, { name: 'Free', read: ['*'], insert: ['*'], update: ['*'], delete: [] }] };
  const sales: Principal = { user: 's', roles: ['sales'] }, anyone: Principal = { user: 'a', roles: [] };
  const ask = (who: Principal, ch: (typeof ENTRY)[number], ...a: unknown[]) => { try { guard(w, who, ch, a, null, null); return false; } catch (e) { return (e as Refused).message; } };
  it('change without add: an account that may only change cannot insert', () => {
    expect(ask(anyone, 'rowsUpdate', 'Cust', 1, { Phone: '1' })).toBe(false);
    expect(ask(anyone, 'rowsInsert', 'Cust', { Phone: '1' })).toBe('bc:webRefused|rights|Cust');
    expect(ask(sales, 'rowsInsert', 'Cust', { Phone: '1' })).toBe(false);
    expect(ask(sales, 'rowsDelete', 'Cust', [1])).toBe('bc:webRefused|rights|Cust');
  });
  it('one column only: any other column of an insert or an update is refused, named without case', () => {
    expect(ask(anyone, 'rowsUpdate', 'Cust', 1, { phone: '1', City: 'x' })).toBe(false);
    expect(ask(anyone, 'rowsUpdate', 'Cust', 1, { Phone: '1', Salary: 5 })).toBe('bc:webRefused|rights|Cust.Salary');
    expect(ask(sales, 'rowsInsert', 'Cust', { Salary: 5 })).toBe('bc:webRefused|rights|Cust.Salary');
    expect(ask(anyone, 'attRemove', 'Cust', 'Pic', 1, 1)).toBe('bc:webRefused|rights|Cust.Pic');
    expect(ask(anyone, 'rowsUpdate', 'Free', 1, { Anything: 1 })).toBe(false);   // no list: any column, as every whitelist before 0.9.3
  });
  it('a record through a query sets the columns of its tables: the origin of each column is checked, a calculation is refused', async () => {
    const plan = { call: async () => ({ tables: [{ table: 'Cust' }], fields: [{ name: 'Tel', origin: { table: 'Cust', field: 'Phone' } }, { name: 'Pay', origin: { table: 'Cust', field: 'Salary' } }, { name: 'Calc' }] }) };
    const save = (values: object) => guardSave(w, anyone, plan, [{ kind: 'query', name: 'Q' }, { rowid: 1, values }], null);
    await expect(save({ Tel: '1' })).resolves.toBeUndefined();
    await expect(save({ Tel: '1', Pay: 5 })).rejects.toThrow('bc:webRefused|rights|Cust.Salary');
    await expect(save({ Calc: 5 })).rejects.toThrow('bc:webRefused|rights|Cust.(calculated)');
  });
});

describe('sourcesDescribe lookups', () => {
  it('a field whose Row Source the account may not read shows no lookup (nor its SQL text), as tablesDesign', () => {
    const post = guard(app, staff, 'sourcesDescribe', [t('Clients')])!;
    const f = (lookup: unknown) => ({ name: 'f', props: { lookup } });
    const out = post({ fields: [f({ kind: 'table', table: 'Salaries' }), f({ kind: 'table', table: 'SELECT Pay FROM Salaries' }), f({ kind: 'table', table: 'Clients' }), f({ kind: 'values', values: ['a'] })] }) as { fields: { props: { lookup?: { kind: string } } }[] };
    expect(out.fields.map((x) => x.props.lookup?.kind ?? null)).toEqual([null, null, 'table', 'values']);
    expect(JSON.stringify(out)).not.toContain('Salaries');
  });
});
