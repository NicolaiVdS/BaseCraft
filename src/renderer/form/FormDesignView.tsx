// Formulaire en mode Création : le concepteur générique avec l'hôte des formulaires, la Feuille de propriétés, la Liste des champs,
// l'ordre de tabulation ; chargement et enregistrement par api.objects (genre 'form').
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { plainCaption } from '../../shared/design/access-keys';
import type { DesignDoc, SectionDef } from '../../shared/design/model';
import type { DisplayContext } from '../../shared/expr/localize';
import { localeInfo } from '../../shared/locale-format';
import type { SourceField } from '../../shared/record-source';
import { api } from '../bridge';
import { promptParameters } from '../query/prompt-parameters';
import { unsavedDesignSave, unsavedRunDoc } from '../query/unsaved-run';
import { ArrangePopup, Designer, FormatPopup, LayoutPopupMenu, type ToolState } from '../designer/Designer';
import { clipboardCommands, clipContext, pasteEnabled, subscribeClip } from '../designer/designer-clipboard';
import { useFormatPainter } from '../designer/format-painter';
import { designerCommands, historyCommands, historyStates, selectedCount, subObjectOf, type ArrangeMenu } from '../designer/designer-commands';
import { designerReducer, findControl, initDesigner, setDocPicture, setDocProp, type DesignerAction } from '../designer/designer-model';
import { conditionTarget, editConditions } from '../designer/ConditionsDialog';
import { registerOpenDesign } from '../designer/open-designs';
import { ColorsGallery } from '../designer/ColorsGallery';
import { FontsGallery } from '../designer/FontsGallery';
import { ThemeGallery } from '../designer/ThemeGallery';
import { ImageGallery } from '../designer/ImageGallery';
import { useDocPicture } from '../design/resources';
import { armedTool, readPictureFile, sectionBackground } from '../designer/image-gallery-model';
import { FieldList } from '../designer/FieldList';
import { useChartPane } from '../designer/chart-pane';
import { FormatBoxes } from '../designer/FormatBoxes';
import { formatCommands, type FormatPopupId } from '../designer/format-commands';
import { layoutCommands, layoutKey, type LayoutPopup } from '../designer/layout-commands';
import { deleteKeyAllowed } from '../designer/delete-guard';
import { fromSourceRef } from '../designer/property-sheet-model';
import type { PropertySheetContext } from '../designer/sheet-types';
import type { DocViewProps } from '../shell/DocumentTabs';
import { errorMessage, useErrorDialog, useModal, type ModalApi } from '../shell/Modal';
import { nameErrorKey } from '../shell/nav-menu-items';
import { convertObjectMacros } from '../designer/convert-events-run';
import { firstCode, viewCode } from '../designer/view-code';
import { discardCodeBehind, keepCodeBehind } from '../designer/code-module';
import { registerCommandStates, registerCommands, registerModeGuard, runCommand } from '../shell/ribbon-model';
import { editsDesign, sameView, type DocMode } from '../state/app-state';
import { useSaveGate } from '../shell/save-gate';
import { emptyFormDoc, fieldControls, FORM_SECTIONS, FormDefError, headerFooterShown, nextFreeTop, parseFormDoc, shouldReload, toggleHeaderFooter, withPageTabOrder, withTabOrder } from './form-def';
import { DocThemeProvider, useAppMode } from '../design/theme-context';
import { ChartDocSource } from './controls/ChartCtl';
import { useFormHost } from './form-host';
import { viewHost } from './layout-host';
import { LayoutRecordBar } from './LayoutRecordBar';
import { loadLive, type LiveData } from './live-records';
import { openEventCode } from '../designer/event-code';
import type { DesignMenuApi } from '../designer/design-menu';
import { selectionCriteria } from '../datasheet/filter-model';
import { boundField } from './control-values';
import { sameName } from '../../shared/field-types';
import type { FieldFilter, SortSpec } from '../../shared/api';
import { proposeLinks } from './links';
import { askHyperlink } from '../designer/hyperlink-item';
import { GALLERY_TOOLS, headerItem, insertHyperlink } from './form-ribbon';
import './form-nav-menu';
import { pageGroup, sectionGroups, TabOrderDialog } from './TabOrderDialog';
import { useBaseOptions } from '../shell/startup';
import { allowsDatasheet, allowsFormView, allowsLayout, firstRun } from './views';
import './form.css';
import { PICTURE_ACCEPT } from '../../shared/pictures';

const FIELD_LEFT = 1701;   // 3 cm : un champ ajouté sans point de dépôt, son étiquette à gauche
interface Lists { tables: string[]; queries: string[]; forms: string[]; reports: string[] }
const NO_LISTS: Lists = { tables: [], queries: [], forms: [], reports: [] };

/** Formulaire vierge (Créer › Formulaire vierge) : le nouvel onglet de ce nom provisoire s'ouvre avec la Liste des champs (lu une fois). */
let fieldListFor: string | null = null;
export function requestFieldList(name: string): void { fieldListFor = name; }
/** Créer › Formulaire (AutoForm) : la définition du nouvel onglet de ce nom provisoire, ouvert non enregistré en mode Formulaire
 *  (Access : enregistré à la fermeture, sur Oui, ou sur Enregistrer) ; lue à l'ouverture de sa conception, restée derrière la vue. */
let newFormFor: { name: string; doc: DesignDoc } | null = null;
export function requestNewForm(name: string, doc: DesignDoc): void { newFormFor = { name, doc }; }

interface Leaving { mode: DocMode; name: string; busy: boolean; flush(): Promise<void>; dirty(): boolean; confirm: ModalApi['confirm']; save(): Promise<boolean>; unsaved(keep: boolean): void }
/** Avant que la vue parte : vers le mode Formulaire ou Feuille, la définition telle quelle s'affiche, enregistrée ou non (Access, comme une
 *  requête) ; à la fermeture, Oui enregistre, Non abandonne les modifications.
 *  Création ↔ Page (L2) : le même concepteur reste, rien n'est demandé (modifications et annulations gardées). */
export async function leaveFormDesign(reason: 'mode' | 'close', target: DocMode | undefined, d: Leaving): Promise<boolean> {
  if (reason === 'mode' && sameView(d.mode, target)) return true;   // pas même pendant un enregistrement : rien n'est quitté
  if (d.busy) return false;
  await d.flush();
  if (reason === 'mode') { d.unsaved(d.dirty()); return true; }
  if (!d.dirty()) { await keepCodeBehind('form', d.name); return true; }
  const r = await d.confirm({ titleKey: 'form.saveFirstTitle', messageKey: 'form.saveFirst', params: { name: d.name }, buttons: ['yes', 'no', 'cancel'] });
  if (r === 'no') await discardCodeBehind('form', d.name);
  return r === 'no' || (r === 'yes' && (await d.save()));
}

export function FormDesignView({ tab, active, readOnly, dispatch }: DocViewProps) {
  const { t, i18n } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  const [state, send] = useReducer(designerReducer, undefined, () => {
    // Create › Form: the AutoForm's definition, which the Form view in front reads from the stash (as a modified form's)
    const seed = tab.isNew && newFormFor?.name === tab.name ? newFormFor.doc : null;
    if (seed) unsavedRunDoc.set(tab.id, seed);
    return initDesigner(seed ?? emptyFormDoc(null), 'form');
  });
  const painter = useFormatPainter(state, send, readOnly);
  useState(() => firstRun(tab.id));   // opened in Design view: Form view is then never the opening view (Default View Datasheet)
  const [phase, setPhase] = useState<'loading' | 'ready' | { error: string }>(tab.isNew ? 'ready' : 'loading');
  const [extra, setExtra] = useState<SectionDef[]>([]);   // sections d'un autre genre : gardées telles quelles, non montrées
  const [notice, setNotice] = useState({ dropped: 0, badSource: false });
  const [linked, setLinked] = useState<string | null>(null);   // the link fields just proposed for a subform (form.subform.linked)
  const [fields, setFields] = useState<SourceField[]>([]);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [lists, setLists] = useState<Lists>(NO_LISTS);
  const [region, setRegion] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolState>({ kind: null, locked: false });
  const [sheetVisible, setSheetVisible] = useState(true);
  const [fieldList, setFieldList] = useState(() => !!tab.isNew && fieldListFor === tab.name);
  const [menu, setMenu] = useState<ArrangeMenu | null>(null);
  const [formatMenu, setFormatMenu] = useState<FormatPopupId | null>(null);
  const [themesOpen, setThemesOpen] = useState(false);
  const [imagesOpen, setImagesOpen] = useState(false);
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);
  const [fontsOpen, setFontsOpen] = useState(false);
  const [layoutMenu, setLayoutMenu] = useState<LayoutPopup | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const logoFile = useRef<HTMLInputElement>(null);
  const loaded = useRef<{ name: string; token: number } | null>(null);
  const savedDoc = useRef<DesignDoc | null>(null);   // the design last saved: still shown, nothing to save (before the render says so)
  const [liveGen, setLiveGen] = useState(0);   // L2 : la définition relue d'ailleurs (pas un enregistrement d'ici) relit les données du mode Page

  useEffect(() => { if (fieldListFor === tab.name) fieldListFor = null; if (newFormFor?.name === tab.name) newFormFor = null; }, [tab.name]);
  useEffect(() => { void api.app.getSettings().then((s) => setRegion(s.region), () => setRegion('en-US')); }, []);
  const appMode = useAppMode();
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const display = useMemo<DisplayContext>(() => ({ lang, region: localeInfo(region ?? 'en-US') }), [lang, region]);
  const fieldNames = useMemo(() => fields.map((f) => f.name), [fields]);
  const sheet = useMemo<PropertySheetContext>(() => ({ display, fields: fieldNames, tables: lists.tables, queries: lists.queries,
    objects: (k) => (k === 'form' ? lists.forms : lists.reports), owner: { tabId: tab.id, name: tab.name, doc: () => live.current.state.doc } }),
    [display, fieldNames, lists, tab.id, tab.name]);
  const pageTabOrder = useCallback((control: string, page: number) => void cmds.current.tabOrder({ control, page }), []);   // cmds : plus bas, lu au clic
  const { host, labels } = useFormHost(sheet, tab.mode === 'layout' ? undefined : pageTabOrder);   // pas d'Ordre de tabulation en mode Page (Access)

  const live = useRef({ state, readOnly, tab, extra, phase, labels, host });
  live.current = { state, readOnly, tab, extra, phase, labels, host };

  // la définition : à l'ouverture, puis à chaque enregistrement venu d'ailleurs tant que le concepteur n'a rien de modifié
  useEffect(() => {
    if (tab.isNew) return;
    const prev = loaded.current;
    loaded.current = { name: tab.name, token: tab.reloadToken };
    if (!shouldReload(prev, tab.reloadToken, live.current.state.dirty)) return;
    let current = true;
    api.objects.get('form', tab.name).then((r) => {
      if (!current) return;
      const { doc, dropped, badSource } = parseFormDoc(r.definition);
      send({ type: 'load', doc: { ...doc, sections: doc.sections.slice(0, FORM_SECTIONS.length) }, objectKind: 'form' });
      setExtra(doc.sections.slice(FORM_SECTIONS.length));
      setNotice({ dropped, badSource });
      setLiveGen((g) => g + 1);
      setPhase('ready');
    }).catch((e) => {
      if (!current) return;
      if (e instanceof FormDefError) { setPhase({ error: t('dialog.error.corruptObject') }); return; }
      const m = errorMessage(e);
      setPhase({ error: t(m.key, m.params) });
    });
    return () => { current = false; };
  }, [tab.name, tab.isNew, tab.reloadToken, t]);

  // les tables et objets proposés par la feuille (source, sous-formulaire, contenu des listes)
  useEffect(() => {
    let current = true;
    Promise.all([api.tables.list(), api.objects.list()]).then(([ts, os]) => {
      if (!current) return;
      const of = (k: string) => os.filter((o) => o.kind === k).map((o) => o.name);
      setLists({ tables: ts.map((x) => x.name), queries: of('query'), forms: of('form'), reports: of('report') });
    }, () => { /* une base fermée entre-temps : la feuille propose des listes vides */ });
    return () => { current = false; };
  }, [tab.reloadToken]);

  // les champs de la source : feuille (Source contrôle) et Liste des champs ; une erreur s'affiche, le concepteur reste utilisable
  const source = state.doc.recordSource;
  const sourceKey = JSON.stringify(source);
  useEffect(() => {
    if (!source) { setFields([]); setSourceError(null); return; }
    let current = true;
    api.sources.describe(source).then((info) => { if (current) { setFields(info.fields); setSourceError(null); } }, (e) => {
      if (!current) return;
      const m = errorMessage(e);
      setFields([]);
      setSourceError(t('form.sourceError', { name: fromSourceRef(source), message: t(m.key, m.params) }));
    });
    return () => { current = false; };
  }, [sourceKey, tab.reloadToken, t]);   // `source` suit sourceKey (un nouvel objet à chaque chargement, la même source)

  // L2, mode Page : les premiers enregistrements de la source, lus une fois par source et par définition relue (ni Création ↔ Page
  // ni un enregistrement d'ici ne relisent : les paramètres ne sont demandés qu'une fois, comme en mode Formulaire) ; seul
  // l'enregistrement montré change, rien n'est écrit
  const layout = tab.mode === 'layout';
  // Layout view's sort and filter by selection (the right-click menu): they act on the records shown, nothing is saved
  const [recView, setRecView] = useState<{ sort?: SortSpec; filter: FieldFilter[] }>({ filter: [] });
  const liveKey = `${liveGen}|${sourceKey}|${JSON.stringify(recView)}`;
  const [liveRows, setLiveRows] = useState<{ key: string; data: LiveData } | null>(null);
  const [row, setRow] = useState(0);
  useEffect(() => {
    if (!layout || region === null || phase !== 'ready' || liveRows?.key === liveKey) return;
    let current = true;
    void loadLive(source, (ps) => promptParameters(modal, ps, localeInfo(region)), undefined, recView).then((data) => {
      if (current) { setLiveRows({ key: liveKey, data }); setRow(0); }
    });
    return () => { current = false; };
  }, [layout, liveKey, region, phase]);   // eslint-disable-line react-hooks/exhaustive-deps -- `source` suit liveKey
  useEffect(() => { if (layout) setTool({ kind: null, locked: false }); }, [layout]);   // l'outil choisi en Création ne passe pas au mode Page
  const liveData = liveRows?.key === liveKey ? liveRows.data : null;
  const view = viewHost(tab.mode, host, liveData, row, state.doc);
  const picture = useDocPicture(state.doc.props);
  // Image d'arrière-plan : Page = l'image seule ; Création = les points de la grille par-dessus l'image (comme Access)
  const bgPicture = sectionBackground(picture, state.doc, layout);

  // `tab.mode`: back from the form view (this design stays mounted behind it), whose unmount cleared the tab's flag (as a query)
  useEffect(() => { dispatch({ type: 'setDirty', id: tab.id, dirty: state.dirty }); }, [state.dirty, tab.id, tab.mode, dispatch]);
  useEffect(() => () => { void dispatch({ type: 'setDirty', id: tab.id, dirty: false }); }, [tab.id, dispatch]);   // les modifications partent avec la vue

  /** Un brouillon de la feuille se valide à la sortie du champ : il atteint le document avant l'enregistrement. */
  const flush = async () => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !root.current?.contains(el)) return;
    el.blur();
    await new Promise((r) => setTimeout(r));
  };
  const message = (messageKey: string) => modal.confirm({ titleKey: 'dialog.errorTitle', messageKey, buttons: ['ok'] });
  const askName = (initial: string) => modal.prompt({ titleKey: 'form.saveAsTitle', labelKey: 'form.nameLabel', initial,
    validate: (v) => { const k = nameErrorKey(v); return k && t(k); } });

  const saveNow = async (): Promise<boolean> => {
    const { readOnly: ro, tab: doc, phase: ph } = live.current;
    if (ro || ph !== 'ready') return false;
    try {
      await flush();
      let name = doc.isNew ? await askName(doc.name) : doc.name;
      for (;;) {
        if (name === null) return false;
        const { state: s, extra: more } = live.current;
        const def: DesignDoc = { ...s.doc, sections: [...s.doc.sections, ...more] };
        const r = await api.objects.save('form', name, def, doc.isNew ? null : doc.name);
        if (r.ok) {
          savedDoc.current = s.doc;
          await keepCodeBehind('form', doc.name, name);
          send({ type: 'saved', doc: s.doc });
          setNotice({ dropped: 0, badSource: false });   // réécrit sans les contrôles illisibles
          loaded.current = { name, token: doc.reloadToken + 1 };   // objectSaved l'augmente : ce n'est pas une modification venue d'ailleurs
          dispatch(doc.isNew ? { type: 'objectSaved', kind: 'form', name, tabId: doc.id } : { type: 'objectSaved', kind: 'form', name });
          return true;
        }
        await message(`dialog.op.${r.reason}`);
        if (!doc.isNew || (r.reason !== 'nameExists' && r.reason !== 'nameInvalid')) return false;
        name = await askName(name);
      }
    } catch (e) {
      await showError(e);   // par exemple bc:invalidArgument au-delà de 8 Mo : le concepteur reste modifié
      return false;
    }
  };
  /** One save at a time; leaving waits for the one under way (Access's save is over before the next action). */
  const { busy, save, settled } = useSaveGate(saveNow, false);

  const leave = async (reason: 'mode' | 'close', target?: DocMode): Promise<boolean> => {
    await settled();   // closed or switched while Ctrl+S is saving: once saved (Access)
    return leaveFormDesign(reason, target, leaving());
  };
  const leaving = (): Leaving => ({
    mode: live.current.tab.mode, name: live.current.tab.name, busy: !!busy.current, flush, dirty: () => live.current.state.doc !== savedDoc.current && (live.current.state.dirty || !!live.current.tab.isNew), confirm: modal.confirm, save,
    unsaved: (keep) => { // what the form view shows: the design as it stands (its extra sections too), unsaved
      const id = live.current.tab.id;
      if (!keep) { unsavedRunDoc.delete(id); return; }
      const { state: s, extra: more } = live.current;
      unsavedRunDoc.set(id, { ...s.doc, sections: [...s.doc.sections, ...more] });
    },
  });

  /** Sans `scope` : l'ordre de chaque section ; avec : celui d'une page d'un contrôle à onglets. Une seule étape d'annulation. */
  const tabOrder = async (scope?: { control: string; page: number }) => {
    const { state: s, readOnly: ro } = live.current;
    const groups = scope
      ? pageGroup(s.doc, scope.control, scope.page, t('form.tabOrder.pageLabel', { control: scope.control, page: plainCaption(String((findControl(s.doc, scope.control)?.control.props.Pages as unknown[] | undefined)?.[scope.page] || scope.page + 1)) }))
      : sectionGroups(s.doc, host.sectionLabel);
    const orders = await modal.custom<string[][]>((close) => <TabOrderDialog groups={groups} readOnly={ro} close={close} />,
      { titleKey: 'ribbon.cmd.tabOrder' });
    if (!orders || live.current.readOnly) return;
    if (scope) { send({ type: 'edit', apply: (d) => withPageTabOrder(d, scope.control, scope.page, orders[0]) }); return; }
    send({ type: 'edit', apply: (d) => {
      const sections = d.sections.map((x, i) => (orders[i] ? withTabOrder(x, orders[i]) : x));
      return sections.every((x, i) => x === d.sections[i]) ? d : { ...d, sections };
    } });
  };

  /** Logo, Titre, Date et heure : dans l'en-tête de formulaire, affiché s'il était masqué (une seule annulation). */
  const addHeaderItem = (item: 'logo' | 'title' | 'dateTime', picture?: string) => {
    const { readOnly: ro, tab: doc, labels: l } = live.current;
    if (!ro) send({ type: 'edit', apply: (d) => headerItem(d, item, { title: doc.name, picture, labels: l }) });
  };
  const readLogo = (f: File | undefined) => {
    if (!f) return;
    readPictureFile(f).then((url) => addHeaderItem('logo', url), (e: unknown) => { void showError(e); });
  };

  const conditions = async () => {
    const a = live.current.readOnly ? null : await editConditions(modal, live.current.state, display);
    if (a && !live.current.readOnly) send(a);
  };
  const cmds = useRef({ save, leave, tabOrder, addHeaderItem, conditions });
  cmds.current = { save, leave, tabOrder, addHeaderItem, conditions };
  const selected = selectedCount(state);
  const layoutKind = layoutKey(state);
  const chartPane = useChartPane({ state, dispatch: send, readOnly, tables: lists.tables, queries: lists.queries, onTool: setTool });
  // the form view runs in front (DocumentView keeps this design behind it): this design registers no command, only its close guard
  // (closing the tab there asks to save the design, as a query does). A tab merely in the
  // background still registers, its close guard above all (else a modified form closed from another tab is lost unasked)
  const behind = !editsDesign(tab.mode);
  // la galerie des thèmes retrouve ce concepteur (même derrière la vue Formulaire) pour lui retirer son thème propre
  useEffect(() => registerOpenDesign({ kind: 'form', name: tab.name, clearTheme: () => {
    if (live.current.state.doc.props.Theme !== undefined) send({ type: 'edit', apply: (d) => setDocProp(d, 'Theme', undefined) });
  } }), [tab.name]);
  // the Form view in front shows a new or modified design: Save there (Ctrl+S, the Quick Access Toolbar) saves it once the record has
  // nothing to save; a saved, unchanged design is not rewritten (its view would read its records again)
  const unsavedDesign = behind && (!!tab.isNew || state.dirty);
  useEffect(() => {
    if (behind) {
      const offGuard = registerModeGuard(tab.id, (reason, target) => (reason === 'close' ? cmds.current.leave(reason, target) : true));
      if (unsavedDesign) unsavedDesignSave.set(tab.id, () => cmds.current.save());
      return () => { offGuard(); unsavedDesignSave.delete(tab.id); };
    }
    const off = registerCommands(tab.id, {
      ...designerCommands(send, setMenu, selected),
      ...historyCommands(send),
      ...formatCommands(() => live.current.state, send, setFormatMenu, selected),
      themes: () => setThemesOpen(true),
      insertImage: () => setImagesOpen(true),
      ...chartPane.commands,
      backgroundImage: () => setBackgroundOpen(true),
      themeColors: () => setColorsOpen(true),
      themeFonts: () => setFontsOpen(true),
      ...layoutCommands(() => live.current.state, send, { shown: headerFooterShown, toggle: toggleHeaderFooter }, setLayoutMenu),
      ...clipboardCommands(() => live.current.state, send, () => clipContext(live.current.host, t)),
      // la galerie Contrôles : le même outil que la boîte à outils (le prochain clic dans une section pose le contrôle)
      ...Object.fromEntries(Object.entries(GALLERY_TOOLS).map(([id, kind]) => [id, () => setTool({ kind: kind ?? null, locked: false })])),
      logo: () => logoFile.current?.click(),
      hyperlink: () => { void askHyperlink(modal, t).then((l) => { if (l && !live.current.readOnly) send({ type: 'edit', apply: (d) => insertHyperlink(d, l, live.current.labels) }); }); },
      title: () => cmds.current.addHeaderItem('title'),
      dateTime: () => cmds.current.addHeaderItem('dateTime'),
      save: async () => { await cmds.current.save(); },
      addExistingFields: () => setFieldList((v) => !v),
      propertySheet: () => setSheetVisible((v) => !v),
      tabOrder: () => cmds.current.tabOrder(),
      conditionalFormatting: () => cmds.current.conditions(),
      formatPainter: () => painter.toggle(),
      subformInNewWindow: () => { const n = subObjectOf(live.current.state); if (n) void dispatch({ type: 'open', kind: 'form', name: n, mode: 'design' }); },
      convertMacros: () => { const { state: s } = live.current; convertObjectMacros({ kind: 'form', name: tab.name, doc: s.doc, readOnly: live.current.readOnly, modal, edit: (apply) => send({ type: 'edit', apply }) }).catch(showError); },
      viewCode: () => { const { state: s } = live.current; viewCode(firstCode(s.doc, s.selection, 'form'), 'form', tab.name, (name, line) => { void dispatch({ type: 'open', kind: 'module', name, mode: 'design', args: { line } }); }).catch(showError); },
    });
    const offGuard = registerModeGuard(tab.id, (reason, target) => cmds.current.leave(reason, target));
    return () => { off(); offGuard(); };
  }, [tab.id, behind, unsavedDesign, selected, layoutKind, chartPane.hasChart]);
  // Coller grisé tant qu'aucun presse-papiers (contrôles qu'un formulaire reçoit, objets du volet) n'a rien à coller
  const pasteable = useSyncExternalStore(subscribeClip, () => pasteEnabled(host.tools.map((x) => x.kind)));
  // L2 : mode Page éteint quand AllowLayoutView vaut false (la valeur en cours de modification compte)
  useBaseOptions();   // Enable Layout View can change while the view is open
  const layoutOk = allowsLayout(state.doc);
  const formOk = allowsFormView(state.doc), sheetOk = allowsDatasheet(state.doc);   // Allow Form View / Datasheet View: the value being edited counts
  const hasSub = subObjectOf(state) !== null;
  const hasCondTarget = conditionTarget(state) !== null;
  const canUndo = state.past.length > 0, canRedo = state.future.length > 0;   // Quick Access Toolbar Undo / Redo
  useEffect(() => (behind ? undefined : registerCommandStates(tab.id, { paste: { enabled: pasteable }, viewLayout: { enabled: layoutOk }, viewForm: { enabled: formOk }, viewDatasheet: { enabled: sheetOk }, subformInNewWindow: { enabled: hasSub }, conditionalFormatting: { enabled: hasCondTarget, tip: hasCondTarget ? undefined : t('designer.cond.needOne') }, formatPainter: painter.cmdState, ...historyStates(live.current.state) })),
    [tab.id, behind, pasteable, layoutOk, formOk, sheetOk, hasSub, hasCondTarget, painter.cmdState.enabled, painter.cmdState.active, canUndo, canRedo]);

  // F5 (Access, C7) : du mode Création au mode Formulaire, tant que cet onglet est actif
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F5' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      runCommand('viewForm');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);

  // Suppr, Ctrl+Z / Ctrl+Y (Access) : annuler, rétablir dans le document où que soit le focus dans la vue ou sur le ruban (la surface
  // les traite elle-même) ; jamais dans une zone de saisie, qui garde sa propre annulation
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const del = e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;   // Suppr après un bouton du ruban (Sélectionner la ligne…) : le focus n'est pas sur la surface
      if (e.defaultPrevented || (!del && (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (k !== 'z' && k !== 'y')))) return;
      const el = e.target as HTMLElement;
      if (live.current.readOnly || document.querySelector('[aria-modal="true"]') || el.isContentEditable || el instanceof HTMLTextAreaElement
        || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'color', 'file', 'range'].includes(el.type))) return;
      if (el !== document.body && !root.current?.contains(el) && !el.closest('.ribbon')) return;
      if (del && !deleteKeyAllowed(el)) return;   // Suppr depuis un select, une case, un onglet… : pas de suppression de la sélection
      e.preventDefault();
      send({ type: del ? 'deleteSelection' : k === 'z' ? 'undo' : 'redo' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  // un champ de la Liste des champs : au point de dépôt, ou sous le dernier contrôle du Détail
  const onAdd = useCallback((f: SourceField, at?: { section: number; left: number; top: number }) => {
    const { state: s, readOnly: ro, labels: l } = live.current;
    if (ro) return;
    const detail = s.doc.sections.findIndex((x) => x.kind === 'detail');
    const where = at ?? { section: detail, left: FIELD_LEFT, top: nextFreeTop(s.doc.sections[detail]) };
    // déposé (at) : le point de dépôt peut le faire entrer dans une disposition ; ajouté au clavier ou par double-clic, jamais
    send({ type: 'insert', section: where.section, controls: fieldControls(s.doc, f, where, l), ...(at ? { at: { x: at.left, y: at.top } } : {}) });
  }, []);
  /** Link fields proposed when a subform gets its Source Object and has none yet: from a relation between the two forms' sources,
   *  else the master's primary key (links.ts); one more edit per list, undone like any other, announced in the banner. */
  const proposeFor = async (names: string[], object: string) => {
    const master = live.current.state.doc.recordSource;
    if (!master) return;
    try {
      const childDoc = parseFormDoc((await api.objects.get('form', object)).definition).doc;
      const child = childDoc.recordSource;
      if (!child) return;
      const [mi, ci, rels] = await Promise.all([api.sources.describe(master), api.sources.describe(child), api.relations.list()]);
      const links = proposeLinks(mi, master, ci, child, rels);
      if (!links) return;
      for (const name of names) {
        const { state: s, readOnly: ro } = live.current;
        const c = findControl(s.doc, name)?.control;
        if (ro || !c || c.kind !== 'subform' || c.props.SourceObject !== object || c.props.LinkMasterFields || c.props.LinkChildFields) continue;
        const targets = [{ kind: 'control' as const, name }];
        send({ type: 'setProp', targets, name: 'LinkMasterFields', value: links.master.join(';') });
        send({ type: 'setProp', targets, name: 'LinkChildFields', value: links.child.join(';') });
        setLinked(t('form.subform.linked', { master: links.master.join(';'), child: links.child.join(';') }));
      }
    } catch { /* an unreadable form or source: nothing proposed, the links stay to be typed */ }
  };
  const proposing = useRef(proposeFor);
  proposing.current = proposeFor;
  /** The designer's dispatch, with the links proposed after a subform's Source Object is set. */
  const dispatchDesign = useCallback((a: DesignerAction) => {
    painter.painting(a);
    if (a.type.startsWith('select') || a.type === 'toggleSelect') setLinked(null);   // announced while its subform is selected
    if (a.type !== 'setProp' || a.name !== 'SourceObject' || typeof a.value !== 'string' || !a.value) return;
    const names = a.targets.flatMap((x) => (x.kind === 'control' ? [x.name] : []));
    if (names.length) void proposing.current(names, a.value);
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeFormatMenu = useCallback(() => setFormatMenu(null), []);
  const closeThemes = useCallback(() => setThemesOpen(false), []);
  const closeImages = useCallback(() => setImagesOpen(false), []);
  const closeBackground = useCallback(() => setBackgroundOpen(false), []);
  const pickBackground = useCallback((name: string | null) => {
    setBackgroundOpen(false);
    send({ type: 'edit', apply: (d) => setDocPicture(d, name === null ? null : { type: 'shared', value: name }) });
  }, [send]);
  const pickImage = useCallback((name: string) => { setImagesOpen(false); setTool(armedTool(name)); }, []);
  const closeColors = useCallback(() => setColorsOpen(false), []);
  const closeFonts = useCallback(() => setFontsOpen(false), []);
  const closeLayoutMenu = useCallback(() => setLayoutMenu(null), []);
  const closeSheet = useCallback(() => setSheetVisible(false), []);

  // the right-click menus (design-menu.ts): what needs this view's dialogs and panes
  const recordsApi: DesignMenuApi['records'] = layout && liveData ? {
    field: (name) => {
      const c = findControl(state.doc, name)?.control;
      const f = c && boundField(c, liveData.info);
      if (!f) return null;
      const v = liveData.rows[row]?.[liveData.info.fields.indexOf(f)];
      return { field: f.name, value: v === null || v === undefined ? '' : String(v), filtered: recView.filter.some((x) => sameName(x.field, f.name)) };
    },
    sort: (field, dir) => setRecView((v) => ({ ...v, sort: { field, dir } })),
    clearFilter: (field) => setRecView((v) => ({ ...v, filter: v.filter.filter((x) => !sameName(x.field, field)) })),
    filter: (field, op, by) => {
      const def = liveData.info.fields.find((x) => sameName(x.name, field));
      if (!def) return;
      void (async () => {
        const raw = by === 'current' ? liveData.rows[row]?.[liveData.info.fields.indexOf(def)] ?? null : await modal.prompt({ titleKey: 'datasheet.filter.fieldTitle', labelKey: 'designMenu.filterValue', initial: '' });
        if (raw === null && by === 'ask') return;
        try {
          const criteria = selectionCriteria(op, def as never, raw);
          setRecView((v) => ({ ...v, filter: [...v.filter.filter((x) => !sameName(x.field, field)), { field, criteria }] }));
        } catch (e) { await showError(e); }
      })();
    },
  } : undefined;
  const menuApi: DesignMenuApi = {
    eventCode: (at) => { const { state: s, readOnly: ro, tab: doc } = live.current; void openEventCode({ doc: s.doc, tabId: tab.id, getDoc: () => live.current.state.doc, objectKind: 'form', object: doc.name, at, readOnly: ro, send,
      open: (name, line) => { void dispatch({ type: 'open', kind: 'module', name, mode: 'design', args: { line } }); } }).catch(showError); },
    ...(layout ? {} : { tabOrder: () => { void cmds.current.tabOrder(); } }),
    subObject: () => { const n = subObjectOf(live.current.state); if (n) void dispatch({ type: 'open', kind: 'form', name: n, mode: 'design' }); },
    conditions: () => { void cmds.current.conditions(); },
    showSheet: () => setSheetVisible(true),
    ...(recordsApi && { records: recordsApi }),
  };
  if (typeof phase === 'object') return <div className="doc-empty muted" role="alert" data-testid="form-load-error">{phase.error}</div>;
  if (phase === 'loading' || region === null) return <div className="form-design" ref={root} />;
  return (
    <DocThemeProvider docProps={state.doc.props} mode={appMode}><ChartDocSource.Provider value={state.doc.recordSource ?? null}>
    <div className="form-design" ref={root} data-testid="form-design">
      {notice.dropped > 0 && <div className="fz-banner" role="status" data-testid="form-dropped">{t('form.dropped', { count: notice.dropped })}</div>}
      {notice.badSource && <div className="fz-banner" role="status" data-testid="form-bad-source">{t('form.badSource')}</div>}
      {sourceError && <div className="fz-banner" role="status" data-testid="form-source-error">{sourceError}</div>}
      {linked && <div className="fz-banner" role="status" data-testid="form-subform-linked">{linked}</div>}
      {layout && liveData?.notice && !(liveData.notice === 'unreadable' && sourceError) && <div className="fz-banner" role="status" data-testid="layout-notice">{t(`layoutView.notice.${liveData.notice}`)}</div>}
      <Designer state={state} dispatch={dispatchDesign} host={view.host} readOnly={readOnly} tool={tool} onTool={setTool} sheetVisible={sheetVisible} onSheetClose={closeSheet} menu={menuApi}
        side={<>{fieldList && <FieldList fields={fields} readOnly={readOnly} onAdd={onAdd} />}{chartPane.side}</>} restrict={view.restrict} background={bgPicture} />
      {layout && <LayoutRecordBar row={row} count={liveData?.rows.length ?? 0} onGo={setRow} />}
      {menu && <ArrangePopup menu={menu} state={state} dispatch={send} onClose={closeMenu} readOnly={readOnly} />}
      {layoutMenu && <LayoutPopupMenu key={layoutMenu} id={layoutMenu} state={state} dispatch={send} onClose={closeLayoutMenu} readOnly={readOnly} />}
      <FormatBoxes tabId={tab.id} behind={behind} state={state} dispatch={send} sectionLabel={host.sectionLabel} />
      {formatMenu && <FormatPopup id={formatMenu} state={state} dispatch={send} docKind="form" sectionLabel={host.sectionLabel} onClose={closeFormatMenu} readOnly={readOnly} />}
      {imagesOpen && <ImageGallery mode="insert" readOnly={readOnly} onPick={pickImage} onClose={closeImages} />}
      {chartPane.popup}
      {backgroundOpen && <ImageGallery mode="background" readOnly={readOnly} onPick={pickBackground} onNone={() => pickBackground(null)} onClose={closeBackground} />}
      {themesOpen && <ThemeGallery kind="form" dispatch={send} appDispatch={dispatch} onClose={closeThemes} readOnly={readOnly} />}
      {colorsOpen && <ColorsGallery kind="form" appDispatch={dispatch} dispatch={send} onClose={closeColors} readOnly={readOnly} />}
      {fontsOpen && <FontsGallery kind="form" appDispatch={dispatch} dispatch={send} onClose={closeFonts} readOnly={readOnly} />}
      <input ref={logoFile} type="file" hidden accept={PICTURE_ACCEPT} data-testid="form-logo-file"
        onChange={(e) => { readLogo(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
    </ChartDocSource.Provider></DocThemeProvider>
  );
}
