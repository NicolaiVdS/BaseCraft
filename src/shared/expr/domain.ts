// Domain functions (DLookup, DCount, DSum… and their French names): a value computed by the data engine over a table or a query named by a text.
// This module is pure: it reads the three texts as Access does and builds the one SELECT that answers; where it runs is up to the caller
// (a runner set by the application: the renderer asks the data process, a SQL function of the data process reads its own connection).
import { ExprRuntimeError, type Expr, type Value } from './ast';
import { AGGREGATES, DOMAIN_FUNCTIONS } from './catalog';
import type { EvalEnv } from './evaluate';
import { bindMembers } from './members';
import { hasMember, parseCanonical, serialize } from './parser';
import { QUERY_PARSE } from '../query/sql-parser';
import { fromSerial, infoOf, toText } from './library';
import type { CellInput } from '../coerce';
import type { SelectQuery } from '../query/ast';

export { DOMAIN_FUNCTIONS };

/** What the data engine is asked: the function, then the three texts of the call (members already replaced by their values). */
export interface DomainRequest { fn: string; expr: string; domain: string; criteria: string | null; params?: Record<string, CellInput>; locale?: string }
/** What the data engine answers: the value, and whether anyone may keep it (not when it depends on the clock, on chance, on an open transaction). */
export interface DomainAnswer { value: Value; keep: boolean }
export type DomainRunner = (req: DomainRequest) => Promise<Value>;   // the application's runner gives the value; keeping answers is its business

let runner: DomainRunner | null = null;
/** The application's way to ask the data engine (renderer: the data process; web: the server). Absent: the call is #Error. */
export function setDomainRunner(r: DomainRunner | null): void { runner = r; }

/** The SQL aggregate that answers each function; DLookup has none (its first row). */
const AGG: Record<string, string | null> = {
  // DFirst is DLookup (the first record's own value, Null included); DLast reads the last record (the SELECT carries no TOP: the engine takes its last row);
  // DLastAgg is the aggregate Last, for a source with no record number to order by
  DLookup: null, DCount: 'Count', DSum: 'Sum', DAvg: 'Avg', DMin: 'Min', DMax: 'Max', DFirst: null, DLast: null, DLastAgg: 'Last',
  DStDev: 'StDev', DStDevP: 'StDevP', DVar: 'Var', DVarP: 'VarP',
};

/** `[Orders]` or `Orders`: the name of the source (bracketed names may hold spaces). */
export function domainName(text: string): string {
  return text.startsWith('[') && text.endsWith(']') && !text.slice(1, -1).includes(']') ? text.slice(1, -1) : text;   // " Clients " is no name: Access refuses it
}

/** What may stay in an expression or a criterion: columns, literals, operators, the library, and as Access allows a subquery or another domain function; never a Python
 *  function or a member (the caller binds the members first). DLookup also takes an aggregate (`DLookup("Sum([Qte])", "T")`). A published web base refuses a subquery and a domain
 *  function in the texts a browser sends (src/server/authorize.ts), so the criterion cannot reach another table there. */
function checkClosed(e: Expr, library: (name: string) => boolean, aggregates: boolean): void {
  const bad = (): never => { throw new ExprRuntimeError('badArgument', 'domain'); };
  const walk = (x: Expr): void => {
    switch (x.k) {
      case 'member': return bad();
      case 'un': return walk(x.e);
      case 'bin': walk(x.l); return walk(x.r);
      case 'like': walk(x.e); return walk(x.pattern);
      case 'between': walk(x.e); walk(x.lo); return walk(x.hi);
      case 'in': walk(x.e); return x.list.forEach(walk);
      case 'inSub': return walk(x.e);
      case 'isnull': return walk(x.e);
      case 'call': if (!library(x.name) && !DOMAIN_FUNCTIONS.has(x.name) && !(aggregates && AGGREGATES.has(x.name))) bad(); return x.args.forEach(walk);
      default:
    }
  };
  walk(e);
}

/** How the three texts of a call are read (the web server reads them the same way before it lets a browser's call through). */
export const DOMAIN_PARSE = { qualified: true, subquery: QUERY_PARSE.subquery } as const;
const PARSE = DOMAIN_PARSE;
const read = (text: string): Expr => {
  try { return parseCanonical(text, PARSE); } catch { throw new ExprRuntimeError('badArgument', 'domain'); }
};

/** A criterion as Access reads it (measured): a text as the whole condition is true, and `x <> Null` asks for the records where x has a value. */
function accessCriterion(e: Expr): Expr {
  if (e.k === 'str') return { k: 'bool', v: true };
  const fix = (x: Expr): Expr => {
    if (x.k === 'bin') {
      const [l, r] = [fix(x.l), fix(x.r)];
      if (x.op === '<>' && r.k === 'null') return { k: 'isnull', e: l, not: true };
      if (x.op === '<>' && l.k === 'null') return { k: 'isnull', e: r, not: true };
      return { ...x, l, r };
    }
    return x.k === 'un' ? { ...x, e: fix(x.e) } : x;
  };
  return fix(e);
}

/** The SELECT of a domain call, from its texts (members already bound). Throws ExprRuntimeError('badArgument') for anything Access would refuse. */
export function domainSelect(req: DomainRequest, library: (name: string) => boolean): SelectQuery {
  const agg = AGG[req.fn];
  if (agg === undefined) throw new ExprRuntimeError('unknownFunction', req.fn);
  const name = domainName(req.domain);
  if (name === '') throw new ExprRuntimeError('badArgument', 'domain');
  const star = req.expr.trim() === '*';
  const arg: Expr = star ? { k: 'star' } : read(req.expr);
  if (star && agg !== 'Count') throw new ExprRuntimeError('badArgument', 'domain');   // DLookup("*", ...) is an error; only DCount counts every row
  if (!star) checkClosed(arg, library, agg === null);
  const crit = req.criteria === null || req.criteria === '' ? undefined : read(req.criteria);   // Null and "" are no criterion, " " is an error
  if (crit) checkClosed(crit, library, false);
  const where = crit && accessCriterion(crit);
  const item: Expr = agg === null ? arg : { k: 'call', name: agg, args: [arg] };
  return { k: 'select', distinct: false, ...(agg === null && req.fn !== 'DLast' ? { top: { n: 1, percent: false } } : {}), items: [{ e: item }], from: [{ k: 'source', name }], ...(where ? { where } : {}), groupBy: [], orderBy: [] };
}

/** A value as a query parameter reads it. */
export function paramInput(v: Value): CellInput {
  if (v === null || v.t === 'empty') return null;
  return v.t === 'num' ? v.d ?? v.v : v.t === 'str' ? v.v : v.t === 'bool' ? v.v : fromSerial(v.v) as CellInput;
}

/** A call as the engine runs it: the three texts of the arguments, members replaced by their values. */
export async function domainRequest(fn: string, args: Value[], env: Pick<EvalEnv, 'member' | 'locale'>): Promise<DomainRequest> {
  const info = infoOf(env.locale);
  const text = (v: Value | undefined): string | null => (v === undefined || v === null ? null : v.t === 'empty' ? '' : toText(v, info));
  const [expr, domain, criteria] = [text(args[0]), text(args[1]), text(args[2])];
  if (expr === null || domain === null) throw new ExprRuntimeError('badArgument', 'domain');   // DLookup(Null, ...) is an error in Access
  const bind = async (t: string): Promise<string> => {
    if (!t.includes('[') || !env.member) return t;   // no name in brackets: nothing to look up
    let e: Expr;
    try { e = parseCanonical(t, PARSE); } catch { return t; }   // the engine says what is wrong with it
    return serialize(await bindMembers(e, async (p) => (await env.member!(p)) ?? null));
  };
  return { fn, expr: expr.trim() === '*' ? '*' : await bind(expr), domain, criteria: criteria === null ? null : await bind(criteria), locale: env.locale };
}

/** The domain function `name` called with `args`, run by the application's runner. A saved query it reads may ask for parameters
 *  (`[TempVars]![x]`, `[Forms]![F]![C]`): the runner says which (`bc:missingParameter||<name>`), they are looked up and the call is made again. */
export async function callDomain(name: string, args: Value[], env: Pick<EvalEnv, 'member' | 'locale'>): Promise<Value> {
  if (!runner) throw new ExprRuntimeError('badArgument', 'domain');
  const req = await domainRequest(name, args, env);
  const params: Record<string, CellInput> = {};
  for (let again = 0; ; again++) {
    try {
      return await runner(Object.keys(params).length ? { ...req, params: { ...params } } : req);
    } catch (e) {
      const wanted = e instanceof ExprRuntimeError ? /bc:missingParameter\|\|(.+)$/s.exec(e.detail ?? '')?.[1] : undefined;
      if (wanted === undefined || !env.member || again >= 8) throw e;
      let path: string[] | undefined;
      try { const m = parseCanonical(wanted); if (m.k === 'member') path = m.path; } catch { /* not a member: a name no object holds */ }
      if (!path) throw e;
      params[wanted] = paramInput((await env.member(path)) ?? null);
    }
  }
}
