import { describe, it, expect } from 'vitest';
import { catalogs } from './catalogs';
import { UI_LANGUAGES } from './index';

/** The labels of File > Options > Current Database, by section: one access key (the letter after `&`) each, none twice in a section. */
const SECTIONS: Record<string, string[]> = {
  application: ['appTitle', 'appIcon', 'iconForForms', 'startupForm', 'webForm', 'defaultZoom', 'zoomDisabled', 'monaco', 'statusBar', 'docOverlapping', 'docTabbed', 'documentTabs', 'specialKeys', 'compactOnClose', 'personalInfo', 'themedControls', 'layoutView', 'datasheetDesign', 'truncated', 'pictureSource', 'pictureBitmap'],
  navigation: ['showNavPane'],
  ribbon: ['ribbonName', 'shortcutBar', 'fullMenus', 'shortcutMenus'],
  autoCorrect: ['track', 'perform', 'log'],
  filter: ['listIndexed', 'listNonIndexed', 'listOdbc'],
  cache: ['cacheFormat', 'cacheClear', 'cacheNever'],
  types: ['bigInt', 'dateTime2'],
};
const fold = (c: string) => c.normalize('NFD')[0]!.toLowerCase();

describe('options.db access keys', () => {
  it.each(UI_LANGUAGES)('%s: one access key per label, unique inside its section', (l) => {
    const db = (catalogs[l] as unknown as { options: { db: Record<string, string> } }).options.db;
    for (const [section, keys] of Object.entries(SECTIONS)) {
      const letters = keys.map((k) => {
        const m = [...db[k]!.matchAll(/&(.)/g)];
        expect(m, `${l} ${k}`).toHaveLength(1);
        return fold(m[0]![1]!);
      });
      expect(new Set(letters).size, `${l} ${section}: ${letters.join('')}`).toBe(letters.length);
    }
  });
});
