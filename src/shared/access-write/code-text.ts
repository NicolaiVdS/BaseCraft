// Export to .accdb, P3: the VBA text of a module or of a form's code-behind. The original VBA when the code came from Access, else a header and the
// Python as comments (no Python-to-VBA conversion: the owner's ruling). Pure module.
import type { ModuleDef } from '../python/module-def';
import { pyIdent } from '../vba/symbols';

const CRLF = '\r\n';
const BREAKS = new RegExp(`\r\n|[\r\n\v\f${String.fromCharCode(0x85, 0x2028, 0x2029)}]`, 'g');
const lines = (s: string): string[] => s.replace(/\x00/g, '').replace(BREAKS, '\n').replace(/\n$/, '').split('\n');
/** A name or a line inside a one-line comment: no control character, no line break (it could not end the comment and start a live line). */
const oneLine = (s: string): string => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ');
const asComments = (py: string): string[] => lines(py).map((l) => (l === '' ? "'" : `' ${oneLine(l)}`));

/** A module's VBA: the original (`original`: true) or comments. */
export function moduleVba(name: string, def: ModuleDef): { text: string; original: boolean } {
  if (def.vba) return { text: lines(def.vba.text).join(CRLF) + CRLF, original: true };
  return { text: ['Option Compare Database', 'Option Explicit', '', `' BaseCraft module "${oneLine(name)}", written in Python. It is kept below as comments: rewrite it in VBA.`, ...asComments(def.source)].join(CRLF) + CRLF, original: false };
}

/** The code-behind of a form or report: the original VBA, or the Python as comments and an empty procedure for each event that names `[Event Procedure]`. */
export function codeBehindVba(name: string, def: ModuleDef, procedures: { name: string; params: string }[]): { text: string; original: boolean } {
  if (def.vba) return { text: lines(def.vba.text).join(CRLF) + CRLF, original: true };
  const seen = new Set<string>();
  const subs = procedures.filter((p) => !seen.has(p.name) && seen.add(p.name)).flatMap((p) => ['', `Private Sub ${p.name}(${p.params})`, "    ' TODO: the Python of this event is in the comments above.", 'End Sub']);
  return { text: ['Option Compare Database', 'Option Explicit', '', `' BaseCraft code of "${oneLine(name)}", written in Python. It is kept below as comments: rewrite it in VBA.`, ...asComments(def.source), ...subs].join(CRLF) + CRLF, original: false };
}

/** Python function name -> the VBA procedure it came from, over the modules that kept their original VBA. */
export function vbaFunctionIndex(modules: ModuleDef[]): (py: string) => string | undefined {
  const index = new Map<string, string>();
  for (const m of modules) {
    if (!m.vba) continue;
    for (const x of m.vba.text.matchAll(/^\s*(?:(?:Public|Private|Friend|Static)\s+)*(?:Function|Sub)\s+([\p{L}_][\p{L}\p{N}_]*)/gimu)) {
      const vba = x[1]!;
      const py = pyIdent(vba);
      if (!index.has(py)) index.set(py, vba);
    }
  }
  return (py) => index.get(py);
}
