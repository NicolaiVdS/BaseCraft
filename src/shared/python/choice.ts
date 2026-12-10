// One check for every argument that must be one of a few known words (docmd's, a form method's, a property's): a word that is not one is
// an error that lists the known ones, never a silent default. Case and `_` do not count (`go_to` = `goTo`).
const key = (s: string): string => s.replace(/_/g, '').toLowerCase()

/** The known word `value` stands for (as written in `known`); throws `bc:badArgument|choice|<what>: <value>|<known words>` when it is none. */
export function choice<T extends string>(what: string, value: unknown, known: readonly T[]): T {
  const v = typeof value === 'string' ? key(value) : null
  const found = known.find((k) => key(k) === v)
  if (found === undefined) throw new Error(`bc:badArgument|choice|${what}: ${String(value)}|${known.join(', ')}`)
  return found
}
