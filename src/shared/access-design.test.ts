import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { convertAccessDesign } from './access-design';
import { convertAccessMacro } from './access-macro';
import { readEvent } from './design/events';
import { readConditions } from './design/format-conditions';
import { readLayouts, reflow } from './design/layout';
import { flattenControls, validateDesignDoc, type DesignDoc } from './design/model';
import { parseCanonical, serialize, serializeCriteria } from './expr/parser';
import { parsePictureDataUrl, pictureDataUrl, sniffPicture } from './pictures';
import { readReport, type GroupLevel } from './report/model';

vi.mock('./access-macro', async (orig) => { const m = await orig<typeof import('./access-macro')>(); return { ...m, convertAccessMacro: vi.fn(m.convertAccessMacro) }; });
const fixture = (f: string) => fs.readFileSync(join(__dirname, '../../tests/fixtures/access/Ventes-complet.export', f), 'utf8');
const form = () => convertAccessDesign(fixture('forms/1.txt'), 'form');
const flat = (d: DesignDoc) => d.sections.flatMap((s) => flattenControls(s.controls));
const ctl = (d: DesignDoc, name: string) => flat(d).find((c) => c.name === name)!;
const wrap = (controls: string) => `Begin Form\n Begin\n  Begin Section\n   Height =1000\n   Begin\n${controls}\n   End\n  End\n End\nEnd\n`;

describe('control cap', () => {
  const many = (n: number) => wrap('    Begin Line\n    End\n'.repeat(n));
  it('20 000 controls convert, 20 001 throw tooLong', () => {
    expect(validateDesignDoc(convertAccessDesign(many(20000), 'form').doc)).toEqual([]);
    expect(() => convertAccessDesign(many(20001), 'form')).toThrow(expect.objectContaining({ code: 'tooLong' }));
  });
});

describe('measured on real applications (E4 task 6)', () => {
  const ctlBlock = (type: string, name: string, extra: string) => `    Begin ${type}\n     Name ="${name}"\n     Width =1000\n     Height =300\n${extra}    End\n`;
  it('an embedded picture is carried: the file Access kept (ImageData) or its bitmap (PictureData) as a PNG', () => {
    const hexBlock = (name: string, b: number[]) => `     ${name} = Begin\n      0x${b.map((x) => x.toString(16).padStart(2, '0')).join('')}\n     End\n`;
    const dib = [40, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 24, 0, ...Array(24).fill(0), 3, 2, 1, 0];   // one pixel, 24 bits
    const png = [0x89, 0x50, 0x4e, 0x47, 1, 2, 3];
    const r = convertAccessDesign(wrap(ctlBlock('Image', 'A', hexBlock('PictureData', dib) + '     Picture ="logo.bmp"\n') + ctlBlock('Image', 'B', hexBlock('ImageData', png))
      + ctlBlock('Image', 'C', hexBlock('PictureData', [1, 2, 3])) + ctlBlock('Image', 'D', hexBlock('PictureData', dib) + '     PictureType =2\n     Picture ="shared"\n')), 'form');
    const pic = (n: string) => ctl(r.doc, n).props.Picture;
    expect(sniffPicture(parsePictureDataUrl(pic('A'))!.bytes)).toBe('png');
    expect(pic('B')).toBe(pictureDataUrl('png', Uint8Array.from(png)));
    expect([pic('C'), pic('D')]).toEqual([undefined, undefined]);
    expect(Object.fromEntries(r.ignored)).toEqual({ PictureData: 2, PictureType: 1, Picture: 1 });   // C: not a bitmap; D: a shared picture
  });
  it('Special Effect is carried as its name (0 Flat to 5 Chiseled); Flat is the default and not written', () => {
    const r = convertAccessDesign(wrap(['Flat', 'Raised', 'Sunken', 'Etched', 'Shadowed', 'Chiseled'].map((n, i) => ctlBlock('TextBox', n, `     SpecialEffect =${i}
`)).join('')), 'form');
    expect(['Flat', 'Raised', 'Sunken', 'Etched', 'Shadowed', 'Chiseled'].map((n) => ctl(r.doc, n).props.SpecialEffect)).toEqual([undefined, 'raised', 'sunken', 'etched', 'shadowed', 'chiseled']);
  });
  it('Order By is carried when Access has it on (with Order By On Load as its own property), counted otherwise', () => {
    const form = (...head: string[]) => convertAccessDesign(`Begin Form\n${head.map((l) => ` ${l}\n`).join('')} Begin\n  Begin Section\n   Height =1000\n  End\n End\nEnd\n`, 'form');
    const on = form('OrderBy ="[Nom] DESC"', 'OrderByOn = NotDefault');
    expect([on.doc.props.OrderBy, [...on.ignored.keys()]]).toEqual(['[Nom] DESC', []]);
    const notAtLoad = form('OrderBy ="Nom"', 'OrderByOn = NotDefault', 'OrderByOnLoad =0');
    expect([notAtLoad.doc.props.OrderBy, notAtLoad.doc.props.OrderByOnLoad, [...notAtLoad.ignored.keys()]]).toEqual(['Nom', false, []]);   // kept, and not applied when the form opens
    expect(form('OrderBy ="Nom"').doc.props.OrderBy).toBeUndefined();   // Order By On is off
  });
  it('Allow Filters = No is carried', () => {
    const form = (...head: string[]) => convertAccessDesign(`Begin Form
${head.map((l) => ` ${l}
`).join('')} Begin
  Begin Section
   Height =1000
  End
 End
End
`, 'form');
    expect(form('AllowFilters =0').doc.props.AllowFilters).toBe(false);
  });
  it('a command button: themed, its border, its corners and its colours under the pointer are carried; classic, the grey face Access draws', () => {
    const themedForm = (controls: string) => `Begin Form\n Begin\n  Begin CommandButton\n   UseTheme =1\n   Shape =1\n   Gradient =12\n   BackColor =255\n   BorderColor =65280\n   HoverColor =16711680\n   PressedColor =8421504\n   HoverForeColor =16777215\n  End\n  Begin Section\n   Height =1000\n   Begin\n${controls}   End\n  End\n End\nEnd\n`;
    const r = convertAccessDesign(themedForm(ctlBlock('CommandButton', 'A', '') + ctlBlock('CommandButton', 'B', '     Shape =0\n     Gradient =0\n     HoverColor =65535\n     BorderWidth =2\n     Shape =0\n')
      + ctlBlock('CommandButton', 'C', '     UseTheme =0\n     BackColor =16711680\n     BorderColor =16711935\n     HoverColor =1\n') + ctlBlock('CommandButton', 'D', '     Gradient =5\n     Shape =4\n')), 'form');
    const look = (n: string) => { const p = ctl(r.doc, n).props; return [p.BackColor, p.BorderColor, p.BorderWidth, p.Shape, p.HoverColor, p.PressedColor, p.HoverForeColor, p.PressedForeColor]; };
    expect(look('A')).toEqual(['#ff0000', '#00ff00', undefined, undefined, '#0000ff', '#808080', '#ffffff', undefined]);   // the form's default button
    expect(look('B')).toEqual(['#ff0000', '#00ff00', 2, 'rectangle', '#ffff00', '#808080', '#ffffff', undefined]);
    expect(look('C')).toEqual(['#f0f0f0', undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
    expect(Object.fromEntries(r.ignored)).toEqual({ Gradient: 1, Shape: 1 });   // D: a gradient, a shape that is not a rectangle
    expect(validateDesignDoc(r.doc)).toEqual([]);
    // a form from before Access 2010 says nothing of Use Theme: classic
    const old = convertAccessDesign(wrap(ctlBlock('CommandButton', 'A', '     BackColor =255\n     ForeColor =255\n')), 'form');
    expect([ctl(old.doc, 'A').props.BackColor, ctl(old.doc, 'A').props.ForeColor, [...old.ignored.keys()]]).toEqual(['#f0f0f0', '#ff0000', []]);
  });
  it('Alternate Back Color: a colour of its own is carried; No Color (-2), or the Back Color again, is nothing', () => {
    const sec = (type: string, body: string) => `  Begin ${type}\n   Height =300\n${body}  End\n`;
    const r = convertAccessDesign('Begin Report\n Begin\n  Begin BreakLevel\n   GroupHeader = NotDefault\n   GroupFooter = NotDefault\n   ControlSource ="G"\n  End\n'
      + sec('BreakHeader', '   BackColor =255\n   AlternateBackColor =65280\n   AlternateBackThemeColorIndex =1\n   AlternateBackShade =95.0\n') + sec('Section', '   AlternateBackColor =-2\n')
      + sec('BreakFooter', '   BackColor =255\n   AlternateBackColor =255\n') + ' End\nEnd\n', 'report');
    expect(r.doc.sections.map((s) => [s.kind, s.props.BackColor, s.props.AlternateBackColor])).toEqual([['groupHeader', '#ff0000', '#00ff00'], ['detail', '#ffffff', undefined], ['groupFooter', '#ff0000', undefined]]);
    expect([...r.ignored.keys()]).toEqual([]);
    expect(validateDesignDoc(r.doc)).toEqual([]);
    const f = convertAccessDesign('Begin Form\n Begin\n  Begin Section\n   Height =300\n   AlternateBackColor =15921906\n  End\n End\nEnd\n', 'form');
    expect([f.doc.sections.find((s) => s.kind === 'detail')!.props.AlternateBackColor, [...f.ignored.keys()]]).toEqual(['#f2f2f2', []]);
    expect(validateDesignDoc(f.doc)).toEqual([]);
  });
  it('Scroll Bars: the form\'s are carried; a text box\'s vertical bar and a report\'s are nothing here', () => {
    const form = (root: string, box = '') => convertAccessDesign(`Begin Form\n${root} Begin\n  Begin Section\n   Height =1000\n   Begin\n${ctlBlock('TextBox', 'A', box)}   End\n  End\n End\nEnd\n`, 'form');
    expect(['', ' ScrollBars =0\n', ' ScrollBars =1\n', ' ScrollBars =2\n', ' ScrollBars =3\n'].map((s) => form(s).doc.props.ScrollBars)).toEqual([undefined, 'neither', 'horizontal', 'vertical', undefined]);
    expect([...form(' ScrollBars =2\n', '     ScrollBars =2\n').ignored.keys()]).toEqual([]);
    expect(Object.fromEntries(form(' ScrollBars =7\n').ignored)).toEqual({ ScrollBars: 1 });   // a number Access does not use
    expect(validateDesignDoc(form(' ScrollBars =0\n').doc)).toEqual([]);
    const rep = convertAccessDesign(`Begin Report\n ScrollBars =1\n Begin\n  Begin Section\n   Height =1000\n   Begin\n${ctlBlock('TextBox', 'A', '     ScrollBars =2\n')}   End\n  End\n End\nEnd\n`, 'report');
    expect([rep.doc.props.ScrollBars, [...rep.ignored.keys()]]).toEqual([undefined, []]);
  });
  it('Text Format: a Rich Text box stays one; plain leaves the choice to the field', () => {
    const f = convertAccessDesign(wrap(ctlBlock('TextBox', 'R', '     TextFormat =1\n') + ctlBlock('TextBox', 'P', '     TextFormat =0\n')), 'form');
    expect([ctl(f.doc, 'R').props.TextFormat, ctl(f.doc, 'P').props.TextFormat, [...f.ignored.keys()]]).toEqual(['rich', undefined, []]);
  });
  it('Input Mask of a text box is carried, in a form and in a report; one this engine does not read is counted', () => {
    const box = (name: string, mask: string) => ctlBlock('TextBox', name, `     InputMask ="${mask}"\n`);
    const f = convertAccessDesign(wrap(box('A', '00\\\\ 00;;_') + box('B', 'abc;9')), 'form');
    expect([ctl(f.doc, 'A').props.InputMask, ctl(f.doc, 'B').props.InputMask, Object.fromEntries(f.ignored)]).toEqual(['00\\ 00;;_', undefined, { InputMask: 1 }]);
    const r = convertAccessDesign(wrap(box('A', '00;;_')).replace('Begin Form', 'Begin Report'), 'report');
    expect([ctl(r.doc, 'A').props.InputMask, r.ignored.get('InputMask')]).toEqual(['00;;_', undefined]);
  });
  it('the page objects of a tab control: name, Visible, Enabled and the two texts are carried', () => {
    const tab = ['Begin Tab', ' Name ="T"', ' Begin', '  Begin Page', '   Name ="Ventes"', '   Caption ="One"', '   Visible =0', '   ControlTipText ="Tip"', '   Begin', '   End', '  End',
      '  Begin Page', '   Name ="P2"', '   Enabled =0', '   Begin', '   End', '  End', ' End', 'End'].join('\n');
    const r = convertAccessDesign(wrap(tab), 'form');
    expect(ctl(r.doc, 'T').props.PageProps).toEqual([{ Name: 'Ventes', Visible: false, ControlTipText: 'Tip' }, { Name: 'P2', Enabled: false }]);
  });
  it('conditional formatting: the rules of ConditionalFormat14 (else ConditionalFormat) become Format Conditions', () => {
    const blob = (name: string, hex: string) => `     ${name} = Begin\n      0x${hex}\n     End\n`;
    const THREE_14 = '01000300000000000000020000000100000002020300140506000100000031000000000000000000001405060000000000000000000100000000000000010000000302030024050600050000005b0041005d003c003000000000000000000000240506000000000000000000000000000000000001ff000004020300340506000100000035000100000036000000000000340506000000000000000000';
    const THREE = '010000008000000003000000000000000200000000000000020000000100000002020300140506000100000000000000040000000a00000001000000030203002405060000000000000000000c0000000e00000001ff0000040203003405060031000000000000005b0041005d003c0030000000000000003500000036000000';
    const NOT_BETWEEN_14 = '0100010000000000000001000000010000000202030014050600020000003100300002000000320030000000000000140506000000000000000000', FOCUS = '0100000068000000010000000200000000000000000000000200000001000000020203001405060000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
    const r = convertAccessDesign(wrap(ctlBlock('TextBox', 'A', blob('ConditionalFormat', THREE) + blob('ConditionalFormat14', THREE_14))
      + ctlBlock('TextBox', 'B', '     BackStyle =0\n' + blob('ConditionalFormat', THREE))
      + ctlBlock('TextBox', 'C', blob('ConditionalFormat', THREE) + blob('ConditionalFormat14', NOT_BETWEEN_14))
      + ctlBlock('ComboBox', 'D', blob('ConditionalFormat', FOCUS))
      + ctlBlock('TextBox', 'E', blob('ConditionalFormat14', '0100'))), 'form');
    const rules = (n: string) => readConditions(ctl(r.doc, n).props.FormatConditions);
    expect(rules('A')).toEqual([
      { op: 'equal', a: '1', fore: '#020203', back: '#140506' },
      { op: 'expression', a: '[A] < 0', fore: '#030203', back: '#240506' },
      { op: 'between', a: '5', b: '6', bold: true, fore: '#040203', back: '#340506' },
    ]);
    expect(rules('B').map((x) => [x.fore, x.back])).toEqual([['#020203', undefined], ['#030203', undefined], ['#040203', undefined]]);   // a transparent box: Access does not paint the rule's back colour
    expect(rules('C')).toEqual([{ op: 'notBetween', a: '10', b: '20', fore: '#020203', back: '#140506' }]);   // not between: carried
    expect(rules('D').map((x) => [x.op, x.a])).toEqual([['hasFocus', '']]);   // field has focus (forms): carried, no expression
    expect(rules('E')).toEqual([]);   // bytes that are not rules
    expect(Object.fromEntries(r.ignored)).toEqual({ ConditionalFormat14: 1 });   // E, under the only name it has
  });
  it('what changes nothing once imported is not counted: design-view settings, twins, caches, settings that are off', () => {
    const root = (head: string[], controls = '', kind: 'Form' | 'Report' = 'Form') =>
      convertAccessDesign(`Begin ${kind}\n${head.map((l) => ` ${l}\n`).join('')} Begin\n  Begin Section\n   Height =1000\n   AutoHeight =1\n   Begin\n${controls}   End\n  End\n End\nEnd\n`, kind === 'Form' ? 'form' : 'report');
    const keys = (r: ReturnType<typeof root>) => [...r.ignored.keys()].sort();
    const noise = ['AllowDesignChanges = NotDefault', 'ShowPageMargins =0', 'FitToScreen =1', 'DatasheetGridlinesColor12 =0', 'Left =100', 'Top =200', 'FilterOnLoad =0', 'DividingLines = NotDefault',
      'DatasheetFontName ="Calibri"', 'DatasheetFontHeight =11', 'DatasheetGridlinesBehavior =3'];
    const text = ctlBlock('Label', 'L', '     TextFontFamily =34\n     TextFontCharSet =0\n') + ctlBlock('TextBox', 'T', '     ColLCID =1036\n     ColumnWidth =1500\n') + ctlBlock('ComboBox', 'C', '     BaseInfo ="x"\n') + ctlBlock('CommandButton', 'B', '     AccessKey =70\n     UnicodeAccessKey =70\n') + ctlBlock('Image', 'I', '     TabIndex =3\n');
    expect(keys(root(noise, text))).toEqual(['AccessKey']);
    expect(keys(root(['Filter ="[A]=1"'], ctlBlock('TextBox', 'T', '     ControlSource ="A"\n     TextFormat =1\n     CurrencySymbol ="€"\n')))).toEqual([]);   // a filter not applied at opening; Rich Text is the box's Text Format
    expect(keys(root(['Filter ="[A]=1"', 'FilterOnLoad =1'], ctlBlock('TextBox', 'T', '     ControlSource ="=[A]"\n     TextFormat =1\n')))).toEqual([]);   // a form's Filter and Filter On Load are carried
    // the same settings turned on, or the datasheet look of a form that shows as a datasheet, are still counted
    expect(keys(root(['FilterOnLoad =1', 'OrderByOn = NotDefault']))).toEqual(['OrderByOn']);
    expect(keys(root(['DefaultView =2', 'AllowDatasheetView =0', 'DatasheetFontName ="Segoe UI"']))).toEqual(['DatasheetFontName']);
    expect(keys(root(['DatasheetFontName ="Segoe UI"']))).toEqual(['DatasheetFontName']);   // AllowDatasheetView is on by default
    // a report never shows as a datasheet and has no tab order worth a column width
    expect(keys(root(['AllowDatasheetView =1', 'DatasheetFontName ="Calibri"'], ctlBlock('TextBox', 'T', '     ColumnWidth =1500\n'), 'Report'))).toEqual([]);
  });
  it('Allow Form View, Allow Datasheet View and Allow Layout View are carried when off, dropped when on (their default)', () => {
    const props = (head: string[], kind: 'Form' | 'Report' = 'Form') =>
      convertAccessDesign(`Begin ${kind}
${head.map((l) => ` ${l}
`).join('')} Begin
  Begin Section
   Height =1000
   Begin
   End
  End
 End
End
`, kind === 'Form' ? 'form' : 'report').doc.props;
    expect(props(['AllowFormView =0', 'AllowDatasheetView =1', 'AllowLayoutView =0'])).toMatchObject({ AllowFormView: false, AllowLayoutView: false });
    expect(props(['AllowFormView =0', 'AllowDatasheetView =1', 'AllowLayoutView =0']).AllowDatasheetView).toBeUndefined();
    expect(props(['AllowDatasheetView =0'])).toMatchObject({ AllowDatasheetView: false });
    expect(props(['AllowFormView =1', 'AllowDatasheetView =1', 'AllowLayoutView =1'])).not.toHaveProperty('AllowFormView');
    expect(props(['AllowLayoutView =0'], 'Report')).toMatchObject({ AllowLayoutView: false });
  });
  it('import report noise (Inventory List): meaningless, twin and usual-look properties are not counted; real choices still are', () => {
    const root = (head: string[], controls = '') => convertAccessDesign(`Begin Form
${head.map((l) => ` ${l}
`).join('')} Begin
  Begin Section
   Height =1000
   Begin
${controls}   End
  End
 End
End
`, 'form');
    const keys = (r: ReturnType<typeof root>) => [...r.ignored.keys()].sort();
    const usual = ['DatasheetFontName ="Aptos"', 'DatasheetFontHeight =11', 'DatasheetBackColor =16777215', 'DatasheetForeColor =0', 'DatasheetAlternateBackColor =15921906', 'DatasheetGridlinesColor =15263976', 'DatasheetGridlinesBehavior =3', 'DatasheetBackColor12 =16777215', 'DatasheetForeColor12 =0'];
    const nothing = ['AllowPivotChartView =0', 'AllowPivotTableView =0', 'TabularCharSet =0', 'GridX =10', 'GridY =10', 'SplitFormOrientation =1', 'SplitFormSize =3000', 'SplitFormSplitterBar =0', 'IMEMode =1'];
    const grouped = ctlBlock('TextBox', 'T', '     ColumnGroup =3\n     IMEMode =2\n     GroupTable =1\n') + ctlBlock('TextBox', 'U', '     RowGroup =1\n');
    expect(keys(root([...usual, ...nothing], grouped))).toEqual(['GroupTable']);   // a layout record of its own stays with the layout's fate
    expect(keys(root(['DatasheetFontHeight =14', 'DatasheetBackColor =255', 'DatasheetGridlinesBehavior =1']))).toEqual(['DatasheetBackColor', 'DatasheetFontHeight', 'DatasheetGridlinesBehavior']);
    expect(keys(root(['DefaultView =5', 'SplitFormSize =3000']))).toEqual(['DefaultView', 'SplitFormSize']);   // a split form: its view is not carried, its split is said
  });
  it('review: the usual font is compared without case; a size mode Access does not use is counted; a report carries both too', () => {
    const one = (kind: 'Form' | 'Report', head: string) => convertAccessDesign(`Begin ${kind}\n${head}\n Begin\n End\nEnd\n`, kind === 'Form' ? 'form' : 'report');
    expect([...one('Form', ' DatasheetFontName ="CALIBRI"').ignored.keys()]).toEqual([]);
    expect([...one('Form', ' PictureSizeMode =2').ignored.keys()]).toEqual(['PictureSizeMode']);
    const r = one('Report', ' Tag ="t\n PictureSizeMode =4');
    expect(r.doc.props).toMatchObject({ Tag: 't', PictureSizeMode: 'stretchH' });
    expect([...r.ignored.keys()]).toEqual([]);
  });
  it('Data Entry and Cycle are carried; their defaults write nothing', () => {
    const one = (head: string) => convertAccessDesign(`Begin Form\n${head}\n Begin\n End\nEnd\n`, 'form');
    const r = one(' DataEntry =1\n Cycle =1');
    expect(r.doc.props).toMatchObject({ DataEntry: true, Cycle: 'currentRecord' });
    expect(one(' Cycle =2').doc.props.Cycle).toBe('currentPage');
    const d = one(' Cycle =0\n DataEntry =0');
    expect([d.doc.props.Cycle, d.doc.props.DataEntry, [...d.ignored.keys()]]).toEqual([undefined, undefined, []]);
    expect([...r.ignored.keys()]).toEqual([]);
  });
  it('batch 14 properties are carried: record set type, key preview, tab and list settings, Multi Select', () => {
    const r = convertAccessDesign(`Begin Form\n RecordsetType =2\n KeyPreview =1\n TimerInterval =500\n Begin\n End\nEnd\n`, 'form');
    expect(r.doc.props).toMatchObject({ RecordsetType: 'snapshot', KeyPreview: true, TimerInterval: 500 });
    expect([...r.ignored.keys()]).toEqual([]);
    const l = convertAccessDesign(wrap(`    Begin ListBox\n     Name ="L"\n     MultiSelect =2\n     ListRows =8\n    End`), 'form');
    expect(ctl(l.doc, 'L').props).toMatchObject({ MultiSelect: 'extended' });
    const t = convertAccessDesign(wrap(`    Begin Tab\n     Name ="T"\n     Style =1\n     MultiRow =1\n    End`), 'form');
    expect(ctl(t.doc, 'T').props).toMatchObject({ Style: 'buttons', MultiRow: true });
  });
  it('a form or report Tag, and a form picture size mode, are carried', () => {
    const d = convertAccessDesign(`Begin Form
 Tag ="note"
 PictureSizeMode =3
 Begin
  Begin Section
   Height =1000
   Tag ="sec"
   Begin
   End
  End
 End
End
`, 'form');
    expect(d.doc.props).toMatchObject({ Tag: 'note', PictureSizeMode: 'zoom' });
    expect(validateDesignDoc(d.doc)).toEqual([]);
    expect([...d.ignored.keys()]).toEqual([]);
    expect(convertAccessDesign(`Begin Form
 PictureSizeMode =5
 Begin
 End
End
`, 'form').doc.props.PictureSizeMode).toBe('stretchV');
  });
  it('pure bookkeeping is never counted, what has an effect still is', () => {
    const head = ['EventProcPrefix ="Form"', 'DisplayOnSharePointSite =1', 'NoSaveCTIWhenDisabled =1', 'GridY =24', 'TabularFamily =0', 'Cycle =1'].map((l) => ` ${l}\n`).join('');
    const btn = ['ThemeFontIndex =1', 'QuickStyle =10', 'QuickStyleMask =-1', 'WebImagePaddingTop =1', 'WebImagePaddingBottom =1', 'WebImagePaddingLeft =1', 'WebImagePaddingRight =1', 'HoverColor =123', 'Bevel =1'].map((l) => `     ${l}\n`).join('');
    const combo = '     RowSourceTypeInt =1\n     RowSourceType ="Value List"\n';
    const r = convertAccessDesign(`Begin Form\n${head} Begin\n  Begin Section\n   Height =1000\n   Begin\n${ctlBlock('CommandButton', 'B', btn)}${ctlBlock('ComboBox', 'C', combo)}   End\n  End\n End\nEnd\n`, 'form');
    expect([...r.ignored.keys()].sort()).toEqual(['Bevel']);   // Hover Color: this button is a classic one, Access draws it grey whatever it says
  });
  it('ColumnWidth: a positive width is carried, -1 (the default) is not', () => {
    const d = convertAccessDesign(wrap(ctlBlock('TextBox', 'A', '     ColumnWidth =2400\n') + ctlBlock('TextBox', 'B', '     ColumnWidth =-1\n')), 'form');
    expect(validateDesignDoc(d.doc)).toEqual([]);
    expect(ctl(d.doc, 'A').props.ColumnWidth).toBe(2400);
    expect(ctl(d.doc, 'B').props.ColumnWidth).toBeUndefined();
    expect(d.ignored.get('ColumnWidth')).toBeUndefined();
  });
  it('keys: AccessKey only says again the key of the caption; Enter Key Behavior, Default and Cancel are carried; none of them counts in a report', () => {
    const d = convertAccessDesign(wrap(ctlBlock('CommandButton', 'Ok', '     Caption ="&Fermer"\n     AccessKey =70\n     Default = NotDefault\n')
      + ctlBlock('CommandButton', 'Non', '     Caption ="Annule&r"\n     AccessKey =114\n     Cancel = NotDefault\n') + ctlBlock('CommandButton', 'Autre', '     Caption ="&Autre"\n     AccessKey =66\n')
      + ctlBlock('TextBox', 'Notes', '     EnterKeyBehavior = NotDefault\n') + ctlBlock('TextBox', 'Nom', '')), 'form');
    expect(validateDesignDoc(d.doc)).toEqual([]);
    expect([ctl(d.doc, 'Ok').props.Default, ctl(d.doc, 'Ok').props.Cancel, ctl(d.doc, 'Non').props.Cancel, ctl(d.doc, 'Non').props.Default]).toEqual([true, undefined, true, undefined]);
    expect([ctl(d.doc, 'Notes').props.EnterKeyBehavior, ctl(d.doc, 'Nom').props.EnterKeyBehavior]).toEqual(['newLine', undefined]);
    expect([...d.ignored]).toEqual([['AccessKey', 1]]);   // Autre: a key its caption does not give
    const r = convertAccessDesign(wrap(ctlBlock('CommandButton', 'Ok', '     Default = NotDefault\n     Cancel = NotDefault\n') + ctlBlock('TextBox', 'Notes', '     EnterKeyBehavior = NotDefault\n')).replace('Begin Form', 'Begin Report'), 'report');
    expect(r.ignored.size).toBe(0);
  });
  it('ColumnOrder: carried from 1, as the object model counts (the text counts from 0); nothing in a report; ColumnInfo is a cache Access writes again itself', () => {
    const d = convertAccessDesign(wrap(ctlBlock('TextBox', 'A', '     ColumnOrder =0\n') + ctlBlock('ComboBox', 'B', '     ColumnOrder =3\n     ColumnInfo ="\\"\\";\\"\\";\\"10\\";\\"510\\""\n') + ctlBlock('TextBox', 'C', '     ColumnOrder =-1\n')), 'form');
    expect(validateDesignDoc(d.doc)).toEqual([]);
    expect(['A', 'B', 'C'].map((n) => ctl(d.doc, n).props.ColumnOrder)).toEqual([1, 4, undefined]);
    expect([...d.ignored]).toEqual([['ColumnOrder', 1]]);   // -1: not a value Access writes, counted
    expect(convertAccessDesign(wrap(ctlBlock('TextBox', 'T', '     ColumnOrder =1\n')).replace('Begin Form', 'Begin Report'), 'report').ignored.size).toBe(0);
  });
});

describe('form window properties', () => {
  const win = (props: string) => `Begin Form\n${props}\n Begin\n  Begin Section\n   Height =1000\n   Begin\n    Begin TextBox\n     Name ="T"\n     OldBorderStyle =0\n    End\n   End\n  End\n End\nEnd\n`;
  it('the form window properties are carried and not counted', () => {
    const r = convertAccessDesign(win(' AutoResize = NotDefault\n AutoCenter = NotDefault\n BorderStyle =3\n ControlBox = NotDefault\n MinMaxButtons =1\n CloseButton = NotDefault\n PopUp = NotDefault\n Modal = NotDefault'), 'form');
    expect(r.doc.props).toMatchObject({ AutoResize: false, AutoCenter: true, BorderStyle: 'dialog', ControlBox: false, MinMaxButtons: 'min', CloseButton: false, PopUp: true, Modal: true });
    expect([...r.ignored.keys()]).toEqual([]);
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(ctl(r.doc, 'T').props.BorderStyle).toBe('transparent');   // a control's border is still OldBorderStyle
  });
  it('the other numbers, and the defaults are not written', () => {
    expect(convertAccessDesign(win(' BorderStyle =0\n MinMaxButtons =2'), 'form').doc.props).toMatchObject({ BorderStyle: 'none', MinMaxButtons: 'max' });
    expect(convertAccessDesign(win(' BorderStyle =1\n MinMaxButtons =0'), 'form').doc.props).toMatchObject({ BorderStyle: 'thin', MinMaxButtons: 'none' });
    const d = convertAccessDesign(win(' BorderStyle =2\n MinMaxButtons =3\n PopUp =0'), 'form').doc.props;
    for (const n of ['BorderStyle', 'MinMaxButtons', 'PopUp']) expect(d).not.toHaveProperty(n);
  });
  it('a report is unchanged: the properties are not carried', () => {
    const r = convertAccessDesign('Begin Report\n PopUp = NotDefault\n BorderStyle =3\n Begin\n  Begin Section\n   Height =1000\n  End\n End\nEnd\n', 'report');
    expect(r.doc.props).not.toHaveProperty('PopUp');
    expect(r.doc.props).not.toHaveProperty('BorderStyle');
  });
});

describe('convertAccessDesign, forms', () => {
  it('the fixture form: valid, sections, record source, code', () => {
    const r = form();
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(r.doc.recordSource).toBeNull();
    expect(r.recordSource).toBe('Clients');
    expect(r.doc.sections.map((s) => [s.kind, s.height])).toEqual([['formHeader', 899], ['detail', 8164], ['formFooter', 0]]);
    expect(r.doc.sections[0]!.props.BackColor).toBe('#b8d4f0');
    expect(r.doc.props.Width).toBe(11838);
    expect(r.code).toContain('Form_Current');
  });
  it("positions are Access's, to the twip", () => {
    const d = form().doc;
    expect(ctl(d, 'N°')).toMatchObject({ kind: 'textBox', left: 1620, top: 343, width: 10157, height: 334, props: { ControlSource: 'N°', LeftMargin: 44, BottomPadding: 150 } });
    expect(ctl(d, 'Étiquette0')).toMatchObject({ kind: 'label', left: 343, top: 343, width: 1209, height: 334, props: { Caption: 'N°' } });
    expect(ctl(d, 'Commande25')).toMatchObject({ kind: 'commandButton', left: 2794, top: 60, width: 9009, height: 291, props: { Caption: 'Ouvrir état', OnClick: 'MOuvrirEtat', HorizontalAnchor: 'both' } });
    expect(ctl(d, 'Modifiable30')).toMatchObject({ kind: 'comboBox', left: 2040, top: 60, width: 694, height: 291 });
    expect(ctl(d, 'Fille21')).toMatchObject({ kind: 'subform', left: 343, top: 5134, width: 11434, height: 2880, props: { SourceObject: 'Table.Commandes', LinkMasterFields: 'N°', LinkChildFields: 'Client' } });
  });
  it('an Attachment control and a bound object frame become the attachment control, in place, with their control source; an unbound frame is replaced', () => {
    const blk = (type: string, name: string, src: string) => `    Begin ${type}\n     Left =100\n     Top =200\n     Width =1500\n     Height =1200\n     Name ="${name}"\n${src}    End\n`;
    const photo = (n: string) => blk('Attachment', n, '     ControlSource ="Photo"\n');
    const r = convertAccessDesign(wrap(photo('Photo') + blk('BoundObjectFrame', 'Logo', '     ControlSource ="Logo"\n') + blk('UnboundObjectFrame', 'Free', '')), 'form');
    expect(ctl(r.doc, 'Photo')).toMatchObject({ kind: 'attachment', left: 100, top: 200, width: 1500, height: 1200, props: { ControlSource: 'Photo' } });
    expect(ctl(r.doc, 'Logo')).toMatchObject({ kind: 'attachment', left: 100, top: 200, width: 1500, height: 1200, props: { ControlSource: 'Logo' } });
    expect(ctl(r.doc, 'Free').kind).toBe('label');
    expect(r.notes.filter((n) => n.code === 'controlReplaced')).toEqual([{ code: 'controlReplaced', part: 'Free', reason: 'UnboundObjectFrame' }]);
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(ctl(convertAccessDesign(wrap(photo('Photo')).replace('Begin Form', 'Begin Report'), 'report').doc, 'Photo').kind).toBe('attachment');
  });
  it('an attached label follows its control in the same list', () => {
    const detail = form().doc.sections[1]!.controls.map((c) => c.name);
    expect(detail.indexOf('Étiquette0')).toBe(detail.indexOf('N°') + 1);
  });
  it("inherited style is written: the labels take the form's default block", () => {
    expect(ctl(form().doc, 'Étiquette0').props).toMatchObject({ FontName: 'Aptos', FontSize: 11, ForeColor: '#666666' });   // 6710886
  });
  it('notes: the event procedure, the attachment', () => {
    const r = form();
    expect(r.doc.props.OnCurrent).toBeUndefined();
    expect(r.notes).toContainEqual({ code: 'eventDropped', part: 'Form_Current', reason: 'procedure' });
    expect(r.notes.filter((n) => n.code === 'controlReplaced')).toEqual([]);
    expect(flat(r.doc).some((c) => c.kind === 'attachment')).toBe(true);
    expect(flat(r.doc).some((c) => /^CelluleVide/.test(c.name))).toBe(false);   // EmptyCell dropped
  });
  it('ignored properties are counted by name, bookkeeping is not', () => {
    const { ignored } = form();
    expect(ignored.get('GUID')).toBeUndefined();
    expect(ignored.get('LayoutCachedLeft')).toBeUndefined();
    expect(ignored.get('IMESentenceMode')).toBeUndefined();
    expect(ignored.get('RowStart')).toBeGreaterThan(0);
    expect(ignored.get('AllowDatasheetView')).toBeUndefined();   // carried: Allow Datasheet View
  });
  it('names: duplicate, refused, missing, __proto__', () => {
    const r = convertAccessDesign(wrap('Begin TextBox\n Name ="A"\nEnd\nBegin TextBox\n Name ="a"\nEnd\nBegin TextBox\n Name ="[x]"\nEnd\nBegin TextBox\nEnd\nBegin TextBox\n Name ="__proto__"\nEnd'), 'form');
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(flat(r.doc)).toHaveLength(5);
    expect(r.notes.filter((n) => n.code === 'controlRenamed').length).toBeGreaterThanOrEqual(3);
    expect(flat(r.doc).map((c) => c.name)).toEqual(['A', 'a1', 'x', 'textBox', '__proto__']);
    expect(({} as Record<string, unknown>).Name).toBeUndefined();
  });
  it('a tab control and an option group nest', () => {
    const r = convertAccessDesign(wrap('Begin Tab\n Name ="T"\n Begin\n  Begin Page\n   Name ="P1"\n   Caption ="One"\n   Begin\n    Begin TextBox\n     Name ="A"\n    End\n   End\n  End\n  Begin Page\n   Name ="P2"\n   Begin\n    Begin OptionGroup\n     Name ="G"\n     Begin\n      Begin Label\n       Name ="GL"\n      End\n      Begin OptionButton\n       Name ="O1"\n       OptionValue =1\n      End\n     End\n    End\n   End\n  End\n End\nEnd'), 'form');
    const tab = r.doc.sections[0]!.controls[0]!;
    expect(tab).toMatchObject({ kind: 'tabControl', props: { Pages: ['One', 'P2'] } });
    expect(tab.children!.map((c) => [c.name, c.props.PageIndex ?? 0])).toEqual([['A', 0], ['G', 1], ['GL', 1]]);
    expect(tab.children![1]!.children!.map((c) => [c.name, c.props.OptionValue])).toEqual([['O1', 1]]);
  });
  it('events: expression and embedded macro are dropped and noted; an unknown system colour is counted', () => {
    const r = convertAccessDesign(wrap('Begin CommandButton\n Name ="B"\n OnClick ="=Go()"\n OnDblClickEmMacro = Begin\n  Version =1\n End\n ForeColor =-2147483550\nEnd'), 'form');
    expect(ctl(r.doc, 'B').props.OnClick).toBeUndefined();
    expect(r.notes).toEqual(expect.arrayContaining([{ code: 'eventDropped', part: '=Go()', reason: 'expression' }, { code: 'eventDropped', part: 'B.OnDblClick', reason: 'embeddedMacro' }]));
    expect(r.ignored.get('ForeColor')).toBe(1);
  });
  it('an embedded macro is converted onto its event; one that is not a macro text is dropped', () => {
    const r = convertAccessDesign(wrap('Begin CommandButton\n Name ="B"\n OnClickEmMacro = Begin\n  Version =196611\n  Begin\n   Action ="Beep"\n  End\n  Begin\n   Action ="NoSuchThing"\n  End\n End\n OnDblClickEmMacro = Begin\n  Version =1\n End\nEnd'), 'form');
    const click = ctl(r.doc, 'B').props.OnClick;
    expect(readEvent(click).kind).toBe('embedded');
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(r.notes).toEqual(expect.arrayContaining([{ code: 'macroNote', part: 'B.OnClick: NoSuchThing', reason: 'actionComment' }, { code: 'eventDropped', part: 'B.OnDblClick', reason: 'embeddedMacro' }]));
  });
  it('an embedded macro on an event the owner does not take is dropped and noted', () => {
    const r = convertAccessDesign(wrap('Begin CommandButton\n Name ="B"\n OnOpenEmMacro = Begin\n  Version =196611\n  Begin\n   Action ="Beep"\n  End\n End\nEnd'), 'form');
    expect(ctl(r.doc, 'B').props.OnOpen).toBeUndefined();
    expect(r.notes).toContainEqual({ code: 'eventDropped', part: 'B.OnOpen', reason: 'embeddedMacro' });
  });
  it('a macro whose conversion throws never loses the form', () => {
    vi.mocked(convertAccessMacro).mockImplementationOnce(() => { throw new Error('boom'); });
    const r = convertAccessDesign(wrap('Begin CommandButton\n Name ="B"\n OnClickEmMacro = Begin\n  Version =196611\n  Begin\n   Action ="Beep"\n  End\n End\nEnd'), 'form');
    expect(ctl(r.doc, 'B').props.OnClick).toBeUndefined();
    expect(r.notes).toContainEqual({ code: 'eventDropped', part: 'B.OnClick', reason: 'embeddedMacro' });
  });
  it('an expression BaseCraft does not read is kept as written', () => {
    const r = convertAccessDesign(wrap('Begin TextBox\n Name ="A"\n ControlSource ="=1 +"\nEnd\nBegin TextBox\n Name ="B"\n ControlSource ="=[x]+1"\nEnd'), 'form');
    expect(ctl(r.doc, 'A').props.ControlSource).toBe('=1 +');
    expect(r.notes).toContainEqual({ code: 'expressionKept', part: 'A' });
    expect(ctl(r.doc, 'B').props.ControlSource).toBe(`=${serialize(parseCanonical('[x]+1'))}`);
  });
  it("a form's page header is dropped; no detail gives an empty one; wrong kind is refused", () => {
    const r = convertAccessDesign('Begin Form\n Begin\n  Begin PageHeader\n   Height =100\n  End\n End\nEnd\n', 'form');
    expect(r.doc.sections).toEqual([{ kind: 'detail', height: 0, props: {}, controls: [] }]);
    expect(r.notes).toEqual([{ code: 'sectionDropped', part: 'PageHeader' }]);
    expect(() => convertAccessDesign('Begin Report\nEnd\n', 'form')).toThrow(expect.objectContaining({ code: 'noRoot' }));
  });
  it('names stay within the limit and renaming is linear', () => {
    const x64 = 'x'.repeat(64);
    const r = convertAccessDesign(wrap(`Begin TextBox\n Name ="${x64}"\nEnd\nBegin TextBox\n Name ="${x64}"\nEnd\nBegin TextBox\n Name ="${x64}"\nEnd\nBegin TextBox\n Name ="${'[y'.repeat(70)}"\nEnd`), 'form');
    expect(validateDesignDoc(r.doc)).toEqual([]);
    const names = flat(r.doc).map((c) => c.name);
    expect(new Set(names).size).toBe(4);
    for (const n of names) expect([...n].length).toBeLessThanOrEqual(64);
    const t0 = Date.now();
    const big = convertAccessDesign(wrap('Begin Line\nEnd\n'.repeat(3000)), 'form');
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(validateDesignDoc(big.doc)).toEqual([]);
    expect(new Set(flat(big.doc).map((c) => c.name.toLowerCase())).size).toBe(3000);
  });
  it('a block typed like an Object.prototype key is not a section start', () => {
    const t = 'Begin Form\n Begin\n  Begin constructor\n  End\n  Begin TextBox\n   FontName ="Zed"\n  End\n  Begin Section\n   Begin\n    Begin TextBox\n     Name ="T"\n    End\n   End\n  End\n End\nEnd\n';
    expect(ctl(convertAccessDesign(t, 'form').doc, 'T').props.FontName).toBe('Zed');
  });
  it('a second section of the same kind is dropped and noted', () => {
    const r = convertAccessDesign('Begin Form\n Begin\n  Begin FormHeader\n  End\n  Begin Section\n  End\n  Begin Section\n  End\n  Begin FormHeader\n  End\n  Begin FormFooter\n  End\n  Begin FormFooter\n  End\n End\nEnd\n', 'form');
    expect(r.notes).toEqual([{ code: 'sectionDropped', part: 'Section' }, { code: 'sectionDropped', part: 'FormHeader' }, { code: 'sectionDropped', part: 'FormFooter' }]);
  });
  it.each<[string, string, string | undefined]>([
    ['OldBorderStyle =0\n BorderLineStyle =3', 'BorderStyle', 'transparent'],
    ['OldBorderStyle =1\n BorderLineStyle =0', 'BorderStyle', undefined],
    ['OldBorderStyle =1\n BorderLineStyle =1', 'BorderStyle', 'dashed'],
    ['OldBorderStyle =1\n BorderLineStyle =3', 'BorderStyle', 'dotted'],
    ['BackStyle =0', 'BackStyle', 'transparent'],
    ['BackStyle =1', 'BackStyle', undefined],
    ['FontWeight =700', 'FontWeight', 'bold'],
    ['FontWeight =400', 'FontWeight', undefined],
    ['TextAlign =1', 'TextAlign', 'left'],
    ['TextAlign =2', 'TextAlign', 'center'],
    ['TextAlign =3', 'TextAlign', 'right'],
    ['TextAlign =9', 'TextAlign', undefined],
    ['ShowDatePicker =0', 'ShowDatePicker', 'never'],
    ['ShowDatePicker =1', 'ShowDatePicker', undefined], // the default is not written
    ['ShowDatePicker =2', 'ShowDatePicker', undefined],
    ['DecimalPlaces =255', 'DecimalPlaces', undefined],
    ['DecimalPlaces =2', 'DecimalPlaces', '2'],
    ['ForeColor =-2147483643', 'ForeColor', '#ffffff'],
  ])('enum conversion (undefined: the default is not written): %s', (text, prop, want: string | undefined) => {
    const c = ctl(convertAccessDesign(wrap(`Begin TextBox\n Name ="A"\n ${text}\nEnd`), 'form').doc, 'A');
    expect(c.props[prop]).toBe(want);
  });
  it('DefaultView and RowSourceType', () => {
    const v = (n: number) => convertAccessDesign(`Begin Form\n DefaultView =${n}\nEnd\n`, 'form');
    expect([0, 1, 2].map((n) => v(n).doc.props.DefaultView)).toEqual([undefined, 'continuous', 'datasheet']);   // single is the default
    expect(v(5).doc.props.DefaultView).toBeUndefined();
    expect(v(5).ignored.get('DefaultView')).toBe(1);
    const r = convertAccessDesign(wrap('Begin ComboBox\n Name ="V"\n RowSourceType ="Value List"\n RowSource ="a;b"\nEnd\nBegin ComboBox\n Name ="F"\n RowSourceType ="Field List"\n RowSource ="T"\nEnd'), 'form');
    expect(ctl(r.doc, 'V').props).toMatchObject({ RowSourceType: 'valueList', RowSource: 'a;b' });
    expect(ctl(r.doc, 'F').props.RowSourceType).toBeUndefined();
    expect(ctl(r.doc, 'F').props.RowSource).toBeUndefined();
    expect([r.ignored.get('RowSourceType'), r.ignored.get('RowSource')]).toEqual([1, 1]);
  });
  it('garbage values do not throw and do not leak a wrong type', () => {
    const r = convertAccessDesign(wrap('Begin TextBox\n Left ="abc"\n Top =-5\n Width =1e300\n Height =1.5\n Name = Begin\n  0x00\n End\n Caption = Begin\n  0x00\n End\n FontSize ="big"\n ForeColor ="red"\nEnd'), 'form');
    expect(validateDesignDoc(r.doc)).toEqual([]);
    const c = flat(r.doc)[0]!;
    for (const n of [c.left, c.top, c.width, c.height]) expect(Number.isSafeInteger(n) && n >= 0).toBe(true);
    expect(['undefined', 'number']).toContain(typeof c.props.FontSize);
    expect(c.props.ForeColor === undefined || /^#[0-9a-f]{6}$/.test(c.props.ForeColor as string)).toBe(true);
  });
  it('ValidationRule and DefaultValue are stored canonical, refused ones are kept and noted', () => {
    const r = convertAccessDesign(wrap('Begin TextBox\n Name ="A"\n ValidationRule =">0"\n DefaultValue ="=Date()"\nEnd\nBegin TextBox\n Name ="B"\n ValidationRule =">>"\nEnd'), 'form');
    expect(ctl(r.doc, 'A').props.ValidationRule).toBe(serializeCriteria(parseCanonical('>0', { criteria: true })));
    expect(ctl(r.doc, 'A').props.DefaultValue).toBe(serialize(parseCanonical('Date()')));
    expect(ctl(r.doc, 'B').props.ValidationRule).toBe('>>');
    expect(r.notes.filter((n) => n.code === 'expressionKept')).toEqual([{ code: 'expressionKept', part: 'B' }]);
  });
});

const mip = (v: number[]) => new Uint8Array(new Int32Array([...v, ...Array(14 - v.length).fill(0)]).buffer);
const dev = (orientation: number, paper: number) => { const b = new Uint8Array(64); new DataView(b.buffer).setInt16(44, orientation, true); new DataView(b.buffer).setInt16(46, paper, true); return b; };
const report = () => convertAccessDesign(fixture('reports/1.txt'), 'report');

describe('convertAccessDesign, reports', () => {
  it('the fixture report: sections, grouping, sources', () => {
    const r = report();
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(r.recordSource).toBe('Commandes');
    expect(r.doc.props.Width).toBe(22372);
    expect(r.doc.props.grouping).toEqual([{ expression: 'Client', order: 'asc', header: true, footer: true, keepTogether: 'no' }, { expression: 'Lot', order: 'asc', header: true, footer: true, keepTogether: 'no' }]);
    expect(r.doc.sections.map((s) => [s.kind, s.groupLevel])).toEqual([['reportHeader', undefined], ['pageHeader', undefined], ['groupHeader', 0], ['groupHeader', 1], ['detail', undefined], ['groupFooter', 1], ['groupFooter', 0], ['pageFooter', undefined], ['reportFooter', undefined]]);
    // Access's own sections (object model): the footer of level 1 is 1134 high, that of level 0 is 461 — the text holds the innermost first
    expect(r.doc.sections.slice(5, 7).map((s) => s.height)).toEqual([1134, 461]);
    expect(r.doc.sections[0]!.height).toBe(727);
    const sources = (i: number) => flattenControls(r.doc.sections[i]!.controls).map((c) => c.props.ControlSource).filter(Boolean);
    expect(sources(8)).toEqual([`=${serialize(parseCanonical('Sum([Montant])'))}`]);
    expect(sources(7)).toEqual([`=${serialize(parseCanonical('"Page " & [Page] & " sur " & [Pages]'))}`]);
    expect(sources(4)).toEqual(['N°', 'Montant', 'Le', 'Quantité', 'Remise', 'Poids', 'Taux', 'Lot']);
    expect(r.notes).toContainEqual({ code: 'pageDefault' });   // the committed fixture has no Prt blocks
    expect(r.doc.props.pageSetup).toBeUndefined();
    expect(r.doc.props.columns).toBeUndefined();
  });
  it('the document reads as a report: readReport finds the groups and no structural issue', () => {
    const spec = readReport(report().doc, []);
    expect(spec.grouping).toHaveLength(2);
    for (const i of [0, 1]) { expect(spec.groupHeaders[i]).toBeDefined(); expect(spec.groupFooters[i]).toBeDefined(); }
    expect(spec.issues.map((i) => i.code).filter((c) => c === 'groupingMalformed' || c === 'sectionIgnored' || c === 'unsupportedControl')).toEqual([]);
  });
  const rep = (levels: string, sections: string) => `Begin Report\n Begin\n${levels}\n${sections}\n End\nEnd\n`;
  const level = (src: string, extra = '') => `Begin BreakLevel\n ControlSource ="${src}"\n${extra}\nEnd`;
  it('two levels: headers first to last, footers last to first; sort order; keep together', () => {
    const r = convertAccessDesign(rep(`${level('A', 'GroupHeader = NotDefault\nGroupFooter = NotDefault\nSortOrder = NotDefault')}\n${level('B', 'GroupFooter = NotDefault\nKeepTogether =1')}\n${level('C')}`,
      'Begin BreakHeader\n Name ="hA"\nEnd\nBegin Section\nEnd\nBegin BreakFooter\n Name ="fB"\nEnd\nBegin BreakFooter\n Name ="fA"\nEnd'), 'report');
    expect((r.doc.props.grouping as GroupLevel[]).map((g) => [g.expression, g.order, g.header, g.footer, g.keepTogether])).toEqual([['A', 'desc', true, true, 'no'], ['B', 'asc', false, true, 'wholeGroup'], ['C', 'asc', false, false, 'no']]);
    expect(r.doc.sections.map((s) => [s.kind, s.groupLevel])).toEqual([['groupHeader', 0], ['detail', undefined], ['groupFooter', 1], ['groupFooter', 0]]);
  });
  it('sections and levels that do not match', () => {
    const r = convertAccessDesign(rep(level('A', 'GroupHeader = NotDefault\nGroupFooter = NotDefault'), 'Begin BreakHeader\nEnd\nBegin BreakHeader\nEnd\nBegin Section\nEnd'), 'report');
    expect(r.doc.sections.map((s) => s.kind)).toEqual(['groupHeader', 'detail']);
    expect(r.notes).toContainEqual({ code: 'sectionDropped', part: 'BreakHeader' });
    expect((r.doc.props.grouping as GroupLevel[])[0]).toMatchObject({ header: true, footer: false });
    expect(readReport(r.doc, []).issues.map((i) => i.code)).not.toContain('sectionIgnored');
  });
  it('group on / interval are counted; an expression key is canonical, else kept and noted; no detail: an empty one is made', () => {
    const r = convertAccessDesign(rep(`${level('=Year([Le])', 'GroupOn =3\nGroupInterval =2')}\n${level('=Nope((')}`, 'Begin PageHeader\nEnd'), 'report');
    expect(r.ignored.get('GroupOn')).toBe(1);
    expect(r.ignored.get('GroupInterval')).toBe(1);
    expect((r.doc.props.grouping as GroupLevel[]).map((g) => g.expression)).toEqual([`=${serialize(parseCanonical('Year([Le])'))}`, '=Nope((']);
    expect(r.notes).toContainEqual({ code: 'expressionKept', part: 'grouping' });
    expect(r.doc.sections.map((s) => s.kind)).toEqual(['pageHeader', 'detail']);
  });
  it('a level is not a default block, and a second single section is dropped', () => {
    const r = convertAccessDesign(rep(`${level('A', 'SortOrder = NotDefault')}\n${level('B')}`, 'Begin Section\nEnd\nBegin Section\nEnd'), 'report');
    expect((r.doc.props.grouping as GroupLevel[]).map((g) => g.order)).toEqual(['desc', 'asc']);
    expect(r.notes).toContainEqual({ code: 'sectionDropped', part: 'Section' });
  });
  const HF = 'GroupHeader = NotDefault\nGroupFooter = NotDefault';
  const clean = (r: ReturnType<typeof convertAccessDesign>) => readReport(r.doc, []).issues.map((i) => i.code).filter((c) => c === 'groupingMalformed' || c === 'sectionIgnored');
  it('a level without a key is removed with its sections; later levels are renumbered', () => {
    const noKey = `Begin BreakLevel\n${HF}\nEnd`;
    const emptyKey = `Begin BreakLevel\n ControlSource =""\n${HF}\nEnd`;
    for (const mid of [noKey, emptyKey]) {
      const hs = ['hA', 'hMid', 'hC'].map((n) => `Begin BreakHeader\n Begin\n  Begin TextBox\n   Name ="${n}"\n  End\n End\nEnd`).join('\n');
      const fs = ['fC', 'fMid', 'fA'].map((n) => `Begin BreakFooter\n Begin\n  Begin TextBox\n   Name ="${n}"\n  End\n End\nEnd`).join('\n');
      const r = convertAccessDesign(rep(`${level('A', HF)}\n${mid}\n${level('C', HF)}`, `${hs}\nBegin Section\nEnd\n${fs}`), 'report');
      expect((r.doc.props.grouping as GroupLevel[]).map((g) => g.expression)).toEqual(['A', 'C']);
      expect(r.doc.sections.map((s) => [s.kind, s.groupLevel, s.controls[0]?.name])).toEqual([['groupHeader', 0, 'hA'], ['groupHeader', 1, 'hC'], ['detail', undefined, undefined], ['groupFooter', 1, 'fC'], ['groupFooter', 0, 'fA']]);
      expect(r.notes.filter((n) => n.code === 'sectionDropped' && n.part === 'BreakLevel')).toHaveLength(1);
      expect(validateDesignDoc(r.doc)).toEqual([]);
      expect(clean(r)).toEqual([]);
    }
  });
  it('levels beyond the tenth are removed with their sections', () => {
    const names = 'ABCDEFGHIJKL'.split('');
    const r = convertAccessDesign(rep(names.map((n) => level(n, HF)).join('\n'), `${names.map(() => 'Begin BreakHeader\nEnd').join('\n')}\nBegin Section\nEnd\n${names.map(() => 'Begin BreakFooter\nEnd').join('\n')}`), 'report');
    expect((r.doc.props.grouping as GroupLevel[]).map((g) => g.expression)).toEqual(names.slice(0, 10));
    expect(r.notes.filter((n) => n.code === 'sectionDropped' && n.part === 'BreakLevel')).toHaveLength(2);
    expect(r.doc.sections).toHaveLength(21);
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(clean(r)).toEqual([]);
  });
  it('a level without SortOrder is ascending', () => {
    const r = convertAccessDesign(rep('Begin BreakLevel\n ControlSource ="A"\nEnd', 'Begin Section\nEnd'), 'report');
    expect((r.doc.props.grouping as GroupLevel[])[0]!.order).toBe('asc');
  });
  it('page setup from the Prt blocks', () => {
    const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString('hex')}`;
    const r = convertAccessDesign(`Begin Report\n PrtMip = Begin\n  ${hex(mip([1440, 720, 1440, 720, 0, 0, 0, 1, 1]))}\n End\n PrtDevMode = Begin\n  ${hex(dev(2, 1))}\n End\n Begin\n  Begin Section\n  End\n End\nEnd\n`, 'report');
    expect(r.doc.props.pageSetup).toEqual({ orientation: 'landscape', paper: 'letter', margins: { left: 1440, top: 720, right: 1440, bottom: 720 } });
    expect(r.doc.props.columns).toBeUndefined();
    expect(r.notes).not.toContainEqual({ code: 'pageDefault' });
    expect(r.ignored.has('PrtMip')).toBe(false);
  });
  it('several columns reach the document', () => {
    const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString('hex')}`;
    const r = convertAccessDesign(`Begin Report\n PrtMip = Begin\n  ${hex(mip([567, 567, 567, 567, 0, 0, 0, 1, 2, 0, 100]))}\n End\n Begin\n  Begin Section\n  End\n End\nEnd\n`, 'report');
    expect(r.doc.props.columns).toEqual({ count: 2, spacing: 100, across: false });
  });
});

describe('control layouts', () => {
  type Box = [number, number, number, number];
  const LAY = (id: number, rs: number, re: number, cs: number, ce: number) => `     GroupTable =${id}\n     LayoutGroup =${id}\n${rs ? `     RowStart =${rs}\n` : ''}${re ? `     RowEnd =${re}\n` : ''}${cs ? `     ColumnStart =${cs}\n` : ''}${ce ? `     ColumnEnd =${ce}\n` : ''}`;
  const blk = (type: string, name: string, [l, t, w, h]: Box, extra = '') => `    Begin ${type}\n     Name ="${name}"\n     Left =${l}\n     Top =${t}\n     Width =${w}\n     Height =${h}\n${extra}    End\n`;
  const section = (kind: string, height: number, ...blocks: string[]) => `  Begin ${kind}\n   Height =${height}\n   Begin\n${blocks.join('')}   End\n  End\n`;
  const frm = (...sections: string[]) => `Begin Form\n Begin\n${sections.join('')} End\nEnd\n`;
  const members = (d: DesignDoc) => flat(d).filter((c) => c.props.LayoutID !== undefined).map((c) => c.name);
  const untouched = (d: DesignDoc) => flat(d).every((c) => c.props.LayoutID === undefined);

  // Stacked, no gap between cells, 30 twips of padding round each control: label column 70..1130, control column 1130..3220, rows of 330.
  const stackedText = frm(section('Section', 2000,
    blk('Label', 'L0', [100, 100, 1000, 270], LAY(5, 0, 0, 0, 0)), blk('TextBox', 'T0', [1160, 100, 2000, 270], LAY(5, 0, 0, 1, 1)),
    blk('Label', 'L1', [100, 430, 1000, 270], LAY(5, 1, 1, 0, 0)), blk('TextBox', 'T1', [1160, 430, 2000, 270], LAY(5, 1, 1, 1, 1)),
    blk('Label', 'L2', [100, 760, 1000, 270], LAY(5, 2, 2, 0, 0)), blk('TextBox', 'Tall', [1160, 760, 2000, 600], LAY(5, 2, 3, 1, 1)),
    blk('EmptyCell', 'E', [100, 1090, 1000, 270], `${LAY(5, 3, 3, 0, 0)}     BackColor =255\n`)));
  it('a stacked layout: grid, members tagged, empty cell, no layout property counted, positions kept', () => {
    const r = convertAccessDesign(stackedText, 'form');
    expect(validateDesignDoc(r.doc)).toEqual([]);
    const [l] = readLayouts(r.doc);
    expect(readLayouts(r.doc)).toHaveLength(1);
    expect(l).toMatchObject({ id: 'L1', kind: 'stacked', left: 70, tops: { detail: 70 }, cols: [1000, 2000], rowGap: 0, colGap: 0 });
    expect(l!.rows).toEqual([{ section: 'detail', height: 270 }, { section: 'detail', height: 270 }, { section: 'detail', height: 270 }, { section: 'detail', height: 270 }]);
    expect(l!.cells.find((c) => c.control === 'Tall')).toEqual({ row: 2, col: 1, rowSpan: 2, control: 'Tall' });
    expect(l!.cells.find((c) => c.control === null)).toMatchObject({ row: 3, col: 0, props: { BackColor: '#ff0000', LeftPadding: 30, TopPadding: 30, RightPadding: 30, BottomPadding: 30 } });
    expect(members(r.doc).sort()).toEqual(['L0', 'L1', 'L2', 'T0', 'T1', 'Tall']);
    expect(ctl(r.doc, 'Tall')).toMatchObject({ left: 1160, top: 760, width: 2000, height: 600, props: { LayoutID: 'L1' } });
    expect(ctl(r.doc, 'T1')).toMatchObject({ left: 1160, top: 430, width: 2000, height: 270 });
    for (const n of ['GroupTable', 'LayoutGroup', 'RowStart', 'RowEnd', 'ColumnStart', 'ColumnEnd']) expect(r.ignored.has(n)).toBe(false);
    expect(r.layouts).toEqual({ carried: 1, left: [], shift: 0 });
    expect(reflow(r.doc)).toBe(r.doc);   // a later reflow (the designer's, the run time's) moves nothing
  });
  it('an attached label nested in its control is a member too', () => {
    const nested = frm(section('Section', 800, `    Begin TextBox\n     Name ="T"\n     Left =1160\n     Top =100\n     Width =2000\n     Height =270\n${LAY(1, 0, 0, 1, 1)}     Begin\n${blk('Label', 'LT', [100, 100, 1000, 270], LAY(1, 0, 0, 0, 0))}     End\n    End\n`));
    const r = convertAccessDesign(nested, 'form');
    expect(readLayouts(r.doc)[0]!.cells.map((c) => c.control).sort()).toEqual(['LT', 'T']);
    expect(r.ignored.has('GroupTable')).toBe(false);
  });
  it('a tabular layout over the form header and the detail', () => {
    const d = convertAccessDesign(frm(
      section('FormHeader', 500, blk('Label', 'H0', [100, 100, 1000, 270], LAY(3, 0, 0, 0, 0)), blk('Label', 'H1', [1160, 100, 2000, 270], LAY(3, 0, 0, 1, 1))),
      section('Section', 500, blk('TextBox', 'D0', [100, 100, 1000, 270], LAY(3, 1, 1, 0, 0)), blk('TextBox', 'D1', [1160, 100, 2000, 270], LAY(3, 1, 1, 1, 1)))), 'form').doc;
    expect(validateDesignDoc(d)).toEqual([]);
    expect(readLayouts(d)).toMatchObject([{ id: 'L1', kind: 'tabular', left: 70, tops: { formHeader: 70, detail: 70 }, cols: [1000, 2000], rows: [{ section: 'formHeader', height: 270 }, { section: 'detail', height: 270 }] }]);
    expect(reflow(d)).toBe(d);
  });
  it('a layout over two sections that holds a control in the first one is stacked', () => {
    const d = convertAccessDesign(frm(
      section('FormHeader', 500, blk('Label', 'H0', [100, 100, 1000, 270], LAY(3, 0, 0, 0, 0)), blk('TextBox', 'H1', [1160, 100, 2000, 270], LAY(3, 0, 0, 1, 1))),
      section('Section', 500, blk('Label', 'D0', [100, 100, 1000, 270], LAY(3, 1, 1, 0, 0)), blk('TextBox', 'D1', [1160, 100, 2000, 270], LAY(3, 1, 1, 1, 1)))), 'form').doc;
    expect(readLayouts(d).map((l) => l.kind)).toEqual(['stacked']);
  });
  it('two rows of headings over the detail row are stacked, as Access says', () => {
    const d = convertAccessDesign(frm(
      section('FormHeader', 800, blk('Label', 'H0', [100, 100, 1000, 270], LAY(3, 0, 0, 0, 0)), blk('Label', 'H1', [100, 430, 1000, 270], LAY(3, 1, 1, 0, 0))),
      section('Section', 500, blk('TextBox', 'D0', [100, 100, 1000, 270], LAY(3, 2, 2, 0, 0)))), 'form').doc;
    expect(readLayouts(d).map((l) => l.kind)).toEqual(['stacked']);
  });
  it('paddings other than 30 are inside the cells', () => {
    const pad = (l: number, t: number, r: number, b: number) => `     LeftPadding =${l}\n     TopPadding =${t}\n     RightPadding =${r}\n     BottomPadding =${b}\n`;
    const d = convertAccessDesign(frm(section('Section', 1000,
      blk('TextBox', 'A', [100, 160, 500, 200], LAY(1, 0, 0, 0, 0) + pad(0, 60, 0, 60)), blk('TextBox', 'B', [100, 480, 500, 200], LAY(1, 1, 1, 0, 0) + pad(0, 60, 0, 60)))), 'form').doc;
    expect(readLayouts(d)).toMatchObject([{ left: 100, tops: { detail: 100 }, cols: [500], rows: [{ height: 200 }, { height: 200 }] }]);
    expect(ctl(d, 'B')).toMatchObject({ left: 100, top: 480, width: 500, height: 200 });
    expect(reflow(d)).toBe(d);
  });
  it('a slot no cell covers: the layout is left out, its properties are counted, the controls keep their place', () => {
    const r = convertAccessDesign(frm(section('Section', 1000, blk('TextBox', 'A', [100, 100, 500, 200], LAY(1, 0, 0, 0, 0)), blk('TextBox', 'B', [700, 430, 500, 200], LAY(1, 1, 1, 1, 1)))), 'form');
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(r.doc.props.Layouts).toBeUndefined();
    expect(untouched(r.doc)).toBe(true);
    expect(ctl(r.doc, 'B')).toMatchObject({ left: 700, top: 430 });
    expect(r.layouts).toEqual({ carried: 0, left: ['slots'], shift: 0 });
    expect([r.ignored.get('GroupTable'), r.ignored.get('LayoutGroup'), r.ignored.get('RowEnd'), r.ignored.get('ColumnEnd')]).toEqual([2, 2, 1, 1]);
  });
  it('cells that do not meet where Access put them: left out, counted', () => {
    const r = convertAccessDesign(frm(section('Section', 1000, blk('TextBox', 'A', [100, 100, 500, 200], LAY(1, 0, 0, 0, 0)), blk('TextBox', 'B', [900, 100, 500, 200], LAY(1, 0, 0, 1, 1)))), 'form');   // 230 twips between them
    expect(r.layouts.left).toEqual(['fit']);
    expect(r.ignored.get('GroupTable')).toBe(2);
    expect(r.doc.props.Layouts).toBeUndefined();
  });
  it('a member inside a tab page, or a section the import drops: left out, counted', () => {
    const tab = `    Begin Tab\n     Name ="Tb"\n     Left =0\n     Top =0\n     Width =3000\n     Height =900\n     Begin\n      Begin Page\n       Name ="P"\n       Begin\n${blk('TextBox', 'In', [100, 100, 500, 200], LAY(1, 1, 1, 0, 0))}       End\n      End\n     End\n    End\n`;
    const a = convertAccessDesign(frm(section('Section', 1000, tab, blk('TextBox', 'A', [100, 100, 500, 200], LAY(1, 0, 0, 0, 0)))), 'form');
    expect(a.layouts.left).toEqual(['nested']);
    expect(a.ignored.get('GroupTable')).toBe(2);
    const b = convertAccessDesign(frm(section('Section', 1000, blk('TextBox', 'A', [100, 100, 500, 200], LAY(1, 0, 0, 0, 0))), section('PageHeader', 500, blk('TextBox', 'P', [100, 100, 500, 200], LAY(1, 1, 1, 0, 0)))), 'form');
    expect(b.layouts.left).toEqual(['dropped']);
    expect(b.ignored.get('GroupTable')).toBe(1);   // the dropped section's members were never counted
  });
  it('malformed numbers: left out; an id that is not a whole number is no layout', () => {
    const r = convertAccessDesign(frm(section('Section', 1000, blk('TextBox', 'A', [100, 100, 500, 200], LAY(1, 0, 0, 0, 0)), blk('TextBox', 'B', [700, 100, 500, 200], '     GroupTable =1\n     ColumnStart =-1\n     ColumnEnd =1\n'))), 'form');
    expect(r.layouts.left).toEqual(['number']);
    const s = convertAccessDesign(frm(section('Section', 1000, blk('TextBox', 'A', [100, 100, 500, 200], '     GroupTable =1.5\n'))), 'form');
    expect(s.layouts).toEqual({ carried: 0, left: [], shift: 0 });
    expect(s.ignored.get('GroupTable')).toBe(1);
  });
  it('two layouts in one form get their own ids', () => {
    const r = convertAccessDesign(frm(section('Section', 2000,
      blk('TextBox', 'A', [100, 100, 500, 200], LAY(4, 0, 0, 0, 0)), blk('TextBox', 'B', [100, 360, 500, 200], LAY(4, 1, 1, 0, 0)),
      blk('TextBox', 'C', [2000, 100, 700, 200], LAY(9, 0, 0, 0, 0)), blk('TextBox', 'D', [2000, 360, 700, 200], LAY(9, 1, 1, 0, 0)))), 'form');
    expect(readLayouts(r.doc).map((l) => [l.id, l.cells.map((c) => c.control)])).toEqual([['L1', ['A', 'B']], ['L2', ['C', 'D']]]);
    expect([ctl(r.doc, 'A'), ctl(r.doc, 'C')].map((c) => c.props.LayoutID)).toEqual(['L1', 'L2']);
    expect(r.layouts.carried).toBe(2);
  });
  it('a renamed control is named by its BaseCraft name in the cells', () => {
    const r = convertAccessDesign(frm(section('Section', 1000, blk('TextBox', 'A', [100, 100, 500, 200], LAY(1, 0, 0, 0, 0)), blk('TextBox', 'a', [100, 360, 500, 200], LAY(1, 1, 1, 0, 0)))), 'form');
    expect(readLayouts(r.doc)[0]!.cells.map((c) => c.control)).toEqual(['A', 'a1']);
  });
  it('a report: layouts in a group header, the detail and a group footer, with the group level; a dropped level takes its layout out', () => {
    const lvl = (src: string) => `Begin BreakLevel\n ControlSource ="${src}"\n GroupHeader = NotDefault\n GroupFooter = NotDefault\nEnd`;
    const sec = (type: string, ...b: string[]) => `Begin ${type}\n Height =600\n Begin\n${b.join('')} End\nEnd`;
    const text = (levels: string) => `Begin Report\n Begin\n${levels}\n${sec('BreakHeader', blk('Label', 'GH', [100, 100, 1000, 270], LAY(2, 0, 0, 0, 0)))}\n${sec('Section', blk('TextBox', 'D', [100, 100, 1000, 270], LAY(3, 0, 0, 0, 0)))}\n${sec('BreakFooter', blk('TextBox', 'GF', [100, 100, 1000, 270], LAY(4, 0, 0, 0, 0)))}\n End\nEnd\n`;
    const r = convertAccessDesign(text(lvl('G')), 'report');
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(readLayouts(r.doc).map((l) => Object.keys(l.tops))).toEqual([['groupHeader:0'], ['detail'], ['groupFooter:0']]);
    expect(reflow(r.doc)).toBe(r.doc);
    const gone = convertAccessDesign(text(lvl('')), 'report');   // a level without a key goes with its sections
    expect(readLayouts(gone.doc).map((l) => Object.keys(l.tops))).toEqual([['detail']]);
    expect(gone.layouts).toEqual({ carried: 1, left: [], shift: 0 });
    expect(gone.ignored.get('GroupTable')).toBeUndefined();   // the dropped sections' controls were never counted
  });
});
