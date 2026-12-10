// Filter By Form and Advanced Filter/Sort, as pure functions. A filter is a list of TABS (Access's « Look for », « Or », « Or »…): in a
// tab each field has one criterion (canonical, subject mode: the one the query grid and the column menus store), the criteria of a tab
// are ANDed and the tabs ORed. One tab is the datasheet's usual per-field filter (the column menus and the funnel marks keep working);
// several tabs are a Where Condition (`applied`), which the page requests, the count and the form's ApplyFilter already carry.
import type { FieldFilter } from '../../shared/api';
import type { Expr } from '../../shared/expr/ast';
import { parseCanonical, serialize } from '../../shared/expr/parser';
import { MAX_FILTERS } from '../../shared/api';
import type { SortSpec } from '../../shared/record-source';
import { NO_FILTER, type FilterState } from './filter-model';

/** field name -> canonical criterion (subject mode); a field without a criterion is not in it */
export type FilterTab = Record<string, string>;

const withField = (e: unknown, field: string): Expr => JSON.parse(JSON.stringify(e), (_k, v) => (v && typeof v === 'object' && v.k === 'subject' ? { k: 'id', name: field } : v)) as Expr;

/** The criterion of one field as an expression on that field (`[City] = "Paris"`), canonical. */
export const criterionExpr = (field: string, criteria: string): Expr => withField(parseCanonical(criteria, { criteria: true }), field);

/** `([A] = 1 And [B] > 2) Or ([A] = 3)`: canonical, '' when no tab has a criterion. */
export function whereOfTabs(tabs: readonly FilterTab[]): string {
  const parts = tabs.map((t) => Object.entries(t).filter(([, c]) => c.trim() !== '').map(([f, c]) => serialize(criterionExpr(f, c)))).filter((p) => p.length);
  return parts.map((p) => `(${p.join(' And ')})`).join(' Or ');
}

/** The filter a set of tabs makes: one tab, the per-field items; several, the Where Condition (and no item, the tabs being its source). The
 *  tabs are kept (`tabs`) so that Filter By Form shows them again. Empty: no filter. Throws bc:tooManyFilters like withCriteria. */
export function stateOfTabs(tabs: readonly FilterTab[], active = true): FilterState {
  const used = tabs.map((t) => Object.fromEntries(Object.entries(t).filter(([, c]) => c.trim() !== ''))).filter((t) => Object.keys(t).length);
  if (!used.length) return NO_FILTER;
  if (used.length === 1) {
    const items: FieldFilter[] = Object.entries(used[0]!).map(([field, criteria]) => ({ field, criteria }));
    if (items.length > MAX_FILTERS) throw new Error('bc:tooManyFilters');
    return { items, applied: null, active, tabs: used };
  }
  return { items: [], applied: whereOfTabs(used), active, tabs: used };
}

/** The tabs a filter shows in Filter By Form: those it was made from, else its items as one tab (an applied Where Condition typed
 *  elsewhere, an ApplyFilter's, cannot be split into a form: it is kept as it is and the form starts empty). */
export const tabsOfState = (s: FilterState): FilterTab[] => s.applied && s.tabs?.length ? s.tabs.map((t) => ({ ...t })) : [Object.fromEntries(s.items.map((x) => [x.field, x.criteria]))];

/** The SQL of a saved query that holds the filter and sort: `SELECT [T].* FROM [T] WHERE … ORDER BY …` (canonical). */
export function filterQuerySql(source: string, where: string, sort: readonly SortSpec[]): string {
  const q = (n: string) => `[${n.replace(/]/g, ']]')}]`;
  return `SELECT ${q(source)}.* FROM ${q(source)}${where ? ` WHERE ${where}` : ''}${sort.length ? ` ORDER BY ${sort.map((s) => `${q(s.field)}${s.dir === 'desc' ? ' DESC' : ''}`).join(', ')}` : ''}`;
}

/** The Where Condition a state adds to its items: its `applied` (a Filter By Form with Or tabs, or a form's ApplyFilter). */
export const whereOf = (s: FilterState): string | undefined => (s.active && s.applied ? s.applied : undefined);
