// Les événements d'un formulaire en cours d'exécution (B2) : la macro de chaque propriété d'événement, exécutée par le shell
// (runEvent : à l'instant, imbriquée, R6). Les événements des contrôles (focus, mise à jour, clic, modification) passent l'un
// après l'autre, comme Access les déclenche de façon synchrone ; ceux qu'une macro d'événement provoque (AtteindreContrôle)
// passent dans une file à elle, imbriquée, que l'action attend. Il garde aussi les propriétés définies par macro (R9) et lit
// les valeurs du formulaire ([Formulaires]!, R11).
import type { SqlValue } from '../../shared/coerce';
import { CANCELLABLE, readEvent, type EventArgs, type EventName } from '../../shared/design/events';
import { defaultFor } from '../../shared/design/properties';
import { FORM_KEY, runtimeDescriptor, runtimeName, runtimeValue } from '../../shared/design/runtime-props';
import { flattenControls, type ControlDef, type DesignDoc } from '../../shared/design/model';
import { sameName } from '../../shared/field-types';
import type { Value } from '../../shared/expr/ast';
import { bool, num, str } from '../../shared/expr/library';
import type { SourceInfo } from '../../shared/record-source';
import { macroActing, runEvent } from '../macro/macro-shell';
import { pythonHost } from '../python/python-host';
import { controlValues, envValue, FAILED, fieldValues, type CalcResult, type CalcValue } from './calc';
import type { FormInstance, RecordTarget, SettableProperty } from './form-instances';
import { applies } from './run-model';
import type { FormRecords, RecordEvents } from './record-controller';

const NO_INFO: SourceInfo = { fields: [], updatable: false, parameters: [] };
/** A control event that throws (not a macro's failure: runEvent shows those): logged, and the chain goes on. */
const failed = (e: unknown): false => { console.error(e); return false; };

/** What the running view does for a macro's form actions (the registered instance passes them on). */
export type FormOps = Omit<FormInstance, 'name' | 'tabId' | 'value' | 'setProperty' | 'property' | 'activeControl' | 'previousControl' | 'newRecord' | 'dirty' | 'formProp' | 'setFormProp' | 'namedProp' | 'setNamedProp' | 'picks' | 'setPick' | 'recordsRequest'>;
/** Runtime properties (R9), by control name: a ControlDef property (`Visible`…) or its geometry (`left`…), as stored. */
export type Overrides = Readonly<Record<string, Readonly<Record<string, unknown>>>>;
const PROPS: Partial<Record<SettableProperty, string>> = { enabled: 'Enabled', visible: 'Visible', locked: 'Locked', foreColor: 'ForeColor', backColor: 'BackColor', caption: 'Caption', rowSource: 'RowSource' };
const GEOMETRY = new Set(['left', 'top', 'width', 'height']);

/** The design with its runtime properties: copies of the controls that have some (the others, and their sections, unchanged). */
export function withOverrides(doc: DesignDoc, o: Overrides): DesignDoc {
  if (!Object.keys(o).length) return doc;
  if (Object.hasOwn(o, FORM_KEY)) { const { [FORM_KEY]: f, ...rest } = o; return withOverrides({ ...doc, props: { ...doc.props, ...f } }, rest); }
  const apply = (c: ControlDef): ControlDef => {
    const kids = c.children?.map(apply);
    const x = o[c.name];
    if (!x && (!kids || kids.every((k, i) => k === c.children![i]))) return c;
    const props = { ...c.props };
    const out: ControlDef = { ...c, props, ...(kids ? { children: kids } : {}) };
    for (const [k, v] of Object.entries(x ?? {})) {
      if (GEOMETRY.has(k)) (out as unknown as Record<string, unknown>)[k] = v; else props[k] = v;
    }
    return out;
  };
  return { ...doc, sections: doc.sections.map((s) => { const cs = s.controls.map(apply); return cs.every((c, i) => c === s.controls[i]) ? s : { ...s, controls: cs }; }) };
}

/** The forms whose events run now are the ones the typing gate waits for. */
const live = new Set<FormEvents>();
export const eventsOccupied = (): boolean => { for (const h of live) if (h.occupied) return true; return false; };
/** A record move (New, Next…) is under way in a form: a click made now waits for it. */
export const movesBusy = (): boolean => { for (const h of live) if (h.records?.movePending || h.commands > 0) return true; return false; };

export class FormEvents {
  /** The form is shown: its events count for the typing gate until the returned function is called. */
  /** The user's commands under way (a save, a move, a requery…): the gestures made meanwhile wait for them. */
  commands = 0;
  attach(): () => void { live.add(this); return () => { live.delete(this); }; }
  /** Set once On Open has let the form open. */
  records: FormRecords | null = null;
  /** The running view's values for a bare [Name] (the new record's defaults, unbound controls, calculated controls); before it
   *  shows, the record's. */
  view: { text(n: string): string; stored(): Record<string, SqlValue>; extra(): Record<string, CalcValue>; results(): Record<string, CalcResult> } | null = null;
  /** What the control's box holds now (Python's `.text`). */
  textOf(n: string): string { if (!this.view) throw new Error(`bc:notFound||${n}`); return this.view.text(n); }
  /** The running view's form actions (null until it shows). */
  form: FormOps | null = null;
  /** Resolves once the running view has shown (its form actions set): On Load runs then. */
  readonly shown: Promise<void>;
  private showDone: () => void = () => {};
  /** Python's Form.Caption: kept until the form closes (null: the definition's). */
  caption: string | null = null;
  /** The definition's Caption. */
  get designCaption(): string { return typeof this.doc.props.Caption === 'string' ? this.doc.props.Caption : ''; }
  /** SetProperty's runtime properties (R9): they last until the form closes. */
  overrides: Overrides = {};
  private listeners = new Set<() => void>();
  private loaded = false;                                     // On Load done: On Current fires from then on
  private currentRun: Promise<boolean> = Promise.resolve(false);
  private chain: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private running = 0;
  private macros = 0;                                         // event macros of this form running
  private nested: Promise<unknown> = Promise.resolve();       // the control events raised by the innermost one (R6)
  private inserting: Promise<unknown> = Promise.resolve();
  private insertPending = false;
  private readonly all: ControlDef[];

  /** `path`: where this instance is for Python (`formOf`): its name, or `Top␟Sub` when it is shown in a subform control. */
  constructor(private readonly doc: DesignDoc, readonly name: string, private readonly base: { locale: string; lang: 'fr' | 'en'; now(): Date }, readonly path: string = name) {
    this.all = doc.sections.flatMap((s) => flattenControls(s.controls));
    this.keyEvents = (['OnKeyDown', 'OnKeyUp', 'OnKeyPress'] as const).some((e) => this.has(e) || this.all.some((c) => this.has(e, c)));
    this.shown = new Promise((r) => { this.showDone = r; });
  }

  /** The form's (no control) or the control's property names a macro. */
  has(event: EventName, c?: ControlDef): boolean {
    const k = readEvent((c ?? this.doc).props[event]).kind;
    return k === 'macro' || k === 'embedded' || k === 'python' || k === 'procedure';
  }

  /** Runs the event's macro now; true when it cancels (R7). `args`: what the event gives its code, which may change them. */
  raise(event: EventName, c?: ControlDef, args?: EventArgs): Promise<boolean> {
    const binding = readEvent((c ?? this.doc).props[event]);
    if (binding.kind === 'none' || binding.kind === 'other') return Promise.resolve(false);
    const run = () => runEvent(binding, {
      object: { kind: 'form', name: this.name }, event, ...(c ? { control: c.name } : {}), ...(this.path !== this.name ? { path: this.path } : {}),
      field: (n) => this.value(n), cancellable: CANCELLABLE.has(event), cancelled: false, ...(args ? { args } : {}),
    });
    // Before Insert and On Dirty run on the first key typed: that key's On Change, queued meanwhile, comes after them (Access's order)
    return event === 'BeforeInsert' || event === 'OnDirty' ? run() : this.inMacro(run);
  }

  /** While the macro runs, the control events it raises go to a chain of its own. ponytail: one chain per form; two event
   *  macros overlapping (two quick On Change, R6's cost) may restore each other's: only their order suffers. */
  private async inMacro(run: () => Promise<boolean>): Promise<boolean> {
    const outer = this.nested;
    this.macros++;
    this.nested = Promise.resolve();
    try { return await run(); } finally { this.macros--; this.nested = outer; }
  }

  /** A control's events, after those raised before them (and after a Before Insert under way). Raised by an event's macro (its
   *  GoToControl…): at once inside it, on that macro's own chain (R6), which `drain` gives. */
  serial(fn: () => Promise<boolean>): Promise<boolean> {
    // nested only when it is the work of the running event's code (a focus it gave, a save it asked: Python waiting on the window, or a
    // macro's action); an event of the user's (a key, a click) meanwhile waits for that code to end, in the order raised
    if (this.macros > 0 && (pythonHost().parked() || macroActing())) {
      const run = this.nested.then(fn).catch(failed);
      this.nested = run;
      return run;
    }
    return this.queue(fn);
  }

  /** On Key Down of a control that cannot swallow the key (the form has no On Key Press and no Key Preview): the key has acted already, so
   *  the event is raised on the form's own chain after those raised before it. A record's first change waits for it once it runs: Access
   *  raises On Key Down before On Dirty (measured). `keying` at once, not when its turn comes. */
  keyDown(c: ControlDef, args: EventArgs): Promise<boolean> {
    return this.keying = this.queue(() => this.raise('OnKeyDown', c, args), false);
  }
  /** A key's whole turn: a key of the user, never raised by a macro, so always on the form's own chain (after the events raised before it), never
   *  nested in an event macro running meanwhile. Its On Key Down and On Key Press, then the key itself (given back by `fn`) inside the same
   *  slot: what the key makes (a change, its Before Insert and On Dirty) is under way when the slot ends, and the keys typed meanwhile wait for
   *  it. A record's first change waits for the slot: Access raises On Key Down before On Dirty (measured). `keying` at once, not when its turn
   *  comes: the change this key makes finds it. */
  keyRun(fn: () => Promise<void>): Promise<boolean> {
    // after `fn` the key has acted but what its text makes (the change, its On Dirty, On Change) may not be queued yet: the keys that wait are kept back until
    // that is queued (`queue` ends the wait), or 150 ms went by (a key that changes nothing)
    return this.keying = this.queue(async () => { await fn(); this.expecting = true; setTimeout(() => { this.expecting = false; }, 150); return false; }, false);
  }
  /** A form property of the runtime table (runtime-props.ts) as it is now: the one set by code (kept until the form closes), else the definition's. */
  formValue(name: string): unknown { const o = this.overrides[FORM_KEY]; return o && Object.hasOwn(o, name) ? o[name] : this.doc.props[name]; }
  /** The effective Timer Interval: milliseconds, 0 for none. */
  get timer(): number { const v = this.formValue('TimerInterval'); return typeof v === 'number' && v > 0 ? Math.floor(v) : 0; }
  get recordsetType(): string { const v = this.formValue('RecordsetType'); return v === 'snapshot' || v === 'dynasetInconsistent' ? v : 'dynaset'; }
  /** Tells the running view that a form property it follows has changed (the timer). */
  notify(): void { this.listeners.forEach((l) => l()); }
  get keysPreviewed(): boolean { return this.formValue('KeyPreview') === true; }
  /** Whether the form or one of its controls has a key event: the form's key listener does nothing at all without one. */
  readonly keyEvents: boolean = false;
  private readonly slots = new Map<string, { next: (() => Promise<boolean>) | null }>();
  /** An event raised often (the mouse's move, the timer): one runs, one waits (the latest); the ones in between are dropped, as a slow
   *  handler must not pile them up. */
  coalesced(key: string, run: () => Promise<boolean>): void {
    const slot = this.slots.get(key);
    if (slot) { slot.next = run; return; }
    const s = { next: null as (() => Promise<boolean>) | null };
    this.slots.set(key, s);
    const go = (r: () => Promise<boolean>): void => {
      void this.serial(r).finally(() => { const n = s.next; s.next = null; if (n) go(n); else this.slots.delete(key); });
    };
    go(run);
  }
  /** Whether an event is running or waiting under this key (coalesced). */
  pendingKey(key: string): boolean { return this.slots.has(key); }
  private keying: Promise<unknown> = Promise.resolve();

  /** `afterInsert` false: it does not wait for the Before Insert / On Dirty under way (a key's own change comes after its On Key Down). */
  private expecting = false;
  private queue(fn: () => Promise<boolean>, afterInsert = true): Promise<boolean> {
    this.queued++;
    this.expecting = false;
    const run = this.chain.then(() => (afterInsert ? this.inserting : undefined)).then(async () => {
      this.running++;
      try { return await fn(); } finally { this.running--; }
    }).catch(failed).finally(() => { this.queued--; });
    this.chain = run;
    return run;
  }

  /** What a save or a move asked by the user waits for first (null: nothing). Inside a control's event (its macro saving the
   *  record) nothing is waited for: the event would wait for itself. */
  idle(): Promise<unknown> | null {
    // asked by the running event's own code (Python waiting on the window, a macro's action): nothing is waited for. Asked by the user (a
    // click, a key) while a control's update events run: after them, and what they decided (a cancel) stands
    const own = pythonHost().parked() || macroActing();
    if ((own && (this.running > 0 || this.macros > 0)) || (!this.queued && !this.insertPending && this.macros === 0)) return null;
    return this.chain.then(() => this.inserting);
  }
  /** A control's event is running (its macro asks for a save: the control's own events are not raised again). */
  get busy(): boolean { return this.running > 0; }
  /** Events of this form are running or waiting their turn: the keys typed meanwhile wait too (typing-gate.ts). */
  get occupied(): boolean { return this.running > 0 || this.queued > 0 || this.macros > 0 || this.insertPending || this.expecting; }
  /** The control events raised so far, from here (inside an event's macro: its own), done. ponytail: inside a Before Insert
   *  macro they wait for it to end, so they are not waited for (a GoToControl there goes on before the target's Enter); a
   *  nested chain for it when such macros need that order. */
  /** Inside a Before Insert macro (its control events wait for it to end). */
  get inInsert(): boolean { return this.macros === 0 && this.insertPending; }
  /** The running view has shown. */
  didShow(): void { this.showDone(); }
  /** Access loads a subform before the form that holds it: On Load waits for the forms of its subform controls (their own On Open,
   *  On Load and first On Current done, or their frame left empty). `subLoading`: one of them starts loading, or is done. */
  private subsLoading = 0;
  private subsWaiting: (() => void)[] = [];
  subLoading(on: boolean): void {
    this.subsLoading += on ? 1 : -1;
    if (this.subsLoading === 0) this.subsWaiting.splice(0).forEach((r) => r());
  }
  subsLoaded(): Promise<void> { return this.subsLoading === 0 ? Promise.resolve() : new Promise((r) => { this.subsWaiting.push(r); }); }
  drain(): Promise<unknown> { return this.macros > 0 ? this.nested : this.insertPending ? Promise.resolve() : this.chain; }

  /** SetProperty (R9, not `value`): kept until the form closes; throws bc:notFound||<name>, bc:propertyNotSupported. */
  setProperty(control: string, p: SettableProperty, v: Value): void {
    const c = this.all.find((x) => sameName(x.name, control));
    if (!c) throw new Error(`bc:notFound||${control}`);
    const key = PROPS[p] ?? (GEOMETRY.has(p) ? p : null);
    if (!key || (PROPS[p] && !applies(c, key))) throw new Error('bc:propertyNotSupported');
    this.overrides = { ...this.overrides, [c.name]: { ...this.overrides[c.name], [key]: v === null || v.t === 'empty' ? null : v.v } };
    this.listeners.forEach((l) => l());
  }
  /** A property of the runtime table, of the form (`control` null) or of a control, as code sets it: checked against the catalogue (kind, type, limits), kept
   *  until the form closes, shown at once. bc:propertyNotSupported, bc:notFound||<name>, bc:badValue||<value>. */
  setNamedProp(control: string | null, name: string, v: Value | null): void {
    const scope = control === null ? 'form' : 'control';
    const key = runtimeName(scope, name);
    const c = control === null ? null : this.all.find((x) => sameName(x.name, control)) ?? ((): never => { throw new Error(`bc:notFound||${control}`); })();
    const d = key ? runtimeDescriptor(scope, key, c ? c.kind : 'form') : undefined;
    if (!key || !d || (c && !d.appliesTo.includes(c.kind))) throw new Error('bc:propertyNotSupported');
    const val = runtimeValue(d, v === null || v.t === 'empty' ? null : v.v);
    const at = c ? c.name : FORM_KEY;
    this.overrides = { ...this.overrides, [at]: { ...this.overrides[at], [key]: val } };
    if (key === 'RecordsetType' && this.records) this.records.frozen = this.recordsetType === 'snapshot';
    this.listeners.forEach((l) => l());
  }
  namedProp(control: string | null, name: string): Value {
    const scope = control === null ? 'form' : 'control';
    const key = runtimeName(scope, name);
    const c = control === null ? null : this.all.find((x) => sameName(x.name, control)) ?? ((): never => { throw new Error(`bc:notFound||${control}`); })();
    const d = key ? runtimeDescriptor(scope, key, c ? c.kind : 'form') : undefined;
    if (!key || !d || (c && !d.appliesTo.includes(c.kind))) throw new Error('bc:propertyNotSupported');
    const o = this.overrides[c ? c.name : FORM_KEY];
    const v = o && Object.hasOwn(o, key) ? o[key] : (c ? c.props : this.doc.props)[key] ?? defaultFor(d, c ? c.kind : 'form');
    return typeof v === 'boolean' ? bool(v) : typeof v === 'number' ? num(v) : v === undefined || v === null ? null : str(String(v));
  }
  /** The rows picked in each multi-select list box (its Multi Select Simple or Extended), by control name: run-time state, never stored. */
  picks: Readonly<Record<string, readonly number[]>> = {};
  setPicks(name: string, rows: readonly number[]): void {
    this.picks = { ...this.picks, [name]: [...new Set(rows)].sort((a, b) => a - b) };
    this.overrides = { ...this.overrides };   // the running view follows `overrides`
    this.listeners.forEach((l) => l());
  }
  private multiList(control: string): ControlDef {
    const c = this.all.find((x) => sameName(x.name, control));
    if (!c) throw new Error(`bc:notFound||${control}`);
    if (c.kind !== 'listBox' || (this.overrides[c.name]?.MultiSelect ?? c.props.MultiSelect ?? 'none') === 'none') throw new Error('bc:propertyNotSupported');
    return c;
  }
  picksOf(control: string): readonly number[] { return this.picks[this.multiList(control).name] ?? []; }
  setPick(control: string, row: number, on: boolean): void {
    const n = this.multiList(control).name, cur = this.picks[n] ?? [];
    this.setPicks(n, on ? [...cur, row] : cur.filter((r) => r !== row));
  }
  /** The control holding the focus (the running view keeps it here). */
  focused: string | null = null;
  /** The control that had the focus before `focused` (E6: [Screen]![PreviousControl]); kept while the focus is nowhere. */
  previous: string | null = null;
  /** A runtime property as the Python objects read it: the override, else the stored property, else the geometry; throws bc:notFound||<name>. */
  property(control: string, p: SettableProperty): Value {
    const c = this.all.find((x) => sameName(x.name, control));
    if (!c) throw new Error(`bc:notFound||${control}`);
    const key = PROPS[p] ?? p;
    const o = this.overrides[c.name];
    const v = o && Object.hasOwn(o, key) ? o[key] : GEOMETRY.has(p) ? (c as unknown as Record<string, unknown>)[p] : c.props[key];
    if (typeof v === 'boolean') return bool(v);
    if (typeof v === 'number') return num(v);
    if (typeof v === 'string') return str(v);
    return p === 'enabled' || p === 'visible' ? bool(true) : p === 'locked' ? bool(false) : null;
  }
  subscribe(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }

  /** The record events, only those the form has (no After event: the controller keeps A4's timing). */
  recordEvents(): RecordEvents {
    const ok = (e: EventName) => async () => !(await this.raise(e));
    const done = (e: EventName) => async () => { await this.raise(e); };
    // the first change of a record: its events one after the other (the first that cancels stops them), the control events raised meanwhile after them
    const first = (...events: EventName[]) => () => {
      this.insertPending = true;
      // after the On Key Down of the key that made it, when it runs already (one Python event at a time: they share `me` and `event`).
      // ponytail: a key whose On Key Down still waits behind a slower event gets it after On Dirty; a queue position per key if that matters
      const run = (async () => { await this.keying.catch(() => undefined); for (const e of events) if (!(await ok(e)())) return false; return true; })();
      const over: Promise<void> = run.then(() => undefined, () => undefined).finally(() => { if (this.inserting === over) this.insertPending = false; });
      this.inserting = over;
      return run;
    };
    const dirty: EventName[] = this.has('OnDirty') ? ['OnDirty'] : [];
    return {
      // Access (measured): a new record's first change raises Before Insert, then On Dirty
      ...(this.has('BeforeInsert') ? { beforeInsert: first('BeforeInsert', ...dirty) } : {}),
      ...(dirty.length ? { dirty: first('OnDirty') } : {}),
      ...(this.has('BeforeUpdate') ? { beforeUpdate: ok('BeforeUpdate') } : {}),
      ...(this.has('AfterUpdate') ? { afterUpdate: done('AfterUpdate') } : {}),
      ...(this.has('AfterInsert') ? { afterInsert: done('AfterInsert') } : {}),
      current: () => { if (this.loaded) this.currentRun = this.raise('OnCurrent'); },
    };
  }

  /** On Load done: the form's own On Got Focus when no control can take the focus (`formFocus`, Access's order, measured), then the
   *  first On Current (the records' own came before On Load), then one for each record made current. */
  async start(formFocus = false, top = false): Promise<void> {
    this.loaded = true;
    // Access: Open, Load, Resize, Activate, then the focus and Current (a subform has no Resize or Activate of its own)
    if (top) { await this.raise('OnResize'); await this.raise('OnActivate'); }
    if (formFocus) await this.raise('OnGotFocus');
    if (this.records?.snapshot.status !== 'ready') return;
    this.currentRun = this.raise('OnCurrent');
    await this.currentRun;
  }

  /** GoToRecord (Task 8 moves it to the form's instance): saved first, the record reached, then its On Current done (R6: nested). */
  async goToRecord(r: RecordTarget, offset = 1): Promise<void> {
    const records = this.records;
    const s = records?.snapshot;
    if (!records || !s) throw new Error('bc:cantGoToRecord');
    const i = r === 'first' ? 0 : r === 'last' ? s.total - 1 : r === 'next' ? s.index + offset : r === 'previous' ? s.index - offset : offset - 1;
    if (!(await (r === 'new' ? records.newRecord() : r === 'last' ? records.last() : records.goTo(i)))) throw new Error('bc:cantGoToRecord');
    await this.currentRun;
  }

  /** [Name] (and [Forms]![F]![Name], R11): a control's value, else a field of the current record (with what is being typed);
   *  else ExprRuntimeError unknownField. A calculated control: its last result. */
  value(n: string): Value {
    const s = this.records?.snapshot;
    const info = s?.info ?? NO_INFO;
    const stored = this.view?.stored() ?? Object.fromEntries(info.fields.map((f, i) => [f.name, s?.values[i] ?? null]));
    const fields = fieldValues(info, stored, s?.pending ?? {}, this.base.locale);
    const calc: Record<string, CalcValue> = Object.fromEntries(Object.entries(this.view?.results() ?? {}).map(([k, r]) => [k, r.ok ? r.value : FAILED]));
    return envValue({ fields, controls: controlValues(this.all, info, fields, { ...this.view?.extra(), ...calc }) }, n);
  }
}
