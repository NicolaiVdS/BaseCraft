// The open forms and reports (B2): what [Forms]! / [Reports]! reach (R11) and what the macro actions act on. No React: a
// form view registers its instance at mount, before On Open, so [Forms]! works in its own events.
import { ExprRuntimeError, type Value } from '../../shared/expr/ast';
import { fail, fromSerial } from '../../shared/expr/library';
import { parseCanonical } from '../../shared/expr/parser';
import type { CellInput, SqlValue } from '../../shared/coerce';
import type { RecordsRequest } from './record-controller';
import { foldName, sameName } from '../../shared/field-types';
import { tempVars } from '../macro/temp-vars';

export type RecordTarget = 'previous' | 'next' | 'first' | 'last' | 'goTo' | 'new';
export type SettableProperty = 'enabled' | 'visible' | 'locked' | 'left' | 'top' | 'width' | 'height' | 'foreColor' | 'backColor' | 'caption' | 'value' | 'rowSource';
/** `asFormatted` (the Find dialog's « Rechercher les champs mis en forme », O2 R10): the text shown, else the stored value's text. */
export interface FindOptions { what: string; match: 'anywhere' | 'whole' | 'start'; matchCase: boolean; search: 'up' | 'down' | 'all'; onlyCurrentField: boolean; findFirst: boolean;
  asFormatted?: boolean }
/** The form properties Python reads and sets (Task 10); `bookmark` is the current record's key (null: none). */
export type FormProp = 'recordSource' | 'filter' | 'filterOn' | 'orderBy' | 'orderByOn' | 'caption' | 'dataEntry' | 'dirty' | 'newRecord' | 'openArgs' | 'bookmark';
/** A combo or list box as Python reads it: its row source text, every column of every row, the bound values, the row of the control's value (-1: none). */
export interface ListView { rowSource: string; rows: SqlValue[][]; bound: SqlValue[]; index: number }
export interface FormInstance {
  name: string; tabId: string;
  /** R11: the control (with the value being typed), else the source field, of the current record; else ExprRuntimeError('unknownField'). */
  value(control: string): Value;
  /** Python's `.text`: the text the control's box holds now. */
  text?(control: string): string;
  /** A control or field of the current record; rejects bc:readOnly, bc:notFound||<name>; fires no update event (R18). */
  setValue(target: string, v: Value): Promise<void>;
  /** D2: the runtime override, else the stored property, else the geometry (`value`: value(control)); throws bc:notFound||<name>. */
  property(control: string, p: SettableProperty): Value;
  /** D2: the name of the control holding the focus. */
  activeControl(): string | null;
  /** E6: [Form]![NewRecord]: the current record is the new one (not saved yet). */
  newRecord(): boolean;
  /** E6: [Form]![Dirty]: the current record has an uncommitted change, a value being typed included. */
  dirty(): boolean;
  /** E6: [Screen]![PreviousControl]: the control that had the focus before the one that has it now (null: none). */
  previousControl(): string | null;
  /** E6b: the current record is the selected record (until the current record changes). */
  selectRecord(): void;
  /** E6b: the selected record's values go to the record clipboard; throws bc:commandUnavailable when no record is selected. */
  copyRecord(): void;
  /** E6b: the copied values go into the current record as typed entries (not saved); rejects bc:commandUnavailable (no selected
   *  record, nothing copied), bc:readOnly. */
  pasteRecord(): Promise<void>;
  /** E6b: prints the current record (header, current detail, footer) through the system print dialog; rejects
   *  bc:commandUnavailable while another print runs, bc:printFailed. A cancelled dialog resolves. */
  printRecord(): Promise<void>;
  /** E6c: prints every record of the form (header, the detail once per record in the form's order and filter, footer), as Access's Print; an unbound
   *  form prints as printRecord; rejects bc:commandUnavailable for the datasheet view, more than 5000 records, or while another print runs. */
  printAll(): Promise<void>;
  /** R9 (`value`: as setValue); throws bc:propertyNotSupported, bc:notFound||<name>. */
  setProperty(control: string, p: SettableProperty, v: Value): void | Promise<void>;
  /** Rejects bc:cantGoToRecord (Access 2105). */
  goToRecord(r: RecordTarget, offset?: number): Promise<void>;
  /** Throws bc:notFound||<name>, bc:cantFocus (invisible or disabled); rejects bc:actionCancelled when the control left keeps
   *  the focus (its Before Update or On Exit cancelled). Resolves once the focus events it raised have run (R6). */
  goToControl(name: string): void | Promise<void>;
  /** GoToPage: the first control of page `page` (from 1) of the form, its pages being cut by its Page Break controls. */
  goToPage(page: number): void | Promise<void>;
  applyFilter(where: string): Promise<void>; showAllRecords(): Promise<void>;
  /** false: not found (Access shows a message, no failure). */
  find(o: FindOptions): Promise<boolean>;
  /** E6b: moves to the first (last; next or previous from the current one) record of the form's records, filter and sort as shown, for which
   *  the condition is true: false and no move when none. Rejects the expression's failure (does not parse, unknown field). */
  searchForRecord(where: string, record: 'previous' | 'next' | 'first' | 'last'): Promise<boolean>;
  /** The rows (0-based) picked in a multi-select list box, ascending; throws bc:notFound||<name>, bc:propertyNotSupported (no Multi Select). */
  picks(control: string): readonly number[];
  /** Picks or drops a row of a multi-select list box (Python's `selected(i, True)`); bc:badArgument for a row the list does not have. */
  setPick(control: string, row: number, on: boolean): Promise<void>;
  /** A property of the runtime table (runtime-props.ts) of the form (`control` null) or of a control; throws bc:propertyNotSupported, bc:notFound||<name>. */
  namedProp(control: string | null, name: string): Value;
  /** Sets it as code does (Python, SetValue, SetProperty): bc:badValue||<value> for a value the property does not take. */
  setNamedProp(control: string | null, name: string, v: Value | null): void;
  /** Task 10: a form property as Python reads it; throws bc:propertyNotSupported for an unknown one. */
  formProp(p: FormProp): Value;
  /** Task 10: sets it (a record source, sort or filter re-queries; dirty = false saves; bookmark moves to that record); rejects
   *  bc:propertyNotSupported (new record, open args), bc:badArgument, bc:cantGoToRecord (no record with that bookmark). */
  setFormProp(p: FormProp, v: Value): Promise<void>;
  /** Task 10: the records as a Python Recordset reads them (source, sort, filters, Where Condition, parameters); null: unbound. */
  recordsRequest(): RecordsRequest | null;
  /** Task 10: the combo or list box `control`; rejects bc:notFound||<name>, bc:propertyNotSupported (not a list). */
  list(control: string): Promise<ListView>;
  /** Task 10: the form of the subform control `control` (Me.Sub.Form); null when it has none (not shown, no form). */
  subform(control: string): FormInstance | null;
  /** Before code reaches it: a subform on a tab page not shown reads its rows for the current record (it does not follow the moves while hidden). */
  followSubform?(control: string): Promise<void>;
  /** None: the form's records; a list: its rows; a subform: its records. */
  requery(control?: string): Promise<void>;
  /** A refused save rejects bc:saveRefused. A save, a move, a requery or a delete asked while a Before Update / Before Insert
   *  of the form runs rejects bc:saveDuringEvent (Access 2115). */
  saveRecord(): Promise<void>; undoRecord(): void; deleteRecord(warnings: boolean): Promise<void>; refreshRecord(): Promise<void>;
}
export interface ReportInstance { name: string; value(control: string): Value }

const forms: FormInstance[] = [];
const reports: ReportInstance[] = [];
/** Instances whose On Open, On Load and first On Current have run. */
const ready = new WeakSet<FormInstance>();
const waiting: { name: string; resolve(f: FormInstance): void; reject(e: Error): void }[] = [];

/** Adds `x`, replacing one of the same name; the release removes `x` only (not a later instance of the same name). */
function register<T extends { name: string }>(list: T[], x: T): () => void {
  const i = list.findIndex((o) => sameName(o.name, x.name));
  if (i >= 0) list.splice(i, 1);
  list.push(x);
  return () => { const j = list.indexOf(x); if (j >= 0) list.splice(j, 1); };
}

/** At mount, before On Open; a second registration under the same name replaces the first. */
export const registerForm = (f: FormInstance): (() => void) => register(forms, f);
/** While the report is being laid out (its events and its own expressions). */
export const registerReport = (r: ReportInstance): (() => void) => register(reports, r);
/** Joins a form's name and the names of the subform controls down to an instance (`Top␟Sub␟Deeper`): the address Python's proxies use (objects.py `_SUB`). */
export const SUB_SEP = '\u001f';
export const formNamed = (name: string): FormInstance | undefined => forms.find((f) => sameName(f.name, name));
export const formOfTab = (tabId: string): FormInstance | undefined => forms.find((f) => f.tabId === tabId);
export const listOpenForms = (): readonly FormInstance[] => forms;
export const listOpenReports = (): readonly ReportInstance[] => reports;
const reportNamed = (name: string): ReportInstance | undefined => reports.find((r) => sameName(r.name, name));

/** Registered, its On Open, On Load or first On Current still running. */
export const formOpening = (name: string): boolean => { const f = formNamed(name); return !!f && !ready.has(f); };

/** Resolves once the form is ready (at once when it is already); rejects bc:actionCancelled on formCancelled(name). */
export function whenFormOpened(name: string): Promise<FormInstance> {
  const f = formNamed(name);
  if (f && ready.has(f)) return Promise.resolve(f);
  return new Promise((resolve, reject) => { waiting.push({ name, resolve, reject }); });
}

/** No name: every waiter. */
function settle(name: string | undefined, done: (w: (typeof waiting)[number]) => void): void {
  for (let i = waiting.length - 1; i >= 0; i--) if (name === undefined || sameName(waiting[i]!.name, name)) done(waiting.splice(i, 1)[0]!);
}

/** On Open, On Load and the first On Current have run. */
export function formReady(name: string): void {
  const f = formNamed(name);
  if (!f) return;
  ready.add(f);
  settle(name, (w) => w.resolve(f));
}

/** On Open cancelled, or the tab closed before the form was ready; no name: the base closed or switched (no waiter left behind). */
export function formCancelled(name?: string): void { settle(name, (w) => w.reject(new Error('bc:actionCancelled'))); }

/** [Forms]![F]![C] / [Reports]![R]![C]; F or R not open: ExprRuntimeError('notOpen', its name). */
export async function resolveObjectMember(path: string[]): Promise<Value> {
  const [root, name = '', control = ''] = path;
  const o = root === 'Forms' ? formNamed(name) : root === 'Reports' ? reportNamed(name) : undefined;
  if (!o) throw new ExprRuntimeError('notOpen', name);
  return o.value(control);
}

/** [Forms]! / [Reports]! / [TempVars]! in a form's own expressions (calculated controls, default values, rules). */
export function memberValue(path: string[]): Value | Promise<Value> {
  if (path[0] === 'TempVars') return tempVars.get(foldName(path[1] ?? '')) ?? null;
  return path[0] === 'Forms' || path[0] === 'Reports' ? resolveObjectMember(path) : fail('unknownField');
}

/** A value as a parameter is entered: a date in its stored text, Empty as Null, a Yes/No -1 / 0 unless the parameter is Yes/No (Access). */
function cellOf(v: Value, type?: string | null): CellInput {
  if (v === null || v.t === 'empty') return null;
  if (v.t === 'bool' && type !== 'yesNo') return v.v ? -1 : 0;
  return v.t === 'date' ? fromSerial(v.v) : v.v;
}

/**
 * The value of a query parameter that is a member reference (its name the canonical text, `[Forms]![F]![C]`): a control
 * of an open form or report; a temporary variable (an absent one is Null, never asked, as Access). Not found (another
 * parameter, an object not open, an unknown control): the parameter is asked, as Access does. `type`: the parameter's
 * declared type (absent: Text).
 */
export function memberParamValue(name: string, tempVars: ReadonlyMap<string, Value>, type?: string | null): { found: true; value: CellInput } | { found: false } {
  let e;
  try { e = parseCanonical(name); } catch { return { found: false }; }
  if (e.k !== 'member') return { found: false };
  const [root, obj = '', control = ''] = e.path;
  if (root === 'TempVars') return { found: true, value: cellOf(tempVars.get(foldName(obj)) ?? null, type) };
  const o = root === 'Forms' ? formNamed(obj) : root === 'Reports' ? reportNamed(obj) : undefined;
  if (!o) return { found: false };
  try { return { found: true, value: cellOf(o.value(control), type) }; } catch (err) {
    if (err instanceof ExprRuntimeError) return { found: false };
    throw err;
  }
}
