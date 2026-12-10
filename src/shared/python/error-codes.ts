// Every `bc:` code a Python script can meet (the host handlers' refusals, the macro actions `docmd` runs, the form and data layers they
// call) with the number Access gives the same failure (Err.Number): the ones measured or documented are those of shared/macro/access-errors.ts;
// BaseCraft's own failures with no Access word keep 2004. The script reads it as `err.number`; its text is `dialog.error.<code>`,
// `macro.error.<code>` or `python.error.code.<code>` (the first that exists), never the code. A test walks this list.
import { BY_EXPRESSION, BY_REFUSAL } from '../macro/access-errors'

export const OTHER_NUMBER = 2004

/** Codes with a number of their own here (the macro table covers the others it knows). */
const OWN: Record<string, number> = {
  notFound: 2102, notFoundControl: 2465, badArgument: 5, badValue: 13, missingArgument: 2006, noSuchDocmd: 2001, refusedDocmd: 2001, contentDisabled: 2003,
  noBase: 2046, tooManyTempVars: 2004, saveDuringEvent: 2115, readOnly: 3027, notUpdatable: 3027, propertyNotSupported: 2455,
  noRecords: 3021, recordDeleted: 3167, updateWithoutEdit: 3020, badBookmark: 3159, recordsetClosed: 3420, readOnlyType: 3027, forwardOnly: 3219, tableNeedsTable: 3219, noSource: 3219,
  noIndex: 3015, seekNeedsIndex: 3251, seekArgs: 5, badParameters: 5, unsupportedStatement: 3219, transactionLost: 3218, cancelled: 2501, invalidFilter: 3075, invalidQuery: 3075, notSelectQuery: 3219,
  missingParameter: 3061, invalidParameter: 3061, timeout: 3146, linkUnavailable: 3051, unsupportedValue: 13, fieldTooLong: 3163,
}

export const PYTHON_CODES = [
  'notOpen', 'notFound', 'badArgument', 'badValue', 'missingArgument', 'noSuchDocmd', 'refusedDocmd', 'contentDisabled', 'noBase', 'tooManyTempVars',
  'cantGoToRecord', 'cantFocus', 'actionCancelled', 'actionNotRun', 'commandUnavailable', 'noActiveForm', 'propertyNotSupported', 'repeatCount',
  'runSqlSelect', 'unknownFilterField', 'fileNotFound', 'saveRefused', 'saveDuringEvent', 'readOnly', 'notUpdatable', 'invalidQuery', 'queryBind',
  'notSelectQuery', 'missingParameter', 'invalidParameter', 'invalidFilter', 'cancelled', 'pythonRestarted', 'noRecords',
  'busy', 'timeout', 'unknownFunction', 'tooManyRows', 'multiNoKey', 'unsupportedValue', 'fieldTooLong', 'serverError', 'serverFunction',
  'unsupportedTable', 'folderMissing', 'objectNotOpen', 'noTransaction', 'transactionTooLong', 'transactionDepth', 'recordDeleted', 'updateWithoutEdit', 'editOpen', 'badBookmark', 'recordsetClosed', 'readOnlyType', 'forwardOnly',
  'tableNeedsTable', 'noSource', 'noIndex', 'seekNeedsIndex', 'seekArgs', 'badParameters', 'unsupportedStatement', 'transactionLost', 'linkedNoTransaction',
  // the expression engine's own (eval_expr, a calculated control's value)
  'divByZero', 'overflow', 'typeMismatch', 'unknownField', 'pythonError',
] as const

/** Access's number for a code (`bc:` code or expression code); BaseCraft's own 2004 when Access has no word for it. */
export function pythonErrorNumber(code: string | null | undefined): number {
  if (!code) return OTHER_NUMBER
  return OWN[code] ?? BY_REFUSAL[code] ?? BY_EXPRESSION[code] ?? OTHER_NUMBER
}
