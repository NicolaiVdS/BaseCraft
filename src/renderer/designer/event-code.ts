// Create Event Code (right-click menu of a control, a section or the background): the default event of the clicked object gets
// the [Event Procedure] binding when it has none, and the object's code-behind module opens on that procedure.
import { EVENTS, readEvent, sectionName, type EventName } from '../../shared/design/events';
import type { ControlKind, DesignDoc } from '../../shared/design/model';
import { PROPERTY_CATALOG } from '../../shared/design/properties';
import { EVENT_PROCEDURE, procedureName } from '../../shared/python/code-behind';
import { findControl, type DesignerAction, type PropTarget, type Selection } from './designer-model';
import { viewCode } from './view-code';
import { i18n } from '../i18n';
import { eventSession, openEmbedded } from '../macro/embedded';
import { shellDispatch } from '../shell/modal-tab';

/** Access's default event by kind of control; the kinds not listed have no event. */
const DEFAULT: Partial<Record<ControlKind, EventName>> = {
  textBox: 'AfterUpdate', comboBox: 'AfterUpdate', listBox: 'AfterUpdate', checkBox: 'AfterUpdate', optionGroup: 'AfterUpdate', toggleButton: 'AfterUpdate',
  optionButton: 'AfterUpdate', commandButton: 'OnClick', label: 'OnClick', image: 'OnClick', subform: 'OnEnter', tabControl: 'OnChange',
};
const applies = (event: EventName, target: string, objectKind: 'form' | 'report'): boolean =>
  PROPERTY_CATALOG.some((d) => d.name === event && d.appliesTo.includes(target as never) && (!d.objects || d.objects.includes(objectKind)));

export interface EventCode { target: PropTarget; event: EventName; proc: string; set: DesignerAction | null; binding: ReturnType<typeof readEvent> }

/** What to do for `target` (a control by name, a section by index, or the object itself): the property to set (null when the event is
 *  already bound) and the procedure to open; null when the target has no event in this kind of object. A bound event that is not an event
 *  procedure (a macro, a `=call`) is left as it is (`binding` says which): the caller opens the code that is bound. */
export function eventCode(doc: DesignDoc, objectKind: 'form' | 'report', at: { control: string } | { section: number } | { doc: true }): EventCode | null {
  let target: PropTarget, event: EventName | undefined, owner: string | undefined, props: Record<string, unknown>;
  if ('control' in at) {
    const f = findControl(doc, at.control);
    if (!f) return null;
    const s = doc.sections[f.section]!;
    if (objectKind === 'report') return null;   // a report control has no event of its own here: nothing is bound behind the user's back (the section's Format is the section's)
    target = { kind: 'control', name: f.control.name }; event = DEFAULT[f.control.kind]; owner = f.control.name; props = f.control.props;
    if (event && !applies(event, f.control.kind, objectKind)) event = undefined;
  } else if ('section' in at) {
    const s = doc.sections[at.section];
    if (!s) return null;
    target = { kind: 'section', index: at.section }; owner = sectionName(s.kind, s.groupLevel); props = s.props;
    event = objectKind === 'report' ? 'OnFormat' : 'OnClick';
    if (!applies(event, s.kind, objectKind)) event = undefined;
  } else {
    target = { kind: 'doc' }; props = doc.props; event = objectKind === 'form' ? 'OnLoad' : 'OnOpen';
  }
  if (!event || !EVENTS.includes(event)) return null;
  const binding = readEvent(props[event]);
  return { target, event, proc: procedureName(objectKind, event, owner), binding, set: binding.kind !== 'none' ? null : { type: 'setProp', targets: [target], name: event, value: EVENT_PROCEDURE } };
}

/** Create Event Code: binds the event when it is not (one undoable edit; the procedure itself is created when the module opens, as Access's builder
 *  does, and stays if the binding is undone), then opens what is bound: the event procedure, the function a \ calls (in its module), a named macro
 *  or an embedded one (in the macro designer). Reads only when the event is already bound (a read-only design opens it too). */
export async function openEventCode(p: { doc: DesignDoc; objectKind: 'form' | 'report'; object: string; tabId: string; getDoc(): DesignDoc | null;
  at: Parameters<typeof eventCode>[2]; readOnly: boolean; send(a: DesignerAction): void; open(module: string, line: number): void }): Promise<void> {
  const ec = eventCode(p.doc, p.objectKind, p.at);
  if (!ec || (ec.set && p.readOnly)) return;
  if (ec.set) p.send(ec.set);
  const b = ec.binding;
  if (b.kind === 'python') return viewCode({ call: b.name }, p.objectKind, p.object, p.open);
  if (b.kind === 'macro') { void shellDispatch({ type: 'open', kind: 'macro', name: b.name.split('.')[0]!, mode: 'design' }); return; }
  if (b.kind === 'embedded') {
    const label = PROPERTY_CATALOG.find((d) => d.name === ec.event)!.labelKey;
    const where = ec.target.kind === 'control' ? ec.target.name : ec.target.kind === 'section' ? i18n.t(`designer.section.${p.doc.sections[ec.target.index]!.kind}`) : i18n.t(`tabs.kind.${p.objectKind}`);
    openEmbedded(shellDispatch, eventSession({ owner: p.tabId, title: i18n.t('macro.embedded.title', { object: p.object, control: where, event: i18n.t(label) }), def: b.def, target: ec.target, event: ec.event, doc: p.getDoc, dispatch: p.send }));
    return;
  }
  if (b.kind === 'other') return;   // a text kept as imported: nothing runs, nothing to open
  await viewCode({ proc: ec.proc }, p.objectKind, p.object, p.open);
}
