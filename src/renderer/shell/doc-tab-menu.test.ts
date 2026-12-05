import { describe, expect, it } from 'vitest';
import { catalogs } from '../../shared/i18n/catalogs';
import { UI_LANGUAGES } from '../../shared/i18n';
import type { DocKind } from '../state/app-state';
import { accessKey, foldKey } from './nav-menu';
import { TAB_MENU_ITEMS, tabMenuCommand, tabMenuGroups, type TabMenuId } from './doc-tab-menu';

describe('document tab menu items', () => {
  it('lists Access\'s items per object type', () => {
    expect(tabMenuGroups('table')).toEqual([['save', 'close'], ['closeAll'], ['viewDesign', 'viewDatasheet']]);
    expect(tabMenuGroups('query')).toEqual([['save', 'close'], ['closeAll'], ['viewDesign', 'viewSql', 'viewDatasheet']]);
    expect(tabMenuGroups('form')).toEqual([['save', 'close'], ['closeAll'], ['viewForm', 'viewDatasheet', 'viewLayout', 'viewDesign']]);
    expect(tabMenuGroups('report')).toEqual([['save', 'close'], ['closeAll'], ['viewState', 'viewPrintPreview', 'viewLayout', 'viewDesign']]);
    for (const k of ['macro', 'module', 'relations'] as DocKind[]) expect(tabMenuGroups(k)).toEqual([['save', 'close'], ['closeAll']]);
  });
  it('leaves out the views the object refuses (hidden, never greyed), and Design, SQL and Layout in a Runtime base', () => {
    expect(tabMenuGroups('form', { refused: ['viewLayout'] }).flat()).toEqual(['save', 'close', 'closeAll', 'viewForm', 'viewDatasheet', 'viewDesign']);
    expect(tabMenuGroups('form', { refused: ['viewDatasheet', 'viewLayout'] }).flat()).toEqual(['save', 'close', 'closeAll', 'viewForm', 'viewDesign']);
    expect(tabMenuGroups('report', { refused: ['viewLayout'] }).flat()).not.toContain('viewLayout');
    expect(tabMenuGroups('query', { refused: ['viewDesign'] }).flat()).toEqual(['save', 'close', 'closeAll', 'viewSql', 'viewDatasheet']);
    expect(tabMenuGroups('query', { runMode: true }).flat()).toEqual(['save', 'close', 'closeAll', 'viewDatasheet']);
    expect(tabMenuGroups('form', { runMode: true }).flat()).toEqual(['save', 'close', 'closeAll', 'viewForm', 'viewDatasheet']);
  });
  it('runs views as ribbon commands, Close and Close All as the shell\'s', () => {
    expect(tabMenuCommand('viewSql')).toBe('viewSql');
    expect(tabMenuCommand('save')).toBe('save');
    expect(tabMenuCommand('close')).toBeNull();
    expect(tabMenuCommand('closeAll')).toBeNull();
  });
});

describe('document tab menu labels', () => {
  const get = (o: any, k: string) => k.split('.').reduce((a, p) => a?.[p], o);
  const kinds: DocKind[] = ['table', 'query', 'form', 'report', 'macro'];
  it.each(UI_LANGUAGES)('%s: one access key per label, none shared in a menu', (l) => {
    for (const id of Object.keys(TAB_MENU_ITEMS) as TabMenuId[]) {
      const raw = get(catalogs[l], TAB_MENU_ITEMS[id].labelKey) as string;
      expect(raw.split('&').length, raw).toBe(2);
      expect(accessKey(raw).key, raw).not.toBe('');
    }
    for (const kind of kinds) for (const o of [{}, { refused: ['viewLayout' as const] }]) {
      const keys = tabMenuGroups(kind, o).flat().map((id) => foldKey(accessKey(get(catalogs[l], TAB_MENU_ITEMS[id].labelKey)).key));
      expect(new Set(keys).size, `${kind} ${keys}`).toBe(keys.length);
    }
  });
});
