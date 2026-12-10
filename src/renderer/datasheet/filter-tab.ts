// Advanced Filter/Sort as a document tab of its own (Access: « Clients: Filter1 »). The datasheet or form that asked for it registers a SESSION here: what the
// tab needs (the fields, the filter it starts from) and what Apply does in the origin; the grid is kept in the session when the tab closes, for the next time.
// Run code only: the view itself is a designer module (design/entry.ts registers it).
import type { DisplayContext } from '../../shared/expr/localize';
import type { FieldDef } from '../../shared/field-types';
import type { QbeDesign } from '../../shared/query/qbe';
import type { SortSpec } from '../../shared/record-source';
import type { AppAction } from '../state/app-state';
import type { FilterTab } from './filter-forms';

export interface FilterSession {
  originId: string; source: string | null; fields: FieldDef[]; ctx: DisplayContext; initial: FilterTab[]; initialSort: SortSpec[];
  /** the grid as the user left it (kept when the tab closes) */ design?: QbeDesign;
  /** Apply Filter/Sort: the origin applies it and comes to the front */ apply(tabs: FilterTab[], sort: SortSpec[]): Promise<void>;
  /** Save As Query */ saveQuery(tabs: FilterTab[], sort: SortSpec[]): Promise<void>;
}
const sessions = new Map<string, FilterSession>();   // by the filter tab's name
export const filterSession = (name: string): FilterSession | undefined => sessions.get(name);

/** Opens (or brings to the front) the origin's filter tab; `word` is the interface language's « Filter » (Access: Clients: Filter1, ClientsFiltre1 in French). */
export function openFilterTab(dispatch: (a: AppAction) => void, s: Omit<FilterSession, 'design'>, nameOf: (source: string) => string): void {
  const name = nameOf(s.source ?? 'Filter');
  const old = sessions.get(name);
  // the origin refreshed its closures; the grid kept from the last time stays
  sessions.set(name, { ...s, ...(old?.originId === s.originId && old.design ? { design: old.design } : {}) });
  dispatch({ type: 'open', kind: 'filter', name, mode: 'run' });
}
export const keepFilterGrid = (name: string, design: QbeDesign): void => { const s = sessions.get(name); if (s) s.design = design; };
