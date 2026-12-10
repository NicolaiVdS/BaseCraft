// État en mode Création : le concepteur générique (A4) avec l'hôte des états, la Feuille de propriétés, la Liste des champs,
// la mise en page du ruban ; chargement par loadReportDoc, enregistrement par api.objects (genre 'report').
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { ControlKind, DesignDoc } from '../../../shared/design/model';
import type { DisplayContext } from '../../../shared/expr/localize';
import { sameName } from '../../../shared/field-types';
import { localeInfo } from '../../../shared/locale-format';
import type { SourceField } from '../../../shared/record-source';
import { uniqueReportName } from '../../../shared/report/instant';
import { effectiveTheme } from '../../../shared/design/theme';
import { DocThemeProvider, useBaseTheme } from '../../design/theme-context';
import { ChartDocSource } from '../../form/controls/ChartCtl';
import { pageGeometry, readReport, type ColumnSetup, type PageSetup } from '../../../shared/report/model';
import { api } from '../../bridge';
import { ArrangePopup, Designer, FormatPopup, LayoutPopupMenu, type CanvasProps, type ToolState } from '../../designer/Designer';
import { clipboardCommands, clipContext, pasteEnabled, subscribeClip } from '../../designer/designer-clipboard';
import { designerCommands, historyCommands, historyStates, selectedCount, subObjectOf, type ArrangeMenu } from '../../designer/designer-commands';
import { FormatBoxes } from '../../designer/FormatBoxes';
import { formatCommands, type FormatPopupId } from '../../designer/format-commands';
import { layoutCommands, layoutKey, type LayoutPopup } from '../../designer/layout-commands';
import { deleteKeyAllowed } from '../../designer/delete-guard';
import { designerReducer, findControl, initDesigner, sectionBottomLimit, setDocPicture, setDocProp, type DesignerAction } from '../../designer/designer-model';
import { registerOpenDesign } from '../../designer/open-designs';
import { ColorsGallery } from '../../designer/ColorsGallery';
import { FontsGallery } from '../../designer/FontsGallery';
import { ThemeGallery } from '../../designer/ThemeGallery';
import { ImageGallery } from '../../designer/ImageGallery';
import { armedTool, readPictureFile, sectionBackground } from '../../designer/image-gallery-model';
import { boundControlWithLabel } from '../../designer/field-controls';
import { conditionTarget, editConditions } from '../../designer/ConditionsDialog';
import { FieldList } from '../../designer/FieldList';
import { useChartPane } from '../../designer/chart-pane';
import { fromSourceRef } from '../../designer/property-sheet-model';
import { RibbonPopup } from '../../designer/RibbonPopup';
import type { PropertySheetContext } from '../../designer/sheet-types';
import type { DocViewProps } from '../../shell/DocumentTabs';
import { errorMessage, useErrorDialog, useModal, type ModalApi } from '../../shell/Modal';
import { nameErrorKey } from '../../shell/nav-menu-items';
import { useFormatPainter } from '../../designer/format-painter';
import { convertObjectMacros } from '../../designer/convert-events-run';
import { firstCode, viewCode } from '../../designer/view-code';
import { discardCodeBehind, keepCodeBehind } from '../../designer/code-module';
import { registerCommandStates, registerCommands, registerModeGuard, runCommand, type CommandHandlers, type CommandId } from '../../shell/ribbon-model';
import { editsDesign, sameView, type DocMode } from '../../state/app-state';
import { useBaseOptions } from '../../shell/startup';
import { allowsLayout } from '../../form/views';
import { unsavedDesignSave, unsavedRunDoc } from '../../query/unsaved-run';
import { loadReportDoc, ReportLoadError } from '../load';
import { setupInput, withPageSetup, withSetup, type PageSetupChoice, type PageSetupInput } from '../page-setup';
import { PageSetupDialog, PageSetupMenu } from '../PageSetupDialog';
import { ReportLayoutCanvas } from '../ReportLayoutCanvas';
import { previewFromDesign, ReportIssues } from '../ReportPreviewView';
import { useReportFlow } from '../useReportFlow';
import { addTotal, groupOn, sortOn, TOTAL_FNS, type TotalFn } from './grouping-model';
import { openEventCode } from '../../designer/event-code';
import type { DesignMenuApi } from '../../designer/design-menu';
import { GroupingPane } from './GroupingPane';
import { headerItemControls, insertPageNumbers, reportHeaderItem } from './header-items';
import { askHyperlink } from '../../designer/hyperlink-item';
import { insertHyperlink } from './picture-item';
import { PageNumbersDialog, type PageNumberChoice } from './PageNumbersDialog';
import { reportHost, reportRenderControl } from './report-host';
import { printMargins } from '../../settings-store';
import { useSaveGate } from '../../shell/save-gate';
import { blankReport, detailHidden, removesControls, reportDesignStates } from './report-sections';
import { layoutNoticeKey, reportView } from './report-view';
import { useDocPicture, useResources } from '../../design/resources';
import { PICTURE_ACCEPT, usedPictureKeys } from '../../../shared/pictures';

const FIELD_LEFT = 1418;   // 2,5 cm : un champ ajouté sans point de dépôt, son étiquette à gauche
const FIELD_GAP = 113;     // 0,2 cm sous le contrôle le plus bas
interface Lists { tables: string[]; queries: string[]; forms: string[]; reports: string[] }
const NO_LISTS: Lists = { tables: [], queries: [], forms: [], reports: [] };
/** La galerie Contrôles du ruban choisit l'outil de la boîte à outils. */
const TOOL_COMMANDS: Partial<Record<CommandId, ControlKind | null>> = {
  select: null, textBox: 'textBox', label: 'label', insertPageBreak: 'pageBreak', comboBox: 'comboBox', line: 'line', rectangle: 'rectangle',
  checkBox: 'checkBox', optionButton: 'optionButton', image: 'image', subform: 'subform', button: 'commandButton', tabControl: 'tabControl', optionGroup: 'optionGroup', listBox: 'listBox', toggleButton: 'toggleButton', attachment: 'attachment',
};

// État vierge (Créer › État vide) : la Liste des champs s'ouvre avec l'onglet de ce nom, une seule fois.
const fieldListRequests = new Set<string>();
export function requestFieldList(name: string): void { fieldListRequests.add(name); }
/** Créer › État (AutoReport) : la définition du nouvel onglet de ce nom provisoire, ouvert non enregistré en Aperçu avant impression
 *  (Access : enregistré à la fermeture, sur Oui, ou sur Enregistrer) ; lue à l'ouverture de sa conception, restée derrière l'aperçu. */
let newReportFor: { name: string; doc: DesignDoc } | null = null;
export function requestNewReport(name: string, doc: DesignDoc): void { newReportFor = { name, doc }; }
const takeFieldListRequest = (name: string): boolean => fieldListRequests.delete(name);

interface Leaving { mode: DocMode; name: string; isNew: boolean; busy: boolean; flush(): Promise<void>; dirty(): boolean; confirm: ModalApi['confirm']; save(): Promise<boolean>; unsaved(keep: boolean): void }
/** Avant que la vue parte : l'Aperçu avant impression et l'état (Mode État) montrent l'état tel qu'il est, enregistré ou non (Access,
 *  comme une requête). Fermer : des modifications -> Oui (enregistrer), Non (abandonnées), Annuler. Création ↔ Page (L3) : le même
 *  concepteur reste, rien n'est demandé (modifications et annulations gardées), pas même pendant un enregistrement. */
export async function leaveReportDesign(reason: 'mode' | 'close', target: DocMode | undefined, d: Leaving): Promise<boolean> {
  if (reason === 'mode' && sameView(d.mode, target)) return true;
  if (d.busy) return false;
  await d.flush();
  if (reason === 'mode' && (target === 'run' || target === 'state')) { d.unsaved(d.isNew || d.dirty()); return true; }
  if (reason === 'mode' && d.isNew) {
    // garde-fou : seul l'aperçu ou l'état (ci-dessus) peut quitter un état jamais enregistré ; une autre voie le lirait absent de la base
    return d.save();
  }
  if (d.dirty() || d.isNew) {
    const r = await d.confirm({ titleKey: 'report.saveFirstTitle', messageKey: 'report.saveFirst', params: { name: d.name }, buttons: ['yes', 'no', 'cancel'] });
    if (r === 'cancel' || (r === 'yes' && !(await d.save()))) return false;
    if (r === 'no') await discardCodeBehind('report', d.name);
    else await keepCodeBehind('report', d.name);
  } else await keepCodeBehind('report', d.name);
  return true;
}

export function ReportDesignView({ tab, active, readOnly, dispatch }: DocViewProps) {
  const { t, i18n } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  const [state, send] = useReducer(designerReducer, undefined, () => {
    // Create › Report: the AutoReport's definition, which the preview in front reads from the stash (as a modified report's)
    const seed = tab.isNew && newReportFor?.name === tab.name ? newReportFor.doc : null;
    if (seed) unsavedRunDoc.set(tab.id, seed);
    return initDesigner(seed ?? blankReport(printMargins()), 'report');
  });
  const painter = useFormatPainter(state, send, readOnly);
  const [phase, setPhase] = useState<'loading' | 'ready' | { error: string; list?: string[] }>(tab.isNew ? 'ready' : 'loading');
  const [described, setDescribed] = useState<{ key: string; fields: SourceField[] }>({ key: 'null', fields: [] });
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [lists, setLists] = useState<Lists>(NO_LISTS);
  const [region, setRegion] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolState>({ kind: null, locked: false });
  const [sheetVisible, setSheetVisible] = useState(true);
  const [fieldList, setFieldList] = useState(() => takeFieldListRequest(tab.name));
  useEffect(() => { if (newReportFor?.name === tab.name) newReportFor = null; }, [tab.name]);
  const [menu, setMenu] = useState<ArrangeMenu | null>(null);
  const [formatMenu, setFormatMenu] = useState<FormatPopupId | null>(null);
  const [themesOpen, setThemesOpen] = useState(false);
  const [imagesOpen, setImagesOpen] = useState(false);
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);
  const [fontsOpen, setFontsOpen] = useState(false);
  const [layoutMenu, setLayoutMenu] = useState<LayoutPopup | null>(null);
  const [pageMenu, setPageMenu] = useState<'margins' | 'pageSize' | null>(null);
  const [showMargins, setShowMargins] = useState(false);   // Afficher les marges (ribbon): the printable area of the first page, dashed
  const [grouping, setGrouping] = useState(false);
  const [totalsMenu, setTotalsMenu] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  // Données seulement: stored in the report's page setup (one undoable edit)
  const dataOnly = useMemo(() => readReport(state.doc, []).page.dataOnly === true, [state.doc]);
  const root = useRef<HTMLDivElement>(null);
  const loaded = useRef<{ name: string; token: number } | null>(null);
  const savedDoc = useRef<DesignDoc | null>(null);   // the design last saved: still shown, nothing to save (before the render says so)

  useEffect(() => { void api.app.getSettings().then((s) => setRegion(s.region), () => setRegion('en-US')); }, []);
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const display = useMemo<DisplayContext>(() => ({ lang, region: localeInfo(region ?? 'en-US') }), [lang, region]);
  const source = state.doc.recordSource;
  const sourceKey = JSON.stringify(source);
  const fields = described.key === sourceKey ? described.fields : [];
  const fieldNames = useMemo(() => fields.map((f) => f.name), [fields]);
  const sheet = useMemo<PropertySheetContext>(() => ({ display, fields: fieldNames, tables: lists.tables, queries: lists.queries,
    objects: (k) => (k === 'form' ? lists.forms : lists.reports), owner: { tabId: tab.id, name: tab.name, doc: () => live.current.state.doc } }),
    [display, fieldNames, lists, tab.id, tab.name]);
  const theme = effectiveTheme(state.doc.props, useBaseTheme());   // les états se dessinent toujours en mode clair
  const renderControl = useMemo(() => reportRenderControl(display, tab.name), [display, tab.name]);
  const host = useMemo(() => {
    const g = pageGeometry(readReport(state.doc, []).page);
    return { ...reportHost({ doc: state.doc, sheet, t, renderControl }), pageGuide: showMargins ? { width: g.printableWidth, height: g.printableHeight } : undefined };
  }, [state.doc, sheet, t, renderControl, showMargins]);
  // les avertissements du moteur, une fois les champs de la source connus
  // (une source illisible : ses champs inconnus ne sont pas répétés champ par champ, le bandeau le dit)
  const { map: resources, ready: resourcesReady } = useResources(usedPictureKeys(state.doc));
  const issues = useMemo(() => (described.key === sourceKey ? readReport(state.doc, described.fields, { theme, resources }).issues : [])
    .filter((i) => resourcesReady || i.code !== 'pictureMissing')   // pas d'avertissement tant que la galerie n'est pas lue
    .filter((i) => !sourceError || i.code !== 'unknownField'), [state.doc, described, sourceKey, sourceError, theme, resources, resourcesReady]);
  // Totaux : une seule zone de texte du Détail liée à un champ de la source est sélectionnée
  const totalOf = (doc: DesignDoc, name: string) => {
    const e = findControl(doc, name);
    const src = e?.control.props.ControlSource;
    if (!e || e.control.kind !== 'textBox' || doc.sections[e.section]?.kind !== 'detail' || typeof src !== 'string' || src.startsWith('=')) return null;
    const field = fields.find((f) => sameName(f.name, src));
    return field ? { name: e.control.name, field } : null;
  };
  const totalTarget = useMemo(() => {
    const sel = state.selection;
    return sel.kind !== 'controls' || sel.names.length !== 1 ? null : totalOf(state.doc, sel.names[0]!);
  }, [state.selection, state.doc, fields]);   // eslint-disable-line react-hooks/exhaustive-deps -- totalOf reads `fields`
  const totalKey = totalTarget?.name ?? null;

  const live = useRef({ state, readOnly, tab, phase, totalTarget });
  live.current = { state, readOnly, tab, phase, totalTarget };
  const liveHost = useRef(host);   // à part : `host` lit `live` (la feuille)
  liveHost.current = host;

  // la définition : à l'ouverture, puis à chaque enregistrement venu d'ailleurs tant que rien n'est modifié ici
  useEffect(() => {
    if (tab.isNew) return;
    const prev = loaded.current;
    loaded.current = { name: tab.name, token: tab.reloadToken };
    if (prev && (prev.token === tab.reloadToken || live.current.state.dirty)) return;   // renommé, notre propre enregistrement, ou des modifications à garder
    let current = true;
    loadReportDoc(api, tab.name).then((doc) => {
      if (!current) return;
      send({ type: 'load', doc, objectKind: 'report' });
      setPhase('ready');
      // L3 : un état dont la définition interdit le mode Page s'ouvre en mode Création (quelle que soit la voie qui l'a demandé)
      if (live.current.tab.mode === 'layout' && !allowsLayout(doc, 'report')) dispatch({ type: 'setMode', id: tab.id, mode: 'design' });
    }, (e) => {
      if (!current) return;
      if (e instanceof ReportLoadError) { setPhase({ error: t(`report.${e.code}`), list: e.list }); return; }
      const m = errorMessage(e);
      setPhase({ error: t(m.key, m.params) });
    });
    return () => { current = false; };
  }, [tab.name, tab.isNew, tab.reloadToken, t]);

  // les tables et objets proposés par la feuille (source, sous-état, contenu des listes)
  useEffect(() => {
    let current = true;
    Promise.all([api.tables.list(), api.objects.list()]).then(([ts, os]) => {
      if (!current) return;
      const of = (k: string) => os.filter((o) => o.kind === k).map((o) => o.name);
      setLists({ tables: ts.map((x) => x.name), queries: of('query'), forms: of('form'), reports: of('report') });
    }, () => { /* une base fermée entre-temps : la feuille propose des listes vides */ });
    return () => { current = false; };
  }, [tab.reloadToken]);

  // les champs de la source (feuille, Liste des champs, avertissements) ; une erreur s'affiche, le concepteur reste utilisable
  useEffect(() => {
    setSourceError(null);
    if (!source) { setDescribed({ key: sourceKey, fields: [] }); return; }
    let current = true;
    api.sources.describe(source).then((info) => { if (current) setDescribed({ key: sourceKey, fields: info.fields }); }, (e) => {
      if (!current) return;
      const m = errorMessage(e);
      setDescribed({ key: sourceKey, fields: [] });
      setSourceError(t('report.sourceError', { name: fromSourceRef(source), message: t(m.key, m.params) }));
    });
    return () => { current = false; };
  }, [sourceKey, tab.reloadToken, t]);   // `source` suit sourceKey

  // `tab.mode`: back from the preview (this design stays mounted behind it), whose unmount cleared the tab's flag (as a query)
  useEffect(() => { dispatch({ type: 'setDirty', id: tab.id, dirty: state.dirty }); }, [state.dirty, tab.id, tab.mode, dispatch]);
  useEffect(() => () => { void dispatch({ type: 'setDirty', id: tab.id, dirty: false }); }, [tab.id, dispatch]);   // les modifications partent avec la vue

  // Suppr, Ctrl+Z / Ctrl+Y (Access), comme FormDesignView : annuler, rétablir où que soit le focus dans la vue ou sur le ruban (la surface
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

  /** Toute action passe par ici : une modification qui fait disparaître des contrôles (paire de sections, regroupement) demande d'abord. */
  const guarded = useCallback((a: DesignerAction) => {
    if (a.type === 'edit') {
      const doc = live.current.state.doc;
      if (removesControls(doc, a.apply(doc))) {
        void modal.confirm({ titleKey: 'app.title', messageKey: 'report.confirmRemoveSections', buttons: ['yes', 'no'], defaultButton: 'no' })
          .then((r) => { if (r === 'yes') send(a); });
        return;
      }
    }
    painter.painting(a);
  }, [modal, painter.painting]);

  /** Un brouillon de la feuille se valide à la sortie du champ : il atteint le document avant l'enregistrement. */
  const flush = async () => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !root.current?.contains(el)) return;
    el.blur();
    await new Promise((r) => setTimeout(r));
  };
  const askName = (initial: string) => modal.prompt({ titleKey: 'report.saveAsTitle', labelKey: 'report.nameLabel', initial,
    validate: (v) => { const k = nameErrorKey(v); return k && t(k); } });

  const saveNow = async (): Promise<boolean> => {
    const { readOnly: ro, tab: doc, phase: ph } = live.current;
    if (ro || ph !== 'ready') return false;
    try {
      await flush();
      let name = doc.isNew ? await askName(uniqueReportName((await api.objects.list('report')).map((o) => o.name), doc.name)) : doc.name;
      for (;;) {
        if (name === null) return false;
        const def = live.current.state.doc;
        const r = await api.objects.save('report', name, def, doc.isNew ? null : doc.name);
        if (r.ok) {
          savedDoc.current = def;
          await keepCodeBehind('report', doc.name, name);
          send({ type: 'saved', doc: def });
          loaded.current = { name, token: doc.reloadToken + 1 };   // objectSaved l'augmente : ce n'est pas une modification venue d'ailleurs
          dispatch(doc.isNew ? { type: 'objectSaved', kind: 'report', name, tabId: doc.id } : { type: 'objectSaved', kind: 'report', name });
          return true;
        }
        await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: `dialog.op.${r.reason}`, buttons: ['ok'] });
        if (!doc.isNew || (r.reason !== 'nameExists' && r.reason !== 'nameInvalid')) return false;
        name = await askName(name);
      }
    } catch (e) {
      await showError(e);   // bc:invalidArgument au-delà de la taille permise : le concepteur reste modifié
      return false;
    }
  };
  /** One save at a time; leaving waits for the one under way (Access's save is over before the next action). */
  const { busy, save, settled } = useSaveGate(saveNow, false);

  /** Vers l'aperçu, son « Fermer » ramènera ici. */
  const leave = async (reason: 'mode' | 'close', target?: DocMode): Promise<boolean> => {
    await settled();   // closed or switched while Ctrl+S is saving: once saved (Access)
    const doc = live.current.tab;
    const clean = () => live.current.state.doc === savedDoc.current;
    const ok = await leaveReportDesign(reason, target, {
      mode: doc.mode, name: doc.name, isNew: !!doc.isNew && !clean(), busy: !!busy.current, flush, dirty: () => !clean() && live.current.state.dirty, confirm: modal.confirm, save,
      unsaved: (keep) => { // what the preview shows: the design as it stands, unsaved
        if (keep) unsavedRunDoc.set(doc.id, live.current.state.doc); else unsavedRunDoc.delete(doc.id);
      },
    });
    if (ok && reason === 'mode' && !sameView(doc.mode, target)) previewFromDesign.set(doc.id, doc.mode);   // « Fermer » y ramène
    return ok;
  };

  const setup = (patch: Partial<PageSetup>) => guarded({ type: 'edit', apply: (d) => withPageSetup(d, patch) });
  /** Mise en page (Page Setup): its tabs; Page Setup > Columns opens the Colonnes tab. One edit, undoable. */
  const pageSetupDialog = async (tab: PageSetupInput['tab'] = 'options') => {
    const next = await modal.custom<PageSetupChoice>((close) => <PageSetupDialog input={setupInput(live.current.state.doc, tab)} onClose={close} />,
      { titleKey: 'report.pageSetup.title' });
    if (next && !live.current.readOnly) guarded({ type: 'edit', apply: (x) => withSetup(x, next) });
  };
  const columnsDialog = () => pageSetupDialog('columns');

  /** Masquer les détails : la propriété Visible du Détail (faux, ou retirée pour revenir au défaut), annulable. */
  const hideDetails = () => {
    const doc = live.current.state.doc;
    const i = doc.sections.findIndex((x) => x.kind === 'detail');
    if (i < 0 || live.current.readOnly) return;
    guarded({ type: 'setProp', targets: [{ kind: 'section', index: i }], name: 'Visible', value: detailHidden(doc) ? undefined : false });
  };
  const pageNumbers = async () => {
    const o = await modal.custom<PageNumberChoice>((close) => <PageNumbersDialog onClose={close} />, { titleKey: 'report.pageNumbers.title' });
    if (o && !live.current.readOnly) guarded({ type: 'edit', apply: (d) => insertPageNumbers(d, { ...o, lang }) });
  };
  /** Logo, Titre (le nom de l'onglet), Date et heure : dans l'en-tête d'état, puis sélectionnés ; un titre, une date et une heure
   *  déjà là sont repris (sélectionnés), pas copiés. */
  const headerItem = (item: 'logo' | 'title' | 'dateTime', picture?: string) => {
    const { state: s, readOnly: ro } = live.current;
    if (ro) return;
    const apply = (d: DesignDoc) => reportHeaderItem(d, item, { title: live.current.tab.name, ...(picture ? { picture } : {}) });
    const next = apply(s.doc);
    const names = item === 'logo' ? next.sections.flatMap((x) => x.controls).filter((c) => !findControl(s.doc, c.name)).map((c) => c.name)
      : headerItemControls(next, item);
    guarded({ type: 'edit', apply });
    if (names.length) send({ type: 'select', selection: { kind: 'controls', names } });
  };
  const pickLogo = (f: File | undefined) => {
    if (!f) return;
    readPictureFile(f).then((url) => headerItem('logo', url), (e: unknown) => { void showError(e); });
  };
  /** Le total choisi, sous la zone de texte sélectionnée ; le premier contrôle ajouté est sélectionné (la feuille le montre). */
  const total = (fn: TotalFn, control?: string) => {
    const { state: s, readOnly: ro, totalTarget } = live.current;
    const target = control ? totalOf(s.doc, control) : totalTarget;
    const e = target && findControl(s.doc, target.name);
    if (ro || !target || !e) return;
    const apply = (d: DesignDoc) => addTotal(d, target.field, fn, e.control.left, e.control.width, target.name);
    const added = apply(s.doc).sections.flatMap((x) => x.controls).find((c) => !findControl(s.doc, c.name));
    guarded({ type: 'edit', apply });
    if (added) send({ type: 'select', selection: { kind: 'controls', names: [added.name] } });
  };

  const conditions = async () => {
    const a = live.current.readOnly ? null : await editConditions(modal, live.current.state, display, false);
    if (a && !live.current.readOnly) guarded(a);
  };
  const cmds = useRef({ save, leave, pageSetupDialog, columnsDialog, hideDetails, pageNumbers, headerItem, conditions });
  cmds.current = { save, leave, pageSetupDialog, columnsDialog, hideDetails, pageNumbers, headerItem, conditions };
  useEffect(() => registerCommandStates(tab.id, { printDataOnly: { enabled: true, active: dataOnly } }), [tab.id, dataOnly]);
  const selected = selectedCount(state);
  const layoutKind = layoutKey(state);
  const chartPane = useChartPane({ state, dispatch: guarded, readOnly, tables: lists.tables, queries: lists.queries, onTool: setTool });
  // the preview runs in front (DocumentView keeps this design behind it): this design registers no command, only its close guard
  // (closing the tab there asks to save the design, as a query does). A tab merely in the
  // background still registers, its close guard above all (else a modified report closed from another tab is lost unasked)
  const behind = !editsDesign(tab.mode);
  // la galerie des thèmes retrouve ce concepteur pour lui retirer son thème propre
  useEffect(() => registerOpenDesign({ kind: 'report', name: tab.name, clearTheme: () => {
    if (live.current.state.doc.props.Theme !== undefined) send({ type: 'edit', apply: (d) => setDocProp(d, 'Theme', undefined) });
  } }), [tab.name]);
  // the preview in front shows a new or modified design: Save there (Ctrl+S, the Quick Access Toolbar) saves it
  const unsavedDesign = behind && (!!tab.isNew || state.dirty);
  useEffect(() => {
    if (behind) {
      const offGuard = registerModeGuard(tab.id, (reason, target) => (reason === 'close' ? cmds.current.leave(reason, target) : true));
      if (unsavedDesign) unsavedDesignSave.set(tab.id, () => cmds.current.save());
      return () => { offGuard(); unsavedDesignSave.delete(tab.id); };
    }
    const tools: CommandHandlers = Object.fromEntries(Object.entries(TOOL_COMMANDS).map(([id, kind]) => [id, () => setTool({ kind: kind ?? null, locked: false })]));
    const off = registerCommands(tab.id, {
      ...designerCommands(guarded, setMenu, selected),
      themes: () => setThemesOpen(true),
      insertImage: () => setImagesOpen(true),
      ...chartPane.commands,
      backgroundImage: () => setBackgroundOpen(true),
      themeColors: () => setColorsOpen(true),
      themeFonts: () => setFontsOpen(true),
      ...historyCommands(guarded),
      ...formatCommands(() => live.current.state, guarded, setFormatMenu, selected),   // the report's own defaults (documentKind)
      ...layoutCommands(() => live.current.state, guarded, undefined, setLayoutMenu),
      ...clipboardCommands(() => live.current.state, guarded, () => clipContext(liveHost.current, t)),
      ...tools,
      save: async () => { await cmds.current.save(); },
      addExistingFields: () => setFieldList((v) => !v),
      propertySheet: () => setSheetVisible((v) => !v),
      formatPainter: () => painter.toggle(),
      subreportInNewWindow: () => { const n = subObjectOf(live.current.state); if (n) void dispatch({ type: 'open', kind: 'report', name: n, mode: 'design' }); },
      convertMacros: () => { const { state: s } = live.current; convertObjectMacros({ kind: 'report', name: tab.name, doc: s.doc, readOnly: live.current.readOnly, modal, edit: (apply) => send({ type: 'edit', apply }) }).catch(showError); },
      viewCode: () => { const { state: s } = live.current; viewCode(firstCode(s.doc, s.selection, 'report'), 'report', tab.name, (name, line) => { void dispatch({ type: 'open', kind: 'module', name, mode: 'design', args: { line } }); }).catch(showError); },
      pageSetupDialog: () => cmds.current.pageSetupDialog(),
      columns: () => cmds.current.columnsDialog(),
      portrait: () => setup({ orientation: 'portrait' }),
      landscape: () => setup({ orientation: 'landscape' }),
      margins: () => setPageMenu((m) => (m === 'margins' ? null : 'margins')),
      showMargins: () => setShowMargins((v) => !v),
      pageSize: () => setPageMenu((m) => (m === 'pageSize' ? null : 'pageSize')),
      groupSort: () => setGrouping((v) => !v),
      ...(totalKey ? { reportTotals: () => setTotalsMenu((v) => !v) } : {}),   // sinon le ruban le montre désactivé
      hideDetails: () => cmds.current.hideDetails(),
      pageNumbers: () => cmds.current.pageNumbers(),
      conditionalFormatting: () => cmds.current.conditions(),
      logo: () => logoInput.current?.click(),
      printDataOnly: () => setup({ dataOnly: readReport(live.current.state.doc, []).page.dataOnly ? undefined : true }),
      hyperlink: () => { void askHyperlink(modal, t).then((l) => { if (l && !live.current.readOnly) guarded({ type: 'edit', apply: (d) => insertHyperlink(d, l, t('designer.ctlPrefix.label')) }); }); },
      title: () => cmds.current.headerItem('title'),
      dateTime: () => cmds.current.headerItem('dateTime'),
    });
    const offGuard = registerModeGuard(tab.id, (reason, target) => cmds.current.leave(reason, target));
    return () => { off(); offGuard(); };
  }, [tab.id, behind, unsavedDesign, selected, layoutKind, guarded, totalKey, chartPane.hasChart]);   // setup ne lit que guarded

  // boutons enfoncés : orientation, volet Regrouper, trier et total affiché, Détail masqué
  const pasteable = useSyncExternalStore(subscribeClip, () => pasteEnabled(host.tools.map((x) => x.kind)));   // Coller grisé sinon
  // L3 : mode Page éteint quand AllowLayoutView vaut false (la valeur en cours de modification compte) ; le volet Regrouper est
  // masqué en mode Page, son bouton n'y est donc pas enfoncé
  useBaseOptions();   // Enable Layout View can change while the view is open
  const states = JSON.stringify({ ...reportDesignStates(state.doc, grouping && tab.mode !== 'layout'), ...historyStates(state), subreportInNewWindow: { enabled: subObjectOf(state) !== null }, conditionalFormatting: { enabled: conditionTarget(state) !== null, tip: conditionTarget(state) !== null ? undefined : t('designer.cond.needOne') }, formatPainter: painter.cmdState, paste: { enabled: pasteable }, viewLayout: { enabled: allowsLayout(state.doc, 'report') }, showMargins: { enabled: true, active: showMargins } });
  useEffect(() => (behind ? undefined : registerCommandStates(tab.id, JSON.parse(states))), [tab.id, behind, states]);

  // un champ de la Liste des champs : au point de dépôt, ou sous le contrôle le plus bas du Détail
  const onAdd = useCallback((f: SourceField, at?: { section: number; left: number; top: number }) => {
    const { state: s, readOnly: ro } = live.current;
    if (ro) return;
    const detail = Math.max(0, s.doc.sections.findIndex((x) => x.kind === 'detail'));
    const d = s.doc.sections[detail];
    const where = at ?? { section: detail, left: FIELD_LEFT, top: d && d.controls.length ? sectionBottomLimit(d) + FIELD_GAP : 0 };
    send({ type: 'insert', section: where.section, controls: boundControlWithLabel(s.doc, f, where, { objectKind: 'report', labelSuffix: t('designer.ctlPrefix.label') }) });
  }, [t]);
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeThemes = useCallback(() => setThemesOpen(false), []);
  const closeImages = useCallback(() => setImagesOpen(false), []);
  const closeBackground = useCallback(() => setBackgroundOpen(false), []);
  const pickBackground = useCallback((name: string | null) => {
    setBackgroundOpen(false);
    guarded({ type: 'edit', apply: (d) => setDocPicture(d, name === null ? null : { type: 'shared', value: name }) });
  }, [guarded]);
  const pickImage = useCallback((name: string) => { setImagesOpen(false); setTool(armedTool(name)); }, []);
  const closeColors = useCallback(() => setColorsOpen(false), []);
  const closeFonts = useCallback(() => setFontsOpen(false), []);
  const closeFormatMenu = useCallback(() => setFormatMenu(null), []);
  const closeLayoutMenu = useCallback(() => setLayoutMenu(null), []);
  const closePageMenu = useCallback(() => setPageMenu(null), []);
  const closeSheet = useCallback(() => setSheetVisible(false), []);
  // the right-click menus (design-menu.ts): Group On, Total and Sort act on the field a control is bound to; a report control has no event of its own
  const fieldOf = (control: string): string | null => {
    const c = findControl(state.doc, control)?.control;
    const src = c?.kind === 'textBox' || c?.kind === 'comboBox' ? c.props.ControlSource : undefined;
    return typeof src === 'string' && !src.startsWith('=') ? fields.find((f) => sameName(f.name, src))?.name ?? null : null;
  };
  const menuApi: DesignMenuApi = {
    eventCode: (at) => { const { state: s, readOnly: ro } = live.current; void openEventCode({ doc: s.doc, tabId: tab.id, getDoc: () => live.current.state.doc, objectKind: 'report', object: tab.name, at, readOnly: ro, send,
      open: (name, line) => { void dispatch({ type: 'open', kind: 'module', name, mode: 'design', args: { line } }); } }).catch(showError); },
    subObject: () => { const n = subObjectOf(live.current.state); if (n) void dispatch({ type: 'open', kind: 'report', name: n, mode: 'design' }); },
    conditions: () => { void cmds.current.conditions(); },
    showSheet: () => setSheetVisible(true),
    report: {
      field: fieldOf, totalOk: (n) => totalOf(state.doc, n) !== null,
      groupOn: (n) => { const f = fieldOf(n); if (f) guarded({ type: 'edit', apply: (d) => groupOn(d, f) }); },
      total: (n, fn) => total(fn, n),
      sortOn: (n, dir) => { const f = fieldOf(n); if (f) guarded({ type: 'edit', apply: (d) => sortOn(d, f, dir) }); },
    },
  };
  const closeTotals = useCallback(() => setTotalsMenu(false), []);
  const closeGrouping = useCallback(() => setGrouping(false), []);
  useEffect(() => { if (readOnly) setPageMenu(null); }, [readOnly]);
  useEffect(() => setTotalsMenu(false), [totalKey, readOnly]);   // une autre sélection : le menu ne vaut plus

  // L3, mode Page : le même concepteur (état du réducteur, modifications, annulations) sur le flux mis en page avec les données ;
  // ni événement ni macro (useReportFlow), rien n'est écrit tant que l'utilisateur ne modifie rien
  const layout = tab.mode === 'layout';
  const picture = useDocPicture(state.doc.props);
  const view = reportView(tab.mode);
  const { flow, busy: flowBusy } = useReportFlow(state.doc, layout && phase === 'ready', theme);
  useEffect(() => { if (layout) setTool({ kind: null, locked: false }); }, [layout]);   // l'outil ne passe pas d'un mode à l'autre
  const noticeKey = layoutNoticeKey(flow.notice, !!sourceError);
  const canvas = view.canvas === 'flow'
    ? (c: CanvasProps) => <ReportLayoutCanvas {...c} flow={flow} busy={flowBusy} notice={noticeKey} />
    : undefined;

  if (typeof phase === 'object') {
    return (
      <div className="doc-empty muted" role="alert" data-testid="report-design-error">
        <p>{phase.error}</p>
        {phase.list && <ul>{phase.list.map((x) => <li key={x}>{x}</li>)}</ul>}
      </div>
    );
  }
  if (phase === 'loading' || region === null) return <div className="rd" ref={root} />;
  return (
    <DocThemeProvider docProps={state.doc.props} mode="light"><ChartDocSource.Provider value={state.doc.recordSource ?? null}>
    <div className="rd" ref={root} data-testid="report-design">
      {sourceError && <div className="rd-banner" role="status" data-testid="report-source-error">{sourceError}</div>}
      {/* en Page : pas de surface de section, donc ni menu contextuel de section ni dépôt de la Liste des champs (Global Constraints) */}
      <Designer state={state} dispatch={guarded} host={host} readOnly={readOnly} tool={tool} onTool={setTool} sheetVisible={sheetVisible} onSheetClose={closeSheet} menu={menuApi}
        side={<>{fieldList && !layout && <FieldList fields={fields} readOnly={readOnly} onAdd={onAdd} />}{chartPane.side}</>} restrict={view.restrict} canvas={canvas} background={sectionBackground(picture, state.doc, layout)} />
      {grouping && !layout && <GroupingPane doc={state.doc} fields={fields} display={display} readOnly={readOnly} dispatch={guarded} onClose={closeGrouping} />}
      <ReportIssues issues={issues} />
      {menu && <ArrangePopup menu={menu} state={state} dispatch={guarded} onClose={closeMenu} readOnly={readOnly} />}
      {layoutMenu && <LayoutPopupMenu key={layoutMenu} id={layoutMenu} state={state} dispatch={guarded} onClose={closeLayoutMenu} readOnly={readOnly} />}
      {backgroundOpen && <ImageGallery mode="background" readOnly={readOnly} onPick={pickBackground} onNone={() => pickBackground(null)} onClose={closeBackground} />}
      {imagesOpen && <ImageGallery mode="insert" readOnly={readOnly} onPick={pickImage} onClose={closeImages} />}
      {chartPane.popup}
      {themesOpen && <ThemeGallery kind="report" dispatch={guarded} appDispatch={dispatch} onClose={closeThemes} readOnly={readOnly} />}
      {colorsOpen && <ColorsGallery kind="report" appDispatch={dispatch} dispatch={guarded} onClose={closeColors} readOnly={readOnly} />}
      {fontsOpen && <FontsGallery kind="report" appDispatch={dispatch} dispatch={guarded} onClose={closeFonts} readOnly={readOnly} />}
      <FormatBoxes tabId={tab.id} behind={behind} state={state} dispatch={guarded} sectionLabel={host.sectionLabel} />
      {formatMenu && <FormatPopup id={formatMenu} state={state} dispatch={guarded} docKind="report" sectionLabel={host.sectionLabel} onClose={closeFormatMenu} readOnly={readOnly} />}
      {pageMenu && <PageSetupMenu menu={pageMenu} page={readReport(state.doc, []).page} onClose={closePageMenu}
        onPick={(v) => (v === 'custom' ? void cmds.current.pageSetupDialog() : setup(v))} />}
      {totalsMenu && totalKey && !readOnly && (
        <RibbonPopup anchor="reportTotals" testId="totals-popup" labelKey="ribbon.cmd.reportTotals" onClose={closeTotals}>
          {TOTAL_FNS.map((fn) => (
            <button key={fn} type="button" role="menuitem" data-testid={`totals-popup-${fn}`} onClick={() => { closeTotals(); total(fn); }}>{t(`report.totals.${fn}`)}</button>
          ))}
        </RibbonPopup>
      )}
      <input ref={logoInput} type="file" hidden accept={PICTURE_ACCEPT} data-testid="report-logo-file"
        onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
    </ChartDocSource.Provider></DocThemeProvider>
  );
}
