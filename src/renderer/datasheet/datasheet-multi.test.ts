import { describe, expect, it, vi } from 'vitest';
import { GridCellKind } from '@glideapps/glide-data-grid';
import type { RowPage } from '../../shared/api';
import type { SqlValue } from '../../shared/coerce';
import { f } from '../../shared/test-fixtures';
import { MultiStore } from '../form/multi-store';
import { attachMulti, decodeHeld, defaultOrder, encodeHeld, multiCell, virtualField, writeMulti, type SheetMulti } from './datasheet-multi';

const m: SheetMulti = { name: 'Couleurs', col: 2, after: 'Nom', spec: { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' },
  rows: [{ value: 'a', label: 'Aqua' }, { value: 'b', label: 'Bleu' }, { value: 'c', label: 'Chou' }, { value: 'd', label: 'Dune' }], defaults: [], editable: true };
const fields = [f('N°', 'autoNumber'), f('Nom', 'shortText'), f('Couleurs', 'shortText')];
const page = (n: number): RowPage => ({ rows: Array.from({ length: n }, (_, i) => ({ rowid: i + 1, values: [i + 1, `C${i + 1}`] })) });

/** A table of values: [key, value] rows, read by the criterion the store sends (the keys listed). */
function fakeApi(rows: [number, string][]) {
  const page = vi.fn(async (_ref: unknown, req: { byKey?: { keys: unknown[][] } }) => {
    const wanted = (req.byKey?.keys ?? []).map((k) => Number(k[0]));
    const at = rows.flatMap((r, i) => (wanted.includes(r[0]) ? [i] : []));
    return { rows: at.map((i) => [rows[i]![0], rows[i]![1]] as SqlValue[]), rowids: at.map((i) => i + 1), total: at.length };
  });
  const describe = vi.fn(async () => ({ fields: [{ name: 'N°', type: 'number' }, { name: 'Couleurs', type: 'shortText' }] }));
  const insert = vi.fn(async (_t: string, v: Record<string, SqlValue>) => { rows.push([Number(v['N°']), String(v.Couleurs)]); return { ok: true as const, rowid: rows.length, values: [] }; });
  const del = vi.fn(async (_t: string, ids: unknown[]) => { for (const id of [...ids as number[]].sort((a, b) => b - a)) rows.splice(id - 1, 1); return { ok: true as const, count: ids.length }; });
  return { api: { describe, page, insert, delete: del } as never, page, insert };
}

describe('datasheet multi columns', () => {
  it('reads the values of a page in one request per column, and appends them after the real fields as encoded lists', async () => {
    const { api, page: read } = fakeApi([[1, 'b'], [1, 'd'], [3, 'a']]);
    const got = await attachMulti(new MultiStore(api), [m], fields, page(200));
    expect(read).toHaveBeenCalledTimes(1);
    expect(got.rows[0]!.values).toEqual([1, 'C1', encodeHeld(['b', 'd'])]);
    expect(got.rows[1]!.values[2]).toBe(encodeHeld([]));
    expect(got.rows[2]!.values[2]).toBe(encodeHeld(['a']));
  });
  it('a table without such a column is returned untouched, no request', async () => {
    const { api, page: read } = fakeApi([]);
    const p = page(3);
    expect(await attachMulti(new MultiStore(api), [], fields, p)).toBe(p);
    expect(read).not.toHaveBeenCalled();
  });
  it('a column that cannot be read leaves null in its cells: shown empty and locked', async () => {
    const { api } = fakeApi([]);
    (api as { page: unknown }).page = async () => { throw new Error('bc:notFound'); };
    const got = await attachMulti(new MultiStore(api), [m], fields, page(2));
    expect(got.rows[0]!.values[2]).toBeNull();
    const c = multiCell(m, null, false);
    expect(c).toMatchObject({ kind: GridCellKind.Text, displayData: '', readonly: true, allowOverlay: false, held: null });
  });
  it('on a read-only datasheet the list still opens (read-only, as in a form); a column that could not be read does not', () => {
    expect(multiCell(m, encodeHeld(['b']), true)).toMatchObject({ allowOverlay: true, readonly: true, displayData: 'Bleu' });
    expect(multiCell(m, encodeHeld(['b']), false)).toMatchObject({ allowOverlay: true, readonly: false });
    expect(multiCell(m, null, true)).toMatchObject({ allowOverlay: false, readonly: true });
  });
  it('the cell shows the labels in the order of the list; a value that left the list is still shown, and copied', () => {
    const c = multiCell(m, encodeHeld(['d', 'b', 'z']), false);
    expect(c).toMatchObject({ displayData: 'Bleu; Dune; z', copyData: 'Bleu; Dune; z', readonly: false, allowOverlay: true });
  });
  it('a text that is not an encoded list is no edit (a paste is refused, not guessed)', () => {
    expect(decodeHeld('b; d')).toBeNull();
    expect(decodeHeld(undefined)).toBeNull();
    expect(decodeHeld('{"a":1}')).toBeNull();
    expect(decodeHeld(encodeHeld(['b', 3]))).toEqual(['b', 3]);
  });
  it('writes only what changed, by the record key, and gives the values now held', async () => {
    const rows: [number, string][] = [[1, 'b'], [1, 'd']];
    const { api, insert } = fakeApi(rows);
    const r = await writeMulti(new MultiStore(api), m, [1], ['b', 'd'], ['d', 'a']);
    expect(r).toEqual({ ok: true, held: expect.arrayContaining(['a', 'd']) });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(rows.filter((x) => x[0] === 1).map((x) => x[1]).sort()).toEqual(['a', 'd']);
    expect(await writeMulti(new MultiStore(api), m, [1], ['a', 'd'], ['d', 'a'])).toEqual({ ok: true, held: ['a', 'd'] });
    expect(insert).toHaveBeenCalledTimes(1);
  });
  it('a refused value: the reason, and the values really stored are read again', async () => {
    const rows: [number, string][] = [[1, 'b']];
    const { api } = fakeApi(rows);
    let n = 0;
    (api as { insert: unknown }).insert = async (_t: string, v: Record<string, SqlValue>) => (++n === 2 ? { ok: false as const, errors: [{ field: 'Couleurs', code: 'validationRule' }] } : (rows.push([Number(v['N°']), String(v.Couleurs)]), { ok: true as const, rowid: 9, values: [] }));
    const r = await writeMulti(new MultiStore(api), m, [1], ['b'], ['b', 'x', 'y']);
    expect(r).toMatchObject({ ok: false, errors: [{ field: 'Couleurs', code: 'validationRule', table: 'Clients_Couleurs' }], held: ['b', 'x'] });
  });
  it('is drawn after the field it followed in Access, at the end when that field is gone', () => {
    expect(defaultOrder(fields, [m])).toEqual(['N°', 'Nom', 'Couleurs']);
    expect(defaultOrder([f('N°', 'autoNumber'), f('Nom', 'shortText'), f('Ville', 'shortText'), f('Couleurs', 'shortText')], [{ ...m, col: 3 }])).toEqual(['N°', 'Nom', 'Couleurs', 'Ville']);
    expect(defaultOrder([f('N°', 'autoNumber'), f('Ville', 'shortText'), f('Couleurs', 'shortText')], [{ ...m, col: 2, after: 'Gone' }])).toEqual(['N°', 'Ville', 'Couleurs']);
  });
  it('the field it draws carries the type of the values, none of their list, key, default or format', () => {
    const v = virtualField({ field: 'Couleurs', after: null, values: m.spec }, f('Couleurs', 'number', { numberSize: 'longInteger', primaryKey: true, required: true, format: 'standard' }));
    expect(v.name).toBe('Couleurs');
    expect(v.props).toMatchObject({ type: 'number', numberSize: 'longInteger', primaryKey: false, required: false });
    expect(v.props.lookup).toBeUndefined();
  });
  it('a column of a query is read by the data process: no request here, and it keeps its own place in the order', async () => {
    const { api, page: read } = fakeApi([[1, 'b']]);
    const inPlace: SheetMulti = { ...m, col: 1, after: null, inPlace: true, keyAt: [2] };
    const p = page(3);
    expect(await attachMulti(new MultiStore(api), [inPlace], fields, p)).toBe(p);
    expect(read).not.toHaveBeenCalled();
    expect(defaultOrder([f('Nom', 'shortText'), f('Couleurs', 'shortText'), f('Ville', 'shortText')], [inPlace])).toEqual(['Nom', 'Couleurs', 'Ville']);
  });
});
