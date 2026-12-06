// The right-click menu of a datasheet cell or a bound control of a form (Access's shortcut menu), as one model: Cut / Copy / Paste,
// [Insert / Merge-Split in a form], the two sorts, the field's filter cleared, the type's filters, the filters on the cell's value,
// [Delete / Replace With / Form Properties in a form]. Shown by NavMenu (shell), whose `groups` prop takes it as it is.
import { ArrowDownAZ, ArrowUpZA, ClipboardList, ClipboardPaste, Copy, Scissors, X } from 'lucide-react';
import type { TFunction } from 'i18next';
import type { SqlValue } from '../../shared/coerce';
import { lookupOf, type FieldDef } from '../../shared/field-types';
import type { NavMenuItem } from '../shell/nav-menu';
import { PERIODS, type Period, type PeriodPart } from './date-period';
import type { SelectionFilter, TypedFilter } from './filter-model';

export type CellKind = 'text' | 'number' | 'date' | 'yesNo';
export const cellKind = (f: FieldDef): CellKind => (lookupOf(f) ? 'text' : f.props.type === 'dateTime' ? 'date' : f.props.type === 'yesNo' ? 'yesNo'
  : ['number', 'currency', 'autoNumber'].includes(f.props.type) ? 'number' : 'text');

export interface CellMenuInput {
  field: FieldDef;
  /** The cell's stored value; undefined: no saved record under it (the new one), so no filter on its value. */
  value: SqlValue | undefined;
  shown: string;
  /** The field has a criterion in the filter. */
  filtered: boolean;
  canPaste: boolean;
  canEdit: boolean;
  /** Form view: the text selected in the control's box (not empty), and whether it starts / ends the text. */
  selection?: { text: string; atStart: boolean; atEnd: boolean };
  /** A list's text is what is shown and filtered (a Lookup field, a combo box): text items whatever the field's type. */
  textual?: boolean;
  /** A form's control (Form view): adds Insert, Merge/Split, Delete, Replace With, Form Properties. */
  form?: boolean;
  /** The UI language (the month names of Date Filters > All Dates in the Period). */
  lang?: string;
  run: {
    clip(c: 'cut' | 'copy' | 'paste'): void; sort(dir: 'asc' | 'desc'): void; clearField(): void;
    pick(k: SelectionFilter): void; typed(k: TypedFilter): void; period?(p: Period): void; part?(p: PeriodPart): void; deleteText(): void; selText(k: TypedFilter, text: string): void;
  };
}

const MAX_SHOWN = 40;
const TYPED: Record<CellKind, TypedFilter[]> = {
  text: ['equals', 'notEquals', 'beginsWith', 'notBeginsWith', 'contains', 'notContains', 'endsWith', 'notEndsWith'],
  number: ['equals', 'notEquals', 'lte', 'gte', 'between'],
  date: ['equals', 'notEquals', 'lt', 'gt', 'between'],
  yesNo: [],
};
/** The label key of a typed filter (Less Than… / Before…). */
const typedKey = (k: TypedFilter, kind: CellKind) => (kind === 'date' && k === 'lt' ? 'before' : kind === 'date' && k === 'gt' ? 'after' : k);

/** Date Filters > All Dates in the Period: Quarter 1-4 then the twelve months (named in the UI language, capitalised as Access does). */
function partItems(lang: string, mk: (id: string, over: Partial<NavMenuItem> & { run?: () => void }) => NavMenuItem, run: (p: PeriodPart) => void): NavMenuItem[] {
  const month = (m: number) => { const n = new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, m - 1, 1))); return n.charAt(0).toLocaleUpperCase(lang) + n.slice(1); };
  return [
    ...([1, 2, 3, 4] as const).map((n) => mk(`part-q${n}`, { labelKey: 'datasheet.cellMenu.periodQuarter', labelValues: { n: String(n) }, run: () => run({ q: n }) })),
    ...Array.from({ length: 12 }, (_, i) => mk(`part-m${i + 1}`, { labelKey: month(i + 1), literal: true, sepBefore: i === 0, run: () => run({ m: i + 1 }) })),
  ];
}

/** The menu's groups (separators between), each item's label with its `&` access key. */
export function cellMenuGroups(t: TFunction, o: CellMenuInput): NavMenuItem[][] {
  const kind = o.textual ? 'text' : cellKind(o.field);
  let order = 0;
  const L = (k: string) => `datasheet.cellMenu.${k}`;
  const item = (id: string, over: Partial<NavMenuItem> & { run?: () => void }): NavMenuItem => ({ id, group: 'open', order: order++, labelKey: L(id), ...over, run: over.run ? () => over.run!() : undefined });
  const noValue = o.value === undefined || o.field.props.type === 'attachment';
  const shown = o.shown.length > MAX_SHOWN ? `${o.shown.slice(0, MAX_SHOWN)}…` : o.shown;
  const val = kind === 'text' ? t(L('quote'), { v: shown }) : shown;
  const labelValues = { value: val };
  const f = (id: string, kindOf: SelectionFilter, key = id): NavMenuItem => item(id, { labelKey: L(key), labelValues, run: () => o.run.pick(kindOf) });

  // a part of the text selected (Form view): Begins With when it starts the text, Ends With when it ends it; Contains takes the selection
  const sel = kind === 'text' && o.selection && o.selection.text !== o.shown ? o.selection : undefined;
  const sc = (id: TypedFilter): NavMenuItem => item(id, { labelValues: { value: t(L('quote'), { v: sel!.text.length > MAX_SHOWN ? `${sel!.text.slice(0, MAX_SHOWN)}…` : sel!.text }) }, run: () => o.run.selText(id, sel!.text) });
  const partial: NavMenuItem[][] = sel ? [...(sel.atStart ? [[sc('beginsWith'), sc('notBeginsWith')]] : []), ...(sel.atEnd ? [[sc('endsWith'), sc('notEndsWith')]] : [])] : [];
  const groups: NavMenuItem[][] = [
    [
      item('cut', { icon: Scissors, enabled: () => o.canEdit, run: () => o.run.clip('cut') }),
      item('copy', { icon: Copy, run: () => o.run.clip('copy') }),
      item('paste', { icon: ClipboardPaste, enabled: () => o.canEdit && o.canPaste, run: () => o.run.clip('paste') }),
    ],
    ...(o.form ? [[item('insert', { enabled: () => false, submenu: [] }), item('merge', { enabled: () => false, submenu: [] })]] : []),
    [
      item('sortAsc', { icon: ArrowDownAZ, labelKey: L(`sortAsc.${kind}`), run: () => o.run.sort('asc') }),
      item('sortDesc', { icon: ArrowUpZA, labelKey: L(`sortDesc.${kind}`), run: () => o.run.sort('desc') }),
    ],
  ];
  if (!noValue) {
    groups.push([
      item('clearField', { labelValues: { field: o.field.props.caption || o.field.name }, enabled: () => o.filtered, run: () => o.run.clearField() }),
      ...(kind === 'yesNo' ? [] : [item('typed', { labelKey: L(`typed.${kind}`), submenu: [...TYPED[kind].map((k) => item(`typed-${k}`, {
        labelKey: L(`typedItem.${typedKey(k, kind)}`), run: () => o.run.typed(k),
      })), ...(kind === 'date' && o.run.period && o.run.part ? [
        ...PERIODS.map((p, i) => item(`period-${p}`, { labelKey: L(`period.${p}`), sepBefore: i === 0, run: () => o.run.period!(p) })),
        item('periodAll', { labelKey: L('periodAll'), submenu: partItems(o.lang ?? 'en', item, (x) => o.run.part!(x)) }),
      ] : [])] })]),
    ]);
    groups.push(o.value === null
      ? [f('isNull', 'equals'), f('isNotNull', 'notEquals')]
      : kind === 'yesNo' ? [f('selected', 'selected'), f('notSelected', 'notSelected')]
      : [f('equals', 'equals'), f('notEquals', 'notEquals'),
        ...(kind === 'text' ? [...partial.flatMap((p) => p), ...(sel ? [sc('contains'), sc('notContains')] : [f('contains', 'contains'), f('notContains', 'notContains')])]
          : kind === 'number' ? [f('lte', 'lte'), f('gte', 'gte'), item('between', { run: () => o.run.typed('between') })]
          : [f('onOrAfter', 'gte'), f('onOrBefore', 'lte'), item('between', { run: () => o.run.typed('between') })])]);
  }
  if (o.form) {
    groups.push([item('delete', { icon: X, enabled: () => o.canEdit && !!o.selection, run: () => o.run.deleteText() }), item('replace', { enabled: () => false, submenu: [] })]);
    groups.push([item('formProps', { icon: ClipboardList, enabled: () => false })]);
  }
  return groups;
}
