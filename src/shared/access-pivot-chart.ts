// Access import: a form's PivotChart view (the OWC XML Access keeps in the form's PivotChartXML and PivotTableXML properties; Northwind's
// charts, read from the real files: tests/fixtures/access/northwind-pivot-forms.json) as the props of a BaseCraft chart control.
// The pivot table says what the chart plots (its Row fields are the categories, its Column fields the series, its Data field the value and
// how it is totalled), the chart XML says how (type, sub type). Anything this does not carry is named in `lost`, never guessed.
import { CHART_MAX_AXIS, type Agg, type ChartType, type DateGroup } from './chart/spec';

export interface PivotChartProps { ChartType: ChartType; ChartAxis: string[]; ChartValues: { field: string; agg: Agg }[]; ChartLegend?: string; ChartDateGroup?: DateGroup }
/** What the chart showed that the control does not: `code` is the end of an i18n key (`import.report.line.pivotLost_<code>`), `args` its parameters (a, b). */
export interface LostItem { code: string; args?: string[] }
export interface PivotChart {
  props: PivotChartProps;
  /** The chart's own size (OWC: hundredths of a millimetre) as a width / height ratio, null when it says none. */
  ratio: number | null;
  lost: LostItem[];
  /** The control in a few words, for the report. */
  summary: string;
  /** The names of the fields the chart reads (axis, legend, values). */
  fields: string[];
}

export const MAX_PIVOT_XML = 1024 * 1024;   // a real one is 4 to 15 KB
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string): string => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e]!);
// any (or no) namespace prefix, attributes allowed; an element's own name only (PivotField is not PLPivotField)
const open = (name: string) => `<(?:[\\w.-]+:)?${name}(?=[\\s>/])[^>]*?(?<!/)>`;
const close = (name: string) => `</(?:[\\w.-]+:)?${name}\\s*>`;
const tag = (xml: string, name: string): string | undefined => { const m = new RegExp(`${open(name)}([^<]*)${close(name)}`).exec(xml); return m ? decode(m[1]!.trim()) : undefined; };
const blocks = (xml: string, name: string): string[] => [...xml.matchAll(new RegExp(`${open(name)}([\\s\\S]*?)${close(name)}`, 'g'))].map((m) => m[1]!);
const has = (xml: string, name: string): boolean => new RegExp(`<(?:[\\w.-]+:)?${name}(?=[\\s>/])`).test(xml);   // empty element too (`<x:DataField/>`)

const FAMILY: Record<string, string> = { column: 'column', bar: 'bar', line: 'line', area: 'area' };
function chartType(type: string | undefined, sub: string | undefined, lost: LostItem[]): { type: ChartType; raw: boolean } {
  const t = (type ?? '').toLowerCase(), s = (sub ?? '').toLowerCase();
  const family = FAMILY[t];
  if (family) {
    const stack = s.includes('stacked') ? (s.includes('100') || s.includes('percent') ? 'Stacked100' : 'Stacked') : '';
    return { type: (family + (stack || (family === 'column' || family === 'bar' ? 'Clustered' : ''))) as ChartType, raw: false };
  }
  if (t === 'pie') return { type: 'pie', raw: false };
  if (t === 'doughnut') return { type: 'doughnut', raw: false };
  if (t === 'radar') return { type: s.includes('filled') ? 'radarFilled' : 'radar', raw: false };
  if (t === 'scatter' || t === 'bubble') return { type: t, raw: true };   // x and y are the records' own values, not totals
  lost.push({ code: 'otherType', args: [type ?? '?'] });   // a number or a name this reader does not know: a clustered column chart stands in
  return { type: 'columnClustered', raw: false };
}

const DATE_LEVEL: Record<string, DateGroup> = { years: 'year', quarters: 'quarter', months: 'month', days: 'day' };
const LEVEL_RANK: DateGroup[] = ['none', 'year', 'quarter', 'month', 'day'];
const OPERATOR: Record<string, Agg> = { sum: 'sum', count: 'count', min: 'min', max: 'max', average: 'avg', avg: 'avg' };
const CAPTION_AGG: [RegExp, Agg][] = [[/^sum\b/i, 'sum'], [/^count\b/i, 'count'], [/^min(imum)?\b/i, 'min'], [/^max(imum)?\b/i, 'max'], [/^(avg|average)\b/i, 'avg']];

/** The chart control of a PivotChart view; null when the XML is not the OWC one, too big, or the pivot table plots nothing. */
export function readPivotChart(chartXml: string, tableXml: string): PivotChart | null {
  if (chartXml.length > MAX_PIVOT_XML || tableXml.length > MAX_PIVOT_XML || !has(chartXml, 'ChartSpace') || !has(tableXml, 'PivotTable')) return null;
  const lost: LostItem[] = [];
  const graphs = blocks(chartXml, 'Graph');
  const graph = graphs[0] ?? '';
  if (graphs.length > 1) lost.push({ code: 'combined' });
  const { type, raw } = chartType(tag(graph, 'Type'), tag(graph, 'SubType'), lost);

  // The totals: a Data field is `Sum of X` whose PLName names an entry of the PLTotal list; that entry's Operator is the function (none: Sum).
  // TotalNumber is an index into that list, not a function number (read on Northwind: 0 and 1 on two Sum fields).
  const operators = new Map<string, string>();
  for (const t of blocks(tableXml, 'PLTotal')) { const n = tag(t, 'Name'), op = tag(t, 'Operator'); if (n !== undefined && op !== undefined) operators.set(n.toLowerCase(), op); }

  const rows: string[] = [], cols: string[] = [], data: { field: string; agg: Agg }[] = [];
  let group: DateGroup = 'none';
  let filters = 0;
  const levels = new Set<DateGroup>();
  for (const f of blocks(tableXml, 'PivotField')) {
    const name = tag(f, 'Name') ?? '', where = tag(f, 'Orientation');
    if (where === undefined || has(f, 'DataField')) continue;   // the pseudo-field that holds the data fields
    if (where === 'Data') {
      const parent = tag(f, 'ParentField');
      if (parent === undefined || parent === '') { lost.push({ code: 'dataNoField' }); continue; }
      const op = operators.get((tag(f, 'PLName') ?? '').toLowerCase());
      let agg: Agg | undefined = op === undefined ? undefined : OPERATOR[op.toLowerCase()];
      if (op !== undefined && agg === undefined) lost.push({ code: 'total', args: [op] });   // StdDev, Var, a custom total: summed instead
      agg ??= op === undefined ? CAPTION_AGG.find(([re]) => re.test(name))?.[1] ?? 'sum' : 'sum';
      data.push({ field: parent, agg });
    } else if (where === 'Filter') filters++;
    else if (where === 'Row' || where === 'Column') {
      const base = tag(f, 'BaseField'), kind = tag(f, 'GroupType')?.toLowerCase();
      let field = name;
      if (base !== undefined) {   // a date grouped by year, quarter, month or day: the date field itself, grouped
        const level = kind === undefined ? undefined : DATE_LEVEL[kind];
        if (level === undefined || where !== 'Row') lost.push({ code: 'grouping', args: [kind ?? '?', base] });
        else { levels.add(level); if (LEVEL_RANK.indexOf(level) > LEVEL_RANK.indexOf(group)) group = level; }
        field = base;
      }
      const list = where === 'Row' ? rows : cols;
      if (!list.includes(field)) list.push(field);
    }
  }
  if ((rows.length === 0 && cols.length === 0) || data.length === 0) return null;
  const axisAll = rows.length ? rows : cols.splice(0, 1);
  const axis = axisAll.slice(0, CHART_MAX_AXIS);
  if (axisAll.length > CHART_MAX_AXIS) lost.push({ code: 'rows', args: [String(CHART_MAX_AXIS)] });
  const legend = cols[0];
  if (cols.length > 1) lost.push({ code: 'series', args: [legend!] });
  const values = legend !== undefined ? data.slice(0, 1) : data;
  if (legend !== undefined && data.length > 1) lost.push({ code: 'dataFields' });
  if (filters) lost.push({ code: 'filters' });
  if ((group === 'month' || group === 'quarter') && !levels.has('year')) lost.push({ code: 'yearsAdded' });
  if (raw) { lost.push({ code: 'rawPoints' }); for (const v of values) v.agg = 'none'; }
  lost.push({ code: 'style' });

  const w = Number(tag(chartXml, 'Width')), h = Number(tag(chartXml, 'Height'));
  const props: PivotChartProps = { ChartType: type, ChartAxis: axis, ChartValues: values, ...(legend !== undefined ? { ChartLegend: legend } : {}), ...(group !== 'none' ? { ChartDateGroup: group } : {}) };
  const summary = `${type}: ${axis.join(', ')}${group !== 'none' ? ` by ${group}` : ''}${legend !== undefined ? `, series ${legend}` : ''}, ${values.map((v) => `${v.agg} of ${v.field}`).join(', ')}`;
  return { props, ratio: w > 0 && h > 0 ? w / h : null, lost, summary, fields: [...axis, ...(legend !== undefined ? [legend] : []), ...values.map((v) => v.field)] };
}

/** The names (lower case) a pivot table gives its fields: its fields, their parents and base fields, the source names. */
export function pivotFieldNames(tableXml: string): Set<string> {
  const out = new Set<string>();
  if (tableXml.length > MAX_PIVOT_XML) return out;
  for (const name of ['Name', 'ParentField', 'BaseField', 'SourceName']) for (const m of tableXml.matchAll(new RegExp(`${open(name)}([^<]*)${close(name)}`, 'g'))) out.add(decode(m[1]!.trim()).toLowerCase());
  return out;
}
