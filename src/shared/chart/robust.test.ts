// The 25 types x the awkward data sets of the audit (and more): none may throw, none may print NaN or undefined, drawn on screen (size known or not) and in print.
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME } from '../design/theme';
import { chartHintKey, chartOption, chartTooltip, readChartFormat } from './option';
import { chartPalette } from './palette';
import type { ChartColumn, ChartData } from './query';
import { CHART_SORTS, CHART_TYPES, chartDataMode, type ChartSpec } from './spec';
import { chartSvg } from './svg';

const cat: ChartColumn = { role: 'category', field: 'Cat', name: 'Cat' };
const leg: ChartColumn = { role: 'legend', field: 'Ser', name: 'Ser' };
const v1: ChartColumn = { role: 'value', field: 'V', name: 'SumOfV' };
const v2: ChartColumn = { role: 'value', field: 'W', name: 'SumOfW' };
const long = 'x'.repeat(120);
const data = (columns: ChartColumn[], rows: ChartData['rows']): ChartData => ({ columns, rows, truncated: false });
const SETS: Record<string, ChartData> = {
  nulls: data([cat, v1, v2], [['a', null, 1], ['b', null, 2]]),
  one: data([cat, v1, v2], [['a', 5, 1]]),
  negative: data([cat, v1, v2], [['a', -5, 1], ['b', -10, 2], ['c', -1, 3]]),
  empty: data([cat, v1, v2], []),
  zeros: data([cat, v1, v2], [['a', 0, 0], ['b', 0, 0]]),
  nullCategory: data([cat, v1, v2], [[null, 1, 1], ['', 2, 2], ['a', 3, 3]]),
  allNullCategory: data([cat, v1, v2], [[null, 1, 1], [null, 2, 2]]),
  longNames: data([cat, v1, v2], [[long, 1, 1], [`${long} y`, 2, 2], ['日本語のとても長い名前'.repeat(5), 3, 3]]),
  many: data([cat, v1, v2], Array.from({ length: 300 }, (_, i) => [`Client ${i}`, (i * 37) % 101, i % 7])),
  mixed: data([cat, v1, v2], [['a', 5, -2], ['b', -3, 4], ['c', 0, 0], ['d', 1e15, 1e-9]]),
  texts: data([cat, v1, v2], [['a', 'abc' as never, 'x' as never], ['b', '12' as never, '3' as never]]),
  withLegend: data([cat, leg, v1], [['a', 'X', 1], ['a', 'Y', 2], ['b', 'X', null], ['c', null, 4]]),
  dates: data([{ ...cat, fmt: { type: 'dateTime' } }, v1, v2], [['2026-01-15 00:00:00', 1, 1], ['2026-01-15 09:30:00', 2, 2], ['bad', 3, 3]]),
  oneBubble: data([cat, v1, v2], [[1, 1, 0], [2, 2, 0]]),
};

describe('every type on every awkward data set', () => {
  const pal = chartPalette(DEFAULT_THEME, 'light');
  const dark = chartPalette(DEFAULT_THEME, 'dark');
  const fmts = [readChartFormat({}, { title: 'T', empty: '(empty)', locale: 'fr-FR', lang: 'fr' }), readChartFormat({ HasLegend: true, LegendPosition: 'left', ChartGridlines: false, AxisFormat: '#,##0 €', AxisUnits: 'thousands' }, { title: 'T', empty: '(empty)', locale: 'ja-JP', lang: 'en' })];
  const sizes = [{ width: 0, height: 0 }, { width: 400, height: 240 }, { width: 60, height: 40 }, { width: 1200, height: 800 }];
  for (const type of CHART_TYPES) it(type, () => {
    for (const [name, d] of Object.entries(SETS)) {
      const legend = d.columns.some((c) => c.role === 'legend') ? 'Ser' : '';
      for (const sort of CHART_SORTS) for (const top of [0, 2]) {
        const spec: ChartSpec = { type, source: null, axis: ['Cat'], dateGroup: 'none', legend, values: [{ field: 'V', agg: 'sum' }, ...(chartDataMode(type) === 'rows' || type === 'bubble' || type === 'combo' ? [{ field: 'W', agg: 'sum' as const }] : [])], sort, top };
        for (const fmt of fmts) for (const size of sizes) {
          const where = `${type} / ${name} / ${sort} / ${top} / ${size.width}`;
          const o = chartOption(spec, d, fmt, size.width === 400 ? dark : pal, size);
          expect(JSON.stringify(o), where).not.toMatch(/NaN|Infinity/);
          chartTooltip(spec, o);
          chartHintKey(spec, d);
          if (size.width === 400 && sort === 'none' && top === 0) {
            const svg = chartSvg(o, size);
            expect(svg, where).not.toMatch(/NaN|undefined/);
          }
        }
      }
    }
  });
});
