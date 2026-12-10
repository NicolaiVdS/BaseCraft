import { describe, expect, it } from 'vitest';
import { columnWritable, emptyWebApp, holds, parseWebApp } from './web-app';

const ok = () => ({ ...emptyWebApp(), forms: [{ name: 'F', roles: ['*'], rights: { edit: true, add: false, delete: false } }], tables: [{ name: 'T', read: ['sales'], insert: [], update: [], delete: [] }] });

describe('web whitelist', () => {
  it('reads what it wrote', () => { expect(parseWebApp(JSON.parse(JSON.stringify(ok())))).toEqual(ok()); });
  it('refuses what it cannot read exactly (fail closed)', () => {
    for (const bad of [null, [], { version: 3 }, { ...ok(), forms: 'x' }, { ...ok(), forms: [{ name: '', roles: [] }] }, { ...ok(), tables: [{ name: 'T', read: 'all' }] },
      { ...ok(), forms: [...ok().forms, { name: 'f', roles: [], rights: {} }] }, { ...ok(), startForm: 'Nope' }, { ...ok(), reports: [{ name: 'R', roles: [], export: ['exe'] }] },
      { ...ok(), queries: [{ name: 'Q', roles: [], kind: 'write' }] }]) expect(() => parseWebApp(bad), JSON.stringify(bad)).toThrow(/webApp/);
  });
  it('matches roles: nobody, anybody, a shared role without case', () => {
    expect(holds([], ['a'])).toBe(false); expect(holds(['*'], [])).toBe(true); expect(holds(['Sales'], ['sales'])).toBe(true); expect(holds(['Sales'], ['hr'])).toBe(false);
  });
});

describe('M25: writable columns', () => {
  const tab = (extra: object) => ({ version: 1, tables: [{ name: 'T', read: ['*'], insert: ['*'], ...extra }] });
  it('a whitelist of 0.9.0 to 0.9.2 reads as before: no list, version 1', () => {
    const a = parseWebApp(tab({}));
    expect(a.version).toBe(1);
    expect(a.tables[0]).toEqual({ name: 'T', read: ['*'], insert: ['*'], update: [], delete: [] });
  });
  it('a list of columns makes version 2, so that an older server stops instead of serving wider', () => {
    const a = parseWebApp(tab({ writeColumns: ['A', 'B'] }));
    expect(a.version).toBe(2);
    expect(a.tables[0]!.writeColumns).toEqual(['A', 'B']);
    expect(parseWebApp(JSON.parse(JSON.stringify(a)))).toEqual(a);
    expect(parseWebApp(tab({ writeColumns: [] })).tables[0]!.writeColumns).toEqual([]);   // an empty list: no column
    for (const bad of ['A', [1], [''], null]) expect(() => parseWebApp(tab({ writeColumns: bad }))).toThrow(/webApp/);
  });
  it('insertColumns and updateColumns limit one right each, over writeColumns; they make version 2 too', () => {
    const a = parseWebApp(tab({ insertColumns: ['A'], updateColumns: ['B'] }));
    expect(a.version).toBe(2);
    expect(parseWebApp(JSON.parse(JSON.stringify(a)))).toEqual(a);
    const t = a.tables[0]!;
    expect([columnWritable(t, 'A', 'insert'), columnWritable(t, 'B', 'insert'), columnWritable(t, 'A', 'update'), columnWritable(t, 'B', 'update')]).toEqual([true, false, false, true]);
    const only = parseWebApp(tab({ updateColumns: ['B'] })).tables[0]!;   // adding is not limited
    expect([columnWritable(only, 'A', 'insert'), columnWritable(only, 'A', 'update')]).toEqual([true, false]);
    const both = parseWebApp(tab({ writeColumns: ['A'], updateColumns: ['A', 'B'] })).tables[0]!;
    expect([columnWritable(both, 'B', 'insert'), columnWritable(both, 'B', 'update')]).toEqual([false, true]);
    expect(columnWritable(both, 'B')).toBe(false);   // no right named: the common list
    for (const bad of ['A', [1], null]) expect(() => parseWebApp(tab({ insertColumns: bad }))).toThrow(/webApp/);
  });
});

