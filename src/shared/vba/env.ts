// Pass 1 of the converter for one module: its entry in `VbaEnv` (what other modules may call). Shared by the import (main) and the
// Convert VBA to Python command (renderer). Never throws: a module that does not parse has no entry (it is converted without one).
import { flattenControls, type DesignDoc } from '../design/model'
import { foldName } from '../field-types'
import { classMembers, hasInitCode, moduleProps, udtField, udtOk } from './classes'
import { hasClassHeader, lexVba } from './lexer'
import { parseVba } from './parser'
import type { ModuleEntry, VbaEnv } from './symbols'
import { scanModule } from './symbols'

export type { ModuleEntry }

export type FormInfo = NonNullable<VbaEnv['form']>

const parse = (text: string, kind: 'module' | 'class') => { try { return parseVba(lexVba(text), kind) } catch { return null } }

/** The key of the code of a form or report in `VbaEnv.modules`: its module's name in Access. */
export const codeKey = (kind: 'form' | 'report', name: string): string => `${kind === 'form' ? 'Form' : 'Report'}_${name}`

/** The controls of a design, by name (what a code-behind may name). */
export const controlNames = (doc: DesignDoc): string[] => flattenControls(doc.sections.flatMap((s) => s.controls)).map((c) => c.name)

/** The entry of a standard or class module (`python`: its name here). */
export function standardEntry(text: string, python: string): ModuleEntry | null {
  try {
    const isClass = hasClassHeader(text)
    const parsed = parse(text, isClass ? 'class' : 'module')
    if (!parsed) return null
    if (isClass) {
      const members = classMembers(parsed)
      return { python, kind: 'class', publics: members.map((x) => x.name), members, initCode: hasInitCode(parsed) }
    }
    const vars = parsed.decls.flatMap((d) => (d.kind === 'var' && (d.scope === 'public' || d.scope === 'global') ? d.vars.map((v) => v.name)
      : d.kind === 'const' && d.isPublic ? d.vars.map((v) => v.name) : d.kind === 'enum' && d.isPublic ? d.members.map((x) => x.name) : []))
    const varTypes: Record<string, string> = {}
    for (const d of parsed.decls) {
      if ((d.kind === 'var' && (d.scope === 'public' || d.scope === 'global')) || (d.kind === 'const' && d.isPublic)) for (const v of d.vars) { if (v.type && !v.isArray) varTypes[foldName(v.name)] = v.type }
      else if (d.kind === 'enum' && d.isPublic) for (const x of d.members) varTypes[foldName(x.name)] = 'Long'
    }
    const types = parsed.decls.flatMap((d) => (d.kind === 'type' && d.isPublic && udtOk(d.fields) ? [{ name: d.name, fields: d.fields.map(udtField) }] : []))
    const enums = parsed.decls.flatMap((d) => (d.kind === 'enum' && d.isPublic ? [d.name] : []))
    const sigs = Object.fromEntries(parsed.procs.filter((p) => p.isPublic && (p.kind === 'sub' || p.kind === 'function'))
      .map((p) => [foldName(p.name), p.params.map((x) => ({ name: x.name, optional: x.optional, paramArray: x.paramArray, type: x.type }))]))
    return { python, kind: 'module', publics: scanModule(parsed).publics, vars, props: moduleProps(parsed), varTypes, types, enums, sigs }
  } catch { return null }
}

/** The entry and the form info of the code of a form or report. */
export function codeEntry(kind: 'form' | 'report', python: string, code: string, controls: string[], fields: string[]): { entry: ModuleEntry; form: FormInfo } | null {
  try {
    const parsed = parse(code, 'class')
    return parsed ? { entry: { python, kind, publics: scanModule(parsed).publics }, form: { kind, controls, fields } } : null
  } catch { return null }
}
