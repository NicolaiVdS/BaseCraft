// Échec de l'action, comme Access : la macro, l'action, ses arguments tels qu'enregistrés (les expressions sous leur forme
// affichée), le numéro et le message de l'erreur, et le seul bouton « Arrêter toutes les macros ».
import { createElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ExprRuntimeError, ExprSyntaxError } from '../../shared/expr/ast';
import { userFunctionNames, withUserFunctions } from '../../shared/expr/user-functions';
import { toDisplay, type DisplayContext } from '../../shared/expr/localize';
import { localeInfo } from '../../shared/locale-format';
import { actionDef } from '../../shared/macro/catalog';
import { api } from '../bridge';
import { i18n } from '../i18n';
import { bcErrorCode, errorMessage, type ModalApi } from '../shell/Modal';
import { formulaLang } from '../../shared/i18n';
import { PythonError } from '../python/python-host';
import { pythonErrorText, type PythonErrorOptions } from '../python/PythonErrorDialog';
import type { MacroFailure } from './engine';

const t = (key: string, params: Record<string, unknown> = {}) => i18n.t(key, params);
export const actionLabel = (name: string) => (i18n.exists(`macro.action.${name}`) ? t(`macro.action.${name}`) : name);

/** The form actions' own refusals (B2): `bc:<code>` or `bc:<code>||<name>`. */
const FORM_REFUSALS = new Set(['notOpen', 'noActiveForm', 'cantGoToRecord', 'cantFocus', 'saveRefused', 'propertyNotSupported', 'badReference', 'badValue', 'findWhatTooLong', 'saveDuringEvent', 'commandUnavailable', 'readOnly', 'folderMissing', 'writeFailed', 'mailUnavailable']);

/** The failure's message: `macro.error.<code>`; an action's own refusal (`bc:<code>`) in its own words. */
export function failureMessage(f: MacroFailure): string {
  const action = actionLabel(f.action), detail = f.detail ?? '';
  const code = bcErrorCode(detail);
  // a macro not found: the name the detail carries, else the one RunMacro asked for, else the macro run
  const name = (code ? detail.split('|')[2] : detail) || f.raw.MacroName || f.macro;
  switch (f.code) {
    case 'actionFailed':
      if (f.cause instanceof PythonError) return pythonErrorText(f.cause.info);
      // macros-06: Access's own sentences for the failures it numbers (the number is in accessNumber)
      if (code === 'notFound') return t(f.action === 'OpenForm' ? 'macro.error.notFoundForm' : f.action === 'OpenReport' ? 'macro.error.notFoundReport' : 'macro.error.notFound', { name });
      if (code === 'runSqlSelect' || code === 'repeatCount') return t(`macro.error.${code}`);
      if (code === 'objectInUse') return t(f.action === 'RenameObject' ? 'macro.error.objectInUseRename' : 'macro.error.objectInUseDelete', { name });
      if (code === 'fileNotFound') return t('macro.error.fileNotFound', { name });
      if (code === 'busy') return t('macro.error.busy');
      if (code === 'atLeastOneValue') return t('macro.error.atLeastOneValue');
      if (code === 'objectNotOpen') return t('macro.error.objectNotOpen', { name });
      if (code === 'opRefused') return i18n.exists(`dialog.op.${name}`) ? t(`dialog.op.${name}`, { name: f.raw.NewName ?? f.raw.ObjectName ?? '', table: '', view: '' }) : t('macro.error.actionFailed', { action, detail: name });
      if (code === 'unknownFilterField') return t('macro.error.unknownFilterField', { name });
      if (code === 'noActiveForm' && (f.action === 'GoToRecord' || f.action === 'SearchForRecord')) return t('macro.error.noRecordForm');
      if (code === 'noActiveForm' || code === 'commandUnavailable' || code === 'notOpen') return t('macro.error.notAvailable', { action });
      if (code === 'cantGoToRecord' || code === 'cantFocus') return t(`macro.error.${code}`);
      if (code === 'tooManyRows') return t('macro.error.actionFailed', { action, detail: t('exchange.tooManyRows', { limit: Number(name).toLocaleString(i18n.language) }) });
      if (code === 'actionCancelled' || code === 'actionNotRun') return t(`macro.error.${code}`, { action });
      if (code && FORM_REFUSALS.has(code)) return t('macro.error.actionFailed', { action, detail: t(`macro.error.${code}`, { name }) });
      if (code) { const m = errorMessage(f.cause ?? detail); return t('macro.error.actionFailed', { action, detail: t(m.key, m.params) }); }
      return t('macro.error.actionFailed', { action, detail });
    case 'expression': {
      // R6: a Where Condition (ApplyFilter…) cannot call Python; the message names the function
      const refused = f.cause instanceof ExprSyntaxError && f.cause.code === 'unknownFunction' && f.cause.fn && userFunctionNames().has(f.cause.fn.toLowerCase()) ? f.cause.fn : undefined;
      if (refused) return t('macro.error.expression', { action, detail: t('expr.error.pythonNotAllowed', { name: refused }) });
      // notOpen: the object's name; pythonError: the error's message
      const d = f.cause instanceof ExprRuntimeError ? f.cause.detail ?? '' : '';
      if (i18n.exists(`macro.error.expr.${detail}`)) return t(`macro.error.expr.${detail}`);   // Access's own sentence of the error (Division by zero…)
      return t('macro.error.expression', { action, detail: i18n.exists(`expr.error.${detail}`)
        ? t(`expr.error.${detail}`, { name: d, detail: d }) : detail });
    }
    case 'notFound': case 'badDefinition':
      return t(`macro.error.${f.code}`, { name: f.code === 'badDefinition' ? f.raw.MacroName || f.macro : name, detail });
    case 'tooDeep':
      return t(detail === 'events' ? 'macro.error.eventTooDeep' : 'macro.error.tooDeep');   // runEvent's nesting, else RunMacro's
    default:
      return t(`macro.error.${f.code}`, { action, detail });
  }
}

/** An argument as stored, shown as the designer shows it: an enum's label, an expression in its display form. */
export function argText(action: string, arg: string, value: string, ctx: DisplayContext): string {
  const def = actionDef(action)?.args.find((a) => a.name === arg), type = def?.type;
  try {
    if (type === 'enum' || type === 'objectType') {   // macros-05: an argument left unset shows its default, as the designer's list does; a value with no label, as stored
      const shown = value || def?.default || '', key = `macro.argValue.${arg}.${shown || 'empty'}`;
      return i18n.exists(key) ? t(key) : shown;
    }
    if (type === 'where') return value && toDisplay(value, ctx);   // reaches SQL: no Python names
    if (type === 'expression' || type === 'reference') return value && toDisplay(value, ctx, { functions: withUserFunctions() });
    if ((type === 'text' || type === 'number') && value.startsWith('=')) return `=${toDisplay(value.slice(1), ctx, { functions: withUserFunctions() })}`;
  } catch { /* as stored */ }
  return value;
}

function MacroFailed({ f, ctx, py, onClose }: { f: MacroFailure; ctx: DisplayContext; py?: PythonErrorOptions; onClose(v: true): void }) {
  const { t: tr } = useTranslation();
  const def = actionDef(f.action);
  const names = def ? def.args.map((a) => a.name) : Object.keys(f.raw);
  const args = names.map((n) => argText(f.action, n, f.raw[n] ?? '', ctx)).join(', ');
  return (
    <div data-testid="macro-failed">
      <dl className="macro-failed-facts">
        <dt>{tr('macro.failed.macro')}</dt><dd data-testid="macro-failed-macro">{f.macro}</dd>
        {f.action && <><dt>{tr('macro.failed.action')}</dt><dd data-testid="macro-failed-action">{actionLabel(f.action)}</dd></>}
        {f.action && <><dt>{tr('macro.failed.args')}</dt><dd data-testid="macro-failed-args">{args}</dd></>}
        <dt>{tr('macro.failed.number')}</dt><dd data-testid="macro-failed-number">{f.number}</dd>
      </dl>
      <p className="modal-message" role="alert" data-testid="macro-failed-message">{failureMessage(f)}</p>
      {f.cause instanceof PythonError && py && f.cause.info.module !== null && f.cause.info.line !== null
        && <p data-testid="python-error-where">{tr('python.error.where', { module: f.cause.info.module, line: f.cause.info.line })}</p>}
      <div className="modal-buttons">
        {f.cause instanceof PythonError && py?.debug && f.cause.info.module !== null && f.cause.info.line !== null && (() => {
          const i = (f.cause as PythonError).info;
          return <button type="button" className="btn" data-testid="python-error-debug"
            onClick={() => { onClose(true); py.open(i.module!, i.line!, pythonErrorText(i)); }}>{tr('python.error.debug')}</button>;
        })()}
        <button type="button" className="btn btn-primary" data-testid="macro-failed-stop" onClick={() => onClose(true)}>{tr('macro.failed.stop')}</button>
      </div>
    </div>
  );
}

export async function showMacroFailed(modal: ModalApi, f: MacroFailure, py?: PythonErrorOptions): Promise<void> {
  const s = await api.app.getSettings();
  const ctx: DisplayContext = { lang: formulaLang(s.uiLanguage), region: localeInfo(s.region) };
  await modal.custom<true>((close) => createElement(MacroFailed, { f, ctx, py, onClose: close }), { titleKey: 'macro.failed.title' });
}
