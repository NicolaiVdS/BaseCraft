// A persistent trigger in a base is raw SQL that BaseCraft did not write (it creates none, only TEMP ones of its own) and that has no clock: a hostile base's trigger can freeze every record write. It is
// active content, like a macro, and is refused at the root, on the connection: SQLite's authorizer is told, for each action of a statement it compiles, the trigger the action belongs to (the 5th argument).
// While the content of the base is not enabled, an action of a persistent trigger of the file is denied, so any write that would fire one (a record, an attachment, an import, a cascade, a copy, a script...)
// fails as a whole with bc:contentDisabled. The authorizer is installed only on a connection whose file holds such a trigger, so the others pay nothing. A connection with no gate (a plain SQLite file
// linked as it is, whose triggers belong to its own program) is not looked at.
// The authorizer acts when a statement is compiled, and must not run a query itself: so each use of the connection calls gateTriggers, which (outside any compile) reads PRAGMA schema_version (the trigger
// list changed: another process added one), asks `allowed()` (the content state), and when either changed sets the authorizer again: that expires the statements already prepared, which compile again
// under the new decision. The authorizer DENIES (a throw there is lost by node:sqlite when a cascade fires a child's trigger: prepare returns undefined); the failure is turned into bc:contentDisabled here.
import { constants, type DatabaseSync, type StatementSync } from 'node:sqlite';

interface Gate { allowed: () => boolean; names: Set<string>; schema: number; cur: boolean; denied: boolean; ver: StatementSync; deny: (action: number, a1: string | null, a2: string | null, db: string | null, inner: string | null) => number; installed: boolean }
const gates = new WeakMap<DatabaseSync, Gate>();

const DISABLED = (): Error => new Error('bc:contentDisabled');
const notAuthorized = (e: unknown): boolean => /not authorized/i.test(String((e as Error)?.message ?? e));

/** Looks at the file's triggers again (the authorizer is installed only when there is one) and sets the authorizer, which expires the compiled statements. */
function refresh(db: DatabaseSync, g: Gate): void {
  g.names = new Set((db.prepare(`SELECT name FROM main.sqlite_master WHERE type = 'trigger'`).all() as { name: string }[]).map((r) => r.name.toLowerCase()));
  g.installed = g.names.size > 0;
  g.cur = g.installed && g.allowed();
  db.setAuthorizer(g.installed ? g.deny : null);
}

const schemaOf = (g: Gate): number => (g.ver.get() as { schema_version: number }).schema_version;

/** `allowed`: whether the active content of this connection is enabled and is the content approved. Called at each use of the connection (never while compiling): one PRAGMA when the file has no trigger. */
export function gateTriggers(db: DatabaseSync, allowed: () => boolean): void {
  let g = gates.get(db);
  if (!g) {
    const self: Gate = { allowed, names: new Set(), schema: -1, cur: false, denied: false, installed: false, ver: db.prepare('PRAGMA schema_version'),
      deny: (_action, _a1, _a2, _db, inner) => {
        if (inner !== null && inner !== undefined && self.names.has(inner.toLowerCase()) && !self.cur) { self.denied = true; return constants.SQLITE_DENY; }
        return constants.SQLITE_OK;
      } };
    g = self;
    gates.set(db, g);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = db as any, prepare = d.prepare.bind(db);
    d.prepare = (sql: string, ...rest: unknown[]) => {
      self.denied = false;
      let s: StatementSync | undefined;
      try { s = prepare(sql, ...rest); } catch (e) { if (self.denied && notAuthorized(e)) throw DISABLED(); throw e; }
      if (s === undefined) throw self.denied ? DISABLED() : new Error('bc:statementFailed');   // a prepare that gives nothing: its error was lost
      return s;
    };
  } else { g.allowed = allowed; return; }   // already gated: the write entry points (resyncGate) look again, reads pay nothing
  sync(db, g);
}

function sync(db: DatabaseSync, g: Gate): void {
  const v = schemaOf(g);
  if (v !== g.schema) { refresh(db, g); g.schema = schemaOf(g); return; }
  if (!g.installed) return;
  const a = g.allowed();
  if (a !== g.cur) { g.cur = a; db.setAuthorizer(g.deny); }   // expires the compiled statements: they compile again under the new state
}

/** Run where a write begins (tx.ts): the trigger list (another process may have added one) and the content state are looked at again before any statement of the write compiles. */
export function resyncGate(db: DatabaseSync): void { const g = gates.get(db); if (g) sync(db, g); }

/** A statement of a write that a persistent trigger's denial stopped (compiled again by SQLite at the step, after the schema changed) fails as bc:contentDisabled, whatever the caller. */
export function gateError(db: DatabaseSync, e: unknown): unknown { const g = gates.get(db); return g?.denied && notAuthorized(e) ? DISABLED() : e; }

/** Puts the gate's authorizer back after code that used its own (authorizedPrepare, VACUUM INTO) cleared it: `setAuthorizer(null)` of this project always goes through here. */
export function clearAuthorizer(db: DatabaseSync): void {
  const g = gates.get(db);
  db.setAuthorizer(g?.installed ? g.deny : null);
}
