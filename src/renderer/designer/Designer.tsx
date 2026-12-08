// Concepteur générique (formulaires A4, états A5) : boîte à outils, surface de création, Feuille de propriétés (tâche 4), volet de l'hôte.
// Tout ce qui est propre au genre d'objet passe par l'hôte (DesignerHost) ; ce dossier n'importe jamais ../form.
import { Check, ChevronRight, Ellipsis, Equal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ColorValue } from '../../shared/design/colors';
import { flattenControls, type ControlDef, type ControlKind, type DesignDoc, type SectionDef } from '../../shared/design/model';
import { FORMATS_BY_TYPE } from '../../shared/expr/format';
import { EMBEDDED_FONTS, isThemeFontRef } from '../../shared/fonts';
import { ComboBox } from '../shell/ComboBox';
import type { Rect } from './geometry';
import { DesignCanvas } from './DesignCanvas';
import { ARRANGE_MENUS, arrangeItemEnabled, selectedCount, type ArrangeMenu } from './designer-commands';
import type { DesignerRestrict } from './designer-restrict';
import { documentKind, type DesignerAction, type DesignerState, type Selection } from './designer-model';
import { currentValue, fillAction, outlineAction, outlineStyleAction, outlineWidthAction, selectionSetIfChanged, type BorderStyle, type FormatPopupId } from './format-commands';
import { anchorAction, gridlineColorAction, gridlineStyleAction, gridlinesAction, gridlineWidthAction, marginsAction, paddingAction, type GridlinePreset, type LayoutPopup } from './layout-commands';
import { fontWarning } from './property-sheet-model';
import { RibbonPopup } from './RibbonPopup';
import type { DesignMenuApi, HeaderToggle } from './design-menu';
import type { FormHeader } from './layout-commands';
import { ColorPicker } from './ColorPicker';
import { PropertySheet } from './PropertySheet';
import { fontFromLabel, fontLabel, themeFontChoices } from './property-sheet-model';
import { useDocTheme } from '../design/theme-context';
import type { PropertySheetContext } from './sheet-types';
import { Toolbox } from './Toolbox';
import { FONT_SIZES } from './units';
import './designer.css';

export interface ToolDef { kind: ControlKind; icon: LucideIcon; labelKey: string }
/** null = Sélectionner. `props` : propriétés fusionnées dans le premier contrôle créé (l'image choisie dans la galerie, F3). */
export interface ToolState { kind: ControlKind | null; locked: boolean; props?: Record<string, unknown> }
export interface DesignerHost {
  target: 'form' | 'report';
  tools: ToolDef[];
  sectionLabel(s: SectionDef, index: number): string;
  /** Aperçu en mode Création, sans les enfants. Doit être stable (useMemo de l'hôte) et ne lire que le genre et les propriétés du contrôle
   *  et de sa section : le canevas ne redessine un contrôle que si ceux-ci changent (CanvasControl est mémoïsé). */
  renderControl(c: ControlDef, s: SectionDef): ReactNode;
  newControls(kind: ControlKind, rect: Rect, section: number, doc: DesignDoc): ControlDef[];
  /** Menu contextuel de la barre de section. `confirmKey` : une question (Oui/Non, Non par défaut) posée avant l'action, par exemple
   *  quand elle supprime des contrôles (En-tête/pied de formulaire, d'état, de page). */
  sectionMenu?(index: number, doc: DesignDoc): { id: string; labelKey: string; action: DesignerAction; confirmKey?: string }[];
  /** Menu contextuel d'une page d'un contrôle à onglets (clic droit sur son onglet) ; reste ouvert en lecture seule (consultation). */
  pageMenu?(control: string, page: number): { id: string; labelKey: string; run(): void }[];
  /** The header and footer pairs of the background menu (design-menu.ts); a form has no page pair (greyed). */
  headerToggles?(doc: DesignDoc): HeaderToggle[];
  /** The form's header, shown by Tabular (layout-commands). */
  formHeader?: FormHeader;
  sheet: PropertySheetContext;
  /** Mode Page d'un formulaire continu : `count` copies en lecture seule du corps du Détail sous celui qu'on modifie ; `row` = 1…count,
   *  l'écart avec l'enregistrement courant. Absent (mode Création, formulaire simple) : rien de plus n'est dessiné. */
  extraDetailRows?: { count: number; render(c: ControlDef, s: SectionDef, row: number): ReactNode };
  /** Afficher les marges (états) : le cadre de la zone imprimable d'une page, en pointillés, depuis le coin haut gauche du canevas. */
  pageGuide?: { width: number; height: number };
}

/** Ce que reçoit une surface fournie par l'hôte (`canvas`) : l'état et le réducteur du concepteur. */
export interface CanvasProps { state: DesignerState; dispatch: (a: DesignerAction) => void; readOnly: boolean; host: DesignerHost; tool: ToolState; onTool(t: ToolState): void; menu?: DesignMenuApi }

export function Designer(p: { state: DesignerState; dispatch: (a: DesignerAction) => void; host: DesignerHost; readOnly: boolean;
  tool: ToolState; onTool(t: ToolState): void; sheetVisible: boolean; side?: ReactNode /* volet de l'hôte : liste des champs */;
  onSheetClose?(): void /* bouton Fermer de la feuille (l'hôte remet sheetVisible à faux) */;
  restrict?: DesignerRestrict /* Mode Page : gestes restreints ; absent, le concepteur est entier */;
  background?: CSSProperties /* mode Page d'un formulaire : l'image d'arrière-plan, dessinée dans chaque section */;
  menu?: DesignMenuApi /* right-click menus (design-menu.ts): the view's own actions; absent, the surface has no shortcut menu */;
  canvas?: ReactNode | ((c: CanvasProps) => ReactNode) /* Mode Page d'un état : remplace la surface de création ; absent, DesignCanvas */ }) {
  return (
    <div className="dz" data-testid="designer">
      {!p.restrict?.toolbox && <Toolbox tools={p.host.tools} tool={p.tool} onTool={p.onTool} readOnly={p.readOnly} />}
      {p.canvas === undefined
        ? <DesignCanvas state={p.state} dispatch={p.dispatch} host={p.host} readOnly={p.readOnly} tool={p.tool} onTool={p.onTool} restrict={p.restrict} background={p.background} menu={p.menu} />
        : typeof p.canvas === 'function' ? p.canvas({ state: p.state, dispatch: p.dispatch, readOnly: p.readOnly, host: p.host, tool: p.tool, onTool: p.onTool, menu: p.menu }) : p.canvas}
      {p.sheetVisible && <PropertySheet state={p.state} dispatch={p.dispatch} docKind={p.host.target} ctx={p.host.sheet} readOnly={p.readOnly}
        onClose={p.onSheetClose} sectionLabel={p.host.sectionLabel} restrict={p.restrict} />}
      {p.side}
    </div>
  );
}

/** Le menu Taille/Espace ou Aligner, ouvert par `designerCommands` : la vue hôte l'affiche tant que `menu` est posé. */
export function ArrangePopup(p: { menu: ArrangeMenu; state: DesignerState; dispatch: (a: DesignerAction) => void; onClose(): void; readOnly?: boolean }) {
  const { t } = useTranslation();
  const { readOnly, onClose } = p;
  useEffect(() => { if (readOnly) onClose(); }, [readOnly, onClose]);   // la session passe en lecture seule : ses éléments changent le document
  const n = selectedCount(p.state);
  const run = (a: DesignerAction) => { p.onClose(); p.dispatch(a); };
  return (
    <RibbonPopup anchor={p.menu} testId="arrange-menu" labelKey={`designer.arrange.${p.menu}Menu`} onClose={p.onClose}>
      {ARRANGE_MENUS[p.menu].map((op) => [
        (op === 'spaceHorizontalEqual' || op === 'toggleSnap') && <div key={`sep-${op}`} className="ctxmenu-sep" role="separator" />,
        op === 'toggleSnap' ? (
          <button key={op} type="button" role="menuitemcheckbox" aria-checked={p.state.snap} data-testid={`arrange-menu-${op}`} onClick={() => run({ type: 'toggleSnap' })}>
            <Check size={14} aria-hidden style={{ visibility: p.state.snap ? 'visible' : 'hidden' }} />{t(`designer.arrange.${op}`)}
          </button>
        ) : (
          <button key={op} type="button" role="menuitem" data-testid={`arrange-menu-${op}`} disabled={!arrangeItemEnabled(op, n)} onClick={() => run({ type: 'arrange', op })}>
            {t(`designer.arrange.${op}`)}
          </button>
        ),
      ])}
    </RibbonPopup>
  );
}

const MARGIN_ITEMS = ['none', 'narrow', 'medium', 'wide'] as const;
const GRID_PRESETS: GridlinePreset[] = ['both', 'vertical', 'horizontal', 'top', 'bottom', 'outline', 'none'];
// Access order: the three left-hand anchors, then the middle column, then the right-hand one
const ANCHOR_ITEMS: [string, 'left' | 'right' | 'both', 'top' | 'bottom' | 'both'][] = [
  ['topLeft', 'left', 'top'], ['stretchDown', 'left', 'both'], ['bottomLeft', 'left', 'bottom'],
  ['stretchTop', 'both', 'top'], ['stretchAll', 'both', 'both'], ['stretchBottom', 'both', 'bottom'],
  ['topRight', 'right', 'top'], ['stretchDownRight', 'right', 'both'], ['bottomRight', 'right', 'bottom']];

/** Gridlines, Control Margins, Control Padding and Anchoring (Arrange tab), opened by `layoutCommands` (layout-popup-<id>, items
 *  layout-popup-<id>-<item>): the host shows it while `id` is set. Every pick is one `edit` on the selected controls. */
export function LayoutPopupMenu(p: { id: LayoutPopup; state: DesignerState; dispatch: (a: DesignerAction) => void; onClose(): void; readOnly?: boolean }) {
  const { t } = useTranslation();
  const { id, readOnly, onClose, state } = p;
  const [sub, setSub] = useState<'width' | 'style' | 'color' | null>(null);
  const { theme, mode } = useDocTheme();
  useEffect(() => { if (readOnly) onClose(); }, [readOnly, onClose]);
  const testId = `layout-popup-${id}`;
  const run = (a: DesignerAction | null) => { onClose(); if (a) p.dispatch(a); };
  const label = (k: string) => t(`ribbon.layoutMenu.${id}.${k}`);
  const item = (k: string, text: string, onClick: () => void) => <button key={k} type="button" role="menuitem" data-testid={`${testId}-${k}`} onClick={onClick}>{text}</button>;
  let body: ReactNode;
  if (id === 'controlMargins') body = MARGIN_ITEMS.map((k) => item(k, label(k), () => run(marginsAction(state, k))));
  else if (id === 'controlPadding') body = MARGIN_ITEMS.map((k) => item(k, label(k), () => run(paddingAction(state, k))));
  else if (id === 'anchoring') {
    body = <div style={{ display: 'grid', gridTemplateRows: 'repeat(3, auto)', gridAutoFlow: 'column' }}>
      {ANCHOR_ITEMS.map(([k, h, v]) => item(k, label(k), () => run(anchorAction(state, h, v))))}</div>;
  } else if (sub === 'width') body = [0, 1, 2, 3, 4, 5, 6].map((w) => item(String(w), String(w), () => run(gridlineWidthAction(state, w))));
  else if (sub === 'style') body = (['solid', 'dashed', 'dotted'] as const).map((k) => item(k, t(`propValue.GridlineStyleTop.${k}`), () => run(gridlineStyleAction(state, k))));
  else if (sub === 'color') body = <ColorPicker value={currentValue(state.doc, documentKind(state), state.selection, 'GridlineColor')} fill={false} theme={theme} mode={mode} testId={`${testId}-colors`}
    onPick={(c) => run(gridlineColorAction(state, c === 'transparent' ? undefined : c ?? undefined))} />;
  else body = [...GRID_PRESETS.map((k) => item(k, label(k), () => run(gridlinesAction(state, k)))), <div key="sep" className="ctxmenu-sep" role="separator" />,
    ...(['width', 'style', 'color'] as const).map((k) => item(k, label(k), () => setSub(k)))];
  return <RibbonPopup anchor={id} testId={testId} labelKey={`ribbon.cmd.${id}`} onClose={onClose} role={sub === 'color' ? 'dialog' : 'menu'}>{body}</RibbonPopup>;
}

const NAMED_FORMATS = [...FORMATS_BY_TYPE.number, ...FORMATS_BY_TYPE.dateTime];
const COLOR_PROP: Partial<Record<FormatPopupId, string>> = { fontColor: 'ForeColor', backColor: 'BackColor', shapeFill: 'BackColor', shapeOutline: 'BorderColor' };

/** Un menu de l'onglet Format, ouvert par `formatCommands` (format-popup-<id>, éléments format-popup-<id>-<valeur>) : la vue hôte
 *  l'affiche tant que `id` est posé. Il écrit sur la sélection (selectionSet) ; Objet sélectionne, en lecture seule aussi. */
export function FormatPopup(p: { id: FormatPopupId; state: DesignerState; dispatch: (a: DesignerAction) => void; docKind: 'form' | 'report';
  sectionLabel(s: SectionDef, index: number): string; onClose(): void; readOnly?: boolean }) {
  const { t } = useTranslation();
  const { id, readOnly, onClose, docKind } = p;
  const { theme, mode } = useDocTheme();
  useEffect(() => { if (readOnly && id !== 'objectList') onClose(); }, [readOnly, id, onClose]);   // ses éléments changent le document
  const { doc, selection } = p.state;
  const [sub, setSub] = useState<'width' | 'type' | null>(null);   // Outline: its Line Thickness and Line Type lists replace the colours (as the gridlines popup's)
  const lastSub = useRef<'width' | 'type' | null>(null);
  const subBody = useRef<HTMLDivElement>(null);
  useEffect(() => {   // the button that was pressed goes: the focus goes to the checked item (else the first), and back to the entry on the way back
    const root = subBody.current?.closest<HTMLElement>('[data-testid]') ?? document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (sub) (subBody.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? subBody.current?.querySelector<HTMLElement>('[role^="menuitem"]'))?.focus();
    else if (lastSub.current) root?.querySelector<HTMLElement>(`[data-key="${lastSub.current}"]`)?.focus();
    lastSub.current = sub;
  }, [sub]);   // eslint-disable-line react-hooks/exhaustive-deps
  const testId = `format-popup-${id}`;
  const run = (a: DesignerAction | null) => { onClose(); if (a) p.dispatch(a); };
  const set = (values: Record<string, unknown>) => run(selectionSetIfChanged(doc, docKind, selection, values));
  const item = (value: string, label: string, onClick: () => void, checked: boolean) => (
    <button key={value} type="button" role="menuitemradio" aria-checked={checked} data-testid={`${testId}-${value}`} onClick={onClick}>
      <Check size={14} aria-hidden style={{ visibility: checked ? 'visible' : 'hidden' }} />{label}
    </button>
  );
  const sample = (value: string, label: string, onClick: () => void, checked: boolean, line: ReactNode) => (
    <button key={value} type="button" role="menuitemradio" aria-checked={checked} data-testid={`${testId}-${value}`} onClick={onClick}>
      <Check size={14} aria-hidden style={{ visibility: checked ? 'visible' : 'hidden' }} />{line}{label}
    </button>
  );
  let body: ReactNode;
  if (id === 'shapeOutline' && sub) {
    // the line drawn at that thickness or type; a transparent border draws none
    const drawn = (width: number, style: BorderStyle) => <i className="dz-line-sample" aria-hidden style={style === 'transparent' ? undefined : { borderTop: `${Math.max(width, 1)}px ${style} currentColor` }} />;
    const width = currentValue(doc, docKind, selection, 'BorderWidth'), type = currentValue(doc, docKind, selection, 'BorderStyle');
    // the popup stays one dialog; its lists are menus inside it, with their own arrow keys
    const keys = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); setSub(null); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
      const i = items.indexOf(document.activeElement as HTMLElement);
      items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    };
    body = <div ref={subBody} role="menu" aria-label={t(`designer.format.${sub === 'width' ? 'lineWeight' : 'lineType'}`)} onKeyDown={keys}>{sub === 'width'
      ? [0, 1, 2, 3, 4, 5, 6].map((w) => sample(String(w), w === 0 ? t('designer.format.hairline') : `${w} px`, () => run(outlineWidthAction(doc, docKind, selection, w)), width === w, drawn(w, 'solid')))
      : (['transparent', 'solid', 'dashed', 'dotted'] as const).map((k) => sample(k, t(`propValue.BorderStyle.${k}`), () => run(outlineStyleAction(doc, docKind, selection, k)), type === k, drawn(2, k)))}</div>;
  } else if (id === 'objectList') {   // comme la liste « Sélection » de la feuille (sheet-object)
    const sel = selection.kind === 'controls' && selection.names.length === 1 ? `c:${selection.names[0]}` : selection.kind === 'section' ? `s:${selection.index}` : selection.kind;
    const pick = (to: Selection) => run({ type: 'select', selection: to });
    body = [
      item('doc', t(`tabs.kind.${docKind}`), () => pick({ kind: 'doc' }), sel === 'doc'),
      ...doc.sections.map((s, i) => item(`s:${i}`, p.sectionLabel(s, i), () => pick({ kind: 'section', index: i }), sel === `s:${i}`)),
      ...doc.sections.flatMap((s) => flattenControls(s.controls)).map((c) => item(`c:${c.name}`, c.name, () => pick({ kind: 'controls', names: [c.name] }), sel === `c:${c.name}`)),
    ];
  } else if (id === 'font') {
    const v = currentValue(doc, docKind, selection, 'FontName');
    body = <FontPicker themed={typeof v === 'string' && isThemeFontRef(v)} initial={typeof v === 'string' ? fontLabel(v, theme, t) : ''} testId={`${testId}-name`} label={t('designer.format.font')} onPick={(name) => set({ FontName: fontFromLabel(name, theme, t) })} options={[...themeFontChoices(theme, t).map((c) => c.label), ...EMBEDDED_FONTS.map((f) => f.family)]} />;
  } else if (id === 'fontSize') {
    const v = currentValue(doc, docKind, selection, 'FontSize');
    body = FONT_SIZES.map((n) => item(String(n), String(n), () => set({ FontSize: n }), v === n));
  } else if (id === 'format') {
    const v = currentValue(doc, docKind, selection, 'Format');
    body = NAMED_FORMATS.map((f) => item(f, t(`format.${f}`), () => set({ Format: f }), v === f));
  } else {
    const prop = COLOR_PROP[id]!;
    const onPick = (c: ColorValue | 'transparent' | null) => (c === 'transparent' ? (id === 'shapeOutline' ? run(outlineStyleAction(doc, docKind, selection, 'transparent')) : set({ BackStyle: 'transparent' })) : c === null ? set({ [prop]: undefined }) : id === 'shapeOutline' ? run(outlineAction(doc, docKind, selection, c))
      : id === 'shapeFill' ? set({ BackColor: c, BackStyle: 'normal' })   // une boîte transparente cacherait le remplissage
        : id === 'backColor' ? run(fillAction(doc, docKind, selection, c))   // de même, seulement là où le fond est transparent
          : set({ [COLOR_PROP[id]!]: c }));
    const outline = id === 'shapeOutline';
    const more = (k: 'width' | 'type', label: string, Icon: LucideIcon) => (
      <button key={k} type="button" aria-haspopup="menu" data-key={k} data-testid={`${testId}-${k}`} tabIndex={-1} onClick={() => setSub(k)}>
        <Icon size={14} aria-hidden />{label}<ChevronRight className="dz-cp-more" size={14} aria-hidden /></button>);
    body = <ColorPicker value={currentValue(doc, docKind, selection, prop)} fill={id === 'backColor' || id === 'shapeFill'} theme={theme} mode={mode} testId={`${testId}-colors`} onPick={onPick}
      transparent={outline || undefined} transparentOn={outline ? currentValue(doc, docKind, selection, 'BorderStyle') === 'transparent' : undefined}
      after={outline && <><div className="ctxmenu-sep" role="separator" />{more('width', t('designer.format.lineWeight'), Equal)}{more('type', t('designer.format.lineType'), Ellipsis)}</>} />;
  }
  const labelKey = `designer.format.${COLOR_PROP[id] ? 'colors' : id}`;
  const dialog = id === 'font' || !!COLOR_PROP[id];   // a field, colour choices: no menu items
  return <RibbonPopup anchor={id} testId={testId} labelKey={labelKey} onClose={onClose} role={dialog ? 'dialog' : 'menu'}>{body}</RibbonPopup>;
}

/** Police : les polices embarquées, ou un nom libre (signalé non portable) validé par Entrée ; un choix dans la liste vaut aussitôt. */
function FontPicker(p: { options: string[]; initial: string; themed: boolean; testId: string; label: string; onPick(name: string): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraft] = useState(p.initial);
  const typing = useRef(false);
  const note = p.themed && draft === p.initial ? null : fontWarning(draft);
  return (
    <div className="dz-pfield dz-format-font" onInputCapture={() => { typing.current = true; }}
      onKeyDown={(e) => { if (e.key === 'Enter' && draft.trim() && !(p.themed && draft === p.initial)) { e.preventDefault(); p.onPick(draft.trim()); } }}>
      <ComboBox id={id} testId={p.testId} label={p.label} value={draft} options={p.options.map((f, i) => ({ id: `o${i}`, label: f }))}
        onChange={(s) => { if (typing.current) setDraft(s); else p.onPick(s); typing.current = false; }} describedBy={note ? `${id}-msg` : undefined} />
      {note && <div id={`${id}-msg`} className="dz-pnote" data-testid={`${p.testId}-note`}>{t(note)}</div>}
    </div>
  );
}
