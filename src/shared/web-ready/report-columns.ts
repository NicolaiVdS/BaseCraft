// The names a report may read from its record source (G6/M6): what a web export of that report may contain. Pure module.
// A candidate set, not a list of fields: every string of the definition that is exactly a name (ControlSource, group and sort fields), every `[Name]` of an expression,
// and, in an expression or in a sort / group / filter text, every bare word. The export keeps the source's fields whose name is in the set (any case), so a word that is
// no field costs nothing, and a field the report never names is left out.
const BRACKET = /\[([^\]]+)\]/g;
const WORD = /[\p{L}_][\p{L}\p{N}_ ]*/gu;
const TEXT_KEYS = /order|sort|group|filter|where|field|criteria|condition/i;

export function reportColumns(definition: unknown): string[] {
  const out = new Set<string>();
  const add = (s: string) => { const t = s.trim(); if (t && t.length <= 255) out.add(t); };
  const walk = (v: unknown, key: string, skipSource: boolean): void => {
    if (typeof v === 'string') {
      add(v);
      for (const m of v.matchAll(BRACKET)) add(m[1]!);
      if (v.startsWith('=') || TEXT_KEYS.test(key)) for (const m of v.replace(BRACKET, ' ').replace(/"(?:[^"]|"")*"/g, ' ').matchAll(WORD)) { add(m[0]); for (const w of m[0].split(' ')) add(w); }
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key, false));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (skipSource && k === 'recordSource') continue; walk(x, k, false); }
  };
  walk(definition, '', true);
  return [...out];
}
