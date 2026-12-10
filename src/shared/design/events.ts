// Closed event list of stage B2 (spec 4.8, rulings R1-R3, R10), with the events the Access import asked for since, and how an event
// property is read. Pure module.
// An event property holds a macro name (`M` or `M.Sub`), an embedded macro (`{ embedded: MacroDef }`) or, from an import or a
// later version, any other text that is kept and shown as is and does nothing (stage D). Names are invariant: stored as written.
import { isValidObjectName } from '../field-types';
import type { Expr } from '../expr/ast';
import { parsePythonCall } from '../python/call-text';
import { EVENT_PROCEDURE } from '../python/code-behind';
import { validateMacro, type MacroDef } from '../macro/model';
import type { SectionKind } from './model';

export type EventName = 'OnOpen' | 'OnLoad' | 'OnCurrent' | 'OnClose' | 'BeforeInsert' | 'AfterInsert' | 'BeforeUpdate' | 'AfterUpdate' | 'OnDirty' | 'OnDelete'
  | 'BeforeDelConfirm' | 'AfterDelConfirm' | 'OnClick' | 'OnDblClick' | 'OnEnter' | 'OnExit' | 'OnGotFocus' | 'OnLostFocus' | 'OnChange' | 'OnNotInList' | 'OnKeyDown'
  | 'OnNoData' | 'OnFormat' | 'OnPrint' | 'OnPage' | 'OnRetreat' | 'OnError'
  | 'OnKeyUp' | 'OnKeyPress' | 'OnMouseDown' | 'OnMouseUp' | 'OnMouseMove' | 'OnMouseWheel' | 'OnTimer' | 'OnResize' | 'OnUnload' | 'OnActivate' | 'OnDeactivate' | 'OnApplyFilter' | 'OnUndo' | 'OnFilter';

/** The closed list, in catalogue order. */
export const EVENTS: readonly EventName[] = ['OnOpen', 'OnLoad', 'OnCurrent', 'OnClose', 'BeforeInsert', 'AfterInsert', 'BeforeUpdate', 'AfterUpdate', 'OnDirty',
  'OnDelete', 'BeforeDelConfirm', 'AfterDelConfirm', 'OnClick', 'OnDblClick', 'OnEnter', 'OnExit', 'OnGotFocus', 'OnLostFocus', 'OnChange', 'OnNotInList', 'OnKeyDown',
  'OnNoData', 'OnFormat', 'OnPrint', 'OnPage', 'OnRetreat', 'OnError',
  'OnKeyUp', 'OnKeyPress', 'OnMouseDown', 'OnMouseUp', 'OnMouseMove', 'OnMouseWheel', 'OnTimer', 'OnResize', 'OnUnload', 'OnActivate', 'OnDeactivate', 'OnApplyFilter', 'OnUndo', 'OnFilter'];

/** Events whose macro can cancel what they guard (R3: OnDblClick cannot, a BaseCraft control has no default double-click action; OnKeyDown
 *  cannot either: the key has acted by the time its code runs). */
export const CANCELLABLE: ReadonlySet<EventName> = new Set<EventName>(['OnOpen', 'BeforeInsert', 'BeforeUpdate', 'OnDirty', 'OnDelete', 'BeforeDelConfirm', 'OnExit', 'OnNoData',
  'OnFormat', 'OnPrint', 'OnUnload', 'OnApplyFilter', 'OnUndo', 'OnFilter']);

/** What an event gives its code beside Cancel, as Access's event procedures get it (Python's `event`), and whether the code may change the
 *  value. `response`: 0 goes on without the message, 1 shows it (Access's acDataErrContinue / acDataErrDisplay), 2 says the text was added
 *  to the list (acDataErrAdded, On Not In List only). `status` (After Del Confirm): 0 deleted, 1 cancelled by code, 2 by the user.
 *  `key_code`: the key as Windows numbers it; `shift`: 1 Shift + 2 Ctrl + 4 Alt. */
export const EVENT_ARGS: Partial<Record<EventName, Readonly<Record<string, 'read' | 'write'>>>> = {
  OnNotInList: { new_data: 'read', response: 'write' }, BeforeDelConfirm: { response: 'write' }, AfterDelConfirm: { status: 'read' },
  // KeyCode = 0 swallows the key (and its On Key Press), KeyAscii = 0 swallows the character, as Access's event procedures do
  OnKeyDown: { key_code: 'write', shift: 'read' }, OnKeyUp: { key_code: 'write', shift: 'read' }, OnKeyPress: { key_ascii: 'write' },
  // Button 1 left, 2 right, 4 middle; x and y in twips from the control's top left corner
  OnMouseDown: { button: 'read', shift: 'read', x: 'read', y: 'read' }, OnMouseUp: { button: 'read', shift: 'read', x: 'read', y: 'read' }, OnMouseMove: { button: 'read', shift: 'read', x: 'read', y: 'read' },
  OnMouseWheel: { page: 'read', count: 'read' },
  OnApplyFilter: { apply_type: 'read' },
  OnFilter: { filter_type: 'read' },   // 0 Filter By Form, 1 Advanced Filter/Sort (Access: acFilterByForm, acFilterAdvanced)
  OnError: { data_err: 'read', response: 'write' },   // a report's: the error number, and whether the message shows (1) or not (0)
};
export type EventArgs = Record<string, string | number>;

export interface EmbeddedEvent { embedded: MacroDef }
export type EventBinding = { kind: 'none' } | { kind: 'macro'; name: string } | { kind: 'embedded'; def: MacroDef } | { kind: 'python'; name: string; args: Expr[]; text: string } | { kind: 'procedure' } | { kind: 'other'; text: string };

/** `M` or `M.Sub`, each part a valid object name (a name has no dot, so the split is unambiguous). A leading `=` is a function call (Access): not a name. */
const isMacroRef = (s: string): boolean => { const parts = s.split('.'); return !s.startsWith('=') && parts.length <= 2 && parts.every(isValidObjectName); };
const isEmbedded = (v: unknown): v is EmbeddedEvent =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && 'embedded' in v && validateMacro(v.embedded).length === 0;

/** The binding an event property stands for (R1). The file is untrusted: any value is read without failing. */
export function readEvent(v: unknown): EventBinding {
  if (v === undefined || v === null || v === '') return { kind: 'none' };
  if (typeof v === 'string') {
    if (v === EVENT_PROCEDURE) return { kind: 'procedure' };   // B6: the function of the object's code-behind module
    if (isMacroRef(v)) return { kind: 'macro', name: v };
    const call = v.startsWith('=') ? parsePythonCall(v) : null;   // R1 (D2): `=name(args)` calls a Python function
    return call ? { kind: 'python', ...call, text: v } : { kind: 'other', text: v };
  }
  return isEmbedded(v) ? { kind: 'embedded', def: v.embedded } : { kind: 'other', text: '' };
}

/** What a value typed or built in the Property Sheet must satisfy ('' and undefined clear the event). Imported values are not checked. */
export function checkEventValue(v: unknown): 'badMacroName' | 'badEmbedded' | 'badFunctionCall' | null {
  if (v === undefined || v === '') return null;
  if (typeof v === 'string') return v === EVENT_PROCEDURE ? null : v.startsWith('=') ? (parsePythonCall(v) ? null : 'badFunctionCall') : isMacroRef(v) ? null : 'badMacroName';
  return isEmbedded(v) ? null : 'badEmbedded';
}

/** R10: Access's English section names, invariant in both languages; `n` is the group level, from 0. */
export function sectionName(kind: SectionKind, groupLevel = 0): string {
  switch (kind) {
    case 'pageHeader': return 'PageHeaderSection';
    case 'pageFooter': return 'PageFooterSection';
    case 'groupHeader': return `GroupHeader${groupLevel}`;
    case 'groupFooter': return `GroupFooter${groupLevel}`;
    default: return kind[0]!.toUpperCase() + kind.slice(1);   // formHeader -> FormHeader, detail -> Detail, reportFooter -> ReportFooter
  }
}

