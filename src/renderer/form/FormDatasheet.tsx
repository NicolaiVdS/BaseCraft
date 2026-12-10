// Mode Feuille de données d'un formulaire (M10 : le mode `datasheet` de son onglet) : une grille Glide, une colonne par
// contrôle de saisie du Détail (ordre de tabulation, titre de l'étiquette attachée), les textes des contrôles (Format,
// calculé, liste déroulante avec l'éditeur de liste de la feuille de données). La saisie va à l'enregistrement courant ;
// changer de ligne change d'enregistrement (enregistré d'abord) ; les erreurs teintent leur cellule et s'affichent dessous.
import {
  DataEditor, GridCellKind, type DataEditorRef, type EditableGridCell, type GridCell, type GridColumn,
  type GridKeyEventArgs, type GridSelection, type Item, type ProvideEditorCallback, type ProvideEditorCallbackResult, type TextCell, type Theme,
} from '@glideapps/glide-data-grid';
import '@glideapps/glide-data-grid/dist/index.css';
import { CircleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { ControlDef } from '../../shared/design/model';
import { bool, truthy } from '../../shared/expr/library';
import { editText, measureIn, toCell, truncateNumber, type LookupCell } from '../datasheet/datasheet-cells';
import { installEditorCommitFix } from '../datasheet/glide-keyboard';
import {
  cellEditorOpen, cellSelection, flushCellEditor, focusClickedGrid, HEADER_HEIGHT, HEADER_ICONS, headerDecor, LOADING, ROW_HEIGHT, pageTarget, rowOf, RowPencil, scrollGridToRow, useColumnWidths,
  useEditKeys, usePalette, useRecordKeys, useRowPencil, type EditKeysEnv,
} from '../datasheet/grid-shared';
import { pasteAllowed } from '../datasheet/datasheet-cells';
import { currentBaseOptions } from '../shell/startup';
import { sameName } from '../../shared/field-types';
import { useModal } from '../shell/Modal';
import { createPortal, flushSync } from 'react-dom';
import { AttachmentsDialog, type AttachmentTarget } from '../datasheet/AttachmentsDialog';
import { dateEditor } from '../datasheet/DateEditor';
import { maskedEditor } from '../datasheet/MaskedEditor';
import { isTimeFormat } from './date-picker';
import { lookupEditor } from '../datasheet/LookupEditor';
import { NavigationBar } from '../datasheet/NavigationBar';
import '../datasheet/datasheet.css';
import { typedValue } from './calc';
import { controlMask, controlTexts, isUnbound } from './control-values';
import { isOn } from './controls/CheckBoxCtl';
import { fieldOf, listChoose, listCurrent, NO_LIST, unboundText, type RunCtx, readOnlyNote } from './controls/run-ctx';
import { rowOfText, rowOfValue } from './row-source';
import { controlEnabled, prop } from './run-model';
import type { SingleFormProps } from './SingleFormView';
import type { SheetColumn } from './views';
import { focusLater } from './gesture';

installEditorCommitFix();

const NUMERIC = ['autoNumber', 'number', 'currency'];
const isList = (c: ControlDef) => c.kind === 'comboBox' || c.kind === 'listBox';
const isCalc = (c: ControlDef) => { const s = prop(c, 'ControlSource'); return typeof s === 'string' && s.startsWith('='); };

export interface FormDatasheetProps extends Omit<SingleFormProps, 'doc'> {
  columns: SheetColumn[];
  byName: Map<string, ControlDef>;
  rowCtx(i: number): RunCtx;                                    // another row's context (the current row uses x)
  focusHook: MutableRefObject<((name: string) => boolean) | null>;   // set here: the form's focusCtl selects the control's cell
  ro: boolean; locale: string; lang: 'fr' | 'en';
  onRow(i: number): Promise<boolean>;                           // another row selected: its record made current (saved first)
  onFocusControl(name: string): void;                           // a column selected on the current record
  onCellMenu?(control: string, at: { x: number; y: number }): void;   // a right-click (or Shift+F10) on a cell: its row current, then the cell menu
  onHeaderMenu?(control: string, at: { x: number; y: number }): void;   // a column header's drop-down: sort and filter on its field
  onEdited(c: ControlDef, apply: () => void, immediate: boolean): void;   // a cell edited (`apply` puts its value in the record; immediate: a pick or a check box): the control's checks and update events
  onEscape(c: ControlDef): void;
  onSaveRecord?(): void;                                        // Shift+Enter: Save Record (Access)
  onDeleteRecord(): void;                                        // the current record's row selected, then Delete
  error: string | null;                                         // the first error (a field no control shows included)
  name: string;
  onOrder?(controls: string[]): void;                           // a column dragged to another place: the columns' new order (kept in the controls' Column Order)
  onWidths?(control: string, px: number): void;                 // a column dragged (a tab's form: kept for Access's layout question)
  onAttachments?(): void;                                       // an Attachments box closed after a change: the records are read again
  onTabOut?(dir: 1 | -1): boolean;                              // a subform: Tab, Enter or an arrow past the last cell (or before the first) leaves it at its end
}

export function FormDatasheet(p: FormDatasheetProps) {
  const { byName, x, rowCtx, root, focusHook, ro, locale, lang, error } = p;
  const [movedTo, setMovedTo] = useState<string[] | null>(null);   // the columns' order after a drag (this view; the master form keeps it with its layout)
  const columns = useMemo(() => (movedTo ? [...movedTo.flatMap((n) => p.columns.filter((c) => c.control === n)), ...p.columns.filter((c) => !movedTo.includes(c.control))] : p.columns), [movedTo, p.columns]);
  const { t } = useTranslation();
  const palette = usePalette();
  const modal = useModal();
  const [widths, resize] = useColumnWidths();
  const resizing = useRef(false);   // a press that resized a column opens no menu (the mouse-up lands on the column's new menu button)
  const onColumnResize = (c: GridColumn, w: number) => { resizing.current = true; resize(c, w); if (c.id !== undefined) p.onWidths?.(c.id, w); };
  const checkTruncated = useMemo(() => currentBaseOptions().checkTruncatedNumbers, []); // read when the view opens (R13)
  const measure = useMemo(() => measureIn(`${palette.theme.baseFontStyle} ${palette.theme.fontFamily}`), [palette]);
  const [, scrolled] = useState(0);
  const editor = useRef<DataEditorRef>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const { snap } = x;
  const current = snap.index;
  const count = snap.status === 'ready' && !snap.info ? 1 : snap.total + (snap.canAdd ? 1 : 0);   // an unbound form: one row
  const [attDlg, setAttDlg] = useState<AttachmentTarget | null>(null);   // C5: the Attachments box of the current record's cell
  const [sel, setSelState] = useState<GridSelection>(() => cellSelection(0, current));

  // Combo and list boxes: the datasheet's list editor, on the rows the form read (Task 9's loadRowSource)
  const editors = useMemo(() => new Map(columns.flatMap((sc): [string, ProvideEditorCallbackResult<TextCell>][] => {
    const c = byName.get(sc.control);
    const list = x.lists[sc.control];
    if (!c || isCalc(c)) return [];
    const f = x.info?.fields.find((k) => k.name === sc.field);
    const mask = c.kind === 'textBox' ? controlMask(c, f ?? null) : null;
    if (mask) return [[sc.control, maskedEditor(String(c.props.InputMask))]];   // an input mask: the masked editor, no calendar
    const format = (typeof c.props.Format === 'string' && c.props.Format) || f?.props.format;
    if (c.kind === 'textBox' && f?.type === 'dateTime' && prop(c, 'ShowDatePicker') !== 'never' && !isTimeFormat(format)) return [[sc.control, dateEditor(f, locale)]];   // Show Date Picker: For dates
    if (!isList(c) || !list?.data.rows.length) return [];
    return [[sc.control, lookupEditor(list.data, { label: sc.title, edit: (v) => (f ? editText(f, v, locale) : v === null ? '' : String(v)) })]];
  })), [columns, byName, x.lists, x.info, locale]);

  const live = useRef({ sel, current, editors, onFocusControl: p.onFocusControl, busy: snap.busy });
  live.current = { ...live.current, current, editors, onFocusControl: p.onFocusControl, busy: snap.busy };
  const setSel = (s: GridSelection | ((cur: GridSelection) => GridSelection)) => {
    const next = typeof s === 'function' ? s(live.current.sel) : s;
    live.current.sel = next;
    setSelState(next);
  };

  const scrollToRow = (row: number) => scrollGridToRow(wrap.current, row);

  // the selection follows the current record (navigation bar, new record, a move refused)
  useEffect(() => {
    setSel((cur) => (rowOf(cur) === current ? cur : cellSelection(cur.current?.cell[0] ?? 0, current)));
    requestAnimationFrame(() => scrollToRow(current));
  }, [current]);

  // the form's focus on a control: its cell on the current record (a control with no column: the cell selected)
  useEffect(() => {
    focusHook.current = (name) => {
      const col = columns.findIndex((c) => c.control === name);
      setSel(cellSelection(col >= 0 ? col : live.current.sel.current?.cell[0] ?? 0, live.current.current));
      if (col >= 0) live.current.onFocusControl(name);   // the control focused, as a focus event says it in Form view
      scrollToRow(live.current.current);
      // now (a message box opening next gives the focus back to the grid), and once the selection is rendered (Glide focuses
      // the selected cell), unless a dialog has taken the focus meanwhile
      const focus = () => { if (!document.querySelector('[aria-modal="true"]')) editor.current?.focus(); };
      focus();
      // again once drawn, unless the focus has gone meanwhile to another form's control (Ctrl+Tab out of a subform) or a click
      // has opened an editor
      focusLater(() => {
        const a = document.activeElement;
        if ((!a?.closest('.frun') || wrap.current?.contains(a)) && !cellEditorOpen()) focus();
      }, 2);
      return true;
    };
    return () => { focusHook.current = null; };
  }, [columns, focusHook]);

  const select = (s: GridSelection) => {
    setSel(s);
    const col = s.current?.cell[0];
    const focusCol = () => { if (col !== undefined && columns[col]) p.onFocusControl(columns[col].control); };
    const row = rowOf(s);
    if (row === null || row === live.current.current) { focusCol(); return; }
    void p.onRow(row).then((ok) => {
      if (ok) focusCol();
      else setSel((cur) => (rowOf(cur) === live.current.current ? cur : cellSelection(col ?? 0, live.current.current)));   // back on the record in error
    });
  };

  /** The control's cell on a row: Access's shown text (Format, list text, calculation), editable on the current record only. */
  const cellOf = (c: ControlDef, rx: RunCtx, isCurrent: boolean): GridCell => {
    const b = fieldOf(c, rx);
    const en = controlEnabled(c, rx.snap, b?.f ?? null);
    const readonly = !isCurrent || ro || en.disabled || en.readOnly;
    const text = (display: string, data = display, locked = readonly, right = false): GridCell =>
      ({ kind: GridCellKind.Text, data, displayData: display, allowOverlay: true, readonly: locked, ...(right ? { contentAlign: 'right' as const } : {}) });
    if (isCalc(c)) {   // calculated: read-only, its result for this row
      const r = rx.results[c.name];
      return text(!r ? '' : r.ok ? r.text : t(`form.calc.${r.code}`), undefined, true);
    }
    if (isList(c)) {
      const list = rx.lists[c.name];
      if (b && b.pending === undefined && list) return toCell(b.f, b.stored, { locale, lang, ...(rx.display.fourDigitYear ? { fourDigitYear: true } : {}), readOnly: readonly, lookup: list.data });
      const { row, text: shown } = listCurrent(c, rx);   // typed, unbound
      const cell: LookupCell = { kind: GridCellKind.Text, data: shown, displayData: shown, allowOverlay: true, readonly, bound: row >= 0 ? (list ?? NO_LIST).data.rows[row].value : null };
      return cell;
    }
    if (c.kind === 'checkBox' || c.kind === 'optionButton') {
      const u = rx.unbound[c.name]?.value ?? null;
      const on = isUnbound(c) ? u !== null && truthy(u) === true : b ? isOn(b.stored, b.pending) : false;
      return { kind: GridCellKind.Boolean, data: on, allowOverlay: false, readonly };
    }
    if (isUnbound(c)) return text(unboundText(c, rx));
    if (b?.f.type === 'attachment') return toCell(b.f, b.stored, { locale, lang, readOnly: true });   // a paperclip and the number of files
    if (b) {
      if (rx.snap.isNew && b.f.type === 'autoNumber') return text(t('datasheet.newRecord'), '', true);
      const tx = controlTexts(c, b.f, b.stored, b.pending, rx.display);
      return text(tx.display, tx.edit, readonly, NUMERIC.includes(b.f.type));
    }
    return text(prop(c, 'ControlSource') ? t('form.calc.name') : '', '', true);   // bound to an unknown field: #Name?
  };

  const getCellContent = useCallback(([col, row]: Item): GridCell => {
    const c = columns[col] && byName.get(columns[col].control);
    if (!c) return LOADING;
    const isCurrent = row === current;
    const rx = isCurrent ? x : rowCtx(row);
    if (rx.snap.status !== 'ready' && !isUnbound(c)) return LOADING;
    let cell = cellOf(c, rx, isCurrent);
    const b = fieldOf(c, rx);
    if (checkTruncated && b && b.pending === undefined && !isList(c) && !isUnbound(c) && !isCalc(c)) cell = truncateNumber(b.f, cell, widths[columns[col].control] ?? columns[col].width, measure);
    return isCurrent && x.errors[c.name] !== undefined ? { ...cell, themeOverride: { bgCell: palette.error } } : cell;
  }, [columns, byName, x, rowCtx, current, palette, ro, locale, lang, t, checkTruncated, measure, widths]);   // x changes with each record change or entry: Glide redraws
  const cellAt = useRef(getCellContent);
  cellAt.current = getCellContent;

  const onCellEdited = ([col, row]: Item, cell: EditableGridCell) => {
    const c = columns[col] && byName.get(columns[col].control);
    if (!c || row !== live.current.current || ro || isCalc(c)) return;
    const b = fieldOf(c, x);
    const en = controlEnabled(c, x.snap, b?.f ?? null);
    if (en.disabled || en.readOnly) return;
    let apply: () => void;
    if (isList(c)) {
      if (cell.kind !== GridCellKind.Text) return;
      // the editor gives the chosen row's bound value as its edit text, else the text typed
      const { data } = x.lists[c.name] ?? NO_LIST;
      let r = rowOfValue(data, cell.data, b ? (v) => editText(b.f, v, locale) : String);
      if (r < 0) r = rowOfText(data, cell.data);
      apply = () => listChoose(c, x, r, cell.data);
    } else if (cell.kind === GridCellKind.Boolean) {
      apply = () => { if (isUnbound(c)) x.editUnbound(c, bool(cell.data === true)); else if (b) x.edit(b.f, cell.data === true); };
    } else if (cell.kind === GridCellKind.Text) {
      apply = () => { if (isUnbound(c)) x.editUnbound(c, typedValue(cell.data, locale), cell.data); else if (b) x.edit(b.f, cell.data); };
    } else return;
    p.onEdited(c, apply, isList(c) || cell.kind === GridCellKind.Boolean);
  };

  const onKeyDown = (e: GridKeyEventArgs) => {
    const col = live.current.sel.current?.cell[0];
    if (((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') && col !== undefined && e.bounds && columns[col]) {
      e.cancel();
      p.onCellMenu?.(columns[col].control, { x: e.bounds.x + 8, y: e.bounds.y + e.bounds.height });
      return;
    }
    if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) { e.cancel(); p.onSaveRecord?.(); return; }
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === 'End' || e.key === 'Home') && columns.length && snap.total > 0) {
      // Access: Ctrl+End = last field of the LAST RECORD (not the new-record row), Ctrl+Home = first field of the first
      e.cancel();
      const end = e.key === 'End', row = end ? snap.total - 1 : 0;
      select(cellSelection(end ? columns.length - 1 : 0, row));
      requestAnimationFrame(() => scrollToRow(row));
      return;
    }
    if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === 'PageDown' || e.key === 'PageUp') && col !== undefined && !cellEditorOpen()) {
      const r = rowOf(live.current.sel);
      if (r !== null) { e.cancel(); const row = pageTarget(wrap.current, r, e.key === 'PageDown' ? 1 : -1, count); select(cellSelection(col, row)); requestAnimationFrame(() => scrollToRow(row)); return; }
    }
    if (e.key !== 'Escape') return;   // outside a cell editor (which handles its own): the cell's change, then the record
    const c = col === undefined ? undefined : columns[col] && byName.get(columns[col].control);
    if (!c) return;
    e.cancel();
    p.onEscape(c);
  };
  /** A right-click on a cell: inside a selection it stays, else the cell is selected, its record made current; then the menu. */
  const onCellMenu = async ([col, row]: Item, at: { x: number; y: number }) => {
    const cur = live.current.sel.current;
    const inside = !!cur && col >= cur.range.x && col < cur.range.x + cur.range.width && row >= cur.range.y && row < cur.range.y + cur.range.height;
    const [c, r] = inside ? cur.cell : [col, row];
    const name = columns[c]?.control;
    if (!name) return;
    if (!inside) setSel(cellSelection(c, r));
    if (r !== live.current.current && !(await p.onRow(r))) return;
    p.onFocusControl(name);
    p.onCellMenu?.(name, at);
  };

  // Access's keys (O2), as DatasheetView's; a subform leaves past its last cell (or before its first) as Tab does
  const keysEnv = useRef<EditKeysEnv>(null!);
  keysEnv.current = {
    cellAt: (item) => cellAt.current(item), selected: () => live.current.sel.current,
    cols: () => columns.length, rows: () => count, pastEnd: p.onTabOut, busy: () => live.current.busy, focus: () => editor.current?.focus(),
    moveTo: ([col, row]) => flushSync(() => select(cellSelection(col, row))),   // drawn at once, as DatasheetView's
    newlineAt: ([col, row]) => {   // a text box: bound to a Short or Long Text field, or unbound; not a list, a number, a date
      const c = columns[col] && byName.get(columns[col].control);
      if (!c || isList(c) || isCalc(c) || c.kind !== 'textBox') return false;
      const b = fieldOf(c, row === current ? x : rowCtx(row));
      return !b || b.f.type === 'shortText' || b.f.type === 'longText';
    },
  };
  useEditKeys(wrap, keysEnv);
  // Shift+Enter in an open editor (Glide's onKeyDown never sees a key typed in its text area): the edit is committed, then the record saved
  useRecordKeys(wrap, (a) => { if (a !== 'saveRecord') return false; flushCellEditor(); p.onSaveRecord?.(); return true; });

  const provideEditor = useCallback<ProvideEditorCallback<GridCell>>((cell) => {
    const col = live.current.sel.current?.cell[0];
    const sc = col === undefined ? undefined : columns[col];
    if (cell.kind !== GridCellKind.Text || cell.readonly || !sc) return undefined;
    return live.current.editors.get(sc.control) as ReturnType<ProvideEditorCallback<GridCell>>;
  }, [columns]);

  const getRowThemeOverride = useCallback(
    (row: number): Partial<Theme> | undefined => (row === current && snap.dirty ? { bgCell: palette.pending, bgCellMedium: palette.pending } : undefined),
    [current, snap.dirty, palette],
  );
  // as the table's datasheet: the field's type icon, the sort arrow or the funnel of the sort and filter applied
  const { sort, filter } = snap;
  const gridColumns = useMemo<GridColumn[]>(() => columns.map((c) => {
    const f = c.field === null ? undefined : x.info?.fields.find((k) => k.name === c.field);
    const dir = f ? sort.find((k) => sameName(k.field, f.name))?.dir ?? null : null;
    const filtered = !!f && filter.some((k) => sameName(k.field, f.name));
    return { id: c.control, title: c.title, width: widths[c.control] ?? c.width, hasMenu: f !== undefined, ...headerDecor(f?.type ?? null, dir, filtered, palette.theme.accentColor!) };
  }), [columns, widths, sort, filter, x.info, palette]);
  const pencil = useRowPencil(editor, wrap, snap.dirty ? current : null);   // the modified record's selector

  /** Delete: the current record's row selected (its selector) is deleted the form's way (confirmed); cells of the current record
   *  are cleared; nothing else (several rows, a range over several rows, while busy). */
  const onDelete = (s: GridSelection): boolean => {
    if (ro || snap.busy) return false;
    if (s.rows.length) {
      if (s.rows.length === 1 && s.rows.first() === live.current.current) p.onDeleteRecord();
      return false;
    }
    const r = s.current?.range;
    return !!r && r.height === 1 && r.y === live.current.current;
  };
  /** Double-click (or Enter) on an Attachment cell of the current record: its box, as the table's datasheet. */
  const openAttachments = ([col, row]: Item) => {
    const c = columns[col] && byName.get(columns[col].control);
    const b = c && row === current ? fieldOf(c, x) : undefined;
    const table = b?.f.origin?.table ?? x.info?.keyTable, rowid = snap.rowid;
    if (b?.f.type === 'attachment' && table !== undefined && typeof rowid === 'number' && Number.isFinite(rowid) && !snap.isNew && x.info?.updatable !== false) setAttDlg({ table, field: b.f.origin?.field ?? b.f.name, rowid });
  };
  /** A paste fills one row at most, the current record's (as the table's datasheet, A1). */
  const onPaste = (target: Item, values: readonly (readonly string[])[]): boolean => {
    if (ro || snap.busy || target[1] !== live.current.current) return false;
    if (pasteAllowed({ rows: values.length })) return true;
    void modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'datasheet.pasteOneRow', buttons: ['ok'] });
    return false;
  };

  return (
    <div className="frun frun-sheet" ref={root} data-testid="form-run">
      <div className="ds-grid" ref={wrap} role="region" aria-label={t('datasheet.grid', { name: p.name })} aria-busy={snap.busy} data-testid="form-datasheet"
        onPointerDownCapture={() => { resizing.current = false; }}>
        <DataEditor ref={editor} theme={palette.theme} columns={gridColumns} rows={count} headerIcons={HEADER_ICONS}
          getCellContent={getCellContent} provideEditor={provideEditor} getRowThemeOverride={getRowThemeOverride} getCellsForSelection
          gridSelection={sel} onGridSelectionChange={select} onCellEdited={onCellEdited} onKeyDown={onKeyDown}
          onDelete={onDelete} onPaste={onPaste} onCellClicked={() => focusClickedGrid(wrap.current, editor.current)} onCellActivated={openAttachments} onCellContextMenu={(cell, e) => { if (!p.onCellMenu) return; e.preventDefault(); void onCellMenu(cell, { x: e.bounds.x + e.localEventX, y: e.bounds.y + e.localEventY }); }} keybindings={{ clear: false, search: false, activateCell: ' |shift+Enter' }} onColumnResize={onColumnResize} onColumnMoved={(from, to) => { const names = columns.map((c) => c.control); const [m] = names.splice(from, 1); names.splice(to, 0, m!); setMovedTo(names); p.onOrder?.(names); }}
          onHeaderMenuClick={(col, b) => { const c = columns[col]; if (c && !resizing.current) p.onHeaderMenu?.(c.control, { x: b.x, y: b.y + b.height }); }}
          onVisibleRegionChanged={() => { if (snap.dirty) scrolled((n) => n + 1); }}
          rowMarkers={{ kind: 'clickable-number', width: 44 }} rowHeight={ROW_HEIGHT} headerHeight={HEADER_HEIGHT} smoothScrollX smoothScrollY
          width="100%" height="100%" />
        {pencil && <RowPencil at={pencil} background={palette.pending} title={t('datasheet.pending')} />}
        {attDlg && createPortal(<AttachmentsDialog target={attDlg} readOnly={ro} onClose={(changed) => { setAttDlg(null); if (changed) p.onAttachments?.(); }} />, document.body)}
      </div>
      {error && (
        <div className="ds-error" role="alert" data-testid="form-datasheet-error">
          <CircleAlert className="ic ic-sm" aria-hidden />
          {error}
        </div>
      )}
      <NavigationBar current={snap.status === 'ready' ? current : null} count={snap.total} canAdd={snap.canAdd}
        filter={p.filter} onGo={p.onGo} onNew={p.onNew} onToggleFilter={p.onToggleFilter} note={readOnlyNote(x)} busy={snap.busy} />
    </div>
  );
}
