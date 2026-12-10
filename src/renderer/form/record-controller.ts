// Enregistrements d'un formulaire en mode Formulaire (module pur) : lecture par pages de la source, enregistrement courant,
// nouvel enregistrement, écritures par rows.* sur une table, par sources.save sur une requête (contrat A3/A4/A5, section 1.2 ;
// B4 : une requête multitable, recherche automatique du côté un).
// Les trois vues (formulaire unique, continu, feuille de données) partagent ce contrôleur.
import type { DeleteResult, FieldFilter, QueryRef, RowPage, RowRef, RowWriteResult } from '../../shared/api';
import type { CellInput, FieldErrorCode, SqlValue } from '../../shared/coerce';
import { defaultProps, sameName } from '../../shared/field-types';
import { keylessRow, lookupFor, writableColumn, type RecordSourceRef, type SortSpec, type SourceField, type SourceInfo, type SourcePage, type SourcePageRequest,
  type SourceSaveRequest, type SourceSaveResult } from '../../shared/record-source';
import { applyLookup, Lookups, unsureSave } from '../datasheet/row-buffer';
import { selectionCriteria } from '../datasheet/filter-model';
import { PageCache } from '../datasheet/page-cache';
import type { ConflictChoice } from '../shell/WriteConflictDialog';
import type { OpenArgs } from '../state/app-state';
import { parseOrderBy } from './form-props';
import { MultiStore } from './multi-store';
import { valueChanges, type MultiValues } from '../../shared/multi-values';

/** The most rows (and rowids) a by-key read asks for at once; the main side refuses more. */
export const BY_KEY_PAGE = 500;
export interface FormDataApi {
  describe(ref: RecordSourceRef): Promise<SourceInfo>;
  page(ref: RecordSourceRef, req: SourcePageRequest): Promise<SourcePage>;
  insert(table: string, values: Record<string, CellInput>): Promise<RowWriteResult>;
  /** expected (C3 R8): the record as read when editing began, by field name; changed since: a conflict, nothing written. */
  update(table: string, rowid: RowRef, changes: Record<string, CellInput>, expected?: Record<string, SqlValue>): Promise<RowWriteResult>;
  delete(table: string, rowids: RowRef[]): Promise<DeleteResult>;
  save(ref: QueryRef, req: SourceSaveRequest): Promise<SourceSaveResult>;   // query and sql sources; tables keep insert/update
  autoLookup(ref: QueryRef, values: Record<string, CellInput>): Promise<Record<string, SqlValue>>;
}
/** The form's record events (Access's order and refusals); the view runs their macros. */
export interface RecordEvents {
  beforeInsert?(): Promise<boolean>;   // false: cancelled, the new record's entry is undone (R17); the form's On Dirty comes with it
  dirty?(): Promise<boolean>;          // On Dirty, the first change of a record that has no Before Insert to run; false: cancelled, the change is undone
  beforeUpdate?(): Promise<boolean>;   // false: the save is refused, the record stays current and dirty (R8)
  afterUpdate?(): Promise<void>;
  afterInsert?(): Promise<void>;
  current?(): void;                    // another record is current: after open, every move, new record, requery, delete
}
export interface FormRecordOptions {
  ref: RecordSourceRef | null;   // null = formulaire indépendant : aucun enregistrement, aucune barre de navigation
  locale: string; readOnly: boolean;
  allowAdditions: boolean; allowEdits: boolean; allowDeletions: boolean;
  link?: { childFields: string[]; values: SqlValue[] | null; master?: { isNew: boolean; form: string } };   // null = maître vide : aucun enregistrement, pas d'ajout
  newRecordValues?: () => Promise<Record<string, CellInput>>;    // valeurs par défaut des contrôles (tâche 7)
  params?: Record<string, CellInput>;                            // valeurs des paramètres de la source, envoyées avec chaque page
  /** Asks the values of a source's parameters (open's, and Python's Record Source); null: declined. */
  ask?: (p: SourceInfo['parameters']) => Promise<Record<string, CellInput> | null>;
  where?: string;                                                // Where Condition de l'ouverture (R8), envoyée avec chaque page
  orderBy?: string;                                              // the form's Order By: the sort its records open with
  dataEntry?: boolean;                                           // the form's Data Entry: opens on a new record, no existing record shown (only those added since, until a Requery or Remove Sort)
  dataMode?: OpenArgs['dataMode'];                               // R9 : 'add' ouvre sur le nouvel enregistrement, 'readOnly' en lecture seule
  now?: () => Date;
  events?: RecordEvents;
  /** C3 R9: the record changed since editing began (Write Conflict). `save`: written again over the current values; `copy`
   *  (the view put the edited record on the clipboard) and `drop`: the changes go, the record shows `current`. Without it: drop.
   *  A rejection leaves the record dirty, as a failed write. */
  onConflict?(c: { current: SqlValue[] }): Promise<ConflictChoice>;
  /** C3 R9: the record was deleted by another user: the view says so, then the changes go and the records are read again. */
  onDeleted?(): Promise<void>;
}
export interface RecordsRequest { ref: RecordSourceRef; sort: SortSpec[]; filter: FieldFilter[]; where?: string; params?: Record<string, CellInput>;
  local?: { rows: SqlValue[][]; rowids: RowRef[] } /* Data Entry: the records of the session, the source is not read */ }
export type RecordError = { field: string; code: FieldErrorCode | 'controlValidation' | 'noMaster'; message?: string; table?: string };
export interface RecordSnapshot {
  status: 'loading' | 'ready' | 'error'; error?: unknown;        // rejet de describe/page (la vue l'affiche avec errorMessage)
  info: SourceInfo | null; total: number;
  index: number;                 // 0..total-1 ; total = nouvel enregistrement
  isNew: boolean; values: SqlValue[]; pending: Record<string, CellInput>; dirty: boolean;
  rowid: RowRef;                 // the current record's key-table row (NaN: new, or none): the Attachment control's

  errors: RecordError[]; editable: boolean; canAdd: boolean; canDelete: boolean;
  busy: boolean;                 // un déplacement ou une suppression en cours : rien n'est modifiable entre-temps
  writeError?: unknown;          // dernier rejet de insert/update/delete (la vue l'affiche avec useErrorDialog)
  refused: boolean;              // une écriture rejetée bc:readOnly (verrou perdu) : plus aucune écriture, comme `refused` de DatasheetView
  saves: number;                 // écritures réussies du formulaire lui-même (ses listes sont relues après chacune)
  sort: SortSpec[]; filter: FieldFilter[];
  refusedByEvent: boolean;       // the last save was refused by BeforeUpdate (R8): cleared by an edit, an undo or a save
  appliedFilter: string | null;  // ApplyFilter's Where Condition (R14), ANDed with the opening's
  /** The current record's values of each multivalued control (setMulti), by control name: `held` as read (null: still being read), `pending` as ticked and not saved yet. */
  multi: Record<string, { held: SqlValue[] | null; pending?: SqlValue[] }>;
}

type Row = RowPage['rows'][number];

/** The child fields' criteria for a subform: each equal to the master's value (Access's Link Child/Master Fields). */
export function linkFilter(childFields: SourceField[], values: SqlValue[]): FieldFilter[] {
  return childFields.map((f, i) => ({ field: f.name, criteria: selectionCriteria('equals', f, values[i] ?? null) }));
}

/** A field the form can write (B4 R2): a field of the key table or of a 'one' table, not a join field nor a computed column. */
export function writableField(f: SourceField, info: SourceInfo): boolean {
  return writableColumn(info, f.name);
}

/** The Where Conditions sent with each page: both, ANDed in canonical text. */
const andWhere = (a: string | undefined, b: string | null): string | undefined => (a && b ? `(${a}) And (${b})` : a || b || undefined);

/** A typed value that leaves the stored one as it is (blank on null, Yes/No on a number, a number typed as text). */
const same = (a: CellInput, b: SqlValue): boolean =>
  b === null ? a === null || a === '' : typeof a === 'boolean' ? (b !== 0) === a : a !== null && String(a) === String(b);

export class FormRecords {
  private info: SourceInfo | null = null;
  private status: RecordSnapshot['status'] = 'loading';
  private error: unknown;
  private cache: PageCache | null = null;
  private total = 0;
  private counted = false;                // total known: the first page of the current cache has come back
  private pageError: unknown;
  private waiters: { ok: () => void; ko: (e: unknown) => void }[] = [];
  private index = 0;
  private entry = false;                 // Data Entry in force: the pages come from `session`, not from the source
  private session: (Row & { link: string })[] = [];   // the records saved while Data Entry is in force (Access: the only ones reachable), each with the master values it was saved under
  private isNew = false;
  private rowid: RowRef = NaN;
  private values: SqlValue[] = [];
  private original: SqlValue[] | null = null;   // C3 R8: `values` at the record's first edit (then the saved values), what an update expects
  private looked = Object.create(null) as Record<string, SqlValue>;   // AutoLookup's values (R4): shown over `values`, never written
  private shown: SqlValue[] | null = null;  // `values` with `looked` over them (null: none), one array until either changes
  private reloads = 0;   // reloads placing the record again (counted in `moving` too)
  private kept: { total: number; n: number } | null = null;   // the count as it was, shown while reloads read it again
  private reloading: Promise<boolean> | null = null;   // the last of them: a move asked meanwhile waits for the count it reads
  private readonly lookups = new Lookups();   // AutoLookups by link: a save waits for them, a failure stops it
  private pending = Object.create(null) as Record<string, CellInput>; // no prototype: a field may be named __proto__
  private errors: RecordError[] = [];
  private controlErrors: RecordError[] = [];
  private writeError: unknown;
  private refused = false;
  private moved: { from: number; to: number } | null = null;   // the current record went from `from` to `to` by a key change; until the next move
  private sort: SortSpec[] = [];
  private filter: FieldFilter[] = [];
  private applied: string | null = null;
  private refusedByEvent = false;
  private inserting: Promise<void> | null = null;   // BeforeInsert under way: a save waits for it
  private beforeDepth = 0;                // BeforeInsert / BeforeUpdate being awaited: a save, move or delete then would deadlock
  private multiSpecs: Record<string, MultiValues> = {};   // by control name (setMulti)
  private multiDefaults: Record<string, SqlValue[]> = {};   // what a new record starts with, by control name: the default of the value field
  private multiStore: MultiStore | null = null;
  private multiHeld = new Map<string, SqlValue[]>();   // `${control}|${key}` -> the values read (a record with none: [])
  private multiAsked = new Set<string>();
  private multiPending = new Map<string, SqlValue[]>();   // by control: the current record's ticked values, not saved yet
  private saved: { isNew: boolean; rec: number } | null = null;   // the write just done: its After events, once `saving` is cleared
  private link: FormRecordOptions['link'];
  private ref: RecordSourceRef | null;   // the source: the definition's, until Python sets Record Source
  private params: FormRecordOptions['params'];
  private declined = false;               // the source's parameters were not given: no rows, no additions
  private hooks: (() => Promise<boolean>)[] = [];
  private listeners = new Set<() => void>();
  private snap: RecordSnapshot | null = null;
  private saving: Promise<boolean> | null = null;
  /** C4 I1: the current record's last save lost its connection (it may have committed): sent again only by Save Record. */
  private unsure: { e: unknown; rec: number } | null = null;
  private writes = 0;                     // inserts and deletes done: a page counted before one has an old total
  private moving = 0;                     // moves under way (place, delete): edits are refused meanwhile
  private nav = 0;                        // the latest move: an earlier one that ends after it changes nothing
  private record = 0;                     // changes each time another record becomes current (a failed move leaves it)
  private saves = 0;
  private ahead: { keys: string; claimed: boolean } | null = null;   // the user move asked for or under way: keys typed meanwhile
  private aheadDone: ((r: { text: string; applied: boolean }) => void) | null = null;

  constructor(private readonly api: FormDataApi, private readonly opts: FormRecordOptions) {
    this.link = opts.link;
    this.entry = opts.dataEntry === true;
    this.params = opts.params;
    this.ref = opts.ref;
  }

  /** `ask`: the source's parameters, asked once before the first page when it has some and no `params` were given. False:
   *  declined (null), the records stay empty with no additions (the view closes, or a subform shows an empty frame). */
  async open(ask?: (p: SourceInfo['parameters']) => Promise<Record<string, CellInput> | null>): Promise<boolean> {
    const ref = this.ref;
    if (!ref) { this.status = 'ready'; this.emit(); return true; }
    try { this.info = await this.api.describe(ref); } catch (e) { this.status = 'error'; this.error = e; this.emit(); return true; }
    if (!this.params && ask && this.info.parameters.length) {
      const values = await ask(this.info.parameters);
      if (values) this.params = values; else this.declined = true;
    }
    if (this.opts.orderBy && !this.entry) try { this.sort = parseOrderBy(this.opts.orderBy, this.info); } catch { /* a field the source does not have: unsorted */ }
    this.rebuild(true);
    await this.place(0);
    if (this.opts.dataMode === 'add' && !this.entry && !this.declined) { await this.last(); await this.newRecord(); }
    return !this.declined;
  }

  /** A subform's link values, by source field: what its new record shows at once (Access), written on insert. */
  get linkDefaults(): Record<string, SqlValue> {
    const l = this.link;
    return l?.values ? Object.fromEntries(l.childFields.map((n, i) => [this.field(n)?.name ?? n, l.values![i] ?? null])) : {};
  }

  /** The parameter values the pages are read with (a filter checked against the source needs them too). */
  get sourceParams(): Record<string, CellInput> | undefined { return this.params; }

  get snapshot(): RecordSnapshot {
    return (this.snap ??= {
      status: this.status, error: this.error, info: this.info, total: this.kept?.total ?? this.total, index: this.index, isNew: this.isNew,
      rowid: this.isNew ? NaN : this.rowid, values: this.shown ?? this.values, pending: { ...this.pending }, dirty: this.dirty, errors: [...this.errors, ...this.controlErrors],
      editable: this.editable, busy: this.moving > this.reloads, canAdd: this.canAdd, canDelete: this.canDelete, writeError: this.writeError, refused: this.refused, saves: this.saves,
      sort: this.sort, filter: this.filter, refusedByEvent: this.refusedByEvent, appliedFilter: this.applied, multi: this.multiSnapshot(),
    });
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  row(index: number): SqlValue[] | undefined {
    return this.cache?.get(index)?.values;
  }

  /** False when refused, with no effect; also while busy (the entry would go to the record being left). The first change of
   *  the new record raises BeforeInsert (R17), the first change of any record On Dirty, unless `silent` (a macro's SetValue, R18;
   *  measured in Access: a value set by code raises no On Dirty). */
  edit(field: string, input: CellInput, opts?: { silent?: boolean }): boolean {
    const f = this.field(field);
    if (!f || !this.info || !this.editable || f.type === 'autoNumber' || !writableField(f, this.info)) return false;
    const first = !this.dirty && !opts?.silent && this.firstChange();
    if (!Object.keys(this.pending).length && !this.multiPending.size) this.original = this.values;
    if (this.reloads) this.nav++;   // the rows being read again in the background: this record stays as it is, its entry kept
    this.pending[f.name] = input;
    this.refusedByEvent = false;
    this.emit();
    this.lookUp(f.name);
    this.raiseFirst(first);
    return true;
  }

  /** Why `edit` refuses a field (for the sentence a script gets): unknown, autoNumber, calculated (a query's computed column), readOnly (the records, the form or the database cannot be written), busy. */
  editRefusal(field: string): 'unknown' | 'autoNumber' | 'calculated' | 'readOnly' | 'busy' {
    const f = this.field(field);
    if (!f || !this.info) return 'unknown';
    if (f.type === 'autoNumber') return 'autoNumber';
    if (!writableField(f, this.info) && this.info.updatable) return 'calculated';
    return this.editable ? 'busy' : 'readOnly';
  }

  /** The event the record's first change raises (Before Insert on a new record, else On Dirty), if the form has one. */
  private firstChange(): (() => Promise<boolean>) | undefined {
    const ev = this.opts.events;
    return (this.isNew && ev?.beforeInsert) || ev?.dirty || undefined;
  }
  private raiseFirst(first: (() => Promise<boolean>) | undefined | false): void {
    if (!first) return;
    const rec = this.record;
    const run: Promise<void> = this.beforeEvent(first).then((ok) => { if (!ok && rec === this.record) this.undoRecord(); })
      .finally(() => { if (this.inserting === run) this.inserting = null; });
    this.inserting = run;
  }

  // ---- multiple values: a combo box with check boxes, whose values live in a table of their own (multi-store.ts) ----

  /** The multivalued controls of the form, by name; their values are read for the records shown. */
  setMulti(specs: Record<string, MultiValues>): void {
    if (JSON.stringify(specs) === JSON.stringify(this.multiSpecs)) return;
    this.multiSpecs = specs;
    this.multiStore = Object.keys(specs).length ? new MultiStore(this.api) : null;
    this.multiHeld.clear(); this.multiAsked.clear(); this.multiPending.clear();
    this.multiDefaults = {};
    const store = this.multiStore;
    if (store) for (const [control, spec] of Object.entries(specs)) void store.defaults(spec, this.opts.locale).then((d) => { if (this.multiStore === store && d.length) { this.multiDefaults[control] = d; this.emit(); } });
    this.emit();
    if (this.info && this.status === 'ready') this.readMulti([this.shown ?? this.values, ...Array.from({ length: Math.min(this.total, 200) }, (_, i) => this.row(i)).filter((r): r is SqlValue[] => !!r)], true);   // the rows already read; later pages bring their own
  }

  /** The key of a row of the source for a control, null when it has none (a new record, an empty part). */
  private multiKey(spec: MultiValues, row: readonly SqlValue[] | undefined): SqlValue[] | null {
    if (!row) return null;
    const key = spec.keys.map((k) => row[this.fieldIndex(k.parent)] ?? null);
    return key.length > 0 && key.every((v) => v !== null && v !== '') ? key : null;
  }
  private multiSlot = (control: string, key: readonly SqlValue[]): string => `${control}|${MultiStore.key(key)}`;

  /** The values held for a row of the source (undefined: not read yet; [] for a row without key). */
  multiOf(control: string, row: readonly SqlValue[]): SqlValue[] | undefined {
    const spec = this.multiSpecs[control];
    if (!spec) return undefined;
    const key = this.multiKey(spec, row);
    return key === null ? [] : this.multiHeld.get(this.multiSlot(control, key));
  }

  /** Reads the values of these rows, in one call per control. `again`: also the ones already read. A failure leaves them unread (the control shows nothing). */
  private readMulti(rows: readonly (readonly SqlValue[])[], again = false): void {
    const store = this.multiStore;
    if (!store) return;
    for (const [control, spec] of Object.entries(this.multiSpecs)) {
      const keys = new Map<string, SqlValue[]>();
      for (const row of rows) {
        const k = this.multiKey(spec, row);
        const slot = k && this.multiSlot(control, k);
        if (k && slot && (again || !this.multiHeld.has(slot)) && !this.multiAsked.has(slot)) { keys.set(slot, k); this.multiAsked.add(slot); }
      }
      if (!keys.size) continue;
      const epoch = this.multiHeld;
      void store.read(spec, [...keys.values()]).then((got) => {
        if (epoch !== this.multiHeld) return;   // read again since (a requery): these are old
        for (const [slot, k] of keys) this.multiHeld.set(slot, got.get(MultiStore.key(k)) ?? []);
        this.emit();
      }, () => undefined).finally(() => { for (const slot of keys.keys()) this.multiAsked.delete(slot); });
    }
  }

  private multiSnapshot(): RecordSnapshot['multi'] {
    const out: RecordSnapshot['multi'] = {};
    const row = this.shown ?? this.values;
    for (const [control, spec] of Object.entries(this.multiSpecs)) {
      const k = this.isNew ? null : this.multiKey(spec, row);
      const held = k === null ? (this.isNew ? this.multiDefaults[control] ?? [] : []) : this.multiHeld.get(this.multiSlot(control, k)) ?? null;
      const pending = this.multiPending.get(control);
      out[control] = { held, ...(pending ? { pending } : {}) };
    }
    return out;
  }

  /** The values ticked in a control, as an edit of the current record (as `edit`: refused when it cannot be edited, raises Before Insert / On Dirty first). */
  editMulti(control: string, values: SqlValue[], opts?: { silent?: boolean }): boolean {
    if (!this.info || !this.editable || !this.multiSpecs[control]) return false;
    const first = !this.dirty && !opts?.silent && this.firstChange();
    if (!Object.keys(this.pending).length && !this.multiPending.size) this.original = this.values;
    if (this.reloads) this.nav++;
    this.multiPending.set(control, values);
    this.refusedByEvent = false;
    this.emit();
    this.raiseFirst(first);
    return true;
  }

  /** The values ticked in a control given up (its Before Update cancelled): back to what they were. */
  undoMulti(control: string, was?: SqlValue[]): void {
    if (was === undefined) this.multiPending.delete(control); else this.multiPending.set(control, was);
    this.emit();
  }

  /** What the record's values changed to differs from what was read. */
  private get multiDirty(): boolean {
    const snap = this.multiSnapshot();
    return [...this.multiPending].some(([c, v]) => { const h = snap[c]?.held; const { add, remove } = valueChanges(h ?? [], v); return add.length > 0 || remove.length > 0; });
  }

  /** Writes the values ticked, after the record is saved (its key is then known). false: one was refused or could not be written; the rest stays pending. */
  private async commitMulti(rec: number, sent: Map<string, SqlValue[]>, row: readonly SqlValue[]): Promise<boolean> {
    const store = this.multiStore;
    if (!store) return true;
    let ok = true;
    for (const [control, want] of sent) {
      const spec = this.multiSpecs[control];
      if (!spec) continue;
      const key = this.multiKey(spec, row);
      if (key === null) { this.rejected(new Error('bc:multiNoKey')); ok = false; continue; }
      const slot = this.multiSlot(control, key);
      const before = this.multiHeld.get(slot) ?? (await store.read(spec, [key]).catch(() => new Map<string, SqlValue[]>())).get(MultiStore.key(key)) ?? [];
      const change = valueChanges(before, want);
      let res;
      try { res = change.add.length || change.remove.length ? await store.write(spec, key, change) : { ok: true as const, values: before }; } catch (e) { await this.rereadMulti(spec, key, slot); this.rejected(e); ok = false; continue; }
      if (!res.ok) { await this.rereadMulti(spec, key, slot); this.errors = res.errors.map((e) => ({ field: e.field, code: e.code, ...(e.message !== undefined ? { message: e.message } : {}), table: e.table ?? spec.table })); ok = false; this.emit(); continue; }
      this.multiHeld.set(slot, res.values);
      if (rec === this.record && this.multiPending.get(control) === want) this.multiPending.delete(control);
    }
    this.emit();
    return ok;
  }

  /** After a refused write: the values the table really holds (the ones written before the refusal stay), so that what stays pending is only what is not written, and Escape shows what is stored. */
  private async rereadMulti(spec: MultiValues, key: readonly SqlValue[], slot: string): Promise<void> {
    const now = await this.multiStore?.read(spec, [key]).then((m) => m.get(MultiStore.key(key)), () => undefined);
    if (now) this.multiHeld.set(slot, now);
  }

  undoField(field: string): void {
    const name = this.field(field)?.name ?? field;
    delete this.pending[name];
    const other = (e: RecordError): boolean => !sameName(e.field, name);
    this.errors = this.errors.filter(other);
    this.controlErrors = this.controlErrors.filter(other);
    this.emit();
    this.lookUp(name); // a link given back: its parent shown again (R4)
  }

  undoRecord(): void {
    this.unsure = null;
    this.multiPending.clear();
    this.pending = Object.create(null) as Record<string, CellInput>;
    this.unlook();
    this.refusedByEvent = false;
    this.errors = [];
    this.controlErrors = [];
    this.emit();
  }

  /** A move asked while the rows are read again waits for their count, busy meanwhile (the view's buttons wait with it). */
  private async reloaded(): Promise<void> {
    if (!this.reloading) return;
    this.begin();
    this.emit();   // begin tells only the first of the moves: the reload is one already, and it is not busy
    try { await this.reloading; } finally { this.end(); }
  }

  async goTo(index: number): Promise<boolean> {
    if (this.reloading) await this.reloaded();   // no extra turn without one: type-ahead takes the keys at once
    if (!this.info || index < 0 || index > (this.canAdd ? this.total : this.total - 1)) return false;
    return this.userMove(index);
  }
  first(): Promise<boolean> { return this.goTo(0); }
  previous(): Promise<boolean> { return this.goTo(this.hop(-1)); }
  next(): Promise<boolean> { return this.goTo(this.hop(1)); }
  /** The index `d` records away. Right after a key (rowid) change moved the current record from `from` to `to`, it is the record that
   *  was `d` away in the order the form had (Access keeps it until Requery), now shifted by one if the moved record passed it. */
  private hop(d: number): number {
    const m = this.moved;
    if (!m || m.to !== this.index || this.isNew) return this.index + d;
    const k = m.from + d;
    return k === m.from ? m.to : m.from < k && k <= m.to ? k - 1 : m.to <= k && k < m.from ? k + 1 : k;
  }
  /** Where the record just saved with a new key (rowid) is in the order now: the count of the smaller keys. Only in the source's own
   *  order (no sort, filter or Data Entry), where the key decides it; null elsewhere (the form stays on its index). */
  private async newPlace(was: SqlValue[] | null, back: SqlValue[], oldId: RowRef, newId: RowRef): Promise<number | null> {
    const ref = this.ref, info = this.info;
    if (!ref || !info || !was || typeof oldId !== 'number' || typeof newId !== 'number' || oldId === newId) return null;
    if (this.sort.length || this.filter.length || this.applied || this.opts.where !== undefined || this.entry) return null;
    const k = info.fields.findIndex((_f, i) => was[i] === oldId && back[i] === newId);   // the key: the field that went from the old number to the new one
    if (k < 0) return null;
    const link = this.linked();
    if (link.some((x) => sameName(x.field, info.fields[k]!.name))) return null;
    try {
      return (await this.api.page(ref, { offset: 0, limit: 0, filter: [...link, { field: info.fields[k]!.name, criteria: `<${newId}` }], ...(this.params && { params: this.params }) })).total;
    } catch { return null; }
  }
  async last(): Promise<boolean> {
    if (this.reloading) await this.reloaded();
    return !!this.info && (this.total > 0 || (this.isNew && this.dirty)) && this.userMove('last');
  }

  async newRecord(): Promise<boolean> {
    if (this.reloading) await this.reloaded();   // no extra turn without one: type-ahead takes the keys at once
    if (!this.canAdd) return false;
    return this.userMove('new');
  }

  /** Type-ahead (Access): while a move the user asked for (navigation, new record) is under way, the keys typed are kept here
   *  (at most 64 characters), then handed over when it ends: `applied` when the record it was going to is current, else dropped.
   *  False: no such move, the key is not taken. */
  typeAhead(text: string): boolean {
    if (!this.ahead) return false;
    this.ahead.keys = (this.ahead.keys + text).slice(0, 64);
    return true;
  }
  /** Enter, Tab, Escape, a click or another focus: the keys kept so far are dropped and no more are taken for this move. */
  cancelTypeAhead(): void {
    const a = this.ahead;
    this.ahead = null;
    if (a?.keys) this.aheadDone?.({ text: a.keys, applied: false });
  }
  /** A move the user asked for is requested or under way (a click made now waits for it: typing-gate.ts). */
  get movePending(): boolean { return this.ahead !== null || this.moving > this.reloads || this.saving !== null; }
  /** The user asked for a move (the view says so at once, before its own checks): keys typed from now on are kept for it. */
  expectMove(): void { this.ahead ??= { keys: '', claimed: false }; }
  /** The move asked for did not begin (refused before it): its keys are dropped. */
  endExpected(): void { if (this.ahead && !this.ahead.claimed) this.cancelTypeAhead(); }
  setTypeAheadHandler(cb: ((r: { text: string; applied: boolean }) => void) | null): void { this.aheadDone = cb; }

  /** `want`: the index; 'new' and 'last' are counted once the record being left is saved (a new one adds one to the records). */
  private async userMove(want: number | 'new' | 'last'): Promise<boolean> {
    const at = (): number => (want === 'new' ? this.total : want === 'last' ? this.total - 1 : want);
    let i = at();
    if (this.ahead?.claimed) this.cancelTypeAhead();   // an earlier move overtaken: its keys are dropped
    const ahead = (this.ahead ??= { keys: '', claimed: true });
    ahead.claimed = true;
    let placed: { ok: boolean; tok: number } | null = null;
    try {
      if (await this.leave()) { i = at(); placed = await this.placeAt(i); }
      return placed?.ok ?? false;
    } finally {
      if (this.ahead === ahead) {
        this.ahead = null;
        const reached = !!placed?.ok && this.nav === placed.tok && (i < this.total ? this.index === i : this.isNew);
        if (ahead.keys) this.aheadDone?.({ text: ahead.keys, applied: reached });
      }
    }
  }

  /** One save at a time: a call made while one is in flight gets its outcome (never a second insert). After Update and After
   *  Insert run once that save is over (their macros may requery, move or delete), for the caller that started it.
   *  Rejects bc:saveDuringEvent from inside BeforeInsert / BeforeUpdate (that save waits for the event: a deadlock). A record
   *  whose save lost its connection (C4 I1) is sent again only with `resend` (Save Record asked): otherwise false, its error
   *  shown again (a move, a requery, closing). */
  save(resend = false): Promise<boolean> {
    if (this.beforeDepth) return Promise.reject(new Error('bc:saveDuringEvent'));
    if (this.saving) return this.saving;
    const u = this.unsure;
    if (u && u.rec === this.record && !resend && this.dirty) {
      this.rejected(u.e instanceof Error ? new Error(u.e.message, { cause: u.e }) : u.e);
      return Promise.resolve(false);
    }
    const run = this.write().finally(() => { this.saving = null; });
    this.saving = run;
    const ev = this.opts.events;
    if (!ev?.afterUpdate && !ev?.afterInsert) return run;   // no After event: no extra step (A4's timing)
    return run.then(async (ok) => {
      const s = this.saved;
      this.saved = null;
      if (s && s.rec === this.record) await this.after(s.isNew);   // not for a record no longer current
      return ok;
    });
  }

  /** True while BeforeInsert or BeforeUpdate is awaited: save, moves, requery and delete reject bc:saveDuringEvent meanwhile. */
  get inBeforeEvent(): boolean { return this.beforeDepth > 0; }

  /** Which record is current: another value each time another record becomes current (a delete asked for one passes it). */
  get currentRecord(): number { return this.record; }

  /** `rec` (currentRecord when the delete was asked for): nothing is deleted once another record is current, or while a move is under way. */
  async deleteCurrent(rec?: number): Promise<DeleteResult | null> {
    this.notInBefore();
    if (this.saving) await this.saving; // the save in flight ends on the record it was made for
    if (rec !== undefined && (rec !== this.record || this.moving)) return null;
    if (this.isNew) { this.undoRecord(); return null; }
    const table = this.info?.keyTable;
    if (!table || !this.canDelete) return null;
    this.writeError = undefined;
    this.begin();
    try {
      let r: DeleteResult;
      try { r = await this.api.delete(table, [this.rowid]); } catch (e) { this.rejected(e); return null; }
      if (!r.ok) return r;
      this.total--;
      this.writes++;
      if (this.entry) this.session = this.session.filter((x) => !Object.is(x.rowid, this.rowid));
      this.invalidate();
      await this.place(Math.max(0, Math.min(this.index, this.total - 1))); // the next record, else the previous one, else the new record
      return r;
    } finally {
      this.end();
    }
  }

  /** Data Entry in force (the records shown are the ones saved since it was set). */
  get dataEntry(): boolean { return this.entry; }
  /** Data Entry on or off (Access: Remove Filter/Sort and the form's Data Entry property): saved first, then read again from the start. */
  setDataEntry(on: boolean): Promise<boolean> {
    return on === this.entry ? Promise.resolve(true) : this.reread(() => { this.entry = on; this.session = []; if (on) { this.sort = []; this.filter = []; this.applied = null; } }, true);
  }
  /** A record saved under Data Entry joins the session's, or is replaced in it. */
  private keep(rowid: RowRef, values: SqlValue[], was: RowRef = rowid): void {   // `was`: the number the record had before this save (a key that is the rowid moves it)
    if (!this.entry) return;
    const at = this.session.findIndex((x) => Object.is(x.rowid, was));
    if (at < 0) this.session.push({ rowid, values, link: this.linkKey() }); else this.session[at] = { ...this.session[at]!, rowid, values };
  }
  /** Data Entry, on a reload: the session's records as the source has them now (another user's edit shows, a delete drops the record).
   *  Read by key, a page of them at a time; a source that cannot say (a server's) is scanned from the start until every record is found. */
  private async refreshSession(): Promise<void> {
    const ref = this.ref;
    if (!this.entry || !ref || !this.session.length) return;
    const want = new Map(this.session.map((x) => [String(x.rowid), x]));
    const got = new Map<string, SqlValue[]>();
    const take = (p: SourcePage) => p.rowids.forEach((id, i) => { if (id !== null && want.has(String(id))) got.set(String(id), p.rows[i]!); });
    const params = this.params && { params: this.params };
    try {
      try {
        const keys = this.session.map((x) => x.rowid);
        for (let at = 0; at < keys.length; at += BY_KEY_PAGE) {
          const rowids = keys.slice(at, at + BY_KEY_PAGE);
          take(await this.api.page(ref, { offset: 0, limit: BY_KEY_PAGE, rowids, count: false, ...params }));
        }
      } catch (e) {   // only a source that cannot read by key (a server's, a join that fans out); any other failure is the reload's
        if (!(e instanceof Error && e.message.includes('bc:invalidArgument'))) throw e;
        // ponytail: a record is found again by its rowid alone; a rowid reused after its record was deleted (no AUTOINCREMENT) would show another record: check the primary key if it matters
        // ponytail: reads the source from the start until every record is found; a failed read keeps the records as they were
        got.clear();
        for (let offset = 0; got.size < want.size; offset += 1000) {
          const p = await this.api.page(ref, { offset, limit: 1000, ...params });
          take(p);
          if (p.rows.length < 1000) break;
        }
      }
    } catch { return; }
    this.session = this.session.filter((x) => got.has(String(x.rowid))).map((x) => ({ ...x, values: got.get(String(x.rowid))! }));
  }
  private linkKey(): string { return JSON.stringify(this.link?.values ?? null); }
  /** A subform's Data Entry records: the ones saved under the master record that is current now. */
  private mySession(): (Row & { link: string })[] { const k = this.linkKey(); return this.session.filter((x) => x.link === k); }

  /** Python's Record Source (Access re-queries): saved first, the source described again, sort and filters dropped, read from the start. */
  async setSource(ref: RecordSourceRef | null): Promise<boolean> {
    if (!(await this.leave())) return false;
    this.ref = ref;
    this.info = null; this.status = 'loading'; this.error = undefined;
    this.sort = []; this.filter = []; this.applied = null; this.params = undefined; this.declined = false;
    this.sourceListeners.forEach((l) => l());
    if (!ref) { this.link = undefined; this.rebuild(); this.status = 'ready'; this.emit(); return true; }
    try { this.info = await this.api.describe(ref); } catch (e) { this.status = 'error'; this.error = e; this.emit(); return false; }
    const names = this.info.fields.map((f) => f.name);
    if (this.link && !this.link.childFields.every((n) => names.some((x) => sameName(x, n)))) this.link = undefined;   // its child fields are not in the new source
    if (this.opts.ask && this.info.parameters.length) {   // as open(): the parameters are asked before the first page
      const values = await this.opts.ask(this.info.parameters);
      if (values) this.params = values; else this.declined = true;
    }
    this.rebuild(true);
    const placed = await this.place(0);
    return placed && !this.declined;
  }
  /** `cb` runs when Python replaces the source: what the view kept for the old one (its filter state) is dropped. */
  onSourceChange(cb: () => void): () => void { this.sourceListeners.add(cb); return () => { this.sourceListeners.delete(cb); }; }
  private readonly sourceListeners = new Set<() => void>();
  /** The source the records are read from now (the definition's until Python sets Record Source). */
  get source(): RecordSourceRef | null { return this.ref; }
  /** What a Python Recordset over these records reads: the source, and the sort, filters, Where Condition and parameters in force. */
  get request(): RecordsRequest | null {
    if (!this.ref) return null;
    const where = andWhere(this.opts.where, this.applied);
    const mine = this.entry ? this.mySession() : null;
    return { ref: this.ref, sort: this.sort, filter: [...this.filter, ...this.linked()], ...(where !== undefined && { where }), ...(this.params && { params: this.params }),
      ...(mine && { local: { rows: mine.map((x) => x.values), rowids: mine.map((x) => x.rowid) } }) };
  }
  // ponytail: a Data Entry form's records are the session's, in the order saved: no sort, filter or Where Condition applies (Remove Sort ends Data Entry)
  setSort(sort: SortSpec[]): Promise<boolean> { return this.entry ? Promise.resolve(true) : this.reread(() => { this.sort = sort; }); }
  /** `applied` given: ApplyFilter's Where Condition too (setAppliedFilter), in the same reading. */
  setFilter(filter: FieldFilter[], applied?: string | null): Promise<boolean> {
    if (this.entry) return Promise.resolve(true);
    return this.reread(() => { this.filter = filter; if (applied !== undefined) this.applied = applied || null; });
  }
  /** ApplyFilter (R14): a removable Where Condition ANDed with the opening's; null removes it. Saved first, then read from the start. */
  setAppliedFilter(where: string | null): Promise<boolean> { return this.entry ? Promise.resolve(true) : this.reread(() => { this.applied = where || null; }); }

  /** The index (in the form's order) of the first row passing `test`, read through the pages: after `from` going down, before
   *  it going up (none past either end), or from `from` itself wrapping around for 'all' (each row once). */
  async find(test: (row: SqlValue[], rowid: RowRef) => boolean | Promise<boolean>, o: { from: number; dir: 'up' | 'down' | 'all' }): Promise<number | null> {
    if (this.cache && !this.counted) await this.rowAt(0);
    const n = this.total;
    // ponytail: a linear scan (R13); a server-side locate when bases over 100,000 rows make it slow
    for (let k = 0; k < n; k++) {
      const i = o.dir === 'all' ? (((o.from + k) % n) + n) % n : o.dir === 'down' ? o.from + 1 + k : o.from - 1 - k;
      if (i < 0 || i >= n) return null;
      const row = await this.rowAt(i);
      if (!row) return null;
      if (await test(row.values, row.rowid)) return i;
    }
    return null;
  }
  /** The master's values: the pending record is saved first, under the values it was typed for; refused, they stay (and setLink
   *  is called again once it is saved or undone). */
  setLink(values: SqlValue[] | null, master?: { isNew: boolean; form: string }): Promise<boolean> {
    const was = this.link;
    const change = () => { this.link = { childFields: was?.childFields ?? [], values, ...(master ? { master } : {}) }; };
    // The master was new and is saved now (the focus entered the subform): its new row, typed or not, stays the current one, with the
    // keys typed meanwhile, and gets the link when it is saved. It is not a move: nothing is refused, saved first or left meanwhile.
    if (was?.values === null && was.master?.isNew && values !== null && this.isNew && !this.saving && !this.moving) return this.keepNewRow(change);
    return this.reread(change);
  }
  private async keepNewRow(change: () => void): Promise<boolean> {
    change();
    const free = this.keepTotal();
    this.rebuild();
    try { await this.rowAt(0); } catch { return false; } finally { free(); }   // the count (a failed page shows as the form's error)
    if (!this.dirty && this.total > 0) return this.place(0);   // rows of this master already there (a key typed by hand): shown, as a master's move
    this.index = this.total;
    this.emit();
    return true;
  }
  /** Saves first, then reads again from the start; `params`: new parameter values (kept from then on). */
  requery(params?: Record<string, CellInput>): Promise<boolean> {
    return this.reread(() => { if (params) { this.params = params; this.declined = false; } }, true);
  }

  /** The rows read again where the form stands (back on its tab): nothing is saved. A record being edited stays current as it
   *  is, its entry kept (never moved onto another row), and only the count follows; otherwise the same index is placed again,
   *  clamped to the last record (the new record stays the new record). */
  async reload(): Promise<boolean> {
    if (!this.info) return false;
    this.notInBefore();
    if (this.saving) await this.saving;
    if (this.dirty) {
      const free = this.keepTotal();
      this.rebuild();
      try { await this.rowAt(0); } catch { return false; } finally { free(); }   // the count (a failed page shows as the form's error)
      if (this.isNew) this.index = this.total;
      this.emit();
      return true;
    }
    // the same place may now be another record: the subforms are saved first, under the record they were typed for
    for (const h of [...this.hooks]) if (!(await h())) return false;
    // a move under way (the user's: it began while this waited for the save) or an entry begun meanwhile: not overtaken, not wiped
    // ponytail: that refresh is skipped, the next one (the refresh interval) reads the rows
    if (this.moving > this.reloads || this.dirty) return false;
    const at = this.isNew ? this.total : this.index;
    const isNew = this.isNew;
    const free = this.keepTotal();
    if (this.entry) await this.refreshSession();
    this.rebuild();
    // not a move: the record stays editable while the rows are read; an entry typed meanwhile drops the placing (edit)
    this.reloads++;
    const run = this.place(isNew ? Number.MAX_SAFE_INTEGER : at, !isNew).finally(() => { free(); this.reloads--; if (this.reloading === run) this.reloading = null; this.emit(); });
    this.reloading = run;
    return run;
  }

  /** The count stays as it was, for the view, while a reload reads the rows again: a count of 0 turned the navigation buttons
   *  off for that time (a click then was lost) and showed « of 0 ». Returns what ends it. */
  private keepTotal(): () => void {
    const k = (this.kept ??= { total: this.total, n: 0 });
    k.n++;
    return () => { if (--k.n === 0 && this.kept === k) this.kept = null; };
  }

  addLeaveHook(fn: () => Promise<boolean>): () => void {
    this.hooks.push(fn);
    return () => { this.hooks = this.hooks.filter((h) => h !== fn); };
  }

  /** The control errors the view set (its controls' own checks), apart from the write's. */
  getControlErrors(): RecordError[] { return this.controlErrors; }

  setControlErrors(errs: RecordError[]): void {
    this.controlErrors = errs;
    this.emit();
  }

  // ---- rights ----

  /** Recordset Type Snapshot set by code while the form runs: the records cannot be changed. */
  frozen = false;
  private get ro(): boolean { return this.opts.readOnly || this.frozen || this.opts.dataMode === 'readOnly' || this.refused; }
  /** A record that exists: not the new record, nor the blank of a source with no records and no additions. */
  private get onRow(): boolean { return !this.isNew && this.index < (this.kept?.total ?? this.total); }
  private get editable(): boolean {
    const i = this.info;
    return !!i && !this.ro && this.moving <= this.reloads && i.updatable && (this.isNew ? this.opts.allowAdditions : this.opts.allowEdits && this.onRow && !Number.isNaN(this.rowid));
  }
  private get canAdd(): boolean {
    return !!this.info && !this.ro && !this.declined && this.info.updatable && this.opts.allowAdditions && !(this.link?.values === null && !this.link.master?.isNew);   // a subform shows its new row under a NEW master not saved yet (Access): the master is saved when the focus enters; an insert before that refuses (noMaster)
  }
  private get canDelete(): boolean {
    return !!this.info && !this.ro && this.info.updatable && this.opts.allowDeletions && this.onRow && !Number.isNaN(this.rowid) && !keylessRow(this.rowid);
  }
  private get dirty(): boolean {
    return Object.entries(this.pending).some(([k, v]) => !same(v, this.values[this.fieldIndex(k)] ?? null)) || this.multiDirty;
  }

  // ---- internals ----

  private emit(): void {
    this.snap = null;
    this.listeners.forEach((cb) => cb());
  }

  private fieldIndex(name: string): number { return this.info?.fields.findIndex((f) => sameName(f.name, name)) ?? -1; }
  private field(name: string): SourceField | undefined { return this.info?.fields[this.fieldIndex(name)]; }

  /** Leave hooks (subforms), then the save of a modified record; false at the first failure, and the record stays current. */
  private async leave(): Promise<boolean> {
    this.notInBefore();
    if (this.saving) await this.saving; // even after Esc: it ends on the record it was made for
    for (const h of [...this.hooks]) if (!(await h())) return false;
    while (this.dirty) if (!(await this.save())) return false; // again for what was typed during the save
    return true;
  }

  private async reread(change: () => void, fresh = false): Promise<boolean> {
    if (!(await this.leave())) return false;
    change();
    this.rebuild(fresh);
    return this.place(0);
  }

  /** A new page cache for the current source, sort, filter and link (none for an empty master). */
  private rebuild(fresh = false): void {
    if (fresh) this.session = [];   // Access (measured): a Requery of a Data Entry form shows none of them again
    this.flush(); // waiters look again, at the new cache
    this.multiHeld = new Map();   // the values are read again with the rows
    this.multiAsked.clear();
    this.cache = null;
    this.pageError = undefined;
    this.total = 0;
    this.counted = false;
    const ref = this.ref;
    const info = this.info;
    if (!ref || !info) return;
    if (this.link?.values === null || this.declined) { this.counted = true; return; }
    const filter = [...this.filter, ...this.linked()];
    const sort = this.sort;
    const params = this.params;
    const where = andWhere(this.opts.where, this.applied);
    let first = fresh; // C6 R7: the first page of an open or a Requery runs a pass-through again
    const entry = this.entry;
    const cache: PageCache = new PageCache(async (offset, limit) => {
      const writes = this.writes;
      if (entry) {   // ponytail: the session's records in the order saved, whatever the sort and filter; the source is never read
        if (cache === this.cache && writes === this.writes) { this.total = this.mySession().length; this.counted = true; }
        return { rows: this.mySession().slice(offset, offset + limit).map(({ rowid, values }) => ({ rowid, values })) };
      }
      const again = first;
      first = false;
      const p = await this.api.page(ref, { offset, limit, sort: sort.length ? sort : undefined, filter: filter.length ? filter : undefined, ...(params && { params }),
        ...(where !== undefined && { where }), ...(again && { fresh: true }) });
      // A count made before an insert or a delete is out of date: the local one stands until a later reply.
      if (cache === this.cache && writes === this.writes) { this.total = p.total; this.counted = true; }
      if (cache === this.cache) this.readMulti(p.rows);
      // A row with no key-table rowid (A3) is carried with NaN: it is read-only.
      return { rows: p.rows.map((values, i) => ({ rowid: p.rowids[i] ?? NaN, values })) };
    }, 50);
    cache.onLoaded(() => { if (cache === this.cache) { this.pageError = undefined; this.flush(); this.emit(); } });
    cache.onError((e) => {
      if (cache !== this.cache) return;
      this.pageError = e; this.status = 'error'; this.error = e;
      this.flush(e); this.emit();
    });
    this.cache = cache;
  }

  /** The criteria of the master's values on Link Child Fields (none when not linked). */
  private linked(): FieldFilter[] {
    const children = this.link?.childFields.map((n) => this.field(n) ?? { name: n, type: 'shortText' as const, props: defaultProps('shortText') }) ?? [];
    return this.link?.values ? linkFilter(children, this.link.values) : [];
  }

  /** O2 R14: the source's records under the form's filter but `field`'s criterion (link, Where Conditions and parameters kept),
   *  sorted by `field`, for its filter list; null when the form reads none (an empty master, parameters declined). */
  valuesReader(field: string): ((offset: number, limit: number) => Promise<SourcePage>) | null {
    const ref = this.ref;
    if (!ref || !this.info || this.link?.values === null || this.declined) return null;
    const filter = [...this.filter.filter((x) => !sameName(x.field, field)), ...this.linked()];
    const where = andWhere(this.opts.where, this.applied);
    const params = this.params;
    return (offset, limit) => this.api.page(ref, { offset, limit, sort: [{ field, dir: 'asc' }], ...(filter.length && { filter }), ...(params && { params }), ...(where !== undefined && { where }) });
  }

  /** Pages read again on demand, a failed one included (PageCache keeps a failed page until invalidate). */
  private invalidate(): void {
    this.pageError = undefined;
    this.cache?.invalidate();
  }

  private flush(...fail: [unknown?]): void {
    for (const w of this.waiters.splice(0)) if (fail.length) w.ko(fail[0]); else w.ok();
  }

  /** The row at index, read from its page when needed; undefined beyond the end. */
  private async rowAt(i: number): Promise<Row | undefined> {
    for (;;) {
      if (this.pageError !== undefined) throw this.pageError;
      const cache = this.cache;
      if (!cache) return undefined;
      const row = cache.get(i);
      if (cache.fresh(i)) return row;
      await new Promise<void>((ok, ko) => this.waiters.push({ ok, ko }));
    }
  }

  /** Makes the record at i current (from total on: the new record when additions are allowed, else the last one); clears the entry. */
  private async place(i: number, clamp = false): Promise<boolean> {
    return (await this.placeAt(i, clamp)).ok;
  }
  /** place, with the move's token: the record it made current is still current while `nav` is that token. */
  private async placeAt(i: number, clamp = false): Promise<{ ok: boolean; tok: number }> {
    const tok = ++this.nav;
    this.begin();
    try { return { ok: await this.move(tok, i, clamp), tok }; } finally { this.end(); }
  }

  private begin(): void { if (this.moving++ === 0) this.emit(); }
  private end(): void { if (--this.moving === 0) this.emit(); }

  /** clamp: beyond the end, the last record rather than the new record (the new record only when there are none). */
  private async move(tok: number, i: number, clamp = false): Promise<boolean> {
    const target = (): number => (i < this.total ? i : clamp && this.total > 0 ? this.total - 1 : this.canAdd ? this.total : this.total - 1);
    let at = -1;
    let row: Row | undefined;
    try {
      if (this.cache && !this.counted) await this.rowAt(0);
      at = target();
      if (at >= 0 && at < this.total) {
        row = await this.rowAt(at);
        if (!row) { i = this.total - 1; at = target(); row = at >= 0 && at < this.total ? await this.rowAt(at) : undefined; } // shrank meanwhile
      }
    } catch (e) {
      if (tok === this.nav) { this.status = 'error'; this.error = e; this.emit(); }
      return false;
    }
    if (tok !== this.nav) return false;
    this.record++;
    this.moved = null;
    this.index = Math.max(at, 0);
    this.isNew = at >= 0 && at === this.total;
    this.rowid = row?.rowid ?? NaN;
    this.values = row ? row.values : this.isNew ? this.info!.fields.map(() => null) : [];
    this.pending = Object.create(null) as Record<string, CellInput>;
    this.multiPending.clear();
    if (row) this.readMulti([row.values]);
    this.unlook();
    this.errors = [];
    this.controlErrors = [];
    this.refusedByEvent = false;
    this.status = 'ready';
    this.error = undefined;
    this.emit();
    this.opts.events?.current?.();
    return true;
  }

  /** Values named by the source's fields, kept only for fields the form can write, under the source's spelling. */
  private own(values: Record<string, CellInput>): Record<string, CellInput> {
    const out: [string, CellInput][] = [];
    for (const [k, v] of Object.entries(values)) {
      const f = this.field(k);
      if (f && writableField(f, this.info!)) out.push([f.name, v]);
    }
    return Object.fromEntries(out);
  }

  /** AutoLookup (B4 R4), as the datasheet's: `column` links 'one' tables (lookupFor), so they show the parent it now points to
   *  (blank: none). Their whole link is sent (typed, else looked up, else the subform's link value, else stored). Only their
   *  columns change; what was typed in them goes, except an edit made meanwhile. Nothing is written; the latest lookup of a link wins. */
  private lookUp(column: string): void {
    const ref = this.ref, info = this.info;
    if (!ref || ref.kind === 'table' || !info) return;
    const what = lookupFor(info, column);
    if (!what) return;
    const link = this.isNew ? this.linkDefaults : {};
    const values = Object.create(null) as Record<string, CellInput>;
    for (const name of what.links) {
      const i = this.fieldIndex(name), n = info.fields[i]?.name ?? name;
      values[n] = Object.hasOwn(this.pending, n) ? this.pending[n] : Object.hasOwn(this.looked, n) ? this.looked[n] : Object.hasOwn(link, n) ? link[n] : this.values[i] ?? null;
    }
    const sent = { ...this.pending };
    this.lookups.ask(what.links, this.api.autoLookup(ref, values), (got) => {
      const mine: Record<string, SqlValue> = Object.create(null) as Record<string, SqlValue>;
      for (const [k, v] of Object.entries(got)) { const c = what.columns.find((x) => sameName(x, k)); if (c !== undefined) mine[c] = v; }
      applyLookup(this.pending, this.looked, mine, sent);
      this.reshow();
      this.emit();
    });
  }
  /** No looked-up value any more (another record, an undo); a lookup in flight changes nothing then. */
  private unlook(): void {
    this.lookups.reset();
    this.looked = Object.create(null) as Record<string, SqlValue>;
    this.shown = null;
  }
  private reshow(): void {
    const fields = this.info?.fields ?? [];
    this.shown = Object.keys(this.looked).length
      ? this.values.map((v, i) => (fields[i] && Object.hasOwn(this.looked, fields[i].name) ? this.looked[fields[i].name] : v)) : null;
  }

  private async write(): Promise<boolean> {
    this.saved = null;
    if (this.inserting) await this.inserting; // BeforeInsert decides first whether there is anything to save
    if (this.lookups.busy) await this.lookups.settled(); // the parent's values first: a lookup drops what was typed for the old one (R4)
    const info = this.info;
    if (!info || !this.dirty) return true; // an untouched new record is never inserted
    if (this.controlErrors.length || this.ro) return false;
    if (this.isNew && this.link?.values === null) {   // a subform under a master with no values adds nothing: said why
      this.errors = [{ field: this.link.childFields[0] ?? '', code: 'noMaster', ...(this.link.master ? { message: this.link.master.form } : {}) }];
      this.emit();
      return false;
    }
    const rec = this.record; // the record this save is for: if another one is current when it ends, it changes nothing shown
    const before = this.opts.events?.beforeUpdate;
    if (before) {   // before the values sent are taken: a SetValue it runs is saved too
      const ok = await this.beforeEvent(before);
      if (rec !== this.record) return false;
      // the macro gave its own message: an earlier save's errors are stale (a refusal box would show them again)
      if (!ok) { this.refusedByEvent = true; this.errors = []; this.emit(); return false; }
      if (!this.dirty) return true;
    }
    if (this.lookups.busy) await this.lookups.settled(); // again: a link set by BeforeUpdate (SetValue) is looked up before `sent` (R4)
    if (rec !== this.record) return false;
    const failed = this.lookups.failure;
    if (failed) {   // the parent is unknown: nothing is written, the save fails with the lookup's error (a new one each time)
      const e = failed.e;
      this.rejected(e instanceof Error ? new Error(e.message, { cause: e }) : new Error(String(e)));
      return false;
    }
    const sent = { ...this.pending };
    const multiSent = new Map(this.multiPending);
    const { isNew } = this;
    if (isNew) for (const [c, d] of Object.entries(this.multiDefaults)) if (!multiSent.has(c)) multiSent.set(c, d);   // a new record keeps the values it starts with
    let { rowid } = this;
    let values = sent;
    if (isNew) {
      const link = this.link?.values ? Object.fromEntries(this.link.childFields.map((n, i) => [n, this.link!.values![i] ?? null])) : {};
      let defaults: Record<string, CellInput>;
      try { defaults = (await this.opts.newRecordValues?.()) ?? {}; } catch (e) { if (rec === this.record) this.rejected(e); return false; }
      values = { ...this.own(defaults), ...this.own(link), ...sent };
    }
    const ref = this.ref;
    if (!ref || rec !== this.record) return false;
    this.writeError = undefined;
    this.unsure = null;
    const look = this.lookups.asked;
    let r: RowWriteResult | SourceSaveResult;
    for (;;) {   // again after Write Conflict › Save Record (R9)
      const orig = isNew ? null : this.original;
      const expected = orig ? Object.fromEntries(info.fields.map((f, i) => [f.name, orig[i] ?? null])) : undefined;
      try {
        // only values ticked changed on a record already there: nothing to write in the record itself
        r = !isNew && !Object.keys(values).length && multiSent.size ? { ok: true, rowid, values: this.values }
          : ref.kind !== 'table' ? await this.api.save(ref, { rowid: isNew ? null : rowid, values, ...(expected && { expected }) })
          : isNew ? await this.api.insert(ref.name, values) : await this.api.update(ref.name, rowid, values, expected);
      } catch (e) {
        if (rec === this.record) { // not on a record that is no longer current
          this.unsure = unsureSave(e) ? { e, rec } : null;
          this.rejected(e);
        }
        return false;
      }
      if (rec !== this.record) { if (r.ok) { const back = this.readBack(r.values); this.keep(r.rowid, back, rowid); this.done(isNew); await this.commitMulti(rec, multiSent, back); } this.invalidate(); return r.ok; }
      if (r.ok || 'errors' in r) break;
      if (r.conflict === 'deleted') {   // the message, then the changes go and the form moves on (its records read again)
        await this.opts.onDeleted?.().catch(() => undefined);
        if (rec !== this.record) return false;
        this.session = this.session.filter((x) => !Object.is(x.rowid, rowid));   // Data Entry: gone from its records too
        this.pending = Object.create(null) as Record<string, CellInput>;
        this.multiPending.clear();
        this.unlook();
        this.rebuild();
        await this.place(this.index, true);
        return false;
      }
      rowid = this.rowid = r.rowid ?? rowid;   // C4 R8: the record's current reference, for Save Record's write and the cache
      const current = this.readBack(r.current);
      let choice: ConflictChoice;
      try { choice = (await this.opts.onConflict?.({ current })) ?? 'drop'; } catch (e) { if (rec === this.record) this.rejected(e); return false; }
      if (rec !== this.record) return false;
      if (choice === 'save') { this.original = current; continue; }   // last writer wins; a new conflict asks again
      this.pending = Object.create(null) as Record<string, CellInput>;   // copy, drop: the record as the other user left it
      this.unlook();
      this.errors = [];
      this.values = current;
      this.keep(rowid, current);
      this.cache?.set(this.index, { rowid, values: current });
      this.emit();
      return true;
    }
    if (!r.ok) {
      this.errors = r.errors; // by the source's fields: a table's own, a query's output columns (sources.save)
      this.emit();
      return false;
    }
    if (isNew && 'gone' in r && r.gone) {   // a data macro deleted the record it followed: saved, nothing left to show (no message), the form is on its new record again
      this.pending = Object.create(null) as Record<string, CellInput>;
      this.multiPending.clear();
      this.unlook();
      this.errors = [];
      this.done(true);
      this.rebuild();
      await this.place(Number.MAX_SAFE_INTEGER);
      return true;
    }
    const back = this.readBack(r.values);
    const to = isNew || Object.is(rowid, r.rowid) ? null : await this.newPlace(this.original, back, rowid, r.rowid);   // (no await when the number is the same)
    if (to !== null && rec === this.record) { this.moved = { from: this.index, to }; this.index = to; }   // the record keeps being current, at its new place
    // Changes typed during the save stay pending, against the record that now exists.
    for (const k of Object.keys(sent)) if (Object.is(this.pending[k], sent[k])) delete this.pending[k];
    this.errors = [];
    this.rowid = r.rowid;
    this.values = back;
    this.original = back;   // what changes still pending now expect (never a conflict with this form's own write)
    if (look === this.lookups.asked) this.looked = Object.create(null) as Record<string, SqlValue>; // else a lookup since: still shown
    this.reshow();
    if (isNew) { this.total++; this.isNew = false; } // at the end of the list, as in Access, until the next sort
    this.keep(r.rowid, back, rowid);
    this.done(isNew);
    this.invalidate();
    this.cache?.set(this.index, { rowid: r.rowid, values: back });
    this.emit();
    this.saved = { isNew, rec };   // the record itself is saved: After Update runs whatever becomes of its values
    const valuesOk = multiSent.size ? await this.commitMulti(rec, multiSent, back) : true;
    return valuesOk;
  }

  /** Values read back (a query's: its tables' columns, by output column) over the current ones: a computed column keeps its own. */
  private readBack(got: SqlValue[] | Record<string, SqlValue>): SqlValue[] {
    if (Array.isArray(got)) return got;
    const now = this.shown ?? this.values;
    return (this.info?.fields ?? []).map((f, i) => {
      const k = Object.keys(got).find((x) => sameName(x, f.name));
      return k === undefined ? now[i] ?? null : got[k]!;
    });
  }

  /** A Before event awaited: a failure counts as a refusal (R7). */
  private async beforeEvent(fn: () => Promise<boolean>): Promise<boolean> {
    this.beforeDepth++;
    try { return await fn(); } catch { return false; } finally { this.beforeDepth--; }
  }
  private notInBefore(): void { if (this.beforeDepth) throw new Error('bc:saveDuringEvent'); }

  /** After Update, then After Insert for a new record (Access's order); a failure leaves the save done. */
  private async after(isNew: boolean): Promise<void> {
    const ev = this.opts.events;
    await ev?.afterUpdate?.().catch(() => undefined);
    if (isNew) await ev?.afterInsert?.().catch(() => undefined);
  }

  /** A write that succeeded: counted (an insert also dates the page totals); emitted by the caller or here. */
  private done(isNew: boolean): void {
    if (isNew) this.writes++;
    this.saves++;
    this.refusedByEvent = false;
    this.emit();
  }

  private rejected(e: unknown): void {
    this.writeError = e;
    if (/\bbc:readOnly\b/.test(String(e))) this.refused = true;
    this.emit();
  }
}
