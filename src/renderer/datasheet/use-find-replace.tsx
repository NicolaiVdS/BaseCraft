// Home › Find, Replace and Spelling of a datasheet view (moved out of DatasheetView.tsx): they walk the rows the page cache holds, select the
// cells they stop on, and edit through the view's own onCellEdited.
import { GridCellKind, type DataEditorRef, type EditableGridCell, type GridCell, type GridSelection, type Item } from '@glideapps/glide-data-grid';
import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { UPDATE_MANY_PAUSE_MS, type RowPage, type RowRef, type RowWriteResult } from '../../shared/api';
import type { CellInput, FieldErrorCode, SqlValue } from '../../shared/coerce';
import { serverComputed } from '../../shared/field-types';
import { applyChange, wordsOf } from '../../shared/spelling';
import { api } from '../bridge';
import type { useModal } from '../shell/Modal';
import type { FindOptions } from '../form/form-instances';
import { editText, toCell, type LookupList } from './datasheet-cells';
import { pasteInput } from './paste-plan';
import type { Shape } from './DatasheetView';
import { matchText, replaceText } from './find-commands';
import { cellSelection, flushCellEditor, NO_SELECTION } from './grid-shared';
import { activeFilter, type FilterState } from './filter-model';
import { MAX_LOADED_ROWS } from './page-cache';
import { SpellingDialog, type SpellAnswer } from './SpellingDialog';

/** What the view lends them: its refs and its own steps (a move or an edit goes through the same code as the user's). */
export interface FindEnv {
  findOpen: MutableRefObject<number>;
  live: MutableRefObject<{ shape: Shape | null; selection: GridSelection; ro: boolean; lookups: Map<string, { list: LookupList }>; sort: unknown; source?: unknown; tab: { name: string }; filter: FilterState }>;
  rows: MutableRefObject<{ count: number }>;
  orderRef: MutableRefObject<number[]>;
  gridOf(col: number): number;
  firstEditable(): number;
  cellAt: MutableRefObject<(cell: Item) => GridCell>;
  buffer: { pending: { rowIndex: number } | null };
  commitRow(): Promise<boolean>;
  select(sel: GridSelection): void;
  scrollToRow(row: number): void;
  editor: MutableRefObject<DataEditorRef | null>;
  cappedTold: MutableRefObject<boolean>;
  modal: ReturnType<typeof useModal>;
  onCellEdited(item: Item, cell: EditableGridCell): void;
  /** An edit of one cell with the input the write layer reads (a Lookup field's stored value). */
  editCell(row: number, col: number, input: CellInput): void;
  /** Rows read straight from the source, past what the cache holds (MAX_LOADED_ROWS). */
  pageRows(offset: number, limit: number): Promise<RowPage>;
  saveRow(rowid: RowRef | null, changes: Record<string, CellInput>, original: SqlValue[] | null, exact?: boolean): Promise<RowWriteResult>;
  errorText(e: { field: string; code: FieldErrorCode; message?: string; table?: string }): string;
  /** The rows and their count are read again (after writes by reference). */
  reload(): void;
}

export function useFindReplace(env: FindEnv) {
  const { findOpen, live, rows, orderRef, gridOf, firstEditable, cellAt, buffer, commitRow, select, scrollToRow, editor, modal, onCellEdited, editCell, pageRows, saveRow, errorText, reload } = env;
  const { i18n } = useTranslation();
  const lang = i18n.language.startsWith('fr') ? 'fr' as const : 'en' as const;

  /** A row of any index: through the cache below MAX_LOADED_ROWS, else read from the source a page at a time (never kept: the cache holds no more). */
  const reader = (s: Shape, gone: () => boolean) => {
    let win: { from: number; rows: RowPage['rows'] } | null = null;
    return async (row: number, dir: 1 | -1): Promise<{ rowid: RowRef; values: SqlValue[]; cached: boolean } | undefined> => {
      if (row < MAX_LOADED_ROWS) {
        if (!s.cache.fresh(row)) await (dir < 0 ? s.cache.ensure(Math.max(0, row - 799), row, gone) : s.cache.ensure(row, Math.min(MAX_LOADED_ROWS - 1, row + 799), gone));
        const r = s.cache.get(row);
        return r && { ...r, cached: true };
      }
      if (!win || row < win.from || row >= win.from + win.rows.length) {
        const from = dir > 0 ? row : Math.max(MAX_LOADED_ROWS, row - 999);
        win = { from, rows: (await pageRows(from, 1000)).rows };
      }
      const r = win.rows[row - win.from];
      return r && { ...r, cached: false };
    };
  };
  /** The text of a cell as the search sees it: as shown (`asFormatted`: a truncated number's value, R13) or the stored value's edit text; a Lookup field's is its list's text. */
  const textOf = (s: Shape, col: number, row: number, r: { values: SqlValue[]; cached: boolean }, asFormatted: boolean): string => {
    const field = s.design.fields[col]!, v = r.values[col] ?? null;
    const shown = asFormatted || s.multi?.some((m) => m.col === col);
    if (r.cached && shown) { const c = cellAt.current([col, row]); return c.kind === GridCellKind.Text ? c.copyData ?? c.displayData : editText(field, v, s.locale); }
    if (!r.cached && shown) { const c = toCell(field, v, { locale: s.locale, lang, ...(s.year4 ? { fourDigitYear: true } : {}), readOnly: true, ...(live.current.lookups.get(field.name) ? { lookup: live.current.lookups.get(field.name)!.list } : {}) }); return c.kind === GridCellKind.Text ? c.displayData : ''; }
    return editText(field, v, s.locale);
  };
  /** Home › Find (O2 R10): from the selected cell, the selected column's cells (« Champ actif ») or each row's cells left to right,
   *  down, up or all around (back to the cell itself last); the text shown (as formatted: a truncated number's value, R13) or the
   *  stored value's edit text. Rows are read through the cache four pages at a time (ensure), only as far as the search goes;
   *  from MAX_LOADED_ROWS on they are not searched (told once); every 800 rows the UI runs (the dialog closed or opened again:
   *  the search stops). A match in another row saves the row being edited first (Access: only when it moves): refused, its
   *  message shows and the search stops (bc:saveRefused). A match selects its cell, scrolled into view; the focus stays in the
   *  dialog. */
  const findInSheet = async (o: FindOptions): Promise<boolean> => {
    flushCellEditor();
    const opened = findOpen.current;
    const gone = () => findOpen.current !== opened;
    const s = live.current.shape;
    const n = rows.current.count;
    if (!s || n === 0) return false;
    const cur = live.current.selection.current?.cell;
    const shown = orderRef.current; // the columns shown, left to right: a hidden field is not searched
    const width = o.onlyCurrentField ? 1 : shown.length;
    const col0 = cur?.[0] ?? firstEditable();
    const total = n * width;
    const read = reader(s, gone);
    // the position searched from (row × width + column); none, or the new record's row: before the first (after the last going up)
    const at = cur && cur[1] < n ? cur[1] * width + (o.onlyCurrentField ? 0 : Math.max(0, gridOf(cur[0]))) : o.search === 'up' ? total : -1;
    for (let k = 1; k <= total; k++) {
      if (k % (800 * width) === 0) {
        await new Promise((r) => setTimeout(r));
        if (gone() || live.current.shape !== s) return false;
      }
      const pos = o.search === 'all' ? (((at + k) % total) + total) % total : o.search === 'down' ? at + k : at - k;
      if (pos < 0 || pos >= total) break;
      const row = Math.floor(pos / width), col = o.onlyCurrentField ? col0 : shown[pos % width]!;
      const saved = await read(row, o.search === 'up' ? -1 : 1);
      if (gone() || live.current.shape !== s) return false;   // the structure was read again meanwhile
      const field = s.design.fields[col];
      if (!saved || !field) continue;
      if (!matchText(textOf(s, col, row, saved, !!o.asFormatted), o.what, o.match, o.matchCase, s.locale)) continue;
      const p = buffer.pending;
      if (p && p.rowIndex !== row && !(await commitRow())) throw new Error('bc:saveRefused');
      select(cellSelection(col, row));
      requestAnimationFrame(() => { scrollToRow(row); editor.current?.scrollTo(Math.max(0, gridOf(col)), row, 'horizontal'); });
      return true;
    }
    return false;
  };

  /** Replace (Find's Replace tab, O2): the text, number, currency, date and hyperlink fields the user may edit (a number or a date is replaced in
   *  its edit text, which the save converts: an invalid result is refused with the field's message, as a typed one). */
  const replaceable = (col: number): boolean => {
    const s = live.current.shape, field = s?.design.fields[col];
    return !!s && !!field && !s.multi?.some((m) => m.col === col) && ['shortText', 'longText', 'number', 'currency', 'dateTime', 'hyperlink'].includes(field.props.type) && (!field.props.lookup || live.current.lookups.has(field.name))
      && !serverComputed(field.props) && (!s.src || s.src.editable[col]);
  };
  /** The matched text of a cell replaced as an edit of it (saved with its row, like a typed one); false when nothing changes. */
  const replaceIn = (col: number, row: number, o: FindOptions, replaceWith: string, all: boolean): boolean => {
    const cell = cellAt.current([col, row]);
    if (cell.kind !== GridCellKind.Text) return false;
    const next = replaceText(cell.data, o, replaceWith, all);
    if (next === cell.data) return false;
    select(cellSelection(col, row));
    const field = live.current.shape!.design.fields[col]!, list = live.current.lookups.get(field.name)?.list;
    if (list) editCell(row, col, pasteInput({ type: field.props.type, lookup: list.text }, next));   // the stored value of the text shown
    else onCellEdited([col, row], { ...cell, data: next, displayData: next } as EditableGridCell);
    return true;
  };
  /** Replace One: the selected cell replaced when it holds a match, then the next match is found (findInSheet). */
  const replaceOne = async (o: FindOptions, replaceWith: string): Promise<boolean> => {
    flushCellEditor();
    const s = live.current.shape, cur = live.current.selection.current?.cell;
    if (s && cur && !live.current.ro && cur[1] < rows.current.count && replaceable(cur[0])) {
      const cell = cellAt.current(cur);
      if (cell.kind === GridCellKind.Text && matchText(cell.data, o.what, o.match, o.matchCase, s.locale) && replaceIn(cur[0], cur[1], o, replaceWith, false) && (live.current.sort || activeFilter(live.current.filter) || live.current.source)) {
        // a sorted or filtered sheet: the record saved moves, the one now at its place is searched too, not skipped
        const id = s.cache.get(cur[1])?.rowid;
        if (!(await commitRow())) throw new Error('bc:saveRefused');
        await s.cache.ensure(cur[1], cur[1]);
        if (!Object.is(s.cache.get(cur[1])?.rowid, id)) {
          if (cur[1] > 0) select(cellSelection(cur[0], cur[1] - 1)); else { select(NO_SELECTION); return findInSheet({ ...o, search: 'all' }); }
        }
      }
    }
    return findInSheet(o);
  };
  /** Replace All: every match. The records to change are listed first (reference, values as read, new text), then each is written by its reference:
   *  a save moves a record in a sorted or filtered sheet, so a walk by displayed row would skip some and change others twice. Only what was saved is
   *  counted; a refused record stops it with its message (the records before it stay changed). A Lookup field's text shown is replaced, the stored
   *  value of the new text written. */
  const replaceAll = async (o: FindOptions, replaceWith: string): Promise<number> => {
    flushCellEditor();
    const opened = findOpen.current;
    const gone = () => findOpen.current !== opened;
    const s = live.current.shape;
    if (!s || live.current.ro) return 0;
    if (!(await commitRow())) throw new Error('bc:saveRefused');
    const n = rows.current.count;
    const cur = live.current.selection.current?.cell;
    const cols = orderRef.current.filter((c) => replaceable(c) && (!o.onlyCurrentField || c === (cur?.[0] ?? firstEditable())));
    const read = reader(s, gone);
    const todo: { rowid: RowRef; changes: Record<string, CellInput>; values: SqlValue[] }[] = [];
    for (let row = 0; row < n; row++) {
      const r = await read(row, 1);
      if (gone() || live.current.shape !== s) return 0;
      if (!r || Number.isNaN(r.rowid)) continue;
      const changes: Record<string, CellInput> = Object.create(null) as Record<string, CellInput>;
      for (const col of cols) {
        const field = s.design.fields[col]!, list = live.current.lookups.get(field.name)?.list, v = r.values[col] ?? null;
        const text = list ? (v === null ? '' : list.text.get(v) ?? '') : editText(field, v, s.locale);   // the edit text (a Lookup field: its list's text)
        if (!matchText(text, o.what, o.match, o.matchCase, s.locale)) continue;
        const next = replaceText(text, o, replaceWith, true);
        if (next === text) continue;
        changes[field.name] = list ? pasteInput({ type: field.props.type, lookup: list.text }, next) : next;
      }
      if (Object.keys(changes).length) todo.push({ rowid: r.rowid, changes, values: r.values });
    }
    let count = 0, refused = false;
    const refuse = async (w: { ok: false; errors?: { field: string }[] }) => {
      const e = w.errors?.[0] as Parameters<typeof errorText>[0] | undefined;
      await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: e ? 'datasheet.fieldError' : 'datasheet.paste.changed', ...(e ? { params: { field: s.design.fields.find((fd) => fd.name === e.field)?.props.caption || e.field, message: errorText(e) } } : {}), buttons: ['ok'] });
      refused = true;
    };
    // A plain table is written in groups (rows.updateMany: one transaction, one commit, for about 100 ms of work, each record as rows.update writes it); a query or a multivalued column, a record at a time
    const grouped = !s.src && !s.multi?.length;
    try {
      for (let i = 0; i < todo.length && !refused;) {
        if (gone() || live.current.shape !== s) break;
        if (!grouped) {
          const t = todo[i++]!;
          const w = await saveRow(t.rowid, t.changes, t.values, true);   // the text as given: what Replace did not touch keeps its spaces
          if (w.ok) count++; else await refuse(w);
          continue;
        }
        const group = todo.slice(i, i + 500).map((t) => ({ rowid: t.rowid, changes: t.changes, expected: Object.fromEntries(s.design.fields.map((f, k) => [f.name, t.values[k] ?? null])) }));
        const a = await api.rows.updateMany(live.current.tab.name, group, true);
        for (const w of a.results) { if (w.ok) count++; else { await refuse(w); break; } }
        if (a.error) throw new Error(a.error);   // what is before it stays written
        if (!a.results.length) break;
        i += a.results.length;
        if (i < todo.length) await new Promise((r) => setTimeout(r, UPDATE_MANY_PAUSE_MS));   // the lock is free for a while: another user writes between two groups
      }
    } finally {
      s.cache.invalidate();
      reload();
    }
    if (refused) throw new Error('bc:saveRefused');   // its message is shown
    return count;
  };

  /** Home › Spelling (C2): from the selected cell, row by row, the replaceable cells' text (Find's walk, in its column order); each
   *  misspelled word stops the walk in the Spelling dialog. A change is an edit of the cell, as Replace's; Ignore All and Change All
   *  last for this check. The record being edited is saved when the walk moves to another one. */
  const spelling = async () => {
    flushCellEditor();
    const s = live.current.shape;
    if (!s || live.current.ro) return;
    if (!(await api.app.spellPrepare())) { await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'datasheet.spellUnavailable', buttons: ['ok'] }); return; }
    const gone = () => live.current.shape !== s;
    const n = Math.min(rows.current.count, MAX_LOADED_ROWS);
    const cur = live.current.selection.current?.cell;
    const from = cur && cur[1] < n ? { row: cur[1], grid: Math.max(0, gridOf(cur[0])) } : { row: 0, grid: 0 };
    const ignored = new Set<string>(), always = new Map<string, string>();
    let stopped = false;
    for (let row = from.row; row < n && !stopped; row++) {
      if (!s.cache.fresh(row)) {
        await s.cache.ensure(row, Math.min(n - 1, row + 799), gone);
        if (gone()) return;
      }
      for (const col of orderRef.current.filter((c) => replaceable(c) && gridOf(c) >= (row === from.row ? from.grid : 0))) {
        const cell = cellAt.current([col, row]);
        if (cell.kind !== GridCellKind.Text) continue;
        let text = cell.data, at = 0;
        for (;;) {
          await api.app.spellWarm(wordsOf(text).map((x) => x.word));
          const w = wordsOf(text).find((x) => x.start >= at && !ignored.has(x.word.toLowerCase()) && api.app.isMisspelled(x.word));
          if (!w) break;
          const key = w.word.toLowerCase();
          let to = always.get(key);
          if (to === undefined) {
            select(cellSelection(col, row));
            const a = await modal.custom<SpellAnswer>((close) => <SpellingDialog text={text} word={w} suggestions={api.app.spellSuggestions(w.word)} close={close} />, { titleKey: 'ribbon.cmd.spelling' });
            if (!a) { stopped = true; break; }
            if (a.action === 'ignore') { at = w.end; continue; }
            if (a.action === 'ignoreAll') { ignored.add(key); continue; }
            to = a.text;
            if (a.action === 'changeAll') always.set(key, to);
          }
          text = applyChange(text, w, to);
          at = w.start + to.length;
        }
        if (text !== cell.data) {
          const p = buffer.pending;
          if (p && p.rowIndex !== row && !(await commitRow())) throw new Error('bc:saveRefused');
          select(cellSelection(col, row));
          onCellEdited([col, row], { ...cell, data: text, displayData: text } as EditableGridCell);
        }
        if (stopped) break;
      }
    }
    if (!(await commitRow())) throw new Error('bc:saveRefused');
    if (!stopped) await modal.confirm({ titleKey: 'ribbon.cmd.spelling', messageKey: 'datasheet.spellDone', buttons: ['ok'] });
  };
  return { findInSheet, replaceOne, replaceAll, spelling };
}
