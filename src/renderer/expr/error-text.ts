// R6: an expression error kept as a code string shows as `expr.error.<code>`; `pythonNotAllowed:<name>` carries the function's name.
import type { TFunction } from 'i18next';
import { i18n } from '../i18n';
import { userFunctionNames } from '../../shared/expr/user-functions';
import { DOMAIN_FUNCTIONS } from '../../shared/expr/catalog';

export function exprErrorText(t: TFunction, code: string): string {
  const i = code.indexOf(':');
  const key = code.slice(0, i), name = code.slice(i + 1);
  return i < 0 ? t(`expr.error.${code}`) : t(`expr.error.${key === 'unknownFunction' ? 'unknownFunctionNamed' : key}`, { name });
}

/** One table design error as text; an expression calling an unknown function says so, a Python one is refused clearly. */
export function designErrorText(e: { code: string; prop?: string; fn?: string }): string {
  const t = i18n.t.bind(i18n);
  if (e.fn && [...DOMAIN_FUNCTIONS].some((n) => n.toLowerCase() === e.fn!.toLowerCase())) return t('designError.domainFunction', { name: e.fn });   // as Access: no domain function in a rule, default value or calculated field
  if (e.fn) return t(userFunctionNames().has(e.fn.toLowerCase()) ? 'expr.error.pythonNotAllowed' : 'expr.error.unknownFunctionNamed', { name: e.fn });
  return t(`designError.${e.code}`, e.prop ? { prop: t(`fieldProp.${e.prop}`) } : {});
}
