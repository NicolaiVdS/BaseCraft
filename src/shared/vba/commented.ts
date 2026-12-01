// The module E5 (BaseCraft 0.6.0) saved for VBA it could not carry: a header line, then every VBA line as a comment (`vbaAsPython`, main/import/access-modules.ts).
const HEADER = /^# VBA module "(.*)" imported from Access\. Not converted: rewrite it in Python\.$/

/** The module's name in the header, null when line 1 is not E5's header. */
export const commentedVbaName = (source: string): string | null => HEADER.exec(source.split(/\r?\n/, 1)[0]!)?.[1] ?? null

/** The VBA of an untouched imported module: line 1 is E5's header and every other line is `#` or starts with `# ` (stripped); null otherwise. */
export function isCommentedVba(source: string): string | null {
  if (commentedVbaName(source) === null) return null
  const lines = source.replace(/\r?\n$/, '').split(/\r?\n/).slice(1)
  if (!lines.every((l) => l === '#' || l.startsWith('# '))) return null
  return lines.map((l) => l.slice(2)).join('\n')
}
