// Name AutoCorrect (O4) in a table's data macros (batch 17): a table or field renamed is followed in the blocks' TableName, SetField's Name, RunDataMacro's
// `Table.Macro`, and in every expression (`[Table].[Field]`, `[Old].[Field]`, the bare fields of the record of the innermost block). A text that cannot be read, or
// that a parameter or alias makes ambiguous, is left and reported (the same rule as the macros'). Pure module.
import type { Expr } from '../expr/ast';
import { parseCanonical, serialize } from '../expr/parser';
import { foldName, sameName } from '../field-types';
import { DATA_PARSE, DATA_BLOCKS, type DataMacroDef, type DataMacros } from '../macro/data-macro';
import type { MacroItem } from '../macro/model';
import { renamedName, type Renames } from './sql';
import type { LogEntry } from './objects';

const clean = (n: string): string => n.trim().replace(/^\[(.*)\]$/, '$1');

/** `dm` (the macros of the table `table`, by its old name) with the renames followed; null: unchanged. Entries: one per macro changed or failed. */
export function rewriteDataMacros(table: string, dm: DataMacros, r: Renames): { macros: DataMacros; entries: LogEntry[] } | null {
  const newTable = renamedName(r, 'table', table) ?? table;
  const entries: LogEntry[] = [];
  const fieldTo = (t: string, f: string): string => r.fields.get(foldName(t))?.get(foldName(f)) ?? f;
  const tableTo = (t: string): string => renamedName(r, 'table', t) ?? renamedName(r, 'query', t) ?? t;
  interface Frame { alias: string; table: string }
  const macro = (label: string, def: DataMacroDef): DataMacroDef | null => {
    let changed = false, failed = false;
    const expr = (text: string, frames: Frame[], inner?: Frame): string => {
      let e: Expr;
      try { e = parseCanonical(text, DATA_PARSE); } catch { if (mentions(text)) failed = true; return text; }
      const walk = (x: Expr): Expr => {
        switch (x.k) {
          case 'id': {
            if (x.table === undefined) {
              const f = inner ?? frames[frames.length - 1]!;
              const to = fieldTo(f.table, x.name);
              return to === x.name ? x : { ...x, name: to };
            }
            if (sameName(x.table, 'Old')) { const to = fieldTo(table, x.name); return to === x.name ? x : { ...x, name: to }; }
            const f = [...(inner ? [inner] : []), ...[...frames].reverse()].find((c) => sameName(c.alias, x.table!) || sameName(c.table, x.table!));
            if (!f) return x;
            const qualifier = sameName(f.alias, f.table) && sameName(x.table, f.table) ? tableTo(f.table) : x.table;
            const to = fieldTo(f.table, x.name);
            return qualifier === x.table && to === x.name ? x : { ...x, table: qualifier, name: to };
          }
          case 'un': return { ...x, e: walk(x.e) };
          case 'bin': return { ...x, l: walk(x.l), r: walk(x.r) };
          case 'like': return { ...x, e: walk(x.e), pattern: walk(x.pattern) };
          case 'between': return { ...x, e: walk(x.e), lo: walk(x.lo), hi: walk(x.hi) };
          case 'in': return { ...x, e: walk(x.e), list: x.list.map(walk) };
          case 'isnull': return { ...x, e: walk(x.e) };
          case 'call': {   // Updated("Field") names a field of the written record
            const a = x.args[0];
            if (sameName(x.name, 'Updated') && a?.k === 'str') { const to = fieldTo(table, a.v); return to === a.v ? x : { ...x, args: [{ k: 'str', v: to }] }; }
            return { ...x, args: x.args.map(walk) };
          }
          default: return x;
        }
      };
      const out = serialize(walk(e));
      if (out !== serialize(e)) changed = true;
      return out === serialize(e) ? text : out;
    };
    const mentions = (text: string): boolean => { const names = [table, ...(r.fields.get(foldName(table))?.keys() ?? [])]; return names.some((n) => text.toLowerCase().includes(n)) || r.objects.table.size > 0; };
    const list = (items: MacroItem[], frames: Frame[], writer: Frame): MacroItem[] => items.map((it): MacroItem => {
      if (it.k === 'if') return { ...it, branches: it.branches.map((b) => ({ ...b, cond: expr(b.cond, frames), items: list(b.items, frames, writer) })), ...(it.else ? { else: list(it.else, frames, writer) } : {}) };
      if (it.k !== 'action') return it;
      const a = { ...it.args };
      const own: Frame | undefined = DATA_BLOCKS.has(it.action) && a.TableName ? { alias: clean(a.Alias ?? '') || clean(a.TableName), table: clean(a.TableName) } : undefined;
      for (const [k, v] of Object.entries(a)) {
        if (v === '') continue;
        if (k === 'TableName' && own) { const to = tableTo(own.table); if (to !== own.table) { a[k] = to; changed = true; } }
        else if (k === 'WhereCondition') a[k] = expr(v, frames, own);
        else if (it.action === 'SetField' && k === 'Name') { const to = fieldTo(writer.table, clean(v)); if (to !== clean(v)) { a[k] = to; changed = true; } }
        else if (k === 'Value' || k === 'Expression' || k === 'ErrorDescription' || k === 'ErrorNumber' || k === 'Description') a[k] = v.startsWith('=') ? `=${expr(v.slice(1), frames)}` : k === 'ErrorDescription' || k === 'Description' ? v : expr(v, frames);
        else if (k === 'Parameters' || k === 'Values') a[k] = v.split(/\r?\n/).map((line) => { const i = line.indexOf('='); return i < 0 ? line : `${line.slice(0, i + 1)} ${expr(line.slice(i + 1), frames, own)}`.replace(/= {2,}/, '= '); }).join('\n');
        else if (it.action === 'RunDataMacro' && k === 'MacroName') { const dot = v.indexOf('.'); if (dot > 0) { const to = tableTo(v.slice(0, dot)); if (to !== v.slice(0, dot)) { a[k] = to + v.slice(dot); changed = true; } } }
      }
      if (it.action === 'CreateRecord' && a.Values) {   // legacy lines `Field = expression`: the field is the created table's
        a.Values = a.Values.split(/\r?\n/).map((line) => { const i = line.indexOf('='); if (i < 0) return line; const f = clean(line.slice(0, i)), to = fieldTo(own?.table ?? '', f); if (to !== f) changed = true; return `${to}${line.slice(i)}`; }).join('\n');
      }
      const inner = own ? [...frames, own] : frames;
      return { ...it, args: a, ...(it.items ? { items: list(it.items, inner, DATA_BLOCKS.has(it.action) && (it.action === 'CreateRecord' || it.action === 'EditRecord') ? (it.action === 'CreateRecord' && own ? own : frames[frames.length - 1]!) : writer) } : {}) };
    });
    const base: Frame = { alias: table, table };
    const items = list(def.items, [base], base);
    if (failed) { entries.push({ kind: 'table', name: newTable, control: label, property: 'DataMacro', old: label, new: null, reason: 'unreadable' }); return null; }
    if (changed) { entries.push({ kind: 'table', name: newTable, control: label, property: 'DataMacro', old: label, new: label }); return { ...def, items }; }
    return null;
  };
  let out: DataMacros = dm, any = false;
  for (const [ev, def] of Object.entries(dm.events ?? {})) { const x = macro(ev, def); if (x) { out = { ...out, events: { ...out.events, [ev]: x } }; any = true; } }
  for (const [n, def] of Object.entries(dm.named ?? {})) { const x = macro(n, def); if (x) { out = { ...out, named: { ...out.named, [n]: x } }; any = true; } }
  return any || entries.length ? { macros: out, entries } : null;
}
