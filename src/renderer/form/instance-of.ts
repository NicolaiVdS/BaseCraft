// The tab's (or a subform's) form as the registry and Python reach it: values, runtime properties, form actions and form properties.
import { ExprRuntimeError } from '../../shared/expr/ast';
import { bool, num, str } from '../../shared/expr/library';
import type { SortSpec } from '../../shared/record-source';
import { api } from '../bridge';
import type { FormEvents } from './form-events';
import type { FormInstance } from './form-instances';
import { orderByText, parseOrderBy, sourceOf, sourceText } from './form-props';

/** The tab's form in the registry ([Forms]!, the form actions), registered before On Open: its values and runtime properties
 *  from then on (its events'); the other actions once it shows (before: bc:actionNotRun), GoToRecord from On Load. */
export function instanceOf(name: string, tabId: string, hub: () => FormEvents | null): FormInstance {
  const ops = () => { const o = hub()?.form; if (!o) throw new Error('bc:actionNotRun'); return o; };
  const held = { filter: '', sort: [] as SortSpec[] };   // the filter and sort text kept while Filter On / Order By On are off
  return {
    name, tabId,
    value: (c) => { const h = hub(); if (!h) throw new ExprRuntimeError('unknownField', c); return h.value(c); },
    text: (c) => { const h = hub(); if (!h) throw new ExprRuntimeError('unknownField', c); return h.textOf(c); },
    property: (c, p) => { const h = hub(); if (!h) throw new Error(`bc:notFound||${c}`); return p === 'value' ? h.value(c) : h.property(c, p); },
    activeControl: () => hub()?.focused ?? null,
    previousControl: () => hub()?.previous ?? null,
    selectRecord: () => ops().selectRecord(), copyRecord: () => ops().copyRecord(), pasteRecord: async () => ops().pasteRecord(), printRecord: async () => ops().printRecord(), printAll: async () => ops().printAll(),
    newRecord: () => hub()?.records?.snapshot.isNew ?? false,
    dirty: () => hub()?.records?.snapshot.dirty ?? false,   // each keystroke of a bound control is in the record's pending values
    setProperty: (c, p, v) => {
      const h = hub();
      if (!h) throw new Error('bc:actionNotRun');
      return p === 'value' ? ops().setValue(c, v) : h.setProperty(c, p, v);
    },
    goToRecord: async (r, offset) => {
      const h = hub();
      if (!h) throw new Error('bc:cantGoToRecord');
      return h.form ? h.form.goToRecord(r, offset) : h.goToRecord(r, offset);
    },
    setValue: async (c, v) => ops().setValue(c, v), goToControl: async (c) => ops().goToControl(c), goToPage: async (n) => ops().goToPage(n),
    applyFilter: async (w) => ops().applyFilter(w), showAllRecords: async () => ops().showAllRecords(), find: async (o) => ops().find(o),
    searchForRecord: async (w, r) => ops().searchForRecord(w, r),
    requery: async (c) => ops().requery(c), saveRecord: async () => ops().saveRecord(), undoRecord: () => ops().undoRecord(),
    deleteRecord: async (w) => ops().deleteRecord(w), refreshRecord: async () => ops().refreshRecord(),
    list: async (c) => ops().list(c), subform: (c) => hub()?.form?.subform(c) ?? null,
    followSubform: async (c) => hub()?.form?.followSubform?.(c),
    recordsRequest: () => hub()?.records?.request ?? null,
    picks: (c) => { const h = hub(); if (!h) throw new Error('bc:actionNotRun'); return h.picksOf(c); },
    setPick: async (c, row, on) => { const h = hub(); if (!h) throw new Error('bc:actionNotRun'); const n = (await ops().list(c)).rows.length; if (!Number.isInteger(row) || row < 0 || row >= n) throw new Error(`bc:badArgument|${row}`); h.setPick(c, row, on); },
    namedProp: (c, p) => { const h = hub(); if (!h) throw new Error('bc:actionNotRun'); return h.namedProp(c, p); },
    setNamedProp: (c, p, v) => { const h = hub(); if (!h) throw new Error('bc:actionNotRun'); h.setNamedProp(c, p, v); },
    formProp: (p) => {
      const h = hub(), r = h?.records;
      if (p === 'caption') return str(h?.caption ?? h?.designCaption ?? '');
      if (p === 'openArgs') return null;   // BaseCraft's OpenForm carries no OpenArgs: Null, as Access without them
      if (!r) throw new Error('bc:actionNotRun');
      const s = r.snapshot;
      switch (p) {
        case 'recordSource': return str(sourceText(r.request?.ref ?? null));
        case 'filter': return str(s.appliedFilter ?? held.filter);
        case 'filterOn': return bool(s.appliedFilter !== null || s.filter.length > 0);   // a user column filter counts, as in Access
        case 'orderBy': return str(orderByText(s.sort.length ? s.sort : held.sort));
        case 'orderByOn': return bool(s.sort.length > 0);
        case 'dataEntry': return bool(r.dataEntry);
        case 'dirty': return bool(s.dirty);
        case 'newRecord': return bool(s.isNew);
        case 'bookmark': return s.isNew || Number.isNaN(s.rowid) ? null : typeof s.rowid === 'number' ? num(s.rowid) : str(String(s.rowid));
        default: throw new Error('bc:propertyNotSupported');
      }
    },
    setFormProp: async (p, v) => {
      const h = hub(), r = h?.records;
      const text = (): string => (v === null || v.t === 'empty' ? '' : String(v.v));
      if (p === 'caption') { if (!h) throw new Error('bc:actionNotRun'); h.caption = text(); return; }
      if (!r || !h) throw new Error('bc:actionNotRun');
      const fail = (): never => { throw new Error('bc:saveRefused|record|'); };
      switch (p) {
        case 'recordSource': {
          const [ts, os] = await Promise.all([api.tables.list(), api.objects.list('query')]);
          if (!(await r.setSource(sourceOf(text(), ts.map((x) => x.name), os.map((x) => x.name))))) fail();
          held.filter = ''; held.sort = [];
          return;
        }
        case 'filter': held.filter = text(); if (r.snapshot.appliedFilter !== null) { if (text()) await ops().applyFilter(text()); else await ops().showAllRecords(); } return;   // as Access: applied by Filter On
        case 'filterOn':
          if (v !== null && v.t === 'bool' && v.v) { if (held.filter) await ops().applyFilter(held.filter); } else { held.filter = r.snapshot.appliedFilter ?? held.filter; await ops().showAllRecords(); }
          return;
        case 'orderBy': held.sort = parseOrderBy(text(), r.snapshot.info); if (!(await r.setSort(held.sort))) fail(); return;
        case 'orderByOn':
          held.sort = r.snapshot.sort.length ? r.snapshot.sort : held.sort;
          if (!(await r.setSort(v !== null && v.t === 'bool' && v.v ? held.sort : []))) fail();
          return;
        case 'dataEntry': if (!(await r.setDataEntry(v !== null && v.t === 'bool' && v.v))) fail(); return;   // Access: on shows only the records added since, off shows them all
        case 'dirty': if (v !== null && v.t === 'bool' && !v.v) { await ops().saveRecord(); return; } throw new Error('bc:badArgument|dirty');
        case 'bookmark': {
          const s = r.snapshot;
          const want = v === null || v.t === 'empty' ? undefined : v.v;
          const i = want === undefined ? null : await r.find((_, id) => id === want || String(id) === String(want), { from: -1, dir: 'down' });
          if (i === null) throw new Error('bc:cantGoToRecord');
          if (i !== (s.isNew ? s.total : s.index)) await (h.form ? h.form.goToRecord('goTo', i + 1) : h.goToRecord('goTo', i + 1));
          return;
        }
        default: throw new Error('bc:propertyNotSupported');
      }
    },
  };
}

