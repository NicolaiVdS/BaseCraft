import { describe, expect, it } from 'vitest';
import { catalogs } from '../../shared/i18n/catalogs';
import { UI_LANGUAGES } from '../../shared/i18n';
import { assignTips, ENGLISH_LETTERS, matchTip, quickAccessTips, tipLabel } from './keytips';
import { visibleTabs, type RibbonContext } from './ribbon-model';

const get = (o: unknown, k: string): string => k.split('.').reduce<any>((a, p) => a?.[p], o) ?? k;
const noPrefix = (tips: Map<string, string>) => {
  const all = [...tips.values()];
  for (const a of all) for (const b of all) if (a !== b) expect(b.startsWith(a), `${a} is a prefix of ${b}`).toBe(false);
  expect(new Set(all).size).toBe(all.length);
};
const contexts: RibbonContext[] = [
  { hasBase: true, readOnly: false, mode: 'datasheet', isNew: false, kind: 'table' },
  { hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'table' },
  { hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'form' },
  { hasBase: true, readOnly: false, mode: 'run', isNew: false, kind: 'report' },
  { hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'query' },
];

describe('KeyTips letters', () => {
  it('Access English letters are kept for the tabs', () => {
    const t = assignTips([{ id: 'home', label: 'Home' }, { id: 'create', label: 'Create' }, { id: 'externalData', label: 'External Data' }, { id: 'databaseTools', label: 'Database Tools' }, { id: 'help', label: 'Help' }], ENGLISH_LETTERS, ['F']);
    expect([t.get('home'), t.get('create'), t.get('externalData'), t.get('databaseTools')]).toEqual(['H', 'C', 'X', 'Y']);
    noPrefix(t);
  });
  it('items that share an initial take another letter of their label, then two keys when letters run out', () => {
    const t = assignTips([{ id: 'a', label: 'Sort' }, { id: 'b', label: 'Save' }, { id: 'c', label: 'Find' }]);
    expect(t.get('a')).toBe('S'); expect(t.get('c')).toBe('F'); expect(t.get('b')).not.toBe('S'); noPrefix(t);
    noPrefix(assignTips([{ id: 'a', label: 'A' }, { id: 'b', label: 'A' }, { id: 'c', label: 'A' }]));
  });
  it('the Quick Access Toolbar is numbered 1-9 then 09, 08…', () => {
    expect(quickAccessTips(21)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '09', '08', '07', '06', '05', '04', '03', '02', '01', '0A', '0B', '0C']);
    const thirty = quickAccessTips(30);
    expect(new Set(thirty).size).toBe(30);
    for (const a of thirty) for (const b of thirty) if (a !== b) expect(b.startsWith(a)).toBe(false);   // « 01 » never hides « 010 »: every tip is reached
  });
  it('Japanese, Korean and Chinese labels take their letters from the English names', () => {
    expect(tipLabel('ホーム', 'Home')).toBe('Home');
    expect(tipLabel('Home', 'x')).toBe('Home');
    expect(assignTips([{ id: 'a', label: tipLabel('ホーム', 'Home') }, { id: 'b', label: tipLabel('作成', 'Create') }]).get('a')).toBe('H');
  });
  it('typed keys: a tip, the beginning of one, none', () => {
    const t = new Map([['x', 'SA'], ['y', 'F']]);
    expect([matchTip(t, 'f'), matchTip(t, 's'), matchTip(t, 'sa'), matchTip(t, 'q')]).toEqual(['y', 'more', 'x', null]);
  });
  // shell-02: unique per tab (and for the tabs themselves) in every language, for the real commands of the ribbon
  it.each(UI_LANGUAGES)('%s: tips of the tabs and of every tab\'s commands are unique and prefix-free', (lang) => {
    const cat = catalogs[lang];
    for (const ctx of contexts) {
      const tabs = visibleTabs(ctx);
      noPrefix(assignTips(tabs.map((x) => ({ id: x.id, label: x.label ?? get(cat, x.labelKey) })), lang === 'en' ? ENGLISH_LETTERS : {}, ['F']));
      for (const tab of tabs) {
        const items = tab.groups.flatMap((g) => g.commands).filter((c) => !c.planned && !c.box).map((c) => ({ id: c.id as string, label: get(cat, c.labelKey) }));
        const uniq = [...new Map(items.map((i) => [i.id, i])).values()];
        noPrefix(assignTips(uniq, lang === 'en' ? ENGLISH_LETTERS : {}));
      }
    }
  });
});
