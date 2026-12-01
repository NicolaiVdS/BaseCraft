// What Python's form properties need apart from the running view (Task 10): the source and sort texts, and their parsing. No React.
import type { RecordSourceRef, SortSpec, SourceInfo } from '../../shared/record-source'
import { toSourceRef } from '../../shared/record-source'
import { sameName } from '../../shared/field-types'

/** The text of Record Source: the table or query name, or the SQL; empty when unbound. */
export const sourceText = (ref: RecordSourceRef | null): string => (!ref ? '' : ref.kind === 'sql' ? ref.sql : ref.name)

/** `Record Source = text`: a table, a query or SQL (as db.open); empty: unbound; unknown: bc:notFound|unknownSource|text. */
export function sourceOf(text: string, tables: string[], queries: string[]): RecordSourceRef | null {
  if (!text.trim()) return null
  return toSourceRef(text, tables, queries) ?? ((): never => { throw new Error(`bc:notFound|unknownSource|${text}`) })()
}

/** Order By text as Access has it: `Field [ASC|DESC], [Other Field] DESC`; an unknown field is bc:notFound||<name>. */
export function parseOrderBy(text: string, info: SourceInfo | null): SortSpec[] {
  if (!text.trim()) return []
  return text.split(',').map((part) => {
    const m = /^\s*(?:\[[^\]]+\]\.)*(\[[^\]]+\]|[^\s\]]+)(?:\s+(asc|desc))?\s*$/i.exec(part)   // `[Form or table].[Field]`: the qualifier is dropped
    if (!m) throw new Error(`bc:badArgument|${part.trim()}`)
    const raw = m[1]!.replace(/^\[|\]$/g, '').replace(/^.*\./, '')
    const f = info?.fields.find((x) => sameName(x.name, raw))
    if (!f) throw new Error(`bc:notFound||${raw}`)
    return { field: f.name, dir: (m[2] ?? 'asc').toLowerCase() === 'desc' ? 'desc' : 'asc' } as SortSpec
  })
}

export const orderByText = (sort: readonly SortSpec[]): string => sort.map((s) => (s.dir === 'desc' ? `[${s.field}] DESC` : `[${s.field}]`)).join(', ')
