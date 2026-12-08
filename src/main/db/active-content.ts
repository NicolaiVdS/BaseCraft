// Active content of a base (ruling R3): macros, modules, action queries and the event properties of forms and reports. Its
// fingerprint ties an approval to this exact content: any change to it (here or by another tool) asks again.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { PROPERTY_CATALOG } from '../../shared/design/properties';
import { foldName } from '../../shared/field-types';
import { isSelectBody } from '../../shared/query/ast';
import { passThroughOf } from '../../shared/query/definition';
import { parseSql } from '../../shared/query/sql-parser';
import { serverOf } from '../links/network';
import { sourceRows } from '../links/store';

/** `present`: content that shows the security bar. `fingerprint`: sha256 hex of it and of every pass-through definition (C6 Task 8);
 *  '' when there is none of either. */
export interface ActiveContent { present: boolean; fingerprint: string;
  /** Present when the base links files on another computer (a share) than its own: their paths, and whether that is all the content there is. */
  links?: { paths: string[]; only: boolean } }

const EVENT_PROPS = PROPERTY_CATALOG.filter((d) => d.tab === 'event').map((d) => d.name);

/** Object keys sorted at every depth: the same content always gives the same text. */
const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable)
  : v !== null && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v;

const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The non-empty event properties of a form or report (the file is untrusted: any shape is read without failing). */
function events(doc: unknown): [string, string, unknown][] {
  const out: [string, string, unknown][] = [];
  const take = (where: string, props: unknown) => {
    const p = record(props);
    for (const name of EVENT_PROPS) if (p[name] !== undefined && p[name] !== null && p[name] !== '') out.push([where, name, p[name]]);
  };
  const controls = (cs: unknown) => {
    for (const c of list(cs)) {
      const r = record(c);
      take(String(r.name ?? ''), r.props);
      controls(r.children);
    }
  };
  const d = record(doc);
  take('', d.props);
  list(d.sections).forEach((s, i) => {
    take(`section:${i}`, record(s).props);
    controls(record(s).controls);
  });
  return out.map((e) => [JSON.stringify(stable(e)), e] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, e]) => e);
}

function isActionQuery(def: unknown): boolean {
  const sql = record(def).sql;
  if (typeof sql !== 'string') return false;
  try { return !isSelectBody(parseSql(sql)); } catch { return false; } // an unparsable query cannot run
}

/** `own`: where the base itself lives (its original place for a local copy of a shared front-end): the links to files on another computer than
 *  that one are content too (opening them contacts that computer as the user), tied to the approval by the computers' names alone. */
export function activeContent(db: DatabaseSync, own?: { path: string; platform: NodeJS.Platform }): ActiveContent {
  const rows = db.prepare('SELECT kind, name, definition FROM bc_objects').all() as { kind: string; name: string; definition: string }[];
  const entries: [string, string, unknown][] = [];
  let present = false;
  for (const { kind, name, definition } of rows) {
    let def: unknown;
    try { def = JSON.parse(definition); } catch { def = definition; }
    const n = entries.length;
    if (kind === 'macro' || kind === 'module') entries.push([kind, name, def]);
    else if (kind === 'query') {
      // pass-through (C6 G1, owner): every 2.x in the fingerprint, whole definition (Task 8: an approval, which lets its
      // pass-throughs use a remembered password, covers them); only Returns Records No (it writes) or a malformed 2.x is present
      if (/^2\.\d+$/.test(String(record(def).formatVersion))) {
        entries.push([kind, name, def]);
        if (passThroughOf(def)?.returnsRecords !== true) present = true;
        continue;
      }
      if (isActionQuery(def)) entries.push([kind, name, record(def).sql]);
    }
    else if (kind === 'form' || kind === 'report') {
      const ev = events(def);
      if (ev.length) entries.push([kind, name, ev]);
    }
    if (entries.length > n) present = true;
  }
  const other = present;
  const foreign = own ? sourceRows(db).filter((s) => ['basecraft', 'sqlite', 'access', 'text', 'excel'].includes(s.kind)).map((s) => s.path)
    .filter((p) => { const k = serverOf(p, own.platform); return k !== null && k !== serverOf(own.path, own.platform); }) : [];
  if (foreign.length) {
    entries.push(['links', 'computers', [...new Set(foreign.map((p) => serverOf(p, own!.platform)))].sort()]);
    present = true;
  }
  if (!entries.length) return { present: false, fingerprint: '' };
  const key = ([k, n]: [string, string, unknown]) => [k, foldName(n), n];
  entries.sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
    return 0;
  });
  return { present, fingerprint: createHash('sha256').update(JSON.stringify(stable(entries))).digest('hex'), ...(foreign.length ? { links: { paths: foreign, only: !other } } : {}) };
}
