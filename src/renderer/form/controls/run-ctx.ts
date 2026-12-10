// Contexte d'exécution partagé par les contrôles d'un formulaire en mode Formulaire : enregistrement courant, résultats des calculs,
// erreurs, saisie et événements clavier/focus (fournis par la vue).
import type { TFunction } from 'i18next';
import { createContext, type CSSProperties, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';
import type { CellInput, SqlValue } from '../../../shared/coerce';
import type { EventName } from '../../../shared/design/events';
import type { ControlDef, SectionDef } from '../../../shared/design/model';
import { sameName } from '../../../shared/field-types';
import type { Value } from '../../../shared/expr/ast';
import { infoOf, num, str, toText } from '../../../shared/expr/library';
import type { RecordSourceRef, SourceField, SourceInfo } from '../../../shared/record-source';
import { editText } from '../../datasheet/cell-texts';
import type { LookupList } from '../../datasheet/datasheet-cells';
import type { LookupData } from '../../../shared/api';
import type { ComboOption } from '../../shell/combobox-model';
import { typedValue, type CalcResult } from '../calc';
import type { FormInstance } from '../form-instances';
import { boundField, controlTexts, isUnbound } from '../control-values';
import { rowOfText, rowOfValue } from '../row-source';
import type { FormRecords, RecordSnapshot } from '../record-controller';
import { twipsToPx } from '../../designer/units';
import { controlStyle, prop, type ThemeCtx } from '../run-model';

export interface RunCtx {
  selected?: boolean;                    // E6b: the current record is the selected record (a macro's RunMenuCommand selectRecord)
  snap: RecordSnapshot;
  info: SourceInfo | null;
  results: Record<string, CalcResult>;   // the current record's calculated controls (empty until computed)
  defaults: Record<string, SqlValue>;    // the new record's default values, by source field (shown until typed over)
  display: { locale: string; lang: 'fr' | 'en'; fourDigitYear?: boolean };
  t: TFunction;
  focused: string | null;
  errors: Record<string, string>;        // control name -> message shown under it
  stops: Set<string>;                    // Tab stops (tabIndex 0); other controls take the focus by click only
  labels: Record<string, string>;        // layout labels detached from their control: label name -> control name (layoutLabels)
  id(name: string): string;              // the control's DOM id
  edit(f: SourceField, input: CellInput): void;
  unbound: Record<string, UnboundValue>;   // unbound inputs' values, by control name (kept across records)
  editUnbound(c: ControlDef, value: Value, text?: string): void;
  /** An unbound input's value as a link field (Link Master Fields names a control): undefined when `name` is no such control. */
  linkControl(name: string): SqlValue | undefined;
  events(c: ControlDef): { onFocus(): void; onBlur(e: FocusEvent): void; onKeyDown(e: KeyboardEvent): void; onMouseDown?(e: { target: EventTarget | null }): void; onClick?(e?: { detail: number }): void; onDoubleClick?(): void };
  givenBack(n: string): boolean;               // the focus given back to n (a box closed, a ribbon command, its Exit cancelled): its selection kept
  /** The form's event (no control) or the control's, after those raised before it; resolves true when its macro cancels it. */
  raise(event: EventName, control?: string): Promise<boolean>;
  input(c: ControlDef): void;                  // typed in a text box or a combo: On Change, its update events when it is left
  /** The values ticked in a multivalued control (MultiValues): an edit of the record, written with it. */
  editMulti(c: ControlDef, values: SqlValue[]): void;
  /** « Edit List Items » of a combo box that inherits its field's list of values: opens the box that changes the field's list; undefined when this user cannot (no designers: a runtime base, a browser; a read-only base) or the list is not the field's. */
  editList?(c: ControlDef): (() => void) | undefined;
  update(c: ControlDef, apply: () => void): void;   // a value chosen at once (check box, option group, list, a combo's pick): Before / After Update
  pages: Record<string, number>;          // the page shown of each tab control (the first by default)
  setPage(tabControl: string, page: number): void;
  picks: Readonly<Record<string, readonly number[]>>;   // the rows picked in each multi-select list box (never stored)
  setPicks(name: string, rows: readonly number[]): void;
  /** Read the next rows of a long list (a list box scrolled to its end), or the row of a value beyond the rows read (a combo box showing it). */
  moreRows?: (name: string) => void; valueRow?: (name: string, value: SqlValue) => void;
  lists: Record<string, ListState>;       // each combo and list box's rows, by control name (absent until read)
  typed: Record<string, string>;          // a bound combo's text typed that matched no row, by control name (its entry while it is the pending value)
  setTyped(name: string, text: string | undefined): void;
  sub?: SubformHost;                      // what the form's subform controls need from it (Task 11)
  print?: boolean;                        // a row of the print-all block: no side effect (a subform and a chart are static frames)
  other?: boolean;                        // another row of Continuous Forms or the datasheet: shown, not current
  chart?: { source: RecordSourceRef | null; params?: Record<string, CellInput>; version: number };   // what the chart controls need: the form's own record source and its parameter values
}

/** The master form, for its subform controls. */
export interface SubformHost {
  records: FormRecords;                   // its records: their link values, leave hooks
  ancestors: string[];                    // its name and the forms above it (a subform already among them is recursive)
  path: string;                           // where its form is for Python (FormEvents.path): a subform's is this, then its control's name
  readOnly: boolean; active: boolean; region: string;
  root: RefObject<HTMLDivElement>;        // the master's form: the focus leaving a subform toward it saves the subform's record
  enter(name: string): Promise<boolean>;  // the focus entering a subform: the master's record saved first (refused: focus back on it)
  register(name: string, api: RunnerApi | null): void;
  instance(name: string, form: FormInstance | null): void;   // its subform's form as Python reaches it (Me.Sub.Form), from that form's On Open on
  loading(on: boolean): void;             // a subform control's form will load / has started (or will not show): the master's On Load waits for it
  exit(name: string, dir: 1 | -1): void;  // out of the subform (Ctrl+Tab, Tab past its last control): the master's next or previous stop
  focusOf(name: string): void;            // the focus is in the subform: the master's control focused, for its commands
  filterOf(name: string, has: boolean): void;   // the subform (or the one the focus is in, inside it) is filtered: Toggle Filter
  dirtyOf(name: string, sources: RecordSourceRef[]): void;   // the subform's sources with a record being edited (its own, deeper ones): the master's tab
  leavePage(tabControl: string, page: number): Promise<boolean>;   // the page left: its subforms saved first (false: refused)
  follow(name: string): Promise<void>;    // a subform on a page not shown, reached by code: it reads its rows for the master's record first
}

/** Inside a tab control's page not shown (or a subform there): its subforms stay loaded but do not follow the master's moves, until the page shows or code reaches them. */
export const HiddenPage = createContext(false);

/** A form running (a subform), as its master drives it. */
export interface RunnerApi {
  run(cmd: string): void;                 // a record command (ribbon), on the form that has the focus: this one or one of its subforms
  leave(reason: 'mode' | 'close'): Promise<boolean>;   // its record saved (or discarded on demand), its subforms' first
  save(): Promise<boolean>;               // its subforms' records, then its own, with the refusal message box
  focusIn(): void;                        // the focus on its last control, else its first stop
  layoutDirty(): boolean;                 // datasheet column widths dragged here or in its subforms, not yet saved
  saveLayout(): Promise<boolean>;         // those widths saved in each form (its subforms' first); false: a save failed
  dropLayout(): void;                     // those widths forgotten
  requery(ask: boolean): Promise<boolean>;   // Requery (its master's): read again, its record saved first, its subforms too; ask: Shift+F9 (its parameters asked again)
  follow(): Promise<void>;                // its rows read for the master's record now, if they are not already (a subform on a page not shown)
}

/** A combo or list box's rows (LookupData with the text of each value), what AutoExpand compares, and how the reading went. */
/** `cells`: every column of every row (hidden ones too), what Python's column(n) reads. */
export interface ListState { data: LookupList; options: ComboOption[]; truncated: boolean; cells: SqlValue[][]; error?: unknown;
  /** A list cut at its row limit: whether the source has a row whose first shown column is this text (the rows read are not all of them): its bound value. */
  check?: (text: string) => Promise<{ value: SqlValue } | null>;
  /** A list cut at its row limit: the next rows (`done`: none left), and the row of a bound value stored or picked beyond the rows read. */
  more?: () => Promise<{ rows: LookupData['rows']; cells: SqlValue[][]; done: boolean }>; byValue?: (v: SqlValue) => Promise<{ rows: LookupData['rows']; cells: SqlValue[][] }>;
  /** The list is its field's (Inherit Value List) and the field allows Edit List Items: the table and field the dialog changes. */
  edit?: { table: string; field: string } }
export const NO_LIST: ListState = { data: { rows: [], widths: [], text: new Map() }, options: [], truncated: false, cells: [] };

/** An unbound input's value, and the text typed in a text box (shown as typed). */
export interface UnboundValue { value: Value; text?: string }

/** The text an unbound text box shows. */
export function unboundText(c: ControlDef, x: RunCtx): string {
  const u = x.unbound[c.name];
  return !u ? '' : u.text ?? (u.value === null ? '' : toText(u.value, infoOf(x.display.locale)));
}

/** The navigation bar's note on a source that is not updatable (a Totals query, a join without a key table). */
export const readOnlyNote = (x: RunCtx): string | undefined => (x.info && !x.info.updatable ? x.t('form.readOnlySource') : undefined);

export interface CtlProps { c: ControlDef; x: RunCtx; style: CSSProperties }

/** The control's bound field, with its stored value and its pending typed input (undefined: none). */
export function fieldOf(c: ControlDef, x: RunCtx): { f: SourceField; stored: SqlValue; pending: CellInput | undefined } | null {
  const f = x.info ? boundField(c, x.info) : null;
  if (!f || !x.info) return null;
  const stored = Object.hasOwn(x.defaults, f.name) ? x.defaults[f.name] : x.snap.values[x.info.fields.indexOf(f)] ?? null;
  return { f, stored, pending: Object.hasOwn(x.snap.pending, f.name) ? x.snap.pending[f.name] : undefined };
}

/** The control has an attached label, or a layout label (x.labels), as its accessible name; otherwise its name is. */
export const hasLabel = (c: ControlDef, x: RunCtx): boolean =>
  (c.children ?? []).some((k) => k.kind === 'label') || Object.values(x.labels).some((n) => sameName(n, c.name));

/** The control a layout label belongs to, in the label's section: the label is linked to it and hidden with it. */
export function labelTarget(c: ControlDef, section: SectionDef, x: RunCtx): ControlDef | undefined {
  if (!Object.hasOwn(x.labels, c.name)) return undefined;   // never Object.prototype's: a control may be named constructor, toString…
  const n = x.labels[c.name];
  return section.controls.find((k) => sameName(k.name, n));
}

/** Attributes every focusable control carries: id, test id, accessible name without a label, tooltip, tab stop, error link, focus and keys. */
export function ctlAttrs(c: ControlDef, x: RunCtx) {
  const err = x.errors[c.name];
  const tip = prop(c, 'ControlTipText');
  return {
    id: x.id(c.name), 'data-testid': `form-ctl-${c.name}`, 'data-ctl': c.name, tabIndex: x.stops.has(c.name) ? 0 : -1,
    ...(hasLabel(c, x) ? {} : { 'aria-label': c.name }),
    ...(typeof tip === 'string' && tip ? { title: tip } : {}),
    ...(err !== undefined ? { 'aria-invalid': true } : {}),
    ...describedBy(c, x),
    ...x.events(c),
  };
}

/** The control's error and its list's reading error (form.list.sourceError), shown under it. */
function describedBy(c: ControlDef, x: RunCtx): { 'aria-describedby'?: string } {
  const ids = [x.errors[c.name] !== undefined && `${x.id(c.name)}-err`, x.lists[c.name]?.error !== undefined && `${x.id(c.name)}-note`].filter(Boolean);
  return ids.length ? { 'aria-describedby': ids.join(' ') } : {};
}

const rawOf = (v: Value, locale: string): CellInput => (v === null ? null : v.t === 'num' || v.t === 'str' ? v.v : toText(v, infoOf(locale)));

/** The row a combo or list box stands on (-1: none) and the text it shows: the row's first visible column, else the value as is
 *  (a value not in the list, a text typed). A calculated one shows its result; one bound to an unknown field, #Name?. */
export function listCurrent(c: ControlDef, x: RunCtx): { row: number; text: string } {
  const { data } = x.lists[c.name] ?? NO_LIST;
  const at = (row: number, other: string) => ({ row, text: row >= 0 ? data.rows[row].display[0] ?? '' : other });
  if (isUnbound(c)) {
    const u = x.unbound[c.name];
    if (!u) return { row: -1, text: '' };
    if (u.text !== undefined) return at(rowOfText(data, u.text), u.text);
    const raw = rawOf(u.value, x.display.locale);
    return at(rowOfValue(data, raw, String), raw === null ? '' : String(raw));
  }
  if (x.snap.status !== 'ready') return { row: -1, text: '' };
  const src = prop(c, 'ControlSource');
  if (typeof src === 'string' && src.startsWith('=')) {
    const r = x.results[c.name];
    return { row: -1, text: !r ? '' : r.ok ? r.text : x.t(`form.calc.${r.code}`) };
  }
  const b = fieldOf(c, x);
  if (!b) return { row: -1, text: src ? x.t('form.calc.name') : '' };
  const editOf = (v: SqlValue) => editText(b.f, v, x.display.locale);
  if (b.pending !== undefined) {
    const typed = x.typed[c.name];
    if (typed !== undefined && typed === b.pending) return at(rowOfText(data, typed), typed);   // as typed, even a hidden bound value
    return at(rowOfValue(data, b.pending, editOf), b.pending === null ? '' : String(b.pending));
  }
  if (!x.lists[c.name]) return { row: -1, text: '' };   // the list is still being read: never a flash of the hidden bound N°
  return at(rowOfValue(data, b.stored, editOf), controlTexts(c, b.f, b.stored, undefined, x.display).display);
}

/** The value a bound control holds that no row of its long list shows (the list was cut at its row limit): its row is read on its own. */
export function beyondRows(c: ControlDef, x: RunCtx, row: number): SqlValue | undefined {
  if (row >= 0 || !x.lists[c.name]?.byValue || x.snap.status !== 'ready') return undefined;
  const b = fieldOf(c, x);
  const v = b ? (b.pending !== undefined ? b.pending : b.stored) : undefined;
  return v === null || v === undefined || v === '' ? undefined : (v as SqlValue);
}

/** A row chosen (row >= 0), else a text typed that is in no row: the field gets the row's bound value (as its edit text, as the
 *  datasheet's list does) or the text as typed; an unbound control keeps the value and the text it shows. */
export function listChoose(c: ControlDef, x: RunCtx, row: number, typed: string): void {
  const r = row >= 0 ? (x.lists[c.name] ?? NO_LIST).data.rows[row] : undefined;
  if (isUnbound(c)) {
    const v = r?.value ?? null;
    x.editUnbound(c, r ? (v === null ? null : typeof v === 'number' ? num(v) : str(String(v))) : typedValue(typed, x.display.locale), r ? r.display[0] ?? '' : typed);
    return;
  }
  const b = fieldOf(c, x);
  if (!b) return;
  x.setTyped(c.name, r ? undefined : typed);
  x.edit(b.f, r ? (r.value === null ? null : editText(b.f, r.value, x.display.locale)) : typed);
}

/** The tooltip only (controls that take no focus). */
export const tipOf = (c: ControlDef): { title?: string } => {
  const tip = prop(c, 'ControlTipText');
  return typeof tip === 'string' && tip ? { title: tip } : {};
};

/** The control's style inside a container (option group, tab control): positions relative to it. */
export function placed(c: ControlDef, origin: { left: number; top: number } | null, tc?: ThemeCtx): CSSProperties {
  const st = controlStyle(c, tc);
  return origin ? { ...st, left: twipsToPx(c.left - origin.left), top: twipsToPx(c.top - origin.top) } : st;
}
