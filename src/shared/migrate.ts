// Server migration wizard (C7): types shared by the main process and the renderer.
import type { HostServerKind } from './api';

/** R5: a rule the server does not hold, kept and enforced by the front-end only (listed in the report). */
export interface FrontEndRule { table: string; field?: string; what: 'defaultValue' | 'validationRule' | 'allowZeroLength' | 'tableRule' | 'textKey' }
/** R1: the wizard's run: the engine, the params its login step accepted (never a password), the target schema. */
export interface MigrateRequest { kind: HostServerKind; params: unknown; schema: string /* 1–128 chars */ }
/** R16. */
export interface MigrationReport {
  kind: HostServerKind; server: string /* connector.label */; schema: string; backupPath: string;
  tables: { name: string; rows: number; nextId?: number; version?: string }[];
  indexes: { table: string; name: string; unique: boolean }[];
  relations: { name: string; result: 'created' | 'noAction' | 'notEnforced' }[];
  approximated: { table: string; field: string; serverType: string }[];
  frontEndOnly: FrontEndRule[];
  queries: { name: string; error: string }[]; // R13 (Task 8 fills it; [] until then)
  queriesUnchecked?: string; // R13's check failed (a bc: message): `queries` is empty, not checked
}
/** R17: the server tables copied into local tables (`remote`: the server's name, `skipped`: columns not imported), or why nothing was. */
export interface ImportedTable {
  name: string; remote: string; skipped: string[];
  rows: number; // rows written
  read: number; refused: number; // rows read, rows not written
  changed: number; // values left empty (not storable) or cut
  errors: number; errorTable?: string; // lines of the errors table, and its name
}
export type ServerImportResult = { ok: true; tables: ImportedTable[] }
  | { ok: false; reason: 'nameExists' | 'missingTables'; names: string[] } | { ok: false; reason: 'cancelled' };
/** R9: `failed` names the table (and the field when the server tells); `closed`: its ROLLBACK failed, the connection was closed
 *  (the server rolls back); `left`: server tables the run may have left (a COMMIT
 *  whose outcome is unknown (`unknown`), lost or Stopped, or tables a failed local switch could not drop); `backupPath` once the copy is made. */
export type MigrateResult = { ok: true; report: MigrationReport }
  | { ok: false; reason: 'readOnly' | 'noTables' | 'dataFile' }
  | { ok: false; reason: 'cancelled'; backupPath?: string; migrated?: string[] }
  | { ok: false; reason: 'noSchema'; schema: string }
  | { ok: false; reason: 'nameTaken' | 'nameTooLong' | 'invalidDesign' | 'nameClash'; names: string[] /* nameClash: used by two data files */ }
  | { ok: false; reason: 'failed'; error: string /* a bc: message */; table?: string; field?: string; left?: string[]; unknown?: true /* the COMMIT's outcome */; closed?: true; backupPath?: string;
    /** several data files (C8): the tables of the files before the failed one, migrated and linked */ migrated?: string[] };
