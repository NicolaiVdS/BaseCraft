// The language files: <userData>/languages (File › Options adds them there) and a `languages` folder beside the application, which an
// administrator may fill. One <code>.json per language, read when the application starts.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { LanguagePack } from '../shared/i18n';
import { languageOfFile } from '../shared/i18n';
import { readLanguageFile } from '../shared/i18n/language-file';

const MAX_BYTES = 5 * 1024 * 1024; // the built-in catalogs are about 250 KB

function readPack(code: string, file: string): LanguagePack {
  let raw = '';
  try { if (statSync(file).size <= MAX_BYTES) raw = readFileSync(file, 'utf8'); } catch { /* unreadable: damaged */ }
  return readLanguageFile(code, raw);
}

/** Never throws: a missing folder has none, a damaged file is listed without texts. The first folder wins, unless its file is damaged. */
export function readLanguages(dirs: string[]): LanguagePack[] {
  const found = new Map<string, LanguagePack>();
  for (const d of dirs) {
    let names: string[] = [];
    try { names = readdirSync(d); } catch { /* no such folder */ }
    for (const n of names) {
      const code = languageOfFile(n);
      if (!code || code === 'builtIn' || found.get(code)?.texts) continue;
      const p = readPack(code, join(d, n));
      if (p.texts || !found.has(code)) found.set(code, p);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Copies a language file into `dir` (over the one of the same language) and returns its code. Rejects bc:badLanguageFile|name, |builtIn or |content: nothing is written. */
export function addLanguage(dir: string, file: string): string {
  const code = languageOfFile(basename(file));
  if (!code || code === 'builtIn') throw new TypeError(`bc:badLanguageFile|${code ?? 'name'}`);
  if (!readPack(code, file).texts) throw new TypeError('bc:badLanguageFile|content');
  const bytes = readFileSync(file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${code}.json`), bytes);
  return code;
}
