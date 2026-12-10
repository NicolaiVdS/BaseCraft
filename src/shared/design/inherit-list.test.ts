import { describe, expect, it } from 'vitest';
import { splitValueList, type LookupProps } from '../field-types';
import { PROPERTY_CATALOG } from './properties';
import { inheritedRowSource, listMatchesField } from './inherit-list';

const values = (v: string[], more: Partial<LookupProps> = {}): LookupProps => ({ kind: 'values', values: v, limitToList: true, ...more }) as LookupProps;

describe('Inherit Value List', () => {
  it('is in the catalogue for combo and list boxes, and off when absent: a form that never had it keeps its own list', () => {
    const d = PROPERTY_CATALOG.find((x) => x.name === 'InheritValueList');
    expect(d?.appliesTo).toEqual(['comboBox', 'listBox']);
    expect(d?.default).toBe(false);
  });

  it('shows the field\'s items only when the control says so, has a value list, and the field has one', () => {
    const l = values(['a', 'b']);
    expect(inheritedRowSource({ InheritValueList: true, RowSourceType: 'valueList', RowSource: 'x;y' }, l)).toBe('a;b');
    expect(inheritedRowSource({ RowSourceType: 'valueList', RowSource: 'x;y' }, l)).toBeNull();   // never had the property
    expect(inheritedRowSource({ InheritValueList: false, RowSourceType: 'valueList', RowSource: 'x;y' }, l)).toBeNull();
    expect(inheritedRowSource({ InheritValueList: true, RowSourceType: 'tableQuery', RowSource: 'T' }, l)).toBeNull();
    expect(inheritedRowSource({ InheritValueList: true, RowSourceType: 'valueList', RowSource: 'x' }, { kind: 'table', table: 'T', limitToList: true })).toBeNull();
    expect(inheritedRowSource({ InheritValueList: true, RowSourceType: 'valueList', RowSource: 'x' }, undefined)).toBeNull();
  });

  it('an item that holds « ; » or a quote stays one item: the text is written as the list reads it', () => {
    const l = values(['a;b', 'say "hi"', 'c']);
    const text = inheritedRowSource({ InheritValueList: true, RowSourceType: 'valueList', RowSource: 'x' }, l)!;
    expect(splitValueList(text)).toEqual(['a;b', 'say "hi"', 'c']);
    expect(listMatchesField({ RowSourceType: 'valueList', RowSource: text }, l)).toBe(true);
  });

  it('a control list that is the field\'s list (Access quotes the items) matches; another items, columns or heads do not', () => {
    const l = values(['a', 'b']);
    expect(listMatchesField({ RowSourceType: 'valueList', RowSource: '"a";"b"' }, l)).toBe(true);
    expect(listMatchesField({ RowSourceType: 'valueList', RowSource: 'a; b;' }, l)).toBe(true);
    expect(listMatchesField({ RowSourceType: 'valueList', RowSource: 'a;c' }, l)).toBe(false);
    expect(listMatchesField({ RowSourceType: 'valueList', RowSource: 'a;b', ColumnCount: 2 }, l)).toBe(false);
    expect(listMatchesField({ RowSourceType: 'valueList', RowSource: 'a;b', ColumnHeads: true }, l)).toBe(false);
    expect(listMatchesField({ RowSourceType: 'valueList', RowSource: 'a;b', BoundColumn: 2 }, l)).toBe(false);
    expect(listMatchesField({ RowSourceType: 'tableQuery', RowSource: 'a;b' }, l)).toBe(false);
  });
});
