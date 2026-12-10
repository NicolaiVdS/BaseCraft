import { describe, expect, it } from 'vitest';
import { convertAccessDesign } from './access-design';
import { readFieldBlock } from './access-modern-chart';

// The text Access 365 itself wrote (hidden, CreateControl 133 then SaveAsText) for a modern chart set through its object model:
// type 1 (stacked column), RowSource T, axis Cat, legend Ser, values Val (Average) and Amt, legend at the bottom and hidden, titles, a fixed range, a format, units 2.
const FORM = `Version =21
VersionRequired =20
Begin Form
    Width =6994
    Begin
        Begin Section
            Height =5952
            Name ="Detail"
            Begin
                Begin ModernChart
    Top =100
    Left =100
    Width =5000
    Height =3000
    Name ="Graphique0"
    RowSource ="T"
    OverlapFlags =85
    GUID = Begin
        0x1795a4a2c8d58d43a7429d2bef2aca09
    End
    ChartAxis ="Cat"
    ChartLegend ="Ser"
    ChartValues ="Val;Amt"
    ChartType =1
    HasLegend =0
    ChartTitle ="Mon titre"
    CategoryAxisTitle ="Cats"
    PrimaryValuesAxisTitle ="Vals"
    ChartAxisData = Begin
        0x0100000012000000050000005b004300610074005d0000000000
    End
    ChartLegendData = Begin
        0x01000000820000000a00000043006f0075006e0074004f006600530065007200 ,
        0x00000000005b9bd5005b9bd500000000000000000000000000000000009f6f00 ,
        0x000a00000043006f0075006e0074004f00660053006500720001000000000000 ,
        0x0000010000000000000000000000000000000000000000000000000000000000 ,
        0x0000a5a5a500ed7d3100
    End
    ChartValueData = Begin
        0x0200000012000000050000005b00560061006c005d0002000000120000000500 ,
        0x00005b0041006d0074005d0000000000
    End
    PrimaryValuesAxisMinimum =1.0
    PrimaryValuesAxisMaximum =9.0
    LegendPosition =3
    PrimaryValuesAxisRange =1
    PrimaryValuesAxisFormat ="#,##0"
    PrimaryValuesAxisDisplayUnits =2
    PrimaryValuesAxisFontColor =8355711
    SecondaryValuesAxisFontColor =8355711
    CategoryAxisFontColor =8355711
    ChartTitleFontColor =8355711
    ChartTitleFontSize =14
    LegendTextFontColor =8355711
    HasSubtitle =255
    ChartSubtitleFontColor =8355711

                End
            End
        End
    End
End
`;

describe('Access modern chart (charts-13)', () => {
  const r = convertAccessDesign(FORM, 'form');
  const chart = r.doc.sections.flatMap((s) => s.controls).find((c) => c.kind === 'chart');
  it('becomes a chart control, not a framed label', () => {
    expect(chart).toBeDefined();
    expect(r.notes.some((n) => n.code === 'controlReplaced')).toBe(false);
  });
  it('carries the type, the fields, the aggregates, the titles, the legend and the axes', () => {
    expect(chart!.props).toMatchObject({ ChartType: 'columnStacked', ChartAxis: ['Cat'], ChartLegend: 'Ser', ChartValues: [{ field: 'Val', agg: 'avg' }, { field: 'Amt', agg: 'none' }],
      HasLegend: false, HasSubtitle: true, ChartTitle: 'Mon titre', AxisTitleX: 'Cats', AxisTitleY: 'Vals', AxisRange: 'manual', AxisMin: 1, AxisMax: 9, AxisFormat: '#,##0', AxisUnits: 'hundreds', ChartRowSource: 'T' });
  });
  it('says what it does not carry (the series formats) and which fields it reads', () => {
    const n = r.notes.find((x) => x.code === 'modernChart')!;
    expect(n.lost?.map((l) => l.code)).toEqual(['seriesFormat']);
    expect(n.fields).toEqual(['Cat', 'Ser', 'Val', 'Amt']);
    expect(r.ignored.has('ChartAxisData')).toBe(false);
    expect(r.ignored.has('TransformedRowSource')).toBe(false);
  });
  it('reads the field blocks (count, then per field 0x12, name length, name, one number)', () => {
    const hex = '0200000012000000050000005b00560061006c005d0002000000120000000500' + '00005b0041006d0074005d0000000000';
    expect(readFieldBlock(Uint8Array.from(Buffer.from(hex, 'hex')))).toEqual([{ name: 'Val', n: 2 }, { name: 'Amt', n: 0 }]);
    expect(readFieldBlock(null)).toEqual([]);
    expect(readFieldBlock(Uint8Array.from([5, 0, 0, 0, 1, 2]))).toEqual([]);
  });
});
