import { describe, expect, it } from 'vitest';
import { catalogs } from './catalogs';
import { fileCatalog, readLanguageFile } from './language-file';
import { isLanguageCode, languageOfFile, resolveUiLanguage } from './index';

const read = (code: string, o: unknown) => readLanguageFile(code, JSON.stringify(o));
/** English with every text changed, placeholders kept. */
const translated = (o: object): object => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? `${v}ʻ` : translated(v as object)]));

describe('language files', () => {
  it('takes the code from the file name', () => {
    expect(['uz.json', 'UZ.JSON', 'zh_tw.json', 'uz-cyrl.json'].map(languageOfFile)).toEqual(['uz', 'uz', 'zh-TW', 'uz-Cyrl']);
    for (const f of ['readme.json', 'uz.txt', 'uz', '../uz.json', 'u.json', 'uz-.json', '']) expect(languageOfFile(f), f).toBeNull();
    for (const f of ['fr.json', 'fra.json', 'fr-CA.json', 'de.json']) expect(languageOfFile(f), f).toBe('builtIn');
    expect([isLanguageCode('uz'), isLanguageCode('fr'), isLanguageCode('UZ'), isLanguageCode('klingon'), isLanguageCode('../x'), isLanguageCode(3)]).toEqual([true, true, false, false, false, false]);
  });
  it('a complete file is at 100 %, named in its own language', () => {
    expect(read('uz', translated(catalogs.en))).toMatchObject({ code: 'uz', name: 'O‘zbek', percent: 100 });
  });
  it('a built-in catalog read as a file is complete too: a text other languages also keep in English is not missing', () => {
    expect(read('sv', catalogs.de).percent).toBe(100);
  });
  it('an untranslated copy of English holds nothing', () => {
    expect(read('uz', catalogs.en)).toMatchObject({ percent: 0, texts: null });
  });
  it('a partial file counts its texts, never 100 % by rounding', () => {
    const { ribbon, ...rest } = translated(catalogs.en) as Record<string, object>;
    expect(ribbon).toBeDefined();
    const p = read('uz', rest);
    expect(p.percent).toBeGreaterThan(50);
    expect(p.percent).toBeLessThan(100);
    const almost = translated(catalogs.en) as { ribbon: { file?: string } };
    delete almost.ribbon.file;
    expect(read('uz', almost).percent).toBe(99);
  });
  it('a damaged file has no texts and never throws', () => {
    for (const raw of ['', '{', '[]', 'null', '"x"', '{"ribbon":{"file":"Fa', '{"unknown":"x"}', '\u0000\u0001']) expect(readLanguageFile('uz', raw), raw).toMatchObject({ code: 'uz', percent: 0, texts: null });
  });
  it('reads a file saved with a byte order mark', () => {
    expect(readLanguageFile('uz', '﻿{"ribbon":{"file":"Fayl"}}').texts).toEqual({ ribbon: { file: 'Fayl' } });
  });
  it('drops a text it cannot use, and keeps the others', () => {
    const p = read('uz', { ribbon: { file: 'Fayl', label: '', quickAccess: 3, unknown: 'x', tab: 'x' }, dialog: { copyName: 'nusxa' }, app: { title: '$t(ribbon.file)', showList: '<b>x</b>' } });
    expect(p.texts).toEqual({ ribbon: { file: 'Fayl' } });
    expect(read('uz', { dialog: { copyName: '{{name}} nusxa' } }).texts).toEqual({ dialog: { copyName: '{{name}} nusxa' } });
    expect(read('uz', { dialog: { copyName: '{{name}} {{other}}' } }).texts).toBeNull();
  });
  it('never takes an inherited or a prototype key', () => {
    const p = readLanguageFile('uz', '{"__proto__":{"polluted":"x"},"constructor":{"prototype":{"polluted":"x"}},"ribbon":{"file":"Fayl"}}');
    expect(p.texts).toEqual({ ribbon: { file: 'Fayl' } });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('plurals follow the language: Russian needs its few and many', () => {
    const forms = { delete_one: '{{count}} a', delete_few: '{{count}} b', delete_many: '{{count}} c', delete_other: '{{count}} d' };
    const full = read('ru', { datasheet: forms });
    expect(full.texts).toEqual({ datasheet: forms });
    // Uzbek has no few: the key is not one of its own
    expect(read('uz', { datasheet: forms }).texts).toEqual({ datasheet: { delete_one: '{{count}} a', delete_other: '{{count}} d' } });
  });
  it('the main process gets a whole catalog: English where the file has nothing', () => {
    const c = fileCatalog(read('uz', { ribbon: { file: 'Fayl' } }));
    expect(c.ribbon.file).toBe('Fayl');
    expect(c.ribbon.quickAccess).toBe(catalogs.en.ribbon.quickAccess);
    expect(c.dialog).toEqual(catalogs.en.dialog);
    expect(catalogs.en.ribbon.file).not.toBe('Fayl');
    expect(fileCatalog(read('uz', null))).toEqual(catalogs.en);
  });
});

describe('the language shown', () => {
  it('a file language when its file is there, English otherwise', () => {
    expect(resolveUiLanguage('uz', 'fr-FR', ['uz'])).toBe('uz');
    expect(resolveUiLanguage('uz', 'fr-FR')).toBe('en');
    expect(resolveUiLanguage('fr', 'uz-UZ', ['uz'])).toBe('fr');
  });
  it('the system language finds its file, the closest one first', () => {
    expect(resolveUiLanguage('system', 'uz-Latn-UZ', ['uz'])).toBe('uz');
    expect(resolveUiLanguage('system', 'zh-TW', ['zh-TW'])).toBe('zh-TW');
    expect(resolveUiLanguage('system', 'zh-CN', ['zh-TW'])).toBe('zh');
    expect(resolveUiLanguage('system', 'uz-UZ')).toBe('en');
  });
});
