// VBA -> Python converter entry point (spec 5): lexer -> parser -> symbol pass -> emitter.
import type { ModuleExport } from '../python/bridge'
import { emitModule } from './emit'
import type { VbaNote } from './emit-expr'
import { hasClassHeader, lexVba } from './lexer'
import { parseVba } from './parser'
import { commentName } from './safe-name'
import type { VbaEnv } from './symbols'

export type { TodoReason, VbaNote } from './emit-expr'
export type { VbaEnv } from './symbols'
export interface VbaConverted { source: string; exports: ModuleExport[]; notes: VbaNote[]; lines: number }

export function convertVba(text: string, o0: { kind: 'module' | 'class' | 'form' | 'report'; name: string; env: VbaEnv }): VbaConverted {
  // a class module's export starts with `VERSION 1.0 CLASS` (the import may also say `kind: 'class'` itself)
  const o = o0.kind === 'module' && hasClassHeader(text) ? { ...o0, kind: 'class' as const } : o0
  let e: ReturnType<typeof emitModule>
  try {
    e = emitModule(parseVba(lexVba(text), o.kind === 'module' ? 'module' : 'class'), text, o)
  } catch {
    // never throws: the whole module as comments, one TODO
    const raw = text.split(/\r\n|\r|\n/)
    e = { body: raw.map((l, i) => (i === 0 ? `# TODO VBA (line 1, unparsed): ${l.trim()}` : `# ${l}`.trimEnd())), imports: [], exports: [], notes: [{ proc: null, line: 1, reason: 'unparsed' }] }
  }
  const out = [`# Converted from VBA "${commentName(o.name)}" by BaseCraft. Lines marked TODO need your attention.`]
  // ruling R2: one `from basecraft import vba` line, every helper written `vba.<name>`
  if (e.body.some((l) => !l.trim().startsWith('#') && /\bvba\./.test(l))) out.push('from basecraft import vba')
  out.push(...e.imports.map((i) => `import ${i}`))
  if (out.length > 1) out.push('')
  out.push(...e.body)
  return { source: `${out.join('\n')}\n`, exports: e.exports, notes: e.notes, lines: out.length }
}
