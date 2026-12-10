// The sentences of the command line, in the language of the run (--lang, BASECRAFT_LANG; English by default, so that a script's
// output does not change with the machine). The application's own texts are reused where it has them (table design errors, field
// errors, relationship errors, query errors, expression errors: src/shared/i18n); the rest is the small catalogue of catalog.ts.
import { dialog as dialogDe, designError as designErrorDe, fieldError as fieldErrorDe, expr as exprDe, relations as relationsDe, macro as macroDe, repair as repairDe } from '../shared/i18n/de.json';
import { dialog as dialogEn, designError as designErrorEn, fieldError as fieldErrorEn, expr as exprEn, relations as relationsEn, macro as macroEn, repair as repairEn } from '../shared/i18n/en.json';
import { dialog as dialogEs, designError as designErrorEs, fieldError as fieldErrorEs, expr as exprEs, relations as relationsEs, macro as macroEs, repair as repairEs } from '../shared/i18n/es.json';
import { dialog as dialogFr, designError as designErrorFr, fieldError as fieldErrorFr, expr as exprFr, relations as relationsFr, macro as macroFr, repair as repairFr } from '../shared/i18n/fr.json';
import { dialog as dialogIt, designError as designErrorIt, fieldError as fieldErrorIt, expr as exprIt, relations as relationsIt, macro as macroIt, repair as repairIt } from '../shared/i18n/it.json';
import { dialog as dialogJa, designError as designErrorJa, fieldError as fieldErrorJa, expr as exprJa, relations as relationsJa, macro as macroJa, repair as repairJa } from '../shared/i18n/ja.json';
import { dialog as dialogKo, designError as designErrorKo, fieldError as fieldErrorKo, expr as exprKo, relations as relationsKo, macro as macroKo, repair as repairKo } from '../shared/i18n/ko.json';
import { dialog as dialogNl, designError as designErrorNl, fieldError as fieldErrorNl, expr as exprNl, relations as relationsNl, macro as macroNl, repair as repairNl } from '../shared/i18n/nl.json';
import { dialog as dialogPl, designError as designErrorPl, fieldError as fieldErrorPl, expr as exprPl, relations as relationsPl, macro as macroPl, repair as repairPl } from '../shared/i18n/pl.json';
import { dialog as dialogPt, designError as designErrorPt, fieldError as fieldErrorPt, expr as exprPt, relations as relationsPt, macro as macroPt, repair as repairPt } from '../shared/i18n/pt.json';
import { dialog as dialogZh, designError as designErrorZh, fieldError as fieldErrorZh, expr as exprZh, relations as relationsZh, macro as macroZh, repair as repairZh } from '../shared/i18n/zh.json';
import { UI_LANGUAGES, type UiLanguage } from '../shared/i18n';
import { OWN } from './catalog';

type Tree = { [k: string]: unknown };
const APP: Record<UiLanguage, Tree> = {
  en: { dialog: dialogEn, designError: designErrorEn, fieldError: fieldErrorEn, expr: exprEn, relations: relationsEn, macro: macroEn, repair: repairEn },
  fr: { dialog: dialogFr, designError: designErrorFr, fieldError: fieldErrorFr, expr: exprFr, relations: relationsFr, macro: macroFr, repair: repairFr },
  de: { dialog: dialogDe, designError: designErrorDe, fieldError: fieldErrorDe, expr: exprDe, relations: relationsDe, macro: macroDe, repair: repairDe },
  es: { dialog: dialogEs, designError: designErrorEs, fieldError: fieldErrorEs, expr: exprEs, relations: relationsEs, macro: macroEs, repair: repairEs },
  it: { dialog: dialogIt, designError: designErrorIt, fieldError: fieldErrorIt, expr: exprIt, relations: relationsIt, macro: macroIt, repair: repairIt },
  ja: { dialog: dialogJa, designError: designErrorJa, fieldError: fieldErrorJa, expr: exprJa, relations: relationsJa, macro: macroJa, repair: repairJa },
  ko: { dialog: dialogKo, designError: designErrorKo, fieldError: fieldErrorKo, expr: exprKo, relations: relationsKo, macro: macroKo, repair: repairKo },
  nl: { dialog: dialogNl, designError: designErrorNl, fieldError: fieldErrorNl, expr: exprNl, relations: relationsNl, macro: macroNl, repair: repairNl },
  pl: { dialog: dialogPl, designError: designErrorPl, fieldError: fieldErrorPl, expr: exprPl, relations: relationsPl, macro: macroPl, repair: repairPl },
  pt: { dialog: dialogPt, designError: designErrorPt, fieldError: fieldErrorPt, expr: exprPt, relations: relationsPt, macro: macroPt, repair: repairPt },
  zh: { dialog: dialogZh, designError: designErrorZh, fieldError: fieldErrorZh, expr: exprZh, relations: relationsZh, macro: macroZh, repair: repairZh },
};

export type Params = Record<string, string | number>;
export const LANGUAGES: readonly string[] = UI_LANGUAGES;
let lang: UiLanguage = 'en';

/** The language of the run: a code of the application's interface languages (fr, en, de...), or null when it is not one. */
export function setLanguage(code: string): boolean {
  const c = code.toLowerCase().split(/[-_.]/)[0]!;
  if (!(LANGUAGES as readonly string[]).includes(c)) return false;
  lang = c as UiLanguage;
  return true;
}
export const getLanguage = (): UiLanguage => lang;

const fill = (text: string, p: Params): string => text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(p[k] ?? ''));
const at = (tree: Tree, path: string): string | undefined => {
  let cur: unknown = tree;
  for (const k of path.split('.')) cur = typeof cur === 'object' && cur !== null ? (cur as Tree)[k] : undefined;
  return typeof cur === 'string' ? cur : undefined;
};
/** An application text, in the language of the run, else in English. */
export const appText = (path: string, p: Params = {}): string => fill(at(APP[lang], path) ?? at(APP.en, path) ?? path, p);
const appHas = (path: string): boolean => at(APP.en, path) !== undefined;
/** A plural form of the application's catalogue by the language's own rules (`key_one`, `key_other`...). */
const appPlural = (path: string, count: number, p: Params): string => {
  const cat = new Intl.PluralRules(lang).select(count);
  return appText(at(APP[lang], `${path}_${cat}`) !== undefined ? `${path}_${cat}` : `${path}_other`, { ...p, count });
};

/** A sentence of the catalogue (`code`), or of the application's texts for a table design error (`design.<code>`). */
export function t(code: string, p: Params = {}): string {
  if (code.startsWith('design.')) {
    const c = code.slice(7);
    const field = c.startsWith('field') && !appHas(`designError.${c}`);
    const base = field ? `${c[5]!.toLowerCase()}${c.slice(6)}` : c;
    return `${fill(OWN[lang][p.field ? 'designField' : 'designTable'] ?? OWN.en[p.field ? 'designField' : 'designTable']!, p)}${appText(`designError.${base}`, p)}`;
  }
  if (code.startsWith('relation.')) {
    const c = code.slice(9);
    return c === 'violations' ? appPlural('relations.error.violations', Number(p.rows), { child: p.child ?? '', parent: p.parent ?? '' }) : appText(`relations.error.${c}`, { table: p.name ?? '', relation: p.name ?? '' });
  }
  const prefix = PREFIXED.has(code) && typeof p.where === 'string' && p.where !== 'operation' ? `${p.where}: ` : '';
  return prefix + fill(OWN[lang][code] ?? OWN.en[code] ?? code, localized(p));
}
/** Sentences that begin with the place in the script, unless it is the operation itself (then the operation's own name says it). */
const PREFIXED = new Set(['wrongType', 'notOneOf', 'missingKey', 'notObject']);

/** The words a sentence is made of that the catalogue translates: the operation as a place in the script, a type, a kind of object. */
function localized(p: Params): Params {
  const o: Params = { ...p };
  if (o.where === 'operation') o.where = word('where.operation');
  if (typeof o.expected === 'string' && has(`type.${o.expected}`)) o.expected = word(`type.${o.expected}`);
  if (typeof o.kind === 'string' && has(`kind.${o.kind}`)) o.kind = word(`kind.${o.kind}`);
  return o;
}
const has = (key: string): boolean => OWN.en[key] !== undefined;

/** The words for a kind of value or object in a sentence (`type.string`, `kind.table`). */
export const word = (key: string): string => OWN[lang][key] ?? OWN.en[key] ?? key;

/** Why a row's value was refused: the application's text for the code, with what the field expected. */
export function rowReason(code: string, p: Params, message?: string): string {
  const base = appText(`fieldError.${code}`, p);
  const expect = code === 'invalidNumber' ? t('expect.number') : code === 'invalidDate' ? t('expect.date') : code === 'tooLong' && p.size !== '' ? t('expect.size', p)
    : code === 'outOfRange' && p.min !== undefined ? t('expect.range', p) : '';
  return [code === 'validation' && message ? message : '', base, expect].filter(Boolean).join(' ');
}

/** `bc:<code>|<sub-code>|<detail>` as the application shows it: `dialog.error.<code>_<sub-code>`, else `dialog.error.<code>`. */
function bcParts(message: string): { code: string; sub: string; detail: string; key: string } {
  const [head = '', sub = '', ...rest] = message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '').split('|');
  const code = /^bc:(\w+)/.exec(head)?.[1] ?? '';
  const key = [sub && `dialog.error.${code}_${sub}`, `dialog.error.${code}`].find((k) => k && appHas(k)) ?? 'dialog.error.unknown';
  return { code, sub, detail: rest.join('|'), key };
}
export const bcCode = (message: string): string => { const b = bcParts(message); return b.sub ? `${b.code}.${b.sub}` : b.code || 'queryError'; };
export function bcSentence(message: string): string {
  const b = bcParts(message);
  return appText(b.key, { name: b.sub, detail: b.detail || message, reason: b.sub && appHas(`expr.error.${b.sub}`) ? appText(`expr.error.${b.sub}`) : '' }).trim();
}
/** The reason of an expression that does not read: the application's text for its error code. */
export const exprReason = (code: string, fn?: string): string => (appHas(`expr.error.${code}`) ? appText(`expr.error.${code}`, { name: fn ?? '', fn: fn ?? '' }) : code);
