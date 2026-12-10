import { describe, expect, it } from 'vitest';
import type { DesignDoc } from '../../shared/design/model';
import { defaultProps, type FieldType } from '../../shared/field-types';
import { multiField } from '../../shared/multi-values';
import type { SourceInfo } from '../../shared/record-source';
import { loadDocData } from './load';

const f = (name: string, type: FieldType) => ({ name, type, props: defaultProps(type) });
const T: SourceInfo = { fields: [f('Id', 'number'), f('Nom', 'shortText')], updatable: true, keyTable: 'T', parameters: [] };
const V: SourceInfo = { fields: [f('Id', 'number'), f('V', 'shortText')], updatable: true, keyTable: 'T_V', parameters: [] };
const MV = { table: 'T_V', keys: [{ parent: 'Id', child: 'Id' }], value: 'V' };
const doc = (control: Record<string, unknown>): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: {},
  sections: [{ kind: 'detail', height: 400, props: {}, controls: [{ kind: 'comboBox', name: 'C', left: 0, top: 0, width: 1000, height: 300, props: { MultiValues: MV, ...control } }] }] });
function fakeApi() {
  const calls: string[] = [];
  const api = { sources: {
    describe: async (ref: { name: string }) => (ref.name === 'T' ? T : V),
    page: async (ref: { name: string }) => {
      calls.push(ref.name);
      return ref.name === 'T' ? { rows: [[1, 'x'], [2, 'y'], [3, 'z']], rowids: [1, 2, 3], total: 3 } : { rows: [[1, 'd'], [1, 'b'], [2, 'q']], rowids: [1, 2, 3], total: 3 };
    },
  } };
  return { api: api as never, calls };
}

describe('loadDocData, multivalued controls', () => {
  it('adds a column with « b; d » for each row, the values in the order of the control\'s list, in one read of the table of values', async () => {
    const { api, calls } = fakeApi();
    const data = await loadDocData(api, doc({ RowSourceType: 'valueList', RowSource: 'a;b;c;d' }));
    expect(data.fields.map((x) => x.name)).toEqual(['Id', 'Nom', multiField('C')]);
    expect(data.rows).toEqual([[1, 'x', 'b; d'], [2, 'y', 'q'], [3, 'z', '']]);
    expect(calls).toEqual(['T', 'T_V']);
  });
  it('a table of values that cannot be read leaves the column empty, the report goes on', async () => {
    const { api } = fakeApi();
    const bad = { ...api, sources: { ...api.sources, page: async (ref: { name: string }) => { if (ref.name === 'T_V') throw new Error('bc:notFound'); return api.sources.page(ref); } } };
    const data = await loadDocData(bad as never, doc({}));
    expect(data.rows.map((r) => r[2])).toEqual(['', '', '']);
  });
  it('a report with no multivalued control reads nothing more', async () => {
    const { api, calls } = fakeApi();
    const d = doc({}); d.sections[0]!.controls[0]!.props = {};
    expect((await loadDocData(api, d)).fields).toHaveLength(2);
    expect(calls).toEqual(['T']);
  });
});
