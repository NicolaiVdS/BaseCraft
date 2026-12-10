import { describe, expect, it, vi } from 'vitest';
import type { ControlDef } from '../../shared/design/model';
import { defaultProps, type LookupProps } from '../../shared/field-types';
import type { SourceInfo } from '../../shared/record-source';
import { loadRowSource } from './row-source';
import { inheritedList } from './inherit-list';

const field = (name: string, lookup: LookupProps | undefined, origin?: { table: string; field: string }) => ({ name, type: 'shortText' as const, props: { ...defaultProps('shortText'), ...(lookup ? { lookup } : {}) }, ...(origin ? { origin } : {}) });
const info = (...fields: ReturnType<typeof field>[]): SourceInfo => ({ fields, updatable: true, keyTable: 'T', parameters: [] });
const combo = (props: Record<string, unknown>): ControlDef => ({ kind: 'comboBox', name: 'C', left: 0, top: 0, width: 100, height: 20, props });
const own = { ControlSource: 'Statut', RowSourceType: 'valueList', RowSource: 'x;y' };
const list: LookupProps = { kind: 'values', values: ['new', 'old'], limitToList: true, allowValueListEdits: true };
const never = () => Promise.reject(new Error('not described'));

describe('a control that inherits its list', () => {
  it('shows the bound field\'s items, and says which table and field Edit List Items changes (a query column: its origin; a table source: the table)', async () => {
    const i = info(field('Statut', list, { table: 'Etats', field: 'St' }));
    expect(await inheritedList(combo({ ...own, InheritValueList: true }), i, { kind: 'query', name: 'Q' }, never)).toEqual({ rowSource: 'new;old', edit: { table: 'Etats', field: 'St', allowed: true } });
    expect(await inheritedList(combo({ ...own, InheritValueList: true }), info(field('Statut', list)), { kind: 'table', name: 'Etats' }, never)).toEqual({ rowSource: 'new;old', edit: { table: 'Etats', field: 'Statut', allowed: true } });
    expect((await inheritedList(combo({ ...own, InheritValueList: true }), info(field('Statut', { ...list, allowValueListEdits: false })), { kind: 'table', name: 'Etats' }, never))!.edit!.allowed).toBe(false);
    expect((await inheritedList(combo({ ...own, InheritValueList: true }), i, { kind: 'sql', sql: 'select 1' } as never, never))!.edit).toEqual({ table: 'Etats', field: 'St', allowed: true });
    expect((await inheritedList(combo({ ...own, InheritValueList: true }), info(field('Statut', list)), { kind: 'query', name: 'Q' }, never))!.edit).toBeNull();   // no origin: nothing to change
  });

  it('a multivalued control follows the value field of its table of values', async () => {
    const describe = vi.fn(async () => info(field('Couleurs', list)));
    const c = combo({ MultiValues: { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' }, RowSourceType: 'valueList', RowSource: 'a', InheritValueList: true });
    expect(await inheritedList(c, null, null, describe)).toEqual({ rowSource: 'new;old', edit: { table: 'Clients_Couleurs', field: 'Couleurs', allowed: true } });
    expect(describe).toHaveBeenCalledWith({ kind: 'table', name: 'Clients_Couleurs' });
  });

  it('keeps its own list without the property, with No, on a field with no list of values, and when the source cannot be described', async () => {
    const i = info(field('Statut', list, { table: 'Etats', field: 'St' }));
    expect(await inheritedList(combo(own), i, null, never)).toBeNull();   // a form saved before the property: its list is not touched
    expect(await inheritedList(combo({ ...own, InheritValueList: false }), i, null, never)).toBeNull();
    expect(await inheritedList(combo({ ...own, InheritValueList: true }), info(field('Statut', undefined)), null, never)).toBeNull();
    expect(await inheritedList(combo({ ...own, InheritValueList: true }), info(field('Statut', { kind: 'table', table: 'T', limitToList: true })), null, never)).toBeNull();
    expect(await inheritedList(combo({ MultiValues: { table: 'Gone', keys: [{ parent: 'a', child: 'b' }], value: 'v' }, RowSourceType: 'valueList', RowSource: 'a', InheritValueList: true }), null, null, never)).toBeNull();
  });

  it('a form as saved before this version (no property) reads exactly the list it always read', async () => {
    const c = combo(own);
    const read = async (x: ControlDef) => (await loadRowSource(x, null, { describe: never as never, page: never as never }, { locale: 'en-US', lang: 'en', tables: [], queries: [] })).data.rows.map((r) => r.display[0]);
    expect(await read(c)).toEqual(['x', 'y']);
    const inh = await inheritedList(c, info(field('Statut', list)), null, never);
    expect(inh).toBeNull();   // nothing replaces the Row Source
  });
});
