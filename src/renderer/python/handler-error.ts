// Handler errors reach Python as BaseCraftError: `code` = the bc code, `number` = Access's Err.Number for it, the message = a sentence in the
// user's language (never a `bc:` code, never an expression code on its own). The list of codes a script can meet is shared/python/error-codes.ts.
import { ExprRuntimeError, ExprSyntaxError } from '../../shared/expr/ast'
import { pythonErrorNumber } from '../../shared/python/error-codes'
import { i18n } from '../i18n'
import { bcErrorCode, errorMessage } from '../shell/Modal'
import type { BridgeHandler } from './python-host'

export type CodedError = Error & { code: string; number: number }

/** The sentence for a code: the dialogs' text, else the macro's, else the expression engine's; the code itself is never shown. */
export function errorSentence(e: unknown): { code: string; text: string } {
  if (e instanceof ExprSyntaxError) {   // a criteria or filter that does not parse: its cause in words, never « unexpectedEnd @11-11 »
    const k = `expr.error.${e.code}`
    return { code: 'invalidFilter', text: `${i18n.t('dialog.error.invalidFilter')}${i18n.exists(k) ? ' ' + i18n.t(k) : ''}` }
  }
  const code = e instanceof ExprRuntimeError ? e.code : bcErrorCode(e) ?? 'Error'
  if (e instanceof ExprRuntimeError) {
    const k = [`macro.error.expr.${e.code}`, `expr.error.${e.code}`].find((x) => i18n.exists(x))
    return { code, text: k ? i18n.t(k, { name: e.detail ?? '', detail: e.detail ?? '' }) : i18n.t('dialog.error.unknown', { detail: e.detail ?? e.code }) }
  }
  const m = errorMessage(e)
  if (m.key !== 'dialog.error.unknown') return { code, text: i18n.t(m.key, m.params) }
  for (const k of [`macro.error.${code}`, `macro.error.expr.${code}`]) if (code !== 'Error' && i18n.exists(k)) return { code, text: i18n.t(k, m.params) }
  return { code, text: String(i18n.t(m.key, { ...m.params, detail: String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '').replace(/\bbc:/g, '').split('|').join(' ') })) }
}

export function handlerError(e: unknown): CodedError {
  if (e instanceof Error && 'ready' in e) {   // already coded and worded
    const c = e as unknown as CodedError
    c.number ??= pythonErrorNumber(c.code)
    return c
  }
  const { code, text } = errorSentence(e)
  return Object.assign(new Error(text), { code, number: pythonErrorNumber(code) })
}

/** Wraps a D2 handler: whatever it throws becomes a coded error with the dialog's text. */
export const handled = (h: BridgeHandler): BridgeHandler => async (args) => {
  try { return await h(args) } catch (e) { throw handlerError(e) }
}
