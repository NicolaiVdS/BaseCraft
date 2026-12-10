// Find and replace across the modules (python-12), and the procedures a module's text defines. Pure: no editor, no host.
export interface Match { line: number; col: number; text: string }
export interface SearchOptions { matchCase?: boolean; wholeWord?: boolean }

const isWord = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_]/u.test(c)
/** The offsets where `needle` occurs in `text`: case counts unless `matchCase` is false; with `wholeWord` the characters around must not be word characters. */
function occurrences(text: string, needle: string, o: SearchOptions): number[] {
  if (!needle) return []
  const hay = o.matchCase === false ? text.toLowerCase() : text, n = o.matchCase === false ? needle.toLowerCase() : needle
  const out: number[] = []
  for (let i = hay.indexOf(n); i >= 0; i = hay.indexOf(n, i + n.length)) {
    if (o.wholeWord && (isWord(text[i - 1]) || isWord(text[i + n.length]))) continue
    out.push(i)
  }
  return out
}

/** Every occurrence of `needle`, by line (case counts by default), the line's text trimmed to 120 characters. */
export function findMatches(source: string, needle: string, o: SearchOptions = { matchCase: true }): Match[] {
  const out: Match[] = []
  source.split(/\r\n|\r|\n/).forEach((text, i) => { for (const col of occurrences(text, needle, o)) out.push({ line: i + 1, col, text: text.trim().slice(0, 120) }) })
  return out
}

/** `source` with every occurrence of `needle` replaced by `with_` as written; the count. */
export function replaceAll(source: string, needle: string, with_: string, o: SearchOptions = { matchCase: true }): { text: string; count: number } {
  const at = occurrences(source, needle, o)
  let text = '', from = 0
  for (const i of at) { text += source.slice(from, i) + with_; from = i + needle.length }
  return { text: text + source.slice(from), count: at.length }
}

export interface Procedure { name: string; line: number; from: number }
/** The module's own functions (a `def` at the left margin, `async def` too), in text order, with the line each starts on: the list above the editor.
 *  A line inside a string or a comment is not told from code here; the editor's syntax tree is used where it is at hand (ModuleEditorView). */
export function procedures(source: string): Procedure[] {
  const out: Procedure[] = []
  let from = 0
  source.split(/\r\n|\r|\n/).forEach((text, i) => {
    const m = /^(?:async\s+)?def\s+([A-Za-z_]\w*)/.exec(text)
    if (m) out.push({ name: m[1]!, line: i + 1, from })
    from += text.length + 1
  })
  return out
}

/** The procedure the caret (a character offset) is in: the last `def` at or before it, unless a line at the left margin that is not a decoration, comment or blank line ended it. */
export function procedureAt(source: string, pos: number): Procedure | null {
  const procs = procedures(source)
  let cur: Procedure | null = null
  for (const p of procs) if (p.from <= pos) cur = p
  if (!cur) return null
  const end = source.indexOf('\n', pos)
  const after = source.slice(cur.from, end < 0 ? source.length : end).split(/\r\n|\r|\n/)
  return after.slice(1).some((l) => /^\S/.test(l) && !/^[#@)\]}]/.test(l)) ? null : cur
}
