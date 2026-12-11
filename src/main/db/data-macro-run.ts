// Runs a table's data macros (T2, batch 17) for the write layer: builds the host of shared/macro/data-macro.ts over the rows being written.
// Everything happens inside the write's transaction and in the data process; the macro reaches nothing but the tables of the base.
import type { DatabaseSync } from 'node:sqlite';
import type { CellInput, SqlValue } from '../../shared/coerce';
import type { Value } from '../../shared/expr/ast';
import { fromStored, toStored } from '../../shared/expr/evaluate';
import { fail } from '../../shared/expr/library';
import { defaultProps, isCalculated, sameName, type FieldDef, type TableDesign } from '../../shared/field-types';
import type { LocaleInfo } from '../../shared/locale-format';
import { ERR, MacroError, MacroFatal, MacroRunaway, runDataMacro, type DataEvent, type DataMacroHost, type DataMacros, type DataRecord } from '../../shared/macro/data-macro';
import type { Query } from '../../shared/query/ast';
import { bindQuery } from '../../shared/query/bind';
import { fromSerial } from '../../shared/expr/library';
import { serialize } from '../../shared/expr/parser';
import type { BoundQuery } from '../../shared/query/bind';
import type { ParamDecl } from '../../shared/query/ast';
import { compileSelect } from '../query/compile';
import { authorizedPrepare, queryError } from '../query/authorizer';
import { probeNow } from '../query/domain';
import { queryCatalog, resolve } from '../query/source';
import { checkDeadline, endDeadline, deadlineOf, startDeadline } from './deadline';
import { inTransactionAsync } from './tx';
import { applyDefaults } from './rules';
import { createTable, dataDesign, getDataMacros, isTableName, pickName, tableDesign, tableNames } from './schema';
import type { StatementSync } from 'node:sqlite';
import { deleteRowsWithMacros, insertRow, readRow, updateRow } from './write-layer';   // a cycle used only at call time

/** The table's data macros; none for a table that has none (the usual case: one small read per write).
 *  ponytail: read per write, cache by the bc_tables row version if bulk imports into a table with macros get slow. */
export const dataMacrosOf = (db: DatabaseSync, design: TableDesign): DataMacros => getDataMacros(db, design.name);

export type EventOutcome = { ok: true; sets: Record<string, CellInput>; returnVars?: Record<string, Value> } | { ok: false; message: string; number?: number; limit?: 'origin' | 'chain' };
export type Row = Record<string, SqlValue>;

// ---- the application log (Access's USysApplicationLog) ------------------------------------------------------------------------------
export const LOG_TABLE = 'USysApplicationLog';
const LOG_FIELDS = ['SourceObject', 'Data Macro Instance ID', 'Error Number', 'Category', 'Object Type', 'Description', 'Context', 'Created'] as const;
const logDesign = (): TableDesign => ({ name: LOG_TABLE, fields: [
  { name: 'ID', props: { type: 'autoNumber', primaryKey: true } as FieldDef['props'] },
  { name: 'SourceObject', props: { type: 'shortText', size: 255 } as FieldDef['props'] },
  { name: 'Data Macro Instance ID', props: { type: 'shortText', size: 38 } as FieldDef['props'] },
  { name: 'Error Number', props: { type: 'number', numberSize: 'longInteger' } as FieldDef['props'] },
  { name: 'Category', props: { type: 'shortText', size: 50 } as FieldDef['props'] },
  { name: 'Object Type', props: { type: 'shortText', size: 50 } as FieldDef['props'] },
  { name: 'Description', props: { type: 'longText' } as FieldDef['props'] },
  { name: 'Context', props: { type: 'longText' } as FieldDef['props'] },
  { name: 'Created', props: { type: 'dateTime' } as FieldDef['props'] },
] });
/** A line in the log, made as Access makes it (the table is created by the first line). Raw SQL: the log has no rules, no macros, and a line must never fail a write. */
export function appendLog(db: DatabaseSync, row: { source: string; instance: string; number: number; category: 'Execution' | 'User'; description: string; context: string | null }, now: Date): void {
  const was = db.isTransaction;
  try {
    if (!isTableName(db, LOG_TABLE)) {
      const d = logDesign();
      createTable(db, { ...d, fields: d.fields.map((fd) => ({ ...fd, props: { ...defaultsFor(fd), ...fd.props } })) });
    }
    const t = tableDesign(db, LOG_TABLE);
    const created = toStored(t.fields.find((x) => x.name === 'Created')!, { t: 'date', v: Number(now) / 86_400_000 + 25569 - now.getTimezoneOffset() / 1440 }, { locale: 'en-US' } as LocaleInfo);
    const values: Record<(typeof LOG_FIELDS)[number], CellInput> = { SourceObject: row.source, 'Data Macro Instance ID': row.instance, 'Error Number': row.number, Category: row.category, 'Object Type': 'Macro', Description: row.description, Context: row.context, Created: created };
    db.prepare(`INSERT INTO "${LOG_TABLE}" (${LOG_FIELDS.map((c) => `"${c}"`).join(', ')}) VALUES (${LOG_FIELDS.map(() => '?').join(', ')})`).run(...LOG_FIELDS.map((c) => (values[c] ?? null) as SqlValue));
  } catch (e) {
    if (((e as { errcode?: number })?.errcode ?? 0) % 256 === 13 || (was && !db.isTransaction)) throw new MacroFatal();   // a full disk: SQLite has undone the write, no line of the log can hide that
    /* any other log that cannot be written never fails the write (Access: the same) */
  }
}
// the props of a field made here: the same defaults as a field made by the designer
const defaultsFor = (fd: FieldDef): FieldDef['props'] => defaultProps(fd.props.type);
const guid = (): string => `{${crypto.randomUUID().toUpperCase()}}`;

// ---- the host ----------------------------------------------------------------------------------------------------------------------
const valuesOf = (design: TableDesign, row: Row): Record<string, Value> => Object.fromEntries(design.fields.map((fd) => [fd.name, fromStored(fd, row[fd.name] ?? null)]));
/** What Access stores when a data macro writes a zero-length text: Null (measured, Before Change, Edit and Create alike). */
const nullIfEmpty = (v: Value): Value => (v !== null && v.t === 'str' && v.v === '' ? null : v);
const nullRow = (design: TableDesign): Record<string, Value> => Object.fromEntries(design.fields.map((fd) => [fd.name, null]));
/** A refusal of the write layer as the macro's failure: Access's number for the cause, the text the user would have read. */
function refusal(table: string, errors: { field: string; code: string; message?: string; table?: string; number?: number }[]): MacroError {
  const e = errors[0];
  const number = e?.number ?? (e?.code === 'duplicate' ? -1605 : e?.code === 'related' ? -8164 : e?.code === 'validation' ? -8263 : e?.code === 'required' ? -1053 : e?.code === 'noParent' ? -8164 : -8978);
  return new MacroError(number, e?.message ?? `${table}${e?.field ? `.${e.field}` : ''}: ${e?.code ?? 'refused'}`);
}

/** The sources a macro names: a table, or a saved query (its columns; read, and written where they come from one table). */
interface Source { name: string; fields: string[]; design?: TableDesign; origin?: Record<string, string> /* query column -> field of its table */; query?: boolean }
/** What a base's macros keep between two runs, until its schema changes: the sources they name, the bound lookups and their statements (an import of 100,000 rows into a table with an After Insert macro runs the same lookup 100,000 times). */
interface Kept { version: number; sources: Map<string, Source | undefined>; bound: Map<string, BoundQuery>; stmts: Map<string, StatementSync> }
/** Counts the writes a macro made (any level): a record a block looked up is read again when it moved (a macro sees the stored record, not a copy; measured r2216_18, r8036_6). */
let writeStamp = 0;
/** The count of writes the macros made so far: an UPDATE reads the next row again when it moved. */
export const macroWrites = (): number => writeStamp;
const kept = new WeakMap<DatabaseSync, Kept>();
function keptOf(db: DatabaseSync): Kept {
  const version = Number((db.prepare('PRAGMA schema_version').get() as { schema_version: number | bigint }).schema_version);
  let k = kept.get(db);
  if (!k || k.version !== version) kept.set(db, (k = { version, sources: new Map(), bound: new Map(), stmts: new Map() }));
  return k;
}
const sourceOf = (db: DatabaseSync, name: string): Source | undefined => {
  const k = keptOf(db), key = name.toLowerCase();
  if (!k.sources.has(key)) k.sources.set(key, sourceOfNow(db, name));
  return k.sources.get(key);
};
function sourceOfNow(db: DatabaseSync, name: string): Source | undefined {
  const table = pickName(tableNames(db), name);
  if (table !== undefined) { const d = tableDesign(db, table); return { name: d.name, fields: d.fields.map((x) => x.name), design: d }; }
  try {
    const b = resolve(db, { kind: 'query', name });
    return { name, fields: b.columns.filter((c) => !c.hidden).map((c) => c.name), query: true, origin: Object.fromEntries(b.columns.flatMap((c) => (c.origin ? [[c.name, c.origin.field]] : []))) };
  } catch { return undefined; }
}

/** The most records a loop that writes numbers before it starts (a loop over a query that returns more is refused as a macro that runs too long): 8 bytes each, no honest table of a desktop base comes near. */
const MAX_LOOP_RECORDS = 5_000_000;
/** The same for a loop over a query with no record numbers (totals, DISTINCT: its rows are kept as they are read): their size, estimated at twice what they weigh in the heap (about 270 bytes for three numbers), at most this. */
const MAX_LOOP_BYTES = 256 * 1024 * 1024;
/** What a row kept by such a loop weighs, as estimated: 200 for the record, 80 for each value, and the characters (twice) or bytes of a text or a BLOB. */
export const rowBytes = (r: readonly unknown[]): number => 200 + r.reduce<number>((n, v) => n + 80 + (typeof v === 'string' ? 2 * v.length : typeof v === 'object' && v !== null ? (v as Uint8Array).byteLength : 0), 0);

/** `depth`: how many macros run inside each other here; `max`: how many Access allows for the write that began the chain (MAX_DATA_MACRO_DEPTH). */
export async function runEvent(db: DatabaseSync, dm: DataMacros, event: DataEvent, design: TableDesign, rows: { old?: Row; next?: Row; isInsert?: boolean; rowid?: number }, info: LocaleInfo, now: () => Date, depth = 1, max = 5, root?: string, named?: { name: string; params: Record<string, Value> }): Promise<EventOutcome> {
  const def = named ? Object.entries(dm.named ?? {}).find(([n]) => sameName(n, named.name))?.[1] : dm.events?.[event];   // a named macro run by a user macro: no record, every action as After
  if (!def) return { ok: true, sets: {} };
  const before = event === 'beforeChange' || event === 'beforeDelete';
  if (depth > max && !before) return { ok: false, message: limitText, limit: 'origin' };   // a Before macro does not count (measured p8: a1-a4, d1-d2, i1-i2)
  const sets: Record<string, CellInput> = {};
  const fieldOf = (name: string) => design.fields.find((f) => sameName(f.name, name)) ?? fail('unknownField');
  const oldRow = rows.old ? valuesOf(design, rows.old) : undefined;
  // After Delete: the record is gone, only [Old] reads it; Before Delete reads the record and [Old] alike
  const row = event === 'afterDelete' ? nullRow(design) : valuesOf(design, rows.next ?? rows.old ?? {});
  const changed = (name: string): boolean => event === 'afterUpdate' && depth > 1 ? false : rows.old === undefined || rows.next === undefined ? true : (rows.old[name] ?? null) !== (rows.next[name] ?? null);
  const instance = guid();
  const mine = named ? `${design.name}.${named.name}` : `${design.name}.${event[0]!.toUpperCase()}${event.slice(1)}`, chain = root ?? mine;   // the macro that began a chain of nested macros
  const here: DataMacroHost['current'] = { table: design.name, fields: design.fields.map((f) => f.name), row, ...(event === 'beforeDelete' ? { old: row } : oldRow ? { old: oldRow } : {}), isInsert: rows.isInsert === true, updated: (n) => changed(n) || Object.hasOwn(sets, fieldOf(n).name),
    // an After event's record, read again: a macro may have edited it (measured r8039_8)
    ...((event === 'afterInsert' || event === 'afterUpdate') && rows.rowid !== undefined && { reread: () => { const r = readRow(db, design, rows.rowid!); if (r) Object.assign(row, valuesOf(design, Object.fromEntries(design.fields.map((fd, i) => [fd.name, r[i] ?? null])))); } }) };   // a field the macro set itself counts as updated (measured r2270_13)
  const extra = new WeakMap<DataRecord, Source>();
  const entry = (s: Source, id: number | null, r: Record<string, Value>): DataRecord => { const rec: DataRecord = { table: s.name, fields: s.fields, id, row: r }; extra.set(rec, s); return rec; };
  const info2 = info;
  const toInputs = (s: Source, sets2: Record<string, Value>): { design: TableDesign; inputs: Record<string, CellInput> } => {
    const target = s.design ?? (() => { throw new MacroError(ERR.cannotModify, `The record of "${s.name}" cannot be updated now.`); })();
    const inputs: Record<string, CellInput> = {};
    for (const [n, v] of Object.entries(sets2)) {
      const fd = target.fields.find((x) => sameName(x.name, s.origin?.[n] ?? n)) ?? fail('unknownField');
      if (isCalculated(fd.props)) throw new MacroError(ERR.cannotModify, `The field "${fd.name}" is a calculated field.`);
      inputs[fd.name] = toStored(fd, nullIfEmpty(v), info2);
    }
    return { design: target, inputs };
  };
  const host: DataMacroHost = {
    current: here,
    setCurrent: (name, v) => { const fd = fieldOf(name); const w = nullIfEmpty(v); sets[fd.name] = toStored(fd, w, info); row[fd.name] = w; },
    source: (name) => { const s = sourceOf(db, name); const auto = s?.design?.fields.find((f) => f.props.type === 'autoNumber')?.name; return s && { name: s.name, fields: s.fields, ...(auto && { auto }) }; },
    find: async (name, alias, where, args, limit, walk) => {
      const s = sourceOf(db, name)!, k = keptOf(db);
      // the outer names come as parameters, typed by their values: the lookup is bound once, its statement made once
      const decls: ParamDecl[] = args.map((v, i) => ({ name: `bcp${i}`, type: v === null || v.t === 'empty' || v.t === 'str' ? 'shortText' : v.t === 'num' ? 'number' : v.t === 'bool' ? 'yesNo' : 'dateTime', ...(v?.t === 'num' && { numberSize: 'double' as const }) }));
      const values: Record<string, SqlValue> = Object.fromEntries(args.map((v, i) => [`bcp${i}`, v === null || v.t === 'empty' ? null : v.t === 'num' ? v.v : v.t === 'str' ? v.v : v.t === 'bool' ? (v.v ? 1 : 0) : fromSerial(v.v)]));
      const key = `${s.name}|${alias}|${where ? serialize(where) : ''}|${decls.map((d) => d.type).join()}|${limit ?? ''}`;
      let bound = k.bound.get(key);
      if (!bound) {
        const body: Query['body'] = { k: 'select', distinct: false, items: [{ all: true }], from: [{ k: 'source', name: s.name, alias }], ...(where ? { where } : {}), groupBy: [], orderBy: [], ...(limit ? { top: { n: limit, percent: false } } : {}) };
        try { bound = bindQuery({ params: decls, body }, queryCatalog(db)); } catch (e) { throw new MacroError(ERR.queryNotFound, `The query could not be run because an identifier was not found (${e instanceof Error ? e.message : String(e)}).`); }
        k.bound.set(key, bound);
      }
      const compiled = compileSelect(bound, values, { locale: info.locale, tick: true });
      const cols = bound.columns.filter((c) => !c.hidden);
      const make = (r: SqlValue[]): DataRecord => {
        const off = compiled.hasRowid ? 1 : 0;
        const values: Record<string, Value> = {};
        cols.forEach((c, i) => {
          const fd = s.design?.fields.find((x) => sameName(x.name, c.name)) ?? { name: c.name, props: c.props };
          values[c.name] = fromStored(fd, (r[i + off] ?? null) as SqlValue);
        });
        return entry(s, compiled.hasRowid ? Number(r[0]) : null, values);
      };
      probeNow(db);
      if (walk && !limit) {
        // a loop over many records: read as they come (a statement of its own: a lookup inside the loop may use the cached one), or numbered first when the macro writes
        let cursor: Iterable<SqlValue[]>;
        try { const own = authorizedPrepare(db, compiled.sql); own.setReturnArrays(true); cursor = own.iterate(...(compiled.params as SqlValue[])) as unknown as Iterable<SqlValue[]>; } catch (e) { throw queryError(e); }
        if (walk === 'rows') return (function* () { try { for (const r of cursor) yield make(r); } catch (e) { throw queryError(e); } })();
        if (compiled.hasRowid) {
          const ids: number[] = [];
          try { for (const r of cursor) { if (ids.length >= MAX_LOOP_RECORDS) throw new MacroRunaway(); ids.push(Number(r[0])); } } catch (e) { throw queryError(e); }
          return (function* () { for (const id of ids) yield entry(s, id, {}); })();
        }
        try { const all: DataRecord[] = []; let bytes = 0; for (const r of cursor) { bytes += rowBytes(r); if (bytes > MAX_LOOP_BYTES) throw new MacroRunaway(); all.push(make(r)); } return all; } catch (e) { throw queryError(e); }
      }
      let stmt = k.stmts.get(compiled.sql);
      if (!stmt) { stmt = authorizedPrepare(db, compiled.sql); stmt.setReturnArrays(true); k.stmts.set(compiled.sql, stmt); }
      let out: SqlValue[][];
      try { out = stmt.all(...(compiled.params as SqlValue[])) as unknown as SqlValue[][]; checkDeadline(db); } catch (e) { throw queryError(e); }
      return out.map(make);
    },
    reread: async (rec) => {
      const s = extra.get(rec)!;
      if (rec.id === null) return rec.row;
      const t = s.design ?? (bindTable(db, s));
      const r = readRow(db, t, rec.id);
      if (!r) return null;
      const all = valuesOf(t, Object.fromEntries(t.fields.map((fd, i) => [fd.name, r[i] ?? null])));
      return s.design ? all : Object.fromEntries(s.fields.map((n) => [n, all[s.origin?.[n] ?? n] ?? null]));
    },
    save: async (rec, setsIn) => {
      const s = extra.get(rec)!;
      if (rec.id === null) throw new MacroError(ERR.cannotModify, 'The record cannot be updated now.');
      const { design: target, inputs } = toInputs(s.design ? s : { ...s, design: bindTable(db, s) }, setsIn);
      const r = await updateRow(db, target, rec.id, inputs, info, now, { enforceMask: false, macroDepth: depth + 1, macroMax: max, macroRoot: chain });
      if (!r.ok) throw 'errors' in r ? refusal(target.name, r.errors) : new MacroError(-1605, 'The record was changed by someone else.');
      const stored = valuesOf(target, Object.fromEntries(target.fields.map((fd, i) => [fd.name, r.values[i] ?? null])));
      const back = s.design ? stored : Object.fromEntries(s.fields.map((n) => [n, stored[s.origin?.[n] ?? n] ?? null]));
      if (r.macroLimit) { rec.row = back; throw new MacroError(ERR.limit, limitText, '', false, r.macroLimit === 'chain'); }
      return back;
    },
    insert: async (table, setsIn) => {
      const target = dataDesign(db, pickName(tableNames(db), table) ?? table);
      const { inputs } = toInputs({ name: table, fields: [], design: target }, setsIn);
      const r = await insertRow(db, target, inputs, info, now, { macroDepth: depth + 1, macroMax: max, macroRoot: chain });
      if (!r.ok) throw 'errors' in r ? refusal(target.name, r.errors) : new MacroError(-1605, 'The record was changed by someone else.');
      const auto = target.fields.findIndex((f) => f.props.type === 'autoNumber');
      const id = auto >= 0 ? r.values[auto] ?? null : r.rowid;
      if (r.macroLimit) throw new MacroError(ERR.limit, limitText, '', false, r.macroLimit === 'chain');
      return typeof id === 'number' ? { t: 'num', v: id } : null;
    },
    remove: async (rec) => {
      const s = extra.get(rec)!;
      if (rec.id === null) throw new MacroError(ERR.cannotModify, 'The record cannot be deleted now.');
      const target = s.design ?? bindTable(db, s);
      const r = await deleteRowsWithMacros(db, target, [rec.id], info, now, depth + 1, max, chain);
      if (!r.ok && r.reason === 'macroRunaway') throw new MacroRunaway();
      if (!r.ok) throw r.reason === 'dataMacro' ? new MacroError(r.number ?? 0, r.message) : new MacroError(-8164, `Cannot delete or change the record because the table "${r.table ?? target.name}" includes related records.`);
      if (r.macroLimit) throw new MacroError(ERR.limit, limitText, '', false, r.macroLimit === 'chain');
    },
    log: (description) => appendLog(db, { source: mine, instance, number: ERR.user, category: 'User', description, context: null }, now()),
    named: (name) => Object.entries(dm.named ?? {}).find(([n]) => sameName(n, name))?.[1],
    defaults: async (table) => {
      const d = sourceOf(db, table)?.design;
      if (!d) return {};
      let given: Record<string, CellInput> = {};
      try { given = await applyDefaults(d, {}, info, now); } catch (e) { if (e instanceof MacroRunaway) throw e; /* a default that does not compute: the write reports it */ }
      return Object.fromEntries(Object.entries(given).map(([n, v]) => [n, fromStored(d.fields.find((x) => x.name === n)!, v as SqlValue)]));
    },
    runNamed: async (table, name, params) => {
      let other: TableDesign;
      try { other = dataDesign(db, pickName(tableNames(db), table) ?? table); } catch { return undefined; }
      const odm = dataMacrosOf(db, other), callee = Object.entries(odm.named ?? {}).find(([n]) => sameName(n, name))?.[1];
      if (!callee) return undefined;
      const lacks = (callee.params ?? []).find((p) => !Object.keys(params).some((k) => sameName(k, p.name)));
      if (lacks) throw new MacroError(ERR.missingParam, `The parameter "${lacks.name}" is missing when running a named data macro.`);
      const r = await runEvent(db, odm, 'afterInsert', other, { isInsert: false }, info, now, depth + 1, max, chain, { name, params });
      if (!r.ok) throw r.limit ? new MacroError(ERR.limit, limitText, '', false, r.limit === 'chain') : new MacroError(r.number ?? 0, r.message);
      return r.returnVars ?? {};
    },
    now, locale: info.locale,
    stamp: () => writeStamp,
  };
  const inTx = db.isTransaction;
  for (const k of ['save', 'insert', 'remove'] as const) { const fn = host[k] as (...a: never[]) => Promise<unknown>; (host as unknown as Record<string, unknown>)[k] = async (...a: never[]) => { if (inTx && !db.isTransaction) throw new MacroFatal(); try { return await fn(...a); } finally { writeStamp++; if (inTx && !db.isTransaction) throw new MacroFatal(); } }; }   // a transaction SQLite undid (disk full): the macro does not go on
  // one clock for the whole chain of macros a write starts (the outermost run sets it)
  const owns = startDeadline(db);
  let r: Awaited<ReturnType<typeof runDataMacro>>;
  try { r = await runDataMacro(def, named ? `${design.name}.${named.name}` : `${design.name}: ${event}`, host, { event, deadline: deadlineOf(db)!, ...(named && { params: named.params }) }); } finally { if (owns) endDeadline(db); }
  if (r.ok) return { ok: true, sets, returnVars: r.returnVars };
  if (!before && !r.quiet) appendLog(db, { source: r.number === ERR.limit ? chain : mine, instance, number: r.number, category: 'Execution', description: r.message, context: r.context || null }, now());
  return { ok: false, message: r.message, number: r.number, ...(r.number === ERR.limit && { limit: 'chain' as const }) };
}
const limitText = 'A resource limit was reached for data macros. This can be caused by a data macro that calls itself recursively. Use Updated(<Field>) to find out which fields changed in a record, to avoid recursive calls.';

/** The table a saved query's records are written to (its only writable table). */
function bindTable(db: DatabaseSync, s: Source): TableDesign {
  const b = resolve(db, { kind: 'query', name: s.name });
  if (!b.updatable || !b.keyTable) throw new MacroError(ERR.cannotModify, `The records of "${s.name}" cannot be updated.`);
  return dataDesign(db, b.keyTable);
}

/** A named macro run by a user macro (RunDataMacro): in one transaction, with no record of its own; what it returned, or its failure. A failure undoes what the macro wrote. */
export async function runNamedMacro(db: DatabaseSync, design: TableDesign, name: string, params: Record<string, CellInput>, info: LocaleInfo, now: () => Date = () => new Date()): Promise<{ ok: true; returnVars: Record<string, CellInput> } | { ok: false; number: number; message: string }> {
  const dm = dataMacrosOf(db, design);
  const values = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v === null ? null : typeof v === 'number' ? { t: 'num' as const, v } : typeof v === 'boolean' ? { t: 'bool' as const, v } : { t: 'str' as const, v: String(v) }]));
  class Failed extends Error { constructor(public number: number, message: string) { super(message); } }
  const missing = (Object.entries(dm.named ?? {}).find(([n]) => sameName(n, name))?.[1].params ?? []).find((p) => !Object.keys(params).some((k) => sameName(k, p.name)));
  if (missing) return { ok: false, number: ERR.missingParam, message: `The parameter "${missing.name}" is missing when running a named data macro.` };
  try {
    return await inTransactionAsync(db, async () => {
      const r = await runEvent(db, dm, 'afterInsert', design, { isInsert: false }, info, now, 1, 5, undefined, { name, params: values });
      if (!r.ok) throw new Failed(r.number ?? 0, r.message);
      return { ok: true as const, returnVars: Object.fromEntries(Object.entries(r.returnVars ?? {}).map(([k, v]) => [k, v === null || v.t === 'empty' ? null : v.t === 'date' ? fromSerial(v.v) : v.t === 'bool' ? v.v : v.v])) as Record<string, CellInput> };
    });
  } catch (e) {
    if (e instanceof Failed) return { ok: false, number: e.number, message: e.message };
    throw e;
  }
}
