import { describe, expect, it } from 'vitest';
import { catalogs } from '../../shared/i18n/catalogs';
import { UI_LANGUAGES } from '../../shared/i18n';
import { accessKey, foldKey } from '../shell/nav-menu';
import { fitSize, qdMenuGroups, type QdMenu, type QdMenuState } from './query-menus';
import { qbeReducer, emptyQbe, renameQualifier } from './qbe-edit';
import { toCanonical } from '../../shared/expr/localize';
import { localeInfo } from '../../shared/locale-format';
import { fromQbe } from '../../shared/query/qbe';
import { QUERY_PARSE } from '../../shared/query/sql-parser';

const st = (o: Partial<QdMenuState> = {}): QdMenuState => ({ readOnly: false, builder: false, kind: 'select', totals: false, tableRow: true, cmd: () => true, cell: true, busy: false, ...o });
const ids = (m: QdMenu, s = st()) => qdMenuGroups(m, s).map((g) => g.map((x) => x.id));
const get = (o: any, k: string) => k.split('.').reduce((a, p) => a?.[p], o);

describe('query design menus', () => {
  it('lists Access\'s items (measured on its CommandBars)', () => {
    expect(ids('list')).toEqual([['open', 'design', 'fit', 'remove'], ['props']]);
    expect(ids('join')).toEqual([['joinProps', 'joinDel']]);
    expect(ids('pane')).toEqual([['sql', 'sheet'], ['showTable', 'params'], ['qtype', 'spec'], ['rel'], ['props'], ['close']]);
    expect(ids('grid')).toEqual([['totals', 'names'], ['cut', 'copy', 'paste'], ['build', 'zoom'], ['props']]);
    const pane = qdMenuGroups('pane', st()).flat();
    expect(pane.find((x) => x.id === 'qtype')!.submenu!.map((x) => x.id)).toEqual(['sel', 'mk', 'app', 'upd', 'ct', 'del']);
    expect(pane.find((x) => x.id === 'spec')!.submenu!.map((x) => x.id)).toEqual(['uni', 'pt', 'dd']);
  });
  it('disables what the state forbids', () => {
    const on = (m: QdMenu, s: QdMenuState, id: string) => qdMenuGroups(m, s).flat().find((x) => x.id === id)!.enabled!({} as never);
    expect(on('list', st({ readOnly: true }), 'remove')).toBe(false);
    expect(on('list', st({ builder: true }), 'open')).toBe(false);
    expect(on('join', st({ readOnly: true }), 'joinDel')).toBe(false);
    expect(on('grid', st({ cell: false }), 'zoom')).toBe(false);
    expect(on('grid', st({ busy: true }), 'zoom')).toBe(false);
    expect(on('grid', st({ readOnly: true }), 'paste')).toBe(false);
    expect(on('grid', st({ readOnly: true }), 'copy')).toBe(true);
    expect(on('pane', st({ cmd: () => false }), 'sql')).toBe(false);
  });
  it('marks the current query type and the toggles', () => {
    const q = qdMenuGroups('pane', st({ kind: 'update' })).flat().find((x) => x.id === 'qtype')!.submenu!;
    expect(q.filter((x) => x.checked!({} as never)).map((x) => x.id)).toEqual(['upd']);
    const g = qdMenuGroups('grid', st({ totals: true, tableRow: false })).flat();
    expect([g[0]!.checked!({} as never), g[1]!.checked!({} as never)]).toEqual([true, false]);
  });
  it('fits a field list to its names and field count, capped', () => {
    expect(fitSize('T', ['a'], 24).w).toBe(110);
    expect(fitSize('T', ['A very long field name here'], 24).w).toBeGreaterThan(200);
    expect(fitSize('T', Array.from({ length: 50 }, (_, i) => `f${i}`), 24).h).toBe(fitSize('T', Array.from({ length: 15 }, (_, i) => `f${i}`), 24).h);
    expect(fitSize('T', ['a', 'b', 'c'], 24).h).toBeLessThan(fitSize('T', Array.from({ length: 10 }, (_, i) => `f${i}`), 24).h);
  });
});

describe('field list alias', () => {
  it('renames the alias in tables, joins and columns', () => {
    let d = qbeReducer(emptyQbe(), { type: 'addTable', name: 'Clients', relations: [] });
    d = qbeReducer(d, { type: 'addTable', name: 'Commandes', relations: [] });
    d = qbeReducer(d, { type: 'addJoin', join: { l: 'Clients', lField: 'Id', r: 'Commandes', rField: 'Client', kind: 'inner' } });
    d = qbeReducer(d, { type: 'addField', table: 'Clients', field: 'Nom' });
    d = qbeReducer(d, { type: 'renameAlias', from: 'Clients', to: 'C' });
    expect(d.tables[0]).toEqual({ name: 'Clients', alias: 'C' });
    expect(d.joins[0]).toMatchObject({ l: 'C', r: 'Commandes' });
    expect(d.columns[0]).toMatchObject({ table: 'C', field: '[Nom]' });
    d = qbeReducer(d, { type: 'renameAlias', from: 'C', to: 'Clients' });
    expect(d.tables[0]).toEqual({ name: 'Clients' });
  });
});

describe('query design menu labels', () => {
  const all = (l: (typeof UI_LANGUAGES)[number]) => qdMenuGroups('pane', st()).flat().flatMap((x) => [x, ...(x.submenu ?? [])]).concat(qdMenuGroups('list', st()).flat(), qdMenuGroups('join', st()).flat(), qdMenuGroups('grid', st()).flat()).map((x) => get(catalogs[l], x.labelKey) as string);
  it.each(UI_LANGUAGES)('%s: one access key per label', (l) => {
    for (const raw of all(l)) { expect(raw, l).toBeTruthy(); expect(raw.split('&').length, raw).toBe(2); expect(accessKey(raw).key, raw).not.toBe(''); }
  });
  // Access shares P between Parameters and Properties in the upper pane's menu; the others are unique
  it.each(UI_LANGUAGES)('%s: no access key shared inside the field list, join and grid menus, nor a submenu', (l) => {
    const sets: string[][] = [];
    for (const m of ['list', 'join', 'grid'] as QdMenu[]) sets.push(qdMenuGroups(m, st()).flat().map((x) => x.labelKey).filter((k) => m !== 'grid' || k !== 'query.ctx.props'));   // Access (fr) shares P: Cut, Properties
    for (const x of qdMenuGroups('pane', st()).flat()) if (x.submenu) sets.push(x.submenu.map((y) => y.labelKey));
    for (const keys of sets) {
      const letters = keys.map((k) => foldKey(accessKey(get(catalogs[l], k)).key));
      expect(new Set(letters).size, `${l} ${keys.join()}: ${letters.join('')}`).toBe(letters.length);
    }
  });
});

describe('alias rename in cell texts', () => {
  it('rewrites [Old]. outside the literals, with a replacer that takes $ literally', () => {
    expect(renameQualifier(`[C].[Nom] & "[C].x" & '[C].y' & #1/1/2020# & [CC].[a]`, 'C', 'D')).toBe(`[D].[Nom] & "[C].x" & '[C].y' & #1/1/2020# & [CC].[a]`);
    expect(renameQualifier('[C].[Nom] > 1', 'c', "$&x$'")).toBe("[$&x$'].[Nom] > 1");
    expect(renameQualifier('[a]]b].[x]', 'a]b', 'Z')).toBe('[Z].[x]');
  });
  it('a typed Alias.Field is canonical [Alias].[Field] in a grid cell, so the rename reaches it', () => {
    const ctx = { lang: 'en' as const, region: localeInfo('en-US') };
    const canon = toCanonical('C.Nom > 1', ctx, { qualified: true, ...QUERY_PARSE });
    expect(canon).toBe('[C].[Nom] > 1');
    expect(renameQualifier(canon, 'C', 'D')).toBe('[D].[Nom] > 1');
  });
});

describe('Remove Table leaving references to its alias', () => {
  it('keeps the other columns cells as typed; saving names the unknown reference instead of crashing', () => {
    let d = qbeReducer(emptyQbe(), { type: 'addTable', name: 'Clients', relations: [] });
    d = qbeReducer(d, { type: 'addTable', name: 'Commandes', relations: [] });
    d = qbeReducer(d, { type: 'addField', table: 'Clients', field: 'Nom' });
    d = qbeReducer(d, { type: 'setCell', col: 0, row: 'criteria0', value: '[Commandes].[Montant] > 1' });
    d = qbeReducer(d, { type: 'removeTable', alias: 'Commandes' });
    expect(d.tables).toEqual([{ name: 'Clients' }]);
    expect((d.columns[0] as { criteria: string[] }).criteria[0]).toBe('[Commandes].[Montant] > 1');   // left as is (Access shows the unknown field later)
    let err: unknown = null;
    try { fromQbe(d, () => true); } catch (e) { err = e; }
    // either it reads (the SQL then fails at run/save with the engine's message) or it throws the controlled invalid-query error
    if (err) expect(String(err)).toMatch(/bc:invalidQuery/);
  });
});
