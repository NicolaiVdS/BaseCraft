// Ligne en cours de saisie, enregistrée en entier quand on la quitte (comme Access). Une seule ligne à la fois.
import type { RowRef, RowWriteResult } from '../../shared/api';
import type { CellInput, SqlValue } from '../../shared/coerce';

export type CommitOutcome =
  | { status: 'none' }
  | { status: 'saved'; rowid: RowRef; values: SqlValue[]; gone?: true }
  | { status: 'failed'; errors: Extract<RowWriteResult, { errors: unknown }>['errors'] }
  | { status: 'conflict'; conflict: 'changed'; current: SqlValue[]; rowid?: RowRef /* the current row's reference (C4 R8) */ }
  | { status: 'conflict'; conflict: 'deleted' };   // C3 R8
type Pending = { rowIndex: number; rowid: RowRef | null; changes: Record<string, CellInput>; looked: Record<string, SqlValue> /* AutoLookup (B4 R4): shown, never written */
  /** C3 R8: the row's values at its first edit (null: a new row), what its save expects to find; after a save that leaves typed
   *  changes pending, the saved row's values. */
  original: SqlValue[] | null
  /** C4 I1: the last save lost its connection (unsureSave): it may have committed, so it is never sent again by itself. */
  unsure?: unknown };

/** A save whose connection to the server was lost on the way (C4 I1, bc:serverError|connection|…): it may have committed. */
export const unsureSave = (e: unknown): boolean => /\bbc:serverError\|connection\|/.test(e instanceof Error ? e.message : String(e));

export class RowBuffer {
  private row: Pending | null = null;
  private inflight: Promise<CommitOutcome> | null = null;
  /** The pending row's AutoLookups (R4): reset with the row. */
  readonly lookups = new Lookups();

  constructor(private readonly save: (rowid: RowRef | null, changes: Record<string, CellInput>, original: SqlValue[] | null) => Promise<RowWriteResult>) {}

  /** Every unsaved change of the row, including those of a save in flight. */
  get pending(): Omit<Pending, 'looked' | 'original'> | null {
    return this.row && { rowIndex: this.row.rowIndex, rowid: this.row.rowid, changes: { ...this.row.changes } };
  }

  /** The pending row's looked-up values (lookedUp), shown where nothing was typed since. */
  get looked(): Record<string, SqlValue> {
    return { ...this.row?.looked };
  }

  /** `original`: the row's values as shown, kept from the first edit of the row (a refresh meanwhile changes nothing, R8). */
  edit(rowIndex: number, rowid: RowRef | null, field: string, input: CellInput, original: SqlValue[] | null = null): void {
    if (this.row && this.row.rowIndex !== rowIndex) throw new Error(`row ${this.row.rowIndex} is pending: leave it before editing row ${rowIndex}`);
    // No prototype: a field may be named __proto__, constructor… (copies made by spreading keep them as own keys).
    this.row ??= { rowIndex, rowid, changes: Object.create(null) as Record<string, CellInput>, looked: Object.create(null) as Record<string, SqlValue>, original };
    this.row.changes[field] = input;
  }

  /** Write Conflict › Save Record (R9): the next save expects `values` (the record as it is now: last writer wins), on the row's
   *  current reference `rowid` when the conflict gave one (C4 R8: a server row's version moved). */
  setOriginal(values: SqlValue[], rowid?: RowRef): void {
    if (!this.row) return;
    this.row.original = values;
    if (rowid !== undefined) this.row.rowid = rowid;
  }

  /** A parent's values found by AutoLookup for the pending row: shown, not pending; what was typed in those fields goes (R4),
   *  except an edit made after the lookup was asked (`sent`: the row's changes then; omitted: every edit goes). */
  lookedUp(rowIndex: number, values: Record<string, SqlValue>, sent?: Record<string, CellInput>): void {
    if (this.row?.rowIndex !== rowIndex) return;
    applyLookup(this.row.changes, this.row.looked, values, sent);
  }

  /** Saves the pending row when the selection goes to another row (null: nowhere). */
  leaveRow(nextRowIndex: number | null): Promise<CommitOutcome> {
    if (!this.row || nextRowIndex === this.row.rowIndex) return Promise.resolve({ status: 'none' });
    return this.commit();
  }

  /** One save at a time: a call made while a save is in flight gets that save's outcome (never a second insert). A row whose
   *  last save lost its connection rejects with that error again, nothing sent, unless `resend` (Save Record asked: C4 I1). */
  commit(resend = false): Promise<CommitOutcome> {
    if (this.inflight) return this.inflight;
    const row = this.row;
    if (!row) return Promise.resolve({ status: 'none' });
    if (row.unsure !== undefined && !resend) return Promise.reject(row.unsure);
    const sent = { ...row.changes };
    this.inflight = (async (): Promise<CommitOutcome> => {
      try {
        let r: RowWriteResult;
        try {
          r = await this.save(row.rowid, sent, row.original);
          row.unsure = undefined;
        } catch (e) {
          row.unsure = unsureSave(e) ? e : undefined;
          throw e;
        }
        if (!r.ok) {
          if ('errors' in r) return { status: 'failed', errors: r.errors };
          if (r.conflict === 'deleted') return { status: 'conflict', conflict: 'deleted' };
          return { status: 'conflict', conflict: 'changed', current: r.current, ...(r.rowid !== undefined && { rowid: r.rowid }) };
        }
        if (this.row === row && r.gone) this.row = null;   // the record is gone (a data macro deleted it): nothing pending is left on it
        else if (this.row === row) {
          // Changes typed during the save stay pending, against the row that now exists.
          for (const k of Object.keys(sent)) if (Object.is(row.changes[k], sent[k])) delete row.changes[k];
          row.rowid = r.rowid;
          row.original = r.values;
          if (!Object.keys(row.changes).length) this.row = null;
        }
        return { status: 'saved', rowid: r.rowid, values: r.values, ...(r.gone && { gone: true as const }) };
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /** Undo of one field of the record being edited (Ctrl+Z): its change goes; the record goes with its last one. */
  undoField(field: string): void {
    if (!this.row || this.inflight) return;
    delete this.row.changes[field];
    if (!Object.keys(this.row.changes).length) this.discard();
  }

  discard(): void {
    this.row = null;
    this.lookups.reset();
  }
}

/** AutoLookup's answer applied to a pending record (R4), the datasheet's and the form's: `values` go to `looked`, and the
 *  edits of those fields go from `changes`, except one made after the lookup was asked (`sent`: the changes then). */
export function applyLookup(changes: Record<string, CellInput>, looked: Record<string, SqlValue>, values: Record<string, SqlValue>,
  sent?: Record<string, CellInput>): void {
  for (const [k, v] of Object.entries(values)) {
    if (!sent || (Object.hasOwn(sent, k) && Object.is(sent[k], changes[k]))) delete changes[k];
    looked[k] = v;
  }
}

/** The AutoLookups of a pending record (R4), the datasheet's and the form's: one slot per link set (lookupFor's `links`), so
 *  a lookup makes only an earlier one of the same links stale, and a failure stands until those links are looked up again. */
export class Lookups {
  private latest = new Map<string, number>();
  private failed = new Map<string, unknown>();
  private inflight = new Set<Promise<void>>();
  private n = 0;

  /** Changes with every lookup asked and every reset: the same value later means none since. */
  get asked(): number { return this.n; }

  /** A failure still standing: a save refuses with it (the parent is unknown, a 'one' edit could go to the new one). */
  get failure(): { e: unknown } | null {
    for (const e of this.failed.values()) return { e };
    return null;
  }

  /** `answered` gets the answer unless a later lookup of the same links, or a reset, came since. */
  ask<T>(links: readonly string[], lookup: Promise<T>, answered: (got: T) => void): void {
    const key = links.join('\u0000'), seq = ++this.n;
    this.latest.set(key, seq);
    const p: Promise<void> = lookup.then(
      (got) => { if (this.latest.get(key) === seq) { this.failed.delete(key); answered(got); } },
      (e: unknown) => { if (this.latest.get(key) === seq) this.failed.set(key, e); },
    ).finally(() => { this.inflight.delete(p); });
    this.inflight.add(p);
  }

  /** A lookup is in flight (test it first: awaiting `settled` always yields, even with none). */
  get busy(): boolean { return this.inflight.size > 0; }

  /** Once no lookup is in flight (one asked meanwhile too): a save waits for the parents' values first. */
  async settled(): Promise<void> {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  /** Another record, an undo: an answer in flight changes nothing, no failure stands. */
  reset(): void {
    this.n++;
    this.latest.clear();
    this.failed.clear();
  }
}
