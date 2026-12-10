import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_NAV_OPTIONS, type NavOptions } from '../../shared/nav-view';
import type { NavMenuContext } from '../shell/nav-menu';

const api = vi.hoisted(() => ({ objects: { delete: vi.fn(async () => ({ ok: true })), list: vi.fn(async () => []), get: vi.fn() }, tables: { list: vi.fn(async () => []), design: vi.fn() }, app: { getSettings: vi.fn(async () => ({ confirmDocumentDeletions: true })) } }));
vi.mock('../bridge', () => ({ api }));
vi.mock('../shell/ObjectProperties', () => ({ showObjectProperties: () => {} }));
vi.mock('../shell/document-views', () => ({ hasDocumentView: () => true }));
const { runNavItem } = await import('../shell/nav-menu');
await import('./nav-menu-query');

// Delete on the shortcut of a query in a custom group removes the shortcut only: the query stays, nothing is asked.
describe('Delete on a query shortcut', () => {
  const opts: NavOptions = { ...DEFAULT_NAV_OPTIONS, category: 'c1', categories: [{ id: 'c1', name: 'V', groups: [{ id: 'a', name: 'A', items: ['query:Q', 'query:R'] }, { id: 'u', name: 'U', items: [] }] }] };
  const run = async (group: string) => {
    const set = vi.fn();
    const confirm = vi.fn();
    const c: NavMenuContext = { kind: 'query', name: 'Q', readOnly: false, runtime: false, modal: { confirm } as unknown as NavMenuContext['modal'], dispatch: vi.fn(), reselect: vi.fn(), nav: { opts, category: 'c1', group, set } };
    expect(runNavItem(c, 'delete')).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    return { set, confirm };
  };
  it('in a custom group: only the shortcut goes', async () => {
    const { set, confirm } = await run('a');
    expect(set).toHaveBeenCalledOnce();
    expect(set.mock.calls[0]![0].categories[0].groups[0].items).toEqual(['query:R']);
    expect(api.objects.delete).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });
  it('outside a custom group: the question, then the query itself', async () => {
    const { set, confirm } = await run('u');
    expect(set).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledOnce();
  });
});
