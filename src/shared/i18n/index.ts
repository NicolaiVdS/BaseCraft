export const UI_LANGUAGES = ['fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'ja', 'zh', 'ko'] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];
export const isUiLanguage = (v: unknown): v is UiLanguage => (UI_LANGUAGES as readonly unknown[]).includes(v);

export type LanguageTexts = { [key: string]: string | LanguageTexts };
/** A language read from a file (language-file.ts): its code, its own name, how much of the interface it translates; `texts` null: the file is damaged. */
export interface LanguagePack { code: string; name: string; percent: number; texts: LanguageTexts | null }

/** The language a file is for, from its name (uz.json, zh-TW.json): null when the name is no language code, 'builtIn' when BaseCraft has that language. */
export function languageOfFile(name: string): string | null {
  const m = /^([a-z]{2,3}(?:[-_][a-z0-9]{2,8})*)\.json$/i.exec(name);
  if (!m) return null;
  let code: string | undefined;
  try { code = Intl.getCanonicalLocales(m[1]!.replace(/_/g, '-'))[0]; } catch { return null; }
  // ponytail: no fr-* nor frr/frp file, the interface tests `startsWith('fr')` for French formulas; use formulaLang there if one is ever wanted
  return !code ? null : isUiLanguage(code) || code.startsWith('fr') ? 'builtIn' : code;
}
/** A built-in language, or a code a language file may have (whether the file is there or not). */
export const isLanguageCode = (v: unknown): v is string => isUiLanguage(v) || (typeof v === 'string' && languageOfFile(`${v}.json`) === v);

/** The chosen language, or the system region's (the closest one: zh-TW, then zh = Simplified), when it is built in or among `files`; English otherwise. */
export function resolveUiLanguage(setting: string, systemLocale: string, files: readonly string[] = []): string {
  const known = [...files, ...UI_LANGUAGES];
  if (setting !== 'system') return known.includes(setting) ? setting : 'en';
  const parts = systemLocale.toLowerCase().split(/[-_]/);
  for (let n = parts.length; n > 0; n--) {
    const hit = known.find((c) => c.toLowerCase() === parts.slice(0, n).join('-'));
    if (hit) return hit;
  }
  return 'en';
}

/** Formulas, keywords and generated texts exist in French and English only; every other interface language uses English. */
export const formulaLang = (ui: string): 'fr' | 'en' => (ui === 'fr' ? 'fr' : 'en');

export function flattenKeys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v !== null && typeof v === 'object' ? flattenKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}
