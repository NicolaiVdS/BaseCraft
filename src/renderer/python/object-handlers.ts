// What Python's forms, reports, me, screen, tempvars and app proxies ask of the window (D2 R6). Every handler is wrapped by `handled`.
import { foldName } from '../../shared/field-types'
import { EVENT_ARGS, sectionName } from '../../shared/design/events'
import { choice } from '../../shared/python/choice'
import { runtimeName } from '../../shared/design/runtime-props'
import { codeBehindModule } from '../../shared/python/code-behind'
import { sqlToWire, valueToWire, wireToValue } from '../../shared/python/values'
import { formNamed, formOfTab, listOpenForms, listOpenReports, resolveObjectMember, SUB_SEP, type FormInstance, type FormProp, type RecordTarget, type SettableProperty } from '../form/form-instances'
import { MAX_TEMP_VARS } from '../macro/engine'
import { setOnBand } from '../macro/macro-shell'
import { tempVars } from '../macro/temp-vars'
import type { DocTab } from '../state/app-state'
import { api } from '../bridge'
import { isMark, markOf, unmark } from '../renumbered'
import { topEvent } from './event-stack'
import { handled, handlerError } from './handler-error'
import type { BridgeHandler } from './python-host'

const bad = (what: unknown): never => { throw new Error(`bc:badArgument|${String(what)}`) }
/** A form by name; `FormSubDeeper` is the form shown by the subform control Sub of Form (Me.Sub.form). */
export const formOf = async (n: unknown): Promise<FormInstance> => {
  const [top = '', ...subs] = String(n).split(SUB_SEP)
  let f = formNamed(top) ?? ((): never => { throw new Error(`bc:notOpen||${top}`) })()
  for (const c of subs) {
    await f.followSubform?.(c)   // a subform on a page not shown: its rows for the master's record first
    f = f.subform(c) ?? ((): never => { throw new Error(`bc:notFound||${c}`) })()
  }
  return f
}
const PROPS = ['enabled', 'visible', 'locked', 'left', 'top', 'width', 'height', 'foreColor', 'backColor', 'caption', 'value', 'rowSource'] as const
const prop = (p: unknown): SettableProperty => choice('property', p, PROPS)
const LIST_PROPS = new Set(['listCount', 'listIndex'])
const FORM_PROPS: Record<string, FormProp> = { record_source: 'recordSource', filter: 'filter', filter_on: 'filterOn', order_by: 'orderBy', order_by_on: 'orderByOn', caption: 'caption', data_entry: 'dataEntry',
  open_args: 'openArgs', dirty: 'dirty', new_record: 'newRecord', bookmark: 'bookmark' }
const runtimeOf = (scope: 'form' | 'control', p: unknown): string | undefined => runtimeName(scope, String(p))   // the table of runtime-props.ts
const formProp = (p: unknown): FormProp => FORM_PROPS[choice('form property', p, Object.keys(FORM_PROPS))]!

const RECORD_TARGETS = ['previous', 'next', 'first', 'last', 'goTo', 'new'] as const
const METHODS: Record<string, (f: FormInstance, a: unknown[]) => unknown> = {
  requery: (f, [c]) => f.requery(c == null ? undefined : String(c)),
  goToRecord: (f, [r, o]) => f.goToRecord(choice('record', r, RECORD_TARGETS) as RecordTarget, o == null ? undefined : Number(o)),
  goToControl: (f, [c]) => f.goToControl(String(c)),
  saveRecord: (f) => f.saveRecord(),
  undoRecord: (f) => f.undoRecord(),
  deleteRecord: (f) => f.deleteRecord(true),
  refreshRecord: (f) => f.refreshRecord(),
  applyFilter: (f, [w]) => f.applyFilter(String(w)),
  showAllRecords: (f) => f.showAllRecords(),
  refresh: (f) => f.refreshRecord(),
}

export function objectHandlers(o: { projectName(): string | null; activeTab(): DocTab | null }): Record<string, BridgeHandler> {
  const h: Record<string, BridgeHandler> = {
    'forms.list': async () => listOpenForms().map((f) => f.name),
    'forms.name': async ([n]) => formNamed(String(n))?.name ?? null,
    'form.get': async ([f, c, p]) => {
      const x = await formOf(f)
      if (LIST_PROPS.has(String(p))) { const l = await x.list(String(c)); return p === 'listCount' ? l.rows.length : l.index }
      if (p === 'rowSource') return (await x.list(String(c))).rowSource
      if (runtimeOf('control', p)) return valueToWire(x.namedProp(String(c), String(p)))
      if (p === 'text') return x.text ? x.text(String(c)) : valueToWire(x.value(String(c)))
      return valueToWire(p === 'value' ? x.value(String(c)) : x.property(String(c), prop(p)))
    },
    'form.set': async ([f, c, p, v]) => {
      const x = await formOf(f)
      if (p === 'listCount') bad(p)
      if (runtimeOf('control', p)) { x.setNamedProp(String(c), String(p), wireToValue(v)); return null }
      if (p === 'text') { await x.setValue(String(c), wireToValue(v == null ? '' : String(v))); return null }   // the text the box holds, as typed: the control's value
      if (p === 'listIndex') {   // Access: the row's bound value becomes the control's value; -1: none
        const l = await x.list(String(c)), i = Number(v)
        if (!Number.isInteger(i) || i < -1 || i >= l.rows.length) bad(i)
        await x.setValue(String(c), i < 0 ? null : wireToValue(sqlToWire(l.bound[i]!, undefined)))
        return null
      }
      if (p === 'value') await x.setValue(String(c), wireToValue(v))
      else await x.setProperty(String(c), prop(p), wireToValue(v))
      return null
    },
    'form.do': async ([f, m, a]) => {
      const x = await formOf(f)
      const run = Object.hasOwn(METHODS, String(m)) ? METHODS[String(m)]! : bad(m)   // internal: the Python side names the method
      await run(x, Array.isArray(a) ? a : [])
      return null
    },
    'form.prop.get': async ([f, p]) => {
      const x = await formOf(f)
      if (p === 'name') return x.name
      if (runtimeOf('form', p)) return valueToWire(x.namedProp(null, String(p)))
      const w = valueToWire(x.formProp(formProp(p)))
      if (p !== 'bookmark' || typeof w !== 'number') return w
      const ref = x.recordsRequest()?.ref   // a bookmark keeps its table and the sequence it was read at (renumbered.ts)
      const table = ref?.kind === 'table' ? ref.name : ref ? (await api.sources.describe(ref)).keyTable : undefined
      return table === undefined ? w : markOf(table, w)
    },
    'form.prop.set': async ([f, p, v]) => {
      if (runtimeOf('form', p)) { (await formOf(f)).setNamedProp(null, String(p), wireToValue(v)); return null }
      const n = unmark(v)
      if (isMark(v) && n === null) throw new Error('bc:cantGoToRecord')
      await (await formOf(f)).setFormProp(formProp(p), wireToValue(n)); return null
    },
    'form.module': async ([f]) => codeBehindModule('form', (await formOf(f)).name),   // `form.Proc()`: the procedure is looked for there
    'control.call': async ([f, c, m, a]) => {
      const x = await formOf(f), args = Array.isArray(a) ? a : []
      if (m === 'requery') return void (await x.requery(String(c)))
      if (m === 'setFocus') return void (await x.goToControl(String(c)))
      if (m === 'itemsSelected') return [...x.picks(String(c))]
      if (m === 'selected') {   // selected(i): is row i picked; selected(i, on): picks or drops it
        const i = Number(args[0])
        if (args.length > 1) { await x.setPick(String(c), i, !!args[1]); return null }
        return x.picks(String(c)).includes(i)
      }
      if (m !== 'column') return bad(m)
      const l = await x.list(String(c)), n = Number(args[0]), row = args[1] == null ? l.index : Number(args[1])
      if (!Number.isInteger(n) || n < 0) bad(n)
      return row >= 0 && row < l.rows.length ? sqlToWire(l.rows[row]![n] ?? null, undefined) : null   // Access: Null for no row
    },
    'reports.list': async () => listOpenReports().map((r) => r.name),
    'reports.name': async ([n]) => listOpenReports().find((r) => foldName(r.name) === foldName(String(n)))?.name ?? null,
    'report.get': async ([r, c]) => valueToWire(await resolveObjectMember(['Reports', String(r), String(c)])),
    'report.set': async ([, c, p, v]) => {
      const e = topEvent()?.report
      setOnBand(e, String(c) || (e ? sectionName(e.section, e.groupLevel) : ''), prop(p), wireToValue(v))
      return null
    },
    'event.current': async () => {
      const e = topEvent()
      return e ? { kind: e.object.kind, name: e.path ?? e.object.name, control: e.control ?? null, event: e.event } : null   // `me`: the instance, a subform's by its path
    },
    'event.cancel': async () => { const e = topEvent(); if (e?.cancellable) e.cancelled = true; return null },
    // Python's `event`: what the running event gives its code; a number set on one its code may change is read back by the event
    'event.args': async () => ({ ...topEvent()?.args }),
    'event.setArg': async ([n, v]) => {
      const e = topEvent(), k = String(n)
      if (!e?.args || EVENT_ARGS[e.event]?.[k] !== 'write' || typeof v !== 'number') return false
      e.args[k] = v
      return true
    },
    'screen.active': async () => {
      const e = topEvent()
      // in a subform's event the active form is the one that holds it, and its active control that subform control (as Access's Screen)
      const [top = '', sub] = (e?.path ?? '').split(SUB_SEP)
      if (e?.object.kind === 'form') return sub === undefined ? { form: e.object.name, control: e.control ?? null } : { form: top, control: sub }
      const t = o.activeTab()
      const f = t && formOfTab(t.id)
      return { form: f?.name ?? null, control: f?.activeControl() ?? null }
    },
    'tempvars.get': async ([n]) => valueToWire(tempVars.get(foldName(String(n))) ?? null),
    'tempvars.set': async ([n, v]) => {
      const k = foldName(String(n))
      if (!tempVars.has(k) && tempVars.size >= MAX_TEMP_VARS) throw new Error('bc:tooManyTempVars')
      tempVars.set(k, wireToValue(v))
      return null
    },
    'tempvars.delete': async ([n]) => { tempVars.delete(foldName(String(n))); return null },
    'tempvars.clear': async () => { tempVars.clear(); return null },
    'tempvars.names': async () => [...tempVars.keys()],
    // the sentence and Access's number for a failure Python itself found (errors.fail): `code`, or `code|sub` with a detail
    'error.text': async ([code, detail]) => {
      const c = String(code), e = handlerError(new Error(c.includes('|') ? `bc:${c}|${String(detail)}` : `bc:${c}||${String(detail)}`))
      return { text: e.message, number: e.number }
    },
    'app.project': async () => ({ name: o.projectName() }),
  }
  return Object.fromEntries(Object.entries(h).map(([k, f]) => [k, handled(f)]))
}
