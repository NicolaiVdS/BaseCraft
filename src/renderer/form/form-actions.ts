// The actions a macro or Python runs on a running form (hub.form): the view builds them each render from its own state.
import { flushSync } from 'react-dom';
import { invalidateDomain } from '../expr/domain-cache';
import type { CellInput, SqlValue } from '../../shared/coerce';
import { flattenControls, type ControlDef } from '../../shared/design/model';
import { foldName, sameName } from '../../shared/field-types';
import type { SourceField, SourceInfo } from '../../shared/record-source';
import { api } from '../bridge';
import { NO_FILTER, type FilterState } from '../datasheet/filter-model';
import { matchText } from '../datasheet/find-commands';
import type { Value } from '../../shared/expr/ast';
import type { MultiValues } from '../../shared/multi-values';
import { fromStored, toStored } from '../../shared/expr/evaluate';
import { infoOf, toText } from '../../shared/expr/library';
import { boundField, controlTexts, isUnbound } from './control-values';
import { NO_LIST, type ListState, type RunnerApi, type UnboundValue } from './controls/run-ctx';
import type { FormInstance } from './form-instances';
import { rowTest, searchStart } from './search-record';
import { copiedRecord, copyRecord, pasteTargets } from './record-clipboard';
import { FormRecords } from './record-controller';
import { prop } from './run-model';
import { PRINT_ALL, printAllRows, refuseDatasheet, withPrintMarks } from './print-record';
import type { FormEvents, FormOps } from './form-events';
type Ref<T> = { current: T };
type Setter<T> = (v: T | ((p: T) => T)) => void;
/** What the running view lends its form actions: its records, refs and setters, read again at each render. */
export interface ActionDeps {
  hub: FormEvents; records: FormRecords; all: ControlDef[]; region: string; base: Parameters<typeof rowTest>[2]; display: Parameters<typeof controlTexts>[4]; ro: boolean;
  view: string; root: Ref<HTMLDivElement | null>; pages: Record<string, number>; shownByName: Map<string, ControlDef>; multiSpecs: Record<string, MultiValues>;
  unboundRef: Ref<Record<string, UnboundValue & { changed?: boolean }>>; putUnbound(next: Record<string, UnboundValue & { changed?: boolean }>): void;
  listsNow: Ref<Record<string, ListState>>; listWork: Ref<Promise<void>>; listParams: Ref<Map<string, Promise<Record<string, CellInput> | null>>>;
  filterRef: Ref<FilterState>; foundIn: Ref<string | null>; lastFocused: Ref<string | null>; leaving: Ref<Promise<boolean> | null>;
  selection: Ref<string | null>; selectionSeen: Ref<string | null>; typedIn: Ref<Set<string>>; printingAll: Ref<boolean>;
  subs: Ref<Map<string, RunnerApi>>; subForms: Ref<Map<string, FormInstance>>;
  setCalcTick: Setter<number>; setChartTick: Setter<number>; setListTick: Setter<number>; setSelectedTick: Setter<number>; setPrintRows: Setter<number[] | null>; setPage(n: string, i: number): void;
  recKey(): string; notInBefore(): void; settle(): Promise<boolean>; attempt(op: () => Promise<boolean>): Promise<boolean>; focusCtl(n: string): void; focusedField(): { c: ControlDef; f: SourceField } | null;
  applyFilter(next: FilterState): Promise<boolean>; deleteRecord(confirm?: boolean): Promise<boolean>; refresh(ask?: boolean): Promise<boolean>; clearTyped(): void;
}
const NO_INFO: SourceInfo = { fields: [], updatable: false, parameters: [] };
export const must = (ok: boolean, code: string) => { if (!ok) throw new Error(`bc:${code}`); };
export function buildFormActions(d: ActionDeps): FormOps {
  const { hub, records, all, region, base, display, ro, view, root, pages, shownByName, multiSpecs, unboundRef, putUnbound, listsNow, listWork, listParams, filterRef, foundIn, lastFocused, leaving, selection, selectionSeen, typedIn, printingAll, subs, subForms, setCalcTick, setChartTick, setListTick, setSelectedTick, setPrintRows, setPage, recKey, notInBefore, settle, attempt, focusCtl, focusedField, applyFilter, deleteRecord, refresh, clearTyped } = d;
  const named = (n: string): ControlDef => { const c = all.find((x) => sameName(x.name, n)); if (!c) throw new Error(`bc:notFound||${n}`); return c; };
  /** The tab control a control is on (its page shown first by GoToControl), with its page. */
  const tabOf = (n: string): { tc: ControlDef; page: number } | null => {
    for (const tc of shownByName.values()) {
      const k = tc.kind === 'tabControl' ? (tc.children ?? []).find((x) => flattenControls([x]).some((y) => y.name === n)) : undefined;
      if (k) return { tc, page: typeof k.props.PageIndex === 'number' ? k.props.PageIndex : 0 };
    }
    return null;
  };
  return {
    setValue: async (n, v) => {
      const c = all.find((x) => sameName(x.name, n));
      const s = records.snapshot;
      const info = s.info ?? NO_INFO;
      if (c && isUnbound(c)) { putUnbound({ ...unboundRef.current, [c.name]: { value: v } }); setCalcTick((k) => k + 1); return; }
      if (c && multiSpecs[c.name]) {   // a text of values joined by « ; » (what the control reads), set as ticked
        const text = v === null || v.t === 'empty' ? '' : String(v.v);
        if (!records.editMulti(c.name, text.split(';').map((x) => x.trim()).filter((x) => x !== ''), { silent: true })) throw new Error('bc:readOnly');
        invalidateDomain();
        setCalcTick((k) => k + 1);
        return;
      }
      const f = c ? boundField(c, info) : info.fields.find((x) => sameName(x.name, n));
      if (!f) throw new Error(c ? `bc:readOnly|control|${c.name}` : `bc:notFound||${n}`);   // a calculated control (its value is an expression), a label…
      // R18: no update event, no Before Insert
      if (!records.edit(f.name, toStored(f, v, infoOf(region)), { silent: true })) throw new Error(`bc:readOnly|${records.editRefusal(f.name)}|${c?.name ?? f.name}`);
      setCalcTick((k) => k + 1);
    },
    goToRecord: async (r, offset) => {
      notInBefore();
      must(await settle(), 'actionCancelled');
      await hub.goToRecord(r, offset);
    },
    goToControl: async (n) => {
      const c = shownByName.get(named(n).name)!;
      const tab = tabOf(c.name);
      if ([c, tab?.tc].some((x) => x && (prop(x, 'Visible') === false || prop(x, 'Enabled') === false))) throw new Error('bc:cantFocus');
      if (tab && (pages[tab.tc.name] ?? 0) !== tab.page) flushSync(() => setPage(tab.tc.name, tab.page));   // its page shown first
      leaving.current = null;
      focusCtl(c.name);
      const left = leaving.current as Promise<boolean> | null;
      if (lastFocused.current !== c.name) throw new Error('bc:cantFocus');   // a label, a line…
      // inside Before Insert: the control left and this one have their events once it ends (waiting would wait for itself)
      if (hub.inInsert) return;
      await hub.drain();   // the control left, then this one: their events (R6)
      if (left && !(await left)) throw new Error('bc:actionCancelled');   // its Before Update or On Exit cancelled
    },
    goToPage: async (n) => {
      // the page breaks of the form, by their place; page 1 is above the first. The first control of the page that can take the focus (tab order, else its place)
      const cuts = [...shownByName.values()].filter((k) => k.kind === 'pageBreak').map((k) => k.top).sort((a, b) => a - b);
      if (!Number.isInteger(n) || n < 1 || n > cuts.length + 1) throw new Error('bc:cantFocus');
      const from = n === 1 ? -Infinity : cuts[n - 2]!, to = n > cuts.length ? Infinity : cuts[n - 1]!;
      const on = [...shownByName.values()].filter((k) => k.top >= from && k.top < to && k.kind !== 'pageBreak' && k.kind !== 'label' && k.kind !== 'line' && k.kind !== 'rectangle')
        .sort((a, b) => (typeof a.props.TabIndex === 'number' ? a.props.TabIndex : 1e9) - (typeof b.props.TabIndex === 'number' ? b.props.TabIndex : 1e9) || a.top - b.top || a.left - b.left);
      for (const k of on) { try { await hub.form!.goToControl(k.name); return; } catch { /* the next one */ } }
      throw new Error('bc:cantFocus');
    },
    applyFilter: async (where) => { notInBefore(); must(await applyFilter({ ...filterRef.current, applied: where, active: true }), 'saveRefused'); },
    showAllRecords: async () => { notInBefore(); must(await applyFilter(NO_FILTER), 'saveRefused'); },
    find: async (o) => {
      notInBefore();
      must(await settle(), 'actionCancelled');
      const s = records.snapshot;
      const info = s.info;
      if (!info) return false;
      const at = focusedField();
      const seen = new Set<SourceField>();   // each bound field once, through its first control
      const bound = all.flatMap((c) => { const f = boundField(c, info); if (!f || seen.has(f)) return []; seen.add(f); return [{ c, f }]; });
      const look = (o.onlyCurrentField && at ? [at] : bound).map((b) => ({ ...b, k: info.fields.indexOf(b.f) }));
      // R13: the value's text in the region; O2 R10 As Formatted (the Find dialog): the control's shown text (its Format, else
      // the field's). Case ignored unless Match Case, accents kept (matchText).
      const loc = infoOf(region);
      foundIn.current = null;
      const test = (row: SqlValue[]) => look.some(({ c, f, k }) => {
        const v = row[k];
        if (v === null || v === undefined) return false;
        let text: string;
        try {
          if (o.asFormatted) text = controlTexts(c, f, v, undefined, display).display;
          else { const val = fromStored(f, v); if (val === null) return false; text = toText(val, loc); }
        } catch { return false; }
        if (!matchText(text, o.what, o.match, o.matchCase, region)) return false;
        foundIn.current = c.name;
        return true;
      });
      // the controller's `from`: excluded going up or down, included for All (from the record after the current one)
      const here = s.isNew ? s.total : s.index;
      const from = o.findFirst ? (o.search === 'up' ? s.total : o.search === 'down' ? -1 : 0) : o.search === 'all' ? here + 1 : here;
      const i = await records.find(test, { from, dir: o.search });
      if (i === null) return false;
      if (i !== here) await hub.goToRecord('goTo', i + 1);   // saved first; found in the current record: nothing saved (Access)
      return true;
    },
    searchForRecord: async (where, record) => {
      notInBefore();
      must(await settle(), 'actionCancelled');
      const s = records.snapshot, info = s.info;
      if (!info) return false;
      const test = rowTest(where, info.fields, base);   // the rows searched are the stored ones: an unsaved change of the current record is not seen (as find)
      const here = s.isNew ? s.total : s.index;
      const i = await records.find(test, searchStart(record, here, s.total));
      if (i === null) return false;
      if (i !== here) await hub.goToRecord('goTo', i + 1);   // saved first; the current record: nothing saved
      return true;
    },
    subform: (n) => subForms.current.get(named(n).name) ?? null,
    followSubform: async (n) => { await subs.current.get(named(n).name)?.follow(); },
    list: async (n) => {
      const c = named(n);
      if (c.kind !== 'comboBox' && c.kind !== 'listBox') throw new Error('bc:propertyNotSupported');
      await listWork.current;
      const st = listsNow.current[c.name] ?? NO_LIST;
      const v = hub.value(c.name);
      const key = v === null || v.t === 'empty' ? null : v.t === 'bool' ? (v.v ? -1 : 0) : v.t === 'date' ? null : v.v;   // ponytail: a date value finds no row; the stored text is the key
      const bound = st.data.rows.map((r) => r.value);
      return { rowSource: String(prop(shownByName.get(c.name) ?? c, 'RowSource') ?? ''), rows: st.cells, bound, index: key === null ? -1 : bound.findIndex((b) => b !== null && String(b) === String(key)) };
    },
    requery: async (n) => {
      if (!n) { notInBefore(); must(await refresh(true), 'actionCancelled'); return; }
      const c = named(n);
      if (c.kind === 'subform') { await subs.current.get(c.name)?.requery(false); return; }
      if (c.kind === 'comboBox' || c.kind === 'listBox') { listParams.current.delete(c.name); setListTick((k) => k + 1); return; }   // its [Forms]! parameters read again
      if (c.kind === 'chart') setChartTick((k) => k + 1);
      setCalcTick((k) => k + 1);
    },
    saveRecord: async () => { notInBefore(); must(await attempt(() => records.save()), 'saveRefused'); },
    undoRecord: () => { records.undoRecord(); clearTyped(); typedIn.current.clear(); setCalcTick((k) => k + 1); },
    // not deleted (On Delete cancelled, a record that cannot be deleted, refused): Access's 2501
    selectRecord: () => { selection.current = selectionSeen.current = recKey(); setSelectedTick((k) => k + 1); },
    copyRecord: () => {
      const info = records.snapshot.info;
      if (selection.current !== recKey() || !info) throw new Error('bc:commandUnavailable');
      const values = new Map<string, Value>();
      for (const c of all) { const f = boundField(c, info); if (f && !values.has(foldName(f.name))) values.set(foldName(f.name), hub.value(c.name)); }
      copyRecord(values);
    },
    // each copied field a control of this form is bound to and the user could type in, set as typed (Before Insert fires, the update events do not)
    pasteRecord: async () => {
      const copied = copiedRecord();
      if (selection.current !== recKey() || !copied) throw new Error('bc:commandUnavailable');
      notInBefore();
      const s = records.snapshot, info = s.info;
      if (ro || !info || !s.editable) throw new Error('bc:readOnly');
      const loc = infoOf(region);
      let first = true;
      for (const { f, v } of pasteTargets(all, s, info, copied)) {
        if (!records.edit(f.name, toStored(f, v, loc))) { if (!first) records.undoRecord(); throw new Error('bc:readOnly'); }   // refused: no half-pasted record
        first = false;
      }
      setCalcTick((k) => k + 1);
    },
    // the print CSS (form.css) shows only the marked form; the marks go in a finally, whatever happens (a second print while one runs is refused)
    // Datasheet view: refused (Access prints the datasheet selection; deliberate deviation)
    printRecord: async () => {
      refuseDatasheet(view);
      await withPrintMarks(root.current, () => api.forms.printRecord());
    },
    // every record: a print-only block (PrintAllRows) renders the detail once per record, its rows read first; it goes with the marks, in the same finally
    printAll: async () => {
      refuseDatasheet(view);
      if (!records.snapshot.info || records.source === null) return withPrintMarks(root.current, () => api.forms.printRecord());   // unbound: the form as it is
      if (printingAll.current) throw new Error('bc:commandUnavailable');
      printingAll.current = true;
      try {
        await records.find(() => true, { from: -1, dir: 'down' });   // the count, read with the first page (nothing is rendered yet)
        const rows = printAllRows(records.snapshot.total);   // the ceiling, before the other pages are read
        await records.find(() => false, { from: -1, dir: 'down' });   // reads every page
        if (rows.some((i) => !records.row(i))) throw new Error('bc:actionNotRun');   // a row missing from the cache: never blank records on paper
        flushSync(() => setPrintRows(rows));
        await new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())));   // laid out (images, charts) before the print
        await withPrintMarks(root.current, () => api.forms.printRecord(), document.documentElement, PRINT_ALL);
      } finally {
        printingAll.current = false;
        setPrintRows(null);
      }
    },
    deleteRecord: async (warnings) => { notInBefore(); must(await deleteRecord(warnings), 'actionCancelled'); },
    refreshRecord: async () => { notInBefore(); await records.reload(); setChartTick((k) => k + 1); },
  };
}
