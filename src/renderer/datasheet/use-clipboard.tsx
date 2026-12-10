// Copy, Cut, Paste, Paste Append and Undo Saved Record of a datasheet view (moved out of DatasheetView.tsx). The clipboard is read and
// written here, not by Glide: a paste of several rows (over the records, or added), the question, the rows refused in a table, one
// undo of the whole paste, a cancel of a long one; a copy as text and as an HTML table with the names of the columns.
import { GridCellKind, type GridCell, type GridSelection, type Item, type Rectangle } from '@glideapps/glide-data-grid';
import { useEffect, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeleteResult, QueryRef, RowPage, RowRef, RowWriteResult } from '../../shared/api';
import type { CellInput, FieldErrorCode, SqlValue } from '../../shared/coerce';
import { serverComputed, type FieldDef } from '../../shared/field-types';
import { api } from '../bridge';
import type { ModalApi } from '../shell/Modal';
import { cellEditorOpen, cellSelection, flushCellEditor } from './grid-shared';
import { openEntry } from './glide-keyboard';
import { clipboardRows, copyHtml, copyText, type CopyCell } from './clipboard-text';
import { editText } from './datasheet-cells';
import type { Shape } from './DatasheetView';
import { MAX_LOADED_ROWS } from './page-cache';
import { PasteErrors, type PasteError } from './PasteErrors';
import { changedByPaste, pasteInput, planPaste, type PasteOp } from './paste-plan';
import { showRelatedRefusal } from './record-messages';
import type { RowBuffer } from './row-buffer';
import { unsureSave } from './row-buffer';
import { trimEndOf } from '../../shared/trim-end';

type FieldError = { field: string; code: FieldErrorCode; message?: string; table?: string };
type Lookups = Map<string, { list: { text: Map<SqlValue, string> } }>;

/** What the view lends: its refs and its own steps (a write, a count, a message go through the same code as a typed record's). */
export interface ClipEnv {
  live: MutableRefObject<{ shape: Shape | null; selection: GridSelection; ro: boolean; active: boolean; lookups: Lookups; source?: QueryRef }>;
  rows: MutableRefObject<{ count: number; adding: boolean; more: boolean }>;
  buffer: RowBuffer;
  wrap: RefObject<HTMLElement>;
  orderRef: MutableRefObject<number[]>;
  fieldOf(col: number): number;
  gridOf(col: number): number;
  cellAt: MutableRefObject<(cell: Item) => GridCell>;
  cellsFor(r: Rectangle, signal: AbortSignal): () => Promise<GridCell[][]>;
  commitRow(): Promise<boolean>;
  discardRow(): void;
  /** One record written through the view's own save (a table, a link, a query's key table). */
  saveRow(rowid: RowRef | null, changes: Record<string, CellInput>, original: SqlValue[] | null, exact?: boolean): Promise<RowWriteResult>;
  /** An edit of one cell of the record being edited (the typed cell's path); the new record's row is `rows.count`. */
  editCell(row: number, col: number, input: CellInput): void;
  pageRows(offset: number, limit: number): Promise<RowPage>;
  setRows(patch: Partial<{ count: number; adding: boolean; more: boolean }>): void;
  setSelection(sel: GridSelection): void;
  recount(): Promise<number>;
  dataTable(): string;
  modal: ModalApi;
  errorText(e: FieldError): string;
  writeError(e: unknown): Promise<void>;
  dataError(e: unknown): void;
  busy: { ref: MutableRefObject<boolean>; set(b: boolean): void };
  cappedTold: MutableRefObject<boolean>;
  firstEditable(): number;
}

/** What Undo gives back: the fields of records as they were (`updated`), the records added (`inserted`). */
interface Undo { updated: { rowid: RowRef; back: Record<string, CellInput>; after: SqlValue[] }[]; inserted: { rowid: RowRef; after: SqlValue[] | null }[] }

const delay = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
/** The browser's server asks for a call per record and limits the calls a second: a paste there is bounded, and a refusal for speed waits and goes on. */
const WEB_PASTE_MAX = 2000;
const isWeb = (): boolean => !!(api as { web?: boolean }).web;

export function useClipboard(env: ClipEnv) {
  const { t } = useTranslation();
  const undo = useRef<Undo | null>(null);
  const reading = useRef<Promise<void> | undefined>(undefined);   // the read back of the last paste, under way or over
  const [can, setCan] = useState(false);   // something to undo: the Undo button shows it
  const keep = (u: Undo | null) => { undo.current = u; setCan(u !== null); };
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancel = useRef(false);

  const writable = (col: number): boolean => {
    const s = env.live.current.shape, f = s?.design.fields[col];
    return !!s && !!f && f.props.type !== 'autoNumber' && f.props.type !== 'attachment' && !serverComputed(f.props) && !s.multi?.some((m) => m.col === col) && (!s.src || s.src.editable[col]);
  };
  const target = (f: FieldDef) => ({ type: f.props.type, ...(env.live.current.lookups.get(f.name) ? { lookup: env.live.current.lookups.get(f.name)!.list.text } : {}) });

  /** What a field held, as the input that writes it back (the edit text; a Yes/No its truth; a Lookup field its stored value). */
  const inputOf = (f: FieldDef, v: SqlValue, locale: string): CellInput =>
    v === null ? (f.props.type === 'yesNo' ? false : null) : f.props.type === 'yesNo' ? Number(v) !== 0 : env.live.current.lookups.has(f.name) ? v : editText(f, v, locale);   // a Null goes back as Null, a text as it was

  /** A record just saved (commitRow): what Undo Saved Record gives back. `before`: the record's values as shown before; null: a new record. */
  const noteSaved = (rowid: RowRef, changes: Record<string, CellInput>, before: SqlValue[] | null, after: SqlValue[]): void => {
    const s = env.live.current.shape;
    if (!s) return;
    if (before === null) { keep({ updated: [], inserted: [{ rowid, after }] }); return; }
    const back: Record<string, CellInput> = {};
    for (const name of Object.keys(changes)) {
      const k = s.design.fields.findIndex((f) => f.name === name);
      if (k >= 0 && k < before.length && !s.multi?.some((m) => m.col === k)) back[name] = inputOf(s.design.fields[k]!, before[k] ?? null, s.locale);
    }
    keep(Object.keys(back).length ? { updated: [{ rowid, back, after }], inserted: [] } : null);
  };

  /** The records `ids` as they are now, by reference (a record that is gone is absent). */
  const readBack = async (ids: RowRef[]): Promise<Map<RowRef, SqlValue[]>> => {
    const s = env.live.current.shape, out = new Map<RowRef, SqlValue[]>();
    if (!s) return out;
    const ref = env.live.current.source ?? { kind: 'table' as const, name: env.dataTable() };
    for (let at = 0; at < ids.length; at += 500) {
      const chunk = ids.slice(at, at + 500);   // a by-key read: 500 at most
      const page = await api.sources.page(ref, { offset: 0, limit: chunk.length, rowids: chunk, count: false });
      page.rows.forEach((values, i) => { const id = page.rowids[i]; if (id !== undefined && id !== null) out.set(id, values); });
    }
    return out;
  };
  const same = (a: SqlValue[], b: SqlValue[]): boolean => JSON.stringify(a.slice(0, b.length)) === JSON.stringify(b.slice(0, a.length));

  /** Undo Saved Record: the last record saved, or the whole last paste. Each record goes back only if it is still as it was written (the write layer's
   *  own check against what it expects); one that someone changed or deleted since stays as it is and is listed, and nothing stops the others. */
  const undoSaved = async (): Promise<void> => {
    const u = undo.current, s = env.live.current.shape;
    if (!u || !s || env.live.current.ro || env.busy.ref.current) return;
    if (!(await env.commitRow())) return;
    keep(null);
    env.busy.ref.current = true; env.busy.set(true);
    const left: PasteError[] = [];
    let back = 0;
    const why = (key: string) => t(key);
    try {
      await reading.current;
      for (const x of u.updated) {
        try {
          const r = await env.saveRow(x.rowid, x.back, x.after, true);   // exact: 'abc  ', '' and line breaks come back as they were
          if (r.ok) back++;
          else left.push({ row: 0, field: String(x.rowid), message: why('errors' in r ? 'datasheet.paste.undoRefused' : r.conflict === 'deleted' ? 'datasheet.paste.undoGone' : 'datasheet.paste.undoEdited') });
        } catch (e) { left.push({ row: 0, field: String(x.rowid), message: e instanceof Error ? e.message : String(e) }); }
      }
      if (u.inserted.length) {
        const now = await readBack(u.inserted.map((x) => x.rowid));
        const del: RowRef[] = [];
        for (const x of u.inserted) {
          const cur = now.get(x.rowid);
          if (!cur) left.push({ row: 0, field: String(x.rowid), message: why('datasheet.paste.undoGone') });
          else if (x.after && !same(cur, x.after)) left.push({ row: 0, field: String(x.rowid), message: why('datasheet.paste.undoEdited') });
          else del.push(x.rowid);
        }
        if (del.length) {
          const r: DeleteResult = await api.rows.delete(env.dataTable(), del);
          if (r.ok) back += del.length; else await showRelatedRefusal(env.modal, r);
        }
      }
    } catch (e) {
      await env.writeError(e);
    } finally {
      env.busy.ref.current = false; env.busy.set(false);
    }
    await refresh(null);
    if (left.length) await env.modal.custom<true>((close) => <PasteErrors pasted={back} errors={left} close={close} undo />, { titleKey: 'datasheet.paste.undoTitle' });
  };

  /** The rows are read again; the selection goes to `row` (null: where it was, kept inside the rows). */
  const refresh = async (row: number | null, col?: number): Promise<void> => {
    const s = env.live.current.shape;
    if (!s) return;
    try {
      const n = await env.recount();
      s.cache.invalidate();
      env.setRows({ count: n, adding: false, more: false });
      const at = env.live.current.selection.current?.cell;
      const r = row ?? Math.min(at?.[1] ?? 0, Math.max(0, n - 1));
      env.setSelection(n ? cellSelection(col ?? at?.[0] ?? env.firstEditable(), Math.min(r, n - 1)) : cellSelection(0, 0));
    } catch (e) {
      env.dataError(e);
    }
  };

  /** The rows of the clipboard written as records. `mode` 'append': every row a new record (Paste Append). */
  const paste = async (matrix: string[][], mode: 'cells' | 'append'): Promise<void> => {
    const l = env.live.current, s = l.shape;
    if (!s || l.ro || env.busy.ref.current || !matrix.length) return;
    const sel = l.selection, cur = sel.current;
    const shown = env.orderRef.current;
    const anchor = cur ? { col: env.fieldOf(cur.range.x), row: cur.range.y } : sel.rows.length ? { col: shown[0] ?? 0, row: sel.rows.first()! } : sel.columns.length ? { col: env.fieldOf(sel.columns.first()!), row: 0 } : mode === 'append' ? { col: shown[0] ?? 0, row: env.rows.current.count } : null;   // Paste Append needs no selection
    if (!anchor) return;
    const { count } = env.rows.current;
    const range = cur && cur.range.width * cur.range.height > 1 ? { cols: Array.from({ length: cur.range.width }, (_, i) => env.fieldOf(cur.range.x + i)), row: cur.range.y, rows: cur.range.height } : undefined;
    const plan = planPaste(matrix, s.design.fields.map((f) => ({ name: f.name, caption: f.props.caption ?? '' })), { mode, shown, col: anchor.col, row: anchor.row, count, ...(range ? { range } : {}) });
    const ops = plan.ops.filter((o) => o.values.length);
    if (!ops.length) return;
    const first = ops[0]!;
    // the cells of the record being edited: one record over the current one (or the new record's row) is an edit of it, saved when it is left
    if (mode === 'cells' && ops.length === 1 && (first.row === null ? anchor.row >= count : true)) {
      const row = first.row ?? count;
      if (row < count || env.rows.current.adding) {
        if (env.buffer.pending && env.buffer.pending.rowIndex !== row && !(await env.commitRow())) return;
        for (const [f, text] of first.values) if (writable(f)) env.editCell(row, f, pasteInput(target(s.design.fields[f]!), text));
        const ignored = ignoredColumns(s, [first]);
        if (ignored.length) await env.modal.custom<true>((close) => <PasteErrors pasted={1} errors={ignored} close={close} />, { titleKey: 'datasheet.paste.errorsTitle' });
        return;
      }
    }
    await write(s, ops, anchor.col);
  };

  const write = async (s: Shape, ops: PasteOp[], col: number, ask = true): Promise<void> => {
    // the new record's row a click opened an editor on: nothing typed, nothing to save
    const pend = env.buffer.pending;
    if (pend && pend.rowid === null && Object.values(pend.changes).every((v) => v === '' || v === null || v === false)) env.discardRow();
    if (!(await env.commitRow())) return;
    if (isWeb() && ops.length > WEB_PASTE_MAX) { await env.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'datasheet.paste.webLimit', params: { count: WEB_PASTE_MAX }, buttons: ['ok'] }); return; }
    // « Confirm Record changes » off: no question
    if (ask && (await api.app.getSettings()).confirmRecordChanges) {
      const a = await env.modal.confirm({ titleKey: 'macro.msgbox.defaultTitle', messageKey: 'datasheet.paste.about', params: { count: ops.length }, buttons: ['yes', 'no'], defaultButton: 'yes' });
      if (a !== 'yes') return;
    }
    // the records to write over: their reference and values as the sheet's order and filter hold them
    const have = new Map<number, { rowid: RowRef; values: SqlValue[] }>();
    const mine = new Map<number, SqlValue>();   // the values this paste has written, by field: what a row still to paste finds changed under it by an earlier row of the paste
    const wanted = ops.flatMap((o) => (o.row === null ? [] : [o.row]));
    if (wanted.length) {
      const lo = Math.min(...wanted), hi = Math.max(...wanted);
      try {
        for (let at = lo; at <= hi; at += 1000) {
          const page = await env.pageRows(at, Math.min(1000, hi - at + 1));
          page.rows.forEach((r, i) => have.set(at + i, r));
        }
      } catch (e) { env.dataError(e); return; }
    }
    const errors: PasteError[] = ignoredColumns(s, ops);
    const done: Undo = { updated: [], inserted: [] };
    let at = 0;   // the first record of the batch under way: where a failure is told
    let pasted = 0;
    cancel.current = false;
    env.busy.ref.current = true; env.busy.set(true);
    setProgress({ done: 0, total: ops.length });
    try {
      // records added to a plain table go 1,000 at a time in one transaction (rows.insertMany: the write layer's bulk run); every other write is one call through the view's own save
      const bulk = !isWeb() && !s.src && !s.multi?.length && ops.every((o) => o.row === null);
      if (bulk) {
        const name = env.dataTable();
        for (at = 0; at < ops.length && !cancel.current; at += 1000) {
          setProgress({ done: at, total: ops.length });
          const sent: number[] = [], rows: Record<string, CellInput>[] = [];
          ops.slice(at, at + 1000).forEach((op, k) => {
            const changes: Record<string, CellInput> = Object.create(null) as Record<string, CellInput>;
            for (const [f, text] of op.values) if (writable(f)) changes[s.design.fields[f]!.name] = pasteInput(target(s.design.fields[f]!), text);
            if (!Object.keys(changes).length) errors.push({ row: at + k + 1, field: '', message: t('datasheet.paste.nothing') });
            else { sent.push(at + k); rows.push(changes); }
          });
          const res = await api.rows.insertMany(name, rows);
          res.forEach((r, k) => {
            if (r.ok) { pasted++; if (!r.gone /* a macro deleted it: nothing to undo */) done.inserted.push({ rowid: r.rowid, after: null }); } else for (const e of r.errors) errors.push({ row: sent[k]! + 1, field: s.design.fields.find((f) => f.name === e.field)?.props.caption || e.field, message: env.errorText(e) });
          });
          await delay();
        }
      } else {
        // each record is one write through the view's own save (about 4 ms each: the data process commits every record; a bulk channel is the way to go faster, ponytail)
        type Out = { skip: string } | { r: RowWriteResult; changes: Record<string, CellInput>; old: { rowid: RowRef; values: SqlValue[] } | null | undefined };
        const work = async (op: PasteOp): Promise<Out> => {
          const changes: Record<string, CellInput> = Object.create(null) as Record<string, CellInput>;
          for (const [f, text] of op.values) if (writable(f)) changes[s.design.fields[f]!.name] = pasteInput(target(s.design.fields[f]!), text);
          if (!Object.keys(changes).length) return { skip: t('datasheet.paste.nothing') };
          const old = op.row === null ? null : have.get(op.row);
          if (op.row !== null && (!old || Number.isNaN(old.rowid))) return { skip: t('datasheet.paste.noRecord') };
          for (let again = 0; ; again++) {
            try {
              let r = await env.saveRow(old?.rowid ?? null, changes, old?.values ?? null);
              // A record of a join shares its parent with the rows pasted before it: what this paste wrote there is not another user's change (Access: both are applied, the last value wins)
              if (old && !r.ok && 'conflict' in r && r.conflict === 'changed' && changedByPaste(r.current, old.values, mine)) r = await env.saveRow(old.rowid, changes, r.current);
              return { r, changes, old };
            } catch (e) {
              if (!(e instanceof Error && /rateLimited/.test(e.message)) || again >= 300 || cancel.current) throw e;
              await delay(250);   // the browser's server limits the calls a second: wait, then the same record again
            }
          }
        };
        const WINDOW = 50;   // answers taken in order; the progress and the Cancel button are served between two groups
        for (at = 0; at < ops.length && !cancel.current; at += WINDOW) {
          setProgress({ done: at, total: ops.length });
          for (const [k, op] of ops.slice(at, at + WINDOW).entries()) {
            if (cancel.current) break;
            const i = at + k, o = await work(op);
            if ('skip' in o) { errors.push({ row: i + 1, field: '', message: o.skip }); continue; }
            const { r, changes, old } = o;
            if (r.ok) {
              pasted++;
              if (old) {
                r.values.forEach((v, f) => { if (JSON.stringify(v) !== JSON.stringify(old.values[f] ?? null)) mine.set(f, v); });
                const back: Record<string, CellInput> = {};
                for (const name of Object.keys(changes)) { const k2 = s.design.fields.findIndex((f) => f.name === name); if (k2 >= 0) back[name] = inputOf(s.design.fields[k2]!, old.values[k2] ?? null, s.locale); }
                done.updated.push({ rowid: r.rowid, back, after: r.values });
              } else if (!('gone' in r && r.gone)) done.inserted.push({ rowid: r.rowid, after: r.values });
            } else if ('errors' in r) {
              for (const e of r.errors) errors.push({ row: i + 1, field: s.design.fields.find((f) => f.name === e.field)?.props.caption || e.field, message: env.errorText(e) });
            } else errors.push({ row: i + 1, field: '', message: t(r.conflict === 'deleted' ? 'datasheet.paste.deleted' : 'datasheet.paste.changed') });
          }
          await delay();
        }
      }
    } catch (e) {
      errors.push({ row: at + 1, field: '', message: e instanceof Error ? e.message : String(e) });
      if (!unsureSave(e)) await env.writeError(e);
    } finally {
      keep(done.updated.length || done.inserted.length ? done : null);   // before the view is free: an Undo made at once takes this paste back, not what was saved before it
      env.busy.ref.current = false; env.busy.set(false);
      setProgress(null);
    }
    reading.current = (async () => {   // what the records added hold, for Undo's check: it waits for this read
      try {
        const blind = done.inserted.filter((x) => x.after === null);
        if (blind.length) { const now = await readBack(blind.map((x) => x.rowid)); for (const x of blind) x.after = now.get(x.rowid) ?? null; }
      } catch { /* Undo then deletes them without that check */ }
    })();
    await reading.current;
    const firstRow = ops[0]!.row ?? env.rows.current.count;
    await refresh(firstRow, col);
    if (errors.length) await env.modal.custom<true>((close) => <PasteErrors pasted={pasted} errors={errors} close={close} />, { titleKey: 'datasheet.paste.errorsTitle' });
  };

  /** The columns of the clipboard that no field here can take (AutoNumber, calculated, attachment, multivalued, a query's computed column): one line each. */
  const ignoredColumns = (s: Shape, ops: PasteOp[]): PasteError[] => {
    const seen = new Set<number>();
    for (const o of ops) for (const [fi, text] of o.values) if (!writable(fi) && text !== '') seen.add(fi);
    return [...seen].map((fi) => ({ row: 0, field: s.design.fields[fi]!.props.caption || s.design.fields[fi]!.name, message: t('datasheet.paste.ignored') }));
  };

  /** Delete on cells of several records: they are emptied (one Undo for all), never the records. */
  const clearCells = async (cols: number[], row: number, rows: number): Promise<void> => {
    const s = env.live.current.shape;
    if (!s || env.live.current.ro || env.busy.ref.current) return;
    const last = Math.min(row + rows, env.rows.current.count);
    const ops: PasteOp[] = Array.from({ length: Math.max(0, last - row) }, (_, i) => ({ row: row + i, values: cols.filter(writable).map((c): [number, string] => [c, '']) }));
    if (ops.length) await write(s, ops, cols[0] ?? 0, false);
  };

  /** Home › Paste Append: the clipboard's rows as new records. The clipboard is read by the main process (text). */
  const pasteAppend = async (): Promise<void> => {
    if (env.live.current.ro || env.busy.ref.current) return;
    const m = clipboardRows(await api.app.readClipboard().catch(() => navigator.clipboard.readText()).catch(() => ''), '');
    if (m.length) await paste(m, 'append');
  };

  // Copy and Cut: the selected cells, or the records (or columns) picked, with the names of the columns
  const cellOf = (s: Shape, col: number, row: number, signalOk: boolean): CopyCell => {
    const field = s.design.fields[col]!;
    const cell = signalOk ? env.cellAt.current([col, row]) : null;
    const text = !cell ? '' : cell.kind === GridCellKind.Text ? cell.copyData ?? cell.displayData : cell.kind === GridCellKind.Boolean ? (cell.data === true ? 'TRUE' : 'FALSE') : '';
    const v = s.cache.get(row)?.values[col];
    if (typeof v === 'number' && (field.props.type === 'number' || field.props.type === 'currency')) return { text, kind: 'number', raw: String(v) };
    const t0 = field.props.type;
    if ((t0 === 'shortText' || t0 === 'longText' || t0 === 'hyperlink') && /^(0\d|\d{12,}|[=+@-])/.test(text)) return { text, kind: 'text' };
    return { text };
  };
  const gather = async (sel: GridSelection): Promise<{ rows: CopyCell[][]; header?: string[] } | null> => {
    const s = env.live.current.shape;
    if (!s) return null;
    const { count } = env.rows.current;
    const shown = env.orderRef.current;
    let cols: number[], rowsAt: number[], header = false;
    if (sel.current) {
      const r = sel.current.range;
      cols = Array.from({ length: r.width }, (_, i) => env.fieldOf(r.x + i));
      rowsAt = Array.from({ length: r.height }, (_, i) => r.y + i);
    } else if (sel.rows.length) { cols = [...shown]; rowsAt = sel.rows.toArray(); header = true; }
    else if (sel.columns.length) { cols = sel.columns.toArray().map(env.fieldOf); rowsAt = Array.from({ length: count }, (_, i) => i); header = true; }
    else return null;
    rowsAt = rowsAt.filter((r) => r < count);
    if (!rowsAt.length) return { rows: [] };
    const ctrl = new AbortController();
    const lo = rowsAt[0]!, hi = rowsAt[rowsAt.length - 1]!;
    if (hi - lo < 200_000) {
      if (await s.cache.ensure(lo, hi, () => ctrl.signal.aborted) && !env.cappedTold.current) {
        env.cappedTold.current = true;
        void env.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'datasheet.findCapped', buttons: ['ok'] });
      }
    }
    const rows = rowsAt.map((r) => cols.map((c) => cellOf(s, c, r, r < MAX_LOADED_ROWS || s.cache.fresh(r))));
    return { rows, ...(header ? { header: cols.map((c) => s.design.fields[c]!.props.caption || s.design.fields[c]!.name) } : {}) };
  };
  const copy = async (): Promise<boolean> => {
    const got = await gather(env.live.current.selection);
    if (!got || !got.rows.length) return false;
    const text = copyText(got.rows, got.header), html = copyHtml(got.rows, got.header);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
    } catch {
      await api.app.writeClipboard(text).catch(() => undefined);
    }
    return true;
  };

  useEffect(() => {
    const inGrid = (): boolean => {
      const l = env.live.current, w = env.wrap.current;
      return l.active && !!w && w.contains(document.activeElement) && !cellEditorOpen() && !document.querySelector('[aria-modal="true"]');
    };
    const onPaste = (e: ClipboardEvent) => {
      const m = clipboardRows(e.clipboardData?.getData('text/plain') ?? '', e.clipboardData?.getData('text/html') ?? '');
      // a click on a cell opens its editor: while it holds nothing, several cells pasted are records (a single value goes into the cell, as text)
      const l = env.live.current, entry = openEntry();
      const blank = l.active && cellEditorOpen() && !!entry && entry.value === '' && (m.length > 1 || (m[0]?.length ?? 0) > 1) && !document.querySelector('[aria-modal="true"]') && !!env.wrap.current && (env.wrap.current.contains(document.activeElement) || document.activeElement === entry);
      if (!inGrid() && !blank) {
        // an open editor: a text with tabs or line breaks goes in as text, never raw (a Short Text takes it on one line)
        const raw = e.clipboardData?.getData('text/plain') ?? '';
        if (entry && cellEditorOpen() && l.active && /[\t\r\n]/.test(raw)) {
          const col = l.selection.current?.cell[0], fd = col === undefined ? undefined : l.shape?.design.fields[env.fieldOf(col)];
          e.preventDefault(); e.stopImmediatePropagation();
          const lines = trimEndOf(raw.replace(/\r\n?/g, '\n'), '\n');
          document.execCommand('insertText', false, (fd?.props.type === 'longText' ? lines : lines.replace(/\n/g, ' ')).replace(/\t/g, ' '));
        }
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (blank) flushCellEditor();
      if (m.length) void paste(m, 'cells');
    };
    const onCopy = (e: ClipboardEvent) => {
      if (!inGrid()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void copy();
    };
    const onCut = (e: ClipboardEvent) => {
      if (!inGrid()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void copy().then((ok) => { if (ok) clearSelected(); });
    };
    window.addEventListener('paste', onPaste, true);
    window.addEventListener('copy', onCopy, true);
    window.addEventListener('cut', onCut, true);
    return () => { window.removeEventListener('paste', onPaste, true); window.removeEventListener('copy', onCopy, true); window.removeEventListener('cut', onCut, true); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  /** Cut: the cells of one record cleared as edits of it (as Delete); several records are not cut. */
  const clearSelected = (): void => {
    const l = env.live.current, r = l.selection.current?.range;
    if (!r || l.ro || r.height !== 1) return;
    for (let i = 0; i < r.width; i++) {
      const col = env.fieldOf(r.x + i), f = l.shape?.design.fields[col];
      if (f && writable(col)) env.editCell(r.y, col, f.props.type === 'yesNo' ? false : '');
    }
  };

  const ui: ReactNode = progress ? (
    <div className="ds-paste-progress" role="status" data-testid="paste-progress">
      <span>{t('datasheet.paste.progress', { done: progress.done, total: progress.total })}</span>
      <button className="btn" data-testid="paste-cancel" onClick={() => { cancel.current = true; }}>{t('dialog.button.cancel')}</button>
    </div>
  ) : null;

  return { paste, pasteAppend, clearCells, copy, noteSaved, undoSaved, canUndo: can, ui };
}
