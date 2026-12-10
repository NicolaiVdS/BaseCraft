// Answers of the domain functions kept in the renderer for ONE report run (a report asks the same few questions of every row). A form, a macro, Python, a default
// value or a rule always asks the data process: the figure decides what is shown or stored, and another window may have written. The data process says when an answer
// may not be kept at all (the clock, chance, an open transaction). Writes by this window, a Requery and a new run drop what was kept.
import type { DomainAnswer } from '../../shared/expr/domain';
import type { Value } from '../../shared/expr/ast';

const MAX = 20000;
const kept = new Map<string, Promise<Value>>();
let scopes = 0;

export function invalidateDomain(): void { kept.clear(); }
/** Keeps answers while `run` goes (a report's layout). */
export async function withDomainCache<T>(run: () => Promise<T>): Promise<T> {
  scopes++;
  try { return await run(); } finally { if (--scopes === 0) kept.clear(); }
}

/** The answer for `key`: the kept one inside a scope, else what `ask` gives (kept in a scope when the engine allows it; a failure never). */
export function keptDomain(key: string, ask: () => Promise<DomainAnswer>): Promise<Value> {
  if (scopes === 0) return ask().then((a) => a.value);
  const hit = kept.get(key);
  if (hit) return hit;
  if (kept.size >= MAX) kept.clear();
  const p = ask().then((a) => { if (!a.keep && kept.get(key) === p) kept.delete(key); return a.value; });
  kept.set(key, p);
  p.catch(() => { if (kept.get(key) === p) kept.delete(key); });
  return p;
}

/** The methods of the bridge that only read: any other call may change what a domain function answers. */
const READS = /^(get|list|page|count|describe|lookup|design|autoLookup|data|state|on[A-Z]|can|has|is|preview|peek|faces|read|test|info|names|headings|keys|find|search|dsns|startup|sortOrder|navOptions|theme|resources)/;
export const mayWrite = (group: string, method: string): boolean => group !== 'domain' && group !== 'app' && !READS.test(method);   // `app` never writes in the base, and some of its methods answer at once (spellSuggestions)
