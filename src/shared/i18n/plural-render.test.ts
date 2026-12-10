import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { catalogs } from './catalogs';
import { UI_LANGUAGES } from './index';

const make = async (lng: string) => {
  const i = i18next.createInstance();
  await i.init({ lng, fallbackLng: 'en', resources: Object.fromEntries(UI_LANGUAGES.map((l) => [l, { translation: catalogs[l] }])), interpolation: { escapeValue: false } });
  return i;
};

it('an exact number of millions is said in the language of the interface', async () => {
  const en = (await make('en')).t;
  for (const lng of UI_LANGUAGES) {
    const t = (await make(lng)).t;
    for (const key of ['find.replacedCount', 'export.report.line.tableExported']) for (const count of [1_000_000, 2_000_000]) {
      const p = { count, n: count, object: 'T' };
      if (lng !== 'en') expect(t(key, p), `${lng} ${key}`).not.toBe(en(key, p));
    }
  }
});

// i18n-03: a count of 1 is said in the singular, in every language that has one
describe('plural agreement', () => {
  it.each([
    ['en', 'find.replacedCount', '1 replacement made.', '2 replacements made.'],
    ['fr', 'find.replacedCount', '1 remplacement effectué.', '2 remplacements effectués.'],
    ['de', 'find.replacedCount', '1 Ersetzung vorgenommen.', '2 Ersetzungen vorgenommen.'],
    ['es', 'report.perView', '1 página', '2 páginas'],
    ['it', 'report.perView', '1 pagina', '2 pagine'],
    ['pt', 'report.perView', '1 página', '2 páginas'],
    ['nl', 'report.perView', '1 pagina', "2 pagina's"],
    ['fr', 'export.report.line.tableExported', '1 ligne exportée', '2 lignes exportées'],
    ['fr', 'import.access.backEndRow', '(1 table liée)', '(2 tables liées)'],
    ['fr', 'webpublish.rights.someColumns', '1 colonne sur', '2 colonnes sur'],
    ['es', 'webpublish.rights.someColumns', '1 columna de', '2 columnas de'],
  ])('%s %s', async (lng, key, one, other) => {
    const t = (await make(lng)).t;
    expect(t(key, { count: 1, n: 1, object: 'T' })).toContain(one);
    expect(t(key, { count: 2, n: 2, object: 'T' })).toContain(other);
  });
  it('Polish has one, few and many', async () => {
    const t = (await make('pl')).t;
    const s = (n: number) => t('imageGallery.deleteInUse', { count: n });
    expect(s(1)).toContain('1 zapisany formularz lub raport');
    expect(s(3)).toContain('3 zapisane formularze lub raporty');
    expect(s(5)).toContain('5 zapisanych formularzy lub raportów');
  });
});
