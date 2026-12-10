// Inherit Value List (Access): a combo or list box bound to a field whose list is a list of values shows the FIELD's items while the property is Yes, so
// that editing the list anywhere (the field, the datasheet, a form) changes it for every control that inherits. The property is off when absent: a form
// saved before it existed keeps its own list. The import sets it explicitly, Yes only for a list that is the field's own.
import { joinValueList, splitValueList, type LookupProps } from '../field-types';

type Props = Readonly<Record<string, unknown>>;
const count = (v: unknown): number => (typeof v === 'number' ? v : 1);

/** Whether the control's own list is the field's list as it stands: a value list with the same items, columns, heads and bound column. */
export function listMatchesField(p: Props, l: LookupProps | undefined): boolean {
  if (l?.kind !== 'values' || p.RowSourceType !== 'valueList') return false;
  const own = splitValueList(String(p.RowSource ?? ''));
  return own.length === l.values.length && own.every((v, i) => v === l.values[i]) && count(p.ColumnCount) === (l.columnCount ?? 1)
    && (p.ColumnHeads === true) === (l.columnHeads === true) && count(p.BoundColumn) === (l.boundColumn ?? 1);
}

/** The Row Source the control shows instead of its own: the field's items, when the control inherits and both are value lists; else null. */
export function inheritedRowSource(p: Props, l: LookupProps | undefined): string | null {
  return p.InheritValueList === true && p.RowSourceType === 'valueList' && l?.kind === 'values' ? joinValueList(l.values) : null;
}
