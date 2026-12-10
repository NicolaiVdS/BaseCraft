import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeleteResult, RowWriteResult, WriteConflict } from '../../shared/api';
import type { CellInput, SqlValue } from '../../shared/coerce';
import { defaultProps, type FieldProps, type FieldType } from '../../shared/field-types';
import type { RecordSourceRef, SourceField, SourceInfo, SourcePageRequest, SourceSaveRequest } from '../../shared/record-source';
import { FormRecords, linkFilter, writableField, type FormDataApi, type FormRecordOptions } from './record-controller';

type WriteError = Extract<RowWriteResult, { ok: false }>['errors'][number];

const sf = (name: string, type: FieldType, props: Partial<FieldProps> = {}): SourceField =>
  ({ name, type, props: { ...defaultProps(type), ...props } as FieldProps });
const sfo = (name: string, type: FieldType, table: string, field: string): SourceField => ({ ...sf(name, type), origin: { table, field } });
const infoOf = (table: string, fields: SourceField[]): SourceInfo =>
  ({ fields: fields.map((f) => ({ ...f, origin: f.origin ?? { table, field: f.name } })), updatable: true, keyTable: table, parameters: [] });

const clients = infoOf('Clients', [sf('N°', 'autoNumber'), sf('Nom', 'shortText'), sf('Ville', 'shortText')]);
/** A single-table query: an alias of Clients.Nom, a field of its own name, and a computed column. */
const totaux = (): SourceInfo => ({ fields: [sfo('Client', 'shortText', 'Clients', 'Nom'), sfo('Ville', 'shortText', 'Clients', 'Ville'),
  { name: 'Total', type: 'number', props: defaultProps('number') }], updatable: true, keyTable: 'Clients', parameters: [] });
const queryRows = (): SqlValue[][] => [['Dupont', 'Paris', 10], ['Martin', 'Lyon', 20]];
const commandes = infoOf('Commandes', [sf('N°', 'autoNumber'), sf('Client', 'number'), sf('Qté', 'number'), sf('Montant', 'currency')]);
/** Task 2's QV: Commandes ⋈ Clients on the relation; Commandes is the key table, Clients a 'one' table looked up by Client. */
const QV_INFO: SourceInfo = {
  fields: [sfo('Commandes.N°', 'autoNumber', 'Commandes', 'N°'), sfo('Client', 'number', 'Commandes', 'Client'), sfo('Clients.N°', 'autoNumber', 'Clients', 'N°'),
    sfo('Nom', 'shortText', 'Clients', 'Nom'), sfo('Montant', 'currency', 'Commandes', 'Montant')],
  updatable: true, keyTable: 'Commandes', parameters: [],
  tables: [{ table: 'Commandes', role: 'key', readOnly: [], lookupBy: [] }, { table: 'Clients', role: 'one', readOnly: ['N°'], lookupBy: ['Client'] }],
};
const QV_ROWS = (): SqlValue[][] => [[1, 1, 1, 'Dupont', 10.1], [2, 1, 1, 'Dupont', 0.1], [3, 2, 2, 'Martin', 0.2], [4, 3, 3, 'Durand', 99.99], [5, 2, 2, 'Martin', 0.1]];
const NOMS: Record<number, string> = { 1: 'Dupont', 2: 'Martin', 3: 'Durand', 4: 'Éric' };

function fakeApi() {
  let next: { fail?: WriteError; reject?: unknown; conflict?: WriteConflict<SqlValue[]> } | null = null;
  const a = {
    info: clients,
    tables: { Clients: clients } as Record<string, SourceInfo>, // what describe answers for a table ref other than the form's own
    describes: [] as RecordSourceRef[],
    rows: [[1, 'Dupont', 'Paris'], [2, 'Martin', 'Lyon'], [3, 'Durand', 'Nantes']] as SqlValue[][],
    rowids: [1, 2, 3] as (number | null)[],
    calls: [] as string[],
    pages: [] as SourcePageRequest[],
    updates: [] as [string, number, Record<string, CellInput>][],
    expected: [] as (Record<string, SqlValue> | undefined)[],   // each update's and save's (C3 R8)
    inserts: [] as [string, Record<string, CellInput>][],
    deletes: [] as [string, number[]][],
    saves: [] as [RecordSourceRef, SourceSaveRequest][],
    looks: [] as Record<string, CellInput>[],
    /** sources.autoLookup's answer (QV's clients by default) */
    lookup: (v: Record<string, CellInput>): Record<string, SqlValue> => {
      const n = Number(v.Client), nom = NOMS[n] ?? null;
      return { 'Clients.N°': nom === null ? null : n, Nom: nom };
    },
    describeError: undefined as unknown,
    byKeyRefused: false,   // a source that cannot read by key (a server's)
    deleteResult: undefined as DeleteResult | undefined,
    get lastPage() { return a.pages[a.pages.length - 1]; },
    failNext(e: WriteError) { next = { fail: e }; },
    rejectNext(e: unknown) { next = { reject: e }; },
    conflictNext(c: WriteConflict<SqlValue[]>) { next = { conflict: c }; },
  };
  const outcome = (): RowWriteResult | null => {
    const n = next; next = null;
    if (n?.reject) throw n.reject;
    return n?.conflict ?? (n?.fail ? { ok: false, errors: [n.fail] } : null);
  };
  const api: FormDataApi = {
    async describe(ref) {
      a.calls.push('describe'); a.describes.push(ref); if (a.describeError) throw a.describeError;
      // The first describe is the form's (open); later ones are the key table's (values read back from a query source).
      return a.describes.length === 1 || ref.kind !== 'table' ? a.info : a.tables[ref.name] ?? a.info;
    },
    async page(_ref, req) {
      a.calls.push('page'); a.pages.push(req);
      if (a.byKeyRefused && req.rowids) throw new Error('bc:invalidArgument');
      const lt = req.limit === 0 ? req.filter?.map((x) => ({ i: a.info.fields.findIndex((f) => f.name === x.field), n: Number(/^<(-?\d+)$/.exec(x.criteria)?.[1]) })).find((x) => x.i >= 0 && !Number.isNaN(x.n)) : undefined;
      if (lt) return { rows: [], rowids: [], total: a.rows.filter((r) => Number(r[lt.i]) < lt.n).length };   // a count of the smaller keys
      if (req.rowids) {   // by key: only these rows
        const at = a.rowids.flatMap((id, i) => (id !== null && req.rowids!.includes(id) ? [i] : []));
        return { rows: at.map((i) => a.rows[i]!), rowids: at.map((i) => a.rowids[i]!), total: at.length };
      }
      return { rows: a.rows.slice(req.offset, req.offset + req.limit), rowids: a.rowids.slice(req.offset, req.offset + req.limit), total: a.rows.length };
    },
    async insert(table, values) {
      a.calls.push('insert'); a.inserts.push([table, values]);
      const r = outcome() ?? { ok: true as const, rowid: 98 + a.inserts.length, values: a.info.fields.map((f) => (values[f.origin?.field ?? f.name] ?? null) as SqlValue) };
      if (r.ok) { a.rows.push(r.values); a.rowids.push(r.rowid); } // the server now counts it
      return r;
    },
    async update(table, rowid, changes, expected) {
      a.calls.push('update'); a.updates.push([table, rowid, changes]); a.expected.push(expected);
      const i = a.rowids.indexOf(rowid);
      return outcome() ?? { ok: true, rowid, values: a.info.fields.map((f, j) => (changes[f.origin?.field ?? f.name] ?? a.rows[i]?.[j] ?? null) as SqlValue) };
    },
    async save(ref, req) {
      a.calls.push('save'); a.saves.push([ref, { rowid: req.rowid, values: req.values }]); a.expected.push(req.expected);
      const fail = outcome(); if (fail) return fail as Extract<RowWriteResult, { ok: false }>;
      const i = req.rowid === null ? -1 : a.rowids.indexOf(req.rowid);
      const row = a.info.fields.map((_f, j) => a.rows[i]?.[j] ?? null);
      // a join's link written: its parent's columns are read back from the parent found (R3), then what was typed
      if (a.info.tables && Object.hasOwn(req.values, 'Client')) for (const [k, v] of Object.entries(a.lookup(req.values))) row[a.info.fields.findIndex((f) => f.name === k)] = v;
      a.info.fields.forEach((f, j) => { if (Object.hasOwn(req.values, f.name)) row[j] = req.values[f.name] as SqlValue; });
      const rowid = req.rowid ?? 99;
      if (i < 0) { a.rows.push(row); a.rowids.push(rowid); } else a.rows[i] = row;
      // the plan's tables read back: every column with an origin (a computed one is not)
      return { ok: true, rowid, values: Object.fromEntries(a.info.fields.flatMap((f, j) => (f.origin ? [[f.name, row[j]]] : []))) };
    },
    async autoLookup(_ref, values) { a.calls.push('autoLookup'); a.looks.push(values); return a.lookup(values); },
    async delete(table, rowids) {
      a.calls.push('delete'); a.deletes.push([table, rowids]);
      if (a.deleteResult) return a.deleteResult;
      for (const id of rowids) { const i = a.rowids.indexOf(id); if (i >= 0) { a.rows.splice(i, 1); a.rowids.splice(i, 1); } } // the server forgets them
      return { ok: true, count: rowids.length };
    },
  };
  return Object.assign(a, api);
}

let api: ReturnType<typeof fakeApi>;
beforeEach(() => { api = fakeApi(); });

const deferred = <T = void>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};
/** The next page read at offset fails once. */
function failPage(offset: number): void {
  const real = api.page;
  api.page = async (ref, req) => { if (req.offset !== offset) return real(ref, req); api.page = real; throw new Error('bc:cannotOpen'); };
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
/** The next call of api[k] waits until the returned function is called (the write is recorded then); later calls answer at once. */
function hold(k: 'update' | 'insert' | 'save' | 'autoLookup'): () => void {
  const gate = deferred();
  const real = api[k] as (...a: unknown[]) => Promise<RowWriteResult>;
  (api as Record<string, unknown>)[k] = async (...args: unknown[]) => { (api as Record<string, unknown>)[k] = real; await gate.promise; return real(...args); };
  return gate.resolve;
}

async function opened(o: Partial<FormRecordOptions> & { info?: SourceInfo; rows?: SqlValue[][]; rowids?: (number | null)[] } = {}): Promise<FormRecords> {
  const { info, rows, rowids, ...opts } = o;
  if (info) api.info = info;
  if (rows) { api.rows = rows; api.rowids = rows.map((_, i) => i + 1); }
  if (rowids) api.rowids = rowids;
  const ref: RecordSourceRef | null = opts.ref === undefined ? { kind: 'table', name: api.info.keyTable ?? 'T' } : opts.ref;
  const r = new FormRecords(api, { locale: 'fr', readOnly: false, allowAdditions: true, allowEdits: true, allowDeletions: true, ...opts, ref });
  await r.open();
  return r;
}

describe('FormRecords, Python record source and recordset', () => {
  it('setSource describes the new source, drops sort and filters, reads from the start', async () => {
    const r = await opened();
    await r.setSort([{ field: 'Nom', dir: 'desc' }]);
    await r.setAppliedFilter("Ville = 'Lyon'");
    api.info = commandes; api.rows = [[1, 1, 2, 3], [2, 1, 5, 6]]; api.rowids = [10, 11];
    expect(await r.setSource({ kind: 'table', name: 'Commandes' })).toBe(true);
    expect(api.describes.at(-1)).toEqual({ kind: 'table', name: 'Commandes' });
    expect(r.snapshot).toMatchObject({ status: 'ready', index: 0, total: 2, sort: [], appliedFilter: null });
    expect(r.snapshot.info).toBe(commandes);
    expect(api.pages.at(-1)).toMatchObject({ offset: 0 });
    expect(r.request).toMatchObject({ ref: { kind: 'table', name: 'Commandes' }, sort: [], filter: [] });
  });
  it('setSource tells its listeners, exposes the live source, asks the parameters of the new source, and drops a link its fields do not fit', async () => {
    const ask = vi.fn(async () => ({ P: 5 } as Record<string, CellInput>));
    const r = await opened({ ask, link: { childFields: ['Nom'], values: ['Dupont'] } });
    const changed = vi.fn(); r.onSourceChange(changed);
    expect(r.source).toEqual({ kind: 'table', name: 'Clients' });
    api.info = { ...commandes, parameters: [{ name: 'P', type: 'number' } as never] }; api.rows = [[1, 1, 2, 3]]; api.rowids = [10];
    expect(await r.setSource({ kind: 'query', name: 'QP' })).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(r.source).toEqual({ kind: 'query', name: 'QP' });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(api.pages.at(-1)).toMatchObject({ params: { P: 5 } });
    expect(api.pages.at(-1)?.filter).toBeUndefined();   // the old link (field Nom) is gone: the new source has no such field
    ask.mockResolvedValueOnce(null as never);
    expect(await r.setSource({ kind: 'query', name: 'QP' })).toBe(false);   // parameters declined: no records
    expect(await r.setSource(null)).toBe(true);
    expect(r.source).toBeNull();
  });
  it('setSource null makes the form unbound; a source that does not describe shows the error', async () => {
    const r = await opened();
    expect(await r.setSource(null)).toBe(true);
    expect(r.snapshot).toMatchObject({ status: 'ready', total: 0 });
    expect(r.request).toBeNull();
    api.describeError = new Error('bc:notFound');
    expect(await r.setSource({ kind: 'table', name: 'X' })).toBe(false);
    expect(r.snapshot.status).toBe('error');
  });
  it('request gives the sort, filters and Where Condition a recordset reads with; find passes each row key', async () => {
    const r = await opened({ where: 'Ville = 1' });
    await r.setSort([{ field: 'Nom', dir: 'asc' }]);
    await r.setAppliedFilter('N° > 1');
    expect(r.request).toEqual({ ref: { kind: 'table', name: 'Clients' }, sort: [{ field: 'Nom', dir: 'asc' }], filter: [], where: '(Ville = 1) And (N° > 1)' });
    expect(await r.find((_v, id) => id === 3, { from: -1, dir: 'down' })).toBe(2);
  });
});

describe('FormRecords', () => {
  it('opens on first record', async () => { const r = await opened(); expect(r.snapshot).toMatchObject({ status: 'ready', index: 0, total: 3, isNew: false, dirty: false }); });
  it('empty source opens on new record', async () => expect((await opened({ rows: [] })).snapshot).toMatchObject({ index: 0, total: 0, isNew: true }));
  it('empty source without additions shows nothing', async () =>
    expect((await opened({ rows: [], allowAdditions: false })).snapshot).toMatchObject({ index: 0, total: 0, isNew: false, values: [] }));
  it('unbound form', async () => { const r = await opened({ ref: null }); expect(r.snapshot).toMatchObject({ status: 'ready', total: 0, canAdd: false }); expect(api.calls).toEqual([]); });
  it('edit + leave saves', async () => { const r = await opened(); r.edit('Nom', 'Durand'); expect(r.snapshot.dirty).toBe(true);
    expect(await r.goTo(1)).toBe(true); expect(api.updates).toEqual([['Clients', 1, { Nom: 'Durand' }]]); expect(r.snapshot.index).toBe(1); });
  it('saves counts the form own successful writes (lists read again after them)', async () => {
    const r = await opened();
    expect(r.snapshot.saves).toBe(0);
    expect(await r.save()).toBe(true);   // nothing to write
    expect(r.snapshot.saves).toBe(0);
    r.edit('Nom', 'Durand'); expect(await r.next()).toBe(true);
    expect(r.snapshot.saves).toBe(1);
    api.failNext({ field: 'Ville', code: 'validation' });
    r.edit('Ville', 'Zzz'); expect(await r.save()).toBe(false);
    expect(r.snapshot.saves).toBe(1);
    r.undoRecord(); await r.newRecord(); r.edit('Nom', 'Zola'); expect(await r.save()).toBe(true);
    expect(r.snapshot.saves).toBe(2);
  });
  it('failed save stays, keeps pending, exposes errors', async () => { api.failNext({ field: 'Ville', code: 'validation', message: 'Ville connue' });
    const r = await opened(); r.edit('Ville', 'Zzz'); expect(await r.next()).toBe(false);
    expect(r.snapshot).toMatchObject({ index: 0, pending: { Ville: 'Zzz' }, errors: [{ field: 'Ville', code: 'validation', message: 'Ville connue' }] }); });
  it('escape levels', async () => { const r = await opened(); r.edit('Nom', 'x'); r.edit('Ville', 'y'); r.undoField('Nom'); expect(r.snapshot.pending).toEqual({ Ville: 'y' });
    r.undoRecord(); expect(r.snapshot.dirty).toBe(false); });
  it('New, or Last, while a new record is being entered: it is saved, then a blank record, or the one just saved', async () => {
    const r = await opened();
    await r.newRecord(); r.edit('Nom', 'Zola');
    expect(await r.newRecord()).toBe(true);
    expect(r.snapshot.isNew).toBe(true);   // never the record just saved: what is typed next would write over it
    r.edit('Nom', 'Hugo');
    expect(await r.last()).toBe(true);
    expect(api.inserts.map(([, v]) => v.Nom)).toEqual(['Zola', 'Hugo']);
    expect(api.updates).toEqual([]);
    expect([r.snapshot.isNew, r.snapshot.index, r.snapshot.total]).toEqual([false, 4, 5]);
  });
  it('a record a data macro deleted as it was saved leaves no ghost: the count is right and the form is on its new record, no message', async () => {
    const r = await opened();
    api.insert = async (t, v) => { api.calls.push('insert'); api.inserts.push([t, v]); return { ok: true, rowid: 77, values: [77, 'Zola', null], gone: true }; };   // the macro deleted it
    await r.newRecord(); r.edit('Nom', 'Zola');
    expect(await r.save()).toBe(true);
    expect(r.snapshot).toMatchObject({ total: 3, isNew: true, dirty: false });
    expect(r.snapshot.values.slice(1, 3)).toEqual([null, null]);
  });
  it('untouched new record is never inserted', async () => { const r = await opened(); await r.newRecord(); await r.goTo(0); expect(api.inserts).toEqual([]); });
  it('insert merges defaults, link values, pending', async () => { const r = await opened({ info: commandes, rows: [], link: { childFields: ['Client'], values: [2] }, newRecordValues: async () => ({ Qté: '1' }) });
    await r.newRecord(); r.edit('Montant', '10'); await r.save(); expect(api.inserts).toEqual([['Commandes', { Qté: '1', Client: 2, Montant: '10' }]]); });
  it('a query writes by output column, computed columns are read-only', async () => {
    const r = await opened({ ref: { kind: 'query', name: 'Q' }, info: { fields: [sfo('Client', 'shortText', 'Clients', 'Nom'), { name: 'Total', type: 'number', props: defaultProps('number') }], updatable: true, keyTable: 'Clients', parameters: [] } });
    r.edit('Total', '3'); expect(r.snapshot.pending).toEqual({}); r.edit('Client', 'X'); await r.save();
    expect(api.saves).toEqual([[{ kind: 'query', name: 'Q' }, { rowid: 1, values: { Client: 'X' } }]]); });
  it("the link values a new record shows (by source field), those of the master's current record", async () => {
    const r = await opened({ info: commandes, rows: [], link: { childFields: ['client'], values: [2] } });
    expect(r.linkDefaults).toEqual({ Client: 2 });
    await r.setLink([3]); expect(r.linkDefaults).toEqual({ Client: 3 });
    await r.setLink(null); expect(r.linkDefaults).toEqual({});
    expect((await opened()).linkDefaults).toEqual({}); });
  it('link filter and null master', async () => { const r = await opened({ info: commandes, link: { childFields: ['Client'], values: null } }); expect(r.snapshot).toMatchObject({ total: 0, canAdd: false });
    await r.setLink([2]); expect(api.lastPage.filter).toContainEqual({ field: 'Client', criteria: '2' }); });
  it('a child record is saved under the master values it was typed for: refused, the old values stay until it is saved', async () => {
    const r = await opened({ info: commandes, rows: [], link: { childFields: ['Client'], values: [1] } });
    await r.newRecord(); r.edit('Montant', '-5');
    api.failNext({ field: 'Montant', code: 'validation' });
    expect(await r.setLink([2])).toBe(false);
    expect(r.snapshot.dirty).toBe(true);
    r.edit('Montant', '5');
    expect(await r.save()).toBe(true);
    expect(api.inserts.map(([, v]) => v.Client)).toEqual([1, 1]);
    expect(await r.setLink([2])).toBe(true);   // then the new values (called again by the view)
    expect(api.lastPage.filter).toContainEqual({ field: 'Client', criteria: '2' });
  });
  it('a subform shows its new row under a NEW master with no values (not under a saved one with a null link), an insert there is refused with the master form named', async () => {
    const r = await opened({ info: commandes, link: { childFields: ['Client'], values: null, master: { isNew: true, form: 'Fiche' } } });
    expect(r.snapshot).toMatchObject({ total: 0, canAdd: true });
    expect(await r.newRecord()).toBe(true);
    r.edit('Montant', '5');
    expect(await r.save()).toBe(false);
    expect(r.snapshot.errors).toEqual([{ field: 'Client', code: 'noMaster', message: 'Fiche' }]);
    expect(api.inserts).toEqual([]);
    const saved = await opened({ info: commandes, link: { childFields: ['Client'], values: null, master: { isNew: false, form: 'Fiche' } } });
    expect(saved.snapshot).toMatchObject({ total: 0, canAdd: false });
  });
  it('Allow Additions = No: no new row in a subform, under a new master, a saved one or a linked record (the canAdd of a new master does not override it)', async () => {
    for (const link of [{ values: null, master: { isNew: true, form: 'Fiche' } }, { values: null, master: { isNew: false, form: 'Fiche' } }, { values: [1] as number[] }]) {
      const r = await opened({ info: commandes, allowAdditions: false, link: { childFields: ['Client'], ...link } });
      expect(r.snapshot).toMatchObject({ canAdd: false, isNew: false });
      expect(await r.newRecord()).toBe(false);
    }
  });
  it('the master values going to none: the pending child record is saved under the old ones first', async () => {
    const r = await opened({ info: commandes, rows: [], link: { childFields: ['Client'], values: [1] } });
    await r.newRecord(); r.edit('Montant', '5');
    expect(await r.setLink(null)).toBe(true);
    expect(api.inserts.map(([, v]) => v.Client)).toEqual([1]);
    expect(r.snapshot).toMatchObject({ total: 0, canAdd: false, isNew: false });
  });
  it('a new child record with no master values is refused with its reason (a typed error, for the message box)', async () => {
    const r = await opened({ info: commandes, rows: [], link: { childFields: ['Client'], values: [1] } });
    await r.newRecord(); r.edit('Montant', '5');
    (r as unknown as { link: FormRecordOptions['link'] }).link = { childFields: ['Client'], values: null };   // defensive guard: no public path
    expect(await r.save()).toBe(false);
    expect(r.snapshot.errors).toEqual([{ field: 'Client', code: 'noMaster' }]);
    expect(api.inserts).toEqual([]);
  });
  it('a master read again in place (reload) saves its subforms first, under the record they were typed for', async () => {
    const master = await opened();   // Clients 1 Dupont, 2 Martin, 3 Durand
    const capi = fakeApi();
    capi.info = commandes; capi.rows = []; capi.rowids = [];
    const child = new FormRecords(capi, { ref: { kind: 'table', name: 'Commandes' }, locale: 'fr', readOnly: false, allowAdditions: true, allowEdits: true,
      allowDeletions: true, link: { childFields: ['Client'], values: [1] } });
    await child.open();
    await child.newRecord(); child.edit('Montant', '7');
    let shown: unknown;
    master.addLeaveHook(async () => { shown = master.snapshot.values[0]; return child.save(); });
    api.rows.shift(); api.rowids.shift();   // Dupont deleted elsewhere: the same place is now Martin
    expect(await master.reload()).toBe(true);
    expect(shown).toBe(1);
    expect(capi.inserts.map(([, v]) => v.Client)).toEqual([1]);
    expect(master.snapshot.values[1]).toBe('Martin');
  });
  it('a reload refused by a subform stays where it is', async () => {
    const master = await opened();
    master.addLeaveHook(async () => false);
    api.rows.shift(); api.rowids.shift();
    expect(await master.reload()).toBe(false);
    expect(master.snapshot.values[1]).toBe('Dupont');
  });
  it('link filter literals', () => { expect(linkFilter([sf('Client', 'number')], [2])).toEqual([{ field: 'Client', criteria: '2' }]);
    expect(linkFilter([sf('Code', 'shortText')], ["O'Brien \"x\""])).toEqual([{ field: 'Code', criteria: '"O\'Brien ""x"""' }]); });
  it('leave hooks run first and can veto', async () => { const r = await opened(); r.addLeaveHook(async () => false); expect(await r.goTo(1)).toBe(false); expect(r.snapshot.index).toBe(0); });
  it('rights', async () => { expect((await opened({ allowEdits: false })).snapshot.editable).toBe(false); expect((await opened({ readOnly: true })).snapshot.canAdd).toBe(false);
    const r = await opened({ allowEdits: false }); r.edit('Nom', 'x'); expect(r.snapshot.dirty).toBe(false); });
  it('autonumber not editable', async () => { const r = await opened(); r.edit('N°', '9'); expect(r.snapshot.pending).toEqual({}); });
  it('delete related refusal is returned', async () => { api.deleteResult = { ok: false, reason: 'related', table: 'Commandes' };
    expect(await (await opened()).deleteCurrent()).toEqual({ ok: false, reason: 'related', table: 'Commandes' }); });
  it('describe failure = error status', async () => { api.describeError = new Error('bc:notImplemented'); const s = (await opened()).snapshot;
    expect(s.status).toBe('error'); expect(String(s.error)).toContain('bc:notImplemented'); });
  it('concurrent saves share one call', async () => { const r = await opened(); r.edit('Nom', 'x');
    expect(await Promise.all([r.save(), r.save()])).toEqual([true, true]); expect(api.updates).toHaveLength(1); });
  it('open and requery read their first page fresh, a sort does not (C6 R7)', async () => {
    const r = await opened(); expect(api.pages[0]!.fresh).toBe(true);
    api.pages.length = 0; await r.setSort([{ field: 'Nom', direction: 'asc' }]); expect(api.pages.every((x) => x.fresh === undefined)).toBe(true); expect(api.pages.length).toBeGreaterThan(0);
    api.pages.length = 0; await r.requery(); expect(api.pages[0]!.fresh).toBe(true); expect(api.pages.slice(1).every((x) => x.fresh === undefined)).toBe(true);
  });
  it('requery saves first, then reads again from the start', async () => { const r = await opened(); await r.goTo(1); r.edit('Nom', 'x'); api.pages.length = 0;
    expect(await r.requery()).toBe(true); expect(api.updates).toEqual([['Clients', 2, { Nom: 'x' }]]);
    expect(api.pages[0]).toMatchObject({ offset: 0 }); expect(r.snapshot.index).toBe(0); });
  it('a rejected write keeps the entry; bc:readOnly stops writes', async () => { const r = await opened(); api.rejectNext(new Error('bc:readOnly')); r.edit('Nom', 'x');
    expect(await r.save()).toBe(false);
    expect(r.snapshot).toMatchObject({ pending: { Nom: 'x' }, refused: true, editable: false, canAdd: false, canDelete: false });
    expect(String(r.snapshot.writeError)).toContain('bc:readOnly'); });
  it('a save whose connection was lost (it may have committed, C4 I1): moving away says it again, sends nothing; Save Record sends it', async () => {
    const r = await opened(); await r.newRecord(); r.edit('Nom', 'Petit');
    api.rejectNext(new Error('bc:serverError|connection|Connection terminated'));
    expect(await r.save()).toBe(false);
    const first = r.snapshot.writeError;
    expect(await r.next()).toBe(false); // leaving the record: no second insert
    expect(await r.requery()).toBe(false);
    expect(api.inserts).toHaveLength(1); // the lost one only
    expect(r.snapshot).toMatchObject({ isNew: true, pending: { Nom: 'Petit' }, dirty: true });
    expect(r.snapshot.writeError).not.toBe(first); // a new error each time: the view shows it again
    expect(String(r.snapshot.writeError)).toContain('bc:serverError|connection|');
    expect(await r.save(true)).toBe(true); // Save Record, asked after the message
    expect(api.inserts).toEqual([['Clients', { Nom: 'Petit' }], ['Clients', { Nom: 'Petit' }]]);
  });
  it('after a lost save, Undo Record lets the record go as usual', async () => {
    const r = await opened(); r.edit('Nom', 'x'); api.rejectNext(new Error('bc:serverError|connection|x'));
    expect(await r.save()).toBe(false);
    r.undoRecord(); expect(await r.next()).toBe(true);
    r.edit('Nom', 'y'); expect(await r.next()).toBe(true); expect(api.updates).toEqual([['Clients', 1, { Nom: 'x' }], ['Clients', 2, { Nom: 'y' }]]);
  });
  it('a row without rowid (A3) is read-only', async () => { const r = await opened({ rowids: [null, 2, 3] }); expect(r.snapshot.editable).toBe(false);
    r.edit('Nom', 'x'); expect(r.snapshot.dirty).toBe(false); });

  // Beyond the brief's list: the paths the brief describes and the list above does not reach.
  it('a saved update shows the values read back and clears the entry', async () => { const r = await opened(); r.edit('Nom', 'Leroy');
    expect(await r.save()).toBe(true); expect(r.snapshot).toMatchObject({ values: [1, 'Leroy', 'Paris'], pending: {}, dirty: false }); });
  it('an insert lands at the end and counts one more record', async () => { const r = await opened(); await r.newRecord();
    expect(r.snapshot).toMatchObject({ index: 3, isNew: true, values: [null, null, null] });
    r.edit('Nom', 'Petit'); expect(await r.save()).toBe(true);
    expect(api.inserts).toEqual([['Clients', { Nom: 'Petit' }]]); expect(r.snapshot).toMatchObject({ index: 3, total: 4, isNew: false, values: [null, 'Petit', null] }); });
  it('write errors name the source field (sources.save names output columns), not the origin field', async () => {
    const r = await opened({ ref: { kind: 'query', name: 'Q' }, info: { fields: [sfo('N°', 'autoNumber', 'Clients', 'N°'), sfo('Client', 'shortText', 'Clients', 'Nom')], updatable: true, keyTable: 'Clients', parameters: [] } });
    api.failNext({ field: 'Client', code: 'required' }); r.edit('Client', ''); expect(await r.save()).toBe(false);
    expect(r.snapshot.errors).toEqual([{ field: 'Client', code: 'required' }]); });
  it('control errors block the save without a call', async () => { const r = await opened(); r.edit('Nom', 'x');
    r.setControlErrors([{ field: 'Nom', code: 'controlValidation', message: 'non' }]); expect(await r.save()).toBe(false); expect(api.updates).toEqual([]);
    r.undoField('Nom'); expect(r.snapshot.errors).toEqual([]); });
  it('delete moves to the next record, then the previous one, then the new record', async () => { const r = await opened();
    await r.goTo(1);
    expect(await r.deleteCurrent()).toEqual({ ok: true, count: 1 }); expect(api.deletes).toEqual([['Clients', [2]]]);
    expect(r.snapshot).toMatchObject({ index: 1, total: 2, values: [3, 'Durand', 'Nantes'] });
    await r.deleteCurrent(); expect(r.snapshot).toMatchObject({ index: 0, total: 1, values: [1, 'Dupont', 'Paris'] });
    await r.deleteCurrent(); expect(r.snapshot).toMatchObject({ index: 0, total: 0, isNew: true }); });
  it('nothing to delete on a new record', async () => { const r = await opened(); await r.newRecord(); expect(await r.deleteCurrent()).toBeNull(); expect(api.deletes).toEqual([]); });
  it('a rejected delete sets writeError and refused', async () => { const r = await opened(); api.delete = async () => { throw new Error('bc:readOnly'); };
    expect(await r.deleteCurrent()).toBeNull(); expect(r.snapshot).toMatchObject({ refused: true, canDelete: false }); });
  it('sort and filter are sent with the pages, bounded navigation', async () => { const r = await opened();
    await r.setSort([{ field: 'Nom', dir: 'desc' }]); await r.setFilter([{ field: 'Ville', criteria: '"Lyon"' }]);
    expect(api.lastPage).toMatchObject({ offset: 0, limit: 50, sort: [{ field: 'Nom', dir: 'desc' }], filter: [{ field: 'Ville', criteria: '"Lyon"' }] });
    expect(await r.previous()).toBe(false); expect(await r.last()).toBe(true); expect(r.snapshot.index).toBe(2);
    expect(await r.next()).toBe(true); expect(r.snapshot.isNew).toBe(true); expect(await r.first()).toBe(true); expect(r.snapshot.index).toBe(0); });
  it('row() serves cached rows for continuous views', async () => { const r = await opened(); expect(r.row(2)).toEqual([3, 'Durand', 'Nantes']); expect(r.row(3)).toBeUndefined(); });
  it('a page failure after opening = error status', async () => { const r = await opened(); api.page = async () => { throw new Error('bc:notFound'); };
    expect(await r.requery()).toBe(false); expect(String(r.snapshot.error)).toContain('bc:notFound'); });
  it('a source that is not updatable is read-only', async () => {
    const r = await opened({ ref: { kind: 'query', name: 'Totaux' }, info: { ...clients, updatable: false } });
    expect(r.snapshot).toMatchObject({ editable: false, canAdd: false }); r.edit('Nom', 'x'); expect(r.snapshot.dirty).toBe(false); });
  it('an aliased single-table query saves by output column through sources.save', async () => {
    const r = await opened({ ref: { kind: 'query', name: 'Clients Q' }, info: { fields: [sfo('Client', 'shortText', 'Clients', 'Nom')], updatable: true, keyTable: 'Clients', parameters: [] } });
    r.edit('Client', 'X'); expect(await r.save()).toBe(true);
    expect(api.saves).toEqual([[{ kind: 'query', name: 'Clients Q' }, { rowid: 1, values: { Client: 'X' } }]]); expect(api.updates).toEqual([]); });
  it('a row with a null rowid from a query is read-only', async () => {
    const r = await opened({ ref: { kind: 'sql', sql: 'SELECT Nom FROM Clients' }, rowids: [null, null, null] });
    expect(r.snapshot.editable).toBe(false); });
  it('where is sent with every page; readOnly data mode', async () => {
    const r = await opened({ where: '[Ville] = "Lyon"' });
    await r.setSort([{ field: 'Nom', dir: 'asc' }]); await r.setFilter([{ field: 'Nom', criteria: '"x"' }]);
    expect(api.pages.length).toBeGreaterThan(2); expect(api.pages.every((p) => p.where === '[Ville] = "Lyon"')).toBe(true);
    const ro = await opened({ dataMode: 'readOnly' });
    expect(ro.snapshot).toMatchObject({ editable: false, canAdd: false, canDelete: false });
    expect((await opened({ dataMode: 'edit' })).snapshot.editable).toBe(true);
  });
  it('add data mode opens on the new record', async () => {
    expect((await opened({ dataMode: 'add' })).snapshot).toMatchObject({ isNew: true, index: 3, total: 3 });
    expect((await opened({ dataMode: 'add', allowAdditions: false })).snapshot).toMatchObject({ isNew: false, index: 2 });
    expect((await opened({ dataMode: 'add', rows: [] })).snapshot).toMatchObject({ isNew: true, index: 0 }); // last: it empties the fake's rows
  });
  it('Data Entry (measured in Access): opens on a new record with none of the existing ones; the records saved since are reachable; a Requery or Remove Sort changes that', async () => {
    const r = await opened({ dataEntry: true });
    expect(r.snapshot).toMatchObject({ isNew: true, index: 0, total: 0 });
    expect(r.dataEntry).toBe(true);
    r.edit('Nom', 'Neuf'); expect(await r.save()).toBe(true);
    expect(r.snapshot).toMatchObject({ isNew: false, total: 1, index: 0 });
    expect(r.snapshot.values[1]).toBe('Neuf');
    await r.newRecord(); r.edit('Nom', 'Autre'); expect(await r.save()).toBe(true);
    expect(r.snapshot.total).toBe(2);
    await r.first(); expect(r.snapshot.values[1]).toBe('Neuf');
    r.edit('Nom', 'Neuf2'); expect(await r.save()).toBe(true);
    await r.last(); await r.first(); expect(r.snapshot.values[1]).toBe('Neuf2'); expect(r.snapshot.total).toBe(2);
    expect(await r.requery()).toBe(true);   // Access: none of them again
    expect(r.snapshot).toMatchObject({ isNew: true, total: 0 });
    r.edit('Nom', 'Troisieme'); await r.save(); expect(r.snapshot.total).toBe(1);
    expect(await r.setDataEntry(false)).toBe(true);   // Remove Filter/Sort: every record
    expect(r.dataEntry).toBe(false); expect(r.snapshot.total).toBeGreaterThanOrEqual(3);
    expect(await r.setDataEntry(true)).toBe(true); expect(r.snapshot.total).toBe(0);
  });
  it('Data Entry subform: only the records saved under the current master; the recordset request carries them, not the source', async () => {
    const r = await opened({ info: commandes, rows: [[1, 1, 1, 5]], dataEntry: true, link: { childFields: ['Client'], values: [1] } });
    expect(r.snapshot.total).toBe(0);
    r.edit('Qté', '7'); expect(await r.save()).toBe(true);
    expect(r.snapshot.total).toBe(1); expect(r.request?.local?.rows).toHaveLength(1);
    await r.setLink([2]); expect(r.snapshot).toMatchObject({ total: 0, isNew: true }); expect(r.request?.local?.rows).toEqual([]);
    await r.setLink([1]); expect(r.snapshot.total).toBe(1);
  });
  it('Data Entry: delete and undo of a session record; sort, filter and Where Condition do not apply and are not shown; read-only opens empty', async () => {
    const r = await opened({ dataEntry: true, orderBy: 'Nom' });
    expect(r.snapshot.sort).toEqual([]);
    r.edit('Nom', 'A'); await r.save(); await r.newRecord(); r.edit('Nom', 'B'); await r.save();
    expect(r.snapshot.total).toBe(2);
    await r.first(); r.edit('Nom', 'A2'); r.undoRecord(); expect(r.snapshot.values[1]).toBe('A');
    expect(await r.setSort([{ field: 'Nom', dir: 'desc' }])).toBe(true); expect(await r.setFilter([{ field: 'Nom', criteria: '"B"' }], 'x')).toBe(true);
    expect(r.snapshot).toMatchObject({ sort: [], filter: [], appliedFilter: null, total: 2 });
    expect((await r.deleteCurrent())?.ok).toBe(true);
    expect(r.snapshot.total).toBe(1); expect(r.snapshot.values[1]).toBe('B');
    expect((await opened({ dataEntry: true, readOnly: true })).snapshot).toMatchObject({ total: 0, editable: false });
  });
  it('Data Entry: a reload shows the session records as the source has them now (edited or deleted by someone else)', async () => {
    const r = await opened({ dataEntry: true });
    r.edit('Nom', 'A'); await r.save(); await r.newRecord(); r.edit('Nom', 'B'); await r.save();
    const at = api.rows.findIndex((x) => x[1] === 'A'); api.rows[at]![1] = 'A!';   // another user
    api.rows.splice(api.rows.findIndex((x) => x[1] === 'B'), 1); api.rowids.splice(api.rowids.length - 1, 1);
    api.pages.length = 0;
    await r.first(); await r.reload();
    expect(r.snapshot.total).toBe(1); expect(r.snapshot.values[1]).toBe('A!');
    // the session's records are read by key (the source is never scanned from the start)
    expect(api.pages.length).toBeGreaterThan(0);
    expect(api.pages.some((p) => p.rowids?.length === 2 && p.offset === 0)).toBe(true);
  });
  it('Data Entry: a record whose key (its rowid) changed is the same record under its new number, not a second one', async () => {
    const r = await opened({ dataEntry: true });
    r.edit('Nom', 'A'); await r.save();   // inserted as rowid 99
    const update = api.update;
    api.update = async (table, rowid, changes, expected) => {   // the key moved: 99 is now 500
      const res = await update(table, rowid, changes, expected);
      const i = api.rowids.indexOf(rowid); api.rowids[i] = 500;
      return res.ok ? { ...res, rowid: 500 } : res;
    };
    r.edit('Nom', 'A2'); expect(await r.save()).toBe(true);
    await r.newRecord(); r.edit('Nom', 'B'); await r.save();   // inserted as rowid 100
    api.pages.length = 0;
    await r.first(); await r.reload();
    expect(r.snapshot.total).toBe(2);
    expect(api.pages.some((p) => p.rowids?.join() === '500,100')).toBe(true);
  });
  it('a key (rowid) change moves the record: it stays current at its new place, Next and Previous are the records that were around it', async () => {
    api.rows.splice(0, api.rows.length, ...[1, 2, 3, 4, 5].map((n) => [n, 'n' + n, null] as SqlValue[])); api.rowids.splice(0, api.rowids.length, 1, 2, 3, 4, 5);
    const r = await opened({});
    const update = api.update;
    const key = async (to: number) => {   // the current record's key becomes `to`: it is renumbered and the rows are in key order
      api.update = async (table, rowid, changes, expected) => {
        const res = await update(table, rowid, changes, expected), i = api.rowids.indexOf(rowid);
        api.rowids[i] = to; api.rows[i] = [to, ...api.rows[i]!.slice(1)];
        const order = api.rowids.map((id, j) => [id, api.rows[j]!] as const).sort((x, y) => x[0] - y[0]);
        api.rowids.splice(0, 5, ...order.map((x) => x[0])); api.rows.splice(0, 5, ...order.map((x) => x[1]));
        return res.ok ? { ...res, rowid: to, values: api.rows[api.rowids.indexOf(to)]! } : res;
      };
      r.edit('Nom', 'x'); expect(await r.save()).toBe(true);   // (the key itself is an AutoNumber here: the fake renumbers on any save)
    };
    await r.goTo(1);                       // n2
    await key(100);                        // n2 goes last
        expect(r.snapshot).toMatchObject({ index: 4 }); expect(r.snapshot.values[1]).toBe('n2');
    expect(await r.next()).toBe(true); expect(r.snapshot.values[1]).toBe('n3');            // the one that followed it, not a new record
    await r.goTo(1); await key(0);         // n3 goes first
    expect(r.snapshot.values[1]).toBe('n3'); expect(r.snapshot.index).toBe(0);
    expect(await r.previous()).toBe(true); expect(r.snapshot.values[1]).toBe('n1');        // n1 was before n3, though n3 is first now
    await r.goTo(2);                       // n4
    await key(50);                         // n4 goes between n5 and n2
    expect(r.snapshot.values[1]).toBe('n4');
    expect(await r.previous()).toBe(true); expect(r.snapshot.values[1]).toBe('n1');
    await r.goTo(3); await key(60);        // n4 again, its place does not change: the record that followed is n2
    expect(await r.next()).toBe(true); expect(r.snapshot.values[1]).toBe('n2');
  });
  it('Data Entry with Allow Additions = No: no new record, no existing one shown, nothing to add (as Access: an empty, read-only frame)', async () => {
    const r = await opened({ dataEntry: true, allowAdditions: false });
    expect(r.snapshot).toMatchObject({ total: 0, isNew: false, canAdd: false });
    expect(await r.newRecord()).toBe(false);
    expect(api.inserts).toEqual([]);
  });
  it('Data Entry: a source that cannot read by key is scanned from the start, as before', async () => {
    api.byKeyRefused = true;
    const r = await opened({ dataEntry: true });
    r.edit('Nom', 'A'); await r.save(); await r.newRecord(); r.edit('Nom', 'B'); await r.save();
    api.rows[api.rows.findIndex((x) => x[1] === 'A')]![1] = 'A!';
    await r.first(); await r.reload();
    expect(r.snapshot.total).toBe(2); expect(r.snapshot.values[1]).toBe('A!');
  });
  it('Order By: the records open sorted; a field the source does not have leaves them unsorted', async () => {
    const r = await opened({ rows: [[1, 'Dupont', 'Paris']], orderBy: '[Ville] DESC, Nom' });
    expect(r.snapshot.sort).toEqual([{ field: 'Ville', dir: 'desc' }, { field: 'Nom', dir: 'asc' }]);
    expect(api.pages.at(-1)!.sort).toEqual(r.snapshot.sort);
    expect((await opened({ orderBy: 'Absent' })).snapshot).toMatchObject({ sort: [], status: 'ready' });
  });
  it('params go with every page', async () => { const r = await opened({ params: { 'Saisir le client :': '2' } }); await r.setSort([{ field: 'Nom', dir: 'asc' }]);
    expect(api.pages.length).toBeGreaterThan(1); expect(api.pages.every((p) => p.params?.['Saisir le client :'] === '2')).toBe(true); });
  it('requery with new params saves first, then reads from index 0', async () => { const r = await opened({ params: { p: '1' } }); await r.goTo(1); r.edit('Nom', 'x'); api.pages.length = 0;
    expect(await r.requery({ p: '2' })).toBe(true); expect(api.updates).toHaveLength(1);
    expect(api.pages[0]).toMatchObject({ offset: 0, params: { p: '2' } }); expect(r.snapshot.index).toBe(0); });
  it('open asks the source parameters once, before the first page; declined: no rows, no additions, no page', async () => {
    api.info = { ...clients, parameters: [{ name: 'p', type: 'number' }] };
    const ask = async (ps: SourceInfo['parameters']) => { api.calls.push(`ask ${ps.map((x) => x.name).join()}`); return { p: '1' }; };
    const r = new FormRecords(api, { ref: { kind: 'query', name: 'Q' }, locale: 'fr', readOnly: false, allowAdditions: true, allowEdits: true, allowDeletions: true });
    expect(await r.open(ask)).toBe(true);
    expect(api.calls).toEqual(['describe', 'ask p', 'page']); expect(api.lastPage.params).toEqual({ p: '1' });
    api.calls.length = 0;
    const d = new FormRecords(api, { ref: { kind: 'query', name: 'Q' }, locale: 'fr', readOnly: false, allowAdditions: true, allowEdits: true, allowDeletions: true, link: { childFields: ['Nom'], values: null } });
    expect(await d.open(async () => null)).toBe(false);
    await d.setLink(['Dupont']);
    expect(d.snapshot).toMatchObject({ status: 'ready', total: 0, isNew: false, canAdd: false, editable: false });
    expect(api.calls).toEqual(['describe']);
    expect(await d.newRecord()).toBe(false);
  });
  it('no parameters: open never asks', async () => {
    const r = new FormRecords(api, { ref: { kind: 'table', name: 'Clients' }, locale: 'fr', readOnly: false, allowAdditions: true, allowEdits: true, allowDeletions: true });
    expect(await r.open(async () => { throw new Error('asked'); })).toBe(true); expect(r.snapshot.total).toBe(3); expect(api.lastPage.params).toBeUndefined(); });
  it('writableField follows writableColumn (B4 R2)', () => { expect(writableField(clients.fields[1], clients)).toBe(true);
    expect(writableField({ name: 'Total', type: 'number', props: defaultProps('number') }, clients)).toBe(false);
    const q = (n: string) => writableField(QV_INFO.fields.find((f) => f.name === n)!, QV_INFO);
    expect(['Client', 'Nom', 'Montant', 'Clients.N°'].map(q)).toEqual([true, true, true, false]); // the one side's join field: read-only
    expect(writableField(totaux().fields[2], totaux())).toBe(false); });
});

describe('write conflicts (C3 R8, R9)', () => {
  const DURAND = { 'N°': 3, Nom: 'Durand', Ville: 'Nantes' };
  it.each(['save', 'drop', 'copy'] as const)('a conflict resolved by %s', async (choice) => {
    const asked: unknown[] = [];
    const r = await opened({ onConflict: async (c) => { asked.push(c); return choice; } });
    await r.goTo(2);
    r.edit('Ville', 'Lille');
    api.conflictNext({ ok: false, conflict: 'changed', current: [3, 'Durand', 'Brest'] });
    expect(await r.save()).toBe(true);
    expect(asked).toEqual([{ current: [3, 'Durand', 'Brest'] }]);
    if (choice === 'save') {   // the same changes, expecting the record as it is now: last writer wins
      expect(api.updates).toEqual([['Clients', 3, { Ville: 'Lille' }], ['Clients', 3, { Ville: 'Lille' }]]);
      expect(api.expected).toEqual([DURAND, { 'N°': 3, Nom: 'Durand', Ville: 'Brest' }]);
      expect(r.snapshot).toMatchObject({ values: [3, 'Durand', 'Lille'], dirty: false });
    } else {   // copy (the view put the record on the clipboard) as drop: the changes go, the record shows the other user's values
      expect(api.updates).toHaveLength(1);
      expect(r.snapshot).toMatchObject({ values: [3, 'Durand', 'Brest'], pending: {}, dirty: false });
      expect(r.row(2)).toEqual([3, 'Durand', 'Brest']);
    }
  });
  it.each(['save', 'drop'] as const)("Save Record adopts the conflict's reference (C4 R8): %s", async (choice) => {
    const r = await opened({ onConflict: async () => choice });
    await r.goTo(2);
    r.edit('Ville', 'Lille');
    api.conflictNext({ ok: false, conflict: 'changed', current: [3, 'Durand', 'Brest'], rowid: 'T2' });
    expect(await r.save()).toBe(true);
    if (choice === 'drop') {   // the next edit of that record writes it by the new reference
      r.edit('Ville', 'Nice');
      expect(await r.save()).toBe(true);
    }
    expect(api.updates.map((u) => u[1])).toEqual([3, 'T2']);
  });
  it('a new conflict after Save Record asks again', async () => {
    let n = 0;
    const r = await opened({ onConflict: async () => {   // changed again before Save Record's write
      if (n++) return 'drop';
      api.conflictNext({ ok: false, conflict: 'changed', current: [3, 'Durand', 'Vannes'] });
      return 'save';
    } });
    await r.goTo(2);
    r.edit('Ville', 'Lille');
    api.conflictNext({ ok: false, conflict: 'changed', current: [3, 'Durand', 'Brest'] });
    expect(await r.save()).toBe(true);
    expect(api.expected.slice(1)).toEqual([{ 'N°': 3, Nom: 'Durand', Ville: 'Brest' }]);
    expect(n).toBe(2);
    expect(r.snapshot).toMatchObject({ values: [3, 'Durand', 'Vannes'], dirty: false });
  });
  it('a record deleted by another user drops the changes', async () => {
    let told = 0;
    const r = await opened({ onDeleted: async () => { told++; } });
    await r.goTo(2);
    r.edit('Ville', 'Lille');
    api.conflictNext({ ok: false, conflict: 'deleted' });
    api.rows.splice(2, 1); api.rowids.splice(2, 1);   // gone from the server
    const pages = api.pages.length;
    expect(await r.save()).toBe(false);
    expect(told).toBe(1);
    expect(api.pages.length).toBeGreaterThan(pages);   // read again: the form moves on
    expect(r.snapshot).toMatchObject({ dirty: false, total: 2, index: 1, values: [2, 'Martin', 'Lyon'] });
  });
  it('the original is the record at the first edit, then the saved values once a save leaves typed changes pending', async () => {
    const r = await opened();
    await r.goTo(2);
    r.edit('Ville', 'Lille');
    const release = hold('update');
    const first = r.save();
    await tick();
    r.edit('Nom', 'D.');   // typed during the save
    release();
    expect(await first).toBe(true);
    expect(await r.save()).toBe(true);
    expect(api.expected).toEqual([DURAND, { 'N°': 3, Nom: 'Durand', Ville: 'Lille' }]);
  });
  it('a query sends the original by output column', async () => {
    const r = await opened({ ref: { kind: 'query', name: 'Q' }, info: totaux(), rows: queryRows() });
    r.edit('Ville', 'Nice');
    await r.save();
    expect(api.expected).toEqual([{ Client: 'Dupont', Ville: 'Paris', Total: 10 }]);
  });
  it('a failed clipboard write leaves the record dirty, nothing dropped', async () => {
    const r = await opened({ onConflict: async () => { throw new Error('clipboard'); } });
    await r.goTo(2);
    r.edit('Ville', 'Lille');
    api.conflictNext({ ok: false, conflict: 'changed', current: [3, 'Durand', 'Brest'] });
    expect(await r.save()).toBe(false);
    expect(r.snapshot).toMatchObject({ pending: { Ville: 'Lille' }, dirty: true, writeError: new Error('clipboard') });
  });
});

describe('FormRecords: races (fix round 1)', () => {
  it('a save that ends after Esc and a move does not write into the next record', async () => {
    const r = await opened(); const release = hold('update'); r.edit('Nom', 'x');
    const s = r.save(); r.undoRecord(); const n = r.next(); release();
    expect(await s).toBe(true); expect(await n).toBe(true);
    expect(r.snapshot).toMatchObject({ index: 1, values: [2, 'Martin', 'Lyon'] });
    r.edit('Ville', 'Lille'); await r.save(); expect(api.updates).toEqual([['Clients', 1, { Nom: 'x' }], ['Clients', 2, { Ville: 'Lille' }]]);
  });
  it('a delete waits for the save in flight', async () => {
    const r = await opened(); const release = hold('update'); r.edit('Nom', 'x');
    const s = r.save(); const d = r.deleteCurrent(); release(); await s;
    expect(await d).toEqual({ ok: true, count: 1 }); expect(api.calls.slice(2)).toEqual(['update', 'delete', 'page']);
    expect(r.snapshot).toMatchObject({ index: 0, total: 2, values: [2, 'Martin', 'Lyon'] });
  });
  it('an insert that ends after Esc and a move counts the new record, not the record shown', async () => {
    const r = await opened(); await r.newRecord(); const release = hold('insert'); r.edit('Nom', 'Petit');
    const s = r.save(); r.undoRecord(); const g = r.goTo(0); release(); await s; expect(await g).toBe(true);
    expect(r.snapshot).toMatchObject({ index: 0, total: 4, isNew: false, values: [1, 'Dupont', 'Paris'] });
  });
  it('an edit typed during the save of a move is saved too before moving', async () => {
    const r = await opened(); const release = hold('update'); r.edit('Nom', 'x');
    const g = r.goTo(1); await tick(); r.edit('Ville', 'y'); release();
    expect(await g).toBe(true); expect(api.updates).toEqual([['Clients', 1, { Nom: 'x' }], ['Clients', 1, { Ville: 'y' }]]); expect(r.snapshot.index).toBe(1);
  });
  it('an edit typed while a move reads its page is refused, never taken then dropped', async () => {
    const r = await opened(); const gate = deferred(); const real = api.page;
    api.page = async (...a: Parameters<typeof real>) => { await gate.promise; return real(...a); };
    const m = r.setSort([{ field: 'Nom', dir: 'asc' }]); await tick();
    expect(r.edit('Nom', 'x')).toBe(false); expect(r.snapshot.pending).toEqual({});
    gate.resolve(); expect(await m).toBe(true); expect(r.snapshot).toMatchObject({ index: 0, pending: {}, dirty: false });
    expect(r.edit('Nom', 'x')).toBe(true);
  });
  it('a page reply sent before an insert does not bring back the old count', async () => {
    const r = await opened(); const gate = deferred(); const real = api.page;
    api.page = async (ref, req) => { const p = await real(ref, req); if (req.offset === 50) await gate.promise; return p; }; // counted before the insert
    r.row(50); await r.newRecord(); r.edit('Nom', 'Petit'); expect(await r.save()).toBe(true);
    gate.resolve(); await tick();
    expect(r.edit('Nom', 'Grand')).toBe(true); expect(r.snapshot).toMatchObject({ index: 3, total: 4, isNew: false, editable: true });
  });
  it('a rejected newRecordValues is a write error, nothing is inserted', async () => {
    const r = await opened({ newRecordValues: async () => { throw new Error('bc:invalidArgument'); } });
    await r.newRecord(); r.edit('Nom', 'x'); expect(await r.save()).toBe(false);
    expect(api.inserts).toEqual([]); expect(r.snapshot).toMatchObject({ pending: { Nom: 'x' }, refused: false });
    expect(String(r.snapshot.writeError)).toContain('bc:invalidArgument');
  });
  it('a query save shows the columns read back by name, whatever their order; the others keep their value', async () => {
    const r = await opened({ ref: { kind: 'query', name: 'Q' }, info: totaux(), rows: queryRows() });
    api.save = async (_ref, req) => ({ ok: true, rowid: req.rowid!, values: { Ville: 'Lyon', client: 'X' } }); // read back: Client re-cased
    r.edit('Client', 'x'); expect(await r.save()).toBe(true);
    expect(r.snapshot).toMatchObject({ values: ['X', 'Lyon', 10], dirty: false });
  });
  it('a failed page no longer blocks moves once the cache is invalidated', async () => {
    const r = await opened(); failPage(50);
    r.row(50); await tick(); expect(r.snapshot.status).toBe('error');
    r.edit('Nom', 'x'); expect(await r.save()).toBe(true);
    expect(await r.goTo(1)).toBe(true); expect(r.snapshot).toMatchObject({ status: 'ready', index: 1 });
  });
  it('a failed page no longer blocks moves once another page loads', async () => {
    const r = await opened(); failPage(50);
    r.row(50); await tick(); expect(r.snapshot.status).toBe('error');
    r.row(100); await tick(); expect(await r.goTo(1)).toBe(true); expect(r.snapshot).toMatchObject({ status: 'ready', index: 1 });
  });
});

describe('FormRecords: API calls (fix round 1)', () => {
  it('edit + leave: describe, page, update, page', async () => { const r = await opened(); r.edit('Nom', 'x'); await r.goTo(1);
    expect(api.calls).toEqual(['describe', 'page', 'update', 'page']); });
  it('new record + save: one insert', async () => { const r = await opened(); await r.newRecord(); r.edit('Nom', 'x'); await r.save();
    expect(api.calls).toEqual(['describe', 'page', 'insert']); });
  it('read-only: no write call', async () => { const r = await opened({ readOnly: true }); r.edit('Nom', 'x');
    expect(await r.save()).toBe(true); expect(await r.next()).toBe(true); expect(await r.deleteCurrent()).toBeNull(); expect(await r.newRecord()).toBe(false);
    expect(api.calls).toEqual(['describe', 'page']); });
  it('refused: no further write call', async () => { const r = await opened(); api.rejectNext(new Error('bc:readOnly')); r.edit('Nom', 'x'); await r.save();
    expect(await r.save()).toBe(false); expect(await r.next()).toBe(false); expect(await r.deleteCurrent()).toBeNull();
    expect(api.calls).toEqual(['describe', 'page', 'update']); });
  it('a query source: one save by output column, a computed column keeps its value, no table describe', async () => {
    const r = await opened({ ref: { kind: 'query', name: 'Q' }, info: totaux(), rows: queryRows() });
    r.edit('Client', 'X'); expect(await r.save()).toBe(true);
    expect(api.calls).toEqual(['describe', 'page', 'save']);
    expect(api.saves).toEqual([[{ kind: 'query', name: 'Q' }, { rowid: 1, values: { Client: 'X' } }]]);
    expect(api.describes).toEqual([{ kind: 'query', name: 'Q' }]);
    expect(r.snapshot.values).toEqual(['X', 'Paris', 10]);
    r.edit('Ville', 'Lyon'); await r.save(); expect(r.snapshot.values).toEqual(['X', 'Lyon', 10]);
  });
});

describe('FormRecords: moves (fix round 2)', () => {
  /** A move that does not wait for the save in flight (no public one can): the record token is what protects the save then. */
  const priv = (r: FormRecords) => r as unknown as { place(i: number): Promise<boolean>; invalidate(): void };
  it('busy during a move or a delete: nothing is editable meanwhile', async () => {
    const r = await opened(); const gate = deferred(); const real = api.page;
    api.page = async (...a: Parameters<typeof real>) => { await gate.promise; return real(...a); };
    const m = r.requery(); await tick(); expect(r.snapshot).toMatchObject({ busy: true, editable: false });
    gate.resolve(); expect(await m).toBe(true); expect(r.snapshot).toMatchObject({ busy: false, editable: true });
    const del = deferred(); const realDelete = api.delete; api.delete = async (...a: Parameters<typeof realDelete>) => { await del.promise; return realDelete(...a); };
    const d = r.deleteCurrent(); await tick(); expect(r.snapshot).toMatchObject({ busy: true, editable: false });
    del.resolve(); await d; expect(r.snapshot).toMatchObject({ busy: false, editable: true });
  });
  it('a delete asked for one record (its token) deletes nothing once another is current, or while a move is under way', async () => {
    const r = await opened(); const asked = r.currentRecord;
    await r.goTo(1); expect(await r.deleteCurrent(asked)).toBeNull(); expect(api.deletes).toEqual([]);
    const gate = deferred(); const real = api.page;
    api.page = async (...a: Parameters<typeof real>) => { await gate.promise; return real(...a); };
    const tok = r.currentRecord; const m = r.requery(); await tick();
    expect(await r.deleteCurrent(tok)).toBeNull(); expect(api.deletes).toEqual([]);
    gate.resolve(); await m; api.page = real;
    expect(await r.deleteCurrent(r.currentRecord)).toEqual({ ok: true, count: 1 }); expect(api.deletes).toEqual([['Clients', [1]]]);
  });
  it('a failed move keeps the record token: the save in flight still lands on its record', async () => {
    const r = await opened(); const release = hold('update'); r.edit('Nom', 'x'); const s = r.save(); await tick();
    priv(r).invalidate(); failPage(0); expect(await priv(r).place(1)).toBe(false);
    release(); expect(await s).toBe(true);
    expect(r.snapshot).toMatchObject({ index: 0, values: [1, 'x', 'Paris'], pending: {}, dirty: false });
  });
  it('a write rejected after another record became current sets neither writeError nor refused', async () => {
    const r = await opened(); api.rejectNext(new Error('bc:readOnly')); const release = hold('update'); r.edit('Nom', 'x'); const s = r.save(); await tick();
    expect(await priv(r).place(1)).toBe(true); release(); expect(await s).toBe(false);
    expect(r.snapshot).toMatchObject({ index: 1, refused: false, writeError: undefined });
  });
});

describe('reload (back on the tab)', () => {
  it('reads the rows again and places the same index; nothing is saved', async () => {
    const r = await opened(); await r.goTo(1);
    api.rows.splice(1, 0, [4, 'Arnaud', 'Lille']); api.rowids.splice(1, 0, 4);   // added elsewhere
    expect(await r.reload()).toBe(true);
    expect(r.snapshot).toMatchObject({ index: 1, total: 4, values: [4, 'Arnaud', 'Lille'], dirty: false });
    expect(api.updates).toEqual([]);
  });
  it('clamps the index to the last record when rows went', async () => {
    const r = await opened(); await r.goTo(2);
    api.rows.splice(2, 1); api.rowids.splice(2, 1);
    expect(await r.reload()).toBe(true);
    expect(r.snapshot).toMatchObject({ index: 1, total: 2, isNew: false, values: [2, 'Martin', 'Lyon'] });
  });
  it('the new record stays the new record', async () => {
    const r = await opened(); await r.newRecord();
    expect(await r.reload()).toBe(true);
    expect(r.snapshot).toMatchObject({ isNew: true, index: 3, total: 3 });
  });
  it('a record being edited stays as it is, its entry kept and unsaved; the count follows', async () => {
    const r = await opened(); r.edit('Nom', 'X');
    api.rows.push([4, 'Arnaud', 'Lille']); api.rowids.push(4);
    expect(await r.reload()).toBe(true);
    expect(r.snapshot).toMatchObject({ index: 0, total: 4, pending: { Nom: 'X' }, dirty: true, values: [1, 'Dupont', 'Paris'] });
    expect(api.updates).toEqual([]);
    await r.save();
    expect(api.updates).toEqual([['Clients', 1, { Nom: 'X' }]]);
  });
});

describe('reload in the background (the refresh interval) against what the user does meanwhile', () => {
  const gated = () => { const gate = deferred(); const real = api.page; api.page = async (...a: Parameters<typeof real>) => { await gate.promise; return real(...a); }; return () => { api.page = real; gate.resolve(); }; };
  it('an entry typed while the rows are read again is taken and kept', async () => {
    const r = await opened(); const open = gated();
    const m = r.reload(); await tick();
    expect(r.snapshot).toMatchObject({ busy: false, editable: true });
    expect(r.edit('Nom', 'x')).toBe(true);
    open(); await m;
    expect(r.snapshot).toMatchObject({ index: 0, pending: { Nom: 'x' }, dirty: true, busy: false });
    expect(await r.save()).toBe(true); expect(api.updates).toEqual([['Clients', 1, { Nom: 'x' }]]);
  });
  it('the new record: an entry typed while the rows are read again is kept', async () => {
    const r = await opened(); await r.newRecord(); const open = gated();
    const m = r.reload(); await tick();
    expect(r.edit('Nom', 'x')).toBe(true);
    open(); await m;
    expect(r.snapshot).toMatchObject({ isNew: true, pending: { Nom: 'x' }, dirty: true });
  });
  it('a move the user asked for is not overtaken by a reload begun during its save', async () => {
    const r = await opened(); r.edit('Nom', 'x'); const release = hold('update');
    const g = r.next(); await tick();
    const m = r.reload(); await tick();
    release();
    expect(await g).toBe(true); await m;
    expect(r.snapshot).toMatchObject({ index: 1, dirty: false, busy: false });
  });
  it('a move asked while the rows are read again shows busy at once (its buttons wait: a second Next is not computed from the same record)', async () => {
    const r = await opened(); const open = gated();
    const m = r.reload(); await tick();
    const g = r.next(); await tick();
    expect(r.snapshot).toMatchObject({ busy: true, editable: false, index: 0 });
    open(); expect(await g).toBe(true); await m;
    expect(r.snapshot).toMatchObject({ index: 1, busy: false });
    expect(await r.next()).toBe(true); expect(r.snapshot.index).toBe(2);
  });
  it('a move asked while the rows are read again tells its listeners it is busy (the view had read the snapshot of the reload)', async () => {
    const r = await opened(); const open = gated();
    const busy: boolean[] = []; r.subscribe(() => busy.push(r.snapshot.busy));
    const m = r.reload(); await tick();
    expect(r.snapshot.busy).toBe(false);
    const g = r.newRecord(); await tick();
    expect(busy.at(-1)).toBe(true); expect(r.edit('Nom', 'x')).toBe(false);
    open(); expect(await g).toBe(true); await m;
    expect(busy.at(-1)).toBe(false); expect(r.snapshot).toMatchObject({ isNew: true, busy: false, editable: true });
  });
  it('the count stays as it was while the rows are read again (0 would turn the navigation buttons off: a click is lost)', async () => {
    const r = await opened(); const open = gated();
    const totals: number[] = []; r.subscribe(() => totals.push(r.snapshot.total));
    const m = r.reload(); await tick();
    expect(r.snapshot.total).toBe(3);
    api.rows.push([4, 'Arnaud', 'Lille']); api.rowids.push(4);
    open(); await m;
    expect(r.snapshot.total).toBe(4); expect(totals).not.toContain(0);
  });
  it('a record being edited: the count stays and more can be typed while the rows are counted again', async () => {
    const r = await opened(); await r.goTo(1); r.edit('Nom', 'x'); const open = gated();
    const totals: number[] = []; r.subscribe(() => totals.push(r.snapshot.total));
    const m = r.reload(); await tick();
    expect(r.snapshot).toMatchObject({ total: 3, editable: true, index: 1 });
    expect(r.edit('Ville', 'y')).toBe(true);
    open(); await m;
    expect(r.snapshot).toMatchObject({ total: 3, index: 1, pending: { Nom: 'x', Ville: 'y' } }); expect(totals).not.toContain(0);
  });
  it('a move the user asked for while the rows are read again wins', async () => {
    const r = await opened(); const open = gated();
    const m = r.reload(); await tick();
    const g = r.next(); await tick();
    open(); expect(await g).toBe(true); await m;
    expect(r.snapshot).toMatchObject({ index: 1, busy: false });
  });
});

describe('type-ahead (keys typed while a move asked by the user is under way)', () => {
  const results = (r: FormRecords) => { const got: { text: string; applied: boolean }[] = []; r.setTypeAheadHandler((x) => got.push(x)); return got; };
  it('nothing is taken outside a user move', async () => {
    const r = await opened(); const got = results(r);
    expect(r.typeAhead('a')).toBe(false);
    await r.requery(); expect(got).toEqual([]);
  });
  it('kept for the record reached: the new record, the next record (while the record left is saved)', async () => {
    const r = await opened(); const got = results(r); let release = hold('update'); r.edit('Nom', 'x');
    const g = r.newRecord(); await tick();
    expect(r.typeAhead('D')).toBe(true); expect(r.typeAhead('u')).toBe(true); release();
    expect(await g).toBe(true); expect(got).toEqual([{ text: 'Du', applied: true }]); expect(r.snapshot.isNew).toBe(true);
    expect(r.typeAhead('z')).toBe(false);   // over once the move ends
    await r.goTo(0); release = hold('update'); r.edit('Nom', 'y');
    const n = r.next(); await tick(); r.typeAhead('M'); release();
    expect(await n).toBe(true); expect(got[1]).toEqual({ text: 'M', applied: true }); expect(r.snapshot.index).toBe(1);
  });
  it('dropped when the move is refused, overtaken by another move, or stopped (Enter, Tab, Escape, a click)', async () => {
    const r = await opened(); const got = results(r);
    r.addLeaveHook(async () => false);
    const refused = r.goTo(1); r.typeAhead('a'); expect(await refused).toBe(false);
    expect(got).toEqual([{ text: 'a', applied: false }]);
    const r2 = await opened(); const got2 = results(r2); const release = hold('update'); r2.edit('Nom', 'x');
    const first = r2.goTo(1); await tick(); r2.typeAhead('b');
    const second = r2.goTo(2); release(); await Promise.all([first, second]);
    expect(got2).toEqual([{ text: 'b', applied: false }]); expect(r2.snapshot.index).toBe(2);
    const g = r2.next(); r2.typeAhead('c'); r2.cancelTypeAhead(); expect(r2.typeAhead('d')).toBe(false); await g;
    expect(got2).toEqual([{ text: 'b', applied: false }, { text: 'c', applied: false }]);
  });
  it('a move overtaken by a non-user move (requery) drops its keys', async () => {
    const r = await opened(); const got = results(r); const release = hold('update'); r.edit('Nom', 'x');
    const g = r.goTo(1); await tick(); r.typeAhead('e');
    const q = r.requery(); release(); await Promise.all([g, q]);
    expect(got).toEqual([{ text: 'e', applied: false }]);
  });
  it('expected by the view before the move begins: kept for it, or dropped when it never begins', async () => {
    const r = await opened(); const got = results(r);
    r.expectMove(); expect(r.typeAhead('Z')).toBe(true);
    await r.newRecord(); expect(got).toEqual([{ text: 'Z', applied: true }]);
    r.endExpected(); expect(got).toHaveLength(1);   // already handed over
    r.expectMove(); r.typeAhead('Y'); r.endExpected();
    expect(got[1]).toEqual({ text: 'Y', applied: false }); expect(r.typeAhead('X')).toBe(false);
  });
  it('at most 64 characters are kept', async () => {
    const r = await opened(); const got = results(r);
    const g = r.newRecord(); for (let i = 0; i < 70; i++) r.typeAhead('x'); await g;
    expect(got[0].text).toHaveLength(64);
  });
});

describe('record events, applied filter, find', () => {
  it('BeforeUpdate false refuses the save and keeps the entry', async () => {
    const r = await opened({ info: commandes, rows: [[1, 1, 2, 100]], events: { beforeUpdate: async () => false } });
    r.edit('Montant', '5000');
    expect(await r.save()).toBe(false); expect(api.updates).toEqual([]);
    expect(r.snapshot).toMatchObject({ dirty: true, refusedByEvent: true, index: 0 });
    expect(await r.next()).toBe(false); expect(r.snapshot.index).toBe(0);
    r.edit('Montant', '6000'); expect(r.snapshot.refusedByEvent).toBe(false);
  });
  it('BeforeUpdate false drops the errors of an earlier save: the macro has given its message, no stale refusal is shown', async () => {
    let answer = true;
    const r = await opened({ info: commandes, rows: [[1, 1, 2, 100]], events: { beforeUpdate: async () => answer } });
    api.failNext({ field: 'Montant', code: 'validation', rule: '> 0' } as WriteError);
    r.edit('Montant', '0');
    expect(await r.save()).toBe(false); expect(r.snapshot.errors).toHaveLength(1);
    answer = false; r.edit('Montant', '2000');
    expect(await r.save()).toBe(false);
    expect(r.snapshot).toMatchObject({ refusedByEvent: true, errors: [] });
  });
  it('a value set during BeforeUpdate is sent', async () => {
    let r!: FormRecords;
    r = await opened({ events: { beforeUpdate: async () => { r.edit('Ville', 'Brest', { silent: true }); return true; } } });
    r.edit('Nom', 'X'); expect(await r.save()).toBe(true);
    expect(api.updates).toEqual([['Clients', 1, { Nom: 'X', Ville: 'Brest' }]]);
  });
  it('order: before update, write, after update, after insert', async () => {
    const log: string[] = [];
    const r = await opened({ events: { beforeUpdate: async () => { log.push('beforeUpdate'); return true; }, afterUpdate: async () => { log.push('afterUpdate'); },
      afterInsert: async () => { log.push('afterInsert'); } } });
    const real = api.insert; api.insert = async (t, v) => { log.push('insert'); return real(t, v); };
    await r.newRecord(); r.edit('Nom', 'Neuf'); expect(await r.save()).toBe(true);
    expect(log).toEqual(['beforeUpdate', 'insert', 'afterUpdate', 'afterInsert']);
    log.length = 0; r.edit('Nom', 'Autre'); expect(await r.save()).toBe(true);
    expect(log).toEqual(['beforeUpdate', 'afterUpdate']);
  });
  it('BeforeInsert on the first change of the new record; false undoes it', async () => {
    let n = 0; let answer = true;
    const r = await opened({ events: { beforeInsert: async () => { n++; return answer; } } });
    r.edit('Nom', 'x'); await tick(); expect(n).toBe(0);   // an existing record
    r.undoRecord(); await r.newRecord();
    r.edit('Nom', 'a'); r.edit('Nom', 'ab'); await tick(); expect(n).toBe(1); expect(r.snapshot.dirty).toBe(true);
    r.undoRecord(); answer = false;
    r.edit('Nom', 'b'); await tick(); expect(n).toBe(2); expect(r.snapshot.dirty).toBe(false);
    r.edit('Nom', 'c', { silent: true }); await tick(); expect(n).toBe(2); expect(r.snapshot.dirty).toBe(true);
  });
  it('On Dirty on the first change of a record; false undoes it; set by code: none; a new record with Before Insert: that one alone', async () => {
    let n = 0, inserts = 0; let answer = true;
    let r = await opened({ events: { dirty: async () => { n++; return answer; } } });
    r.edit('Nom', 'a'); r.edit('Nom', 'ab'); await tick(); expect(n).toBe(1); expect(r.snapshot.dirty).toBe(true);
    r.undoRecord(); r.edit('Nom', 'c', { silent: true }); await tick(); expect(n).toBe(1);   // set by code: no On Dirty (measured in Access)
    r.edit('Nom', 'cd'); await tick(); expect(n).toBe(1);                                     // the record is dirty already
    r.undoRecord(); answer = false;
    r.edit('Nom', 'b'); await tick(); expect(n).toBe(2); expect(r.snapshot.dirty).toBe(false);
    answer = true; await r.newRecord(); r.edit('Nom', 'n'); await tick(); expect(n).toBe(3);   // a new record of a form without Before Insert
    r = await opened({ events: { dirty: async () => { n++; return true; }, beforeInsert: async () => { inserts++; return true; } } });
    await r.newRecord(); r.edit('Nom', 'n'); await tick(); expect([n, inserts]).toEqual([3, 1]);   // Before Insert brings the form's On Dirty with it
  });
  it('BeforeInsert cancelled while a save is asked: refused meanwhile, nothing is inserted', async () => {
    const gate = deferred<boolean>();
    const r = await opened({ events: { beforeInsert: () => gate.promise } });
    await r.newRecord(); r.edit('Nom', 'a');
    await expect(r.save()).rejects.toThrow('bc:saveDuringEvent');   // BeforeInsert is being awaited
    gate.resolve(false); await tick();
    expect(await r.save()).toBe(true); expect(api.inserts).toEqual([]); expect(r.snapshot.dirty).toBe(false);
  });
  it('current after open, moves and delete', async () => {
    let n = 0;
    const r = await opened({ events: { current: () => { n++; } } });
    expect(n).toBe(1); await r.next(); expect(n).toBe(2);
    await r.deleteCurrent(); expect(n).toBe(3);
    await r.goTo(r.snapshot.index); expect(n).toBe(4); await r.goTo(99); expect(n).toBe(4);
  });
  it('applied filter is ANDed with the opening where', async () => {
    const r = await opened({ where: '[Ville] = "Lyon"' });
    expect(await r.setAppliedFilter('[Nom] Like "M*"')).toBe(true);
    expect(api.lastPage.where).toBe('([Ville] = "Lyon") And ([Nom] Like "M*")'); expect(r.snapshot.appliedFilter).toBe('[Nom] Like "M*"');
    await r.setAppliedFilter(null); expect(api.lastPage.where).toBe('[Ville] = "Lyon"'); expect(r.snapshot.appliedFilter).toBeNull();
    const s = await opened(); await s.setAppliedFilter('[Nom] Like "M*"'); expect(api.lastPage.where).toBe('[Nom] Like "M*"');
    await s.setAppliedFilter(null); expect(api.lastPage.where).toBeUndefined();
  });
  it('the applied filter saves first; refused, it is not applied', async () => {
    const r = await opened({ events: { beforeUpdate: async () => false } });
    r.edit('Nom', 'x'); expect(await r.setAppliedFilter('[Nom] = "x"')).toBe(false); expect(r.snapshot.appliedFilter).toBeNull();
  });
  it('find wraps around in the form\'s order', async () => {
    const r = await opened({ rows: [[1, 'A', ''], [2, 'B', ''], [3, 'C', ''], [4, 'D', ''], [5, 'E', '']] });
    const isB = (row: SqlValue[]) => row[1] === 'B';
    expect(await r.find(isB, { from: 3, dir: 'all' })).toBe(1);
    expect(await r.find(isB, { from: 3, dir: 'down' })).toBeNull();
    expect(await r.find(isB, { from: 3, dir: 'up' })).toBe(1);
    expect(await r.find(isB, { from: 1, dir: 'up' })).toBeNull();
    expect(await r.find(isB, { from: 1, dir: 'all' })).toBe(1);
    expect(await r.find((row) => row[1] === 'Z', { from: 0, dir: 'all' })).toBeNull();
  });
  it('After events run once the save is over: a requery or a move in them goes through', async () => {
    let r!: FormRecords;
    r = await opened({ events: { afterInsert: async () => { expect(await r.requery()).toBe(true); } } });
    await r.newRecord(); r.edit('Nom', 'Neuf'); expect(await r.save()).toBe(true);
    expect(r.snapshot).toMatchObject({ index: 0, isNew: false, total: 4 });
    let u!: FormRecords;
    u = await opened({ events: { afterUpdate: async () => { expect(await u.next()).toBe(true); } } });
    u.edit('Nom', 'X'); expect(await u.save()).toBe(true); expect(u.snapshot.index).toBe(1);
  });
  it('a failing After event leaves the save done', async () => {
    const r = await opened({ events: { afterUpdate: async () => { throw new Error('macro'); } } });
    r.edit('Nom', 'X'); expect(await r.save()).toBe(true); expect(r.snapshot.dirty).toBe(false);
  });
  it('After events are skipped when another record became current meanwhile', async () => {
    let n = 0;
    const r = await opened({ events: { afterUpdate: async () => { n++; } } });
    const release = hold('update'); r.edit('Nom', 'X');
    const s = r.save(); await tick(); expect(await (r as unknown as { place(i: number): Promise<boolean> }).place(1)).toBe(true); release(); expect(await s).toBe(true);
    expect(n).toBe(0);
  });
  it('a save, move, requery or delete inside a Before event rejects bc:saveDuringEvent', async () => {
    let r!: FormRecords; const inner: unknown[] = [];
    let answer = true;
    const tryAll = async () => {
      expect(r.inBeforeEvent).toBe(true);
      for (const f of [() => r.save(), () => r.goTo(1), () => r.requery(), () => r.deleteCurrent()])
        inner.push(await f().then(() => 'resolved', (e: unknown) => String(e)));
      return answer;
    };
    r = await opened({ events: { beforeUpdate: tryAll, beforeInsert: tryAll } });
    r.edit('Nom', 'X'); expect(await r.save()).toBe(true); expect(api.updates).toHaveLength(1);
    expect(inner).toEqual(Array(4).fill('Error: bc:saveDuringEvent')); expect(r.inBeforeEvent).toBe(false);
    answer = false; r.edit('Nom', 'Y'); expect(await r.save()).toBe(false); expect(r.snapshot.refusedByEvent).toBe(true);
    r.undoRecord(); inner.length = 0; answer = true; await r.newRecord();
    r.edit('Nom', 'Z'); await tick(); expect(r.inBeforeEvent).toBe(false);
    expect(inner).toEqual(Array(4).fill('Error: bc:saveDuringEvent'));   // from BeforeInsert
    expect(await r.save()).toBe(true); expect(api.inserts).toHaveLength(1);
  });
});

describe('a form bound to a join query (B4)', () => {
  const QV: RecordSourceRef = { kind: 'query', name: 'QV' };
  const valueOf = (r: FormRecords, name: string): SqlValue | undefined => r.snapshot.values[QV_INFO.fields.findIndex((f) => f.name === name)];
  const settled = async (_r: FormRecords): Promise<void> => { for (let i = 0; i < 3; i++) await tick(); };
  const onQV = (o: Partial<FormRecordOptions> = {}) => opened({ ref: QV, info: QV_INFO, rows: QV_ROWS(), ...o });

  it('typing a client number shows its name before the save', async () => {
    const r = await onQV(); await r.newRecord();
    r.edit('Client', 2); await settled(r);
    expect(valueOf(r, 'Nom')).toBe('Martin'); expect(valueOf(r, 'Clients.N°')).toBe(2); expect(r.snapshot.pending).toEqual({ Client: 2 });
    expect(api.looks).toEqual([{ Client: 2 }]); expect(api.saves).toEqual([]); // nothing written by a lookup
    r.undoRecord(); expect(valueOf(r, 'Nom')).toBeNull(); expect(r.snapshot.dirty).toBe(false);
  });
  it('a lookup drops pending "one" edits (R4)', async () => {
    const r = await onQV();
    r.edit('Nom', 'x'); r.edit('Client', 3); await settled(r);
    expect(r.snapshot.pending).toEqual({ Client: 3 }); expect(valueOf(r, 'Nom')).toBe('Durand');
  });
  it('a link edit sends only that link; a column that links nothing looks nothing up', async () => {
    const r = await onQV();
    r.edit('Montant', 5); r.edit('Nom', 'y'); await settled(r); expect(api.looks).toEqual([]);
    r.edit('Client', 4); await settled(r); expect(api.looks).toEqual([{ Client: 4 }]);
  });
  it('save goes through sources.save with the key rowid', async () => {
    const r = await onQV(); await r.goTo(2);
    r.edit('Nom', 'Martin SA'); expect(await r.save()).toBe(true);
    expect(api.saves).toEqual([[QV, { rowid: 3, values: { Nom: 'Martin SA' } }]]); expect(api.updates).toEqual([]);
    expect(r.snapshot).toMatchObject({ dirty: false, values: [3, 2, 2, 'Martin SA', 0.2] });
    api.calls.length = 0; await r.goTo(4); expect(api.calls).toEqual(['page']); // the cache was invalidated (R6): record 5 is read again
  });
  it('a new record is saved with a null rowid', async () => {
    const r = await onQV(); await r.newRecord();
    r.edit('Client', 2); r.edit('Montant', 12.5); await settled(r); expect(await r.save()).toBe(true);
    expect(api.saves).toEqual([[QV, { rowid: null, values: { Client: 2, Montant: 12.5 } }]]);
    expect(r.snapshot).toMatchObject({ isNew: false, total: 6, dirty: false, values: [null, 2, 2, 'Martin', 12.5] }); // as read back
  });
  it('errors come back on the form\'s fields', async () => {
    const r = await onQV();
    api.failNext({ field: 'Nom', code: 'required', table: 'Clients' }); r.edit('Nom', ''); expect(await r.save()).toBe(false);
    expect(r.snapshot.errors).toEqual([{ field: 'Nom', code: 'required', table: 'Clients' }]); expect(r.snapshot.dirty).toBe(true);
  });
  it('a save waits for the lookup in flight: the stale one-side edit is not sent', async () => {
    const r = await onQV();
    const go = hold('autoLookup');
    r.edit('Nom', 'x'); r.edit('Client', 3);
    const saved = r.save(); await tick(); expect(api.saves).toEqual([]);
    go(); expect(await saved).toBe(true);
    expect(api.saves).toEqual([[QV, { rowid: 1, values: { Client: 3 } }]]); expect(valueOf(r, 'Nom')).toBe('Durand');
  });
  it('the latest lookup wins; an edit typed during a lookup is kept', async () => {
    const r = await onQV();
    const go = hold('autoLookup');
    r.edit('Client', 2); r.edit('Client', 3); await settled(r); expect(valueOf(r, 'Nom')).toBe('Durand');
    go(); await settled(r); expect(valueOf(r, 'Nom')).toBe('Durand'); // the earlier answer (Martin) changes nothing
    const go2 = hold('autoLookup');
    r.edit('Client', 2); r.edit('Nom', 'y'); go2(); await settled(r);
    expect(r.snapshot.pending).toEqual({ Client: 2, Nom: 'y' }); expect(valueOf(r, 'Nom')).toBe('Martin');
  });
  it('a link given back (undoField) shows its own parent again', async () => {
    const r = await onQV();
    r.edit('Client', 3); await settled(r); expect(valueOf(r, 'Nom')).toBe('Durand');
    r.undoField('Client'); await settled(r);
    expect(valueOf(r, 'Nom')).toBe('Dupont'); expect(api.looks).toEqual([{ Client: 3 }, { Client: 1 }]); expect(r.snapshot.dirty).toBe(false);
  });
  it("a link set by BeforeUpdate (SetValue) is looked up before the values are sent: the old parent's edit is not written (R4)", async () => {
    let r!: FormRecords;
    r = await onQV({ events: { beforeUpdate: async () => { r.edit('Client', 3, { silent: true }); return true; } } });
    r.edit('Nom', 'x');
    const go = hold('autoLookup');
    const saved = r.save(); await settled(r); expect(api.saves).toEqual([]); // waits for the lookup BeforeUpdate started
    go(); expect(await saved).toBe(true);
    expect(api.saves).toEqual([[QV, { rowid: 1, values: { Client: 3 } }]]);
  });
  it('a failed lookup stops the save: nothing written, the error shown; a lookup that succeeds lets it go', async () => {
    const r = await onQV();
    api.autoLookup = async () => { throw new Error('bc:hostCrashed'); };
    r.edit('Nom', 'x'); r.edit('Client', 3); await settled(r);
    expect(r.snapshot.writeError).toBeUndefined(); // a read: no message until a save needs it
    expect(await r.save()).toBe(false); expect(api.saves).toEqual([]);
    expect(String(r.snapshot.writeError)).toContain('bc:hostCrashed'); expect(r.snapshot).toMatchObject({ refused: false, pending: { Nom: 'x', Client: 3 } });
    const first = r.snapshot.writeError;
    expect(await r.save()).toBe(false); expect(r.snapshot.writeError).not.toBe(first); // shown again
    api.autoLookup = async (_ref, v) => api.lookup(v);
    r.edit('Client', 3); await settled(r);
    expect(await r.save()).toBe(true); expect(api.saves).toEqual([[QV, { rowid: 1, values: { Client: 3 } }]]);
  });
  describe('two links (final review M1): one lookup per link', () => {
    // Commandes ⋈ Clients (by Client) ⋈ Employés (by Employé)
    const QE_INFO: SourceInfo = {
      fields: [sfo('Commandes.N°', 'autoNumber', 'Commandes', 'N°'), sfo('Client', 'number', 'Commandes', 'Client'), sfo('Nom', 'shortText', 'Clients', 'Nom'),
        sfo('Employé', 'number', 'Commandes', 'Employé'), sfo('Prénom', 'shortText', 'Employés', 'Prénom')],
      updatable: true, keyTable: 'Commandes', parameters: [],
      tables: [{ table: 'Commandes', role: 'key', readOnly: [], lookupBy: [] }, { table: 'Clients', role: 'one', readOnly: [], lookupBy: ['Client'] },
        { table: 'Employés', role: 'one', readOnly: [], lookupBy: ['Employé'] }],
    };
    const onQE = async () => {
      api.lookup = (v) => (Object.hasOwn(v, 'Client') ? { Nom: NOMS[Number(v.Client)] ?? null } : { Prénom: v.Employé === 2 ? 'Léa' : null });
      return opened({ ref: QV, info: QE_INFO, rows: [[1, 1, 'Dupont', 1, 'Paul']] });
    };
    const shown = (r: FormRecords, name: string) => r.snapshot.values[QE_INFO.fields.findIndex((f) => f.name === name)];
    it("a lookup of the other link does not make this one's answer stale", async () => {
      const r = await onQE();
      const go = hold('autoLookup');
      r.edit('Nom', 'x'); r.edit('Client', 3); r.edit('Employé', 2); await settled(r);
      go(); await settled(r);
      expect(shown(r, 'Nom')).toBe('Durand'); expect(shown(r, 'Prénom')).toBe('Léa');
      expect(await r.save()).toBe(true); expect(api.saves).toEqual([[QV, { rowid: 1, values: { Client: 3, Employé: 2 } }]]);
    });
    it("a lookup of the other link that succeeds does not lift this one's failure", async () => {
      const r = await onQE();
      api.autoLookup = async (_ref, v) => { if (Object.hasOwn(v, 'Client')) throw new Error('bc:hostCrashed'); return api.lookup(v); };
      r.edit('Nom', 'x'); r.edit('Client', 3); await settled(r);
      r.edit('Employé', 2); await settled(r);
      expect(await r.save()).toBe(false); expect(api.saves).toEqual([]); expect(String(r.snapshot.writeError)).toContain('bc:hostCrashed');
    });
  });
  it('a lookup answered after a move changes nothing', async () => {
    const r = await onQV();
    const go = hold('autoLookup');
    r.edit('Client', 3); r.undoRecord(); expect(await r.goTo(1)).toBe(true);
    go(); await settled(r); expect(r.snapshot.values).toEqual(QV_ROWS()[1]);
  });
  it('a row without its key record is read-only (R5)', async () => {
    const r = await opened({ ref: QV, info: QV_INFO, rows: QV_ROWS(), rowids: [null, 2, 3, 4, 5] });
    expect(r.snapshot).toMatchObject({ editable: false, canDelete: false }); expect(r.edit('Nom', 'x')).toBe(false);
  });
  it('B2 events around a join save: BeforeUpdate refuses, then After Update after the save', async () => {
    const seen: string[] = [];
    let ok = false;
    const r = await onQV({ events: { beforeUpdate: async () => { seen.push('before'); return ok; }, afterUpdate: async () => { seen.push(`after ${api.saves.length}`); } } });
    r.edit('Montant', 7); expect(await r.save()).toBe(false); expect(api.saves).toEqual([]); expect(r.snapshot.refusedByEvent).toBe(true);
    ok = true; expect(await r.save()).toBe(true); expect(seen).toEqual(['before', 'before', 'after 1']);
  });
});

describe('FormRecords, multiple values', () => {
  const SPEC = { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' };
  const CHILD = infoOf('Clients_Couleurs', [sf('N°', 'number'), sf('Couleurs', 'shortText')]);
  let vals: [number, string][];
  let childInserts: Record<string, CellInput>[];
  let childRefuse: boolean | string;   // a string: only that value is refused
  const settled = async (_r: FormRecords): Promise<void> => { for (let i = 0; i < 6; i++) await tick(); };
  /** The values table answers the form's api: the form's own calls go on as before. */
  function withValues(): void {
    api.tables.Clients_Couleurs = CHILD;
    vals = [[1, 'b'], [1, 'd'], [2, 'z']];
    childInserts = []; childRefuse = false;
    const page = api.page, insert = api.insert, del = api.delete;
    api.page = async (ref, req) => {
      if (ref.kind !== 'table' || ref.name !== 'Clients_Couleurs') return page(ref, req);
      api.calls.push('values:page');
      const wanted = (req.byKey?.keys ?? []).map((k) => Number(k[0]));
      const at = vals.flatMap((v, i) => (wanted.includes(v[0]) ? [i] : []));
      return { rows: at.map((i) => [vals[i]![0], vals[i]![1]]), rowids: at.map((i) => i + 1), total: at.length };
    };
    api.insert = async (table, values) => {
      if (table !== 'Clients_Couleurs') { const r = await insert(table, values); return r.ok ? { ...r, values: [77, ...r.values.slice(1)] } : r; }   // the new record's AutoNumber
      if (childRefuse === true || childRefuse === String(values.Couleurs)) return { ok: false, errors: [{ field: 'Couleurs', code: 'validationRule' as never }] };
      childInserts.push(values); vals.push([Number(values['N°']), String(values.Couleurs)]);
      return { ok: true, rowid: vals.length, values: [] };
    };
    api.delete = async (table, rowids) => {
      if (table !== 'Clients_Couleurs') return del(table, rowids);
      for (const id of [...rowids].sort((a, b) => Number(b) - Number(a))) vals.splice(Number(id) - 1, 1);
      return { ok: true, count: rowids.length };
    };
  }
  const open = async (o: Partial<FormRecordOptions> = {}): Promise<FormRecords> => {
    withValues();
    const r = await opened(o);
    r.setMulti({ Couleurs: SPEC });
    await settled(r);
    return r;
  };
  const held = (r: FormRecords) => r.snapshot.multi.Couleurs;

  it('reads the values of the current record, and those of the rows of a page in the same call', async () => {
    const r = await open();
    expect(held(r)).toEqual({ held: ['b', 'd'] });
    expect(api.calls.filter((c) => c === 'values:page')).toHaveLength(1);
    expect(r.multiOf('Couleurs', r.row(1)!)).toEqual(['z']);
    expect(r.multiOf('Couleurs', r.row(2)!)).toEqual([]);
  });

  it('a change is an edit of the record: dirty, undone by Escape, written with the record', async () => {
    const r = await open();
    expect(r.editMulti('Couleurs', ['d', 'e'])).toBe(true);
    expect(r.snapshot.dirty).toBe(true);
    expect(held(r)).toEqual({ held: ['b', 'd'], pending: ['d', 'e'] });
    r.undoRecord();
    expect(r.snapshot.dirty).toBe(false);
    expect(held(r)).toEqual({ held: ['b', 'd'] });
    r.editMulti('Couleurs', ['d', 'e']);
    expect(await r.save()).toBe(true);
    expect(api.updates).toEqual([]);   // no field of the record changed: nothing to write there
    expect(vals.filter((v) => v[0] === 1).map((v) => v[1])).toEqual(['d', 'e']);
    expect(held(r)).toEqual({ held: ['d', 'e'] });
    expect(r.snapshot.dirty).toBe(false);
  });

  it('moving to another record saves them; the record shows them again when it comes back', async () => {
    const r = await open();
    r.editMulti('Couleurs', ['b']);
    expect(await r.next()).toBe(true);
    expect(vals.filter((v) => v[0] === 1).map((v) => v[1])).toEqual(['b']);
    expect(await r.previous()).toBe(true);
    expect(held(r)).toEqual({ held: ['b'] });
  });

  it('a new record gets its key first, then its values', async () => {
    const r = await open();
    await r.newRecord();
    expect(held(r)).toEqual({ held: [] });
    r.editMulti('Couleurs', ['x', 'y']);
    r.edit('Nom', 'Neuf');
    expect(await r.save()).toBe(true);
    expect(api.inserts).toHaveLength(1);
    expect(childInserts).toEqual([{ 'N°': 77, Couleurs: 'x' }, { 'N°': 77, Couleurs: 'y' }]);
    expect(held(r)).toEqual({ held: ['x', 'y'] });
  });

  it('a record refused by a rule writes none of its values, and what was ticked stays pending', async () => {
    const r = await open();
    r.edit('Nom', 'x'); r.editMulti('Couleurs', ['e']);
    api.failNext({ field: 'Nom', code: 'required' as never });
    expect(await r.save()).toBe(false);
    expect(vals.filter((v) => v[0] === 1).map((v) => v[1])).toEqual(['b', 'd']);
    expect(held(r)).toEqual({ held: ['b', 'd'], pending: ['e'] });
  });

  it('a value the table refuses leaves the record saved, the values pending and the reason shown', async () => {
    const r = await open();
    r.edit('Nom', 'Nouveau'); r.editMulti('Couleurs', ['b', 'd', 'k']);
    childRefuse = true;
    expect(await r.save()).toBe(false);
    expect(api.updates).toHaveLength(1);
    expect(r.snapshot.errors).toEqual([{ field: 'Couleurs', code: 'validationRule', table: 'Clients_Couleurs' }]);
    expect(held(r)?.pending).toEqual(['b', 'd', 'k']);
    expect(r.snapshot.dirty).toBe(true);
    childRefuse = false;
    expect(await r.save()).toBe(true);
    expect(held(r)).toEqual({ held: ['b', 'd', 'k'] });
  });

  it('a value refused after others were written: what is stored is read again, only the rest stays pending, Escape shows what is stored, After Update runs', async () => {
    const afterUpdate = vi.fn(async () => undefined);
    const r = await open({ events: { afterUpdate } });
    r.edit('Nom', 'Nouveau'); r.editMulti('Couleurs', ['b', 'd', 'x', 'y']);
    childRefuse = 'y';
    expect(await r.save()).toBe(false);
    expect(vals.filter((v) => v[0] === 1).map((v) => v[1])).toEqual(['b', 'd', 'x']);
    expect(held(r)).toEqual({ held: ['b', 'd', 'x'], pending: ['b', 'd', 'x', 'y'] });
    expect(r.snapshot.errors).toEqual([{ field: 'Couleurs', code: 'validationRule', table: 'Clients_Couleurs' }]);
    expect(afterUpdate).toHaveBeenCalledTimes(1);   // the record itself was saved
    r.undoRecord();
    expect(held(r)).toEqual({ held: ['b', 'd', 'x'] });
    expect(r.snapshot.dirty).toBe(false);
  });

  it('a new record starts with the default of the values ticked, is not dirty for it, and writes it with the record', async () => {
    withValues();
    api.tables.Clients_Couleurs = infoOf('Clients_Couleurs', [sf('N°', 'number'), sf('Couleurs', 'shortText', { defaultValue: '"c"' })]);
    const r = await opened({});
    r.setMulti({ Couleurs: SPEC });
    await settled(r);
    await r.newRecord();
    await settled(r);
    expect(held(r)).toEqual({ held: ['c'] });
    expect(r.snapshot.dirty).toBe(false);
    r.edit('Nom', 'Neuf');
    expect(await r.save()).toBe(true);
    expect(childInserts).toEqual([{ 'N°': 77, Couleurs: 'c' }]);
    expect(held(r)).toEqual({ held: ['c'] });
    // typing over the default replaces it (the fake gives every new record the key 77: the first one's value goes)
    vals.splice(vals.findIndex((v) => v[0] === 77), 1);
    await r.newRecord();
    await settled(r);
    r.editMulti('Couleurs', ['a']);
    r.edit('Nom', 'Autre');
    await r.save();
    expect(childInserts.slice(1)).toEqual([{ 'N°': 77, Couleurs: 'a' }]);   // not the default as well
  });

  it('only what this user changed is written: a value another user added meanwhile stays', async () => {
    const r = await open();
    r.editMulti('Couleurs', ['b', 'x']);   // d removed, x added
    vals.push([1, 'other']);               // someone else
    expect(await r.save()).toBe(true);
    expect(vals.filter((v) => v[0] === 1).map((v) => v[1]).sort()).toEqual(['b', 'other', 'x']);
  });

  it('a form that cannot be edited takes no change', async () => {
    const r = await open({ allowEdits: false });
    expect(r.editMulti('Couleurs', ['x'])).toBe(false);
    expect(held(r)).toEqual({ held: ['b', 'd'] });
  });

  it('the first change raises Before Insert or On Dirty like any other', async () => {
    const dirty = vi.fn(async () => true);
    const r = await open({ events: { dirty } });
    r.editMulti('Couleurs', ['x']);
    await settled(r);
    expect(dirty).toHaveBeenCalledTimes(1);
  });
});
