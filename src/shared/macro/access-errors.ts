// The number Access gives a failed macro action ([MacroError]![Number], the Action Failed window). Pure module. Measured in Access 365
// (hidden, DAO/DoCmd, 2026-12-08, scratchpad par-16\probe-errors.ps1): form not found 2102, report 2103, query or table 7874, macro 2485,
// RepeatCount below zero 2500, RunSQL on a SELECT 2342, action not available now 2046, GoToRecord with no form 2499, record not found by
// GoToRecord 2105, DeleteObject / RenameObject of an open object 2008 / 2009, 1/0 -> 11, unknown function or field in an expression 2766, RunSQL on a missing table 3078. The others: Microsoft's
// documented numbers (2501 action canceled, 2110 cannot move the focus, 6 overflow, 13 type mismatch, 5 invalid argument, 3075 syntax)
// or, for what Access has no word for, BaseCraft's own (2001-2009).
export type FailureCode = 'unknownAction' | 'notFound' | 'blocked' | 'actionFailed' | 'expression' | 'missingArgument' | 'tooDeep' | 'tooManySteps' | 'badDefinition';
export const FAILURE_NUMBERS: Record<FailureCode, number> = {
  unknownAction: 2001, notFound: 2485, blocked: 2003, actionFailed: 2004, expression: 2005,
  missingArgument: 2006, tooDeep: 2007, tooManySteps: 2008, badDefinition: 2009,
};

/** `bc:<code>` (or `bc:<code>||<name>`) of an action's own refusal, read before the first `|`; null when the text is not one. */
export function refusalCode(detail: string | undefined): string | null {
  const m = [...(detail ?? '').split('|')[0]!.matchAll(/\bbc:(\w+)\b(?!:)/g)];
  return m.length ? m[m.length - 1]![1]! : null;
}

const NOT_FOUND: Record<string, number> = { OpenForm: 2102, OpenReport: 2103, OpenQuery: 7874, OpenTable: 7874 };
export const BY_REFUSAL: Record<string, number> = {
  noActiveForm: 2046, commandUnavailable: 2046, notOpen: 2046, cantGoToRecord: 2105, cantFocus: 2110, actionCancelled: 2501, repeatCount: 2500,
  runSqlSelect: 2342, unknownFilterField: 3070, objectNotOpen: 2489, fileNotFound: 3024,
};
export const BY_EXPRESSION: Record<string, number> = { divByZero: 11, overflow: 6, typeMismatch: 13, badArgument: 5, unknownField: 2766, unknownFunction: 2766, notOpen: 2450 };

export function accessNumber(code: FailureCode, action: string, detail: string | undefined): number {
  if (code === 'notFound') return NOT_FOUND[action] ?? FAILURE_NUMBERS.notFound;
  if (code === 'expression') return BY_EXPRESSION[detail ?? ''] ?? (detail && /^(unexpected|unclosed|bad)/.test(detail) ? 3075 : FAILURE_NUMBERS.expression);
  if (code !== 'actionFailed') return FAILURE_NUMBERS[code];
  const r = refusalCode(detail);
  if (!r) return FAILURE_NUMBERS.actionFailed;
  if (r === 'notFound') return NOT_FOUND[action] ?? (action === 'RunMacro' ? 2485 : action === 'SetValue' || action === 'GoToControl' || action === 'SetProperty' ? 2465 : 7874);
  if (r === 'objectInUse') return action === 'RenameObject' ? 2009 : 2008;   // measured: « can't delete (rename) the database object while it's open »
  if (r === 'opRefused') return /\|\|nameExists/.test(detail ?? '') ? 3012 : FAILURE_NUMBERS.actionFailed;
  if (r === 'noActiveForm' && (action === 'GoToRecord' || action === 'SearchForRecord')) return 2499;
  return BY_REFUSAL[r] ?? FAILURE_NUMBERS.actionFailed;
}
