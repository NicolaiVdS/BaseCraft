// Conditional formatting rules of a text box or a combo box (Format › Conditional Formatting): stored as JSON text in the control's
// FormatConditions property (not a catalog property: the dialog is its editor), read back validated (a bad rule is dropped).
// Form view and reports evaluate them per record: the first rule that holds applies its format.
import type { Expr, Value } from '../expr/ast';
import { evaluate, type EvalEnv } from '../expr/evaluate';
import { infoOf, truthy } from '../expr/library';
import { isColorValue, type ColorValue } from './colors';

export const COND_OPS = ['between', 'notBetween', 'equal', 'notEqual', 'greater', 'less', 'greaterEqual', 'lessEqual', 'expression', 'hasFocus', 'dataBar'] as const;
export type CondOp = (typeof COND_OPS)[number];
/** `a` and `b` are canonical expressions (the operands of a field-value rule, or `a` the expression of an Expression rule); a « field has
 *  focus » rule has none (forms only: it never holds in a report). `enabled: false` keeps the rule without applying it, as Access's Enabled. */
export interface FormatCondition { op: CondOp; a: string; b?: string; enabled?: false; bar?: DataBarLook; bold?: boolean; italic?: boolean; underline?: boolean; fore?: ColorValue; back?: ColorValue }
/** `expr` is absent for a « field has focus » rule. */
/** A data bar (« Compare to other records »): `a` and `b` are the shortest and the longest bar's values (canonical expressions, empty when
 *  the limit is automatic: the lowest and the highest value of the records), `short` / `long` how they are read (absent: automatic), `only`
 *  hides the number (Show Bar Only). The bar's colour is `fore`. It formats on its own: it is never « the first rule that holds ». */
export interface DataBarLook { short?: 'number' | 'percent'; long?: 'number' | 'percent'; only?: true }
export interface CompiledCondition { expr?: Expr; fmt: FormatCondition }

const MAX_RULES = 50;
const SYMBOL = { equal: '=', notEqual: '<>', greater: '>', less: '<', greaterEqual: '>=', lessEqual: '<=' } as const;

/** The rules stored in a property value; anything unreadable gives none, a malformed rule is dropped. */
export function readConditions(raw: unknown): FormatCondition[] {
  if (typeof raw !== 'string' || raw === '') return [];
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const out: FormatCondition[] = [];
  for (const r of list.slice(0, MAX_RULES)) {
    if (r === null || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    if (!COND_OPS.includes(x.op as CondOp) || (x.op !== 'hasFocus' && x.op !== 'dataBar' && (typeof x.a !== 'string' || !x.a.trim()))) continue;
    const two = x.op === 'between' || x.op === 'notBetween';
    if (two && (typeof x.b !== 'string' || !x.b.trim())) continue;
    const bar = x.op === 'dataBar' ? readBar(x.bar) : undefined;
    out.push({ op: x.op as CondOp, a: typeof x.a === 'string' && x.op !== 'hasFocus' ? x.a : '', ...(two ? { b: x.b as string } : x.op === 'dataBar' ? { b: typeof x.b === 'string' ? x.b : '' } : {}), ...(bar ? { bar } : {}), ...(x.enabled === false ? { enabled: false as const } : {}),
      ...(x.bold === true ? { bold: true } : {}), ...(x.italic === true ? { italic: true } : {}), ...(x.underline === true ? { underline: true } : {}),
      ...(isColorValue(x.fore) ? { fore: x.fore } : {}), ...(isColorValue(x.back) ? { back: x.back } : {}) });
  }
  return out;
}

const readBar = (raw: unknown): DataBarLook | undefined => {
  if (raw === null || typeof raw !== 'object') return undefined;
  const q = raw as Record<string, unknown>, lim = (v: unknown) => (v === 'number' || v === 'percent' ? v : undefined);
  const out: DataBarLook = { ...(lim(q.short) ? { short: lim(q.short)! } : {}), ...(lim(q.long) ? { long: lim(q.long)! } : {}), ...(q.only === true ? { only: true as const } : {}) };
  return Object.keys(out).length ? out : undefined;
};

/** The value to store: undefined (property removed) when there is no rule. */
export const writeConditions = (rules: FormatCondition[]): string | undefined => (rules.length ? JSON.stringify(rules) : undefined);

/** The canonical text a rule evaluates, and whether it is a criterion (the control's value is its subject) or an expression. */
export function conditionText(r: FormatCondition): { text: string; criteria: boolean } {
  if (r.op === 'expression') return { text: r.a, criteria: false };
  if (r.op === 'notBetween') return { text: `Not Between (${r.a}) And (${r.b})`, criteria: true };
  if (r.op === 'between') return { text: `Between (${r.a}) And (${r.b})`, criteria: true };
  return { text: `${SYMBOL[r.op as keyof typeof SYMBOL]}(${r.a})`, criteria: true };
}

/** The rules that parse (`parse` is the caller's, cached: it runs for every record). */
export function compileConditions(raw: unknown, parse: (text: string, criteria: boolean) => Expr): CompiledCondition[] {
  return readConditions(raw).flatMap((fmt) => {
    if (fmt.enabled === false) return [];   // kept in the design, applied nowhere
    if (fmt.op === 'dataBar') return [];   // drawn by dataBarsOf, not a rule that holds
    if (fmt.op === 'hasFocus') return [{ fmt }];
    const { text, criteria } = conditionText(fmt);
    try { return [{ expr: parse(text, criteria), fmt }]; } catch { return []; }
  });
}

/** The format of the first rule that holds for `subject` (the control's value), null when none does; a rule that cannot be evaluated does not hold.
 *  A « field has focus » rule holds when `focused` (forms: Form view; reports and every other caller leave it false). */
export async function firstMatch(rules: CompiledCondition[], subject: Value, env: Omit<EvalEnv, 'subject'>, focused = false): Promise<FormatCondition | null> {
  for (const r of rules) {
    if (!r.expr) { if (focused) return r.fmt; continue; }
    try { if (truthy(await evaluate(r.expr, { ...env, subject }), infoOf(env.locale)) === true) return r.fmt; } catch { /* not evaluable: the rule does not hold */ }
  }
  return null;
}

/** The enabled data bars of a control, in order (a rule is a bar by its `dataBar` operator). */
export const dataBarsOf = (raw: unknown): FormatCondition[] => readConditions(raw).filter((r) => r.op === 'dataBar' && r.enabled !== false);

/** How far the bar goes, 0 to 1, for `v` among the records' lowest `lo` and highest `hi`. `shortest` and `longest` are the limit values already
 *  read (numbers, or null for automatic); a percent limit is that share of the way from `lo` to `hi`. The shortest bar is a thin one (MIN_BAR)
 *  so that the lowest record still shows; at or beyond the longest limit the bar is full. */
export const MIN_BAR = 0.05;
export function barFraction(v: number, bar: FormatCondition, shortest: number | null, longest: number | null, lo: number, hi: number): number {
  const at = (x: number | null, kind: 'number' | 'percent' | undefined, auto: number) => (x === null ? auto : kind === 'percent' ? lo + ((hi - lo) * x) / 100 : x);
  const a = at(shortest, bar.bar?.short, lo), b = at(longest, bar.bar?.long, hi);
  if (!(b > a)) return v >= b ? 1 : MIN_BAR;
  return MIN_BAR + (1 - MIN_BAR) * Math.min(1, Math.max(0, (v - a) / (b - a)));
}
