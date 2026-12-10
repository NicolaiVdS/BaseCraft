import { describe, expect, it } from 'vitest';
import { validateDesign, type FieldDef, type LookupProps, type TableDesign } from '../../shared/field-types';
import type { MultiField } from '../links/access';
import { multiLookup, multiTable, withKey } from './access-multivalue';

const base = { required: false, indexed: 'no', primaryKey: false } as const;
const auto = (name: string): FieldDef => ({ name, props: { ...base, type: 'autoNumber', primaryKey: true } });
const text = (name: string, o: Partial<FieldDef['props']> = {}): FieldDef => ({ name, props: { ...base, type: 'shortText', size: 20, ...o } });
const clients: TableDesign = { name: 'Clients', fields: [auto('N°'), text('Nom')] };
const couleurs: MultiField = { name: 'Couleurs', type: 'text', size: 100, after: 'Nom' };
const make = (parent: TableDesign, f: MultiField, lookup?: LookupProps, taken: string[] = []) => multiTable(parent, f, lookup, [parent.name, ...taken]);

describe('multiTable', () => {
  it('Clients(N° AutoNumber, Couleurs) gives Clients_Couleurs keyed by both fields, with an enforced relationship that cascades', () => {
    const { design, relation, map } = make(clients, couleurs);
    expect(design.name).toBe('Clients_Couleurs');
    expect(design.fields.map((f) => [f.name, f.props.type, f.props.numberSize, f.props.size, f.props.primaryKey, f.props.required])).toEqual([
      ['N°', 'number', 'longInteger', undefined, true, true], ['Couleurs', 'shortText', undefined, 50, true, true]]);
    expect(validateDesign(design)).toEqual([]);
    expect(relation).toEqual({ name: '', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Clients_Couleurs', childFields: ['N°'],
      enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 });
    expect(map).toEqual({ parent: 'Clients', field: 'Couleurs', table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' });
    expect(design.extra).toEqual({ accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } });
  });

  it('the name is numbered when taken, and never longer than 64 characters', () => {
    expect(make(clients, couleurs, undefined, ['Clients_Couleurs']).design.name).toBe('Clients_Couleurs1');
    expect(make(clients, couleurs, undefined, ['clients_couleurs', 'Clients_Couleurs1']).design.name).toBe('Clients_Couleurs2');
    const long: TableDesign = { name: `P${'x'.repeat(59)}`, fields: [auto('Id')] };
    const a = make(long, { ...couleurs, name: 'Valeurs' });
    expect([...a.design.name].length).toBe(64);
    const b = make(long, { ...couleurs, name: 'Valeurs' }, undefined, [a.design.name]);
    expect([...b.design.name].length).toBe(64);
    expect(b.design.name).not.toBe(a.design.name);
    expect(validateDesign(b.design)).toEqual([]);
  });

  it('a key of two fields is copied whole, in order, with the parent types and sizes; a text key stays text', () => {
    const pair: TableDesign = { name: 'Pair', fields: [{ name: 'A', props: { ...base, type: 'number', numberSize: 'integer', primaryKey: true } }, text('B', { primaryKey: true, size: 10 }), text('Other')] };
    const { design, relation, map } = make(pair, { ...couleurs, name: 'Vals' });
    expect(design.fields.map((f) => [f.name, f.props.type, f.props.numberSize, f.props.size])).toEqual([['A', 'number', 'integer', undefined], ['B', 'shortText', undefined, 10], ['Vals', 'shortText', undefined, 50]]);
    expect(relation.parentFields).toEqual(['A', 'B']); expect(relation.childFields).toEqual(['A', 'B']);
    expect(map.keys).toEqual([{ parent: 'A', child: 'A' }, { parent: 'B', child: 'B' }]);
  });

  it('a key copy whose name is the value field\'s gets another name', () => {
    const p: TableDesign = { name: 'T', fields: [{ ...auto('Valeurs') }] };
    const { design, map } = make(p, { ...couleurs, name: 'valeurs' });
    expect(design.fields.map((f) => f.name)).toEqual(['Valeurs1', 'valeurs']);
    expect(map.keys).toEqual([{ parent: 'Valeurs', child: 'Valeurs1' }]);
    expect(validateDesign(design)).toEqual([]);
  });

  it.each([
    ['byte', { type: 'number', numberSize: 'byte' }], ['integer', { type: 'number', numberSize: 'integer' }], ['long', { type: 'number', numberSize: 'longInteger' }],
    ['float', { type: 'number', numberSize: 'single' }], ['double', { type: 'number', numberSize: 'double' }],
    ['numeric', { type: 'number', numberSize: 'decimal', precision: 18, scale: 2 }], ['repid', { type: 'shortText', size: 38 }],
  ] as const)('a %s value gives the field %j', (type, props) => {
    const { design } = make(clients, { name: 'V', type, size: 8, precision: 18, scale: 2, after: null });
    expect(design.fields[1]!.props).toMatchObject(props);
    expect(validateDesign(design)).toEqual([]);
  });

  it('a list of values and a list reading a table stay on the value field, numbers included', () => {
    const values: LookupProps = { kind: 'values', values: ['a', 'b'], limitToList: true, displayControl: 'comboBox' } as LookupProps;
    expect(make(clients, couleurs, values).design.fields[1]!.props.lookup).toEqual(values);
    const table: LookupProps = { kind: 'table', table: 'SELECT ColorId, ColorName FROM Colors', limitToList: false, boundColumn: 1, columnCount: 2, columnWidths: [0, 1440], displayControl: 'comboBox' } as LookupProps;
    const r = make(clients, { name: 'Tags', type: 'long', size: 4, after: null }, table);
    expect(r.design.fields[1]!.props).toMatchObject({ type: 'number', numberSize: 'longInteger', lookup: table });
    expect(r.lookupDropped).toBeUndefined();
  });

  it('a lookup BaseCraft refuses is dropped and said, the table is still made', () => {
    const bad = { kind: 'values', values: 'no' } as unknown as LookupProps;
    const r = make(clients, couleurs, bad);
    expect(r.design.fields[1]!.props.lookup).toBeUndefined();
    expect(r.lookupDropped).toBe(true);
  });

  it('the field before it is kept in the design, null when there was none', () => {
    expect(make(clients, { ...couleurs, after: null }).design.extra).toEqual({ accessMultivalue: { table: 'Clients', field: 'Couleurs', after: null } });
  });
});

describe('withKey', () => {
  it('a table with a key is left as it is', () => {
    expect(withKey(clients, [])).toEqual({ design: clients });
  });
  it('a table with neither a key nor an AutoNumber gets an AutoNumber ID first, not a name in use', () => {
    const none: TableDesign = { name: 'NoKey', fields: [text('Label')] };
    const r = withKey(none, []);
    expect(r.added).toBe('ID');
    expect(r.design.fields.map((f) => [f.name, f.props.type, f.props.primaryKey])).toEqual([['ID', 'autoNumber', true], ['Label', 'shortText', false]]);
    expect(validateDesign(r.design)).toEqual([]);
    expect(withKey({ name: 'T', fields: [text('id')] }, []).added).toBe('ID1');
    expect(withKey(none, ['id']).added).toBe('ID1');   // a multivalued field of that name is still to come
  });
});

describe('multiLookup', () => {
  it('reads the list of the field as a column of that type would have it', () => {
    expect(multiLookup({ DisplayControl: 111, RowSourceType: 'Value List', RowSource: '"a";"b"', LimitToList: true }, 'shortText')).toMatchObject({ kind: 'values', values: ['a', 'b'], limitToList: true });
    expect(multiLookup({}, 'shortText')).toBeUndefined();
    expect(multiLookup({ DisplayControl: 111, RowSourceType: 'Something', RowSource: 'x' }, 'shortText')).toBe('dropped');
  });
});
