// Right-click menus of the designers (Access's shortcut menus): the pure model. `controlMenu` is the menu of a control (form
// Design view, report Design view, form Layout view), `areaMenu` that of an empty area of a section. Both give groups of
// NavMenuItem (the shared menu component renders them, as for the Navigation Pane and the document tabs): labels are
// `designMenu.*` (the `&` marks the access key); a submenu's leaves reuse the ribbon's labels. Every item acts through
// `MenuCtx.act` (the designer's reducer) or through the host view's `DesignMenuApi`; enabled states are computed from the
// selection as it will be once the clicked object is selected (the canvas builds the context after selecting it).
import { Anchor, ArrowDownAZ, ArrowDownZA, BetweenHorizontalEnd, Baseline, ClipboardPaste, Code2, Columns3, Copy, FilterX, Grid3x3, Layers, ListChecks, ListOrdered,
  ExternalLink, PaintBucket, PanelBottom, Paintbrush, Rows3, Ruler, Scissors, Settings2, Sigma, SlidersHorizontal, Sparkles, Table, TableColumnsSplit, TableRowsSplit, Wand2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { updateControl } from '../../shared/design/control-tree';
import type { ControlKind, DesignDoc } from '../../shared/design/model';
import { defaultFor, PROPERTY_CATALOG } from '../../shared/design/properties';
import type { NavMenuItem } from '../shell/nav-menu';
import type { ToolDef } from './Designer';
import { ARRANGE_MENUS, arrangeItemEnabled, selectedCount, subObjectOf } from './designer-commands';
import { pasteFormatAction, type ClipCommand } from './designer-clipboard';
import { documentKind, findControl, type DesignerAction, type DesignerState } from './designer-model';
import { currentValue, selectionSet, targetsFor } from './format-commands';
import { anchorAction, gridlinesAction, layoutAction, marginsAction, paddingAction, type FormHeader, type GridlinePreset, type LayoutCommand } from './layout-commands';
import { eventCode } from './event-code';

export type TotalFunction = 'Sum' | 'Avg' | 'CountRecords' | 'Count' | 'Max' | 'Min' | 'StDev' | 'Var';
const TOTALS: TotalFunction[] = ['Sum', 'Avg', 'CountRecords', 'Count', 'Max', 'Min', 'StDev', 'Var'];

/** What a toggle of the section menu does (header and footer pairs); `enabled` false: shown greyed (a form has no page header). */
export interface HeaderToggle { id: 'pageHF' | 'formHF' | 'reportHF'; on: boolean; enabled: boolean; action: DesignerAction; confirmKey?: string }

/** Report variant: the field a control is bound to, and the Group, Sort and Total operations on it. */
export interface ReportMenuApi {
  field(control: string): string | null;
  /** The Detail's bound text box whose total can be added (Totals needs one). */
  totalOk(control: string): boolean;
  groupOn(control: string): void;
  total(control: string, fn: TotalFunction): void;
  sortOn(control: string, dir: 'asc' | 'desc'): void;
}
/** Layout view of a form: the records are shown, so sort and filter by selection act on them. */
export interface RecordsMenuApi {
  /** The bound field of a control, its value in the current record (for the labels) and whether a filter is set on the field. */
  field(control: string): { field: string; value: string; filtered: boolean } | null;
  sort(field: string, dir: 'asc' | 'desc'): void;
  clearFilter(field: string): void;
  /** `by`: the current record's value, or a text asked from the user. */
  filter(field: string, op: 'equals' | 'notEquals' | 'contains' | 'notContains', by: 'current' | 'ask'): void;
}
/** What the host view adds: the actions that need its dialogs and panes. */
export interface DesignMenuApi {
  /** Create Event Code: binds the clicked object's default event to an event procedure and opens it. */
  eventCode?(at: { control: string } | { section: number } | { doc: true }): void;
  tabOrder?(): void;
  /** Subform / Subreport in New Window: opens the Source Object of the one selected subform control (its tab comes to the front when open). */
  subObject?(): void;
  conditions?(): void;
  showSheet(): void;
  report?: ReportMenuApi;
  records?: RecordsMenuApi;
}

export interface MenuCtx {
  state: DesignerState;
  /** The designer's own state before the right-click selected the object (a multi-selection the click is part of is kept). */
  kind: 'form' | 'report';
  readOnly: boolean;
  /** Layout view of a form (the records are shown). */
  layout: boolean;
  tools: ToolDef[];
  pasteable: boolean;
  conditionOk: boolean;
  formHeader?: FormHeader;
  api: DesignMenuApi;
  act(a: DesignerAction | null): void;
  clip(cmd: ClipCommand): void;
  /** Opens a colour palette at the menu: `prop` of the selected controls, or of the clicked section. */
  colors(prop: 'BackColor' | 'ForeColor' | 'AlternateBackColor'): void;
  /** A toggle of the view (Ruler, Grid) and its state. */
  view: { ruler: boolean; grid: boolean; toggle(which: 'ruler' | 'grid'): void };
  toggles: HeaderToggle[];
  confirmAct(a: DesignerAction, confirmKey?: string): void;
}

const dm = (k: string) => `designMenu.${k}`;
const item = (id: string, labelKey: string, o: Partial<NavMenuItem> = {}): NavMenuItem => ({ id, group: 'open', order: 0, labelKey, ...o });
const top = (id: string, o: Partial<NavMenuItem> = {}): NavMenuItem => item(id, dm(id), o);
const sub = (id: string, _parent: string, labelKey: string, o: Partial<NavMenuItem> = {}): NavMenuItem => item(id, labelKey, o);
/** A parent with a submenu is enabled when one of its leaves is. */
const parent = (id: string, leaves: NavMenuItem[], o: Partial<NavMenuItem> = {}): NavMenuItem =>
  top(id, { submenu: leaves, enabled: (c) => leaves.some((l) => l.heading || l.submenu?.some((x) => !x.enabled || x.enabled(c)) || !l.enabled || l.enabled(c)), ...o });

const names = (s: DesignerState): string[] => (s.selection.kind === 'controls' ? s.selection.names : []);

// ---- Change To: the kinds a control can become (Access allows each family among its members)
const FAMILIES: ControlKind[][] = [
  ['textBox', 'comboBox', 'listBox', 'checkBox', 'toggleButton', 'optionButton', 'label'],
  ['commandButton', 'image', 'label'],
];
export const changeTargets = (kind: ControlKind): ControlKind[] => {
  const fam = FAMILIES.find((f) => f.includes(kind));
  return fam ? fam.filter((k) => k !== kind) : [];
};
/** The kinds every selected control can become (their common targets). */
function commonTargets(doc: DesignDoc, sel: string[]): ControlKind[] {
  const lists = sel.map((n) => findControl(doc, n)?.control).map((c) => (c ? changeTargets(c.kind) : []));
  return lists.length ? lists[0]!.filter((k) => lists.every((l) => l.includes(k))) : [];
}
/** Change To, as Access: the control keeps its name, place, size, source and look (format, colours, font, border...), whatever the new kind can hold;
 *  a look that rested on the old kind's default (a label has no border, a text box has) is written out so it does not change; what the new kind
 *  cannot hold goes. Going to a label, a button or an image merges the attached label into the control (text box to label: its caption is the
 *  label's, else the source's name). One edit; `objectKind` decides the defaults (a report's text box is transparent). */
const MERGES: ControlKind[] = ['label', 'commandButton', 'image'];
export function replaceKind(doc: DesignDoc, name: string, kind: ControlKind, objectKind: 'form' | 'report' = 'form'): DesignDoc {
  return updateControl(doc, name, (c) => {
    if (c.kind === kind) return c;
    const holds = (d: (typeof PROPERTY_CATALOG)[number]) => d.appliesTo.includes(kind as never);
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(c.props)) { const ds = PROPERTY_CATALOG.filter((d) => d.name === k); if (!ds.length || ds.some(holds)) props[k] = v; }
    for (const d of PROPERTY_CATALOG) {   // a look that rested on the old kind's default
      if (!d.appliesTo.includes(c.kind as never) || !holds(d) || d.name in c.props || d.name in props) continue;
      const was = defaultFor(d, c.kind, objectKind);
      if (was !== undefined && was !== defaultFor(d, kind, objectKind)) props[d.name] = was;
    }
    const attached = c.children?.find((x) => x.kind === 'label');
    const merge = MERGES.includes(kind);
    if (kind === 'label' && props.Caption === undefined) {
      const text = typeof attached?.props.Caption === 'string' && attached.props.Caption ? attached.props.Caption : typeof c.props.ControlSource === 'string' ? c.props.ControlSource.replace(/^=/, '') : '';
      if (text) props.Caption = text;
    }
    const { children, ...rest } = c;
    const kept = merge ? children?.filter((x) => x.kind !== 'label') : children;
    return { ...rest, kind, props, ...(kept?.length ? { children: kept } : {}) };
  });
}

const GRID: GridlinePreset[] = ['both', 'vertical', 'horizontal', 'top', 'bottom', 'outline', 'none'];
const MARGINS = ['none', 'narrow', 'medium', 'wide'] as const;
const ANCHORS: [string, 'left' | 'right' | 'both', 'top' | 'bottom' | 'both'][] = [
  ['topLeft', 'left', 'top'], ['stretchDown', 'left', 'both'], ['bottomLeft', 'left', 'bottom'],
  ['stretchTop', 'both', 'top'], ['stretchAll', 'both', 'both'], ['stretchBottom', 'both', 'bottom'],
  ['topRight', 'right', 'top'], ['stretchDownRight', 'right', 'both'], ['bottomRight', 'right', 'bottom']];
export const EFFECTS = ['flat', 'raised', 'sunken', 'etched', 'shadowed', 'chiseled'] as const;
const SIZE_OPS = ['sizeToFit', 'sizeToTallest', 'sizeToShortest', 'sizeToWidest', 'sizeToNarrowest', 'sizeToGrid'] as const;

/** Whether `a` is an action the reducer can run (the layout and format helpers answer null when the command does not apply). */
const can = (a: DesignerAction | null) => a !== null;

/** The menu of a control. Groups are cut by separators, in Access's order (form Design, report Design, form Layout view). */
export function controlMenu(c: MenuCtx): NavMenuItem[][] {
  const { state, api } = c;
  const kind = documentKind(state);
  const sel = names(state);
  const ro = c.readOnly;
  const first = sel[0] ?? null;
  const layoutIs = (cmd: LayoutCommand) => () => can(layoutAction(state, cmd, c.formHeader));
  const doLayout = (cmd: LayoutCommand) => () => c.act(layoutAction(state, cmd, c.formHeader));

  const ev = first && api.eventCode ? eventCode(state.doc, kind, { control: first }) : null;
  const eventItems = [
    top('eventCode', { icon: Code2, enabled: () => !!ev && sel.length === 1 && (!ro || ev.set === null), run: () => api.eventCode?.({ control: first! }) }),
    top('builder', { icon: Wand2, enabled: () => false }),   // the Builder offered when one applies (a property builder): none yet, as Access's greyed item
    ...(!c.layout ? [top('replaceWith', {   // Layout view has it lower, as Access
      submenu: commonTargets(state.doc, sel).map((k) => sub(k, 'replaceWith', c.tools.find((t) => t.kind === k)?.labelKey ?? `designer.ctlPrefix.${k}`,
        { icon: c.tools.find((t) => t.kind === k)?.icon, run: () => c.act({ type: 'edit', apply: (d) => sel.reduce((x, n) => replaceKind(x, n, k, c.kind), d) }) })),
      enabled: () => !ro && commonTargets(state.doc, sel).length > 0 })] : []),
    ...((api.tabOrder || c.kind === 'report') && !c.layout ? [top('tabOrder', { icon: ListOrdered, enabled: () => !ro && !!api.tabOrder, run: () => api.tabOrder?.() })] : []),
  ];
  const bound = sel.some((n) => typeof findControl(state.doc, n)?.control.props.ControlSource === 'string' && findControl(state.doc, n)!.control.props.ControlSource !== '');
  const clipboard = [
    top('cut', { icon: Scissors, enabled: () => !ro && sel.length > 0 && !(c.layout && bound), run: () => c.clip('cut') }),
    top('copy', { icon: Copy, enabled: () => sel.length > 0, run: () => c.clip('copy') }),
    top('paste', { icon: ClipboardPaste, enabled: () => !ro && c.pasteable && !c.layout, run: () => c.clip('paste') }),
    top('pasteFormat', { icon: Paintbrush, enabled: () => !ro && can(pasteFormatAction(state.doc, c.kind, state.selection)), run: () => c.act(pasteFormatAction(state.doc, c.kind, state.selection)) }),   // the look of the last copy
  ];
  const layoutLeaves = (id: string, cmds: [string, LayoutCommand, string][]) => parent(id, cmds.map(([leaf, cmd, key]) =>
    sub(leaf, id, key, { enabled: () => !ro && layoutIs(cmd)(), run: doLayout(cmd) })));
  const layoutGroup = [
    layoutLeaves('insert', [['above', 'insertAbove', 'ribbon.cmd.insertAbove'], ['below', 'insertBelow', 'ribbon.cmd.insertBelow'],
      ['left', 'insertLeft', 'ribbon.cmd.insertLeft'], ['right', 'insertRight', 'ribbon.cmd.insertRight']]),
    layoutLeaves('mergeSplit', [['merge', 'merge', 'ribbon.cmd.merge'], ['splitV', 'splitVertically', 'ribbon.cmd.splitVertically'], ['splitH', 'splitHorizontally', 'ribbon.cmd.splitHorizontally']]),
    layoutLeaves('layout', [['stacked', 'stacked', 'ribbon.cmd.stacked'], ['tabular', 'tabular', 'ribbon.cmd.tabular'], ['remove', 'removeLayout', 'ribbon.cmd.removeLayout']]),
  ];
  const lines = [
    top('selectRow', { icon: Rows3, enabled: layoutIs('selectRow'), run: doLayout('selectRow') }),
    top('selectColumn', { icon: Columns3, enabled: layoutIs('selectColumn'), run: doLayout('selectColumn') }),
  ];
  // report: Group On, Total, sort
  const rep = c.kind === 'report' && api.report && first ? api.report : null;
  const reportGroup = rep ? [[
    top('groupOn', { icon: Layers, enabled: () => !ro && sel.length === 1 && rep.field(first!) !== null, run: () => rep.groupOn(first!) }),
    top('total', { icon: Sigma, enabled: () => !ro && sel.length === 1 && rep.totalOk(first!),
      submenu: TOTALS.map((fn) => sub(fn, 'total', `report.totals.${fn}`, { run: () => rep.total(first!, fn) })) }),
  ], [
    top('sortAsc', { icon: ArrowDownAZ, enabled: () => !ro && sel.length === 1 && rep.field(first!) !== null, run: () => rep.sortOn(first!, 'asc') }),
    top('sortDesc', { icon: ArrowDownZA, enabled: () => !ro && sel.length === 1 && rep.field(first!) !== null, run: () => rep.sortOn(first!, 'desc') }),
  ]] : [];
  // form Layout view: sort and filter by selection on the records
  const rec = c.layout && api.records && first && sel.length === 1 ? api.records.field(first) : null;
  const records = c.layout && api.records ? [[
    top('sortAZ', { icon: ArrowDownAZ, enabled: () => !!rec, run: () => api.records!.sort(rec!.field, 'asc') }),
    top('sortZA', { icon: ArrowDownZA, enabled: () => !!rec, run: () => api.records!.sort(rec!.field, 'desc') }),
  ], [
    top('clearFilter', { icon: FilterX, labelValues: { field: rec?.field ?? '' }, enabled: () => !!rec?.filtered, run: () => api.records!.clearFilter(rec!.field) }),
    top('textFilters', { enabled: () => !!rec, submenu: (['equals', 'notEquals', 'contains', 'notContains'] as const).map((op) =>
      sub(op, 'textFilters', dm(op), { labelValues: { value: '…' }, run: () => api.records!.filter(rec!.field, op, 'ask') })) }),
  ], (['equals', 'notEquals', 'contains', 'notContains'] as const).map((op) =>
    top(op, { labelValues: { value: rec?.value ?? '' }, enabled: () => !!rec, run: () => api.records!.filter(rec!.field, op, 'current') }))] : [];

  const isSub = !c.layout && sel.length === 1 && findControl(state.doc, first!)?.control.kind === 'subform';
  const subInLayout = c.layout && sel.length === 1 && findControl(state.doc, first!)?.control.kind === 'subform';   // Access greys Gridlines and the fill colour for it
  const n = selectedCount(state);
  const arrange = [
    parent('align', ARRANGE_MENUS.align.filter((op) => op !== 'toggleSnap').map((op) =>
      sub(op, 'align', `designer.arrange.${op}`, { enabled: () => !ro && arrangeItemEnabled(op, n), run: () => c.act({ type: 'arrange', op: op as never }) })), { enabled: () => !ro && n > 0 }),
    parent('size', SIZE_OPS.map((op) => sub(op, 'size', `designer.arrange.${op}`, { enabled: () => !ro && arrangeItemEnabled(op, n), run: () => c.act({ type: 'arrange', op }) })), { enabled: () => !ro && n > 0 }),
  ];
  const positionGroup = parent('position', [
    sub('margins', 'position', 'ribbon.cmd.controlMargins', { enabled: () => !ro && can(marginsAction(state, 'none')), submenu: MARGINS.map((k) =>
      item(k, `ribbon.layoutMenu.controlMargins.${k}`, { run: () => c.act(marginsAction(state, k)) })) }),
    sub('padding', 'position', 'ribbon.cmd.controlPadding', { enabled: () => !ro && can(paddingAction(state, 'none')), submenu: MARGINS.map((k) =>
      item(k, `ribbon.layoutMenu.controlPadding.${k}`, { run: () => c.act(paddingAction(state, k)) })) }),
    sub('front', 'position', 'ribbon.cmd.bringToFront', { sepBefore: true, enabled: () => !ro && n > 0, run: () => c.act({ type: 'arrange', op: 'bringToFront' }) }),
    sub('back', 'position', 'ribbon.cmd.sendToBack', { enabled: () => !ro && n > 0, run: () => c.act({ type: 'arrange', op: 'sendToBack' }) }),
  ], { enabled: () => !ro && n > 0 });
  const gridlines = parent('gridlines', GRID.map((k) => sub(k, 'gridlines', `ribbon.layoutMenu.layoutGridlines.${k}`, { enabled: () => !ro && can(gridlinesAction(state, k)), run: () => c.act(gridlinesAction(state, k)) })),
    { enabled: () => !ro && !isSub && can(gridlinesAction(state, 'both')) });
  const anchoring = parent('anchoring', ANCHORS.map(([k, h, v]) => sub(k, 'anchoring', `ribbon.layoutMenu.anchoring.${k}`, { enabled: () => !ro && can(anchorAction(state, h, v)), run: () => c.act(anchorAction(state, h, v)) })),
    { icon: Anchor, enabled: () => !ro && can(anchorAction(state, 'left', 'top')) });
  const rowOrColumn = (cmd: 'selectRow' | 'selectColumn') => () => {
    const a = layoutAction(state, cmd, c.formHeader);
    if (a) { c.act(a); c.act({ type: 'deleteSelection' }); }
  };
  const deletes = [
    top('delete', { icon: X, enabled: () => !ro && (sel.length > 0 || state.selection.kind === 'controls'), run: () => c.act({ type: 'deleteSelection' }) }),
    top('deleteRow', { icon: TableRowsSplit, enabled: () => !ro && layoutIs('selectRow')(), run: rowOrColumn('selectRow') }),
    top('deleteColumn', { icon: TableColumnsSplit, enabled: () => !ro && layoutIs('selectColumn')(), run: rowOrColumn('selectColumn') }),
  ];
  const colorOk = (p: string) => () => !ro && targetsFor(state.doc, state.selection, p).length > 0;
  const colors = [
    top('backColor', { icon: PaintBucket, chevron: true, enabled: () => !isSub && colorOk('BackColor')(), run: () => c.colors('BackColor') }),
    top('foreColor', { icon: Baseline, chevron: true, enabled: colorOk('ForeColor'), run: () => c.colors('ForeColor') }),
    top('specialEffect', { icon: Sparkles, enabled: colorOk('SpecialEffect'), submenu: EFFECTS.map((e) => sub(e, 'specialEffect', `propValue.SpecialEffect.${e}`, {
      toggle: false, checked: () => currentValue(state.doc, kind, state.selection, 'SpecialEffect') === e, run: () => c.act(selectionSet(state.doc, kind, state.selection, { SpecialEffect: e })) })) }),
    top('conditional', { icon: ListChecks, enabled: () => !ro && c.conditionOk, run: () => api.conditions?.() }),
  ];
  const props = [
    top(c.kind === 'form' ? 'formProps' : 'reportProps', { icon: Table, run: () => { c.act({ type: 'select', selection: { kind: 'doc' } }); api.showSheet(); } }),
    top('props', { icon: SlidersHorizontal, run: () => api.showSheet() }),
  ];
  // a subform or subreport control (Access's own menu): Anchoring leads the colours' group, no Conditional Formatting, then the new-window item
  const newWindow = top(c.kind === 'form' ? 'subformNewWindow' : 'subreportNewWindow', { icon: ExternalLink, enabled: () => subObjectOf(state) !== null, run: () => api.subObject?.() });
  const groups: (NavMenuItem[] | false)[] = c.layout
    ? [clipboard, layoutGroup, lines, ...reportGroup, ...records, [...deletes, top('replaceWith', {
        submenu: commonTargets(state.doc, sel).map((k) => sub(k, 'replaceWith', c.tools.find((t) => t.kind === k)?.labelKey ?? `designer.ctlPrefix.${k}`,
          { icon: c.tools.find((t) => t.kind === k)?.icon, run: () => c.act({ type: 'edit', apply: (d) => sel.reduce((x, nm) => replaceKind(x, nm, k, c.kind), d) }) })),
        enabled: () => !ro && commonTargets(state.doc, sel).length > 0 }), positionGroup, gridlines, ...(c.kind === 'form' ? [anchoring] : [])],
        ...(subInLayout && api.subObject ? [[newWindow]] : []), props]   // Layout view offers it too, as Access
    : isSub ? [eventItems, clipboard, layoutGroup, lines, ...reportGroup, [...arrange, positionGroup, gridlines, ...deletes],
      [...(c.kind === 'form' ? [anchoring] : []), ...colors.filter((x) => x.id !== 'conditional'), ...(api.subObject ? [newWindow] : [])], props]
    : [eventItems, clipboard, layoutGroup, lines, ...reportGroup, [...arrange, positionGroup, gridlines, ...deletes, ...(c.kind === 'form' ? [anchoring] : [])], colors, props];
  return groups.filter((g): g is NavMenuItem[] => !!g && g.length > 0);
}

/** The menu of an empty area of a section (the background): code, tab order, paste, section colours, ruler and grid, the header and
 *  footer pairs, then the object's properties and the section's. */
export function areaMenu(c: MenuCtx, section: number): NavMenuItem[][] {
  const { api, state } = c;
  const ro = c.readOnly;
  const s = state.doc.sections[section];
  const applies = (p: string) => !!s && PROPERTY_CATALOG.some((d) => d.name === p && d.appliesTo.includes(s.kind as never));
  const ev = s && api.eventCode ? eventCode(state.doc, c.kind, { section }) : null;
  const toggle = (t: HeaderToggle) => top(t.id, { icon: t.id === 'pageHF' ? PanelBottom : BetweenHorizontalEnd, toggle: true, checked: () => t.on,
    enabled: () => !ro && t.enabled, run: () => c.confirmAct(t.action, t.confirmKey) });
  return [
    [top('eventCode', { icon: Code2, enabled: () => !!ev && (!ro || ev.set === null), run: () => api.eventCode?.({ section }) }),
      ...(api.tabOrder || c.kind === 'report' ? [top('tabOrder', { icon: ListOrdered, enabled: () => !ro && !!api.tabOrder, run: () => api.tabOrder?.() })] : [])],
    [top('paste', { icon: ClipboardPaste, enabled: () => !ro && c.pasteable, run: () => c.clip('paste') })],
    [top('backColor', { icon: PaintBucket, chevron: true, enabled: () => !ro && applies('BackColor'), run: () => c.colors('BackColor') }),
      top('altBack', { icon: Table, chevron: true, enabled: () => !ro && applies('AlternateBackColor'), run: () => c.colors('AlternateBackColor') }),
      top('ruler', { icon: Ruler, toggle: true, checked: () => c.view.ruler, run: () => c.view.toggle('ruler') }),
      top('grid', { icon: Grid3x3, toggle: true, checked: () => c.view.grid, run: () => c.view.toggle('grid') })],
    c.toggles.map(toggle),
    [top(c.kind === 'form' ? 'formProps' : 'reportProps', { icon: Table, run: () => { c.act({ type: 'select', selection: { kind: 'doc' } }); api.showSheet(); } }),
      top('props', { icon: Settings2, run: () => { c.act({ type: 'select', selection: { kind: 'section', index: section } }); api.showSheet(); } })],
  ].filter((g) => g.length > 0);
}
