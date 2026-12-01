// Convert VBA to Python (spec 5.5): a module an older BaseCraft imported as commented VBA is converted in place, from the VBA those comments hold.
import { sameName } from '../../shared/field-types'
import { codeBehindModule } from '../../shared/python/code-behind'
import type { ModuleExport } from '../../shared/python/bridge'
import { parseModuleDef, type ModuleDef } from '../../shared/python/module-def'
import { commentedVbaName, isCommentedVba } from '../../shared/vba/commented'
import { convertVba, type VbaEnv } from '../../shared/vba/convert'
import { codeEntry, codeKey, controlNames, standardEntry, type ModuleEntry } from '../../shared/vba/env'
import { hasClassHeader } from '../../shared/vba/lexer'
import { api } from '../bridge'
import { parseFormDoc } from '../form/form-def'
import type { ModalApi } from '../shell/Modal'
import { shellDispatch } from '../shell/modal-tab'
import { pythonHost } from './python-host'

export interface VbaConversion { source: string; exports: ModuleExport[]; vba: NonNullable<ModuleDef['vba']> }

/** The VBA a module holds: the original kept at import, else its comments (E5); a hand-written module has none. */
const vbaOf = (def: ModuleDef): { text: string; source: string } | null => {
  if (def.vba) return def.vba
  const text = isCommentedVba(def.source)
  return text === null ? null : { text, source: commentedVbaName(def.source)! }
}

/** Pass 1 over every module of the database (the import's entries, one module at a time) and its tables and queries. */
async function buildEnv(target: string): Promise<{ env: VbaEnv; key: string; kind: 'module' | 'class' | 'form' | 'report'; form?: VbaEnv['form']; missing?: string } | null> {
  const [modules, forms, reports, queries, tables] = await Promise.all([api.objects.list('module'), api.objects.list('form'), api.objects.list('report'), api.objects.list('query'), api.tables.list()])
  const env: VbaEnv = { modules: new Map(), objects: { tables: tables.map((t) => t.name), queries: queries.map((q) => q.name) } }
  let found: { key: string; kind: 'module' | 'class' | 'form' | 'report'; form?: VbaEnv['form']; missing?: string } | null = null
  for (const m of modules) {
    let def: ModuleDef
    try { def = parseModuleDef((await api.objects.get('module', m.name))?.definition) } catch { continue }
    const vba = vbaOf(def)
    if (!vba) continue   // a module written in Python: nothing for VBA to call by its Access name
    const design = ([...forms.map((o) => ({ kind: 'form' as const, name: o.name })), ...reports.map((o) => ({ kind: 'report' as const, name: o.name }))])
      .find((d) => sameName(codeBehindModule(d.kind, d.name), m.name))
    // a `Form_X` / `Report_X` module is code-behind even when its design is gone or renamed (R23): it is never converted as a standard module
    const pk = /^(form|report)_(.*)$/is.exec(vba.source)
    const dk = design?.kind ?? (pk ? pk[1]!.toLowerCase() as 'form' | 'report' : null)
    let key = vba.source, kind: 'module' | 'class' | 'form' | 'report' = hasClassHeader(vba.text) ? 'class' : 'module'
    let entry: ModuleEntry | null, form: VbaEnv['form'], missing: string | undefined
    if (dk) {
      key = pk ? vba.source : codeKey(dk, design!.name)   // the name it had in Access, as the import keys it
      kind = dk
      let controls: string[] = [], fields: string[] = []
      if (design) {
        try {
          const doc = parseFormDoc((await api.objects.get(design.kind, design.name))?.definition).doc
          controls = controlNames(doc)
          if (doc.recordSource?.kind === 'table') fields = (await api.tables.design(doc.recordSource.name)).fields.map((f) => f.name)
        } catch { /* its controls or fields are unknown: the converter then keeps what it cannot resolve as TODO */ }
      } else missing = pk![2]   // no design: no control, no field, so every Me!X is a TODO
      const e = codeEntry(dk, m.name, vba.text, controls, fields)
      entry = e?.entry ?? null; form = e?.form
    } else entry = standardEntry(vba.text, m.name)
    if (entry) env.modules.set(key, entry)
    if (sameName(m.name, target)) found = { key, kind, form, missing }
  }
  return found ? { env, ...found } : null
}

/** Converts the commented VBA of module `name` (its saved text, or `source`: the editor's current one) and saves the result under the same
 *  name: `{ source, exports, vba }` with the VBA stripped of its comments. The editor passes `apply` to put the result in its own text (so Ctrl+Z
 *  undoes it) and save it; without it the module is saved here. The exports are the converter's. */
export async function convertCommentedModule(name: string, modal: ModalApi, o: { source?: string; apply?(r: VbaConversion): Promise<void>; current?(): string } = {}): Promise<'converted' | 'cancelled' | 'notCommented' | 'changed'> {
  const def = parseModuleDef((await api.objects.get('module', name))?.definition)
  const text = isCommentedVba(o.source ?? def.source)
  if (text === null) return 'notCommented'
  const answer = await modal.confirm({ titleKey: 'module.convertVba.title', messageKey: o.apply ? 'module.convertVba.confirm' : 'module.convertVba.confirmSaved', buttons: ['ok', 'cancel'] })
  if (answer !== 'ok') return 'cancelled'
  const built = await buildEnv(name)
  const source = o.source ?? def.source
  if (o.current && o.current() !== source) return 'changed'   // typed while the dialog and the env build were under way: nothing is overwritten
  const vbaName = commentedVbaName(source) ?? name
  // the module itself, under the name it had in Access (the editor's text may differ from the saved one: it is the one converted)
  const c = convertVba(text, { kind: built?.kind ?? (hasClassHeader(text) ? 'class' : 'module'), name: built?.key ?? vbaName, env: { ...(built?.env ?? { modules: new Map() }), form: built?.form } })
  // the design is gone or renamed: one TODO under the header, every Me!X is a TODO too (R23)
  const src = built?.missing === undefined ? c.source : c.source.replace('\n', `\n# TODO VBA (line 1, approx): ${built.kind} "${built.missing}" not found, its controls and fields are unknown\n`)
  const result: VbaConversion = { source: src, exports: c.exports, vba: { text, source: def.vba?.source ?? vbaName } }
  if (o.apply) await o.apply(result)
  else {
    const r = await api.objects.save('module', name, { formatVersion: '1.0', ...result }, name)   // `name` as the original: null would mean a new object
    if (!r.ok) throw new Error(`bc:${r.reason}`)
    shellDispatch({ type: 'objectSaved', kind: 'module', name })
    if (pythonHost().state() !== 'off') await pythonHost().reset()   // R7: a saved module resets every user module
  }
  return 'converted'
}
