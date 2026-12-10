import { describe, expect, it } from 'vitest';
import type { DesignDoc } from '../../shared/design/model';
import type { NavMenuItem } from '../shell/nav-menu';
import { catalogs } from '../../shared/i18n/catalogs';
import { UI_LANGUAGES } from '../../shared/i18n';
import { designerReducer, initDesigner, type DesignerAction, type DesignerState } from './designer-model';
import { areaMenu, changeTargets, controlMenu, EFFECTS, replaceKind, type HeaderToggle, type MenuCtx } from './design-menu';
import { clipboardAction, pasteFormatAction } from './designer-clipboard';
import { eventCode } from './event-code';
import { layoutAction } from './layout-commands';
import { createLayout, membersOf } from '../../shared/design/layout-edit';
import { readLayouts } from '../../shared/design/layout';

const FORM_TOOLS = (['textBox', 'comboBox', 'listBox', 'checkBox', 'toggleButton', 'optionButton', 'label', 'commandButton', 'image'] as const).map((kind) => ({ kind, icon: undefined as never, labelKey: `designer.ctlPrefix.${kind}` }));
const doc = (): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props: {}, sections: [
  { kind: 'detail', height: 2000, props: {}, controls: [
    { kind: 'textBox', name: 'A', left: 100, top: 100, width: 1000, height: 300, props: { ControlSource: 'Name' } },
    { kind: 'textBox', name: 'B', left: 100, top: 500, width: 900, height: 300, props: {} },
    { kind: 'commandButton', name: 'Go', left: 100, top: 900, width: 900, height: 300, props: {} },
  ] }] });
const state = (names: string[]): DesignerState => designerReducer(initDesigner(doc(), 'form'), { type: 'select', selection: { kind: 'controls', names } });
const acts: DesignerAction[] = [];
const ctx = (s: DesignerState, o: Partial<MenuCtx> = {}): MenuCtx => ({
  state: s, kind: 'form', readOnly: false, layout: false, tools: FORM_TOOLS, pasteable: true, conditionOk: true,
  api: { showSheet: () => undefined, eventCode: () => undefined, tabOrder: () => undefined, conditions: () => undefined },
  act: (a) => { if (a) acts.push(a); }, clip: () => undefined, colors: () => undefined,
  view: { ruler: true, grid: false, toggle: () => undefined }, toggles: [], confirmAct: () => undefined, ...o,
});
const flat = (g: NavMenuItem[][]) => g.flat();
const byId = (g: NavMenuItem[][], id: string) => flat(g).find((x) => x.id === id)!;
const on = (x: NavMenuItem, c: MenuCtx) => !x.enabled || x.enabled(c);

describe('control menu (form Design view)', () => {
  it("has Access's items in order, grouped by separators", () => {
    const g = controlMenu(ctx(state(['A'])));
    expect(g.map((x) => x.map((i) => i.id))).toEqual([
      ['eventCode', 'builder', 'replaceWith', 'tabOrder'], ['cut', 'copy', 'paste', 'pasteFormat'], ['insert', 'mergeSplit', 'layout'], ['selectRow', 'selectColumn'],
      ['align', 'size', 'position', 'gridlines', 'delete', 'deleteRow', 'deleteColumn', 'anchoring'], ['backColor', 'foreColor', 'specialEffect', 'conditional'], ['formProps', 'props']]);
  });
  it('greys what does not apply: Builder, Paste Format, and the layout items outside a layout', () => {
    const c = ctx(state(['A']));
    const g = controlMenu(c);
    for (const id of ['builder', 'pasteFormat', 'selectRow', 'selectColumn', 'deleteRow', 'deleteColumn', 'insert', 'mergeSplit']) expect(on(byId(g, id), c), id).toBe(false);
    for (const id of ['eventCode', 'replaceWith', 'cut', 'copy', 'paste', 'delete', 'backColor', 'foreColor', 'specialEffect', 'props', 'formProps', 'tabOrder']) expect(on(byId(g, id), c), id).toBe(true);
    expect(on(byId(g, 'layout'), c)).toBe(true);   // Stacked and Tabular need a control
  });
  it('Paste Format takes the look of the last copy, in one undo step; Size has To Fit first, enabled on one control', () => {
    const d = doc();
    d.sections[0]!.controls[0]!.props = { ControlSource: 'Name', FontWeight: 'bold', ForeColor: '#ff0000' };
    let s = designerReducer(initDesigner(d, 'form'), { type: 'select', selection: { kind: 'controls', names: ['A'] } });
    expect(clipboardAction('copy', s, { target: 'form', kinds: ['textBox'], prefix: (k) => k })).toBeNull();
    s = designerReducer(s, { type: 'select', selection: { kind: 'controls', names: ['B', 'Go'] } });
    const c = ctx(s);
    const item = byId(controlMenu(c), 'pasteFormat');
    expect(on(item, c)).toBe(true);
    const a = pasteFormatAction(s.doc, 'form', s.selection)!;
    const after = designerReducer(s, a);
    const props = (n: string) => after.doc.sections[0]!.controls.find((x) => x.name === n)!.props;
    expect(props('B')).toMatchObject({ FontWeight: 'bold', ForeColor: '#ff0000' });
    expect(props('Go')).toMatchObject({ FontWeight: 'bold' });
    expect(designerReducer(after, { type: 'undo' }).doc).toEqual(s.doc);   // one step
    const size = byId(controlMenu(ctx(state(['A']))), 'size').submenu!;
    expect(size[0]!.id).toBe('sizeToFit');
    expect(on(size[0]!, ctx(state(['A'])))).toBe(true);
  });
  it('Align and Size need two controls (Align to Grid and Size to Grid one)', () => {
    const one = ctx(state(['A'])), two = ctx(state(['A', 'B']));
    const left = (c: MenuCtx) => byId(controlMenu(c), 'align').submenu!.find((x) => x.id === 'alignLeft')!;
    expect(on(left(one), one)).toBe(false);
    expect(on(left(two), two)).toBe(true);
    expect(on(byId(controlMenu(one), 'align').submenu!.find((x) => x.id === 'alignToGrid')!, one)).toBe(true);
    const run = left(two).run!;
    run({} as never);
    expect(acts.at(-1)).toEqual({ type: 'arrange', op: 'alignLeft' });
  });
  it('Change To lists the kinds of the family, not the current one; none for a kind without family', () => {
    const c = ctx(state(['A']));
    expect(byId(controlMenu(c), 'replaceWith').submenu!.map((x) => x.id)).toEqual(['comboBox', 'listBox', 'checkBox', 'toggleButton', 'optionButton', 'label']);
    expect(changeTargets('commandButton')).toEqual(['image', 'label']);
    expect(changeTargets('subform')).toEqual([]);
    const mixed = ctx(state(['A', 'Go']));
    expect(byId(controlMenu(mixed), 'replaceWith').submenu!.map((x) => x.id)).toEqual(['label']);
  });
  it('Special Effect has the six effects of Access and writes SpecialEffect on the selection', () => {
    const c = ctx(state(['A', 'B']));
    const leaves = byId(controlMenu(c), 'specialEffect').submenu!;
    expect(leaves.map((x) => x.id)).toEqual([...EFFECTS]);
    leaves.find((x) => x.id === 'sunken')!.run!({} as never);
    expect(acts.at(-1)).toMatchObject({ type: 'setProp', name: 'SpecialEffect', value: 'sunken' });
  });
  it('read-only: only Copy, Properties and the selection items stay enabled', () => {
    const c = ctx(state(['A']), { readOnly: true });
    const g = controlMenu(c);
    expect(flat(g).filter((x) => on(x, c)).map((x) => x.id).sort()).toEqual(['copy', 'formProps', 'props'].sort());
  });
  it('Conditional Formatting follows the control it applies to', () => {
    expect(on(byId(controlMenu(ctx(state(['A']), { conditionOk: false })), 'conditional'), ctx(state(['A']), { conditionOk: false }))).toBe(false);
  });
  it('the report variant has Tab Order (greyed: no tab order), Group On, Total, sort and Report Properties, and no Anchoring', () => {
    const c = ctx(state(['A']), { kind: 'report', api: { showSheet: () => undefined, report: { field: () => 'Name', totalOk: () => true, groupOn: () => undefined, total: () => undefined, sortOn: () => undefined } } });
    const g = controlMenu(c);
    expect(flat(g).map((x) => x.id)).toEqual(expect.arrayContaining(['tabOrder', 'groupOn', 'total', 'sortAsc', 'sortDesc', 'reportProps']));
    expect(flat(g).some((x) => x.id === 'anchoring' || x.id === 'formProps')).toBe(false);
    expect(on(byId(g, 'tabOrder'), c)).toBe(false);
    expect(on(byId(g, 'groupOn'), c)).toBe(true);
    expect(byId(g, 'total').submenu!.map((x) => x.id)).toEqual(['Sum', 'Avg', 'CountRecords', 'Count', 'Max', 'Min', 'StDev', 'Var']);
  });
  it('the Layout view variant has the sort and filter items on the records, Cut off on a bound control', () => {
    const records = { field: () => ({ field: 'Name', value: 'Chai', filtered: false }), sort: () => undefined, clearFilter: () => undefined, filter: () => undefined };
    const c = ctx(state(['A']), { layout: true, extraDetailRows: true as never, api: { showSheet: () => undefined, records } });
    const g = controlMenu(c);
    expect(g.map((x) => x.map((i) => i.id))).toEqual([
      ['cut', 'copy', 'paste', 'pasteFormat'], ['insert', 'mergeSplit', 'layout'], ['selectRow', 'selectColumn'], ['sortAZ', 'sortZA'], ['clearFilter', 'textFilters'],
      ['equals', 'notEquals', 'contains', 'notContains'], ['delete', 'deleteRow', 'deleteColumn', 'replaceWith', 'position', 'gridlines', 'anchoring'], ['formProps', 'props']]);
    expect(on(byId(g, 'cut'), c)).toBe(false);
    expect(on(byId(g, 'clearFilter'), c)).toBe(false);
    expect(byId(g, 'equals').labelValues).toEqual({ value: 'Chai' });
  });
});

describe('report Layout view', () => {
  it('has Group On, Total and the sorts with the layout items and the report properties, and no Anchoring', () => {
    const c = ctx(state(['A']), { kind: 'report', layout: true, api: { showSheet: () => undefined, report: { field: () => 'Name', totalOk: () => true, groupOn: () => undefined, total: () => undefined, sortOn: () => undefined } } });
    expect(controlMenu(c).map((x) => x.map((i) => i.id))).toEqual([
      ['cut', 'copy', 'paste', 'pasteFormat'], ['insert', 'mergeSplit', 'layout'], ['selectRow', 'selectColumn'], ['groupOn', 'total'], ['sortAsc', 'sortDesc'],
      ['delete', 'deleteRow', 'deleteColumn', 'replaceWith', 'position', 'gridlines'], ['reportProps', 'props']]);
  });
});

describe('background menu', () => {
  const toggles: HeaderToggle[] = [{ id: 'pageHF', on: false, enabled: false, action: { type: 'undo' } }, { id: 'formHF', on: true, enabled: true, action: { type: 'undo' } }];
  it("has Access's items and the toggles show their state", () => {
    const c = ctx(designerReducer(state(['A']), { type: 'select', selection: { kind: 'section', index: 0 } }), { toggles });
    const g = areaMenu(c, 0);
    expect(g.map((x) => x.map((i) => i.id))).toEqual([['eventCode', 'tabOrder'], ['paste'], ['backColor', 'altBack', 'ruler', 'grid'], ['pageHF', 'formHF'], ['formProps', 'props']]);
    expect(byId(g, 'ruler').checked!(c)).toBe(true);
    expect(byId(g, 'grid').checked!(c)).toBe(false);
    expect(byId(g, 'formHF').checked!(c)).toBe(true);
    expect(on(byId(g, 'pageHF'), c)).toBe(false);
    expect(on(byId(g, 'altBack'), c)).toBe(true);   // the Detail takes an alternate colour
  });
});

describe('Change To', () => {
  const one = (d: DesignDoc, k: Parameters<typeof replaceKind>[2], name = 'A', objectKind: 'form' | 'report' = 'form') => replaceKind(d, name, k, objectKind).sections[0]!.controls.find((c) => c.name === name)!;
  it('keeps the name, place, size, source and look and drops what the new kind cannot hold', () => {
    const d = doc(); d.sections[0]!.controls[0]!.props.Format = 'Standard'; d.sections[0]!.controls[0]!.props.ForeColor = '#ff0000';
    const c = one(d, 'comboBox');
    expect([c.kind, c.name, c.left, c.width, c.props.ControlSource, c.props.Format, c.props.ForeColor]).toEqual(['comboBox', 'A', 100, 1000, 'Name', 'Standard', '#ff0000']);
    const l = one(d, 'label');
    expect([l.props.ControlSource, l.props.Format, l.props.ForeColor, l.props.Caption]).toEqual([undefined, undefined, '#ff0000', 'Name']);   // no attached label: the source's name
  });
  it("writes out a look that rested on the old kind's default (a label has no border, a text box has one)", () => {
    const d = doc(); d.sections[0]!.controls.push({ kind: 'label', name: 'L', left: 0, top: 0, width: 500, height: 200, props: { Caption: 'x' } });
    const t = one(d, 'textBox', 'L');
    expect(t.props.BorderStyle).toBe('transparent');   // the label looked borderless: it still does
    expect(t.props.Caption).toBeUndefined();
    expect(one(d, 'textBox', 'L', 'report').props.BorderStyle).toBeUndefined();   // the report's text box is borderless anyway
  });
  it('a text box with an attached label becomes a label: the attached label merges into it (its caption)', () => {
    const d = doc(); d.sections[0]!.controls[0]!.children = [{ kind: 'label', name: 'EtA', left: 0, top: 100, width: 80, height: 300, props: { Caption: 'Nom :' } }];
    const l = one(d, 'label');
    expect(l.children).toBeUndefined();
    expect(l.props.Caption).toBe('Nom :');
    expect(one(d, 'comboBox').children).toHaveLength(1);   // a combo box keeps its label
  });
});

describe('deleting a row or a column of a layout', () => {
  it('removes the row from the layout with its controls: no dangling members, no empty line left', () => {
    const lab = (i: number, top: number): ControlDef => ({ kind: 'textBox', name: `T${i}`, left: 1500, top, width: 2000, height: 300, props: {},
      children: [{ kind: 'label', name: `E${i}`, left: 100, top, width: 1000, height: 300, props: { Caption: 'x' } }] });
    const d0: DesignDoc = { formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 3000, props: {}, controls: [lab(1, 200), lab(2, 700), lab(3, 1200)] }] };
    const d = createLayout(d0, membersOf(d0, ['T1', 'T2', 'T3']), 'stacked', { headerSection: 'formHeader' });
    let s = designerReducer(initDesigner(d, 'form'), { type: 'select', selection: { kind: 'controls', names: ['T2'] } });
    expect(readLayouts(s.doc)[0]!.rows).toHaveLength(3);
    s = designerReducer(s, layoutAction(s, 'selectRow')!);
    s = designerReducer(s, { type: 'deleteSelection' });
    const l = readLayouts(s.doc)[0]!;
    expect(l.rows).toHaveLength(2);
    expect(l.cells.every((c) => c.control === null || ['T1', 'T3', 'E1', 'E3'].includes(c.control))).toBe(true);
    expect(s.doc.sections[0]!.controls.map((c) => c.name)).toEqual(['T1', 'T3', 'E1', 'E3']);
    expect(s.past).toHaveLength(1);
  });
});

describe('Create Event Code', () => {
  it('binds the default event of the control to an event procedure; a bound event is left alone', () => {
    const e = eventCode(doc(), 'form', { control: 'Go' })!;
    expect(e).toMatchObject({ event: 'OnClick', proc: 'Go_Click', binding: { kind: 'none' }, set: { type: 'setProp', name: 'OnClick', value: '[Event Procedure]' } });
    const bound = doc(); bound.sections[0]!.controls[2]!.props.OnClick = '[Event Procedure]';
    expect(eventCode(bound, 'form', { control: 'Go' })).toMatchObject({ binding: { kind: 'procedure' }, set: null });
    expect(eventCode(doc(), 'form', { doc: true })).toMatchObject({ event: 'OnLoad', proc: 'Form_Load' });
  });
  it('a report control has no event: nothing is bound behind the user\'s back; its section has', () => {
    expect(eventCode(doc(), 'report', { control: 'A' })).toBeNull();
    expect(eventCode(doc(), 'report', { section: 0 })).toMatchObject({ target: { kind: 'section', index: 0 }, event: 'OnFormat' });
  });
  it('a bound event reports what is bound (a call, a macro) and is not rebound', () => {
    const d = doc(); d.sections[0]!.controls[2]!.props.OnClick = '=Hello()';
    expect(eventCode(d, 'form', { control: 'Go' })).toMatchObject({ binding: { kind: 'python', name: 'Hello' }, set: null });
    d.sections[0]!.controls[2]!.props.OnClick = 'MacroA';
    expect(eventCode(d, 'form', { control: 'Go' })).toMatchObject({ binding: { kind: 'macro', name: 'MacroA' }, set: null });
  });
});

describe('labels', () => {
  const KEYS = Object.keys((catalogs.en as unknown as { designMenu: Record<string, string> }).designMenu);
  it.each(UI_LANGUAGES)('%s: every label is there, with at most one access key, and the same placeholders as English', (l) => {
    const m = (catalogs[l] as unknown as { designMenu: Record<string, string> }).designMenu;
    const en = (catalogs.en as unknown as { designMenu: Record<string, string> }).designMenu;
    for (const k of KEYS) {
      expect(m[k], `${l} ${k}`).toBeTruthy();
      expect([...m[k]!.matchAll(/&./g)].length, `${l} ${k}`).toBeLessThanOrEqual(1);
      expect([...(m[k]!.match(/\{\{\w+\}\}/g) ?? [])].sort(), `${l} ${k}`).toEqual([...(en[k]!.match(/\{\{\w+\}\}/g) ?? [])].sort());
    }
  });
  it('French follows the owner capture: the access keys of Access', () => {
    const fr = (catalogs.fr as unknown as { designMenu: Record<string, string> }).designMenu;
    expect(fr.eventCode).toBe('&Créer code événement...');
    expect(fr.tabOrder).toBe('O&rdre de tabulation...');
    expect(fr.selectRow).toBe('Sélectionner la &ligne entière');
    expect(fr.reportProps).toBe('Propriétés de l’&état');
    expect(fr.ruler).toBe('Rè&gle');
  });
});

describe('control menu of a subform or subreport control (Access: its own grouping, and the new-window item)', () => {
  const withSub = (source: string, kind: 'form' | 'report' = 'form'): MenuCtx => {
    const d = doc();
    d.sections[0]!.controls.push({ kind: 'subform', name: 'Sub', left: 100, top: 1300, width: 3000, height: 600, props: { SourceObject: source } });
    const s = designerReducer(initDesigner(d, kind), { type: 'select', selection: { kind: 'controls', names: ['Sub'] } });
    return ctx(s, { kind, api: { showSheet: () => undefined, eventCode: () => undefined, tabOrder: () => undefined, subObject: () => { opened.push(source); } } });
  };
  const opened: string[] = [];
  it('anchoring leads the colours, no Conditional Formatting, Subform in New Window before the properties', () => {
    expect(controlMenu(withSub('Orders')).map((g) => g.map((i) => i.id))).toEqual([
      ['eventCode', 'builder', 'replaceWith', 'tabOrder'], ['cut', 'copy', 'paste', 'pasteFormat'], ['insert', 'mergeSplit', 'layout'], ['selectRow', 'selectColumn'],
      ['align', 'size', 'position', 'gridlines', 'delete', 'deleteRow', 'deleteColumn'], ['anchoring', 'backColor', 'foreColor', 'specialEffect', 'subformNewWindow'], ['formProps', 'props']]);
  });
  it('greys what Access greys for it: Gridlines and the fill colour, Insert, Merge/Split, the row and column items', () => {
    const c = withSub('Orders');
    const g = controlMenu(c);
    for (const id of ['gridlines', 'backColor', 'insert', 'mergeSplit', 'selectRow', 'selectColumn', 'deleteRow', 'deleteColumn', 'replaceWith']) expect(on(byId(g, id), c), id).toBe(false);
    for (const id of ['align', 'size', 'position', 'delete', 'anchoring', 'specialEffect', 'formProps', 'props', 'tabOrder', 'cut', 'copy']) expect(on(byId(g, id), c), id).toBe(true);
  });
  it('a subreport (report) has no anchoring and says Subreport', () => {
    const g = controlMenu(withSub('Lines', 'report'));
    expect(g.flat().map((i) => i.id)).toContain('subreportNewWindow');
    expect(g.flat().map((i) => i.id)).not.toContain('anchoring');
  });
  it('the item is enabled with a Source Object, opens it, and is greyed without one; a plain control has none', () => {
    const c = withSub('Orders');
    const item = byId(controlMenu(c), 'subformNewWindow');
    expect(on(item, c)).toBe(true);
    item.run!({} as never);
    expect(opened.at(-1)).toBe('Orders');
    const none = withSub('');
    expect(on(byId(controlMenu(none), 'subformNewWindow'), none)).toBe(false);
    expect(flat(controlMenu(ctx(state(['A'])))).map((i) => i.id)).not.toContain('subformNewWindow');
  });
  it('Layout view offers it too, before the properties (owner 2026-12-09, as Access)', () => {
    const c = withSub('Orders'); const l = { ...c, layout: true };
    const g = controlMenu(l);
    expect(g.flat().map((i) => i.id)).toContain('subformNewWindow');
    byId(g, 'subformNewWindow').run!({} as never);
    expect(opened.at(-1)).toBe('Orders');
    expect(flat(controlMenu({ ...ctx(state(['A'])), layout: true })).map((i) => i.id)).not.toContain('subformNewWindow');
  });
  it('is labelled with an access key in the 11 languages', () => {
    for (const l of UI_LANGUAGES) {
      const dm = (catalogs[l] as unknown as { designMenu: Record<string, string> }).designMenu;
      for (const k of ['subformNewWindow', 'subreportNewWindow']) expect(dm[k], `${l} ${k}`).toMatch(/&./);
    }
  });
});
