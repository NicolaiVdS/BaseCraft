// node:sqlite loses an exception thrown by one of our SQL functions in some cases. Measured (Node 24.23, a function that throws on its 20th call, over 50 rows):
//  - a scalar function that throws BEFORE any call of a user aggregate (db.aggregate) in the same statement: thrown correctly by all / get / run / iterate (as every error of a statement with no user aggregate);
//  - a scalar function that throws AFTER the user aggregate's step was called (the usual order: the WHERE of a row, then the step): all, get and run return undefined without throwing, and
//    iterate throws "Iterator result undefined is not an object" (the original error is gone) — whatever the number of arguments, with a subquery or not; SQLite's own sum() throws correctly;
//  - an aggregate's step that throws: lost the same way (all / get / run give undefined, iterate the TypeError); an aggregate's result that throws: thrown correctly.
// So every function and aggregate step/result registered on a connection records the error it throws, and every prepared statement of the connection (all / get / run / iterate) throws the recorded
// error when it ends with undefined (or an iterator that fails) instead of an answer. The record is cleared when an outermost statement begins (a statement run inside a function keeps it).
import type { DatabaseSync, StatementSync } from 'node:sqlite';

interface State { e: unknown; depth: number }
const states = new WeakMap<DatabaseSync, State>();
const NONE = Symbol('none');

/** An error that a caller handled (a domain call turned into #Error): it must not be taken for the one a statement lost. */
export function forgetUdfError(db: DatabaseSync): void { const s = states.get(db); if (s) s.e = NONE; }

const keepLength = <F extends (...a: never[]) => unknown>(w: F, fn: F): F => Object.defineProperty(w, 'length', { value: fn.length }) as F;

/** Makes the connection record the errors of its functions and give them back when node:sqlite loses them. Once per connection. */
export function guardErrors(db: DatabaseSync): void {
  if (states.has(db)) return;
  const st: State = { e: NONE, depth: 0 };
  states.set(db, st);
  const rec = <F extends (...a: never[]) => unknown>(fn: F): F => keepLength((function (this: unknown) { try { return fn.apply(this, arguments as never); } catch (e) { st.e = e; throw e; } }) as F, fn);   // apply(arguments): no array built per call
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  // Only a statement that calls a user aggregate can lose an error: the others keep the plain statement, with no wrapper to pay for (a bulk insert prepares and runs many).
  const aggs = new Set<string>();
  let aggRe: RegExp | undefined;
  const fnOf = d.function!.bind(db), aggOf = d.aggregate!.bind(db), prepare = d.prepare!.bind(db);
  d.function = (name: unknown, ...rest: unknown[]) => fnOf(name, ...rest.map((x) => (typeof x === 'function' ? rec(x as never) : x)));
  d.aggregate = (name: unknown, o: Record<string, unknown>) => { aggs.add(String(name).toLowerCase()); aggRe = undefined; return aggOf(name, { ...o, ...Object.fromEntries(['step', 'result', 'inverse'].filter((k) => typeof o[k] === 'function').map((k) => [k, rec(o[k] as never)])) }); };
  const lost = (): unknown => (st.e === NONE ? new Error('bc:statementFailed') : st.e);
  const around = <T>(run: () => T, bad: (r: T) => boolean): T => {
    if (st.depth++ === 0) st.e = NONE;
    try {
      const r = run();
      if (bad(r)) throw lost();
      return r;
    } finally { st.depth--; }
  };
  d.prepare = (sql: string, ...rest: unknown[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (prepare as any)(sql, ...rest) as Record<string, (...a: unknown[]) => unknown>;
    aggRe ??= new RegExp(`\\b(${[...aggs].join('|')})\\b`, 'i');
    if (aggs.size === 0 || !aggRe.test(sql)) return s as unknown as StatementSync;
    const all = s.all!.bind(s), get = s.get!.bind(s), run = s.run!.bind(s), iterate = s.iterate!.bind(s);
    s.all = (...a) => around(() => all(...a), (r) => r === undefined);
    s.get = (...a) => around(() => get(...a), (r) => r === undefined && st.e !== NONE);
    s.run = (...a) => around(() => run(...a), (r) => r === undefined);
    s.iterate = (...a) => {
      if (st.depth === 0) st.e = NONE;
      const it = iterate(...a) as Iterator<unknown>;
      const step = (f: () => IteratorResult<unknown>): IteratorResult<unknown> => {
        try { const r = f(); if (r.done && st.e !== NONE) throw st.e; return r; } catch (e) { throw st.e !== NONE ? st.e : e; }
      };
      return { [Symbol.iterator]() { return this; }, next: () => step(() => it.next()), return: (v?: unknown) => (it.return ? it.return(v) : { done: true, value: v }) };
    };
    return s as unknown as StatementSync;
  };
}
