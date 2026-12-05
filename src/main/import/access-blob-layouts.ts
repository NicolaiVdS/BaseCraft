// Access import without Microsoft Access (research): the control layouts Access 2007 saved. Their blobs hold the layout another
// way than later ones: no row, no column, no LayoutGroup. A later Access works them out when it converts the object (it does so
// when the object is copied to another database, which is what the import's export script does), and the import only reads the
// later form. This module gives what that conversion gives: for each member its LayoutGroup, RowStart, RowEnd, ColumnStart and
// ColumnEnd, and for each hole of the grid the empty cell Access adds.
// The rule and the evidence: docs/analyse-access/form-blobs-layouts.md. What is not sure is not returned.
import { libraryId, wholeNumber, type BlobObject, type DesignBlob } from './access-blob-tree';

// Library ids of the properties (see libraryId: a blob in the old numbering stores one less from 454 on).
const GROUP_TABLE = 450, ROW_START = 596, ROW_END = 597, COLUMN_START = 598, COLUMN_END = 599, LAYOUT_GROUP = 600;
const LEFT = 54, TOP = 141, WIDTH = 150, HEIGHT = 44;
// Ids that only blobs of Access 2007 hold on the members of a layout (ColumnGroup on those of a tabular layout, RowGroup on those
// of a stacked one). They tell a 2007 layout from a later one; their values are keys of creation, not positions, and are not used.
const COLUMN_GROUP = 448, ROW_GROUP = 449;
// Classes of the sections of a form or report (Section, FormHeader, FormFooter, PageHeader, PageFooter, BreakHeader, BreakFooter).
const FIRST_SECTION = 152, LAST_SECTION = 158;
const MAX_MEMBERS = 20000, MAX_HOLES = 1000;

export type LayoutProperty = [name: string, value: number | string];

interface Member { o: BlobObject; group: number; section: number; within: BlobObject }
/** A member of a 2007 layout with the cell worked out for it. */
interface Cell { m: Member; row: number; column: number; left: number; top: number }
/** A 2007 layout: its id, its LayoutGroup, its members with their cells, the size of its grid. */
interface Grid { id: number; layoutGroup: number; cells: Cell[]; rows: number; columns: number }

// The value of a numeric record, or undefined when the record is absent or not a whole number of a known size.
function numberOf(o: BlobObject, id: number, version: number): number | undefined {
  const r = o.recs.find((x) => libraryId(x.id, version) === id);
  return r && wholeNumber(r);
}
const holds = (o: BlobObject, id: number, version: number): boolean => o.recs.some((x) => libraryId(x.id, version) === id);
// Rank (from 0) of each distinct value, the values ordered by `cmp`.
function ranks<T>(values: T[], key: (v: T) => string, cmp: (a: T, b: T) => number): Map<string, number> {
  const out = new Map<string, number>();
  [...new Map(values.map((v) => [key(v), v])).values()].sort(cmp).forEach((v, i) => out.set(key(v), i));
  return out;
}

/** The 2007 layouts of `blob` whose rule can be applied (none when a layout of the object stores its own LayoutGroup, and not
 *  one with a member without readable position or outside a section). */
function grids(blob: DesignBlob): Grid[] {
  const { version } = blob;
  // 1. every member of a layout (it holds a GroupTable record), with its section
  const members: Member[] = [];
  let sections = 0;
  // (the tree is as deep as parseDesignBlob lets it be: 40 at most)
  const walk = (o: BlobObject, section: number, within: BlobObject | null): void => {
    for (const k of o.kids) {
      const isSection = k.cls >= FIRST_SECTION && k.cls <= LAST_SECTION && o === blob.root;
      const group = numberOf(k, GROUP_TABLE, version);
      if (group !== undefined && group >= 0 && within) members.push({ o: k, group, section, within });
      walk(k, isSection ? sections++ : section, isSection ? k : within);
    }
  };
  walk(blob.root, -1, null);
  if (members.length > MAX_MEMBERS) return []; // more members than a design can hold: nothing is worked out
  const groups = new Map<number, Member[]>();
  for (const m of members) (groups.get(m.group) ?? groups.set(m.group, []).get(m.group)!).push(m);

  // 2. a group whose members hold none of the layout records but a ColumnGroup / RowGroup is a 2007 layout
  const stores = (ms: Member[], id: number): boolean => ms.some((m) => holds(m.o, id, version));
  const old = (ms: Member[]): boolean =>
    ![ROW_START, ROW_END, COLUMN_START, COLUMN_END, LAYOUT_GROUP].some((id) => stores(ms, id)) &&
    ms.every((m) => holds(m.o, COLUMN_GROUP, version) || holds(m.o, ROW_GROUP, version));
  // LayoutGroup is the rank of the group's id among the object's groups: only sure when no group of the object stores its own
  if ([...groups.values()].some((ms) => stores(ms, LAYOUT_GROUP))) return [];
  const layoutGroup = ranks([...groups.keys()], String, (a, b) => a - b);

  const out: Grid[] = [];
  for (const [id, ms] of groups) {
    if (!old(ms)) continue; // a later layout: its blob holds everything
    // row = rank of the member's (section, Top) among the layout's, column = rank of its Left; a 2007 layout has no merged cells
    const pos = ms.map((m) => ({ m, left: numberOf(m.o, LEFT, version), top: numberOf(m.o, TOP, version) ?? 0 }));
    if (pos.some((p) => p.left === undefined)) continue;
    const rowKey = (p: (typeof pos)[number]): string => `${p.m.section}:${p.top}`;
    const rows = ranks(pos, rowKey, (a, b) => a.m.section - b.m.section || a.top - b.top);
    const columns = ranks(pos, (p) => String(p.left), (a, b) => a.left! - b.left!);
    out.push({
      id, layoutGroup: (layoutGroup.get(String(id)) ?? 0) + 1, rows: rows.size, columns: columns.size,
      cells: pos.map((p) => ({ m: p.m, row: rows.get(rowKey(p))!, column: columns.get(String(p.left))!, left: p.left!, top: p.top })),
    });
  }
  return out;
}

// The layout properties of a cell, as the text has them: a 0 is left out.
const slot = (g: Grid, row: number, column: number): LayoutProperty[] =>
  ([['LayoutGroup', g.layoutGroup], ['RowStart', row], ['RowEnd', row], ['ColumnStart', column], ['ColumnEnd', column]] as [string, number][]).filter(([, v]) => v !== 0);

/** For each member of a 2007 layout of `blob`, the layout properties the conversion gives it and the blob does not hold. */
export function layoutProperties(blob: DesignBlob): Map<BlobObject, LayoutProperty[]> {
  const out = new Map<BlobObject, LayoutProperty[]>();
  for (const g of grids(blob)) for (const c of g.cells) out.set(c.m.o, slot(g, c.row, c.column));
  return out;
}

/** For each section of `blob`, the empty cells the conversion adds to it: one for each place of a 2007 layout's grid (rows ×
 *  columns) that no member takes, in the section of that row. Each is the list of its properties: the position and size of
 *  the row and of the column, and the layout properties. A layout whose row or column does not give one size gets no cell. */
export function layoutCells(blob: DesignBlob): Map<BlobObject, LayoutProperty[][]> {
  const out = new Map<BlobObject, LayoutProperty[][]>();
  const { version } = blob;
  // The one value all the given members agree on, or undefined.
  const shared = (cells: Cell[], id: number): number | undefined => {
    const values = new Set(cells.map((c) => numberOf(c.m.o, id, version)));
    const [v] = values;
    return values.size === 1 ? v : undefined;
  };
  for (const g of grids(blob)) {
    const taken = new Set(g.cells.map((c) => `${c.row}:${c.column}`));
    const holes = g.rows * g.columns - taken.size;
    if (holes <= 0 || holes > MAX_HOLES) continue;
    const byRow = new Map<number, Cell[]>(), byColumn = new Map<number, Cell[]>();
    for (const c of g.cells) {
      (byRow.get(c.row) ?? byRow.set(c.row, []).get(c.row)!).push(c);
      (byColumn.get(c.column) ?? byColumn.set(c.column, []).get(c.column)!).push(c);
    }
    const added: { within: BlobObject; props: LayoutProperty[] }[] = [];
    let sure = true;
    for (let row = 0; row < g.rows && sure; row++) {
      for (let column = 0; column < g.columns && sure; column++) {
        if (taken.has(`${row}:${column}`)) continue;
        const inRow = byRow.get(row)!, inColumn = byColumn.get(column)!; // a row and a column exist by one member at least
        const height = shared(inRow, HEIGHT), width = shared(inColumn, WIDTH);
        if (height === undefined || width === undefined) { sure = false; break; }
        const box = ([['Left', inColumn[0]!.left], ['Top', inRow[0]!.top], ['Width', width], ['Height', height]] as [string, number][]).filter(([, v]) => v !== 0);
        added.push({ within: inRow[0]!.m.within, props: [...box, ['GroupTable', g.id], ...slot(g, row, column)] });
      }
    }
    if (!sure) continue;
    for (const a of added) (out.get(a.within) ?? out.set(a.within, []).get(a.within)!).push(a.props);
  }
  return out;
}
