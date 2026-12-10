import { describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import { DEFAULT_NAV_OPTIONS } from '../../shared/nav-view';
import { catalogs } from '../../shared/i18n/catalogs';
import { UI_LANGUAGES } from '../../shared/i18n';
import { accessKey, foldKey, navMenuGroups, type NavMenuContext, type NavMenuItem } from './nav-menu';
import './nav-menu-items';
import '../exchange/exchange-menu';
import '../macro/macro-menu';

vi.mock('../bridge', () => ({ api: {} }));
vi.mock('./document-views', () => ({ hasDocumentView: () => true, registerDocumentView: () => {} }));
vi.mock('./ObjectProperties', () => ({ showObjectProperties: () => {} }));
vi.mock('../exchange/export', () => ({ exportNamed: () => {} }));
vi.mock('../exchange/paste', () => ({ pasteClip: () => {} }));
vi.mock('../datasheet/glide-keyboard', () => ({ installEditorCommitFix: () => {} }));

const CUSTOM = { ...DEFAULT_NAV_OPTIONS, category: 'c1', categories: [{ id: 'c1', name: 'Mine', groups: [{ id: 'g1', name: 'G', items: [] }, { id: 'g2', name: 'H', items: [] }] }] } as unknown as typeof DEFAULT_NAV_OPTIONS;
const tFor = (l: string): TFunction => ((key: string, vals: Record<string, string> = {}) => {
  const s = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], catalogs[l as keyof typeof catalogs]) as string;
  return s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vals[k] ?? '');
}) as unknown as TFunction;
const levels = (groups: NavMenuItem[][]): NavMenuItem[][] => [groups.flat(), ...groups.flat().flatMap((i) => (i.submenu?.length ? levels([i.submenu]) : []))];
const ctx = (kind: NavMenuContext['kind'], over: Partial<NavMenuContext> = {}): NavMenuContext => ({
  kind, name: 'X', readOnly: false, runtime: false, modal: {} as never, dispatch: () => undefined, reselect: () => undefined, tabs: [],
  nav: { opts: CUSTOM, category: 'c1', group: 'g1', set: () => undefined }, ...over });

const clash = (l: string): { key: string; letter: string; used: string[] }[] => {
  const t = tFor(l), out: { key: string; letter: string; used: string[] }[] = [];
  for (const kind of ['table', 'query', 'form', 'report', 'macro', 'module'] as const) {
    for (const over of [{}, { runtime: true }, { readOnly: true }]) {
      for (const level of levels(navMenuGroups(ctx(kind, over)))) {
        const seen = new Map<string, string>();
        const used = level.filter((i) => !i.heading && !i.literal).map((i) => foldKey(accessKey(t(i.labelKey, i.labelValues)).key)).filter(Boolean);
        for (const i of level) {
          if (i.heading || i.literal) continue;
          const k = foldKey(accessKey(t(i.labelKey, i.labelValues)).key);
          if (!k) continue;
          if (seen.has(k)) out.push({ key: i.labelKey, letter: k, used });
          seen.set(k, i.id);
        }
      }
    }
  }
  return out;
};
if (process.env.BC_DUMP_CLASHES) { for (const l of UI_LANGUAGES) console.log('CLASH ' + l + ' ' + JSON.stringify(clash(l))); }

// i18n-04: two commands of one menu never share the underlined letter (Navigation Pane menus, every kind of object, 11 languages)
describe.each(UI_LANGUAGES)('Navigation Pane menus: access keys are unique per level: %s', (l) => {
  it('no two items of a menu level share a key', () => {
    expect(clash(l).map((c) => `${c.key} (${c.letter})`)).toEqual([]);
  });
});
