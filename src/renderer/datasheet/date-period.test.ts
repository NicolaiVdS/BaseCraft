import { describe, expect, it } from 'vitest';
import { compileSql } from '../../shared/expr/sql';
import { evaluate } from '../../shared/expr/evaluate';
import { parseCanonical } from '../../shared/expr/parser';
import { PERIODS, partCriteria, periodCriteria, weekStartOf } from './date-period';

describe('date period criteria', () => {
  it('every period is a valid criterion', () => {
    for (const p of PERIODS) expect(periodCriteria(p, 2).length).toBeGreaterThan(3);
    expect(periodCriteria('tomorrow', 2)).toBe('>= DateAdd("d", 1, Date()) And < DateAdd("d", 2, Date())');
    expect(periodCriteria('past', 2)).toBe('< Date()');
  });
  it('the week starts on the region\'s day', () => {
    expect(periodCriteria('thisWeek', 2)).toContain('Weekday(Date(), 2)');
    expect(periodCriteria('lastWeek', 1)).toContain('Weekday(Date(), 1)');
    expect(periodCriteria('nextWeek', 1)).toContain('DateAdd("d", 7,');
    expect(weekStartOf('fr-FR')).toBe(2);
    expect(weekStartOf('en-US')).toBe(1);
    expect(weekStartOf('ar-EG')).toBe(7);
  });
  it('all dates in a period', () => {
    expect(partCriteria({ q: 3 }, 'Date')).toBe('DatePart("q", [Date]) = 3');
    expect(partCriteria({ m: 12 }, 'D]x')).toContain('DatePart("m", [D');
  });
});

describe('period boundaries', () => {
  const serial = (iso: string) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 864e5 + (iso.length > 10 ? (+iso.slice(11, 13) * 3600 + +iso.slice(14, 16) * 60) / 86400 : 0);
  // today: Wednesday 2026-12-30 (Monday-based week 28 Dec - 3 Jan, Sunday-based 27 Dec - 2 Jan; the 4th quarter; the year's last days)
  const now = () => new Date(2026, 11, 30, 15, 0, 0);
  const keeps = async (p: Parameters<typeof periodCriteria>[0], ws: number, d: string) => {
    const e = parseCanonical(periodCriteria(p, ws), { criteria: true });
    const v = await evaluate(e, { field: () => null, subject: { t: 'date', v: serial(d) }, now, locale: 'en-US' });
    return v !== null && v.t === 'bool' && v.v;
  };
  it('days, weeks (Monday and Sunday start)', async () => {
    expect(await keeps('today', 2, '2026-12-30 00:00')).toBe(true);
    expect(await keeps('today', 2, '2026-12-30 23:59')).toBe(true);
    expect(await keeps('today', 2, '2026-12-31 00:00')).toBe(false);
    expect(await keeps('tomorrow', 2, '2026-12-31 08:00')).toBe(true);
    expect(await keeps('yesterday', 2, '2026-12-29 23:00')).toBe(true);
    expect(await keeps('thisWeek', 2, '2026-12-28')).toBe(true);
    expect(await keeps('thisWeek', 2, '2026-12-27')).toBe(false);
    expect(await keeps('thisWeek', 1, '2026-12-27')).toBe(true);
    expect(await keeps('thisWeek', 2, '2027-01-03 23:00')).toBe(true);
    expect(await keeps('thisWeek', 2, '2027-01-04')).toBe(false);
    expect(await keeps('nextWeek', 2, '2027-01-04')).toBe(true);
    expect(await keeps('lastWeek', 2, '2026-12-27 12:00')).toBe(true);
    expect(await keeps('lastWeek', 2, '2026-12-21')).toBe(true);
  });
  it('months, quarters, years across the year end', async () => {
    expect(await keeps('thisMonth', 2, '2026-12-01')).toBe(true);
    expect(await keeps('thisMonth', 2, '2027-01-01')).toBe(false);
    expect(await keeps('nextMonth', 2, '2027-01-31 12:00')).toBe(true);
    expect(await keeps('lastMonth', 2, '2026-11-30')).toBe(true);
    expect(await keeps('thisQuarter', 2, '2026-10-01')).toBe(true);
    expect(await keeps('thisQuarter', 2, '2026-09-30')).toBe(false);
    expect(await keeps('nextQuarter', 2, '2027-01-01')).toBe(true);
    expect(await keeps('nextQuarter', 2, '2027-03-31 23:00')).toBe(true);
    expect(await keeps('nextQuarter', 2, '2027-04-01')).toBe(false);
    expect(await keeps('lastQuarter', 2, '2026-07-01')).toBe(true);
    expect(await keeps('lastQuarter', 2, '2026-10-01')).toBe(false);
    expect(await keeps('nextYear', 2, '2027-12-31 23:00')).toBe(true);
    expect(await keeps('lastYear', 2, '2025-01-01')).toBe(true);
    expect(await keeps('yearToDate', 2, '2026-12-30 23:00')).toBe(true);
    expect(await keeps('yearToDate', 2, '2026-12-31')).toBe(false);
    expect(await keeps('past', 2, '2026-12-29 23:59')).toBe(true);
    expect(await keeps('past', 2, '2026-12-30 00:00')).toBe(false);
    expect(await keeps('future', 2, '2026-12-31')).toBe(true);
    expect(await keeps('future', 2, '2026-12-30 23:00')).toBe(false);
  });
});

describe('period criteria in the data engine', () => {
  it('compile as a filter', () => {
    const d = { fields: [{ name: 'D', type: 'dateTime' as const }], subject: 'D', locale: 'en-US' };
    for (const p of PERIODS) expect(() => compileSql(parseCanonical(periodCriteria(p, 2), { criteria: true }), d)).not.toThrow();
    expect(() => compileSql(parseCanonical(partCriteria({ q: 2 }, 'D'), { criteria: true }), d)).not.toThrow();
  });
});

describe('All Dates in the Period filter the rows', () => {
  const serial = (iso: string) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 864e5;
  const run = async (crit: string, iso: string | null) => {
    const e = parseCanonical(crit, { criteria: true });
    const v = iso === null ? null : { t: 'date' as const, v: serial(iso) };
    return evaluate(e, { field: () => v, subject: v ?? undefined, now: () => new Date(2026, 11, 30), locale: 'en-US' });
  };
  it('a quarter or a month keeps its dates whatever the year (a real comparison, not [F] = a boolean), a blank date drops out', async () => {
    const q2 = partCriteria({ q: 2 }, 'D'), m12 = partCriteria({ m: 12 }, 'D');
    expect(await run(q2, '2019-05-31')).toEqual({ t: 'bool', v: true });
    expect(await run(q2, '2026-07-01')).toEqual({ t: 'bool', v: false });
    expect(await run(m12, '2020-12-01')).toEqual({ t: 'bool', v: true });
    expect(await run(m12, '2020-11-30')).toEqual({ t: 'bool', v: false });
    const blank = await run(q2, null);
    expect(blank === null || (blank.t === 'bool' && !blank.v)).toBe(true);
  });
});
