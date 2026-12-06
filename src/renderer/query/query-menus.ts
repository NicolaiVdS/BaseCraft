// Shortcut menus of Query Design, as Access has them. Measured on Access (fr) through its CommandBars, hidden: « Query DesignFieldList »
// (Open, Design View, Fit to Contents, Remove Table | Properties), « Query Design Join » (Join Properties, Delete), « Query » (the upper
// pane: SQL View, Datasheet View | Show Table, Parameters | Query Type, SQL Specific | Relationships | Properties | Close) and
// « Query DesignGrid » (Totals, Table Names | Cut, Copy, Paste | Build, Zoom | Properties). The models are pure: QueryDesignView
// turns them into a NavMenu and runs each item (mostly as the ribbon command of the same name).
import { Braces, ClipboardPaste, Code, Copy, Heading, Network, PanelRight, PencilRuler, Scissors, Sheet, Sigma, SquarePlus, Table2, Trash2, Wand, X, Link2, Maximize2, ZoomIn } from 'lucide-react';
import type { QbeKind } from '../../shared/query/qbe';
import type { CommandId } from '../shell/ribbon-model';
import type { NavMenuItem } from '../shell/nav-menu';
import { HEAD, PAD } from '../relations/relations-layout';

export type QdMenu = 'list' | 'join' | 'pane' | 'grid';
/** What decides an item's state. `cmd`: the ribbon command is available now; `cell`: the right-clicked grid cell is a text box. */
export interface QdMenuState { readOnly: boolean; builder: boolean; kind: QbeKind; totals: boolean; tableRow: boolean; cmd(id: CommandId): boolean; cell: boolean; busy: boolean }

export const QUERY_TYPE_COMMANDS: [string, CommandId, QbeKind][] = [
  ['sel', 'selectQuery', 'select'], ['mk', 'makeTableQuery', 'makeTable'], ['app', 'appendQuery', 'append'], ['upd', 'updateQuery', 'update'],
  ['ct', 'crosstabQuery', 'crosstab'], ['del', 'deleteQuery', 'delete'],
];

/** The menu's groups of items, in Access's order; each id is the end of its label key `query.ctx.<id>`. */
export function qdMenuGroups(menu: QdMenu, s: QdMenuState): NavMenuItem[][] {
  let order = 0;
  const it = (id: string, o: Partial<NavMenuItem> & { on?: boolean } = {}): NavMenuItem => {
    const { on = true, ...rest } = o;
    return { id, group: 'open', order: order++, labelKey: `query.ctx.${id}`, enabled: () => on, ...rest };
  };
  const props = it('props', { icon: PanelRight });
  switch (menu) {
    case 'list': return [
      [it('open', { icon: Sheet, on: !s.builder }), it('design', { icon: PencilRuler, on: !s.builder }), it('fit', { icon: Maximize2 }), it('remove', { on: !s.readOnly })],
      [props],
    ];
    case 'join': return [[it('joinProps', { icon: Link2, on: !s.readOnly }), it('joinDel', { icon: Trash2, on: !s.readOnly })]];
    case 'pane': return [
      [it('sql', { icon: Code, on: s.cmd('viewSql') }), it('sheet', { icon: Sheet, on: s.cmd('viewDatasheet') })],
      [it('showTable', { icon: SquarePlus, on: s.cmd('addTables') }), it('params', { icon: Braces, on: s.cmd('parameters') })],
      [
        it('qtype', { icon: Table2, submenu: QUERY_TYPE_COMMANDS.map(([id, c, k]) => it(id, { on: s.cmd(c), checked: () => s.kind === k })) }),
        // Data Definition is not supported (no DDL): shown, off
        it('spec', { submenu: [it('uni', { on: s.cmd('unionQuery') }), it('pt', { on: s.cmd('passThroughQuery') }), it('dd', { on: false })] }),
      ],
      [it('rel', { icon: Network, on: !s.builder })],
      [props],
      [it('close', { icon: X })],
    ];
    case 'grid': return [
      [it('totals', { icon: Sigma, on: s.cmd('queryTotals'), toggle: true, checked: () => s.totals }), it('names', { icon: Heading, on: s.cmd('tableNames'), toggle: true, checked: () => s.tableRow })],
      [it('cut', { icon: Scissors, on: !s.readOnly && s.cell }), it('copy', { icon: Copy, on: s.cell }), it('paste', { icon: ClipboardPaste, on: !s.readOnly && s.cell })],
      [it('build', { icon: Wand, on: s.cmd('builder') }), it('zoom', { icon: ZoomIn, on: s.cell && !s.busy })],
      [props],
    ];
  }
}

/** Size of a field list fitted to its contents: wide enough for its longest name (or its title), tall enough for every field (capped). */
export const FIT_MAX_ROWS = 16, FIT_MIN_W = 110, CHAR_W = 7.5;
export function fitSize(title: string, names: string[], row: number): { w: number; h: number } {
  const longest = Math.max(0, ...names.map((n) => n.length));
  const w = Math.max(FIT_MIN_W, Math.ceil(longest * CHAR_W + 52), Math.ceil(title.length * CHAR_W + 76));   // key mark and scroll bar / icon and remove button
  return { w, h: 2 + HEAD + 2 * PAD + Math.min(names.length + 1, FIT_MAX_ROWS) * row };   // + the « * » row
}
