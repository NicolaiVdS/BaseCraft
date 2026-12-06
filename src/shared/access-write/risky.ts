// Export to .accdb: expressions are carried as written (the goal is fidelity), but one that calls a function acting outside the database is
// named in the export report: Access only runs such an expression from a trusted location. Pure module.
import { flattenControls, type DesignDoc } from '../design/model';
import { EVENTS } from '../design/events';
import type { MacroDef, MacroItem } from '../macro/model';

/** Functions of the expression service that reach the file system, other programs or the environment. */
const RISKY = ['Shell', 'CreateObject', 'GetObject', 'Kill', 'FileCopy', 'SetAttr', 'MkDir', 'RmDir', 'Environ', 'SendKeys', 'Eval', 'RunApp', 'RunCode'];   // RunApp and RunCode are macro actions: macroExpressions names them like calls
const CALL = new RegExp(`\\b(${RISKY.join('|')})\\s*\\(`, 'gi');

/** The risky functions called by these expressions, in the spelling of the list, each once (string literals and bracketed names are not read). */
export function riskyFunctions(texts: Iterable<string>): string[] {
  const found = new Set<string>();
  for (const t of texts) {
    const bare = t.replace(/"(?:[^"]|"")*"/g, '""').replace(/\[[^\]]*\]/g, '[]');
    for (const m of bare.matchAll(CALL)) found.add(RISKY.find((f) => f.toLowerCase() === m[1]!.toLowerCase())!);
  }
  return [...found].sort();
}

const DATA_PROPS = ['ControlSource', 'RowSource', 'DefaultValue', 'ValidationRule', 'ValidationText'];
const macroTexts = (items: MacroItem[]): string[] => items.flatMap((i): string[] => {
  switch (i.k) {
    case 'action': return [...Object.values(i.args), ...(i.action === 'RunApp' || i.action === 'RunCode' ? [`${i.action}()`] : [])];
    case 'if': return [...i.branches.flatMap((b) => [b.cond, ...macroTexts(b.items)]), ...macroTexts(i.else ?? [])];
    case 'group': case 'submacro': return macroTexts(i.items);
    default: return [];
  }
});
export const macroExpressions = (def: MacroDef): string[] => macroTexts(def.items);

/** Every expression a form or report holds: control sources, row sources, defaults, rules, conditional formats, embedded macros; `recordSource` is the text of its source. */
export function designExpressions(doc: DesignDoc, recordSource: string | null): string[] {
  const out: string[] = recordSource ? [recordSource] : [];
  const take = (props: Record<string, unknown>): void => {
    for (const p of DATA_PROPS) if (typeof props[p] === 'string') out.push(props[p] as string);
    if (typeof props.FormatConditions === 'string') { try { for (const r of JSON.parse(props.FormatConditions) as { a?: string; b?: string }[]) out.push(r.a ?? '', r.b ?? ''); } catch { /* unreadable: nothing to scan */ } }
    for (const ev of EVENTS) {
      const v = props[ev] as { embedded?: MacroDef } | string | undefined;
      if (typeof v === 'string' && v.startsWith('=')) out.push(v);
      else if (v && typeof v === 'object' && v.embedded) out.push(...macroExpressions(v.embedded));
    }
  };
  take(doc.props);
  for (const s of doc.sections) { take(s.props); for (const c of flattenControls(s.controls)) take(c.props); }
  return out;
}
