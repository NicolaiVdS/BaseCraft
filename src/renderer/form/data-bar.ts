// Conditional formatting « Compare to other records » (data bars) in Form view: the bar behind a number, as long as the value is among the
// records' lowest and highest. The extent is one aggregate query over the form's record source under its current filter (min and max, no row
// read), kept per source, filter and field until a record is saved. Not applied to a calculated or unbound control.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { api } from '../bridge';
import { colorCss } from '../../shared/design/colors';
import { barFraction, dataBarsOf, type FormatCondition } from '../../shared/design/format-conditions';
import type { ControlDef } from '../../shared/design/model';
import type { RunCtx } from './controls/run-ctx';

type Extent = { lo: number; hi: number } | null;
const cache = new Map<string, Promise<Extent>>();

function extent(x: RunCtx, field: string): Promise<Extent> | null {
  const source = x.chart?.source;
  if (!source) return null;
  const key = JSON.stringify([source, x.snap.filter, x.chart?.params, x.snap.saves, field]);
  let p = cache.get(key);
  if (!p) {
    if (cache.size > 200) cache.clear();
    p = api.sources.page(source, { offset: 0, limit: 1, count: false, filter: x.snap.filter, ...(x.chart?.params ? { params: x.chart.params } : {}),
      aggregates: [{ field, fn: 'min' }, { field, fn: 'max' }] })
      .then((r) => { const [lo, hi] = r.aggregates ?? []; return typeof lo === 'number' && typeof hi === 'number' ? { lo, hi } : null; }, () => null);
    cache.set(key, p);
  }
  return p;
}
const limit = (text: string): number | null => { const n = text.trim() === '' ? NaN : Number(text); return Number.isFinite(n) ? n : null; };

/** The look the data bars give a bound number box: the style to lay over its own, and whether to hide the number (Show Bar Only). */
export function useDataBar(c: ControlDef, x: RunCtx, field: string | null, value: number | null, focused: boolean): { style: CSSProperties; hideText: boolean } | null {
  const raw = c.props.FormatConditions;
  const bars = useMemo(() => dataBarsOf(raw), [raw]);
  const [ext, setExt] = useState<Extent>(null);
  const filter = JSON.stringify(x.snap.filter);
  useEffect(() => {
    if (!bars.length || !field) { setExt(null); return; }
    let live = true;
    void extent(x, field)?.then((e) => { if (live) setExt(e); });
    return () => { live = false; };
  }, [bars.length, field, x.chart?.source, filter, x.snap.saves]);
  if (!bars.length || !ext || value === null) return null;
  const bar: FormatCondition = bars[0]!;
  const f = barFraction(value, bar, limit(bar.a), limit(bar.b ?? ''), ext.lo, ext.hi);
  const color = colorCss(bar.fore, '#638ec6');
  return { style: { backgroundImage: `linear-gradient(to right, ${color} ${(f * 100).toFixed(1)}%, transparent ${(f * 100).toFixed(1)}%)`, backgroundRepeat: 'no-repeat' },
    hideText: bar.bar?.only === true && !focused };
}
