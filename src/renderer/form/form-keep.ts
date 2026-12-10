// What a form keeps of its sort and filter (measured with a hidden Access: a form sorted and filtered in Form view and closed is saved with `OrderBy`
// and `Filter` and `OrderByOn` true; reopened it is sorted (Order By On Load: Yes) and its Filter waits, off, behind Toggle Filter (Filter On Load: No)).
import type { DesignDoc } from '../../shared/design/model';
import type { SortSpec } from '../../shared/record-source';
import { orderByText } from './form-props';
import { whereOfTabs, tabsOfState } from '../datasheet/filter-forms';
import { NO_FILTER, type FilterState } from '../datasheet/filter-model';

/** The filter text of a state: its Where Condition, else its per-field criteria as one expression ('' none). */
export function filterText(s: FilterState): string {
  try { return s.applied ?? whereOfTabs(tabsOfState(s)); } catch { return ''; }
}
/** What the form was saved with: its Filter, off. */
export const keptFilterOf = (props: DesignDoc['props']): FilterState =>
  (typeof props.Filter === 'string' && props.Filter.trim() ? { items: [], applied: props.Filter, active: false } : NO_FILTER);
export const viewKey = (v: { sort: readonly SortSpec[]; filter: FilterState }): string => JSON.stringify([orderByText(v.sort), filterText(v.filter)]);
/** The form's definition with the sort and filter to keep (null: as it is). */
export function withKeptView(def: DesignDoc, v: { sort: readonly SortSpec[]; filter: FilterState } | null): DesignDoc {
  if (!v) return def;
  const { OrderBy: _o, Filter: _f, ...props } = def.props as Record<string, unknown>;
  const order = orderByText(v.sort), where = filterText(v.filter);
  return { ...def, props: { ...props, ...(order ? { OrderBy: order } : {}), ...(where ? { Filter: where } : {}) } } as DesignDoc;
}
