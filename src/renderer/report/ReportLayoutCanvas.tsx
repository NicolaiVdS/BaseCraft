// Mode Page des états (L3) : à la place de la surface de création, l'état mis en page en un seul flux sur les données lues
// (renderFlowHtml), en taille réelle comme l'aperçu à 100 %, et par-dessus une surcouche : un anneau sur chaque occurrence des
// contrôles sélectionnés et, pour un seul contrôle, une poignée de largeur au bord droit de sa première occurrence. Un clic
// sélectionne le contrôle sous le pointeur (Ctrl/Maj : ajoute ou retire) ; ailleurs, la sélection revient à l'état. Pas de
// déplacement de contrôle : la Feuille de propriétés et les commandes Organiser s'en chargent.
// ponytail: pas de saisie dans une cellule vide depuis le mode Page (sélection, mise en forme, Suppr, outil seulement) ; à ajouter si demandé.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyEvent, type MouseEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cellItemName } from '../../shared/design/layout';
import { itemAt } from '../../shared/report/flow';
import { renderFlowHtml, reportCss } from '../../shared/report/render';
import { controlMenu, type MenuCtx } from '../designer/design-menu';
import { clipboardAction, clipContext, pasteEnabled } from '../designer/designer-clipboard';
import { designerReducer } from '../designer/designer-model';
import { conditionTarget } from '../designer/ConditionsDialog';
import { NavMenu } from '../shell/NavMenu';
import type { NavMenuContext, NavMenuItem } from '../shell/nav-menu';
import type { CanvasProps } from '../designer/Designer';
import { findControl } from '../designer/designer-model';
import { CLICK_PX, gridStep, twipsToPx } from '../designer/units';
import { FLOW_ROWS, type FlowData } from './layout-flow';
import { containerAt, deleteTargets, overlayFor, placement, resizeTo, selectionAt, stepDrag, type DragStep, type WidthDrag } from './layout-overlay';
import { faces } from './ReportPreviewView';
import { withToolProps } from '../designer/image-gallery-model';
import './preview.css';

const SCALE = twipsToPx(1);   // px par twip : la taille réelle de l'aperçu (zoom 100 %)

/** `notice` : la clé du bandeau choisie par la vue (layoutNoticeKey), null sans bandeau. */
export function ReportLayoutCanvas({ flow, state, dispatch, readOnly, busy, notice, host, tool, onTool, menu }: CanvasProps & { flow: FlowData; busy?: boolean; notice: string | null }) {
  const { t } = useTranslation();
  const report = flow.report;
  const html = useMemo(() => (report ? renderFlowHtml(report) : ''), [report]);
  const css = useMemo(() => (report ? reportCss(report, 'fonts/') : ''), [report]);
  const fontList = useMemo(() => (report ? [...faces(report)].join('|') : null), [report]);
  const [fontsReady, setFontsReady] = useState(false);
  const [drag, setDrag] = useState<WidthDrag | null>(null);
  const dragRef = useRef<WidthDrag | null>(null);
  // tracé d'un contrôle : x0/y0 = appui, x/y = pointeur courant, en px relatifs à la feuille ; par la référence comme le glisser
  const [draw, setDraw] = useState<{ x0: number; y0: number; x: number; y: number } | null>(null);
  const drawRef = useRef(draw);
  const setDrawing = (d: typeof draw) => { drawRef.current = d; setDraw(d); };

  // comme l'aperçu : le flux reste caché tant que ses polices embarquées ne sont pas chargées
  useEffect(() => {
    if (fontList === null) return;
    const list = fontList ? fontList.split('|') : [];
    if (!list.every((f) => document.fonts.check(f))) setFontsReady(false);
    let gone = false;
    void Promise.all(list.map((f) => document.fonts.load(f).catch(() => [])))
      .then(() => document.fonts.ready)
      .then(() => { if (!gone) setFontsReady(true); });
    return () => { gone = true; };
  }, [fontList]);

  const names = state.selection.kind === 'controls' ? state.selection.names : [];
  const cells = state.selection.kind === 'controls' ? state.selection.cells ?? [] : [];
  const overlay = report ? overlayFor(report, [...names, ...cells.map(cellItemName)], SCALE) : { rings: [], handle: null };
  // pendant le glisser (et jusqu'à la mise en page suivante) : les anneaux du contrôle suivent la largeur visée
  const dw = (name: string) => (drag && drag.name === name ? (drag.w - drag.base) * SCALE : 0);
  const handle = overlay.handle && !readOnly ? overlay.handle : null;

  const root = useRef<HTMLDivElement>(null);
  // Suppr : retire la sélection par le réducteur (comme en mode Création, qui ignore Retour arrière) ; jamais pendant une saisie ni en lecture seule
  const onKeyDown = (e: ReactKeyEvent<HTMLDivElement>) => {
    if (e.key !== 'Delete') return;
    const el = e.target as HTMLElement;
    if (readOnly || e.ctrlKey || e.shiftKey || e.altKey || el.closest('input, textarea, select, [contenteditable]') || !deleteTargets(state.selection).length) return;
    e.preventDefault();
    dispatch({ type: 'deleteSelection' });
  };

  const placing = !!tool.kind && !readOnly && !busy;
  const select = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !report) return;
    if (tool.kind && busy) return;   // outil actif pendant le recalcul : le flux affiché est périmé, le clic est ignoré
    root.current?.focus({ preventScroll: true });   // le clavier suit le clic
    const r = e.currentTarget.getBoundingClientRect();
    if (placing) {   // un outil actif : le tracé commence ; la pose a lieu au relâchement (drawEnd)
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrawing({ x0: e.clientX - r.left, y0: e.clientY - r.top, x: e.clientX - r.left, y: e.clientY - r.top });
      return;
    }
    const x = (e.clientX - r.left) / SCALE, y = (e.clientY - r.top) / SCALE;
    const name = itemAt(report, x, y) || null;   // '' : un élément sans nom
    const a = selectionAt(name, e.ctrlKey || e.shiftKey || e.metaKey);
    if (a) dispatch(a);
  };
  // right-click: the control under the pointer is selected (a selection it belongs to is kept) and gets Layout view's control menu (design-menu.ts)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; groups: NavMenuItem[][]; sel: string } | null>(null);
  const selKey = JSON.stringify(state.selection);
  useEffect(() => setCtxMenu(null), [state.doc]);   // built from the document as it was: a change closes it
  useEffect(() => setCtxMenu((m) => (m && m.sel === selKey ? m : null)), [selKey]);   // and a selection other than the one it was built for (the right-click's own select matches)
  //   // built from the document and selection as they were: a change closes it
  const contextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!menu || !report || placing) return;
    const r = e.currentTarget.getBoundingClientRect();
    const name = itemAt(report, (e.clientX - r.left) / SCALE, (e.clientY - r.top) / SCALE);
    if (!name || !findControl(state.doc, name)) return;
    e.preventDefault();
    root.current?.focus({ preventScroll: true });
    const inside = names.some((n) => n === name);
    const snap = inside ? state : designerReducer(state, { type: 'select', selection: { kind: 'controls', names: [name] } });
    if (!inside) dispatch({ type: 'select', selection: snap.selection });
    const at = { x: e.clientX, y: e.clientY };
    const ctx: MenuCtx = {
      state: snap, kind: 'report', readOnly, layout: true, tools: host.tools, api: menu, pasteable: pasteEnabled(host.tools.map((x) => x.kind)),
      conditionOk: conditionTarget(snap) !== null, act: (a) => { if (a) dispatch(a); },
      clip: (cmd) => { const a = clipboardAction(cmd, snap, clipContext(host, t)); if (a) dispatch(a); },
      colors: () => undefined, view: { ruler: false, grid: false, toggle: () => undefined }, toggles: [], confirmAct: (a) => dispatch(a),
    };
    setCtxMenu({ ...at, groups: controlMenu(ctx), sel: JSON.stringify(snap.selection) });
  };
  const drawMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drawRef.current;
    if (!d) return;
    if (e.buttons === 0) { setDrawing(null); return; }   // relâché hors de la fenêtre
    const r = e.currentTarget.getBoundingClientRect();
    setDrawing({ ...d, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  // relâchement : pose le rectangle tracé (Alt : sans accrochage) ; hors bande, rien ne change et l'outil reste ; recalcul en cours : rien
  const drawEnd = (e: PointerEvent<HTMLDivElement>) => {
    const d = drawRef.current;
    if (!d) return;
    setDrawing(null);
    if (!report || !placing || !tool.kind) return;
    const at = placement(report, state.doc, tool, { x: d.x0 / SCALE, y: d.y0 / SCALE }, { x: d.x / SCALE, y: d.y / SCALE },
      state.snap && !e.altKey ? gridStep(state.doc) : null, SCALE);
    if (!at) return;
    const parent = containerAt(report, state.doc, d.x0 / SCALE, d.y0 / SCALE);   // commencé dans un groupe d'options ou un onglet : il y entre
    dispatch({ type: 'insert', section: at.section, controls: withToolProps(host.newControls(tool.kind, at.rect, at.section, state.doc), tool.props),
      at: { x: at.rect.left + at.rect.width / 2, y: at.rect.top + at.rect.height / 2 }, ...(parent ? { parent } : {}) });
    if (!tool.locked) onTool({ kind: null, locked: false });
  };
  const drawing = !!draw;
  useEffect(() => {   // Échap abandonne le tracé en cours, l'outil reste
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawing(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawing]);
  const past = !!draw && (Math.abs(draw.x - draw.x0) >= CLICK_PX || Math.abs(draw.y - draw.y0) >= CLICK_PX);
  // l'état du glisser lu par la référence : deux événements entre deux rendus voient le même dernier état
  const step = (s: DragStep) => {
    const r = stepDrag(dragRef.current, s, SCALE);
    dragRef.current = r.drag;
    setDrag(r.drag);
    if (r.commit) { const { name, width } = r.commit; dispatch({ type: 'edit', apply: (d) => resizeTo(d, name, width) }); }   // une seule étape d'annulation
  };
  const grab = (e: PointerEvent<HTMLSpanElement>, name: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const base = findControl(state.doc, name)?.control.width;
    if (base === undefined) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    step({ kind: 'down', name, x: e.clientX, base });
  };
  const live = !!drag && !drag.done;
  useEffect(() => {   // Échap abandonne le glisser en cours
    if (!live) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') step({ kind: 'cancel' }); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [live]);   // eslint-disable-line react-hooks/exhaustive-deps -- step ne lit que la référence
  // la largeur relâchée reste montrée jusqu'à la mise en page suivante (pas de retour en arrière de 150 ms)
  useEffect(() => { if (dragRef.current?.done) { dragRef.current = null; setDrag(null); } }, [report]);

  return (
    <div ref={root} className="rl" role="region" aria-label={t('designer.canvas')} data-testid="report-layout-canvas" aria-busy={!!busy} tabIndex={0} onKeyDown={onKeyDown}>
      {notice && <div className="rl-banner" role="status" data-testid="layout-notice">{t(notice, { count: FLOW_ROWS })}</div>}
      {report && <style>{css}</style>}
      <div className="rp-viewport">
        {!report && busy && <div className="rp-message" role="status" data-testid="report-progress">{t('report.progress')}</div>}
        {report && (
          <div className="rp-spread">
            <div className={`rp-sheet rl-sheet${placing ? ' rl-placing' : ''}`} data-testid="layout-flow" style={{ width: report.width * SCALE, visibility: fontsReady ? 'visible' : 'hidden' }}
              aria-busy={!fontsReady} onContextMenu={contextMenu} onPointerDown={select} onPointerMove={drawMove} onPointerUp={drawEnd}
              onPointerCancel={() => setDrawing(null)} onLostPointerCapture={() => setDrawing(null)}>
              {/* renderFlowHtml échappe tout texte et tout attribut ; la CSP de l'interface interdit les scripts */}
              <div dangerouslySetInnerHTML={{ __html: html }} />
              {overlay.rings.map((r, i) => (
                <div key={i} className="rl-ring" data-testid={`layout-ring-${r.name}`} aria-hidden
                  style={{ left: r.left, top: r.top, width: r.width + dw(r.name), height: r.height }} />
              ))}
              {past && <div className="rl-draw" data-testid="layout-draw" aria-hidden
                style={{ left: Math.min(draw.x0, draw.x), top: Math.min(draw.y0, draw.y), width: Math.abs(draw.x - draw.x0), height: Math.abs(draw.y - draw.y0) }} />}
              {handle && (
                <span className="rl-handle" data-testid="layout-width-handle" aria-hidden style={{ left: handle.left + dw(handle.name), top: handle.top, height: handle.height }}
                  onPointerDown={(e) => grab(e, handle.name)} onPointerMove={(e) => step({ kind: 'move', x: e.clientX, buttons: e.buttons })}
                  onPointerUp={() => step({ kind: 'up' })} onPointerCancel={() => step({ kind: 'cancel' })} onLostPointerCapture={() => step({ kind: 'cancel' })} />
              )}
            </div>
          </div>
        )}
      </div>
      {ctxMenu && <NavMenu ctx={{} as NavMenuContext} groups={ctxMenu.groups} x={ctxMenu.x} y={ctxMenu.y} testId="design-menu" onClose={() => setCtxMenu(null)} />}
    </div>
  );
}
