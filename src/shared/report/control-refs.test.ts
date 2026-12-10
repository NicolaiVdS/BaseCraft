// Controls named in expressions (M17), Running Sum (M16) and Hide Duplicates (reports-03): the expected values are those printed by
// Microsoft Access (hidden instance, reports built by LoadFromText and exported to PDF, 2026-12-07; data T(Id, Cat, Amt)).
import { describe, expect, it } from 'vitest';
import { layoutReport } from './layout';
import { readReport } from './model';
import type { LaidOutReport, LayoutEnv } from './types';
import type { SqlValue } from '../coerce';
import { defaultProps } from '../field-types';
import type { SourceField } from '../record-source';
import type { ControlDef, DesignDoc, SectionDef } from '../design/model';

const FIELDS: SourceField[] = [
  { name: 'Id', type: 'number', props: defaultProps('number') }, { name: 'Cat', type: 'shortText', props: defaultProps('shortText') },
  { name: 'Amt', type: 'number', props: defaultProps('number') },
];
const ROWS: SqlValue[][] = [[1, 'A', 10], [2, 'A', 20], [3, 'B', 30], [4, 'B', 40], [5, 'B', 50]];
const env = (): LayoutEnv => ({ locale: 'en-US', lang: 'en', now: () => new Date(Date.UTC(2026, 0, 1)), errorText: { error: '#Error', name: '#Name?' } });

const tb = (name: string, src: string, props: Record<string, unknown> = {}): ControlDef =>
  ({ kind: 'textBox', name, left: 0, top: 0, width: 2400, height: 300, props: { FontName: 'Liberation Sans', FontSize: 10, BorderStyle: 'transparent', ControlSource: src, ...props } });
const sec = (kind: SectionDef['kind'], controls: ControlDef[], props: Record<string, unknown> = {}, groupLevel?: number): SectionDef =>
  ({ kind, height: 300, props, controls, ...(groupLevel === undefined ? {} : { groupLevel }) });
const doc = (sections: SectionDef[], grouped = false): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' },
  props: { Width: 9000, grouping: grouped ? [{ expression: 'Cat', order: 'asc', header: true, footer: true, keepTogether: 'no' }] : [] }, sections });
const lay = async (d: DesignDoc, rows = ROWS, fields = FIELDS): Promise<LaidOutReport> => layoutReport(readReport(d, fields), { fields, rows }, env());
/** Text of each text item of the bands of `kind`, one array per band. */
const cells = (r: LaidOutReport, kind: string) => r.pages.flatMap((p) => p.bands.filter((b) => b.section === kind)).map((b) => b.items.flatMap((i) => (i.kind === 'text' ? [i.lines.map((l) => l.text).join('')] : [])));

describe('a control named in an expression (M17)', () => {
  it('reads a total of the report footer from the Detail, and the share of it', async () => {
    const r = await lay(doc([sec('detail', [tb('Amt', 'Amt'), tb('d', '=[txtGrand]'), tb('pct', '=[Amt]/[txtGrand]')]), sec('reportFooter', [tb('txtGrand', '=Sum([Amt])')])]));
    expect(readReport(doc([sec('detail', [tb('d', '=[txtGrand]')]), sec('reportFooter', [tb('txtGrand', '=Sum([Amt])')])]), FIELDS).issues).toEqual([]);
    expect(cells(r, 'detail').map((c) => c[1])).toEqual(['150', '150', '150', '150', '150']);
    expect(cells(r, 'detail').map((c) => Number(c[2]).toFixed(4))).toEqual(['0.0667', '0.1333', '0.2000', '0.2667', '0.3333']);
  });

  it('reads the total of the group around it from the Detail, and the other sections of the group', async () => {
    const r = await lay(doc([
      sec('groupHeader', [tb('gh1', '=[Amt]'), tb('gh2', '=[gf1]'), tb('gh3', '=[txtGrand]')], {}, 0),
      sec('detail', [tb('Amt', 'Amt'), tb('d', '=[gf1]')]),
      sec('groupFooter', [tb('gf1', '=Sum([Amt])'), tb('gf2', '=[Amt]'), tb('gf3', '=[gh1]')], {}, 0),
      sec('reportFooter', [tb('txtGrand', '=Sum([Amt])')])], true));
    expect(cells(r, 'groupHeader')).toEqual([['10', '30', '150'], ['30', '120', '150']]);   // Access: the group's first record, its total
    expect(cells(r, 'detail').map((c) => c[1])).toEqual(['30', '30', '120', '120', '120']);
    expect(cells(r, 'groupFooter')).toEqual([['30', '20', '10'], ['120', '50', '30']]);   // its last record, the header's control
  });

  it('chains controls in any order, and a control wins over a field of its name', async () => {
    const r = await lay(doc([sec('detail', [tb('dC', '=[dB]+1'), tb('dB', '=[dA]+1'), tb('dA', '=[Amt]*2'), tb('Amt', 'Amt'), tb('w', '=[Amt]*[Id]')])]));
    expect(cells(r, 'detail')[1]).toEqual(['42', '41', '40', '20', '40']);
  });

  it('shows #Type! for a circular reference, a control reading its own name included, and never freezes', async () => {
    const r = await lay(doc([sec('detail', [tb('dX', '=[dY]+1'), tb('dY', '=[dX]+1'), tb('dZ', '=[dZ]+1'), tb('Amt', '=[Amt]*2')])]));
    expect(cells(r, 'detail')[0]).toEqual(['#Type!', '#Type!', '#Type!', '#Type!']);
  });

  it('reads the first and the last record in the report header and footer, and #Error for a page header or footer control', async () => {
    const r = await lay(doc([sec('reportHeader', [tb('h', '=[Amt]')]), sec('pageHeader', [tb('txtPH', '="PH"')]), sec('detail', [tb('Amt', 'Amt'), tb('d', '=[txtPH]')]), sec('reportFooter', [tb('f', '=[Amt]')])]));
    expect(cells(r, 'reportHeader')[0]).toEqual(['10']);
    expect(cells(r, 'reportFooter')[0]).toEqual(['50']);
    expect(cells(r, 'detail')[0]![1]).toBe('#Error');
  });

  it('keeps an unknown name an error, and reads [Reports]![this report]![control]', async () => {
    const unknown = readReport(doc([sec('detail', [tb('d', '=[nothing]')])]), FIELDS);
    expect(unknown.issues.map((i) => i.code)).toEqual(['unknownField']);
    const e = { ...env(), subPath: ['R'], member: () => null };
    const r = await layoutReport(readReport(doc([sec('detail', [tb('a', '=[Reports]![R]![b]'), tb('b', '=[Amt]+1')])]), FIELDS), { fields: FIELDS, rows: ROWS }, e);
    expect(cells(r, 'detail')[0]).toEqual(['11', '11']);
  });

  it('stays fast on 10,000 records', async () => {
    const rows: SqlValue[][] = Array.from({ length: 10_000 }, (_, i) => [i, i % 7 === 0 ? 'A' : 'B', i % 13]);
    const t = Date.now();
    const r = await lay(doc([sec('detail', [tb('Amt', 'Amt'), tb('p', '=[Amt]/[txtGrand]'), tb('g', '=[gf1]')]), sec('groupFooter', [tb('gf1', '=Sum([Amt])')], {}, 0), sec('reportFooter', [tb('txtGrand', '=Sum([Amt])')])], true), rows);
    expect(cells(r, 'detail').length).toBe(10_000);
    expect(Date.now() - t).toBeLessThan(8000);
  });
});

describe('Running Sum (M16)', () => {
  const RS = (v: string) => ({ RunningSum: v });
  const groups = (extra: SectionDef[] = []) => doc([
    sec('groupHeader', [tb('gn', '=1', RS('overAll')), tb('gg', '=1', RS('overGroup'))], {}, 0),
    sec('detail', [tb('Amt', 'Amt'), tb('rg', '=[Amt]', RS('overGroup')), tb('ra', '=[Amt]', RS('overAll')), tb('n1', '=1', RS('overAll')), tb('n2', '=1', RS('overGroup'))]),
    sec('groupFooter', [tb('fs', '=[rg]'), tb('fr', '=[ra]'), tb('fn', '=1', RS('overAll'))], {}, 0),
    sec('reportFooter', [tb('rf', '=[ra]')]), ...extra], true);

  it('adds up over the group and over the whole report, in detail, headers and footers (Access, C1)', async () => {
    const r = await lay(groups());
    expect(cells(r, 'detail')).toEqual([['10', '10', '10', '1', '1'], ['20', '30', '30', '2', '2'], ['30', '30', '60', '3', '1'], ['40', '70', '100', '4', '2'], ['50', '120', '150', '5', '3']]);
    expect(cells(r, 'groupHeader')).toEqual([['1', '1'], ['2', '2']]);   // a group header's "over group" restarts with no group around it
    expect(cells(r, 'groupFooter')).toEqual([['30', '30', '1'], ['120', '150', '2']]);
    expect(cells(r, 'reportFooter')).toEqual([['150']]);
  });

  it('counts a Null as 0 and prints the sum so far (Access, C2)', async () => {
    const rows: SqlValue[][] = [[1, 'A', 10], [2, 'A', 20], [3, 'B', null], [4, 'B', 40], [5, 'B', 50]];
    const d = doc([sec('detail', [tb('Amt', 'Amt'), tb('rg', '=[Amt]', RS('overGroup')), tb('ra', '=[Amt]', RS('overAll')), tb('rs', '=[Amt]*1', RS('overAll'))])], false);
    const g = doc([sec('groupHeader', [tb('x', '=1')], {}, 0), ...d.sections], true);
    const r = await lay(g, rows);
    expect(cells(r, 'detail').map((c) => c.slice(1))).toEqual([['10', '10', '10'], ['30', '30', '30'], ['0', '30', '30'], ['40', '70', '70'], ['90', '120', '120']]);
  });

  it('counts the records of a hidden section (Access, C3), and a control can read a running sum (C4)', async () => {
    const r = await lay(doc([sec('detail', [tb('rg', '=[Amt]', RS('overGroup')), tb('ra', '=[Amt]', RS('overAll'))], { Visible: false }), sec('groupFooter', [tb('fr', '=[ra]'), tb('fg', '=[rg]')], {}, 0)], true));
    expect(cells(r, 'groupFooter')).toEqual([['30', '30'], ['150', '120']]);
    const c = await lay(doc([sec('detail', [tb('ra', '=[Amt]', RS('overAll')), tb('rt', '=[ra]*2')]), sec('reportFooter', [tb('rlast', '=[ra]')])]));
    expect(cells(c, 'detail').map((x) => x[1])).toEqual(['20', '60', '120', '200', '300']);
    expect(cells(c, 'reportFooter')).toEqual([['150']]);
  });
});

describe('Running Sum with Keep Together and several columns (M16)', () => {
  it('prints the same values when bands are formatted again (Keep Together, two columns, [Pages])', async () => {
    const many: SqlValue[][] = Array.from({ length: 150 }, (_, i) => [i + 1, i < 75 ? 'A' : 'B', 1]);
    const d = doc([sec('groupHeader', [tb('g', '=[Cat]')], {}, 0), sec('detail', [tb('n', '=1', { RunningSum: 'overAll' }), tb('r', '=[Amt]', { RunningSum: 'overGroup' })], { KeepTogether: true }),
      sec('pageFooter', [tb('p', '="Page " & [Page] & " of " & [Pages]')])], true);
    const kept = { ...d, props: { ...d.props, columns: { count: 2, spacing: 0, across: false }, grouping: [{ expression: 'Cat', order: 'asc', header: true, footer: false, keepTogether: 'wholeGroup' }] } };
    const r = await layoutReport(readReport(kept, FIELDS), { fields: FIELDS, rows: many }, { ...env(), hooks: { onRetreat: async () => {} } });
    const rows = cells(r, 'detail').map((c) => [Number(c[0]), Number(c[1])] as const);   // the columns interleave in print order
    expect(rows.map((x) => x[0]).sort((p, q) => p - q)).toEqual(Array.from({ length: 150 }, (_, i) => i + 1));
    expect(rows.every(([n, g]) => g === (n <= 75 ? n : n - 75))).toBe(true);   // over all, and over the group
  });
});

describe('Hide Duplicates (reports-03)', () => {
  it('hides a value equal to the previous record\'s, and shows it again once it changes (Access, D1)', async () => {
    const rows: SqlValue[][] = [[1, 'X', 1], [2, 'X', null], [3, 'X', null], [4, 'X', 1], [5, 'Y', 1]];
    const r = await lay(doc([sec('detail', [tb('Id', 'Id'), tb('c', 'Cat', { HideDuplicates: true }), tb('v', 'Amt', { HideDuplicates: true })])]), rows);
    expect(cells(r, 'detail')).toEqual([['1', 'X', '1'], ['2', '', ''], ['3', '', ''], ['4', '', '1'], ['5', 'Y', '']]);
  });
  it('prints the value again at each change of group, and in every header and footer (Access, review run1 H1, Q1, Q2)', async () => {
    const rows: SqlValue[][] = [[1, 'A', 5], [2, 'A', 5], [3, 'B', 5], [4, 'B', 5]];
    const d = doc([sec('groupHeader', [tb('h', '=[Cat]')], {}, 0), sec('detail', [tb('Id', 'Id'), tb('v', 'Amt', { HideDuplicates: true })]),
      sec('groupFooter', [tb('f', '=[Amt]', { HideDuplicates: true })], {}, 0)], true);
    const r = await lay(d, rows);
    expect(cells(r, 'detail').map((c) => c[1])).toEqual(['5', '', '5', '']);
    expect(cells(r, 'groupFooter').map((c) => c[0])).toEqual(['5', '5']);
    const flat = await lay(doc([sec('detail', [tb('Id', 'Id'), tb('v', 'Amt', { HideDuplicates: true })])]), rows);   // no group: one run
    expect(cells(flat, 'detail').map((c) => c[1])).toEqual(['5', '', '', '']);
  });
});

describe('report properties (reports-07) and events (reports-06)', () => {
  const many: SqlValue[][] = Array.from({ length: 120 }, (_, i) => [i + 1, i < 60 ? 'A' : 'B', 120 - i]);
  const withProps = (d: DesignDoc, props: Record<string, unknown>): DesignDoc => ({ ...d, props: { ...d.props, ...props } });
  const paged = (props: Record<string, unknown>) => withProps(doc([sec('reportHeader', [tb('t', '="T"')]), sec('pageHeader', [tb('ph', '="PH"')]), sec('detail', [tb('Id', 'Id')]),
    sec('pageFooter', [tb('pf', '="PF"')]), sec('reportFooter', [tb('rf', '="RF"')])]), props);
  const kinds = (r: LaidOutReport, n: number) => r.pages[n]!.bands.map((b) => b.section).filter((k) => k !== 'detail');

  it('prints the page header and footer on every page by default, and not with the report header or footer when asked', async () => {
    const all = await lay(paged({}), many);
    expect(all.pages.length).toBeGreaterThan(2);
    expect(kinds(all, 0)).toEqual(['reportHeader', 'pageHeader', 'pageFooter']);
    const r = await lay(paged({ PageHeader: 'notWithReportHeader', PageFooter: 'notWithReportFooter' }), many);
    expect(kinds(r, 0)).toEqual(['reportHeader', 'pageFooter']);
    expect(kinds(r, 1)).toEqual(['pageHeader', 'pageFooter']);
    expect(kinds(r, r.pages.length - 1)).toEqual(['pageHeader', 'reportFooter']);
    expect(r.pages[0]!.bands.filter((b) => b.section === 'detail').length).toBeGreaterThan(all.pages[0]!.bands.filter((b) => b.section === 'detail').length - 1);   // page 1 reserves no header
  });

  it('frees the space of a page footer or header that page 1 does not print (Access: one more row)', async () => {
    const rowsOn1 = async (props: Record<string, unknown>) => (await lay(paged(props), many)).pages[0]!.bands.filter((b) => b.section === 'detail').length;
    const all = await rowsOn1({});
    expect(await rowsOn1({ PageFooter: 'notWithReportHeader' })).toBe(all + 1);
    expect(await rowsOn1({ PageHeader: 'notWithReportHeader' })).toBe(all + 1);
    expect(await rowsOn1({ PageHeader: 'notWithBoth', PageFooter: 'notWithBoth' })).toBe(all + 2);
  });

  it('sorts inside the groups by Order By (when Order By On Load is Yes), after the grouping levels', async () => {
    const d = withProps(doc([sec('groupHeader', [tb('g', '=[Cat]')], {}, 0), sec('detail', [tb('Amt', 'Amt')])], true), { OrderBy: '[Amt] DESC' });
    expect(cells(await lay(d, ROWS), 'detail').map((c) => c[0])).toEqual(['20', '10', '50', '40', '30']);
    expect(cells(await lay(withProps(d, { OrderByOnLoad: false }), ROWS), 'detail').map((c) => c[0])).toEqual(['10', '20', '30', '40', '50']);
  });

  it('breaks to the next column before and after a section (New Row Or Col)', async () => {
    const base = doc([sec('groupHeader', [tb('g', '=[Cat]')], { NewRowOrCol: 'before' }, 0), sec('detail', [tb('Amt', 'Amt')])], true);
    const d = withProps(base, { columns: { count: 2, spacing: 0, across: false } });
    const r = await lay(d, ROWS);
    const heads = r.pages[0]!.bands.filter((b) => b.section === 'groupHeader');
    expect(heads.map((b) => b.left)).toEqual([heads[0]!.left, heads[0]!.left + (heads[1]!.left - heads[0]!.left)]);
    expect(heads[1]!.left).toBeGreaterThan(heads[0]!.left);   // group B starts in the second column, though A did not fill the first
    expect(heads[1]!.top).toBe(heads[0]!.top);
  });

  it('runs On Page once per page and On Retreat when a band is formatted again', async () => {
    const pages: number[] = [], retreats: string[] = [];
    const e: LayoutEnv = { ...env(), hooks: { onPage: async (n) => { pages.push(n); }, onRetreat: async (ev) => { retreats.push(ev.section); } } };
    const d = doc([sec('groupHeader', [tb('g', '=[Cat]')], { KeepTogether: true }, 0), sec('detail', [tb('Id', 'Id')], { KeepTogether: true })], true);
    const r = await layoutReport(readReport({ ...d, props: { ...d.props, grouping: [{ expression: 'Cat', order: 'asc', header: true, footer: false, keepTogether: 'wholeGroup' }] } }, FIELDS), { fields: FIELDS, rows: many }, e);
    expect(pages).toEqual(r.pages.map((p) => p.number));
    expect(retreats.length).toBeGreaterThan(0);
  });
});
