import type { UiLanguage } from '../shared/i18n';
import { EN } from './catalog-en';
import { de, es, fr } from './catalog-a';
import { it, nl, pt } from './catalog-b';
import { ja, ko, pl, zh } from './catalog-c';
import { EN2, MORE } from './catalog-more';

const all = (lang: UiLanguage, base: Record<string, string>): Record<string, string> => ({ ...base, ...(lang === 'en' ? EN2 : MORE[lang]) });

/** The command line's own sentences by language; src/cli/catalog.test.ts checks every language has every sentence, with the same `{{values}}`. */
export const OWN: Record<UiLanguage, Record<string, string>> = {
  en: all('en', EN), fr: all('fr', fr), de: all('de', de), es: all('es', es), it: all('it', it), ja: all('ja', ja), ko: all('ko', ko), nl: all('nl', nl), pl: all('pl', pl), pt: all('pt', pt), zh: all('zh', zh),
};
