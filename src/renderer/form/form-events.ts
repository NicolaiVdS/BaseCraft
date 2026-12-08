// Les événements d'un formulaire en cours d'exécution (B2) : la macro de chaque propriété d'événement, exécutée par le shell
// (runEvent : à l'instant, imbriquée, R6). Les événements des contrôles (focus, mise à jour, clic, modification) passent l'un
// après l'autre, comme Access les déclenche de façon synchrone ; ceux qu'une macro d'événement provoque (AtteindreContrôle)
// passent dans une file à elle, imbriquée, que l'action attend. Il garde aussi les propriétés définies par macro (R9) et lit
// les valeurs du formulaire ([Formulaires]!, R11).
import type { SqlValue } from '../../shared/coerce';
import { CANCELLABLE, readEvent, type EventArgs, type EventName } from '../../shared/design/events';
import { flattenControls, type ControlDef, type DesignDoc } from '../../shared/design/model';
import { sameName } from '../../shared/field-types';
import type { Value } from '../../shared/expr/ast';
import { bool, num, str } from '../../shared/expr/library';
import type { SourceInfo } from '../../shared/record-source';
import { runEvent } from '../macro/macro-shell';
import { controlValues, envValue, FAILED, fieldValues, type CalcResult, type CalcValue } from './calc';
import type { FormInstance, RecordTarget, SettableProperty } from './form-instances';
import { applies } from './run-model';
import type { FormRecords, RecordEvents } from './record-controller';

const NO_INFO: SourceInfo = { fields: [], updatable: false, parameters: [] };
/** A control event that throws (not a macro's failure: runEvent shows those): logged, and the chain goes on. */
const failed = (e: unknown): false => { console.error(e); return false; };

/** What the running view does for a macro's form actions (the registered instance passes them on). */
export type FormOps = Omit<FormInstance, 'name' | 'tabId' | 'value' | 'setProperty' | 'property' | 'activeControl' | 'previousControl' | 'newRecord' | 'dirty' | 'formProp' | 'setFormProp' | 'recordsRequest'>;
/** Runtime properties (R9), by control name: a ControlDef property (`Visible`…) or its geometry (`left`…), as stored. */
export type Overrides = Readonly<Record<string, Readonly<Record<string, unknown>>>>;
const PROPS: Partial<Record<SettableProperty, string>> = { enabled: 'Enabled', visible: 'Visible', locked: 'Locked', foreColor: 'ForeColor', backColor: 'BackColor', caption: 'Caption', rowSource: 'RowSource' };
const GEOMETRY = new Set(['left', 'top', 'width', 'height']);

/** The design with its runtime properties: copies of the controls that have some (the others, and their sections, unchanged). */
export function withOverrides(doc: DesignDoc, o: Overrides): DesignDoc {
  if (!Object.keys(o).length) return doc;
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

export class FormEvents {
  /** Set once On Open has let the form open. */
  records: FormRecords | null = null;
  /** The running view's values for a bare [Name] (the new record's defaults, unbound controls, calculated controls); before it
   *  shows, the record's. */
  view: { stored(): Record<string, SqlValue>; extra(): Record<string, CalcValue>; results(): Record<string, CalcResult> } | null = null;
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
    if (this.macros > 0) {
      const run = this.nested.then(fn).catch(failed);
      this.nested = run;
      return run;
    }
    return this.queue(fn);
  }

  /** On Key Down: a key of the user, never raised by a macro, so always on the form's own chain (after the events raised before it), never
   *  nested in an event macro running meanwhile (its own On Key Down for the key before). A record's first change waits for it once it
   *  runs: Access raises On Key Down before On Dirty (measured). */
  keyDown(c: ControlDef, args: EventArgs): Promise<boolean> {
    return this.queue(() => { const p = this.raise('OnKeyDown', c, args); this.keying = p; return p; });
  }
  private keying: Promise<unknown> = Promise.resolve();

  private queue(fn: () => Promise<boolean>): Promise<boolean> {
    this.queued++;
    const run = this.chain.then(() => this.inserting).then(async () => {
      this.running++;
      try { return await fn(); } finally { this.running--; }
    }).catch(failed).finally(() => { this.queued--; });
    this.chain = run;
    return run;
  }

  /** What a save or a move asked by the user waits for first (null: nothing). Inside a control's event (its macro saving the
   *  record) nothing is waited for: the event would wait for itself. */
  idle(): Promise<unknown> | null {
    return this.running > 0 || this.macros > 0 || (!this.queued && !this.insertPending) ? null : this.chain.then(() => this.inserting);
  }
  /** A control's event is running (its macro asks for a save: the control's own events are not raised again). */
  get busy(): boolean { return this.running > 0; }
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
  async start(formFocus = false): Promise<void> {
    this.loaded = true;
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
