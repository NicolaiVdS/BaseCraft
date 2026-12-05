// Layouts saved by Access 2007: trees built by hand (no Access file needed).
import { describe, expect, it } from 'vitest';
import type { BlobObject, BlobRecord, DesignBlob } from './access-design-blobs';
import { layoutCells, layoutProperties } from './access-blob-layouts';

const LONG = 4;
const rec = (id: number, value: number, size = 2): BlobRecord => {
  const data = Buffer.alloc(size);
  if (size === 1) data.writeUInt8(value & 0xff, 0); else if (size === 2) data.writeInt16LE(value, 0); else data.writeInt32LE(value, 0);
  return { id, type: LONG, data };
};
// A member of a layout: library ids as the numbering of generation 20 stores them (596..600 are stored one less).
const member = (o: { group: number; left: number; top?: number; key?: 448 | 449 | null; extra?: BlobRecord[] }): BlobObject => ({
  cls: 109,
  recs: [rec(54, o.left), ...(o.top === undefined ? [] : [rec(141, o.top)]), ...(o.key === null ? [] : [rec(o.key ?? 449, 7)]), rec(450, o.group), ...(o.extra ?? [])],
  kids: [],
});
const section = (cls: number, kids: BlobObject[]): BlobObject => ({ cls, recs: [], kids });
const blob = (sections: BlobObject[], version = 20): DesignBlob => ({ version, header: { version: 20, required: 20 }, root: { cls: 150, recs: [], kids: sections } });
const props = (m: Map<BlobObject, [string, number | string][]>, o: BlobObject): Record<string, number | string> => Object.fromEntries(m.get(o) ?? []);

describe('layoutProperties', () => {
  it('stacked layout: a label and a control per row, rows by Top, columns by Left', () => {
    const l1 = member({ group: 4, left: 420, top: 840 }), c1 = member({ group: 4, left: 2085, top: 840 });
    const l2 = member({ group: 4, left: 420, top: 1921 }), c2 = member({ group: 4, left: 2085, top: 1921 });
    const l3 = member({ group: 4, left: 420, top: 1546 }), c3 = member({ group: 4, left: 2085, top: 1546 });
    const out = layoutProperties(blob([section(152, [c2, l2, c1, l1, c3, l3])]));
    expect(props(out, l1)).toEqual({ LayoutGroup: 1 }); // first row, first column: the text leaves out the 0s
    expect(props(out, c1)).toEqual({ LayoutGroup: 1, ColumnStart: 1, ColumnEnd: 1 });
    expect(props(out, l3)).toEqual({ LayoutGroup: 1, RowStart: 1, RowEnd: 1 });
    expect(props(out, c2)).toEqual({ LayoutGroup: 1, RowStart: 2, RowEnd: 2, ColumnStart: 1, ColumnEnd: 1 });
  });

  it('tabular layout over two sections: the row follows the section, then Top; the column follows Left, not the stored key', () => {
    const head = [member({ group: 3, left: 5000, top: 30, key: 448 }), member({ group: 3, left: 100, top: 30, key: 448 })];
    const body = [member({ group: 3, left: 100, top: 0, key: 448 }), member({ group: 3, left: 5000, top: 0, key: 448 })];
    const out = layoutProperties(blob([section(153, head), section(152, body)]));
    expect(props(out, head[1]!)).toEqual({ LayoutGroup: 1 });
    expect(props(out, head[0]!)).toEqual({ LayoutGroup: 1, ColumnStart: 1, ColumnEnd: 1 });
    expect(props(out, body[0]!)).toEqual({ LayoutGroup: 1, RowStart: 1, RowEnd: 1 });
    expect(props(out, body[1]!)).toEqual({ LayoutGroup: 1, RowStart: 1, RowEnd: 1, ColumnStart: 1, ColumnEnd: 1 });
  });

  it('LayoutGroup is the rank of the GroupTable id among the object\'s layouts', () => {
    const a = member({ group: 9, left: 0, top: 0 }), b = member({ group: 2, left: 0, top: 100 }), c = member({ group: 5, left: 0, top: 200 });
    const out = layoutProperties(blob([section(152, [a, b, c])]));
    expect([a, b, c].map((o) => props(out, o).LayoutGroup)).toEqual([3, 1, 2]);
  });

  it('a member alone is a layout of one cell', () => {
    const a = member({ group: 1, left: 300, top: 40 });
    expect(props(layoutProperties(blob([section(152, [a])])), a)).toEqual({ LayoutGroup: 1 });
  });

  it('leaves a 2010 layout (positions stored) and a group without 448 / 449 untouched', () => {
    const stored = member({ group: 1, left: 0, top: 0, key: null, extra: [rec(595, 1), rec(599, 1)] }); // generation 20: 596 and 600 stored one less
    const bare = member({ group: 2, left: 0, top: 0, key: null });
    const out = layoutProperties(blob([section(152, [stored, bare])]));
    expect(out.size).toBe(0);
  });

  it('returns nothing when a layout of the object stores its own LayoutGroup (the numbering would be wrong)', () => {
    const old = member({ group: 1, left: 0, top: 0 });
    const modern = member({ group: 2, left: 0, top: 0, key: null, extra: [rec(599, 1)] });
    expect(layoutProperties(blob([section(152, [old, modern])])).size).toBe(0);
  });

  it('does not use the shifted ids of a generation 21 blob for the old ones', () => {
    // generation 21: 599 is ColumnEnd (stored as is), so the group is a 2010 one
    const m = member({ group: 1, left: 0, top: 0, extra: [rec(599, 0)] });
    expect(layoutProperties(blob([section(152, [m])], 21)).size).toBe(0);
  });

  it('bad values: no position, a negative id, a member outside any section, 1-byte and 4-byte numbers', () => {
    const noLeft: BlobObject = { cls: 109, recs: [rec(449, 1), rec(450, 3)], kids: [] };
    const negative = member({ group: -4, left: 0 });
    const outside = member({ group: 6, left: 0, top: 0 });
    const odd: BlobObject = { cls: 109, recs: [rec(54, 10, 4), rec(141, 5, 1), rec(449, 1), rec(450, 8, 4)], kids: [] };
    const out = layoutProperties(blob([section(152, [noLeft, negative, odd])]));
    expect(out.has(noLeft)).toBe(false);
    expect(out.has(negative)).toBe(false);
    expect(props(out, odd)).toEqual({ LayoutGroup: 2 }); // the skipped layout (id 3) still counts in the ranking
    const orphan: DesignBlob = { version: 20, header: { version: 20, required: 20 }, root: { cls: 150, recs: [], kids: [outside] } };
    expect(layoutProperties(orphan).size).toBe(0);
  });

  it('more members than a design can hold: nothing is worked out (not ranks from a part of them)', () => {
    const many = Array.from({ length: 20_001 }, (_, i) => member({ group: 1, left: i, top: 0 }));
    expect(layoutProperties(blob([section(152, many)])).size).toBe(0);
    expect(layoutProperties(blob([section(152, many.slice(0, 500))])).size).toBe(500);
  });
});

describe('layoutCells', () => {
  const sized = (o: { group: number; left: number; top: number; width: number; height: number; key?: 448 | 449 }): BlobObject =>
    member({ ...o, extra: [rec(150, o.width), rec(44, o.height)] });
  it('a hole in the grid gets an empty cell in the section of its row, with the size of its row and of its column', () => {
    // tabular: two labels in the header, one control under the second in the detail: the place under the first is empty
    const head = [sized({ group: 3, left: 100, top: 30, width: 900, height: 250, key: 448 }), sized({ group: 3, left: 5000, top: 30, width: 1200, height: 250, key: 448 })];
    const body = [sized({ group: 3, left: 5000, top: 0, width: 1200, height: 300, key: 448 })];
    const header = section(153, head), detail = section(152, body);
    const cells = layoutCells(blob([header, detail]));
    expect([...cells.keys()]).toEqual([detail]);
    expect(cells.get(detail)).toEqual([[['Left', 100], ['Width', 900], ['Height', 300], ['GroupTable', 3], ['LayoutGroup', 1], ['RowStart', 1], ['RowEnd', 1]]]);
  });
  it('a full grid, a later layout and a layout that is not sure get none', () => {
    const full = [sized({ group: 1, left: 0, top: 0, width: 500, height: 200 }), sized({ group: 1, left: 600, top: 0, width: 500, height: 200 })];
    expect(layoutCells(blob([section(152, full)])).size).toBe(0);
    // the column of the hole holds two widths: no cell for that layout (the import then leaves the layout out)
    const uneven = [sized({ group: 2, left: 0, top: 0, width: 500, height: 200 }), sized({ group: 2, left: 0, top: 300, width: 700, height: 200 }),
      sized({ group: 2, left: 900, top: 0, width: 400, height: 200 }), sized({ group: 2, left: 900, top: 300, width: 400, height: 200 }),
      sized({ group: 2, left: 900, top: 600, width: 400, height: 200 })];
    expect(layoutCells(blob([section(152, uneven)])).size).toBe(0);
    const later = member({ group: 4, left: 0, top: 0, key: null, extra: [rec(595, 1), rec(599, 1)] });
    expect(layoutCells(blob([section(152, [later])])).size).toBe(0);
  });
  it('stacked: a row whose label is missing gets an empty cell at the place of the label', () => {
    const rows = [sized({ group: 7, left: 300, top: 100, width: 1500, height: 300 }), sized({ group: 7, left: 2000, top: 100, width: 3000, height: 300 }),
      sized({ group: 7, left: 2000, top: 500, width: 3000, height: 350 })];
    const detail = section(152, rows);
    expect(layoutCells(blob([detail])).get(detail)).toEqual([[['Left', 300], ['Top', 500], ['Width', 1500], ['Height', 350], ['GroupTable', 7], ['LayoutGroup', 1], ['RowStart', 1], ['RowEnd', 1]]]);
  });
  it('two layouts with a hole in one section: their cells in the order of the first member of each layout', () => {
    const a = [sized({ group: 1, left: 0, top: 0, width: 500, height: 200 }), sized({ group: 1, left: 600, top: 0, width: 500, height: 200 }), sized({ group: 1, left: 600, top: 300, width: 500, height: 200 })];
    const b = [sized({ group: 2, left: 5000, top: 0, width: 400, height: 200 }), sized({ group: 2, left: 5600, top: 0, width: 400, height: 200 }), sized({ group: 2, left: 5000, top: 300, width: 400, height: 200 })];
    const detail = section(152, [...b, ...a]);
    expect(layoutCells(blob([detail])).get(detail)!.map((cell) => Object.fromEntries(cell).GroupTable)).toEqual([2, 1]);
  });
});
