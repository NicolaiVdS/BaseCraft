import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { f } from '../../shared/test-fixtures';
import { cellMenuGroups, type CellMenuInput } from './cell-menu';
import { lookupTextCriteria, pickCriteria, selectionCriteria, typedCriteria } from './filter-model';

const t = ((k: string) => k) as unknown as TFunction;
const run = { clip() {}, sort() {}, clearField() {}, pick() {}, typed() {}, deleteText() {}, selText() {} };
const ids = (o: Partial<CellMenuInput> & Pick<CellMenuInput, 'field'>) =>
  cellMenuGroups(t, { value: 'x', shown: 'x', filtered: false, canPaste: true, canEdit: true, run, ...o }).map((g) => g.map((i) => i.id));
const text = f('Nom', 'shortText');
const num = f('Qte', 'number', { numberSize: 'longInteger' });

describe('cell menu model', () => {
  it('text cell: Access order, Clear filter and typed submenu', () => {
    expect(ids({ field: text })).toEqual([['cut', 'copy', 'paste'], ['sortAsc', 'sortDesc'], ['clearField', 'typed'], ['equals', 'notEquals', 'contains', 'notContains']]);
    const typed = cellMenuGroups(t, { field: text, value: 'x', shown: 'x', filtered: false, canPaste: true, canEdit: true, run })[2]![1]!.submenu!;
    expect(typed.map((i) => i.id)).toHaveLength(8);
  });
  it('number, date, Yes/No, null, new record, form', () => {
    expect(ids({ field: num, value: 3 })[3]).toEqual(['equals', 'notEquals', 'lte', 'gte', 'between']);
    expect(ids({ field: f('D', 'dateTime'), value: '2020-01-01' })[3]).toEqual(['equals', 'notEquals', 'onOrAfter', 'onOrBefore', 'between']);
    expect(ids({ field: f('A', 'yesNo'), value: 1 })).toEqual([['cut', 'copy', 'paste'], ['sortAsc', 'sortDesc'], ['clearField'], ['selected', 'notSelected']]);
    expect(ids({ field: text, value: null })[3]).toEqual(['isNull', 'isNotNull']);
    expect(ids({ field: text, value: undefined })).toEqual([['cut', 'copy', 'paste'], ['sortAsc', 'sortDesc']]);
    expect(ids({ field: text, form: true }).flat()).toEqual(expect.arrayContaining(['insert', 'merge', 'delete', 'replace', 'formProps']));
  });
  it('disabled states', () => {
    const g = cellMenuGroups(t, { field: text, value: 'x', shown: 'x', filtered: false, canPaste: false, canEdit: false, run }).flat();
    const on = (id: string) => g.find((i) => i.id === id)!.enabled?.({} as never) ?? true;
    expect([on('paste'), on('cut'), on('copy'), on('clearField')]).toEqual([false, false, true, false]);
  });
});

describe('date filters', () => {
  it('the typed items, then the periods and All Dates in the Period (quarters, then the months in the UI language)', () => {
    const picked: unknown[] = [];
    const g = cellMenuGroups(t, { field: f('D', 'dateTime'), value: '2020-01-01', shown: 'x', filtered: false, canPaste: true, canEdit: true, lang: 'fr',
      run: { ...run, period: (p) => picked.push(p), part: (p) => picked.push(p) } });
    const sub = g[2]![1]!.submenu!;
    expect(sub.map((i) => i.id).slice(0, 5)).toEqual(['typed-equals', 'typed-notEquals', 'typed-lt', 'typed-gt', 'typed-between']);
    expect(sub.filter((i) => i.id.startsWith('period-')).map((i) => i.id)).toHaveLength(18);
    const all = sub.find((i) => i.id === 'periodAll')!.submenu!;
    expect(all.map((i) => i.labelKey).slice(4, 6)).toEqual(['Janvier', 'Février']);
    expect(all).toHaveLength(16);
    sub.find((i) => i.id === 'period-thisQuarter')!.run!({} as never);
    all[2]!.run!({} as never);
    all[13]!.run!({} as never);
    expect(picked).toEqual(['thisQuarter', { q: 3 }, { m: 10 }]);
  });
  it('text and number filters have no period', () => {
    const g = cellMenuGroups(t, { field: num, value: 3, shown: '3', filtered: false, canPaste: true, canEdit: true, run });
    expect(g[2]![1]!.submenu!.some((i) => i.id.startsWith('period-'))).toBe(false);
  });
});

describe('selection in a text box', () => {
  const input = { field: text, value: 'Dupont', shown: 'Dupont', filtered: false, canPaste: true, canEdit: true, form: true, run };
  const pick = (selection: CellMenuInput['selection']) => cellMenuGroups(t, { ...input, selection }).flat();
  it('Delete needs a selection; Begins/Ends With follow the part selected', () => {
    const on = (g: ReturnType<typeof pick>) => g.find((i) => i.id === 'delete')!.enabled!({} as never);
    expect(on(pick(undefined))).toBe(false);
    expect(on(pick({ text: 'Du', atStart: true, atEnd: false }))).toBe(true);
    expect(pick({ text: 'Du', atStart: true, atEnd: false }).map((i) => i.id)).toEqual(expect.arrayContaining(['beginsWith', 'notBeginsWith', 'contains']));
    expect(pick({ text: 'Du', atStart: true, atEnd: false }).map((i) => i.id)).not.toContain('endsWith');
    expect(pick({ text: 'nt', atStart: false, atEnd: true }).map((i) => i.id)).toContain('endsWith');
    expect(pick({ text: 'Dupont', atStart: true, atEnd: true }).map((i) => i.id)).not.toContain('beginsWith'); // the whole text: no partial items
  });
});

describe('filter criteria of the menu', () => {
  it('lte / gte / selected / typed', () => {
    expect(selectionCriteria('lte', num, 5)).toBe('<= 5');
    expect(selectionCriteria('gte', num, 5)).toBe('>= 5');
    expect(selectionCriteria('selected', f('A', 'yesNo'), 1)).toBe('True');
    expect(typedCriteria('beginsWith', text, 'Du')).toBe('Like "Du*"');
    expect(typedCriteria('notEndsWith', text, 'x[')).toBe('Not Like "*x[[]"');
    expect(typedCriteria('between', num, 1, 9)).toBe('Between 1 And 9');
    expect(typedCriteria('gt', num, 2)).toBe('> 2');
    expect(typedCriteria('lte', num, 2)).toBe('<= 2');
  });
});

describe('filter criteria: escaping, dates, lookups', () => {
  const places = new Map<string | number | null, string>([[1, 'Paris'], [2, 'Lyon'], [3, 'Arles']]);
  it('Like escapes its wildcards, a quote is doubled', () => {
    expect(selectionCriteria('contains', text, 'a"b*c')).toBe('Like "*a""b[*]c*"');
    expect(typedCriteria('contains', text, 'a"b*c?#[')).toBe('Like "*a""b[*]c[?][#][[]*"');
    expect(typedCriteria('equals', text, 'say "hi"')).toBe('"say ""hi"""');
  });
  it('Between on a date takes the whole end day, a time on it included', () => {
    const d = f('D', 'dateTime');
    expect(typedCriteria('between', d, '2020-01-01', '2020-01-05 10:00:00')).toBe('>= #2020-01-01# And < #2020-01-06#');
    expect(typedCriteria('between', d, '2020-01-01', '2020-12-31')).toBe('>= #2020-01-01# And < #2021-01-01#');
    expect(typedCriteria('between', num, 1, 9)).toBe('Between 1 And 9');   // a number: both ends in
  });
  it('Filter By Selection on a Lookup field: Contains compares the text shown, wherever the menu was opened; Equals the stored value', () => {
    expect(pickCriteria('contains', num, 1, 'Paris', places)).toBe(lookupTextCriteria('contains', num, 'Paris', places));
    expect(pickCriteria('notContains', num, 1, 'Paris', places)).toBe(lookupTextCriteria('notContains', num, 'Paris', places));
    expect(pickCriteria('equals', num, 1, 'Paris', places)).toBe(selectionCriteria('equals', num, 1));
    expect(pickCriteria('contains', num, 1, 'Paris')).toBe(selectionCriteria('contains', num, 1));   // not a Lookup: the stored value
  });
  it('a text filter on a Lookup field compares the text shown', () => {
    expect(lookupTextCriteria('contains', num, 'AR', places)).toBe('1 Or 3');
    expect(lookupTextCriteria('beginsWith', num, 'ar', places)).toBe('3');
    expect(lookupTextCriteria('notContains', num, 'ar', places)).toBe('<> 1 And <> 3');
    expect(lookupTextCriteria('equals', num, 'lyon', places)).toBe('2');
    expect(lookupTextCriteria('equals', num, 'zz', places)).toBe('Is Null And Is Not Null');
  });
});
