import { describe, expect, it } from 'vitest';
import { convertAccessDesign } from '../access-design';
import { parseAccessText } from '../access-text';
import type { ControlDef, DesignDoc } from '../design/model';
import { designToAccessText, type DesignContext } from './design-text';

const ctx = (over: Partial<DesignContext> = {}): DesignContext => ({ kind: 'form', name: 'F', objectKind: (n) => (n === 'sub' ? 'Form' : undefined), vbaFunction: (p) => (p === 'calc_double' ? 'CalcDouble' : undefined), codeIsVba: false, hasCode: false, ...over });
const k = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown> = {}, children?: ControlDef[]): ControlDef =>
  ({ kind, name, left, top, width: 1800, height: 300, props, ...(children ? { children } : {}) });
const form = (): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Customers' },
  props: { Caption: 'Customers', DefaultView: 'continuous', NavigationButtons: false, Width: 8000, OnLoad: '[Event Procedure]', AllowAdditions: false },
  sections: [
    { kind: 'formHeader', height: 600, props: { BackColor: '#112233' }, controls: [k('label', 'Title', 100, 100, { Caption: 'Hello "world"', FontWeight: 'bold', FontSize: 16, ForeColor: '#ff0000' })] },
    { kind: 'detail', height: 3000, props: {}, controls: [
      k('label', 'NameLabel', 100, 100, { Caption: 'Name' }),
      k('textBox', 'Name', 1200, 100, { ControlSource: 'Name', Format: '@', TextAlign: 'center', Locked: true, OnClick: 'MacroA.Sub1' }),
      k('textBox', 'Calc', 1200, 500, { ControlSource: '=[Qty] * 2', OnDblClick: '=calc_double(1)' }),
      k('checkBox', 'Active', 1200, 900, { ControlSource: 'Active' }),
      k('comboBox', 'Status', 1200, 1300, { ControlSource: 'Status', RowSourceType: 'valueList', RowSource: '"new";"old"', ColumnCount: 1, LimitToList: true }),
      k('commandButton', 'Go', 100, 2000, { Caption: 'Go', OnClick: '[Event Procedure]', Default: true }),
      k('subform', 'Orders', 100, 2400, { SourceObject: 'sub', LinkMasterFields: 'Id', LinkChildFields: 'Customer' }),
      k('optionGroup', 'Grp', 4000, 100, { ControlSource: 'Kind' }, [k('optionButton', 'Opt1', 4100, 200, { OptionValue: 1 })]),
      k('tabControl', 'Tabs', 4000, 1200, { Pages: ['One', 'Two'] }, [k('textBox', 'OnTwo', 4100, 1500, { PageIndex: 1, ControlSource: 'Id' })]),
      k('chart', 'Ch', 100, 100, {}),
    ] },
    { kind: 'formFooter', height: 300, props: {}, controls: [] },
  ],
});

describe('form to SaveAsText', () => {
  it('reads back through the import converter with the same controls and key properties', () => {
    const out = designToAccessText(form(), ctx({ hasCode: true }), 'Customers', null);
    const back = convertAccessDesign(out.text, 'form', { keepProcedures: true, keepCall: (fn) => fn === 'CalcDouble' });
    expect(back.recordSource).toBe('Customers');
    expect(back.doc.props).toMatchObject({ Caption: 'Customers', DefaultView: 'continuous', NavigationButtons: false, Width: 8000, OnLoad: '[Event Procedure]', AllowAdditions: false });
    expect(back.doc.sections.map((s) => s.kind)).toEqual(['formHeader', 'detail', 'formFooter']);
    const names = back.doc.sections[1]!.controls.map((c) => `${c.kind}:${c.name}`);
    expect(names).toEqual(['label:NameLabel', 'textBox:Name', 'textBox:Calc', 'checkBox:Active', 'comboBox:Status', 'commandButton:Go', 'subform:Orders', 'optionGroup:Grp', 'tabControl:Tabs']);
    const c = Object.fromEntries(back.doc.sections[1]!.controls.map((x) => [x.name, x]));
    expect(c.Name!.props).toMatchObject({ ControlSource: 'Name', Format: '@', TextAlign: 'center', Locked: true, OnClick: 'MacroA.Sub1' });
    expect(c.Calc!.props).toMatchObject({ ControlSource: '=[Qty] * 2', OnDblClick: '=CalcDouble(1)' });
    expect(c.Status!.props).toMatchObject({ RowSourceType: 'valueList', RowSource: '"new";"old"', LimitToList: true });
    expect(c.Orders!.props).toMatchObject({ SourceObject: 'Form.sub' });
    expect(c.Grp!.children!.map((x) => x.name)).toEqual(['Opt1']);
    expect(c.Tabs!.props.Pages).toEqual(['One', 'Two']);
    expect(c.Tabs!.children!.map((x) => `${x.name}:${x.props.PageIndex}`)).toEqual(['OnTwo:1']);
    expect(back.doc.sections[0]!.controls[0]!.props).toMatchObject({ Caption: 'Hello "world"', FontWeight: 'bold', FontSize: 16, ForeColor: '#ff0000' });
    expect(out.lines.filter((l) => l.code === 'controlNotCarried')).toEqual([{ code: 'controlNotCarried', object: 'F', part: 'Ch', reason: 'chart' }]);
  });
  it('says so when a control with multiple values is written as an unbound combo box', () => {
    const d = form();
    d.sections[1]!.controls.push(k('comboBox', 'Colors', 1200, 2600, { MultiValues: { table: 'Customers_Colors', keys: [{ parent: 'Id', child: 'Id' }], value: 'Colors' }, RowSourceType: 'valueList', RowSource: '"a";"b"' }));
    const out = designToAccessText(d, ctx(), 'Customers', null);
    expect(out.lines.filter((l) => l.code === 'multiValuesNotCarried')).toEqual([{ code: 'multiValuesNotCarried', object: 'F', part: 'Colors', reason: 'Customers_Colors' }]);
    expect(designToAccessText(form(), ctx(), 'Customers', null).lines.some((l) => l.code === 'multiValuesNotCarried')).toBe(false);
  });
  it('drops an event procedure when there is no code, and gives stubs for code that is not VBA', () => {
    const d = form();
    expect(designToAccessText(d, ctx(), 'Customers', null).lines.filter((l) => l.code === 'eventNotCarried').length).toBe(2);
    const o = designToAccessText(d, ctx({ hasCode: true }), 'Customers', null);
    expect(o.procedures.map((p) => p.name)).toEqual(['Form_Load', 'Go_Click']);
  });
  it('is a text the reader parses', () => {
    const t = designToAccessText(form(), ctx({ hasCode: true }), 'Customers', 'Option Explicit\r\n');
    expect(parseAccessText(t.text).code.trim()).toBe('Option Explicit');
  });
});

describe('form to SaveAsText: texts and pictures', () => {
  const one = (props: Record<string, unknown>, kind: ControlDef['kind'] = 'label'): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 500, props: {}, controls: [k(kind, 'C1', 0, 0, props)] }] });
  const back = (d: DesignDoc) => convertAccessDesign(designToAccessText(d, ctx(), null, null).text, 'form').doc.sections[0]!.controls[0]!;
  it('keeps quotes, backslashes, newlines and a caption shaped like Begin / End', () => {
    for (const cap of ['say "hi" \ there', 'line one\r\nline two\ttab', 'End', 'Begin Label', 'x = Begin']) expect(back(one({ Caption: cap })).props.Caption, cap).toBe(cap);
  });
  it('splits a long text over lines and reads it back whole', () => {
    const long = Array.from({ length: 300 }, (_, i) => `w${i}"q`).join(' ');
    const t = designToAccessText(one({ Caption: long }), ctx(), null, null).text;
    expect(t.split('\r\n').some((l) => l.length > 400)).toBe(false);
    expect(back(one({ Caption: long })).props.Caption).toBe(long);
  });
  it('writes a picture as hex that the reader decodes', () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
    const t = designToAccessText(one({ Picture: `data:image/png;base64,${png}` }, 'image'), ctx(), null, null).text;
    expect(t).toMatch(/ImageData = Begin\r\n +0x89504e47/);
    expect(back(one({ Picture: `data:image/png;base64,${png}` }, 'image')).props.Picture).toBe(`data:image/png;base64,${png}`);
  });
  it('reports a property it drops, once per object', () => {
    const o = designToAccessText(one({ TabIndex: 3, ControlTipText: 'x' }, 'subform'), ctx(), null, null);
    expect(o.lines).toEqual([{ code: 'designPropertyNotCarried', object: 'F', part: 'TabIndex', reason: 'tabOrder' }, { code: 'designPropertyNotCarried', object: 'F', part: 'ControlTipText', reason: 'notHere' }]);
    expect(designToAccessText(one({ Picture: 'x' }, 'textBox'), ctx(), null, null).lines).toContainEqual({ code: 'designPropertyNotCarried', object: 'F', part: 'Picture', reason: 'notHere' });
  });
  it('reports tab pages that do not exist, and an event that names a missing macro', () => {
    const d = one({}, 'tabControl'); d.sections[0]!.controls[0]!.children = [k('textBox', 'T1', 0, 0, { PageIndex: 2 })];
    expect(designToAccessText(d, ctx(), null, null).lines).toContainEqual({ code: 'controlNotCarried', object: 'F', part: 'T1', reason: 'tabPage' });
    const e = designToAccessText(one({ OnClick: 'Gone.Sub' }, 'commandButton'), ctx({ macroExists: () => false }), null, null);
    expect(e.lines).toContainEqual({ code: 'eventMacroMissing', object: 'F', part: 'C1.OnClick', reason: 'noMacro' });
    expect(e.text).toContain('OnClick ="Gone.Sub"');
  });
  it('gives a procedure stub a valid name when the control starts with a digit', () => {
    const o = designToAccessText(one({ OnClick: '[Event Procedure]' }, 'commandButton'), ctx({ hasCode: true }), null, null);
    const d = one({ OnClick: '[Event Procedure]' }, 'commandButton'); d.sections[0]!.controls[0]!.name = '1st';
    expect(o.procedures[0]!.name).toBe('C1_Click');
    expect(designToAccessText(d, ctx({ hasCode: true }), null, null).procedures[0]!.name).toBe('x1st_Click');
  });
  it('writes report groups outermost header first and innermost footer first', () => {
    const doc: DesignDoc = { formatVersion: '1.0', recordSource: null, props: { grouping: [{ expression: 'A', order: 'asc', header: true, footer: true, keepTogether: 'no' }, { expression: 'B', order: 'desc', header: true, footer: true, keepTogether: 'no' }] },
      sections: [{ kind: 'groupFooter', groupLevel: 0, height: 1, props: {}, controls: [] }, { kind: 'groupFooter', groupLevel: 1, height: 2, props: {}, controls: [] }, { kind: 'detail', height: 3, props: {}, controls: [] },
        { kind: 'groupHeader', groupLevel: 1, height: 4, props: {}, controls: [] }, { kind: 'groupHeader', groupLevel: 0, height: 5, props: {}, controls: [] }] };
    const t = designToAccessText(doc, ctx({ kind: 'report' }), null, null).text;
    expect([...t.matchAll(/Name ="(\w+)"/g)].map((m) => m[1])).toEqual(['GroupHeader0', 'GroupHeader1', 'Detail', 'GroupFooter1', 'GroupFooter0']);
    const r = convertAccessDesign(t, 'report');
    expect(r.doc.props.grouping).toMatchObject([{ expression: 'A', order: 'asc', header: true, footer: true }, { expression: 'B', order: 'desc', header: true, footer: true }]);
    expect(r.doc.sections.map((s) => `${s.kind}${s.groupLevel ?? ''}:${s.height}`)).toEqual(['groupHeader0:5', 'groupHeader1:4', 'detail:3', 'groupFooter1:2', 'groupFooter0:1']);
  });
  it('writes and reads back the report properties of Access parity (Running Sum, Hide Duplicates, page rules, filter)', () => {
    const doc: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' },
      props: { grouping: [], PageHeader: 'notWithReportHeader', PageFooter: 'notWithBoth', GrpKeepTogether: 'perPage', Filter: '[Cat] = "A"', FilterOnLoad: true, OrderByOnLoad: false },
      sections: [{ kind: 'detail', height: 400, props: { NewRowOrCol: 'before' }, controls: [k('textBox', 'Run', 0, 0, { ControlSource: '=[Amt]', RunningSum: 'overGroup' }), k('textBox', 'Dup', 2000, 0, { ControlSource: 'Cat', HideDuplicates: true })] }] };
    const t = designToAccessText(doc, ctx({ kind: 'report' }), 'T', null).text;
    const r = convertAccessDesign(t, 'report');
    expect(r.doc.props).toMatchObject({ PageHeader: 'notWithReportHeader', PageFooter: 'notWithBoth', GrpKeepTogether: 'perPage', Filter: '[Cat] = "A"', FilterOnLoad: true, OrderByOnLoad: false });
    expect(r.doc.sections[0]!.props).toMatchObject({ NewRowOrCol: 'before' });
    const c = Object.fromEntries(r.doc.sections[0]!.controls.map((x) => [x.name, x]));
    expect(c.Run!.props).toMatchObject({ RunningSum: 'overGroup' });
    expect(c.Dup!.props).toMatchObject({ HideDuplicates: true });
  });
});
