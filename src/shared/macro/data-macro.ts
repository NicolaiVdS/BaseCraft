// Data macros (T2, batch 17): the macros of a table's events (Before Change, Before Delete, After Insert / Update / Delete) and its named
// macros, stored in the table's metadata (`bc_tables.props.dataMacros`). Same MacroDef format as a UI macro, a restricted action set,
// run by the main process inside the write's transaction. Pure module (no I/O): the host reads and writes the records.
// The rules are Access's, measured with DAO on throwaway .accdb files (tests/fixtures/data-macros): what each action may do in which
// event, how names resolve (an unqualified name is the innermost block's record, an outer one is written `[Table].[Field]`), how an
// error ends a macro (Before events refuse the write, After events log it), the nesting limit, the functions a data macro may call.
// A data macro runs with the base author's authority on every write, so it can reach nothing outside the base: no UI action, file,
// network or Python (a Python function in an expression is refused), no domain function, and an unknown action fails the run.
import { ExprRuntimeError, ExprSyntaxError, type Expr, type Value } from '../expr/ast';
import { DOMAIN_FUNCTIONS } from '../expr/catalog';
import { evaluate, truthy, type EvalEnv } from '../expr/evaluate';
import { fail, infoOf, toText } from '../expr/library';
import { parseCanonical } from '../expr/parser';
import { foldName, isValidObjectName, sameName } from '../field-types';
import { actionDef } from './catalog';
import { DATA_PARSE, validateMacro, type MacroDef, type MacroItem } from './model';

export const DATA_EVENTS = ['beforeChange', 'beforeDelete', 'afterInsert', 'afterUpdate', 'afterDelete'] as const;
export type DataEvent = (typeof DATA_EVENTS)[number];
/** A named macro's parameters (name, description) live in its definition: Access's `<Parameter Name Description>`. */
export interface DataParam { name: string; description?: string }
export type DataMacroDef = MacroDef & { params?: DataParam[] };
export interface DataMacros { events?: Partial<Record<DataEvent, MacroDef>>; named?: Record<string, DataMacroDef> }

/** How many data macros Access runs inside each other (an After macro that writes to a table with an After macro…): the next one is refused with
 *  the resource-limit error (-20341), raised in the action that wrote and failing every macro above it. Measured: it depends on the write that
 *  began the chain, 5 runs for an insert, 6 for an update, 4 for a delete (chains of creates, edits, mixed chains and delete chains). */
export const MAX_DATA_MACRO_DEPTH = { insert: 5, update: 6, delete: 4 } as const;
/** The last guard against a macro that never ends (Access has none: a loop over any number of rows runs to its end; macros calling macros are stopped by the depth above).
 *  When the time is spent the whole write is refused and undone (MacroRunaway), never left half done. `ms` is a variable for the tests. */
export const RUNAWAY = { ms: 60_000 };
/** The write cannot go on (the disk is full, the transaction is gone): no OnError, no macro can swallow it; the write is undone and the user reads bc:diskFull. */
export class MacroFatal extends Error { constructor() { super('bc:diskFull'); this.name = 'MacroFatal'; } }
export class MacroRunaway extends Error { constructor() { super('macro runaway'); this.name = 'MacroRunaway'; } }
const isBefore = (e: DataEvent | undefined): boolean => e === 'beforeChange' || e === 'beforeDelete';

/** Access's errors, with its numbers (the log keeps them): what a macro raises when it cannot do what it was told. */
export const ERR = {
  divByZero: -8084, notFound: -8987, queryNotFound: -8429, badFunction: -8988, editDefault: -20335, setFieldPlace: -8419, cannotModify: -8420, createInForEach: -20340,
  editInForEach: -20339, beforeSet: 3966, limit: -20341, identity: -8427, mismatch: -8978, missingParam: -8408, badArgument: -20326, notInEvent: 3873, user: 1, badAxl: -20332, updatedArg: -20338, undefinedFunction: -8090,
} as const;
/** What a failed expression says: the engine's words, the expression (it names the field) and the macro, never the bare code. */
const EXPR_WORDS: Record<string, string> = { typeMismatch: 'Type mismatch', overflow: 'Overflow', badArgument: 'Invalid procedure call or argument', divByZero: 'Division by zero', unknownField: 'The identifier was not found.', unknownFunction: 'The identifier was not found.' };
const exprFailure = (e: ExprRuntimeError, text: string, label: string): string => `${EXPR_WORDS[e.code] ?? e.code}${text ? ` in the expression ${text}` : ''} (data macro ${label}).`;
export class MacroError extends Error {
  /** `raised`: RaiseError's own error (its text is the user's, not the engine's). `quiet`: the nesting limit already logged where it was met. */
  constructor(public number: number, public description: string, public context = '', public raised = false, public quiet = false) { super(description); this.name = 'MacroError'; }
}

// ---- what a data macro may contain -------------------------------------------------------------------------------------------------
/** The actions of data macros (the blocks If, Comment and the like are never actions). */
const ACTIONS: ReadonlySet<string> = new Set(['CancelRecordChange', 'ClearMacroError', 'CreateRecord', 'DeleteRecord', 'EditRecord', 'ExitForEachRecord', 'ForEachRecord', 'LogEvent', 'LookUpRecord',
  'OnError', 'RaiseError', 'RunDataMacro', 'SetField', 'SetLocalVar', 'SetReturnVar', 'StopAllMacros', 'StopMacro']);
/** What a Before event may do (the others fail at run: "not supported from a Before Change event", 3873). */
const BEFORE: ReadonlySet<string> = new Set(['ClearMacroError', 'LogEvent', 'LookUpRecord', 'OnError', 'RaiseError', 'SetField', 'SetLocalVar', 'SetReturnVar', 'StopAllMacros', 'StopMacro']);
/** Where an action may be listed by the designer: the event decides (a named macro, `event` undefined, may hold anything). */
/** LogEvent loads in a Before event (Access's save and import take it) but fails when run there: error 3873 (measured: c0 r2006). */
const RUNS_BEFORE: ReadonlySet<string> = new Set([...BEFORE].filter((a) => a !== 'LogEvent'));
const allowedIn = (action: string, event?: DataEvent): boolean => ACTIONS.has(action) && (!isBefore(event) || BEFORE.has(action)) && !(action === 'SetField' && event === 'beforeDelete');
/** The actions the designer offers a data macro (the blocks If / comment are always there). */
export const isDataAction = (name: string, event?: DataEvent): boolean => allowedIn(name, event);
export const DATA_BLOCKS: ReadonlySet<string> = new Set(['CreateRecord', 'EditRecord', 'ForEachRecord', 'LookUpRecord']);

export { DATA_PARSE };
const PARSE = DATA_PARSE;
/** What a data macro may not call (Access: error -8988): domain functions, the environment, Eval. */
const FORBIDDEN: ReadonlySet<string> = new Set([...[...DOMAIN_FUNCTIONS].map((n) => n.toLowerCase()), 'environ', 'currentuser', 'eval', 'tempvars', 'shell']);
const MEMBERS_OK: ReadonlySet<string> = new Set(['returnvars', 'macroerror', 'localvars']);   // [LocalVars]![x] was how a macro read a local variable before batch 17: stored macros still run (Access reads it as [x], which is what the designer writes now)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const noShape = (def: unknown): def is MacroDef => validateMacro(def).every((i) => i.code !== 'shape');
/** `[ReturnVars]![x]` reads as a member; `[MacroError].[Number]` as a qualified name. */
const unBang = (text: string): string => text;   // ponytail: the parser reads [ReturnVars]![x] itself (a member root)

/** The expression of `text`, or the Access error it earns (a syntax error, a function a data macro may not call, a member it may not read). */
const parsed = new Map<string, Expr>();
export function parseData(text: string): Expr {
  const hit = parsed.get(text);
  if (hit) return hit;
  let e: Expr;
  try { e = parseCanonical(unBang(text), PARSE); } catch (x) {
    if (x instanceof ExprSyntaxError && x.code === 'unknownFunction') throw new MacroError(ERR.badFunction, `The function "${x.fn ?? ''}" is not valid for expressions used in data macros.`);
    throw x;
  }
  const bad = firstForbidden(e);
  if (bad) throw new MacroError(ERR.badFunction, `The function "${bad}" is not valid for expressions used in data macros.`);
  if (parsed.size > 2000) parsed.clear();
  parsed.set(text, e);
  return e;
}
function firstForbidden(e: Expr): string | undefined {
  switch (e.k) {
    case 'call': return FORBIDDEN.has(e.name.toLowerCase()) ? e.name : e.args.map(firstForbidden).find(Boolean);
    case 'member': return MEMBERS_OK.has(e.path[0]!.toLowerCase()) ? undefined : e.path[0];
    case 'sub': case 'inSub': return 'SELECT';
    case 'un': return firstForbidden(e.e);
    case 'bin': return firstForbidden(e.l) ?? firstForbidden(e.r);
    case 'like': return firstForbidden(e.e) ?? firstForbidden(e.pattern);
    case 'between': return firstForbidden(e.e) ?? firstForbidden(e.lo) ?? firstForbidden(e.hi);
    case 'in': return firstForbidden(e.e) ?? e.list.map(firstForbidden).find(Boolean);
    case 'isnull': return firstForbidden(e.e);
    default: return undefined;
  }
}
const syntaxOk = (text: string): boolean => { try { parseData(text); return true; } catch { return false; } };

/** The data macros as stored (an unreadable entry, or one a newer version wrote in another shape, is dropped: it cannot run). */
export function parseDataMacros(v: unknown): DataMacros {
  const out: DataMacros = {};
  if (!isObject(v)) return out;
  if (isObject(v.events)) {
    for (const e of DATA_EVENTS) if (noShape(v.events[e])) (out.events ??= {})[e] = v.events[e] as MacroDef;
  }
  if (isObject(v.named)) {
    for (const [name, def] of Object.entries(v.named)) if (noShape(def) && isValidObjectName(name)) (out.named ??= {})[name] = withParams(def as DataMacroDef);
  }
  return out;
}

/** A named macro with its parameters read as Access's designer keeps them: a name (and a description), no other key. */
function withParams(def: DataMacroDef): DataMacroDef {
  const raw = (def as { params?: unknown }).params;
  const { params: _drop, ...rest } = def;
  const params = Array.isArray(raw) ? raw.flatMap((p): DataParam[] => (isObject(p) && typeof p.name === 'string' && isValidObjectName(p.name) ? [{ name: p.name, ...(typeof p.description === 'string' && p.description ? { description: p.description } : {}) }] : [])) : [];
  return params.length ? { ...rest, params } : rest;
}

/** What the designer's save checks refuse in a data macro: a code (the user's text is `macro.dataProblem.<code>`), the action it concerns and its place
 *  (the 1-based position at each level, from the top), and `path` (`items[1].items[0]`, for developers and tests). */
export interface DataProblem { code: string; path: string; place: number[]; action?: string; detail?: string }

/** The first problem of a macro meant for `event` (undefined: a named macro, run from any), or null: shape and expressions, only the data
 *  actions, and where each may stand as Access's designer and save check it (SetField only in Edit / Create, or at the top of Before Change;
 *  EditRecord and DeleteRecord inside a LookUp or ForEach; no CreateRecord inside a ForEach; Before events only look up, set, refuse and log). */
export function dataMacroProblem(def: unknown, event?: DataEvent): DataProblem | null {
  const first = validateMacro(def, { data: true })[0];
  if (first) return { code: 'shape', path: first.path, place: [], detail: first.code };
  interface Ctx { inRecord: boolean; inForEach: boolean; inWriter: boolean; inForEachLoop: boolean }
  const walk = (items: MacroItem[], path: string, place: number[], c: Ctx): DataProblem | null => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!, p = `${path}[${i}]`, at = [...place, i + 1];
      const bad = (code: string, action?: string, detail?: string): DataProblem => ({ code, path: p, place: at, ...(action && { action }), ...(detail && { detail }) });
      if (it.k === 'action') {
        if (!allowedIn(it.action, event)) return bad('unknownAction', it.action);
        const known = actionDef(it.action)!;
        for (const a of known.args) {
          const raw = it.args[a.name] ?? '';
          const text = a.type === 'expression' || a.type === 'where' ? raw : (a.type === 'text' || a.type === 'number') && raw.startsWith('=') ? raw.slice(1) : '';
          if (text.trim() !== '' && !syntaxOk(text)) return bad('badExpression', it.action, a.name);
        }
        if ((it.action === 'RunDataMacro' || it.action === 'CreateRecord') && !parseValues((it.action === 'RunDataMacro' ? it.args.Parameters : it.args.Values) ?? '')) return bad('badExpression', it.action);
        switch (it.action) {
          case 'SetField': if (!c.inWriter && event !== 'beforeChange') return bad('setFieldPlace', it.action); break;
          case 'EditRecord': case 'DeleteRecord': if (!c.inRecord) return bad('needsRecord', it.action); break;
          case 'ExitForEachRecord': if (!c.inForEach) return bad('needsForEach', it.action); break;
          case 'CancelRecordChange': if (!c.inWriter) return bad('needsWriter', it.action); break;
          case 'CreateRecord': if (c.inForEachLoop) return bad('createInForEach', it.action); break;
        }
        const inner = DATA_BLOCKS.has(it.action)
          ? walk(it.items ?? [], `${p}.items`, at, {
            inRecord: c.inRecord || it.action === 'LookUpRecord' || it.action === 'ForEachRecord', inForEach: c.inForEach || it.action === 'ForEachRecord',
            inWriter: it.action === 'EditRecord' || it.action === 'CreateRecord', inForEachLoop: c.inForEachLoop || it.action === 'ForEachRecord',
          })
          : null;
        if (inner) return inner;
        if (!DATA_BLOCKS.has(it.action) && it.items?.length) return bad('noStatements', it.action);
      } else if (it.k === 'if') {
        for (const b of it.branches) if (!syntaxOk(b.cond)) return bad('badCondition');
        const r = [...it.branches.map((b, j) => walk(b.items, `${p}.branches[${j}].items`, at, c)), walk(it.else ?? [], `${p}.else`, at, c)].find((x) => x !== null);
        if (r) return r;
      } else if (it.k === 'group') return bad('noGroup');
    }
    return null;
  };
  return walk((def as MacroDef).items.filter((i) => i.k !== 'submacro'), 'items', [], { inRecord: false, inForEach: false, inWriter: false, inForEachLoop: false });   // ponytail: submacros are never run, only the body
}
/** The user's text of a problem, in the language of `t` (`macro.dataProblem.*`): the action and its place, then why. */
export function dataProblemText(p: DataProblem, t: (key: string, params?: Record<string, unknown>) => string): string {
  const reason = t(`macro.dataProblem.${p.code}`);
  if (p.place.length === 0) return reason;
  return t('macro.dataProblem.at', { what: p.action ?? (p.code === 'noGroup' ? 'Group' : t('macro.dataProblem.ifBlock')), place: p.place.join(' › '), reason });
}
/** What a report line carries for a refused event or macro: the reason as a code the report translates (`dm_<code>`), the place in `part`. */
export const dataFaultLine = (f: DataMacroFault): { part: string; reason: string } => ({ part: `${f.part}${f.problem.action ? ` › ${f.problem.action} (${f.problem.place.join('.')})` : ''}`, reason: `dm_${f.problem.code}` });
/** The same, as one line for developers and the logs. */
export function dataMacroIssue(def: unknown, event?: DataEvent): string | null {
  const p = dataMacroProblem(def, event);
  return p && `${p.path}: ${p.code}${p.action ? `: ${p.action}` : ''}${p.detail ? `.${p.detail}` : ''}`;
}

/** One event or named macro of a table that the checks refuse: `part` is the event (BeforeChange…) or the macro's name. */
export interface DataMacroFault { part: string; named: boolean; problem: DataProblem }
const EVENT_NAMES: Record<DataEvent, string> = { beforeChange: 'BeforeChange', beforeDelete: 'BeforeDelete', afterInsert: 'AfterInsert', afterUpdate: 'AfterUpdate', afterDelete: 'AfterDelete' };
/** Every event and named macro of the set that the checks refuse (each one apart: the others stay good). */
export function dataMacrosFaults(dm: DataMacros): DataMacroFault[] {
  const out: DataMacroFault[] = [];
  for (const e of DATA_EVENTS) { const d = dm.events?.[e]; const p = d && dataMacroProblem(d, e); if (p) out.push({ part: EVENT_NAMES[e], named: false, problem: p }); }
  for (const [n, d] of Object.entries(dm.named ?? {})) {
    const p = dataMacroProblem(d);
    const names = (d.params ?? []).map((q) => foldName(q.name));
    if (p) out.push({ part: n, named: true, problem: p });
    else if (names.some((x, i) => names.indexOf(x) !== i)) out.push({ part: n, named: true, problem: { code: 'sameParam', path: n, place: [] } });
  }
  return out;
}
/** The set without the events and named macros the checks refuse. */
export function withoutFaults(dm: DataMacros, faults: DataMacroFault[]): DataMacros {
  const bad = new Set(faults.map((x) => `${x.named}|${x.part}`));
  const events = Object.fromEntries(DATA_EVENTS.filter((e) => dm.events?.[e] && !bad.has(`false|${EVENT_NAMES[e]}`)).map((e) => [e, dm.events![e]!]));
  const named = Object.fromEntries(Object.entries(dm.named ?? {}).filter(([n]) => !bad.has(`true|${n}`)));
  return { ...(Object.keys(events).length && { events }), ...(Object.keys(named).length && { named }) };
}
/** The first problem of the whole set (saved over IPC), or null. */
export function dataMacrosIssue(dm: DataMacros): string | null {
  const f = dataMacrosFaults(dm)[0];
  return f ? `${f.part}: ${f.problem.path}: ${f.problem.code}` : null;
}

/** `Field = expression` per line (canonical expressions): CreateRecord's legacy Values and RunDataMacro's Parameters; null when a line does not read. */
export function parseValues(text: string): { field: string; expr: string }[] | null {
  const out: { field: string; expr: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const i = line.indexOf('=');
    const field = i < 0 ? '' : line.slice(0, i).trim().replace(/^\[(.*)\]$/, '$1'), expr = line.slice(i + 1);
    if (!syntaxOk(expr) || !field) return null;
    out.push({ field, expr });
  }
  return out;
}

// ---- running ---------------------------------------------------------------------------------------------------------------------
/** A record the host found or made: its table, its fields (the design's own names) and their values; `id` is the host's handle. */
export interface DataRecord { table: string; fields: string[]; id: number | null; row: Record<string, Value> }
/** What a run needs from the write path. Every method may throw a MacroError (a refusal reads as the macro's failure); any other error is the failure's text. */
export interface DataMacroHost {
  /** The record the event is about: its table and fields, the values after the change (a delete: the deleted row, which only [Old] reads), and before. */
  current: { table: string; fields: string[]; row: Record<string, Value>; old?: Record<string, Value>; isInsert: boolean; updated(name: string): boolean; /** After Insert / Update: reads the stored record into `row` again. */ reread?(): void };
  /** Before Change's SetField on the record being written (throws for an unknown field). */
  setCurrent(name: string, v: Value): void;
  /** A table or saved query by name: its own spelling and its fields; undefined when there is none. */
  source(name: string): { name: string; fields: string[]; auto?: string } | undefined;
  /** The records of `source` that meet `where` (an expression of its own fields and of the parameters `bcp0`, `bcp1`… that `args` give: the values of the outer names, so that a statement is made once), at most `limit`. */
  find(source: string, alias: string, where: Expr | undefined, args: Value[], limit: number | undefined,
    /** ForEachRecord only. 'rows': the records come as they are read (the macro writes nothing, so the table cannot change under the cursor); 'ids': the numbers of the records now, each read when its turn comes (the macro writes: the set is the one the loop began with, as in Access). */
    walk?: 'rows' | 'ids'): Promise<Iterable<DataRecord>>;
  /** The record as it is now, null when it is gone. */
  reread(rec: DataRecord): Promise<Record<string, Value> | null>;
  /** Writes `sets` into the record (its events run) and gives the row as stored. */
  save(rec: DataRecord, sets: Record<string, Value>): Promise<Record<string, Value>>;
  /** Writes a new record (its events run); gives its AutoNumber (LastCreateRecordIdentity), or null. */
  insert(table: string, sets: Record<string, Value>): Promise<Value>;
  remove(rec: DataRecord): Promise<void>;
  /** LogEvent: a line in the application log. */
  log(description: string): void;
  named(name: string): DataMacroDef | undefined;
  /** The default values a new record of `table` starts with (by field name): CreateRecord's block reads them, SetField builds on them. */
  defaults?(table: string): Promise<Record<string, Value>>;
  /** A named macro of ANOTHER table (`Table.Macro`), run in that table's context: its return vars, or undefined when the table or the macro does not exist. A failure throws a MacroError. */
  runNamed?(table: string, name: string, params: Record<string, Value>): Promise<Record<string, Value> | undefined>;
  /** Counts the writes made so far (any level): a record looked up before the count moved is read again, since a macro sees the stored record. */
  stamp?(): number;
  now(): Date; locale: string;
}
/** `message` is shown to the user (RaiseError's description, or a failure's text). */
export type DataMacroResult = { ok: true; returnVars: Record<string, Value> } | { ok: false; message: string; number: number; context: string; raised: boolean /* RaiseError, rather than a failure */; quiet: boolean };

class Stop {}
class ExitFor {}
class Cancel {}
interface Frame { alias: string; rec: DataRecord; kind: 'event' | 'lookup' | 'foreach' | 'create'; pending: Record<string, Value>; deleted: boolean; auto?: string; stamp?: number }

/** Whether a block's statements can write anything (a record, the log, or through another macro): then the loop's records are numbered first and read when their turn comes. */
const WRITERS: ReadonlySet<string> = new Set(['CreateRecord', 'EditRecord', 'DeleteRecord', 'RunDataMacro', 'LogEvent']);
const writesIn = (items: MacroItem[]): boolean => items.some((x) => (x.k === 'action' && (WRITERS.has(x.action) || writesIn(x.items ?? []))) || (x.k === 'if' && (x.branches.some((b) => writesIn(b.items)) || writesIn(x.else ?? []))) || (x.k === 'group' && writesIn(x.items)));

const nameOf = (raw: string | undefined): string => (raw ?? '').trim().replace(/^\[(.*)\]$/, '$1');
const summary = (it: Extract<MacroItem, { k: 'action' }>): string => `${it.action} ${Object.values(it.args).filter((v) => v !== '').join(', ')}`.trim();

/** Runs `def` (its body, up to the first submacro). `label` names the macro in failure messages; `event` the one it runs for. Never throws for a
 *  macro's own failure: it is the result. `params`: a named macro's arguments. */
export async function runDataMacro(def: MacroDef, label: string, host: DataMacroHost, opts: { event: DataEvent; params?: Record<string, Value>; deadline?: number }): Promise<DataMacroResult> {
  let steps = 0;
  const deadline = opts.deadline ?? Date.now() + RUNAWAY.ms;
  const tick = (): void => { if ((++steps & 255) === 0 && Date.now() > deadline) throw new MacroRunaway(); };
  const info = infoOf(host.locale);
  const cur = host.current;
  const frames: Frame[] = [{ alias: cur.table, rec: { table: cur.table, fields: cur.fields, id: null, row: cur.row }, kind: 'event', pending: {}, deleted: false }];
  let returned: Record<string, Value> = {};   // what the last RunDataMacro returned
  let identity: Value = null;   // LastCreateRecordIdentity: the AutoNumber of the record the last CreateRecord made
  const has = (fields: string[], n: string): string | undefined => fields.find((f) => sameName(f, n));
  const read = (f: Frame, name: string): Value | undefined => {
    const key = has(f.rec.fields, name);
    if (key === undefined) return undefined;
    return f.deleted ? null : key in f.pending ? f.pending[key]! : f.rec.row[key] ?? null;
  };
  const err = (number: number, d: string): never => { throw new MacroError(number, d); };

  const call = async (d: MacroDef, name: string, depth: number, args: Record<string, Value>, inherited: 'fail' | 'next'): Promise<Record<string, Value>> => {
    if (depth > 8) err(ERR.limit, 'A data macro calls itself too deeply.');
    const params = new Map<string, Value>(Object.entries(args).map(([k, v]) => [foldName(k), v]));
    const locals = new Map<string, Value>();
    const ret: Record<string, Value> = {};
    let mode = inherited, lastError: MacroError | null = null;   // OnError Next of the caller holds in the macros it calls (measured), not the other way round
    const top = frames.length;
    /** A bare name that is no field: a parameter, a local variable, [IsInsert], [LastCreateRecordIdentity]; undefined when it is none of them. */
    const bare = (n: string): Value | undefined => {
      const p = params.get(foldName(n));
      if (p !== undefined) return p;
      const l = locals.get(foldName(n));
      if (l !== undefined) return l;
      if (sameName(n, 'IsInsert') && opts.event === 'beforeChange') return { t: 'bool', v: cur.isInsert };
      if (sameName(n, 'LastCreateRecordIdentity')) return identity;
      return undefined;
    };
    const lookupRead = (n: string, table?: string): Value => {
      if (table === undefined) {
        const p = params.get(foldName(n));
        if (p !== undefined) return p;   // a parameter hides a field of the same name (measured)
        const v = read(frames[frames.length - 1]!, n);
        if (v !== undefined) return v;
        const b = bare(n);   // a Null variable is a value, not a missing name
        return b !== undefined ? b : err(ERR.notFound, `The identifier "[${n}]" was not found.`);
      }
      if (sameName(table, 'Old')) { const k = has(cur.fields, n); return k !== undefined && cur.old ? cur.old[k] ?? null : k !== undefined ? null : err(ERR.notFound, `The identifier "[Old].[${n}]" was not found.`); }
      if (sameName(table, 'MacroError')) return sameName(n, 'Number') ? (lastError ? { t: 'num', v: lastError.number } : null) : sameName(n, 'Description') ? (lastError ? { t: 'str', v: lastError.description } : null) : err(ERR.notFound, `The identifier "[MacroError].[${n}]" was not found.`);
      for (let i = frames.length - 1; i >= 0; i--) {
        const f = frames[i]!;
        // a block with an Alias on the macro's own table: [Table].[Field] stays the written record (measured), the alias reads the block's
        if (sameName(f.alias, table) || (sameName(f.rec.table, table) && !(sameName(f.rec.table, cur.table) && !sameName(f.alias, f.rec.table)))) {
          if (f.kind === 'create' && f.auto && sameName(f.auto, n)) err(ERR.identity, `The field [${table}].[${n}] cannot be read because it is the primary key of the record being created. Its value is available in LastCreateRecordIdentity once the CreateRecord block ends.`);
          const v = read(f, n);
          if (v !== undefined) return v;
        }
      }
      return err(ERR.notFound, `The identifier "[${table}].[${n}]" was not found.`);
    };
    const env: EvalEnv = {
      field: lookupRead, now: () => host.now(), locale: host.locale,
      member: ([root, key = '']) => {
        if (sameName(root, 'ReturnVars')) { const k = Object.keys(returned).find((x) => sameName(x, key)); return k === undefined ? err(ERR.notFound, `The identifier "[ReturnVars]![${key}]" was not found.`) : returned[k]!; }
        if (sameName(root, 'MacroError')) return lookupRead(key, 'MacroError');
        if (sameName(root, 'LocalVars')) return locals.get(foldName(key)) ?? params.get(foldName(key)) ?? null;
        return fail('unknownField');
      },
      callUser: async (fn, a) => {
        if (!sameName(fn, 'Updated')) return fail('badArgument');
        const n = a[0]?.t === 'str' ? a[0].v : '';
        // inside a LookUp or ForEach block the name must be a field of the block's table (measured: unknown there is -20338, After logged, 3983 Before: y1, y3, y5);
        // a known one is then True in an insert or delete event and False in an update event, whatever changed and whichever table has the field (p5, p6: Before Change insert 3939, update ok; After Insert logged, After Update ok; Delete events True)
        const block = [...frames].reverse().find((x) => x.kind === 'lookup' || x.kind === 'foreach');
        if (block && has(block.rec.fields, n) === undefined) return err(ERR.updatedArg, 'An argument in the Updated function is not valid. The field name must be supplied as a quoted string value.');
        if (block) return { t: 'bool', v: !(opts.event === 'afterUpdate' || (opts.event === 'beforeChange' && !cur.isInsert)) };
        if (has(cur.fields, n) === undefined) return err(ERR.notFound, `The identifier "${n}" was not found.`);
        return { t: 'bool', v: cur.isInsert || cur.updated(has(cur.fields, n)!) };
      },
    };
    /** The looked-up records read again when a write happened since they were read (an edit through another alias, a macro of another table). */
    const fresh = async (): Promise<void> => {
      const now = host.stamp?.();
      if (now === undefined) return;
      if (cur.reread && frames[0]!.stamp !== now) { frames[0]!.stamp = now; cur.reread(); }
      for (const f of frames) {
        if ((f.kind !== 'lookup' && f.kind !== 'foreach') || f.rec.id === null || f.deleted || f.stamp === now) continue;
        f.stamp = now;
        const row = await host.reread(f.rec);
        if (row) f.rec.row = row;
      }
    };
    const ev = async (text: string): Promise<Value> => {
      await fresh();
      try { return await evaluate(parseData(text), env); } catch (e) {
        if (e instanceof MacroError) throw e;
        if (e instanceof ExprRuntimeError) throw new MacroError(e.code === 'divByZero' ? ERR.divByZero : e.code === 'typeMismatch' ? ERR.mismatch : ERR.notFound, e.code === 'divByZero' ? 'Division by zero' : e.code === 'unknownField' ? `The identifier was not found.` : exprFailure(e, text, label));
        if (e instanceof ExprSyntaxError) throw new MacroError(ERR.badAxl, `The data macro definition is not valid (${e.code}).`);
        throw e;
      }
    };
    const text = async (raw: string | undefined): Promise<string> => (raw === undefined ? '' : raw.startsWith('=') ? ((v) => (v === null ? '' : toText(v, info)))(await ev(raw.slice(1))) : raw);

    /** `where`, with every name that is not a field of the record being looked for replaced by its value (outer records need `[Table].[Field]`). */
    const bindWhere = async (src: { name: string; fields: string[] }, alias: string, where: string): Promise<{ where: Expr | undefined; args: Value[] }> => {
      if (where.trim() === '') return { where: undefined, args: [] };
      await fresh();
      if (/(?<![\w.])Nz\s*\(/i.test(where.replace(/"[^"]*"/g, '""'))) err(ERR.undefinedFunction, "Undefined function 'Nz' in expression.");   // the engine evaluates a Where: no VBA function (measured)
      const args: Value[] = [];
      const param = (v: Value): Expr => (v === null || v.t === 'empty' ? { k: 'null' } : (args.push(v), { k: 'id', name: `bcp${args.length - 1}` }));
      const inner = (n: string): boolean => has(src.fields, n) !== undefined;
      const outerHas = (t: string): boolean => frames.some((f) => sameName(f.alias, t) || (sameName(f.rec.table, t) && !(sameName(f.rec.table, cur.table) && !sameName(f.alias, f.rec.table))));
      const lit = async (e: Expr): Promise<Expr> => {
        const walk = async (x: Expr): Promise<Expr> => {
          switch (x.k) {
            case 'id': {
              // a variable or a parameter hides a field of the same name in the table looked for (measured, p7: v1, v3, v6; the field then needs `[Table].[Field]`)
              if (x.table === undefined) { const v = bare(x.name); if (v !== undefined) return param(v); }
              // [Table].[Field] names the record of an enclosing block or of the event when there is one, also when the block looks up the same table (measured on a table related to itself: the lookup of [N] in a macro of N, with or without an alias); else it is the table looked for
              if (x.table !== undefined ? (sameName(x.table, alias) && !sameName(alias, src.name)) || (sameName(x.table, src.name) && !outerHas(x.table)) : inner(x.name)) return x.table === undefined ? x : { ...x, table: alias };
              // a bare name that is not a field of the record looked for is a variable or a parameter; the fields of the outer record are written [Table].[Field] (measured: -8429)
              if (x.table === undefined) { const b = bare(x.name); return param(b !== undefined ? b : err(ERR.queryNotFound, `The query could not be run because the identifier [${x.name}] was not found.`)); }
              return param(await evaluate(x, env));
            }
            case 'member': return param(await evaluate(x, env));
            case 'un': return { ...x, e: await walk(x.e) };
            case 'bin': return { ...x, l: await walk(x.l), r: await walk(x.r) };
            case 'like': return { ...x, e: await walk(x.e), pattern: await walk(x.pattern) };
            case 'between': return { ...x, e: await walk(x.e), lo: await walk(x.lo), hi: await walk(x.hi) };
            case 'in': { const list: Expr[] = []; for (const i of x.list) list.push(await walk(i)); return { ...x, e: await walk(x.e), list }; }
            case 'isnull': return { ...x, e: await walk(x.e) };
            case 'call': { const a: Expr[] = []; for (const i of x.args) a.push(await walk(i)); return { ...x, args: a }; }
            default: return x;
          }
        };
        return walk(e);
      };
      return { where: await lit(parseData(where)), args };
    };
    const target = (): Frame | undefined => { for (let i = frames.length - 1; i >= 0; i--) if (frames[i]!.kind === 'lookup' || frames[i]!.kind === 'foreach') return frames[i]; return undefined; };
    const sourceOf = (raw: string | undefined): { name: string; fields: string[]; auto?: string } => {
      const n = nameOf(raw), s = host.source(n);
      return s ?? err(ERR.queryNotFound, `The table or query "${n}" was not found.`);
    };
    /** The record SetField writes: the innermost Edit / Create block's, else (Before Change only) the record being written. */
    const editing = new Set<Frame>();

    const run = async (items: MacroItem[]): Promise<void> => {
      for (const it of items) {
        if (it.k === 'submacro') throw new Stop();
        if (it.k === 'comment') continue;
        tick();
        try {
          await one(it);
        } catch (e) {
          if (e instanceof Stop || e instanceof ExitFor || e instanceof Cancel || e instanceof MacroRunaway || e instanceof MacroFatal) throw e;
          const me = e instanceof MacroError ? e : new MacroError(0, e instanceof Error ? e.message : String(e));
          if (!me.context && it.k === 'action') me.context = summary(it);
          if (mode === 'next') { lastError = me; continue; }
          throw me;
        }
      }
    };
    const one = async (it: MacroItem): Promise<void> => {
      if (it.k === 'group') return run(it.items);
      if (it.k === 'if') {
        let chosen: MacroItem[] = it.else ?? [];
        for (const b of it.branches) if (truthy(await ev(b.cond), info) === true) { chosen = b.items; break; }
        return run(chosen);
      }
      if (it.k !== 'action') return;
      const a = it.args;
      if (isBefore(opts.event) && !RUNS_BEFORE.has(it.action)) err(ERR.notInEvent, `The action "${it.action}" failed because it is not supported from a ${opts.event === 'beforeChange' ? 'Before Change' : 'Before Delete'} event.`);
      switch (it.action) {
        case 'StopMacro': case 'StopAllMacros': throw new Stop();
        case 'ExitForEachRecord': throw new ExitFor();
        case 'CancelRecordChange': throw new Cancel();
        case 'OnError': mode = a.GoTo === 'fail' ? 'fail' : 'next'; if (mode === 'fail') lastError = null; return;
        case 'ClearMacroError': lastError = null; return;
        case 'SetLocalVar': locals.set(foldName(nameOf(a.Name)), await ev(a.Expression ?? '')); return;
        case 'SetReturnVar': ret[nameOf(a.Name)] = await ev(a.Expression ?? a.Value ?? ''); return;
        case 'LogEvent': host.log(await text(a.Description)); return;
        case 'RaiseError': {
          const d = (await text(a.ErrorDescription)).trim(), n = a.ErrorNumber?.trim() ? Number(await text(a.ErrorNumber)) : 0;
          throw new MacroError(Number.isFinite(n) ? n : 0, d || (n ? `Error ${n}` : 'Data macro error'), '', true);
        }
        case 'SetField': {
          const f = frames[frames.length - 1]!, v = await ev(a.Value ?? '');
          if (f.kind === 'event') {
            if (opts.event === 'beforeChange') host.setCurrent(nameOf(a.Name), v);
            else err(ERR.setFieldPlace, `The action "SetField" is not valid outside CreateRecord and EditRecord.`);
            return;
          }
          const k = has(f.rec.fields, nameOf(a.Name));
          if (k === undefined) err(ERR.notFound, `The identifier "${nameOf(a.Name)}" was not found.`);
          if (!editing.has(f)) err(opts.event === 'beforeChange' ? ERR.beforeSet : ERR.cannotModify, opts.event === 'beforeChange' ? `The field "${k}" cannot be changed. In the Before Change event only the record being changed can be modified.` : `The field "${k}" cannot be changed because the record cannot be updated now. Use EditRecord.`);
          f.pending[k!] = v;
          return;
        }
        case 'LookUpRecord': {
          const src = sourceOf(a.TableName), alias = nameOf(a.Alias) || src.name;
          const w = await bindWhere(src, alias, a.WhereCondition ?? '');
          const found = [...(await host.find(src.name, alias, w.where, w.args, 1))][0];
          if (!found) return;
          frames.push({ alias, rec: found, kind: 'lookup', pending: {}, deleted: false, ...(host.stamp && { stamp: host.stamp() }) });
          try { await run(it.items ?? []); } finally { frames.pop(); }
          return;
        }
        case 'ForEachRecord': {
          const src = sourceOf(a.TableName), alias = nameOf(a.Alias) || src.name;
          const w = await bindWhere(src, alias, a.WhereCondition ?? '');
          const body = it.items ?? [], writes = writesIn(body);
          const all = await host.find(src.name, alias, w.where, w.args, undefined, writes ? 'ids' : 'rows');
          for (const rec of all) {
            tick();
            if (writes) {   // an earlier turn may have changed or deleted it
              const row = await host.reread(rec);
              if (!row) continue;
              rec.row = row;
            }
            frames.push({ alias, rec, kind: 'foreach', pending: {}, deleted: false, ...(host.stamp && { stamp: host.stamp() }) });
            try { await run(it.items ?? []); } catch (e) { if (e instanceof ExitFor) break; throw e; } finally { frames.pop(); }
          }
          return;
        }
        case 'EditRecord': {
          const named2 = nameOf(a.Alias);
          const f = named2 ? [...frames].reverse().find((x) => (x.kind === 'lookup' || x.kind === 'foreach') && sameName(x.alias, named2)) : target();
          if (!f) err(ERR.editDefault, 'EditRecord failed because the default alias represents a read-only record.');
          if (frames.some((x) => x.kind === 'foreach' && x !== f)) err(ERR.editInForEach, 'In a ForEachRecord action, only the records of the outermost ForEachRecord action can be edited.');
          editing.add(f!);
          let cancelled = false;
          try { await run(it.items ?? []); } catch (e) { if (e instanceof Cancel) cancelled = true; else { f!.pending = {}; throw e; } } finally { editing.delete(f!); }
          const sets = f!.pending;
          f!.pending = {};
          if (!cancelled && Object.keys(sets).length > 0) f!.rec.row = await host.save(f!.rec, sets);
          return;
        }
        case 'DeleteRecord': {
          const t = target();
          if (!t || t !== frames[frames.length - 1]) err(ERR.editDefault, 'DeleteRecord failed because the default alias represents a read-only record.');
          if (frames.some((x) => x.kind === 'foreach' && x !== t)) err(ERR.editInForEach, 'In a ForEachRecord action, only the records of the outermost ForEachRecord action can be edited or deleted.');   // measured n2-n4: nothing deleted, -20339
          await host.remove(t!.rec);
          t!.deleted = true;
          return;
        }
        case 'CreateRecord': {
          if (frames.some((x) => x.kind === 'foreach')) err(ERR.createInForEach, 'The CreateRecord action cannot be used in a ForEachRecord action.');
          const src = sourceOf(a.TableName), alias = nameOf(a.Alias) || src.name;
          const f: Frame = { alias, rec: { table: src.name, fields: src.fields, id: null, row: {} }, kind: 'create', pending: {}, deleted: false, ...(src.auto && { auto: src.auto }) };
          if (host.defaults) f.rec.row = await host.defaults(src.name);
          for (const { field, expr } of parseValues(a.Values ?? '') ?? []) { const k = has(src.fields, field); if (k === undefined) err(ERR.notFound, `The identifier "${field}" was not found.`); f.pending[k!] = await ev(expr); }
          frames.push(f); editing.add(f);
          let cancelled = false;
          try { await run(it.items ?? []); } catch (e) { if (e instanceof Cancel) cancelled = true; else throw e; } finally { editing.delete(f); frames.pop(); }
          if (!cancelled) identity = await host.insert(src.name, f.pending);
          return;
        }
        case 'RunDataMacro': {
          const callee = nameOf(await text(a.MacroName)), short = callee.includes('.') ? callee.slice(callee.indexOf('.') + 1) : callee;
          const owner = callee.includes('.') ? callee.slice(0, callee.indexOf('.')) : '';
          if (owner && host.runNamed && !sameName(owner, host.current.table)) {
            const args2: Record<string, Value> = {};
            for (const { field, expr } of parseValues(a.Parameters ?? '') ?? []) args2[field] = await ev(expr);
            const out2 = await host.runNamed(owner, short, args2);
            if (!out2) err(ERR.badArgument, `The data macro "${callee}" was not found.`);
            returned = out2!;
            return;
          }
          const target2 = host.named(short);
          if (!target2) err(ERR.badArgument, `The data macro "${callee}" was not found.`);
          const args: Record<string, Value> = {};
          for (const { field, expr } of parseValues(a.Parameters ?? '') ?? []) args[field] = await ev(expr);
          for (const p of target2!.params ?? []) if (!Object.keys(args).some((k) => sameName(k, p.name))) err(ERR.missingParam, `The parameter "${p.name}" is missing when running a named data macro.`);
          const out = await call(target2!, short, depth + 1, args, mode).catch((e) => { if (e instanceof Stop) return {}; throw e; });
          returned = out;
          return;
        }
        default: err(ERR.badArgument, `unknownAction: ${it.action}`);
      }
    };
    try {
      await run(d.items);
    } catch (e) { if (!(e instanceof Stop)) throw e; } finally { frames.length = top; }
    return ret;
  };

  try {
    const ret = await call(def, label, 1, opts.params ?? {}, 'fail');
    return { ok: true, returnVars: ret };
  } catch (e) {
    if (e instanceof Stop) return { ok: true, returnVars: {} };
    if (e instanceof MacroError) return { ok: false, message: e.description, number: e.number, context: e.context, raised: e.raised, quiet: e.quiet };
    if (e instanceof ExprRuntimeError) return { ok: false, message: exprFailure(e, '', label), number: 0, context: '', raised: false, quiet: false };
    if (e instanceof ExprSyntaxError) return { ok: false, message: `${label}: ${e.message}`, number: ERR.badAxl, context: '', raised: false, quiet: false };
    throw e;
  }
}
