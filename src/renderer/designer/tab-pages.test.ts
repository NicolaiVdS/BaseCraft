import { describe, expect, it } from 'vitest';
import type { ControlDef, DesignDoc } from '../../shared/design/model';
import { designerReducer, findControl, initDesigner, type DesignerAction } from './designer-model';
import { clipboardAction } from './designer-clipboard';
import { objectText } from './format-boxes';
import { conditionTargets } from './ConditionsDialog';
import { pageDelete, pageInsert, pageMove, pageName, pageRename, shownControls } from './tab-pages';

const ctl = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown> = {}, children?: ControlDef[]): ControlDef =>
  ({ kind, name, left, top, width: 1000, height: 340, props, ...(children ? { children } : {}) });
const doc = (): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 6000, props: {}, controls: [
  { ...ctl('tabControl', 'Tabs', 500, 500, { Pages: ['A', 'B', 'C'] }, [ctl('textBox', 'OnA', 600, 1000), ctl('textBox', 'OnB', 600, 1000, { PageIndex: 1 }), ctl('textBox', 'OnC', 600, 1000, { PageIndex: 2 })]), width: 4000, height: 3000 },
] }] });
const run = (s = initDesigner(doc()), ...a: DesignerAction[]) => a.reduce(designerReducer, s);
const pageOfCtl = (d: DesignDoc, n: string) => findControl(d, n)!.control.props.PageIndex ?? 0;

describe('tab control pages while designing', () => {
  it('draws only the controls of the shown page', () => {
    const names = (s: ReturnType<typeof run>) => shownControls(s.doc.sections[0].controls, s.pages).map((c) => c.name);
    expect(names(run())).toEqual(['Tabs', 'OnA']);
    expect(names(run(undefined, { type: 'showPage', tab: 'Tabs', page: 1 }))).toEqual(['Tabs', 'OnB']);
  });
  it('a control drawn on a shown page goes to that page, and follows the tab control', () => {
    let s = run(undefined, { type: 'showPage', tab: 'Tabs', page: 2 });
    s = run(s, { type: 'insert', section: 0, controls: [ctl('textBox', 'New', 700, 1500)], at: { x: 1200, y: 1600 } });
    expect(findControl(s.doc, 'New')!.parent).toBe('Tabs');
    expect(pageOfCtl(s.doc, 'New')).toBe(2);
    s = run(s, { type: 'select', selection: { kind: 'controls', names: ['Tabs'] } }, { type: 'moveBy', dx: 142, dy: 0, free: true });
    expect(findControl(s.doc, 'New')!.control.left).toBe(842);
    expect(s.pages).toEqual({ Tabs: 2 });   // the page shown is not part of the document
    expect(JSON.stringify(s.doc)).not.toContain('ShownPage');
  });
  it('a drop outside the tab control stays outside', () => {
    const s = run(undefined, { type: 'insert', section: 0, controls: [ctl('textBox', 'Out', 5000, 4000)], at: { x: 5100, y: 4100 } });
    expect(findControl(s.doc, 'Out')!.parent).toBeNull();
  });
  it('selecting a control of another page shows its page', () => {
    expect(run(undefined, { type: 'select', selection: { kind: 'controls', names: ['OnC'] } }).pages).toEqual({ Tabs: 2 });
  });
  it('showing another page drops the controls no longer drawn from the selection', () => {
    const s = run(undefined, { type: 'select', selection: { kind: 'controls', names: ['OnA'] } }, { type: 'showPage', tab: 'Tabs', page: 1 });
    expect(s.selection).toEqual({ kind: 'page', tab: 'Tabs', page: 1 });   // the page itself is selected
  });
  it('paste goes onto the shown page of the selected tab control', () => {
    let s = run(undefined, { type: 'select', selection: { kind: 'controls', names: ['OnA'] } });
    clipboardAction('copy', s, { kinds: ['textBox'], target: 'form', prefix: () => 'Text' });
    s = run(s, { type: 'showPage', tab: 'Tabs', page: 1 }, { type: 'select', selection: { kind: 'controls', names: ['Tabs'] } });
    const a = clipboardAction('paste', s, { kinds: ['textBox'], target: 'form', prefix: () => 'Text' })!;
    s = run(s, a);
    const added = s.selection.kind === 'controls' ? s.selection.names[0] : '';
    expect(pageOfCtl(s.doc, added)).toBe(1);
    expect(findControl(s.doc, added)!.parent).toBe('Tabs');
  });
});

describe('a whole tab control pasted', () => {
  it('goes beside the selected tab control, never inside it', () => {
    const c = { kinds: ['textBox', 'tabControl'] as ControlDef['kind'][], target: 'form' as const, prefix: () => 'Onglet' };
    let s = run(undefined, { type: 'select', selection: { kind: 'controls', names: ['Tabs'] } });
    clipboardAction('copy', s, c);
    s = run(s, clipboardAction('paste', s, c)!);
    const added = s.selection.kind === 'controls' ? s.selection.names[0]! : '';
    expect(added).not.toBe('Tabs');
    expect(findControl(s.doc, added)!.parent).toBeNull();
  });
});

describe('page edits renumber the controls', () => {
  const pg = (d: DesignDoc) => [findControl(d, 'Tabs')!.control.props.Pages, ['OnA', 'OnB', 'OnC'].map((n) => findControl(d, n) ? pageOfCtl(d, n) : null)];
  it('insert', () => expect(pg(pageInsert(doc(), 'Tabs', 1, 'X'))).toEqual([['A', 'X', 'B', 'C'], [0, 2, 3]]));
  it('delete takes the controls of the page', () => expect(pg(pageDelete(doc(), 'Tabs', 1))).toEqual([['A', 'C'], [0, null, 1]]));
  it('the last page stays', () => expect(pageDelete(pageDelete(pageDelete(doc(), 'Tabs', 0), 'Tabs', 0), 'Tabs', 0).sections[0].controls[0].props.Pages).toEqual(['C']));
  it('move', () => expect(pg(pageMove(doc(), 'Tabs', 2, 0))).toEqual([['C', 'A', 'B'], [1, 2, 0]]));
  it('rename', () => expect(pg(pageRename(doc(), 'Tabs', 1, 'Z'))).toEqual([['A', 'Z', 'C'], [0, 1, 2]]));
});

describe('a pasted label attaches to the selected control', () => {
  const ctx = { kinds: ['textBox', 'label'] as ControlDef['kind'][], target: 'form' as const, prefix: () => 'Label' };
  const d = (): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 4000, props: {}, controls: [
    ctl('label', 'Free', 100, 100, { Caption: 'x' }), ctl('textBox', 'Txt', 2000, 100), ctl('textBox', 'Has', 2000, 800, {}, [ctl('label', 'Own', 1000, 800)]),
  ] }] });
  it('cut then paste with a text box selected', () => {
    let s = run(initDesigner(d()), { type: 'select', selection: { kind: 'controls', names: ['Free'] } });
    s = run(s, clipboardAction('cut', s, ctx)!);
    s = run(s, { type: 'select', selection: { kind: 'controls', names: ['Txt'] } });
    s = run(s, clipboardAction('paste', s, ctx)!);
    expect(findControl(s.doc, 'Free')!.parent).toBe('Txt');
  });
  it('a control that has a label gets a free one', () => {
    let s = run(initDesigner(d()), { type: 'select', selection: { kind: 'controls', names: ['Free'] } });
    clipboardAction('copy', s, ctx);
    s = run(s, { type: 'select', selection: { kind: 'controls', names: ['Has'] } });
    s = run(s, clipboardAction('paste', s, ctx)!);
    const added = s.selection.kind === 'controls' ? s.selection.names[0] : '';
    expect(findControl(s.doc, added)!.parent).toBeNull();
  });
});

describe('conditional formatting targets', () => {
  const d = (): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 3000, props: {}, controls: [ctl('textBox', 'T1', 0, 0), ctl('comboBox', 'C1', 0, 500), ctl('label', 'L1', 0, 1000)] }] });
  const pick = (...names: string[]) => run(initDesigner(d()), { type: 'select', selection: { kind: 'controls', names } });
  it('text boxes and combo boxes, several at once; nothing when one control cannot take rules', () => {
    expect(conditionTargets(pick('T1', 'C1'))).toEqual(['T1', 'C1']);
    expect(conditionTargets(pick('T1', 'L1'))).toEqual([]);
    expect(conditionTargets(pick())).toEqual([]);
  });
});

describe('Label Name', () => {
  const d = (): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 3000, props: {}, controls: [ctl('textBox', 'Txt', 2000, 100, {}, [ctl('label', 'LblTxt', 1000, 100)]), ctl('textBox', 'Other', 2000, 800)] }] });
  const set = (v: string) => run(initDesigner(d()), { type: 'setProp', targets: [{ kind: 'control', name: 'Txt' }], name: 'LabelName', value: v });
  it('renames the attached label; a taken or invalid name changes nothing', () => {
    expect(findControl(set('Titre').doc, 'Titre')!.parent).toBe('Txt');
    expect(findControl(set('Other').doc, 'LblTxt')).not.toBeNull();
    expect(findControl(set('a.b').doc, 'LblTxt')).not.toBeNull();
  });
});

describe('page objects', () => {
  const set = (d: DesignDoc, i: number, name: string, value: unknown) => run(initDesigner(d), { type: 'setProp', targets: [{ kind: 'page', tab: 'Tabs', page: i }], name, value }).doc;
  const pr = (d: DesignDoc) => findControl(d, 'Tabs')!.control.props;
  it('a page has a default name, Name renames it (never a control\'s name), Caption is the Pages entry', () => {
    expect(pageName(doc(), findControl(doc(), 'Tabs')!.control, 1)).toBe('Page2');
    expect(pr(set(doc(), 1, 'Name', 'Ventes')).PageProps).toEqual([{}, { Name: 'Ventes' }, {}]);
    expect(pr(set(doc(), 1, 'Name', 'OnA')).PageProps).toBeUndefined();   // a control has it
    expect(pr(set(doc(), 1, 'Caption', 'Deux')).Pages).toEqual(['A', 'Deux', 'C']);
  });
  it('Visible and Enabled are stored only when off; the properties follow the page when it moves or another is inserted', () => {
    let d = set(set(doc(), 2, 'Visible', false), 2, 'Name', 'Cachee');
    expect(pr(d).PageProps).toEqual([{}, {}, { Visible: false, Name: 'Cachee' }]);
    d = pageMove(d, 'Tabs', 2, 0);
    expect(pr(d).PageProps).toEqual([{ Visible: false, Name: 'Cachee' }, {}, {}]);
    d = pageInsert(d, 'Tabs', 0, 'N');
    expect(pr(d).PageProps).toEqual([{}, { Visible: false, Name: 'Cachee' }, {}, {}]);
    expect(pr(set(d, 1, 'Visible', true)).PageProps).toEqual([{}, { Name: 'Cachee' }, {}, {}]);
  });
  it('PageIndex moves the page with its controls', () => {
    const d = set(doc(), 2, 'PageIndex', 0);
    expect(pr(d).Pages).toEqual(['C', 'A', 'B']);
    expect(pageOfCtl(d, 'OnC')).toBe(0);
  });
});

describe('page selection and the ribbon', () => {
  it('the selection follows a page moved by Page Index', () => {
    const s = run(undefined, { type: 'showPage', tab: 'Tabs', page: 2 }, { type: 'setProp', targets: [{ kind: 'page', tab: 'Tabs', page: 2 }], name: 'PageIndex', value: 0 });
    expect(s.selection).toEqual({ kind: 'page', tab: 'Tabs', page: 0 });
    expect(s.pages).toEqual({ Tabs: 0 });
  });
  it('the Object box shows the page name', () => {
    const s = run(undefined, { type: 'showPage', tab: 'Tabs', page: 1 });
    expect(objectText(s, () => '', ((k: string) => k) as never)).toBe('Page2');
  });
});
