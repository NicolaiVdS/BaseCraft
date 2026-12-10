// Contrôles calculés (Control Source `=…`), valeurs par défaut et règles de validation des contrôles, évalués par
// l'évaluateur partagé (A2). Module pur : la vue construit les valeurs (contrôles, champs) et rafraîchit sous un jeton Latest.
import { coerce, type CellInput, type SqlValue } from '../../shared/coerce';
import { compileConditions, firstMatch } from '../../shared/design/format-conditions';
import { flattenControls, type ControlDef } from '../../shared/design/model';
import { ExprRuntimeError, ExprSyntaxError, type Expr, type Value } from '../../shared/expr/ast';
import { sameName } from '../../shared/field-types';
import { defaultInput, evaluate, fromStored, toStored, truthy } from '../../shared/expr/evaluate';
import { formatValue } from '../../shared/expr/format';
import { fail, infoOf, num, str, toText } from '../../shared/expr/library';
import { parseNumber } from '../../shared/locale-format';
import { fieldRefs, parseCanonical } from '../../shared/expr/parser';
import { userFunctionsVersion, withUserFunctions } from '../../shared/expr/user-functions';
import { i18n } from '../i18n';
import type { SourceInfo } from '../../shared/record-source';
import { boundField, dp, isUnbound } from './control-values';
import type { RecordError } from './record-controller';

export type CalcResult = { ok: true; value: Value; text: string } | { ok: false; code: 'error' | 'name' };
/** The value of a field whose typed text does not convert, or of a calculated control in error: #Erreur wherever it is used. */
export const FAILED: unique symbol = Symbol('failed');
export type CalcValue = Value | typeof FAILED;
export interface CalcEnv { fields: Record<string, CalcValue>; controls: Record<string, CalcValue>; locale: string; lang: 'fr' | 'en'; fourDigitYear?: boolean; now(): Date;
  /** [Forms]! / [TempVars]! (B2 R11; absent: unknownField). */
  member?(path: string[]): Value | Promise<Value>;
  /** D3: Python functions (absent: badArgument). */
  callUser?(name: string, args: Value[]): Promise<Value> }
type BaseEnv = Omit<CalcEnv, 'fields' | 'controls'>;

// ponytail: unbounded, one entry per distinct expression text of the open forms; an LRU if definitions ever churn.
const parsed = new Map<string, Expr | { failed: unknown }>();
/** parseCanonical, once per text and mode: recalculation runs on every record change. A parse failure is rethrown as is. */
export function parseExpr(text: string, criteria: boolean): Expr {
  const key = `${criteria ? 'c' : 'e'}${userFunctionsVersion()}:${text}`;
  let r = parsed.get(key);
  if (!r) {
    try { r = parseCanonical(text, { criteria, functions: withUserFunctions() }); } catch (e) { r = { failed: e }; }
    parsed.set(key, r);
  }
  if ('failed' in r) throw r.failed;
  return r;
}

const noField = (): Value => fail('unknownField');
const prop = (c: ControlDef, name: string): string => (typeof c.props[name] === 'string' ? c.props[name] as string : '');
const calcExpr = (c: ControlDef): Expr => parseExpr(prop(c, 'ControlSource').replace(/^=/, ''), false);
/** Failures shown as #Nom?: an unknown field or function, or Python called while content is disabled (D3 R3). */
const NAME_CODES = new Set<string>(['unknownField', 'unknownFunction', 'contentDisabled']);
const CIRCULAR: CalcResult = { ok: false, code: 'error' }; // a circular reference shows #Erreur, as in Access

/** `[name]` in the environment: a control first, even a Null one; a field only when no control has the name (unknownField,
 *  typeMismatch for a text that does not convert). */
export function envValue(env: Pick<CalcEnv, 'fields' | 'controls'>, name: string): Value {
  const find = (rec: Record<string, CalcValue>): CalcValue | undefined => {
    const k = Object.keys(rec).find((n) => sameName(n, name));
    return k === undefined ? undefined : rec[k];
  };
  const ctl = find(env.controls);
  const v = ctl !== undefined ? ctl : find(env.fields);
  return v === undefined ? fail('unknownField') : v === FAILED ? fail('typeMismatch') : v;
}

/** `=…` evaluated with a control's current value first, then the source field (case ignored), as `Me!X` in Access.
 *  Unknown name or unreadable definition: #Nom? ('name'); any other runtime error, aggregates included: #Erreur ('error'). */
export async function evalControlSource(c: ControlDef, env: CalcEnv): Promise<CalcResult> {
  const field = (name: string): Value => envValue(env, name);
  let value: Value;
  try {
    const e = calcExpr(c);
    if (fieldRefs(e).some((n) => sameName(n, c.name))) return CIRCULAR; // a control is never in its own environment
    value = await evaluate(e, { field, now: env.now, locale: env.locale, lang: env.lang, member: env.member, callUser: env.callUser });
  } catch (e) {
    return { ok: false, code: e instanceof ExprSyntaxError || (e instanceof ExprRuntimeError && NAME_CODES.has(e.code)) ? 'name' : 'error' };
  }
  const format = prop(c, 'Format') || (value?.t === 'bool' ? 'trueFalse' : '');
  const text = format ? formatValue(value, format, { locale: env.locale, lang: env.lang, decimalPlaces: dp(c.props.DecimalPlaces), ...(env.fourDigitYear ? { fourDigitYear: true } : {}) })
    : value === null ? '' : toText(value, infoOf(env.locale));
  return { ok: true, value, text };
}

/** The environment of the current record's calculations: each source field from the pending typed text (coerce, then
 *  fromStored; FAILED when it does not convert) or the stored value; each bound control its field's value; each unbound
 *  control its value (`extra`, by control name); each calculated control its result, in dependency order (a cycle is
 *  #Erreur), also returned as `results` (by control name) for display. */
/** Each source field from the pending typed text (coerce, then fromStored; FAILED when it does not convert) or the stored value. */
export function fieldValues(info: SourceInfo, stored: Record<string, SqlValue>, pending: Record<string, CellInput>, locale: string): Record<string, CalcValue> {
  const region = infoOf(locale);
  const fields: Record<string, CalcValue> = {};
  for (const f of info.fields) {
    const k = Object.keys(pending).find((n) => sameName(n, f.name));
    if (k === undefined) { fields[f.name] = fromStored(f, stored[f.name] ?? null); continue; }
    const r = coerce(f, pending[k], region);
    fields[f.name] = r.ok ? fromStored(f, r.value) : r.error === 'required' ? null : FAILED; // blank on a required field: Null
  }
  return fields;
}

/** The controls' values but the calculated ones: `extra` (unbound, by control name), then each bound control its field's. */
export function controlValues(controls: ControlDef[], info: SourceInfo, fields: Record<string, CalcValue>, extra: Record<string, CalcValue>): Record<string, CalcValue> {
  const out: Record<string, CalcValue> = { ...extra };
  for (const c of flattenControls(controls)) {
    const f = boundField(c, info);
    if (f) out[c.name] = c.kind === 'listBox' && (c.props.MultiSelect === 'simple' || c.props.MultiSelect === 'extended') ? null : fields[f.name];   // a multi-select list has no single value
  }
  return out;
}

/** The environment of the current record's calculations: fieldValues, controlValues, and each calculated control its result,
 *  in dependency order (a cycle is #Erreur), also returned as `results` (by control name) for display. */
export async function buildCalcEnv(controls: ControlDef[], info: SourceInfo, stored: Record<string, SqlValue>,
  pending: Record<string, CellInput>, base: BaseEnv, extra: Record<string, CalcValue> = {}): Promise<CalcEnv & { results: Record<string, CalcResult> }> {
  const fields = fieldValues(info, stored, pending, base.locale);
  const ctlValues = controlValues(controls, info, fields, extra);
  const all = flattenControls(controls);
  const env = { ...base, fields, controls: ctlValues };
  const results: Record<string, CalcResult> = {};
  const calcs = all.filter((c) => prop(c, 'ControlSource').startsWith('='));
  const state = new Map<ControlDef, 'busy' | 'done'>();
  // Dependencies first (the calculated controls its expression names); one still being calculated means a cycle.
  const run = async (c: ControlDef): Promise<void> => {
    if (state.has(c)) return;
    state.set(c, 'busy');
    let refs: string[] = [];
    try { refs = fieldRefs(calcExpr(c)); } catch { /* unreadable: evalControlSource gives #Nom? */ }
    let cycle = false;
    for (const n of refs) {
      const d = calcs.find((x) => sameName(x.name, n));
      if (!d || d === c) continue; // itself: evalControlSource's circular reference
      if (state.get(d) === 'busy') cycle = true;
      else await run(d);
    }
    const r = cycle ? CIRCULAR : await evalControlSource(c, env);
    results[c.name] = r;
    ctlValues[c.name] = r.ok ? r.value : FAILED;
    state.set(c, 'done');
  };
  for (const c of calcs) await run(c);
  // Conditional formatting: the format of the first rule that holds, as JSON in results['cf:<control>'] (run-model's conditionStyle reads it)
  for (const c of all) {
    if ((c.kind !== 'textBox' && c.kind !== 'comboBox') || typeof c.props.FormatConditions !== 'string') continue;
    const v = ctlValues[c.name], rules = compileConditions(c.props.FormatConditions, parseExpr);
    if (!rules.length || v === FAILED) continue;
    const at = { field: (n: string) => envValue(env, n), now: env.now, locale: env.locale, lang: env.lang, member: env.member, callUser: env.callUser };
    const fmt = await firstMatch(rules, v ?? null, at);
    if (fmt) results[`cf:${c.name}`] = { ok: true, value: null, text: JSON.stringify(fmt) };
    // « field has focus » rules: the format the control takes while it has the focus, put on by the CSS of conditionStyle (no re-render on focus)
    if (rules.some((r) => !r.expr)) {
      const focused = await firstMatch(rules, v ?? null, at, true);
      if (focused && focused !== fmt) results[`cff:${c.name}`] = { ok: true, value: null, text: JSON.stringify(focused) };
    }
  }
  return { ...env, results };
}

/** A Default Value as Access writes it (`=MyFunc()`) or as the Property Sheet stores it (`MyFunc()`). */
const defaultExpr = (own: string): Expr => parseExpr(own.replace(/^\s*=/, ''), false);

/** Values of a new record for its bound controls: the control's Default Value converted for the field (empty on an error),
 *  else the field's own default. Shown at once, sent only on insert (FormRecords' newRecordValues). None for a join's 'one'
 *  table: a new record does not insert into it, AutoLookup shows its parent (B4 R2, R4). */
export async function controlDefaults(controls: ControlDef[], info: SourceInfo, env: BaseEnv): Promise<Record<string, CellInput>> {
  const region = infoOf(env.locale);
  const out: Record<string, CellInput> = {};
  const seen = new Set<string>();
  for (const c of controls) {
    const f = boundField(c, info);
    if (!f || seen.has(f.name)) continue; // two controls on one field: the first one's default, as shown in the first control
    if (info.tables?.some((t) => t.role === 'one' && f.origin && sameName(t.table, f.origin.table))) continue; // never inserted (B4 R2)
    seen.add(f.name);
    const own = prop(c, 'DefaultValue');
    try {
      if (own) out[f.name] = toStored(f, await evaluate(defaultExpr(own), { field: noField, now: env.now, locale: env.locale, lang: env.lang, member: env.member, callUser: env.callUser }), region);
      else if (f.props.defaultValue) out[f.name] = await defaultInput(f, region, env.now);
    } catch {
      if (own) out[f.name] = null; // the write layer reports a bad field default itself on insert
    }
  }
  return out;
}

/** Text typed in an unbound text box: blank is Null, a number in the region's form a number, anything else text (as Access guesses). */
export function typedValue(text: string, locale: string): Value {
  if (text.trim() === '') return null;
  const n = parseNumber(text, infoOf(locale));
  return n === null ? str(text) : num(n);
}

/** The Default Value of each unbound input (Null without one, or when it cannot be evaluated), kept across records as Access does. */
export async function unboundDefaults(controls: ControlDef[], env: BaseEnv): Promise<Record<string, Value>> {
  const out: Record<string, Value> = {};
  for (const c of flattenControls(controls).filter(isUnbound)) {
    const own = prop(c, 'DefaultValue');
    try { out[c.name] = own ? await evaluate(defaultExpr(own), { field: noField, now: env.now, locale: env.locale, lang: env.lang, member: env.member, callUser: env.callUser }) : null; }
    catch { out[c.name] = null; }
  }
  return out;
}

/** The control's Validation Rule (criteria form) against the typed value: an error when the rule is False or cannot be evaluated. */
export async function checkControlRule(c: ControlDef, value: Value, info: SourceInfo, env: BaseEnv): Promise<RecordError | null> {
  const rule = prop(c, 'ValidationRule');
  if (!rule) return null;
  try {
    const r = await evaluate(parseExpr(rule, true), { field: noField, subject: value, now: env.now, locale: env.locale, lang: env.lang, member: env.member, callUser: env.callUser });
    if (truthy(r, infoOf(env.locale)) !== false) return null;
  } catch (e) {
    // a rule that cannot be evaluated (unreadable, unknown name, type mismatch) blocks, as a False one does
    if (e instanceof ExprRuntimeError && e.code === 'contentDisabled') return { field: boundField(c, info)?.name ?? c.name, code: 'controlValidation', message: i18n.t('python.contentDisabled') };
  }
  const message = prop(c, 'ValidationText');
  return { field: boundField(c, info)?.name ?? c.name, code: 'controlValidation', ...(message ? { message } : {}) };
}

/** Generation token: a result computed under a token that is no longer current is dropped. */
export class Latest {
  private n = 0;
  next(): number { return ++this.n; }
  isCurrent(token: number): boolean { return token === this.n; }
}
