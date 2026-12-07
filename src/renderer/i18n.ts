import i18next from 'i18next';
import { catalogs } from '../shared/i18n/catalogs';
import { isUiLanguage, UI_LANGUAGES } from '../shared/i18n';
import { api } from './bridge';

export const i18n = i18next.createInstance();
void i18n.init({
  resources: Object.fromEntries(UI_LANGUAGES.map((l) => [l, { translation: catalogs[l] }])),
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  initAsync: false,
});

export function applyTheme(theme: 'system' | 'light' | 'dark'): void {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

let asked = 0;
/** `reload`: the language's file was just added or replaced. A later call wins over one still waiting for its file's texts. */
export async function applyUi(theme: 'system' | 'light' | 'dark', uiLanguage: string, reload = false): Promise<unknown> {
  const call = ++asked;
  applyTheme(theme);
  if (!isUiLanguage(uiLanguage) && (reload || !i18n.hasResourceBundle(uiLanguage, 'translation'))) {
    const texts = (await api.app.languages().catch(() => [])).find((p) => p.code === uiLanguage)?.texts;
    if (texts) { i18n.removeResourceBundle(uiLanguage, 'translation'); i18n.addResourceBundle(uiLanguage, 'translation', texts); }
    if (call !== asked) return;
  }
  document.documentElement.lang = uiLanguage;
  return i18n.changeLanguage(uiLanguage);
}
