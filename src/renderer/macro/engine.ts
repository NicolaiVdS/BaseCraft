// Macro interpreter, with Access's semantics: blocks, OnError, TempVars / LocalVars / MacroError, RunMacro, single step.
// B2: a run may belong to an event (EventContext): bare [Name], CancelEvent, the event passed on to RunMacro and to every action.
// Pure and asynchronous: every action the engine does not handle itself goes to the host (the shell).
import { ExprRuntimeError, ExprSyntaxError, type Expr, type Value } from '../../shared/expr/ast';
import { evaluate, truthy, type EvalEnv } from '../../shared/expr/evaluate';
import { fail, infoOf, num, str, toText } from '../../shared/expr/library';
import { bindMembers } from '../../shared/expr/members';
import { parseCanonical, serialize } from '../../shared/expr/parser';
import { withUserFunctions } from '../../shared/expr/user-functions';
import { foldName, sameName } from '../../shared/field-types';
import type { EventArgs, EventName } from '../../shared/design/events';
import type { SectionEvent } from '../../shared/report/types';
import { actionDef, type ActionDef, type ActionName } from '../../shared/macro/catalog';
import { parsePythonCall } from '../../shared/python/call-text';
import { accessNumber, FAILURE_NUMBERS, type FailureCode } from '../../shared/macro/access-errors';

import { validateMacro, type MacroDef, type MacroItem } from '../../shared/macro/model';

const UF = () => ({ functions: withUserFunctions() });

/** enum / name / text / sql / reference → string (reference: the canonical text, never evaluated); where → string (canonical, members bound);
 *  expression → Value; number → string. */
export type ResolvedArgs = Record<string, string | Value>;
export interface ActionCall { macro: string; action: ActionName; args: ResolvedArgs; raw: Record<string, string>; event?: EventContext }
/** The event a run belongs to. */
export interface EventContext {
  object: { kind: 'form' | 'report'; name: string }; event: EventName; control?: string;   // the control that raised it (absent: the form, report or section)
  path?: string;                                 // a form shown in a subform control: where that instance is (`Top␟Sub`, formOf's path), for Python's `me`
  field(name: string): Value | Promise<Value>;   // a bare [Name]: the object's control, else a field of its source; throws unknownField
  cancellable: boolean; cancelled: boolean;      // CancelEvent sets cancelled when cancellable
  report?: SectionEvent;                         // On Format / On Print: the band SetProperty and a bare [Name] act on (R9)
  args?: EventArgs;                              // what the event gives its code beside Cancel (EVENT_ARGS); the code's changes are read back from it
}
export interface MacroHost {
  load(name: string): Promise<MacroDef>;            // rejects bc:notFound for an unknown macro
  contentEnabled(): boolean;
  perform(call: ActionCall): Promise<void | 'stopAll'>;   // the shell's actions; a throw is the action's failure; 'stopAll' ends the run (Quit, CloseDatabase)
  tempVars: Map<string, Value>;                     // keyed by foldName(name); shared by every run of this base
  step?(s: StepInfo): Promise<'step' | 'continue' | 'stopAll'>;
  locale: string; lang: 'fr' | 'en'; now(): Date;
  objectMember?(path: string[]): Value | Promise<Value>;   // [Forms]! / [Reports]! (absent: unknownField)
  /** [MacroError]![Description] of an action's own refusal (`bc:<code>`, no parameter): its message in the user's language (absent or undefined: the detail). */
  describe?(f: MacroFailure): string | undefined;
  formMember?(path: string[], event?: EventContext): Value | Promise<Value>;   // [Form]! / [Screen]!: the form the run is for (absent: unknownField)
  /** RunDataMacro: the named data macro `Table.Macro` with its parameters (absent: the action is unknownAction). */
  runDataMacro?(macro: string, params: Record<string, Value>): Promise<{ ok: true; returnVars: Record<string, Value> } | { ok: false; number: number; message: string }>;
  callUser?(name: string, args: Value[]): Promise<Value>;   // D3: a Python function called from an expression (absent: badArgument)
  runCode?(name: string, args: Value[], event?: EventContext): Promise<void>;   // D2: calls a Python function (absent: RunCode is unknownAction)
  stopAll?(): void;                                 // StopAllMacros ends this run: the host ends the others too
  finish?(): void;                                  // the top-level run is over: what it set (hourglass, echo text) goes back
}
export interface StepInfo { macro: string; condition: string | null; action: string; args: Record<string, string> }
export type { FailureCode };
export interface MacroFailure { macro: string; action: string; raw: Record<string, string>; code: FailureCode; number: number; detail?: string; cause?: unknown; condition?: string }
export type RunOutcome = { ok: true } | { ok: false; failure: MacroFailure };

export { FAILURE_NUMBERS };
export const MAX_RUN_DEPTH = 20;
export const MAX_STEPS = 100_000;
export const MAX_TEMP_VARS = 255;

/** A failure of the current action. */
class Fail { constructor(public code: FailureCode, public detail?: string, public cause?: unknown) {} }
/** Ends the whole run: StopAllMacros / step 'stopAll' (no failure), or a failure no OnError handles. */
class Halt { constructor(public failure?: MacroFailure) {} }
/** A failure the macro does not handle: it ends the macro (and becomes the failure of the caller's RunMacro). */
class Unhandled { constructor(public failure: MacroFailure) {} }
const FATAL = new Set<FailureCode>(['blocked', 'tooManySteps']);

interface Run { host: MacroHost; steps: number; stepping: boolean; error: MacroFailure | null; onError: ErrorMode; event?: EventContext; returnVars?: Record<string, Value> /* of the last RunDataMacro: [ReturnVars]![x] */ }
type RunOpts = { singleStep?: boolean; event?: EventContext };
interface Loaded { name: string; def: MacroDef; items: MacroItem[] }
interface Frame { name: string; def: MacroDef; locals: Map<string, Value>; depth: number }
/** OnError is one mode for the whole run, as in Access (measured: a called macro goes on after a failure when its caller said Next, and an OnError Fail inside it is not caught by the caller's Next). `owner`: the macro the OnError was in (its submacros are the handlers). */
interface ErrorMode { goTo: string; macroName: string; owner: { def: MacroDef; name: string } | null }

const isBlank = (s: string | undefined): boolean => s === undefined || s.trim() === '';
const macrotask = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Runs `M` (its items up to the first submacro) or `M.Sub`. */
export async function runMacro(name: string, host: MacroHost, opts: RunOpts = {}): Promise<RunOutcome> {
  return start(name, host, opts, () => load(host, name));
}

/** Runs an embedded definition as runMacro runs `M`; `label` names it in failures and MacroError. */
export async function runMacroDef(def: MacroDef, label: string, host: MacroHost, opts: RunOpts = {}): Promise<RunOutcome> {
  return start(label, host, opts, async () => ({ name: label, def: checked(def), items: def.items }));
}

async function start(name: string, host: MacroHost, opts: RunOpts, get: () => Promise<Loaded>): Promise<RunOutcome> {
  const run: Run = { host, steps: 0, stepping: opts.singleStep === true, error: null, onError: { goTo: 'fail', macroName: '', owner: null }, event: opts.event };
  let loaded: Loaded;
  try { loaded = await get(); } catch (e) {
    return { ok: false, failure: failureOf({ name }, '', {}, e) };
  }
  try {
    const failure = await callMacro(run, loaded, 1);
    return failure ? { ok: false, failure } : { ok: true };
  } catch (e) {
    if (e instanceof Halt) return e.failure ? { ok: false, failure: e.failure } : { ok: true };
    throw e;
  }
}

async function load(host: MacroHost, name: string): Promise<Loaded> {
  const dot = name.indexOf('.'), base = dot < 0 ? name : name.slice(0, dot);
  let def: MacroDef;
  try { def = await host.load(base); } catch (e) {
    const message = e instanceof Error ? e.message : '';
    throw new Fail(message === 'bc:notFound' ? 'notFound' : message === 'bc:invalidDefinition' ? 'badDefinition' : 'actionFailed', message, e);
  }
  checked(def);
  if (dot < 0) return { name, def, items: def.items };
  const sub = submacro(def, name.slice(dot + 1));
  if (!sub) throw new Fail('notFound', name);
  return { name, def, items: sub.items };
}

function checked(def: MacroDef): MacroDef {
  const issue = validateMacro(def)[0];
  if (issue) throw new Fail('badDefinition', `${issue.path}: ${issue.code}`);
  return def;
}

const submacro = (def: MacroDef, name: string): Extract<MacroItem, { k: 'submacro' }> | undefined =>
  def.items.find((i): i is Extract<MacroItem, { k: 'submacro' }> => i.k === 'submacro' && sameName(i.name, name));

/** A run of a macro (a RunMacro starts in `fail` mode with its own LocalVars): its unhandled failure, or null. */
async function callMacro(run: Run, m: Loaded, depth: number): Promise<MacroFailure | null> {
  const frame: Frame = { name: m.name, def: m.def, locals: new Map(), depth };
  try { await runItems(run, frame, m.items, null); return null; } catch (e) {
    if (e instanceof Unhandled) return e.failure;
    throw e;
  }
}

/** Runs a list of items; true when the macro has ended (StopMacro, or after an OnError submacro). */
async function runItems(run: Run, frame: Frame, items: MacroItem[], condition: string | null): Promise<boolean> {
  for (const item of items) {
    switch (item.k) {
      case 'comment': break;
      case 'submacro': return false;   // `M` stops at its first submacro
      case 'group': if (await runItems(run, frame, item.items, condition)) return true; break;
      case 'if': {
        let chosen: { cond: string | null; items: MacroItem[] } = { cond: null, items: item.else ?? [] };
        try {
          for (const b of item.branches) {
            if (truthy(await evaluate(parseCanonical(b.cond, UF()), env(run, frame)), infoOf(run.host.locale)) === true) { chosen = b; break; }
          }
        } catch (e) {
          if (await handle(run, frame, failureOf(frame, 'If', {}, e))) return true;
          break;
        }
        if (await runItems(run, frame, chosen.items, chosen.cond)) return true;
        break;
      }
      case 'action': if (await runAction(run, frame, item, condition)) return true; break;
    }
  }
  return false;
}

async function runAction(run: Run, frame: Frame, item: Extract<MacroItem, { k: 'action' }>, condition: string | null): Promise<boolean> {
  const { host } = run;
  try {
    await count(run);
    if (run.stepping && host.step) {
      const answer = await host.step({ macro: frame.name, condition, action: item.action, args: item.args });
      if (answer === 'stopAll') throw new Halt();
      if (answer === 'continue') run.stepping = false;
    }
    const def = actionDef(item.action);
    if (!def || def.category === 'dataMacro') throw new Fail('unknownAction');   // the data macros' actions run only in a table's events (T2)
    if (def.unsafe && !host.contentEnabled()) throw new Fail('blocked');
    const args = await resolveArgs(run, frame, def, item.args);
    return await execute(run, frame, def.name, args, item.args);
  } catch (e) {
    if (e instanceof Halt) throw e;
    const failure = e instanceof Unhandled ? e.failure : { ...failureOf(frame, item.action, item.args, e), ...(condition ? { condition } : {}) };
    if (!(e instanceof Unhandled) && FATAL.has(failure.code)) throw new Halt(failure);
    return handle(run, frame, failure);
  }
}

/** One more step of the run: past MAX_STEPS the run stops; every 100 steps the window gets a turn. */
async function count(run: Run): Promise<void> {
  if (++run.steps > MAX_STEPS) throw new Fail('tooManySteps');
  if (run.steps % 100 === 0) await macrotask();
}

/** Applies the macro's OnError mode to a failure; true when the macro has ended. */
async function handle(run: Run, frame: Frame, failure: MacroFailure): Promise<boolean> {
  run.error = failure;
  const mode = run.onError;
  if (mode.goTo === 'next') return false;
  const sub = mode.goTo === 'macroName' && mode.owner ? submacro(mode.owner.def, mode.macroName) : undefined;
  if (!sub) throw new Unhandled(failure);
  // The handler starts in `fail` mode: a failure inside it ends the macro instead of jumping back to it forever.
  const base = mode.owner!.name.split('.')[0]!;
  run.onError = { goTo: 'fail', macroName: '', owner: null };
  await runItems(run, { ...frame, name: `${base}.${sub.name}`, def: mode.owner!.def }, sub.items, null);
  return true;
}

function failureOf(frame: { name: string }, action: string, raw: Record<string, string>, e: unknown): MacroFailure {
  const [code, detail, cause]: [FailureCode, string | undefined, unknown] = e instanceof Fail ? [e.code, e.detail, e.cause]
    : e instanceof ExprRuntimeError && e.code === 'contentDisabled' ? ['blocked', undefined, e]   // D3 R3: Python called while content is disabled
    : e instanceof ExprSyntaxError || e instanceof ExprRuntimeError ? ['expression', e.code, e]
    : e instanceof Error && e.message === 'bc:contentDisabled' ? ['blocked', undefined, e]   // the host found the content disabled (an action query)
    : ['actionFailed', e instanceof Error ? e.message : String(e), e];
  return { macro: frame.name, action, raw, code, number: accessNumber(code, action, detail), detail, cause };
}

function env(run: Run, frame: Frame): EvalEnv {
  const { host } = run;
  const ev = run.event;
  // a qualified [T].[F] (not parsed in macros today, a guard should they be): the event object has no tables
  return { field: ev ? (name, table) => (table !== undefined ? fail('unknownField') : ev.field(name)) : () => fail('unknownField'), now: () => host.now(), locale: host.locale, lang: host.lang, member: (path) => member(run, frame, path), callUser: host.callUser?.bind(host) };
}

function member(run: Run, frame: Frame, path: string[]): Value | Promise<Value> {
  const [root, key = ''] = path;
  switch (root) {
    case 'TempVars': return run.host.tempVars.get(foldName(key)) ?? null;
    case 'LocalVars': return frame.locals.get(foldName(key)) ?? null;
    case 'MacroError': {
      const e = run.error;
      if (sameName(key, 'Number')) return num(e?.number ?? 0);
      if (sameName(key, 'Description')) return str(e ? run.host.describe?.(e) ?? e.detail ?? e.code : '');
      if (sameName(key, 'ActionName')) return str(e?.action ?? '');
      if (sameName(key, 'MacroName')) return str(e?.macro ?? '');
      if (sameName(key, 'Condition')) return str(e?.condition ?? '');
      if (sameName(key, 'Arguments')) {   // every argument of the action in its order as stored, `; `-separated, the unset ones empty (Access)
        const def = e ? actionDef(e.action) : undefined;
        return str(e ? (def ? def.args.map((a) => e.raw[a.name] ?? '') : Object.values(e.raw)).join('; ') : '');
      }
      return fail('unknownField');
    }
    case 'ReturnVars': { const k = Object.keys(run.returnVars ?? {}).find((x) => sameName(x, key)); return k === undefined ? fail('unknownField') : run.returnVars![k]!; }
    case 'Forms': case 'Reports': return run.host.objectMember ? run.host.objectMember(path) : fail('unknownField');
    case 'Form': case 'Screen': return run.host.formMember ? run.host.formMember(path, run.event) : fail('unknownField');
    default: return fail('unknownField');
  }
}

const evalText = async (run: Run, frame: Frame, text: string): Promise<Value> => evaluate(parseCanonical(text, UF()), env(run, frame));

async function resolveArgs(run: Run, frame: Frame, def: ActionDef, raw: Record<string, string>): Promise<ResolvedArgs> {
  const args: ResolvedArgs = {};
  for (const a of def.args) {
    const value = raw[a.name];
    if (isBlank(value)) {
      if (a.required) throw new Fail('missingArgument', a.name);
      if (a.default !== undefined) args[a.name] = a.default;
      continue;
    }
    const text = value!;
    switch (a.type) {
      case 'expression': args[a.name] = await evalText(run, frame, text); break;
      case 'where': args[a.name] = serialize(await bindMembers(parseCanonical(text), async (p) => member(run, frame, p))); break;
      case 'text': case 'number': {
        if (!text.startsWith('=')) { args[a.name] = text; break; }
        const v = await evalText(run, frame, text.slice(1));
        args[a.name] = v === null ? '' : toText(v, infoOf(run.host.locale));
        break;
      }
      default: args[a.name] = text;
    }
  }
  return args;
}

const nameArg = (args: ResolvedArgs, name: string): string => {
  const v = args[name];
  if (typeof v !== 'string' || v.trim() === '') throw new Fail('missingArgument', name);
  return v;
};

/** Runs one action; true when the macro has ended. */
async function execute(run: Run, frame: Frame, action: ActionName, args: ResolvedArgs, raw: Record<string, string>): Promise<boolean> {
  const { host } = run;
  switch (action) {
    case 'StopMacro': return true;
    case 'StopAllMacros': host.stopAll?.(); throw new Halt();
    case 'RunCode': {   // raw: FunctionName is a 'functionCall' arg, left unresolved
      if (!host.runCode) throw new Fail('unknownAction');
      const call = parsePythonCall(raw.FunctionName ?? '');
      if (!call) throw new Fail('actionFailed', 'badFunctionCall');
      const e = env(run, frame);
      const values: Value[] = [];
      for (const a of call.args) values.push(await evaluate(a, e));
      await host.runCode(call.name, values, run.event);
      return false;
    }
    case 'RunMacro': {
      if (frame.depth >= MAX_RUN_DEPTH) throw new Fail('tooDeep');
      // Access (measured): the leading whole part of the text, cut not rounded (1.5 -> 1, 2,5 -> 2); no number at all, or 0.4: no run, no error; below zero: error 2500
      const countText = args.RepeatCount as string | undefined;
      const lead = countText === undefined ? null : /^\s*([+-]?\d+)/.exec(countText);
      const times = countText === undefined ? undefined : lead ? Number(lead[1]) : 0;
      if (times !== undefined && times < 0) throw new Fail('actionFailed', 'bc:repeatCount');
      const repeat: Expr | undefined = isBlank(raw.RepeatExpression) ? undefined : parseCanonical(raw.RepeatExpression!, UF());
      const target = await load(host, nameArg(args, 'MacroName'));
      const once = times === undefined && !repeat;
      for (let i = 0; once ? i < 1 : times === undefined || i < times; i++) {
        if (i > 0) await count(run);   // each repeat is a step: an empty macro repeated forever still stops
        if (repeat && truthy(await evaluate(repeat, env(run, frame)), infoOf(host.locale)) !== true) break;
        const failure = await callMacro(run, target, frame.depth + 1);
        if (failure) throw new Unhandled(failure);
      }
      return false;
    }
    case 'SetTempVar': {
      const key = foldName(nameArg(args, 'Name'));
      if (!host.tempVars.has(key) && host.tempVars.size >= MAX_TEMP_VARS) throw new Fail('actionFailed', 'tooManyTempVars');
      host.tempVars.set(key, args.Expression as Value);
      return false;
    }
    case 'RemoveTempVar': host.tempVars.delete(foldName(nameArg(args, 'Name'))); return false;
    case 'RemoveAllTempVars': host.tempVars.clear(); return false;
    case 'SetLocalVar': frame.locals.set(foldName(nameArg(args, 'Name')), args.Expression as Value); return false;
    case 'OnError': {
      const goTo = args.GoTo as string;
      run.onError = { goTo, macroName: goTo === 'macroName' ? nameArg(args, 'MacroName') : '', owner: { def: frame.def, name: frame.name } };
      return false;
    }
    case 'ClearMacroError': run.error = null; return false;
    case 'RunDataMacro': {   // a table's named data macro: its parameters evaluated here, what it returned read back as [ReturnVars]![x]
      if (!host.runDataMacro) throw new Fail('unknownAction');
      const params: Record<string, Value> = {};
      for (const line of (raw.Parameters ?? '').split(/\r?\n/)) {
        const i = line.indexOf('=');
        if (i > 0 && line.trim() !== '') params[line.slice(0, i).trim().replace(/^\[(.*)\]$/, '$1')] = await evalText(run, frame, line.slice(i + 1));
      }
      const r = await host.runDataMacro(nameArg(args, 'MacroName'), params);
      if (!r.ok) throw new Fail('actionFailed', r.message);
      run.returnVars = r.returnVars;
      return false;
    }
    case 'SingleStep': run.stepping = true; return false;   // the next actions ask before they run (the host's dialog)
    case 'CancelEvent': if (run.event?.cancellable) run.event.cancelled = true; return false;   // not cancellable: nothing (Access)
    default: if (await host.perform({ macro: frame.name, action, args, raw, event: run.event }) === 'stopAll') throw new Halt(); return false;
  }
}
