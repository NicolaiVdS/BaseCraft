// One-click conversions of the web readiness report (G6): constant SQL text becomes a saved query and the code runs it by name. Pure module.
// Python: `db.execute("DELETE ...")`, `docmd.run_sql(...)` and `db.open_recordset("SELECT ...")` call the saved query; `Forms!F!C` and `TempVars!x` in the SQL become
// named parameters the call passes (`forms["F"]["C"].value`, `tempvars["x"]`). The original lines stay as comments. Macros: RunSQL becomes OpenQuery with the original
// as a comment item. Designs: a record or row source typed as SQL names the saved query.
import { isValidObjectName, sameName } from '../../shared/field-types';
import { isSelectBody } from '../../shared/query/ast';
import { parseQueryDefinition } from '../../shared/query/definition';
import { parseSql } from '../../shared/query/sql-parser';
import { scanPython } from '../../shared/web-ready/py-scan';
import type { ReadyFix, ReadyItem, ReadyWorld } from './web-ready';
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

/** The same SQL whatever its spaces and case, outside its text values: 'ABC' and 'abc', 'a  b' and 'a b' are not the same query. */
const norm = (s: string) => s.split(/('(?:[^']|'')*'|"(?:[^"]|"")*"|\[[^\]]*\])/).map((p, i) => (i % 2 === 0 ? p.replace(/\s+/g, ' ').toLowerCase() : p[0] === '[' ? p.toLowerCase() : p)).join('').trim();
const VERB: Record<string, string> = { insert: 'Append', update: 'Update', delete: 'Delete', select: 'Select', transform: 'Crosstab' };

/** A new object name for `sql`, `qry` first, that no table or query uses (they share one namespace): a name taken gets a number, nothing is replaced. */
function queryNameFor(world: ReadyWorld, sql: string): string {
  const verb = VERB[/^\s*(\w+)/.exec(sql)?.[1]?.toLowerCase() ?? ''] ?? '';
  const table = new RegExp(String.raw`\b(?:from|into|update)\s+${NAME}`, 'iu').exec(sql);
  const source = (table?.[1] ?? table?.[2] ?? '').replace(/^qry(?=.)/i, ''); // a source that is a query already carries the prefix
  const base = ident(`qry${verb}${source}`).slice(0, 60);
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
    const eol = src.includes('\r\n') ? '\r\n' : '\n';
    const comment = continued ? '' : src.slice(lineStart, lineEnd).split('\n').map((l) => `${indent}# web: was ${l.trim()}`.trimEnd() + eol).join('');
    const out = src.slice(0, lineStart) + comment + src.slice(lineStart, fix.start) + newCall + src.slice(fix.end);
    return { query, edit: { object: { kind: 'module', name: m.name }, source: out }, params, before: src.slice(lineStart, lineEnd), after: (comment + src.slice(lineStart, fix.start) + newCall + src.slice(fix.end, lineEnd)).replace(/\r?\n$/, '') };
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
  const objects = c.query.reused ? world.objects : [...world.objects, { kind: 'query' as const, name: c.query.name, definition: c.query.definition }];
  const e = c.edit;
  return e.object.kind === 'module'
    ? { ...world, objects, modules: world.modules.map((m) => (sameName(m.name, e.object.name) ? { ...m, source: e.source! } : m)) }
    : { ...world, objects: objects.map((o) => (o.kind === e.object.kind && sameName(o.name, e.object.name) ? { ...o, definition: e.definition } : o)) };
}

/** What a conversion will do, planned before anything is written: the findings converted, those that cannot be (and why), and the world after it. */
export interface ConversionPlan { world: ReadyWorld; done: { item: ReadyItem; c: Conversion }[]; skipped: { item: ReadyItem; error: ConversionError['error'] }[] }

export function planOne(world: ReadyWorld, item: ReadyItem): ConversionPlan {
  const c = planConversion(world, item.fix!);
  return 'error' in c ? { world, done: [], skipped: [{ item, error: c.error }] } : { world: applyConversion(world, c), done: [{ item, c }], skipped: [] };
}

/** Every convertible finding, one at a time (each conversion moves the ones after it), named as the report of `world` names them. */
export function convertAll(world: ReadyWorld): ConversionPlan {
  const plan: ConversionPlan = { world, done: [], skipped: [] };
  const failed = new Set<string>();
  for (const item of webReport(world).filter((i) => i.fix)) {
    const now = webReport(plan.world).find((i) => i.fix && !failed.has(JSON.stringify(i.fix)));
    if (!now) break;
    const one = planOne(plan.world, now);
    plan.world = one.world;
    if (one.done[0]) plan.done.push({ item, c: one.done[0].c });
    else { failed.add(JSON.stringify(now.fix)); plan.skipped.push({ item, error: one.skipped[0]!.error }); }
  }
  return plan;
}

/** What the plan writes: the new saved queries, then each object once, with all its conversions. */
export function planWrites(plan: ConversionPlan): { queries: { name: string; definition: Conversion['query']['definition'] }[]; objects: { kind: 'module' | 'macro' | 'form' | 'report'; name: string; source?: string; definition?: unknown }[] } {
  const objects = new Map(plan.done.map(({ c }) => [`${c.edit.object.kind}:${c.edit.object.name}`, c.edit]));
  return { queries: plan.done.filter(({ c }) => !c.query.reused).map(({ c }) => ({ name: c.query.name, definition: c.query.definition })),
    objects: [...objects.values()].map((e) => ({ ...e.object, ...(e.object.kind === 'module' ? { source: e.source } : { definition: e.definition }) })) };
}

/** The queries to publish: those that a published object now runs, each for the roles of the published objects that run it (`rolesOf`: null when the
 *  object is not published). A query that only unpublished objects run stays unpublished: converting code must not open a DELETE to the accounts.
 *  A query that changes data is given to every account (`*`, what Publish for web proposes for the code) only when the user says so (`openToAll`);
 *  else it goes to the roles that are named, if there are any. */
export function runRoles(plan: ConversionPlan, rolesOf: (o: Conversion['edit']['object']) => string[] | null, openToAll: boolean): { name: string; kind: 'action' | 'select'; roles: string[] }[] {
  const out = new Map<string, { name: string; kind: 'action' | 'select'; roles: string[] }>();
  for (const { c } of plan.done) {
    const roles = (rolesOf(c.edit.object) ?? []).filter((r) => r !== '*' || openToAll || c.query.kind === 'select');
    if (!roles.length) continue; // published to nobody: nobody needs its query
    const q = out.get(c.query.name) ?? { name: c.query.name, kind: c.query.kind, roles: [] };
    out.set(c.query.name, { ...q, roles: unionRoles(q.roles, roles) });
  }
  return [...out.values()];
}
export const unionRoles = (a: string[], b: string[]): string[] => (a.includes('*') || b.includes('*') ? ['*'] : [...new Set([...a, ...b])]);
