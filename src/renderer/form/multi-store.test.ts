import { describe, expect, it } from 'vitest';
import type { CellInput, SqlValue } from '../../shared/coerce';
import { defaultProps, type FieldType } from '../../shared/field-types';
import type { MultiValues } from '../../shared/multi-values';
import type { SourceInfo, SourcePageRequest } from '../../shared/record-source';
import { MultiStore, type MultiApi } from './multi-store';

const f = (name: string, type: FieldType) => ({ name, type, props: defaultProps(type) });
const INFO: SourceInfo = { fields: [f('K1', 'number'), f('K2', 'shortText'), f('V', 'shortText')], updatable: true, keyTable: 'T_V', parameters: [] };
const SPEC: MultiValues = { table: 'T_V', keys: [{ parent: 'A', child: 'K1' }], value: 'V' };
const SPEC2: MultiValues = { table: 'T_V', keys: [{ parent: 'A', child: 'K1' }, { parent: 'B', child: 'K2' }], value: 'V' };

/** The child table in memory: rows [K1, K2, V], rowids from 1. */
function fake(rows: SqlValue[][]) {
  const log = { pages: [] as SourcePageRequest[], inserts: [] as Record<string, CellInput>[], deletes: [] as unknown[][], describes: 0 };
  let ids = rows.map((_, i) => i + 1);
  let next = rows.length + 1;
  const api: MultiApi = {
    async describe() { log.describes++; return INFO; },
    async page(_ref, req) {
      log.pages.push(req);
      // the read by key names the keys; the fake answers a superset on K1 as a server source does
      const wanted = (req.byKey?.keys ?? []).map((k) => Number(k[0]));
      const at = rows.flatMap((r, i) => (wanted.includes(Number(r[0])) ? [i] : []));
      const page = at.slice(req.offset, req.offset + req.limit);
      return { rows: page.map((i) => rows[i]!), rowids: page.map((i) => ids[i]!), total: at.length };
    },
    async insert(_t, values) {
      log.inserts.push(values);
      rows.push([values.K1 as SqlValue, (values.K2 ?? null) as SqlValue, values.V as SqlValue]); ids.push(next++);
      return { ok: true, rowid: next - 1, values: rows.at(-1)! };
    },
    async delete(_t, rowids) {
      log.deletes.push(rowids);
      const keep = ids.map((id, i) => (rowids.includes(id) ? -1 : i)).filter((i) => i >= 0);
      rows = keep.map((i) => rows[i]!); ids = keep.map((i) => ids[i]!);
      return { ok: true, count: rowids.length };
    },
  };
  return { api, log, rows: () => rows };
}

describe('MultiStore', () => {
  it('reads the values of many records in one call, in the order of the rows, and says [] for a record with none', async () => {
    const t = fake([[1, 'x', 'b'], [2, 'x', 'z'], [1, 'x', 'd']]);
    const got = await new MultiStore(t.api).read(SPEC, [[1], [2], [3]]);
    expect(t.log.pages).toHaveLength(1);
    expect(t.log.pages[0]!.byKey).toEqual({ fields: ['K1'], keys: [[1], [2], [3]] });
    expect(got.get(MultiStore.key([1]))).toEqual(['b', 'd']);
    expect(got.get(MultiStore.key([2]))).toEqual(['z']);
    expect(got.get(MultiStore.key([3]))).toEqual([]);
  });

  it('a key of two fields: the second is checked on the rows read; a text key is found whatever its case', async () => {
    const t = fake([[1, 'Ab', 'p'], [1, 'cd', 'q']]);
    const got = await new MultiStore(t.api).read(SPEC2, [[1, 'ab'], [1, 'CD']]);
    expect(got.get(MultiStore.key([1, 'ab']))).toEqual(['p']);
    expect(got.get(MultiStore.key([1, 'CD']))).toEqual(['q']);
  });

  it('describes the table once, reads up to 500 keys per call, and follows the pages of a long answer', async () => {
    const t = fake(Array.from({ length: 12000 }, (_, i) => [1, 'x', `v${i}`]));
    const s = new MultiStore(t.api);
    const got = await s.read(SPEC, [[1]]);
    expect(got.get(MultiStore.key([1]))).toHaveLength(12000);
    expect(t.log.pages.length).toBeGreaterThan(1);
    const before = t.log.pages.length;
    await s.read(SPEC, Array.from({ length: 450 }, (_, i) => [i + 100]));
    expect(t.log.describes).toBe(1);
    expect(t.log.pages.slice(before).map((p) => [p.offset, p.byKey!.keys.length])).toEqual([[0, 450]]);   // a page of 450 records: one call
    await s.read(SPEC, Array.from({ length: 1200 }, (_, i) => [i + 100]));
    expect(t.log.pages.length - before - 1).toBe(3);   // 500 + 500 + 200
  });

  it('writes what changed: the rows added, the rows removed, the others left alone; gives back the values now held', async () => {
    const t = fake([[1, 'x', 'b'], [1, 'x', 'd'], [2, 'x', 'q']]);
    const r = await new MultiStore(t.api).write(SPEC, [1], { add: ['e'], remove: ['b'] });
    expect(r).toEqual({ ok: true, values: ['d', 'e'] });
    expect(t.log.inserts).toEqual([{ K1: 1, V: 'e' }]);
    expect(t.log.deletes).toEqual([[1]]);
    expect(t.rows().filter((x) => x[0] === 2)).toHaveLength(1);
  });

  it('a value already there is not added twice, a value no longer there is not an error', async () => {
    const t = fake([[1, 'x', 'b']]);
    const r = await new MultiStore(t.api).write(SPEC, [1], { add: ['b'], remove: ['zz'] });
    expect(r).toEqual({ ok: true, values: ['b'] });
    expect(t.log.inserts).toEqual([]);
    expect(t.log.deletes).toEqual([]);
  });

  it('a row the table refuses says why', async () => {
    const t = fake([]);
    t.api.insert = async () => ({ ok: false, errors: [{ field: 'V', code: 'validationRule' as never }] });
    const r = await new MultiStore(t.api).write(SPEC, [1], { add: ['a'], remove: [] });
    expect(r).toMatchObject({ ok: false, errors: [{ field: 'V' }] });
  });

  it('when the table refuses some of several values, every reason is said and the others are written, the removals too', async () => {
    const t = fake([[1, 'x', 'old']]);
    const insert = t.api.insert;
    t.api.insert = async (table, v) => (v.V === 'a' || v.V === 'c' ? { ok: false, errors: [{ field: 'V', code: 'validationRule' as never, message: `no ${String(v.V)}` }] } : insert(table, v));
    const r = await new MultiStore(t.api).write(SPEC, [1], { add: ['a', 'b', 'c', 'd'], remove: ['old'] });
    expect(r).toMatchObject({ ok: false, errors: [{ field: 'V', message: 'no a' }, { field: 'V', message: 'no c' }] });
    expect(t.log.inserts.map((x) => x.V)).toEqual(['b', 'd']);
    expect(t.rows().map((x) => x[2])).toEqual(['b', 'd']);   // old is gone, b and d are there
  });
});

describe('MultiStore.defaults', () => {
  const withDefault = (d: string | undefined, type: FieldType = 'shortText'): SourceInfo => ({ ...INFO, fields: [f('K1', 'number'), f('K2', 'shortText'), { name: 'V', type, props: { ...defaultProps(type), ...(d !== undefined ? { defaultValue: d } : {}) } }] });
  it('is the default of the value field as a list of one, none without a default or for a default that cannot be computed', async () => {
    const store = (info: SourceInfo) => new MultiStore({ describe: async () => info, page: async () => ({ rows: [], rowids: [], total: 0 }) });
    expect(await store(withDefault('"a"')).defaults(SPEC, 'en-US')).toEqual(['a']);
    expect(await store(withDefault('3', 'number')).defaults(SPEC, 'en-US')).toEqual([3]);
    expect(await store(withDefault(undefined)).defaults(SPEC, 'en-US')).toEqual([]);
    expect(await store(withDefault('(')).defaults(SPEC, 'en-US')).toEqual([]);
    expect(await store(INFO).defaults({ ...SPEC, value: 'Nope' }, 'en-US')).toEqual([]);
  });
});
