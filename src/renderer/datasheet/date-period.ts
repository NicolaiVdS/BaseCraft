// Access's date-period filters (Date Filters › Tomorrow … Past / Future / All Dates in Period): the criterion as a dynamic
// expression on Date(), so a saved filter follows the day. Pure module.
import type { Expr } from '../../shared/expr/ast';
import { parseCanonical, serializeCriteria } from '../../shared/expr/parser';

export const PERIODS = ['tomorrow', 'today', 'yesterday', 'nextWeek', 'thisWeek', 'lastWeek', 'nextMonth', 'thisMonth', 'lastMonth',
  'nextQuarter', 'thisQuarter', 'lastQuarter', 'nextYear', 'thisYear', 'lastYear', 'yearToDate', 'past', 'future'] as const;
export type Period = (typeof PERIODS)[number];
/** The "All Dates in the Period" items: quarter 1-4, month 1-12. */
export type PeriodPart = { q: 1 | 2 | 3 | 4 } | { m: number };

/** The first day of the week for VBA's Weekday (1 Sunday … 7 Saturday), from the region (Intl: 1 Monday … 7 Sunday). */
export function weekStartOf(locale: string): number {
  try {
    const l = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
    if (first) return (first % 7) + 1;
  } catch { /* an unknown tag: the default below */ }
  return 2; // ponytail: no week info in this runtime: Monday (most regions)
}

// ponytail: the week start is the region's at the time of the click and stays written in the criterion (Access follows the system's at
// evaluation); a file moved to another region keeps the saved week start. Weekday(Date(), 0) would follow the system: add if asked.
const DAY = 'Date()';
const q = (n: number, unit: 'd' | 'm' | 'yyyy', base: string) => (n === 0 ? base : `DateAdd("${unit}",${n},${base})`);
const parse = (text: string) => serializeCriteria(parseCanonical(text, { criteria: true }));

/** The criterion of a period: `>= start And < end` on the day boundaries (a time of day is inside its day). `weekStart`: weekStartOf. */
export function periodCriteria(p: Period, weekStart: number): string {
  const range = (a: string, b: string) => parse(`>= ${a} And < ${b}`);
  const day = (n: number) => range(q(n, 'd', DAY), q(n + 1, 'd', DAY));
  const week = (n: number) => { const s = q(n * 7, 'd', `DateAdd("d",1-Weekday(Date(),${weekStart}),Date())`); return range(s, q(7, 'd', s)); };
  const month = (n: number) => { const s = q(n, 'm', 'DateSerial(Year(Date()),Month(Date()),1)'); return range(s, q(1, 'm', s)); };
  const quarter = (n: number) => { const s = q(n * 3, 'm', 'DateSerial(Year(Date()),(DatePart("q",Date())-1)*3+1,1)'); return range(s, q(3, 'm', s)); };
  const year = (n: number) => { const s = q(n, 'yyyy', 'DateSerial(Year(Date()),1,1)'); return range(s, q(1, 'yyyy', s)); };
  switch (p) {
    case 'tomorrow': return day(1);
    case 'today': return day(0);
    case 'yesterday': return day(-1);
    case 'nextWeek': return week(1);
    case 'thisWeek': return week(0);
    case 'lastWeek': return week(-1);
    case 'nextMonth': return month(1);
    case 'thisMonth': return month(0);
    case 'lastMonth': return month(-1);
    case 'nextQuarter': return quarter(1);
    case 'thisQuarter': return quarter(0);
    case 'lastQuarter': return quarter(-1);
    case 'nextYear': return year(1);
    case 'thisYear': return year(0);
    case 'lastYear': return year(-1);
    case 'yearToDate': return range('DateSerial(Year(Date()),1,1)', q(1, 'd', DAY));
    case 'past': return parse(`< ${DAY}`);
    case 'future': return parse(`>= ${q(1, 'd', DAY)}`);
  }
}

/** All Dates in the Period: the field's dates of that quarter or month, whatever the year (Access: DatePart("q", [Field]) = n). */
export function partCriteria(part: PeriodPart, field: string): string {
  const quarter = 'q' in part;
  const e: Expr = { k: 'bin', op: '=', l: { k: 'call', name: 'DatePart', args: [{ k: 'str', v: quarter ? 'q' : 'm' }, { k: 'id', name: field }] }, r: { k: 'num', v: String(quarter ? part.q : (part as { m: number }).m) } };
  return serializeCriteria(e);
}
