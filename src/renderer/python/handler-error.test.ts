import { beforeAll, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { handled, handlerError } from './handler-error'

beforeAll(() => i18n.changeLanguage('fr'))

it('code and dialog text', async () => {
  const e = handlerError(new Error('bc:notOpen||Clients'))
  expect(e.code).toBe('notOpen')
  expect(e.message).toBe("« Clients » n’est pas ouvert.")
  expect(handlerError(new Error('boom')).code).toBe('Error')
  await expect(handled(async () => { throw new Error('bc:notOpen||X') })([])).rejects.toMatchObject({ code: 'notOpen' })
})

import { ExprRuntimeError } from '../../shared/expr/ast'
import { PYTHON_CODES, pythonErrorNumber } from '../../shared/python/error-codes'

// python-02: every code a script can meet is a sentence in the user's language with a number, never a `bc:` code
const EXPR = new Set(['divByZero', 'overflow', 'typeMismatch', 'unknownField', 'pythonError'])
for (const lang of ['en', 'fr', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pt', 'pl', 'zh']) {
  it(`every code of the list is a sentence (${lang})`, async () => {
    await i18n.changeLanguage(lang)
    const unknown = i18n.t('dialog.error.unknown', { detail: '' })
    for (const code of PYTHON_CODES) {
      const e = handlerError(EXPR.has(code) ? new ExprRuntimeError(code as never) : new Error(`bc:${code}||thing`))
      expect(e.message, code).not.toMatch(/bc:|^(unknown|divByZero|typeMismatch|badValue)/)
      expect(e.message, code).not.toContain(unknown.slice(0, 12))
      expect(e.message.length, code).toBeGreaterThan(1)
      expect(e.number, code).toBe(pythonErrorNumber(code))
      expect(e.code).toBe(code)
    }
  })
}
it('Access numbers where measured', () => {
  expect([pythonErrorNumber('divByZero'), pythonErrorNumber('typeMismatch'), pythonErrorNumber('cantGoToRecord'), pythonErrorNumber('actionCancelled')]).toEqual([11, 13, 2105, 2501])
})

import { readFileSync } from 'node:fs'
it('every code data.py raises through fail() is in the list, and has its sentence in the 11 languages', async () => {
  const src = readFileSync('src/python/basecraft/data.py', 'utf8') + readFileSync('src/python/basecraft/objects.py', 'utf8')
  const codes = [...new Set([...src.matchAll(/fail\('(\w+)/g)].map((m) => m[1]!).concat(['recordsetClosed']))]
  expect(codes.length).toBeGreaterThan(8)
  for (const lang of ['en', 'fr', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pt', 'pl', 'zh']) {
    await i18n.changeLanguage(lang)
    for (const c of codes) {
      expect(PYTHON_CODES as readonly string[], c).toContain(c)
      const e = handlerError(new Error(`bc:${c}||detail`))
      expect(e.message, `${lang} ${c}`).not.toMatch(/bc:|unexpected error|erreur inattendue/i)
    }
  }
})
it('a criteria that does not parse and a raw remote error read as sentences', async () => {
  await i18n.changeLanguage('en')
  const { ExprSyntaxError } = await import('../../shared/expr/ast')
  const m = handlerError(new ExprSyntaxError('unexpectedEnd', { start: 11, end: 11 })).message
  expect(m).not.toMatch(/@|unexpectedEnd/)
  expect(handlerError(new Error("Error invoking remote method 'bc:x': Error: boom")).message).not.toMatch(/Error invoking/)
})
