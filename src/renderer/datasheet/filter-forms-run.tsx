// The commands of Home › Advanced › Filter By Form, Advanced Filter/Sort, Apply Filter/Sort, Save As Query, for a datasheet or a form.
import type { TFunction } from 'i18next';
import type { SqlValue } from '../../shared/coerce';
import type { DisplayContext } from '../../shared/expr/localize';
import type { FieldDef } from '../../shared/field-types';
import type { SortSpec } from '../../shared/record-source';
import { nameErrorKey } from '../shell/NavPane';
import { api } from '../bridge';
import type { ModalApi } from '../shell/Modal';
import { activeDesign } from '../design/active';
import type { FilterState } from './filter-model';
import { filterQuerySql, tabsOfState, whereOfTabs } from './filter-forms';

export type FilterCommand = 'byForm' | 'advanced' | 'applyFilter' | 'saveAsQuery';
export interface FilterHost {
  modal: ModalApi; t: TFunction; ctx: DisplayContext; fields: FieldDef[]; /** the table or query the sheet or form shows (a SQL source: none) */ source: string | null;
  state: FilterState; sort: SortSpec[];
  values(field: string): Promise<SqlValue[] | null>;
  /** apply a filter (and the sort when given); the host saves its pending record first and says why it refuses */
  apply(next: FilterState, sort?: SortSpec[]): Promise<void>;
  showError(e: unknown): Promise<void>;
  /** a Lookup or multivalued field's list: the text shown and the value stored (null: none) */ picks(field: string): Promise<{ value: SqlValue; text: string }[] | null>;
  /** Advanced Filter/Sort: opens the document tab of its own (filter-tab.ts) */ openAdvanced(): void;
  /** a query was saved (the navigation pane lists it) */ saved(name: string): void;
}

export async function saveQuery(h: FilterHost, tabs: ReturnType<typeof tabsOfState>, sort: SortSpec[]): Promise<void> {
  if (!h.source) { await h.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'datasheet.filterForm.noSource', buttons: ['ok'] }); return; }
  let where: string;
  try { where = whereOfTabs(tabs); } catch (e) { await h.showError(e); return; }
  const sql = filterQuerySql(h.source, where, sort);
  let name = await h.modal.prompt({ titleKey: 'designer.saveAsTitle', labelKey: 'query.nameLabel', initial: h.t('query.newName', { n: 1 }), validate: (v) => { const k = nameErrorKey(v); return k && h.t(k); } });
  while (name !== null) {
    const res = await api.objects.save('query', name, { formatVersion: '1.0', sql }, null);
    if (res.ok) { h.saved(name); return; }
    await h.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: `dialog.op.${res.reason}`, params: { name, table: '', view: '' }, buttons: ['ok'] });
    if (res.reason !== 'nameExists') return;
    name = await h.modal.prompt({ titleKey: 'designer.saveAsTitle', labelKey: 'query.nameLabel', initial: name, validate: (v) => { const k = nameErrorKey(v); return k && h.t(k); } });
  }
}

/** Apply Filter/Sort and Save As Query act at once; Advanced Filter/Sort opens its own tab (the query designer's grid: a designer module, absent from a runtime base);
 *  Filter By Form is in place, in the datasheet's or the form's own view (the host opens it). */
export async function runFilterCommand(cmd: FilterCommand, h: FilterHost): Promise<void> {
  if (cmd === 'applyFilter') { await h.apply({ ...h.state, active: true }); return; }
  if (cmd === 'saveAsQuery') { await saveQuery(h, tabsOfState(h.state), h.sort); return; }
  if (cmd === 'advanced' && activeDesign()) h.openAdvanced();
}
