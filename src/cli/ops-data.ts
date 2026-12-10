import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getAttachment, listAttachments, type AttachmentInfo } from '../main/db/attachments';
import { fileIn } from '../main/ipc-validate';
import { diskName } from '../shared/attachments';
import { isCalculated, sameName, type TableDesign } from '../shared/field-types';
import { RANGES, type CellInput, type FieldErrorCode } from '../shared/coerce';
import type { LocaleInfo } from '../shared/locale-format';
import { dataDesign, listTables, pickName, quoteIdent, tableDesign } from '../main/db/schema';
import { isLinkName } from '../main/links/store';
import { insertRow, type WriteOptions } from '../main/db/write-layer';
import { takeKeyNotices } from '../main/db/text-keys';
import { inTransactionAsync } from '../main/db/tx';
import { fail, refuse, type OpOutcome } from './errors';
import { nearest } from './keys';
import { rowReason, t } from './messages';
import type { OpContext } from './ops';
import { shown } from './properties';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCell = (v: unknown): v is CellInput => v === null || ['string', 'number', 'boolean'].includes(typeof v);
/** An op ends the script on its first refusal, which rolls back everything: the rows are written in one transaction. */
class RowsRefused extends Error { constructor(readonly outcome: OpOutcome) { super('rows refused'); } }

/** Inserts rows through the application's write layer (conversion, defaults, rules, keys), as programmatic writes do:
 *  input masks and Limit To List do not apply. Text values are read in the canonical locale (1234.5, 2026-01-31).
 *  One transaction for all the rows (one commit, not one per row); `bulk` (the write layer's run-of-many-rows path, when it has
 *  it) keeps the statements and the data macros between rows. */
export async function rowsInsert(db: DatabaseSync, args: Record<string, unknown>, info: LocaleInfo, ctx?: OpContext): Promise<OpOutcome> {
  const { table: rawTable, rows } = args;
  if (typeof rawTable !== 'string') return fail('wrongType', { where: 'operation', key: 'table', expected: 'string', value: shown(rawTable) });
  if (!Array.isArray(rows)) return fail('wrongType', { where: 'operation', key: 'rows', expected: 'objectArray', value: shown(rows) });
  if (isLinkName(db, rawTable)) return fail('tableExternal', { name: rawTable });
  const table = pickName(listTables(db).map((t) => t.name), rawTable);
  if (table === undefined) return fail('tableNotFound', { name: rawTable });
  let design;
  try { design = dataDesign(db, table); } catch { return fail('tableNotWritable', { name: table }); }
  const names = design.fields.map((f) => f.name);
  const opts: WriteOptions & { bulk?: boolean } = { bulk: true };
  let last = Date.now();
  try {
    await inTransactionAsync(db, async () => {
      for (const [i, row] of rows.entries()) {
        if (!isObject(row)) throw new RowsRefused(fail('notObject', { where: `rows[${i}]` }));
        const values: Record<string, CellInput> = {};
        for (const [k, v] of Object.entries(row)) {
          const field = pickName(names, k);
          if (field === undefined) { const near = nearestField(k, names); throw new RowsRefused(fail(near.suggestion === undefined ? 'rowFieldNotFound' : 'rowFieldNear', { row: i, field: k, table, ...near })); }
          const fd = design.fields.find((f) => f.name === field)!;
          if (isCalculated(fd.props)) throw new RowsRefused(fail('row.calculated', { row: i, field, value: shown(v) }));
          if (!isCell(v)) throw new RowsRefused(fail('rowValueType', { row: i, field, value: shown(v) }));
          values[field] = v;
        }
        let r;
        try { r = await insertRow(db, design, values, info, undefined, opts); } catch (e) { throw new RowsRefused(refuse(`row #${i}: ${e instanceof Error ? e.message : String(e)}`, 'row.failed')); }
        if (!r.ok) throw new RowsRefused(rowRefusal(i, r.errors[0]!, design, values));
        if (ctx && Date.now() - last >= (ctx?.everyMs ?? 0)) {
          last = Date.now();
          if (!ctx.alive()) throw new RowsRefused(fail('baseChangedDuringRun'));
          ctx.progress(t('progress', { op: 'rows.insert', table, done: i + 1, total: rows.length }));
        }
      }
    });
  } catch (e) {
    if (e instanceof RowsRefused) return e.outcome;
    throw e;
  }
  for (const c of takeKeyNotices(db)) process.stderr.write(`warning: the key ${c.table}.${c.field} compares texts exactly until these values are corrected (they are one key in Access): ${c.values.join(' | ')}\n`);
  return { ok: true };
}

const nearestField = (k: string, names: string[]): { suggestion?: string } => { const s = nearest(k, names); return s === undefined ? {} : { suggestion: s }; };

/** The refusal of one row: its number, the field, the value as sent, and in the language of the run what the field expected. */
function rowRefusal(row: number, e: { field: string; code: FieldErrorCode; message?: string; table?: string }, design: TableDesign, values: Record<string, CellInput>): OpOutcome {
  const fd = e.field ? design.fields.find((f) => sameName(f.name, e.field)) : undefined;
  const value = e.field && Object.hasOwn(values, e.field) ? shown(values[e.field]) : '';
  const reason = rowReason(e.code, { table: e.table ?? design.name, rule: (e.field ? fd?.props.validationRule : design.validationRule) ?? '', size: fd?.props.size ?? '', field: e.field,
    ...(fd?.props.type === 'number' && RANGES[fd.props.numberSize ?? 'longInteger'] ? { min: RANGES[fd.props.numberSize ?? 'longInteger']![0], max: RANGES[fd.props.numberSize ?? 'longInteger']![1] } : {}) }, e.message);
  return { ok: false, code: `row.${e.code}`, message: t(!e.field ? 'rowRefusedRecord' : value === '' ? 'rowRefusedNoValue' : 'rowRefused', { row, field: e.field, value, reason }), details: { row, ...(e.field ? { field: e.field, value } : {}) } };
}

/** The files of an Attachment field: every row that has some (`rowid` omitted), or the one row. `extractTo`: a folder (created) where
 *  each file of the rows listed is written under its stored name (an existing file is never overwritten). Read-only: db may be. */
export function attachmentsRead(db: DatabaseSync, args: { table: string; field: string; rowid?: number; extractTo?: string }): { rowid: number; files: AttachmentInfo[] }[] {
  const table = pickName(listTables(db).map((t) => t.name), args.table);
  if (table === undefined || isLinkName(db, table)) throw new Error(`table not found: ${args.table}`);
  const fd = tableDesign(db, table).fields.find((f) => sameName(f.name, args.field));
  if (!fd || fd.props.type !== 'attachment') throw new Error(`not an Attachment field: ${args.field}`);
  const ids = args.rowid !== undefined ? [args.rowid]
    : (db.prepare(`SELECT rowid AS r FROM ${quoteIdent(table)} WHERE ${quoteIdent(fd.name)} IS NOT NULL ORDER BY rowid`).all() as { r: number | bigint }[]).map((x) => Number(x.r));
  const out = ids.map((rowid) => ({ rowid, files: listAttachments(db, table, fd.name, rowid) })).filter((r) => r.files.length);
  if (args.extractTo !== undefined) {
    fs.mkdirSync(args.extractTo, { recursive: true });
    const used = new Set<string>(); // names written by this run: two that become one once cleaned are numbered, as Save All does (a file already there still stops the run)
    for (const r of out) for (const f of r.files) {
      const name = diskName(f.name), ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
      let n = name;
      for (let i = 2; used.has(n.toLowerCase()); i++) n = `${stem} (${i})${ext}`;
      used.add(n.toLowerCase());
      fs.writeFileSync(fileIn(args.extractTo, n), getAttachment(db, table, fd.name, r.rowid, f.id).data, { flag: 'wx' });
    }
  }
  return out;
}
