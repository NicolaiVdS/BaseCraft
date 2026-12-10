import { beforeEach, expect, it, vi } from 'vitest';
import type { EventBinding } from '../../shared/design/events';
import type { DesignDoc } from '../../shared/design/model';
import type { EventContext } from '../macro/engine';

const runs: { binding: EventBinding; ctx: EventContext; done(cancel: boolean): void }[] = [];
let acting = true;   // the running event's code is doing something (a form action): what is raised then is its own
vi.mock('../macro/macro-shell', () => ({
  runEvent: (binding: EventBinding, ctx: EventContext) => new Promise<boolean>((done) => { runs.push({ binding, ctx, done }); }),
  macroActing: () => acting,
}));
const { FormEvents, withOverrides } = await import('./form-events');

const ctl = { kind: 'textBox' as const, name: 'Nom', left: 0, top: 0, width: 1, height: 1, props: { OnExit: 'MSortie', OnClick: '=Fonction(' } };
const doc = (props: Record<string, unknown>): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props, sections: [{ kind: 'detail', height: 1, props: {}, controls: [ctl] }] });
const base = { locale: 'fr-FR', lang: 'fr' as const, now: () => new Date() };
const tick = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { runs.length = 0; acting = true; });

it('raises only events bound to a macro, with the form or the control as its object', async () => {
  const h = new FormEvents(doc({ BeforeUpdate: 'MAvant' }), 'F', base);
  expect(await h.raise('OnClick', ctl)).toBe(false);   // text kept as imported: does nothing (R1)
  expect(await h.raise('OnLoad')).toBe(false);
  expect(runs).toHaveLength(0);
  const exit = h.raise('OnExit', ctl);
  expect(runs[0]!.ctx).toMatchObject({ object: { kind: 'form', name: 'F' }, event: 'OnExit', control: 'Nom', cancellable: true });
  runs[0]!.done(true);
  expect(await exit).toBe(true);
});

it('record events: only those the form has; On Current waits for On Load', async () => {
  const h = new FormEvents(doc({ BeforeUpdate: 'MAvant', OnCurrent: 'MCourant' }), 'F', base);
  const ev = h.recordEvents();
  expect(Object.keys(ev).sort()).toEqual(['beforeUpdate', 'current']);
  ev.current!();
  expect(runs).toHaveLength(0);   // before On Load
  void h.start();   // no records: not ready, no On Current yet
  ev.current!();
  expect(runs.map((r) => r.ctx.event)).toEqual(['OnCurrent']);
});

it('On Dirty: alone on an existing record, after Before Insert on a new one; an event\'s arguments reach its code and come back', async () => {
  const h = new FormEvents(doc({ BeforeInsert: 'MInsert', OnDirty: 'MDirty', BeforeDelConfirm: 'MConfirm' }), 'F', base);
  const ev = h.recordEvents();
  const dirty = ev.dirty!();
  await tick();   // after the On Key Down running, if any
  expect(runs.map((r) => r.ctx.event)).toEqual(['OnDirty']);
  expect(runs[0]!.ctx.cancellable).toBe(true);
  runs[0]!.done(true);
  expect(await dirty).toBe(false);   // cancelled: the change is undone
  const insert = ev.beforeInsert!();
  await tick();
  expect(runs.map((r) => r.ctx.event)).toEqual(['OnDirty', 'BeforeInsert']);
  runs[1]!.done(false);
  await tick();
  expect(runs.map((r) => r.ctx.event)).toEqual(['OnDirty', 'BeforeInsert', 'OnDirty']);   // Access's order (measured)
  runs[2]!.done(false);
  expect(await insert).toBe(true);
  const args = { response: 1 };
  const confirm = h.raise('BeforeDelConfirm', undefined, args);
  runs[3]!.ctx.args!.response = 0;   // what its code does through Python's event
  runs[3]!.done(false);
  expect(await confirm).toBe(false);
  expect(args.response).toBe(0);
});

it('the form\'s own On Got Focus before the first On Current, only when no control can take the focus', async () => {
  void new FormEvents(doc({ OnGotFocus: 'MFocus' }), 'F', base).start();
  await tick();
  expect(runs).toHaveLength(0);
  void new FormEvents(doc({ OnGotFocus: 'MFocus' }), 'F', base).start(true);
  expect(runs.map((r) => r.ctx.event)).toEqual(['OnGotFocus']);
});

it('a control\'s events run one after another, after a Before Insert under way; a save waits for them, unless asked from inside one', async () => {
  const h = new FormEvents(doc({ BeforeInsert: 'MInsert' }), 'F', base);
  expect(h.idle()).toBeNull();
  const insert = h.recordEvents().beforeInsert!();
  const order: string[] = [];
  const a = h.serial(async () => { order.push('a'); expect(h.busy).toBe(true); expect(h.idle()).toBeNull(); return true; });
  const b = h.serial(async () => { order.push('b'); return false; });
  const idle = h.idle();
  expect(idle).not.toBeNull();
  await tick();
  expect(order).toEqual([]);   // Before Insert first
  runs[0]!.done(false);
  expect(await insert).toBe(true);
  expect([await a, await b]).toEqual([true, false]);
  await idle;
  expect(order).toEqual(['a', 'b']);
  expect(h.idle()).toBeNull();
});

it('control events raised while an event macro runs nest inside it (R6), on its own chain', async () => {
  const h = new FormEvents(doc({}), 'F', base);
  const order: string[] = [];
  const outerBusy = h.serial(async () => { order.push('queued before'); return true; });
  await outerBusy;
  const exit = h.raise('OnExit', ctl);   // its macro is running
  const inner = h.serial(async () => { order.push('inner'); return true; });
  expect(h.idle()).toBeNull();   // a save asked by the macro never waits for the outer queue
  await h.drain();
  expect(order).toEqual(['queued before', 'inner']);   // before the macro ends
  runs[0]!.done(false);
  expect(await exit).toBe(false);
  expect(await inner).toBe(true);
  const after = h.serial(async () => { order.push('after'); return true; });
  await h.drain();
  expect(await after).toBe(true);
  expect(order).toEqual(['queued before', 'inner', 'after']);
});

it('an event of the user raised while an event runs waits for it, in order; only what its code does itself nests', async () => {
  const h = new FormEvents(doc({}), 'F', base);
  const order: string[] = [];
  const exit = h.serial(() => h.raise('OnExit', ctl));   // its code is running, in its turn
  await tick();
  expect(runs).toHaveLength(1);
  acting = false;
  const key = h.serial(async () => { order.push('user'); return true; });   // a key typed meanwhile
  await tick();
  expect(order).toEqual([]);   // waits for the running event
  acting = true;
  const own = h.serial(async () => { order.push('own'); return true; });   // a focus its code gave
  await own;
  expect(order).toEqual(['own']);
  runs[0]!.done(false);
  await exit;
  await key;
  expect(order).toEqual(['own', 'user']);
});

it('subsLoaded: at once with no subform loading, else once the last one is done (Access loads them before their master)', async () => {
  const h = new FormEvents(doc({}), 'F', base);
  let done = false;
  await h.subsLoaded();
  h.subLoading(true);
  h.subLoading(true);
  void h.subsLoaded().then(() => { done = true; });
  h.subLoading(false);
  await tick();
  expect(done).toBe(false);
  h.subLoading(false);
  await tick();
  expect(done).toBe(true);
});

it('a control event that throws resolves false (the chain goes on) and its error is logged, not swallowed', async () => {
  const h = new FormEvents(doc({}), 'F', base);
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const boom = new Error('boom');
  expect(await h.serial(async () => { throw boom; })).toBe(false);
  const exit = h.raise('OnExit', ctl);   // nested, inside a macro
  expect(await h.serial(async () => { throw boom; })).toBe(false);
  runs.at(-1)!.done(false);
  await exit;
  expect(logged.mock.calls).toEqual([[boom], [boom]]);
  logged.mockRestore();
});

it('SetProperty keeps runtime properties (R9) and the views get copies of those controls only', async () => {
  const { withOverrides } = await import('./form-events');
  const other = { ...ctl, name: 'Ville', props: {} };
  const d: DesignDoc = { formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 1, props: {}, controls: [ctl, other] }] };
  const h = new FormEvents(d, 'F', base);
  let told = 0;
  h.subscribe(() => { told++; });
  h.setProperty('nom', 'visible', { t: 'bool', v: false });
  h.setProperty('Nom', 'width', { t: 'num', v: 567 });
  expect(told).toBe(2);
  expect(() => h.setProperty('Absent', 'visible', { t: 'bool', v: false })).toThrow('bc:notFound||Absent');
  expect(() => h.setProperty('Nom', 'caption', { t: 'str', v: 'x' })).toThrow('bc:propertyNotSupported');   // a text box has no Caption
  expect(() => h.setProperty('Nom', 'rowSource', { t: 'str', v: 'SELECT 1' })).toThrow('bc:propertyNotSupported');   // nor a Row Source: only a combo or list box has
  const shown = withOverrides(d, h.overrides);
  const [nom, ville] = shown.sections[0]!.controls;
  expect(nom).toMatchObject({ width: 567, props: { Visible: false } });
  expect(ctl.props).not.toHaveProperty('Visible');   // the design is left as it is
  expect(ville).toBe(other);
  expect(withOverrides(d, {})).toBe(d);
});

it('value: a control, else a field of the current record, with what is typed; else unknownField', () => {
  const h = new FormEvents(doc({}), 'F', base);
  h.view = { stored: () => ({}), extra: () => ({ Nom: { t: 'str', v: 'Dupont' } }), results: () => ({}) };
  expect(h.value('nom')).toEqual({ t: 'str', v: 'Dupont' });
  expect(() => h.value('Absent')).toThrow(expect.objectContaining({ code: 'unknownField' }));
});

it('a Python call (=f()) counts as bound: has() is true and raise() runs it', async () => {
  const c = { ...ctl, props: { OnClick: '=marquer()' } };
  const h = new FormEvents(doc({}), 'F', base);
  expect(h.has('OnClick', c)).toBe(true);
  void h.raise('OnClick', c);
  expect(runs[0]!.binding).toMatchObject({ kind: 'python', name: 'marquer' });
});

it('an [Event Procedure] is raised like a macro (B6)', () => {
  const h = new FormEvents(doc({ OnLoad: '[Event Procedure]' }), 'F', base);
  expect(h.has('OnLoad')).toBe(true);
  void h.raise('OnLoad');
  expect(runs[0]!.binding).toEqual({ kind: 'procedure' });
});

it('a form shown in a subform control says where it is: its events carry the path of that instance (Python `me`, `me.parent`)', () => {
  const sub = new FormEvents(doc({ OnLoad: '[Event Procedure]' }), 'Lignes', base, 'Clients\x1fSub');
  void sub.raise('OnLoad');
  expect(runs[0]!.ctx.object).toEqual({ kind: 'form', name: 'Lignes' });
  expect(runs[0]!.ctx.path).toBe('Clients\x1fSub');
  const top = new FormEvents(doc({ OnLoad: '[Event Procedure]' }), 'Clients', base);
  void top.raise('OnLoad');
  expect(top.path).toBe('Clients');
  expect(runs[1]!.ctx.path).toBeUndefined();
});

it('the properties of the runtime table are set by code and read back, checked against the catalogue', () => {
  const combo = { kind: 'comboBox' as const, name: 'Liste', left: 0, top: 0, width: 1, height: 1, props: {} };
  const d: DesignDoc = { formatVersion: '1.0', recordSource: null, props: { TimerInterval: 500 }, sections: [{ kind: 'detail', height: 1, props: {}, controls: [combo, ctl] }] };
  const h = new FormEvents(d, 'F', base);
  expect(h.namedProp(null, 'timer_interval')).toEqual({ t: 'num', v: 500 });
  h.setNamedProp(null, 'TimerInterval', { t: 'num', v: 0 });
  expect(h.timer).toBe(0);
  h.setNamedProp('Liste', 'list_rows', { t: 'str', v: '25' });
  expect(h.namedProp('Liste', 'ListRows')).toEqual({ t: 'num', v: 25 });
  expect(withOverrides(d, h.overrides).sections[0]!.controls[0]!.props.ListRows).toBe(25);
  h.setNamedProp(null, 'RecordsetType', { t: 'num', v: 2 });
  expect(h.recordsetType).toBe('snapshot');
  expect(withOverrides(d, h.overrides).props.RecordsetType).toBe('snapshot');
  expect(() => h.setNamedProp('Liste', 'ListRows', { t: 'num', v: 999 })).toThrow('bc:badValue');
  expect(() => h.setNamedProp('Nom', 'ListRows', { t: 'num', v: 5 })).toThrow('bc:propertyNotSupported');   // a text box has no list
  expect(() => h.setNamedProp(null, 'ListRows', { t: 'num', v: 5 })).toThrow('bc:propertyNotSupported');
  expect(() => h.setNamedProp('Absent', 'ListRows', { t: 'num', v: 5 })).toThrow('bc:notFound||Absent');
});

it('a multi-select list box keeps the rows picked in the form, never as a value', () => {
  const lst = { kind: 'listBox' as const, name: 'Liste', left: 0, top: 0, width: 1, height: 1, props: { MultiSelect: 'extended' } };
  const one = { kind: 'listBox' as const, name: 'Une', left: 0, top: 0, width: 1, height: 1, props: {} };
  const d: DesignDoc = { formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 1, props: {}, controls: [lst, one] }] };
  const h = new FormEvents(d, 'F', base);
  expect(h.picksOf('Liste')).toEqual([]);
  h.setPick('Liste', 3, true); h.setPick('liste', 1, true); h.setPick('Liste', 3, true);
  expect(h.picksOf('Liste')).toEqual([1, 3]);
  h.setPick('Liste', 1, false);
  expect(h.picksOf('Liste')).toEqual([3]);
  expect(() => h.picksOf('Une')).toThrow('bc:propertyNotSupported');   // Multi Select None
  expect(() => h.picksOf('Absente')).toThrow('bc:notFound||Absente');
});
