// VBA -> Python, Access objects (spec 5.3, 5.4, 5.7): Me, Forms, DoCmd, CurrentDb and recordsets, MsgBox / InputBox, event Cancel, and the objects out of
// scope (Office, shell, files). Plugged into emit-expr.ts (`accessHook`) and emit.ts (`stmtHook`, event parameters, With). Pure.
// An expression is first read as a `Node` (what object it designates, with its Python text); a value is made from it only when the code reads it.
import type { Arg, Expr, Proc, Stmt } from './ast'
import { foldName } from '../field-types'
import { actionDef, type ActionDef, type ActionName, type ArgDef } from '../macro/catalog'
import { CONTROL_METHODS, CONTROL_PROPS, FORM_METHODS, FORM_PROPS, RECORDSET_MEMBERS, snake, vbaMember } from '../python/members'
import { callE, cond, expr, fail, pyStr, TodoErr, varRef, type Ctx, type E, type TodoReason, type Ty } from './emit-expr'
import { walk } from './emit'
import { classMember, memberAccess } from './classes'
import { accessIdent, byAccessIdent, pyIdent } from './symbols'

type Kind = 'me' | 'forms' | 'form' | 'ctl' | 'db' | 'ws' | 'rs' | 'docmd' | 'fn' | 'val' | 'bound' | 'oos' | 'tv' | 'screen' | 'qd'
/** `py`: Python text. `val`: a read value (`lv`: it can be assigned). `bound`: `base.name` waiting for its arguments. `oos`: an object we do not map.
 *  `valueOnly`: a field of the record source that has no control (it only has a value). `tv`: TempVars. `qd`: a query definition (`db.query_def`).
 *  `proc`: a `bound` whose name is a Public procedure of a form's module, reached through the form (`form.Proc(args)`). */
interface Node { k: Kind; py: string; ty?: Ty; lv?: boolean; exact?: boolean; answer?: boolean; field?: boolean; base?: Node; name?: string; reason?: TodoReason; valueOnly?: boolean; proc?: boolean }

/** Methods and properties of Access's Form and Report objects (Microsoft Learn, office/vba/api/access.form and access.report, plus older names):
 *  `Me.X` naming one that BaseCraft does not have is a TODO, any other unknown `Me.X` can only be a field of the record source. */
const ACCESS_FORM_MEMBERS = new Set(('GoToPage Move Recalc Refresh Repaint Requery SetFocus Undo Circle Line Print PSet Scale TextHeight TextWidth '
  + 'ActiveControl AfterDelConfirm AfterFinalRender AfterInsert AfterLayout AfterRender AfterUpdate AllowAdditions AllowDatasheetView AllowDeletions AllowEdits AllowFilters AllowFormView '
  + 'AllowLayoutView AllowPivotChartView AllowPivotTableView Application AutoCenter AutoResize BeforeDelConfirm BeforeInsert BeforeQuery BeforeRender BeforeScreenTip BeforeUpdate Bookmark '
  + 'BorderStyle Caption ChartSpace CloseButton CommandBeforeExecute CommandChecked CommandEnabled CommandExecute ControlBox Controls Count CurrentRecord CurrentSectionLeft CurrentSectionTop '
  + 'CurrentView Cycle DataChange DataEntry DataSetChange DatasheetAlternateBackColor DatasheetBackColor DatasheetBorderLineStyle DatasheetCellsEffect DatasheetColumnHeaderUnderlineStyle '
  + 'DatasheetFontHeight DatasheetFontItalic DatasheetFontName DatasheetFontUnderline DatasheetFontWeight DatasheetForeColor DatasheetGridlinesBehavior DatasheetGridlinesColor DefaultControl '
  + 'DefaultView Dirty DisplayOnSharePointSite DividingLines FastLaserPrinting FetchDefaults Filter FilterOn FilterOnLoad FitToScreen Form FrozenColumns GridX GridY HasModule HelpContextId '
  + 'HelpFile HorizontalDatasheetGridlineStyle Hwnd InputParameters InsideHeight InsideWidth KeyPreview LayoutForPrint MaxRecButton MaxRecords MenuBar MinMaxButtons Modal Module MouseWheel '
  + 'Moveable Name NavigationButtons NavigationCaption NewRecord OnActivate OnApplyFilter OnClick OnClose OnConnect OnCurrent OnDblClick OnDeactivate OnDelete OnDirty OnDisconnect OnError '
  + 'OnFilter OnGotFocus OnInsert OnKeyDown OnKeyPress OnKeyUp OnLoad OnLostFocus OnMouseDown OnMouseMove OnMouseUp OnOpen OnResize OnTimer OnUndo OnUnload OpenArgs OrderBy OrderByOn '
  + 'OrderByOnLoad Orientation Page Pages Painting PaintPalette PaletteSource Parent Picture PictureAlignment PictureData PicturePalette PictureSizeMode PictureTiling PictureType PivotTable '
  + 'PivotTableChange PopUp Printer Properties PrtDevMode PrtDevNames PrtMip Query RecordLocks RecordSelectors Recordset RecordsetClone RecordsetType RecordSource RecordSourceQualifier '
  + 'ResyncCommand RibbonName RowHeight ScrollBars Section SelectionChange SelHeight SelLeft SelTop SelWidth ServerFilter ServerFilterByForm ShortcutMenu ShortcutMenuBar SplitFormDatasheet '
  + 'SplitFormOrientation SplitFormPrinting SplitFormSize SplitFormSplitterBar SplitFormSplitterBarSave SubdatasheetExpanded SubdatasheetHeight Tag TimerInterval Toolbar UniqueTable '
  + 'UseDefaultPrinter VerticalDatasheetGridlineStyle ViewChange ViewsAllowed Visible Width WindowHeight WindowLeft WindowTop WindowWidth '
  + 'AllowReportView CurrentX CurrentY DateGrouping DrawMode DrawStyle DrawWidth FillColor FillStyle FitToPage FontBold FontItalic FontName FontSize FontUnderline ForeColor FormatCount '
  + 'GroupLevel GrpKeepTogether HasData Height Left MoveLayout NextRecord OnNoData OnPage PageFooter PageHeader PicturePages PrintCount PrintSection Report ScaleHeight ScaleLeft ScaleMode '
  + 'ScaleTop ScaleWidth Shape ShowPageMargins Top '
  + 'WhatsThisButton AllowDesignChanges AllowUpdating Dynaset Item NewEnum').split(' ').map(foldName))

const PY_KEYWORDS = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '))
/** Attributes of Form / Control proxies that a control of that name would hide. */
const RESERVED_ATTR = new Set([...FORM_METHODS, ...FORM_PROPS, ...CONTROL_PROPS, ...CONTROL_METHODS, 'name', 'section'])
/** `base.key` when the key is a plain identifier no proxy attribute hides, else `base["key"]`. */
function ref(base: string, key: string): string {
  const plain = /^[\p{L}][\p{L}\p{Nd}_]*$/u.test(key) && !PY_KEYWORDS.has(key) && !RESERVED_ATTR.has(key.toLowerCase())
  return plain ? `${base}.${key}` : `${base}[${pyStr(key)}]`
}

const val = (py: string, ty: Ty = 'any', lv = false): Node => ({ k: 'val', py, ty, lv })
const fieldNode = (py: string): Node => ({ ...val(py, 'any', true), field: true }) // `rs["F"]`: `.Value` is the same thing

// --- members with a known type / no setter ---
const BOOL_PROPS = new Set(['visible', 'enabled', 'locked', 'dirty', 'new_record', 'filter_on', 'order_by_on', 'data_entry'])
const NUM_PROPS = new Set(['left', 'top', 'width', 'height', 'list_count', 'list_index'])
const READ_ONLY = new Set(['name', 'list_count', 'open_args', 'new_record', 'eof', 'bof', 'record_count', 'no_match'])
const propTy = (m: string): Ty => (BOOL_PROPS.has(m) ? 'bool' : NUM_PROPS.has(m) ? 'num' : m === 'name' ? 'str' : 'any')
const propNode = (base: string, m: string): Node => val(`${base}.${m}`, propTy(m), !READ_ONLY.has(m))

// --- objects out of scope: the TODO reason each gives ---
const OOS_NAMES = new Map<string, TodoReason>([
  ...['excel', 'word', 'outlook', 'powerpoint'].map((n): [string, TodoReason] => [n, 'office']),
  ...['shell', 'environ', 'wscript'].map((n): [string, TodoReason] => [n, 'shell']),
  ...['dir', 'kill', 'filecopy', 'mkdir', 'rmdir', 'filelen', 'filedatetime', 'getattr', 'setattr', 'filesystemobject'].map((n): [string, TodoReason] => [n, 'files']),
  ...['createobject', 'getobject'].map((n): [string, TodoReason] => [n, 'createObject']),
])
const OPEN_FILE = /^\s*(?:Open\s.+\sFor\s|(?:Close|Print|Input|Write|Get|Put|Seek)\s*#|Line\s+Input\s*#)/i
/** The reason for a class name (`Excel.Application`, `Scripting.FileSystemObject`, `WScript.Shell`), or null. */
function progIdReason(id: string): TodoReason | null {
  const x = id.trim().toLowerCase()
  if (/^(excel|word|outlook|powerpoint)\./.test(x)) return 'office'
  if (/^scripting\./.test(x)) return 'files'
  if (/^wscript\./.test(x)) return 'shell'
  return null
}
/** `New <type>`: the reason when the type is out of scope. */
export const newReason = (type: string): TodoReason | null => progIdReason(type)

// --- event procedures: Cancel and the other event arguments (spec 5.7) ---
const EVENTS = new Set(('click dblclick current open load close unload activate deactivate gotfocus lostfocus enter exit afterupdate beforeupdate change '
  + 'beforeinsert afterinsert beforedelconfirm afterdelconfirm delete dirty error filter applyfilter keydown keyup keypress mousedown mouseup mousemove '
  + 'mousewheel nodata notinlist format print retreat resize timer undo updated paint page submiterror').split(' '))
const SECTION_STEM = /^(detail|(form|page|report)?(header|footer)\d*|group(header|footer)\d*)$/
/** An event procedure is `<Form | Report | section | control of the form>_<Event>`: `Calc_Click(x)` of a helper keeps its parameter. */
const isEventStem = (stem: string, c: Ctx): boolean => {
  const f = foldName(stem)
  return f === 'form' || f === 'report' || SECTION_STEM.test(f) || (c.env.form?.controls ?? []).some((x) => foldName(x) === f)
}
const eventCache = new WeakMap<Proc, Set<string>>()
/** The arguments Python's `event` gives, by their place in Access's event procedure (EVENT_ARGS of design/events.ts); null and the events
 *  not listed: not passed. `response` alone can be given a value: a key has acted by the time the code runs. */
const EVENT_ARG_NAMES: Record<string, (string | null)[]> = { notinlist: ['new_data', 'response'], keydown: ['key_code', 'shift'], keyup: ['key_code', 'shift'], keypress: ['key_ascii'], mousedown: ['button', 'shift', 'x', 'y'], mouseup: ['button', 'shift', 'x', 'y'], mousemove: ['button', 'shift', 'x', 'y'], mousewheel: [null, 'page', 'count'], applyfilter: [null, 'apply_type'], beforedelconfirm: [null, 'response'], afterdelconfirm: ['status'] }
/** `event.<name>` for a parameter of the event procedure being converted, else null. */
function eventArg(name: string, c: Ctx): string | null {
  const p = c.proc
  if (!p || !eventParams(p, c).has(foldName(name))) return null
  const a = EVENT_ARG_NAMES[foldName(p.name.slice(p.name.lastIndexOf('_') + 1))]?.[p.params.findIndex((x) => foldName(x.name) === foldName(name))]
  return a ? `event.${a}` : null
}
/** Folded names of the parameters of an event procedure of a form / report: all are dropped from the Python signature. */
export function eventParams(p: Proc | null, c: Ctx): Set<string> {
  if (!p || (c.kind !== 'form' && c.kind !== 'report') || p.kind !== 'sub' || !p.params.length) return new Set()
  let s = eventCache.get(p)
  if (!s) {
    const i = p.name.lastIndexOf('_')
    s = i > 0 && EVENTS.has(foldName(p.name.slice(i + 1))) && isEventStem(p.name.slice(0, i), c) ? new Set(p.params.map((x) => foldName(x.name))) : new Set()
    eventCache.set(p, s)
  }
  return s
}

// --- variables that hold an object ---
const OBJECT_KINDS: Kind[] = ['ctl', 'form', 'me', 'db', 'ws', 'rs', 'oos', 'qd']
type VarKind = { k: Kind; reason?: TodoReason }
function typeKind(type?: string): VarKind | null {
  const t = (type ?? '').trim().toLowerCase()
  if (/^(dao\.)?database$/.test(t)) return { k: 'db' }
  if (/^(dao\.)?workspace$/.test(t)) return { k: 'ws' }
  if (/^(dao\.)?recordset2?$/.test(t)) return { k: 'rs' }
  if (/^(dao\.)?querydef$/.test(t)) return { k: 'qd' }
  if (/^(access\.)?form$/.test(t)) return { k: 'form' }
  if (/^(access\.)?(control|textbox|combobox|listbox|checkbox|commandbutton|label|optiongroup|togglebutton|subform|image)$/.test(t)) return { k: 'ctl' }
  const r = progIdReason(t)
  return r ? { k: 'oos', reason: r } : null
}
const inferred = new WeakMap<Proc, Map<string, VarKind | null>>()
/** What `Set v = <expr>` makes `v`, when `v` is not declared with an object type: read from the Set assignments of the procedure. */
function inferKind(name: string, c: Ctx): VarKind | null {
  if (!c.proc) return null
  let m = inferred.get(c.proc)
  if (!m) inferred.set(c.proc, (m = new Map()))
  const key = foldName(name)
  if (m.has(key)) return m.get(key)!
  m.set(key, null) // a variable assigned from itself
  let found: VarKind | null = null
  walk(c.proc.body, (st) => {
    if (found || st.t !== 'assign' || !st.set || st.target.t !== 'name' || foldName(st.target.name) !== key) return
    found = classify(st.value, c)
  })
  m.set(key, found)
  return found
}
function classify(e: Expr, c: Ctx): VarKind | null {
  if (e.t === 'new') { const r = progIdReason(e.type); return r ? { k: 'oos', reason: r } : null }
  if (e.t === 'call' && e.fn.t === 'name' && (foldName(e.fn.name) === 'createobject' || foldName(e.fn.name) === 'getobject')) {
    const a = e.args[0]?.value
    return { k: 'oos', reason: (a && a.t === 'str' ? progIdReason(a.v) : null) ?? 'createObject' }
  }
  try {
    const n = node(e, c)
    return n && OBJECT_KINDS.includes(n.k) ? { k: n.k === 'me' ? 'form' : n.k, reason: n.reason } : null
  } catch (x) {
    if (x instanceof TodoErr) return null
    throw x
  }
}
const answerCache = new WeakMap<Proc, Map<string, boolean>>()
const isMsgBoxCall = (e: Expr): boolean => e.t === 'call' && e.fn.t === 'name' && foldName(e.fn.name) === 'msgbox'
/** A variable of the procedure that is only ever given a MsgBox result (`r = MsgBox(...)`): its value is an answer name here, a number in VBA. */
export function isAnswerVar(name: string, c: Ctx): boolean {
  const proc = c.proc, key = foldName(name)
  if (!proc || proc.params.some((x) => foldName(x.name) === key) || ['member', 'const', 'builtin', 'global'].includes(c.sym.resolve(name, proc).r)) return false
  let m = answerCache.get(proc)
  if (!m) answerCache.set(proc, (m = new Map()))
  if (!m.has(key)) {
    let given = 0, other = 0
    walk(proc.body, (st) => {
      if (st.t === 'assign' && st.target.t === 'name' && foldName(st.target.name) === key) isMsgBoxCall(st.value) && !st.set ? given++ : other++
      else if ((st.t === 'for' || st.t === 'forEach') && st.v.t === 'name' && foldName(st.v.name) === key) other++
    })
    m.set(key, given > 0 && other === 0)
  }
  return m.get(key)!
}
function varNode(name: string, c: Ctx): Node | null {
  const key = foldName(name)
  const declared = c.sym.resolve(name, c.proc).r === 'global' ? c.globalTypes.get(key)?.type : c.types.get(key)?.type
  const k = typeKind(declared) ?? inferKind(name, c)
  return k ? { k: k.k, py: varRef(name, c), reason: k.reason } : null
}

// --- nodes ---
/** The control or field of the form the code names: by its name, else by the identifier VBA writes for it (`Customer_ID` for `Customer ID`). */
const findControl = (c: Ctx, name: string): string | undefined => {
  const all = [...(c.env.form?.controls ?? []), ...(c.env.form?.fields ?? [])]
  return all.find((x) => foldName(x) === foldName(name)) ?? byAccessIdent(all, foldName(name))
}
/** `Me.X` in a form or report module where `X` is a procedure, property or variable of the module itself (and no control): the bare name. */
export function meOwn(e: Expr, c: Ctx): Expr | null {
  if (!isFormModule(c) || e.t !== 'member' || e.obj?.t !== 'name' || foldName(e.obj.name) !== 'me' || findControl(c, e.name)) return null
  const r = c.sym.resolve(e.name, null).r
  return r === 'proc' || r === 'global' ? { t: 'name', name: e.name, line: e.line } : null
}
/** An expression whose declared type names an Access object (a property `As DAO.Recordset`, a Function `As Form`): that object, with `py()` as its text. */
function typedNode(type: string | undefined, py: () => string): Node | null {
  const k = typeKind(type)
  return k ? { k: k.k, py: k.k === 'oos' ? '' : py(), reason: k.reason } : null
}

// --- constants that are plain numbers ---
const NUMBERS: Record<string, number> = {
  dbOpenTable: 1, dbOpenDynaset: 2, dbOpenSnapshot: 4, dbOpenForwardOnly: 8,
  dbDenyWrite: 1, dbDenyRead: 2, dbReadOnly: 4, dbAppendOnly: 8, dbInconsistent: 16, dbConsistent: 32, dbSQLPassThrough: 64, dbFailOnError: 128, dbForwardOnly: 256, dbSeeChanges: 512,
  dbRunAsync: 1024, dbExecDirect: 2048, vbBinaryCompare: 0, vbTextCompare: 1, vbDatabaseCompare: 2,
  // what the events' arguments are compared with or given
  acDataErrContinue: 0, acDataErrDisplay: 1, acDataErrAdded: 2, acDeleteOK: 0, acDeleteCancel: 1, acDeleteUserCancel: 2, acShiftMask: 1, acCtrlMask: 2, acAltMask: 4,
  vbKeyBack: 8, vbKeyTab: 9, vbKeyReturn: 13, vbKeyShift: 16, vbKeyControl: 17, vbKeyMenu: 18, vbKeyEscape: 27, vbKeySpace: 32, vbKeyPageUp: 33, vbKeyPageDown: 34, vbKeyEnd: 35, vbKeyHome: 36, vbKeyLeft: 37, vbKeyUp: 38, vbKeyRight: 39, vbKeyDown: 40, vbKeyInsert: 45, vbKeyDelete: 46,
  ...Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map((k) => [`vbKey${k}`, k.charCodeAt(0)])),
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`vbKeyF${i + 1}`, 112 + i])),
}
let numbers: Map<string, number | null> | null = null
/** The number of a DAO, compare or Access constant (`dbOpenDynaset`, `vbBinaryCompare`, `acNewRec`, `acCmdSaveRecord`) used as a value, else null. */
export function constNumberOf(name: string): number | null {
  if (!numbers) {
    numbers = new Map(Object.entries(NUMBERS).map(([k, v]) => [foldName(k), v]))
    const put = (k: string, v: number): void => { const f = foldName(k); numbers!.set(f, numbers!.has(f) && numbers!.get(f) !== v ? null : v) } // two enums disagree: not a certain number
    for (const [n, k] of Object.entries(ACCMD_NUMBER)) put(k, Number(n))
    for (const rows of Object.values(ENUMS)) for (const [, n, ...names] of rows) if (n !== null) for (const k of names) put(k, n)
  }
  return numbers.get(foldName(name)) ?? null
}
const isFormModule = (c: Ctx): boolean => c.kind === 'form' || c.kind === 'report'
const MSGBOX_ANSWERS: Record<string, string> = { vbok: 'ok', vbcancel: 'cancel', vbabort: 'abort', vbretry: 'retry', vbignore: 'ignore', vbyes: 'yes', vbno: 'no' }

function nameNode(e: Extract<Expr, { t: 'name' }>, c: Ctx): Node | null {
  const f = foldName(e.name)
  const r = c.sym.resolve(e.name, c.proc).r
  if (r === 'local' || r === 'global') {
    if (r === 'local' && eventParams(c.proc, c).has(f)) { const a = eventArg(e.name, c); return a ? { k: 'val', py: a, ty: a === 'event.new_data' ? 'str' : 'num' } : fail('eventArg') }
    return varNode(e.name, c)
  }
  if (r === 'member') return isFormModule(c) ? ctlOf({ k: 'me', py: 'me' }, e.name, c) : null
  if (r === 'const') return f in MSGBOX_ANSWERS ? { k: 'val', py: `'${MSGBOX_ANSWERS[f]}'`, ty: 'str', exact: true } : null
  if (r !== 'unknown' && r !== 'builtin') return null
  switch (f) {
    case 'me': return isFormModule(c) ? { k: 'me', py: 'me' } : null
    case 'forms': return { k: 'forms', py: 'forms' }
    case 'currentdb': return { k: 'db', py: 'db' }
    case 'dbengine': return { k: 'ws', py: 'db' }   // the default workspace: its transactions are `db`'s (one for the session, as DAO's default workspace)
    case 'docmd': return { k: 'docmd', py: 'docmd' }
    case 'tempvars': return { k: 'tv', py: 'tempvars' }
    case 'screen': return { k: 'screen', py: 'screen' }
    case 'msgbox': case 'inputbox': return { k: 'fn', py: f }
    default: { const reason = OOS_NAMES.get(f); return reason ? { k: 'oos', py: '', reason } : null }
  }
}

/** The object a `.member` / `!member` without object belongs to: the innermost With. */
function withNode(c: Ctx): Node | null {
  const w = c.withs[c.withs.length - 1]
  if (!w || w.failed) return null
  const n = node(w.expr, c)
  return n && ['me', 'form', 'forms', 'ctl', 'db', 'ws', 'rs', 'docmd', 'qd'].includes(n.k) ? { ...n, py: w.py } : null
}

/** A control (or field) of a form, by a name written in the code. */
function ctlOf(form: Node, name: string, c: Ctx): Node {
  const spelled = form.k === 'me' ? findControl(c, name) ?? name : name
  return { k: 'ctl', py: ref(form.py, spelled) }
}
/** A control, form or field chosen by an argument (`Me("X")`, `Forms(name)`, `rs.Fields("F")`). */
function keyArg(args: Arg[]): Expr {
  const a = args[0]
  if (args.length !== 1 || !a.value || a.name) return fail('approx')
  return a.value
}
function byKey(b: Node, key: Expr, c: Ctx): Node {
  if (key.t === 'str') {
    if (b.k === 'forms') return { k: 'form', py: ref('forms', key.v) }
    if (b.k === 'rs') return fieldNode(`${b.py}[${pyStr(key.v)}]`)
    return ctlOf(b, key.v, c)
  }
  const k = expr(key, c)
  if (k.ty === 'num' || (b.k === 'rs' && k.ty !== 'str')) return fail('approx') // an index: the name is not known
  return b.k === 'forms' ? { k: 'form', py: `forms[${k.s}]` } : b.k === 'rs' ? fieldNode(`${b.py}[${k.s}]`) : { k: 'ctl', py: `${b.py}[${k.s}]` }
}

function formMember(b: Node, name: string, c: Ctx): Node {
  const f = foldName(name)
  if (f === 'form' || f === 'controls') return f === 'form' ? b : { k: 'bound', py: '', base: b, name }
  const m = vbaMember(name)
  if (f === 'recordset' || f === 'recordsetclone') return { k: 'rs', py: `${b.py}.${m}` }
  // the form that shows this one in a subform control (a report has none here)
  if (f === 'parent' && !(b.k === 'me' && c.kind === 'report')) return { k: 'form', py: `${b.py}.parent` }
  if (b.k === 'me' && findControl(c, name)) return ctlOf(b, name, c)
  if (FORM_PROPS.includes(m)) return propNode(b.py, m)
  if (FORM_METHODS.includes(m)) return { k: 'bound', py: '', base: b, name }
  if (f === 'undo') return { k: 'bound', py: '', base: b, name: 'UndoRecord' } // `Me.Undo` gives back the record as it was
  if (ACCESS_FORM_MEMBERS.has(f)) return fail('unknownMember') // a member of Access's forms that BaseCraft does not have
  if (b.k === 'form') {
    // a Public procedure of a form's own module reached through the form (`Me.Parent.Recalc`, `Forms!F.Total2`) is no control: `form.Proc()` runs it, `me`
    // being that form in it. Which form is not known here: the name is taken where any form's module has it (a report's is not reached this way).
    const owners = [...c.env.modules.values()].filter((x) => (x.kind === 'form' || x.kind === 'report') && x.publics.some((p) => foldName(p) === f))
    const pub = owners.find((x) => x.kind === 'form')?.publics.find((p) => foldName(p) === f)
    if (owners.length) return pub ? { k: 'bound', py: '', base: b, name: pub, proc: true } : fail('unknownMember')
    return ctlOf(b, name, c) // other forms' controls are unknown here: mapped by name
  }
  // neither a control nor a member of the form: a field of the record source. Certain only when its fields are not known (a query, an SQL text) and the
  // name is not one VBA may have rewritten (`A_B` can be the field `A B`).
  return !c.env.form?.fields.length && !name.includes('_') ? { ...ctlOf(b, name, c), valueOnly: true } : fail('unknownMember')
}

function memberNode(b: Node, name: string, c: Ctx): Node {
  const m = vbaMember(name)
  switch (b.k) {
    case 'me': case 'form': return formMember(b, name, c)
    case 'val': return b.field && m === 'value' ? b : fail('unknownMember')
    case 'tv': return ['item', 'add', 'remove', 'removeall', 'count'].includes(foldName(name)) ? { k: 'bound', py: '', base: b, name } : fail('unknownMember')
    case 'qd': // a query definition only carries its name and the values of its parameters (its SQL, Execute… are not carried)
      if (m === 'name') return val(`${b.py}.name`, 'str')
      return ['parameters', 'openrecordset', 'close'].includes(foldName(name)) ? { k: 'bound', py: '', base: b, name } : fail('unknownMember')
    case 'screen':
      if (m === 'active_form') return { k: 'form', py: 'screen.active_form' }
      return m === 'active_control' ? { k: 'ctl', py: 'screen.active_control' } : fail('unknownMember')
    case 'ctl':
      if (b.valueOnly) return m === 'value' ? propNode(b.py, m) : fail('unknownMember') // a field without a control only has a value
      if (m === 'form') return { k: 'form', py: `${b.py}.form` } // the subform control's form (R12)
      if (CONTROL_PROPS.includes(m)) return propNode(b.py, m)
      return CONTROL_METHODS.includes(m) ? { k: 'bound', py: '', base: b, name } : fail('unknownMember') // `.Text`… (`.Form` and `.Name` are handled above)
    case 'rs':
      if (!RECORDSET_MEMBERS.includes(m)) return fail('unknownMember')
      if (['eof', 'bof', 'record_count', 'no_match'].includes(m)) return val(`${b.py}.${m}`, m === 'record_count' ? 'num' : 'bool')
      if (['absolute_position'].includes(m)) return val(`${b.py}.${m}`, 'num', true)
      if (m === 'type') return fail('approx') // DAO's number (dbOpenDynaset…) is not the word Python gives
      if (['bookmark', 'last_modified', 'filter', 'sort', 'index'].includes(m)) return val(`${b.py}.${m}`, m === 'filter' || m === 'sort' || m === 'index' ? 'str' : 'any', m !== 'last_modified')
      return { k: 'bound', py: '', base: b, name }
    case 'db':
      return m === 'records_affected' ? val(`${b.py}.records_affected`, 'num') : { k: 'bound', py: '', base: b, name }
    case 'ws': return ['workspaces', 'begintrans', 'committrans', 'rollback', 'close'].includes(foldName(name)) ? { k: 'bound', py: '', base: b, name } : fail('unknownMember')
    case 'docmd': return { k: 'bound', py: '', base: b, name }
    case 'oos': return fail(b.reason!)
    default: return fail('unknownMember')
  }
}

function bangNode(b: Node, name: string, c: Ctx): Node {
  switch (b.k) {
    case 'me': case 'form': return ctlOf(b, name, c)
    case 'forms': return { k: 'form', py: ref('forms', name) }
    case 'rs': return fieldNode(`${b.py}[${pyStr(name)}]`)
    case 'tv': return fieldNode(`tempvars[${pyStr(name)}]`)
    case 'qd': return fieldNode(`${b.py}.parameters[${pyStr(name)}]`) // `qdf!p`: Parameters is its default member
    case 'bound':
      if (foldName(b.name!) === 'parameters' && b.base!.k === 'qd') return fieldNode(`${b.base!.py}.parameters[${pyStr(name)}]`)
      if (foldName(b.name!) === 'fields' && b.base!.k === 'rs') return fieldNode(`${b.base!.py}[${pyStr(name)}]`)
      if (foldName(b.name!) === 'controls') return ctlOf(b.base!, name, c)
      return fail('unknownMember')
    case 'oos': return fail(b.reason!)
    default: return fail('unknownMember')
  }
}

/** Positional and named (`x:=`) arguments by the parameter names of the VBA method; fails on one it does not know. */
function bind(args: Arg[], names: readonly string[]): (Expr | null)[] {
  const out: (Expr | null)[] = names.map(() => null)
  let i = 0
  for (const a of args) {
    const at = a.name ? names.findIndex((n) => foldName(n) === foldName(a.name!)) : i++
    if (at < 0 || at >= names.length) return fail('approx')
    out[at] = a.value
  }
  return out
}
const text = (e: Expr, c: Ctx): string => { const x = expr(e, c); return x.ty === 'str' ? x.s : `vba.s(${x.s})` }

// --- MsgBox / InputBox ---
const MB: Record<string, number> = {
  vbokonly: 0, vbokcancel: 1, vbabortretryignore: 2, vbyesnocancel: 3, vbyesno: 4, vbretrycancel: 5, vbcritical: 16, vbquestion: 32, vbexclamation: 48,
  vbinformation: 64, vbdefaultbutton1: 0, vbdefaultbutton2: 256, vbdefaultbutton3: 512, vbdefaultbutton4: 768, vbapplicationmodal: 0, vbsystemmodal: 4096,
}
const BUTTONS = ['ok', 'ok_cancel', 'abort_retry_ignore', 'yes_no_cancel', 'yes_no', 'retry_cancel']
const BUTTON_COUNT = [1, 2, 3, 3, 2, 2]
const ICONS: Record<number, string> = { 16: 'critical', 32: 'question', 48: 'warning', 64: 'information' }
/** The number a constant expression (`vbYesNo + vbQuestion`, `4 + 32`, `vbYes Or 16`) stands for, else null. */
function constNumber(e: Expr): number | null {
  if (e.t === 'num') return /^\d+$/.test(e.v) ? Number(e.v) : null
  if (e.t === 'name') return MB[foldName(e.name)] ?? null
  if (e.t === 'binary' && (e.op === '+' || e.op === 'Or')) {
    const a = constNumber(e.l), b = constNumber(e.r)
    return a === null || b === null ? null : e.op === '+' ? a + b : a | b
  }
  return null
}
function msgbox(args: Arg[], c: Ctx): Node {
  const [prompt, buttons, title] = bind(args, ['Prompt', 'Buttons', 'Title', 'HelpFile', 'Context'])
  if (!prompt || args.length > 3) return fail('approx')
  const out = [text(prompt, c)]
  if (buttons) {
    const n = constNumber(buttons)
    // vbSystemModal (0x1000) is dropped: BaseCraft's dialogs are app-modal (R13); the default button is `default=<n>`, 1-based
    if (n === null || (n & 15) > 5 || (n & ~0x137f) !== 0 || (n & 0x300) === 0x300) return fail('approx')
    if (n & 15) out.push(`buttons='${BUTTONS[n & 15]}'`)
    if (title) out.push(`title=${text(title, c)}`)
    if (n & 0x70) out.push(`icon='${ICONS[n & 0x70]}'`)
    const dflt = ((n >> 8) & 3) + 1
    if (dflt > 1 && dflt <= BUTTON_COUNT[n & 15]) out.push(`default=${dflt}`)
  } else if (title) out.push(`title=${text(title, c)}`)
  return { k: 'val', py: `msgbox(${out.join(', ')})`, ty: 'str', exact: true, answer: true }
}
function inputbox(args: Arg[], c: Ctx): Node {
  const [prompt, title, dflt, ...rest] = bind(args, ['Prompt', 'Title', 'Default', 'XPos', 'YPos', 'HelpFile', 'Context'])
  if (!prompt || rest.some(Boolean)) return fail('approx')
  const out = [text(prompt, c)]
  if (title) out.push(`title=${text(title, c)}`)
  if (dflt) out.push(`default=${text(dflt, c)}`)
  return { k: 'val', py: `(inputbox(${out.join(', ')}) or "")`, ty: 'str' } // Cancel gives Python None, VBA ""
}

// --- DoCmd ---
type Row = [string, number | null, ...string[]] // value, Access's number, constant names
const OBJECT_TYPE: Row[] = [['', -1, 'acActiveDataObject'], ['table', 0, 'acTable', 'acOutputTable', 'acSendTable'], ['query', 1, 'acQuery', 'acOutputQuery', 'acSendQuery'],
  ['form', 2, 'acForm', 'acOutputForm', 'acSendForm'], ['report', 3, 'acReport', 'acOutputReport', 'acSendReport'], ['macro', 4, 'acMacro']]
const RECORD: Row[] = [['previous', 0, 'acPrevious'], ['next', 1, 'acNext'], ['first', 2, 'acFirst'], ['last', 3, 'acLast'], ['goTo', 4, 'acGoTo'], ['new', 5, 'acNewRec']]
const OUTPUT_FORMAT: Row[] = [['excel', null, 'acFormatXLS', 'acFormatXLSX'], ['pdf', null, 'acFormatPDF']]
const ENUMS: Record<string, Row[]> = {
  ObjectType: OBJECT_TYPE,
  'OpenForm.View': [['form', 0, 'acNormal', 'acViewNormal'], ['design', 1, 'acDesign', 'acViewDesign'], ['datasheet', 3, 'acFormDS']],
  'OpenReport.View': [['print', 0, 'acViewNormal', 'acNormal'], ['design', 1, 'acViewDesign', 'acDesign'], ['preview', 2, 'acViewPreview', 'acPreview']],
  'OpenQuery.View': [['datasheet', 0, 'acViewNormal', 'acNormal'], ['design', 1, 'acViewDesign', 'acDesign']],
  'OpenTable.View': [['datasheet', 0, 'acViewNormal', 'acNormal'], ['design', 1, 'acViewDesign', 'acDesign']],
  'OpenForm.DataMode': [['', -1, 'acFormPropertySettings'], ['add', 0, 'acFormAdd'], ['edit', 1, 'acFormEdit'], ['readOnly', 2, 'acFormReadOnly']],
  'OpenQuery.DataMode': [['edit', 1, 'acEdit'], ['readOnly', 2, 'acReadOnly']],
  'OpenTable.DataMode': [['edit', 1, 'acEdit'], ['readOnly', 2, 'acReadOnly']],
  WindowMode: [['normal', 0, 'acWindowNormal'], ['dialog', 3, 'acDialog']],
  Record: RECORD,
  Match: [['anywhere', 0, 'acAnywhere'], ['whole', 1, 'acEntire'], ['start', 2, 'acStart']],
  Search: [['up', 0, 'acUp'], ['down', 1, 'acDown'], ['all', 2, 'acSearchAll']],
  OnlyCurrentField: [['yes', -1, 'acCurrent'], ['no', 0, 'acAll']],
  OutputFormat: OUTPUT_FORMAT,
}
/** VBA parameters of a DoCmd method, in order: [VBA name, catalog argument | null (BaseCraft has none: a TODO if written) | constants that may be ignored]. */
type Param = [string, string | null | string[]]
/** `must`: VBA parameters that Access asks the user for when omitted (the catalog has a default instead): omitted, they are a TODO. */
const DOCMD: Record<string, { a: ActionName; p: Param[]; must?: string[] }> = {
  openform: { a: 'OpenForm', p: [['FormName', 'FormName'], ['View', 'View'], ['FilterName', null], ['WhereCondition', 'WhereCondition'], ['DataMode', 'DataMode'], ['WindowMode', 'WindowMode'], ['OpenArgs', null]] },
  openreport: { a: 'OpenReport', p: [['ReportName', 'ReportName'], ['View', 'View'], ['FilterName', null], ['WhereCondition', 'WhereCondition'], ['WindowMode', ['acWindowNormal']], ['OpenArgs', null]] },
  openquery: { a: 'OpenQuery', p: [['QueryName', 'QueryName'], ['View', 'View'], ['DataMode', 'DataMode']] },
  opentable: { a: 'OpenTable', p: [['TableName', 'TableName'], ['View', 'View'], ['DataMode', 'DataMode']] },
  close: { a: 'CloseWindow', p: [['ObjectType', 'ObjectType'], ['ObjectName', 'ObjectName'], ['Save', ['acSavePrompt', 'acSaveNo']]] },
  gotorecord: { a: 'GoToRecord', p: [['ObjectType', 'ObjectType'], ['ObjectName', 'ObjectName'], ['Record', 'Record'], ['Offset', 'Offset']] },
  searchforrecord: { a: 'SearchForRecord', p: [['ObjectType', 'ObjectType'], ['ObjectName', 'ObjectName'], ['Record', 'Record'], ['WhereCondition', 'WhereCondition']] },
  findrecord: { a: 'FindRecord', p: [['FindWhat', 'FindWhat'], ['Match', 'Match'], ['MatchCase', 'MatchCase'], ['Search', 'Search'], ['SearchAsFormatted', null],
    ['OnlyCurrentField', 'OnlyCurrentField'], ['FindFirst', 'FindFirst']] },
  requery: { a: 'Requery', p: [['ControlName', 'ControlName']] },
  applyfilter: { a: 'ApplyFilter', p: [['FilterName', null], ['WhereCondition', 'WhereCondition'], ['ControlName', null]] },
  gotocontrol: { a: 'GoToControl', p: [['ControlName', 'ControlName']] },
  showallrecords: { a: 'ShowAllRecords', p: [] },
  deleterecord: { a: 'DeleteRecord', p: [] },
  closedatabase: { a: 'CloseDatabase', p: [] },
  setwarnings: { a: 'SetWarnings', p: [['WarningsOn', 'WarningsOn']] },
  beep: { a: 'Beep', p: [] },
  quit: { a: 'Quit', p: [['Options', null]] },
  outputto: { a: 'ExportWithFormatting', p: [['ObjectType', 'ObjectType'], ['ObjectName', 'ObjectName'], ['OutputFormat', 'OutputFormat'], ['OutputFile', 'OutputFile'],
    ['AutoStart', null], ['TemplateFile', null], ['Encoding', null], ['OutputQuality', null]], must: ['ObjectType', 'OutputFormat'] },
  sendobject: { a: 'EMailDatabaseObject', p: [['ObjectType', 'ObjectType'], ['ObjectName', 'ObjectName'], ['OutputFormat', 'OutputFormat'], ['To', 'To'], ['Cc', 'Cc'],
    ['Bcc', 'Bcc'], ['Subject', 'Subject'], ['MessageText', 'MessageText'], ['EditMessage', null], ['TemplateFile', null]], must: ['ObjectType', 'OutputFormat'] },
}
/** The Python text written when an argument is omitted and Access's default is not the catalog's (`Action.Argument`). */
const OMITTED: Record<string, string> = {
  'OpenReport.View': '"print"', // Access prints a report opened without a View; the catalog previews
  'GoToRecord.Record': '"goTo"', // acGoTo, not the catalog's `next`
  'SetWarnings.WarningsOn': 'True',
  'OpenQuery.DataMode': '"edit"', 'OpenTable.DataMode': '"edit"', // acEdit
}
/** `RunCommand acCmd...` -> the catalog action, the same commands src/shared/access-macro.ts reads in a macro's RunCommand (plus the record navigation ones). */
const ACCMD: Record<string, string> = {
  acCmdSaveRecord: 'docmd.save_record()', acCmdUndo: 'docmd.undo_record()', acCmdDeleteRecord: 'docmd.delete_record()',
  acCmdSelectRecord: 'docmd.run_menu_command(command="selectRecord")', acCmdCopy: 'docmd.run_menu_command(command="copy")',
  acCmdPaste: 'docmd.run_menu_command(command="paste")', acCmdPrint: 'docmd.run_menu_command(command="print")',
  acCmdPrintSelection: 'docmd.run_menu_command(command="printSelection")', acCmdRecordsGoToNew: 'docmd.go_to_record(record="new")',
  acCmdRecordsGoToNext: 'docmd.go_to_record(record="next")', acCmdRecordsGoToPrevious: 'docmd.go_to_record(record="previous")',
  acCmdRecordsGoToFirst: 'docmd.go_to_record(record="first")', acCmdRecordsGoToLast: 'docmd.go_to_record(record="last")',
  acCmdClose: 'docmd.close()', acCmdCloseWindow: 'docmd.close()',
}
const ACCMD_NUMBER: Record<number, string> = { 97: 'acCmdSaveRecord', 292: 'acCmdUndo', 223: 'acCmdDeleteRecord', 50: 'acCmdSelectRecord', 190: 'acCmdCopy', 191: 'acCmdPaste',
  340: 'acCmdPrint', 590: 'acCmdPrintSelection', 28: 'acCmdRecordsGoToNew', 65: 'acCmdRecordsGoToNext', 66: 'acCmdRecordsGoToPrevious', 67: 'acCmdRecordsGoToFirst',
  68: 'acCmdRecordsGoToLast', 58: 'acCmdClose', 186: 'acCmdCloseWindow' }
/** The catalog value of an Access constant (`acForm`, or its number), else null. */
function enumValue(rows: Row[], e: Expr): string | null {
  const num = e.t === 'num' && /^\d+$/.test(e.v) ? Number(e.v) : null
  const neg = e.t === 'unary' && e.op === '-' && e.e.t === 'num' && /^\d+$/.test(e.e.v) ? -Number(e.e.v) : null
  const n = num ?? neg
  const row = e.t === 'name' ? rows.find((r) => r.slice(2).some((x) => foldName(x as string) === foldName(e.name))) : n === null ? undefined : rows.find((r) => r[1] === n)
  return row ? row[0] : null
}
/** True when the expression cannot be an empty text (a non-empty literal somewhere in a `&` chain). */
const neverEmpty = (e: Expr): boolean => (e.t === 'str' && e.v !== '') || (e.t === 'binary' && e.op === '&' && (neverEmpty(e.l) || neverEmpty(e.r)))
/** The Python text of one argument, or null when it is the catalog's default / Access's "none" (not written, as to-python does). */
function docmdValue(def: ActionDef, a: ArgDef, e: Expr, c: Ctx): string | null {
  const yesNo = a.type === 'enum' && a.options?.[0] === 'yes'
  const textual = !a.required && (a.type === 'where' || a.type === 'text' || a.type === 'objectName')
  if (textual && e.t === 'str' && e.v === '') return null // "" means none, as an omitted argument
  const rows = ENUMS[`${def.name}.${a.name}`] ?? ENUMS[a.name]
  const v = rows ? enumValue(rows, e) : null
  if (v !== null) {
    if (a.options && !a.options.includes(v)) return fail('approx')
    return yesNo ? (v === 'yes' ? 'True' : 'False') : v === a.default ? null : pyStr(v)
  }
  if (yesNo) { // a yes/no argument is a bool: True / False, a number (0 False, else True) or a bool expression; the host refuses anything else
    const b = litBool(e, c)
    if (b !== null) return b ? 'True' : 'False'
    const x = expr(e, c)
    return x.ty === 'bool' ? x.s : fail('approx')
  }
  if (a.type === 'enum' || a.type === 'objectType') return fail('approx') // not a constant: the value cannot be chosen here
  if (!textual || e.t === 'str') return expr(e, c).s
  // a text that may be "" (`strWhere = ""` is routine VBA): the host parses '' as an error, so empty becomes None
  return neverEmpty(e) ? expr(e, c).s : `(${text(e, c)}) or None`
}
/** DoCmd.TransferSpreadsheet acExport -> the catalog's ExportWithFormatting (R16); the table or query kind comes from env.objects. */
function transferSpreadsheet(args: Arg[], c: Ctx): Node {
  const [type, sheet, table, file, header, range] = bind(args, ['TransferType', 'SpreadsheetType', 'TableName', 'FileName', 'HasFieldNames', 'Range', 'UseOA'])
  const objs = c.env.objects
  if (!objs || !table || table.t !== 'str' || !file || !type || enumValue([['export', 1, 'acExport']], type) !== 'export' || range) return fail('approx')
  if (header && litBool(header, c) !== true) return fail('approx') // an export always writes the field names
  // .xls types (Excel9 and older) are TODO: BaseCraft writes .xlsx; Excel12 / Excel12Xml / omitted are fine
  if (sheet && !(sheet.t === 'name' ? ['acspreadsheettypeexcel12', 'acspreadsheettypeexcel12xml'].includes(foldName(sheet.name)) : sheet.t === 'num' && (sheet.v === '9' || sheet.v === '10'))) return fail('approx')
  const key = foldName(table.v), isT = objs.tables.some((n) => foldName(n) === key), isQ = objs.queries.some((n) => foldName(n) === key)
  if (isT === isQ) return fail('approx')
  const out = docmdValue(actionDef('ExportWithFormatting')!, actionDef('ExportWithFormatting')!.args.find((a) => a.name === 'OutputFile')!, file, c)
  if (out === null) return fail('approx')
  return val(`docmd.export_with_formatting(object_type="${isT ? 'table' : 'query'}", object_name=${pyStr(table.v)}, output_format="excel", output_file=${out})`)
}
function docmdNode(name: string, args: Arg[], c: Ctx): Node {
  const f = foldName(name)
  const call = (s: string): Node => val(s)
  if (f === 'cancelevent') return args.length ? fail('approx') : call('docmd.cancel_event()')
  if (f === 'transferspreadsheet') return transferSpreadsheet(args, c)
  if (f === 'runsql') {
    const [sql, tx] = bind(args, ['SQLStatement', 'UseTransaction'])
    return !sql || tx ? fail('approx') : call(`db.execute(${expr(sql, c).s})`)
  }
  if (f === 'runmacro') {
    const [m, ...rest] = bind(args, ['MacroName', 'RepeatCount', 'RepeatExpression'])
    return !m || rest.some(Boolean) ? fail('approx') : call(`docmd.run_macro(${expr(m, c).s})`)
  }
  if (f === 'runcommand') {
    const [cmd, ...rest] = bind(args, ['Command'])
    const nm = cmd?.t === 'name' ? Object.keys(ACCMD).find((k) => foldName(k) === foldName(cmd.name)) : cmd?.t === 'num' ? ACCMD_NUMBER[Number(cmd.v)] : undefined
    return !nm || rest.length ? fail('approx') : call(ACCMD[nm])
  }
  const spec = DOCMD[f]
  if (!spec) return fail('unknownMember')
  const def = actionDef(spec.a)!
  const given = bind(args, spec.p.map((p) => p[0]))
  if (spec.must?.some((m) => !given[spec.p.findIndex((x) => x[0] === m)])) return fail('approx')
  const out = new Map<string, string>()
  spec.p.forEach(([, target], i) => {
    const e = given[i]
    if (!e) return
    if (target === null) return fail('approx')
    if (Array.isArray(target)) { if (e.t !== 'name' || !target.some((x) => foldName(x) === foldName(e.name))) fail('approx'); return }
    const v = docmdValue(def, def.args.find((x) => x.name === target)!, e, c)
    if (v !== null) out.set(target, v)
  })
  const kws: string[] = []
  for (const a of def.args) {
    const omitted = spec.p.some(([, t], i) => t === a.name && !given[i]) // not written by the VBA: Access's own default, which may not be the catalog's
    const o = out.get(a.name) ?? (omitted ? OMITTED[`${def.name}.${a.name}`] : undefined)
    if (o !== undefined) kws.push(`${snake(a.name)}=${o}`)
    else if (a.required) return fail('approx')
  }
  return call(`docmd.${f === 'close' ? 'close' : snake(def.name)}(${kws.join(', ')})`)
}

// --- calls ---
const RS_TYPES: Record<number, string> = { 1: 'table', 2: 'dynaset', 4: 'snapshot', 8: 'forward_only' }
/** The number an argument is, when it is made of DAO constants and numbers added or Or-ed (`dbFailOnError + dbSeeChanges`); null when it is not certain. */
function constValue(e: Expr): number | null {
  if (e.t === 'num') return /^\d+$/.test(e.v) ? Number(e.v) : null
  if (e.t === 'name') return constNumberOf(e.name)
  if (e.t === 'binary' && (e.op === '+' || e.op === 'Or')) { const a = constValue(e.l), b = constValue(e.r); return a === null || b === null ? null : a | b }
  return null
}
const RS_NO_ARGS = new Set(['move_first', 'move_last', 'move_next', 'move_previous', 'edit', 'add_new', 'update', 'cancel_update', 'delete', 'close'])
const noArgs = (args: Arg[]): void => { if (args.length) fail('approx') }
const argTexts = (args: Arg[], c: Ctx): string => args.map((a) => (!a.value || a.name ? fail('approx') : expr(a.value, c).s)).join(', ')

function callBound(b: Node, args: Arg[], c: Ctx): Node {
  const base = b.base!, name = b.name!, f = foldName(name), m = vbaMember(name)
  switch (base.k) {
    case 'db': {
      if (f === 'execute') {
        const [sql, options] = bind(args, ['Query', 'Options'])
        if (!sql) return fail('approx')
        // without dbFailOnError DAO writes the records that can be and skips the others; with it (or with options that are not certain) one failure undoes the query
        const opt = options ? constValue(options) : 0
        return val(`${base.py}.execute(${expr(sql, c).s}${opt !== null && !(opt & 128) ? ', fail_on_error=False' : ''})`)
      }
      if (f === 'openrecordset') {
        const [src, type] = bind(args, ['Name', 'Type', 'Options', 'LockEdits'])
        const kind = type ? RS_TYPES[constValue(type) ?? -1] : undefined
        return src ? { k: 'rs', py: `${base.py}.open_recordset(${expr(src, c).s}${kind ? `, type='${kind}'` : ''})` } : fail('approx')
      }
      if (f === 'querydefs') return { k: 'qd', py: `${base.py}.query_def(${nameKey(args, c)})` }
      return fail('unknownMember')
    }
    case 'rs':
      if (m === 'fields') return byKey(base, keyArg(args), c)
      if (['find_first', 'find_next', 'find_previous', 'find_last', 'move'].includes(m)) return args.length === 1 ? val(`${base.py}.${m}(${argTexts(args, c)})`) : fail('approx')
      if (m === 'seek') return args.length >= 2 && args[0]!.value?.t === 'str' ? val(`${base.py}.seek(${argTexts(args, c)})`) : fail('approx')
      if (m === 'clone') { noArgs(args); return { k: 'rs', py: `${base.py}.clone()` } }
      if (m === 'open_recordset') return { k: 'rs', py: `${base.py}.open_recordset()` }   // after Filter / Sort: the new recordset has them
      if (RS_NO_ARGS.has(m)) { noArgs(args); return val(`${base.py}.${m}()`) }
      return fail('approx')
    case 'ws': {
      if (f === 'workspaces') { const k = keyArg(args); return k.t === 'num' && k.v === '0' ? { k: 'ws', py: base.py } : fail('approx') }
      if (f === 'close') return val('None')
      if (f === 'committrans' && args.length > 1) return fail('approx')
      return val(`${base.py}.${f === 'begintrans' ? 'begin_trans' : f === 'committrans' ? 'commit_trans' : 'rollback'}()`)
    }
    case 'ctl':
      if (m === 'column') return args.length === 1 || args.length === 2 ? val(`${base.py}.column(${argTexts(args, c)})`) : fail('approx')
      noArgs(args)
      return val(`${base.py}.${m}()`)
    case 'me': case 'form':
      if (b.proc) return val(`${ref(base.py, pyIdent(name))}(${argTexts(args, c)})`)
      if (f === 'controls') return byKey(base, keyArg(args), c)
      if (m === 'requery' && args.length > 1) return fail('approx')
      return val(`${base.py}.${m}(${argTexts(args, c)})`)
    case 'docmd': return docmdNode(name, args, c)
    case 'qd':
      if (f === 'parameters') return fieldNode(`${base.py}.parameters[${nameKey(args, c)}]`)
      return f === 'openrecordset' ? { k: 'rs', py: `${base.py}.open_recordset()` } : fail('unknownMember') // its Type and Options are not carried, as CurrentDb.OpenRecordset's
    case 'tv': {
      if (f === 'count') { noArgs(args); return val('len(tempvars)', 'num') }
      if (f === 'removeall') { noArgs(args); return val('tempvars.clear()') }
      if (f === 'add') {
        const [n, v] = bind(args, ['Name', 'Value'])
        return n && v ? val(`${tempVar(n, c).py} = ${expr(v, c).s}`) : fail('approx')
      }
      const item = tempVar(keyArg(args), c)
      return f === 'remove' ? val(`del ${item.py}`) : item
    }
    default: return fail('unknownMember')
  }
}
/** The one argument of `QueryDefs("q")` / `Parameters("p")` as Python text: a name only (an index has no certain name). */
function nameKey(args: Arg[], c: Ctx): string {
  const key = keyArg(args)
  const k = expr(key, c)
  return key.t === 'str' || k.ty === 'str' ? k.s : fail('approx')
}
/** `TempVars("n")`: by its name only (an index has no certain name). */
function tempVar(key: Expr, c: Ctx): Node {
  const k = expr(key, c)
  return key.t === 'str' || k.ty === 'str' ? fieldNode(`tempvars[${k.s}]`) : fail('approx')
}
function applyCall(f: Node, args: Arg[], c: Ctx): Node {
  switch (f.k) {
    case 'fn': return f.py === 'msgbox' ? msgbox(args, c) : inputbox(args, c)
    case 'tv': return tempVar(keyArg(args), c)
    case 'qd': return fieldNode(`${f.py}.parameters[${nameKey(args, c)}]`)
    case 'bound': return callBound(f, args, c)
    case 'me': case 'form': case 'forms': case 'rs': return byKey(f, keyArg(args), c)
    case 'oos': return fail(f.reason!)
    case 'db': return args.length ? fail('unknownMember') : f // `CurrentDb()` is `CurrentDb`
    case 'ws': { const k = args.length === 1 ? args[0]!.value : null; return k?.t === 'num' && k.v === '0' ? f : fail('approx') } // `DBEngine(0)`: the default workspace
    default: return fail('unknownMember')
  }
}

export function node(e: Expr, c: Ctx): Node | null {
  switch (e.t) {
    case 'name': return nameNode(e, c)
    case 'member': case 'bang': {
      const own = meOwn(e, c)
      if (own) return node(own, c)
      const b = e.obj ? node(e.obj, c) : withNode(c)
      if (b) return e.t === 'member' ? memberNode(b, e.name, c) : bangNode(b, e.name, c)
      return e.t === 'member' ? typedNode(classMember(e.obj, e.name, c)?.type, () => memberAccess(e, [], c)!.s) : null // a class member declared `As DAO.Recordset`…
    }
    case 'call': {
      const fn = meOwn(e.fn, c) ?? e.fn
      // a method of a class or a Function of the module, declared to return a recordset, a form…: the call is that object
      const method = fn.t === 'member' && (!fn.obj || !node(fn.obj, c)) ? classMember(fn.obj, fn.name, c) : undefined
      if (method && method.k !== 'field' && method.k !== 'prop') return typedNode(method.type, () => callE(fn, e.args, c).s)
      const f = node(fn, c)
      if (f) return applyCall(f, e.args, c)
      return fn.t === 'name' && c.sym.resolveCall(fn.name, c.proc).r === 'proc' ? typedNode(c.retTypes.get(foldName(fn.name)), () => callE(fn, e.args, c).s) : null
    }
    default: return null
  }
}

/** A node read as a value: a control gives its `.value`. */
function asValue(n: Node, c: Ctx): E {
  switch (n.k) {
    case 'ctl': return { s: `${n.py}.value`, p: 100, ty: 'any' }
    case 'val': return { s: n.py, p: 100, ty: n.ty ?? 'any', exact: n.exact, answer: n.answer }
    case 'bound': return asValue(callBound(n, [], c), c)
    case 'oos': return fail(n.reason!)
    case 'fn': case 'docmd': return fail('approx')
    default: return { s: n.py, p: 100, ty: 'any' }
  }
}

/** Hook of emit-expr.ts: the Python for a name / member / bang / call that designates an Access object, else null. */
export function mapAccess(e: Expr, c: Ctx): E | null {
  const n = node(e, c)
  return n ? asValue(n, c) : null
}
/** The object itself (a control stays the control): for `Set x = …` and `With …`. */
export function objectE(e: Expr, c: Ctx): E | null {
  const n = node(e, c)
  return n ? (n.k === 'ctl' ? { s: n.py, p: 100, ty: 'any' } : asValue(n, c)) : null
}

// --- statements ---
const litBool = (e: Expr, c: Ctx): boolean | null => {
  if (e.t === 'num') return /^\d+$/.test(e.v) ? Number(e.v) !== 0 : null
  if (e.t === 'unary' && e.op === '-') return litBool(e.e, c)
  if (e.t === 'name' && c.sym.resolve(e.name, c.proc).r === 'const') { const f = foldName(e.name); return f === 'true' ? true : f === 'false' ? false : null }
  return null
}
/** `Cancel = <value>` of an event procedure. */
function cancelStmt(value: Expr, c: Ctx): string[] {
  const b = litBool(value, c)
  if (b !== null) return b ? ['docmd.cancel_event()'] : []
  return [`if ${cond(value, c)}:`, '    docmd.cancel_event()']
}

function assignStmt(s: Extract<Stmt, { t: 'assign' }>, c: Ctx): string[] | null {
  const t = s.target
  if (t.t === 'name') {
    const f = foldName(t.name)
    if (c.sym.resolve(t.name, c.proc).r === 'local' && eventParams(c.proc, c).has(f)) {
      if (f === 'cancel') return cancelStmt(s.value, c)
      return eventArg(t.name, c) === 'event.response' ? [`event.response = ${expr(s.value, c).s}`] : fail('eventArg')
    }
    // a bare control or field name of the form given a value
    if (!s.set && isFormModule(c) && c.sym.resolve(t.name, c.proc).r === 'member') return [`${ctlOf({ k: 'me', py: 'me' }, t.name, c).py}.value = ${expr(s.value, c).s}`]
    if (!s.set) return null
    const kind = varNode(t.name, c)?.k
    if (s.value.t === 'name' && foldName(s.value.name) === 'nothing' && (kind === 'rs' || kind === 'db' || kind === 'qd' || kind === 'ws')) return [`${varRef(t.name, c)} = None`]
    const o = node(s.value, c)
    return o && o.k === 'ctl' ? [`${varRef(t.name, c)} = ${o.py}`] : null // a control reference, not its value
  }
  if (t.t !== 'member' && t.t !== 'bang' && t.t !== 'call') return null
  const n = node(t, c)
  if (!n) return null
  if (n.k === 'oos') return fail(n.reason!)
  const v = expr(s.value, c).s
  if (n.k === 'ctl') return [`${n.py}.value = ${v}`]
  return n.k === 'val' && n.lv ? [`${n.py} = ${v}`] : fail('approx')
}

/** Folded name of `e` when it is a name the module does not define (`Beep`, `Debug`), else null. */
const freeName = (e: Expr | null, c: Ctx): string | null => (e?.t === 'name' && ['unknown', 'builtin'].includes(c.sym.resolve(e.name, c.proc).r) ? foldName(e.name) : null)
/** `Beep`, `Debug.Print x`. `Quit` and `Application.Quit` stay a TODO on purpose: start-up code runs them when a check fails (a file, a linked table), and
 *  such checks are often not converted (a Function whose body is a TODO gives False): the converted `Quit` would close BaseCraft at every opening. */
function smallStmt(s: Extract<Stmt, { t: 'call' }>, c: Ctx): string[] | null {
  const f = freeName(s.callee, c)
  const of = s.callee.t === 'member' ? freeName(s.callee.obj, c) : null
  const m = s.callee.t === 'member' ? foldName(s.callee.name) : ''
  if (f === 'beep' && !s.args.length) return ['docmd.beep()']
  if (of === 'debug' && m === 'print') return [`print(${s.args.map((a) => (!a.value || a.name ? fail('approx') : text(a.value, c))).join(', ')})`]
  return null
}

function callStmt(s: Extract<Stmt, { t: 'call' }>, c: Ctx): string[] | null {
  const small = smallStmt(s, c)
  if (small) return small
  const n = node(s.callee, c)
  if (!n) return null
  if (n.k === 'bound' && foldName(n.name!) === 'close' && (n.base!.k === 'db' || n.base!.k === 'qd' || n.base!.k === 'ws')) return [] // the `db` global is not a handle: nothing to close (`rs.Close` goes to `rs.close()`, which frees the host's handle)
  const r = n.k === 'bound' ? callBound(n, s.args, c) : applyCall(n, s.args, c)
  return r.k === 'val' || r.k === 'rs' ? [r.py] : fail('approx')
}

/** Hook of emit.ts: the statements that work on Access objects, else null. */
export function mapStmt(s: Stmt, c: Ctx): string[] | null {
  switch (s.t) {
    case 'assign': return assignStmt(s, c)
    case 'call': return callStmt(s, c)
    case 'unparsed': return OPEN_FILE.test(s.text) ? fail('files') : null
    default: return null
  }
}
