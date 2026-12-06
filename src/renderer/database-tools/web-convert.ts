// One-click conversions of the web readiness report (G6): constant SQL text becomes a saved query and the code runs it by name. Pure module.
// Python: `db.execute("DELETE ...")`, `docmd.run_sql(...)` and `db.open_recordset("SELECT ...")` call the saved query; `Forms!F!C` and `TempVars!x` in the SQL become
// named parameters the call passes (`forms["F"]["C"].value`, `tempvars["x"]`). The original lines stay as comments. Macros: RunSQL becomes OpenQuery with the original
// as a comment item. Designs: a record or row source typed as SQL names the saved query.
import { isValidObjectName, sameName } from '../../shared/field-types';
import { isSelectBody } from '../../shared/query/ast';
import { parseQueryDefinition } from '../../shared/query/definition';
import { parseSql } from '../../shared/query/sql-parser';
import { scanPython } from '../../shared/web-ready/py-scan';
import type { ReadyFix, ReadyWorld } from './web-ready';
import { webReport } from './web-ready';

export interface Conversion {
  /** The saved query to create (reused: an identical one exists, nothing to create). */
  query: { name: string; definition: { formatVersion: '1.0'; sql: string }; reused: boolean; kind: 'action' | 'select' };
  /** The object to save: a module (its new source), or the new stored definition of a macro, form or report. */
  edit: { object: { kind: 'module' | 'macro' | 'form' | 'report'; name: string }; source?: string; definition?: unknown };
  params: string[];
  before: string; after: string;
}
export type ConversionError = { error: 'unparseable' | 'moved' | 'reportRef' };

const NAME = String.raw`(?:\[([^\]]+)\]|([\p{L}\p{N}_]+))`;
const FORMS = new RegExp(String.raw`(?:\[Forms\]|\bForms)!${NAME}!${NAME}`, 'gu');
const TEMPVARS = new RegExp(String.raw`(?:\[TempVars\]|\bTempVars)!${NAME}`, 'gu');
const py = (s: string) => JSON.stringify(s);
const ident = (s: string) => s.replace(/[^\p{L}\p{N}_]/gu, '_');

/** The SQL with each `Forms!F!C` / `TempVars!x` replaced by a named parameter, and the Python value each one takes. */
export function parametrise(sql: string): { sql: string; params: { name: string; value: string }[] } {
  const params: { name: string; value: string }[] = [];
  const add = (name: string, value: string) => { if (!params.some((p) => p.name === name)) params.push({ name, value }); return `[${name}]`; };
  let out = sql.replace(FORMS, (_m, a1: string | undefined, a2: string | undefined, b1: string | undefined, b2: string | undefined) => {
    const f = a1 ?? a2!, c = b1 ?? b2!;
    return add(`Forms_${ident(f)}_${ident(c)}`, `forms[${py(f)}][${py(c)}].value`);
  });
  out = out.replace(TEMPVARS, (_m, a1: string | undefined, a2: string | undefined) => { const v = a1 ?? a2!; return add(`TempVars_${ident(v)}`, `tempvars[${py(v)}]`); });
  return { sql: out, params };
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const VERB: Record<string, string> = { insert: 'Append', update: 'Update', delete: 'Delete', select: 'Select', transform: 'Crosstab' };

/** A new object name for `sql` that no table or query uses (they share one namespace). */
function queryNameFor(world: ReadyWorld, sql: string): string {
  const verb = VERB[/^\s*(\w+)/.exec(sql)?.[1]?.toLowerCase() ?? ''] ?? 'Query';
  const table = new RegExp(String.raw`\b(?:from|into|update)\s+${NAME}`, 'iu').exec(sql);
  const base = ident(`${verb}${table?.[1] ?? table?.[2] ?? ''}`).slice(0, 60);
  const used = (n: string) => world.tables.some((t) => sameName(t, n)) || world.objects.some((o) => o.kind === 'query' && sameName(o.name, n));
  let name = base, i = 2;
  while (used(name) || !isValidObjectName(name)) name = `${base}${i++}`;
  return name;
}

function clone<T>(v: T): T { return structuredClone(v); }
function at(root: unknown, path: (string | number)[]): unknown { return path.reduce<unknown>((x, k) => (x as Record<string | number, unknown>)[k], root); }

export function planConversion(world: ReadyWorld, fix: ReadyFix): Conversion | ConversionError {
  const p = parametrise(fix.sql);
  if (/\bReports\]?!/i.test(p.sql)) return { error: 'reportRef' };
  // a Python call has no way to hand a macro or design its values: only Python gets parameters; macros and designs keep the references as typed
  const keepRefs = fix.k !== 'pyCall';
  const sql = keepRefs ? fix.sql : p.sql;
  let parsed;
  try { parsed = parseSql(sql); parseQueryDefinition({ formatVersion: '1.0', sql }); } catch { return { error: 'unparseable' }; }
  const kind: 'action' | 'select' = isSelectBody(parsed) ? 'select' : 'action';
  const existing = world.objects.find((o) => o.kind === 'query' && typeof (o.definition as { sql?: unknown } | null)?.sql === 'string' && norm((o.definition as { sql: string }).sql) === norm(sql));
  const name = existing?.name ?? queryNameFor(world, sql);
  const query = { name, definition: { formatVersion: '1.0' as const, sql }, reused: !!existing, kind };
  const params = keepRefs ? [] : p.params.map((x) => x.name);

  if (fix.k === 'pyCall') {
    const m = world.modules.find((x) => sameName(x.name, fix.module));
    const src = m?.source ?? '';
    const call = scanPython(src).calls.find((c) => c.start === fix.start && c.end === fix.end);
    if (!m || !call) return { error: 'moved' };
    const orig = call.args[1]?.text ?? call.kwargs.params?.text ?? call.kwargs.parameters?.text;
    const gen = p.params.map((x) => `${py(x.name)}: ${x.value}`).join(', ');
    const arg2 = orig && gen ? `{**${orig}, ${gen}}` : orig ?? (gen ? `{${gen}}` : '');
    const fn = fix.select ? 'db.open_recordset' : 'db.execute';
    const newCall = `${fn}(${py(name)}${arg2 ? `, ${arg2}` : ''})`;
    const lineStart = src.lastIndexOf('\n', fix.start - 1) + 1;
    let lineEnd = src.indexOf('\n', fix.end);
    if (lineEnd < 0) lineEnd = src.length;
    const indent = /^[ \t]*/.exec(src.slice(lineStart))![0];
    const continued = lineStart > 0 && /\\\s*$/.test(src.slice(src.lastIndexOf('\n', lineStart - 2) + 1, lineStart - 1));
    const comment = continued ? '' : src.slice(lineStart, lineEnd).split('\n').map((l) => `${indent}# web: was ${l.trim()}`.trimEnd()).join('\n') + '\n';
    const out = src.slice(0, lineStart) + comment + src.slice(lineStart, fix.start) + newCall + src.slice(fix.end);
    return { query, edit: { object: { kind: 'module', name: m.name }, source: out }, params, before: src.slice(lineStart, lineEnd), after: (comment + src.slice(lineStart, fix.start) + newCall + src.slice(fix.end, lineEnd)).replace(/\n$/, '') };
  }

  const o = world.objects.find((x) => x.kind === fix.object.kind && sameName(x.name, fix.object.name));
  if (!o) return { error: 'moved' };
  const def = clone(o.definition);
  if (fix.k === 'macroSql') {
    const parent = at(def, fix.path.slice(0, -1)) as unknown[];
    const i = fix.path[fix.path.length - 1] as number;
    const node = parent[i] as { k?: string; action?: string; args?: Record<string, string> } | undefined;
    if (node?.action !== 'RunSQL' || node.args?.SQLStatement !== fix.sql) return { error: 'moved' };
    parent.splice(i, 1, { k: 'comment', text: `RunSQL: ${fix.sql}` }, { k: 'action', action: 'OpenQuery', args: { QueryName: name } });
    return { query, edit: { object: fix.object, definition: def }, params, before: `RunSQL ${fix.sql}`, after: `OpenQuery ${name}` };
  }
  // a record or row source typed as SQL
  const parent = at(def, fix.path.slice(0, -1)) as Record<string, unknown>;
  const key = fix.path[fix.path.length - 1] as string;
  if (key === 'recordSource') {
    const rs = parent.recordSource as { kind?: string; sql?: string } | undefined;
    if (rs?.kind !== 'sql' || rs.sql !== fix.sql) return { error: 'moved' };
    parent.recordSource = { kind: 'query', name };
  } else {
    if (parent[key] !== fix.sql) return { error: 'moved' };
    parent[key] = name;
  }
  return { query, edit: { object: fix.object, definition: def }, params, before: fix.sql, after: name };
}

/** The world after the conversion (what the dialog reloads from the base): the query, then the edited object. */
export function applyConversion(world: ReadyWorld, c: Conversion): ReadyWorld {
  const objects = world.objects.filter((o) => !(o.kind === 'query' && sameName(o.name, c.query.name)));
  if (!c.query.reused) objects.push({ kind: 'query', name: c.query.name, definition: c.query.definition });
  const e = c.edit;
  return e.object.kind === 'module'
    ? { ...world, objects, modules: world.modules.map((m) => (sameName(m.name, e.object.name) ? { ...m, source: e.source! } : m)) }
    : { ...world, objects: objects.map((o) => (o.kind === e.object.kind && sameName(o.name, e.object.name) ? { ...o, definition: e.definition } : o)) };
}

/** Converts every convertible finding, one at a time (each conversion changes the offsets of the next). */
export function convertAll(world: ReadyWorld): { world: ReadyWorld; done: Conversion[]; skipped: number } {
  const done: Conversion[] = [];
  let skipped = 0;
  const failed = new Set<string>();
  for (let guard = 0; guard < 1000; guard++) {
    const item = webReport(world).find((i) => i.fix && !failed.has(JSON.stringify(i.fix)));
    if (!item) break;
    const c = planConversion(world, item.fix!);
    if ('error' in c) { failed.add(JSON.stringify(item.fix)); skipped++; continue; }
    world = applyConversion(world, c);
    done.push(c);
  }
  return { world, done, skipped };
}
