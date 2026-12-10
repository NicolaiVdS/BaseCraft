import type { SaveChoice } from './shell/SaveAsPage';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { isServerKind, type AppInfo, type ObjectSummary, type SessionState, type TableSummary, type ExportAccdbResult } from '../shared/api';
import { ExportReportDialog } from './shell/ExportReportDialog';
import { sameName } from '../shared/field-types';
import { formulaLang } from '../shared/i18n';
import { DEFAULT_STARTUP, hasStartup, type StartupOptions } from '../shared/startup';
import { api, setLoginPrompt, setPasswordPrompt } from './bridge';
import { applyUi } from './i18n';
import { activeDesign } from './design/active';
import { pythonHost } from './python/python-host';
import { clearUserFunctions, notifyUserFunctions, refreshUserFunctions } from './python/user-function-names';
import { clearRenumbered, KEY_NOTICES_EVENT } from './renumbered';
import { PythonVeil, usePythonRunning } from './python/PythonVeil';
import { dbHandlers } from './python/db-handlers';
import { docmdHandlers } from './python/docmd-handlers';
import { objectHandlers } from './python/object-handlers';
import { uiHandlers } from './python/ui-handlers';
import { hasPendingRow } from './import-text/wizard-model';
import { firstFreeName, formNames } from './form/form-def';
import { Backstage, type BackstageView, type Settings } from './shell/Backstage';
import { setTextOrder } from '../shared/expr/library';
import { compactMessage } from './shell/compact-message';
import { RepairReportDialog, RepairRunning } from './database-tools/RepairReportDialog';
import type { RepairResult } from '../shared/repair';
import { emitDataRefresh } from './shell/data-refresh';
import { invalidateDomain } from './expr/domain-cache';
import { Banners } from './shell/Banners';
import { UpdateBand } from './shell/UpdateBand';
import { DialogHost } from './shell/DialogHost';
import { DocumentTabs } from './shell/DocumentTabs';
import { OverlappingWindows, windowOps } from './shell/OverlappingWindows';
import { ExternalDataMenus, externalDataOps } from './shell/ExternalDataMenus';
import { parseFormDoc } from './form/form-def';
import { PopupHost } from './shell/PopupHost';
import { chrome, formWinOf, DEFAULT_WIN } from './shell/form-window';
import { askLogin } from './shell/LoginDialog';
import { ModalProvider, useErrorDialog, useModal } from './shell/Modal';
import { NavPane } from './shell/NavPane';
import { showNavigationOptions } from './shell/NavigationOptions';
import { DEFAULT_NAV_OPTIONS, groupObjects, isReadOnlySystemTable, weekStartOf, type NavObject, type NavOptions } from '../shared/nav-view';
import { copy as copyObjectAs, setNavImportText } from './shell/nav-menu-items';
import { setNavImportExcel } from './exchange/exchange-menu';
import { setNavLeaveTable } from './links/nav-menu-links';
import './query/nav-menu-query'; // after the foundation's items (a later registration wins by id)
import { setOpenTabs } from './query/run-action';
import { hasDocumentView } from './shell/document-views';
import { clearRecordClipboard } from './form/record-clipboard';
import { clearTempVars, macroNamesWithSubs, runMacroByName, setMacroShell } from './macro/macro-shell';
import { closeEmbeddedOf } from './macro/embedded';
import { formCancelled, whenFormOpened } from './form/form-instances';
import { base64ToBytes, bytesToBase64, storedIconPng } from './shell/app-icon';
import { SHIFT_GRACE_MS, shiftHeld } from './shell/shift-key';
import { applyBaseZoom, publishSettings, zoomBy, zoomLocked } from './settings-store';
import { baseUi, currentBaseOptions, publishBaseOptions, isRuntimeNow, publishRuntime, publishUi, runStartup, type StartupUi } from './shell/startup';
import { reportShown } from './report/report-events';
import { askMacroToRun } from './macro/RunMacroDialog';
import { handleAutoKey, refreshAutoKeys } from './macro/autokeys';
import { localeInfo } from '../shared/locale-format';
import { PRODUCT_TITLE_KEY, isRuntimeBase } from '../shared/product';
import './report/report-menu'; // A5's Navigation Pane items for reports (C6)
import './macro/macro-menu'; // B1's Navigation Pane items for macros (C6)
import './exchange/exchange-menu'; // A6's Navigation Pane items: Export (C6)
import { exportObjectAs, exportTitleKey, moreExport, runSavedExport, showLostResult } from './exchange/export';
import type { ExportFormat } from '../shared/exchange';
import { refreshForeign, setClip } from './exchange/object-clipboard';
import { runNavClipboard } from './shell/nav-menu';
import { showObjectProperties } from './shell/ObjectProperties';
import { dialogInFront, inertRef, setShellDispatch, useModalTab } from './shell/modal-tab';
import { Ribbon } from './shell/Ribbon';
import { toggleCollapsed } from './shell/ribbon-collapse';
import { cycle, focusNextRegion } from './shell/shell-keys';
import { JobVeil, useExportBlocking } from './exchange/ExportStatus';
import { standBack } from './exchange/job-gate';
import { BreakKey, useJobLine } from './shell/BreakKey';
import {
  SHELL_SCOPE, modeGuard, registerCommands, runCommand, flushBoxDrafts, setActiveCommandTab, setCommandContext, setCommandErrorHandler, type RibbonContext,
} from './shell/ribbon-model';
import { StatusBar, setStatusText } from './shell/StatusBar';
import { setRunNotifier } from './script-tx';
import { pickSource, setSourceHint } from './shell/SourcePicker';
import { selectedSource, sourceHint } from './shell/source-picker-model';
import { noteSubDesigns } from './design/sub-design';
import { appReducer, initialAppState, dialogActivates, editsDesign, hosted, isDoc, reopenMode, sameView, type AppAction, type DocKind, type DocTab } from './state/app-state';
import './shell/shell.css';

export function App() {
  return <ModalProvider><Shell /></ModalProvider>;
}

/** The window icon from a base's stored icon ('' : BaseCraft's); one that cannot be used leaves BaseCraft's, silently. `current`: still the base it was for.
 *  Resolves the icon as a data URL for the form and report tabs (O1 R10), null: BaseCraft's. */
async function applyIcon(appIcon: string, current: () => boolean): Promise<string | null> {
  try {
    const png = appIcon ? await storedIconPng(base64ToBytes(appIcon)) : null;
    if (current()) await api.app.setWindowIcon(png);
    return png && `data:image/png;base64,${bytesToBase64(png)}`;
  } catch {
    if (current()) await api.app.setWindowIcon(null).catch(() => {});
    return null;
  }
}

function Shell() {
  const { t, i18n } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [session, setSession] = useState<SessionState | null | undefined>(undefined); // undefined: not known yet
  // Runtime mode is per base: published during render so that every child reads it for this base (the designers are then null)
  const runtimeBase = isRuntimeBase(session?.path);
  publishRuntime(runtimeBase);
  const design = activeDesign();   // null for a runtime base (.basecraftr)
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [objects, setObjects] = useState<ObjectSummary[]>([]);
  const [navOptions, setNavOptions] = useState<NavOptions>(DEFAULT_NAV_OPTIONS); // the Navigation Pane's view, kept in the base
  const [backstage, setBackstage] = useState<BackstageView | null>(null);
  const modalTab = useModalTab();
  const [quietBase, setQuietBase] = useState(false);   // the open base has run its startup and has no form or macro of its own
  const [importing, setImporting] = useState<false | { appendTo?: string; source?: 'text' | 'excel' | 'xml'; file?: string }>(false);
  const [navSelection, setNavSelection] = useState<{ kind: string; name: string } | null>(null);
  const [navCount, setNavCount] = useState(0);   // objects selected in the pane: several are no single selection, but Cut, Copy and Paste act on them
  const [selectRequest, setSelectRequest] = useState<{ kind: string; name: string; n: number } | null>(null);   // a macro's SelectObject In Navigation Pane
  const [state, rawDispatch] = useReducer(appReducer, initialAppState);
  // The UI the base's startup options ask for (B3 R10), set by the startup sequence; the full UI otherwise (a runtime base: always run mode).
  const [uiState, setUi] = useState<StartupUi>(baseUi());
  // a runtime base is in run mode from its first render: the [path] effect sets the base UI one render later
  const ui = useMemo<StartupUi>(() => (runtimeBase && !uiState.runMode ? { ...uiState, ribbon: 'simplified', runMode: true } : uiState), [uiState, runtimeBase]);
  const [appTitle, setAppTitle] = useState(''); // the base's Application Title ('' : BaseCraft's)
  const [formIcon, setFormIcon] = useState<string | null>(null); // the base's icon on form and report tabs (O1 R10), null: their own
  /** The opening whose startup sequence ran (or runs); null: none yet for the open base. */
  const startedFor = useRef<{ path: string; ready?: boolean } | null>(null);
  /** Shift held on the click or key that asked for the opening (Backstage Recent, Open); read once by the sequence (R4). */
  const openShift = useRef(false);
  /** This opening's AutoExec, stopped on a blocked action: « Activer le contenu » runs it again once (R6). */
  const blockedAutoExec = useRef<string | null>(null);
  const live = useRef({ state, tables, objects, readOnly: false, navSelection, navCount: 0, session, settings, ui, navOptions });
  live.current = { state, tables, objects, readOnly: !!session?.readOnly, navSelection, navCount, session, settings, ui, navOptions };
  const pythonRunning = usePythonRunning(); // busy(): R4
  useEffect(() => api.exchange.onLostResult((r) => { void showLostResult(modal, r, () => { void dispatch({ type: 'listsChanged' }); void refreshTables(); void refreshObjects(); }); }), [modal]); // an export, a backup, Compact or Split whose page was reloaded: its end is told here
  const exporting = useExportBlocking();   // an export, a copy of the base, Compact or Split takes the window (JobVeil, job-gate): all but the status bar's line stands back
  // the veil makes the window inert, which takes the focus from the control being typed in (Python loading for an event of a key):
  // given back once the call ends, unless something else has it by then
  const lastFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const on = (e: FocusEvent) => { if (e.target instanceof HTMLElement && !e.target.closest('.export-jobs')) lastFocus.current = e.target; };
    document.addEventListener('focusin', on);
    return () => document.removeEventListener('focusin', on);
  }, []);
  // Values another program wrote that are one key in Access: the table left the key rule; told once per table and field
  const toldKeys = useRef(new Set<string>());
  useEffect(() => {
    const on = (e: Event) => {
      const list = (e as CustomEvent<{ table: string; field: string; values: string[] }[]>).detail.filter((c) => !toldKeys.current.has(`${c.table}.${c.field}`));
      list.forEach((c) => toldKeys.current.add(`${c.table}.${c.field}`));
      if (list.length) void modal.confirm({ titleKey: 'designer.textKeyTitle', messageKey: 'designer.textKeyCollisions', params: { list: list.map((c) => `${c.table}.${c.field}: ${c.values.map((v) => `“${v}”`).join(', ')}`).join(String.fromCharCode(10)), interpolation: { escapeValue: false } }, buttons: ['ok'] });
    };
    window.addEventListener(KEY_NOTICES_EVENT, on);
    return () => window.removeEventListener(KEY_NOTICES_EVENT, on);
  }, [modal]);
  useEffect(() => {
    const el = lastFocus.current;
    if (!pythonRunning && !exporting && el?.isConnected && (!document.activeElement || document.activeElement === document.body)) el.focus();
  }, [pythonRunning, exporting]);

  /** Bumped by each read and each settingsChanged broadcast: a read overtaken meanwhile is older, dropped. */
  const settingsGen = useRef(0);
  const refreshSettings = useCallback(async () => {
    const gen = ++settingsGen.current;
    const s = await api.app.getSettings();
    if (gen !== settingsGen.current) return;
    await applyUi(s.theme, s.uiLanguage);
    if (gen !== settingsGen.current) return;
    publishSettings(s);
    setSettings(s);
  }, []);

  const refreshTables = useCallback(async () => {
    try {
      setTables(await api.tables.list());
    } catch (e) {
      setTables([]);
      if (!/needsRecovery|noBase/.test(String(e))) void showError(e); // a base to recover is explained by its banner
    }
  }, [showError]);

  const refreshObjects = useCallback(async () => {
    try {
      setObjects(await api.objects.list());
    } catch (e) {
      setObjects([]);
      if (!/needsRecovery|noBase/.test(String(e))) void showError(e);
    }
  }, [showError]);

  /** The design's embedded macro tabs (R16) have their say first (their Save writes into the design), then a tick lets the design
   *  take what they wrote before its own guard reads it. False: one stays (it is shown). */
  const leaveEmbedded = async (owner: DocTab): Promise<boolean> => {
    const ids = closeEmbeddedOf(owner.id);
    const tabs = live.current.state.tabs.filter((x) => x.embedded !== undefined && ids.includes(x.embedded));
    for (const tab of tabs) {
      const guard = modeGuard(tab.id);
      if (guard && !(await guard('close'))) { rawDispatch({ type: 'activate', id: tab.id }); return false; }
    }
    // ponytail: one setTimeout(0) tick assumed enough for React to render the design's setProp (as the designs' flush() assumes);
    // a design-side "pending embedded saves" promise if a guard is ever seen reading stale state
    if (tabs.length) await new Promise((r) => setTimeout(r));
    return true;
  };

  // Every table change goes through here so that the navigation pane follows. A change of mode of an open document
  // (ribbon, status bar, navigation pane) first asks the document (a dirty design: "save first?"), after its embedded macros.
  // `apply` is that work; `dispatch` puts run mode's and a linked table's Design view first.
  const apply = useCallback((a: AppAction): void | Promise<boolean> => {
    if (a.type === 'setMode' || a.type === 'open') {
      const tabs = live.current.state.tabs;
      const tab = a.type === 'setMode' ? tabs.find((x) => x.id === a.id)
        : a.isNew || a.embedded ? undefined : tabs.find((x) => isDoc(x, a.kind, a.name));
      // a macro's Open with args in the same view reads the records again: the record being edited is saved (or asked) first;
      // in Dialog mode an open form is only activated (R12)
      const reload = a.type === 'open' && !!a.args;
      const activateOnly = a.type === 'open' && !!tab && dialogActivates(tab, a.args);
      const target = a.type === 'open' && tab ? reopenMode(tab, a.mode) : a.mode;
      const modeChanges = !!tab && !activateOnly && tab.mode !== target;
      const guard = tab && !activateOnly && (reload || modeChanges) ? modeGuard(tab.id) : undefined;
      // a form's Design <-> Layout views are one editor (L2): its embedded macros stay, its guard lets the switch through
      const owns = modeChanges && !sameView(tab.mode, target) && closeEmbeddedOf(tab.id).length > 0;
      if (guard || owns) { // A3: the promise tells whether the document let the change happen (openSqlView drops a refused request)
        return (async () => (!owns || await leaveEmbedded(tab!)) && (!guard || await guard('mode', target)))()
          .then((ok) => { if (ok) rawDispatch(a); return ok; }, (e) => { void showError(e); return false; });
      }
    }
    rawDispatch(a);
    if (a.type === 'tableSaved' || a.type === 'tableRenamed' || a.type === 'tableDropped' || a.type === 'listsChanged' || a.type === 'tableDescribed') void refreshTables();
    noteSubDesigns(a);   // the subform and subreport controls of the designers draw the saved design of their Source Object
    if (a.type === 'objectSaved' || a.type === 'objectRenamed' || a.type === 'objectDeleted' || a.type === 'listsChanged') void refreshObjects();
    // a renamed or deleted module must not stay importable from the running Python session
    if (a.type === 'listsChanged' || ((a.type === 'objectSaved' || a.type === 'objectRenamed' || a.type === 'objectDeleted') && a.kind === 'module')) void refreshUserFunctions().then((changed) => { if (!changed && a.type === 'objectSaved') notifyUserFunctions() }).catch(() => {}); // R5: a saved module with the same names has new bodies: calculated controls calculate again
    if ((a.type === 'objectRenamed' || a.type === 'objectDeleted') && a.kind === 'module' && pythonHost().state() !== 'off') void pythonHost().reset().catch(() => {});
  }, [refreshTables, refreshObjects, showError]);

  const dispatch = useCallback((a: AppAction) => {
    // R10: run mode has no Design view (nor Layout view, L2). Refused like a document that stays: nothing happens, and a macro's OpenForm fails (actionCancelled).
    if (live.current.ui.runMode && (a.type === 'open' || a.type === 'setMode') && (a.mode === 'design' || a.mode === 'layout')) return Promise.resolve(false);
    // a bc_ table has no Design view (nor any other view switch): the engine does not know it
    if ((a.type === 'open' && a.kind === 'table' && a.mode === 'design' && isReadOnlySystemTable(a.name)) || (a.type === 'setMode' && a.mode === 'design' && live.current.state.tabs.some((x) => x.id === a.id && x.kind === 'table' && isReadOnlySystemTable(x.name)))) return Promise.resolve(false);
    // C1 R8 (as Access): a linked table's structure belongs to its file: its Design view opens read-only, after a warning (No:
    // nothing happens), once its source answers (missing, password: told as its Datasheet tells it)
    if ((a.type === 'open' || a.type === 'setMode') && a.mode === 'design') {
      const { tabs } = live.current.state;
      const doc = a.type === 'open' ? (a.isNew ? undefined : a) : tabs.find((x) => x.id === a.id);
      const name = doc?.kind === 'table' ? doc.name : null;
      const shown = tabs.some((x) => x.kind === 'table' && x.mode === 'design' && name !== null && sameName(x.name, name)); // only activated
      if (name !== null && !shown && live.current.tables.some((x) => x.link && sameName(x.name, name))) {
        return (async () => {
          const r = await modal.confirm({ titleKey: 'link.designTitle', messageKey: 'link.designWarning', params: { name }, buttons: ['yes', 'no'], defaultButton: 'yes' });
          if (r !== 'yes') return false;
          await api.tables.design(name);
          return (await apply(a)) !== false;
        })().catch((e) => { void showError(e); return false; });
      }
    }
    return apply(a);
  }, [apply, showError, modal]);

  useEffect(() => {
    void refreshSettings();
    const off = api.base.onStateChanged(setSession);
    const offCrash = api.base.onHostCrashed(() => {
      void modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'dialog.error.hostCrashed', buttons: ['ok'] });
    });
    void api.base.state().then((s) => setSession((cur) => (cur === undefined ? s : cur)));
    // the base the system gave (command line, file association) that did not open: told as a Backstage Open's failure is
    // a file opened by double-click or the command line that is damaged: the repair is offered as in File › Open
    void api.base.openFailure().then((m) => { const d = m ? /bc:damaged\|([^]+)$/.exec(m) : null; if (d) void offerRepairRef.current(d[1]!.replace(/^["“]|["”]$/g, ''), true); else if (m) void showError(new Error(m)); }, console.error);
    return () => { off(); offCrash(); };
  }, [refreshSettings, modal, showError]);

  // a script's transaction is open: the main process holds back the writes that are not the script's, and says when one waits
  useEffect(() => {
    setRunNotifier((on) => api.app.scriptRun(on));
    const off = api.app.onScriptWaiting((w) => setStatusText(w ? t('status.scriptWaiting') : ''));
    return () => { setRunNotifier(null); off(); };
  }, [t]);
  // C3 R10: another workstation wrote: the open datasheets and forms read again
  useEffect(() => api.base.onDataChanged(() => { invalidateDomain(); emitDataRefresh(); }), []);
  // every settings write (language, theme, options, recent files) comes here: the one refresh per write
  useEffect(() => api.app.onSettingsChanged((s) => { settingsGen.current++; void applyUi(s.theme, s.uiLanguage); publishSettings(s); setSettings(s); }), []);

  // A different base: its documents start empty and the backstage gives way.
  const path = session?.path ?? null;
  useEffect(() => {
    rawDispatch({ type: 'reset' });
    setNavSelection(null); setNavCount(0);
    clearRecordClipboard(); clearTempVars(); // the record clipboard and TempVars live for the open base: closed, switched (Open, New, Save As)
    formCancelled(); reportShown(null, false); // a macro waiting for a form or a preview of the base gone fails (never hangs)
    if (path) setBackstage(null);
    // R11: every opening starts from the base UI (the full UI; for a runtime base, run mode) and the product's own title and icon; its own sequence runs next (below)
    startedFor.current = null;
    blockedAutoExec.current = null;
    const runtime = isRuntimeBase(path);   // per base: a .basecraftr file is a runtime base
    setQuietBase(false);
    publishUi(baseUi(runtime));
    publishBaseOptions(DEFAULT_STARTUP);
    applyBaseZoom(null);   // the base closed: the workstation's zoom is back
    setTextOrder('legacy');
    setUi(baseUi(runtime));
    setImporting(false);   // a wizard hidden on a runtime base must not come back on the next base
    if (runtime) setImmediate({ open: false, seen: false, focus: 0 });   // the Immediate window stays open across bases, as in Access, except into a runtime base
    rawDispatch({ type: 'setNav', visible: true, strip: true });
    setAppTitle('');
    setFormIcon(null);
    api.app.setWindowIcon(null).catch(() => {});
  }, [path]);

  // The startup sequence (R3), once per opening of a usable base (a base to recover: once recovered).
  useEffect(() => {
    if (!session || session.needsRecovery || startedFor.current?.path === session.path) return;
    const run: { path: string; ready?: boolean } = { path: session.path };
    startedFor.current = run;
    const shift = openShift.current;
    openShift.current = false;
    const stillCurrent = () => startedFor.current === run && live.current.session?.path === run.path;
    void (async () => {
      const [o, macros] = await Promise.all([api.base.startup(), api.objects.list('macro'), refreshUserFunctions().catch(() => {}), loadTextOrder()]); // R5: names known before AutoExec and the startup form
      if (!stillCurrent()) return;
      publishBaseOptions(o);
      const autoExec = macros.find((m) => sameName(m.name, 'AutoExec'))?.name ?? null;
      // (1) title and icon, also when bypassed (they hide nothing); a stored icon that cannot be used leaves BaseCraft's, silently
      setAppTitle(o.appTitle);
      if (o.appIcon) void applyIcon(o.appIcon, stillCurrent).then((url) => { if (o.iconForForms && stillCurrent()) setFormIcon(url); });
      // R4: decided once; the grace is waited for only when there is something to bypass. A runtime base has no bypass (B5).
      const runtime = isRuntimeBase(run.path);
      let bypass = !runtime && shift;
      if (!runtime && !bypass && hasStartup(o, !!autoExec)) {
        await new Promise((r) => setTimeout(r, SHIFT_GRACE_MS));
        bypass = shiftHeld();
      }
      if (!stillCurrent()) return;
      if (!bypass) applyBaseZoom(o);   // the base's own zoom, while it is open (the workstation's setting is never changed)
      const { autoExecBlocked } = await runStartup(o, autoExec, bypass, {
        // committed at once: the next action (run mode's Design refusal, the ribbon) sees the new UI
        setUi: (u) => { publishUi(u); flushSync(() => setUi(u)); run.ready = true; },
        setNav: (visible) => flushSync(() => rawDispatch({ type: 'setNav', visible, strip: visible })),
        openForm: async (name) => {
          const stored = (await api.objects.list('form')).find((f) => sameName(f.name, name))?.name;
          if (!stored) return 'notFound';
          const opened = whenFormOpened(stored);   // waited for before the dispatch: the form may mount and cancel before it resolves
          opened.catch(() => {});
          if ((await dispatch({ type: 'open', kind: 'form', name: stored, mode: 'run', quiet: true })) === false) return 'cancelled';   // a report opened in the first seconds stays in front (reports-01)
          return opened.then(() => 'opened' as const, () => 'cancelled' as const);
        },
        runAutoExec: (name) => runMacroByName(name),
        formNotFound: async (name) => {
          await modal.confirm({ titleKey: PRODUCT_TITLE_KEY, messageKey: 'startup.formNotFound', params: { name }, buttons: ['ok'] });
        },
        stillCurrent,
      }, runtime);
      run.ready = true;
      if (autoExecBlocked && stillCurrent()) blockedAutoExec.current = autoExec;
      if (stillCurrent() && !runtime && !hasStartup(o, !!autoExec)) setQuietBase(true);   // a base with no startup form or macro: the update question may show over it
    })().catch((e) => { if (stillCurrent()) void showError(e); });
  }, [session, dispatch, modal, showError]);

  const tablesKey = session ? `${session.path}|${session.readOnly}|${!!session.needsRecovery}` : '';
  useEffect(() => {
    if (tablesKey) { void refreshTables(); void refreshObjects(); void api.base.navOptions().then(setNavOptions, () => setNavOptions(DEFAULT_NAV_OPTIONS)); }
    else { setTables([]); setObjects([]); setNavOptions(DEFAULT_NAV_OPTIONS); }
  }, [tablesKey, refreshTables, refreshObjects]);

  // a rename or a delete moved the references kept in the base's nav options (main-process navRename / navForget): read them again
  const namesKey = [...tables.map((x) => `table:${x.name}`), ...objects.map((x) => `${x.kind}:${x.name}`)].join('|');
  useEffect(() => { if (tablesKey) void api.base.navOptions().then(setNavOptions, () => undefined); }, [namesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { document.title = session ? appTitle || `${session.fileName} – ${t(PRODUCT_TITLE_KEY)}` : t(PRODUCT_TITLE_KEY); }, [session, appTitle, t]);
  const active = state.tabs.find((x) => x.id === state.activeId) ?? null;
  /** A linked table's Design view (C1 R8): its source, the view read-only. */
  const linkedDesign = (tab: DocTab) => (tab.kind === 'table' && tab.mode === 'design' && !tab.isNew
    ? tables.find((x) => x.link && sameName(x.name, tab.name))?.link : undefined);
  useEffect(() => { setSourceHint(sourceHint(active, navSelection)); }); // pickSource's default preselection
  // what the base's startup options ask of the ribbon (B3 R10), the Query Builder's too: it does not depend on how the builder was reached
  const startupCtx = { ...(ui.ribbon === 'simplified' || ui.runMode ? { ribbon: 'simplified' as const } : {}), ...(ui.runMode ? { runMode: true as const } : {}), ...(ui.overlapping ? { overlapping: true as const } : {}),
    ...(ui.datasheetDesign ? {} : { datasheetDesign: false as const }) };
  // a Query Builder's tab in front: the ribbon serves its query (its own commands only)
  const jobLine = useJobLine();
  const ctx: RibbonContext = modalTab
    ? { hasBase: !!session, readOnly: !!session?.readOnly, mode: modalTab.mode, isNew: false, kind: modalTab.kind, builder: true, ...startupCtx }
    : { hasBase: !!session, readOnly: !!session?.readOnly, mode: active?.mode ?? null, isNew: !!active?.isNew, kind: active?.kind ?? null, embedded: !!active?.embedded, ...startupCtx,
      ...(!active && ((!navSelection && navCount < 2) || runtimeBase) ? { hasTarget: false as const } : {}),   // a runtime base cannot copy objects: with no document open, Cut, Copy and Paste have no target
      ...((active ? active.kind === 'table' && isReadOnlySystemTable(active.name) : navSelection?.kind === 'table' && isReadOnlySystemTable(navSelection.name)) ? { systemTable: true as const } : {}),
      ...(active && linkedDesign(active) ? { linked: isServerKind(linkedDesign(active)!.kind) ? 'meta' as const : true as const } : {}) };
  const commandTab = modalTab?.scope ?? state.activeId;
  useEffect(() => { setActiveCommandTab(commandTab); }, [commandTab]);
  useEffect(() => { setCommandContext(ctx); }); // cheap: ignored when unchanged
  useEffect(() => { setCommandErrorHandler((e) => void showError(e)); }, [showError]);
  // C2 R7: a protected Access file asks its password at the first read (bridge.ts withPassword); a refused one asks again
  useEffect(() => {
    setPasswordPrompt((path, wrong) => modal.prompt({
      titleKey: 'link.password.title', labelKey: 'link.password.label', params: { path }, initial: '', secret: true,
      ...(wrong ? { error: t('link.password.wrong') } : {}),
      validate: (v) => (v.length < 1 || v.length > 256 ? t('link.password.wrong') : null),
    }));
  }, [modal, t]);
  // C4 R10: a server source without a working login asks it at the first read (bridge.ts); a refused one asks again
  useEffect(() => { setLoginPrompt((key, wrong, untrusted) => askLogin(modal, key, wrong, untrusted)); }, [modal]);
  useEffect(() => { if (design) setNavImportText((table) => setImporting({ appendTo: table })); }, [design]);   // no import without the designers (B5)
  useEffect(() => { if (design) setNavImportExcel((table) => setImporting({ appendTo: table, source: 'excel' })); }, [design]);
  useEffect(() => setOpenTabs(() => live.current.state.tabs), []);
  useEffect(() => setShellDispatch(dispatch), [dispatch]);
  // a form's window properties (Pop Up, Modal…) are read when it opens (in any view: a design switched to Form view would otherwise unmount while they load, losing its unsaved edits) and after each save of its design; its Form view is not shown before
  const winRead = useRef(new Set<string>());
  useEffect(() => {
    for (const x of state.tabs) {
      if (x.kind !== 'form' || x.isNew || x.win?.token === x.reloadToken || winRead.current.has(`${x.id}:${x.reloadToken}`)) continue;
      const key = `${x.id}:${x.reloadToken}`, token = x.reloadToken;
      winRead.current.add(key);
      api.objects.get('form', x.name).then((r) => parseFormDoc(r.definition).doc).catch(() => null)   // unreadable: the form view says so
        .then((doc) => rawDispatch({ type: 'formWin', id: x.id, win: doc ? formWinOf(doc, token) : { ...DEFAULT_WIN, token } }))
        .finally(() => winRead.current.delete(key));
    }
  }, [state.tabs]);

  /** Create › Form Design / Blank Form: a new form named Formulaire<n> (the first free n among forms and open tabs). */
  const newForm = async (fieldList: boolean) => {
    const { state: s, objects: objs } = live.current;
    const name = firstFreeName(formNames(objs, s.tabs), (n) => t('form.newName', { n }));
    if (fieldList) design?.requestFieldList('form', name);
    await design?.seedTemplate('form', name);
    rawDispatch({ type: 'open', kind: 'form', name, mode: 'design', isNew: true });
  };
  /** The first « État<n> » free among the reports and the open tabs. */
  const newReportName = useCallback(() => {
    const { state: s, objects: objs } = live.current;
    return firstFreeName([...s.tabs, ...objs.filter((x) => x.kind === 'report')].map((x) => x.name), (n) => t('report.newName', { n }));
  }, [t]);

  /** The first « Macro<n> » free among the macros and the open tabs. */
  const newMacroName = useCallback(() => {
    const { state: s, objects: objs } = live.current;
    return firstFreeName([...s.tabs, ...objs.filter((x) => x.kind === 'macro')].map((x) => x.name), (n) => t('macro.newName', { n }));
  }, [t]);

  /** The first « Module<n> » free among the modules and the open tabs. */
  const newModuleName = useCallback(() => {
    const { state: s, objects: objs } = live.current;
    return firstFreeName([...s.tabs, ...objs.filter((x) => x.kind === 'module')].map((x) => x.name), (n) => t('module.newName', { n }));
  }, [t]);

  // Create › Form and Report, as Access: the Navigation Pane's selection (a form's or report's own source), else the picker
  const sourceToCreate = async (titleKey: string) => {
    const sel = live.current.navSelection;
    const def = sel?.kind === 'form' || sel?.kind === 'report' ? (await api.objects.get(sel.kind, sel.name)).definition : undefined;
    const picked = selectedSource(sel, def);
    if (picked) return picked;
    const ref = await pickSource(modal, { titleKey });
    return ref && ref.kind !== 'sql' ? { ref, name: ref.name } : null;   // the picker gives a table or a query
  };

  // External Data › Export without a datasheet to export: the Navigation Pane's table or query
  const exportSelected = async (format: ExportFormat) => {
    const sel = live.current.navSelection;
    if (sel?.kind === 'table' || sel?.kind === 'query' || sel?.kind === 'form' || sel?.kind === 'report') return exportObjectAs(modal, sel.kind, sel.name, format);
    await modal.confirm({ titleKey: exportTitleKey(format), messageKey: 'exchange.selectObject', buttons: ['ok'] });
  };

  const openLink = async (k: keyof AppInfo['links']) => api.app.openExternal((await api.app.info()).links[k]);
  const clipboardCommand = (cmd: 'cut' | 'copy' | 'paste') => {
    // the pane's selected object, when the pane has the focus or nothing else does (a click on the ribbon's tab leaves it on the ribbon) (shell-01)
    const a = document.activeElement, nothing = !a || a === document.body || !!a.closest('.ribbon');
    if (!runtimeBase && (a?.closest('.nitem') || (nothing && (live.current.navSelection || live.current.navCount > 1))) && runNavClipboard(cmd)) return;
    return api.app.edit(cmd);
  };

  // Shell-level commands; a document registering the same command takes precedence.
  useEffect(() => registerCommands(SHELL_SCOPE, {
    ...design?.shellCommands({ modal, dispatch, rawDispatch, t, live, sourceToCreate, newForm, newQueryName, newReportName, newMacroName, newModuleName, setImporting, closeDocuments, toggleImmediate }),
    viewDesign: () => {
      const id = live.current.state.activeId;
      if (id) dispatch({ type: 'setMode', id, mode: 'design' });
    },
    viewDatasheet: () => {
      const tab = live.current.state.tabs.find((x) => x.id === live.current.state.activeId); // gated: never for a table not saved yet
      if (tab) dispatch({ type: 'setMode', id: tab.id, mode: tab.kind === 'table' || tab.kind === 'form' ? 'datasheet' : 'run' }); // an object's Run view; a form's Datasheet view (M10)
    },
    // Home › Clipboard: the Navigation Pane's item when the pane has the focus, else the focused element (text field, datasheet)
    cut: () => clipboardCommand('cut'),
    copy: () => clipboardCommand('copy'),
    paste: () => clipboardCommand('paste'),
    // Help tab: the main process only opens the links About shows
    help: () => openLink('site'), showTraining: () => openLink('site'), whatsNew: () => openLink('releases'),
    contactSupport: () => openLink('issues'), feedback: () => openLink('issues'),
    // Home › Window (overlapping windows only): the front form sized to its own, the list of windows with Cascade and Tile
    sizeToFit: () => windowOps.sizeToFit?.(), switchWindows: () => windowOps.switchWindows?.(), newDataSource: () => externalDataOps.open?.(),
    // Home › Clipboard launcher: a read-only view of the text on the system clipboard (not Access's Office Clipboard pane)
    showClipboard: async () => {
      const text = await api.app.readClipboard();
      await modal.confirm({ titleKey: 'ribbon.cmd.showClipboard', messageKey: text ? 'clipboard.content' : 'clipboard.empty', params: { text: text.slice(0, 2000) }, buttons: ['ok'] });
    },
    exportText: () => exportSelected('text'),
    exportExcel: () => exportSelected('excel'),
    exportXml: () => exportSelected('xml'),
    exportPdf: () => exportSelected('pdf'),
    exportMerge: async () => {
      const k = live.current.navSelection?.kind;
      if (k === 'form' || k === 'report') await modal.confirm({ titleKey: 'nav.menu.exportMerge', messageKey: 'nav.menu.exportTableOnly', buttons: ['ok'] });
      else await exportSelected('merge');
    },
    exportMore: async () => {
      const sel = live.current.navSelection;
      if (sel?.kind === 'table' || sel?.kind === 'query' || sel?.kind === 'form' || sel?.kind === 'report') await moreExport(modal, sel.kind, sel.name, exportSelected);
      else await modal.confirm({ titleKey: 'ribbon.cmd.exportMore', messageKey: 'exchange.selectObject', buttons: ['ok'] });
    },
    exportAccess: () => saveDatabase('accdb'),
    savedExports: () => runSavedExport(modal),
    compactRepair: () => compact(),
    saveAs: () => switchBase(api.base.saveAs),
    tableProperties: () => {
      const tab = live.current.state.tabs.find((x) => x.id === live.current.state.activeId); // gated: a table's datasheet
      if (tab) return showObjectProperties(modal, { kind: 'table', name: tab.name }, live.current.readOnly, dispatch, { opts: live.current.navOptions, set: changeNavOptions });
    },
    viewForm: () => {
      const tab = live.current.state.tabs.find((x) => x.id === live.current.state.activeId); // gated: a saved form
      if (tab) dispatch({ type: 'setMode', id: tab.id, mode: 'run' });
    },
    // Database Tools › Run Macro: a macro or submacro chosen (or typed), run; its failure is shown by runMacroByName
    runMacro: async () => {
      const name = await askMacroToRun(modal, await macroNamesWithSubs());
      if (name) await runMacroByName(name);
    },
    viewState: () => {
      const id = live.current.state.activeId; // gated: a saved report
      if (id) dispatch({ type: 'setMode', id, mode: 'state' });
    },
    viewPrintPreview: () => {
      const id = live.current.state.activeId; // gated: a saved report
      if (id) dispatch({ type: 'setMode', id, mode: 'run' });
    },
    // L2 : le mode Page (filtré : un formulaire enregistré dont AllowLayoutView n'est pas false)
    viewLayout: () => {
      const id = live.current.state.activeId;
      if (id && currentBaseOptions().layoutView) dispatch({ type: 'setMode', id, mode: 'layout' });
    },
  }), [t, i18n, modal, dispatch, newReportName, newMacroName, newModuleName]);
  /** A3: Requête1…, free among tables, queries and open tabs. */
  function newQueryName(): string {
    const { state: s, tables: list, objects: objs } = live.current;
    const taken = (n: string) => list.some((x) => sameName(x.name, n)) || s.tabs.some((x) => sameName(x.name, n))
      || objs.some((x) => x.kind === 'query' && sameName(x.name, n));
    let n = 1;
    while (taken(t('query.newName', { n }))) n++;
    return t('query.newName', { n });
  }

  // An import done: the navigation pane and the Relations window show the new tables (error table included); a datasheet of
  // the table re-reads its rows, a design of it is left alone (never reloaded, never switched); otherwise the table opens in Datasheet view.
  const onImported = (r: { table: string }) => {
    void refreshTables();
    rawDispatch({ type: 'tablesChanged' });
    const tab = live.current.state.tabs.find((x) => x.kind === 'table' && !x.isNew && x.name === r.table);
    if (!tab) dispatch({ type: 'open', kind: 'table', name: r.table, mode: 'datasheet' });
    else if (tab.mode === 'datasheet') { rawDispatch({ type: 'tableDataChanged', name: r.table }); rawDispatch({ type: 'activate', id: tab.id }); }
  };

  // Immediate window (D1 R12): design only; once opened it stays mounted (log and history kept), hidden when closed
  const [immediate, setImmediate] = useState<{ open: boolean; seen: boolean; focus: number }>({ open: false, seen: false, focus: 0 });
  const toggleImmediateRef = useRef(() => {});
  const toggleImmediate = () => setImmediate((s) => ({ open: !s.open, seen: true, focus: s.focus + 1 }));
  toggleImmediateRef.current = design ? toggleImmediate : () => {};

  // Python engine (D1): blocked only where the macro shell blocks (content disabled; 'none' runs what the designer types). The hook is for e2e runs.
  useEffect(() => {
    const host = pythonHost();
    host.configure({ contentEnabled: () => live.current.session?.content !== 'disabled' });
    host.registerHandlers(uiHandlers(modal));
    host.registerHandlers(docmdHandlers());
    host.registerHandlers(dbHandlers());
    host.registerHandlers(objectHandlers({
      projectName: () => (live.current.session?.path ?? '').split(/[\\/]/).pop()?.replace(/\.[^.]*$/, '') || null,
      activeTab: () => live.current.state.tabs.find((x) => x.id === live.current.state.activeId) ?? null,
    }));
    if (api.e2e) window.__bcPython = host;
    return host.onRestart(() => { void modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'python.restarted', buttons: ['ok'] }); });
  }, [modal]);

  // Another base (or none) must not inherit the modules and the Immediate namespace of the previous one: fresh worker.
  const lastBase = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const p = session === undefined ? undefined : session?.path ?? null;
    if (p === undefined) return;
    if (lastBase.current !== undefined && lastBase.current !== p) { clearUserFunctions(); clearRenumbered(); } // R5: the next base fills it at its own opening
    if (lastBase.current !== undefined && lastBase.current !== p && pythonHost().state() !== 'off') pythonHost().restart();
    lastBase.current = p;
  }, [session]);

  // R10: warm the engine once the window is idle, only for a trusted base that carries a module.
  const hasModule = objects.some((o) => o.kind === 'module');
  useEffect(() => { void refreshAutoKeys(objects.filter((o) => o.kind === 'macro')); }, [objects]);   // macros-03: the keys of the AutoKeys macro
  useEffect(() => {
    if (session?.content !== 'enabled' || !hasModule) return;
    let idle: number | undefined;
    const delay = setTimeout(() => { idle = requestIdleCallback(() => { pythonHost().ensure().catch(() => {}); }, { timeout: 5000 }); }, 2000);
    return () => { clearTimeout(delay); if (idle !== undefined) cancelIdleCallback(idle); };
  }, [session?.content, hasModule]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+Break interrupts Python, even with a dialog in front
      if (e.ctrlKey && (e.key === 'Cancel' || e.code === 'Pause') && pythonHost().state() === 'running') { e.preventDefault(); pythonHost().interrupt(); return; }
      if (pythonHost().busy()) return; // the veil makes the window inert: no shortcut runs under a Python call
      // macros-03: a key of the AutoKeys macro takes the key before any shortcut of ours (one function: the queue of the user's gestures places it)
      if (handleAutoKey(e, { contentEnabled: () => ['enabled', 'none'].includes(live.current.session?.content ?? ''), specialKeys: () => !!startedFor.current?.ready && live.current.ui.specialKeys /* not known yet: no */, modalOpen: dialogInFront })) return;
      if (e.ctrlKey && !e.altKey && !e.metaKey && ['+', '=', '-', '0'].includes(e.key) && !zoomLocked() && !((e.key === '+' || e.key === '-') && (e.target as Element | null)?.closest?.('[data-record-keys]'))) { e.preventDefault(); zoomBy(e.key === '0' ? 0 : e.key === '-' ? -1 : 1); return; }   // C6: interface zoom
      // macOS has no keyboard shortcut menu: Shift+F10 asks the focused element for its menu, as Windows and Linux do by themselves
      if (navigator.platform.startsWith('Mac') && e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        document.activeElement?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        return;
      }
      if (dialogInFront()) return; // a dialog or the backstage is in front (a Query Builder's tab is served)
      // in a Format box (Access's combo box) F4 opens its list; the shortcuts below would act under the typed text
      const box = (e.target as HTMLElement | null)?.closest?.('.rbox-combo');
      if (box && e.key === 'F4' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) { e.preventDefault(); box.querySelector<HTMLElement>('.cbx-toggle')?.click(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        runCommand('save');
      } else if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key.toLowerCase() === 'g') {
        e.preventDefault(); e.stopPropagation();
        if (live.current.ui.specialKeys) toggleImmediateRef.current();   // special keys off: Ctrl+G does nothing (the ribbon command still opens it)
      } else if (e.key === 'F11') {
        e.preventDefault();
        if (live.current.ui.specialKeys) rawDispatch({ type: 'toggleNav' });   // special keys off: F11 does nothing (O1 R6)
      } else if (e.key === 'F9' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault(); // Shift+F9: Access's Requery. F5 stays free (record number box, Design -> Form view: later batches).
        runCommand('refresh');
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        if (runCommand('find')) e.preventDefault(); // Find, where a datasheet delivers it
      } else if ((e.key === 'F4' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) || (e.key.toLowerCase() === 'w' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey)) {
        // Ctrl+F4 and Ctrl+W (Command+W on a Mac): closes the active object, as its tab's or window's close button does (a form in Form view with Close Button No stays)
        e.preventDefault();
        const { state: st } = live.current, tab = st.tabs.find((x) => x.id === st.activeId);
        const close = () => { if (tab && !(tab.win && !editsDesign(tab.mode) && !chrome(tab.win).close)) void shellRef.current.closeTab(tab); };
        if (flushBoxDrafts()) setTimeout(close, 0); else close();   // a Format box's typed text is applied first, then the usual question
      } else if ((e.key === 'Tab' || e.key === 'F6') && e.ctrlKey && !e.altKey && !e.metaKey) {
        // Ctrl+Tab, Ctrl+F6 (Shift: backwards): the next open window; shown tabs only
        e.preventDefault();
        const shown = live.current.state.tabs.filter(hosted), at = shown.findIndex((x) => x.id === live.current.state.activeId);
        const to = shown[cycle(shown.length, at, e.shiftKey ? -1 : 1)];
        if (to && to.id !== live.current.state.activeId) rawDispatch({ type: 'activate', id: to.id });
      } else if (e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (focusNextRegion(e.shiftKey ? -1 : 1)) e.preventDefault();   // ribbon, Navigation Pane, document, property sheet
      } else if (e.key.toLowerCase() === 'o' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat && live.current.ui.specialKeys) void shellRef.current.open();   // a held key opens one dialog, not a pile; special keys off: nothing
      } else if (e.key.toLowerCase() === 'n' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat && live.current.ui.specialKeys && !isRuntimeNow()) void shellRef.current.create();   // a .basecraftr creates no base (File › New is not there)
      } else if (e.key === 'F1' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        if (!e.repeat && live.current.ui.specialKeys) toggleCollapsed();   // collapse or show the ribbon
      } else if (e.key.toLowerCase() === 'p' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        if (runCommand('print')) e.preventDefault();   // Print, where the view delivers it (a report)
      } else if (e.key === 'F4' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (runCommand('propertySheet')) e.preventDefault(); // Property Sheet, where a view delivers it (form designer)
      }
    };
    const onWheel = (e: WheelEvent) => { if (e.ctrlKey && e.deltaY !== 0 && !zoomLocked()) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1 : -1); } };   // C6: Ctrl + wheel
    window.addEventListener('keydown', onKey, true); // capture: works even when an editor stops propagation
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('wheel', onWheel); };
  }, []);

  // Each document has its say before it goes (the same guard as for a change of mode): a datasheet saves its pending row
  // (or asks to discard it), a modified design asks to be saved. The first document that stays is shown.
  const leaveDocuments = async (tabs: DocTab[]) => {
    const ordered = [...tabs.filter((x) => x.embedded), ...tabs.filter((x) => !x.embedded)];   // an embedded macro before its design
    for (const [i, tab] of ordered.entries()) {
      // ponytail: one setTimeout(0) tick assumed enough for the designs to take what their embedded macros wrote (see leaveEmbedded)
      if (i > 0 && ordered[i - 1]!.embedded && !tab.embedded) await new Promise((r) => setTimeout(r));
      const guard = modeGuard(tab.id);
      if (guard && !(await guard('close'))) { rawDispatch({ type: 'activate', id: tab.id }); return false; }
    }
    return true;
  };
  const closeTab = async (tab: DocTab): Promise<boolean> => {
    try {
      if (!(await leaveEmbedded(tab)) || !(await leaveDocuments([tab]))) return false;
      rawDispatch({ type: 'close', id: tab.id });
      return true;
    } catch (e) { await showError(e); return false; }
  };

  /** Close All (the tab menu): each hosted document closes in turn, as its own tab's close; the first that stays stops the rest. */
  const closeAllTabs = async () => {
    for (const id of live.current.state.tabs.filter(hosted).map((x) => x.id)) {
      const tab = live.current.state.tabs.find((x) => x.id === id);   // read again: closing a form may have closed its subforms and pop-ups
      if (!tab) continue;
      if (tab.dirty) rawDispatch({ type: 'activate', id });   // its Save prompt is about the document in front, as Access
      if (!(await closeTab(tab))) return;
    }
  };

  // R24: the window's close button (and the system) asks first; main closes the window only once the documents agree.
  const closing = useRef(false);
  const leaveRef = useRef(leaveDocuments);
  leaveRef.current = leaveDocuments;
  // Convert to Local Table (C1): the table's documents have their say first, as when their tabs close
  useEffect(() => setNavLeaveTable((name) => leaveRef.current(live.current.state.tabs.filter((x) => isDoc(x, 'table', name)))), []);
  useEffect(() => api.app.onCloseRequested(() => {
    if (closing.current) return; // a second click while the first close is still asking
    closing.current = true;
    leaveRef.current(live.current.state.tabs)
      .then((ok) => (ok ? api.app.confirmClose() : undefined))
      .catch((e) => showError(e))
      .finally(() => { closing.current = false; });
  }), [showError]);

  // G3, in a browser: leaving the page (close, reload, back) with a record being edited asks first. The browser shows its own text and cannot wait for a dialog.
  useEffect(() => {
    if (!(api as { web?: boolean }).web) return;
    const ask = (e: BeforeUnloadEvent) => { if (live.current.state.tabs.some((x) => x.dirty)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);

  /** Save As page, Save Database As: Save for runtime and Back Up Database write a copy and leave this base open (the documents have their say first, as Save As). */
  const saveDatabase = async (choice: SaveChoice) => {
    if (choice === 'basecraft') { await switchBase(api.base.saveAs); return; }
    if (!(await leaveDocuments(live.current.state.tabs))) return;
    if (choice === 'accdb') { await exportAccdb(); return; }
    try {
      if (choice === 'web') {   // G2: the whitelist is chosen first, then saved into the base and written as Save for runtime
        const app = design && await design.publishWebDialog(modal, await api.base.webApp());
        const w = app && await api.base.publishWeb(app);
        if (w) await modal.confirm({ titleKey: 'backstage.saveAs', messageKey: 'backstage.saveAsPage.webDone', params: { path: w }, buttons: ['ok'] });
        return;
      }
      const p = await (choice === 'runtime' ? api.base.saveRuntime() : api.base.backup());
      if (p) await modal.confirm({ titleKey: 'backstage.saveAs', messageKey: choice === 'runtime' ? 'backstage.saveRuntimeDone' : 'backstage.saveAsPage.backupDone', params: { path: p }, buttons: ['ok'] });
    } catch (e) { await showError(e); }
  };
  /** Save As > Access Database (.accdb): a busy box while the file is chosen and Access builds it, then the report. */
  const exportAccdb = async () => {
    let stop: () => void = () => { stopped = true; };
    let stopped = false;
    void modal.custom<null>((close) => { stop = () => close(null); if (stopped) setTimeout(() => close(null), 0); return <p className="modal-message" data-testid="export-busy">{t('export.working')}</p>; }, { titleKey: 'export.report.dialogTitle' });
    let r: ExportAccdbResult | null;
    try { r = await api.base.exportAccdb(); } catch (e) { stop(); await showError(e); return; }
    stop();
    try {
      if (r === null) return;
      if (!r.ok) throw new Error(`bc:export${r.reason[0]!.toUpperCase()}${r.reason.slice(1)}`);
      await modal.custom<true>((close) => <ExportReportDialog result={r} onClose={() => close(true)} />, { titleKey: 'export.report.dialogTitle' });
    } catch (e) { await showError(e); }
  };
  /** Save Object As acts on the open document if it is a saved object, else on the object selected in the Navigation Pane. */
  const saveTarget = (): { kind: DocKind; name: string } | null => {
    const a = live.current.state.tabs.find((x) => x.id === live.current.state.activeId);
    // an open document that is no saved object (new, embedded, Relationships) is the answer: none, never another object's copy
    if (a) return !a.isNew && !a.embedded && a.kind !== 'relations' ? { kind: a.kind, name: a.name } : null;
    const n = live.current.navSelection;
    return n && ['table', 'query', 'form', 'report', 'macro', 'module'].includes(n.kind) ? { kind: n.kind as DocKind, name: n.name } : null;
  };
  const saveObject = async () => {
    const x = saveTarget();
    if (!x || !(await leaveDocuments(live.current.state.tabs))) return;
    setBackstage(null);
    // the Navigation Pane's duplicate: asks the new name, copies, opens nothing (Access's Save Object As on a saved object)
    void copyObjectAs({ ...x, readOnly: live.current.readOnly, runtime: false, modal, dispatch, reselect: () => undefined, tabs: live.current.state.tabs });
  };

  const switchBase = async (fn: () => Promise<SessionState | null>, shift = false) => {
    if (!(await leaveDocuments(live.current.state.tabs))) return;
    openShift.current = shift;   // before the call: the new state may reach the window before it returns
    try {
      const s = await fn();
      // committed at once: the startup effect has read the flag, or none was due (the same base again, a base to recover)
      if (s) flushSync(() => { setClip(null); setSession(s); setBackstage(null); });
      openShift.current = false;   // it never outlives its opening
    } catch (e) {
      openShift.current = false;
      const damaged = /bc:damaged\|([^]+)$/.exec(e instanceof Error ? e.message : String(e));
      if (damaged) await offerRepair(damaged[1]!.replace(/^["“]|["”]$/g, ''), true); // the file is damaged: what can be read may still be saved
      else await showError(e);
    }
  };
  /** Repair of a damaged base (Access's Compact and Repair): asks, saves what can be read into a new file beside the damaged one, tells exactly
   *  what was lost, and offers to open the new one. `path`: the file chosen (not open), undefined: the open base. */
  const runRepair = useCallback((p: string | undefined) => api.base.repair(p), []);
  // what another window copied on its Navigation Pane (another base): read at the start and each time this window gets the focus
  useEffect(() => {
    void refreshForeign();
    const onFocus = () => void refreshForeign();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  const offerRepairRef = useRef<(p: string | undefined, fromOpen?: boolean) => Promise<void>>(async () => undefined);
  const offerRepair = async (p: string | undefined, fromOpen = false): Promise<void> => {
    const file = p ?? live.current.session?.path ?? '';
    const name = file.split(/[\\/]/).pop() ?? file;
    if (!fromOpen && !(await closeDocuments())) return;
    if ((await modal.confirm({ titleKey: 'repair.title', messageKey: 'repair.offer', params: { name }, buttons: ['yes', 'no'], defaultButton: 'no' })) !== 'yes') return;
    const out = await modal.custom<{ result?: RepairResult; error?: unknown }>((close) => <RepairRunning path={p} run={runRepair} onDone={close} />, { titleKey: 'repair.title' });
    if (!out) return;
    if (out.error !== undefined || !out.result) { if (!/bc:cancelled/.test(String((out.error as Error | undefined)?.message))) await showError(out.error); return; }
    const open = await modal.custom<boolean>((close) => <RepairReportDialog result={out.result!} onClose={close} />, { titleKey: 'repair.reportTitle' });
    if (open) await switchBase(() => api.base.open(out.result!.target));
  };
  offerRepairRef.current = offerRepair;
  /** File › Open: an Access, Excel, text or SQLite file made a new base beside it; the import of that kind then opens on it (Access and
   *  SQLite: everything ticked; cancelled: the empty base stays). */
  const openFromBackstage = async (p: string | undefined, shift?: boolean) => {
    let from: NonNullable<Awaited<ReturnType<typeof api.base.open>>>['importSource'];
    await switchBase(async () => { const s = await api.base.open(p); if (!s) return s; const { importSource, ...state } = s; from = importSource; return state; }, shift === true);
    if (from === undefined) return;
    if (from.kind === 'excel' || from.kind === 'text') { setImporting({ source: from.kind, file: from.path }); return; }
    try { if (await (from.kind === 'sqlite' ? design?.importSqliteFrom(modal, from.path) : design?.importAccessFrom(modal, from.path))) dispatch({ type: 'listsChanged' }); } catch (e) { await showError(e); }
  };
  /** false: a document stayed open, or the close failed (a macro's CloseDatabase then fails). */
  const closeBase = async (): Promise<boolean> => {
    if (!(await leaveDocuments(live.current.state.tabs))) return false;
    try { await api.base.close(); setClip(null); setSession(null); return true; } catch (e) { await showError(e); return false; }
  };
  /** Before Compact and Repair (A6) and Split Database (C3): as in Access, every document is closed first (each one asked about
   *  its changes). false: one stayed. */
  const closeDocuments = async (): Promise<boolean> => {
    if (!(await leaveRef.current(live.current.state.tabs))) return false;
    rawDispatch({ type: 'reset' });
    setBackstage(null);
    return true;
  };
  /** C7b: the evaluator compares texts as the base's sort order says (the data process does it for queries). */
  const loadTextOrder = () => api.base.sortOrder().then((o) => setTextOrder(o.applied)).catch(() => {});
  /** G8 Serve on the network (File page): « Choose what to publish » opens Publish for web over the page and saves the list in the base (no runtime copy). */
  const serveChoose = async () => {
    try {
      const app = design && await design.publishWebDialog(modal, await api.base.webApp(), { serve: true });
      if (app) await api.serve.saveWhitelist(app);
    } catch (e) { await showError(e); }
  };
  const compact = async () => {
    if (!(await closeDocuments())) return;
    try {
      const r = await api.base.compact();
      const m = compactMessage(r, i18n.language, (count) => t('compact.more', { count }));
      if (r.ok) {
        await modal.confirm({ titleKey: 'compact.title', ...m, buttons: ['ok'] });
        if (r.textKeyCollisions) await modal.confirm({ titleKey: 'designer.textKeyTitle', messageKey: 'designer.textKeyCollisions', params: { list: r.textKeyCollisions.map((c) => `${c.field}: ${c.values.map((v) => `“${v}”`).join(', ')}`).join(String.fromCharCode(10)), interpolation: { escapeValue: false } }, buttons: ['ok'] });
      } else if ((await modal.confirm({ titleKey: 'compact.title', ...m, buttons: ['yes', 'no'], defaultButton: 'yes' })) === 'yes') await offerRepair(undefined, true);
    } catch (e) {
      // pages the compact could not even read: the same offer as when its integrity check lists problems
      if (/bc:fileDamaged/.test(e instanceof Error ? e.message : String(e))) await offerRepair(undefined, true);
      else await showError(e);
    } finally {
      void loadTextOrder(); // Compact applies a pending sort order
      void refreshTables();
      void refreshObjects();
    }
  };
  // A macro's Quit: the window's own close path (every document has its say, then the window closes)
  const quit = async (): Promise<boolean> => {
    if (!(await leaveDocuments(live.current.state.tabs))) return false;
    await api.app.confirmClose();
    return true;
  };

  // OpenForm in Dialog mode waits for its tab to leave the state (R12): told after each render that changes the tabs
  const closeWaiters = useRef<{ id: string; resolve(): void }[]>([]);
  useEffect(() => {
    const waiting = closeWaiters.current;
    closeWaiters.current = waiting.filter((w) => state.tabs.some((x) => x.id === w.id));
    waiting.filter((w) => !closeWaiters.current.includes(w)).forEach((w) => w.resolve());
  }, [state.tabs]);
  const whenClosed = useCallback((id: string) => new Promise<void>((resolve) => {
    if (live.current.state.tabs.some((x) => x.id === id)) closeWaiters.current.push({ id, resolve });
    else resolve();
  }), []);

  // The macro shell (B1): what the actions of a macro reach. Read through refs, so one registration serves the whole session.
  const shellRef = useRef({ closeTab, closeBase, quit, open: () => openFromBackstage(undefined), create: () => switchBase(api.base.create) });
  shellRef.current = { closeTab, closeBase, quit, open: () => openFromBackstage(undefined), create: () => switchBase(api.base.create) };
  useEffect(() => {
    setMacroShell({
      dispatch, modal, showError, canDebug: () => !isRuntimeNow() && hasDocumentView('module', 'design'),
      tabs: () => live.current.state.tabs,
      active: () => live.current.state.tabs.find((x) => x.id === live.current.state.activeId) ?? null,
      contentEnabled: () => live.current.session?.content !== 'disabled', // the data process refuses again on its own
      closeTab: (tab) => shellRef.current.closeTab(tab),
      closeBase: () => shellRef.current.closeBase(),
      quit: () => shellRef.current.quit(),
      region: () => localeInfo(live.current.settings?.region ?? navigator.language),
      lang: () => formulaLang(i18n.language),
      whenClosed,
      nav: () => live.current.navOptions, setNav: (p) => changeNavOptions(p),
      navSelected: () => live.current.navSelection,
      selectNav: (kind, name) => { live.current.navSelection = { kind, name }; setSelectRequest((r) => ({ kind, name, n: (r?.n ?? 0) + 1 })); },
    });
    return () => setMacroShell(null);
  }, [dispatch, modal, showError, i18n, whenClosed]);

  const takeOver = async () => {
    try { setSession(await api.base.takeOverLock()); } catch (e) { await showError(e); }
  };

  const enableContent = async () => {
    try {
      const s = await api.base.enableContent();
      flushSync(() => setSession(s));   // committed: the macro shell reads the content enabled
      notifyUserFunctions();   // D3: the open forms and reports calculate their Python calls again
    } catch (e) { await showError(e); return; }
    const autoExec = blockedAutoExec.current;   // R6: AutoExec stopped on a blocked action runs again from its start, once
    blockedAutoExec.current = null;
    if (autoExec) await runMacroByName(autoExec);
  };

  // Options › Base de données active: the title and the icon (and its use on form and report tabs) apply at once, the other options at the next opening (R11)
  // `opened` is this render's base: the section calls the callback it was given when its save began, so a save that resolves
  // after a switch to another base is dropped (its title and icon are the previous base's).
  const opened = session?.path;
  const onStartupApplied = (o: StartupOptions) => {
    const stillCurrent = () => live.current.session?.path === opened;
    if (!stillCurrent()) return;
    const prev = currentBaseOptions();
    publishBaseOptions(o);
    if (prev.layoutView && !o.layoutView) for (const tab of live.current.state.tabs) if (tab.mode === 'layout') void dispatch({ type: 'setMode', id: tab.id, mode: tab.kind === 'report' ? 'design' : 'run' });   // Layout view is off: back to Form view (Design view for a report, as its own AllowLayoutView does)
    if (prev.defaultZoom !== o.defaultZoom || prev.zoomDisabled !== o.zoomDisabled) applyBaseZoom(o);
    setAppTitle(o.appTitle);
    void applyIcon(o.appIcon, stillCurrent).then((url) => { if (stillCurrent()) setFormIcon(o.iconForForms ? url : null); });
  };

  const readOnly = !!session?.readOnly;
  /** Merged into the pane's options; kept in the base unless it is read-only (then until it closes). */
  const changeNavOptions = (patch: Partial<NavOptions>) => {
    const next = { ...live.current.navOptions, ...patch };
    live.current.navOptions = next; // two changes in one tick (a menu's set, then another) merge
    setNavOptions(next);
    if (!readOnly) void api.base.saveNavOptions(next).catch(showError);
  };
  /** Navigation Options: the groups of each category (Tables and Related Views reads the definitions), then the dialog; OK keeps a read-only base unchanged. */
  const openNavigationOptions = async () => {
    const o = live.current.navOptions;
    const items: NavObject[] = [...tables.map((x) => ({ ...x, kind: 'table' as const })), ...objects.flatMap((x) => (x.kind === 'query' || x.kind === 'form' || x.kind === 'report' || x.kind === 'macro' || x.kind === 'module' ? [{ ...x, kind: x.kind }] : []))];
    const env = { now: new Date(), weekStart: weekStartOf(live.current.settings?.region ?? navigator.language), related: design ? (await design.loadRelated().catch((e) => { console.error(e); return null; }))?.(items) : undefined };
    const groupsOf = (id: string) => groupObjects(items, { ...DEFAULT_NAV_OPTIONS, category: id, sort: null }, env)
      .map((g) => ({ id: g.id, label: typeof g.label === 'string' ? g.label : t(g.label.key, g.label.values) }));
    const categories = [
      { id: 'type', label: t('nav.category.type'), groups: groupsOf('type') },
      ...(design ? [{ id: 'related', label: t('nav.options.related'), groups: groupsOf('related') }] : []),
      ...o.categories.map((c) => ({ id: c.id, label: c.name || t('nav.category.custom'), groups: c.groups.map((g) => ({ id: g.id, label: g.name || t(`nav.group.${g.id}`) })) })),
    ];
    const next = await showNavigationOptions(modal, o, categories);
    if (!next) return;
    if (live.current.readOnly) void showError(new Error('bc:readOnly')); else changeNavOptions(next);
  };
  const showBackstage = session === null || backstage !== null;
  // File opens: the tables are read again (a data macro may have made the application log since the pane was last filled: File › View Application Log Table)
  useEffect(() => { if (showBackstage && session) void refreshTables(); }, [showBackstage]);   // eslint-disable-line react-hooks/exhaustive-deps -- when it opens
  const dialogOpen = state.tabs.some((x) => x.dialog);

  return (<>
    {/* a dialog form (R12): the whole window stands back, but the status bar's line (Cancel) */}
    <div className="app" data-testid="app-root" ref={(el) => { inertRef(dialogOpen || pythonRunning)(el); standBack(el, exporting); }}>
      {/* a Query Builder's tab (modal): all but the ribbon and the status bar (which serve it) and the document tabs stands back */}
      <Ribbon ctx={ctx}
        onFile={() => { void refreshSettings(); setBackstage(live.current.session ? 'info' : 'home'); }} />
      {session && <div className="contents" ref={inertRef(!!modalTab)}><Banners session={session} onTakeOver={() => void takeOver()} onEnableContent={() => void enableContent()} /></div>}
      {session && !showBackstage && <UpdateBand questionOk={quietBase} stateKey={session.path} />}
      <div className={`work${showBackstage ? ' is-covered' : ''}`}>
        {session && (
          <div className="contents" ref={inertRef(!!modalTab)}>
            <NavPane tables={tables} objects={objects} readOnly={readOnly} navOptions={navOptions} onNavOptions={changeNavOptions} onOpenOptions={() => void openNavigationOptions()} region={settings?.region ?? navigator.language}
              visible={state.navVisible} strip={state.navStrip} runtime={ui.runMode} shortcutMenus={ui.shortcutMenus} onToggle={() => rawDispatch({ type: 'toggleNav' })} dispatch={dispatch} onSelect={(i, n) => { setNavSelection(i); setNavCount(n ?? 0); }} selectRequest={selectRequest}
              tabs={state.tabs} openTabOf={(k, n) => state.tabs.find((x) => !x.embedded && isDoc(x, k, n))?.id} />
          </div>
        )}
        {ui.overlapping
          ? <OverlappingWindows state={state} readOnly={readOnly} linkOf={linkedDesign} dispatch={dispatch} onClose={(tab) => void closeTab(tab)} formIcon={formIcon} />
          : <DocumentTabs state={state} readOnly={readOnly} linkOf={linkedDesign} dispatch={dispatch} onClose={(tab) => void closeTab(tab)} onCloseAll={() => void closeAllTabs()} showTabs={ui.documentTabs} formIcon={formIcon} runMode={ui.runMode} shortcutMenus={ui.shortcutMenus} />}
      </div>
      {design && immediate.seen && session && <design.ImmediateWindow visible={immediate.open} focusKey={immediate.focus} />}
      {(ui.statusBar || jobLine) && <StatusBar ctx={ctx} />}
      <ExternalDataMenus />
      {importing && session && design && (
        <design.ImportWizard tables={tables} queries={objects.filter((o) => o.kind === 'query').map((o) => o.name)} pendingRow={(name) => hasPendingRow(live.current.state.tabs, name)}
          source={importing.source} appendTo={importing.appendTo} file={importing.file} onClose={() => setImporting(false)} onImported={onImported} />
      )}
      {session !== undefined && showBackstage && (
        <Backstage view={backstage ?? 'home'} onView={setBackstage} onBack={session ? () => setBackstage(null) : null}
          hasBase={!!session} settings={settings} updateQuestionOk={!session || quietBase}
          onNew={() => void switchBase(api.base.create)} onOpen={(p, shift) => void openFromBackstage(p, shift)}
          onCloseBase={() => void closeBase()} readOnly={readOnly} needsRecovery={!!session?.needsRecovery} basePath={session?.path ?? null}
          forms={objects.filter((x) => x.kind === 'form').map((x) => x.name)} onStartupApplied={onStartupApplied} onNavigationOptions={design ? () => void openNavigationOptions() : undefined}
          onSaveDatabase={(c) => void saveDatabase(c)} onSaveObject={() => void saveObject()} saveObjectName={readOnly ? null : saveTarget()?.name ?? null} onCompact={() => void compact()} content={session?.content} onEnableContent={() => void enableContent()} {...(tables.some((x) => sameName(x.name, 'USysApplicationLog')) ? { onViewLog: () => { setBackstage(null); dispatch({ type: 'open', kind: 'table', name: tables.find((x) => sameName(x.name, 'USysApplicationLog'))!.name, mode: 'datasheet' }); } } : {})} {...(design ? { onServeChoose: serveChoose } : {})} />
      )}
    </div>
    {/* the File tab (Backstage) covers the whole window: pop-up forms (outside .app) stand back, out of sight and of the keyboard, until it closes */}
    <div style={{ display: showBackstage ? 'none' : 'contents' }}><PopupHost tabs={state.tabs} activeId={state.activeId} dispatch={dispatch} readOnly={readOnly} onClose={(tab) => void closeTab(tab)} inert={dialogOpen || pythonRunning || exporting} formIcon={formIcon} /></div>
    <DialogHost tabs={state.tabs} activeId={state.activeId} dispatch={dispatch} readOnly={readOnly} />
    <BreakKey />
    <PythonVeil />
    <JobVeil />
  </>);
}
