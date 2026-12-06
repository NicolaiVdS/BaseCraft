import { describe, expect, it } from 'vitest';
import { emptyWebApp, holds, parseWebApp } from './web-app';

const ok = () => ({ ...emptyWebApp(), forms: [{ name: 'F', roles: ['*'], rights: { edit: true, add: false, delete: false } }], tables: [{ name: 'T', read: ['sales'], insert: [], update: [], delete: [] }] });

describe('web whitelist', () => {
  it('reads what it wrote', () => { expect(parseWebApp(JSON.parse(JSON.stringify(ok())))).toEqual(ok()); });
  it('refuses what it cannot read exactly (fail closed)', () => {
    for (const bad of [null, [], { version: 2 }, { ...ok(), forms: 'x' }, { ...ok(), forms: [{ name: '', roles: [] }] }, { ...ok(), tables: [{ name: 'T', read: 'all' }] },
      { ...ok(), forms: [...ok().forms, { name: 'f', roles: [], rights: {} }] }, { ...ok(), startForm: 'Nope' }, { ...ok(), reports: [{ name: 'R', roles: [], export: ['exe'] }] },
      { ...ok(), queries: [{ name: 'Q', roles: [], kind: 'write' }] }]) expect(() => parseWebApp(bad), JSON.stringify(bad)).toThrow(/webApp/);
  });
  it('matches roles: nobody, anybody, a shared role without case', () => {
    expect(holds([], ['a'])).toBe(false); expect(holds(['*'], [])).toBe(true); expect(holds(['Sales'], ['sales'])).toBe(true); expect(holds(['Sales'], ['hr'])).toBe(false);
  });
});
