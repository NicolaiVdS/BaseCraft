// An interface language that is not built in: one file, <code>.json, laid out as en.json. Anyone may have written it: only the texts of
// known keys are taken, one by one, and a text that cannot stand in for the English one is left out (the interface shows English there).
import { catalogs } from './catalogs';
import { isUiLanguage, UI_LANGUAGES, type LanguagePack, type LanguageTexts } from './index';

const PLURAL = /_(zero|one|two|few|many|other)$/;
const at = (o: unknown, key: string): unknown =>
  key.split('.').reduce<unknown>((a, p) => (a !== null && typeof a === 'object' && Object.hasOwn(a, p) ? (a as Record<string, unknown>)[p] : undefined), o);
const marks = (s: string) => [...new Set(s.match(/\{\{.*?\}\}/g) ?? [])].filter((m) => m !== '{{count}}').sort().join();

/** The English texts by key, the plural forms of a text together under its bare key. */
interface Group { plural: boolean; keys: string[]; texts: string[] }
let english: Map<string, Group> | undefined;
function groups(): Map<string, Group> {
  if (english) return english;
  const out = new Map<string, Group>();
  const walk = (o: object, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (typeof v !== 'string') { walk(v as object, `${prefix}${k}.`); continue; }
      const key = prefix + k, base = key.replace(PLURAL, '');
      const g = out.get(base) ?? { plural: false, keys: [], texts: [] };
      out.set(base, { plural: g.plural || base !== key, keys: [...g.keys, key], texts: [...g.texts, v] });
    }
  };
  walk(catalogs.en, '');
  return (english = out);
}

/** The same placeholders as an English form, no i18next nesting, no markup English does not have. */
const usable = (v: unknown, g: Group): v is string => typeof v === 'string' && v.trim() !== '' && !v.includes('$t(')
  && g.texts.some((e) => marks(e) === marks(v)) && (!v.includes('<') || g.texts.some((e) => e.includes('<')));

function put(to: LanguageTexts, key: string, v: string): void {
  const path = key.split('.'), last = path.pop()!;
  let o = to;
  for (const p of path) o = (o[p] ??= {}) as LanguageTexts;
  o[last] = v;
}

/** The language's name for itself, with a capital as the built-in ones (the code when the system has no name for it). */
function ownName(code: string): string {
  const n = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
  return n.charAt(0).toLocaleUpperCase(code) + n.slice(1);
}

/** Never throws. `texts` null: the file is damaged, or holds no translation. */
export function readLanguageFile(code: string, raw: string): LanguagePack {
  const damaged: LanguagePack = { code, name: ownName(code), percent: 0, texts: null };
  let file: unknown;
  try { file = JSON.parse(raw.replace(/^﻿/, '')); } catch { return damaged; }
  const rules = new Intl.PluralRules(code);
  const forms = rules.resolvedOptions().pluralCategories;
  // the forms whole numbers take: a form only fractions or millions take may be missing
  const needed = new Set(Array.from({ length: 201 }, (_, n) => rules.select(n)));
  const texts: LanguageTexts = {};
  let done = 0, total = 0;
  for (const [base, g] of groups()) {
    const found = new Map<string, string>();
    for (const k of g.plural ? [base, ...forms.map((f) => `${base}_${f}`)] : [base]) {
      const v = at(file, k);
      if (usable(v, g)) { found.set(k, v); put(texts, k, v); }
    }
    const whole = found.has(base) || (g.plural && [...needed].every((f) => found.has(`${base}_${f}`)));
    const same = whole && [...found.values()].every((v) => g.texts.includes(v));
    // left in English: not counted when a built-in language leaves it too (OK, PDF), else still to translate
    if (same && UI_LANGUAGES.some((l) => l !== 'en' && g.keys.some((k) => g.texts.includes(at(catalogs[l], k) as string)))) continue;
    total++;
    if (whole && !same) done++;
  }
  return done ? { ...damaged, percent: Math.floor((100 * done) / total), texts } : damaged;
}

/** The whole catalog for code that reads keys directly (the main process): the file's texts over the built-in catalog i18next falls back to. */
export function fileCatalog(p: LanguagePack): typeof catalogs.en {
  const over = (a: object, b: LanguageTexts): object => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => {
    const x = (a as LanguageTexts)[k], y = b[k];
    return [k, typeof x === 'object' && typeof y === 'object' ? over(x, y) : y ?? x];
  }));
  const parent = p.code.split('-')[0];
  return over(catalogs[isUiLanguage(parent) ? parent : 'en'], p.texts ?? {}) as typeof catalogs.en;
}
