import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { catalogs } from '../../shared/i18n/catalogs';
import { UI_LANGUAGES } from '../../shared/i18n/index';
import { f } from '../../shared/test-fixtures';
import { accessKey, foldKey, type NavMenuItem } from '../shell/nav-menu';
import { cellMenuGroups, type CellMenuInput } from './cell-menu';

const run = { clip() {}, sort() {}, clearField() {}, pick() {}, typed() {}, deleteText() {}, selText() {} };
const tFor = (l: string): TFunction => ((key: string, vals: Record<string, string> = {}) => {
  const s = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], catalogs[l as keyof typeof catalogs]) as string;
  return s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vals[k] ?? '');
}) as unknown as TFunction;

const fields = { text: f('Nom', 'shortText'), number: f('Qte', 'number', { numberSize: 'longInteger' }), date: f('D', 'dateTime'), yesNo: f('A', 'yesNo') };
const base = { shown: 'Dupont', filtered: true, canPaste: true, canEdit: true, form: true, run };
const variants: [string, Partial<CellMenuInput> & Pick<CellMenuInput, 'field'>][] = [
  ['text', { field: fields.text, value: 'Dupont' }],
  ['text, begins', { field: fields.text, value: 'Dupont', selection: { text: 'Du', atStart: true, atEnd: false } }],
  ['text, ends', { field: fields.text, value: 'Dupont', selection: { text: 'nt', atStart: false, atEnd: true } }],
  ['text null', { field: fields.text, value: null }],
  ['number', { field: fields.number, value: 3, shown: '3' }], ['number null', { field: fields.number, value: null }],
  ['date', { field: fields.date, value: '2020-01-01', shown: '01/01/2020' }], ['date null', { field: fields.date, value: null }],
  ['yesNo', { field: fields.yesNo, value: 1, shown: '' }],
];

/** The items that deliberately share a key in a menu level, as Access's own menu does (fr: its capture and Access's own bars, read through COM, show Cou&per and
 *  &Propriétés du formulaire, &Copier and &Contient, Fusionner/scinder, E&ffacer le filtre and &Filtres de texte, Tri&er twice);
 *  every other locale has none. The sorts are listed once per kind, the other items by id. */
const SHARED: Record<string, string[]> = {
  fr: ['clearField + merge', 'clearField + merge + typed.date', 'clearField + merge + typed.number', 'clearField + merge + typed.text', 'contains + copy', 'cut + formProps',
    'sortAsc.date + sortDesc.date', 'sortAsc.number + sortDesc.number', 'sortAsc.text + sortDesc.text', 'selected + sortAsc.yesNo + sortDesc.yesNo', 'insert + notSelected',
    // the typed filters' captions as Access's own shortcut bar gives them (read through COM): « C&ommence » and « Ne c&ommence » (o), « E&st égal » and « &Se termine » (s)…
    'typedItem.beginsWith + typedItem.notBeginsWith', 'typedItem.endsWith + typedItem.equals', 'typedItem.equals + typedItem.gte'],
};

const levels = (groups: NavMenuItem[][]): NavMenuItem[][] => [groups.flat(), ...groups.flat().flatMap((i) => (i.submenu?.length ? levels([i.submenu]) : []))];

describe.each(UI_LANGUAGES)('cell menu access keys: %s', (l) => {
  it('every item has a key; the items sharing one in a level are exactly the deliberate ones', () => {
    const t = tFor(l);
    const shared = new Set<string>();
    for (const [name, v] of variants) {
      for (const level of levels(cellMenuGroups(t, { ...base, ...v }))) {
        const byKey = new Map<string, string[]>();
        for (const i of level) {
          const k = foldKey(accessKey(t(i.labelKey, i.labelValues)).key);
          expect(k, `${l} ${name}: ${i.id} has an access key`).not.toBe('');
          byKey.set(k, [...(byKey.get(k) ?? []), i.labelKey.replace('datasheet.cellMenu.', '')]);
        }
        for (const ids of byKey.values()) if (ids.length > 1) shared.add(ids.sort().join(' + '));
      }
    }
    expect([...shared].sort()).toEqual([...(SHARED[l] ?? [])].sort());
  });
});
