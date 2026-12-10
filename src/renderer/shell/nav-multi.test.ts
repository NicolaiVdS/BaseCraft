import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NAV_OPTIONS, type NavOptions } from '../../shared/nav-view';
import { copyNames } from '../exchange/paste-many';
import { addManyTargets, addManyToGroup, hideMany, removeShortcuts, shortcutsAmong, unhideMany, type NavCtx } from './nav-group-items';
import { navItemEnabled, navMenuGroups, runNavItem, type NavMenuContext, type NavMulti } from './nav-menu';

vi.mock('../bridge', () => ({ api: { app: { getSettings: async () => ({ confirmDocumentDeletions: true }) } } }));
vi.mock('./document-views', () => ({ hasDocumentView: () => true }));
vi.mock('./ObjectProperties', () => ({ showObjectProperties: () => {} }));
vi.mock('../exchange/export', () => ({ exportNamed: () => {} }));
vi.mock('../exchange/paste', async (orig) => ({ ...(await orig<object>()), pasteClip: () => {} }));
vi.mock('../exchange/CopyObjectsDialog', () => ({ exportObjects: () => {} }));
vi.mock('../query/nav-menu-query', () => ({ dependentsOf: async () => [] }));

const { droppableTables, listing, splitDelete } = await import('./nav-multi');
await import('./nav-menu-items');
await import('../exchange/exchange-menu');

const tr = (key: string, o?: Record<string, unknown>) => (o ? `${key}:${JSON.stringify(o)}` : key);
const T = (n: string) => ({ kind: 'table' as const, name: n });

describe('delete of several objects: the pure parts', () => {
  it('names the first ten, then how many others', () => {
    const many = Array.from({ length: 13 }, (_, i) => T(`T${i}`));
    const lines = listing(many, tr).split('\n');
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe('T0 (tabs.kind.table)');
    expect(lines[10]).toBe('nav.multi.andOthers:{"count":3}');
    expect(listing(many.slice(0, 2), tr).split('\n')).toHaveLength(2);
  });
  it('leaves open objects out', () => {
    const r = splitDelete([T('A'), T('B'), T('C')], (x) => x.name === 'B');
    expect(r.open.map((x) => x.name)).toEqual(['B']);
    expect(r.todo.map((x) => x.name)).toEqual(['A', 'C']);
  });
  it('relations between two tables that both go do not block; one to a table that stays does', () => {
    const rel = (parentTable: string, childTable: string) => ({ parentTable, childTable });
    expect(droppableTables(['A', 'B'], [rel('A', 'B')])).toEqual(['A', 'B']);
    expect(droppableTables(['A', 'B'], [rel('A', 'C')])).toEqual(['B']);
    expect(droppableTables(['a', 'B', 'C'], [rel('A', 'B'), rel('B', 'D')])).toEqual(['C']);   // B stays, so does A
    expect(droppableTables(['A'], [rel('A', 'A')])).toEqual(['A']);
  });
  it('the copies of a paste get names that are unique, also among themselves', () => {
    const names = { tables: ['Copy Of A', 'B'], queries: ['Q'], forms: [], reports: [], macros: [] };
    const to = copyNames([T('A'), T('A2'), { kind: 'query', name: 'Q' }, { kind: 'form', name: 'A' }], names, (n) => `Copy Of ${n}`);
    expect(to).toEqual(['Copy Of A1', 'Copy Of A2', 'Copy Of Q', 'Copy Of A']);
  });
});

describe('group edits on several objects', () => {
  const opts: NavOptions = { ...DEFAULT_NAV_OPTIONS, category: 'c1', categories: [{ id: 'c1', name: 'V', groups: [
    { id: 'a', name: 'A', items: ['form:F', 'query:Q'] }, { id: 'b', name: 'B', items: ['form:F'] }] }] };
  const nav = (group: string, o = opts): NavCtx => ({ opts: o, category: 'c1', group, set: () => {} });
  const F = { kind: 'form', name: 'F' }, Q = { kind: 'query', name: 'Q' }, R = { kind: 'table', name: 'R' };
  it('adds every object to a group, once each', () => {
    expect(addManyTargets(nav('a'), [F]).map((g) => g.id)).toEqual([]);
    expect(addManyTargets(nav('a'), [F, Q]).map((g) => g.id)).toEqual(['b']);
    expect(addManyToGroup(nav('a'), [F, Q, R], 'b')!.categories![0]!.groups[1]!.items).toEqual(['form:F', 'query:Q', 'table:R']);
    expect(addManyToGroup(nav('a'), [F], 'b')).toBeNull();
  });
  it('hides and unhides every object in this group', () => {
    const p = hideMany(nav('a'), [F, Q])!;
    expect(p.hiddenIn).toEqual(['c1|a|form:F', 'c1|a|query:Q']);
    expect(hideMany(nav('a', { ...opts, ...p }), [F, Q])).toBeNull();
    expect(unhideMany(nav('a', { ...opts, ...p }), [F])).toEqual({ hiddenIn: ['c1|a|query:Q'] });
  });
  it('Delete on shortcuts takes them out of every group of the category, and only shortcuts count', () => {
    expect(shortcutsAmong(nav('a'), [F, Q, R])).toEqual([F, Q]);
    const p = removeShortcuts(nav('a'), [F, Q])!;
    expect(p.categories![0]!.groups.map((g) => g.items)).toEqual([[], []]);
    expect(shortcutsAmong(nav('unassigned'), [R])).toEqual([]);
  });
});

describe('the menu of a multiple selection', () => {
  const multi = (items = [T('A'), T('B')], over: Partial<NavMulti> = {}): NavMulti => ({ items, here: items, openTab: () => undefined, open: () => {}, ...over });
  const ctx = (over: Partial<NavMenuContext> = {}): NavMenuContext => ({ kind: 'table', name: 'A', readOnly: false, runtime: false, modal: {} as NavMenuContext['modal'], dispatch: () => {}, reselect: () => {}, multi: multi(), ...over });
  const items = (c: NavMenuContext) => navMenuGroups(c).flat();
  let c: NavMenuContext;
  beforeEach(() => { c = ctx(); });

  it('what is for one object only is greyed, with its reason, never run', () => {
    const run = vi.fn();
    for (const id of ['design', 'rename', 'import', 'properties']) {
      const x = items(c).find((i) => i.id === id)!;
      expect(x.oneOnly, id).toBe(true);
      expect(navItemEnabled(x, c), id).toBe(false);
    }
    expect(runNavItem({ ...c, startRename: run }, 'rename')).toBe(false);
    expect(runNavItem(c, 'design')).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
  it('Open, Delete, Cut, Copy, Paste and Export > BaseCraft Database are enabled; the other exports are one object only', () => {
    const all = items(c);
    for (const id of ['open', 'delete', 'cut', 'copy', 'export']) expect(navItemEnabled(all.find((i) => i.id === id)!, c), id).toBe(true);
    const sub = all.find((i) => i.id === 'export')!.submenu!;
    expect(sub.filter((x) => navItemEnabled(x, c)).map((x) => x.id)).toEqual(['baseCraft']);   // one file or server per object: not for several
    expect(sub.filter((x) => x.oneOnly).map((x) => x.id)).toEqual(expect.arrayContaining(['text', 'excel', 'rtf', 'access']));
  });
  it('a read-only base refuses Delete and Cut', () => {
    const ro = ctx({ readOnly: true });
    const all = items(ro);
    expect(navItemEnabled(all.find((i) => i.id === 'delete')!, ro)).toBe(false);
    expect(navItemEnabled(all.find((i) => i.id === 'cut')!, ro)).toBe(false);
  });
  it('with one object nothing is greyed for being "one object only"', () => {
    expect(items(ctx({ multi: undefined })).filter((i) => i.oneOnly)).toEqual([]);
  });
});
