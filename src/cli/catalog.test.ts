import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UI_LANGUAGES } from '../shared/i18n';
import { OWN } from './catalog';
import { getLanguage, setLanguage, t } from './messages';

const values = (s: string): string[] => [...new Set(s.match(/\{\{\w+\}\}/g) ?? [])].sort();

describe("the command line's own sentences", () => {
  it.each(UI_LANGUAGES)('%s: every sentence, none empty, the same values as the English one', (lang) => {
    expect(Object.keys(OWN[lang]).sort()).toEqual(Object.keys(OWN.en).sort());
    for (const [k, v] of Object.entries(OWN[lang])) {
      expect(v, `${lang} ${k}`).not.toBe('');
      expect(values(v), `${lang} ${k}`).toEqual(values(OWN.en[k]!));
    }
  });
  it('every sentence the sources ask for exists', () => {
    const asked = new Set<string>();
    for (const f of fs.readdirSync(__dirname)) {
      if (!/\.ts$/.test(f) || /\.test\.ts$/.test(f) || /^catalog/.test(f)) continue;
      for (const m of fs.readFileSync(path.join(__dirname, f), 'utf8').matchAll(/\b(?:fail|t|word)\(\s*'([\w.]+)'/g)) asked.add(m[1]!);
    }
    // design.* and relation.* come from the application's own catalogue
    const missing = [...asked].filter((k) => !(k in OWN.en) && !k.startsWith('design.') && !k.startsWith('relation.'));
    expect(missing).toEqual([]);
  });
  it('the language is a code of the interface, regional forms included', () => {
    expect(setLanguage('fr_FR.UTF-8')).toBe(true);
    expect(getLanguage()).toBe('fr');
    expect(t('unknownKey', { key: 'a', where: 'b' })).toBe('clé inconnue « a » dans b');
    expect(setLanguage('zh-CN')).toBe(true);
    expect(setLanguage('xx')).toBe(false);
    setLanguage('en');
  });
});
