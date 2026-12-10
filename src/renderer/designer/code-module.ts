// B6: the code-behind module of a form or report: created on demand, with the event procedure the user is going to write.
import { codeBehindModule } from '../../shared/python/code-behind'
import { sameName } from '../../shared/field-types'
import { moduleDefForSave, parseModuleDef } from '../../shared/python/module-def'
import { api } from '../bridge'
import { pythonHost } from '../python/python-host'
import { shellDispatch } from '../shell/modal-tab'

const defLine = (source: string, fn: string): number => source.split(/\r?\n/).findIndex((l) => new RegExp(String.raw`^\s*(?:async\s+)?def\s+${fn}\s*\(`, 'i').test(l)) + 1

/** Saves `source` as the module (exports from Python; the engine down: saved anyway, as the module editor does) and resets the user modules. */
export async function saveModuleSource(module: string, source: string): Promise<void> {
  let exports: { name: string; params: string[] }[] = [], down = false
  try { exports = (await pythonHost().exports(source)).exports } catch { down = true }
  const exists = (await api.objects.list('module')).some((m) => sameName(m.name, module))   // objects.get throws bc:notFound on a new module
  const stored = exists ? (await api.objects.get('module', module)).definition : null   // a failed read propagates (no save: the original VBA must not be lost)
  const r = await api.objects.save('module', module, moduleDefForSave(stored == null ? null : parseModuleDef(stored), source, exports), null)
  if (!r.ok) throw new Error(`bc:${r.reason}`)
  shellDispatch({ type: 'objectSaved', kind: 'module', name: module })
  if (!down && pythonHost().state() !== 'off') await pythonHost().reset()
}

// Objects whose module View Code created since they were last saved: closing them without saving takes the module with them (Access).
const madeByViewCode = new Map<string, { kind: 'form' | 'report'; object: string }>()
const key = (kind: string, object: string) => `${kind}:${object.toLowerCase()}`
/** The object was saved (as `savedAs`, its module follows a new name) or closed unchanged: its module stays. */
export async function keepCodeBehind(kind: 'form' | 'report', object: string, savedAs: string = object): Promise<void> {
  if (!madeByViewCode.delete(key(kind, object)) || sameName(object, savedAs)) return
  const from = codeBehindModule(kind, object), to = codeBehindModule(kind, savedAs)
  if (!(await api.objects.list('module')).some((m) => sameName(m.name, from))) return
  if ((await api.objects.rename('module', from, to)).ok) shellDispatch({ type: 'objectRenamed', kind: 'module', from, to })
}
/** The user saved a module: when it is the code of an object saved before, that code is theirs now, whatever happens to the design. */
export async function moduleSavedByUser(module: string): Promise<void> {
  for (const [k, v] of madeByViewCode) {
    if (!sameName(codeBehindModule(v.kind, v.object), module)) continue
    if ((await api.objects.list(v.kind)).some((o) => sameName(o.name, v.object))) madeByViewCode.delete(k)
  }
}
/** The object's changes are discarded: the module View Code created for it goes (its tab closes); a module that existed stays. */
export async function discardCodeBehind(kind: 'form' | 'report', object: string): Promise<void> {
  if (!madeByViewCode.delete(key(kind, object))) return
  const module = codeBehindModule(kind, object)
  const found = (await api.objects.list('module')).find((m) => sameName(m.name, module))
  if (!found) return
  await api.objects.delete('module', found.name)
  shellDispatch({ type: 'objectDeleted', kind: 'module', name: found.name })
}

/** The module of the form or report, with `fn` in it (an empty `def` is added when missing); its line. */
export async function ensureCodeBehind(kind: 'form' | 'report', object: string, fn: string | null): Promise<{ module: string; line: number }> {
  const module = codeBehindModule(kind, object)
  const found = (await api.objects.list('module')).find((m) => sameName(m.name, module))
  let source = found ? ((await api.objects.get('module', found.name)).definition as { source?: string } | null)?.source ?? '' : `# Code of the ${kind} ${object}\n`
  const missing = fn !== null && defLine(source, fn) === 0
  if (missing) source = `${source.replace(/\s+$/, '')}\n\n\ndef ${fn}():\n    pass\n`
  if (!found || missing) await saveModuleSource(found?.name ?? module, source)
  if (!found) madeByViewCode.set(key(kind, object), { kind, object })
  return { module: found?.name ?? module, line: fn ? defLine(source, fn) || 1 : 0 }
}
