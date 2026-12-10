// Formulaire en mode Formulaire : charge la définition, crée les enregistrements (FormRecords) et choisit l'affichage selon le
// mode de l'onglet (M10 : `run` = l'affichage par défaut, formulaire unique ou continu ; `datasheet` = feuille de données). Les
// trois affichages partagent les enregistrements, la saisie, les règles des contrôles, les calculs, les commandes du ruban, F5
// et la garde de mode.
import { memo, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { RowRef } from '../../shared/api';
import type { CellInput, SqlValue } from '../../shared/coerce';
import { shortcutFor } from '../../shared/design/access-keys';
import { flattenControls, type ControlDef, type DesignDoc } from '../../shared/design/model';
import { effectiveProp } from '../../shared/design/properties';
import { DocThemeProvider, useAppMode } from '../design/theme-context';
import { activeDesign } from '../design/active';
import { criteriaTypeOf } from '../../shared/expr/criteria-text';
import { toDisplay, type DisplayContext } from '../../shared/expr/localize';
import { foldName, sameName, type FieldDef } from '../../shared/field-types';
import { localeInfo } from '../../shared/locale-format';
import { passThroughOf } from '../../shared/query/definition';
import type { RecordSourceRef, SourceField, SourceInfo } from '../../shared/record-source';
import { api } from '../bridge';
import { promptParameters } from '../query/prompt-parameters';
import { unsavedDesignSave, unsavedRunDoc } from '../query/unsaved-run';
import { i18n } from '../i18n';
import { partCriteria, periodCriteria, weekStartOf } from '../datasheet/date-period';
import { keptFilterOf, viewKey, withKeptView } from './form-keep';
import { openFilterTab } from '../datasheet/filter-tab';
import { FormFilterView } from './FormFilterView';
import { FilterByFormSheet, type FilterByFormHandle } from '../datasheet/FilterByFormSheet';
import { stateOfTabs, tabsOfState, type FilterTab } from '../datasheet/filter-forms';
import { runFilterCommand, saveQuery, type FilterCommand, type FilterHost } from '../datasheet/filter-forms-run';
import { activeFilter, filterValues, NO_FILTER, selectionCriteria, lookupTextCriteria, pickCriteria, typedCriteria, withCriteria, type FilterState, type SelectionFilter } from '../datasheet/filter-model';
import { FilterMenu, type BuiltList, type FilterMenuState } from '../datasheet/FilterMenu';
import { askTyped, CellMenu, shortcutMenusOn, type CellMenuState } from '../datasheet/CellMenu';
import { cellKind, cellMenuGroups } from '../datasheet/cell-menu';
import { fieldMenu } from '../datasheet/filter-menu-data';
import { FindDialog, type FindTab } from '../datasheet/FindDialog';
import { matchText, replaceText } from '../datasheet/find-commands';
import { editText, lookupList } from '../datasheet/datasheet-cells';
import { onDataRefresh } from '../shell/data-refresh';
import { useWrittenWhileHidden } from '../shell/written-while-hidden';
import { confirmDelete, fieldErrorParams, showRelatedRefusal } from '../datasheet/record-messages';
import { flushCellEditor } from '../datasheet/grid-shared';
import { editKey, entryCaret } from '../datasheet/edit-keys';
import { currentSettings, fourDigitYear } from '../settings-store';
import { ExpressionBuilder } from '../expr/ExpressionBuilder';
import type { DocViewProps } from '../shell/DocumentTabs';
import { altKeyTakers } from '../shell/keytips';
import type { DocMode, OpenArgs } from '../state/app-state';
import { bcErrorCode, errorMessage, useErrorDialog, useModal, type ModalApi } from '../shell/Modal';
import type { ExportFormat } from '../../shared/exchange';
import { exportSource, exportTitleKey, moreExport } from '../exchange/export';
import { askWriteConflict, recordText, showRecordDeleted, type ConflictChoice } from '../shell/WriteConflictDialog';
import { commandAnchor, registerCommandStates, registerCommands, registerModeGuard, type CommandId } from '../shell/ribbon-model';
import { flashStatus, setControlStatusText } from '../shell/StatusBar';
import { controlLinkValue } from './links';
import { ExprRuntimeError, type Value } from '../../shared/expr/ast';
import { isMultiValues, type MultiValues } from '../../shared/multi-values';
import { fromStored, toStored } from '../../shared/expr/evaluate';
import { infoOf, str, toText } from '../../shared/expr/library';
import type { EventName } from '../../shared/design/events';
import { buildCalcEnv, checkControlRule, controlDefaults, FAILED, Latest, parseExpr, unboundDefaults, type CalcResult } from './calc';
import { boundField, controlMask, controlTexts, isRichBox, isUnbound, maskedStart } from './control-values';
import { checkMasked } from '../../shared/expr/input-mask';
import { richState, runRich, type RichState } from './rich-edit';
import { Swatches } from '../datasheet/SheetColors';
import { RibbonPopup } from '../designer/RibbonPopup';
import { HiddenPage, listChoose, NO_LIST, type ListState, type RunCtx, type RunnerApi, type SubformHost, type UnboundValue } from './controls/run-ctx';
import { parseFormDoc } from './form-def';
import { FormEvents, withOverrides } from './form-events';
import { buildFormActions, must } from './form-actions';
import { callUserFunction } from '../python/expr-call';
import { invalidateDomain } from '../expr/domain-cache';
import { instanceOf } from './instance-of';
import { onUserFunctionsChanged } from '../python/user-function-names';
import { formCancelled, formReady, memberValue, registerForm, SUB_SEP, type FindOptions, type FormInstance } from './form-instances';
import './form-nav-menu';
import { rowTest, searchStart } from './search-record';
import { copiedRecord, copyRecord, pasteTargets } from './record-clipboard';
import { FormRecords, type FormDataApi, type RecordError, type RecordEvents, type RecordSnapshot } from './record-controller';
import { currentUi } from '../shell/startup';
import { inheritedList } from './inherit-list';
import { listOptions, loadRowSource, outOfList, rowOfText, rowOfValue } from './row-source';
import type { LookupData } from '../../shared/api';
import { useFormExtras } from './form-extras';
import { ZoomBox } from '../datasheet/ZoomBox';
import { nowText, recordKey } from '../datasheet/record-keys';
import { controlEnabled, errorsByControl, formHoldsFocus, layoutLabels, prop, tabSequence } from './run-model';
import { SingleFormView } from './SingleFormView';
import { ContinuousFormView } from './ContinuousFormView';
import { FormDatasheet } from './FormDatasheet';
import { PRINT_ALL, printAllRows, refuseDatasheet, withPrintMarks } from './print-record';
import { useBaseOptions } from '../shell/startup';
import { allowsDatasheet, allowsFormView, allowsLayout, datasheetColumns, firstRun, initialView, openingMode, runViewFor, withColumnOrder, withColumnWidths } from './views';
import { nextTrail, type Trail } from './focus-trail';
import { afterFrame, focusLater } from './gesture';
import { dropTypedKeys, installTypingGate } from './typing-gate';
import './form.css';

const dataApi: FormDataApi = {
  describe: (ref) => api.sources.describe(ref),
  page: (ref, req) => api.sources.page(ref, req),
  insert: (table, values) => api.rows.insert(table, values),
  update: (table, rowid, changes, expected) => api.rows.update(table, rowid, changes, expected),
  delete: (table, rowids) => api.rows.delete(table, rowids),
  save: (ref, req) => api.sources.save(ref, req),
  autoLookup: (ref, values) => api.sources.autoLookup(ref, values),
};
const NO_INFO: SourceInfo = { fields: [], updatable: false, parameters: [] };
const FOCUSABLE = 'input, textarea, button, [role="listbox"], [tabindex]:not([tabindex="-1"])';
let nextViewId = 0;

type Loaded = { doc: DesignDoc; records: FormRecords; hub: FormEvents; key: number } | { error: { key: string; params?: Record<string, unknown> } };
const langOf = (): 'fr' | 'en' => (i18n.language.startsWith('fr') ? 'fr' : 'en');
/** « Entrer une valeur de paramètre » for a form's, a subform's or a list's source (C3). */
const asker = (modal: ModalApi, region: string) => (ps: SourceInfo['parameters']) => promptParameters(modal, ps, localeInfo(region));
const eventBase = (region: string) => ({ locale: region, lang: langOf(), now: () => new Date() });
/** A save, a move or a delete asked while a Before event's macro runs is refused (bc:saveDuringEvent, Access 2115): nothing happens. */
const quiet = <T,>(p: Promise<T>, none: T): Promise<T> =>
  p.catch((e: unknown) => { if (e instanceof Error && e.message === 'bc:saveDuringEvent') return none; throw e; });

/** Les largeurs de colonne tirées en Feuille de données, à la sortie de l'onglet : la question d'Access (enregistrer la mise en forme ?).
 *  Rien tiré ou base en lecture seule : rien n'est demandé. Oui enregistre (échec : l'onglet reste), Non abandonne, Annuler reste. */
/** shell-04 (Access: « The record source 'x' specified on this form or report does not exist »): a table or query the form is bound to
 *  that is gone is said by its name, not as « This object no longer exists ». */
export function sourceError(e: unknown, doc: DesignDoc): { key: string; params: { name: string; detail: string; reason: string } } {
  const m = errorMessage(e);
  const src = doc.recordSource;
  return bcErrorCode(e) === 'notFound' && src && src.kind !== 'sql' ? { key: 'form.sourceMissing', params: { ...m.params, name: src.name } } : m;
}

export async function leaveSheetLayout(d: { widths: Record<string, number>; /** more of the layout than widths is unsaved */ pending?: boolean; readOnly: boolean; name: string; messageKey?: string; confirm: ModalApi['confirm']; save(widths: Record<string, number>): Promise<boolean>;
  /** les sous-formulaires en Feuille de données : leurs largeurs tirées sont enregistrées (ou oubliées) avec celles du formulaire */
  others?: { dirty: boolean; save(): Promise<boolean>; drop(): void } }): Promise<boolean> {
  const own = Object.keys(d.widths).length > 0 || !!d.pending;
  if (d.readOnly || (!own && !d.others?.dirty)) return true;
  const r = await d.confirm({ titleKey: 'form.saveFirstTitle', messageKey: d.messageKey ?? 'form.saveLayout', params: { name: d.name }, buttons: ['yes', 'no', 'cancel'] });
  if (r === 'no') { d.others?.drop(); return true; }
  return r === 'yes' && (!own || (await d.save(d.widths))) && (!d.others || (await d.others.save()));
}

export function FormRunView(p: DocViewProps) {
  const { t } = useTranslation();
  const { tab } = p;
  const readOnly = p.readOnly || tab.openArgs?.dataMode === 'readOnly';   // R9: a macro's OpenForm in read-only data mode
  const modal = useModal();
  const [region, setRegion] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => { void api.app.getSettings().then((s) => setRegion(s.region), () => setRegion('en-US')); }, []);
  const name = useRef(tab.name);
  name.current = tab.name;   // a rename keeps the records and the entry under way
  const opening = useRef({ tab, dispatch: p.dispatch });
  opening.current = { tab, dispatch: p.dispatch };

  useEffect(() => {
    if (region === null) return;
    let current = true;
    const form = name.current;
    let hub: FormEvents | null = null;
    let ready = false;
    // registered before On Open ([Forms]! in its own events); an OpenForm waiting for it is told when it does not open
    const release = registerForm(instanceOf(form, tab.id, () => hub));
    const cancel = () => { if (!ready) formCancelled(form); };
    // a new or modified form runs as its design stands (unsaved, as a query); else its saved definition
    const unsaved = unsavedRunDoc.get(tab.id);
    const read: Promise<{ definition: unknown }> = unsaved ? Promise.resolve({ definition: unsaved }) : api.objects.get('form', form);
    let readDoc: DesignDoc | undefined;
    read.then(async (r) => {
      if (!current) return;
      let doc: DesignDoc;
      try { doc = parseFormDoc(r.definition).doc; } catch { setLoaded({ error: { key: 'form.invalidDefinition' } }); cancel(); return; }
      readDoc = doc;
      // opened from the Navigation Pane (generic path, mode run): its Default View; Datasheet is the tab's datasheet mode
      const o = opening.current;
      if (firstRun(o.tab.id) && o.tab.mode === 'run' && openingMode(doc) === 'datasheet') o.dispatch({ type: 'setMode', id: o.tab.id, mode: 'datasheet' });
      const h = hub = new FormEvents(doc, form, eventBase(region));
      // On Open, before the records are read; cancelled: the tab closes, with no error (Access)
      if (await h.raise('OnOpen')) { if (current) { cancel(); o.dispatch({ type: 'close', id: o.tab.id }); } return; }
      if (!current) return;
      const records = h.records = recordsFor(doc, region, readOnly, modal, undefined, o.tab.openArgs, h.recordEvents());   // its subforms never take them
      // its parameters asked once, before the first page; Cancel does not open it (Access), with no error
      const ok = await records.open(asker(modal, region));
      if (!current) return;
      if (!ok) { cancel(); o.dispatch({ type: 'close', id: o.tab.id }); return; }
      // shown before On Load (its records read): its form actions work there (GoToControl, SetValue, ApplyFilter…)
      setLoaded({ doc, records, hub: h, key: ++nextViewId });
      await h.shown;
      await h.subsLoaded();   // Access loads its subforms first: its On Load and first On Current find them there
      if (!current) return;
      await h.raise('OnLoad');
      if (!current) return;
      await h.start(formHoldsFocus(withOverrides(doc, h.overrides)), true);   // its own On Got Focus when no control can take the focus, then the first On Current
      if (!current) return;
      if (records.snapshot.status === 'error') { cancel(); return; }
      ready = true;
      formReady(form);
    }).catch((e: unknown) => { if (current) { setLoaded({ error: readDoc ? sourceError(e, readDoc) : errorMessage(e) }); cancel(); } });   // a failed read, or its open throwing
    return () => { current = false; cancel(); release(); };
  }, [tab.reloadToken, region, readOnly]);

  // L2 : mode Page éteint quand AllowLayoutView vaut false
  useBaseOptions();   // Enable Layout View can change while the view is open
  const layoutOk = !loaded || 'error' in loaded || allowsLayout(loaded.doc);
  const formOk = !loaded || 'error' in loaded || allowsFormView(loaded.doc), sheetOk = !loaded || 'error' in loaded || allowsDatasheet(loaded.doc);   // Allow Form View / Datasheet View
  useEffect(() => registerCommandStates(tab.id, { viewLayout: { enabled: layoutOk }, viewForm: { enabled: formOk }, viewDatasheet: { enabled: sheetOk } }), [tab.id, layoutOk, formOk, sheetOk]);

  if (loaded && 'error' in loaded) return <div className="doc-empty muted" role="alert" data-testid="form-run-error">{t(loaded.error.key, loaded.error.params)}</div>;
  if (!loaded || region === null) return <div className="frun" aria-busy />;
  return <FormRunner key={loaded.key} doc={loaded.doc} records={loaded.records} hub={loaded.hub} region={region} readOnly={readOnly} active={p.active} name={tab.name}
    mode={tab.mode === 'datasheet' ? 'datasheet' : 'run'} ancestors={[tab.name]} tab={{ id: tab.id, dispatch: p.dispatch, listToken: tab.listToken }} />;
}

/** The form's records, as its definition allows them; a subform's are linked (no record until the master's values come).
 *  `args`: how the tab was opened (OpenForm): its Where Condition restricts the records, its data mode applies (R8, R9). */
function recordsFor(doc: DesignDoc, region: string, readOnly: boolean, modal: ModalApi, childFields?: string[], args?: OpenArgs, events?: RecordEvents): FormRecords {
  const all = doc.sections.flatMap((s) => flattenControls(s.controls));
  const allow = (n: string) => effectiveProp(doc.props, n, 'form') !== false;
  const year4 = fourDigitYear();   // read when the form opens, as its controls' (O2 R1)
  // what the form opens with: its own Filter (when Filter On Load is Yes) and the Where Condition of the OpenForm that opened it, both
  const opening = [effectiveProp(doc.props, 'FilterOnLoad', 'form') === true && typeof doc.props.Filter === 'string' ? doc.props.Filter.trim() : '', args?.where?.trim() ?? ''].filter((w) => w !== '');
  /** Write Conflict (C3 R9); Copy to Clipboard: the bound controls' field names and texts, as the form shows them. */
  const onConflict = async (): Promise<ConflictChoice> => {
    const choice = await askWriteConflict(modal);
    const s = records.snapshot;
    if (choice === 'copy' && s.info) {
      const bound = all.flatMap((c) => { const f = boundField(c, s.info!); return f ? [{ c, f, i: s.info!.fields.indexOf(f) }] : []; });
      const ctx = { locale: region, lang: langOf(), ...(year4 ? { fourDigitYear: true } : {}) };
      await api.app.writeClipboard(recordText(bound.map((b) => b.f.name), bound.map((b) => controlTexts(b.c, b.f, s.values[b.i] ?? null, s.pending[b.f.name], ctx).display)));
    }
    return choice;
  };
  const records: FormRecords = new FormRecords(dataApi, {
    onConflict, onDeleted: () => showRecordDeleted(modal),
    ref: doc.recordSource, ask: asker(modal, region), locale: region, readOnly: readOnly || effectiveProp(doc.props, 'RecordsetType', 'form') === 'snapshot', allowAdditions: allow('AllowAdditions'), allowEdits: allow('AllowEdits'), allowDeletions: allow('AllowDeletions'),
    ...(childFields?.length ? { link: { childFields, values: null } } : {}),
    ...(effectiveProp(doc.props, 'DataEntry', 'form') === true ? { dataEntry: true } : {}),
    ...(opening.length ? { where: opening.length === 1 ? opening[0]! : opening.map((w) => `(${w})`).join(' AND ') } : {}), ...(args?.dataMode ? { dataMode: args.dataMode } : {}),
    ...(typeof doc.props.OrderBy === 'string' && doc.props.OrderBy.trim() && effectiveProp(doc.props, 'OrderByOnLoad', 'form') !== false ? { orderBy: doc.props.OrderBy } : {}),
    newRecordValues: () => controlDefaults(all, records.snapshot.info ?? NO_INFO, { locale: region, lang: langOf(), now: () => new Date(), callUser: callUserFunction }),
    ...(events ? { events } : {}),
  });
  return records;
}

/** A subform control's link to the form it shows (SubformCtl). */
export interface EmbedLink {
  master: FormRecords;                         // the master's records: a leave hook saves the subform's record first
  childFields: string[];                       // Link Child Fields ([]: not linked, the subform is not filtered)
  values: SqlValue[] | null;                   // the master's values of Link Master Fields (null: no record, or new and not saved)
  masterNew: { isNew: boolean; form: string };   // the master's record is new (saved or not: its subform shows its new row) and the master form's name (the message when it cannot be saved)
  register(api: RunnerApi | null): void;
  exit(dir: 1 | -1): void;                     // Tab past the last control (or before the first): the master's next stop
  focusWanted(): boolean;                      // entered while the master's new record was saved: the focus once read again (once)
  filter(has: boolean): void;                  // whether the form with the focus in it (it, or one of its subforms) is filtered
  dirty(sources: RecordSourceRef[]): void;     // the sources with a record being edited, its own and its subforms' (the tab's)
  current(): SqlValue[] | null;                // the master's values now (`values` is those of the last render)
  loaded(): void;                              // its form has started (its first On Current done), or will not show: the master's On Load may run
  onCurrent(has: boolean): void;               // its form has an On Current: on a page not shown it still follows each master move (its code runs, as in Access)
}

/** A subform: the form `name` in its Default View, with its own records, read once (the master's next values filter them). */
export const EmbeddedForm = memo(function EmbeddedForm({ name, control, sub, embed, readOnly }: { name: string; control: string; sub: SubformHost; embed: EmbedLink; readOnly: boolean }) {
  const { t } = useTranslation();
  const modal = useModal();
  const [loaded, setLoaded] = useState<{ doc: DesignDoc; records: FormRecords; hub: FormEvents; key: number } | 'missing' | 'cancelled' | null>(null);
  const fields = embed.childFields.join(';');
  useEffect(() => {
    let current = true;
    api.objects.get('form', name).then(async (r) => {
      if (!current) return;
      let doc: DesignDoc;
      try { doc = parseFormDoc(r.definition).doc; } catch { setLoaded('missing'); return; }
      // its own On Open, On Load and On Current when its records open (never registered, R11)
      const hub = new FormEvents(doc, name, eventBase(sub.region), `${sub.path}${SUB_SEP}${control}`);   // Python's `me` in its events is this instance
      sub.instance(control, instanceOf(name, '', () => hub));   // before its On Open: `me` is already there
      embed.onCurrent(hub.has('OnCurrent'));
      if (await hub.raise('OnOpen')) { if (current) setLoaded('cancelled'); return; }
      if (!current) return;
      const records = hub.records = recordsFor(doc, sub.region, readOnly, modal, embed.childFields, undefined, hub.recordEvents());
      setLoaded({ doc, records, hub, key: ++nextViewId });
      // once, not on each master record; Cancel: an empty frame, no additions
      if (!(await records.open(asker(modal, sub.region))) || !current) return;
      await hub.shown;
      await hub.subsLoaded();   // its own subforms first, as its master does
      if (!current) return;
      await hub.raise('OnLoad');
      if (current) await hub.start();
    }, () => { if (current) setLoaded('missing'); }).finally(() => { if (current) embed.loaded(); });   // (overtaken: the next load says it)
    return () => { current = false; sub.instance(control, null); };
  }, [name, sub.region, readOnly, fields]);   // eslint-disable-line react-hooks/exhaustive-deps -- the child fields by their text
  if (loaded === 'missing') return <div className="frun-subform-error" role="alert" data-testid="form-subform-error">{t('form.subform.missing', { name })}</div>;
  if (!loaded || loaded === 'cancelled') return null;
  return <FormRunner key={loaded.key} doc={loaded.doc} records={loaded.records} hub={loaded.hub} region={sub.region} readOnly={readOnly} active={sub.active}
    name={name} mode="embedded" ancestors={[...sub.ancestors, name]} embed={embed} />;
});

interface RunnerProps {
  doc: DesignDoc; records: FormRecords; region: string; readOnly: boolean; active: boolean;
  hub: FormEvents;                                     // its events
  name: string;                                        // the form's name (messages, the datasheet's label)
  mode: 'run' | 'datasheet' | 'embedded';              // a subform has no tab mode: its Default View
  ancestors: string[];                                 // its name and the forms above it
  tab?: { id: string; dispatch: DocViewProps['dispatch']; listToken?: number };   // a document tab's form: ribbon, mode guard, dirty bullet, F5
  embed?: EmbedLink;                                   // a subform
}

/** Le formulaire (ou le sous-formulaire) dessiné avec son thème effectif, dans le mode clair ou sombre de l'application. */
function FormRunner(p: RunnerProps) {
  const mode = useAppMode();
  return <DocThemeProvider docProps={p.doc.props} mode={mode}><FormRunnerBody {...p} /></DocThemeProvider>;
}

function FormRunnerBody({ tab, active, readOnly, doc, records, hub, region, name, mode, ancestors, embed }: RunnerProps) {
  const design = activeDesign();   // null for a runtime base (.basecraftr)
  const { t, i18n: i18 } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  useEffect(() => { const off = installTypingGate(); const detach = hub.attach(); return () => { off(); detach(); }; }, [hub]);   // the keys wait while its events run
  const lang: 'fr' | 'en' = i18.language.startsWith('fr') ? 'fr' : 'en';
  const snap = useSyncExternalStore(useCallback((cb) => records.subscribe(cb), [records]), () => records.snapshot);
  // the record shown, as last saved: another key on a move or a save, the same when AutoLookup fills it (B4 R4: its values
  // change, its defaults, calculated results and texts typed stay until recalculated)
  const recKey = (): string => `${records.currentRecord}/${records.snapshot.saves}`;
  const shownKey = recKey();
  const info = snap.info;
  const root = useRef<HTMLDivElement>(null);
  const [viewId] = useState(() => `frun${++nextViewId}`);
  const [focused, setFocused] = useState<string | null>(null);
  hub.focused = focused;   // D2: Python's screen.active_control
  const trail = useRef<Trail>({ now: null, prev: null });
  trail.current = nextTrail(trail.current, focused);
  hub.previous = trail.current.prev;
  const lastFocused = useRef<string | null>(null);   // the control that has (or last had) the focus: a subform's when it is in it
  const lastOwn = useRef<string | null>(null);       // the last of this form's own controls focused
  const [calc, setCalc] = useState<{ key: string; results: Record<string, CalcResult> }>({ key: '', results: {} });
  const [calcTick, setCalcTick] = useState(0);
  const [chartTick, setChartTick] = useState(0);   // bumped by each requery: the charts read again (a save bumps snap.saves)
  useEffect(() => onUserFunctionsChanged(() => setCalcTick((n) => n + 1)), []);   // D3 R5: a Python function added, removed or edited
  // the Filter the form was saved with waits behind Toggle Filter (Filter On Load is No, as Access's default); see form-keep.ts
  const [filter, setFilterState] = useState<FilterState>(() => keptFilterOf(doc.props));
  const filterRef = useRef(filter);
  useEffect(() => records.onSourceChange(() => { filterRef.current = NO_FILTER; setFilterState(NO_FILTER); }), [records]);   // Python's Record Source: the old source's criteria go
  const [menu, setMenu] = useState<FilterMenuState | null>(null);
  const [cellMenu, setCellMenu] = useState<CellMenuState | null>(null);
  const built = useRef(new Map<string, BuiltList>()); // what each field's list last set (R14)
  const [finding, setFinding] = useState(0);   // Home › Find: the Find dialog is open (O2 R10; its key: each opening starts it again)
  const [findTab, setFindTab] = useState<FindTab>('find');   // the tab it opens on (Replace: the ribbon's Replace button)
  const foundIn = useRef<string | null>(null);   // the control whose value the last find matched
  const latest = useRef(new Latest());
  const checks = useRef<Promise<void>>(Promise.resolve());
  const shownError = useRef<unknown>(undefined);
  const subs = useRef(new Map<string, RunnerApi>());   // the subform controls' forms, by control name
  const subForms = useRef(new Map<string, FormInstance>());   // those forms as Python reaches them, there before they show (their On Open)
  const typedIn = useRef(new Set<string>());           // text boxes and combos typed in since they got the focus (their update events)
  const editMode = useRef<string | null>(null);        // R3: the control in edit mode (typed into, clicked into, F2); none: navigation
  const entered = useRef<string | null>(null);         // the control whose Enter has fired and whose Exit has not
  const blurred = useRef<EventTarget | null>(null);    // the element the focus last left
  const givenBack = useRef<string | null>(null);       // the control the focus was just given back to (a box, the ribbon): its selection kept
  const away = useRef<string | null>(null);            // that control, when the focus left the form from it (no Exit then)
  const leaving = useRef<Promise<boolean> | null>(null);   // the last control left: its events (false: it kept the focus)
  const updating = useRef(new Set<string>());          // controls whose update events are running (a save asked there raises them not again)
  const selection = useRef<string | null>(null);        // E6b: the key of the record a macro selected (RunMenuCommand); it ends when the current record changes
  const selectionSeen = useRef<string | null>(null);   // the record key last rendered: another one drops the selection
  const [, setSelectedTick] = useState(0);
  const [printRows, setPrintRows] = useState<number[] | null>(null);   // E6c: the records the print-only block renders while `print` runs
  const printingAll = useRef(false);
  const inBefore = useRef(0);                          // a control's Before Update running: a save, a move… is refused (2115)

  const all = useMemo(() => doc.sections.flatMap((s) => flattenControls(s.controls)), [doc]);
  const byName = useMemo(() => new Map(all.map((c) => [c.name, c])), [all]);
  const [year4] = useState(fourDigitYear);   // read once when the form opens (O2 R1)
  const display = useMemo(() => ({ locale: region, lang, ...(year4 ? { fourDigitYear: true } : {}) }), [region, lang, year4]);
  const base = useMemo(() => ({ locale: region, lang, ...(year4 ? { fourDigitYear: true } : {}), now: () => new Date(), member: memberValue, callUser: callUserFunction }), [region, lang, year4]);   // [Forms]!, [TempVars]! (R11)
  // the design as shown: with its runtime properties (SetProperty, R9), for the views and the tab order
  useEffect(() => { hub.didShow(); }, [hub]);   // its form actions are set (hub.form): On Load may run
  const overrides = useSyncExternalStore(useCallback((cb) => hub.subscribe(cb), [hub]), () => hub.overrides);
  const shown = useMemo(() => withOverrides(doc, overrides), [doc, overrides]);
  const shownByName = useMemo(() => new Map(shown.sections.flatMap((s) => flattenControls(s.controls)).map((c) => [c.name, c])), [shown]);
  // Tab stops of each section (a tab control: its strip, then its page shown); Tab on the Detail's last one goes to the next
  // record (Cycle = All Records).
  const [pages, setPages] = useState<Record<string, number>>({});
  const setPage = useCallback((n: string, i: number) => setPages((p) => (p[n] === i ? p : { ...p, [n]: i })), []);
  const sequences = useMemo(() => {
    const out = new Map<string, { seq: string[]; detail: boolean }>();
    for (const s of shown.sections) { const seq = tabSequence(s, pages); for (const n of seq) out.set(n, { seq, detail: s.kind === 'detail' }); }
    return out;
  }, [shown, pages]);
  /** The tab page each control sits on (`Tab:index`), '' outside any: what Cycle = Current Page wraps within. */
  const pageKey = useMemo(() => {
    const m = new Map<string, string>();
    const walk = (cs: ControlDef[], k: string): void => {
      for (const c of cs) {
        m.set(c.name, k);
        if (c.kind === 'tabControl') for (const ch of c.children ?? []) walk([ch], `${c.name}:${typeof ch.props.PageIndex === 'number' ? ch.props.PageIndex : 0}`);
        else if (c.children) walk(c.children, k);
      }
    };
    for (const sec of shown.sections) walk(sec.controls, '');
    return m;
  }, [shown]);
  const tabRank = (n: string) => { const i = [...sequences.keys()].indexOf(n); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  const stops = useMemo(() => new Set(sequences.keys()), [sequences]);
  const labels = useMemo(() => layoutLabels(doc), [doc]);   // layout labels stay linked to their control
  const ro = readOnly || snap.refused;

  // the new record shows its default values at once (sent only on insert: newRecordValues)
  const [defaults, setDefaults] = useState<{ key: string; map: Record<string, SqlValue> }>({ key: '', map: {} });
  useEffect(() => {
    const s = records.snapshot;
    if (!s.isNew || !s.info) return;
    const key = recKey();
    void controlDefaults(all, s.info, base).then((map) => {
      const shown = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, typeof v === 'boolean' ? Number(v) : v]));
      if (recKey() === key) setDefaults({ key, map: shown });
    }, () => { /* blank */ });
  }, [shownKey, snap.isNew, all, base]);
  // a subform's new record: its link values too (Access fills them at once; written on insert)
  const newDefaults = (s: RecordSnapshot) => (s.isNew ? { ...(defaults.key === recKey() ? defaults.map : {}), ...records.linkDefaults } : {});
  const shownDefaults = newDefaults(snap);
  const storedOf = (s = records.snapshot) => ({
    ...Object.fromEntries((s.info?.fields ?? []).map((f, i) => [f.name, s.values[i] ?? null])),
    ...newDefaults(s),
  });

  // unbound inputs: their values live in the form, seeded from their Default Value and kept across records (Access)
  const [unbound, setUnbound] = useState<Record<string, UnboundValue & { changed?: boolean }>>({});
  const unboundRef = useRef(unbound);
  const atFocus = useRef<Record<string, UnboundValue | undefined>>({});   // each unbound control's value when it got the focus (Escape)
  const putUnbound = (next: typeof unbound) => { unboundRef.current = next; setUnbound(next); };
  useEffect(() => {
    void unboundDefaults(all, base).then((d) => {
      putUnbound({ ...Object.fromEntries(Object.entries(d).map(([k, value]) => [k, { value }])), ...unboundRef.current });
      setCalcTick((n) => n + 1);
    }, () => { /* blank */ });
  }, [all]);   // once per definition
  const linkControl = (n: string): SqlValue | undefined => {
    const c = all.find((k) => sameName(k.name, n));
    if (!c || !isUnbound(c)) return undefined;
    return controlLinkValue(unbound[c.name]?.value);   // not seeded yet: Null
  };
  const editUnbound = (c: ControlDef, value: Value, text?: string) => { putUnbound({ ...unboundRef.current, [c.name]: { value, text, changed: true } }); };
  // unbound inputs' own errors (their rule, Limit To List), by control name: the form's, not the record's (they never block its
  // save, and a field of the same name keeps its own errors)
  const [ownErrors, setOwnErrors] = useState<Record<string, RecordError>>({});
  const ownRef = useRef(ownErrors);
  const putOwn = (next: Record<string, RecordError>) => { ownRef.current = next; setOwnErrors(next); };

  // combo and list boxes: their rows, read when the form opens, after Shift+F9 and after each of the form's own saves (L4)
  // a Row Source set from Python (SetProperty-like override) replaces the definition's
  const rowSourceKey = JSON.stringify(Object.entries(overrides).flatMap(([n, o]) => (Object.hasOwn(o, 'RowSource') ? [[n, o.RowSource]] : [])));
  const listCtls = useMemo(() => all.filter((c) => c.kind === 'comboBox' || c.kind === 'listBox').map((c) => {
    const o = overrides[c.name];
    return o && Object.hasOwn(o, 'RowSource') ? { ...c, props: { ...c.props, RowSource: o.RowSource } } : c;
  }), [all, rowSourceKey]);   // eslint-disable-line react-hooks/exhaustive-deps -- overrides by their Row Source text
  const [lists, setLists] = useState<Record<string, ListState>>({});
  // a bound combo's text typed that matched no row (Limit To List compares it with the shown texts, the combo shows it as typed)
  const [typedTexts, setTypedTexts] = useState<Record<string, string>>({});
  const typedRef = useRef(typedTexts);
  const setTyped = (n: string, text: string | undefined) => {
    const { [n]: was, ...rest } = typedRef.current;
    if (was === text) return;
    typedRef.current = text === undefined ? rest : { ...rest, [n]: text };
    setTypedTexts(typedRef.current);
  };
  const clearTyped = () => { if (Object.keys(typedRef.current).length) { typedRef.current = {}; setTypedTexts({}); } };
  useEffect(clearTyped, [shownKey]);   // another record (or the record saved): its entry was its own
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const listsNow = useRef<Record<string, ListState>>({});   // the latest read, before it is rendered (Python's list_count…)
  const listWork = useRef<Promise<void>>(Promise.resolve());
  const [listTick, setListTick] = useState(0);
  const [listDlg, setListDlg] = useState<{ table: string; field: string } | null>(null);   // the field whose « Edit List Items » box is open
  const listLatest = useRef(new Latest());
  const listParams = useRef(new Map<string, Promise<Record<string, CellInput> | null>>());
  const liveSource = records.source;   // Python's Record Source replaces the definition's
  const waitInfo = liveSource !== null && !info && snap.status !== 'error';   // a bound value is converted for its field
  // Another view saved a table (Edit List Items there): the lists are read again, unless one is open here (the control being edited keeps its lines until it closes)
  useEffect(() => {
    if (!tab?.listToken) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => { if (root.current?.querySelector('[role="combobox"][aria-expanded="true"]')) { timer = setTimeout(go, 250); return; } setListTick((n) => n + 1); };
    go();
    return () => clearTimeout(timer);
  }, [tab?.listToken]);
  useEffect(() => {
    if (!listCtls.length || waitInfo) return;
    const tok = listLatest.current.next();
    listWork.current = (async () => {
      let tables: string[] = [], queries: string[] = [];
      try {
        const [ts, os] = await Promise.all([api.tables.list(), api.objects.list()]);
        tables = ts.map((x) => x.name);
        queries = os.filter((o) => o.kind === 'query').map((o) => o.name);
      } catch { /* every table source then says it is unknown */ }
      // the pass-throughs a list names (C6 R9: refused, their text never runs for a list)
      const named = queries.filter((q) => listCtls.some((c) => sameName(String(prop(c, 'RowSource') ?? '').trim(), q)));
      const passThroughs = (await Promise.all(named.map((q) => api.objects.get('query', q).then((o) => passThroughOf(o.definition) ? q : null, () => null))))
        .filter((q) => q !== null);
      const ctx = { ...display, tables, queries, passThroughs };
      // a list's parameters: asked on its first read only (its later reads reuse the answer, Cancel included)
      const ask = (c: ControlDef) => (ps: SourceInfo['parameters']) => {
        let v = listParams.current.get(c.name);
        if (!v) listParams.current.set(c.name, v = asker(modal, region)(ps));
        return v;
      };
      // Inherit Value List: the field's own items, unless Python set the control's Row Source
      const inherited = await Promise.all(listCtls.map((c) => (overrides[c.name] && Object.hasOwn(overrides[c.name]!, 'RowSource') ? null : inheritedList(c, info, liveSource, dataApi.describe))));
      const shownCtls = listCtls.map((c, i) => (inherited[i] ? { ...c, props: { ...c.props, RowSource: inherited[i]!.rowSource } } : c));
      const read = await Promise.all(shownCtls.map((c) => loadRowSource(c, info ? boundField(c, info) : null, dataApi, ctx, ask(c))));
      if (!listLatest.current.isCurrent(tok)) return;
      listsNow.current = Object.fromEntries(listCtls.map((c, i) => [c.name, { ...read[i], data: lookupList(read[i].data), options: listOptions(read[i].data), ...(inherited[i]?.edit?.allowed ? { edit: inherited[i]!.edit! } : {}) }]));
      setLists(listsNow.current);
    })();
  }, [listCtls, waitInfo, info, display, listTick, snap.saves]);
  // the multivalued controls: their values are read with the records and written with the current one
  const multiSpecs = useMemo(() => Object.fromEntries(all.flatMap((c) => ((c.kind === 'comboBox' || c.kind === 'listBox') && isMultiValues(c.props.MultiValues) ? [[c.name, c.props.MultiValues]] : []))) as Record<string, MultiValues>, [all]);
  useEffect(() => { records.setMulti(multiSpecs); }, [records, multiSpecs]);
  /** What Python and expressions read of a multivalued control: its values, in the order shown, joined by « ; ». */
  const multiText = (n: string): Value => {
    const m = records.snapshot.multi[n];
    const v = m?.pending ?? m?.held ?? [];
    return v.length ? str(v.map(String).join('; ')) : null;
  };
  const extraOf = () => ({ ...Object.fromEntries(Object.keys(multiSpecs).map((n) => [n, multiText(n)])), ...Object.fromEntries(Object.entries(unboundRef.current).map(([k, u]) => [k, u.value])) });
  const calcRef = useRef(calc);
  calcRef.current = calc;
  // a bare [Name] in its events, and [Forms]! (R11), read what the form shows
  /** Python's `.text`: what the control's box holds now (the text typed so far), as it was at the event being run: the keys typed meanwhile wait. */
  const textOf = (n: string): string => {
    const c = byName.get(n);
    if (!c) throw new Error(`bc:notFound||${n}`);
    if (typedRef.current[n] !== undefined) return typedRef.current[n]!;
    const s = records.snapshot, f = s.info ? boundField(c, s.info) : null;
    if (f) {
      const k = Object.keys(s.pending).find((x) => sameName(x, f.name));
      return controlTexts(c, f, s.values[s.info!.fields.indexOf(f)] ?? null, k === undefined ? undefined : s.pending[k], display).edit;
    }
    const u = unboundRef.current[n];
    return u?.text ?? (u?.value ? toText(u.value, infoOf(region)) : '');
  };
  hub.view = { text: textOf, stored: () => storedOf(), extra: extraOf, results: () => (calcRef.current.key === recKey() ? calcRef.current.results : {}) };

  // calculated controls: on each record shown or saved, and when a changed control is left (Access recalculates then)
  useEffect(() => {
    const tok = latest.current.next();
    const s = records.snapshot, key = recKey();
    void buildCalcEnv(all, s.info ?? NO_INFO, storedOf(s), s.pending, base, extraOf()).then((env) => {
      if (latest.current.isCurrent(tok)) setCalc({ key, results: env.results });
    }, () => { /* an evaluator failure leaves the controls blank */ });
  }, [snap.values, snap.info, calcTick, all, base, defaults]);
  const results = calc.key === shownKey ? calc.results : {};   // never a result computed for another record
  // Continuous Forms and Datasheet: the other rows' calculated controls, by row (its values as read: a row read again is
  // calculated again); a new cache when what they depend on changes (the old one's late results go nowhere: Latest)
  const hasCalc = useMemo(() => all.some((c) => (typeof c.props.ControlSource === 'string' && c.props.ControlSource.startsWith('=')) || typeof c.props.FormatConditions === 'string'), [all]);   // conditional formats are calculated with them
  const rowCalc = useMemo(() => new WeakMap<SqlValue[], Record<string, CalcResult> | null>(), [all, info, base, calcTick]);
  const rowCalcRef = useRef(rowCalc);
  rowCalcRef.current = rowCalc;
  const [, rowCalcDone] = useReducer((n: number) => n + 1, 0);
  const doneQueued = useRef(false);   // the rows' results shown together, once per frame
  const calcFor = (values: SqlValue[]): Record<string, CalcResult> => {
    if (!hasCalc || !info) return {};
    const got = rowCalc.get(values);
    if (got !== undefined) return got ?? {};
    rowCalc.set(values, null);
    const stored = Object.fromEntries(info.fields.map((f, k) => [f.name, values[k] ?? null]));
    void buildCalcEnv(all, info, stored, {}, base, extraOf()).then((env) => {
      rowCalc.set(values, env.results);
      if (rowCalcRef.current !== rowCalc || doneQueued.current) return;
      doneQueued.current = true;
      requestAnimationFrame(() => { doneQueued.current = false; rowCalcDone(); });
    }, () => { /* blank */ });
    return {};
  };
  // the new record's row when it is not current: its default values (one array per definition: its calculations are cached)
  const blankRow = useMemo(() => info?.fields.map(() => null) ?? [], [info]);
  const [newRow, setNewRow] = useState<{ info: SourceInfo; values: SqlValue[] } | null>(null);
  useEffect(() => {
    if (!info) return;
    let current = true;
    void controlDefaults(all, info, base).then((map) => {
      const values = info.fields.map((f) => { const v = map[f.name]; return v === undefined ? null : typeof v === 'boolean' ? Number(v) : v; });
      if (current) setNewRow({ info, values });
    }, () => { /* blank */ });
    return () => { current = false; };
  }, [all, info, base]);
  const newRowValues = newRow?.info === info ? newRow.values : blankRow;

  /** The control's own checks against its typed value: a combo box's Limit To List (a text in no row; A2-R17: on entry only),
   *  then its Validation Rule. A bound control's error joins the record's control errors (they block its save), an unbound
   *  one's the form's own errors; a check that passes takes its error away. The control's error now, else null. */
  /** A text typed in a list cut at its row limit that the source has beyond it (Limit To List must accept it): the entry takes the row's bound value. */
  const beyondList = async (list: ListState, text: string | undefined, f: SourceField): Promise<boolean> => {
    const found = list.check && text !== undefined ? await list.check(text) : null;
    if (!found) return false;
    if (found.value !== null && String(found.value) !== text) records.edit(f.name, found.value as CellInput, { silent: true });
    return true;
  };
  const checkRule = async (c: ControlDef): Promise<RecordError | null> => {
    let s = records.snapshot;
    const key = recKey();
    const info = s.info ?? NO_INFO;
    const f = boundField(c, info);
    const list = c.kind === 'comboBox' && prop(c, 'LimitToList') === true ? listsNow.current[c.name] ?? listsRef.current[c.name] : undefined;   // the latest read (On Not In List has it read again)
    let err: RecordError | null = null;
    if (f) {
      const k = Object.keys(s.pending).find((n) => sameName(n, f.name));
      let typed = k === undefined ? undefined : s.pending[k];
      // Input Mask: what was typed in a text field must fill it, and is kept as the mask stores it (with or without the literals).
      // A number or a date: the mask only guides the typing (TextBoxCtl); what does not fill it is left to the field's own reading
      const was = s.values[info.fields.indexOf(f)] ?? null;
      const own = typeof typed === 'string' && typed !== '' ? controlMask(c, f) : null;
      const mask = own && maskedStart(own, f, was === null ? '' : editText(f, was, region), region) !== null ? own : null;   // a stored value outside the mask: edited without it
      const masked = mask && checkMasked(f.type === 'shortText' ? mask : { ...mask, storeLiterals: true }, typed as string);
      if (masked && masked.ok && masked.stored !== typed) { typed = masked.stored; records.edit(f.name, typed, { silent: true }); s = records.snapshot; }
      if (masked && !masked.ok && f.type === 'shortText') {
        err = { field: f.name, code: 'mask' };
      } else if (typed !== undefined && list && outOfList(list.data, typed, typedRef.current[c.name], (v) => editText(f, v, region)) && !(await beyondList(list, typedRef.current[c.name], f))) {
        err = { field: f.name, code: 'notInList' };
      } else if (typed !== undefined) {
        const env = await buildCalcEnv(all, info, storedOf(s), s.pending, base, extraOf());
        const v = env.fields[f.name];
        if (v !== FAILED && v !== undefined) err = await checkControlRule(c, v, info, base);
      }
      if (recKey() !== key) return null;   // another record meanwhile: its errors are its own
      const before = records.getControlErrors();
      const next = [...before.filter((e) => !sameName(e.field, f.name)), ...(err ? [err] : [])];
      if (JSON.stringify(before) !== JSON.stringify(next)) records.setControlErrors(next);
      return err;
    }
    if (!isUnbound(c)) return null;
    const u = unboundRef.current[c.name];
    if (u?.changed) {
      err = list && u.text && rowOfText(list.data, u.text) < 0 && !(list.check && (await list.check(u.text)) !== null) ? { field: c.name, code: 'notInList' } : await checkControlRule(c, u.value, info, base);
    }
    if (unboundRef.current[c.name] !== u) return ownRef.current[c.name] ?? null;   // changed meanwhile: its next blur checks it
    const { [c.name]: had, ...rest } = ownRef.current;
    if (err) putOwn({ ...rest, [c.name]: err }); else if (had) putOwn(rest);
    return err;
  };
  /** The lists read again, and read: what On Not In List's code added is in them. ponytail: the read starts with the next render, waited
   *  for by polling (half a second at most); a promise of the read itself if a list ever needs more. */
  const rereadLists = async (): Promise<void> => {
    const was = listWork.current;
    setListTick((k) => k + 1);
    for (let i = 0; i < 50 && listWork.current === was; i++) await new Promise((r) => setTimeout(r, 10));
    await listWork.current;
  };
  /** Limit To List refused a combo's text: its On Not In List first (measured in Access: each time the control is left, before its
   *  Before Update). Its code gets the text (`new_data`) and says what comes next (`response`): 1, as without the event, the message; 0 no
   *  message, the focus stays in the combo; 2 the text was added: the list is read again and the text taken when it is there now (not
   *  there: the message). The error left (null: the text is taken) and `quiet`: no message for it. Any other error: as it is. */
  const notInList = async (c: ControlDef, err: RecordError | null | undefined): Promise<{ err: RecordError | null; quiet: boolean }> => {
    if (err?.code !== 'notInList' || !hub.has('OnNotInList', c)) return { err: err ?? null, quiet: false };
    const typedNow = () => {
      const s = records.snapshot, f = s.info ? boundField(c, s.info) : null;
      const k = f ? Object.keys(s.pending).find((n) => sameName(n, f.name)) : undefined;
      return f ? typedRef.current[c.name] ?? (k === undefined ? '' : String(s.pending[k] ?? '')) : unboundRef.current[c.name]?.text ?? '';
    };
    const text = typedNow();
    const args = { new_data: text, response: 1 };
    await hub.raise('OnNotInList', c, args);
    if (args.response !== 2) return { err, quiet: args.response === 0 };
    await rereadLists();
    if (typedNow() !== text) return { err: null, quiet: false };   // typed again meanwhile: that text gets its own check
    const row = rowOfText((listsNow.current[c.name] ?? NO_LIST).data, text);
    if (row < 0) return { err, quiet: false };
    listChoose(c, { ...x, lists: listsNow.current }, row, text);   // the row's bound value, as a text typed that is in the list
    return { err: (await checkRule(c)) ?? null, quiet: false };
  };
  /** A control event's work in its turn (hub.serial), with its result. */
  const inSerial = <T,>(fn: () => Promise<T>): Promise<T> => new Promise((done, fail) => { void hub.serial(async () => { try { done(await fn()); } catch (e) { fail(e); } return true; }); });
  const queue = <T,>(p: () => Promise<T>): Promise<T | undefined> => {
    const run = checks.current.then(p).catch(() => undefined);   // a failed check blocks nothing
    checks.current = run.then(() => undefined);
    return run;
  };
  /** A control's Before Update: a save or a move its macro asks for is refused meanwhile (2115). True: cancelled. */
  const beforeUpdate = async (c: ControlDef): Promise<boolean> => {
    inBefore.current++;
    try { return await hub.raise('BeforeUpdate', c); } finally { inBefore.current--; }
  };
  /** A value the user changed (R18: never a macro's): Before Update (cancelled: false), then After Update. */
  const updated = async (c: ControlDef): Promise<boolean> => {
    updating.current.add(c.name);
    try {
      if (await beforeUpdate(c)) return false;
      typedIn.current.delete(c.name);
      await hub.raise('AfterUpdate', c);
      return true;
    } finally { updating.current.delete(c.name); }
  };
  /** Before a save or a move: the controls' events under way, then the focused control's rule (a ribbon click leaves it
   *  without its blur being done) and its update events when it was typed in (Access: the control's, then the record's;
   *  asked by an event's macro: at once, nested, R6; never again from inside its own). False: its Before Update cancelled. */
  const settle = async (): Promise<boolean> => {
    flushCellEditor();   // Datasheet view: an open cell editor's text goes to its record first (Ctrl+S, Shift+F9, a sort…)
    const wait = hub.idle();
    if (wait) await wait;
    const c = lastFocused.current ? byName.get(lastFocused.current) : undefined;
    let found = { err: await queue(() => (c ? checkRule(c) : Promise.resolve(null))), quiet: false };
    // asked from inside the combo (a key: no blur has raised its On Not In List); the focus elsewhere (a ribbon click): its blur did
    const at = document.activeElement?.closest<HTMLElement>('[data-ctl]');
    if (c && found.err?.code === 'notInList' && at && own(at) && at.dataset.ctl === c.name) found = await inSerial(() => notInList(c, found.err));
    if (found.quiet) return false;   // its code asked for no message: nothing saved, nothing said
    if (found.err || !c || !typedIn.current.has(c.name) || updating.current.has(c.name)) return true;
    return hub.serial(() => updated(c));
  };

  const focusHook = useRef<((n: string) => boolean) | null>(null);   // Datasheet view: the control's column on the current record
  /** This form's own elements (never a subform's, which has the same test ids and control names). */
  const own = (el: Element | null): boolean => !!el && el.closest('.frun') === root.current;
  const ownOne = <E extends Element>(sel: string): E | undefined => [...(root.current?.querySelectorAll<E>(sel) ?? [])].find(own);
  /** The control on the current record (Continuous Forms: never one of another row's); a subform: its own control. */
  const focusCtl = (n: string) => {
    if (focusHook.current?.(n)) return;
    const el = [...(root.current?.querySelectorAll<HTMLElement>(`[data-ctl="${CSS.escape(n)}"]`) ?? [])].find((e) => own(e) && !e.closest('[data-row-other]'));
    if (el?.classList.contains('frun-subform')) { subs.current.get(n)?.focusIn(); return; }
    const target = el && (el.matches(FOCUSABLE) ? el
      : el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], [role="radio"][tabindex="0"]') ?? el.querySelector<HTMLElement>('[role="radio"]'));
    target?.focus();
  };
  // Alt + a caption's shortcut key (« &Nom »): a button is clicked, a control whose label has the key gets the focus, a tab control shows the page that has it
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.key.length !== 1) return;
      const hit = shortcutFor(doc, e.key);
      if (!hit) return;
      e.preventDefault(); e.stopPropagation();
      if (hit.page !== undefined) {
        const tab = ownOne<HTMLElement>(`[data-ctl="${CSS.escape(hit.target)}"]`)?.querySelectorAll<HTMLElement>('[role="tab"]')[hit.page];   // the strip comes before the pages: its own tabs first
        tab?.click(); tab?.focus();
      } else if (hit.button) ownOne<HTMLElement>(`[data-ctl="${CSS.escape(hit.target)}"]`)?.click(); else focusCtl(hit.target);
    };
    const takes = (e: globalThis.KeyboardEvent) => e.target instanceof Node && el.contains(e.target) && !!shortcutFor(doc, e.key);
    altKeyTakers.add(takes);
    el.addEventListener('keydown', onKey);
    return () => { altKeyTakers.delete(takes); el.removeEventListener('keydown', onKey); };
  });
  // Status Bar Text: the focused control's, else its field's Description (Access); nothing once the focus has left the form or its tab is not the one shown
  useEffect(() => {
    if (!active || !focused) return undefined;
    const c = byName.get(focused);
    const own = c ? prop(c, 'StatusBarText') : undefined;
    const f = c && info ? boundField(c, info) : null;
    setControlStatusText(typeof own === 'string' && own !== '' ? own : f?.props.description ?? '');
    return () => setControlStatusText('');
  }, [focused, active, info]);   // eslint-disable-line react-hooks/exhaustive-deps -- byName and prop follow the design
  // The window events: On Timer, On Resize, the mouse, the wheel and the keys (On Key Down, Press, Up; a swallowed key is not given to the control)
  const [timerSeen, setTimerSeen] = useState(0);
  useEffect(() => hub.subscribe(() => setTimerSeen((n) => n + 1)), [hub]);
  useFormExtras({ hub, all, root, own, version: timerSeen, top: !embed });
  /** The form's Default or Cancel button, which Enter and Esc give the focus to and click (measured in Access): the first shown and enabled one, on the current record. */
  const formButton = (which: 'Default' | 'Cancel'): HTMLElement | undefined => {
    for (const k of shown.sections.flatMap((s) => flattenControls(s.controls))) {
      if (k.kind !== 'commandButton' || prop(k, which) !== true || prop(k, 'Enabled') === false) continue;
      const el = [...(root.current?.querySelectorAll<HTMLElement>(`[data-ctl="${CSS.escape(k.name)}"]`) ?? [])].find((e) => own(e) && !e.closest('[data-row-other]'));
      if (el) return el;
    }
    return undefined;
  };
  /** Now, and once rendered (the box gives the focus back on closing), unless another dialog has taken it meanwhile, or the user
   *  is already in another control of the form by then (a late frame would take the typing with it). */
  const focusBack = (n: string) => {
    focusCtl(n);
    focusLater(() => {
      const at = document.activeElement?.closest<HTMLElement>('[data-ctl]');
      if (!document.querySelector('[aria-modal="true"]') && !(at && own(at) && at.dataset.ctl !== n)) focusCtl(n);
    });
  };
  const boxOpen = useRef(false);
  /** After a refused save or move: Access's message box with the first error (in tab order), then the focus on its control.
   *  After a control's own check failed (`own`: that control and its error): that one. Nothing when the refusal is not an entry
   *  error (a rejected write has its own box). */
  const showRefusal = async (own?: { name: string; err: RecordError }): Promise<void> => {
    if (boxOpen.current) return;   // one box at a time (a blur and a save can both find the same error)
    const s = records.snapshot;
    const { byControl, orphan } = errorsByControl(s.errors, doc, s.info ?? NO_INFO);
    const first = own?.name ?? Object.keys(byControl).sort((a, b) => tabRank(a) - tabRank(b))[0];
    const err = own?.err ?? (first ? byControl[first] : orphan[0]);
    if (!err || document.querySelector('[aria-modal="true"]')) return;
    if (first) focusBack(first);   // the box gives the focus back to it
    boxOpen.current = true;
    const field = own && ownRef.current[own.name] === own.err ? undefined : fieldDef(err.field);   // an unbound control's error names the control
    try {
      await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'datasheet.fieldError', params: fieldErrorParams(err, field, ctx, t), buttons: ['ok'] });
    } finally {
      boxOpen.current = false;
    }
    if (first) focusBack(first);
  };
  const attempt = async (op: () => Promise<boolean>, refused?: () => void): Promise<boolean> => {
    hub.commands++;
    try {
      if (!(await settle())) return false;
      const ok = await quiet(op(), false);
      if (!ok) { refused?.(); await showRefusal(); }
      return ok;
    } finally { hub.commands--; }
  };
  /** A move the user asks for: keys typed from now on go to the record it reaches (type-ahead), not to the one left. */
  const userAttempt = (op: () => Promise<boolean>): Promise<boolean> => {
    records.expectMove();
    // refused: the message box comes, the keys typed meanwhile are dropped and the status bar says so (they go nowhere, never into another box)
    return attempt(op, () => { if (dropTypedKeys() > 0) flashStatus('form.typeAheadDropped'); }).finally(() => records.endExpected());
  };
  const firstStop = () => { const d = shown.sections.find((s) => s.kind === 'detail'); return d ? tabSequence(d)[0] : undefined; };

  const edit = (f: SourceField, input: CellInput) => { records.edit(f.name, input); };
  const onFocusOf = (n: string) => {
    // given the focus back while its own check refuses (after the box): it keeps its value from before the entry, for Escape
    if (!ownRef.current[n]) atFocus.current[n] = unboundRef.current[n];
    lastFocused.current = n;
    lastOwn.current = n;
    setFocused(n);
  };
  /** A check that fails, each time the control is left (a datasheet cell: each time it is edited): its message box, and the
   *  focus stays in the control until the entry is fixed or undone (Access). */
  const checked = (c: ControlDef, restore?: () => void) => {
    if (!restore) typedIn.current.add(c.name);   // at once: a Tab or a move right after the edit settles it first (settle), Access's order
    // one turn of the control's events from now (a save or a move waits for it): its checks, then Before Update (cancelled: a pick or
    // a check box goes back to its value before, a typed text stays with the focus, nothing shown, Escape undoes; a save or a move
    // asks again), then After Update
    void hub.serial(async () => {
      const found = await queue(() => checkRule(c));
      const { err, quiet } = await notInList(c, found);
      setCalcTick((n) => n + 1);
      if (err) { if (!quiet) void showRefusal({ name: c.name, err }); return true; }
      if (quiet) return true;
      if (!typedIn.current.has(c.name) && !restore) return true;   // already settled by a save or a move
      if (!hub.has('BeforeUpdate', c) && !hub.has('AfterUpdate', c)) { typedIn.current.delete(c.name); return true; }
      if (!(await updated(c))) {
        if (restore) restore(); else typedIn.current.add(c.name);
        setCalcTick((n) => n + 1);
        focusBack(c.name);
      }
      return true;
    });
  };
  /** A datasheet cell edited: its value goes in, with what a pick or a check box needs to go back to its value before. */
  const edited = (c: ControlDef, apply: () => void, immediate: boolean) => {
    const s = records.snapshot;
    const f = s.info ? boundField(c, s.info) : null;
    const k = f ? Object.keys(s.pending).find((n) => sameName(n, f.name)) : undefined;
    const was = k === undefined ? undefined : s.pending[k];
    const u = unboundRef.current[c.name];
    apply();
    void raiseCtl('OnChange', c.name);   // Access: a changed cell raises On Change before its update events
    if (!immediate) { checked(c); return; }
    checked(c, () => {
      if (isUnbound(c)) {
        const { [c.name]: _, ...rest } = unboundRef.current;
        putUnbound(u ? { ...rest, [c.name]: u } : rest);
      } else if (f) {
        if (k === undefined) records.undoField(f.name); else records.edit(f.name, was ?? null, { silent: true });
        setTyped(c.name, undefined);
      }
    });
  };
  /** Escape: once, the control's change; again (nothing left on it), the whole record. */
  const undo = (c: ControlDef) => {
    // On Undo (it can cancel the undo): the form's event goes before the undo, on the queue of the other events
    if (hub.has('OnUndo')) { void hub.serial(async () => { if (!(await hub.raise('OnUndo'))) undoNow(c); return false; }); return; }
    undoNow(c);
  };
  const undoNow = (c: ControlDef) => {
    const s = records.snapshot;
    const f = s.info ? boundField(c, s.info) : null;
    const was = atFocus.current[c.name];
    typedIn.current.delete(c.name);   // undone: no update event on leaving it
    if (isUnbound(c) && unboundRef.current[c.name] !== was) {
      const { [c.name]: _, ...rest } = unboundRef.current;
      putUnbound(was ? { ...rest, [c.name]: was } : rest);
      const { [c.name]: _e, ...others } = ownRef.current;
      putOwn(others);   // its own error goes with it (never a field's of the same name)
    } else if (f && Object.keys(s.pending).some((k) => sameName(k, f.name))) {
      records.undoField(f.name);
      setTyped(c.name, undefined);
    } else {
      records.undoRecord();
      clearTyped();
    }
    setCalcTick((n) => n + 1);
  };
  /** A control's event, after those raised before it (a control: its own property; none: the form's). */
  const raiseCtl = (e: EventName, n?: string): Promise<boolean> => {
    const c = n === undefined ? undefined : byName.get(n);
    return hub.has(e, c) ? hub.serial(() => hub.raise(e, c)) : Promise.resolve(false);
  };
  /** Typed in a text box or a combo: its On Change now, its update events when it is left (or the record saved). */
  const input = (c: ControlDef) => {
    typedIn.current.add(c.name);
    editMode.current = c.name;
    void raiseCtl('OnChange', c.name);
  };
  /** A value chosen at once (check box, option group, list box, a combo's pick): Before Update (cancelled: the value before
   *  comes back), then After Update. */
  const update = (c: ControlDef, apply: () => void) => {
    const s = records.snapshot;
    const f = s.info ? boundField(c, s.info) : null;
    const k = f ? Object.keys(s.pending).find((n) => sameName(n, f.name)) : undefined;
    const was = k === undefined ? undefined : s.pending[k];
    const u = unboundRef.current[c.name];
    const wasMulti = s.multi[c.name]?.pending;
    apply();
    typedIn.current.delete(c.name);
    if (!hub.has('BeforeUpdate', c) && !hub.has('AfterUpdate', c)) return;
    void hub.serial(async () => {
      if (!(await beforeUpdate(c))) { await hub.raise('AfterUpdate', c); return true; }
      if (isUnbound(c)) {
        const { [c.name]: _, ...rest } = unboundRef.current;
        putUnbound(u ? { ...rest, [c.name]: u } : rest);
      } else if (f) {
        if (k === undefined) records.undoField(f.name); else records.edit(f.name, was ?? null, { silent: true });
        setTyped(c.name, undefined);
      } else if (multiSpecs[c.name]) records.undoMulti(c.name, wasMulti);
      setCalcTick((n) => n + 1);
      return false;
    });
  };
  /** The control left (its Enter fired): Before / After Update when typed in, On Exit, On Lost Focus. False: it keeps the focus
   *  (its Before Update or On Exit cancelled: the focus goes back to it). */
  const exitFrom = async (c: ControlDef): Promise<boolean> => {
    if (typedIn.current.has(c.name) && !(await updated(c))) { focusBack(c.name); return false; }   // the entry kept
    if (await hub.raise('OnExit', c)) { focusBack(c.name); return false; }
    entered.current = null;
    await hub.raise('OnLostFocus', c);
    return true;
  };
  /** The form the focus is in: this one, or the master a subform is in (the focus moving between them stays in the form). */
  const outerRoot = (): Element | null => {
    let r: Element | null | undefined = root.current;
    while (r?.parentElement?.closest('.frun')) r = r.parentElement.closest('.frun');
    return r ?? null;
  };
  /** R5: the focused text entry (a record move keeping the control) gets the caret of Behavior entering field. */
  const enterCaret = () => {
    const el = document.activeElement;
    if ((el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text')) && own(el)) el.setSelectionRange(...entryCaret(el.value.length, currentSettings().enterFieldBehavior));
  };
  const events = (c: ControlDef) => ({
    // clicked into a text entry: edit mode (R3), set before its focus; a press on a surface that takes no focus (a frame) changes nothing
    onMouseDown: (e: { target: EventTarget | null }) => { if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) editMode.current = c.name; },
    onFocus: () => {
      givenBack.current = entered.current === c.name && document.activeElement === blurred.current ? c.name : null;
      if (editMode.current !== c.name) editMode.current = null;   // reached by the keyboard (or a program): navigation
      onFocusOf(c.name);
      const from = away.current;
      away.current = null;
      // given back (its Exit or Before Update cancelled, its rule refused), or back from outside the form: no Enter again
      if (entered.current === c.name) return;
      typedIn.current.delete(c.name);
      void hub.serial(async () => {
        // the control the focus left the form from: left now (its Exit); cancelled, it takes the focus back
        const was = from !== null && entered.current === from ? byName.get(from) : undefined;
        if (was && !(await exitFrom(was))) return false;
        if (entered.current !== null) return false;   // the control left kept the focus: it is given back there
        entered.current = c.name;
        await hub.raise('OnEnter', c);
        await hub.raise('OnGotFocus', c);
        return true;
      });
    },
    onBlur: (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.closest('[inert]')) return;   // the window stood back (Python's veil takes the focus away, App gives it back): the control is not left
      blurred.current = e.target;
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;   // inside the same option group
      setFocused((v) => (v === c.name ? null : v));
      const check = queue(() => checkRule(c));
      // a message box taking the focus does not leave the control (Access's boxes take no focus); nor the focus leaving the
      // form (the ribbon, another document, the Navigation Pane): its Exit comes when another control of the form takes it
      const to = e.relatedTarget instanceof Element ? e.relatedTarget : null;
      const toBox = !!to?.closest('[aria-modal="true"]');
      const outside = !toBox && !(to && outerRoot()?.contains(to));
      if (outside && entered.current === c.name) away.current = c.name;
      leaving.current = hub.serial(async () => {
        const { err, quiet } = await notInList(c, await check);
        setCalcTick((n) => n + 1);
        // A check that fails, each time the control is left: its message box, and the focus stays (no Exit, Access)
        if (err) { if (quiet) focusBack(c.name); else void showRefusal({ name: c.name, err }); return false; }
        if (toBox || outside || entered.current !== c.name) return true;
        return exitFrom(c);
      });
    },
    // after the change the click made (a check box's update); a double click's second click is its On Dbl Click (Access)
    onClick: (e?: { detail: number }) => { if ((e?.detail ?? 0) <= 1) queueMicrotask(() => void raiseCtl('OnClick', c.name)); },
    onDoubleClick: () => { void raiseCtl('OnDblClick', c.name); },
    onKeyDown: (e: KeyboardEvent) => {
      // Access (measured): Enter makes a new line only in a text box whose Enter Key Behavior says so; a tall box left on Default gives
      // Enter to the Default button, or moves on, as any other control
      const newLine = e.target instanceof HTMLTextAreaElement && prop(c, 'EnterKeyBehavior') === 'newLine';
      // Access (measured): Enter gives the focus to the Default button (the entry in progress becomes the control's value, as on leaving
      // it) and clicks it, unless a button has the focus (it takes Enter itself) or Enter makes a new line there
      const byDefault = e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.defaultPrevented && c.kind !== 'commandButton'
        && !newLine ? formButton('Default') : undefined;
      if (byDefault) {
        e.preventDefault();
        byDefault.focus();
        byDefault.click();
      } else if (e.key === 'Escape') {
        // Access (measured): Esc undoes what it undoes without a Cancel button (the entry in progress; none: the record), then the
        // Cancel button gets the focus and is clicked; pressed again there, the record is undone and the button clicked again
        const cancel = formButton('Cancel');
        if (c.kind !== 'tabControl' || cancel) e.preventDefault();   // the strip holds no entry: the record stays as it is
        if (c.kind !== 'tabControl') undo(c);
        cancel?.focus();
        cancel?.click();
      } else if ((e.key === 'PageDown' || e.key === 'PageUp') && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();   // Access: the next or previous record, the focus staying in this control
        void userAttempt(() => (e.key === 'PageDown' ? records.next() : records.previous())).then((ok) => { if (ok) afterFrame(enterCaret); });
      } else if ((e.key === 'Home' || e.key === 'End') && e.ctrlKey !== e.metaKey && !e.shiftKey && !e.altKey) {   // Ctrl, or Cmd on macOS
        e.preventDefault();   // Access: the first field of the first record, the last field of the last record
        const first = e.key === 'Home';
        const d = shown.sections.find((x) => x.kind === 'detail');
        const seq = d ? tabSequence(d, pages) : [];
        const n = first ? seq[0] : seq[seq.length - 1];
        void userAttempt(() => (first ? records.first() : records.last())).then((ok) => { if (ok && n) afterFrame(() => focusCtl(n)); });
      } else if (e.key === 'Enter' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.target instanceof HTMLTextAreaElement) {
        e.preventDefault();   // Access: Ctrl+Enter makes a new line where Enter does not
        document.execCommand('insertText', false, '\n');   // ponytail: multi-line boxes only, an <input> holds no line break
      } else if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        void attempt(() => records.save(true)); // Save Record: sent again after a lost save too (C4 I1)
      } else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (tabFrom(c.name, e.shiftKey ? -1 : 1)) e.preventDefault();   // not a tab stop: the browser's order
      } else if (!e.defaultPrevented && !(c.kind === 'commandButton' && e.key === 'Enter') && !(c.kind === 'listBox' && e.key.startsWith('Arrow'))) {
        // Access's keys (O2 R3–R9): Enter, F2, the arrows; the keys a control owns (an option group's or a tab strip's arrows,
        // an open combo list, a list box's arrows, a button's Enter) never come here
        const el = e.target;
        const text = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text') ? el : null;
        const m = editKey({
          key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, composing: e.nativeEvent.isComposing || e.keyCode === 229,
          caret: text && { start: text.selectionStart ?? 0, end: text.selectionEnd ?? 0, length: text.value.length },
          editing: editMode.current === c.name, grid: false, continuous: view === 'continuous', multiline: el instanceof HTMLTextAreaElement, newLine,
        }, currentSettings());
        if (m.to === 'pass') return;
        if (m.to === 'field') { if (tabFrom(c.name, m.dir, { stop: m.stopAtEnds })) e.preventDefault(); return; }
        e.preventDefault();
        if (m.to === 'record') {
          // the same control on the next (past the last: the new one, when additions are allowed) or previous record; refused: the box, the focus stays
          void userAttempt(() => (m.dir < 0 ? records.previous() : records.snapshot.isNew ? records.newRecord() : records.next())).then((ok) => {
            if (!ok) return;
            editMode.current = null;   // reached by the keyboard: navigation
            afterFrame(() => { focusCtl(c.name); enterCaret(); });
          });
        } else if (m.to === 'caret' && text) {
          const n = text.value.length;
          text.setSelectionRange(m.at === 'end' ? n : 0, m.at === 'start' ? 0 : n);
          if (e.key === 'F2') editMode.current = editMode.current === c.name ? null : c.name;
        }
      }
    },
  });
  /** A subform at the end of its records (dir 1: the new record untouched, or the last one with no additions; dir -1: the first):
   *  Tab goes on to the master's next control rather than to another record. */
  const atEdge = (dir: 1 | -1): boolean => {
    const s = records.snapshot;
    return dir > 0 ? (s.isNew ? !s.dirty : s.index >= s.total - 1 && !s.canAdd) : s.index <= 0;
  };
  const tabOut = (dir: 1 | -1): boolean => {
    if (!embed || !atEdge(dir)) return false;
    embed.exit(dir);
    return true;
  };
  /** Tab from the stop `name`: the next stop that takes the focus (one that cannot is passed over); past the Detail's last, the
   *  next record (the new record saved first goes to another new record), or out of a subform at its end. False: not a stop.
   *  `stop` (an arrow with Cursor stops at first/last field, R8): past the Detail's first or last stop, nothing. */
  const tabFrom = (name: string, dir: 1 | -1, { stop = false } = {}): boolean => {
    const at = sequences.get(name);
    if (!at) return false;
    const from = document.activeElement;
    const tryFrom = (list: string[]) => list.some((n) => { focusCtl(n); return document.activeElement !== from; });
    const k = at.seq.indexOf(name);
    const ahead = dir > 0 ? at.seq.slice(k + 1) : at.seq.slice(0, k).reverse();
    if (tryFrom(ahead)) return true;
    const around = dir > 0 ? at.seq.slice(0, k) : at.seq.slice(k + 1).reverse();
    if (!at.detail) { tryFrom(around); return true; }
    if (stop) return true;
    const cycle = effectiveProp(doc.props, 'Cycle', 'form');
    if (cycle === 'currentPage') { const k = pageKey.get(name) ?? ''; tryFrom(around.filter((x) => (pageKey.get(x) ?? '') === k)); return true; }   // the same tab page (or outside any)
    if (cycle !== 'allRecords') { tryFrom(around); return true; }   // Cycle: Current Record / Current Page, back to the section's first stop
    // Measured in Access (posted Tab keys, hidden): past the last control of the last record (new row untouched, or no additions), a subform's Tab goes back to
    // the first control of the same record and never leaves the subform (Ctrl+Tab does). Shift+Tab is its mirror (by symmetry, Shift not postable): before the
    // first control of the first record it wraps to the last control of that record.
    if (embed && atEdge(dir)) { tryFrom(around); return true; }
    void userAttempt(() => (dir < 0 ? records.previous() : records.snapshot.isNew ? records.newRecord() : records.next())).then((ok) => {
      // unless the focus has left this form since (Enter out of a subform, pressed before this frame, placed it in the master)
      // once rendered, unless a later key or click came meanwhile (focusLater)
      if (ok) focusLater(() => {
        const now = document.activeElement;
        if (now === document.body || !!root.current?.contains(now)) tryFrom(dir > 0 ? at.seq : [...at.seq].reverse());
      });
    });
    return true;
  };

  // errors: under their control, else in the message bar
  const ctx: DisplayContext = useMemo(() => ({ lang, region: localeInfo(region) }), [lang, region]);
  const fieldDef = (name: string): FieldDef | undefined => { const f = info?.fields.find((x) => sameName(x.name, name)); return f && { name: f.name, props: f.props }; };
  const { byControl, orphan } = errorsByControl(snap.errors, doc, info ?? NO_INFO);
  const errors = {
    ...Object.fromEntries(Object.entries(byControl).map(([n, e]) => [n, fieldErrorParams(e, fieldDef(e.field), ctx, t).message])),
    ...Object.fromEntries(Object.entries(ownErrors).map(([n, e]) => [n, fieldErrorParams(e, undefined, ctx, t).message])),
  };
  const messages = orphan.map((e) => t('datasheet.fieldError', fieldErrorParams(e, fieldDef(e.field), ctx, t)));
  // Datasheet view: the first error, in tab order, under the grid (as the table's datasheet)
  const firstOwn = Object.keys(ownErrors).sort((a, b) => tabRank(a) - tabRank(b))[0];
  const firstBound = Object.keys(byControl).sort((a, b) => tabRank(a) - tabRank(b))[0];
  const sheetError = firstBound ? t('datasheet.fieldError', fieldErrorParams(byControl[firstBound], fieldDef(byControl[firstBound].field), ctx, t))
    : messages[0] ?? (firstOwn ? t('datasheet.fieldError', fieldErrorParams(ownErrors[firstOwn], undefined, ctx, t)) : null);

  // a rejected write: once, in a message box (a bc:readOnly one also makes the form read-only: snap.refused)
  useEffect(() => {
    if (snap.writeError === undefined || snap.writeError === shownError.current) return;
    shownError.current = snap.writeError;
    void showError(snap.writeError);
  }, [snap.writeError, showError]);

  // Back on this tab: the records are read again where the form stands (changed elsewhere meanwhile), nothing saved
  const wasActive = useRef(active);
  /** The form back on its tab: its last control takes the focus, unless the focus went to a text field meanwhile (a field the user or a
   *  spec filled: a late focus on the last control would take the keys and the entry from it). */
  const backFromTab = () => focusLater(() => {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a.matches('input, textarea, select, [contenteditable="true"]')) return;   // a field the user or a spec is typing in keeps it
    const n = lastFocused.current ?? firstStop();
    if (n && !document.querySelector('[aria-modal="true"]')) focusCtl(n);
  });
  const writtenWhileHidden = useWrittenWhileHidden(active);   // batch 35: nothing is read unless something was written while the tab was away
  useEffect(() => {
    const returned = active && !wasActive.current, left = !active && wasActive.current;
    wasActive.current = active;
    if (left && !embed) void raiseCtl('OnDeactivate');
    if (!returned) return;
    if (!embed) void raiseCtl('OnActivate');
    void writtenWhileHidden().then((written) => { if (written) void quiet(records.reload(), false); else backFromTab(); });
    if (!embed && formHoldsFocus(shown)) void raiseCtl('OnGotFocus');   // Access (measured): the form itself, when no control can take the focus
  }, [active, records]);   // eslint-disable-line react-hooks/exhaustive-deps -- raised when the tab comes back, with the form as it then is

  // a record being edited here or in a subform: the tab is dirty (its bullet; an action query on its sources is refused)
  const [subDirty, setSubDirty] = useState<Record<string, RecordSourceRef[]>>({});
  const dirtySources = [...(snap.dirty && liveSource ? [liveSource] : []), ...Object.values(subDirty).flat()];
  const dirtyKey = JSON.stringify(dirtySources);
  useEffect(() => { embed?.dirty(dirtySources); }, [embed, dirtyKey]);   // eslint-disable-line react-hooks/exhaustive-deps -- by their text
  useEffect(() => () => embed?.dirty([]), [embed]);
  // C3 R10: another workstation wrote: the records are read again where the form stands, unless a record is being edited here
  // or in a subform (a reload would save the subform's first); a refresh skipped so is run once that editing ends
  const editing = useRef(false);
  editing.current = dirtySources.length > 0;
  const missedRefresh = useRef(false);
  const refreshIfMissed = useCallback(() => {
    if (!missedRefresh.current || editing.current || records.snapshot.dirty) return;
    missedRefresh.current = false;
    void quiet(records.reload(), false);
  }, [records]);
  useEffect(() => onDataRefresh(() => { missedRefresh.current = true; refreshIfMissed(); }), [refreshIfMissed]);
  useEffect(() => { if (dirtySources.length === 0) refreshIfMissed(); }, [dirtyKey, refreshIfMissed]);   // eslint-disable-line react-hooks/exhaustive-deps -- by their text
  const tabId = tab?.id;
  const dispatch = tab?.dispatch;
  useEffect(() => { if (tabId) dispatch?.({ type: 'setDirty', id: tabId, dirty: dirtySources.length > 0, sources: dirtySources }); }, [dirtyKey, tabId, dispatch]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (tabId) dispatch?.({ type: 'setDirty', id: tabId, dirty: false }); }, [tabId, dispatch]);

  // ---- filters (A2's FilterState), sorts, ribbon
  const focusedField = (): { c: ControlDef; f: SourceField } | null => {
    const c = lastFocused.current ? byName.get(lastFocused.current) : undefined;
    const s = records.snapshot;
    const f = c && s.info ? boundField(c, s.info) : null;
    return c && f ? { c, f } : null;
  };
  /** The focus back on the form (after a ribbon command): the last control, else the Detail's first stop. */
  const back = () => focusLater(() => {
    const n = lastFocused.current ?? firstStop();
    if (n && !document.querySelector('[aria-modal="true"]')) focusCtl(n);
  });
  /** The filter (its criteria, and ApplyFilter's Where Condition, R14), on or off; false: refused (the record could not be saved). */
  const applyFilter = async (next: FilterState): Promise<boolean> => {
    await settle();
    const items = activeFilter(next) ?? [];
    const where = next.active ? next.applied : null;
    // On Apply Filter: ApplyType 1 applies a filter, 0 shows all the records; its Cancel keeps the form as it is
    if (hub.has('OnApplyFilter') && (await hub.raise('OnApplyFilter', undefined, { apply_type: items.length || where ? 1 : 0 }))) return false;
    const ok = await quiet(records.setFilter(items, where), false);
    const s = records.snapshot;
    if (ok || (JSON.stringify(s.filter) === JSON.stringify(items) && s.appliedFilter === where)) { filterRef.current = next; setFilterState(next); }
    if (ok) back(); else await showRefusal();
    return ok;
  };
  const setCriteria = async (field: string, criteria: string) => {
    let next: FilterState;
    try { next = withCriteria(filterRef.current, field, criteria); } catch (e) { await showError(e); return; }
    await applyFilter(next);
  };
  const menuAt = (id: CommandId) => {
    const r = commandAnchor(id)?.getBoundingClientRect() ?? root.current?.getBoundingClientRect();
    return { x: r?.left ?? 0, y: r?.bottom ?? 0 };
  };
  const fd = (f: SourceField): FieldDef => ({ name: f.name, props: f.props });

  const filterSelection = async () => {
    const at = focusedField();
    if (!at || !(await attempt(() => records.save()))) return;
    const s = records.snapshot;
    if (s.isNew || !s.info || s.index >= s.total) return;
    const value = s.values[s.info.fields.indexOf(at.f)] ?? null;   // the stored value (a Lookup: its bound value)
    try { selectionCriteria('equals', fd(at.f), value); } catch (e) { await showError(e); return; }
    const shown = controlTexts(at.c, at.f, value, undefined, display).display;
    const lookup = (at.c.kind === 'comboBox' || at.c.kind === 'listBox' ? listsNow.current[at.c.name]?.data.text : undefined) as ReadonlyMap<SqlValue, string> | undefined;
    setMenu({ kind: 'selection', field: fd(at.f), value, shown, lookup, ...menuAt('filterSelection') });
  };
  /** The right-click menu of a bound control (Form view) or a cell (Datasheet view): the control becomes the focused one; its
   *  filter items need the saved record (the new one has none). */
  const openControlMenu = async (name: string, at: { x: number; y: number }) => {
    if (!shortcutMenusOn()) return;
    lastFocused.current = name;
    const hit = focusedField();
    // the box and what is selected in it, read now: the awaits below let the focus and the selection move
    const input = () => { const e = ownOne<HTMLElement>(`[data-ctl="${CSS.escape(name)}"]`); return e?.matches('input, textarea') ? e : e?.querySelector<HTMLElement>('input, textarea'); };
    const box = input() as HTMLInputElement | HTMLTextAreaElement | null | undefined;
    const [a, b] = box && hit && !isRichBox(hit.c, hit.f) && typeof box.selectionStart === 'number' ? [box.selectionStart, box.selectionEnd ?? box.selectionStart] : [0, 0];
    const text = box && 'value' in box && (box.type === 'text' || box.tagName === 'TEXTAREA') ? box.value : '';
    const selection = view !== 'datasheet' && b > a ? { text: text.slice(a, b), atStart: a === 0, atEnd: b === text.length } : undefined;
    if (!hit) return;   // nothing is saved by the menu (Access): a command that needs the record (New Record, a sort, a filter) saves it when it is chosen
    const s = records.snapshot;
    const el = ownOne<HTMLElement>(`[data-ctl="${CSS.escape(name)}"]`);
    if (el && !el.contains(document.activeElement)) focusCtl(name);
    const field = fd(hit.f);
    const typed = Object.hasOwn(s.pending, hit.f.name);   // this field was typed in and is not saved: the entry is the value (a text), else none until it is saved
    let value: SqlValue | undefined = typed ? (cellKind(fd(hit.f)) === 'text' && hit.c.kind !== 'comboBox' && hit.c.kind !== 'listBox' ? String(s.pending[hit.f.name] ?? '') : undefined)
      : s.isNew || !s.info || s.index >= s.total ? undefined : s.values[s.info.fields.indexOf(hit.f)] ?? null;
    try { if (value !== undefined) selectionCriteria('equals', field, value); } catch { value = undefined; }   // a BLOB: no filter on it
    const lookup = (hit.c.kind === 'comboBox' || hit.c.kind === 'listBox' ? listsNow.current[hit.c.name]?.data.text : undefined) as ReadonlyMap<SqlValue, string> | undefined;   // the text a list shows, which a text filter compares
    const shown = value === undefined ? '' : lookup?.get(value) ?? controlTexts(hit.c, hit.f, value, undefined, display).display;
    const canPaste = (await api.app.readClipboard()) !== '';
    const en = controlEnabled(hit.c, s, hit.f);
    const editable = !ro && !en.disabled && !en.readOnly;
    const apply = (criteria: string) => void setCriteria(field.name, criteria);
    setCellMenu({ ...at, groups: cellMenuGroups(t, {
      field, value, shown, canPaste, canEdit: editable, form: view !== 'datasheet', selection, textual: !!lookup, filtered: filterRef.current.items.some((x) => sameName(x.field, field.name)), lang: i18.language,
      run: {
        period: (p) => apply(periodCriteria(p, weekStartOf(ctx.region.locale))), part: (x) => apply(partCriteria(x, field.name)),
        clip: (cmd) => { focusCtl(name); void api.app.edit(cmd); },
        sort: (dir) => void sortBy(dir),
        clearField: () => apply(''),
        pick: (kind) => { if (value !== undefined) apply(pickCriteria(kind, field, value, shown, lookup)); },
        typed: (kind) => void askTyped({ modal, t, field, kind, locale: ctx.region, lookup }).then((crit) => { if (crit !== null) apply(crit); else back(); }),
        selText: (kind, txt) => apply(lookup ? lookupTextCriteria(kind, field, txt, lookup) : typedCriteria(kind, field, txt)),
        // the selected text removed through the box's own input event (as typing does: the form's entry, its undo), not execCommand
        deleteText: () => {
          const i = input() as HTMLInputElement | HTMLTextAreaElement | undefined;
          if (!i || i.value !== text) return;
          i.focus();
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value')!.set!.call(i, text.slice(0, a) + text.slice(b));
          i.setSelectionRange(a, a);
          i.dispatchEvent(new Event('input', { bubbles: true }));
        },
      },
    }) });
  };
  useEffect(() => {   // Form view: a right-click on a bound control (the keyboard's menu key too: its own point is the control's)
    const el = root.current;
    if (!el) return;
    const onMenu = (e: MouseEvent) => {
      const at = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-ctl]') : null;
      if (!at || !own(at) || at.closest('[data-row-other]') || !shortcutMenusOn()) return;
      const n = at.dataset.ctl ?? '';
      const c = byName.get(n);
      const info = records.snapshot.info;
      if (!c || !info || !boundField(c, info)) return;
      e.preventDefault();
      const r = at.getBoundingClientRect();
      void openControlMenu(n, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom });
    };
    el.addEventListener('contextmenu', onMenu);
    return () => el.removeEventListener('contextmenu', onMenu);
  });
  const filterField = async () => {
    const at = focusedField();
    const ref = records.source;
    if (!at || !ref || !(await attempt(() => records.save()))) return;
    const current = filterRef.current.items.find((x) => sameName(x.field, at.f.name))?.criteria ?? '';
    let initial = current;
    try { if (current) initial = toDisplay(current, ctx, { criteria: true }); } catch { /* as stored */ }
    const validate = async (criteria: string): Promise<string | null> => {
      try {
        const params = records.sourceParams;
        await api.sources.page(ref, { offset: 0, limit: 1, filter: activeFilter(withCriteria(filterRef.current, at.f.name, criteria)), ...(params && { params }) });
        return null;
      } catch (e) {
        const m = errorMessage(e);
        return t(m.key, m.params);
      }
    };
    const criteria = await modal.custom<string>((close) => (
      <ExpressionBuilder ctx={{ ...ctx, fields: (records.snapshot.info?.fields ?? []).map((x) => x.name), criteria: true, fieldType: criteriaTypeOf(at.f.props.type) }} initial={initial} close={close} validate={validate}
        label={t('datasheet.filter.fieldLabel', { field: at.f.props.caption || at.f.name })} />
    ), { titleKey: 'datasheet.filter.fieldTitle' });
    if (criteria !== null) await setCriteria(at.f.name, criteria);
  };
  /** Home › Filter on the focused bound control: the column menu with its field's list (R14), under the form's other criteria. */
  const filterMenu = async (header?: { control: string; x: number; y: number }) => {
    if (header) lastFocused.current = header.control;   // a column header's drop-down (Datasheet view): that column's field, as the focused one
    const at = focusedField();
    const ref = records.source;
    if (!at || !ref || !(await attempt(() => records.save()))) return;
    const info = records.snapshot.info;
    if (!info) return;
    const read = records.valuesReader(at.f.name) ?? (() => Promise.reject(new Error('bc:noRecords'))); // no records read: no list
    setMenu(await fieldMenu(fd(at.f), header ?? menuAt('filter'), { ref, info, col: info.fields.indexOf(at.f), read,
      shown: (v) => controlTexts(at.c, at.f, v, undefined, display).display,
      criteria: filterRef.current.items.find((x) => sameName(x.field, at.f.name))?.criteria, built: built.current.get(at.f.name) }));
  };
  /** Home › Advanced: Filter By Form, Apply Filter/Sort, Advanced Filter/Sort, Save As Query (shared with the datasheet: filter-forms-run.tsx). */
  const [fbf, setFbf] = useState<FilterTab[] | null>(null);   // Filter By Form open, in place (FormFilterView / FilterByFormSheet): the tabs it starts with
  const fbfOpen = useRef(false);
  fbfOpen.current = fbf !== null;
  const fbfHandle = useRef<FilterByFormHandle>(null);
  const filterForms = async (cmd: FilterCommand) => {
    if (fbfOpen.current) { if (cmd === 'applyFilter') fbfHandle.current?.apply(); return; }
    const ref = records.source;
    if (!ref || !(await attempt(() => records.save()))) return;
    const info = records.snapshot.info;
    if (!info) return;
    if ((cmd === 'byForm' || cmd === 'advanced') && hub.has('OnFilter') && (await hub.raise('OnFilter', undefined, { filter_type: cmd === 'byForm' ? 0 : 1 }))) return;   // Cancel: the filter window does not open
    if (cmd === 'byForm') { setFbf(tabsOfState(filterRef.current)); return; }
    await runFilterCommand(cmd, filterHost(ref, info));
  };
  const filterHost = (ref: NonNullable<typeof records.source>, info: NonNullable<typeof records.snapshot.info>): FilterHost => {
    const host: FilterHost = {
      modal, t, ctx: { lang: langOf(), region: localeInfo(region) }, fields: info.fields.map(fd), source: ref.kind === 'sql' ? null : ref.name,
      state: filterRef.current, sort: records.snapshot.sort,
      values: async (name) => { const read = records.valuesReader(name); return read ? filterValues(read, info.fields.findIndex((x) => sameName(x.name, name)), { indexed: false, local: true, listIndexed: true, listNonIndexed: true, max: 1000 }) : null; },
      apply: async (next, sorts) => { if (sorts) await attempt(() => records.setSort(sorts)); await applyFilter(next); },
      picks: async (name) => {
        const f = info.fields.find((x) => sameName(x.name, name));
        if (!f?.props.lookup) return null;
        const table = f.origin?.table ?? (ref.kind === 'table' ? ref.name : null);
        if (!table) return null;
        const data = await api.rows.lookup(table, f.origin?.field ?? f.name).catch(() => null);
        return data?.rows.map((r) => ({ value: r.value, text: r.display[0] ?? String(r.value) })) ?? null;
      },
      showError, saved: (n) => dispatch?.({ type: 'objectSaved', kind: 'query', name: n }),
      openAdvanced: () => { if (dispatch && tabId) openFilterTab(dispatch, {
        originId: tabId, source: host.source, fields: host.fields, ctx: host.ctx, initial: tabsOfState(filterRef.current), initialSort: records.snapshot.sort,
        apply: async (tabs, sort) => { try { if (sort.length) await attempt(() => records.setSort(sort)); await applyFilter(stateOfTabs(tabs)); } catch (e) { await showError(e); } dispatch({ type: 'activate', id: tabId }); },
        saveQuery: (tabs, sort) => saveQuery(host, tabs, sort),
      }, (src) => t('datasheet.filterForm.tabName', { source: src, n: 1 })); },
    };
    return host;
  };
  const toggleFilter = () => { if (fbfOpen.current) { fbfHandle.current?.apply(); return; } const f = filterRef.current; if (f.items.length || f.applied) void applyFilter({ ...f, active: !f.active }); };

  const sortBy = async (dir: 'asc' | 'desc' | null) => {
    const at = focusedField();
    if (dir !== null && !at) return;
    if (await attempt(() => records.setSort(dir && at ? [{ field: at.f.name, dir }] : []))) back();
  };
  const newRecord = async () => {
    if (!(await userAttempt(() => records.newRecord()))) return;
    const n = firstStop();
    if (!n) return;
    focusCtl(n);   // at once: what is typed next goes there
    // again once rendered, unless the focus went elsewhere meanwhile (a click on another control: what is typed goes there)
    const put = document.activeElement;
    afterFrame(() => {
      if (document.activeElement === put || document.activeElement === document.body) focusCtl(n);
    });
  };
  /** `confirm` false: DeleteRecord after SetWarnings No (no confirmation). */
  const deleteRecord = async (confirm = true): Promise<boolean> => {
    flushCellEditor();
    const s = records.snapshot;
    if (s.busy) return false;   // a move under way (the datasheet refuses it the same way)
    const rec = records.currentRecord;   // the record deleted: never one that became current while the box was open
    if (s.isNew) { await quiet(records.deleteCurrent(rec), null); back(); return true; }   // the new record: its entry is undone
    // its subforms' entries first (refused: the focus stays on the one in error, nothing is deleted)
    for (const sf of [...subs.current.values()]) if (!(await sf.save())) return false;
    const table = s.info?.keyTable;
    // On Delete before the confirmation (cancelled: nothing is deleted)
    if (!table || !s.canDelete || (await hub.raise('OnDelete'))) { back(); return false; }
    // Before Del Confirm and After Del Confirm (measured in Access): around the confirmation, also when warnings are off (`confirm`
    // false: no box); never when the option Confirm record changes is off. Before Del Confirm cancelled: nothing deleted, status 1; its
    // code may set `response` to 0: no box, the record is deleted. After Del Confirm gets the status: 0 deleted, 1 cancelled by code
    // (or the delete refused), 2 by the user. ponytail: the record is still the current one in Before Del Confirm (in Access it has left
    // the form by then, the next one is current, and it comes back when the delete is cancelled): a delete undone after the fact if needed.
    const told = (await api.app.getSettings()).confirmRecordChanges;
    const args = { response: 1 };
    let status = 0;
    if (told && await hub.raise('BeforeDelConfirm', undefined, args)) status = 1;
    else if (confirm && !(told && args.response === 0) && !(await confirmDelete(modal, table, 1))) status = 2;
    const r = status === 0 ? await quiet(records.deleteCurrent(rec), null) : null;
    if (r && !r.ok) await showRelatedRefusal(modal, r);
    back();   // deleted (on the next record) or refused: back to the form
    if (told) await hub.raise('AfterDelConfirm', undefined, { status: status || (r?.ok ? 0 : 1) });
    return !!r?.ok;
  };

  const dragged = useRef<Record<string, number>>({});   // les largeurs (px) tirées en Feuille de données de l'onglet, pas encore enregistrées
  const [kept, setKept] = useState<Record<string, number>>({});   // celles enregistrées : la définition chargée ici est périmée jusqu'à sa relecture
  /** Oui : la définition stockée maintenant (relue), seul ColumnWidth change. */
  // the sort and filter the form opened with, to see whether the user changed them (Access asks to save the design of the form then)
  const currentView = () => ({ sort: records.snapshot.sort, filter: filterRef.current });
  const openedView = useRef<string | null>(null);
  const movedCols = useRef<string[] | null>(null);   // the Datasheet-view columns moved by dragging: kept in the controls' Column Order
  if (openedView.current === null && records.snapshot.info) openedView.current = viewKey(currentView());
  const viewChanged = () => !ro && !!design && openedView.current !== null && openedView.current !== viewKey(currentView());
  const saveWidths = async (widths: Record<string, number>): Promise<boolean> => {
    try {
      const stored = (await api.objects.get('form', name)).definition as DesignDoc;
      const def = withKeptView(withColumnWidths(movedCols.current ? withColumnOrder(stored, movedCols.current) : stored, widths), viewChanged() ? currentView() : null);
      const r = await api.objects.save('form', name, def, name);
      if (!r.ok) { await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: `dialog.op.${r.reason}`, buttons: ['ok'] }); return false; }
      setKept((k) => ({ ...k, ...widths }));
      openedView.current = viewKey(currentView());
      movedCols.current = null;
      return true;
    } catch (e) { await showError(e); return false; }
  };
  /** Les largeurs tirées dans ses sous-formulaires (imbriqués compris), enregistrées avec les siennes à la question du formulaire principal. */
  const subLayout = {
    get dirty() { return [...subs.current.values()].some((s) => s.layoutDirty()); },
    async save() { for (const s of [...subs.current.values()]) if (!(await s.saveLayout())) return false; return true; },
    drop() { for (const s of [...subs.current.values()]) s.dropLayout(); },
  };
  const ownLayout = {
    dirty: () => Object.keys(dragged.current).length > 0 || !!movedCols.current || subLayout.dirty,
    save: async (): Promise<boolean> => {
      if (!(await subLayout.save())) return false;
      const w = dragged.current;
      if (ro || !design || (!Object.keys(w).length && !movedCols.current)) return true;
      dragged.current = {};   // pris avant l'attente : une fermeture qui chevauche ne redemande pas
      if (await saveWidths(w)) return true;
      dragged.current = { ...w, ...dragged.current };
      return false;
    },
    drop: () => { subLayout.drop(); dragged.current = {}; movedCols.current = null; },
  };
  const closing = useRef(false);   // its On Close running
  /** Before the view goes: its subforms' records, then its own, are saved; refused, discarding is asked, as the datasheet does
   *  (on close: close anyway, the entry lost? — refused by an event: R8's question). Yes discards, No stays on the record in
   *  error. Closing: its On Close once its record is saved or discarded. */
  const leave = async (reason: 'mode' | 'close', target?: DocMode): Promise<boolean> => {
    if (reason === 'close' && closing.current) return true;   // CloseWindow in its own On Close: closed once, On Close not raised again
    for (const s of [...subs.current.values()]) if (!(await s.leave(reason))) return false;
    const settled = await settle();
    const saved = settled ? await quiet(records.save(), null) : false;
    if (saved === null) return false;   // asked while a Before event runs: it stays
    // Feuille de données d'un onglet : les largeurs tirées, une fois les enregistrements quittés (Oui/Non : oubliées)
    const layoutThenGone = async () => {
      // Formulaire <-> Feuille de données : l'onglet garde les largeurs, rien n'est demandé (Access ne demande qu'en quittant le formulaire ou vers Création/Page)
      if (reason === 'mode' && (target === 'run' || target === 'datasheet')) return gone();
      if (tab && !(await leaveSheetLayout({ widths: dragged.current, pending: viewChanged() || !!movedCols.current, messageKey: viewChanged() ? 'form.saveViewDesign' : 'form.saveLayout', readOnly: ro || !design, name, confirm: modal.confirm, save: saveWidths, others: subLayout }))) return false;
      if (tab) dragged.current = {};   // a subform's widths wait for the master's question
      return gone();
    };
    const gone = async () => {
      if (reason !== 'close') return true;
      closing.current = true;
      try {
        // Access: Unload (it can keep the form open), Deactivate, then Close (a subform has none of the first two)
        if (!embed) { if (await hub.raise('OnUnload')) return false; await hub.raise('OnDeactivate'); }
        await hub.raise('OnClose');
      } finally { closing.current = false; }
      return true;
    };
    if (saved) return layoutThenGone();
    const byEvent = !settled || records.snapshot.refusedByEvent;   // the macro has shown its own message (R8)
    if (!byEvent) await showRefusal();
    const r = await modal.confirm({ titleKey: 'datasheet.discardTitle',
      messageKey: reason !== 'close' ? 'datasheet.discard' : byEvent ? 'form.closeUnsaved' : 'form.closeDiscard',
      params: { name }, buttons: ['yes', 'no'], defaultButton: 'no' });
    if (r !== 'yes') return false;
    records.undoRecord();
    return layoutThenGone();
  };
  /** Its subforms' records, then its own: saved, or the refusal's message box (and false). */
  const saveAll = async (): Promise<boolean> => {
    for (const s of [...subs.current.values()]) if (!(await s.save())) return false;
    return attempt(() => records.save());
  };

  // the record commands (ribbon, Shift+F9), on this form; `run` sends them to the subform that has the focus (Access)
  const handlers: Record<string, () => unknown> = {
    newRecord, deleteRecord: () => deleteRecord(),
    undo: () => {
      const now = () => { records.undoRecord(); clearTyped(); typedIn.current.clear(); setCalcTick((k) => k + 1); };
      if (hub.has('OnUndo')) void hub.serial(async () => { if (!(await hub.raise('OnUndo'))) now(); return false; }); else now();
    },   // Quick Access Toolbar: the record's entry undone (Access)
    // a new or modified form run as it stands: Save saves its design once the record has nothing to save (Access)
    save: () => { const design = tabId && !records.snapshot.dirty ? unsavedDesignSave.get(tabId) : undefined; return design ? design() : attempt(() => records.save(true)); },
    sortAsc: () => sortBy('asc'), sortDesc: () => sortBy('desc'), sortClear: () => (records.dataEntry ? void attempt(() => records.setDataEntry(false)) : sortBy(null)),   // Remove Filter/Sort on a Data Entry form shows every record (Access)
    filter: () => filterMenu(), filterSelection, filterAdvanced: () => setMenu({ kind: 'advanced', ...menuAt('filterAdvanced') }), filterToggle: toggleFilter,
    refresh: () => refresh(true), find: () => { setFindTab('find'); setFinding((k) => k + 1); }, replace: () => { setFindTab('replace'); setFinding((k) => k + 1); },
  };
  /** Requery: saves first; lists read again (once: a save made by the requery has already read them). `ask` (Shift+F9, on this
   *  form or its master): the source's parameters asked again first, here then in each subform (Cancel keeps the records).
   *  `linkPending`: a subform whose master's values changed, read by its link effect (unless new values were given here). */
  async function refresh(ask: boolean, linkPending = false): Promise<boolean> {
    invalidateDomain();   // DSum, DLookup… of the controls are computed again (Access: Requery, Shift+F9)
    const saves = records.snapshot.saves;
    // a Filter By Form with a subform's criteria follows the data: its Where Condition is computed again
    const kept = filterRef.current;
    if (kept.active && kept.refresh) { const w = await kept.refresh(); if (w !== null && w !== kept.applied) await applyFilter({ ...kept, applied: w }); }
    if (ask && !(await saveAll())) return false;   // Access's order: the record being edited saved first, then the parameters asked
    const ps = records.snapshot.info?.parameters ?? [];
    const values = ask && ps.length ? await asker(modal, region)(ps) : undefined;
    if (values === null) return false;
    if (linkPending && !values) return true;
    if (!(await attempt(() => records.requery(values)))) return false;
    setChartTick((n) => n + 1);
    if (records.snapshot.saves === saves) setListTick((n) => n + 1);
    for (const sf of [...subs.current.values()]) await sf.requery(ask);   // its subforms too, on the same master record or not
    return true;
  }
  /** External Data › Export of a form: its record source as the form shows it (the filter and the sort in force, a Where Condition
   *  of its opening); the record being edited is saved first, as Access does. */
  const exportData = async (format: ExportFormat) => {
    const rq = records.request;
    if (!rq || rq.local) { await modal.confirm({ titleKey: exportTitleKey(format), messageKey: 'exchange.noSource', buttons: ['ok'] }); return; }
    if (!(await saveAll())) return;
    await exportSource(modal, { ref: rq.ref, ...(rq.sort.length ? { sort: rq.sort } : {}), ...(rq.filter.length ? { filter: rq.filter } : {}),
      ...(rq.where !== undefined ? { where: rq.where } : {}), ...(rq.params ? { params: rq.params } : {}) }, name, format);
  };
  const run = (cmd: string) => {
    const s = lastFocused.current ? subs.current.get(lastFocused.current) : undefined;
    if (s) s.run(cmd); else void handlers[cmd]?.();
  };
  // ---- the form actions of macros (its registered instance passes them on)
  /** A save, a move, a requery or a delete asked while a Before Update / Before Insert of the form runs: refused (Access 2115),
   *  never waited for (the event waits for the macro). */
  const notInBefore = () => { if (records.inBeforeEvent || inBefore.current) throw new Error('bc:saveDuringEvent'); };

  const allowFilters = effectiveProp(doc.props, 'AllowFilters', 'form') !== false;
  const hasFilter = filter.items.length > 0 || !!filter.applied;
  // A6: a rich text box that has the focus (or whose colour popup is open) gives the ribbon its text commands
  const [richPop, setRichPop] = useState<'fore' | 'back' | null>(null);
  const [richNow, setRichNow] = useState<RichState>({});
  const richFocus = (() => { const c = focused !== null ? byName.get(focused) : undefined; return !!c && !!info && isRichBox(c, boundField(c, info)); })();
  const richOn = (richFocus || richPop !== null) && !ro;
  useEffect(() => {
    if (!richFocus) return undefined;
    const update = () => setRichNow(richState());
    update();
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, [richFocus]);
  useEffect(() => (tabId && richFocus ? registerCommandStates(tabId, {
    textBold: { active: richNow.bold }, textItalic: { active: richNow.italic }, textUnderline: { active: richNow.underline },
    bullets: { active: richNow.bullets }, numbering: { active: richNow.numbering }, textDirection: { active: richNow.direction },
  }) : undefined), [tabId, richFocus, richNow]);
  // Toggle Filter follows the form that has the focus: this one, or the subform it is in (which reports its own)
  const [subFilters, setSubFilters] = useState<Record<string, boolean>>({});
  const focusedFilter = focused !== null && Object.hasOwn(subFilters, focused) ? subFilters[focused] : hasFilter;
  useEffect(() => { embed?.filter(focusedFilter); }, [embed, focusedFilter]);
  useEffect(() => {
    if (!tabId) return undefined;
    const on = (cmd: string) => () => cmds.current.run(cmd);
    return registerCommands(tabId, {
      // read-only (also a refused write before the session says so): no record command
      ...(ro ? {} : { newRecord: on('newRecord'), deleteRecord: on('deleteRecord'), undo: on('undo') }),
      ...(!ro || unsavedDesignSave.has(tabId) ? { save: on('save') } : {}),   // read-only source: Save still saves a new or modified design
      find: on('find'),   // the form that has the focus: this one or the subform it is in (run)
      ...(ro ? {} : { replace: on('replace') }),
      ...(allowFilters ? {
        sortAsc: on('sortAsc'), sortDesc: on('sortDesc'), sortClear: on('sortClear'), filter: on('filter'), filterSelection: on('filterSelection'),
        filterAdvanced: on('filterAdvanced'), ...(focusedFilter ? { filterToggle: on('filterToggle') } : {}),
      } : {}),
      refresh: on('refresh'),
      exportText: () => cmds.current.exportData('text'), exportExcel: () => cmds.current.exportData('excel'), exportXml: () => cmds.current.exportData('xml'),
      exportPdf: () => cmds.current.exportData('pdf'), exportMore: () => moreExport(modal, 'form', name, cmds.current.exportData),
      ...(richOn ? {
        textBold: () => runRich('bold'), textItalic: () => runRich('italic'), textUnderline: () => runRich('underline'), bullets: () => runRich('bullets'),
        numbering: () => runRich('numbering'), indentIncrease: () => runRich('indentIncrease'), indentDecrease: () => runRich('indentDecrease'),
        textDirection: () => runRich('direction'), textFontColor: () => setRichPop('fore'), textHighlight: () => setRichPop('back'),
      } : {}),
    });
  }, [tabId, ro, focusedFilter, allowFilters, records, richOn]);
  useEffect(() => (tabId ? registerModeGuard(tabId, (reason, target) => cmds.current.leave(reason, target)) : undefined), [tabId]);
  // Undo: a record being edited. New and Delete follow what the form and its source allow (Allow Additions, Allow Deletions, an updatable source): the entry of a new record can still be dropped
  const canNew = snap.canAdd, canDelete = snap.canDelete || (snap.isNew && snap.dirty);
  useEffect(() => (tabId ? registerCommandStates(tabId, { undo: { enabled: snap.dirty }, newRecord: { enabled: canNew }, deleteRecord: { enabled: canDelete } }) : undefined), [tabId, snap.dirty, canNew, canDelete]);

  // a subform: the master's moves save its record first; it follows the master's record (its record saved before it reads
  // again); its master drives it through `api`
  useEffect(() => embed?.master.addLeaveHook(() => cmds.current.saveAll()), [embed?.master]);
  const linkKey = embed && embed.childFields.length ? JSON.stringify(embed.values) : null;
  const applied = useRef('null');   // the records start with no master values
  const appliedNew = useRef(false);   // ... and no new master
  // on a page not shown, code may have read it for a later master record (follow): its page showing compares again
  const hiddenPage = useContext(HiddenPage);
  const badLink = !!embed && embed.childFields.length > 0 && snap.status === 'ready'   // (a source that cannot be read says so)
    && (!info || embed.childFields.some((n) => !info.fields.some((f) => sameName(f.name, n))));
  useEffect(() => {
    const isNew = !!embed?.masterNew.isNew;
    if (linkKey === null || !info || badLink || (applied.current === linkKey && appliedNew.current === isNew)) return;
    const key = linkKey;
    applied.current = key;
    appliedNew.current = isNew;
    // refused (its record cannot be saved): tried again after its next save or once its entry is undone; read again with the focus in it (entered while the
    // master's new record was being saved): the focus on its control, on its first record or its new record. Overtaken by a
    // later link read (false too): not a refusal, that read's key stands
    void attempt(() => records.setLink(embed!.values, embed!.masterNew)).then((ok) => {
      if (!ok) { if (applied.current === key) applied.current = 'stale'; }
      // (the focused cell may have gone with the rows read again: the focus is then nowhere)
      else if (embed!.focusWanted() || root.current?.closest('.frun-subform')?.contains(document.activeElement)) focusLater(() => cmds.current.focusIn());
    });
  }, [linkKey, embed?.masterNew.isNew, info, badLink, snap.saves, snap.dirty, hiddenPage]);   // eslint-disable-line react-hooks/exhaustive-deps -- dirty: retried once undone
  useEffect(() => {
    if (!embed) return undefined;
    embed.register({
      run: (cmd) => cmds.current.run(cmd), leave: (reason) => cmds.current.leave(reason), save: () => cmds.current.saveAll(),
      focusIn: () => cmds.current.focusIn(),
      layoutDirty: () => cmds.current.ownLayout.dirty(), saveLayout: () => cmds.current.ownLayout.save(), dropLayout: () => cmds.current.ownLayout.drop(),
      // its master's Requery: read again, unless the master's values changed and no new parameters were given (its link effect reads it then)
      requery: (ask) => cmds.current.refresh(ask, embed.childFields.length > 0 && JSON.stringify(embed.current()) !== applied.current),
      follow: () => cmds.current.follow(),
    });
    return () => embed.register(null);
  }, [embed]);

  // F5 (Access): the record number box, its text selected (a document's form, not a subform's)
  useEffect(() => {
    if (!active || !tabId) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'F5' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('[aria-modal="true"]')) return;
      const input = ownOne<HTMLInputElement>('[data-testid="nav-record-input"]');
      if (!input) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, tabId]);

  // The record keys of Access's forms, as the datasheet's (record-keys.ts): Ctrl++ and Ctrl+- (new, delete), Ctrl+' (the previous record's value), Ctrl+; and
  // Ctrl+: (date, time), Ctrl+Alt+Space (the default value), Shift+F2 (Zoom). The ones typed into a box go in as typed there (its update events follow).
  const recordKeyAct = useRef<(e: globalThis.KeyboardEvent) => boolean>(() => false);
  recordKeyAct.current = (e) => {
    const a = recordKey(e);
    if (!a || !['newRecord', 'deleteRecord', 'valueAbove', 'dateNow', 'timeNow', 'defaultValue', 'zoom'].includes(a)) return false;
    if (ro || document.querySelector('[aria-modal="true"]')) return false;
    if (a === 'newRecord') { if (records.snapshot.canAdd) void newRecord(); return true; }
    if (a === 'deleteRecord') { if (records.snapshot.canDelete) void deleteRecord(); return true; }
    const el = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement ? e.target : null;
    const c = el ? byName.get(el.closest<HTMLElement>('[data-ctl]')?.dataset.ctl ?? '') : undefined;
    const f = c && info ? boundField(c, info) : null;
    if (!el || !c || el.readOnly || el.disabled) return false;
    const put = (text: string, all: boolean) => { if (all) el.select(); document.execCommand('insertText', false, text); };
    if (a === 'zoom') {
      if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement && el.type === 'text')) return false;
      void modal.custom<string>((close) => <ZoomBox text={el.value} readOnly={false} close={close} />, { titleKey: 'ribbon.cmd.zoom' }).then((next) => {
        if (next !== null && next !== el.value) { el.focus(); put(next, true); }
      });
      return true;
    }
    if (!f || f.props.type === 'autoNumber' || f.props.type === 'attachment') return false;
    if (a === 'dateNow' || a === 'timeNow') { const t = nowText(f, a === 'dateNow' ? 'date' : 'time', region, new Date()); if (t === null) return false; put(t, false); return true; }
    const at = records.snapshot.index - 1, k = info ? info.fields.indexOf(f) : -1;
    if (a === 'valueAbove') {
      const prev = at >= 0 && !records.snapshot.isNew ? records.row(at)?.[k] : at >= -1 && records.snapshot.isNew ? records.row(records.snapshot.total - 1)?.[k] : undefined;
      if (prev === undefined) return true;
      put(editText(f, prev, region), true);
      return true;
    }
    void controlDefaults(all, info ?? NO_INFO, base).then((d) => { const v = d[f.name]; put(editText(f, v === undefined ? null : (v as SqlValue), region), true); });
    return true;
  };
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !(e.target instanceof Element) || !own(e.target)) return;
      if (recordKeyAct.current(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);   // eslint-disable-line react-hooks/exhaustive-deps -- recordKeyAct is the latest render's

  const view = mode === 'embedded' ? initialView(doc) : runViewFor(mode, doc);
  hub.form = buildFormActions({ hub, records, all, region, base, display, ro, view, root, pages, shownByName, multiSpecs, unboundRef, putUnbound, listsNow, listWork, listParams, filterRef, foundIn, lastFocused, leaving, selection, selectionSeen, typedIn, printingAll, subs, subForms, setCalcTick, setChartTick, setListTick, setSelectedTick, setPrintRows, setPage, recKey, notInBefore, settle, attempt, focusCtl, focusedField, applyFilter, deleteRecord, refresh, clearTyped });
  // Type-ahead (Access): the keys typed while a move the user asked for is under way (New Record, Next, Page Down…) go to the
  // record it reaches, in the control focused there (its text replaced, caret at the end); dropped, with a word in the status bar, when the
  // move does not reach it, or on Enter, Tab, Escape, a click or the focus leaving the form. Not in Datasheet view (the grid's keys).
  // Only the form whose move is under way has keys to take: the others let them through. Every user move goes through
  // userAttempt (a Continuous Forms row or a datasheet row too: the grid's own keys are never taken, see onKey).
  const ahead = useRef<string | null>(null);   // the keys handed over, applied once the focus has settled on the record reached
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const dropped = () => flashStatus('form.typeAheadDropped');
    const isText = (e: Element | null): e is HTMLInputElement | HTMLTextAreaElement =>
      e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && e.type === 'text');
    const apply = () => {
      const text = ahead.current;
      ahead.current = null;
      if (!text) return;
      let target = document.activeElement;
      if (!isText(target) || !own(target)) {
        const n = records.snapshot.isNew ? firstStop() : lastFocused.current ?? firstStop();
        if (n) focusCtl(n);
        target = document.activeElement;
      }
      if (!isText(target) || !own(target) || target.readOnly || target.disabled) { dropped(); return; }
      // where Behavior entering field puts them (O2 R5: the whole field replaced, or inserted at its start or end); through the
      // control's own onChange (AutoExpand, typed text…)
      const [a, b] = entryCaret(target.value.length, currentSettings().enterFieldBehavior);
      const value = target.value.slice(0, a) + text + target.value.slice(b);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, value);
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.setSelectionRange(a + text.length, a + text.length);
    };
    records.setTypeAheadHandler(({ text, applied }) => {
      if (!applied) { dropped(); return; }
      ahead.current = text;   // after the view's own focus move (a frame after the move ends)
      requestAnimationFrame(() => requestAnimationFrame(apply));
    });
    const stop = () => { records.cancelTypeAhead(); if (ahead.current) { ahead.current = null; dropped(); } };
    const onKey = (e: globalThis.KeyboardEvent) => {
      // this form's keys (not its grid's), or keys sent from outside any form and any field (a ribbon button clicked)
      const at = e.target instanceof Element ? e.target : null;
      if (!at || (own(at) ? !!at.closest('.ds-grid') : !!at.closest('.frun, [aria-modal="true"], input, textarea, select, [contenteditable]'))) return;
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') { stop(); return; }
      if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      if (ahead.current !== null) ahead.current = (ahead.current + e.key).slice(0, 64);   // handed over, not yet applied
      else if (!records.typeAhead(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onFocus = (e: globalThis.FocusEvent) => { if (!(e.target instanceof Node && el.contains(e.target))) stop(); };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', stop, true);
    document.addEventListener('focusin', onFocus, true);
    return () => {
      records.setTypeAheadHandler(null);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', stop, true);
      document.removeEventListener('focusin', onFocus, true);
    };
  }, [records, view]);   // eslint-disable-line react-hooks/exhaustive-deps
  const columns = useMemo(() => datasheetColumns(shown, info ?? NO_INFO).map((c) => { const w = dragged.current[c.control] ?? kept[c.control]; return w ? { ...c, width: w } : c; }), [shown, info, kept, view]);   // + les largeurs tirées : la Feuille de données se remonte au retour de l'affichage Formulaire
  // Continuous Forms: the record changed with the focus left on the row it was on (Page Down, its record selector): the same
  // control on the current record keeps it, so that typing goes on there
  useEffect(() => {
    const el = document.activeElement;
    const n = el?.closest('[data-ctl]')?.getAttribute('data-ctl');
    if (n && el?.closest('[data-row-other]') && own(el)) focusCtl(n);
  }, [snap.index, snap.isNew]);
  const wasView = useRef(view);
  useEffect(() => {   // Form view <-> Datasheet view: the focus follows, on the same control
    if (wasView.current === view) return;
    wasView.current = view;
    if (active) back();
  }, [view]);

  /** The focus entering a subform: the master's modified record is saved first; refused, the focus goes back to the master (the
   *  box has put it on the control in error, else on its last control). */
  const enterSub = async (n: string): Promise<boolean> => {
    if (!records.snapshot.dirty) return true;
    if (await attempt(() => records.save())) return true;
    const frame = ownOne<HTMLElement>(`[data-ctl="${CSS.escape(n)}"]`);
    if (frame?.contains(document.activeElement)) {
      const back = lastOwn.current ?? firstStop();
      if (back) focusCtl(back);
    }
    return false;
  };
  /** The focus in this form (entered while the master's record was saved): only when it is nowhere now, never over a cell the user has
   *  clicked or a control a key has moved to since. */
  const focusIn = () => {
    const a = document.activeElement;
    if (a && a !== document.body && root.current?.contains(a)) return;
    const n = lastFocused.current ?? firstStop();
    if (n) focusCtl(n);
  };
  // the latest of these for the effects and the subforms' callbacks (declared here, read only once rendered)
  /** Before a tab control shows another page: the subforms of the page it leaves saved (the focus leaves them; they stay loaded); refused: it stays. */
  const leavePage = async (tc: string, page: number): Promise<boolean> => {
    if (byName.get(tc)?.kind === 'navigationControl') return (await subs.current.get(tc)?.save()) ?? true;   // D4: the form of the tab left
    const on = (byName.get(tc)?.children ?? []).filter((k) => (typeof k.props.PageIndex === 'number' ? k.props.PageIndex : 0) === page);
    for (const k of flattenControls(on)) {
      const sf = k.kind === 'subform' ? subs.current.get(k.name) : undefined;
      if (sf && !(await sf.save())) return false;
    }
    return true;
  };
  /** A subform on a page not shown, reached by code: its rows for the master's record now (its link effect then finds them applied when the page shows). */
  const follow = async (): Promise<void> => {
    const v = embed?.current() ?? null, key = JSON.stringify(v);
    if (!embed?.childFields.length || !info || badLink || applied.current === key) return;
    applied.current = key;
    if (!(await attempt(() => records.setLink(v, embed.masterNew))) && applied.current === key) applied.current = 'stale';
  };
  const cmds = useRef({ leave, run, saveAll, tabFrom, enterSub, focusIn, refresh, leavePage, ownLayout, follow, exportData });
  cmds.current = { leave, run, saveAll, tabFrom, enterSub, focusIn, refresh, leavePage, ownLayout, follow, exportData };
  const sub: SubformHost = useMemo(() => ({
    records, ancestors, path: hub.path, readOnly: ro, active, region, root,
    enter: (n) => cmds.current.enterSub(n),
    register: (n, a) => {
      if (a) { subs.current.set(n, a); return; }
      subs.current.delete(n);
      setSubFilters(({ [n]: _, ...rest }) => rest);
    },
    instance: (n, f) => { if (f) subForms.current.set(n, f); else subForms.current.delete(n); },
    loading: (on) => hub.subLoading(on),
    filterOf: (n, has) => setSubFilters((f) => (f[n] === has ? f : { ...f, [n]: has })),
    dirtyOf: (n, sources) => setSubDirty((d) => (JSON.stringify(d[n] ?? []) === JSON.stringify(sources) ? d : { ...d, [n]: sources })),
    leavePage: (tc, page) => cmds.current.leavePage(tc, page),
    follow: async (n) => { await subs.current.get(n)?.follow(); },
    exit: (n, dir) => { cmds.current.tabFrom(n, dir); },
    focusOf: (n) => { lastFocused.current = n; setFocused(n); },
  }), [records, JSON.stringify(ancestors), ro, active, region]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (snap.status === 'error' || badLink) {
    const m = sourceError(snap.error, doc);
    return (
      <div className="frun" ref={root} data-testid="form-run">
        {badLink
          ? <div className="frun-subform-error" role="alert" data-testid="form-subform-error">{t('form.subform.badLink')}</div>
          : <div className="doc-empty muted" role="alert" data-testid="form-run-error">{t(m.key, m.params)}</div>}
      </div>
    );
  }
  if (selectionSeen.current !== shownKey) { selectionSeen.current = shownKey; selection.current = null; }
  /** A long list: the next rows (a list box scrolled to its end) or the row of a value beyond the rows read; added after the rows already shown. */
  const growing = useRef(new Set<string>());
  const grow = (name: string, read: (l: ListState) => Promise<{ rows: LookupData['rows']; cells: SqlValue[][]; done?: boolean }> | undefined) => {
    const l = listsNow.current[name];
    const p = l && !growing.current.has(name) ? read(l) : undefined;
    if (!p) return;
    growing.current.add(name);
    void p.then((r) => {
      const cur = listsNow.current[name];
      if (!cur || !r.rows.length && !r.done) return;
      const rows = [...cur.data.rows, ...r.rows];
      listsNow.current = { ...listsNow.current, [name]: { ...cur, data: lookupList({ ...cur.data, rows }), options: listOptions({ ...cur.data, rows }), cells: [...cur.cells, ...r.cells], truncated: !r.done && cur.truncated } };
      setLists(listsNow.current);
    }).catch(() => undefined).finally(() => growing.current.delete(name));
  };
  const moreRows = (name: string) => grow(name, (l) => l.more?.());
  const valueRow = (name: string, v: SqlValue) => grow(name, (l) => (l.byValue && rowOfValue(l.data, v as CellInput, (w) => String(w)) < 0 ? l.byValue(v) : undefined));
  const x: RunCtx = { moreRows, valueRow, selected: selection.current === shownKey, snap, info, results, defaults: shownDefaults, display, t, focused, errors, stops, labels, id: (n) => `${viewId}-${n}`, edit, unbound, editUnbound, linkControl, events, givenBack: (n) => givenBack.current === n, pages, setPage, picks: hub.picks, setPicks: (n, r) => hub.setPicks(n, r), lists, typed: typedTexts, setTyped, sub, chart: { source: liveSource, params: records.sourceParams, version: snap.saves + chartTick },
    raise: raiseCtl, input, update, editMulti: (c, values) => { update(c, () => { records.editMulti(c.name, values); }); },
    // no Edit List Items without the designers (a runtime base, a browser), on a read-only base, nor with table design off in Datasheet view (as the datasheet)
    ...(design && !ro && currentUi().datasheetDesign ? { editList: (c: ControlDef) => { const e = lists[c.name]?.edit; return e ? () => setListDlg(e) : undefined; } } : {}) };
  /** Another record, made current; then the focus on `n` there (the control clicked: already focused), else on the last control. */
  const goRow = (i: number, n?: string) => void userAttempt(() => records.goTo(i)).then((ok) => {
    if (!ok) return;
    const target = n ?? lastFocused.current ?? firstStop();
    if (target) focusLater(() => { focusCtl(target); onFocusOf(target); });
  });
  /** Another row of Continuous Forms or of the datasheet: its values as read (blank while its page loads), its calculations,
   *  no entry, no error; focusing one of its controls makes it current. Unbound controls show the form's value, as in Access. */
  const rowCtx = (i: number): RunCtx => {
    const values = i >= snap.total ? newRowValues : records.row(i);
    return {
      ...x, results: values ? calcFor(values) : {}, defaults: {}, focused: null, errors: {}, typed: {}, other: true,
      snap: { ...snap, status: values ? snap.status : 'loading', index: i, isNew: i >= snap.total, values: values ?? [], pending: {}, dirty: false, errors: [], editable: false,
        multi: Object.fromEntries(Object.keys(multiSpecs).map((n) => [n, { held: values && i < snap.total ? records.multiOf(n, values) ?? null : [] }])) },
      id: (n) => `${viewId}-r${i}-${n}`, edit: () => {}, input: () => {}, update: () => {}, editMulti: () => {},
      events: (c) => ({ onFocus: () => goRow(i, c.name), onBlur: () => {}, onKeyDown: () => {} }),
    };
  };
  /** The Find dialog's search (O2 R10): the form's find, which makes the record found current, the record being edited saved
   *  first when it moves (refused: its message, and the search stops). « Document actif »: the control matched becomes the
   *  form's (the dialog keeps the focus; closed, it goes there). */
  const findHere = async (o: FindOptions): Promise<boolean> => {
    try {
      if (!(await hub.form!.find(o))) return false;
    } catch (e) {
      if (bcErrorCode(e) !== 'cantGoToRecord') throw e;
      await showRefusal();
      throw new Error('bc:saveRefused');
    }
    if (!o.onlyCurrentField && foundIn.current) lastFocused.current = lastOwn.current = foundIn.current;
    return true;
  };
  /** Replace (Find's Replace tab): the bound text boxes the user may edit: short or long text, not lookups, not rich text, not
   *  locked or disabled or hidden, not calculated; `Look In: current field` keeps the focused one. */
  const replaceTargets = (o: FindOptions) => {
    const info = records.snapshot.info;
    if (!info || ro) return [];
    const at = focusedField();
    const seen = new Set<SourceField>();
    return all.flatMap((c) => {
      const f = c.kind === 'textBox' ? boundField(c, info) : null;
      if (!f || seen.has(f) || (o.onlyCurrentField && at && at.f !== f)) return [];
      seen.add(f);
      const ce = controlEnabled(c, records.snapshot, f);
      if ((f.type !== 'shortText' && f.type !== 'longText') || f.props.lookup || isRichBox(c, f) || ce.disabled || ce.readOnly || prop(c, 'Visible') === false) return [];
      return [{ c, f, k: info.fields.indexOf(f) }];
    });
  };
  /** The text of a stored value (what Find compares), null when empty. */
  const textOfStored = (f: SourceField, v: SqlValue | undefined): string | null => {
    if (v === null || v === undefined) return null;
    const val = fromStored(f, v);
    return val === null ? null : toText(val, infoOf(region));
  };
  /** The matched text of `c` on the current record replaced as an edit of it: the control's update events, then the form's own
   *  rules at the save (like a typed entry). False when nothing changes. */
  const replaceIn = (c: ControlDef, f: SourceField, o: FindOptions, replaceWith: string, every: boolean): boolean => {
    const s = records.snapshot;
    const pend = Object.keys(s.pending).find((n) => sameName(n, f.name));
    const text = pend !== undefined ? String(s.pending[pend] ?? '') : textOfStored(f, s.values[s.info!.fields.indexOf(f)]);
    if (text === null || !matchText(text, o.what, o.match, o.matchCase, region)) return false;
    const next = replaceText(text, o, replaceWith, every);
    if (next === text) return false;
    update(c, () => { records.edit(f.name, next); });
    return true;
  };
  /** Replace One: the control the find stopped in, on the current record, when it still holds a match; then the next match is found. */
  const replaceOne = async (o: FindOptions, replaceWith: string): Promise<boolean> => {
    notInBefore();
    must(await settle(), 'actionCancelled');
    const t = replaceTargets(o).find((x) => x.c.name === foundIn.current);
    if (t && !records.snapshot.isNew && replaceIn(t.c, t.f, o, replaceWith, false)) {
      setCalcTick((n) => n + 1);
      // the record saved can move (a sorted form, a query's criterion): the one now at its place is searched too, not skipped
      const at = records.snapshot.index, id = records.snapshot.rowid;
      const orders = !!doc.props.OrderBy || doc.recordSource?.kind === 'query' || hasFilter;   // otherwise a save moves nothing: the record stays pending, as typed
      if (orders && !(await attempt(() => records.save()))) throw new Error('bc:saveRefused');   // its message is shown
      if (orders && (await records.find((_r, rid) => Object.is(rid, id), { from: at - 1, dir: 'down' })) !== at) {
        if (at > 0) { try { await hub.goToRecord('goTo', at); } catch (e) { if (bcErrorCode(e) !== 'cantGoToRecord') throw e; await showRefusal(); throw new Error('bc:saveRefused'); } } else return findHere({ ...o, search: 'all' });
      }
    }
    return findHere(o);
  };
  /** Replace All: every match of every record in the form's order, record by record; each is saved before the next (a refused
   *  save shows its message and stops it). ponytail: the count is the replacements made, a Before Update that cancels one still counts. */
  const replaceAll = async (o: FindOptions, replaceWith: string): Promise<number> => {
    notInBefore();
    must(await settle(), 'actionCancelled');
    const targets = replaceTargets(o);
    let count = 0, from = -1;
    const done = new Set<string>();   // the records written, by reference: a save can move one (a sorted form, a query's criterion), so the index is not the identity
    for (;;) {
      let want: RowRef = NaN;
      const i = await records.find((row, id) => { const hit = !done.has(String(id)) && targets.some(({ f, k }) => { const x = textOfStored(f, row[k]); return x !== null && matchText(x, o.what, o.match, o.matchCase, region); }); if (hit) want = id; return hit; }, { from, dir: 'down' });
      if (i === null) break;
      const s = records.snapshot;
      if (i !== (s.isNew ? s.total : s.index) || !Object.is(s.rowid, want)) {   // the record shown can be another one than the index says (a saved one that moved)
        try { await hub.goToRecord('goTo', i + 1); } catch (e) {
          if (bcErrorCode(e) !== 'cantGoToRecord') throw e;
          await showRefusal();
          throw new Error('bc:saveRefused');
        }
      }
      const id = records.snapshot.rowid;
      for (const { c, f } of targets) if (replaceIn(c, f, o, replaceWith, true)) count++;
      if (!(await attempt(() => records.save()))) throw new Error('bc:saveRefused');   // its message is shown
      done.add(String(id));
      from = (await records.find((_r, rid) => Object.is(rid, id), { from: i - 1, dir: 'down' })) === i ? i : -1;   // moved by its save: the walk starts again, the records done are skipped
    }
    setCalcTick((n) => n + 1);
    return count;
  };
  const filterState = !hasFilter ? 'none' : filter.active ? 'on' : 'off';
  const onGo = (row: number) => void userAttempt(() => records.goTo(row));
  const select = (ok: boolean) => { if (ok) hub.form?.selectRecord(); };   // after the save or move settled: the selection resets when the record key changes
  const onSelector = () => void (snap.dirty ? attempt(() => records.save(true)) : Promise.resolve(true)).then(select);
  const onRowSelector = (i: number) => void userAttempt(() => records.goTo(i)).then(select);
  const nav = { messages, filter: filterState, onGo, onNew: () => void newRecord(), onToggleFilter: toggleFilter } as const;
  return (
    <>
      {fbf && (() => {
        const ref = records.source, info = records.snapshot.info;
        if (!ref || !info) return null;
        const host = filterHost(ref, info);
        const close = () => { setFbf(null); back(); };
        // the filter is tried before it is applied: a refusal says its reason and the form stays as it was (never an « invalid request » in place of the records)
        const apply = async (tabs: FilterTab[], where: string | null, subs: Record<string, Record<string, string>>[], again: (() => Promise<string | null>) | null) => {
          try {
            const next = where ? { items: [], applied: where, active: true, tabs, subs, ...(again ? { refresh: again } : {}) } : stateOfTabs(tabs);
            await api.sources.page(ref, { offset: 0, limit: 0, ...(activeFilter(next) ? { filter: activeFilter(next)! } : {}), ...(where ? { where } : {}) });
            setFbf(null);
            await applyFilter(next);
          } catch (e) { await showError(bcErrorCode(e) === 'invalidArgument' ? new Error('bc:invalidFilter') : e); }
        };
        return view === 'datasheet'
          ? <FilterByFormSheet fields={host.fields} ctx={host.ctx} initial={fbf} values={host.values} picks={host.picks} handle={fbfHandle} onClose={close} onApply={(tabs) => void apply(tabs, null, [], null)} onSaveQuery={(tabs) => void saveQuery(host, tabs, host.sort)} />
          : <FormFilterView doc={shown} info={info} ctx={host.ctx} lists={x.lists} initial={fbf} values={host.values} handle={fbfHandle} onClose={close} onApply={(tabs, where, subs, again) => void apply(tabs, where, subs, again)} initialSubs={filterRef.current.subs} picks={host.picks} onSaveQuery={(tabs) => void saveQuery(host, tabs, host.sort)} />;
      })()}
      {!fbf && view === 'single' && <SingleFormView doc={shown} x={x} root={root} onSelector={onSelector} printRows={printRows} rowCtx={rowCtx} {...nav} />}
      {!fbf && view === 'continuous' && <ContinuousFormView doc={shown} x={x} rowCtx={rowCtx} printRows={printRows} root={root} onSelector={onSelector} onRowSelector={onRowSelector} onRow={(i) => goRow(i)} {...nav} />}
      {!fbf && view === 'datasheet' && (
        <FormDatasheet columns={columns} byName={byName} x={x} rowCtx={rowCtx} root={root} focusHook={focusHook} {...nav}
          ro={ro} locale={region} lang={lang} onRow={(i) => userAttempt(() => records.goTo(i))} onFocusControl={onFocusOf} onHeaderMenu={allowFilters ? (control, at) => void filterMenu({ control, ...at }) : undefined} onCellMenu={(control, at) => void openControlMenu(control, at)}
          onEdited={edited} onEscape={undo} onDeleteRecord={() => { if (!ro) void deleteRecord(); }} onSaveRecord={() => void attempt(() => records.save(true))} error={sheetError} name={name} onTabOut={embed ? tabOut : undefined} onAttachments={() => void records.reload()}
          onWidths={ro || !design ? undefined : (c, px) => { dragged.current = { ...dragged.current, [c]: px }; }}
          onOrder={ro || !design ? undefined : (names) => { movedCols.current = names; }} />
      )}
      {richPop && (
        <RibbonPopup anchor={richPop === 'fore' ? 'textFontColor' : 'textHighlight'} testId={`rich-${richPop}-menu`} role="dialog"
          labelKey={`ribbon.cmd.${richPop === 'fore' ? 'textFontColor' : 'textHighlight'}`} onClose={() => setRichPop(null)}>
          <Swatches testId={`rich-${richPop}-choices`} value={undefined}
            onPick={(color) => {
              const fore = richPop === 'fore';
              setRichPop(null);
              runRich(fore ? 'foreColor' : 'highlight', color ?? (fore ? getComputedStyle(root.current ?? document.body).color : 'transparent'));
            }} />
        </RibbonPopup>
      )}
      {finding > 0 && <FindDialog key={finding} find={findHere} initialTab={findTab} close={() => { setFinding(0); back(); }}
        replace={ro ? undefined : { one: replaceOne, all: replaceAll }} />}
      {cellMenu && <CellMenu menu={cellMenu} onClose={() => setCellMenu(null)} />}
      {listDlg && design && (
        <design.EditListDialog {...listDlg} locale={region} readOnly={ro}
          onClose={(saved) => {
            setListDlg(null);
            if (!saved) return;
            dispatch?.({ type: 'tableSaved', name: listDlg.table });
            setListTick((n) => n + 1);   // the lists are read again: this form and the controls that inherit follow
          }} />
      )}
      {menu && (
        <FilterMenu menu={menu} hasFilter={menu.kind === 'field' ? filter.items.some((x) => sameName(x.field, menu.field.name)) : hasFilter || fbf !== null}
          onPick={(kind: SelectionFilter) => { if (menu.kind !== 'selection') return; setMenu(null); void setCriteria(menu.field.name, pickCriteria(kind, menu.field, menu.value, menu.shown, menu.lookup)); }}
          onClear={() => { setMenu(null); void applyFilter(NO_FILTER); }} onCommand={(c) => { setMenu(null); void filterForms(c); }}
          onClose={(escaped) => { setMenu(null); if (escaped) back(); }}
          onSort={(dir) => { setMenu(null); void sortBy(dir); }}
          onClearField={() => { setMenu(null); if (menu.kind === 'field') void setCriteria(menu.field.name, ''); }}
          onTyped={() => { setMenu(null); void filterField(); }}
          onPeriod={(p) => { setMenu(null); if (menu.kind === 'field') void setCriteria(menu.field.name, periodCriteria(p, weekStartOf(ctx.region.locale))); }}
          onValues={(b) => {
            setMenu(null);
            if (menu.kind !== 'field') return;
            if (b) built.current.set(menu.field.name, b);
            void setCriteria(menu.field.name, b?.criteria ?? '');
          }} />
      )}
    </>
  );
}
