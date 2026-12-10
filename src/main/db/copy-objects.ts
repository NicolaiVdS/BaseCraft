// Copying objects from one BaseCraft database to another: tables (design and data), queries, forms, reports, macros, modules, the relationships
// between the tables copied, the pictures the objects use, the groups of the Navigation Pane. The source is someone else's file: it is only read
// (nothing of it runs: no macro, no data macro, no event, no write rule), what arrives is as active as any object (the caller decides the
// target's trust again). A name taken is renamed with a number (Customers1), as Access does; a thing an object names and the target lacks is told.
import fs from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CANON } from '../../shared/coerce';
import { COPY_KINDS, selectionKey, type CopiedObject, type CopyKind, type CopyLine, type CopyListing, type CopyNeed, type CopyOptions, type CopyResult, type CopySelection } from '../../shared/copy-objects';
import { flattenControls, type DesignDoc } from '../../shared/design/model';
import { isReservedName, isValidObjectName, quoteIdent, sameName, validateDesign, type FieldDef, type TableDesign } from '../../shared/field-types';
import { readPictureType, usedResourceNames } from '../../shared/pictures';
import { isTheme } from '../../shared/design/theme';
import { baseTheme } from './theme';
import { rawRefs } from '../../renderer/database-tools/dependencies';
import { describeQuerySource, pageQuerySource } from '../query/source';
import { linkRows } from '../links/store';
import { activeContent } from './active-content';
import { attachmentFields } from './attachments';
import { definitionJson, deleteObject, getObject, listObjects, saveObject, setObjectDescription } from './objects';
import { navOptions, saveNavOptions } from './navigation';
import { dataDesign, createTable, dropTable, listRelations, listTables, tableDesign, DesignValidationError, NameExistsError } from './schema';
import { saveRelation } from './relations';
import { applyTextKeys } from './text-keys';
import { inTransaction } from './tx';
import { parseObject } from './props';

const NAMES = 64;
/** A query kept as a table is bounded: past this many rows the copy stops and says so (it could otherwise run for ever and fill the disk). */
export const MAX_QUERY_ROWS = 1_000_000;
const MIN_FREE = 64 * 1024 * 1024;
/** Throws bc:copyFailed|ENOSPC when the disk of `db` has less than 64 MB left: checked as a copy grows. */
function roomLeft(db: DatabaseSync): void {
  try {
    const file = (db.prepare('PRAGMA database_list').get() as { file?: string } | undefined)?.file;
    if (!file) return;
    const s = fs.statfsSync(dirname(file));
    if (Number(s.bavail) * Number(s.bsize) < MIN_FREE) throw new Error('bc:copyFailed|ENOSPC|disk full');
  } catch (e) { if (e instanceof Error && e.message.startsWith('bc:')) throw e; }
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface CopyContext {
  tick?: (done: number, total: number, label?: string) => void;
  now?: Date;
}

// ---------- what the window lists ----------

/** The lists of a database for the window: its local tables (one that BaseCraft cannot copy is said), its objects, how many relationships and pictures. */
export function listingOf(db: DatabaseSync, fileName: string, upgraded = false): CopyListing {
  const out: CopyListing = { tables: [], queries: [], forms: [], reports: [], macros: [], modules: [], notOffered: [], relations: 0, pictures: 0, upgraded, fileName };
  for (const t of listTables(db)) {
    try { dataDesign(db, t.name); out.tables.push({ name: t.name, rows: null, ...(t.description ? { description: t.description } : {}) }); } catch { out.notOffered.push({ name: t.name, why: 'unsupported' }); }
  }
  for (const l of linkRows(db)) out.notOffered.push({ name: l.name, why: 'linked' });
  for (const o of listObjects(db)) out[selectionKey[o.kind] as 'queries'].push(o.name);
  try { out.relations = listRelations(db).filter((r) => !r.linked).length; } catch { /* none readable */ }
  try { out.pictures = Number((db.prepare('SELECT count(*) AS n FROM bc_resources').get() as { n: number | bigint }).n); } catch { /* an older base */ }
  return out;
}

// ---------- the names of the target ----------

/** The names a target holds, kept up to date as objects are added: tables, queries and links share one namespace, each other kind has its own. */
class Names {
  private readonly tables: string[];
  private readonly queries: string[];
  private readonly by = new Map<CopyKind, string[]>();
  constructor(db: DatabaseSync) {
    this.tables = [...listTables(db).map((t) => t.name), ...linkRows(db).map((l) => l.name)];
    this.queries = listObjects(db, 'query').map((o) => o.name);
    for (const k of ['form', 'report', 'macro', 'module'] as const) this.by.set(k, listObjects(db, k).map((o) => o.name));
  }
  private list(kind: CopyKind): string[] { return kind === 'table' ? this.tables : kind === 'query' ? this.queries : this.by.get(kind)!; }
  /** Whether the target has `name` as that kind. */
  has(kind: CopyKind, name: string): boolean { return this.list(kind).some((x) => sameName(x, name)); }
  /** Whether a new `kind` called `name` would clash: a table and a query share their names with links. */
  private clash(kind: CopyKind, name: string): boolean {
    return kind === 'table' || kind === 'query' ? this.has('table', name) || this.has('query', name) : this.has(kind, name);
  }
  /** `name` as it is, or with 1, 2… appended (cut so that it stays within 64 characters). */
  free(kind: CopyKind, name: string): string {
    let n = name;
    const chars = [...name];
    for (let i = 1; this.clash(kind, n); i++) n = `${chars.slice(0, NAMES - String(i).length).join('')}${i}`;
    return n;
  }
  add(kind: CopyKind, name: string): void { this.list(kind).push(name); }
}

const valid = (name: string): boolean => isValidObjectName(name) && !isReservedName(name);

// ---------- what an object needs ----------

const docOf = (d: unknown): DesignDoc | null => (isObj(d) && Array.isArray(d.sections) ? (d as unknown as DesignDoc) : null);

/** The things the selected objects name that neither the target nor the selection holds. `inSource`: the source has them (they can be copied in the same go). */
export function needsOf(src: DatabaseSync, dst: DatabaseSync, sel: CopySelection, ctx: CopyContext = {}): CopyNeed[] {
  const names = new Names(dst);
  const srcNames = new Names(src);
  const picked = (kind: CopyKind, name: string) => sel[selectionKey[kind]].some((x) => sameName(x, name));
  const resources = new Set((tryAll(() => dst.prepare('SELECT name FROM bc_resources').all() as { name: string }[]) ?? []).map((r) => r.name));
  const srcResources = new Set((tryAll(() => src.prepare('SELECT name FROM bc_resources').all() as { name: string }[]) ?? []).map((r) => r.name));
  const out: CopyNeed[] = [];
  const seen = new Set<string>();
  const push = (n: CopyNeed) => { const k = `${n.object.kind}:${n.object.name}>${n.needs.kind}:${n.needs.name}`; if (!seen.has(k)) { seen.add(k); out.push(n); } };
  const need = (object: CopyNeed['object'], kinds: CopyKind[], name: string) => {
    if (!name || kinds.some((k) => picked(k, name) || names.has(k, name))) return;
    const k = kinds.find((x) => srcNames.has(x, name));
    push({ object, needs: { kind: k ?? kinds[0]!, name }, inSource: k !== undefined });
  };
  for (const kind of ['query', 'form', 'report', 'macro'] as const) {
    for (const name of sel[selectionKey[kind]]) {
      let def: unknown;
      try { def = getObject(src, kind, name)?.definition; } catch { continue; }
      if (def === undefined) continue;
      for (const r of rawRefs({ kind, name, definition: def })) need({ kind, name }, r.kinds as CopyKind[], r.name);
      const doc = kind === 'form' || kind === 'report' ? docOf(def) : null;
      if (doc) {
        for (const p of usedResourceNames(doc)) if (!resources.has(p)) push({ object: { kind, name }, needs: { kind: 'picture', name: p }, inSource: srcResources.has(p) });
      }
    }
  }
  for (const name of sel.tables) {
    let d: TableDesign;
    try { d = tableDesign(src, name); } catch { continue; }
    for (const f of d.fields) {
      const l = f.props.lookup;
      if (l && (l.kind === 'table' || l.kind === 'fieldList') && !/^\s*(select|transform)\b/i.test(l.table)) need({ kind: 'table', name }, ['table', 'query'], l.table.trim());
    }
  }
  return out;
}

const tryAll = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };

// ---------- tables ----------

/** The values of a source table in the order of its fields, then to the target; `rows` and `refused` are told. Attachments are copied as sets of their own. */
function copyRows(src: DatabaseSync, dst: DatabaseSync, d: TableDesign, to: string): { rows: number; refused: number } {
  const cols = d.fields.map((f) => quoteIdent(f.name));
  const read = src.prepare(`SELECT ${cols.join(', ')} FROM ${quoteIdent(d.name)} ORDER BY rowid`);
  read.setReadBigInts(true);
  read.setReturnArrays(true);   // by position: a name repeats or an integer-like field name ("2024") would move in an object
  const put = dst.prepare(`INSERT INTO ${quoteIdent(to)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  let rows = 0, refused = 0;
  for (const r of read.iterate() as Iterable<unknown[]>) {
    try { put.run(...r as never[]); rows++; } catch (e) {
      if ((((e as { errcode?: number }).errcode ?? 0) % 256) !== 19) throw e; // a rule of the new table (CHECK, NOT NULL, UNIQUE): the row is refused and counted
      refused++;
    }
  }
  const seq = tryAll(() => src.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(d.name) as { seq: number | bigint } | undefined);
  if (seq) {
    const cur = dst.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(to) as { seq: number | bigint } | undefined;
    if (cur && BigInt(seq.seq) > BigInt(cur.seq)) dst.prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?').run(seq.seq as never, to);
  }
  for (const fd of attachmentFields(d)) {
    const have = tryAll(() => src.prepare('SELECT count(*) AS n FROM bc_attachments').get());
    if (!have) continue;
    const off = Number((dst.prepare('SELECT coalesce(max(set_id), 0) AS n FROM bc_attachments').get() as { n: number | bigint }).n);
    const sets = new Set((dst.prepare(`SELECT DISTINCT ${quoteIdent(fd.name)} AS s FROM ${quoteIdent(to)} WHERE ${quoteIdent(fd.name)} IS NOT NULL`).all() as { s: number | bigint }[]).map((x) => Number(x.s)));
    const ins = dst.prepare('INSERT INTO bc_attachments (set_id, name, type, data, created) VALUES (?, ?, ?, ?, ?)');
    const files = src.prepare('SELECT set_id, name, type, data, created FROM bc_attachments ORDER BY id');
    for (const f of files.iterate() as Iterable<{ set_id: number | bigint; name: string; type: string; data: Uint8Array; created: string }>) {
      if (sets.has(Number(f.set_id))) ins.run(Number(f.set_id) + off, f.name, f.type, f.data, f.created);
    }
    dst.prepare(`UPDATE ${quoteIdent(to)} SET ${quoteIdent(fd.name)} = ${quoteIdent(fd.name)} + ? WHERE ${quoteIdent(fd.name)} IS NOT NULL`).run(off);
  }
  return { rows, refused };
}

// ---------- the copy ----------

/**
 * Copies `sel` from `src` (only read) into `dst`. Everything is added, nothing is changed or removed in `dst`: the tables, data, queries, forms,
 * reports, macros and modules in one transaction (all or nothing), then the relationships (each in its own, as the relationship window does),
 * then the groups of the Navigation Pane. Throws bc:… only for a database that cannot be written; what cannot be copied is a `lines` entry.
 */
export function copyObjects(src: DatabaseSync, dst: DatabaseSync, sel: CopySelection, opts: CopyOptions, ctx: CopyContext = {}): CopyResult {
  const lines: CopyLine[] = [];
  const copied: CopiedObject[] = [];
  const names = new Names(dst);
  const mapped = new Map<string, string>(); // `${kind}:${source name}` → name in the target
  const key = (kind: CopyKind, name: string) => `${kind}:${name.toLowerCase()}`;
  const total = COPY_KINDS.reduce((n, k) => n + sel[selectionKey[k]].length, 0);
  let done = 0;
  const tick = (label: string) => ctx.tick?.(++done, total, label);
  const say = (l: CopyLine) => lines.push(l);
  const taken = (kind: CopyKind, name: string): string | null => {
    if (!valid(name)) { say({ code: 'nameInvalid', kind, name }); return null; }
    const as = names.free(kind, name);
    if (as !== name) say({ code: 'renamed', kind, name, as });
    return as;
  };

  // companions: the tables that hold the values of a multivalued field of a table copied come with it
  const tables = [...sel.tables];
  const marks = tryAll(() => src.prepare(`SELECT name, props FROM bc_tables WHERE props LIKE '%accessMultivalue%'`).all() as { name: string; props: string }[]) ?? [];
  for (const m of marks) {
    const p = (parseObject(m.props) as { accessMultivalue?: { table?: unknown } }).accessMultivalue;
    if (typeof p?.table === 'string' && tables.some((t) => sameName(t, p.table as string)) && !tables.some((t) => sameName(t, m.name))) { tables.push(m.name); say({ code: 'companion', kind: 'table', name: m.name }); }
  }

  const srcTheme = tryAll(() => baseTheme(src)) ?? null, dstTheme = tryAll(() => baseTheme(dst)) ?? null;
  const pictures: { name: string; as: string }[] = [];
  const addPicture = (name: string): string | null => {
    const known = pictures.find((p) => p.name === name);
    if (known) return known.as;
    const row = tryAll(() => src.prepare('SELECT type, data, created, modified FROM bc_resources WHERE name = ?').get(name) as { type: string; data: Uint8Array; created: string; modified: string } | undefined);
    if (!row) { return null; }
    const same = tryAll(() => dst.prepare('SELECT data FROM bc_resources WHERE name = ?').get(name) as { data: Uint8Array } | undefined);
    if (same) {
      if (Buffer.from(same.data).equals(Buffer.from(row.data))) { pictures.push({ name, as: name }); return name; } // the very same picture is there
      let as = name;
      for (let i = 2; dst.prepare('SELECT 1 FROM bc_resources WHERE name = ?').get(as); i++) as = `${name.slice(0, 255 - ` (${i})`.length)} (${i})`;
      dst.prepare('INSERT INTO bc_resources (name, type, data, created, modified) VALUES (?, ?, ?, ?, ?)').run(as, row.type, row.data, row.created, row.modified);
      pictures.push({ name, as }); say({ code: 'pictureRenamed', name, as });
      return as;
    }
    dst.prepare('INSERT INTO bc_resources (name, type, data, created, modified) VALUES (?, ?, ?, ?, ?)').run(name, row.type, row.data, row.created, row.modified);
    pictures.push({ name, as: name }); say({ code: 'pictureCopied', name });
    return name;
  };

  inTransaction(dst, () => {
    // ----- tables -----
    for (const name of tables) {
      tick(name);
      let d: TableDesign;
      try { d = dataDesign(src, name); } catch { say({ code: 'tableUnsupported', kind: 'table', name }); continue; }
      const as = taken('table', d.name);
      if (as === null) continue;
      const fields: FieldDef[] = d.fields.map(({ name: n, props: { external: _x, ...props } }) => ({ name: n, props: props as FieldDef['props'] }));
      const design: TableDesign = { ...d, name: as, fields };
      // the values of a multivalued field follow their parent when it was renamed
      const extra = isObj(design.extra) ? { ...design.extra } : undefined;
      if (extra && isObj(extra.accessMultivalue)) {
        const p = (extra.accessMultivalue as { table?: unknown }).table;
        const to = typeof p === 'string' ? mapped.get(key('table', p)) : undefined;
        if (to !== undefined) extra.accessMultivalue = { ...extra.accessMultivalue, table: to };
        design.extra = extra;
      }
      try { createTable(dst, design); } catch (e) {
        if (e instanceof DesignValidationError || e instanceof NameExistsError) { say({ code: 'tableUnsupported', kind: 'table', name }); continue; }
        throw e;
      }
      names.add('table', as);
      mapped.set(key('table', d.name), as);
      // what the design does not carry: the datasheet's layout and the data macros (stored, run by nothing here)
      const sp = tryAll(() => parseObject((src.prepare('SELECT props FROM bc_tables WHERE name = ?').get(d.name) as { props: string }).props)) ?? {};
      const mine = parseObject((dst.prepare('SELECT props FROM bc_tables WHERE name = ?').get(as) as { props: string }).props);
      for (const k of ['sheetLayout', 'dataMacros'] as const) if (sp[k] !== undefined) mine[k] = sp[k];
      dst.prepare('UPDATE bc_tables SET props = ? WHERE name = ?').run(JSON.stringify(mine), as);
      let rows = 0;
      roomLeft(dst);
      if (opts.data) {
        const r = copyRows(src, dst, d, as);
        rows = r.rows;
        if (r.refused) say({ code: 'rowsRefused', kind: 'table', name, n: r.refused });
      }
      applyTextKeys(dst, tableDesign(dst, as)); // its text keys, as for any new table (a table whose values collide keeps its plain index, as in its own base)
      copied.push({ kind: 'table', name, as, rows });
    }

    // ----- queries, forms, reports, macros, modules -----
    for (const kind of ['query', 'form', 'report', 'macro', 'module'] as const) {
      for (const name of sel[selectionKey[kind]]) {
        tick(name);
        let def: { name: string; definition: unknown } | null;
        try { def = getObject(src, kind, name); } catch { say({ code: 'objectInvalid', kind, name }); continue; }
        if (!def) { say({ code: 'notFound', kind, name }); continue; }
        let definition = def.definition;
        if (kind === 'query' && opts.queriesAs === 'tables') { const t = queryAsTable(src, dst, def.name, definition, taken, names, say); if (t) { mapped.set(key('table', def.name), t); copied.push({ kind: 'table', name, as: t }); } continue; }
        const as = taken(kind, def.name);
        if (as === null) continue;
        const doc = kind === 'form' || kind === 'report' ? docOf(definition) : null;
        if (doc) {
          // the pictures of the gallery the object uses come with it (renamed in it when the target has another of that name)
          const carry = (p: Record<string, unknown>) => {
            if (readPictureType(p.PictureType) !== 'shared' || typeof p.Picture !== 'string') return;
            const to = addPicture(p.Picture);
            if (to === null) say({ code: 'pictureMissing', kind, name, detail: p.Picture });
            else p.Picture = to;
          };
          definition = JSON.parse(JSON.stringify(definition));
          const d2 = docOf(definition)!;
          carry(d2.props);
          for (const s of d2.sections) for (const c of flattenControls(s.controls)) carry(c.props);
          // an object with no theme of its own wears its base's: the copy keeps the look it had, whatever the target's theme
          if (!isTheme(d2.props.Theme) && srcTheme !== null && JSON.stringify(srcTheme) !== JSON.stringify(dstTheme)) { d2.props.Theme = srcTheme; say({ code: 'themeCarried', kind, name, detail: srcTheme.name }); }
        }
        if (definitionJson(definition) === null) { say({ code: 'objectInvalid', kind, name }); continue; }
        const r = saveObject(dst, kind, as, definition, null);
        if (!r.ok) { say({ code: r.reason === 'nameInvalid' ? 'nameInvalid' : 'objectInvalid', kind, name }); continue; }
        const desc = tryAll(() => (src.prepare('SELECT description FROM bc_objects WHERE kind = ? AND name = ?').get(kind, def!.name) as { description: string | null }).description);
        if (desc) setObjectDescription(dst, kind, as, desc);
        names.add(kind, as);
        mapped.set(key(kind, def.name), as);
        copied.push({ kind, name, as });
      }
    }

    // ----- what the objects name that the target lacks (said, not invented) -----
    for (const n of needsOf(src, dst, sel, ctx)) {
      if (n.needs.kind === 'picture') continue; // said above, where the object was copied
      const copiedNow = copied.some((c) => c.kind === n.needs.kind && sameName(c.name, n.needs.name));
      if (!copiedNow && !names.has(n.needs.kind as CopyKind, n.needs.name)) say({ code: 'needsMissing', kind: n.object.kind, name: n.object.name, detail: `${n.needs.kind}:${n.needs.name}` });
    }
  });

  // From here on a failure takes away what was added: the copy is all or nothing (a relationship rebuilds its child table, which a transaction cannot hold).
  try {
  // ----- relationships between the tables copied -----
  if (opts.relations) {
    for (const r of tryAll(() => listRelations(src)) ?? []) {
      if (r.linked) continue;
      const parent = mapped.get(key('table', r.parentTable)), child = mapped.get(key('table', r.childTable));
      if (parent === undefined || child === undefined) continue;
      const res = saveRelation(dst, { ...r, name: '', parentTable: parent, childTable: child }, null, CANON);
      if (res.ok) say({ code: 'relationCopied', name: res.relation.name });
      else say({ code: 'relationSkipped', name: r.name, detail: res.reason });
    }
  }

  // ----- the groups of the Navigation Pane that hold copied objects -----
  if (opts.groups && copied.length) {
    const from = tryAll(() => navOptions(src));
    if (from && from.categories.length) {
      const to = navOptions(dst);
      const map = new Map(copied.map((c) => [`${c.kind}:${c.name}`, `${c.kind}:${c.as}`]));
      let changed = false;
      for (const cat of from.categories) {
        const groups = cat.groups.map((g) => ({ ...g, items: g.items.map((i) => map.get(i)).filter((i): i is string => i !== undefined) })).filter((g) => g.items.length);
        if (!groups.length) continue;
        const mine = to.categories.find((c) => c.name.toLowerCase() === cat.name.toLowerCase());
        if (mine) {
          for (const g of groups) {
            const same = mine.groups.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
            if (same) same.items.push(...g.items.filter((i) => !same.items.includes(i)));
            else mine.groups.push({ ...g, id: `g${Date.now().toString(36)}${mine.groups.length}` });
          }
        } else to.categories.push({ id: `c${Date.now().toString(36)}${to.categories.length}`, name: cat.name, groups: groups.map((g, i) => ({ ...g, id: `g${Date.now().toString(36)}${i}` })) });
        say({ code: 'groupCopied', name: cat.name });
        changed = true;
      }
      if (changed) saveNavOptions(dst, to);
    }
  }
  } catch (e) {
    for (const c of copied) {
      try { if (c.kind === 'table') dropTable(dst, c.as); else deleteObject(dst, c.kind, c.as); } catch { /* already gone */ }
    }
    for (const p of pictures) { try { dst.prepare('DELETE FROM bc_resources WHERE name = ?').run(p.as); } catch { /* none */ } }
    throw e;
  }
  const active = activeIn(dst);
  return { ok: true, copied, lines, activeContent: active };
}

/** A select query without parameters run in the source and kept as a table of the target (Access's « Import queries as tables »). Returns the table's name. */
function queryAsTable(src: DatabaseSync, dst: DatabaseSync, name: string, definition: unknown, taken: (k: CopyKind, n: string) => string | null, names: Names, say: (l: CopyLine) => void): string | null {
  const ref = { kind: 'query' as const, name };
  let info;
  try { info = describeQuerySource(src, ref, CANON); } catch { say({ code: 'queryNotRun', kind: 'query', name, detail: 'invalid' }); return null; }
  if (info.parameters.length || info.crosstab?.headings === 'needsParameters') { say({ code: 'queryNotRun', kind: 'query', name, detail: 'parameters' }); return null; }
  if (isObj(definition) && /^2\./.test(String(definition.formatVersion))) { say({ code: 'queryNotRun', kind: 'query', name, detail: 'passThrough' }); return null; } // a server's text: never run from here
  const as = taken('table', name);
  if (as === null) return null;
  const fields: FieldDef[] = info.fields.map((f) => ({ name: f.name, props: { ...f.props, primaryKey: false, required: false, indexed: 'no' as const, ...(f.type === 'autoNumber' ? { type: 'number' as const, numberSize: 'longInteger' as const } : {}) } }));
  const design: TableDesign = { name: as, fields };
  if (validateDesign(design).length) { say({ code: 'queryNotRun', kind: 'query', name, detail: 'invalid' }); return null; }
  try { createTable(dst, design); } catch (e) { if (e instanceof DesignValidationError || e instanceof NameExistsError) { say({ code: 'queryNotRun', kind: 'query', name, detail: 'invalid' }); return null; } throw e; }
  names.add('table', as);
  const cols = design.fields.map((f) => quoteIdent(f.name));
  const put = dst.prepare(`INSERT INTO ${quoteIdent(as)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  for (let offset = 0; ; offset += 1000) {
    const page = pageQuerySource(src, ref, { offset, limit: 1000, count: false }, { info: CANON, writeSeq: () => 0 });
    for (const row of page.rows) { try { put.run(...row.slice(0, cols.length) as never[]); } catch (e) { if ((((e as { errcode?: number }).errcode ?? 0) % 256) !== 19) throw e; } }
    roomLeft(dst);
    if (page.rows.length < 1000) break;
    if (offset + 1000 >= MAX_QUERY_ROWS) { say({ code: 'queryNotRun', kind: 'query', name, detail: 'tooLarge' }); break; }
  }
  return as;
}

/** Whether `db` now holds macros, modules, action queries or events (what the security bar is about): decided by the caller's trust code, which owns the rule. */
function activeIn(db: DatabaseSync): boolean { try { return activeContent(db).present; } catch { return true; } }
