// Modèle pur du concepteur générique (formulaires A4, états A5) : document, sélection, déplacement, organisation, annulation.
// Tout est en twips, relatif à la section (enfants compris). Aucune clé inconnue n'est jamais retirée : on étale toujours l'ancien objet.
import { isValidObjectName, sameName } from '../../shared/field-types';
import { CELL_PROPS, cellAt, labelOf, readLayouts, reflow, sectionRef, spanOf, withLayouts, type CellRef } from '../../shared/design/layout';
import { deleteLines, emptyCellAt, fillCell, placeInLayout, pruneLayouts, setCellProp, setCellSize, slotOf } from '../../shared/design/layout-edit';
import type { ControlDef, ControlKind, DesignDoc, SectionDef } from '../../shared/design/model';
import { effectiveProp, PROPERTY_CATALOG } from '../../shared/design/properties';
import type { PictureType } from '../../shared/pictures';
import { onPage, pagesOf, revealing, setPageProp, shownControls, shownPage, tabAt, type ShownPages } from './tab-pages';
import { checkPropValue } from './property-sheet-model';
import { reportWidth } from '../../shared/report/model';
import { resizeRect, intersects, contains, type Handle, type Rect } from './geometry';
import { baseThemeNow } from '../design/doc-theme';
import { effectiveTheme } from '../../shared/design/theme';
import { fitSize } from './size-to-fit';
import { gridStep, MAX_TWIPS, snap } from './units';

export type { CellRef };
/** `page`: a page of a tab control, an object of its own (its sheet has Name, Caption, Visible, Enabled, Page Index…). */
export type Selection = { kind: 'page'; tab: string; page: number } | { kind: 'controls'; names: string[]; cells?: CellRef[] } | { kind: 'section'; index: number } | { kind: 'doc' };
export type PropTarget = { kind: 'page'; tab: string; page: number } | { kind: 'doc' } | { kind: 'section'; index: number } | { kind: 'control'; name: string }
  | { kind: 'cell'; layout: string; row: number; col: number };
// interne au concepteur : jamais un CommandId (le ruban montre sizeSpace / align en menus, tâche 3)
export type ArrangeOp = 'alignLeft' | 'alignRight' | 'alignTop' | 'alignBottom' | 'alignToGrid'
  | 'sizeToFit' | 'sizeToWidest' | 'sizeToNarrowest' | 'sizeToTallest' | 'sizeToShortest' | 'sizeToGrid'
  | 'spaceHorizontalEqual' | 'spaceHorizontalIncrease' | 'spaceHorizontalDecrease'
  | 'spaceVerticalEqual' | 'spaceVerticalIncrease' | 'spaceVerticalDecrease' | 'bringToFront' | 'sendToBack';
export interface DesignerState { doc: DesignDoc; selection: Selection; dirty: boolean; past: DesignDoc[]; future: DesignDoc[]; snap: boolean;
  objectKind?: 'form' | 'report';
  pages?: ShownPages }   // the page of each tab control shown while designing: never stored, not an undo step   // posé par l'hôte au chargement ; absent : déduit des sections
export type DesignerAction =
  | { type: 'load'; doc: DesignDoc; objectKind?: 'form' | 'report' } | { type: 'saved'; doc: DesignDoc }   // saved: the design that was written
  | { type: 'select'; selection: Selection } | { type: 'showPage'; tab: string; page: number } | { type: 'toggleSelect'; name: string } | { type: 'selectCell'; cell: CellRef; add: boolean } | { type: 'selectAll' }
  | { type: 'selectRect'; section: number; rect: Rect; add: boolean; enclosed?: boolean }
  | { type: 'moveBy'; dx: number; dy: number; free?: boolean; drop?: { x: number; y: number } }   // twips ; free = sans aimantation (Alt) ; drop : point de dépôt, relatif à la section
  | { type: 'changeSection'; to: number; top: number; dx?: number; free?: boolean; drop?: { x: number; y: number } }   // dépôt dans une autre section (dx : déplacement horizontal du même geste)
  | { type: 'resize'; handle: Handle; dx: number; dy: number; free?: boolean }
  | { type: 'insert'; section: number; controls: ControlDef[]; parent?: string; at?: { x: number; y: number } }   // at : point de dépôt (twips, relatif à la section)
  | { type: 'deleteSelection'; keep?: string[] }                         // keep : étiquettes de disposition laissées en place (Couper)
  | { type: 'setProp'; targets: PropTarget[]; name: string; value: unknown }   // undefined = clé retirée
  | { type: 'setSectionHeight'; index: number; height: number }
  | { type: 'arrange'; op: ArrangeOp }
  | { type: 'edit'; apply(doc: DesignDoc): DesignDoc; selection?: Selection }                    // opération propre à l'hôte (en-tête/pied, regroupement A5)
  | { type: 'toggleSnap' } | { type: 'undo' } | { type: 'redo' };

export const CONTAINER_KINDS: ControlKind[] = ['optionGroup', 'tabControl'];
const MIN_SIZE = 57; // 0,1 cm
const HISTORY = 100;
const minFor = (kind: ControlKind): number => (kind === 'line' ? 0 : MIN_SIZE);
const isContainer = (c: ControlDef): boolean => CONTAINER_KINDS.includes(c.kind);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi)) + 0; // + 0 : jamais -0

export const controlRect = (c: ControlDef): Rect => ({ left: c.left, top: c.top, width: c.width, height: c.height });
const bounds = (rs: Rect[]): Rect => {
  const left = Math.min(...rs.map((r) => r.left)), top = Math.min(...rs.map((r) => r.top));
  return { left, top, width: Math.max(...rs.map((r) => r.left + r.width)) - left, height: Math.max(...rs.map((r) => r.top + r.height)) - top };
};

import { entries, findControl, mapLists, same, sectionBottomLimit, subtree, uniqueIn, uniqueName, updateControl, type Entry } from '../../shared/design/control-tree';

// Déplacés dans shared/design (utilisés aussi par basecraft-cli) ; les noms restent exportés d'ici.
export { findControl, sectionBottomLimit, uniqueName, updateControl };

// ---- positions : un contrôle déplacé emmène ses descendants (sauf ceux qui ont leur propre cible)
type Patches = Map<ControlDef, Partial<Rect>>;
function patchDoc(doc: DesignDoc, patches: Patches, follow: (c: ControlDef) => boolean): DesignDoc {
  const go = (c: ControlDef, dx: number, dy: number): ControlDef => {
    const p = patches.get(c);
    let n = c;
    if (p) { n = { ...c, ...p }; dx = follow(c) ? n.left - c.left : 0; dy = follow(c) ? n.top - c.top : 0; }
    else if (dx || dy) n = { ...c, left: c.left + dx, top: c.top + dy };
    if (!c.children) return n;
    const kids = c.children.map((k) => go(k, dx, dy));
    return n === c && same(kids, c.children) ? c : { ...n, children: kids };   // un contrôle intact garde son identité
  };
  return { ...doc, sections: doc.sections.map((s) => { const cs = s.controls.map((c) => go(c, 0, 0)); return same(cs, s.controls) ? s : { ...s, controls: cs }; }) };
}

const followers = (c: ControlDef, patches: Patches): ControlDef[] =>
  (c.children ?? []).flatMap((k) => (patches.has(k) ? [] : [k, ...followers(k, patches)]));
/** Garde chaque contrôle (et les descendants qui le suivent) dans [0, MAX_TWIPS] ; écarte les cibles sans effet. */
function settle(patches: Patches, follow: (c: ControlDef) => boolean): Patches {
  const out: Patches = new Map();
  for (const [c, p] of patches) {
    const q: Partial<Rect> = { ...p };
    if (p.left !== undefined || p.top !== undefined) {
      const g = (follow(c) ? [c, ...followers(c, patches)] : [c]).map(controlRect);
      const dx = clamp((p.left ?? c.left) - c.left, -Math.min(...g.map((r) => r.left)), MAX_TWIPS - Math.max(...g.map((r) => r.left + r.width)));
      const dy = clamp((p.top ?? c.top) - c.top, -Math.min(...g.map((r) => r.top)), MAX_TWIPS - Math.max(...g.map((r) => r.top + r.height)));
      q.left = c.left + dx; q.top = c.top + dy;
    }
    if (p.width !== undefined) q.width = clamp(p.width, 0, MAX_TWIPS - (q.left ?? c.left));
    if (p.height !== undefined) q.height = clamp(p.height, 0, MAX_TWIPS - (q.top ?? c.top));
    if ((Object.keys(q) as (keyof Rect)[]).some((k) => q[k] !== c[k])) out.set(c, q);
  }
  return out;
}

/** Le genre posé par l'hôte ; à défaut, un document d'états a au moins une section qui lui est propre, sinon c'est un formulaire
 *  (les défauts `form:` / `report:` en dépendent). */
export const documentKind = (s: Pick<DesignerState, 'doc' | 'objectKind'>): 'form' | 'report' =>
  s.objectKind ?? (s.doc.sections.some((x) => !['formHeader', 'detail', 'formFooter'].includes(x.kind)) ? 'report' : 'form');
/** The document's width as printed and drawn: a report's by the engine's rule (reportWidth, C5), a form's Width. */
export const docWidth = (doc: DesignDoc, kind: 'form' | 'report'): number =>
  kind === 'report' ? reportWidth(doc) : Number(effectiveProp(doc.props, 'Width', kind, kind)) || 0;
const maxRight = (doc: DesignDoc): number => Math.max(0, ...entries(doc).map((e) => e.control.left + e.control.width));

/** A removed section: Access has no band for a hidden form header or footer, so nothing can be dropped there (height 0 and Visible false). */
export const sectionHidden = (s: SectionDef): boolean => s.height === 0 && s.props.Visible === false;
/** The section a control meant for section `i` really goes to: a hidden one never takes it, the nearest shown one before it does (else after it). */
export function reachable(doc: DesignDoc, i: number): number {
  if (!doc.sections[i] || !sectionHidden(doc.sections[i])) return i;
  const before = doc.sections.map((x, k) => (k < i && !sectionHidden(x) ? k : -1)).filter((k) => k >= 0);
  const after = doc.sections.findIndex((x, k) => k > i && !sectionHidden(x));
  return before.length ? before[before.length - 1] : after >= 0 ? after : i;
}

/** Une section grandit pour contenir ses contrôles, et le document pour contenir leur bord droit ; rien ne rétrécit. */
function fit(doc: DesignDoc, objectKind: DesignerState['objectKind']): DesignDoc {
  const right = maxRight(doc);
  const sections = doc.sections.map((s) => { const lim = sectionBottomLimit(s); return lim > s.height ? { ...s, height: Math.min(lim, MAX_TWIPS) } : s; });
  const kind = documentKind({ doc, objectKind });
  const width = docWidth(doc, kind);
  // a report with no valid Width stores the one it had (its rightmost edge): from then on, nothing shrinks it
  const write = right > width || (kind === 'report' && width !== doc.props.Width);
  return { ...doc, sections, props: write ? { ...doc.props, Width: Math.min(Math.max(right, width), MAX_TWIPS) } : doc.props };
}

// ---- état
export const initDesigner = (doc: DesignDoc, objectKind?: 'form' | 'report'): DesignerState =>
  ({ doc, selection: { kind: 'doc' }, dirty: false, past: [], future: [], snap: true, ...(objectKind ? { objectKind } : {}) });

function prune(doc: DesignDoc, sel: Selection): Selection {
  if (sel.kind === 'section') return doc.sections[sel.index] ? sel : { kind: 'doc' };
  if (sel.kind === 'doc') return sel;
  if (sel.kind === 'page') { const t = findControl(doc, sel.tab)?.control; return t && sel.page < pagesOf(t).length ? sel : { kind: 'doc' }; }   // a page that is gone: the document
  const names = sel.names.filter((n) => findControl(doc, n));
  const layouts = sel.cells?.length ? readLayouts(doc) : [];
  const cells = (sel.cells ?? []).filter((c) => { const l = layouts.find((x) => x.id === c.layout); const x = l && cellAt(l, c.row, c.col); return x && x.control === null && x.row === c.row && x.col === c.col; });   // an empty cell's anchor slot only
  return names.length || cells.length || !(sel.names.length || sel.cells?.length) ? { kind: 'controls', names, ...(cells.length ? { cells } : {}) } : { kind: 'doc' };
}
function push(s: DesignerState, doc: DesignDoc, selection: Selection = s.selection): DesignerState {
  return { ...s, doc, selection: prune(doc, selection), dirty: true, past: [...s.past, s.doc].slice(-HISTORY), future: [] };
}
const selected = (s: DesignerState): Entry[] => {
  if (s.selection.kind !== 'controls') return [];
  const out: Entry[] = [];
  for (const n of s.selection.names) { const e = findControl(s.doc, n); if (e && !out.some((o) => o.control === e.control)) out.push(e); }
  return out;
};
/** Les contrôles que l'on peut choisir un à un : les contrôles de premier niveau et les étiquettes attachées, pas le contenu d'un conteneur. */
const selectable = (c: ControlDef): ControlDef[] => [c, ...(isContainer(c) ? [] : (c.children ?? []).flatMap(selectable))];

function geometry(s: DesignerState, doc: DesignDoc): DesignerState { return push(s, fit(doc, s.objectKind)); }
function applyPatches(s: DesignerState, patches: Patches, follow: (c: ControlDef) => boolean): DesignerState {
  const p = settle(patches, follow);
  return p.size ? geometry(s, patchDoc(s.doc, p, follow)) : s;
}

function setIn(props: Record<string, unknown>, name: string, value: unknown): Record<string, unknown> {
  if (value === undefined) { if (!Object.hasOwn(props, name)) return props; const { [name]: _gone, ...rest } = props; return rest; }
  return Object.hasOwn(props, name) && Object.is(props[name], value) ? props : { ...props, [name]: value };
}

/** Une propriété du document (`undefined` la retire) ; le même document si rien ne change. */
export function setDocProp(doc: DesignDoc, name: string, value: unknown): DesignDoc {
  const props = setIn(doc.props, name, value);
  return props === doc.props ? doc : { ...doc, props };
}

/** L'image d'arrière-plan du document : le type et l'image d'un coup, ou les deux retirés (`null`) ; les autres propriétés d'image restent. */
export function setDocPicture(doc: DesignDoc, pic: { type: PictureType; value: string } | null): DesignDoc {
  return setDocProp(setDocProp(doc, 'PictureType', pic?.type), 'Picture', pic?.value);
}

const sameRef = (a: DesignDoc['recordSource'], b: DesignDoc['recordSource']): boolean => a === b
  || (!!a && !!b && a.kind === b.kind && ('name' in a ? a.name : undefined) === ('name' in b ? b.name : undefined) && ('sql' in a ? a.sql : undefined) === ('sql' in b ? b.sql : undefined));

export const setProps = (doc: DesignDoc, targets: PropTarget[], name: string, value: unknown): DesignDoc => targets.reduce((d, t) => setProp(d, t, name, value), doc);

function setProp(doc: DesignDoc, t: PropTarget, name: string, value: unknown): DesignDoc {
  if (t.kind === 'cell') {   // cellule vide : sa taille et sa mise en forme ; le reste (Name, Top, Left) ne lui appartient pas
    const d = PROPERTY_CATALOG.find((x) => x.name === name);
    if (!d || checkPropValue(doc, t, d, value)) return doc;   // la même validation que la feuille de propriétés
    if (name === 'Width' || name === 'Height') return typeof value === 'number' ? setCellSize(doc, t, name, value) : doc;
    return CELL_PROPS.includes(name) ? setCellProp(doc, t, name, value as string | number | undefined) : doc;
  }
  if (name === 'RecordSource') { const ref = (value ?? null) as DesignDoc['recordSource']; return sameRef(ref, doc.recordSource) ? doc : { ...doc, recordSource: ref }; }
  if (t.kind === 'doc' && name === 'Width') {   // jamais plus étroit que le contrôle le plus à droite, comme `fit`
    if (typeof value !== 'number' || !Number.isFinite(value)) return doc;
    const props = setIn(doc.props, name, clamp(Math.round(value), maxRight(doc), MAX_TWIPS));
    return props === doc.props ? doc : { ...doc, props };
  }
  if (t.kind === 'doc') { const props = setIn(doc.props, name, value); return props === doc.props ? doc : { ...doc, props }; }
  if (t.kind === 'section') {
    const s = doc.sections[t.index];
    if (!s) return doc;
    if (name === 'Height') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return doc;
      const h = clamp(Math.round(value), sectionBottomLimit(s), MAX_TWIPS);
      return h === s.height ? doc : { ...doc, sections: doc.sections.map((x, i) => (i === t.index ? { ...x, height: h } : x)) };
    }
    const props = setIn(s.props, name, value);
    return props === s.props ? doc : { ...doc, sections: doc.sections.map((x, i) => (i === t.index ? { ...x, props } : x)) };
  }
  if (t.kind === 'page') return setPageProp(doc, t.tab, t.page, name, value);
  const e = findControl(doc, t.name);
  if (!e) return doc;
  const c = e.control;
  if (name === 'Name') {
    if (typeof value !== 'string' || !isValidObjectName(value) || entries(doc).some((o) => o.control !== c && sameName(o.control.name, value))) return doc;
    return value === c.name ? doc : updateControl(doc, c.name, (x) => ({ ...x, name: value }));
  }
  if (name === 'LabelName') {
    const l = c.children?.find((k) => k.kind === 'label');
    if (!l || typeof value !== 'string' || !isValidObjectName(value) || entries(doc).some((o) => o.control !== l && sameName(o.control.name, value))) return doc;
    return value === l.name ? doc : updateControl(doc, c.name, (x) => ({ ...x, children: x.children!.map((k) => (k === l ? { ...k, name: value } : k)) }));
  }
  const field = ({ Left: 'left', Top: 'top', Width: 'width', Height: 'height' } as Record<string, keyof Rect | undefined>)[name];
  if (field) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return doc;
    const v = Math.round(value);
    const p = settle(new Map([[c, { [field]: field === 'width' || field === 'height' ? Math.max(v, minFor(c.kind)) : v }]]), isContainer); // un groupe emmène son contenu
    return p.size ? patchDoc(doc, p, isContainer) : doc;
  }
  return updateControl(doc, c.name, (x) => { const props = setIn(x.props, name, value); return props === x.props ? x : { ...x, props }; });
}

function arrange(s: DesignerState, op: ArrangeOp): DesignerState {
  const sel = selected(s);
  const n = sel.length;
  const step = gridStep(s.doc);
  if (op === 'bringToFront' || op === 'sendToBack') {
    const set = new Set(sel.map((e) => e.control));
    let changed = false;
    const doc = mapLists(s.doc, (list) => {
      if (!list.some((c) => set.has(c))) return list;
      const mine = list.filter((c) => set.has(c)), others = list.filter((c) => !set.has(c));
      const next = op === 'bringToFront' ? [...others, ...mine] : [...mine, ...others];
      if (next.some((c, i) => c !== list[i])) changed = true;
      return next;
    });
    return changed ? push(s, doc) : s;
  }
  const grid = op === 'alignToGrid' || op === 'sizeToGrid' || op === 'sizeToFit';
  const spacing = op.startsWith('space');
  const need = grid ? 1 : spacing ? 0 : 2;   // l'espacement vérifie son minimum par groupe
  if (n < need) return s;
  const patches: Patches = new Map();
  const set = (e: Entry, p: Partial<Rect>): void => { patches.set(e.control, { ...patches.get(e.control), ...p }); };
  const rects = sel.map((e) => controlRect(e.control));
  const pick = (f: (r: Rect) => number, m: (...v: number[]) => number): number => m(...rects.map(f));
  switch (op) {
    case 'alignLeft': { const l = pick((r) => r.left, Math.min); sel.forEach((e) => set(e, { left: l })); break; }
    case 'alignRight': { const r = pick((x) => x.left + x.width, Math.max); sel.forEach((e) => set(e, { left: r - e.control.width })); break; }
    case 'alignTop': case 'alignBottom':   // section par section
      for (const si of new Set(sel.map((e) => e.section))) {
        const g = sel.filter((e) => e.section === si);
        if (op === 'alignTop') { const t = Math.min(...g.map((e) => e.control.top)); g.forEach((e) => set(e, { top: t })); }
        else { const b = Math.max(...g.map((e) => e.control.top + e.control.height)); g.forEach((e) => set(e, { top: b - e.control.height })); }
      }
      break;
    case 'alignToGrid': sel.forEach((e) => set(e, { left: snap(e.control.left, step), top: snap(e.control.top, step) })); break;
    case 'sizeToWidest': { const w = pick((r) => r.width, Math.max); sel.forEach((e) => set(e, { width: w })); break; }
    case 'sizeToNarrowest': { const w = pick((r) => r.width, Math.min); sel.forEach((e) => set(e, { width: Math.max(w, minFor(e.control.kind)) })); break; }
    case 'sizeToTallest': { const h = pick((r) => r.height, Math.max); sel.forEach((e) => set(e, { height: h })); break; }
    case 'sizeToShortest': { const h = pick((r) => r.height, Math.min); sel.forEach((e) => set(e, { height: Math.max(h, minFor(e.control.kind)) })); break; }
    case 'sizeToFit': {   // only what changes (no empty undo step)
      const theme = effectiveTheme(s.doc.props, baseThemeNow());
      for (const e of sel) {
        const r = fitSize(e.control, documentKind(s), theme);
        if (r && ((r.width !== undefined && r.width !== e.control.width) || (r.height !== undefined && r.height !== e.control.height))) set(e, r);
      }
      break;
    }
    case 'sizeToGrid':
      for (const e of sel) {
        const c = e.control, l = snap(c.left, step), t = snap(c.top, step);
        set(e, { left: l, top: t, width: Math.max(minFor(c.kind), snap(c.left + c.width, step) - l), height: Math.max(minFor(c.kind), snap(c.top + c.height, step) - t) });
      }
      break;
    default: {   // space{Horizontal,Vertical}{Equal,Increase,Decrease} ; l'espacement vertical se fait section par section
      const horiz = op.startsWith('spaceHorizontal');
      const [pos, size] = horiz ? (['left', 'width'] as const) : (['top', 'height'] as const);
      const min = op.endsWith('Equal') ? 3 : 2;
      for (const g of horiz ? [sel] : [...new Set(sel.map((e) => e.section))].map((si) => sel.filter((e) => e.section === si))) {
        if (g.length < min) continue;
        const sorted = [...g].sort((a, b) => a.control[pos] - b.control[pos]);
        const m = sorted.length, first = sorted[0].control, last = sorted[m - 1].control;
        if (op.endsWith('Equal')) {
          const gap = (last[pos] + last[size] - first[pos] - sorted.reduce((t, e) => t + e.control[size], 0)) / (m - 1);
          let cur = first[pos] + first[size];
          for (let i = 1; i < m - 1; i++) { cur += gap; set(sorted[i], { [pos]: Math.round(cur) }); cur += sorted[i].control[size]; }
        } else {
          const sign = op.endsWith('Increase') ? 1 : -1;
          sorted.forEach((e, k) => { if (k) set(e, { [pos]: Math.max(0, e.control[pos] + sign * k * step) }); });
        }
      }
    }
  }
  return applyPatches(s, patches, () => true);
}

function insert(s: DesignerState, a: Extract<DesignerAction, { type: 'insert' }>): DesignerState {
  const at0 = reachable(s.doc, a.section);
  // dropped, drawn or pasted on a tab control: it goes onto the page shown, and follows the tab control from then on
  const hit = !a.parent && a.at && s.doc.sections[at0] ? tabAt(s.doc.sections[at0].controls, s.pages, a.at) : null;
  const pe = a.parent ? findControl(s.doc, a.parent) : hit ? findControl(s.doc, hit.name) : null;
  const parent = pe && isContainer(pe.control) ? pe.control : null;
  const section = parent ? pe!.section : at0;
  if (!s.doc.sections[section] || !a.controls.length) return s;
  const used = entries(s.doc).map((e) => e.control.name);
  const fresh = (c: ControlDef): ControlDef => {
    const name = uniqueIn(used, c.name);
    used.push(name);
    return { ...c, name, left: clamp(c.left, 0, MAX_TWIPS), top: clamp(c.top, 0, MAX_TWIPS), width: clamp(c.width, 0, MAX_TWIPS), height: clamp(c.height, 0, MAX_TWIPS),
      ...(c.children ? { children: c.children.map(fresh) } : {}) };
  };
  const added = (parent?.kind === 'tabControl' ? onPage(a.controls, shownPage(s.pages, parent)) : a.controls).map(fresh);
  let doc = parent ? updateControl(s.doc, parent.name, (c) => ({ ...c, children: [...(c.children ?? []), ...added] }))
    : mapLists(s.doc, (list, owner, si) => (owner === null && si === section ? [...list, ...added] : list));
  // posé sur une disposition (point de dépôt `at`) : il en devient membre, dans la même entrée d'historique
  if (a.at && !parent) {
    const ref = sectionRef(doc.sections[section]), cell = added.length === 1 ? emptyCellAt(doc, { section: ref, ...a.at }) : null;
    const filled = cell ? fillCell(doc, cell, added[0].name, { fresh: true }) : doc;
    doc = filled !== doc ? filled : placeInLayout(doc, added.map((c) => c.name), { section: ref, ...a.at });
  }
  return push(s, fit(doc, s.objectKind), { kind: 'controls', names: added.map((c) => c.name) });
}

function changeSection(s: DesignerState, a0: Extract<DesignerAction, { type: 'changeSection' }>): DesignerState {
  const a = { ...a0, to: reachable(s.doc, a0.to) };
  const sel = selected(s);
  const names = sel.map((e) => e.control.name);
  const underSelected = (e: Entry): boolean => e.parent !== null && (names.some((n) => sameName(n, e.parent!)) || underSelected(findControl(s.doc, e.parent)!));
  const roots = sel.filter((e) => !underSelected(e));
  if (!roots.length || !s.doc.sections[a.to]) return s;
  const all = roots.flatMap((e) => subtree(e.control)).map(controlRect);
  const top = Math.min(...roots.map((e) => e.control.top));
  const grid = s.snap && !a.free, step = gridStep(s.doc);
  const want = grid ? snap(a.top, step) : Math.round(a.top);
  const dy = clamp(want - top, -Math.min(...all.map((r) => r.top)), MAX_TWIPS - Math.max(...all.map((r) => r.top + r.height)));
  const left = Math.min(...roots.map((e) => e.control.left));
  let dx = Math.round(a.dx ?? 0);
  if (dx && grid) dx = snap(left + dx, step) - left;   // comme moveBy : seul l'axe qui bouge s'aimante
  dx = clamp(dx, -Math.min(...all.map((r) => r.left)), MAX_TWIPS - Math.max(...all.map((r) => r.left + r.width)));
  const movers = roots.filter((e) => e.section !== a.to || e.parent !== null);   // les autres restent à leur place dans la pile
  if (!dy && !dx && !movers.length) return s;
  const moved = patchDoc(s.doc, new Map(roots.map((e) => [e.control, { left: e.control.left + dx, top: e.control.top + dy }])), () => true);
  const out = movers.map((e) => findControl(moved, e.control.name)!.control);
  const rest = mapLists(moved, (list) => list.filter((c) => !out.includes(c)));
  return push(s, fit({ ...rest, sections: rest.sections.map((x, i) => (i === a.to ? { ...x, controls: [...x.controls, ...out] } : x)) }, s.objectKind));
}

// ---- dispositions : la grille (doc.props.Layouts) commande les coordonnées de ses membres
const UNTOUCHED: DesignerAction['type'][] = ['undo', 'redo', 'load', 'saved', 'select', 'showPage', 'toggleSnap'];   // instantanés déjà cohérents

/** Un membre redimensionné donne sa largeur à sa colonne et sa hauteur à sa ligne ; le même doc si aucun membre n'a changé. */
function learnSizes(prev: DesignDoc, doc: DesignDoc): DesignDoc {
  let changed = false;
  const layouts = readLayouts(doc).map((l) => {
    const cols = [...l.cols], rows = [...l.rows];
    for (const c of l.cells) {
      const was = c.control === null ? null : findControl(prev, c.control)?.control, now = c.control === null ? null : findControl(doc, c.control)?.control;
      if (!was || !now) continue;
      const [kc, kr] = [c.col + spanOf(c).cols - 1, c.row + spanOf(c).rows - 1];   // a spanning member: the change goes to the last column / row
      if (now.width !== was.width) { cols[kc] = kc === c.col ? now.width : Math.max(0, cols[kc] + now.width - was.width); changed = true; }
      if (now.height !== was.height) { rows[kr] = { ...rows[kr], height: kr === c.row ? now.height : Math.max(0, rows[kr].height + now.height - was.height) }; changed = true; }
    }
    return { ...l, cols, rows };
  });
  return changed ? withLayouts(doc, layouts) : doc;
}

/** Une disposition dont tous les membres ont bougé du même (dx, dy), dans leur section, se déplace d'un bloc : sa gauche et ses hauts
 *  suivent (le recalcul les garde là) ; un membre déplacé seul revient à sa cellule. */
function moveBlocks(prev: DesignDoc, doc: DesignDoc): DesignDoc {
  let changed = false;
  const layouts = readLayouts(doc).map((l) => {
    const ds = l.cells.flatMap((c) => {
      if (c.control === null) return [];
      const a = findControl(prev, c.control), b = findControl(doc, c.control);
      return [a && b && a.section === b.section ? [b.control.left - a.control.left, b.control.top - a.control.top] : null];
    });
    const d = ds[0];
    if (!d || (!d[0] && !d[1]) || ds.some((x) => !x || x[0] !== d[0] || x[1] !== d[1])) return l;
    changed = true;
    return { ...l, left: Math.max(0, l.left + d[0]), tops: Object.fromEntries(Object.entries(l.tops).map(([k, t]) => [k, Math.max(0, t + d[1])])) };
  });
  return changed ? withLayouts(doc, layouts) : doc;
}

/** Un membre déposé (`moved`) dans une autre section que celle de sa ligne quitte la disposition (sa cellule se vide). Seul
 *  changeSection l'appelle : une section de groupe renumérotée garde ses dispositions (regroup renomme leurs lignes). */
function detachMoved(doc: DesignDoc, moved: string[]): DesignDoc {
  let changed = false;
  const layouts = readLayouts(doc).map((l) => ({ ...l, cells: l.cells.map((c) => {
    const s = c.control === null || !moved.some((n) => sameName(n, c.control!)) ? undefined
      : doc.sections.find((x) => x.controls.some((k) => sameName(k.name, c.control!)));
    if (!s || sectionRef(s) === l.rows[c.row].section) return c;
    changed = true; return { ...c, control: null };
  }) }));
  return changed ? withLayouts(doc, layouts) : doc;
}

/** Après l'étape du réducteur : la grille et les coordonnées des membres restent cohérentes, dans la même entrée d'historique.
 *  Un document sans disposition ressort intact (le même état). */
export function syncLayouts(prev: DesignerState, a: DesignerAction, next: DesignerState): DesignerState {
  const cellDelete = a.type === 'deleteSelection' && prev.selection.kind === 'controls' && !!prev.selection.cells?.length;   // la suppression de cellules vides ne change pas le doc du cœur
  const dropped = (a.type === 'moveBy' || a.type === 'changeSection') && !!a.drop;   // un dépôt dans une cellule vide la remplit même si le delta aimanté est nul
  if ((next.doc === prev.doc && !cellDelete && !dropped) || UNTOUCHED.includes(a.type) || (!readLayouts(prev.doc).length && !readLayouts(next.doc).length)) return next;
  let doc = next.doc;
  if (a.type === 'setProp' && a.name === 'Name' && a.targets.length === 1 && a.targets[0].kind === 'control') {   // le renommage suit dans la grille
    const from = a.targets[0].name, to = String(a.value);
    doc = withLayouts(doc, readLayouts(prev.doc).map((l) => ({ ...l, cells: l.cells.map((c) => (c.control !== null && sameName(c.control, from) ? { ...c, control: to } : c)) })));
  }
  if (a.type === 'deleteSelection') {   // un membre supprimé emporte son étiquette : la ligne ne garde pas d'étiquette orpheline
    const gone = readLayouts(prev.doc).flatMap((l) => l.cells).flatMap((c) => (c.control !== null && !findControl(doc, c.control) ? [c.control] : []));
    const labels = gone.flatMap((n) => labelOf(prev.doc, n) ?? []).filter((l) => !a.keep?.some((k) => sameName(k, l.name)));
    if (labels.length) doc = mapLists(doc, (list) => list.filter((c) => !labels.includes(c)));
  }
  if (a.type === 'deleteSelection' && prev.selection.kind === 'controls') {   // les lignes et colonnes entièrement couvertes par la sélection disparaissent
    const slots = [...prev.selection.names.flatMap((n) => slotOf(prev.doc, n) ?? []), ...(prev.selection.cells ?? [])];
    doc = deleteLines(pruneLayouts(doc), slots);   // readLayouts refuse une grille qui nomme un contrôle supprimé : on la met d'abord d'aplomb
  }
  if (a.type === 'resize' || (a.type === 'setProp' && (a.name === 'Width' || a.name === 'Height'))) doc = learnSizes(prev.doc, doc);
  // ponytail: free drag of a member does nothing in Design view; Access moves the whole row. Add row drag with the Layout view gestures (L2).
  let filled = false;   // déposé dans une cellule vide : elle prend le contrôle, ni bloc déplacé ni détachement
  if ((a.type === 'moveBy' || a.type === 'changeSection') && a.drop && prev.selection.kind === 'controls' && prev.selection.names.length === 1) {
    const name = prev.selection.names[0], si = a.type === 'moveBy' ? findControl(doc, name)?.section : reachable(doc, a.to);
    const cell = si === undefined || !doc.sections[si] ? null : emptyCellAt(doc, { section: sectionRef(doc.sections[si]), ...a.drop });
    const f = cell ? fillCell(doc, cell, name, { fresh: false }) : doc;
    if (f !== doc) { doc = unfit(prev.doc, f); filled = true; }
  }
  if (next.doc === prev.doc && !cellDelete && !filled) return next;   // dépôt à delta nul hors d'une cellule vide : rien n'a bougé
  if (filled && next.doc === prev.doc) return push(next, fit(reflow(pruneLayouts(doc)), next.objectKind));   // delta nul : le cœur n'a pas empilé d'entrée, le remplissage en fait une
  const geometry = !filled && ['moveBy', 'changeSection', 'arrange', 'resize'].includes(a.type)
    || (a.type === 'setProp' && ['Left', 'Top', 'Width', 'Height'].includes(a.name) && a.targets.every((t) => t.kind === 'control'));
  if (geometry) doc = moveBlocks(prev.doc, unfit(prev.doc, doc));
  // fit toujours : le recalcul a pu descendre des lignes sous la section (insertion de lignes, ligne plus haute)
  if (!filled && a.type === 'changeSection' && prev.selection.kind === 'controls') doc = detachMoved(pruneLayouts(doc), prev.selection.names);
  const out = fit(reflow(pruneLayouts(doc)), next.objectKind);
  const json = JSON.stringify(out);
  if (json === JSON.stringify(prev.doc)) return prev;
  return json === JSON.stringify(next.doc) ? next : { ...next, doc: out };
}

/** Les hauteurs de section et la largeur du document d'avant : dans un geste de géométrie, seul le `fit` du cœur les a changées
 *  (un membre ramené par le recalcul ne doit rien laisser grandir) ; le `fit` qui suit le recalcul refait la croissance utile. */
function unfit(prev: DesignDoc, doc: DesignDoc): DesignDoc {
  const sections = doc.sections.map((s, i) => (prev.sections[i] && s.height !== prev.sections[i].height ? { ...s, height: prev.sections[i].height } : s));
  let props = doc.props;
  if (props.Width !== prev.props.Width) {
    if ('Width' in prev.props) props = { ...props, Width: prev.props.Width };
    else { const { Width: _w, ...rest } = props; props = rest; }
  }
  return { ...doc, sections, props };
}

export const designerReducer = (s: DesignerState, a: DesignerAction): DesignerState => syncLayouts(s, a, coreReducer(s, a));

export function coreReducer(s: DesignerState, a: DesignerAction): DesignerState {
  switch (a.type) {
    case 'load': return { ...initDesigner(a.doc, a.objectKind ?? s.objectKind), snap: s.snap };
    case 'saved': return a.doc === s.doc ? { ...s, dirty: false, past: [], future: [] } : s;   // changed while it was being written: still to be saved
    case 'select': {
      const pages = a.selection.kind === 'controls' ? revealing(s.doc, s.pages, a.selection.names) : s.pages;
      return { ...s, selection: a.selection, ...(pages !== s.pages ? { pages } : {}) };
    }
    case 'showPage': {   // a click on a tab: the page is shown, and the controls of the pages no longer shown leave the selection
      // the page is selected, as in Access (« Selection type: Page »): its own property sheet
      return { ...s, pages: { ...s.pages, [a.tab]: a.page }, selection: { kind: 'page', tab: a.tab, page: a.page } };
    }
    case 'toggleSelect': {
      const names = s.selection.kind === 'controls' ? s.selection.names : [];
      const cells = s.selection.kind === 'controls' ? s.selection.cells : undefined;
      return { ...s, selection: { kind: 'controls', names: names.some((n) => sameName(n, a.name)) ? names.filter((n) => !sameName(n, a.name)) : [...names, a.name], ...(cells ? { cells } : {}) } };
    }
    case 'selectCell': {
      const old = s.selection.kind === 'controls' && a.add ? s.selection : { names: [] as string[], cells: undefined };
      const has = (c: CellRef) => c.layout === a.cell.layout && c.row === a.cell.row && c.col === a.cell.col;
      const cells = !a.add ? [a.cell] : old.cells?.some(has) ? old.cells.filter((c) => !has(c)) : [...(old.cells ?? []), a.cell];
      return { ...s, selection: { kind: 'controls', names: old.names, ...(cells.length ? { cells } : {}) } };
    }
    case 'selectAll': return { ...s, selection: { kind: 'controls', names: s.doc.sections.flatMap((x) => x.controls.flatMap(selectable)).map((c) => c.name) } };
    case 'selectRect': {
      const sec = s.doc.sections[a.section];
      if (!sec) return s;
      const hit = sec.controls.flatMap(selectable).filter((c) => (a.enclosed ? contains(a.rect, controlRect(c)) : intersects(controlRect(c), a.rect))).map((c) => c.name);
      const old = a.add && s.selection.kind === 'controls' ? s.selection.names : [];
      const names = [...old, ...hit.filter((n) => !old.some((o) => sameName(o, n)))];
      const cells = a.add && s.selection.kind === 'controls' ? s.selection.cells : undefined;   // Ctrl + lasso keep the empty cells already selected
      return names.length ? { ...s, selection: { kind: 'controls', names, ...(cells ? { cells } : {}) } } : a.add ? s : { ...s, selection: { kind: 'section', index: a.section } };
    }
    case 'moveBy': {
      const sel = selected(s);
      if (!sel.length) return s;
      const bb = bounds(sel.map((e) => controlRect(e.control)));
      let dx = Math.round(a.dx), dy = Math.round(a.dy);
      if (s.snap && !a.free) { const step = gridStep(s.doc); if (dx) dx = snap(bb.left + dx, step) - bb.left; if (dy) dy = snap(bb.top + dy, step) - bb.top; }   // seul l'axe qui bouge s'aimante
      const all = sel.flatMap((e) => subtree(e.control)).map(controlRect);   // le groupe garde sa forme : un seul delta, borné pour tous
      dx = clamp(dx, -Math.min(...all.map((r) => r.left)), MAX_TWIPS - Math.max(...all.map((r) => r.left + r.width)));
      dy = clamp(dy, -Math.min(...all.map((r) => r.top)), MAX_TWIPS - Math.max(...all.map((r) => r.top + r.height)));
      if (!dx && !dy) return s;
      return applyPatches(s, new Map(sel.map((e) => [e.control, { left: e.control.left + dx, top: e.control.top + dy }])), () => true);
    }
    case 'changeSection': return changeSection(s, a);
    case 'resize': {
      const sel = selected(s);
      if (!sel.length) return s;
      const bb = bounds(sel.map((e) => controlRect(e.control)));
      const h = a.handle;
      const step = gridStep(s.doc), grid = s.snap && !a.free;
      const edge = (from: number, d: number): number => (grid ? snap(from + d, step) - from : Math.round(d)); // le bord qui bouge s'aimante
      const rb = resizeRect(bb, h, h.includes('e') ? edge(bb.left + bb.width, a.dx) : h.includes('w') ? edge(bb.left, a.dx) : 0,
        h.includes('s') ? edge(bb.top + bb.height, a.dy) : h.includes('n') ? edge(bb.top, a.dy) : 0, 0);
      const dx = h.includes('e') ? rb.left + rb.width - bb.left - bb.width : h.includes('w') ? rb.left - bb.left : 0;
      const dy = h.includes('s') ? rb.top + rb.height - bb.top - bb.height : h.includes('n') ? rb.top - bb.top : 0;
      // chaque contrôle subit le même déplacement de bord ; un conteneur redimensionné ne déplace pas son contenu
      return applyPatches(s, new Map(sel.map((e) => [e.control, resizeRect(controlRect(e.control), h, dx, dy, minFor(e.control.kind))])), () => false);
    }
    case 'insert': return insert(s, a);
    case 'deleteSelection': {
      const gone = selected(s).map((e) => e.control);
      if (!gone.length && !(s.selection.kind === 'controls' && s.selection.cells?.length)) return s;
      return push(s, mapLists(s.doc, (list) => list.filter((c) => !gone.includes(c))), { kind: 'doc' });
    }
    case 'setProp': {
      const doc = a.targets.reduce((d, t) => setProp(d, t, a.name, a.value), s.doc);
      if (doc === s.doc) return s;
      const t0 = a.targets[0];
      if (a.name === 'PageIndex' && a.targets.length === 1 && t0.kind === 'page') {   // the selection and the page shown follow the page moved
        const to = Math.min(Math.max(Number(a.value), 0), pagesOf(findControl(doc, t0.tab)!.control).length - 1);
        return { ...push(s, doc, { kind: 'page', tab: t0.tab, page: to }), pages: { ...s.pages, [t0.tab]: to } };
      }
      return push(s, ['Left', 'Top', 'Width', 'Height'].includes(a.name) ? fit(doc, s.objectKind) : doc, a.name === 'Name' && a.targets.length === 1 && a.targets[0].kind === 'control' && s.selection.kind === 'controls'
        ? { kind: 'controls', names: s.selection.names.map((n) => (sameName(n, (a.targets[0] as { name: string }).name) ? String(a.value) : n)) } : s.selection);
    }
    case 'setSectionHeight': {
      const doc = setProp(s.doc, { kind: 'section', index: a.index }, 'Height', a.height);
      return doc === s.doc ? s : push(s, doc);
    }
    case 'arrange': return arrange(s, a.op);
    case 'edit': { const doc = a.apply(s.doc); return doc === s.doc ? s : push(s, doc, a.selection); }
    case 'toggleSnap': return { ...s, snap: !s.snap };
    case 'undo': return s.past.length ? { ...s, doc: s.past[s.past.length - 1], selection: prune(s.past[s.past.length - 1], s.selection), past: s.past.slice(0, -1), future: [s.doc, ...s.future], dirty: true } : s;
    case 'redo': return s.future.length ? { ...s, doc: s.future[0], selection: prune(s.future[0], s.selection), past: [...s.past, s.doc].slice(-HISTORY), future: s.future.slice(1), dirty: true } : s;
  }
}
