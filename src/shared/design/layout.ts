// Control layouts (Stacked / Tabular grids) stored in doc.props.Layouts. Pure module: tolerant read, and reflow of control positions.
import { MAX_TWIPS, sameName } from '../field-types';
import type { ControlDef, DesignDoc, SectionDef } from './model';

/** Identifies a section inside a document: its kind, plus its group level for group headers/footers. */
export type SectionRef = string;
export const sectionRef = (s: SectionDef): SectionRef => (s.groupLevel === undefined ? s.kind : `${s.kind}:${s.groupLevel}`);

export interface LayoutRow { section: SectionRef; height: number }
/** rowSpan / colSpan: slots covered from (row, col); absent = 1, written only when > 1. */
/** Formatting of an empty cell (Access cell properties: BackColor, Gridline*, *Padding, Tag...); written only when non-empty, never on a member cell. */
export type CellProps = Record<string, string | number>;
export interface LayoutCell { row: number; col: number; rowSpan?: number; colSpan?: number; control: string | null; props?: CellProps }
export interface Layout {
  id: string; kind: 'stacked' | 'tabular'; left: number;
  tops: Record<SectionRef, number>;   // top of the first row of each section the layout spans
  cols: number[];                     // column widths
  rows: LayoutRow[]; cells: LayoutCell[];
  rowGap?: number; colGap?: number;   // between two rows / columns, twips; absent = ROW_GAP / COL_GAP (an imported Access layout has none: 0)
}

export const spanOf = (c: LayoutCell) => ({ rows: c.rowSpan ?? 1, cols: c.colSpan ?? 1 });
/** The cell covering this slot. */
export function cellAt(l: Layout, row: number, col: number): LayoutCell | undefined {
  return l.cells.find((c) => { const s = spanOf(c); return row >= c.row && row < c.row + s.rows && col >= c.col && col < c.col + s.cols; });
}

// Calibration constants (twips): gap between two rows / two columns of a grid.
export const ROW_GAP = 170;
export const COL_GAP = 57;
const gapsOf = (l: Layout) => ({ row: l.rowGap ?? ROW_GAP, col: l.colGap ?? COL_GAP });
/** Height of a row inserted above / below a cell (twips). */
export const INSERT_ROW_HEIGHT = 240;
/** The properties an empty cell may carry. */
export const CELL_PROPS: string[] = ['BackStyle', 'BackColor', 'GridlineStyleTop', 'GridlineStyleBottom', 'GridlineStyleLeft', 'GridlineStyleRight',
  'GridlineWidthTop', 'GridlineWidthBottom', 'GridlineWidthLeft', 'GridlineWidthRight', 'GridlineColor',
  'TopPadding', 'BottomPadding', 'LeftPadding', 'RightPadding', 'Tag'];
/** Control Margins and Control Padding menu presets, in twips (measured in Access 16 through RunCommand, 2026-11-04). */
export const MARGIN_PRESETS = { none: 0, narrow: 22, medium: 45, wide: 90 };
export const PADDING_PRESETS = { none: 0, narrow: 30, medium: 90, wide: 180 };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isUint = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const clamp = (n: number) => Math.min(Math.max(n, 0), MAX_TWIPS);
const topLevel = (doc: DesignDoc): ControlDef[] => doc.sections.flatMap((s) => s.controls);
const shift = (c: ControlDef, dx: number, dy: number): ControlDef =>
  ({ ...c, left: c.left + dx, top: c.top + dy, ...(c.children ? { children: c.children.map((k) => shift(k, dx, dy)) } : {}) });

/** The valid layouts of a document; anything malformed, or naming a control that does not exist, is dropped. Never throws. */
export function readLayouts(doc: DesignDoc): Layout[] {
  const raw = doc.props?.Layouts;
  if (!Array.isArray(raw)) return [];
  const names = topLevel(doc).map((c) => c.name);
  return raw.filter((l): l is Layout => {
    if (!isObj(l) || typeof l.id !== 'string' || (l.kind !== 'stacked' && l.kind !== 'tabular') || !isUint(l.left)) return false;
    if ((l.rowGap !== undefined && !isUint(l.rowGap)) || (l.colGap !== undefined && !isUint(l.colGap))) return false;
    if (!Array.isArray(l.cols) || !l.cols.every(isUint) || !Array.isArray(l.rows) || !Array.isArray(l.cells) || !isObj(l.tops)) return false;
    const tops = l.tops;
    const rowsOk = l.rows.every((r) => isObj(r) && typeof r.section === 'string' && isUint(r.height) && isUint(tops[r.section]));
    if (!rowsOk) return false;
    const [nr, nc] = [l.rows.length, l.cols.length];
    const seen = new Array<boolean>(nr * nc).fill(false);   // every slot covered exactly once
    const cellsOk = l.cells.every((c) => {
      if (!isObj(c) || !isUint(c.row) || c.row >= nr || !isUint(c.col) || c.col >= nc) return false;
      if (!(c.control === null || (typeof c.control === 'string' && names.some((n) => sameName(n, c.control as string))))) return false;
      const [rs, cs] = [c.rowSpan ?? 1, c.colSpan ?? 1] as number[];
      if (!Number.isSafeInteger(rs) || rs < 1 || !Number.isSafeInteger(cs) || cs < 1 || c.row + rs > nr || c.col + cs > nc) return false;
      for (let r = c.row; r < c.row + rs; r++) for (let k = c.col; k < c.col + cs; k++) { if (seen[r * nc + k]) return false; seen[r * nc + k] = true; }
      return true;
    });
    return cellsOk && seen.every(Boolean);
  }).map(cleanProps);
}

/** props survive on empty cells only, reduced to CELL_PROPS keys holding a string or a finite number (none left: dropped);
 *  the same layout object when nothing changes. */
function cleanProps(l: Layout): Layout {
  const clean = (c: LayoutCell): LayoutCell => {
    if (!('props' in c)) return c;
    const { props, ...rest } = c;
    const kept = c.control === null && isObj(props)
      ? Object.entries(props).filter(([k, v]) => CELL_PROPS.includes(k) && (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))))
      : [];
    if (kept.length && kept.length === Object.keys(props as object).length) return c;
    return kept.length ? { ...rest, props: Object.fromEntries(kept) as CellProps } : rest;
  };
  const cells = l.cells.map(clean);
  return cells.every((c, i) => c === l.cells[i]) ? l : { ...l, cells };
}

/** The document with these layouts; the key is removed when there are none. */
export function withLayouts(doc: DesignDoc, layouts: Layout[]): DesignDoc {
  const { Layouts: _old, ...rest } = doc.props;
  return { ...doc, props: layouts.length ? { ...rest, Layouts: layouts } : rest };
}

export const layoutOf = (doc: DesignDoc, control: string): Layout | null =>
  readLayouts(doc).find((l) => l.cells.some((c) => c.control !== null && sameName(c.control, control))) ?? null;

/** A layout member's label: Stacked, the label in column 0 of its row; Tabular, the label in the same column on a row above, in
 *  another section than the member's (the header rows: Form Header, Page Header, a group header… — an empty inserted row is skipped). */
export function labelOf(doc: DesignDoc, control: string): ControlDef | null {
  const l = layoutOf(doc, control);
  if (!l) return null;
  const cell = l.cells.find((c) => c.control !== null && sameName(c.control, control))!;
  const find = (n: string | null | undefined) => (n ? topLevel(doc).find((c) => sameName(c.name, n)) ?? null : null);
  if (l.kind === 'stacked') {
    const head = cell.col === 0 ? null : find(cellAt(l, cell.row, 0)?.control);
    return head?.kind === 'label' ? head : null;
  }
  const own = l.rows[cell.row].section;
  return l.cells.filter((c) => c.col <= cell.col && cell.col < c.col + spanOf(c).cols && c.row < cell.row && l.rows[c.row].section !== own).map((c) => find(c.control)).find((c) => c?.kind === 'label') ?? null;
}

/** labelOf when the label is in the member's own section (Stacked): the label that goes along with it (Copy, Form view link);
 *  a Tabular header label sits in another section. */
export function ownLabel(doc: DesignDoc, control: string): ControlDef | null {
  const l = labelOf(doc, control);
  return l && doc.sections.some((s) => s.controls.includes(l) && s.controls.some((c) => sameName(c.name, control))) ? l : null;
}

export interface Pads { left: number[]; right: number[]; top: number[]; bottom: number[] }
const padOf = (props: Record<string, unknown> | undefined, side: string) => { const v = props?.[`${side}Padding`]; return isUint(v) ? v : 0; };
const noPads = (l: Layout): Pads => ({ left: l.cols.map(() => 0), right: l.cols.map(() => 0), top: l.rows.map(() => 0), bottom: l.rows.map(() => 0) });

/** Control Padding is column-wide and row-wide: each column / row takes the largest padding among its non-spanning members, in all sections.
 *  A column / row with no non-spanning cell (merged cells only, as Access layouts have) takes instead the outer padding of the spanning cells that start
 *  (left / top) or end (right / bottom) on it.
 *  ponytail: a pad lives on the control (absent = 0), the inventory default is not applied; elsewhere a spanning member's own padding is ignored. */
export function layoutPads(doc: DesignDoc, l: Layout): Pads {
  const p = noPads(l), all = topLevel(doc);
  const propsOf = (c: LayoutCell) => (c.control === null ? c.props : all.find((x) => sameName(x.name, c.control!))?.props);   // an empty cell's padding counts like a member's
  const up = (a: number[], i: number, v: number) => { a[i] = Math.max(a[i], v); };
  const oneCol = l.cols.map(() => false), oneRow = l.rows.map(() => false);
  for (const c of l.cells) {
    const sp = spanOf(c), props = propsOf(c);
    if (sp.cols === 1) { oneCol[c.col] = true; up(p.left, c.col, padOf(props, 'Left')); up(p.right, c.col, padOf(props, 'Right')); }
    if (sp.rows === 1) { oneRow[c.row] = true; up(p.top, c.row, padOf(props, 'Top')); up(p.bottom, c.row, padOf(props, 'Bottom')); }
  }
  for (const c of l.cells) {
    const sp = spanOf(c), props = propsOf(c), [lc, lr] = [c.col + sp.cols - 1, c.row + sp.rows - 1];
    if (sp.cols > 1) { if (!oneCol[c.col]) up(p.left, c.col, padOf(props, 'Left')); if (!oneCol[lc]) up(p.right, lc, padOf(props, 'Right')); }
    if (sp.rows > 1) { if (!oneRow[c.row]) up(p.top, c.row, padOf(props, 'Top')); if (!oneRow[lr]) up(p.bottom, lr, padOf(props, 'Bottom')); }
  }
  return p;
}

/** The grid's unclamped coordinates: the top of each row (section-relative, in its own section) and the left of each column, before any
 *  padding offset. Rows and columns are as large as their content plus their paddings. */
export function gridGeometry(l: Layout, pads: Pads = noPads(l)): { tops: number[]; lefts: number[] } {
  const used: Record<SectionRef, { y: number; n: number }> = {}, gap = gapsOf(l);
  const tops = l.rows.map((r, i) => {   // top of each row: its section's top + rows above in that section + gaps
    const u = (used[r.section] ??= { y: 0, n: 0 });
    const top = l.tops[r.section] + u.y + u.n * gap.row;
    u.y += r.height + pads.top[i] + pads.bottom[i]; u.n++;
    return top;
  });
  const ext = l.cols.map((w, i) => w + pads.left[i] + pads.right[i]);
  return { tops, lefts: ext.map((_, i) => l.left + ext.slice(0, i).reduce((a, w) => a + w, 0) + i * gap.col) };
}

/** The unclamped rectangle of a cell (section-relative): its spanned columns / rows plus the gaps between them, inside the paddings. */
export function cellRect(l: Layout, c: LayoutCell, pads: Pads = noPads(l)): { left: number; top: number; width: number; height: number } {
  const { tops, lefts } = gridGeometry(l, pads), gap = gapsOf(l);
  const sp = spanOf(c), [lc, lr] = [c.col + sp.cols - 1, c.row + sp.rows - 1];
  const wide = (i: number) => l.cols[i] + pads.left[i] + pads.right[i], high = (i: number) => l.rows[i].height + pads.top[i] + pads.bottom[i];
  const sum = (n: number, from: number, f: (i: number) => number) => Array.from({ length: n }, (_, k) => f(from + k)).reduce((a, w) => a + w, 0);
  return { left: lefts[c.col] + pads.left[c.col], top: tops[c.row] + pads.top[c.row],
    width: sum(sp.cols, c.col, wide) + (sp.cols - 1) * gap.col - pads.left[c.col] - pads.right[lc],
    height: sum(sp.rows, c.row, high) + (sp.rows - 1) * gap.row - pads.top[c.row] - pads.bottom[lr] };
}

/** Recomputes every layout member's position and size from its grid; the same object when nothing changes. */
export function reflow(doc: DesignDoc): DesignDoc {
  const target = new Map<string, Pick<ControlDef, 'left' | 'top' | 'width' | 'height'>>();
  for (const l of readLayouts(doc)) {
    const pads = layoutPads(doc, l);
    for (const c of l.cells) if (c.control !== null) {
      const r = cellRect(l, c, pads);
      target.set(c.control.toLowerCase(), { left: clamp(r.left), top: clamp(r.top), width: clamp(r.width), height: clamp(r.height) });
    }
  }
  let changed = false;
  const sections = doc.sections.map((s) => {
    let sc = false;
    const controls = s.controls.map((c) => {
      const t = [...target].find(([n]) => sameName(n, c.name))?.[1];
      if (!t || (t.left === c.left && t.top === c.top && t.width === c.width && t.height === c.height)) return c;
      sc = true;
      const [dx, dy] = [t.left - c.left, t.top - c.top];   // its content (tab pages) moves with it, section-relative, never resized
      return { ...c, ...t, ...(c.children && (dx || dy) ? { children: c.children.map((k) => shift(k, dx, dy)) } : {}) };
    });
    if (!sc) return s;
    changed = true; return { ...s, controls };
  });
  return changed ? { ...doc, sections } : doc;
}

/** A layout slot: the top-left slot of a cell. */
export interface CellRef { layout: string; row: number; col: number }
export interface EmptyCell extends CellRef { rect: { left: number; top: number; width: number; height: number }; props: CellProps; section: SectionRef }

/** Every empty cell (layout, row, column order), with its rectangle (clamped to 0) and section; only this section's when given. */
export function emptyCellsOf(doc: DesignDoc, section?: SectionRef): EmptyCell[] {
  return readLayouts(doc).flatMap((l) => {
    const pads = layoutPads(doc, l);
    return l.cells.filter((c) => c.control === null && (section === undefined || l.rows[c.row].section === section))
      .sort((a, b) => a.row - b.row || a.col - b.col)
      .map((c): EmptyCell => {
        const r = cellRect(l, c, pads);
        return { layout: l.id, row: c.row, col: c.col, props: c.props ?? {}, section: l.rows[c.row].section,
          rect: { left: Math.max(0, r.left), top: Math.max(0, r.top), width: Math.max(0, r.width), height: Math.max(0, r.height) } };
      });
  });
}

/** 1-based rank among all the document's empty cells; 0 when ref is not an empty cell's top-left slot. */
export const emptyCellRank = (doc: DesignDoc, ref: CellRef): number =>
  emptyCellsOf(doc).findIndex((c) => c.layout === ref.layout && c.row === ref.row && c.col === ref.col) + 1;

/** The reserved item name of an empty cell; '!' is refused in object names, so it never collides with a control. */
export const cellItemName = (r: CellRef): string => `cell!${r.layout}!${r.row}!${r.col}`;
export function parseCellItemName(name: string): CellRef | null {
  const m = /^cell!([^!]+)!(\d+)!(\d+)$/.exec(name);
  return m ? { layout: m[1], row: Number(m[2]), col: Number(m[3]) } : null;
}

/** A pseudo label control standing for an empty cell, so that every surface draws it like a control. */
export const cellControl = (c: EmptyCell): ControlDef => ({ kind: 'label', name: cellItemName(c), ...c.rect, props: c.props });
