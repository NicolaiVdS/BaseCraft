// Access import: Access 365's modern chart control (SaveAsText `Begin ModernChart`) as the props of a BaseCraft chart control (charts-13).
// Read from files made by Access itself (hidden, CreateControl 133, then SaveAsText): the chart's data and format are flat properties
// (RowSource, ChartAxis, ChartLegend, ChartValues, ChartType, HasLegend... named as the chart object model names them), plus three binary
// blocks: ChartAxisData (date grouping of each axis field), ChartValueData (the aggregate of each value) and ChartLegendData (the series'
// colors, labels, trendlines: not decoded, said in `lost`). Enumerations: AcChartType, AcDateGroupType, AcAggregateType, AcAxisRange,
// AcAxisUnits, AcLegendPosition (Microsoft Learn, and the values measured above).
import { blockBytes, type AccessBlock } from './access-text';
import type { LostItem } from './access-pivot-chart';
import type { Agg, ChartType, DateGroup } from './chart/spec';

const TYPES: ChartType[] = ['columnClustered', 'columnStacked', 'columnStacked100', 'barClustered', 'barStacked', 'barStacked100', 'line', 'lineStacked', 'lineStacked100', 'pie', 'combo',
  'area', 'areaStacked', 'areaStacked100', 'radar', 'radarFilled', 'boxWhisker', 'bubble', 'doughnut', 'funnel', 'scatter', 'waterfall', 'wordCloud', 'arc', 'pareto'];
const AGGS: (Agg | null)[] = ['none', 'sum', 'avg', 'min', 'max', null /* distinct */, 'count'];
const GROUPS: DateGroup[] = ['none', 'year', 'quarter', 'month', 'day'];
const UNITS: Record<number, string> = { 0: 'none', 2: 'hundreds', 3: 'thousands', 6: 'millions', 9: 'billions' };
const POSITIONS = ['left', 'top', 'right', 'bottom'];
const DEFAULT_FONT_COLOR = 8355711;   // the gray Access writes for every text of a new chart

export interface ModernChart {
  props: Record<string, unknown>;
  /** The Access property names this carried (the import counts the others as left out). */
  consumed: string[];
  lost: LostItem[];
  summary: string;
  /** The names of the fields the chart reads (axis, legend, values). */
  fields: string[];
  /** RowSource as written ('' = the form's or report's own source): the import resolves it against the tables and queries it brought. */
  rowSource: string;
}

/** `[Cat];[Amt]` → ['Cat', 'Amt'] (the object model's field list, brackets and all). */
const names = (v: unknown): string[] => (typeof v === 'string' ? v.split(';').map((s) => s.trim().replace(/^\[(.*)\]$/, '$1')).filter((s) => s !== '') : []);

/** The list in a ChartAxisData / ChartValueData block: a count, then per field 0x12, its name's length, the name (UTF-16) and one number (group type, aggregate). */
export function readFieldBlock(bytes: Uint8Array | null): { name: string; n: number }[] {
  if (!bytes || bytes.length < 4) return [];
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: { name: string; n: number }[] = [];
  let p = 4;
  for (let i = 0, count = v.getUint32(0, true); i < count && count < 64; i++) {
    if (p + 8 > bytes.length) return out;
    const len = v.getUint32(p + 4, true);
    p += 8;
    if (len > 255 || p + len * 2 + 4 > bytes.length) return out;
    const name = new TextDecoder('utf-16le').decode(bytes.subarray(p, p + len * 2)).replace(/^\[(.*)\]$/, '$1');
    p += len * 2;
    out.push({ name, n: v.getUint32(p, true) });
    p += 4;
  }
  return out;
}

export function readModernChart(b: AccessBlock, rgb: (v: number) => string | undefined): ModernChart {
  const p = b.props;
  const props: Record<string, unknown> = {}, consumed: string[] = [], lost: LostItem[] = [];
  const take = (n: string): unknown => { if (p.has(n)) consumed.push(n); return p.get(n); };
  const num = (n: string): number | undefined => { const v = take(n); return typeof v === 'number' ? v : undefined; };
  const text = (n: string): string | undefined => { const v = take(n); return typeof v === 'string' ? v : undefined; };

  const t = num('ChartType');
  const type: ChartType = t !== undefined && TYPES[t] ? TYPES[t]! : 'columnClustered';
  if (type !== 'columnClustered') props.ChartType = type;
  const rowSource = text('RowSource') ?? '';
  consumed.push('TransformedRowSource');   // the SQL Access made of the three field lists: re-made here from them
  const axis = names(text('ChartAxis')), legend = names(text('ChartLegend'))[0], values = names(text('ChartValues'));
  const groups = readFieldBlock(blockBytes(p.get('ChartAxisData'))), aggs = readFieldBlock(blockBytes(p.get('ChartValueData')));
  consumed.push('ChartAxisData', 'ChartValueData');
  if (axis.length) props.ChartAxis = axis;
  if (legend) props.ChartLegend = legend;
  const group = GROUPS[groups[0]?.n ?? 0];
  if (group && group !== 'none') props.ChartDateGroup = group;
  if (groups.slice(1).some((g) => g.n !== 0)) lost.push({ code: 'grouping', args: ['', axis.slice(1).join(', ')] });
  let distinct = false;
  if (values.length) {
    props.ChartValues = values.map((field) => {
      const code = aggs.find((a) => a.name.toLowerCase() === field.toLowerCase())?.n ?? 0;
      const agg = AGGS[code];
      if (agg === null) distinct = true;
      return { field, agg: agg ?? 'sum' };
    });
  }
  if (distinct) lost.push({ code: 'distinct' });
  if (p.has('ChartLegendData')) { consumed.push('ChartLegendData'); lost.push({ code: 'seriesFormat' }); }

  // titles, legend, axes
  const flag = (n: string, d: boolean): boolean => { const v = num(n); return v === undefined ? d : v !== 0; };
  if (!flag('HasTitle', true)) props.HasTitle = false;
  const title = text('ChartTitle');
  if (title !== undefined) props.ChartTitle = title;
  if (flag('HasSubtitle', false)) { props.HasSubtitle = true; const s = text('ChartSubtitle'); if (s !== undefined) props.Subtitle = s; } else { text('ChartSubtitle'); }
  if (!flag('HasLegend', true)) props.HasLegend = false;
  const lp = num('LegendPosition');
  if (lp !== undefined && lp !== 1 && POSITIONS[lp]) props.LegendPosition = POSITIONS[lp];
  if (!flag('HasAxisTitles', true)) props.HasAxisTitles = false;
  for (const [from, to] of [['CategoryAxisTitle', 'AxisTitleX'], ['PrimaryValuesAxisTitle', 'AxisTitleY'], ['SecondaryValuesAxisTitle', 'AxisSecTitle']] as const) {
    const s = text(from);
    if (s) props[to] = s;
  }
  for (const [pre, to] of [['Primary', ''], ['Secondary', 'Sec']] as const) {
    if (num(`${pre}ValuesAxisRange`) === 1) {
      props[`Axis${to}Range`] = 'manual';
      for (const [k, m] of [['Minimum', 'Min'], ['Maximum', 'Max']] as const) { const v = num(`${pre}ValuesAxis${k}`); if (v !== undefined) props[`Axis${to}${m}`] = v; }
    } else { num(`${pre}ValuesAxisMinimum`); num(`${pre}ValuesAxisMaximum`); }
    const f = text(`${pre}ValuesAxisFormat`);
    if (f) props[`Axis${to}Format`] = f;
    const u = num(`${pre}ValuesAxisDisplayUnits`);
    if (u) { if (UNITS[u]) props[`Axis${to}Units`] = UNITS[u]; else lost.push({ code: 'units', args: [String(u)] }); }
  }
  // sizes and colors of the texts, only when they differ from a new chart's (BaseCraft's defaults are the same sizes, the theme's text color)
  for (const [from, to, size] of [['ChartTitle', 'Title', 14], ['ChartSubtitle', 'Subtitle', 10], ['LegendText', 'Legend', 10], ['CategoryAxis', 'AxisX', 10], ['PrimaryValuesAxis', 'Axis', 10], ['SecondaryValuesAxis', 'AxisSec', 10]] as const) {
    const s = num(`${from}FontSize`);
    if (s !== undefined && s !== size && s >= 6 && s <= 72) props[`${to}FontSize`] = s;
    const c = num(`${from}FontColor`);
    if (c !== undefined && c !== DEFAULT_FONT_COLOR) { const v = rgb(c); if (v) props[`${to}FontColor`] = v; }
  }
  for (const n of ['ChartTitleFontName']) take(n);   // the theme's font in a new chart: the body font here
  // what only restyles the text in Access (theme index, tint, shade) goes with the colors above
  for (const n of p.keys()) if (/^(ChartTitle|ChartSubtitle|LegendText|CategoryAxis|PrimaryValuesAxis|SecondaryValuesAxis)(ThemeColorIndex|FontTint|FontShade)$/.test(n) || n === 'PreviewLiveData') consumed.push(n);
  const fields = [...axis, ...(legend ? [legend] : []), ...values];
  const summary = `${type}${axis.length ? `: ${axis.join(', ')}` : ''}${values.length ? ` / ${values.join(', ')}` : ''}`;
  return { props, consumed, lost, summary, fields, rowSource };
}
