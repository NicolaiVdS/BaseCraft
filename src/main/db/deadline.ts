// One clock for a record write (60 s, RUNAWAY.ms): whatever runs inside it (data macros, a validation rule, a default value, a calculated field, a lookup, DLookup...) is cut when it
// is spent, and the write is refused and undone. SQLite cannot be interrupted from node:sqlite, so the compiled SELECTs of those paths carry `bc_tick(...)`, a function evaluated for
// each row a loop scans (it names a column of each source, so the loop of the innermost source evaluates it, and it is the first conjunct of the WHERE).
import type { DatabaseSync } from 'node:sqlite';
import { MacroRunaway, RUNAWAY } from '../../shared/macro/data-macro';

// The clock sits on the connection itself (a symbol property): a record write starts and ends it, and a bulk import does that for every row, where a WeakMap cost measurably more.
const CLOCK = Symbol('bc.deadline');
type Clocked = { [CLOCK]?: number };
/** The time a write that began on `db` has until (undefined: no write in progress, bc_tick costs nothing). */
export const deadlineOf = (db: DatabaseSync): number | undefined => (db as Clocked)[CLOCK];
/** Starts the clock unless a write already started one; returns whether this call did (it must then call `endDeadline`). */
export function startDeadline(db: DatabaseSync): boolean {
  if ((db as Clocked)[CLOCK] !== undefined) return false;
  (db as Clocked)[CLOCK] = Date.now() + RUNAWAY.ms;
  return true;
}
export const endDeadline = (db: DatabaseSync): void => { (db as Clocked)[CLOCK] = undefined; };
/** Throws MacroRunaway when the clock is spent. */
export function checkDeadline(db: DatabaseSync): void {
  const d = (db as Clocked)[CLOCK];
  if (d !== undefined && Date.now() > d) throw new MacroRunaway();
}
/** `bc_tick(...)`: 1, and an error once the write's time is spent (the clock is read every 16th row: a row costs less than a microsecond). */
export function registerTick(db: DatabaseSync): void {
  let n = 0;
  db.function('bc_tick', { deterministic: false, directOnly: true, varargs: true }, () => { if ((++n & 15) === 0) checkDeadline(db); return 1; });
}
