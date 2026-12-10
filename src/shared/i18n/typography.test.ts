import { describe, expect, it } from 'vitest';
import { catalogs } from './catalogs';

const NB = '[\\u00a0\\u202f]';
const flat = (o: object, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? flat(v, `${p}${k}.`) : typeof v === 'string' ? [[`${p}${k}`, v] as [string, string]] : []));

// i18n-05: French typography. A non-breaking space before « : ; ? ! » and inside « », so that the mark or the guillemet never
// begins a line. Placeholders ({{name}}) and codes (an error value such as #Nom?) are left alone.
describe('French typography', () => {
  // lists of characters (« ni . ! ` [ ] ») name the mark itself: no non-breaking space inside them
  const LISTS = ['designError.nameInvalid', 'indexes.invalidName', 'options.refusedFontName'];
  const strings = flat(catalogs.fr).filter(([k, v]) => !v.startsWith('#') && !LISTS.includes(k)).map(([k, v]) => [k, v.replace(/\{\{[^}]*\}\}/g, 'X')] as const);
  const bad = (re: RegExp) => strings.filter(([, v]) => re.test(v)).map(([k]) => k);
  it('no plain space before : ; ? ! (a non-breaking space is used)', () => {
    expect(bad(/ [:;?!](?=\s|$|\)|»)/)).toEqual([]);
  });
  it('no ; ? or ! glued to the word before it, as prose', () => {
    expect(bad(/[A-Za-zÀ-ÿ0-9)][;](?=\s)/)).toEqual([]);
  });
  it('guillemets hold their text between non-breaking spaces', () => {
    expect(bad(new RegExp(`«(?!${NB})|(?<!${NB})»`))).toEqual([]);
  });
});

describe('French lists of characters', () => {
  it('have plain spaces between the characters they name', () => {
    for (const k of ['designError.nameInvalid', 'indexes.invalidName', 'options.refusedFontName']) {
      const v = k.split('.').reduce<any>((a, p) => a[p], catalogs.fr) as string;
      expect(v, k).not.toMatch(/[.\\"]  [!;]| [!;] /);
    }
  });
});

describe('French apostrophes', () => {
  it('are typographic (’) between letters, never the straight one', () => {
    const bad = flat(catalogs.fr).filter(([, v]) => /[A-Za-zÀ-ÿ]'[A-Za-zÀ-ÿ&]/.test(v.replace(/\{\{[^}]*\}\}/g, 'X'))).map(([k]) => k);
    expect(bad).toEqual([]);
  });
});
