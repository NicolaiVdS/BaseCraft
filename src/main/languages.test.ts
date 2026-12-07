import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { addLanguage, readLanguages } from './languages';

let root: string, own: string, shared: string;
const uz = (file: string) => JSON.stringify({ ribbon: { file } });
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'bc-lang-')); own = join(root, 'own'); shared = join(root, 'shared'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("the repository's own files (languages/) can be read; their rate is shown, never required", () => {
  const files = readdirSync('languages').filter((n) => n !== 'README.md'), packs = readLanguages(['languages']);
  for (const p of packs) { console.log(`languages/${p.code}.json: ${p.percent} % translated`); expect(p.texts, `${p.code}.json is damaged or holds no translation`).not.toBeNull(); }
  expect(packs.map((p) => `${p.code}.json`).sort()).toEqual(files.sort());
});

it('no folder: no language', () => expect(readLanguages([own, shared])).toEqual([]));

it('lists the files of both folders, a damaged one without texts, and ignores the rest', () => {
  mkdirSync(own); mkdirSync(shared);
  writeFileSync(join(own, 'uz.json'), uz('Fayl')); writeFileSync(join(own, 'tr.json'), '{"ribbon":'); writeFileSync(join(own, 'fr.json'), uz('x')); writeFileSync(join(own, 'notes.txt'), 'x');
  mkdirSync(join(own, 'sv.json'));
  writeFileSync(join(shared, 'uz.json'), uz('Other')); writeFileSync(join(shared, 'tr.json'), uz('Dosya'));
  expect(readLanguages([own, shared]).map((p) => [p.code, p.texts])).toEqual([['uz', { ribbon: { file: 'Fayl' } }], ['sv', null], ['tr', { ribbon: { file: 'Dosya' } }]]);
});

it('adds a file under its code, replaces it, and writes nothing for a file it refuses', () => {
  const put = (name: string, text: string) => { writeFileSync(join(root, name), text); return join(root, name); };
  expect(addLanguage(own, put('UZ.json', uz('Fayl')))).toBe('uz');
  expect(addLanguage(own, put('uz.json', uz('Fayl 2')))).toBe('uz');
  expect(() => addLanguage(own, put('uz.json', '{'))).toThrow('bc:badLanguageFile|content');
  expect(() => addLanguage(own, put('uzbek-language.json', uz('x')))).toThrow('bc:badLanguageFile|name');
  expect(() => addLanguage(own, put('de.json', uz('x')))).toThrow('bc:badLanguageFile|builtIn');
  expect(() => addLanguage(own, join(root, 'tr.json'))).toThrow('bc:badLanguageFile|content');
  expect(readdirSync(own)).toEqual(['uz.json']);
  expect(readFileSync(join(own, 'uz.json'), 'utf8')).toBe(uz('Fayl 2'));
  expect(addLanguage(own, join(own, 'uz.json'))).toBe('uz'); // the file already there
});
