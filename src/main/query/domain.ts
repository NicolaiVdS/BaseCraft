// Domain functions run by the data engine (DLookup, DCount…): the texts of a call become one SELECT over the table or saved query, bound,
// compiled and run on the connection that holds it, as any query (src/shared/expr/domain.ts reads the texts).
// The same function serves a form's control (through the Session) and a column of a query (a SQL function of the connection, which is
// running a statement already: SQLite lets a statement run inside another on one connection, and node:sqlite's calls are synchronous).
import type { DatabaseSync } from 'node:sqlite';
import { ExprRuntimeError, type Value } from '../../shared/expr/ast';
import { dec, listScope, udf, type SqlOut } from '../../shared/expr/sql';
import { domainName, domainSelect, type DomainAnswer, type DomainRequest } from '../../shared/expr/domain';
import { fromStored } from '../../shared/expr/evaluate';
import { LIBRARY, infoOf, toText } from '../../shared/expr/library';
import { defaultProps, quoteIdent, sameName, type FieldDef } from '../../shared/field-types';
import { bindQuery, exprType, LOCAL_SOURCE, QueryBindError, type BoundQuery, type QueryCatalog } from '../../shared/query/bind';
import type { SqlValue } from '../../shared/coerce';
import type { Expr } from '../../shared/expr/ast';
import { forgetUdfError } from '../db/udf-errors';
import { checkDeadline } from '../db/deadline';
import { MacroRunaway } from '../../shared/macro/data-macro';
import { domainHook } from '../db/domain-hook';
import { scopeOf } from './scope';
import { paramValues, queryConn, type QueryDb } from './source';
import { authorizedPrepare, queryError } from './authorizer';
import { compileSelect } from './compile';
import type { StatementSync } from 'node:sqlite';

/** Domain calls running inside each other (a saved query whose column reads the query itself): past this depth the call is an error, not a loop. */
const MAX_DEPTH = 8;
let depth = 0;

interface Plan { bound: BoundQuery; sql: string; params: SqlValue[]; db: DatabaseSync; stmt: StatementSync | null; plain: boolean; type: BoundQuery['columns'][number]; offset: number }
/** Per connection: the plans and the answers kept while nothing is written (a datasheet column of 10,000 DLookup asks the same few questions). */
interface Kept { bytes: number; stamp: string; answers: Map<string, Value>; plans: Map<string, Plan>; statements: Map<string, StatementSync>; changes: StatementSync; versions: StatementSync; catalog: QueryCatalog | null; stampDb: DatabaseSync; probedAt: number; versionStamp?: string }
const kept = new WeakMap<DatabaseSync, Kept>();
const MAX_KEPT = 50000;   // answers (a column of 10,000 rows with 10,000 different keys stays kept)
const MAX_KEPT_CHARS = 16_000_000;   // the text of the keys and values kept, whatever their number: a browser's call may carry long texts and many parameters
const MAX_PLANS = 500;    // plans of a linked file: a plan holds a bound query

/** Whether the file changed since the answers were kept: this connection's writes (total_changes, every call), another connection's commits and the schema
 *  (PRAGMA data_version / schema_version) at each call that asks for a fresh read (a form, a report, a macro, Python: `fresh`) and, inside a statement that
 *  calls the function for every row, at most every PROBE_MS. `probeNow` (a query starting to run) makes the next call probe. */
const PROBE_MS = 5;
const probeAt = new WeakMap<DatabaseSync, number>();
export function probeNow(db: DatabaseSync): void { probeAt.set(db, 0); }
function keptOf(db: DatabaseSync, fresh: boolean): Kept {
  let k = kept.get(db);
  if (!k) {
    k = { bytes: 0, stampDb: db, stamp: '', probedAt: 0, catalog: null, answers: new Map(), plans: new Map(), statements: new Map(), changes: db.prepare('SELECT total_changes() AS c'), versions: db.prepare("SELECT (SELECT data_version FROM pragma_data_version) AS d, (SELECT schema_version FROM pragma_schema_version) AS s") };
    kept.set(db, k);
  }
  const now = Date.now();
  let stamp = `${(k.changes.get() as { c: number }).c}`;
  if (fresh || probeAt.get(db) === 0 || now - k.probedAt >= PROBE_MS || k.probedAt === 0) { const v = k.versions.get() as { d: number; s: number }; k.probedAt = now; probeAt.set(db, now); k.versionStamp = `${v.d}/${v.s}`; }
  stamp += `/${k.versionStamp}`;
  if (stamp !== k.stamp) { k.stamp = stamp; k.answers.clear(); k.plans.clear(); k.statements.clear(); k.catalog = null; }
  return k;
}

/** A catalog that reads each table and saved query once (until the file changes): binding a query reads their designs, which costs more than the query. */
function memoCatalog(cat: QueryCatalog): QueryCatalog {
  const once = <A, R>(f: (a: A) => R): ((a: A) => R) => { const m = new Map<A, R>(); return (a) => { if (m.has(a)) return m.get(a)!; const r = f(a); m.set(a, r); return r; }; };
  const [table, query, multi, sourceOf] = [once((n: string) => cat.table(n)), once((n: string) => cat.query(n)), cat.multi && once(cat.multi.bind(cat)), cat.sourceOf && once(cat.sourceOf.bind(cat))];
  return { table, query, ...(multi ? { multi } : {}), ...(sourceOf ? { sourceOf } : {}) };
}

const libraryHas = (name: string): boolean => Object.hasOwn(LIBRARY, name);
const bad = (detail: string): never => { throw new ExprRuntimeError('badArgument', detail); };

/** Now, Date, Time, Timer, Rnd, a nested domain call: whatever the compiled SQL calls that is not a function of the data alone. */
const IMPURE = /bc_fxn|bc_fn_(Now|Date|Time|Timer|Rnd|D(Lookup|Count|Sum|Avg|Min|Max|First|Last|StDev|StDevP|Var|VarP))\b/;

/** The value of a domain call. `x`: where to bind (the connection, or the front-end with its links); `params`: values of the parameters of a saved query it reads. */
export function domainValue(x: QueryDb, req: DomainRequest, params: Record<string, unknown> = {}): Value {
  return domainAnswer(x, req, params, false).value;
}

/** As domainValue, with whether the answer may be kept. `fresh`: the caller decides a value to store or shows a figure on its own: another connection's last commit is looked for first. */
export function domainAnswer(x: QueryDb, req: DomainRequest, params: Record<string, unknown> = {}, fresh = true): DomainAnswer {
  const c0 = queryConn(x);
  const db = c0.front;
  const k = keptOf(db, fresh);
  const c = { ...c0, catalog: (k.catalog ??= memoCatalog(c0.catalog)) };
  const key = `${req.fn}\u0001${req.expr}\u0001${req.domain}\u0001${req.criteria ?? ''}\u0001${req.locale ?? ''}\u0001${JSON.stringify(params)}`;
  const answer = k.answers.get(key);
  if (answer !== undefined) return { value: answer, keep: true };
  if (depth >= MAX_DEPTH) bad('recursion');
  depth++;
  try {
    // nothing read inside a write transaction is kept: it may be rolled back, and total_changes does not go back with it
    const open = (db as unknown as { isTransaction?: boolean }).isTransaction === true;
    const native = nativeAnswer(c, req, k);
    if (native !== undefined) { if (!open) keep(k, key, native); return { value: native, keep: !open }; }
    let plan = k.plans.get(key);
    if (plan === undefined) {
      plan = makePlan(c, req, params);   // an error is not kept: the table may be made a moment later
      if (plan.bound.source !== LOCAL_SOURCE) { if (k.plans.size >= MAX_PLANS) k.plans.clear(); k.plans.set(key, plan); }   // a local answer is kept, which makes its plan useless
    }
    let rows: SqlValue[][];
    try { rows = run(k, plan); } catch (e) {   // a table dropped or changed since the plan was made: made again once
      k.answers.clear(); k.plans.clear(); k.statements.clear();
      plan = makePlan(c, req, params);
      rows = run(k, plan);
    }
    const value = typed(req.fn, plan.type, plan.plain, rows.length ? fromStored({ name: '', props: plan.type.props ?? defaultProps(plan.type.type) }, rows[0]![plan.offset] ?? null) : null);
    const declared = Object.keys(params).every((n) => plan!.bound.params.some((p) => sameName(p.name, n)));   // a parameter the query does not name is nothing to remember an answer by
    const mayKeep = plan.bound.source === LOCAL_SOURCE && !open && !IMPURE.test(plan.sql) && declared;
    if (mayKeep) keep(k, key, value);
    return { value, keep: mayKeep };
  } catch (e) {   // whatever the engine refuses (an unknown table, a missing parameter, a bad criterion) is #Error, never an exception through the query that asked
    if (e instanceof MacroRunaway || e instanceof ExprRuntimeError || (e instanceof QueryBindError && e.code === 'mixedSources')) throw e;   // a server table mixed in: the query stops, never a Null in its place
    forgetUdfError(db);   // handled here: it is #Error, not an error a statement lost
    throw new ExprRuntimeError('badArgument', e instanceof Error ? e.message : String(e));
  } finally { depth--; }
}
const keep = (k: Kept, key: string, v: Value): void => {
  const size = key.length + (v?.t === 'str' ? v.v.length : 16);   // the key and the value: a served long text must not pile up under keys that differ by a character
  if (size > MAX_KEPT_CHARS) return;
  if (k.answers.size === 0) k.bytes = 0;
  if (k.answers.size >= MAX_KEPT || k.bytes + size > MAX_KEPT_CHARS) { k.answers.clear(); k.bytes = 0; }
  k.answers.set(key, v); k.bytes += size;
};
/** How many answers a connection keeps: for the tests. */
export const keptCount = (db: DatabaseSync): number => kept.get(db)?.answers.size ?? 0;

const NATIVE_TYPES: ReadonlySet<string> = new Set(['number', 'currency', 'autoNumber', 'dateTime']);
const WHOLE: ReadonlySet<string> = new Set(['byte', 'integer', 'longInteger']);
/** DMax, DMin, DSum, DCount of a stored field with no criterion: SQLite's own aggregate when the stored order is Access's (numbers, dates, AutoNumber, currency; never text, which
 *  follows the region's sort rules), instead of the exact accumulators of a query. A sum only of whole numbers (SQLite adds floats, not decimals). */
function nativeAnswer(c: ReturnType<typeof queryConn>, req: DomainRequest, k: Kept): Value | undefined {
  if (!['DMax', 'DMin', 'DSum', 'DCount'].includes(req.fn) || (req.criteria ?? '') !== '') return undefined;
  const name = domainName(req.domain);
  let design;
  try { design = c.catalog.table(name); } catch { return undefined; }
  if (!design || (c.catalog.sourceOf?.(design.name) ?? LOCAL_SOURCE) !== LOCAL_SOURCE) return undefined;
  const expr = req.expr.trim();
  let sql: string, field: FieldDef | undefined;
  if (expr === '*') { if (req.fn !== 'DCount') return undefined; sql = `SELECT COUNT(*) FROM ${quoteIdent(design.name)}`; }
  else {
    const m = /^\[([^\[\]]+)\]$|^([A-Za-z_][A-Za-z0-9_]*)$/.exec(expr);
    field = (m && design.fields.find((f) => sameName(f.name, (m[1] ?? m[2])!))) || undefined;
    if (!field || field.props.calculated) return undefined;
    const t = field.props.type;
    const ok = req.fn === 'DCount' ? true : req.fn === 'DSum' ? (t === 'autoNumber' || (t === 'number' && WHOLE.has(field.props.numberSize ?? 'longInteger'))) : NATIVE_TYPES.has(t) && !(t === 'number' && field.props.numberSize === 'decimal');
    if (!ok) return undefined;
    sql = `SELECT ${req.fn === 'DCount' ? 'COUNT' : req.fn.slice(1).toUpperCase()}(${quoteIdent(field.name)}) FROM ${quoteIdent(design.name)}`;
  }
  let stmt = k.statements.get(sql);
  if (!stmt) { stmt = c.front.prepare(sql); k.statements.set(sql, stmt); }   // the identifiers come from the table's own design, quoted: no authorizer needed for MAX, MIN, SUM
  const raw = (stmt.get() as Record<string, unknown>);
  const r = Object.values(raw)[0] as SqlValue | bigint;
  if (req.fn === 'DCount') return { t: 'num', v: Number(r) };
  if (r === null || r === undefined) return null;
  return typed(req.fn, { type: field!.props.type } as never, true, fromStored(field!, typeof r === 'bigint' ? Number(r) : r));
}

/** The type Access gives each answer (measured): a count is a Long, a sum or an average a Double (a Currency stays one), a spread a Double, a Yes/No an Integer (-1 or 0); no row is Null, 0 for a count. */
function typed(fn: string, col: BoundQuery['columns'][number], plain: boolean, v: Value): Value {
  const column = col.type;
  if (v === null) return fn === 'DCount' ? { t: 'num', v: 0 } : null;
  if (v.t === 'bool') return { t: 'num', v: v.v ? -1 : 0, k: 'int' };
  if (v.t === 'str' && v.v === '' && column === 'longText') return null;   // an empty memo is Null through a domain function (measured)
  if (v.t !== 'num') return v;
  if (fn === 'DCount') return { t: 'num', v: v.v };
  if (fn === 'DSum' || fn === 'DAvg') return column === 'currency' ? { t: 'num', v: v.v, k: 'cur' } : { t: 'num', v: v.v, k: 'dbl' };
  if (fn === 'DStDev' || fn === 'DStDevP' || fn === 'DVar' || fn === 'DVarP') return { t: 'num', v: v.v, k: 'dbl' };
  // a computed whole number (Qte*2, Len(Nom), 1) is a Long in Access; a field of Double type stays a Double
  if (v.k === 'dbl' && !plain && Number.isInteger(v.v)) return { t: 'num', v: v.v };
  return v;
}

const TEXTUAL: ReadonlySet<string> = new Set(['shortText', 'longText', 'hyperlink']);
/** Access refuses a sum, an average, a standard deviation or a variance of text, and a Min or Max of a memo (measured). */
function checkTypes(fn: string, b: BoundQuery): void {
  textAgainstNumber((b.query.body as { where?: Expr }).where, b);
  const item = (b.query.body as { items?: { e: Expr }[] }).items?.[0]?.e;
  const arg = item?.k === 'call' ? item.args[0] : undefined;
  if (!arg || arg.k === 'star' || arg.k === 'null') return;
  const type = exprType(arg, b);
  if (['DSum', 'DAvg', 'DStDev', 'DStDevP', 'DVar', 'DVarP'].includes(fn) && TEXTUAL.has(type)) bad('type');
  if ((fn === 'DMin' || fn === 'DMax') && (type === 'longText' || type === 'hyperlink')) bad('type');
}

const COMPARE = new Set(['=', '<>', '<', '<=', '>', '>=']);
/** A text compared with a number, a date or a Yes/No in a criterion is a data type mismatch in Access (a criterion that gives no answer is better than a wrong one): refused. */
function textAgainstNumber(e: Expr | undefined, b: BoundQuery): void {
  if (!e) return;
  const walk = (x: Expr): void => {
    switch (x.k) {
      case 'bin':
        if (COMPARE.has(x.op) && ((x.l.k === 'str' && x.r.k === 'id') || (x.r.k === 'str' && x.l.k === 'id'))) {
          const id = x.l.k === 'id' ? x.l : x.r;
          const t = exprType(id, b);
          if (t === 'number' || t === 'currency' || t === 'autoNumber' || t === 'dateTime' || t === 'yesNo') bad('typeMismatch');
        }
        walk(x.l); walk(x.r); return;
      case 'un': return walk(x.e);
      default:
    }
  };
  walk(e);
}

function makePlan(c: ReturnType<typeof queryConn>, req: DomainRequest, params: Record<string, unknown>): Plan {
  let body = domainSelect(req, libraryHas);
  let bound: BoundQuery;
  const bind = (): void => {
    try {
      bound = bindQuery({ params: [], body }, c.catalog);
    } catch (e) {
      if (e instanceof QueryBindError) bad(e.code);   // an unknown table, a field that is not there: #Error, as Access's
      throw e;
    }
  };
  bind();
  checkTypes(req.fn, bound!);
  if (c.remote?.(bound!.source)) throw new ExprRuntimeError('badArgument', 'serverDomain');   // asked of a server through the Session, never from inside a query
  const make = (): { compiled: ReturnType<typeof compileSelect>; values: Record<string, SqlValue> } => {
    const values = bound.params.length ? paramValues(bound, params as never, infoOf(req.locale ?? 'en-US')) : {};
    return { compiled: compileSelect(bound, values, { locale: req.locale ?? 'en-US', tick: true }), values };
  };
  let { compiled } = make();
  let sql = compiled.sql;
  let offset = compiled.hasRowid ? 1 : 0;
  if (req.fn === 'DLast') {
    if (compiled.hasRowid) { sql = `SELECT "c0" FROM (${compiled.sql}) ORDER BY "bcx_rowid" DESC LIMIT 1`; offset = 0; }   // the last record's own value, Null included
    else { body = domainSelect({ ...req, fn: 'DLastAgg' }, libraryHas); bind(); ({ compiled } = make()); sql = compiled.sql; offset = compiled.hasRowid ? 1 : 0; }   // no record number to order by: the last value that is not Null
  }
  else if ((req.fn === 'DLookup' || req.fn === 'DFirst') && compiled.hasRowid) {
    // The first record in the table's order (its rowid), whatever index SQLite could walk: a covering index of the criterion's field (id and b are all the query reads)
    // is scanned in ITS order, and a TOP 1 over it answers another record than without the index (measured: 3 against 1; 0.9.2 did too, Access reads the table's order
    // for First, TOP 1, a snapshot, and the index's for a dynaset). The rowid sort is free: a table scan in rowid order stops at the first row that meets the criterion.
    const { top: _, ...all } = body;
    body = all; bind(); ({ compiled } = make());
    if (compiled.hasRowid) { sql = `SELECT "c0" FROM (${compiled.sql}) ORDER BY "bcx_rowid" LIMIT 1`; offset = 0; }
  }
  const item = (bound!.query.body as { items?: { e: Expr }[] }).items?.[0]?.e;
  const lookup = req.fn === 'DLookup' || req.fn === 'DFirst' || (req.fn === 'DLast' && !/Last\(|bc_agg_Last/.test(sql));
  const arg = !lookup && item?.k === 'call' ? item.args[0] : item;
  return { bound: bound!, plain: arg?.k === 'id', db: bound!.source === LOCAL_SOURCE ? c.front : c.dbOf(bound!.source, false), sql, params: compiled.params as SqlValue[], stmt: null, type: bound!.columns.find((col) => !col.hidden)!, offset };
}

function run(k: Kept, plan: Plan): SqlValue[][] {
  // the same SQL (its literals are parameters) is prepared once, whatever the values: a criterion that changes by its value only costs its parse
  const id = plan.db === k.stampDb ? plan.sql : `${plan.sql}other`;
  let stmt = plan.db === k.stampDb ? k.statements.get(id) : plan.stmt;
  if (!stmt) { stmt = authorizedPrepare(plan.db, plan.sql); stmt.setReturnArrays(true); if (plan.db === k.stampDb) k.statements.set(id, stmt); else plan.stmt = stmt; }
  try {
    const rows = listScope(() => stmt.all(...plan.params)) as unknown as SqlValue[][];
    checkDeadline(plan.db);   // the write's time may have run out inside the statement
    return rows;
  } catch (e) {
    throw queryError(e);
  }
}

/** `bc_fn_<name>(locale, expr, domain, criteria)`: the SQL function of one connection (registerFunctions). A text is read as it is; Null is an error as in Access. */
export function domainSqlFunction(db: DatabaseSync, name: string): (...a: unknown[]) => SqlOut {
  return udf((l, ...args) => {
    const locale = String(l);
    const text = (x: unknown): string | null => { const v = dec(x); return v === null ? null : v.t === 'empty' ? '' : toText(v, infoOf(locale)); };
    const [expr, domain, criteria] = [text(args[0]), text(args[1]), args.length > 2 ? text(args[2]) : null];
    if (expr === null || domain === null) bad('domain');
    try {
      return domainValue(scopeOf(db), { fn: name, expr: expr!, domain: domain!, criteria, locale });
    } catch (e) {
      // a server table's domain is read through the session (async): inside a query it stops the query with its reason, never a Null in its place
      if (e instanceof ExprRuntimeError && e.detail === 'serverDomain') throw new QueryBindError('mixedSources', domain!);
      throw e;
    }
  });
}


domainHook.factory = domainSqlFunction;
