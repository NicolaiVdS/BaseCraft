import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertAccessDesign } from './access-design';
import { MAX_PIVOT_XML, pivotFieldNames, readPivotChart } from './access-pivot-chart';
import { flattenControls, validateDesignDoc } from './design/model';

// The real XML of Northwind's forms (Microsoft's sample template: its design text is not in this repository), by form number of the export, from
// tests/fixtures/access/northwind-pivot-forms.json when the owner's copy is there (untracked, ignored); those tests are skipped without it.
// The synthetic tests below have the same structures: the x: prefix, empty elements, the PLTotal list and TotalNumber as an index.
const REAL_FILE = join(__dirname, '../../tests/fixtures/access/northwind-pivot-forms.json');
const HAVE_REAL = fs.existsSync(REAL_FILE);
const REAL = HAVE_REAL ? (JSON.parse(fs.readFileSync(REAL_FILE, 'utf8')) as {
  forms: Record<string, { DefaultView: number; RecordSource: string; PivotChartXML: string | null; PivotTableXML: string | null }> }).forms : {};
const real = (n: number) => readPivotChart(REAL[n]!.PivotChartXML!, REAL[n]!.PivotTableXML!)!;

const field = (name: string, extra: string) => `<x:PivotField><x:Name>${name}</x:Name>${extra}</x:PivotField>`;
const table = (fields: string[], more = '') => `<xml><x:PivotTable>${fields.join('')}${more}</x:PivotTable></xml>`;
const chart = (type = 'Column', sub = 'Clustered', size = '<x:Width>33867</x:Width><x:Height>20320</x:Height>') =>
  `<xml><x:ChartSpace>${size}<x:Chart><x:PlotArea><x:Graph><x:SubType>${sub}</x:SubType><x:Type>${type}</x:Type></x:Graph></x:PlotArea></x:Chart></x:ChartSpace></xml>`;
const dataField = (name: string, parent = 'Amount', plname = 'Total1') => field(name, `<x:PLName>${plname}</x:PLName><x:Orientation>Data</x:Orientation><x:ParentField>${parent}</x:ParentField>`);
const rowField = (name: string) => field(name, '<x:Orientation>Row</x:Orientation>');
const codes = (r: { lost: { code: string }[] }) => r.lost.map((l) => l.code);

describe.skipIf(!HAVE_REAL)('readPivotChart on the real Northwind forms', () => {
  it('Product Category Sales by Month (15): months in rows, Category in columns, Sum of SumOfQuantity', () => {
    const r = real(15);
    expect(r.props).toEqual({ ChartType: 'columnClustered', ChartAxis: ['Order Date'], ChartValues: [{ field: 'SumOfQuantity', agg: 'sum' }], ChartLegend: 'Category', ChartDateGroup: 'month' });
    expect(r.ratio).toBeCloseTo(1.667, 2);
    expect(codes(r)).toEqual(['yearsAdded', 'style']);
  });
  it('17, 18, 19, 26', () => {
    expect(real(17).props).toMatchObject({ ChartAxis: ['Order Date'], ChartValues: [{ field: 'Amount', agg: 'sum' }], ChartLegend: 'Category', ChartDateGroup: 'month' });
    // 18: Years in rows; its Sum field has TotalNumber 1, which is an index in the pivot's total list (whose Count entry belongs to another field), not Count
    expect(real(18).props).toMatchObject({ ChartAxis: ['Order Date'], ChartValues: [{ field: 'Amount', agg: 'sum' }], ChartLegend: 'Product Name', ChartDateGroup: 'year' });
    expect(real(19).props).toEqual({ ChartType: 'columnClustered', ChartAxis: ['Employee Name'], ChartValues: [{ field: 'SumOfQuantity', agg: 'sum' }], ChartLegend: 'Product Name' });
    expect(real(26).props).toMatchObject({ ChartType: 'line', ChartAxis: ['Shipped Date'], ChartValues: [{ field: 'Sale Amount', agg: 'sum' }], ChartLegend: 'Last Name', ChartDateGroup: 'month' });
  });
  it('the pseudo-field Data is recognised by its structure; every field a chart reads is a field of its pivot table', () => {
    for (const n of [15, 17, 18, 19, 26]) {
      const fields = pivotFieldNames(REAL[n]!.PivotTableXML!);
      expect(real(n).fields.every((f) => fields.has(f.toLowerCase()))).toBe(true);
    }
  });
});

// What form 15 (months in rows, Category in columns, Sum of SumOfQuantity) and a PivotTable-only form have, as the real files have it
const NW_CHART = chart('Column', 'Clustered', '<x:OWCVersion>12.0.0.3614         </x:OWCVersion><x:Width>33867</x:Width><x:Height>20320</x:Height><x:AllowPropertyBrowser/>');
const NW_TABLE = table([
  field('Order Date', '<x:ParentField>Years</x:ParentField><x:GroupType>Seconds</x:GroupType>'),
  field('Category', '<x:Orientation>Column</x:Orientation><x:EncodedType>adLongVarWChar</x:EncodedType><x:Expanded/>'),
  field('Months', '<x:BaseField>Order Date</x:BaseField><x:GroupType>Months</x:GroupType><x:Orientation>Row</x:Orientation><x:Expanded/>'),
  field('Data', '<x:Orientation>Column</x:Orientation><x:Position>-1</x:Position><x:DataField/>'),
  field('Sum of SumOfQuantity', '<x:PLName>Total2</x:PLName><x:TotalNumber>1</x:TotalNumber><x:Orientation>Data</x:Orientation><x:Position>1</x:Position><x:ParentField>SumOfQuantity</x:ParentField>'),
], '<x:PLTotal><x:Name>Total1</x:Name><x:Caption>Count of Product Name</x:Caption><x:ParentField>Product Name</x:ParentField><x:TotalNumber>0</x:TotalNumber><x:Operator>Count</x:Operator></x:PLTotal>');
const PT_TABLE = table([field('Product Name', '<x:Orientation>Row</x:Orientation>'), field('Years', '<x:BaseField>Order Date</x:BaseField><x:GroupType>Years</x:GroupType><x:Orientation>Column</x:Orientation>'), dataField('Sum of Sales', 'Sales')]);

describe('readPivotChart on the structures of the real forms', () => {
  it('months in rows, Category in columns, Sum of SumOfQuantity; the Data pseudo-field and the Count entry of another field change nothing', () => {
    const r = readPivotChart(NW_CHART, NW_TABLE)!;
    expect(r.props).toEqual({ ChartType: 'columnClustered', ChartAxis: ['Order Date'], ChartValues: [{ field: 'SumOfQuantity', agg: 'sum' }], ChartLegend: 'Category', ChartDateGroup: 'month' });
    expect(r.ratio).toBeCloseTo(1.667, 2);
    expect(codes(r)).toEqual(['yearsAdded', 'style']);   // TotalNumber 1 is the index of the field's own (absent) total, not Count
  });
});

describe('readPivotChart', () => {
  const t = (...more: string[]) => table([rowField('Cat'), dataField('Sum of Amount'), ...more]);
  it('types, stacking, and what is left out', () => {
    expect(readPivotChart(chart('Bar', 'Stacked'), t())!.props).toMatchObject({ ChartType: 'barStacked', ChartAxis: ['Cat'] });
    expect(readPivotChart(chart('Line', 'Standard'), t())!.props).toMatchObject({ ChartType: 'line' });
    expect(readPivotChart(chart('Area', 'Stacked100'), t())!.props).toMatchObject({ ChartType: 'areaStacked100' });
    expect(readPivotChart(chart('Pie', ''), t())!.props.ChartType).toBe('pie');
    const odd = readPivotChart(chart('Stock', ''), t(field('Region', '<x:Orientation>Filter</x:Orientation>')))!;
    expect(odd.props.ChartType).toBe('columnClustered');
    expect(odd.lost).toEqual([{ code: 'otherType', args: ['Stock'] }, { code: 'filters' }, { code: 'style' }]);
    expect(readPivotChart(chart('7', ''), t())!.lost[0]).toEqual({ code: 'otherType', args: ['7'] });   // a number: not guessed
  });
  it('scatter and bubble keep their type, with the records themselves as points', () => {
    const r = readPivotChart(chart('Scatter', ''), t())!;
    expect(r.props).toMatchObject({ ChartType: 'scatter', ChartValues: [{ field: 'Amount', agg: 'none' }] });
    expect(codes(r)).toContain('rawPoints');
    expect(readPivotChart(chart('Bubble', ''), t())!.props.ChartType).toBe('bubble');
  });
  it('the function of a total is the Operator of its PLTotal entry, none is Sum; an unmapped one is summed and said', () => {
    const total = (name: string, op: string) => `<x:PLTotal><x:Name>${name}</x:Name><x:Operator>${op}</x:Operator></x:PLTotal>`;
    const agg = (op: string) => readPivotChart(chart(), table([rowField('Cat'), dataField('Sum of Amount')], total('Total1', op)))!;
    expect(agg('Count').props.ChartValues[0]!.agg).toBe('count');
    expect(agg('Average').props.ChartValues[0]!.agg).toBe('avg');
    expect(agg('Max').props.ChartValues[0]!.agg).toBe('max');
    const sd = agg('StdDev');
    expect(sd.props.ChartValues[0]!.agg).toBe('sum');
    expect(sd.lost[0]).toEqual({ code: 'total', args: ['StdDev'] });
    expect(readPivotChart(chart(), table([rowField('Cat'), dataField('Count of Amount')]))!.props.ChartValues[0]!.agg).toBe('count');   // no entry: the caption, by word
    expect(readPivotChart(chart(), table([rowField('Cat'), dataField('Counter')]))!.props.ChartValues[0]!.agg).toBe('sum');
  });
  it('a data field without its source field is not a column; a field named Data is a field unless it is the pseudo-field', () => {
    const r = readPivotChart(chart(), table([rowField('Cat'), dataField('Sum of Amount'), field('Sum of X', '<x:Orientation>Data</x:Orientation>')]))!;
    expect(r.props.ChartValues).toHaveLength(1);
    expect(codes(r)).toContain('dataNoField');
    const named = readPivotChart(chart(), table([rowField('Data'), dataField('Sum of Amount'), field('Data', '<x:Orientation>Column</x:Orientation><x:Position>-1</x:Position><x:DataField/>')]))!;
    expect(named.props.ChartAxis).toEqual(['Data']);
  });
  it('reads any prefix, attributes, entities; refuses a huge text and anything that plots nothing', () => {
    const p = (s: string) => s.replaceAll('x:', 'ss:');
    expect(readPivotChart(p(chart()), p(t()))!.props.ChartAxis).toEqual(['Cat']);
    const attrs = t().replace('<x:Name>Cat', '<x:Name lang="en">Cat').replace('</x:Name>', '</x:Name >');
    expect(readPivotChart(chart(), attrs)!.props.ChartAxis).toEqual(['Cat']);
    const amp = readPivotChart(chart(), table([rowField('R&amp;D &lt;1&gt;'), dataField('Sum of A&amp;B', 'A&amp;B')]))!;
    expect(amp.props).toMatchObject({ ChartAxis: ['R&D <1>'], ChartValues: [{ field: 'A&B' }] });
    expect(readPivotChart(chart() + ' '.repeat(MAX_PIVOT_XML), t())).toBeNull();
    expect(readPivotChart('<xml/>', t())).toBeNull();
    expect(readPivotChart(chart(), table([]))).toBeNull();
    expect(readPivotChart(chart(), table([rowField('Cat')]))).toBeNull();   // no data field
  });
  it('a field name with ; or | stays whole', () => {
    expect(readPivotChart(chart(), table([rowField('A;B|C'), dataField('Sum of Amount')]))!.props.ChartAxis).toEqual(['A;B|C']);
  });
});

describe('a form whose view is a PivotChart', () => {
  const q = (s: string) => s.replaceAll('"', '\\"').replaceAll('\n', '\\015\\012');   // as SaveAsText writes it
  const xml = (s: string) => ' PivotChartXML ="' + q(s) + '"\n';
  const tbl = (s: string) => ' PivotTableXML ="' + q(s) + '"\n';
  const form = (head: string, controls = '') => convertAccessDesign(`Begin Form\n Width =5400\n${head} Begin\n  Begin Section\n   Height =1000\n   Begin\n${controls}   End\n  End\n End\nEnd\n`, 'form');
  const box = (type: string, name: string, source?: string) => `    Begin ${type}\n     Name ="${name}"\n${source ? `     ControlSource ="${source}"\n` : ''}    End\n`;
  const NW = { chart: NW_CHART, table: NW_TABLE };
  const kids = (r: ReturnType<typeof form>) => flattenControls(r.doc.sections[0]!.controls);
  it('with the real Northwind XML: a chart over the detail section, sized by the chart, with its note', () => {
    const r = form(xml(NW.chart) + tbl(NW.table) + ' Tag ="PivotChart"\n');
    const c = kids(r).find((k) => k.kind === 'chart')!;
    expect(c).toMatchObject({ name: 'PivotChart', left: 0, top: 0, width: 5400, height: 3240, props: { ChartType: 'columnClustered', ChartLegend: 'Category', ChartDateGroup: 'month' } });
    expect(validateDesignDoc(r.doc)).toEqual([]);
    expect(r.notes.find((n) => n.code === 'pivotChart')).toMatchObject({ part: expect.stringContaining('Order Date by month, series Category, sum of SumOfQuantity'), fields: ['Order Date', 'Category', 'SumOfQuantity'] });
    expect([...r.ignored.keys()]).not.toContain('PivotChartXML');
  });
  it('a DefaultView 4 or Tag trigger hides only the controls bound to pivot fields (and their labels); the form keeps its own', () => {
    const r = form(xml(NW.chart) + tbl(NW.table) + ' DefaultView =4\n', box('TextBox', 'Category', 'Category') + box('Label', 'Category_Label') + box('TextBox', 'Notes', 'Notes') + box('Label', 'Other'));
    const visible = (n: string) => kids(r).find((k) => k.name === n)!.props.Visible;
    expect([visible('Category'), visible('Category_Label'), visible('Notes'), visible('Other')]).toEqual([false, false, undefined, undefined]);
    expect(r.notes.find((n) => n.code === 'pivotHidden')!.n).toBe(2);
  });
  it('controls that are all pivot fields are the chart too, all hidden; none, or labels only, is not that', () => {
    const all = form(xml(NW.chart) + tbl(NW.table), box('TextBox', 'Category', 'Category') + box('TextBox', 'SumOfQuantity', 'SumOfQuantity') + box('Label', 'Title'));
    expect(kids(all).filter((k) => k.kind !== 'chart').every((k) => k.props.Visible === false)).toBe(true);
    expect(kids(all).some((k) => k.kind === 'chart')).toBe(true);
    expect(kids(form(xml(NW.chart) + tbl(NW.table), box('Label', 'Title'))).some((k) => k.kind === 'chart')).toBe(false);
    expect(kids(form(xml(NW.chart) + tbl(NW.table))).some((k) => k.kind === 'chart')).toBe(false);
    expect(kids(form(xml(NW.chart) + tbl(NW.table), box('TextBox', 'Category', 'Category') + box('TextBox', 'Notes', 'Notes'))).some((k) => k.kind === 'chart')).toBe(false);
  });
  it('a PivotTable form (DefaultView 3, or only pivot fields) says it is not carried, and keeps its controls', () => {
    const t3 = form(tbl(PT_TABLE) + ' DefaultView =3\n', box('TextBox', 'Notes', 'Notes'));
    expect(t3.notes.map((n) => n.code)).toEqual(['pivotTable']);
    expect(kids(t3).map((k) => k.kind)).toEqual(['textBox']);
    const ds = form(tbl(PT_TABLE), box('TextBox', 'Product Name', 'Product Name'));
    expect(ds.notes.map((n) => n.code)).toEqual(['pivotTable']);
    expect(form(tbl(PT_TABLE), box('TextBox', 'Notes', 'Notes')).notes).toEqual([]);   // an ordinary form that happens to hold a pivot table
  });
  it('a PivotChart that cannot be read says so, and the form is still made', () => {
    const r = form(xml('<xml/>') + tbl('<xml/>') + ' Tag ="PivotChart"\n');
    expect(r.notes.map((n) => n.code)).toContain('pivotChartNotRead');
    expect(validateDesignDoc(r.doc)).toEqual([]);
  });
});
