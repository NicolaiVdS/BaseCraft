// The live tooltip's formatters return HTML (ECharts sets it as innerHTML): every text of the base (value Formats, names, series) is escaped.
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME } from '../design/theme';
import { chartOption, chartTooltip, readChartFormat } from './option';
import { chartPalette } from './palette';
import { CHART_TYPES, readChartSpec } from './spec';

const HTML = '<b id=x>';
const formats = [`0"${HTML}"`, `0${HTML}`];
const data = { columns: [{ role: 'category' as const, field: 'C', name: 'C' }, { role: 'value' as const, field: 'V', name: 'SumOfV' }], rows: [['a<i>', 4], ['b', 6], ['c', 2]], truncated: false };
const withFieldFormat = (f: string) => ({ ...data, columns: [data.columns[0]!, { ...data.columns[1]!, fmt: { type: 'number' as const, format: f } }] });

describe('chart tooltips escape what the base supplies', () => {
  it('no formatter of any chart type returns markup from a Format or a name', () => {
    let seen = 0;
    for (const type of CHART_TYPES) for (const f of formats) for (const via of ['AxisFormat', 'field'] as const) {
      const props = { ChartType: type, ChartAxis: ['C'], ChartValues: [{ field: 'V', agg: 'sum' }], ...(via === 'AxisFormat' ? { AxisFormat: f } : {}) };
      const spec = readChartSpec(props), format = readChartFormat(props, { title: 't', empty: 'e' });
      const o = chartOption(spec, via === 'field' ? withFieldFormat(f) : data, format, chartPalette(DEFAULT_THEME, 'light'), { width: 400, height: 300 }) as Record<string, any>;
      const tip = chartTooltip(spec, o) as Record<string, any>;
      const p = { name: 'a<i>', value: 4, percent: 33.3, seriesName: 'S<u>', seriesIndex: 0, dataIndex: 0, axisValueLabel: 'a<i>' };
      const texts: string[] = [];
      const call = (fm: unknown, arg: unknown) => { if (typeof fm === 'function') { try { texts.push(String(fm(arg))); } catch { /* not this shape */ } } else if (typeof fm === 'string') texts.push(fm); };
      call(tip.formatter, tip.trigger === 'axis' ? [p] : p);
      for (const s of o.series ?? []) {
        call(s.tooltip?.formatter, { ...p, value: [1, 4, 2] });
        for (const d of Array.isArray(s.data) ? s.data : []) if (d && typeof d === 'object') call((d as any).tooltip?.formatter, p);
      }
      for (const t of texts) { seen++; expect(t, `${type} ${via} ${f}`).not.toMatch(/<(?!br\/>)|["']/); }
    }
    expect(seen).toBeGreaterThan(20);
  });
});
